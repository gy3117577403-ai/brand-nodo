"""Local NODO selection and costing handoff. Run with Python 3.10+ (stdlib only)."""

import argparse
import gzip
import workspace_update
import workspace_assets
import workspace_drafts
import hashlib
import hmac
import json
import math
import os
import re
import sqlite3
import time
import uuid
from contextlib import closing
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import parse_qs, quote, urlencode, urlsplit

import accounts
import preview_accounts
import contracts
import contract_sheet
import opportunities
import quote_technical_costing
import quote_color_options
import customers
import customer_desk
import customer_templates
import customer_recycle
import quote_customers
import quote_batches
import quote_order_reuse
import customer_preflight
import engineering_cabinet
import engineering_changes
import engineering_handoff as engineering
import engineering_hole_import as hole_import
import engineering_models
import office_pages
import staff_directory
import account_profile
import staff_business
import messages
import releases
import order_work
import drawing_threads
import engineering_orders
import fulfillment
import engineering_projects
import engineering_stock
import engineering_takeoff
import engineering_drawings
import engineering_production
import price_library
import standard_library
import material_face_prices
import material_catalog
import material_structure
import material_bom
import mount_reviews
import mount_directory
import ae_linkage
import quote_bom
import material_standards
import quick_quote
import quote_temporary_prices
import sales_assembly
import sales_coating
import sales_estimate_cache
import exhibit_office
import series_catalog
import selection_foundation
import foundation_hub
import sales_panels
import sales_measure_cache
import sales_material
import sales_door_lock
import sales_lock_prices
import sales_mount
import quote_calculation
import quote_flow
import quote_ledger
import quote_remarks
import trial_workspace
from workspace_common import Problem, drawing_point, encoded, need, string, uid

ROOT = Path(__file__).resolve().parents[1]
BASE = "/api/selection"
CUSTOMERS = "/api/customers"
WORKBENCH_PAGE = "/project-workbench.html"
OFFICE_SALES_PAGE = "/sales-workbench/project-workbench.html"
COSTING_ASSETS = frozenset({
    "/arc-segmented-control/dist/costing-inbox.js",
    "/arc-segmented-control/dist/costing-inbox.css",
})
WORKSPACE_ROLE_META = b'<meta name="nodo-workspace-role" content="preview">'
WORKSPACE_ACCOUNT = b'<script type="application/json" id="nodo-account">null</script>'
LOGIN_ASSETS = {"/workbench-theme.css", "/assets/brand/space-grotesk-nodo-700.woff2", "/favicon.ico"}
COMPANY, OWNER = "nodo", "lin"
WORKSPACE = "/api/workspace"
SUPERVISOR = "销售主管"
SUPERVISOR_OWNER = "sales-supervisor"
MAX_BODY = 128 * 1024 * 1024
# Bound the encoded HTTP body, not the character count of a password.
AUTH_FORM_BYTES = 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS quotes(id TEXT PRIMARY KEY, company TEXT NOT NULL, owner TEXT NOT NULL, code TEXT NOT NULL, header TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS quotes_company_code ON quotes(company,code);
CREATE TABLE IF NOT EXISTS quote_sequences(company TEXT PRIMARY KEY, last_number INTEGER NOT NULL, legacy_max INTEGER NOT NULL);
CREATE TRIGGER IF NOT EXISTS quotes_immutable_code BEFORE UPDATE OF code,company,header ON quotes
WHEN NEW.code<>OLD.code OR NEW.company<>OLD.company OR
     COALESCE(json_extract(NEW.header,'$.code'),OLD.code)<>COALESCE(json_extract(OLD.header,'$.code'),OLD.code)
BEGIN SELECT RAISE(ABORT,'报价编号不能变更'); END;
CREATE TABLE IF NOT EXISTS lines(quote_id TEXT NOT NULL REFERENCES quotes(id), id TEXT NOT NULL, ordinal INTEGER NOT NULL, seed TEXT NOT NULL, fields TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, reason TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(quote_id,id));
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, line_id TEXT NOT NULL, meta TEXT NOT NULL, content BLOB NOT NULL, FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id));
CREATE TABLE IF NOT EXISTS costing(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, line_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT NOT NULL, received TEXT NOT NULL, UNIQUE(quote_id,line_id), FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id));
CREATE TABLE IF NOT EXISTS costing_history(
    id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, line_id TEXT NOT NULL, revision INTEGER NOT NULL,
    snapshot TEXT NOT NULL, received TEXT NOT NULL, UNIQUE(quote_id,line_id,revision),
    FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id));
CREATE VIEW IF NOT EXISTS costing_receipts AS
    SELECT id,quote_id,line_id,revision,snapshot,received,rowid AS seq FROM costing
    UNION ALL SELECT id,quote_id,line_id,revision,snapshot,received,rowid FROM costing_history;
CREATE TABLE IF NOT EXISTS draft_drawings(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, company TEXT NOT NULL, owner TEXT NOT NULL, meta TEXT NOT NULL, content BLOB NOT NULL);
CREATE INDEX IF NOT EXISTS draft_drawings_quote ON draft_drawings(company,owner,quote_id);
CREATE TABLE IF NOT EXISTS deleted_quote_drafts(company TEXT NOT NULL, owner TEXT NOT NULL, id TEXT NOT NULL, token TEXT NOT NULL, PRIMARY KEY(company,owner,id));
CREATE TABLE IF NOT EXISTS quote_review_rounds(
    quote_id TEXT NOT NULL REFERENCES quotes(id), round INTEGER NOT NULL, version TEXT NOT NULL,
    reason TEXT NOT NULL, reviewer TEXT NOT NULL, returned_at TEXT NOT NULL, previous_snapshot TEXT NOT NULL,
    submitted_at TEXT, submitted_snapshot TEXT, PRIMARY KEY(quote_id,round)
);
"""
STATIC = {
    workspace_update.SCRIPT,
    workspace_update.STYLE,
    "/arc-segmented-control/dist/release-center.js", "/arc-segmented-control/dist/release-center.css",
    "/order-work.js", "/order-work.css", "/order-fulfillment.js", "/order-fulfillment.css",
    "/staff-directory.js", "/staff-directory.css", "/staff-management.js", "/staff-management.css",
    "/staff-planning.js", "/staff-access.js", "/staff-access.css",
    "/staff-accounts.js", "/staff-accounts.css",
    WORKBENCH_PAGE,
    "/costing-inbox.html",
    "/workbench-theme.css",
    "/workbench-toolbar.css", "/workbench-toolbar.js",
    "/workbench-home.js",
    "/workbench-sales.js",
    "/workbench-sales-orders.js",
    "/workbench-sales.css",
    "/workbench-queue.js",
    "/workbench-queue.css",
    "/arc-segmented-control/dist/project-scope.js",
    "/arc-segmented-control/dist/quote-excel.js",
    "/arc-segmented-control/dist/production-forms.js",
    "/arc-segmented-control/dist/project-scope.css",
    "/sales-workbench/arc-segmented-control/dist/knowledge.js",
    "/sales-workbench/arc-segmented-control/dist/knowledge.css",
    "/assets/brand/space-grotesk-nodo-700.woff2",
}
OFFICE_SALES_ASSETS = {
    "/sales-workbench/workbench-theme.css",
    "/sales-workbench/workbench-home.js",
    "/sales-workbench/workbench-sales.js",
    "/sales-workbench/workbench-quote-ledger.js",
    "/sales-workbench/workbench-sales.css",
    "/sales-workbench/workbench-queue.js",
    "/sales-workbench/workbench-queue.css",
    "/sales-workbench/arc-segmented-control/dist/project-scope.js",
    "/sales-workbench/arc-segmented-control/dist/project-scope.css",
    "/arc-segmented-control/dist/knowledge.js", "/arc-segmented-control/dist/knowledge.css",
    "/sales-workbench/arc-segmented-control/dist/quote-excel.js",
    "/sales-workbench/templates/company-quote.xlsx",
    "/sales-workbench/templates/company-quote.pdf",
    "/sales-workbench/templates/company-contract.pdf",
}
MIMES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".woff2": "font/woff2",
    ".pdf": "application/pdf",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
MODES = {"draft", "confirmed"}
FIELD_NAMES = (
    "kind",
    "model",
    "width",
    "depth",
    "height",
    "quantity",
    "unit",
    "material",
    "thickness",
    "finish",
    "color",
    "requirements",
    "drawingNo",
    "frontDoor",
    "rearDoor",
    "baseHeight",
    "structure",
    "doorHinge",
)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def positive(value):
    try:
        number = float(value)
        return math.isfinite(number) and number > 0
    except (TypeError, ValueError, OverflowError):
        return False


class WorkspaceConnection(sqlite3.Connection):
    owner = OWNER
    team_read = False
    principal = None


def connect(path, *, owner=OWNER, team_read=False, principal=None):
    db = sqlite3.connect(path, timeout=12, factory=WorkspaceConnection)
    db.owner = principal.id if principal else owner
    db.team_read = principal.role == "admin" if principal else team_read
    db.principal = principal
    workspace_assets.bind(db)
    db.execute("PRAGMA foreign_keys=ON")
    return db


def init(path, *, route_orders=False):
    """Schema setup only. Rerouting old orders requires an explicit maintenance request."""
    path.parent.mkdir(parents=True, exist_ok=True)
    db = connect(path)
    try:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA + accounts.SCHEMA + customers.SCHEMA + price_library.SCHEMA + material_bom.SCHEMA + mount_reviews.SCHEMA + quote_flow.SCHEMA
                         + standard_library.SCHEMA + series_catalog.SCHEMA + selection_foundation.SCHEMA + foundation_hub.SCHEMA
                         + engineering.SCHEMA + engineering_cabinet.SCHEMA + engineering_takeoff.SCHEMA
                         + engineering_projects.SCHEMA + engineering_drawings.SCHEMA + engineering_production.SCHEMA
                         + contracts.SCHEMA + quote_ledger.SCHEMA
                         + order_work.SCHEMA + messages.SCHEMA + opportunities.SCHEMA + quote_technical_costing.SCHEMA
                         + quote_color_options.SCHEMA + customer_templates.SCHEMA)
        quote_flow.ensure_order_sources(db)
        with db:
            db.execute("BEGIN IMMEDIATE")
            messages.initialize(db, COMPANY)
            customers.ensure_schema(db)
            price_library.ensure_schema(db)
            engineering.ensure_schema(db)
            engineering_drawings.ensure_schema(db)
            quote_technical_costing.ensure_schema(db)
            if route_orders:
                order_work.route_previously_approved(db, COMPANY)
    finally:
        db.close()


def record(db, qid):
    row = db.execute(
        """SELECT * FROM quotes WHERE id=? AND company=? AND (? OR owner=?)
           AND NOT EXISTS(SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=quotes.id AND s.state='trash')""",
        (qid, COMPANY, db.team_read, db.owner),
    ).fetchone()
    need(row, "未找到此工作区的报价。", 404)
    return row


def display_product_name(name):
    # Legacy copies used a repeated suffix. Keep saved versions and stored line seeds intact.
    return re.sub(r"(?:\s*（副本）)+$", "", name).rstrip() or name


def documents(db, qid, *, family_cache=None):
    quote = record(db, qid)
    handoffs = engineering.quote_statuses(db, qid)
    files = {}
    previous_drawings = {}
    for row in db.execute("SELECT line_id,meta FROM files WHERE quote_id=? ORDER BY rowid", (qid,)):
        meta = json.loads(row["meta"])
        collection = previous_drawings if meta.get("supersededBy") else files
        collection.setdefault(row["line_id"], []).append(meta)
    lines = []
    review = latest_review(db, qid)
    prior_round = db.execute(
        """SELECT MAX(round) FROM quote_review_rounds
           WHERE quote_id=? AND round<? AND submitted_at IS NOT NULL AND submitted_snapshot IS NOT NULL""",
        (qid, review["round"]),
    ).fetchone()[0] if review and review["round"] > 1 else None
    has_official_version = db.execute("SELECT 1 FROM quote_versions WHERE quote_id=?", (qid,)).fetchone() is not None
    header = json.loads(quote["header"])
    draft_version = header.get("draftVersion")
    if draft_version:
        # A previous approval cannot lock the new working version.
        has_official_version = False
        if review and review["version"] != draft_version:
            review = None
            prior_round = None
    elif review and has_official_version:
        review = None
    for row in db.execute(
        """SELECT l.*,c.id AS receipt FROM lines l LEFT JOIN costing c
           ON c.quote_id=l.quote_id AND c.line_id=l.id AND c.revision=l.revision
           WHERE l.quote_id=? ORDER BY ordinal""",
        (qid,),
    ):
        fields = json.loads(row["fields"])
        price = fields.pop("reviewUnitPriceCents", None)
        line = {
            **json.loads(row["seed"]),
            "key": row["id"],
            "fields": fields,
            "status": row["status"],
            "revision": row["revision"],
            "reason": row["reason"],
            "updated": row["updated"],
            "receipt": row["receipt"],
            "files": files.get(row["id"], []),
        }
        line.pop("accessoryBatch", None)
        if db.principal and not (db.principal.role == "admin" or
                                 db.principal.role == "sales" and quote["owner"] == db.principal.id):
            line.pop("sourceOrder", None)
        if not has_official_version and not any(file.get("importPath") for file in line["files"]):
            line["name"] = display_product_name(line["name"])
        if ("quoteRemark" not in fields and row["status"] in ("draft", "missing")
                and not (review and review["submitted_at"])):
            line["suggestedQuoteRemark"] = quote_remarks.configuration_remark(fields)
        if price is not None:
            line["unitPriceCents"] = price
        if row["id"] in previous_drawings:
            line["previousDrawings"] = previous_drawings[row["id"]]
        history = handoffs.get(row["id"], [])
        if history:
            line["engineering"] = history[0]
            line["engineeringHistory"] = history[1:]
        lines.append(line)
    doc = {
        **header,
        "lines": lines,
        "draftDrawings": list_draft_drawings(db, qid),
        "previousDraftDrawings": list_draft_drawings(db, qid, historical=True),
    }
    # The project total survives adding, removing or resizing products. Only snapshots freeze shares.
    output = doc.get("draftQuoteOutput", {})
    if doc.get("quoteFamily"):
        doc["relatedQuotes"] = quote_batches.related(db, quote, doc["quoteFamily"], cache=family_cache)
    batch_keys = set(output.get("batchLineKeys", ()))
    if "projectFreightCents" in output:
        freight_lines = [item for item in lines if item["key"] in batch_keys] if batch_keys else lines
        output["productFreightCents"] = quote_flow.allocate_project_freight(output["projectFreightCents"], freight_lines)
    generated = doc.get("draftQuoteGenerated")
    if generated and not quote_batches.valid_generation(generated, lines, output):
        doc.pop("draftQuoteGenerated")
    doc["ownerId"] = quote["owner"]
    doc.pop("priceRevisionDraft", None)
    doc.pop("copyRequestId", None)
    doc.pop("orderReuseDigest", None)
    doc["hasOfficialVersion"] = has_official_version
    if has_official_version or (db.principal and db.principal.role not in ("admin", "sales")):
        doc.pop("costFreightSetting", None)
    if prior_round is not None:
        doc["previousReviewRound"] = prior_round
    if doc.get("customerId") and not review and not has_official_version:
        doc["customerCreatedForQuote"] = quote_customers.created_for_quote(db, quote["company"], qid, quote["code"])
    customer_profile = customers.report_profile(db, quote["company"], doc.get("customerId"))
    doc["customerIndustry"] = customer_profile["industry"]
    doc["customerAlias"] = customer_profile["alias"]
    configurations = [line["fields"] for line in lines]
    doc["cabinetQuantity"] = quote_flow.cabinet_quantity(configurations)
    if not review and not has_official_version and quote_flow.legacy_ae_quote(configurations):
        doc["legacyAEQuote"] = True
    revision_sheet = doc.pop("revisionQuoteGenerated", None)
    if review:
        previous = json.loads(review["previous_snapshot"])
        snapshot = review_snapshot(doc, previous)
        # Adding a primary drawing reference must not count as a sales edit on old returns.
        for current, prior in zip(snapshot["lines"], previous.get("lines", [])):
            if "originalFileId" not in prior:
                current.pop("originalFileId", None)
        previous.pop("priceAudit", None)
        changed = snapshot != previous
        amount = quote_flow.review_total(lines, snapshot.get("freightCents", 0))
        doc["review"] = {
            "round": review["round"],
            "version": review["version"],
            "status": "approval" if review["submitted_at"] else "revision",
            "reason": review["reason"],
            "quick": bool(doc.get("salesApprovalFlow")),
            "reviewer": review["reviewer"],
            "returnedAt": review["returned_at"],
            "submittedAt": review["submitted_at"],
            "totalCents": amount,
            "changed": changed,
            "ready": bool(lines) and changed and amount is not None and all(line["status"] in ("confirmed", "submitted") for line in lines),
        }
        if not review["submitted_at"] and revision_sheet:
            expected = revision_sheet_source(doc, review["round"])
            if all(revision_sheet.get(key) == value for key, value in expected.items()):
                doc["review"]["generationId"] = revision_sheet["id"]
    return doc


def initial_fields(seed):
    fields = {k: "" for k in FIELD_NAMES}
    fields.update(
        {k: seed.get(k, "") for k in ("quantity", "unit", "material", "thickness", "requirements")}
    )
    fields.update({"kind": "", "extras": [], "evidence": {}})
    return fields


def save_bid_tracking(db, quote_id, data):
    import tracking_fields
    quote = record(db, quote_id)
    header = json.loads(quote["header"])
    need(header.get("inquiryType") == "投标", "此询单未登记为投标类型。", 409)
    need(data.get("previous") == header.get("bid"), "投标资料已更新，请重新读取。", 409)
    header.update(tracking_fields.inquiry(data, header))
    db.execute("UPDATE quotes SET header=? WHERE company=? AND owner=? AND id=?",
               (encoded(header), COMPANY, db.owner, quote_id))
    if db.principal:
        accounts.audit(db, db.principal.id, "更新投标资料", quote_id)
    return documents(db, quote_id)


def issue_quote_code(db, *, legacy="", imported=""):
    """Allocate inside the same write transaction as the quote, including archived numbers."""
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    # Existing quotes predate the sequence. Never reset it when a draft is deleted.
    sequence = db.execute("SELECT last_number,legacy_max FROM quote_sequences WHERE company=?", (COMPANY,)).fetchone()
    if sequence:
        high, legacy_max = sequence
    else:
        high = legacy_max = db.execute("""SELECT MAX(CAST(substr(code,2) AS INTEGER)) FROM quotes
            WHERE company=? AND code GLOB 'S[0-9]*' AND substr(code,2) NOT GLOB '*[^0-9]*'""",
            (COMPANY,)).fetchone()[0] or 0
    # Only a verified, pre-existing customer link can supply an old browser number.
    keep = (re.fullmatch(r"S[0-9]{5,15}", legacy) and 0 < int(legacy[1:]) <= legacy_max
            and legacy == f"S{int(legacy[1:]):05d}"
            and not db.execute("SELECT 1 FROM quotes WHERE company=? AND code=?", (COMPANY, legacy)).fetchone())
    # The validated Excel importer reserves any explicit historical numbers within its batch.
    # An ordinary create request cannot select this path by supplying a code or a source label.
    if imported:
        need(re.fullmatch(r"S[0-9]{1,15}", imported) and not db.execute(
            "SELECT 1 FROM quotes WHERE company=? AND code=?", (COMPANY, imported)).fetchone(),
            "导入编号已占用，请重新预览。", 409)
        number = int(imported[1:])
    else:
        number = int(legacy[1:]) if keep else high + 1
    need(number < 10**15, "报价编号已达上限，请联系管理员。", 409)
    db.execute("""INSERT INTO quote_sequences VALUES(?,?,?) ON CONFLICT(company)
                  DO UPDATE SET last_number=excluded.last_number""", (COMPANY, max(high, number), legacy_max))
    return imported or f"{getattr(db, 'number_prefix', '')}S{number:05d}"


def customer_quote_receipt(desk, qid, doc=None):
    """A lost POST response must reopen the same registered selection in all sales views."""
    result = quote_customers.draft_receipt(desk, qid)
    if result.get("code"):
        doc = doc or documents(desk.db, qid)
        party = {k: doc.get(k) for k in ("customer", "customerId", "contactId", "customerSnapshot",
                                         "customerCreatedForQuote")}
        result.update(createdAt=doc["createdAt"], party=party, selection=sales_response(doc))
    return result


def save_customer_quote(desk, data):
    """Commit the header, customer link, number and any first-owner change together."""
    db = desk.db
    need(db.in_transaction and desk.company == COMPANY and db.owner == desk.me, "请在当前销售工作区创建报价。", 403)
    qid, key = uid(data.get("requestId")), uid(data.get("customerId"))
    need(not deleted_draft_token(db, qid), "此报价草稿已删除。", 410)
    row = quote_customers.draft_only(db, COMPANY, qid, db.owner)
    draft = data.get("draft")
    recovering = data.get("recover") is True
    history = data.get("history")
    if history is not None:
        need(not recovering and not data.get("create") and data.get("fields") is None and isinstance(draft, dict),
             "历史订单报价请使用原客户档案。")
        digest = hashlib.sha256(json.dumps(history, sort_keys=True).encode()).hexdigest()
    if row and draft is None and not recovering:
        return quote_customers.sync(desk, dict(data, code=row["code"]))
    need(isinstance(draft, dict), "请先更新销售页面，再创建报价草稿。", 409)
    link = db.execute("""SELECT actor,customer_id,changed_at FROM quote_customer_links
                         WHERE company=? AND request_id=?""", (COMPANY, qid)).fetchone()
    if link:
        need(link["actor"] == db.owner and link["customer_id"] == key, "这份草稿已关联其他客户或账号。", 409)
    if row:
        # The response can be lost after commit. A retry must not overwrite later edits.
        need(link and json.loads(row["header"]).get("customerId") == key, "请重新打开原草稿。", 409)
        if history is not None:
            need(json.loads(row["header"]).get("orderReuseDigest") == digest,
                 "这次请求已经创建了其他报价，请返回报价列表核对。", 409)
        desk.quote_row(key)
        return customer_quote_receipt(desk, qid)
    need(bool(link) == recovering, "请核对原客户关联后重新同步。", 409)
    if history is not None:
        sources = list(quote_order_reuse.selected(desk, key, history))
    if recovering:
        # Import only the owner's old empty draft. Never reassign or edit its customer.
        desk.quote_row(key)
    # The old IndexedDB key was offset by 43. Only interpret it for a verified link without a quote.
    old_key = data.get("legacyKey") if recovering else None
    legacy = f"S{old_key + 43:05d}" if type(old_key) is int and 0 < old_key < 10**15 else ""
    code = issue_quote_code(db, legacy=legacy)
    result = {} if recovering else quote_customers.sync(desk, dict(data, code=code))
    header = {k: draft.get(k) for k in ("inquiryType", "bid", "project", "due", "source",
                                         "originInquiryId", "originOpportunityId")}
    project = header.get("project")
    header.update(id=qid, companyId=COMPANY, ownerId=db.owner, kind="quote", lines=[],
                  customerId=key, contactId=data.get("contactId") if recovering else None,
                  createdAt=link["changed_at"] if recovering else now(),
                  subject=project.get("name") if isinstance(project, dict) else "")
    doc = register(db, header, {}, draft_code=code)
    if history is not None:
        add_order_products(db, qid, history["orderId"], sources)
        db.execute("""UPDATE quotes SET header=json_set(header,'$.orderReuseDigest',?,'$.subject',?)
                      WHERE id=?""", (digest, doc.get("subject") or sources[0]["line"]["name"], qid))
        doc = documents(db, qid)
    result.update(customer_quote_receipt(desk, qid, doc))
    return result


def add_order_products(db, qid, order_id, sources):
    """A new line owns all its IDs. Linked accessories must reference its newly copied cabinet."""
    cabinets = {}
    rows = list(enumerate(sources, 1))
    for number, source in sorted(rows, key=lambda pair: bool(pair[1]["cabinet"])):
        line, original, saved = source["line"], source["original"], source["fields"]
        key = source["key"]
        seed = line_seed(dict(name=line["name"], unit=line["unit"], quantity=format(Decimal(str(line["quantity"])), "f"),
                              revisionLabel=original.get("revisionLabel") or original.get("revision"),
                              material=saved.get("material") or source["item"].get("material"),
                              thickness=saved.get("thickness"), requirements=saved.get("requirements")), number)
        seed.update(createdAt=now(), sourceOrder=dict(id=order_id, lineKey=line["key"],
                                                     unitPriceCents=line["unitPriceCents"]))
        file_ids = {old: str(uuid.uuid4()) for old in source["files"]}
        fields = initial_fields(seed)
        if saved:
            data = quote_order_reuse.current_fields(db, COMPANY, saved, file_ids)
            data.update(quantity=seed["quantity"], unit=seed["unit"])
            prior = dict(data, catalogParts=saved.get("catalogParts", {}))
            if "salesAssembly" in saved:
                prior["salesAssembly"] = saved["salesAssembly"]
            fresh = dict(key=key, name=seed["name"], fields=prior, files=[dict(id=f) for f in file_ids.values()])
            if data.get("kind") == "accessory":
                seed["standaloneAccessory"] = True
                prior["catalogParts"] = {}
                if source["cabinet"]:
                    cabinet = cabinets.get(source["cabinet"])
                    need(cabinet and sales_ae(cabinet["fields"]), "独立附件需要匹配原柜体。", 409)
                    prior["accessorySource"] = cabinet["key"]
                    prior["catalogParts"] = sales_assembly.independent_pick(
                        db, COMPANY, qid, cabinet, data["catalogParts"])
                    data["catalogParts"] = prior["catalogParts"]
            fields = selection_fields(db, qid, fresh, data, copying=True)
            quote_bom.check_new_use(fields)
            quote_remarks.set_remark(fields, {}, {})
            if fields["kind"] == "cabinet":
                cabinets[key] = dict(key=key, fields=fields)
        elif line["specification"]:
            fields["requirements"] = line["specification"]
        db.execute("INSERT INTO lines VALUES(?,?,?,?,?,?,?,?,?)",
                   (qid, key, number, encoded(seed), encoded(fields), "draft", 0, "", seed["createdAt"]))
        quote_order_reuse.copy_drawings(db, qid, source, file_ids)


def start_direct_selection(db, qid, data):
    '''Use the selection engine without reserving a quotation number or opening a review.'''
    actor = db.principal
    need(actor and actor.id == db.owner and actor.team, "请使用本人的销售工作区。", 403)
    kind, order_type = data.get("kind"), data.get("orderType")
    need(kind in ("contract", "order") and order_type in ("内部", "外部"), "请选择单据和订单类型。")
    customer_id = uid(data.get("customerId"))
    flow = {"kind": kind, "orderType": order_type}
    if db.execute("SELECT 1 FROM quotes WHERE id=?", (qid,)).fetchone():
        doc = documents(db, qid)
        need(doc["ownerId"] == db.owner and doc.get("directFlow") == flow and doc.get("customerId") == customer_id,
             "选型草稿已变化，请重新打开。", 409)
        return doc
    code = ("HTX-" if kind == "contract" else "DDX-") + qid[:8].upper()
    header = dict(id=qid, companyId=COMPANY, ownerId=db.owner, kind="quote", lines=[], createdAt=now(),
                  customerId=customer_id, inquiryType="常规")
    return register(db, header, {}, draft_code=code, direct_flow=flow)


def direct_selection_lines(doc, result):
    settings = doc.get("draftQuoteOutput", {})
    freight = quote_flow.draft_freight_total(settings)
    shares = quote_flow.allocate_project_freight(freight, doc["lines"])
    need(sum(shares.values()) == freight, "请核对运费分摊。")
    rows = []
    for line, row in zip(doc["lines"], result["lines"], strict=True):
        qty = row["quantity"]
        need(row["id"] == line["key"] and 0 < qty <= 1000000 and int(qty) == qty, "请核对产品和数量。")
        amount = int((Decimal(str(row["amount"])) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        unit, remainder = divmod(amount + shares.get(line["key"], 0), int(qty))
        # A one-cent remainder cannot be represented by a single two-decimal unit price.
        for count, price in ((int(qty) - remainder, unit), (remainder, unit + 1)):
            if count:
                rows.append(dict(name=line["name"], specification=row.get("specification") or "",
                                 unit=row["unit"], quantity=count, unitPriceCents=price,
                                 note=line["fields"].get("quoteRemark") or line.get("suggestedQuoteRemark") or ""))
    return rows


def finish_direct_selection(db, qid, data):
    actor = db.principal
    doc = documents(db, qid)
    flow = doc.get("directFlow")
    need(actor and actor.id == db.owner == doc["ownerId"] and actor.team and flow, "无法办理此选型。", 403)
    if flow.get("documentId"):
        return {"id": flow["documentId"], "kind": flow["kind"]}
    need(data.get("outputRevision") == doc.get("draftQuoteOutput", {}).get("revision", 0),
         "调价已更新，请刷新后重新核算。", 409)
    need(all(line["status"] in ("confirmed", "submitted") for line in doc["lines"]), "请完成所有产品选型。")
    customers.check_business(db, COMPANY, doc)
    checked = confirm_sales_calculation(db, qid, {"lines": data.get("lines")})
    lines = direct_selection_lines(checked["selection"], checked["result"])
    total = sum(item["quantity"] * item["unitPriceCents"] for item in lines)
    need(total == data.get("amountCents"), "核算金额已变化，请重新调价后再生成。", 409)
    upload = None
    if "customerPdf" in data:
        need(flow["kind"] == "contract", "仅合同选型可以上传客户合同。")
        upload = contracts.contract_pdf_upload(data["customerPdf"])
    payload = dict(customer=doc["customer"], customerId=doc["customerId"], lines=lines)
    if flow["kind"] == "contract":
        contract, created = contracts.create_direct(db, COMPANY, db.owner, actor.name, dict(payload, amountCents=total),
                                                    selection_id=qid, order_type=flow["orderType"], customer_pdf=upload)
        number = contract["id"]
    else:
        number, created = quote_flow.create_direct_order(db, COMPANY, db.owner, actor.team,
                                                        dict(payload, requestId=qid, type=flow["orderType"]), selection_id=qid)
    if created:
        accounts.audit(db, db.owner, "提交直签合同审核" if flow["kind"] == "contract" else "直接创建销售订单", number)
    db.execute("UPDATE quotes SET header=json_set(header,'$.directFlow.documentId',?) WHERE id=?", (number, qid))
    return {"id": number, "kind": flow["kind"]}


def register(db, header, parts, *, draft_code=None, importing=False, direct_flow=None):
    qid = uid(header.get("id"))
    principal = db.principal
    need(
        header.get("kind") == "quote"
        and header.get("companyId") == COMPANY
        and header.get("ownerId") == db.owner,
        "只能办理当前销售工作区的报价。",
        403,
    )
    need(not deleted_draft_token(db, qid), "此报价草稿已删除。", 410)
    existing = db.execute("SELECT owner,company FROM quotes WHERE id=?", (qid,)).fetchone()
    if existing:
        need(existing["company"] == COMPANY and existing["owner"] == db.owner, "只能办理本人的报价。", 403)
        return documents(db, qid)
    rows = header.get("lines")
    need(isinstance(rows, list) and (not rows if draft_code else 0 < len(rows) <= 1000), "报价需要有效的需求明细。")
    keys, numbers = set(), set()
    revisions = {}
    for row in rows:
        need(isinstance(row, dict), "需求明细格式无效。")
        key, number = uid(row.get("key")), row.get("number")
        need(
            key not in keys and type(number) is int and number > 0 and number not in numbers,
            "需求明细重复或行号无效。",
        )
        keys.add(key)
        numbers.add(number)
        revisions[key] = string(row.get("revisionLabel"))
    need(not any(isinstance(row.get("selectionFields"), dict) and row["selectionFields"].get("kind") == "accessory"
                 for row in rows), "请在产品栏点击「＋」，选择「新增独立附件」。")
    info = {
        k: string(header.get(k), 500)
        for k in ("customer", "subject", "due", "source", "owner", "company", "createdAt")
    }
    import tracking_fields
    info.update(tracking_fields.inquiry(header))
    link = db.execute("SELECT actor,customer_id FROM quote_customer_links WHERE company=? AND request_id=?",
                      (COMPANY, qid)).fetchone()
    delegated = False
    if link:
        need(link["actor"] == db.owner and link["customer_id"] == header.get("customerId"),
             "当前客户和已保存的草稿不一致，请刷新后重试。", 409)
        desk = customer_desk.Desk(db, COMPANY, principal, db.owner, principal.role if principal else "sales")
        _, delegated = desk.quote_row(header["customerId"])
    if "customerId" in header:
        need(header["customerId"], "请从客户档案选择报价客户。")
        pending_direct = bool(direct_flow and customers.pending_order_customer(db, COMPANY, header["customerId"]))
        info.update(quote_customers.draft_party(
            db, COMPANY, header["customerId"], header.get("contactId"),
            owner=None if link or pending_direct or db.owner == SUPERVISOR_OWNER or (principal and principal.role == "admin") else db.owner,
            private=bool(principal), draft=bool(link) or pending_direct, delegated=delegated,
        ))
    else:
        quote_customers.guard_unlinked(db, COMPANY, info)
        customers.check_business(db, COMPANY, info)
    if principal:
        info.update({"owner": principal.name, "company": "NODO"})
    need(info["customer"] not in ("", "客户待补录"), "需要有效的报价客户。")
    info["originInquiryId"] = string(header.get("originInquiryId"), 100)
    project = header.get("project")
    info["project"] = (
        {k: string(project.get(k), 500) for k in ("id", "name", "customer")}
        if isinstance(project, dict)
        else None
    )
    if direct_flow:
        info["directFlow"] = direct_flow
    info["code"] = draft_code or issue_quote_code(db, imported=header["code"] if importing else "")
    if db.owner == SUPERVISOR_OWNER:
        info["owner"] = SUPERVISOR
    info.update({"id": qid, "companyId": COMPANY, "ownerId": db.owner})
    db.execute(
        "INSERT INTO quotes VALUES(?,?,?,?,?)", (qid, COMPANY, db.owner, info["code"], encoded(info))
    )
    opportunity_id = string(header.get("originOpportunityId"), 100)
    if opportunity_id:
        opportunities.link_created_quote(db, COMPANY, db.owner, opportunity_id, info, info["owner"])
    if principal:
        db.execute("INSERT INTO office_quote_teams VALUES(?,?)", (qid, principal.team))
        accounts.audit(db, principal.id, "新建单据选型" if direct_flow else "新建报价", qid)
    for row in rows:
        key = uid(row["key"])
        seed = line_seed(row, row["number"])
        insert_draft_line(db, qid, key, seed, row.get("selectionFields"))
        for item in row.get("files", []):
            name = string(item.get("name"), 450)
            original = parts.pop(item.get("part"), None)
            need(name and original is not None, "原图传输不完整，请重试。")
            part = workspace_assets.save(db, "files", original)
            fid = str(uuid.uuid4())
            meta = {
                "id": fid,
                "name": name,
                "size": len(original),
                "revisionLabel": seed["revisionLabel"],
                "sha256": hashlib.sha256(original).hexdigest(),
            }
            db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (fid, qid, key, encoded(meta), part))
    need(not parts, "收到未关联到明细的文件。")
    assignments = header.get("drawingAssignments", [])
    need(isinstance(assignments, list) and len(assignments) <= 1000, "图纸关联格式无效。")
    for assignment in assignments:
        need(isinstance(assignment, dict), "图纸关联格式无效。")
        line_key = uid(assignment.get("lineKey"))
        need(line_key in keys, "请选择本报价中的产品明细。")
        attach_draft_drawing(db, qid, line_key, uid(assignment.get("drawingId")), revisions[line_key])
    return documents(db, qid)


def sales_ae(fields):
    return fields.get("kind") == "cabinet" and (
        fields.get("model") in ("AE_SINGLE", "AE_DOUBLE") and (fields.get("series") or "AE") == "AE"
        or not fields.get("model") and fields.get("series") == "AE"
    )


def checked_fields(data, files, confirm):
    need(isinstance(data, dict), "选型字段无效。")
    fields = {k: string(data.get(k)) for k in FIELD_NAMES}
    if fields["kind"] == "accessory":
        fields["accessoryFacePrice"] = string(data.get("accessoryFacePrice"), 20)
    if series := string(data.get("series"), 100):
        variant = string(data.get("variantCode"), 32)
        need((not variant and not series.startswith("JC:")) or
             (variant in ("STANDARD", "LUXURY") and series == "JC:" + variant and fields["model"] == "JC_EXP"),
             "产品分型无效。")
        fields.update(series=series, variantCode=variant)
        if confirm:
            need(fields["model"], "请选择该系列支持的门型。")
    series = fields.get("series") or re.sub(r"_(?:SINGLE|DOUBLE)$", "", fields["model"])
    if "doorLock" in data:
        fields["doorLock"] = data["doorLock"]
        if sales_door_lock.choice(fields) == "stock":
            fields.pop("doorLock")
    if "innerEquipment" in data:
        need(sales_ae(fields) and fields["model"] == "AE_SINGLE", "内门配件仅适用于 AE 单开门柜体。")
        fields["innerEquipment"] = sales_assembly.inner_choice(data["innerEquipment"])
    ae = re.sub(r"_(?:SINGLE|DOUBLE)$", "", series.upper()) == "AE"
    current_ae = "cabinetMaterial" in data and (ae or fields["model"].upper() in ("AE_SINGLE", "AE_DOUBLE"))
    legacy_ae = "mountMaterial" in data and fields["kind"] == "cabinet" and ae
    if (current_ae or legacy_ae) and not quote_bom.ae(fields):
        need(sales_ae(fields), "请核对 AE 柜体的选型类别、系列和门型。")
        if "cabinetMaterial" in data:
            need(isinstance(data["cabinetMaterial"], str), "请重新选择柜体材质。")
            fields["cabinetMaterial"] = string(data["cabinetMaterial"], 32)
            if "cabinetGrade" in data:
                grade = data["cabinetGrade"]
                need(fields["cabinetMaterial"] == "stainless" and grade in sales_material.GRADES
                     and fields["material"] == grade, "请重新选择不锈钢柜体牌号。")
                fields["cabinetGrade"] = grade
            fields["mountMaterial"] = sales_mount.DEFAULT_PLATE
        else:
            need(isinstance(data["mountMaterial"], str), "请重新选择安装板材质。")
            fields["mountMaterial"] = string(data["mountMaterial"], 32)
        sales_mount.family(fields)
    doors = ("", "SINGLE", "DOUBLE", "LEFT_SINGLE", "RIGHT_SINGLE") if series in quick_quote.AE_FACE_SERIES else ("", "SINGLE", "DOUBLE")
    need(fields["frontDoor"] in doors, "门型选项无效。")
    need(fields["rearDoor"] in ("", "PANEL", "SINGLE", "DOUBLE"), "后门选项无效。")
    extras = data.get("extras", [])
    need(isinstance(extras, list) and len(extras) <= 300, "自制件清单无效。")
    cleaned = []
    for part in extras:
        need(isinstance(part, dict), "自制件内容无效。")
        name = string(part.get("name"), 200)
        qty = part.get("perUnit")
        need(type(qty) in (int, float) and positive(qty), "请填写有效的每件用量。")
        if confirm:
            need(name, "请补全或移除空白选配件。")
        cleaned.append({"name": name, "perUnit": qty})
    fields["extras"] = cleaned
    ev = data.get("evidence", {})
    need(isinstance(ev, dict) and set(ev) <= set(FIELD_NAMES), "原图依据字段无效。")
    for point in ev.values():
        need(
            isinstance(point, dict)
            and point.get("file") in files
            and type(point.get("page")) is int
            and point["page"] > 0,
            "原图依据不属于当前明细。",
        )
        need(
            all(type(point.get(k)) in (float, int) and 0 <= point[k] <= 1 for k in ("x", "y")),
            "原图定位无效。",
        )
    fields["evidence"] = ev
    if fields["kind"] == "cabinet" and (check := sales_panels.drawing_check(data, files)):
        fields["drawingCheck"] = check
    if fields["kind"] != "cabinet" or fields["model"].strip().upper() != "AE-101":
        fields["doorHinge"] = ""
    else:
        need(fields["doorHinge"] in ("", "left", "right"), "请选择有效的单开门方向。")
    if confirm:
        need(fields["kind"] in ("cabinet", "sheet", "other", "accessory"), "请选择选型类别。")
        need(positive(fields["quantity"]) and fields["unit"], "请核对数量和单位。")
        if fields["kind"] == "cabinet":
            need(
                all(positive(fields[k]) for k in ("width", "depth", "height", "thickness")),
                "请核对宽、深、柜体高和板厚。",
            )
            if fields["model"].strip().upper() == "AE-101":
                need(fields["doorHinge"], "请确认单开门的铰链方向。")
            if "mountMaterial" in fields:
                if "cabinetMaterial" in fields:
                    need(fields["cabinetMaterial"], "请选择柜体材质。")
                else:
                    need(fields["mountMaterial"], "请选择安装板材质。")
                need(fields["finish"], "请核对表面处理。")
                if fields["model"] == "AE_SINGLE":
                    need(sales_mount.hinge(fields), "请确认单门开向。")
                else:
                    need(fields["frontDoor"] == "DOUBLE", "请确认双开门型。")
            else:
                need(fields["material"] and fields["finish"], "请核对柜体材质和表面处理。")
            need(
                fields["unit"] == "台" and float(fields["quantity"]).is_integer(),
                "柜体数量按台填写正整数。",
            )
        elif fields["kind"] == "accessory":
            need(fields["model"], "请填写独立附件的规格型号。")
            need(float(fields["quantity"]).is_integer(), "独立附件数量须为正整数。")
        elif fields["kind"] == "sheet":
            need(
                fields["material"] and positive(fields["thickness"]) and fields["requirements"],
                "请核对材质、板厚和工艺要求。",
            )
        else:
            need(fields["model"] or fields["requirements"], "请填写需求说明。")
    return fields


def selection_price_changed(doc, before, after):
    if before.get("temporaryPrices", {}) != after.get("temporaryPrices", {}):
        return True
    if "salesPriceSnapshot" in before and before["salesPriceSnapshot"] != after.get("salesPriceSnapshot"):
        return True
    if before.get("panelChoices", {}) != after.get("panelChoices", {}):
        return True
    if sales_lock_prices.price_changed(before, after):
        return True
    if not doc.get("copiedVersionId"):
        return False
    # The copied unit price includes the original attachment list. Recalculate
    # just the affected product when adding, removing or resizing a fitting.
    def fittings(fields):
        return sorted((kind, part["id"], float(part["perUnit"]))
                      for kind, group in fields.get("catalogParts", {}).items() for part in group)
    return fittings(before) != fittings(after) or before.get("extras", []) != after.get("extras", [])


def save_line(db, qid, lid, data):
    doc = documents(db, qid)
    need(not doc["hasOfficialVersion"], "此报价已有正式版本。", 409)
    review = doc.get("review")
    require_review_editable(review)
    line = next((line for line in doc["lines"] if line["key"] == lid), None)
    need(line, "此报价没有这项明细。", 404)
    need(review or line["status"] != "submitted", "这项明细已交核算，交接记录只读。", 409)
    need(
        type(data.get("revision")) is int and data["revision"] == line["revision"],
        "此明细已更新，请重新载入再核对。",
        409,
    )
    status = data.get("status")
    need(status in MODES, "选型状态无效。")
    quick_review = bool(review and review["quick"])
    fields = selection_fields(db, qid, line, data.get("fields"), status == "confirmed" and not quick_review,
                              freeze=status == "confirmed")
    quote_temporary_prices.on_draft_save(db, line["fields"], fields, now())
    if fields["kind"] != "cabinet":
        guard_last_cabinet(doc["lines"], {line["key"]})
    if status == "confirmed" and quick_review:
        if fields["kind"] == "accessory":
            need(fields["model"] and fields["unit"] and positive(fields["quantity"]) and float(fields["quantity"]).is_integer(),
                 "请核对独立附件的规格型号、数量和单位。")
        check_sales_review_fields(db, fields)
    quote_remarks.set_remark(fields, data["fields"], line["fields"])
    if selection_price_changed(doc, line["fields"], fields):
        header = json.loads(record(db, qid)["header"])
        sales_lock_prices.clear_price(header, lid, fields)
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
        if review and status == "confirmed" and sales_ae(fields):
            factor = saved_product_discount(header.get("draftQuoteOutput", {}), lid, pricing_series(fields))
            result = quick_quote.calculate_sales(db, COMPANY, [
                (line, {"fields": fields, "factor": 1 if factor is None else factor})
            ])
            fields["reviewUnitPriceCents"] = sales_result_unit_cents(result["lines"][0])
    elif review:
        price = data.get("unitPriceCents", line.get("unitPriceCents"))
        need(type(price) is int and 0 <= price <= 100_000_000_000, "请填写有效的拟报价单价。")
        fields["reviewUnitPriceCents"] = price
    engineering.before_selection_change(db, qid, lid, doc["owner"])
    quote_bom.capture(db, COMPANY, qid, fields, line["fields"].get("materialBom"))
    legacy_missing = status == "draft" and line["status"] == "missing"
    db.execute(
        "UPDATE lines SET fields=?,status=?,revision=revision+1,reason=?,updated=? WHERE quote_id=? AND id=?",
        (encoded(fields), "missing" if legacy_missing else status, line["reason"] if legacy_missing else "", now(), qid, lid),
    )
    return documents(db, qid)


AE_POLICY = json.loads((ROOT / "arc-segmented-control/src/ae-standard.json").read_text(encoding="utf-8"))


def standard_parts(fields):
    if fields.get("materialBom"):
        return quote_bom.standard(fields["materialBom"])
    if fields.get("salesAssembly"):
        return fields["salesAssembly"]["standard"]
    door = AE_POLICY["doors"].get(fields.get("model"))
    if fields.get("kind") != "cabinet" or not door or not positive(fields.get("height")):
        return []
    height = float(fields["height"])
    parts = [
        {"code": part["code"], "name": part["name"], "perUnit": part[door]}
        for part in material_standards.policy_rows()
        if door in part and material_standards.applies_at(part, height)
    ]
    # Non-BOM selection shows the same one-for-one kit. A frozen BOM above
    # already resolves explicit omissions and has its own price rows.
    eyes = next((p["perUnit"] for p in parts if p["code"] == material_standards.fix.RING), 0)
    if eyes:
        parts.append(dict(AE_POLICY["liftingPlate"], perUnit=eyes))
    return parts


def uploaded_files(header, parts, limit):
    items = header.get("files")
    need(isinstance(items, list) and 0 < len(items) <= limit, "请选择原件。")
    uploads = []
    for item in items:
        name = string(item.get("name"), 450)
        content = parts.pop(item.get("part"), None)
        need(name and content, "文件内容为空。")
        uploads.append((name, content))
    need(not parts, "存在未关联的原件。")
    return uploads


def add_originals(db, qid, lid, header, parts, *, replace_id=None):
    doc = documents(db, qid)
    need(not doc["hasOfficialVersion"], "此报价已有正式版本，不能更改原图。", 409)
    review = doc.get("review")
    require_review_editable(review)
    line = next((item for item in doc["lines"] if item["key"] == lid), None)
    need(line, "明细不存在。", 404)
    need(
        (review or line["status"] != "submitted")
        and type(header.get("revision")) is int
        and line["revision"] == header["revision"],
        "此明细已更新或已提交，请重新载入。",
        409,
    )
    items = header.get("files")
    staged = header.get("draftDrawingIds", [])
    need(
        isinstance(items, list) and isinstance(staged, list) and 0 < len(items) + len(staged) <= 100,
        "请选择原件。",
    )
    revision = string(header.get("revisionLabel"), 80)
    replaced = None
    if replace_id is not None:
        replaced = next((item for item in line["files"] if item["id"] == replace_id), None)
        need(replaced, "该图纸已替换或不属于此明细，请刷新后重试。", 409)
        need(len(items) == 1 and not staged, "每次请选择一份新图纸。")
        revision = revision or replaced.get("revisionLabel") or line["revisionLabel"]
    uploads = [(string(item.get("name"), 450), parts.get(item.get("part")))
               for item in items if isinstance(item, dict) and isinstance(item.get("part"), str)]
    need(len(uploads) == len(items) and all(name and content for name, content in uploads), "文件内容为空。")
    for file_id in staged:
        drawing = db.execute(
            "SELECT meta,content FROM draft_drawings WHERE id=? AND quote_id=? AND company=? AND owner=?",
            (uid(file_id), qid, COMPANY, db.owner),
        ).fetchone()
        need(drawing, "待关联图纸已变化，请刷新报价后重试。", 409)
        uploads.append((json.loads(drawing["meta"])["name"], drawing["content"]))
    engineering.before_new_originals(db, doc, line, revision, uploads)
    for item in items:
        need(isinstance(item, dict) and isinstance(item.get("part"), str), "原件信息无效。")
        name = string(item.get("name"), 450)
        original = parts.pop(item.get("part"), None)
        need(name and original, "文件内容为空。")
        if replaced:
            need(Path(name).suffix.lower() in {".pdf", ".dwg", ".dxf", ".step", ".stp", ".png", ".jpg", ".jpeg", ".webp"},
                 "请选择 PDF、图片或 CAD 原件。")
            need(len(original) <= 50 * 1024 * 1024, "新图纸不得超过 50 MiB。", 413)
        content = workspace_assets.save(db, "files", original)
        fid = str(uuid.uuid4())
        meta = {
            "id": fid,
            "name": name,
            "size": len(original),
            "revisionLabel": revision,
            "sha256": hashlib.sha256(original).hexdigest(),
        }
        if replaced and replaced.get("importPath"):
            meta["importPath"] = replaced["importPath"]
        db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (fid, qid, lid, encoded(meta), content))
        if replaced:
            previous = {**replaced, "supersededBy": fid}
            db.execute("UPDATE files SET meta=? WHERE id=? AND quote_id=? AND line_id=?",
                       (encoded(previous), replace_id, qid, lid))
    need(not parts, "存在未关联的原件。")
    for file_id in staged:
        attach_draft_drawing(db, qid, lid, uid(file_id), revision or line["revisionLabel"])
    seed = json.loads(
        db.execute("SELECT seed FROM lines WHERE quote_id=? AND id=?", (qid, lid)).fetchone()[0]
    )
    if revision:
        seed["revisionLabel"] = revision
    state = "missing" if line["status"] == "missing" else "draft"
    fields = line["fields"].copy()
    if "unitPriceCents" in line:
        fields["reviewUnitPriceCents"] = line["unitPriceCents"]
    if replaced:
        fields["evidence"] = {key: point for key, point in fields.get("evidence", {}).items()
                              if point["file"] != replace_id}
        if fields.get("drawingCheck", {}).get("file") == replace_id:
            fields.pop("drawingCheck", None)
    elif revision and revision != line["revisionLabel"]:
        fields["evidence"] = {}
        fields.pop("drawingCheck", None)
    db.execute(
        "UPDATE lines SET seed=?,fields=?,status=?,revision=revision+1,updated=? WHERE quote_id=? AND id=?",
        (encoded(seed), encoded(fields), state, now(), qid, lid),
    )
    return documents(db, qid)


def submit(db, qid, data, *, automatic=False):
    doc = documents(db, qid)
    quote_customers.guard_submission(db, COMPANY, doc, check_owner=automatic)
    require_review_editable(doc.get("review"))
    selected = data.get("lines")
    need(isinstance(selected, list) and 0 < len(selected) <= len(doc["lines"]), "请选择已确认的明细。")
    by_key = {line["key"]: line for line in doc["lines"]}
    seen = set()
    for item in selected:
        need(isinstance(item, dict), "提交范围无效。")
        key = uid(item.get("key"))
        line = by_key.get(key)
        need(line and key not in seen, "明细不属于本单或重复。")
        seen.add(key)
        version = item.get("revision")
        need(type(version) is int and line["revision"] == version, "选型版本已变化，请重新核对。", 409)
        if line["status"] == "submitted":
            continue
        need(line["status"] == "confirmed", "只有已确认的明细可提交核算。", 409)
        checked_fields(line["fields"], {x["id"] for x in line["files"]}, True)
        quote_bom.require_handoff(line["fields"])
        review, transferred_files = engineering.costing_review(db, qid, line)
        if not review:
            primary = quote_main_drawing(line)
            if primary:
                transferred_files = [primary, *(f for f in transferred_files if f["id"] != primary["id"])]
        rid = str(uuid.uuid4())
        at = now()
        snapshot = {
            k: doc[k]
            for k in (
                "id",
                "code",
                "customer",
                "customerId",
                "contactId",
                "subject",
                "owner",
                "company",
                "originInquiryId",
                "project",
                "source",
                "due",
            )
            if k in doc
        }
        snapshot.update(
            {
                "line": {
                    **{key: value for key, value in line.items()
                       if key not in ("engineering", "engineeringHistory", "sourceOrder")},
                    "files": transferred_files,
                },
                "receipt": rid,
                "received": at,
                "receiver": "核算岗",
                "standardParts": standard_parts(line["fields"]),
                "ruleVersion": ("BOM V" + str(line["fields"]["materialBom"]["revision"])
                                if line["fields"].get("materialBom") else
                                line["fields"].get("salesAssembly", {}).get("source", AE_POLICY["version"])),
            }
        )
        if review:
            snapshot["technicalReview"] = review
        old = db.execute("SELECT revision FROM costing WHERE quote_id=? AND line_id=?", (qid, key)).fetchone()
        if old:
            # A return may replace the drawing and require a second technical
            # sign-off. Archive the exact receipt in the same transaction.
            need(doc.get("review") and version > old["revision"], "该明细已有核算记录，请刷新后核对图版。", 409)
            db.execute("""INSERT INTO costing_history(id,quote_id,line_id,revision,snapshot,received)
                          SELECT id,quote_id,line_id,revision,snapshot,received FROM costing
                          WHERE quote_id=? AND line_id=?""", (qid, key))
            db.execute("""UPDATE costing SET id=?,revision=?,snapshot=?,received=?
                          WHERE quote_id=? AND line_id=?""", (rid, version, encoded(snapshot), at, qid, key))
        else:
            db.execute("INSERT INTO costing VALUES(?,?,?,?,?,?)", (rid, qid, key, version, encoded(snapshot), at))
        if db.principal:
            accounts.audit(db, db.principal.id if automatic else db.owner,
                           "自动转入核算" if automatic else "提交核算", rid)
        db.execute(
            "UPDATE lines SET status='submitted',updated=? WHERE quote_id=? AND id=?", (at, qid, key)
        )
    return documents(db, qid)


def route_reviewed_line_to_costing(db, task):
    """Forward the confirmed line from the technical review just completed."""
    qid, lid = task["quote_id"], task["line_id"]
    row = db.execute("""SELECT q.owner, l.revision, l.status FROM quotes q JOIN lines l ON l.quote_id=q.id
                        WHERE q.company=? AND q.id=? AND l.id=?""", (COMPANY, qid, lid)).fetchone()
    if task["state"] != "done" or not row or row["status"] != "confirmed" or row["revision"] != task["input_revision"]:
        return False
    owner, team_read = db.owner, db.team_read
    db.owner, db.team_read = row["owner"], False
    db.execute("SAVEPOINT automatic_costing")
    try:
        submit(db, qid, {"lines": [{"key": lid, "revision": row["revision"]}]}, automatic=True)
        return True
    except Problem:
        db.execute("ROLLBACK TO automatic_costing")
        if db.principal:
            accounts.audit(db, db.principal.id, "核对已完成 · 待补齐核算资料", qid)
        return False
    finally:
        db.execute("RELEASE automatic_costing")
        db.owner, db.team_read = owner, team_read


def sales_response(documents):
    for doc in documents if isinstance(documents, list) else [documents]:
        lines = [doc["line"]] if "line" in doc else doc.get("lines", [])
        for line in lines:
            line["fields"].pop("salesPriceSnapshot", None)
            if line["fields"].get("materialBom"):
                line["fields"]["materialBom"] = material_bom.visible(line["fields"]["materialBom"], False)
            for item in line["fields"].get("salesAssembly", {}).get("innerHardware", ()):
                item.pop("saleCents", None)
            for group in line["fields"].get("catalogParts", {}).values():
                for item in group:
                    price_library.hide_prices(item)
    return documents


def deleted_draft_token(db, qid):
    row = db.execute(
        "SELECT token FROM deleted_quote_drafts WHERE company=? AND owner=? AND id=?", (COMPANY, db.owner, qid)
    ).fetchone()
    return row["token"] if row else None


def draft_deletion(db, qid):
    need(not deleted_draft_token(db, qid), "此报价草稿已删除。", 410)
    quote = db.execute("SELECT company,owner,header FROM quotes WHERE id=?", (qid,)).fetchone()
    need(not quote or (quote["company"], quote["owner"]) == (COMPANY, db.owner), "无权删除此报价。", 403)
    need(
        not db.execute("SELECT 1 FROM quote_versions WHERE quote_id=?", (qid,)).fetchone(),
        "报价已有正式版本，不能删除。", 409,
    )
    need(not latest_review(db, qid), "报价已有审核记录，不能删除。", 409)
    need(not engineering.quote_statuses(db, qid), "已有技术交接记录，不能删除整份报价。", 409)
    need(not quote_technical_costing.active(db, COMPANY, qid),
         "报价已有技术核算申请，不能删除或清空。", 409)
    lines = list(db.execute(
        "SELECT id,revision,status FROM lines WHERE quote_id=? ORDER BY ordinal", (qid,)
    ))
    need(
        all(line["status"] in ("draft", "confirmed", "missing") for line in lines)
        and not db.execute("SELECT 1 FROM costing WHERE quote_id=?", (qid,)).fetchone(),
        "已有明细提交核算，不能删除整份报价。", 409,
    )
    # Product edits, attached drawings and costing handoffs all advance the line revision.
    versions = [{"key": line["id"], "revision": line["revision"]} for line in lines]
    staged = [file["id"] for file in list_draft_drawings(db, qid)]
    token = hashlib.sha256(encoded([qid, quote["header"] if quote else None, versions, staged]).encode()).hexdigest()
    return {"token": token, "lines": versions, "recoverable": bool(quote)}


def delete_draft(db, qid, data):
    token = data.get("token")
    need(isinstance(token, str) and re.fullmatch(r"[0-9a-f]{64}", token), "请先核对待删除的草稿。", 400)
    if deleted_draft_token(db, qid) == token:
        return {"id": qid}
    need(draft_deletion(db, qid)["token"] == token, "报价已更新，请刷新后重新确认删除。", 409)
    registered = db.execute("SELECT 1 FROM quotes WHERE id=? AND company=? AND owner=?",
                            (qid, COMPANY, db.owner)).fetchone()
    if registered:
        quote_ledger.change_state(db, qid, "trash")
        quote_ledger.log(db, qid, "移入回收站", "active", "trash")
    else:
        db.execute("DELETE FROM draft_drawings WHERE quote_id=? AND company=? AND owner=?",
                   (qid, COMPANY, db.owner))
    db.execute("INSERT INTO deleted_quote_drafts VALUES(?,?,?,?)", (COMPANY, db.owner, qid, token))
    return {"id": qid}


def clear_draft_contents(db, qid, data):
    quote = quote_ledger.record(db, COMPANY, qid, False)
    need(quote["state"] == "active", "只有日常报价中的草稿可以清空。", 409)
    check = draft_deletion(db, qid)
    need(data.get("token") == check["token"], "报价已更新，请刷新后重新确认清空。", 409)

    header = json.loads(quote["header"])
    settings = header.get("draftQuoteOutput", {})
    header["draftQuoteOutput"] = {"revision": settings.get("revision", 0) + 1, "edits": {}}
    if "costFreightSetting" in header:
        header["costFreightSetting"] = {"version": header["costFreightSetting"]["version"] + 1, "unitCents": {}}
    header.pop("draftQuoteGenerated", None)
    db.execute("DELETE FROM files WHERE quote_id=?", (qid,))
    db.execute("DELETE FROM lines WHERE quote_id=?", (qid,))
    db.execute("DELETE FROM draft_drawings WHERE quote_id=? AND company=? AND owner=?", (qid, COMPANY, db.owner))
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    quote_ledger.log(db, qid, "清空报价内容", str(len(check["lines"])), "0")
    return documents(db, qid)


def latest_review(db, qid):
    return db.execute(
        "SELECT * FROM quote_review_rounds WHERE quote_id=? ORDER BY round DESC LIMIT 1", (qid,)
    ).fetchone()


def revision_sheet_source(doc, round_):
    return {
        "round": round_,
        "lines": [{key: line[key] for key in ("key", "revision")} for line in doc["lines"]],
        "outputRevision": doc.get("draftQuoteOutput", {}).get("revision", 0),
    }


def adjust_frozen_audit(audit, factor, prices):
    def discount(cents):
        return int((Decimal(cents) * Decimal(str(factor))).quantize(Decimal(1), rounding=ROUND_HALF_UP))

    changed = factor != audit["factor"]
    audit["factor"] = factor
    if changed or "cabinet" in prices:
        audit["cabinetCents"] = prices.get("cabinet", audit["cabinetCents"])
        audit["cabinetDiscountedCents"] = discount(audit["cabinetCents"])
    for part in audit["attachments"]:
        key = "attachment:" + part["id"]
        if changed or key in prices:
            amount = prices.get(key, part["amountCents"])
            part["amountCents"] = amount
            part["discountedCents"] = discount(amount) if part["discountable"] else amount


def revision_with_audit(db, doc):
    snapshot = revision_snapshot(db, doc)
    prior = json.loads(latest_review(db, doc["id"])["previous_snapshot"])
    fields = {line["key"]: line["fields"] for line in prior["lines"]}
    # Carry only matching frozen specifications. Never read new catalog prices into old sheets.
    for line in snapshot["lines"]:
        key = line["key"]
        audit = prior.get("priceAudit", {}).get(key)
        if audit and fields.get(key) == line["fields"]:
            factor = snapshot.get("productDiscountFactors", {}).get(key, audit["factor"])
            adjust_frozen_audit(audit, factor, {})
            snapshot.setdefault("priceAudit", {})[key] = audit
    return snapshot


def review_quote_sheet(qid, snapshot, round_, version, date, status):
    lines = []
    for line in snapshot["lines"]:
        fields = line["fields"]
        dimensions = [fields.get(key) or "" for key in ("width", "depth", "height")]
        amount = quote_flow.review_total([line])
        need(amount is not None, "报价单价或数量不完整，请核对后重试。", 409)
        lines.append({
            "key": line["key"], "name": line["name"], "quantity": float(fields["quantity"]), "unit": fields["unit"],
            "specification": " × ".join(dimensions) if all(dimensions) else fields.get("model", ""),
            "unitPriceCents": line["unitPriceCents"], "amountCents": amount, "note": fields.get("quoteRemark") or "",
            "productKind": fields.get("kind"),
            "discountable": fields.get("kind") != "accessory" or bool(fields.get("accessoryDiscountable")),
        })
    freight = snapshot.get("freightCents", 0)
    return {
        "quoteId": qid, "code": snapshot["code"], "customer": snapshot["customer"],
        "round": round_, "version": version, "status": status, "date": date,
        "freightCents": freight, "productFreightCents": snapshot.get("productFreightCents", {}),
        "productDiscountFactors": snapshot.get("productDiscountFactors", {}),
        "discountFactor": snapshot.get("discountFactor"),
        "priceAudit": snapshot.get("priceAudit", {}),
        "lines": lines, "amountCents": freight + sum(line["amountCents"] for line in lines),
    }


def generate_revision_quote_sheet(db, qid, data):
    quote = record(db, qid)
    need(quote["owner"] == db.owner, "仅报价负责人可重新生成报价单。", 403)
    doc = documents(db, qid)
    review = doc.get("review")
    need(review and review["status"] == "revision", "当前报价不在退回修改阶段。", 409)
    expected = revision_sheet_source(doc, review["round"])
    edits = data.get("edits", [])
    need(isinstance(edits, list) and {k: v for k, v in data.items() if k != "edits"} == expected,
         "报价已更新，请刷新后重新生成报价单。", 409)
    need(review["totalCents"] is not None and doc["lines"] and
         all(line["status"] in ("confirmed", "submitted") for line in doc["lines"]),
         "请先保存修改并核对选型及拟报单价。", 409)
    if edits:
        save_quote_output(db, qid, {"revision": expected["outputRevision"], "reviewSource": expected,
                                    "edits": edits}, revision_sheet=True)
        quote = record(db, qid)
        doc = documents(db, qid)
        review = doc["review"]
        expected = revision_sheet_source(doc, review["round"])
    sheet = review_quote_sheet(qid, revision_with_audit(db, doc), review["round"], review["version"], now(), "revision-preview")
    sheet["reviewSource"] = expected
    for item, line in zip(sheet["lines"], doc["lines"]):
        item["revision"] = line["revision"]
    result = {"sheet": sheet}
    # Opening an unchanged return must not qualify it for resubmission.
    if review["ready"]:
        generation_id = str(uuid.uuid4())
        header = json.loads(quote["header"])
        header["revisionQuoteGenerated"] = {**expected, "id": generation_id}
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
        result["generationId"] = review["generationId"] = generation_id
    if edits:
        result["document"] = doc
    return result


def previous_review_quote_sheet(db, qid):
    record(db, qid)
    review = latest_review(db, qid)
    prior = db.execute(
        """SELECT round,version,submitted_at,submitted_snapshot FROM quote_review_rounds
           WHERE quote_id=? AND round<? AND submitted_at IS NOT NULL AND submitted_snapshot IS NOT NULL
           ORDER BY round DESC LIMIT 1""", (qid, review["round"]),
    ).fetchone() if review else None
    need(prior, "暂无上一轮送审报价单。", 404)
    sheet = review_quote_sheet(qid, json.loads(prior["submitted_snapshot"]), prior["round"], prior["version"],
                               prior["submitted_at"], "review-history")
    doc = documents(db, qid)
    if not doc["review"]["changed"] and not review["submitted_at"] and doc["ownerId"] == db.owner:
        sheet["reviewSource"] = revision_sheet_source(doc, review["round"])
    return sheet


def own_quote_review_states(db):
    rows = db.execute(
        """SELECT q.id, r.round,
                  CASE WHEN EXISTS(SELECT 1 FROM quote_versions v WHERE v.quote_id=q.id AND 'V'||v.number=r.version) THEN 'approved'
                       WHEN r.submitted_at IS NOT NULL THEN 'approval'
                       ELSE 'revision' END AS status
           FROM quotes q JOIN quote_review_rounds r ON r.quote_id=q.id
           WHERE q.company=? AND q.owner=?
             AND coalesce(json_extract(q.header,'$.draftVersion'),r.version)=r.version
             AND r.round=(SELECT MAX(s.round) FROM quote_review_rounds s WHERE s.quote_id=q.id)
             AND NOT EXISTS(SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=q.id AND s.state='trash')""",
        (COMPANY, db.owner),
    )
    return [dict(row) for row in rows]


def own_engineering_review_states(db, team):
    """Lightweight owner-only poll. Do not load proposals, models or drawings."""
    rows = db.execute(
        """SELECT q.id, l.id AS line, t.id AS task, t.input_revision AS inputRevision,
                  c.id AS change, c.state
           FROM engineering_configuration_changes c
           JOIN engineering_tasks t ON t.id=c.task_id
           JOIN quotes q ON q.id=t.quote_id
           JOIN lines l ON l.quote_id=q.id AND l.id=t.line_id
           WHERE c.state IN ('pending','applying') AND t.state='working' AND l.status='confirmed'
             AND c.company=? AND t.company=? AND q.company=? AND q.owner=?
             AND t.version=c.base_version AND l.revision=t.input_revision AND t.input_revision=c.base_input_revision
             AND (? IS NULL OR EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=?))
             AND json_extract(q.header,'$.directFlow.documentId') IS NULL
             AND NOT EXISTS(SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=q.id AND s.state='trash')""",
        (COMPANY, COMPANY, COMPANY, db.owner, team, team),
    )
    return [dict(row) for row in rows]


def pricing_series(fields):
    if fields.get("kind") == "accessory":
        return "ACCESSORY"
    code = fields.get("series") or (fields.get("model") if fields.get("kind") == "cabinet" else "")
    return re.sub(r"_(?:SINGLE|DOUBLE)$", "", string(code, 100).upper())


def saved_product_discount(pricing, key, series):
    legacy = pricing.get("productDiscountFactors", {}).get(key, pricing.get("discountFactor"))
    factors = pricing.get("seriesDiscountFactors", {})
    if series in quick_quote.AE_FACE_SERIES and "AE" in factors:
        return factors["AE"]
    return factors.get(series, legacy)


def quote_main_drawing(line, preferred=None):
    """Resolve only within this line's frozen drawing revision, preserving every attachment."""
    files = [f for f in line.get("files") or [] if f.get("id") and not f.get("supersededBy")]
    revision = (line.get("revisionLabel") or "").strip().casefold()
    if "revisionLabel" in line:
        files = [f for f in files if (f.get("revisionLabel") or "").strip().casefold() == revision]
    elif len({(f.get("revisionLabel") or "").strip().casefold() for f in files}) > 1:
        return {}
    originals = [f for f in files if not f.get("engineeringSupplement")]
    chosen = next((f for f in files if f["id"] == preferred), None)
    if chosen:
        # Engineering also marks a verified, byte-identical restoration as a supplement.
        if not chosen.get("engineeringSupplement") or (
            chosen.get("sha256") and any(f.get("sha256") == chosen["sha256"] for f in originals)
        ):
            return chosen
    return originals[0] if originals else {}


def same_reviewed_selection(line, previous):
    # A price-only edit advances the optimistic line revision but does not
    # invalidate the approved choice among drawings of the very same version.
    return previous and all(line.get(k) == previous.get(k) for k in ("revisionLabel", "files", "fields"))


def drawing_receipt(db, qid, line):
    # Original receipts freeze the verified primary first, irrespective of the
    # upload order. Limit legacy lookups to this product and drawing revision.
    receipt = db.execute(
        """SELECT snapshot FROM costing_receipts
           WHERE quote_id=? AND line_id=? AND json_extract(snapshot, '$.technicalReview.id') IS NOT NULL
             AND lower(json_extract(snapshot, '$.technicalReview.drawingRevision'))=lower(?)
           ORDER BY revision DESC LIMIT 1""",
        (qid, line["key"], line.get("revisionLabel") or ""),
    ).fetchone()
    return json.loads(receipt[0]) if receipt else None


def revision_snapshot(db, doc):
    previous = json.loads(latest_review(db, doc["id"])["previous_snapshot"])
    prior_lines = {line["key"]: line for line in previous["lines"]}
    snapshot = review_snapshot(doc, previous)
    for line, item in zip(doc["lines"], snapshot["lines"]):
        review = line.get("engineering")
        prior = prior_lines.get(line["key"])
        unchanged = same_reviewed_selection(line, prior)
        if unchanged and "originalFileId" not in prior:
            # A pre-upgrade return has no primary ID. Resolve it before freezing
            # the next round, even when the sales edit only changed the price.
            item["originalFileId"] = approved_drawing(db, doc["id"], prior).get("id")
        if not review:
            continue
        if review["state"] == "done" and review["inputRevision"] == line["revision"]:
            engineering.costing_review(db, doc["id"], line)
            item["originalFileId"] = quote_main_drawing(line, review["originalFileId"]).get("id")
            continue
        if review["state"] in ("superseded", "done") and review.get("conclusion"):
            if unchanged and item.get("originalFileId") == review["originalFileId"]:
                continue
            # A replacement drawing may already have its own technical receipt
            # even though the previous supervisor round still refers to R2.
            receipt = drawing_receipt(db, doc["id"], line)
            if (receipt and receipt["technicalReview"]["id"] == review["id"]
                    and receipt["line"]["fields"] == line["fields"]
                    and (receipt["line"].get("files") or [{}])[0].get("id") == review["originalFileId"]
                    and quote_main_drawing(line, review["originalFileId"]).get("id") == review["originalFileId"]):
                item["originalFileId"] = review["originalFileId"]
                continue
        engineering.costing_review(db, doc["id"], line)
    return snapshot


def review_snapshot(doc, previous=None):
    pricing = doc.get("draftQuoteOutput", {})
    freight = quote_flow.draft_freight_total(pricing)
    discounts = dict(pricing.get("productDiscountFactors", {}))
    series_factors = pricing.get("seriesDiscountFactors", {})
    prior_lines = {line["key"]: line for line in (previous or {}).get("lines", [])}
    lines = []
    for line in doc["lines"]:
        series = pricing_series(line["fields"])
        if series == "ACCESSORY" and not line["fields"].get("accessoryDiscountable"):
            discounts[line["key"]] = 1
        elif series in series_factors or (series in quick_quote.AE_FACE_SERIES and "AE" in series_factors):
            discounts[line["key"]] = saved_product_discount(pricing, line["key"], series)
        review = line.get("engineering") or {}
        preferred = None
        if (review.get("state") == "done" and review.get("inputRevision") == line.get("revision")
                and (review.get("drawingRevision") or "").casefold() == (line.get("revisionLabel") or "").casefold()):
            preferred = review.get("originalFileId")
        elif same_reviewed_selection(line, prior_lines.get(line["key"])):
            preferred = prior_lines[line["key"]].get("originalFileId")
        item = {key: line.get(key) for key in ("key", "name", "fields", "unitPriceCents", "files", "revisionLabel")}
        item["originalFileId"] = quote_main_drawing(line, preferred).get("id")
        lines.append(item)
    return {
        "code": doc["code"], "customer": doc["customer"],
        **({"selectionRevisionOf": doc["copiedVersionId"]} if doc.get("draftVersion") else {}),
        **({"freightCents": freight} if freight else {}),
        **({"productFreightCents": pricing["productFreightCents"]} if pricing.get("productFreightCents") else {}),
        **({"productDiscountFactors": discounts} if discounts else {}),
        **({"discountFactor": pricing["discountFactor"]} if "discountFactor" in pricing else {}),
        "lines": lines,
    }


def record_review_return(db, qid, version, reason, reviewer):
    """Record the review decision supplied by the workspace operator."""
    doc = documents(db, qid)
    current = latest_review(db, qid)
    need(not current or current["submitted_at"], "此报价已退回修改。", 409)
    need(not db.execute("SELECT 1 FROM quote_versions WHERE quote_id=?", (qid,)).fetchone(),
         "已批准报价需通过修订处理。", 409)
    version, reason, reviewer = string(version, 80), string(reason, 2000), string(reviewer, 100)
    need(version and reason and reviewer, "请提供退回版本、审核人和退回意见。")
    db.execute(
        "INSERT INTO quote_review_rounds(quote_id,round,version,reason,reviewer,returned_at,previous_snapshot) "
        "VALUES(?,?,?,?,?,?,?)",
        (qid, current["round"] + 1 if current else 1, version, reason, reviewer, now(),
         encoded(review_snapshot(doc))),
    )
    return documents(db, qid)


def apply_review_nature(output, data):
    # Older clients submit without this field. Preserve their saved output settings.
    if "orderNature" in data:
        need(data["orderNature"] in ("INTERNAL", "EXTERNAL"), "请选择内部或外部。")
        output["orderNature"] = data["orderNature"]


def resubmit_quote_review(db, qid, data):
    doc = documents(db, qid)
    quote_customers.guard_submission(db, COMPANY, doc)
    review = doc.get("review")
    need(review and type(data.get("round")) is int and data["round"] == review["round"],
         "审核记录已变化，请刷新报价。", 409)
    revisions = data.get("lines")
    need(isinstance(revisions, list) and len(revisions) == len(doc["lines"])
         and all(isinstance(item, dict) and type(item.get("revision")) is int for item in revisions),
         "提交范围无效。")
    need({uid(item.get("key")): item["revision"] for item in revisions}
         == {line["key"]: line["revision"] for line in doc["lines"]},
         "报价已更新，请刷新并核对修改。", 409)
    if review["status"] == "approval":
        if "orderNature" in data:
            saved = doc.get("draftQuoteOutput", {}).get("orderNature")
            need(data["orderNature"] in ("INTERNAL", "EXTERNAL"), "请选择内部或外部。")
            need(data["orderNature"] == saved, "报价已提交审核，订单性质与本次提交不一致，请刷新。", 409)
        return doc
    need(not doc["hasOfficialVersion"],
         "报价已有正式版本，请刷新。", 409)
    need(review["ready"], "请保存修改并核对整单选型和报价单价。", 409)
    if review["quick"] or "generationId" in data:
        generation_id = review.get("generationId")
        need(generation_id and data.get("generationId") == generation_id, "请先重新生成并核对当前报价单。", 409)
    for line in doc["lines"]:
        quote_bom.guard_price(line["fields"])
        if line["fields"].get("kind") != "accessory":
            quick_quote.check_catalog_sales(db, COMPANY, line["fields"])
        if review["quick"]:
            check_sales_review_fields(db, line["fields"])
        else:
            checked_fields(line["fields"], {file["id"] for file in line["files"]}, True)
    if "orderNature" in data:
        header = json.loads(record(db, qid)["header"])
        output = header.setdefault("draftQuoteOutput", {"revision": 0, "edits": {}})
        apply_review_nature(output, data)
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
        doc["draftQuoteOutput"] = output
    db.execute(
        "UPDATE quote_review_rounds SET submitted_at=?,submitted_snapshot=? WHERE quote_id=? AND round=?",
        (now(), encoded(revision_with_audit(db, doc)), qid, review["round"]),
    )
    return documents(db, qid)


def require_review_editable(review):
    need(not review or review["status"] != "approval", "报价正在审核，送审内容只读。", 409)


def check_sales_review_fields(db, fields):
    if fields.get("kind") == "accessory":
        quick_quote.standalone_accessory_price(db, COMPANY, fields)
        return
    quote_bom.guard_price(fields)
    need(fields.get("series") in quick_quote.AE_FACE_SERIES, "请选择可核价的产品系列。")
    quick_quote.cabinet_material(fields)
    for key, label in quick_quote.DIMENSIONS:
        quick_quote.positive_field(fields, key, label)
    quantity = quick_quote.positive_field(fields, "quantity", "数量")
    need(quantity == int(quantity) and fields.get("unit") == "台", "柜体数量须按台填写正整数。")


def require_reviewed_configuration(saved, fields):
    keys = ("kind", "model", "doorHinge", "frontDoor", "doorLock", "innerEquipment",
            "width", "height", "depth", "sheetStock", "quantity", "unit")
    if "mountMaterial" in saved or "mountMaterial" in fields:
        keys += ("cabinetMaterial", "mountMaterial", "material", "thickness")
    configuration_matches = all(fields.get(key) == saved.get(key) for key in keys)
    parts_match = all(fields.get("catalogParts", {}).get(kind, []) == saved.get("catalogParts", {}).get(kind, [])
                      for kind in price_library.MODEL_KINDS)
    need(configuration_matches and parts_match, "技术核对后的配置有变更，请先重新交技术核对。", 409)


def prepared_sales_lines(db, doc, submitted, *, confirm=False):
    for line, item in calculation_rows(doc, submitted):
        # Auto-handoff locks the saved configuration. Reject conflicting client input before using it.
        if line.get("engineering") and line["status"] == "submitted" and "configuration" in item:
            supplied = item["configuration"]
            need(isinstance(supplied, dict), "报价配置无效。请刷新后重试。", 409)
            requested = selection_fields(db, doc["id"], line, supplied, bind=False)
            require_reviewed_configuration(line["fields"], requested)
        configuration = line["fields"] if line["status"] == "submitted" else item.get("configuration")
        need(isinstance(configuration, dict), "报价配置无效。请刷新后重试。", 409)
        quote_bom.guard_price(line["fields"])
        fields = selection_fields(db, doc["id"], line, configuration, confirm and line["status"] != "submitted",
                                  freeze=True)
        fields = quote_temporary_prices.prepare(db, COMPANY, line, fields, configuration, confirm=confirm, at=now())
        quote_remarks.set_remark(fields, configuration, line["fields"])
        if fields["kind"] != "accessory":
            fields["unit"] = "台"
        check_sales_review_fields(db, fields)
        priced_fields = {**fields, "accessories": fields["catalogParts"].get("accessory", []),
                         "purchased": fields["catalogParts"].get("auxiliary", [])}
        yield line, {"fields": priced_fields, "factor": item["factor"]}


def sales_result_unit_cents(row):
    return int((Decimal(str(row["amount"])) * 100 / row["quantity"]).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def submit_sales_review(db, qid, data):
    quote = record(db, qid)
    doc = documents(db, qid)
    quote_customers.guard_submission(db, COMPANY, doc)
    need(not doc.get("review") and not doc["hasOfficialVersion"],
         "当前报价已进入审核或已有批准版本。", 409)
    need(doc["ownerId"] == db.owner, "只能提交本人负责的报价。", 403)
    if quote_batches.split_for_review(db, quote, doc, data, issue_quote_code, now()):
        quote = record(db, qid)
        doc = documents(db, qid)
    settings = doc.get("draftQuoteOutput", {})
    need(type(data.get("outputRevision")) is int and settings.get("revision", 0) == data["outputRevision"],
         "报价单已更新，请重新核对后提交。", 409)
    if "generatedAt" in data:
        generated = doc.get("draftQuoteGenerated", {})
        need(generated.get("at") == data["generatedAt"]
             and generated.get("lines") == [{"key": line["key"], "revision": line["revision"]} for line in doc["lines"]]
             and generated.get("outputRevision", 0) == settings.get("revision", 0),
             "请按当前明细重新生成报价单后再提交。", 409)
    apply_review_nature(settings, data)
    checked = list(prepared_sales_lines(db, doc, data.get("lines")))
    for line, _ in checked:
        if line.get("engineering"):
            engineering.costing_review(db, qid, line)
    result = quick_quote.calculate_sales(db, COMPANY, checked)
    at = now()
    for (line, item), row in zip(checked, result["lines"]):
        fields = {key: value for key, value in item["fields"].items() if key not in ("accessories", "purchased")}
        if selection_price_changed(doc, line["fields"], fields):
            sales_lock_prices.clear_price({"draftQuoteOutput": settings}, line["key"], fields)
        edits = settings.get("edits", {}).get(line["key"], {})
        unit = sales_result_unit_cents(row)
        fields["reviewUnitPriceCents"] = edits.get("unitPriceCents", unit)
        if "note" in edits:
            fields["quoteRemark"] = edits["note"]
            fields["quoteRemarkManual"] = True
        if line.get("engineering"):
            require_reviewed_configuration(line["fields"], fields)
        if line["status"] == "submitted" or line.get("engineering"):
            db.execute("UPDATE lines SET fields=?,updated=? WHERE quote_id=? AND id=?",
                       (encoded(fields), at, qid, line["key"]))
        else:
            db.execute("UPDATE lines SET fields=?,status='confirmed',revision=revision+1,reason='',updated=? WHERE quote_id=? AND id=?",
                       (encoded(fields), at, qid, line["key"]))
    updated = documents(db, qid)
    need(quote_flow.review_total(updated["lines"], quote_flow.draft_freight_total(settings)) is not None, "整单报价金额无效。")
    header = json.loads(quote["header"])
    product_discounts = {
        line["key"]: item["factor"] if item["fields"]["kind"] != "accessory"
        or item["fields"].get("accessoryDiscountable") else 1 for line, item in checked
    }
    header["draftQuoteOutput"] = {"revision": 0, "edits": {}, **settings, "productDiscountFactors": product_discounts}
    snapshot = review_snapshot({**updated, "draftQuoteOutput": header["draftQuoteOutput"]})
    snapshot["priceAudit"] = result["priceAudit"]
    for key, audit in result["priceAudit"].items():
        prices = settings.get("edits", {}).get(key, {}).get("componentPrices", {})
        if prices:
            adjust_frozen_audit(audit, audit["factor"], prices)
    header["salesApprovalFlow"] = True
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    encoded_snapshot = encoded(snapshot)
    previous = latest_review(db, qid)
    next_round = previous["round"] + 1 if previous else 1
    db.execute("INSERT INTO quote_review_rounds(quote_id,round,version,reason,reviewer,returned_at,"
               "previous_snapshot,submitted_at,submitted_snapshot) VALUES(?,?,?,?,?,?,?,?,?)",
               (qid, next_round, doc.get("draftVersion", "V1"), "", "", at, encoded_snapshot, at, encoded_snapshot))
    if db.principal:
        accounts.audit(db, db.owner, "提交报价审批", qid)
    return documents(db, qid)


def save_confirmed_configurations(db, doc, checked, at):
    revisions = []
    changed_locks = {}
    for line, item in checked:
        revision = line["revision"]
        fields = {key: value for key, value in item["fields"].items() if key not in ("accessories", "purchased")}
        original = line["fields"]
        before_parts = {kind: parts for kind, parts in original.get("catalogParts", {}).items() if parts}
        after_parts = {kind: parts for kind, parts in fields["catalogParts"].items() if parts}
        changed = {**fields, "catalogParts": after_parts} != {**original, "catalogParts": before_parts}
        if line["status"] != "submitted" and (line["status"] != "confirmed" or changed):
            if selection_price_changed(doc, original, fields):
                changed_locks[line["key"]] = fields
            if line.get("engineering"):
                engineering.before_selection_change(db, doc["id"], line["key"], doc["owner"])
            db.execute("UPDATE lines SET fields=?,status='confirmed',revision=revision+1,reason='',updated=? "
                       "WHERE quote_id=? AND id=?", (encoded(fields), at, doc["id"], line["key"]))
            revision += 1
        revisions.append({"key": line["key"], "revision": revision})
    if changed_locks:
        header = json.loads(record(db, doc["id"])["header"])
        for key, fields in changed_locks.items():
            sales_lock_prices.clear_price(header, key, fields)
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), doc["id"]))
    return revisions


def sales_calculation_scope(doc, data):
    """Verify the full excluded complement, including the revisions of untouched lines."""
    pending = data.get("pendingLines", [])
    if not pending:
        return doc
    need(not doc.get("review") and not doc["hasOfficialVersion"], "审核中的报价须按整单核算。", 409)
    need(isinstance(pending, list) and all(isinstance(row, dict) for row in pending), "待选型明细格式无效。")
    keys = {uid(row.get("key")) for row in pending}
    expected = [{"key": line["key"], "revision": line["revision"]} for line in doc["lines"]
                if line["key"] in keys and (line["status"] in ("draft", "missing")
                    or (quote_batches.editable(doc) and line["status"] == "confirmed"))]
    need(pending == expected, "待选型明细已变化，请刷新后重新计算。", 409)
    return {**doc, "lines": [line for line in doc["lines"] if line["key"] not in keys]}


def confirm_sales_calculation(db, qid, data):
    doc = documents(db, qid)
    quote_customers.guard_submission(db, COMPANY, doc)
    need(doc["ownerId"] == db.owner, "只能确认本人负责的报价。", 403)
    need(not doc.get("review") and not doc["hasOfficialVersion"], "当前报价已进入审核。", 409)
    scope = sales_calculation_scope(doc, data)
    checked = list(prepared_sales_lines(db, scope, data.get("lines"), confirm=True))
    pricing_update = data.get("pricing")
    if pricing_update is None:
        result = quick_quote.calculate_sales(db, COMPANY, checked, refresh=True)
        save_confirmed_configurations(db, doc, checked, now())
        return {"selection": documents(db, qid), "result": result}

    need(isinstance(pricing_update, dict), "报价设置格式无效。")
    # The quote transaction also covers newly confirmed series and the final calculation.
    expected = doc.get("draftQuoteOutput", {}).get("revision", 0)
    need(type(pricing_update.get("revision")) is int and pricing_update["revision"] == expected,
         "报价单已被更新，请刷新后再保存报价设置。", 409)
    save_confirmed_configurations(db, doc, checked, now())
    # Clearing an old manual price may advance the output in this same transaction.
    current = json.loads(record(db, qid)["header"]).get("draftQuoteOutput", {}).get("revision", 0)
    if "batchLineKeys" in pricing_update:
        need(pricing_update["batchLineKeys"] == [line["key"] for line, _ in checked],
             "本次报价范围与核算明细不一致。", 409)
    selection = save_quote_pricing(db, qid, {**pricing_update, "revision": current})
    pricing = selection.get("draftQuoteOutput", {})
    for line, item in checked:
        factor = saved_product_discount(pricing, line["key"], pricing_series(item["fields"]))
        if factor is not None:
            item["factor"] = factor
    return {"selection": selection, "result": quick_quote.calculate_sales(db, COMPANY, checked, refresh=True)}


def mark_quote_generated(db, qid, data):
    quote = record(db, qid)
    doc = documents(db, qid)
    quote_customers.guard_submission(db, COMPANY, doc)
    need(not doc.get("review") and not doc["hasOfficialVersion"], "当前报价已进入审核。", 409)
    need(doc["ownerId"] == db.owner, "只能生成本人负责的报价。", 403)
    complete = doc
    doc = quote_batches.scope_for_preview(complete)
    pending = quote_batches.pending(complete, doc["lines"])
    need(data.get("pendingLines", []) == pending, "本次报价范围已变化，请核对产品。", 409)
    for line in doc["lines"]:
        quote_bom.guard_price(line["fields"])
        if line["fields"].get("kind") != "accessory":
            quick_quote.check_catalog_sales(db, COMPANY, line["fields"])
    revisions = [{"key": line["key"], "revision": line["revision"]} for line in doc["lines"]]
    output_revision = doc.get("draftQuoteOutput", {}).get("revision", 0)
    rows = data.get("lines")
    need(revisions and isinstance(rows, list) and all(isinstance(row, dict) for row in rows)
         and [{"key": row.get("key"), "revision": row.get("revision")} for row in rows] == revisions
         and data.get("outputRevision") == output_revision, "报价明细已变化，请重新生成。", 409)
    signature = data.get("signature")
    need(isinstance(signature, str) and 0 < len(signature) <= 512 * 1024, "报价单核算信息无效。")
    at = now()
    if rows != revisions:
        checked = list(prepared_sales_lines(db, doc, rows))
        quick_quote.calculate_sales(db, COMPANY, checked)
        revisions = save_confirmed_configurations(db, doc, checked, at)
    else:
        for line in doc["lines"]:
            if "mountMaterial" in line["fields"]:
                quick_quote.cabinet_material(line["fields"])
    header = json.loads(record(db, qid)["header"])
    header["draftQuoteGenerated"] = {"at": at, "signature": signature, "lines": revisions,
                                     "outputRevision": header.get("draftQuoteOutput", {}).get("revision", 0)}
    if pending:
        header["draftQuoteGenerated"]["pendingLines"] = pending
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    return documents(db, qid)


def list_draft_drawings(db, qid, *, historical=False):
    drawings = [
        json.loads(row["meta"])
        for row in db.execute(
            "SELECT meta FROM draft_drawings WHERE company=? AND (? OR owner=?) AND quote_id=? ORDER BY rowid",
            (COMPANY, db.team_read, db.owner, qid),
        )
    ]
    return [drawing for drawing in drawings if bool(drawing.get("supersededBy")) == historical]


def save_draft_drawing(db, qid, header, parts, *, replace_id=None):
    need(not deleted_draft_token(db, qid), "此报价草稿已删除。", 410)
    registered = db.execute("SELECT 1 FROM quotes WHERE id=?", (qid,)).fetchone()
    if registered:
        quote = record(db, qid)
        need(quote["owner"] == db.owner, "只能修改本人负责的报价。", 403)
        review = latest_review(db, qid)
        need(not review or not review["submitted_at"], "报价正在审核，送审内容只读。", 409)
        need(not db.execute("SELECT 1 FROM quote_versions WHERE quote_id=?", (qid,)).fetchone(),
             "此报价已有正式版本。", 409)
        if replace_id is None:
            need(not db.execute("SELECT 1 FROM lines WHERE quote_id=?", (qid,)).fetchone(),
                 "本单已有明细，请刷新后在对应明细里补充原图。", 409)
    name = string(header.get("name"), 450)
    content = parts.pop("file", None)
    need(content and not parts, "请选择一份有效的图纸。")
    suffix = Path(name).suffix.lower()
    signatures = {
        ".pdf": b"%PDF-" in content[:1024],
        ".png": content.startswith(b"\x89PNG\r\n\x1a\n"),
        ".jpg": content.startswith(b"\xff\xd8\xff"),
        ".jpeg": content.startswith(b"\xff\xd8\xff"),
        ".webp": content.startswith(b"RIFF") and content[8:12] == b"WEBP",
    }
    need(signatures.get(suffix), "请选择有效的 PDF、PNG、JPG 或 WebP 图纸。")
    checksum = hashlib.sha256(content).hexdigest()
    drawings = list_draft_drawings(db, qid)
    replaced = next((drawing for drawing in drawings if drawing["id"] == replace_id), None)
    if replace_id is not None:
        need(replaced, "该图纸已换版、已关联或不属于此报价。请刷新。", 409)
        need(len(content) <= 50 * 1024 * 1024, "新图纸不得超过 50 MiB。", 413)
    elif existing := next((file for file in drawings if file["name"] == name and file["sha256"] == checksum), None):
        return {"files": drawings, "uploaded": existing["id"]}
    fid = str(uuid.uuid4())
    meta = {"id": fid, "name": name, "size": len(content), "sha256": checksum}
    if replaced:
        revision = string(header.get("revisionLabel"), 80) or replaced.get("revisionLabel")
        if revision:
            meta["revisionLabel"] = revision
    db.execute(
        "INSERT INTO draft_drawings VALUES(?,?,?,?,?,?)",
        (fid, qid, COMPANY, db.owner, encoded(meta), workspace_assets.save(db, "draft_drawings", content)),
    )
    if replaced:
        db.execute("UPDATE draft_drawings SET meta=? WHERE id=? AND quote_id=? AND company=? AND owner=?",
                   (encoded({**replaced, "supersededBy": fid}), replace_id, qid, COMPANY, db.owner))
        drawings = [drawing for drawing in drawings if drawing["id"] != replace_id]
    return {"files": drawings + [meta], "uploaded": fid,
            "previousDrawings": list_draft_drawings(db, qid, historical=True)}


def attach_draft_drawing(db, qid, lid, fid, revision_label):
    scope = (fid, qid, COMPANY, db.owner)
    drawing = db.execute(
        "SELECT meta FROM draft_drawings WHERE id=? AND quote_id=? AND company=? AND owner=?",
        scope,
    ).fetchone()
    previous_meta = json.loads(drawing["meta"]) if drawing else {}
    need(drawing and not previous_meta.get("supersededBy"), "待关联图纸已变化，请刷新报价后重试。", 409)
    meta = {**previous_meta, "revisionLabel": revision_label or previous_meta.get("revisionLabel", "")}
    db.execute(
        "INSERT INTO files SELECT id,quote_id,?,?,content FROM draft_drawings "
        "WHERE id=? AND quote_id=? AND company=? AND owner=?",
        (lid, encoded(meta), *scope),
    )
    db.execute("DELETE FROM draft_drawings WHERE id=? AND quote_id=? AND company=? AND owner=?", scope)


def line_seed(row, number):
    seed = {
        key: string(row.get(key))
        for key in ("name", "quantity", "unit", "material", "thickness", "requirements", "revisionLabel")
    }
    seed["number"] = number
    if row.get("originLineKey"):
        seed["originLineKey"] = uid(row["originLineKey"])
    need(seed["name"] and positive(seed["quantity"]) and seed["unit"], "请填写产品名称、有效数量和单位。")
    return seed


def insert_draft_line(db, qid, key, seed, configuration=None, *, cabinet=None, verified_parts=None):
    created = now()
    seed = {**seed, "createdAt": created}
    fields = initial_fields(seed) if configuration is None else checked_fields(configuration, set(), False)
    if "mountMaterial" in fields:
        bind_sales_stock(db, qid, fields, {})
        sales_panels.bind(db, COMPANY, {}, configuration or {}, fields)
    if configuration is not None:
        selection_foundation.bind(db, COMPANY, {}, fields)
    if fields["kind"] == "accessory":
        seed["standaloneAccessory"] = True
        need(positive(fields["quantity"]) and float(fields["quantity"]).is_integer() and fields["unit"],
             "请填写有效的附件数量和单位。")
        if cabinet and sales_ae(cabinet["fields"]):
            fields["accessorySource"] = cabinet["key"]
            fields["catalogParts"] = verified_parts if verified_parts is not None else sales_assembly.independent_pick(
                db, COMPANY, qid, cabinet, configuration.get("catalogParts"))
        fields = standalone_accessory_selection(db, {"fields": fields}, fields, configuration)
    elif configuration and ("catalogParts" in configuration or fields["extras"] or "doorLock" in fields or "innerEquipment" in fields):
        fields["catalogParts"] = quick_quote.cabinet_picks(
            db, COMPANY, fields, configuration.get("catalogParts"), {}, copying=True
        )
    quote_remarks.set_remark(fields, configuration or {}, {})
    db.execute(
        "INSERT INTO lines VALUES(?,?,?,?,?,?,?,?,?)",
        (qid, key, seed["number"], encoded(seed), encoded(fields), "draft", 0, "", created),
    )


def invalidate_generated_sheet(db, qid, removed=()):
    header = json.loads(record(db, qid)["header"])
    header.pop("draftQuoteGenerated", None)
    if removed and "costFreightSetting" in header:
        freight = header["costFreightSetting"]
        for key in removed:
            freight["unitCents"].pop(key, None)
        if not db.execute("SELECT 1 FROM lines WHERE quote_id=?", (qid,)).fetchone():
            freight.pop("projectCents", None)
        freight["version"] += 1
    output = header.get("draftQuoteOutput")
    if output and removed:
        changed = output.pop("batchLineKeys", None) is not None
        for field in ("edits", "productFreightCents", "productDiscountFactors"):
            values = output.get(field, {})
            for key in removed:
                if key in values:
                    del values[key]
                    changed = True
        if changed:
            output["revision"] += 1
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))


def copy_product(db, qid, line, data):
    key = str(uuid.uuid4())
    seed = line_seed({**line, "originLineKey": None}, line["number"] + 1)
    source = data.get("fields", line["fields"])
    fields = selection_fields(db, qid, line, source, copying=True)
    quote_bom.check_new_use(fields)
    # Fork the server-validated snapshot. A copied line owns its own revision history.
    if sheet := fields.get("materialBom"):
        fields["materialBom"] = dict(sheet, document=key, revision=1, actor=quote_bom.actor_name(db), created=now())
        quote_bom.capture(db, COMPANY, qid, fields, None)
    quote_remarks.set_remark(fields, source, line["fields"])
    # Only the active drawings belong to the new selection. Its evidence must use its own IDs.
    file_ids = {file["id"]: str(uuid.uuid4()) for file in line["files"]}
    fields["evidence"] = {name: {**point, "file": file_ids[point["file"]]}
                          for name, point in fields["evidence"].items()}
    if "drawingCheck" in fields:
        fields["drawingCheck"]["file"] = file_ids[fields["drawingCheck"]["file"]]
    created = now()
    seed["createdAt"] = created
    db.execute("INSERT INTO lines VALUES(?,?,?,?,?,?,?,?,?)",
               (qid, key, seed["number"], encoded(seed), encoded(fields), "draft", 0, "", created))
    for file in line["files"]:
        fid = file_ids[file["id"]]
        db.execute("INSERT INTO files SELECT ?,quote_id,?,?,content FROM files WHERE quote_id=? AND line_id=? AND id=?",
                   (fid, key, encoded({**file, "id": fid}), qid, line["key"], file["id"]))
    return key


def copy_approved_quote(desk, data):
    """Open a working version under the original quote. Issued snapshots remain immutable."""
    db = desk.db
    need(db.in_transaction and db.owner == desk.me and desk.company == COMPANY, "请在当前销售工作区另存。", 403)
    token, version_id = uid(data.get("requestId")), uid(data.get("versionId"))
    version = quote_flow.version_rows(db, COMPANY, desk.me, version_id)
    qid = version["quote_id"]
    quote = record(db, qid)
    header = json.loads(quote["header"])
    need(header.get("customerId"), "原报价缺少客户档案，无法另存。", 409)
    desk.quote_row(header["customerId"])
    if header.get("draftVersion"):
        need(header["copiedVersionId"] == version_id and header["copyRequestId"] == token,
             f"已有 {header['draftVersion']}，请从报价列表继续办理，避免覆盖已保存的修改。", 409)
        return customer_quote_receipt(desk, qid)
    latest = db.execute("SELECT id,number FROM quote_versions WHERE quote_id=? ORDER BY number DESC LIMIT 1",
                        (qid,)).fetchone()
    review = latest_review(db, qid)
    number = latest["number"] + 1
    need(number < 1000000 and not header.get("priceRevisionDraft") and
         not (review and review["version"] == f"V{number}"), "已有修改稿或待审核版本，请先处理。", 409)
    need(latest["id"] == version_id, "请从最新批准版另存，避免覆盖后续选型。", 409)
    snapshot = json.loads(version["snapshot"])
    rows = snapshot["lines"]
    selection = {line["key"]: line for line in snapshot.get("selection") or []}
    doc = documents(db, qid)
    need(rows and len(rows) == len(selection) and {row["lineId"] for row in rows} == set(selection)
         and {line["key"] for line in doc["lines"]} == set(selection),
         "该版本没有完整选型，无法另存为草稿。", 409)
    need(all(line["status"] == "confirmed" and not line.get("receipt") and not line.get("engineering")
             for line in doc["lines"]), "已有技术交接的报价请先核对技术资料。", 409)
    changes = data.get("edits")
    need(isinstance(changes, list) and len(changes) <= len(rows), "报价明细无效。")
    prices = {}
    for edit in changes:
        need(isinstance(edit, dict) and set(edit) == {"key", "unitPriceCents"}, "请仅修改报价金额。")
        key, price = uid(edit["key"]), edit["unitPriceCents"]
        need(key in selection and key not in prices and type(price) is int and 0 <= price <= 100_000_000_000,
             "产品重复或折扣单价无效。")
        prices[key] = price

    edits = {row["lineId"]: {"unitPriceCents": prices.get(row["lineId"], row["unitPriceCents"]),
                              "note": row.get("note") or ""} for row in rows}
    output = {"revision": header.get("draftQuoteOutput", {}).get("revision", 0) + 1, "edits": edits,
              "productDiscountFactors": snapshot.get("productDiscountFactors", {})}
    if snapshot.get("discountFactor") is not None:
        output["discountFactor"] = snapshot["discountFactor"]
    freight = snapshot.get("freightCents", 0)
    shares = snapshot.get("productFreightCents", {})
    if shares == quote_flow.allocate_project_freight(freight, doc["lines"]):
        output["projectFreightCents"] = freight
    else:
        output["productFreightCents"] = shares
        output["freightCents"] = freight - sum(shares.values())
    for line in doc["lines"]:
        frozen = selection[line["key"]]
        need({f["id"] for f in frozen.get("files") or []} == {f["id"] for f in line["files"]},
             "图纸已变化，请先核对原版本。", 409)
        fields = dict(frozen["fields"])
        fields.pop("reviewUnitPriceCents", None)
        if fields.get("temporaryPrices") and line["key"] not in prices:
            # A legacy copied total can otherwise silently carry a one-off rate into the next offer.
            edits[line["key"]].pop("unitPriceCents", None)
        quote_temporary_prices.clear(fields)
        db.execute("UPDATE lines SET fields=?,revision=revision+1,updated=? WHERE quote_id=? AND id=?",
                   (encoded(fields), now(), qid, line["key"]))
    header.pop("draftQuoteGenerated", None)
    header.pop("revisionQuoteGenerated", None)
    header.update(copiedVersionId=version_id, copyRequestId=token, draftVersion=f"V{number}", draftQuoteOutput=output)
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    quote_ledger.log(db, qid, "另存报价草稿", f"V{number-1}", header["draftVersion"])
    return customer_quote_receipt(desk, qid)


def batch_product_items(data, keys):
    items = data.get("items")
    need(isinstance(items, list) and 0 < len(items) <= len(keys), "请选择本报价中要操作的产品。")
    allowed = {"key", "fields"} if data["action"] == "copyMany" else {"key"}
    selected = {}
    for item in items:
        need(isinstance(item, dict) and set(item) <= allowed, "产品操作内容无效。")
        key = uid(item.get("key"))
        need(key in keys, "这张报价中没有该产品。", 404)
        need(key not in selected, "请勿重复选择产品。")
        selected[key] = item
    return selected


def copy_products(db, qid, lines, selected):
    need(len(lines) + len(selected) <= 1000, "本报价最多支持 1000 项产品。")
    has_cabinet = any(line["fields"].get("kind") == "cabinet" for line in lines)
    for line in lines:
        if line["key"] in selected and line["fields"].get("kind") == "accessory":
            need(not line["fields"].get("accessorySource"), "该附件已独立报价，请在本行调整数量。", 409)
            need(has_cabinet, "请先添加柜体，再复制独立附件。", 409)

    # A later selection can fail validation after earlier copies wrote drawings or BOM versions.
    # Keep those writes together even when a caller catches the error inside its transaction.
    if not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    db.execute("SAVEPOINT product_copies")
    try:
        keys = []
        for line in lines:
            key = line["key"]
            keys.append(key)
            if key in selected:
                keys.append(copy_product(db, qid, line, selected[key]))
        return keys
    except Exception:
        db.execute("ROLLBACK TO product_copies")
        raise
    finally:
        db.execute("RELEASE product_copies")


def delete_products(db, qid, doc, removed):
    if doc.get("draftVersion"):
        approved = db.execute("SELECT json_extract(l.value,'$.lineId') FROM quote_versions v, "
                              "json_each(v.snapshot,'$.lines') l WHERE v.quote_id=?", (qid,))
        need(not any(row[0] in removed for row in approved), "已批准版本的产品需保留，可修改附件。", 409)
    lines = doc["lines"]
    guard_last_cabinet(lines, removed)
    need(not any(line.get("engineering") for line in lines if line["key"] in removed),
         "该产品已有技术交接记录，不能删除。", 409)
    params = (qid, encoded(list(removed)))
    db.execute("DELETE FROM files WHERE quote_id=? AND line_id IN (SELECT value FROM json_each(?))", params)
    db.execute("DELETE FROM lines WHERE quote_id=? AND id IN (SELECT value FROM json_each(?))", params)
    return [line["key"] for line in lines if line["key"] not in removed]


def change_product(db, qid, data):
    doc = documents(db, qid)
    need(doc["ownerId"] == db.owner, "只能修改本人负责的报价。", 403)
    need(not doc["hasOfficialVersion"], "此报价已有正式版本。", 409)
    require_review_editable(doc.get("review"))
    lines = doc["lines"]
    need(all(not item["receipt"] and (item["status"] != "submitted" or doc.get("review")) for item in lines),
         "已交核算，不能更改产品列表。", 409)
    keys = [line["key"] for line in lines]
    need(data.get("lines") == [{"key": line["key"], "revision": line["revision"]} for line in lines],
         "产品列表已变化，请刷新后再操作。", 409)
    action = data.get("action")
    if action in ("copyMany", "deleteMany"):
        selected = batch_product_items(data, set(keys))
    else:
        key = uid(data.get("key"))
        need(key in keys, "这张报价中没有该产品。", 404)
        selected = {key: data}
    removed = set()
    if action == "disposition":
        quote_batches.set_disposition(db, doc, key, data.get("state"), now())
        return documents(db, qid)
    if action in ("copy", "copyMany"):
        keys = copy_products(db, qid, lines, selected)
    elif action in ("delete", "deleteMany"):
        removed = set(selected)
        keys = delete_products(db, qid, doc, removed)
    elif action == "move":
        index = keys.index(key)
        target = data.get("index")
        need(type(target) is int and 0 <= target < len(keys), "目标位置无效。")
        if index == target:
            return doc
        keys.insert(target, keys.pop(index))
    elif action == "rename":
        line = lines[keys.index(key)]
        name = string(data.get("name"), 450)
        need(name, "请填写产品名称。")
        if name == line["name"]:
            return doc
        db.execute("""UPDATE lines SET seed=json_set(seed,'$.name',?),revision=revision+1,updated=?
                      WHERE quote_id=? AND id=?""", (name, now(), qid, key))
    else:
        raise Problem(400, "产品操作无效。")
    for number, lid in enumerate(keys, 1):
        db.execute("UPDATE lines SET ordinal=?,seed=json_set(seed,'$.number',?) "
                   "WHERE quote_id=? AND id=? AND ordinal<>?", (number, number, qid, lid, number))
    invalidate_generated_sheet(db, qid, removed)
    return documents(db, qid)


def guard_last_cabinet(lines, removed):
    if not any(line["key"] in removed and line["fields"].get("kind") == "cabinet" for line in lines):
        return
    remaining = [line["fields"] for line in lines if line["key"] not in removed]
    need(not any(fields.get("accessorySource") in removed for fields in remaining),
         "请先移除该柜体的独立附件，再删除柜体或更改产品类别。", 409)
    need(any(fields.get("kind") == "cabinet" for fields in remaining)
         or not any(fields.get("kind") == "accessory" for fields in remaining),
         "报价中还有单独报价的附件，请保留至少一个柜体。", 409)


def append_accessory(data):
    fields = data.get("selectionFields")
    if fields is None:
        return False
    need(isinstance(fields, dict) and fields.get("kind") == "accessory", "新增附件的选型资料格式无效。")
    return True


def accessory_cabinet(db, qid, source, *, batch=False):
    need(isinstance(source, dict), "请在产品栏点击「＋」，选择「新增独立附件」。")
    cabinet_id = uid(source.get("key"))
    doc = documents(db, qid)
    if batch:
        need(not doc["hasOfficialVersion"], "此报价已有正式版本。", 409)
        require_review_editable(doc.get("review"))
        need(all(not line["receipt"] and (line["status"] != "submitted" or doc.get("review"))
                 for line in doc["lines"]), "已交核算，不能更改产品列表。", 409)
    cabinet = next((line for line in doc["lines"] if line["key"] == cabinet_id), None)
    need(cabinet and type(source.get("revision")) is int and source["revision"] == cabinet["revision"],
         "柜体明细已变化，请重新载入。", 409)
    if "fields" in source or cabinet["fields"].get("kind") != "cabinet":
        draft = source.get("fields")
        need(isinstance(draft, dict) and draft.get("kind") == "cabinet",
             "请先选择柜体系列，再添加单独报价的附件。", 409)
        saved = save_line(db, qid, cabinet_id, {"fields": draft, "revision": source["revision"], "status": "draft"})
        cabinet = next(line for line in saved["lines"] if line["key"] == cabinet_id)
    return cabinet


def append_accessories(db, qid, data):
    """Save one cabinet draft and all its independently priced lines as a single operation."""
    products = data["products"]
    need(set(data) == {"products", "cabinetSource"} and isinstance(products, list) and 0 < len(products) < 1000,
         "请从同一柜体选择要新增的独立附件。")
    keys = []
    for product in products:
        need(isinstance(product, dict) and "cabinetSource" not in product and append_accessory(product),
             "一次只能新增同一柜体的独立附件。")
        keys.append(uid(product.get("key")))
    need(len(set(keys)) == len(keys), "同批独立附件行标识重复。", 409)
    # Require the complete original request on retry. The cabinet revision can already have advanced.
    digest = hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    existing = db.execute("SELECT json_extract(seed,'$.accessoryBatch') FROM lines WHERE quote_id=? "
                          "AND id IN (SELECT value FROM json_each(?))", (qid, encoded(keys))).fetchall()
    if existing:
        need(len(existing) == len(keys) and all(row[0] == digest for row in existing),
             "独立附件已保存或发生变化，请刷新报价后核对。", 409)
        return documents(db, qid)
    count, last = db.execute("SELECT COUNT(*),COALESCE(MAX(ordinal),0) FROM lines WHERE quote_id=?", (qid,)).fetchone()
    need(count + len(products) <= 1000, "本报价最多支持 1000 项产品。")
    seeds = [line_seed(product, last+i) for i, product in enumerate(products, 1)]
    need(all(re.fullmatch(r"[0-9]+", seed["quantity"]) and float(seed["quantity"]) <= 10000 for seed in seeds),
         "独立附件数量应为 1–10000 的整数。")
    db.execute("SAVEPOINT independent_products")
    try:
        cabinet = accessory_cabinet(db, qid, data["cabinetSource"], batch=True)
        need(sales_ae(cabinet["fields"]), "请先选择有适配件的 AE 柜体。", 409)
        configurations = [product["selectionFields"] for product in products]
        verified = sales_assembly.independent_picks(db, COMPANY, qid, cabinet,
                                                    [row.get("catalogParts") for row in configurations])
        for key, seed, row, parts in zip(keys, seeds, configurations, verified, strict=True):
            fields = dict(row, quantity=seed["quantity"], unit=seed["unit"])
            insert_draft_line(db, qid, key, dict(seed, accessoryBatch=digest), fields,
                              cabinet=cabinet, verified_parts=parts)
        invalidate_generated_sheet(db, qid)
        return documents(db, qid)
    except Exception:
        db.execute("ROLLBACK TO independent_products")
        raise
    finally:
        db.execute("RELEASE independent_products")


def append_product(db, qid, data, *, drawing=None):
    if "products" in data and not db.in_transaction:
        db.execute("BEGIN IMMEDIATE")
    quote = record(db, qid)
    need(quote["owner"] == db.owner, "只能修改本人负责的报价。", 403)
    draft_version = json.loads(quote["header"]).get("draftVersion")
    review = latest_review(db, qid)
    if draft_version and review and review["version"] != draft_version:
        review = None
    need(not review or not review["submitted_at"], "报价正在审核，送审内容只读。", 409)
    if "products" in data:
        need(not drawing, "独立附件批量新增不支持上传图纸。")
        return append_accessories(db, qid, data)
    key = uid(data.get("key"))
    existing = db.execute("SELECT ordinal,seed FROM lines WHERE quote_id=? AND id=?", (qid, key)).fetchone()
    if existing:
        old_seed = json.loads(existing["seed"])
        retry_seed = line_seed(data, existing["ordinal"])
        need(
            not old_seed.get("accessoryBatch")
            and all(old_seed[field] == retry_seed[field] for field in ("name", "quantity", "unit"))
            and old_seed.get("standaloneAccessory", False) == append_accessory(data),
            "该产品已保存，请刷新后再添加。", 409,
        )
        return documents(db, qid)
    need(
        draft_version or not db.execute("SELECT 1 FROM quote_versions WHERE quote_id=? AND company=?", (qid, COMPANY)).fetchone(),
        "报价已有批准版，新增产品需先通过报价修订。", 409,
    )
    count, last = db.execute(
        "SELECT COUNT(*), COALESCE(MAX(ordinal), 0) FROM lines WHERE quote_id=?", (qid,)
    ).fetchone()
    need(count < 1000, "本报价最多支持 1000 项产品。")
    seed = line_seed(data, last + 1)
    if not count:
        header = json.loads(quote["header"])
        if header.get("customerId"):
            desk = customer_desk.Desk(db, COMPANY, db.principal, db.owner, db.principal.role if db.principal else "sales")
            customer, _ = desk.quote_row(header["customerId"])
            customers.require_available(json.loads(customer["data"]), assigning=True)
        if not header.get("subject"):
            header["subject"] = seed["name"]
            db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    if append_accessory(data):
        cabinet = accessory_cabinet(db, qid, data.get("cabinetSource"))
        fields = {**data["selectionFields"], "quantity": seed["quantity"], "unit": seed["unit"]}
        insert_draft_line(db, qid, key, seed, fields, cabinet=cabinet)
    else:
        insert_draft_line(db, qid, key, seed)
    invalidate_generated_sheet(db, qid)
    if drawing:
        meta, content = drawing
        db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (meta["id"], qid, key, encoded(meta), workspace_assets.save(db, "files", content)))
        return {"status": "added", "key": key, "fileId": meta["id"], "revision": 0}
    return documents(db, qid)


def import_quote_drawing(db, qid, header, parts):
    """One file, product and original in the caller's single write transaction."""
    need(db.in_transaction, "请重新上传图纸。", 409)
    quote = record(db, qid)
    need(quote["owner"] == db.owner, "只能修改本人负责的报价。", 403)
    review = latest_review(db, qid)
    need(not review or not review["submitted_at"], "报价正在审核，送审内容只读。", 409)
    need(not db.execute("SELECT 1 FROM quote_versions WHERE quote_id=?", (qid,)).fetchone(),
         "此报价已有正式版本，不能导入图纸。", 409)
    need(not db.execute("""SELECT 1 FROM lines l WHERE l.quote_id=? AND
             ((l.status='submitted' AND ?=0) OR EXISTS
             (SELECT 1 FROM costing c WHERE c.quote_id=l.quote_id AND c.line_id=l.id))""",
             (qid, int(bool(review)))).fetchone(), "已交核算，不能更改产品列表。", 409)
    customer_id = json.loads(quote["header"]).get("customerId")
    if customer_id:
        desk = customer_desk.Desk(db, COMPANY, db.principal, db.owner, db.principal.role if db.principal else "sales")
        customer, _ = desk.quote_row(customer_id)
        customers.require_available(json.loads(customer["data"]), assigning=True)
    name = string(header.get("name"), 450)
    content = parts.pop("file", None)
    need(content and not parts and name.lower().endswith(".pdf") and b"%PDF-" in content[:1024],
         "请选择有效的 PDF 图纸。")
    need(len(content) <= 50 * 1024 * 1024, "每份图纸最多 50 MB。", 413)
    title = re.sub(r"\s*\.\s*", ".", name[:-4].strip())
    path = string(header.get("relativePath"), 1500) or name
    segments = path.split("/")
    need(title and "/" not in name and segments[-1] == name and not re.search(r"[:\\\x00-\x1f]", path)
         and all(part not in ("", ".", "..") for part in segments), "图纸名称或相对路径无效。")
    checksum = hashlib.sha256(content).hexdigest()
    # A product can be renamed or reordered. Only identify originals by their source path in this quote.
    matches = []
    for row in db.execute("""SELECT f.line_id,f.meta,l.revision FROM files f JOIN lines l
        ON f.quote_id=l.quote_id AND f.line_id=l.id WHERE f.quote_id=? ORDER BY f.rowid""", (qid,)):
        meta = json.loads(row["meta"])
        if meta.get("supersededBy"):
            continue
        if (meta.get("importPath") or meta["name"]).casefold() != path.casefold():
            continue
        match = dict(key=row["line_id"], fileId=meta["id"], revision=row["revision"])
        if meta.get("sha256") == checksum:
            return dict(match, status="duplicate")
        matches.append(match)
    if matches:
        need(len(matches) == 1, "同名原图关联了多个产品，请选择具体产品换图。", 409)
        match = matches[0]
        if not header.get("replaceId"):
            return dict(match, status="conflict")
        need(uid(header["replaceId"]) == match["fileId"] and type(header.get("revision")) is int
             and header["revision"] == match["revision"], "原图或产品已变化，请重新核对。", 409)
        update = {"revision": match["revision"], "files": [{"name": name, "part": "file"}]}
        doc = add_originals(db, qid, match["key"], update, {"file": content}, replace_id=match["fileId"])
        line = next(item for item in doc["lines"] if item["key"] == match["key"])
        invalidate_generated_sheet(db, qid)
        return dict(status="replaced", key=match["key"], fileId=line["files"][-1]["id"], revision=line["revision"])
    need(not header.get("replaceId"), "原图已变化，请重新核对。", 409)
    meta = dict(id=str(uuid.uuid4()), name=name, size=len(content), revisionLabel="", sha256=checksum, importPath=path)
    product = dict(key=str(uuid.uuid4()), name=title, quantity="1", unit="件")
    return append_product(db, qid, product, drawing=(meta, content))


def standalone_accessory_selection(db, line, fields, data):
    picks = price_library.quote_picks(
        db, COMPANY, data.get("catalogParts"), line["fields"].get("catalogParts", {})
    )
    parts = [part for items in picks.values() for part in items]
    if source := line["fields"].get("accessorySource"):
        need(picks == line["fields"]["catalogParts"], "独立附件已按柜体适配。更换规格请回到原柜体重新选择。", 409)
        fields["accessorySource"] = source
        fields["accessoryFacePrice"] = ""
    need(len(parts) <= 1 and all(part["perUnit"] == 1 for part in parts),
         "独立附件每行只能选择一个目录规格。")
    fields["catalogParts"] = picks
    fields["accessoryDiscountable"] = False
    fields["accessoryCatalogPriced"] = False
    if parts:
        part = parts[0]
        need(fields["unit"] == part["unit"] and fields["model"] == (part["specification"] or part["code"] or part["name"]),
             "目录件按所选型号的规格和单位取价。定制规格请填写已核定的面价。")
        record = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?",
                            (COMPANY, part["id"])).fetchone()
        category = json.loads(record["metadata"]).get("category", "") if record else ""
        description = " ".join((category, part["name"], part["code"]))
        fields["accessoryDiscountable"] = (
            category != "其他附件" and "安装板单发" not in description and "填充安装板" not in description
            and "门安装条" not in description and any(token in description for token in quick_quote.DISCOUNTED_ACCESSORIES)
        )
        fields["accessoryCatalogPriced"] = bool(record and price_library.sales_price(json.loads(record["metadata"])) is not None)
        if fields["accessoryCatalogPriced"]:
            fields["accessoryFacePrice"] = ""
    return fields


def bind_sales_stock(db, qid, fields, line):
    """Bind sales choices to the active price catalogue and trusted engineering stock."""
    requested_grade = fields.pop("cabinetGrade", None)
    prior = line.get("fields", {})
    sheets = prior.get("sheetStock") or {}
    body = sheets.get("body")
    material = (prior.get("material") or "") if prior.get("kind") == "cabinet" else ""
    # Ordinary drafts from the old selector stored the mounting plate in material.
    # Confirmed lines, priced history and explicit engineering stock keep their original basis.
    if ("mountMaterial" not in prior and sales_ae(prior) and line.get("status") == "draft"
            and not sheets and not prior.get("salesAssembly") and not prior.get("materialBom")
            and not line.get("engineering") and not line.get("receipt") and line.get("unitPriceCents") is None
            and material.upper() in ("冷轧板", "镀锌板", "不锈钢板", "SECC", "SPCC", "SGCC", "SUS304", "SUS316")):
        header = json.loads(record(db, qid)["header"])
        pricing = header.get("draftQuoteOutput", {}).get("edits", {}).get(line["key"], {})
        if not header.get("draftQuoteGenerated") and pricing.get("unitPriceCents") is None and not latest_review(db, qid):
            material = ""
    # Only the server can remember that a gauge came from an ordinary sales
    # draft. A change of category can drop an engineering grade but must not
    # silently make a previously fixed engineering thickness editable.
    sales_gauge = ("cabinetMaterial" in fields and (not body or prior.get("salesGauge"))
                   and not line.get("engineering") and not line.get("receipt")
                   and not prior.get("materialBom") and set(body or {}) <= {"category", "thickness", "grade"})
    if sales_gauge:
        fields["salesGauge"] = True
    if body:
        material = body.get("grade") or engineering_stock.CATEGORIES[body["category"]]
        if sales_gauge and fields["thickness"]:
            sheets = {**sheets, "body": {**body, "thickness": engineering_stock.thickness(fields["thickness"], "body")}}
        else:
            fields["thickness"] = format(body["thickness"], "g")
    fields.update(material=material, sheetStock=dict(sheets))
    sales_mount.apply(fields, previous=line)
    if requested_grade:
        need(sales_gauge or fields["material"] == requested_grade,
             "技术已指定柜体材质，请先交技术核对。", 409)
        need(any(entry["value"].upper() == requested_grade
                 for entry in price_library.material_options(db, COMPANY)["items"]),
             "所选不锈钢牌号已不在板料价格库，请重新选择。", 409)
        fields["sheetStock"]["body"] = dict(fields["sheetStock"]["body"], grade=requested_grade)
        fields["material"] = requested_grade


def configuration_fields(db, qid, line, data, confirm=False):
    if isinstance(data, dict):
        if sales_ae(data) and "doorLock" in line["fields"] and "doorLock" not in data:
            data = {**data, "doorLock": line["fields"]["doorLock"]}
        for key in ("cabinetMaterial", "mountMaterial"):
            if key in line["fields"] and key not in data:
                data = {**data, key: line["fields"][key]}
    fields = checked_fields(data, {file["id"] for file in line["files"]}, confirm)
    series_catalog.check_change(db, COMPANY, line["fields"], fields)
    need((fields["kind"] == "accessory") == (line["fields"].get("kind") == "accessory"),
         "请在产品栏点击「＋」，选择「新增独立附件」。")
    if "mountMaterial" in fields:
        bind_sales_stock(db, qid, fields, line)
        sales_panels.bind(db, COMPANY, line, data, fields)
    elif fields["kind"] == "cabinet":
        fields["sheetStock"] = engineering_stock.requested(
            db, COMPANY, data.get("sheetStock"), line["fields"].get("sheetStock"),
        )
        body = fields["sheetStock"].get("body")
        if body:
            fields["material"] = body.get("grade") or engineering_stock.CATEGORIES[body["category"]]
            fields["thickness"] = format(body["thickness"], "g")
    selection_foundation.bind(db, COMPANY, line["fields"], fields)
    return fields


def selection_fields(db, qid, line, data, confirm=False, *, bind=True, copying=False, freeze=False):
    fields = configuration_fields(db, qid, line, data, confirm)
    if fields["kind"] == "accessory":
        fields = standalone_accessory_selection(db, line, fields, data)
        source = fields.get("accessorySource")
        if source and (quote_bom.numeric(fields["quantity"]) or 0) > (quote_bom.numeric(line["fields"]["quantity"]) or 0):
            # Increasing a bound accessory is a new sale. Retain the original line
            # and price when merely viewing, reducing or recalculating an old order.
            cabinet = db.execute("SELECT fields FROM lines WHERE quote_id=? AND id=?", (qid, source)).fetchone()
            need(cabinet, "找不到独立附件的原柜体，请重新匹配。", 409)
            assembly = sales_assembly.Assembly(db, COMPANY, json.loads(cabinet["fields"]))
            sales_assembly.recheck_independent(assembly, sales_assembly.parts(fields["catalogParts"]))
        return fields
    if line["fields"].get("materialBom") and quote_bom.ae(fields):
        fields["catalogParts"] = line["fields"].get("catalogParts", {})
    else:
        fields["catalogParts"] = quick_quote.cabinet_picks(
            db, COMPANY, fields, data.get("catalogParts"), line["fields"], confirm=confirm, copying=copying,
            freeze_at=now() if freeze else None, confirmed=line.get("status") in ("confirmed", "submitted")
        )
    if not copying and sales_ae(line["fields"]):
        sales_assembly.guard_independent(db, COMPANY, qid, line, fields, fields["catalogParts"])
    if bind:
        quote_bom.bind(db, COMPANY, qid, line, fields, data, now(), confirm=confirm)
    return fields


_ASSEMBLY_KEY = os.urandom(32)


def _assembly_stamp(db, key, meta, asset):
    match = None
    if not meta.get("selectable"):
        # Only reached for a filtered option or after verifying its permit.
        # Revoking or changing a placement match invalidates the old grant.
        row = db.execute("SELECT revision FROM material_ae_matches WHERE company=? AND item=? AND binding<>''",
                         (COMPANY, key)).fetchone()
        if not row:
            return None
        match = row["revision"]
    return mount_reviews.digest([key, meta.get("version"), asset, match])[:24]


def _placement_permit(db, qid, lid, revision, key, stamp, window):
    # A matched placement-only part is visible on this quote line without
    # making it selectable in the general picker. Grants die with the server.
    payload = encoded([COMPANY, db.owner, qid, lid, revision, key, stamp, window])
    return hmac.digest(_ASSEMBLY_KEY, payload.encode(), "sha256").hex()


def _assembly_previews(db, qid, lid, revision, options, root, covers):
    # Read only the surviving options, within the assembly preview's read transaction.
    choices = {item["id"]: item for item in options}
    if not choices:
        return
    for item in options:
        item.update(meshUrl=None, imageUrl=None, image2x=None)
    if not root:
        return
    rows = db.execute("""SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0
                         AND id IN (SELECT value FROM json_each(?))""", (COMPANY, encoded(list(choices))))
    for key, metadata in rows:
        item, meta = choices[key], json.loads(metadata)
        asset = price_library.catalog_corrections.resolve(key, meta, root)
        if (not asset or meta.get("version") != item["version"]
                or not asset.endswith("-v" + str(item["version"]))):
            continue
        stamp = _assembly_stamp(db, key, meta, asset)
        if not stamp:
            continue
        scope = dict(quote=qid, line=lid, version=item["version"], assemblyPreview=stamp)
        if not meta.get("selectable"):
            scope["placement"] = _placement_permit(db, qid, lid, revision, key, stamp, int(time.time()) // 600)
        links = price_library.preview_links(key, meta, asset, root=root, covers=covers, view=True,
                                            scope=urlencode(scope), assembly=True)
        if links["meshUrl"] or links["imageUrl"]:
            item.update(links, modelCode=meta.get("modelCode", ""), customModel=bool(meta.get("customModel")))


def cost_document(db, qid):
    doc = documents(db, qid)
    if db.principal and db.principal.role == "admin" and doc.get("customerId"):
        # Administrators can review a draft before assignment. Never claim or submit the customer here.
        customers.require_available(customers.get(db, COMPANY, doc["customerId"]), assigning=True)
    else:
        quote_customers.guard_submission(db, COMPANY, doc)
    require_review_editable(doc.get("review"))
    need(not doc["hasOfficialVersion"], "正式报价不按当前价格重算。", 409)
    return doc


def accessory_cost_origin(lines, line, fields):
    key = line["fields"].get("accessorySource")
    cabinet = lines.get(key)
    need(cabinet and sales_ae(cabinet["fields"]) and fields.get("accessorySource") == key and
         fields.get("catalogParts") == line["fields"].get("catalogParts"),
         "独立附件需从已适配的 AE 柜体选取。", 409)
    return cabinet


def cost_stamps(db, qid, data, *, cad_root):
    """One permitted quote, one catalogue snapshot. Never start CAD from a refresh check."""
    from sales_cost_dependencies import dependencies_with_broad
    need(not db.principal or db.principal.role in ("admin", "sales"), "当前岗位不能核对选型成本。", 403)
    doc = cost_document(db, qid)
    grades, known, drafts = data.get("grades", {}), data.get("known", {}), data.get("drafts", {})
    need(isinstance(grades, dict) and isinstance(known, dict) and isinstance(drafts, dict) and
         all(g in sales_material.GRADES for g in grades.values()), "请核对试算牌号。")
    store = sales_estimate_cache.Store(db.estimate_path, cad_root)
    # Resolve restored editors using the same validation as a single preview. An incomplete
    # editor must not block another product or inherit a different saved configuration.
    projected = {}
    for line in doc["lines"]:
        edit = drafts.get(line["key"])
        if not isinstance(edit, dict) or line.get("receipt") or line["status"] == "submitted":
            continue
        try:
            edited = selection_fields(db, qid, line, edit, bind=False)
            if sales_ae(edited):
                sales_material.check_handoff(line, edited)
                projected[line["key"]] = sales_estimate_cache.bound_fields(line, edited)
            elif edited.get("kind") == "accessory" and edited.get("accessorySource"):
                projected[line["key"]] = edited
        except Problem:
            continue
    resolved = dict(doc, lines=[dict(l, fields=projected[l["key"]]) if l["key"] in projected else l
                                for l in doc["lines"]])
    dependencies_by_line, catalogue = dependencies_with_broad(db, COMPANY, qid, resolved)
    books, versions, wanted, labor_lines = {}, {}, set(), set()
    lines = {l["key"]: l for l in doc["lines"]}
    for line in doc["lines"]:
        key = line["key"]
        if key in drafts and key not in projected:
            continue
        fields = projected.get(key, line["fields"])
        if fields.get("kind") == "accessory" and fields.get("accessorySource"):
            try:
                cabinet = accessory_cost_origin(lines, line, fields)
                origin = cabinet["key"]
                if origin in drafts and origin not in projected:
                    continue
                source = projected.get(origin, cabinet["fields"])
                sales_assembly.dimensions(source)
                qty = sales_material.standalone_quantity(fields)
            except Problem:
                continue
            book = sales_estimate_cache.Book(store, COMPANY, qid, line, fields, dependencies_by_line[key],
                                            None, source=source)
            stamp = sales_estimate_cache.digest([book.stamps, qty, line["revision"], cabinet["revision"]])
            books[key] = book
            versions[key] = dict(stamp=stamp, revision=line["revision"], keys=book.stamps,
                                 originRevision=cabinet["revision"], laborVersion=0, coatingVersion=0)
            if known.get(key) != stamp:
                wanted.update(book.keys.values())
            continue
        if not sales_ae(fields) or not fields.get("cabinetMaterial"):
            continue
        try:
            _, qty = sales_assembly.dimensions(fields)
        except Problem:
            continue
        method = line.get("laborSetting", {})
        book = sales_estimate_cache.Book(store, COMPANY, qid, line, fields, dependencies_by_line[key],
                                        grades.get(key), method=method.get("method"), discount=method.get("discount", 1))
        books[key] = book
        if line["status"] != "submitted" and not line.get("receipt"):
            labor_lines.add(key)
        stamp = sales_estimate_cache.digest([book.stamps, qty, line["revision"], line.get("coatingSetting"),
                                            method, key in labor_lines])
        versions[key] = dict(stamp=stamp, revision=line["revision"], keys=book.stamps,
                             laborVersion=method.get("version", 0),
                             coatingVersion=line.get("coatingSetting", {}).get("version", 0))
        if known.get(key) != stamp:
            wanted.update(book.keys.values())
    saved = store.read(wanted) if wanted else {}
    for key, book in books.items():
        item = versions[key]
        if known.get(key) == item["stamp"]:
            continue
        book.load(saved)
        if book.ready("material"):
            item["material"] = sales_material.stored(book)
        if key in labor_lines and book.ready("labor"):
            item["labor"] = book.data.get("labor", {"measured": True})
    return dict(lines=versions, catalogue=catalogue)


def cost_preview_target(db, qid, lid, data, component):
    """Resolve the permitted quote line and optional unsaved selection without committing a draft."""
    doc = cost_document(db, qid)
    line = next((item for item in doc["lines"] if item["key"] == lid), None)
    need(line, "未找到报价明细。", 404)
    need(type(data.get("revision")) is int and line["revision"] == data["revision"],
         f"产品已更新，请重新载入后核对{component}。", 409)
    supplied = data.get("fields")
    if supplied is None:
        fields = line["fields"]
    else:
        need(line["status"] != "submitted" and not line.get("receipt"), "已交接的产品只能按原选型核对。", 409)
        need(isinstance(supplied, dict), "请核对选型参数。")
        fields = selection_fields(db, qid, line, supplied, bind=False)
        if sales_ae(fields):
            sales_material.check_handoff(line, fields)
    return doc, line, fields


def labor_cost(db, qid, lid, data, *, cad_root, save=False):
    """Persist only the chosen rule and discount. Geometry, estimates and selection stay independent."""
    import sales_labor

    need(not db.principal or db.principal.role in ("admin", "sales"), "当前岗位不能核对报价人工成本。", 403)
    doc, line, fields = cost_preview_target(db, qid, lid, data, "人工成本")
    need(not save or db.owner == doc["ownerId"], "只能修改本人负责的报价。", 403)
    need(line["status"] != "submitted" and not line.get("receipt"), "已交核算的产品沿用原人工成本。", 409)
    need(sales_ae(fields), "请选择 AE 柜体后再核对人工成本。")
    prior = line["fields"]
    need(not save or sales_ae(prior) or not (prior.get("series") or prior.get("model")),
         "产品系列已变更，请先保存 AE 选型。", 409)
    measure_only = not save and data.get("measureOnly") is True
    allowed = {"revision", "version", "method", "discount", "grade", "fields"}
    need(data.keys() <= (allowed | {"measureOnly"} if measure_only else allowed), "请核对人工成本参数。")
    saved = line.get("laborSetting", {})
    version = data.get("version")
    conflict = "人工成本设置已更新，请刷新后核对。"
    need(type(version) is int and version == saved.get("version", 0), conflict, 409)
    method, discount, grade = data.get("method"), data.get("discount", 1), data.get("grade")
    need(method is None if measure_only else method in ("JA", "JE"), "请选择 JA 或 JE 人工计算方式。")
    need((type(discount) is int or type(discount) is float and math.isfinite(discount)) and discount >= 0,
         "请输入不小于 0 的人工折扣系数。")
    need(grade is None or grade in sales_material.GRADES, "请选择 SUS304 或 SUS316。")
    # The CAD worker returns pending immediately. Never hold a write transaction while waiting for it.
    book = sales_estimate_cache.for_line(db, COMPANY, qid, doc, line, fields, cad_root, grade,
                                        method=method, discount=discount)
    result = sales_labor.preview(db, COMPANY, qid, line, fields, grade, cad_root, method, discount, book=book)
    if book:
        book.commit()
    if not save:
        return result
    need(not result.get("pending"), "正在核对零件净重，请稍后确认。", 409)
    need(result.get("complete") is True and result.get("subtotal") is not None, "请先核对完整的人工成本。", 409)
    if saved.get("method") == method and saved.get("discount") == discount:
        return dict(setting=saved, result=result)
    setting = dict(method=method, discount=discount, version=version + 1)
    changed = db.execute(
        """UPDATE lines SET seed=json_set(seed,'$.laborSetting',json(?))
           WHERE quote_id=? AND id=? AND revision=? AND COALESCE(json_extract(seed,'$.laborSetting.version'),0)=?""",
        (encoded(setting), qid, lid, line["revision"], version))
    need(changed.rowcount == 1, conflict, 409)
    previous = f"{saved['method']} × {saved['discount']}" if saved else ""
    quote_ledger.log(db, qid, f"调整人工成本 · {line['name']}", previous, f"{method} × {discount}")
    return dict(setting=setting, result=result)


def save_coating_setting(db, qid, lid, data):
    """Only persist the mounting plate choice, never a rate, estimate or quote selection."""
    need(not db.principal or db.principal.role in ("admin", "sales"), "当前岗位不能调整安装板喷涂。", 403)
    need(data.keys() <= {"revision", "version", "mode", "fields"}, "请核对安装板喷涂参数。")
    doc, line, fields = cost_preview_target(db, qid, lid, data, "安装板喷涂")
    need(db.owner == doc["ownerId"], "只能修改本人负责的报价。", 403)
    need(line["status"] != "submitted" and not line.get("receipt"), "已交核算的产品沿用原喷涂设置。", 409)
    need(sales_ae(fields), "请选择 AE 柜体后再调整安装板喷涂。")
    prior = line["fields"]
    need(sales_ae(prior) or not (prior.get("series") or prior.get("model")),
         "产品系列已变更，请先保存 AE 选型。", 409)
    mode = data.get("mode")
    choices = sales_coating.MOUNT_CHOICES
    need(isinstance(mode, str) and mode in choices, "请选择安装板喷涂方式。")
    saved = line.get("coatingSetting", {"mode": "off", "version": 0})
    version = data.get("version")
    conflict = "安装板喷涂设置已更新，请刷新后核对。"
    need(type(version) is int and version == saved["version"], conflict, 409)
    if saved["mode"] == mode:
        return dict(setting=saved)
    setting = dict(mode=mode, version=version + 1)
    changed = db.execute(
        """UPDATE lines SET seed=json_set(seed,'$.coatingSetting',json(?))
           WHERE quote_id=? AND id=? AND revision=? AND COALESCE(json_extract(seed,'$.coatingSetting.version'),0)=?""",
        (encoded(setting), qid, lid, line["revision"], version))
    need(changed.rowcount == 1, conflict, 409)
    quote_ledger.log(db, qid, f"调整安装板喷涂 · {line['name']}", choices[saved["mode"]], choices[mode])
    return dict(setting=setting)


def save_cost_freight_setting(db, qid, data):
    """Keep internal freight choices separate from sales pricing and issued snapshots."""
    need(not db.principal or db.principal.role in ("admin", "sales"), "当前岗位不能调整成本运费。", 403)
    need(data.keys() <= {"version", "mode", "lineId", "revision", "cents"}, "请核对成本运费参数。")
    mode = data.get("mode")
    need(mode in ("auto", "unit", "project"), "请选择成本运费方式。")
    lid = uid(data.get("lineId"))
    doc, line, _ = cost_preview_target(db, qid, lid, data, "成本运费")
    need(db.owner == doc["ownerId"], "只能修改本人负责的报价。", 403)
    saved = doc.get("costFreightSetting", {"version": 0, "unitCents": {}})
    version = data.get("version")
    conflict = "成本运费已更新，请刷新后核对。"
    need(type(version) is int and version == saved["version"], conflict, 409)
    affected = doc["lines"] if mode == "project" or "projectCents" in saved else [line]
    need(all(item["status"] != "submitted" and not item.get("receipt") for item in affected),
         "已交核算的产品不能更改成本运费。", 409)

    # A whole-project charge temporarily overrides the individual choices. On leaving
    # that mode, only the current product changes and the other choices resume.
    setting = dict(version=version, unitCents=saved["unitCents"].copy())
    if mode == "auto":
        need("cents" not in data, "自动运费无需填写金额。")
        setting["unitCents"].pop(lid, None)
    elif mode == "unit":
        setting["unitCents"][lid] = quote_flow.checked_freight_cents(data.get("cents"))
    else:
        setting["projectCents"] = quote_flow.checked_freight_cents(data.get("cents"))
    if setting == saved:
        return dict(setting=saved)
    setting["version"] += 1
    changed = db.execute(
        """UPDATE quotes SET header=json_set(header,'$.costFreightSetting',json(?))
           WHERE id=? AND company=? AND owner=? AND COALESCE(json_extract(header,'$.costFreightSetting.version'),0)=?""",
        (encoded(setting), qid, COMPANY, db.owner, version))
    need(changed.rowcount == 1, conflict, 409)

    def label(value):
        if "projectCents" in value:
            return f"整单实际 {value['projectCents'] / 100:.2f} 元"
        if lid in value["unitCents"]:
            return f"手填单台 {value['unitCents'][lid] / 100:.2f} 元"
        return "自动计算"

    quote_ledger.log(db, qid, f"调整成本运费 · {line['name']}", label(saved), label(setting))
    return dict(setting=setting)


def preview_material_cost(db, qid, lid, data, *, cad_root):
    """Read-only per-product preview. Neither a commercial price nor a saved costing."""
    doc, line, fields = cost_preview_target(db, qid, lid, data, "材料成本")
    source = None
    if fields["kind"] == "accessory":
        cabinet = accessory_cost_origin({item["key"]: item for item in doc["lines"]}, line, fields)
        link = data.get("origin")
        need(isinstance(link, dict) and link.get("key") == cabinet["key"] and type(link.get("revision")) is int
             and link["revision"] == cabinet["revision"], "配套柜体已更新，请重新载入后核对。", 409)
        source = cabinet["fields"]
        if link.get("fields") is not None:
            need(cabinet["status"] != "submitted" and not cabinet.get("receipt"),
                 "已交接的柜体只能按原选型核对。", 409)
            source = selection_fields(db, qid, cabinet, link["fields"], bind=False)
            sales_material.check_handoff(cabinet, source)
        sales_assembly.dimensions(source)
        sales_material.standalone_quantity(fields)
    grade = data.get("grade")
    book = (sales_estimate_cache.for_line(db, COMPANY, qid, doc, line, fields, cad_root, grade, source=source)
            if sales_ae(fields) or source is not None else None)
    result = sales_material.preview(db, COMPANY, qid, line, fields, grade, cad_root, source=source,
                                    parts_only=data.get("partsOnly") is True, book=book)
    if book:
        book.commit()
    return result


def manage_sales_exhibit(db, db_path, qid, lid, data):
    """Resolve access in the same workspace as the sales assembly preview."""
    actor = db.principal
    need(actor and actor.role in ("sales", "admin"), "请从正式销售工作台管理分享。", 403)
    quote = record(db, qid)
    need(actor.role == "admin" or quote["owner"] == actor.id, "仅经办销售可分享。", 403)
    item = db.execute("SELECT revision FROM lines WHERE quote_id=? AND id=?", (qid, lid)).fetchone()
    need(item, "产品已移除，请刷新。", 404)
    try:
        def revision(line_id):
            row = db.execute("SELECT revision FROM lines WHERE quote_id=? AND id=?", (qid, line_id)).fetchone()
            return row["revision"] if row else None

        if data.get("action") in ("studio-read", "studio-save", "studio-freeze", "studio-history"):
            need(not actor.temporary and data.get("actor") == actor.id, "登录身份已变化，请重新进入方案。", 403)
            return exhibit_office.studio(db_path, actor.id, qid, lid, data, item["revision"])
        return exhibit_office.manage(db_path, actor.id, qid, lid, data, item["revision"], revision)
    except exhibit_office.ShareProblem as exc:
        need(False, str(exc), 409)


def preview_sales_scene(db, qid, lid, data, *, root):
    """Read the exact AE assembly. No new project, CAD job, quote snapshot or price binding."""
    need(not db.principal or db.principal.role in ("admin", "sales"), "当前岗位不能查看销售预览。", 403)
    doc = documents(db, qid)
    line = next((item for item in doc["lines"] if item["key"] == lid), None)
    need(line, "未找到报价明细。", 404)
    need(type(data.get("revision")) is int and line["revision"] == data["revision"],
         "产品已更新，请刷新后打开三维预览。", 409)
    fields = line["fields"]
    draft = data.get("fields")
    if draft is not None:
        require_review_editable(doc.get("review"))
        need(not doc["hasOfficialVersion"] and line["status"] != "submitted" and not line.get("receipt"),
             "已交接或已批准的产品只能预览原选型。", 409)
        need(isinstance(draft, dict) and sales_ae(draft), "请选择 AE 单门或双门箱。")
        fields = selection_fields(db, qid, line, draft, bind=False)
    need(sales_ae(fields), "该系列三维预览待开发。")
    cabinet = sales_material.cabinet_context(db, COMPANY, qid, line, fields, include_mesh=True)
    need(cabinet.sheet, "装配清单与技术版本不一致，请核对后再预览。", 409)
    safe = quote_bom.for_technical(cabinet.sheet)
    return assembly_scene_packet(safe, cabinet.source, root, qid, lid, data.get("known"))


def assembly_scene_packet(safe, source, root, qid="", lid="", known=None):
    """Both the read-only library and the quote viewer use the installed engineering assets."""
    sheet = {k: safe[k] for k in ("spec", "rows", "linkage", "structurePlan", "hingePlan",
                                 "lockPlan", "fixingPlan", "liftRule", "railRule", "lampStrip",
                                 "lockBraceRule", "holeFindings") if k in safe}
    # Only follow asset keys resolved by the verified installation, never a client URL or item id.
    keys = {r["id"]: r["modelAsset"] for r in sheet["rows"] if not r.get("depth")
            and r.get("modelAsset") and r.get("modelStatus") != "restricted"}
    inner = (sheet.get("fixingPlan") or {}).get("innerDoor") or {}
    keys.update({"@inner/" + k["kind"]: k["modelAsset"] for k in inner.get("kits", ()) if k.get("modelAsset")})
    controls = (sheet.get("structurePlan") or {}).get("controls") or {}
    if any(leaf.get("stopR1") for leaf in controls.get("config", {}).get("leaves", [])):
        keys["@stay"] = "ae-dwg-stop-2519-v2"
    files, stamps = {}, {}
    for key in sorted(set(keys.values())):
        path = price_library.asset_path(root, key, "mesh")
        if path:
            stat = path.stat()
            files[key] = path
            stamps[key] = [stat.st_size, stat.st_mtime_ns]
    revision = source.get("revision")
    # A hit is honoured only after checking access, dimensions, the effective revision and asset versions.
    signature = sales_estimate_cache.digest([COMPANY, sheet, keys, stamps, source.get("task"), revision,
                                             source.get("placement"), (qid, lid) if revision else None])
    if isinstance(known, list) and signature in known[:12]:
        return {"signature": signature}
    meshes = {}
    for key, path in files.items():
        try:
            mesh = json.loads(path.read_bytes())
            if isinstance(mesh, dict) and isinstance(mesh.get("parts"), list):
                meshes[key] = {"parts": mesh["parts"]}
        except (OSError, ValueError):
            continue  # Unavailable fittings are disclosed separately in the viewer.
    cabinet_mesh = source.get("mesh")
    if cabinet_mesh:
        cabinet_mesh = {k: cabinet_mesh[k] for k in ("dimensions", "hinge", "doorHinge", "parts", "parameters")
                        if k in cabinet_mesh}
    placement = source.get("placement") or {}
    items = [{k: item[k] for k in ("id", "version", "name", "perUnit", "fitOverrides", "placement", "frozenFitting")
              if k in item} for item in placement.get("assembly") or []]
    return dict(signature=signature, sheet=sheet, keys=keys, meshes=meshes, revision=revision,
                cabinet=cabinet_mesh, items=items, hingeSettings=placement.get("hingeSettings"),
                lockRules=placement.get("lockRules"))


def preview_assembly(db, qid, lid, data, *, root=None, covers=None, version_only=False, cache_path=None):
    doc = documents(db, qid)
    require_review_editable(doc.get("review"))
    line = next((item for item in doc["lines"] if item["key"] == lid), None)
    need(line, "未找到报价明细。", 404)
    need(type(data.get("revision")) is int and line["revision"] == data["revision"],
         "明细已更新，请重新载入后核对随柜附件。", 409)
    need(not doc["hasOfficialVersion"] and line["status"] != "submitted", "已交接或已批准的清单只读。", 409)
    independent = sales_assembly.independent_parts(db, qid, lid)
    supplied = data if version_only else data.get("fields")
    need(isinstance(supplied, dict), "请选择柜体产品。")
    cache = version = None
    if cache_path or version_only:
        from sales_cost_dependencies import match_stamps
        model = {"AE_SINGLE": "AE-101", "AE_DOUBLE": "AE-202"}.get(str(supplied.get("model")), "")
        fitting, stamp = match_stamps(db, COMPANY, model, independent)
        # Renew viewer grants without expiring the underlying technical match.
        version = sales_estimate_cache.digest([stamp, int(time.time()) // 600])
        if version_only:
            return {"matchVersion": version}
        cache = sales_estimate_cache.AssemblyMatches(cache_path, COMPANY, qid, lid, fitting)
    fields = configuration_fields(db, qid, line, supplied)
    need(fields["kind"] == "cabinet", "请选择柜体产品。")
    result = sales_assembly.preview(db, COMPANY, fields, supplied.get("catalogParts"), line["fields"],
                                    independent=independent, option_cache=cache)
    if version:
        result["matchVersion"] = version
    if independent:
        result["independent"] = sorted({p["id"] for p in independent})
    _assembly_previews(db, qid, lid, line["revision"], result["options"], root, covers)
    return result


def preview_bom(db, qid, lid, data):
    doc = documents(db, qid)
    line = next((l for l in doc["lines"] if l["key"] == lid), None)
    need(line, "未找到报价明细。", 404)
    need(type(data.get("revision")) is int and line["revision"] == data["revision"],
         "明细已更新，请重新载入后核对 BOM。", 409)
    if "history" in data:
        return quote_bom.preview(db, COMPANY, qid, line, {}, data)
    require_review_editable(doc.get("review"))
    need(not doc["hasOfficialVersion"] and line["status"] != "submitted", "已交接或已批准的清单只读。", 409)
    fields = selection_fields(db, qid, line, data.get("fields"), bind=False)
    return quote_bom.preview(db, COMPANY, qid, line, fields, data)


def preview_remark(db, qid, lid, data):
    doc = documents(db, qid)
    require_review_editable(doc.get("review"))
    line = next((item for item in doc["lines"] if item["key"] == lid), None)
    need(line, "此报价没有这项明细。", 404)
    need(line["revision"] == data.get("revision"), "此明细已更新，请重新载入。", 409)
    return {"remark": quote_remarks.configuration_remark(selection_fields(db, qid, line, data.get("fields")))}


def quote_log_state(db, qid):
    """Only sales-facing fields belong in the quote's shared change history."""
    row = db.execute("SELECT header FROM quotes WHERE id=? AND company=? AND owner=?",
                     (qid, COMPANY, db.owner)).fetchone()
    if not row:
        return None
    header = json.loads(row["header"])
    pricing = header.get("draftQuoteOutput") or {}
    state = {"项目总运费": f"{quote_flow.draft_freight_total(pricing) / 100:.2f} 元"}
    for line in db.execute("SELECT id,seed,fields,ordinal FROM lines WHERE quote_id=? ORDER BY ordinal", (qid,)):
        key, fields = line["id"], json.loads(line["fields"])
        name = json.loads(line["seed"]).get("name", "") or str(line["ordinal"])
        series = pricing_series(fields)
        factor = saved_product_discount(pricing, key, series)
        if series == "ACCESSORY" and not fields.get("accessoryDiscountable"):
            factor = 1
        edit = pricing.get("edits", {}).get(key, {})
        unit = edit.get("unitPriceCents", fields.get("reviewUnitPriceCents"))
        dimensions = [str(fields.get(k) or "—") for k in ("width", "depth", "height")]
        parts = [str(p.get("name") or p.get("code") or p.get("id")) + " × " + str(p.get("perUnit", 1))
                 for items in (fields.get("catalogParts") or {}).values() for p in items if isinstance(p, dict)]
        parts.extend(str(p.get("name")) + " × " + str(p.get("perUnit", 1))
                     for p in fields.get("extras") or [] if isinstance(p, dict) and p.get("name"))
        state[key] = {
            "产品名称": name, "序号": str(line["ordinal"]), "产品系列": fields.get("series"),
            "规格型号": " × ".join(dimensions) if series != "ACCESSORY" else fields.get("model"),
            "数量": fields.get("quantity"), "材质": fields.get("material"), "料厚": fields.get("thickness"),
            "表面处理": fields.get("finish"), "色号": fields.get("color"), "门型": fields.get("frontDoor"),
            "附件": "、".join(parts), "折扣系数": f"{factor if factor is not None else 1:g}",
            "报价": f"{unit / 100:.2f} 元" if unit is not None else "", "报价备注": edit.get("note"),
        }
    return state


def record_quote_change(db, qid, before, route):
    after = quote_log_state(db, qid)
    if after is None:
        return
    action = {"quote-generated": "生成报价单", "revision-quote-sheet": "重新生成报价单",
              "confirm-calculation": "计算报价", "pricing": "调整报价设置", "quote-output": "修改报价单",
              "products": "修改产品", "lines": "修改选型", "drawings": "更新图纸",
              "files": "上传图纸", "replace": "替换图纸", "bid-tracking": "更新投标信息"}.get(route, "修改报价")
    changed = False
    for key in dict.fromkeys([*before, *after]):
        old, new = before.get(key), after.get(key)
        if old == new:
            continue
        changed = True
        if key == "项目总运费":
            quote_ledger.log(db, qid, action + " · " + key, old, new)
        elif not old or not new:
            quote_ledger.log(db, qid, "新增产品" if new else "删除产品",
                             old["产品名称"] if old else "", new["产品名称"] if new else "")
        else:
            for label in new:
                if old[label] != new[label]:
                    quote_ledger.log(db, qid, f"{action} · {new['产品名称']} · {label}",
                                     str(old[label] or ""), str(new[label] or ""))
    if not changed and route in {"quote-generated", "revision-quote-sheet", "confirm-calculation",
                                 "drawings", "files", "replace", "bid-tracking", "quote-output"}:
        quote_ledger.log(db, qid, action, "", "")


def save_quote_pricing(db, qid, data, *, legacy=False):
    quote = record(db, qid)
    need(quote["owner"] == db.owner, "只能修改本人负责的报价。", 403)
    doc = documents(db, qid)
    require_review_editable(doc.get("review"))
    need(not doc["hasOfficialVersion"], "报价已有批准版本，报价设置只读。", 409)
    header = json.loads(quote["header"])
    previous = header.get("draftQuoteOutput", {"revision": 0, "edits": {}})
    need(type(data.get("revision")) is int and data["revision"] == previous["revision"],
         "报价单已被更新，请刷新后再保存报价设置。", 409)
    pricing = dict(previous)
    if "batchLineKeys" in data:
        need(not legacy and quote_batches.editable(doc), "该单据不能分批调价。", 409)
        chosen = quote_batches.check_scope(doc, data["batchLineKeys"])
        if len(chosen) < len(doc["lines"]):
            need("projectFreightCents" in data or "projectFreightCents" in previous,
                 "请按本批填写运费。", 409)
            pricing["batchLineKeys"] = data["batchLineKeys"]
        else:
            pricing.pop("batchLineKeys", None)
    scoped = set(pricing.get("batchLineKeys", ()))
    if scoped:
        need(not legacy and not data.get("seriesDiscountFactors") and
             isinstance(data.get("lineDiscountFactors", {}), dict) and
             set(data.get("lineDiscountFactors", {})) <= scoped, "请仅保存本批产品的折扣。", 409)
    discount_changes = {}
    if "projectFreightCents" in previous:
        need(not legacy and not {"productFreightCents", "replaceLegacyFreight"} & data.keys(),
             "请刷新页面后按项目填写运费。", 409)
    if legacy:
        need(not previous.get("productFreightCents"), "请按产品保存运费。", 409)
        cents = quote_flow.checked_freight_cents(data.get("freightCents"))
        if cents != previous.get("freightCents", 0):
            pricing["freightCents"] = cents
    else:
        if "projectFreightCents" in data:
            need(not {"productFreightCents", "freightCents", "replaceLegacyFreight"} & data.keys(),
                 "项目运费不能与其他运费同时填写。")
            cents = quote_flow.checked_freight_cents(data["projectFreightCents"])
            need(not cents or quote_flow.allocate_project_freight(cents, [row for row in doc["lines"] if not scoped or row["key"] in scoped]), "请先填写产品数量。")
            pricing.pop("freightCents", None)
            pricing.pop("productFreightCents", None)
            pricing["projectFreightCents"] = cents
        if "productFreightCents" in data:
            line_ids = {line["key"] for line in doc["lines"]}
            product_freight = quote_flow.checked_product_freight(data["productFreightCents"], line_ids)
            if product_freight or "productFreightCents" in previous:
                pricing["productFreightCents"] = product_freight
        replace_legacy_freight = data.get("replaceLegacyFreight", False)
        need(type(replace_legacy_freight) is bool, "运费设置无效。")
        if replace_legacy_freight:
            need("productFreightCents" in data and previous.get("freightCents", 0) > 0,
                 "运费已更新，请刷新后再保存。", 409)
            pricing.pop("freightCents", None)
        need(not {"discountFactor", "productDiscountFactors"} & data.keys(), "请刷新页面后按系列保存折扣。", 409)
        series_by_line = {line["key"]: pricing_series(line["fields"]) for line in doc["lines"]}
        series_changes = data.get("seriesDiscountFactors", {})
        supported_series = set(series_by_line.values()) - {""}
        if supported_series & quick_quote.AE_FACE_SERIES:
            supported_series.add("AE")
        need(isinstance(series_changes, dict) and set(series_changes) <= supported_series,
             "报价单的产品系列已变化，请核对选型后再保存。", 409)
        need(all(type(factor) in (int, float) and 0 <= factor <= 1 for factor in series_changes.values()),
             "系列折扣系数须在 0 到 1 之间。")
        if series_changes:
            pricing["seriesDiscountFactors"] = {**previous.get("seriesDiscountFactors", {}), **series_changes}
        line_changes = quote_flow.checked_product_discounts(data.get("lineDiscountFactors", {}), set(series_by_line))
        if line_changes:
            apply_output_discounts(pricing, doc["lines"], line_changes)
        if series_changes or line_changes:
            discount_changes = {key: factor for key, series in series_by_line.items()
                                if (factor := saved_product_discount(pricing, key, series))
                                != saved_product_discount(previous, key, series)}
    quote_flow.checked_freight_cents(quote_flow.draft_freight_total(pricing))
    if pricing == previous:
        return doc
    changed_lines = [line for line in doc["lines"] if line["key"] in discount_changes]
    if changed_lines:
        overrides = dict(pricing.get("edits", {}))
        recalculate = [line for line in changed_lines
                       if doc.get("review") or overrides.get(line["key"], {}).get("componentPrices")]
        prices = {}
        audits = {}
        if recalculate:
            submission = [{"key": line["key"], "revision": line["revision"], "factor": discount_changes[line["key"]],
                           "configuration": line["fields"]} for line in recalculate]
            checked = list(prepared_sales_lines(db, {**doc, "lines": recalculate, "draftQuoteOutput": pricing}, submission))
            result = quick_quote.calculate_sales(db, COMPANY, checked)
            prices = {row["id"]: sales_result_unit_cents(row) for row in result["lines"]}
            audits = result["priceAudit"]
        for line in changed_lines:
            key = line["key"]
            override = dict(overrides.get(key, {}))
            price = prices.get(key)
            if override.get("componentPrices"):
                price = quick_quote.component_unit_cents(audits[key], override["componentPrices"])
                override["unitPriceCents"] = price
            else:
                override.pop("unitPriceCents", None)
            if override:
                overrides[key] = override
            else:
                overrides.pop(key, None)
            if doc.get("review") and price != line.get("unitPriceCents"):
                fields = {**line["fields"], "reviewUnitPriceCents": price}
                # Discounts already have their own output revision. Do not detach
                # a pending technical task or a submitted receipt from its input.
                step = 0 if line.get("engineering") and line["engineering"]["state"] != "superseded" else 1
                db.execute("UPDATE lines SET fields=?,revision=revision+?,updated=? WHERE quote_id=? AND id=?",
                           (encoded(fields), step, now(), qid, key))
        pricing["edits"] = overrides
    header["draftQuoteOutput"] = {**pricing, "revision": previous["revision"] + 1}
    header.pop("draftQuoteGenerated", None)
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    return documents(db, qid)


def save_quote_freight(db, qid, data):
    return save_quote_pricing(db, qid, data, legacy=True)


def apply_output_discounts(pricing, lines, changes):
    # Materialize the affected series first so other products retain their own rate.
    factors = dict(pricing.get("productDiscountFactors", {}))
    series_rates = dict(pricing.get("seriesDiscountFactors", {}))
    affected = set()
    for line in lines:
        if line["key"] in changes:
            series = pricing_series(line["fields"])
            need(series != "ACCESSORY" or line["fields"].get("accessoryDiscountable"), "该附件不参与折扣。")
            affected.add(series)
            if series in quick_quote.AE_FACE_SERIES:
                affected.update(quick_quote.AE_FACE_SERIES)
    for line in lines:
        series = pricing_series(line["fields"])
        if series in affected:
            factor = changes.get(line["key"], saved_product_discount(pricing, line["key"], series))
            if factor is not None:
                factors[line["key"]] = factor
    for series in affected:
        series_rates.pop(series, None)
    pricing["productDiscountFactors"] = factors
    pricing["seriesDiscountFactors"] = series_rates


def save_quote_output(db, qid, data, *, revision_sheet=False):
    quote = record(db, qid)
    header = json.loads(quote["header"])
    version_id = data.get("versionId")
    edits = data.get("edits")
    need(isinstance(edits, list), "报价单明细格式无效。")
    source = data.get("reviewSource")
    nature = data.get("orderNature")
    if source is None:
        need(nature in ("INTERNAL", "EXTERNAL"), "请选择内部或外部。")
    if source is not None or "projectFreightCents" in data:
        need(version_id is None and quote["owner"] == db.owner, "仅报价负责人可修改当前稿。", 403)
    if version_id is None:
        doc = documents(db, qid)
        require_review_editable(doc.get("review"))
        need(not doc["hasOfficialVersion"],
             "报价已有批准版本，请重新打开。", 409)
        existing = header.get("draftQuoteOutput", {})
        if existing.get("batchLineKeys"):
            doc = quote_batches.scope_for_preview(doc)
    else:
        version_id = uid(version_id)
        need(db.execute("SELECT 1 FROM quote_versions WHERE id=? AND quote_id=?", (version_id, qid)).fetchone(),
             "未找到对应的报价版本。", 404)
        need(not edits, "已批准版本的单价和备注只读。", 409)
        outputs = header.setdefault("versionQuoteOutputs", {})
        existing = outputs.get(version_id, {})

    previous = existing.get("revision", 0)
    need(type(data.get("revision")) is int and data["revision"] == previous,
         "报价单已被更新，请返回详情后重新生成。", 409)
    if source is not None:
        review = doc.get("review")
        need(review and review["status"] == "revision" and source == revision_sheet_source(doc, review["round"]),
             "当前修改稿已变化，请刷新后重新核价。", 409)
    changes = dict(existing.get("edits", {}))
    discounts = {}
    if edits:
        for line in doc["lines"]:
            fields = line["fields"]
            # The prior submitted unit is available for negotiated revisions of legacy models.
            # No new BOM price is calculated. Resubmission still requires full selection checks.
            legacy = (source and line.get("unitPriceCents") is not None and not fields.get("series")
                      and not fields.get("materialBom") and not fields.get("bomEnabled") and quote_bom.ae(fields))
            if not legacy:
                quote_bom.guard_price(fields)
            if line["fields"].get("kind") != "accessory":
                quick_quote.check_catalog_sales(db, COMPANY, line["fields"])
        lines = {line["key"]: line for line in doc["lines"]}
        keys = set()
        for edit in edits:
            need(isinstance(edit, dict) and set(edit) <= {"key", "revision", "unitPriceCents", "note", "componentPrices", "discountFactor"}, "报价单明细格式无效。")
            key = uid(edit.get("key"))
            line = lines.get(key)
            need(line and key not in keys and type(edit.get("revision")) is int and edit["revision"] == line["revision"],
                 "产品明细已变化，请返回详情后重新生成报价单。", 409)
            keys.add(key)
            row = dict(changes.get(key, {}))
            if "unitPriceCents" in edit:
                price = edit["unitPriceCents"]
                need(type(price) is int and 0 <= price <= 100_000_000_000, "请填写有效的折后单价。")
                row["unitPriceCents"] = price
            if "discountFactor" in edit:
                factor = edit["discountFactor"]
                need("unitPriceCents" in edit and type(factor) in (int, float) and 0 <= factor <= 1, "产品折扣无效。")
                discounts[key] = factor
            if "componentPrices" in edit:
                prices = edit["componentPrices"]
                need("unitPriceCents" in edit and isinstance(prices, dict) and len(prices) <= 301,
                     "调价分项与折后单价须一起保存。")
                for component, price in prices.items():
                    need(component == "cabinet" or (component.startswith("attachment:") and
                         price_library.ITEM_KEY.fullmatch(component.removeprefix("attachment:"))),
                         "核价分项无效。")
                    need(type(price) is int and 0 <= price <= 100_000_000_000, "请填写有效的分项金额。")
                row["componentPrices"] = prices
            if "note" in edit:
                note = edit["note"]
                need(isinstance(note, str) and len(note) <= quote_remarks.MAX_REMARK_LENGTH, "报价单备注格式无效或过长。")
                row["note"] = note
            if row:
                changes[key] = row

    updated = {**existing, "revision": previous + 1, "edits": changes}
    if source is None:
        updated["orderNature"] = nature
    if discounts:
        # Preserve effective series rates for unquoted siblings too.
        lines_to_price = documents(db, qid)["lines"] if existing.get("batchLineKeys") else doc["lines"]
        apply_output_discounts(updated, lines_to_price, discounts)
    if "projectFreightCents" in data:
        cents = quote_flow.checked_freight_cents(data["projectFreightCents"])
        need(not cents or quote_flow.allocate_project_freight(cents, doc["lines"]), "请先填写产品数量。")
        need(data.get("freightLines") == [{"key": line["key"], "revision": line["revision"]} for line in doc["lines"]],
             "产品明细已变化，请刷新后重新分摊运费。", 409)
        updated.pop("freightCents", None)
        updated.pop("productFreightCents", None)
        updated["projectFreightCents"] = cents
    if source is not None:
        audits = revision_with_audit(db, doc).get("priceAudit", {})
        for edit in edits:
            line = lines[edit["key"]]
            if revision_sheet:
                need(set(edit) <= {"key", "revision", "unitPriceCents", "note"} and
                     ("unitPriceCents" in edit or "note" in edit), "请仅调整报价单价格和备注。")
                fields = {**line["fields"], "reviewUnitPriceCents": edit.get("unitPriceCents", line["unitPriceCents"])}
                if "note" in edit:
                    fields.update(quoteRemark=edit["note"], quoteRemarkManual=True)
                # A commercial edit must not detach a technical receipt from the selected drawing.
                step = 0 if line.get("engineering") and line["engineering"]["state"] != "superseded" else 1
                db.execute("UPDATE lines SET fields=?,revision=revision+?,updated=? WHERE quote_id=? AND id=?",
                           (encoded(fields), step, now(), qid, line["key"]))
                continue
            need(set(edit) == {"key", "revision", "unitPriceCents", "discountFactor"}, "请仅调整产品折扣和运费。")
            rate = edit["discountFactor"]
            base = line.get("unitPriceCents")
            need(base is not None, "请先核对当前报价单价。")
            audit = audits.get(line["key"])
            if audit and quick_quote.component_unit_cents(audit, {}) == base:
                adjust_frozen_audit(audit, rate, {})
                expected = quick_quote.component_unit_cents(audit, {})
            else:
                expected = int((Decimal(base) * Decimal(str(rate))).quantize(Decimal(1), rounding=ROUND_HALF_UP))
            need(edit["unitPriceCents"] == expected, "报价已变化，请重新核对折扣。", 409)
            fields = {**line["fields"], "reviewUnitPriceCents": edit["unitPriceCents"]}
            db.execute("UPDATE lines SET fields=?,revision=revision+1,updated=? WHERE quote_id=? AND id=?",
                       (encoded(fields), now(), qid, line["key"]))
        header.pop("revisionQuoteGenerated", None)
    if version_id is None:
        header["draftQuoteOutput"] = updated
        if doc.get("draftQuoteGenerated"):
            header["draftQuoteGenerated"] = {**doc["draftQuoteGenerated"], "outputRevision": updated["revision"]}
    else:
        outputs[version_id] = updated
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    if version_id is None and "projectFreightCents" in updated:
        updated["productFreightCents"] = quote_flow.allocate_project_freight(updated["projectFreightCents"], doc["lines"])
    return updated


def calculation_rows(doc, submitted):
    need(isinstance(submitted, list) and len(submitted) == len(doc["lines"])
         and all(isinstance(item, dict) for item in submitted),
         "请选择需要核算的整单产品。")
    by_key = {uid(item.get("key")): item for item in submitted}
    need(doc["lines"] and set(by_key) == {line["key"] for line in doc["lines"]}, "报价明细已变化，请刷新。", 409)
    pricing = doc.get("draftQuoteOutput", {})
    for line in doc["lines"]:
        item = by_key[line["key"]]
        configuration = item.get("configuration", item.get("fields"))
        fields = line["fields"] if line["status"] == "submitted" or not isinstance(configuration, dict) else configuration
        saved_factor = saved_product_discount(pricing, line["key"], pricing_series(fields))
        need(type(item.get("revision")) is int and item["revision"] == line["revision"], "选型已更新，请刷新。", 409)
        factor = item.get("factor")
        need(type(factor) in (int, float) and 0 <= factor <= 1, "折扣系数无效。")
        yield line, {**item, "factor": saved_factor} if saved_factor is not None else item


def calculate_quote(db, qid, data):
    need(not getattr(db, "number_prefix", ""), "测试区请使用工作台内的报价试算和技术核算。", 403)
    doc = documents(db, qid)
    require_review_editable(doc.get("review"))
    coefficients = data.get("coefficients")
    need(isinstance(coefficients, dict) and len(coefficients) <= 11
         and all(type(value) in (int, float) and math.isfinite(value) and value >= 0
                 for value in coefficients.values()), "报价系数无效。")
    checked = []
    for line, item in calculation_rows(doc, data.get("lines")):
        fields = configuration_fields(db, qid, line, item.get("fields"), True)
        if "mountMaterial" in fields:
            quick_quote.cabinet_material(fields)
        fields["catalogParts"] = quick_quote.cabinet_picks(
            db, COMPANY, fields, item["fields"].get("catalogParts"), line["fields"], confirm=True
        )
        if sales_ae(line["fields"]):
            sales_assembly.guard_independent(db, COMPANY, qid, line, fields, fields["catalogParts"])
        quote_bom.guard_price(line["fields"])
        quote_bom.guard_price(fields)
        quote_bom.require_business(quote_bom.selected(fields))
        entry = {"id": line["key"], "name": line["name"], "fields": fields, "factor": item["factor"]}
        if fields.get("series"):
            entry.update(product_code=fields["model"], variant_code=fields["variantCode"])
        checked.append(entry)
    return quote_calculation.calculate({"quoteId": qid, "code": doc["code"], "coefficients": coefficients, "lines": checked})


def calculate_sales_price(db, qid, data):
    doc = sales_calculation_scope(documents(db, qid), data)
    require_review_editable(doc.get("review"))
    checked = []
    for line, item in calculation_rows(doc, data.get("lines")):
        quote_bom.guard_price(line["fields"])
        fields = item.get("fields")
        need(isinstance(fields, dict), "请检查选型明细。")
        if line["fields"].get("kind") == "accessory" or fields.get("kind") == "accessory":
            fields = selection_fields(db, qid, line, fields, True, bind=False)
        else:
            quote_bom.guard_price(dict(fields, kind="cabinet"))
            if ("cabinetMaterial" in fields or "mountMaterial" in fields or "mountMaterial" in line["fields"]
                    or "doorLock" in fields or "doorLock" in line["fields"]
                    or "innerEquipment" in fields or "innerEquipment" in line["fields"]):
                normalized = configuration_fields(db, qid, line, dict(fields, kind="cabinet"))
                if line.get("engineering") and line["status"] == "submitted":
                    need(normalized.get("doorLock") == line["fields"].get("doorLock"),
                         "已交接的门锁配置有变更，请先重新交技术核对。", 409)
                    need(normalized.get("innerEquipment") == line["fields"].get("innerEquipment"),
                         "已交接的内门配件有变更，请先重新交技术核对。", 409)
                fields = {k: v for k, v in fields.items() if k not in ("salesAssembly", "doorLock", "innerEquipment")}
                fields = {**fields, **normalized}
            if sales_ae(line["fields"]):
                requested = {kind: fields[key] for kind, key in (("accessory", "accessories"), ("auxiliary", "purchased"))
                             if fields.get(key) is not None} or fields.get("catalogParts")
                if sales_assembly.independent_parts(db, qid, line["key"]):
                    picks = quick_quote.cabinet_picks(db, COMPANY, dict(fields, kind="cabinet"), requested,
                                                      line["fields"], confirm=True)
                    sales_assembly.guard_independent(db, COMPANY, qid, line, fields, picks)
        # Preview uses the saved line's temporary prices, never a client-provided
        # price snapshot or change log. Only confirmation may persist an edit.
        fields = dict(fields)
        quote_temporary_prices.clear(fields)
        for name in ("salesPriceSnapshot", "temporaryPrices"):
            if name in line["fields"]:
                fields[name] = line["fields"][name]
        checked.append((line, {**item, "fields": fields}))
    refresh = data.get("refreshSalesPrices") is True and not doc.get("hasOfficialVersion") and not doc.get("review")
    return quick_quote.calculate_sales(db, COMPANY, checked, refresh=refresh)


def team_quote_ids(db, team):
    if team is None:
        return None
    return {row[0] for row in db.execute(
        """SELECT q.id FROM office_quote_teams g JOIN quotes q ON q.id=g.quote_id
           WHERE q.company=? AND g.team=?""", (COMPANY, team),
    )}


def supervisor_queue(db, owners, quote_ids, *, pending_only=False):
    placeholders = ",".join("?" for _ in owners)
    rows = db.execute(
        f"""SELECT q.id,q.owner,q.code,q.header,r.round,r.version,r.reason,r.returned_at,
                   r.submitted_at,r.submitted_snapshot
            FROM quotes q JOIN quote_review_rounds r ON r.quote_id=q.id
            WHERE q.company=? AND (? OR q.owner<>?) AND q.owner IN ({placeholders})
              AND r.round=(SELECT MAX(s.round) FROM quote_review_rounds s WHERE s.quote_id=q.id)
              AND (NOT EXISTS(SELECT 1 FROM quote_versions v WHERE v.quote_id=q.id)
                   OR ((json_extract(r.previous_snapshot,'$.priceRevisionOf') IS NOT NULL
                        OR json_extract(q.header,'$.draftVersion')=r.version)
                       AND r.version='V'||(SELECT max(number)+1 FROM quote_versions v WHERE v.quote_id=q.id)))
              AND (NOT ? OR r.submitted_at IS NOT NULL)
            ORDER BY r.submitted_at, q.code""",
        (COMPANY, quote_flow.is_designated_admin(db.principal),
         db.owner if db.principal else SUPERVISOR_OWNER, *owners, pending_only),
    )
    items = []
    for row in rows:
        if quote_ids is not None and row["id"] not in quote_ids:
            continue
        header = json.loads(row["header"])
        snapshot = json.loads(row["submitted_snapshot"]) if row["submitted_at"] else None
        items.append({
            "id": row["id"], "code": row["code"], "ownerId": row["owner"],
            "owner": header.get("owner", row["owner"]), "customer": header.get("customer", ""),
            "subject": header.get("subject", ""), "version": row["version"], "round": row["round"],
            "submittedAt": row["submitted_at"], "returnedAt": row["returned_at"] if row["reason"] else None,
            **({"quoteFamily": header["quoteFamily"]} if header.get("quoteFamily") else {}),
            "reason": row["reason"], "status": "approval" if snapshot else "revision",
            "amountCents": quote_flow.review_total(snapshot["lines"], snapshot.get("freightCents", 0)) if snapshot else None,
        })
    return items


def price_revision_state(db, version):
    """Only the latest eligible version can be used as the immutable base of a price revision."""
    if version.get("ownerId") != db.owner or any(version.get(k) for k in
            ("contractId", "salesOrderId", "customerOutcome", "customerHold")):
        return None
    qid = version["quoteId"]
    latest = db.execute("SELECT max(number) FROM quote_versions WHERE company=? AND quote_id=?",
                        (COMPANY, qid)).fetchone()[0]
    if version["number"] != latest or latest >= 999999:
        return None
    quote = db.execute("SELECT header FROM quotes WHERE id=? AND owner=?", (qid, db.owner)).fetchone()
    if not quote or db.execute("SELECT 1 FROM quote_ledger_states WHERE quote_id=? AND state='trash'", (qid,)).fetchone():
        return None
    if json.loads(quote["header"]).get("draftVersion"):
        return None
    draft = json.loads(quote["header"]).get("priceRevisionDraft")
    number = f"V{latest + 1}"
    review = latest_review(db, qid)
    pending = review and review["version"] == number
    result = {"version": number, "round": review["round"] if review else 0,
              "pending": bool(pending and review["submitted_at"]),
              "reason": review["reason"] if pending and not review["submitted_at"] else ""}
    if draft and draft["source"] == version["id"]:
        result.update(token=draft["token"], sheet=draft["sheet"])
    return result


def revised_prices(version, data):
    # Read prices, line identities, quantities and discount eligibility exclusively from the approved version.
    audit = json.loads(json.dumps(version.get("priceAudit", {})))
    saved = {s["key"]: s for s in version.get("selection", [])}
    keys = {line["lineId"] for line in version["lines"]}
    factors = quote_flow.checked_product_discounts(data.get("factors"), keys)
    need(set(factors) == keys, "请核对所有产品的折扣。")
    freight = quote_flow.checked_freight_cents(data.get("freightCents"))
    changed = freight != version.get("freightCents", 0)
    lines = []
    for line in version["lines"]:
        key = line["lineId"]
        origin = saved.get(key, {})
        fields = dict(origin.get("fields", {}))
        qty = format(Decimal(str(line["quantity"])).normalize(), "f")
        fields.update(quantity=qty, unit=line["unit"], model=line["specification"], quoteRemark=line.get("note", ""))
        if not fields.get("kind"):
            fields["kind"] = line.get("productKind") or "cabinet"
        entry = audit.get(key)
        old = version.get("productDiscountFactors", {}).get(key, version.get("discountFactor"))
        if old is None:
            old = entry.get("factor", 1) if entry else 1
        price = line["unitPriceCents"]
        if factors[key] != old:
            need(not (entry and entry.get("standalone") and not entry.get("discountable"))
                 and not (fields["kind"] == "accessory" and not fields.get("accessoryDiscountable")
                          and not (entry and entry.get("discountable"))), "固定价附件不可打折。")
            changed = True
            if entry:
                adjust_frozen_audit(entry, factors[key], {})
                price = entry["cabinetDiscountedCents"] + sum(a["discountedCents"] for a in entry["attachments"])
            else:
                need(old > 0, "原折扣为零且缺少面价，无法还原单价。")
                price = int((Decimal(price) * Decimal(str(factors[key])) / Decimal(str(old))).quantize(
                    Decimal("1"), rounding=ROUND_HALF_UP))
            need(0 <= price <= 100_000_000_000, "折后单价超出范围。")
        lines.append(dict(key=key, name=line["name"], fields=fields, unitPriceCents=price,
                          files=origin.get("files") or ([{"id": line["fileId"], "name": line["drawing"],
                              "revisionLabel": line["revision"]}] if line.get("fileId") else []),
                          revisionLabel=line["revision"], originalFileId=line["fileId"]))
    need(changed, "请先修改运费或折扣。")
    shares = quote_flow.allocate_project_freight(freight, lines)
    need(sum(shares.values()) == freight and quote_flow.review_total(lines, freight) is not None,
         "产品数量或金额无效，无法分摊运费。")
    return dict(code=version["code"], customer=version["customer"], lines=lines, priceAudit=audit,
                freightCents=freight, productFreightCents=shares, productDiscountFactors=factors,
                priceRevisionOf=version["id"])


def revise_approved_prices(db, company, owner, version_id, data):
    version = quote_flow.get_version(db, company, owner, version_id)
    state = price_revision_state(db, version)
    need(state and not state["pending"], "该版本已锁定或已有更新版本，请刷新。", 409)
    need(data.get("token") == state.get("token") and data.get("round") == state["round"],
         "修改稿或审核状态已变化，请刷新。", 409)
    qid = version["quoteId"]
    quote = record(db, qid)
    header = json.loads(quote["header"])
    action = data.get("action")
    at = now()
    if action == "generate":
        snapshot = revised_prices(version, data)
        sheet = review_quote_sheet(qid, snapshot, state["round"] + (0 if state["reason"] else 1), state["version"], at, "revision-preview")
        header["priceRevisionDraft"] = dict(source=version_id, token=str(uuid.uuid4()), sheet=sheet, snapshot=snapshot)
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    else:
        need(action == "submit" and state.get("token"), "请重新生成报价单再提交。")
        quote_customers.guard_submission(db, company, header)
        draft = header["priceRevisionDraft"]
        snapshot = encoded(draft["snapshot"])
        review = latest_review(db, qid)
        if review and review["version"] == state["version"]:
            need(draft["sheet"]["round"] == review["round"], "退回后请重新生成报价单。", 409)
            db.execute("UPDATE quote_review_rounds SET submitted_snapshot=?,submitted_at=? WHERE quote_id=? AND round=?",
                       (snapshot, at, qid, review["round"]))
        else:
            db.execute("""INSERT INTO quote_review_rounds(quote_id,round,version,reason,reviewer,returned_at,
                       previous_snapshot,submitted_at,submitted_snapshot) VALUES(?,?,?,?,?,?,?,?,?)""",
                       (qid, state["round"]+1, state["version"], "", "", at, snapshot, at, snapshot))
    quote_ledger.log(db, qid, "重新生成报价单" if action == "generate" else "新版报价送审", version["version"], state["version"])
    return price_revision_state(db, version)


def supervisor_review(db, qid, owners):
    quote = db.execute("SELECT * FROM quotes WHERE id=? AND company=?", (qid, COMPANY)).fetchone()
    excluded_owner = db.owner if db.principal else SUPERVISOR_OWNER
    allowed = not db.principal or db.execute(
        "SELECT 1 FROM office_quote_teams WHERE quote_id=? AND team=?", (qid, db.principal.team)
    ).fetchone()
    self_review = quote_flow.is_designated_admin(db.principal) and quote and quote["owner"] == db.principal.id
    need(quote and allowed and quote["owner"] in owners and (quote["owner"] != excluded_owner or self_review),
         "找不到可审批的销售人员报价。", 404)
    if db.principal and not self_review:
        staff_business.review_quote(db.principal, COMPANY, quote["owner"])
    review = latest_review(db, qid)
    need(review and review["submitted_at"] and review["submitted_snapshot"], "当前报价已处理，请刷新待审批列表。", 409)
    snapshot = json.loads(review["submitted_snapshot"])
    latest = db.execute("SELECT id,number FROM quote_versions WHERE quote_id=? ORDER BY number DESC LIMIT 1",
                        (qid,)).fetchone()
    if latest:
        revision = snapshot.get("priceRevisionOf") or snapshot.get("selectionRevisionOf")
        need(revision == latest["id"] and review["version"] == f"V{latest['number'] + 1}",
             "当前报价已处理，请刷新待审批列表。", 409)
    return quote, review, snapshot


def team_quote_records(db, owners, quote_ids):
    placeholders = ",".join("?" for _ in owners)
    rows = db.execute(
        f"""SELECT q.id,q.code,q.owner,q.header,
              (SELECT json_group_array(json(l.fields)) FROM lines l WHERE l.quote_id=q.id) AS all_fields,
              (SELECT l.fields FROM lines l WHERE l.quote_id=q.id ORDER BY l.ordinal LIMIT 1) AS first_fields,
              EXISTS(SELECT 1 FROM lines l WHERE l.quote_id=q.id)
                AND NOT EXISTS(SELECT 1 FROM lines l WHERE l.quote_id=q.id AND l.status!='submitted') AS in_costing
            FROM quotes q WHERE q.company=? AND q.owner IN ({placeholders})
              AND NOT EXISTS(SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=q.id AND s.state='trash')""",
        (COMPANY, *owners),
    )
    records = []
    for row in rows:
        if quote_ids is not None and row["id"] not in quote_ids:
            continue
        header = json.loads(row["header"])
        fields = json.loads(row["first_fields"] or "{}")
        profile = customers.report_profile(db, COMPANY, header.get("customerId"))
        records.append({
            "key": row["id"], "code": row["code"], "ownerId": row["owner"],
            "owner": header.get("owner") or row["owner"], "customer": header.get("customer", ""),
            "customerId": header.get("customerId"),
            "customerIndustry": profile["industry"], "customerAlias": profile["alias"],
            "cabinetQuantity": quote_flow.cabinet_quantity(json.loads(row["all_fields"])),
            "subject": header.get("subject", ""), "createdAt": header.get("createdAt", ""),
            "stage": "待核算" if row["in_costing"] else "草稿",
            "projectType": "钣金" if fields.get("kind") in ("cabinet", "sheet") else "",
            "productSeries": fields.get("series", ""), "productKind": fields.get("kind", ""),
        })
    return records


def decide_supervisor_review(db, qid, owners, data):
    quote, review, snapshot = supervisor_review(db, qid, owners)
    need(type(data.get("round")) is int and data["round"] == review["round"], "送审版本已变化，请重新打开。", 409)
    at = now()
    decision = data.get("decision")
    if decision == "return":
        reason = quote_flow.required_text(data.get("reason"), 2000, "退回意见")
        db.execute(
            "INSERT INTO quote_review_rounds(quote_id,round,version,reason,reviewer,returned_at,previous_snapshot) VALUES(?,?,?,?,?,?,?)",
            (qid, review["round"] + 1, review["version"], reason,
             db.principal.name if db.principal else SUPERVISOR, at, review["submitted_snapshot"]),
        )
        if db.principal:
            accounts.audit(db, db.owner, "退回报价", qid)
        return {"status": "revision"}
    need(decision == "approve", "请选择审批操作。")
    version = re.fullmatch(r"V([1-9][0-9]{0,5})", review["version"])
    need(version, "送审版本号无效。", 409)
    if snapshot.get("priceRevisionOf"):
        base = quote_flow.get_version(db, COMPANY, quote["owner"], snapshot["priceRevisionOf"])
        need(not any(base.get(k) for k in ("contractId", "salesOrderId", "customerOutcome", "customerHold")),
             "原报价状态已变化，无法批准改价。", 409)
    save_official_quote(db, quote, snapshot, int(version[1]), at)
    if snapshot.get("selectionRevisionOf"):
        current = json.loads(db.execute("SELECT header FROM quotes WHERE id=?", (qid,)).fetchone()[0])
        for field in ("draftVersion", "copiedVersionId", "copyRequestId"):
            current.pop(field, None)
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(current), qid))
    if snapshot.get("priceRevisionOf"):
        current = json.loads(db.execute("SELECT header FROM quotes WHERE id=?", (qid,)).fetchone()[0])
        current.pop("priceRevisionDraft", None)
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(current), qid))
    if db.principal:
        accounts.audit(db, db.owner, "批准报价", qid)
    return {"status": "approved"}


def approved_drawing(db, qid, line):
    preferred = line.get("originalFileId")
    if "originalFileId" not in line and len(line.get("files") or []) > 1:
        receipt = drawing_receipt(db, qid, line)
        if receipt:
            preferred = (receipt["line"].get("files") or [{}])[0].get("id")
    return quote_main_drawing(line, preferred)


def save_official_quote(db, quote, snapshot, number, at):
    qid = quote["id"]
    header = json.loads(quote["header"])
    lines = []
    for line in snapshot["lines"]:
        fields = line["fields"]
        dimensions = [fields.get(key) or "" for key in ("width", "depth", "height")]
        original = approved_drawing(db, qid, line)
        lines.append({
            "lineId": line["key"], "name": line["name"],
            "specification": " × ".join(dimensions) if all(dimensions) else fields.get("model", ""),
            "quantity": fields["quantity"], "unit": fields["unit"], "unitPriceCents": line["unitPriceCents"],
            "note": fields.get("quoteRemark") if "quoteRemark" in fields else quote_remarks.configuration_remark(fields),
            "fileId": original.get("id"), "drawing": original.get("name"), "revision": original.get("revisionLabel"),
            **({"productKind": "accessory"} if fields.get("kind") == "accessory" else {}),
        })
    approved = {"schemaVersion": 1, "versions": [{
        "quoteId": qid, "number": number, "customer": snapshot["customer"], "subject": header.get("subject") or quote["code"],
        "material": snapshot["lines"][0]["fields"].get("material"),
        "approval": {"at": at, "by": db.principal.name if db.principal else SUPERVISOR, "reference": "APP-" + str(uuid.uuid4())},
        "lines": lines, "freightCents": snapshot.get("freightCents", 0),
        "productFreightCents": snapshot.get("productFreightCents", {}),
        "productDiscountFactors": snapshot.get("productDiscountFactors", {}),
        "discountFactor": snapshot.get("discountFactor"),
    }]}
    quote_flow.import_approved_versions(db, COMPANY, quote["owner"], approved)
    stored = db.execute("SELECT id,snapshot FROM quote_versions WHERE quote_id=? AND number=?", (qid, number)).fetchone()
    frozen = {**json.loads(stored["snapshot"]), "selection": [
        {key: line.get(key) for key in ("key", "fields", "files", "revisionLabel")}
        for line in snapshot["lines"]
    ]}
    if snapshot.get("priceAudit"):
        frozen["priceAudit"] = snapshot["priceAudit"]
    db.execute("UPDATE quote_versions SET snapshot=? WHERE id=?", (encoded(frozen), stored["id"]))
    nature = header.get("draftQuoteOutput", {}).get("orderNature")
    if nature:
        header.setdefault("versionQuoteOutputs", {})[stored["id"]] = {"revision": 1, "orderNature": nature, "edits": {}}
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))


def mesh_encoding(accept):
    """Negotiate only the two representations served by the mesh endpoints."""
    quality = {}
    for item in accept.lower().split(","):
        coding, sep, weight = item.partition(";")
        coding = coding.strip()
        if coding not in ("gzip", "identity", "*"):
            continue
        match = re.fullmatch(r"q\s*=\s*(0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)", weight.strip())
        quality[coding] = 1 if not sep else float(match[1]) if match else 0
    gzip_q = quality.get("gzip", quality.get("*", 0))
    if gzip_q and gzip_q >= quality.get("identity", 0):
        return "gzip"
    need(quality.get("identity", quality.get("*", 1)), "不支持请求的网格传输编码。", 406)
    return "identity"


class Handler(BaseHTTPRequestHandler):
    principal = None
    trial = None
    timeout = 30

    @property
    def catalog_assets(self):
        return (getattr(self.server, "price_assets", None), price_library.workspace_models(self.server.db_path))

    @property
    def office_origin(self):
        return getattr(self.server, "office_origin", None)

    @property
    def role(self):
        return self.principal.role if self.principal else self.server.role

    @property
    def owner(self):
        return self.principal.id if self.principal else OWNER

    @property
    def can_review_quotes(self):
        return self.principal.can_review_quotes if self.principal else self.role == "admin"

    def session_actor(self, db, token):
        if self.trial:
            return trial_workspace.session_actor(self, db, COMPANY, token)
        return accounts.session_account(db, token)

    def connect_workspace(self):
        db = connect(self.server.db_path, principal=self.principal)
        db.cad_exchange = getattr(self.server, "cad_exchange", None)
        db.preview_fulfillment = getattr(self.server, "preview_fulfillment", {})
        db.staff_database = self.server.db_path
        if self.trial:
            db.number_prefix = "TEST-"
            db.trial_order_id = trial_workspace.order_id
        if getattr(self, "workspace_policy", None):
            db.staff_policy = self.workspace_policy
        return db

    @property
    def office_team(self):
        return self.principal.team if self.principal and self.role != "admin" else None

    @property
    def preview_account_switch(self):
        if getattr(self, "bound_employee", None) or not getattr(self.server, "preview_account_switch", False):
            return False
        if self.office_origin != f"http://127.0.0.1:{self.server.server_port}" or not self.principal:
            return False
        direct_accounts = getattr(self.server, "preview_direct_accounts", ())
        return not direct_accounts or self.principal.username.lower() in direct_accounts

    def log_message(self, *args):
        pass

    def reply(self, status, body=b"", mime="application/json; charset=utf-8", extra=None):
        if self.trial:
            self.trial_status = status
            if extra and "Content-Disposition" in extra:
                disposition = re.sub(r"filename\*=UTF-8''(?!TEST-)", "filename*=UTF-8''TEST-",
                                     extra["Content-Disposition"], count=1)
                extra = {**extra, "Content-Disposition": disposition}
        self.send_response(status)
        if status != 304:
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(body)))
        if not extra or "Cache-Control" not in extra:
            self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if self.office_origin:
            self.send_header("Referrer-Policy", "same-origin")
            self.send_header("X-Frame-Options", "DENY")
        elif origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            vary = (extra or {}).get("Vary")
            extra = {**(extra or {}), "Vary": f"{vary}, Origin" if vary else "Origin"}
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def reply_mesh(self, body):
        # Only after access checks, version resolution and viewer-specific geometry.
        # Validate against the final JSON, before spending CPU on gzip again.
        coding = mesh_encoding(",".join(self.headers.get_all("Accept-Encoding", [])))
        member = self.owner if self.principal else getattr(self.server, "engineering_user", OWNER)
        checksum = hashlib.sha256(body).hexdigest()
        scope = encoded([member, self.role, coding, checksum]).encode()
        tag = f'"{hashlib.sha256(scope).hexdigest()}"'
        headers = {
            "Cache-Control": "private, no-cache",
            "Vary": "Accept-Encoding, Cookie",
            "ETag": "W/" + tag,
            "X-Nodo-Mesh-Sha256": checksum,
        }
        # Chromium only sends ETag validators for HTTP/1.1 responses. Preserve
        # the handler's one-request connection lifecycle on direct connections.
        if self.request_version == "HTTP/1.1" and self.protocol_version == "HTTP/1.0":
            self.protocol_version = "HTTP/1.1"
            self.close_connection = True
            headers["Connection"] = "close"
        if any(line.strip() == "*" or any(value.strip().removeprefix("W/") == tag for value in line.split(","))
               for line in self.headers.get_all("If-None-Match", [])):
            return self.reply(304, extra=headers)
        if coding == "gzip":
            body = gzip.compress(body, compresslevel=5, mtime=0)
            headers["Content-Encoding"] = "gzip"
        return self.reply(200, body, extra=headers)

    def redirect(self, location, cookie=None):
        if self.trial and location.startswith("/"):
            location = self.trial["prefix"] + location
        headers = {"Location": location}
        if cookie is not None:
            headers["Set-Cookie"] = cookie
        return self.reply(303, extra=headers)

    def sign_in_page(self, page, message="", status=200):
        return self.reply(status, office_pages.form(page, message), mime=MIMES[".html"], extra={
            "Content-Security-Policy": (
                "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
                "form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
            )
        })

    def form_data(self, *, limit=4096):
        need(self.headers.get_content_type() == "application/x-www-form-urlencoded", "表单格式无效。", 400)
        length = int(self.headers.get("Content-Length", 0))
        need(0 < length <= limit, "表单内容过长。", 413)
        fields = parse_qs(self.rfile.read(length).decode("utf-8"), max_num_fields=5, keep_blank_values=True)
        need(all(len(value) == 1 for value in fields.values()), "表单格式无效。", 400)
        return {key: value[0] for key, value in fields.items()}

    def requires_setup_ip(self, account):
        # A designated account still needs a trusted office proxy, a LAN address
        # and a password change. A recycled login name cannot inherit this setting.
        if not account.temporary or account.id == os.environ.get("NODO_LAN_SETUP_ACCOUNT_ID"):
            return False
        # The caller still checks the trusted proxy, origin and LAN for every request.
        allowed = os.environ.get("NODO_SETUP_CLIENT_IP")
        return not (allowed and account.id == os.environ.get("NODO_SETUP_CLIENT_ID")
                    and self.headers.get_all("X-Forwarded-For") == [allowed])

    def serve_office(self, path):
        self.bound_employee = self.workspace_policy = None
        reading = self.command in {"GET", "HEAD"}
        if reading and path in LOGIN_ASSETS:
            return False
        token = accounts.read_token(self.headers.get("Cookie"))
        secure = self.office_origin.startswith("https://")
        with closing(connect(self.server.db_path)) as db:
            self.principal = accounts.session_account(db, token)
            network = getattr(self.server, "office_network", None)
            if network and self.principal and self.principal.role == "admin":
                need(network.accepts(self, setup=self.requires_setup_ip(self.principal))
                     and accounts.is_password_session(token), "请从指定办公入口重新登录。", 403)
            if path == "/login":
                if reading:
                    if not self.principal:
                        self.sign_in_page("login")
                    else:
                        self.redirect("/account/password" if self.principal.temporary else "/")
                else:
                    need(self.command == "POST", "登录地址无效。", 405)
                    form = self.form_data(limit=AUTH_FORM_BYTES)
                    username, password = form.get("username", "").strip().lower(), form.get("password", "")
                    need(accounts.LOGIN_NAME.fullmatch(username) and password,
                         "工号或密码不正确。", 401)
                    self.server.login_attempts.take(username)
                    need(self.server.auth_slots.acquire(blocking=False), "登录繁忙，请稍候重试。", 429)
                    try:
                        with db:
                            db.execute("BEGIN IMMEDIATE")
                            if network:
                                row = accounts.find(db, username)
                                if row and row["administrator"]:
                                    restricted = self.requires_setup_ip(accounts.account(row))
                                    need(network.accepts(self, setup=restricted), "工号或密码不正确。", 401)
                            current = accounts.authenticate(db, username, password)
                            accounts.end_session(db, token)
                            new_token = accounts.new_session(db, current, password_verified=True)
                            account_profile.remember(db, new_token, self.headers, "密码登录")
                    finally:
                        self.server.auth_slots.release()
                    self.server.login_attempts.clear(username)
                    self.redirect("/account/password" if current.temporary else "/",
                                  accounts.cookie_header(new_token, secure=secure))
                return True
            if path == "/logout" and self.command == "POST":
                with db:
                    if self.preview_account_switch:
                        preview_accounts.forget_browser(db, token)
                    accounts.end_session(db, token)
                self.redirect("/login", accounts.cookie_header(secure=secure))
                return True
            if not self.principal:
                if reading and not path.startswith("/api/"):
                    self.redirect("/login")
                    return True
                raise Problem(401, "请登录工作台。")
            if path == "/account/password":
                if reading:
                    self.sign_in_page("password", "请先修改初始密码。" if self.principal.temporary else "")
                else:
                    need(self.command == "POST", "改密地址无效。", 405)
                    form = self.form_data(limit=AUTH_FORM_BYTES)
                    old, password = form.get("password", ""), form.get("new_password", "")
                    need(old and password, "请填写当前密码和新密码。")
                    need(password == form.get("confirmation") and password != old, "请确认两次新密码一致，并使用不同的密码。")
                    with db:
                        db.execute("BEGIN IMMEDIATE")
                        current = accounts.session_account(db, token)
                        need(current, "登录已失效，请重新登录。", 401)
                        accounts.authenticate(db, current.username, old)
                        accounts.change_password(db, current, password, temporary=False, actor=current.id)
                        new_token = accounts.new_session(db, current, password_verified=True)
                        account_profile.remember(db, new_token, self.headers, "修改密码")
                    self.redirect("/", accounts.cookie_header(new_token, secure=secure))
                return True
            if self.principal.temporary:
                if reading and not path.startswith("/api/"):
                    self.redirect("/account/password")
                    return True
                raise Problem(403, "请先修改初始密码。")
            employee = staff_business.binding(db, self.principal)
            if employee is not None:
                need(accounts.is_password_session(token) and self.principal.role != "admin",
                     "请使用已核实的员工身份。", 403)
                self.bound_employee = employee
            self.workspace_policy = staff_business.workspace_policy(
                self.server.db_path, db, self.principal, employee, COMPANY)
            if employee is not None and self.workspace_policy is None:
                need(path in {account_profile.PATH, WORKSPACE + "/order-work"},
                     "该入口未向个人账号开放。", 403)
        return False

    def serve_preview_accounts(self):
        need(self.preview_account_switch, "页面不存在。", 404)
        token = accounts.read_token(self.headers.get("Cookie"))
        direct_accounts = getattr(self.server, "preview_direct_accounts", ())
        with closing(connect(self.server.db_path)) as db:
            if self.command == "GET":
                rows = preview_accounts.options(db, self.principal, token, direct_accounts=direct_accounts)
                return self.reply(200, encoded({"accounts": rows}).encode())
            need(self.command == "POST", "账号切换地址无效。", 405)
            form = self.form_data()
            number = form.get("number", "").strip()
            password = "" if direct_accounts else form.get("password", "")
            need(accounts.LOGIN_NAME.fullmatch(number), "工号格式无效。")
            if password:
                self.server.login_attempts.take(number.lower())
                need(self.server.auth_slots.acquire(blocking=False), "登录繁忙，请稍候重试。", 429)
            try:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    target, new_token = preview_accounts.switch(db, token, number, password,
                                                                direct_accounts=direct_accounts)
                    account_profile.remember(db, new_token, self.headers, "切换账号")
            finally:
                if password:
                    self.server.auth_slots.release()
            if password:
                self.server.login_attempts.clear(number.lower())
        return self.reply(200, encoded({"id": target.id, "role": target.role}).encode(),
                          extra={"Set-Cookie": accounts.cookie_header(new_token)})

    def serve_quote_flow(self, path, origin):
        quote_flow.require_role(self.role)
        owner = self.owner
        read_owner = None if self.role == "admin" else owner
        db = self.connect_workspace()
        try:
            if path == quote_flow.DIRECT_ORDER:
                need(self.principal and self.principal.team, "当前账号未归属销售业务组。", 403)
                data = self.workspace_post(origin, limit=256 * 1024)
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    number, created = quote_flow.create_direct_order(db, COMPANY, owner, self.principal.team, data)
                    if created:
                        accounts.audit(db, owner, "直接创建销售订单", number)
                return self.reply(201 if created else 200, encoded({"id": number}).encode())
            if path == quote_flow.ORDERS:
                if self.command == "POST":
                    need(self.can_review_quotes, "当前岗位无权导入销售订单。", 403)
                    need(origin in self.server.origins
                         and self.headers.get("X-NODO-Request") == "quote-flow", "请求来源无效。", 403)
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= 2 * 1024 * 1024, "订单清单文件大小须在 2 MB 以内。", 413)
                    data = json.loads(self.rfile.read(length))
                    with db:
                        db.execute("BEGIN IMMEDIATE")
                        if self.principal:
                            allowed = team_quote_ids(db, self.office_team)
                            orders = data.get("orders") if isinstance(data, dict) else None
                            need(isinstance(orders, list), "实际销售订单清单格式无效。")
                            for order in orders:
                                need(isinstance(order, dict), "销售订单格式无效。")
                                version = db.execute("SELECT quote_id FROM quote_versions WHERE id=? AND company=?",
                                                     (uid(order.get("versionId")), COMPANY)).fetchone()
                                need(version and version["quote_id"] in allowed, "订单的来源报价超出本办理组。", 403)
                        quote_flow.import_sales_orders(db, COMPANY, data)
                        if self.principal:
                            accounts.audit(db, self.owner, "导入销售订单", str(len(data["orders"])))
                    return self.reply(200, encoded({"count": len(data["orders"])}).encode())
                need(self.command == "GET", "订单记录接口不支持此操作。", 405)
                with db:
                    db.execute("BEGIN")
                    if self.can_review_quotes:
                        orders = quote_flow.sales_orders(db, COMPANY, team=self.office_team)
                    else:
                        orders = quote_flow.sales_orders(db, COMPANY, owner)
                return self.reply(200, encoded({"orders": orders}).encode())
            suffix = path[len(quote_flow.BASE):]
            parts = suffix[1:].split("/") if suffix else []
            if self.command == "GET":
                need(len(parts) <= 1, "报价版本接口不存在。", 404)
                with db:
                    db.execute("BEGIN")
                    result = (quote_flow.get_version(db, COMPANY, read_owner, parts[0]) if parts
                              else quote_flow.versions(db, COMPANY, read_owner))
                    quote_batches.add_navigation(db, COMPANY, [result] if parts else result, details=bool(parts))
                    if parts:
                        state = price_revision_state(db, result)
                        if state:
                            result["priceRevision"] = state
            else:
                need(self.command == "POST" and len(parts) == 2 and parts[1] in {"dispatch", "followups", "contract", "order", "reprice"},
                     "报价版本接口不存在。", 404)
                need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "quote-flow",
                     "请求来源无效。", 403)
                length = int(self.headers.get("Content-Length", 0))
                limit = contracts.MAX_TEMPLATE_REQUEST if parts[1] == "contract" else 64 * 1024
                need(0 < length <= limit, "报价记录内容过大。", 413)
                data = json.loads(self.rfile.read(length))
                need(isinstance(data, dict), "请求格式无效。", 400)
                apply = {"dispatch": quote_flow.register_dispatch, "followups": quote_flow.add_followup,
                         "contract": quote_flow.generate_contract,
                         "order": quote_flow.convert_to_sales_order, "reprice": revise_approved_prices}[parts[1]]
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    if self.trial and parts[1] == "order":
                        data["id"] = db.trial_order_id(db, COMPANY, parts[0])
                    if parts[1] == "contract" and "customerTemplateId" in data:
                        desk = customer_desk.Desk(db, COMPANY, self.principal, self.owner, self.role, self.server.db_path)
                        result = apply(db, COMPANY, self.owner, parts[0], data, desk=desk)
                    else:
                        result = apply(db, COMPANY, self.owner, parts[0], data)
                    if parts[1] in ("dispatch", "followups"):
                        quote_batches.add_navigation(db, COMPANY, [result], details=True)
                    if self.principal:
                        action = {"dispatch": "登记发出", "followups": "报价跟进",
                                  "contract": "生成合同", "order": "报价转单", "reprice": "修订报价"}[parts[1]]
                        accounts.audit(db, self.owner, action, parts[0])
            if parts and (self.command == "GET" or parts[1] in {"dispatch", "followups"}):
                result["isQuoteOwner"] = result["ownerId"] == self.owner
                result["canFollowup"] = result["isQuoteOwner"] or quote_flow.is_designated_admin(self.principal)
            self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def serve_customer_templates(self, desk, parts, origin):
        need(len(parts) in (2, 3), "客户模板接口不存在。", 404)
        customer_id = parts[0]
        if self.command == "GET":
            with desk.db:
                desk.db.execute("BEGIN")
                if len(parts) == 2:
                    result = customer_templates.listing(desk, customer_id)
                else:
                    name, mime, content = customer_templates.download(desk, customer_id, parts[2])
                    return self.reply(200, content, mime, {
                        "Content-Disposition": "attachment; filename*=UTF-8''" + quote(name, safe=""),
                        "Cache-Control": "no-store",
                        "X-Content-Type-Options": "nosniff",
                    })
        else:
            need(self.command == "POST" and len(parts) == 2, "客户模板接口不支持此操作。", 405)
            need(self.principal and origin in self.server.origins and self.headers.get("X-NODO-Request") == "customers",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 < length <= contracts.MAX_TEMPLATE_REQUEST, "请选择不超过 10 MB 的客户模板。", 413)
            data = json.loads(self.rfile.read(length))
            with desk.db:
                desk.db.execute("BEGIN IMMEDIATE")
                result = customer_templates.save(desk, customer_id, data)
        return self.reply(200, encoded(result).encode(), extra={"Cache-Control": "no-store"})

    def workspace_post(self, origin, *, limit=16_384):
        need(self.command == "POST" and origin in self.server.origins
             and self.headers.get("X-NODO-Request") == "sales-workspace", "请求来源无效。", 403)
        length = int(self.headers.get("Content-Length", 0))
        need(0 < length <= limit, "请求内容过大或格式无效。", 413)
        data = json.loads(self.rfile.read(length))
        need(isinstance(data, dict), "请求格式无效。")
        return data

    def set_contract_staff_policy(self, db):
        employee = staff_business.binding(db, self.principal)
        need(employee == getattr(self, "bound_employee", None), "身份已变化，请刷新。", 403)
        if employee is not None and not getattr(db, "preview_full_admin", None):
            db.staff_policy = staff_business.read_policy(self.server.db_path, db, self.principal, employee, COMPANY)

    def serve_quote_technical_costing(self, route, origin):
        need(self.principal, "请登录后查看技术核算。", 403)
        service = quote_technical_costing
        actor = self.principal
        tail = route.path.removeprefix(service.BASE).strip("/")
        parts = tail.split("/") if tail else []
        data = self.workspace_post(origin, limit=128 * 1024) if self.command == "POST" else None
        need(self.command in ("GET", "HEAD", "POST"), "技术核算接口不支持此操作。", 405)
        with closing(self.connect_workspace()) as db, db:
            db.execute("BEGIN IMMEDIATE" if data is not None else "BEGIN")
            if not parts:
                need(actor.role in ("sales", "admin"), "只有报价负责人可申请技术核算。", 403)
                query_quote = parse_qs(route.query).get("quote", [""])[0]
                if data is None and not query_quote:
                    result = {"items": service.sales_queue(db, COMPANY, actor)}
                    return self.reply(200, encoded(result).encode(), extra={"Cache-Control": "no-store"})
                quote_id = uid(data.get("quoteId") if data is not None else query_quote)
                quote = record(db, quote_id)
                need(quote["owner"] == actor.id, "只有报价负责人可申请技术核算。", 403)
                doc = documents(db, quote_id)
                can_request = not doc.get("hasOfficialVersion") and (doc.get("review") or {}).get("status") != "approval"
                if data is not None:
                    need(can_request, "当前报价已送审或已生成正式版本。", 409)
                    row = service.create(db, COMPANY, actor, doc, data.get("fields"), person_id=string(data.get("person"), 100))
                else:
                    row = service.active(db, COMPANY, quote_id)
                people = service.sales_designers(db, COMPANY, actor, quote_id).values() if can_request and actor.team else ()
                result = {"request": service.detail(db, row, actor) if row else None,
                          "products": service.public_products(service.snapshot(doc)),
                          "designers": [{"id": person.id, "name": person.name}
                                        for person in sorted(people, key=lambda person: (person.name, person.id))]}
            else:
                row = service.lookup(db, COMPANY, uid(parts[0]), actor)
                if len(parts) == 3 and parts[1] == "files" and data is None:
                    name, content = service.drawing(db, row, uid(parts[2]))
                    return self.reply_file(name, content)
                need(len(parts) == 1, "技术核算地址无效。", 404)
                if data is not None:
                    row = service.update(db, row, actor, data)
                    accounts.audit(db, actor.id, {"assign": "分配技术核算", "save": "保存核算信息", "complete": "完成技术核算"}[data["action"]],
                                   row["quote_id"])
                result = service.detail(db, row, actor)
        return self.reply(200, encoded(result).encode(), extra={"Cache-Control": "no-store"})

    def serve_quote_ledger(self, route, origin):
        quote_flow.require_role(self.role)
        suffix = route.path.removeprefix(quote_ledger.BASE).strip("/")
        params = parse_qs(route.query)
        with closing(self.connect_workspace()) as db, db:
            if self.command == "GET":
                team_access = params.get("scope", ["mine"])[0] == "all"
                need(not team_access or self.can_review_quotes, "当前岗位无权查看团队报价。", 403)
                db.execute("BEGIN")
                if not suffix:
                    result = {"records": quote_ledger.state_view(db, COMPANY, team_access)}
                elif suffix == "history":
                    offset = int(params.get("offset", ["0"])[0])
                    need(0 <= offset <= 100_000, "记录页码无效。")
                    quote_id = params.get("quote", [None])[0]
                    if quote_id:
                        quote_id = quote_ledger.record(db, COMPANY, quote_id, team_access)["id"]
                    result = quote_ledger.history(db, COMPANY, team_access, quote_id, offset)
                else:
                    version = params.get("version", [None])[0]
                    result = quote_ledger.detail(db, COMPANY, team_access, suffix, uid(version) if version else None)
            else:
                need(suffix in {"changes", "import"}, "报价管理接口不存在。", 404)
                data = self.workspace_post(origin, limit=1024 * 1024 if suffix == "import" else 128 * 1024)
                db.execute("BEGIN IMMEDIATE" if data.get("apply") is True else "BEGIN")
                if suffix == "changes":
                    team_access = data.get("scope") == "all"
                    need(not team_access or self.can_review_quotes, "当前岗位无权处理团队报价。", 403)
                    result = quote_ledger.changes(db, COMPANY, team_access, data, draft_deletion, delete_draft)
                else:
                    result = quote_ledger.import_rows(
                        db, COMPANY, data, lambda conn, header, parts: register(conn, header, parts, importing=True))
        return self.reply(200, encoded(result).encode())

    def serve_order_work(self, route, origin):
        need(self.principal and self.role in {"sales", "admin", "engineering"}, "请登录订单工作区。", 403)
        args = parse_qs(route.query)
        notes = "drawingNotes" in args
        with closing(self.connect_workspace()) as db, db:
            if self.command != "GET":
                data = self.workspace_post(origin, limit=16_384 if notes else 16 * 1024 * 1024)
                db.execute("BEGIN IMMEDIATE")
            else:
                db.execute("BEGIN")
            employee = staff_business.binding(db, self.principal)
            need(employee == getattr(self, "bound_employee", None), "身份已变化，请刷新。", 403)
            if employee is not None:
                db.staff_policy = staff_business.read_policy(self.server.db_path, db, self.principal, employee, COMPANY)
            if notes:
                result = drawing_threads.serve(db, COMPANY, self.principal, args, data if self.command == "POST" else None)
            elif self.command == "GET":
                if "file" in args or "engineeringProject" in args:
                    if "engineeringProject" in args:
                        name, content, mime = engineering_orders.artifact(db, COMPANY, self.principal, args)
                    else:
                        name, content, mime = order_work.download(db, COMPANY, self.principal, args["file"][0])
                    from urllib.parse import quote
                    mode = "inline" if "preview" in args and mime != "application/octet-stream" else "attachment"
                    return self.reply(200, content, mime, extra={
                        "Content-Disposition": f"{mode}; filename*=UTF-8''{quote(name, safe='')}",
                        "Content-Security-Policy": "sandbox; default-src 'none'",
                    })
                if "engineeringCost" in args:
                    db.cad_drawing_root = engineering_drawings.legacy_root(
                        getattr(self.server, "cad_exchange", None), getattr(self.server, "cad_drawing_root", None))
                    db.sales_assets = self.catalog_assets
                    db.estimate_path = self.server.db_path
                    result = order_work.engineering_cost(db, COMPANY, self.principal, args)
                elif args.get("technicalReport") == ["1"]:
                    result = order_work.technical_report(db, COMPANY, self.principal)
                elif args.get("verification") == ["1"]:
                    result = fulfillment.verification_inbox(db, COMPANY, self.principal)
                elif args.get("assigned") == ["1"]:
                    result = fulfillment.assigned(db, COMPANY, self.principal)
                elif args.get("factory") == ["1"]:
                    result = order_work.factory_inbox(db, COMPANY, self.principal)
                else:
                    result = order_work.inbox(db, COMPANY, self.principal)
            else:
                result = order_work.act(db, COMPANY, self.principal, data)
            recipients = getattr(db, "order_message_members", ())
        if not notes and self.command == "POST" and data.get("action") in {"take", "decideEngineering"} and hasattr(self.server, "order_models"):
            self.server.order_models()
        # Wake current conversations only after both the order event and its message commit.
        hub = getattr(self.server, "message_changes", None)
        if recipients and hub:
            hub.publish(recipients)
        return self.reply(200, encoded(result).encode())

    def serve_sales_workspace(self, route, origin):
        path = route.path
        if path == WORKSPACE + "/order-rectifications":
            quote_flow.require_role(self.role)
            data = self.workspace_post(origin)
            with closing(self.connect_workspace()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                scope = team_quote_ids(db, self.office_team) if self.can_review_quotes else ()
                result = quote_flow.issue_rectification(db, COMPANY, self.owner, scope, data)
                if self.principal:
                    accounts.audit(db, self.owner, "下发整改单", result["id"])
            return self.reply(200, encoded(result).encode())
        need(self.can_review_quotes, "当前岗位无权查看或处理团队审批。", 403)
        db = self.connect_workspace()
        try:
            owners = tuple(dict.fromkeys((OWNER, SUPERVISOR_OWNER, *(row["owner"] for row in db.execute(
                "SELECT DISTINCT owner FROM quotes WHERE company=? ORDER BY owner", (COMPANY,)
            )))))
            if path == WORKSPACE + "/supervisor" and self.command == "GET":
                pending_only = parse_qs(route.query).get("queue") == ["approval"]
                with db:
                    db.execute("BEGIN")
                    scope = team_quote_ids(db, self.office_team)
                    reviews = supervisor_queue(db, owners, scope, pending_only=pending_only)
                    if pending_only:
                        return self.reply(200, encoded({"reviews": reviews}).encode())
                    quotes = [{**version, "ownerId": owner} for owner in owners
                              for version in quote_flow.versions(db, COMPANY, owner)
                              if scope is None or version["quoteId"] in scope]
                    records = team_quote_records(db, owners, scope)
                    orders = quote_flow.sales_orders(db, COMPANY, team=self.office_team)
                    team_owners = list(dict.fromkeys(record["ownerId"] for record in records)) if scope is not None else owners
                return self.reply(200, encoded({"reviews": reviews, "versions": quotes, "quotes": records, "teamOwners": team_owners,
                                                 "orders": orders}).encode())
            if path.startswith(WORKSPACE + "/versions/") and self.command == "GET":
                version_id = uid(path.rsplit("/", 1)[1])
                with db:
                    db.execute("BEGIN")
                    row = db.execute(
                        "SELECT q.id,q.owner FROM quote_versions v JOIN quotes q ON q.id=v.quote_id WHERE v.id=? AND v.company=? AND q.company=?",
                        (version_id, COMPANY, COMPANY),
                    ).fetchone()
                    scope = team_quote_ids(db, self.office_team)
                    need(row and row["owner"] in owners and (scope is None or row["id"] in scope),
                         "该版本不在授权团队。", 404)
                    result = quote_flow.get_version(db, COMPANY, row["owner"], version_id)
                return self.reply(200, encoded(result).encode())
            match = re.fullmatch(re.escape(WORKSPACE) + r"/reviews/([^/]+)(?:/drawings/([^/]+))?", path)
            need(match, "接口不存在。", 404)
            qid = uid(match[1])
            with db:
                if self.command == "POST" and not match[2]:
                    data = self.workspace_post(origin)
                    db.execute("BEGIN IMMEDIATE")
                    result = decide_supervisor_review(db, qid, owners, data)
                else:
                    need(self.command == "GET", "接口不存在。", 404)
                    db.execute("BEGIN")
                    record_row, review, snapshot = supervisor_review(db, qid, owners)
                    if match[2]:
                        file = uid(match[2])
                        need(any(item["id"] == file for line in snapshot["lines"] for item in line["files"]),
                             "原图不在本次送审明细中。", 404)
                        row = db.execute("SELECT meta,content FROM files WHERE id=? AND quote_id=?", (file, qid)).fetchone()
                        need(row, "原图不可读取。", 404)
                        return self.reply(200, row["content"], "application/octet-stream", extra={
                            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(json.loads(row["meta"])["name"], safe=""),
                        })
                    preview = {**snapshot, "subject": json.loads(record_row["header"]).get("subject", ""), "version": review["version"],
                               "round": review["round"], "status": "approval", "ownerId": record_row["owner"],
                               "submittedAt": review["submitted_at"], "reason": review["reason"],
                               "amountCents": quote_flow.review_total(snapshot["lines"], snapshot.get("freightCents", 0))}
                    result = preview
            return self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def multipart(self, body):
        mime = self.headers.get("Content-Type", "")
        need(mime.startswith("multipart/form-data;"), "请通过表单提交文件。", 400)
        message = BytesParser(policy=default).parsebytes(
            ("Content-Type: " + mime + "\r\nMIME-Version: 1.0\r\n\r\n").encode() + body
        )
        parts = {
            part.get_param("name", header="content-disposition"): part.get_payload(decode=True)
            for part in message.iter_parts()
        }
        header = json.loads(parts.pop("quote"))
        need(isinstance(header, dict), "请求格式无效。", 400)
        return header, parts

    def reply_file(self, name, content):
        return self.reply(200, content, "application/octet-stream", {
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(name, safe=""),
        })

    def serve_cabinet_takeoff(self, db, task_id, steps, origin, member, exchange):
        need(len(steps) in (4, 5) and re.fullmatch(r"[1-9][0-9]{0,8}", steps[2]), "工程修订无效。", 404)
        revision = int(steps[2])
        if self.command == "POST":
            need(len(steps) == 4, "工程取量地址无效。", 404)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 <= length <= 64, "取量请求过大。", 413)
            self.rfile.read(length)
            with db:
                db.execute("BEGIN IMMEDIATE")
                task = engineering.find(db, COMPANY, task_id, team=self.office_team)
                need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
                engineering_takeoff.start(db, task, revision, exchange)
        else:
            need(self.command in ("GET", "HEAD"), "工程取量地址无效。", 404)
            task = engineering.find(db, COMPANY, task_id, team=self.office_team)
            need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
            if len(steps) == 5:
                content = engineering_takeoff.flat_image(db, task_id, revision, steps[4])
                return self.reply(200, content, "image/svg+xml; charset=utf-8", {
                    "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                })
        result = engineering_takeoff.view(db, task, revision, exchange, cad_root=getattr(self.server, "cad_drawing_root", None))
        return self.reply(200, encoded(result).encode())

    def serve_drawings(self, db, reference, revision, asset, member, exchange, *, workspace):
        read = self.command in ("GET", "HEAD")
        root = engineering_drawings.legacy_root(exchange, getattr(self.server, "cad_drawing_root", None))
        with db:
            if not read:
                db.execute("BEGIN IMMEDIATE")
            if workspace:
                if not read:
                    engineering_orders.guard(db, reference, self.principal, ["drawings"], writing=True)
                row, task = engineering_projects.find(db, COMPANY, member, reference)
                need(row and task is None, "请从生效工程修订查看出图。", 404)
                subject = row["id"]
                versions = engineering_cabinet.previews(db, subject, workspace=True)
                active = next((item for item in versions if item["state"] == "ready"), None)
                project = row["name"]
                editable = True
                url = f"{engineering.BASE}{engineering_projects.PATH}/{reference}/previews/{revision}/drawings"
            else:
                task = engineering.find(db, COMPANY, reference, team=self.office_team)
                need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
                versions = engineering_changes.versions(db, task)
                need(any(version["revision"] == revision for version in versions), "未找到该工程修订。", 404)
                subject = task["id"]
                active = engineering_changes.baseline(db, task, versions)
                packet = engineering.configuration_packet(task)
                line = str(packet["lineNumber"]).zfill(2)
                project = f"{packet['quoteCode']}_明细{line}_{packet['original']['revisionLabel']}_{packet['name']}"
                editable = (task["state"] in {"working", "done"} and not engineering_changes.open_change(db, task))
                url = f"{engineering.BASE}/{reference}/cabinet/{revision}/drawings"
            allowed = bool(editable and active and active["revision"] == revision)
            selected = next((item for item in versions if item["revision"] == revision and item["state"] == "ready"), None)
            need(selected, "本版三维尚未归档。", 404)
            payload = json.loads(selected["payload"])
            payload["drawingProject"] = project
            link = engineering_orders.lookup(db, reference) if workspace else None
            if link or not workspace:
                if link:
                    order, _ = engineering_orders.context(db, link, self.principal)
                    quantity = order.lines[link["line"]].get("quantity")
                    if not read:
                        need(not row["draft"] and engineering_orders.latest(db, reference)["revision"] == revision,
                             "请先处理工程草稿并选择当前修订。", 409)
                else:
                    quantity = packet["specs"].get("quantity")
                if positive(quantity):
                    value = float(quantity)
                    payload["quantity"] = int(value) if value.is_integer() else value
            if not asset and (payload.get("materialBom") or {}).get("spec", {}).get("model") in ("AE-101","AE-202"):
                # All identifiers and paths come from the saved revision and this workspace.
                engineering_drawings.prepare_delivery(payload, self.catalog_assets, revision, versions)
                payload["previewToken"] = selected["token"]
            if not read:
                engineering_drawings.start(db, subject, revision, workspace, exchange, root, payload, allowed)

        if asset:
            name, body = engineering_drawings.artifact(db, subject, revision, workspace, payload, root, exchange, asset)
            if asset.endswith(".svg"):
                return self.reply(200, body, "image/svg+xml; charset=utf-8", {
                    "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                })
            filename = engineering_drawings.download_name(project, revision, asset, name)
            # Provide both a portable ASCII fallback and the original, revision-bound Chinese name.
            fallback = f"NODO_V{revision:02}_{asset}"
            mime = {"zip": "application/zip", "pdf": "application/pdf"}.get(asset.rsplit(".", 1)[1], "application/octet-stream")
            return self.reply(200, body, mime, {
                "Content-Disposition": f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename, safe='')}",
                "Access-Control-Expose-Headers": "Content-Disposition",
            })

        result = engineering_drawings.public_drawings(db, subject, revision, workspace, exchange, root, payload, allowed, url)
        if (workspace and allowed and not row["draft"] and versions[0]["revision"] == revision
                and result["state"] == "ready" and engineering_drawings.requires_layout(payload, result["sheets"])):
            if not link or engineering_orders.owner_info(db, reference, self.principal)["editable"]:
                result["layoutUpgrade"] = True
        result["versions"] = engineering_drawings.archive_versions(
            db, subject, workspace, versions, active, exchange, root, result,
        )
        return self.reply(200, encoded(result).encode())

    def serve_production(self, db, reference, revision, origin, member, *, workspace):
        need(re.fullmatch(r"[1-9][0-9]{0,8}", revision), "工程修订无效。", 404)
        data = None
        if self.command == "POST":
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 < length <= engineering_production.MAX_REQUEST, "生产清单过大。", 413)
            data = json.loads(self.rfile.read(length))
            need(isinstance(data, dict), "清单请求格式无效。", 400)
        else:
            need(self.command in ("GET", "HEAD"), "生产清单地址无效。", 404)
        result = engineering_production.handle(
            db, COMPANY, member, self.office_team, reference, int(revision), workspace, data)
        return self.reply(200, encoded(result).encode(), extra={"Cache-Control": "no-store"})

    def serve_cabinet(self, db, steps, origin, role, member):
        need(role in {"engineering", "admin"}, "当前岗位无权查看柜体工程。", 403)
        task_id = uid(steps[0])
        exchange = getattr(self.server, "cad_exchange", None)
        if len(steps) == 4 and steps[3] == "production":
            return self.serve_production(db, task_id, steps[2], origin, member, workspace=False)
        if len(steps) >= 4 and steps[3] == "drawings":
            need(len(steps) in (4, 5) and re.fullmatch(r"[1-9][0-9]{0,8}", steps[2]), "工程修订无效。", 404)
            if self.command == "POST":
                need(len(steps) == 4 and origin in self.server.origins
                     and self.headers.get("X-NODO-Request") == "engineering", "请求来源无效。", 403)
                length = int(self.headers.get("Content-Length", 0))
                need(0 <= length <= 64, "出图请求过大。", 413)
                self.rfile.read(length)
            else:
                need(self.command in ("GET", "HEAD"), "出图地址无效。", 404)
            return self.serve_drawings(db, task_id, int(steps[2]), steps[4] if len(steps) == 5 else None,
                                       member, exchange, workspace=False)
        if len(steps) >= 4 and steps[3] == "takeoff":
            task = engineering.find(db, COMPANY, task_id, team=self.office_team)
            need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
            entry = next((item for item in engineering_changes.versions(db, task)
                          if str(item["revision"]) == steps[2]), None)
            need(entry, "未找到该工程修订。", 404)
            return self.serve_cabinet_takeoff(db, task_id, steps, origin, member, exchange)
        viewer = getattr(self.server, "price_viewer", None)
        viewer_available = bool(viewer and viewer.is_file())
        if self.command == "POST":
            need(len(steps) == 2, "柜体工程地址无效。", 404)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 < length <= 16 * 1024, "提交的柜体规格过大。", 413)
            data = json.loads(self.rfile.read(length))
            need(isinstance(data, dict), "请提交柜体规格。", 400)
            with db:
                db.execute("BEGIN IMMEDIATE")
                task = engineering.find(db, COMPANY, task_id, team=self.office_team)
                need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
                need(data.get("action") == "initialize", "配置调整请提交销售审批。", 409)
                engineering_changes.initialize(db, task, exchange)
        else:
            need(self.command in ("GET", "HEAD"), "柜体工程地址无效。", 404)
            task = engineering.find(db, COMPANY, task_id, team=self.office_team)
            need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
            if len(steps) == 4 and steps[3] == "mesh":
                need(re.fullmatch(r"[1-9][0-9]{0,8}", steps[2]), "工程修订无效。", 404)
                need(any(item["revision"] == int(steps[2]) for item in engineering_changes.versions(db, task)),
                     "此修订尚未发布。", 404)
                return self.reply_mesh(engineering_cabinet.display_mesh(db, task_id, int(steps[2]), self.catalog_assets))
            need(len(steps) == 2, "柜体工程地址无效。", 404)
        result = engineering_changes.verification_view(db, task, member, exchange, viewer_available, standard_parts,
                                                       cad_root=getattr(self.server, "cad_drawing_root", None))
        return self.reply(200, encoded(result).encode())

    def serve_configuration_change(self, db, steps, origin, role, member):
        submitting = len(steps) == 2
        need(self.command == "POST" and len(steps) in (2, 3), "变更审批地址无效。", 404)
        need(role in {"engineering", "admin"} if submitting else role in {"sales", "admin"},
             "当前岗位无权办理此工程变更。", 403)
        need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
             "请求来源无效。", 403)
        length = int(self.headers.get("Content-Length", 0))
        need(0 < length <= 128 * 1024, "变更申请内容过大。", 413)
        data = json.loads(self.rfile.read(length))
        need(isinstance(data, dict), "变更申请格式无效。")
        exchange = getattr(self.server, "cad_exchange", None)
        with db:
            db.execute("BEGIN IMMEDIATE")
            task = engineering.find(db, COMPANY, uid(steps[0]), owner=None if submitting else self.owner, team=self.office_team)
            if submitting:
                draft, plate_review = (engineering_projects.check_sent_draft(db, task, member, data["draftVersion"])
                                       if "draftVersion" in data else (None, None))
                proposal = data
                if draft:
                    proposal = {**json.loads(draft["draft"]), "version": task["version"],
                                "baseRevision": json.loads(draft["draft_base"])["revision"]}
                engineering_changes.submit(db, task, member, proposal, standard_parts,
                                           from_draft=bool(draft), plate_review=plate_review)
                if draft:
                    engineering_projects.clear_draft(db, draft)
            else:
                engineering_changes.decide(db, task, uid(steps[2]), self.owner, data, exchange)
        if submitting:
            viewer = getattr(self.server, "price_viewer", None)
            result = engineering_changes.verification_view(
                db, task, member, exchange, bool(viewer and viewer.is_file()), standard_parts,
                cad_root=getattr(self.server, "cad_drawing_root", None),
            )
        else:
            engineering_changes.refresh(db, task, exchange, standard_parts,
                                        cad_root=getattr(self.server, "cad_drawing_root", None))
            result = documents(db, task["quote_id"])
        return self.reply(200, encoded(result).encode())

    def serve_model_projects(self, db, steps, origin, role, member):
        need(role in {"engineering", "admin"}, "当前岗位无权查看工程项目。", 403)
        read = self.command in ("GET", "HEAD")
        exchange = getattr(self.server, "cad_exchange", None)
        if len(steps) == 1 and read:
            directory = engineering_projects.directory(db, COMPANY, member, exchange)
            numbers = dict(db.execute("""SELECT e.project,e.number FROM order_engineering e
                JOIN engineering_model_projects p ON p.id=e.project WHERE e.company=? AND p.member=?""",
                                      (COMPANY, member)))
            for row in directory["local"]:
                if row["id"] in numbers:
                    row["orderNumber"] = numbers[row["id"]]
            return self.reply(200, encoded(directory).encode())

        reference = uid(steps[1]) if len(steps) > 1 else None
        path = steps[2:]
        managed = reference and engineering_orders.lookup(db, reference)
        if managed:
            employee = staff_business.binding(db, self.principal) if self.principal else None
            need(employee == getattr(self, "bound_employee", None), "身份已变化，请刷新。", 403)
            if employee is not None:
                db.staff_policy = staff_business.read_policy(self.server.db_path, db, self.principal, employee, COMPANY)
            engineering_orders.guard(db, reference, self.principal, path, writing=not read)
        if len(path) == 3 and path[0] == "previews" and path[2] == "production":
            return self.serve_production(db, reference, path[1], origin, member, workspace=True)
        if read and not (path and path[0] in {"previews", "hole-imports", "plate-review"}):
            need(reference and not path, "工程项目地址无效。", 404)
        data = None
        if not read:
            need(self.command == "POST", "工程项目地址无效。", 404)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            limit = {
                ("hole-imports",): hole_import.MAX_REQUEST,
                ("hole-imports", "apply"): 4 * 1024 * 1024,
                ("hole-imports", "datum"): 4096,
                ("hole-imports", "roles"): 4096,
                ("order",): 14_300_000,
                ("draft",): 4 * 1024 * 1024,
            }.get(tuple(path), 1024 * 1024)
            need(0 < length <= limit, "工程资料过大。", 413)
            data = json.loads(self.rfile.read(length))
            need(isinstance(data, dict), "工程资料格式无效。", 400)

        if path == ["order"] and not read:
            with db:
                db.execute("BEGIN IMMEDIATE")
                engineering_orders.act(db, reference, self.principal, data)
                info = engineering_orders.owner_info(db, reference, self.principal)
            if (recipients := getattr(db, "order_message_members", ())) and (hub := getattr(self.server, "message_changes", None)):
                hub.publish(recipients)
            if data.get("action") in {"priority", "retry"} and hasattr(self.server, "order_models"):
                self.server.order_models()
            return self.reply(200, encoded(info).encode())
        if path and path[0] == "previews":
            return self.serve_project_preview(db, reference, path, read, member, exchange)
        if path and path[0] == "hole-imports":
            return self.serve_hole_import(db, reference, path[1:], read, member, exchange, data)
        if read and path and path[0] == "plate-review":
            need(len(path) == 3 and path[2] == "mesh" and re.fullmatch(r"[1-9][0-9]{0,8}", path[1]),
                 "板面预览地址无效。", 404)
            row, _ = engineering_projects.find(db, COMPANY, member, reference)
            need(row, "此工程尚无板面预览。", 404)
            return self.reply_mesh(engineering_cabinet.mesh_bytes(db, row["id"], int(path[1]), plate_review=True))
        if path in (["bom"], ["assembly"]) and not read:
            with db:
                db.execute("BEGIN")
                if path == ["assembly"]:
                    sheet = engineering_projects.preview_assembly(db, COMPANY, member, reference, data)
                else:
                    sheet = engineering_projects.local_bom(db, COMPANY, member, reference, data.get("revision"))
            return self.reply(200, encoded(sheet).encode())
        if path == ["delete"]:
            with db:
                db.execute("BEGIN IMMEDIATE")
                engineering_projects.delete_local(db, COMPANY, member, reference)
            return self.reply(200, b'{"deleted":true}')
        save_decision = None
        if not read:
            with db:
                db.execute("BEGIN IMMEDIATE")
                if reference is None:
                    reference = engineering_projects.create(db, COMPANY, member, data)
                else:
                    need(path in (["draft"], ["generate"], ["plate-review"], ["layout-upgrade"]), "工程项目地址无效。", 404)
                    if managed:
                        engineering_orders.guard(db, reference, self.principal, path, writing=True)
                    row, task = engineering_projects.find(db, COMPANY, member, reference, create_sales=True)
                    if path == ["draft"]:
                        saved = engineering_projects.save_draft(db, row, task, data)
                        if managed:
                            saved["changeSummary"] = engineering_orders.draft_summary(
                                db, engineering_orders.project(db, reference))
                            saved["requiresChange"] = bool(saved["changeSummary"])
                    elif path == ["layout-upgrade"]:
                        need(row and task is None and set(data) == {"revision"}, "仅支持当前工程的版式升级。", 409)
                        root = engineering_drawings.legacy_root(exchange, getattr(self.server, "cad_drawing_root", None))
                        engineering_drawings.upgrade_layout(db, row, data["revision"], exchange, root, self.catalog_assets)
                    elif path == ["plate-review"]:
                        engineering_projects.start_plate_review(db, row, task, data.get("version"), exchange)
                    else:
                        if managed:
                            engineering_orders.before_generate(db, row)
                        save_decision = engineering_projects.generate(
                            db, row, task, data.get("version"), exchange, standard_parts,
                            confirmation=data.get("confirmation"),
                        )
            if path == ["draft"]:
                return self.reply(200, encoded(saved).encode())
            if managed and path == ["generate"] and hasattr(self.server, "order_models"):
                self.server.order_models()
        row, task = engineering_projects.find(db, COMPANY, member, reference)
        viewer = getattr(self.server, "price_viewer", None)
        result = engineering_projects.view(db, row, task, member, exchange, bool(viewer and viewer.is_file()),
                                           standard_parts, cad_root=getattr(self.server, "cad_drawing_root", None))
        if save_decision is not None:
            result["saveDecision"] = save_decision
        if managed:
            result["order"] = engineering_orders.owner_info(db, reference, self.principal)
            result["editable"] = result["order"]["editable"]
        return self.reply(200, encoded(result).encode())

    def serve_hole_import(self, db, reference, path, read, member, exchange, data):
        row, task = engineering_projects.find(db, COMPANY, member, reference)
        if not read and path == ["datum"]:
            if data.get("action") == "read":
                result = engineering_projects.hole_datum(db, row, task, data) if row else {"state": "empty", "version": None}
            else:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    engineering_orders.guard(db, reference, self.principal, ["hole-imports"], writing=True)
                    row, task = engineering_projects.find(db, COMPANY, member, reference)
                    need(row, "请先导入工程原图。", 409)
                    result = engineering_projects.hole_datum(db, row, task, data)
            return self.reply(200, encoded(result).encode())
        need(row, "此工程尚无孔组。", 404)
        if not read and path == ["roles"]:
            result = engineering_projects.hole_import_roles(db, row, task, data)
            return self.reply(200, encoded(result).encode())
        if not read:
            need(not path or path == ["apply"], "孔组地址无效。", 404)
            with db:
                db.execute("BEGIN IMMEDIATE")
                engineering_orders.guard(db, reference, self.principal, ["hole-imports"], writing=True)
                row, task = engineering_projects.find(db, COMPANY, member, reference)
                need(row, "此工程尚无可用草稿。", 404)
                if path:
                    result = engineering_projects.apply_hole_batch(db, row, task, data)
                else:
                    result = {"id": engineering_projects.start_hole_import(db, row, task, data, exchange)}
            return self.reply(200 if path else 202, encoded(result).encode())
        need(len(path) == 1 or (len(path) == 2 and path[1] in {"preview", "original"}), "孔组地址无效。", 404)
        source = hole_import.source(db, row["id"], path[0])
        if len(path) == 1:
            with db:
                root = engineering_drawings.legacy_root(exchange, getattr(self.server, "cad_drawing_root", None))
                result = hole_import.status(db, exchange, source, root)
            return self.reply(200, encoded(result).encode())
        if path[1] == "original":
            content = db.execute("SELECT content FROM engineering_hole_sources WHERE id=?", (source["id"],)).fetchone()
            need(content, "孔组原图不存在。", 404)
            return self.reply_file(source["name"], content["content"])
        body, mime = hole_import.preview(exchange, source)
        return self.reply(200, body, mime, {
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        })

    def serve_project_preview(self, db, reference, path, read, member, exchange):
        need(len(path) in (3, 4) and re.fullmatch(r"[1-9][0-9]{0,8}", path[1]), "工程修订无效。", 404)
        revision = int(path[1])
        if path[2] == "drawings":
            need(read or len(path) == 3, "出图地址无效。", 404)
            return self.serve_drawings(db, reference, revision, path[3] if len(path) == 4 else None,
                                       member, exchange, workspace=True)
        row, task = engineering_projects.find(db, COMPANY, member, reference)
        need(row, "该工程还没有归档三维。", 404)
        if read and path[2:] == ["mesh"]:
            return self.reply_mesh(engineering_cabinet.display_mesh(db, row["id"], revision, self.catalog_assets, workspace=True))
        need(path[2] == "takeoff" and (read or len(path) == 3), "工程取量地址无效。", 404)
        editable = task is None or engineering_projects.editable_sales(db, task)
        if not read:
            with db:
                db.execute("BEGIN IMMEDIATE")
                row, task = engineering_projects.find(db, COMPANY, member, reference)
                need(task is None or engineering_projects.editable_sales(db, task), "当前工程只能查看取量。", 409)
                engineering_takeoff.start(db, row, revision, exchange, workspace=True)
        elif len(path) == 4:
            engineering_takeoff.require_model(db, row, revision, workspace=True)
            content = engineering_takeoff.flat_image(db, row["id"], revision, path[3], workspace=True)
            return self.reply(200, content, "image/svg+xml; charset=utf-8", {
                "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
            })
        root = f"{engineering.BASE}{engineering_projects.PATH}/{reference}/previews/{revision}/takeoff"
        result = engineering_takeoff.view(db, row, revision, exchange, workspace=True, root=root, editable=editable,
                                         cad_root=getattr(self.server, "cad_drawing_root", None))
        return self.reply(200, encoded(result).encode())

    def serve_engineering(self, route, origin):
        role = self.role
        member = self.owner if self.principal else getattr(self.server, "engineering_user", "zhou")
        team = self.office_team
        tail = route.path.removeprefix(engineering.BASE).strip("/")
        steps = tail.split("/") if tail else []
        db = self.connect_workspace()
        try:
            if steps == ["jobs"]:
                import engineering_jobs
                if role not in {"engineering", "admin"}:
                    need(self.command in ("GET", "HEAD"), "当前岗位无法管理工程任务。", 403)
                    return self.reply(200, b'{"items":[]}')
                exchange = getattr(self.server, "cad_exchange", None)
                cancel_id = None
                if self.command == "POST":
                    need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                         "请求来源无效。", 403)
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= 128, "任务编号无效。")
                    data = json.loads(self.rfile.read(length))
                    cancel_id = data.get("cancel") if isinstance(data, dict) else None
                    need(type(cancel_id) is str and re.fullmatch("[a-f0-9]{32}", cancel_id), "任务编号无效。")
                else:
                    need(self.command in ("GET", "HEAD"), "任务操作无效。", 405)
                items = engineering_jobs.list_jobs(db, COMPANY, member, exchange, cancel_id)
                result = {"items": items, "engineering": True}
                if self.command == "GET" and route.query == "batch=1":
                    result["candidates"] = engineering_jobs.candidates(db, COMPANY, member, exchange)
                return self.reply(200, encoded(result).encode(), extra={"Cache-Control": "no-store"})
            if steps and steps[0] == engineering_projects.PATH.lstrip("/"):
                return self.serve_model_projects(db, steps, origin, role, member)
            if len(steps) >= 2 and steps[1] == "cabinet":
                return self.serve_cabinet(db, steps, origin, role, member)
            if len(steps) >= 2 and steps[1] == "changes":
                if len(steps) == 3:
                    db.resume_quote_changes = getattr(self.server, "quote_changes", None)
                return self.serve_configuration_change(db, steps, origin, role, member)
            if self.command in ("GET", "HEAD"):
                need(role in {"engineering", "admin"}, "当前岗位无权查看技术任务队列。", 403)
                if not steps:
                    result = engineering.queue(db, COMPANY, member, team=team)
                    result["recentResources"] = price_library.recent_views(db, COMPANY, member)
                    result["costingRequests"] = quote_technical_costing.queue(db, COMPANY, self.principal)
                elif steps[0] == "models":
                    # The standalone admin preview has no authenticated technical identity.
                    need(role == "engineering" or self.principal is not None, "当前岗位无权查看技术模型资料。", 403)
                    need(len(steps) <= 2, "模型资料地址无效。", 404)
                    db.execute("BEGIN")
                    if len(steps) == 1:
                        result = engineering_models.directory(db, COMPANY, member, team=team)
                    else:
                        versions = parse_qs(route.query, keep_blank_values=True).get("version", [])
                        need(len(versions) == 1, "请指定要查看的模型版次。")
                        result = engineering_models.detail(
                            db, COMPANY, member, steps[1], versions[0],
                            root=self.catalog_assets, covers=self.server.price_covers, team=team,
                        )
                else:
                    need(len(steps) == 3 and steps[1] == "files", "技术交接地址无效。", 404)
                    task = engineering.find(db, COMPANY, uid(steps[0]), team=team)
                    if self.principal:
                        need(engineering.can_read_task(task, member), "此图纸仅对技术经办人开放。", 404)
                    file, content = engineering.download(db, task, uid(steps[2]))
                    return self.reply_file(file["name"], content)
            else:
                need(self.command == "POST", "技术交接接口不存在。", 404)
                action = steps[1] if len(steps) == 2 else ""
                saving_files = action == "supplement"
                if not steps or saving_files:
                    need(role in {"sales", "admin"}, "只有销售可发起交接或补件。", 403)
                else:
                    need(role in {"engineering", "admin"}, "当前岗位无权办理技术任务。", 403)
                    need(action in {"claim", "return", "complete"}, "技术交接接口不存在。", 404)
                need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                     "请求来源无效。", 403)
                limit = MAX_BODY if saving_files else 64 * 1024
                length = int(self.headers.get("Content-Length", 0))
                need(0 < length <= limit, "提交的交接资料过大。", 413)
                body = self.rfile.read(length)
                if saving_files:
                    data, parts = self.multipart(body)
                    uploads = uploaded_files(data, parts, 20)
                else:
                    data = json.loads(body)
                    need(isinstance(data, dict), "请求格式无效。", 400)
                db.execute("BEGIN IMMEDIATE")
                if not steps:
                    doc = documents(db, uid(data.get("quoteId")))
                    lid = uid(data.get("lineId"))
                    line = next((line for line in doc["lines"] if line["key"] == lid), None)
                    need(line, "此报价没有这项明细。", 404)
                    engineering.send(db, COMPANY, doc, line, data, standard_parts(line["fields"]))
                    result = documents(db, doc["id"])
                    if self.principal:
                        accounts.audit(db, self.owner, "发起技术核对", doc["id"])
                elif saving_files:
                    task = engineering.find(db, COMPANY, uid(steps[0]), owner=self.owner, team=self.office_team)
                    engineering.supplement(db, task, data, uploads)
                    result = documents(db, task["quote_id"])
                    if self.principal:
                        accounts.audit(db, self.owner, "补件重提", task["id"])
                else:
                    task = engineering.find(db, COMPANY, uid(steps[0]), team=team)
                    need(action == "claim" or not engineering_changes.open_change(db, task),
                         "请先处理当前的配置变更，再办理技术核对。", 409)
                    if action == "complete":
                        proposal = engineering.latest_change(db, task["id"])
                        need(not proposal or proposal["state"] != "failed",
                             "请修正生成失败的配置变更并重新送审，再完成核对。", 409)
                        draft = engineering_projects.sales_project(db, task, member)
                        need(not draft or not draft["draft"], "请先处理已暂存的工程变更，再完成核对。", 409)
                    engineering.act(db, task, action, member, data)
                    updated_task = engineering.find(db, COMPANY, task["id"], team=self.office_team)
                    if action == "complete":
                        route_reviewed_line_to_costing(db, updated_task)
                    result = engineering.view(db, updated_task, member)
                    if self.principal:
                        label = {"claim": "技术接单", "return": "技术退回", "complete": "完成核对"}[action]
                        accounts.audit(db, self.owner, label, task["id"])
                db.commit()
                if action == "claim" and engineering_projects.supported(updated_task):
                    notice = engineering_changes.initialize_claimed(
                        db, updated_task, getattr(self.server, "cad_exchange", None),
                        team=team, cad_root=getattr(self.server, "cad_drawing_root", None),
                    )
                    if notice:
                        result["modelNotice"] = notice
            if self.principal and role == "sales":
                sales_response(result)
            return self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def serve_series(self, query, origin):
        need(self.role == "sales" or price_library.can_open_library(self.role, office=bool(self.principal)),
             "当前岗位无权查看产品系列。", 403)
        editable = self.role == "admin" and (not self.principal or self.principal.role == "admin")
        headers = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
        with closing(self.connect_workspace()) as db, db:
            if self.command == "GET" and "picture" in query:
                return self.reply(200, series_catalog.picture(db, COMPANY, query["picture"][0]), "image/jpeg", headers)
            if self.command == "GET" and "detail" in query:
                need(editable, "仅管理员可查看引用与修改记录。", 403)
                db.execute("BEGIN")
                result = series_catalog.details(db, COMPANY, query["detail"][0])
            else:
                data = None
                if self.command == "POST":
                    need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "prices",
                         "请求来源无效。", 403)
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= 160 * 1024, "请缩小系列图片或减少型号。", 413)
                    data = json.loads(self.rfile.read(length))
                    need(isinstance(data, dict), "系列请求无效。")
                    if data.get("action") == "hub":
                        office = bool(self.principal)
                        need(price_library.can_open_library(self.role, office=office), "当前岗位无权查看价格库。", 403)
                        allowed = price_library.maintenance_kinds(
                            self.role, office=office, maintain=office and self.principal.maintain_prices)
                        if self.principal and self.principal.role != "admin":
                            grants = price_library.maintenance_kinds(
                                self.principal.role, office=True, maintain=self.principal.maintain_prices)
                            allowed = tuple(k for k in allowed if k in grants)
                        actor = self.principal.name if self.principal else self.role
                        raw = quote_calculation.product_catalog(local_only=bool(self.trial))["items"]
                        result = foundation_hub.handle(db, COMPANY, self.owner, actor, now(), raw, data, editable, allowed)
                        if self.principal and "batch" in result:
                            accounts.audit(db, self.owner, "选型基础库" + result["title"], str(result["batch"]))
                        db.commit()
                        return self.reply(200, encoded(result).encode(), extra=headers)
                    if data.get("action") in ("favorite", "recent"):
                        db.execute("BEGIN IMMEDIATE")
                        pref = series_catalog.personal(db, COMPANY, self.owner, data)
                        db.commit()
                        return self.reply(200, encoded(pref).encode(), extra=headers)
                    need(editable, "仅管理员可维护选型基础库。", 403)
                else:
                    need(self.command == "GET", "产品系列操作无效。", 405)
                raw = quote_calculation.product_catalog(local_only=bool(self.trial))["items"]
                db.execute("BEGIN IMMEDIATE" if data is not None else "BEGIN")
                if data is not None:
                    actor = self.principal.name if self.principal else self.role
                    if data.get("action") == "foundation":
                        key = selection_foundation.maintain(db, COMPANY, data, actor, now())
                        operation = "维护选型基础库"
                    else:
                        key = series_catalog.maintain(db, COMPANY, data, raw, actor, now())
                        operation = "维护产品系列"
                    if self.principal:
                        accounts.audit(db, self.owner, operation, key)
                result = series_catalog.listing(db, COMPANY, self.owner, raw, editable)
                result["panelCatalog"] = sales_panels.catalogue(
                    db, COMPANY, editable or (self.role == "sales" and (not self.principal or self.principal.role in ("admin", "sales"))))
        return self.reply(200, encoded(result).encode(), extra=headers)

    def serve_materials(self, action, query, origin):
        if action == "series":
            return self.serve_series(query, origin)
        manager = self.role in material_catalog.MANAGERS
        office = bool(self.principal)
        allowed = price_library.maintenance_kinds(self.role, office=office,
                                                  maintain=office and self.principal.maintain_prices)
        edit_tree = manager or (self.role == "sales" and bool(allowed))
        if action in ("configuration", "configuration-preview"):
            need(price_library.can_open_library(self.role, office=office), "当前岗位无权查看装配库。", 403)
            if action == "configuration" and self.command == "POST":
                need(edit_tree, "当前岗位无权维护标准配置。", 403)
        elif action == "rates":
            need(bool(allowed), "当前岗位无权维护单价。", 403)
        elif action in ("simulate", "bom", "bom-save"):
            need(price_library.can_open_library(self.role, office=office), "当前岗位无权预览标配。", 403)
        else:
            need(manager or (action == "check" and self.role == "sales"), "当前岗位无权管理物料。", 403)
        with closing(self.connect_workspace()) as db:
            if self.command == "GET" and action == "configuration":
                db.execute("BEGIN")
                result = standard_library.read(db, COMPANY, query, edit_tree)
                result["review"] = manager
                result["canSetRate"] = "auxiliary" in allowed
                result["previewModels"] = price_library.can_preview_models(self.role, office=office)
                standard_library.describe_assembly(db, COMPANY, result, self.catalog_assets)
            elif self.command == "GET" and action == "bom":
                result = material_bom.read(db, COMPANY, self.owner, query, self.role != "engineering")
            elif self.command == "GET" and action == "rates":
                if query.get("scope") == ["assembly"]:
                    import assembly_rates
                    need("auxiliary" in allowed, "当前岗位无权查看标配单价。", 403)
                    db.execute("BEGIN")
                    result = assembly_rates.listing(db, COMPANY, details=True)
                else:
                    result = price_library.price_changes.history(db, COMPANY, query.get("id", [""])[0], allowed)
            elif self.command == "GET" and action == "standards":
                result = price_library.standards.history(db, COMPANY, query.get("id", [""])[0])
            elif self.command == "GET" and action == "directory":
                db.execute("BEGIN")
                result = material_catalog.directory_view(db, COMPANY)
            elif self.command == "GET" and action == "mount-reviews":
                db.execute("BEGIN")
                result = mount_reviews.index(db, COMPANY)
            elif self.command == "GET" and action == "mount-directory":
                db.execute("BEGIN")
                result = mount_directory.directory(db, COMPANY)
                if query.get("purpose") == ["materials"]:
                    import ae_model_index
                    result.update(ae_model_index.project(db, COMPANY, result, self.catalog_assets))
                result["preferenceKey"] = mount_reviews.digest([COMPANY, self.owner, self.role])[:24]
            elif self.command == "GET" and action == "mount-drawings":
                db.execute("BEGIN")
                result = mount_directory.drawings(db, COMPANY, self.catalog_assets)
            elif self.command == "GET" and action == "model-conflicts":
                import model_conflicts
                result = model_conflicts.inventory(db, COMPANY, self.catalog_assets)
            elif self.command == "GET" and action in ("roof-sheets", "review-sheets"):
                db.execute("BEGIN")
                result = mount_reviews.review_sheets(db, COMPANY, query, self.catalog_assets, action == "roof-sheets")
                if isinstance(result, bytes):
                    return self.reply(200, result, "image/svg+xml", {
                        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
                        "Cross-Origin-Resource-Policy": "same-origin",
                    })
            elif self.command == "GET" and action == "fitting":
                result = material_catalog.fittings.history(db, COMPANY, query.get("id", [""])[0])
            elif self.command == "GET" and action == "history":
                cursor = query.get("before", ["0"])[0]
                need(cursor.isdecimal() and len(cursor) <= 19, "记录页码无效。")
                before = int(cursor)
                need(0 <= before < 2**63, "记录页码无效。")
                result = material_catalog.history(db, COMPANY, query.get("id", [""])[0], before)
            else:
                need(self.command == "POST" and action in ("structure", "retire", "preview", "apply", "configure", "check", "fitting",
                                                            "standards", "simulate", "rates", "bom", "bom-save", "linkage",
                                                            "model-convert", "model-mount", "mount-trial", "mount-reviews",
                                                            "mount-directory", "mount-features", "configuration", "configuration-preview"),
                     "物料管理地址无效。", 405)
                need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "prices",
                     "请求来源无效。", 403)
                length = int(self.headers.get("Content-Length", 0))
                need(0 < length <= (34*1024 if action in ("model-convert","model-mount") else
                                    512 if action in ("rates", "bom", "bom-save", "configuration",
                                                      "configuration-preview") else 128) * 1024, "物料管理请求过大。", 413)
                data = json.loads(self.rfile.read(length))
                need(isinstance(data, dict), "请核对物料管理表单。")
                actor = self.principal.name if self.principal else self.role
                if action == "model-convert":
                    import fitting_models
                    result = fitting_models.convert(data, db=db, company=COMPANY, roots=self.catalog_assets)
                    return self.reply(200, encoded(result).encode())
                with db:
                    writing = action in ("structure", "retire", "model-mount", "apply", "configure", "fitting", "rates", "standards", "bom-save",
                                         "linkage", "mount-reviews", "mount-directory", "configuration")
                    db.execute("BEGIN IMMEDIATE" if writing else "BEGIN")
                    if action == "structure":
                        result = material_structure.organize(db, COMPANY, data, actor, now())
                    elif action == "retire":
                        need(self.role == "admin" and set(material_catalog.KINDS) <= set(allowed), "需要物料管理和调价权限。", 403)
                        result = material_structure.retire(db, COMPANY, data, actor, now())
                    elif action == "configuration":
                        result = standard_library.save(db, COMPANY, data, actor, now())
                        result["review"] = manager
                        result["canSetRate"] = "auxiliary" in allowed
                        result["previewModels"] = price_library.can_preview_models(self.role, office=office)
                        standard_library.describe_assembly(db, COMPANY, result, self.catalog_assets)
                    elif action == "configuration-preview":
                        if data.get("inspection"):
                            if data["inspection"] == "model":
                                need(price_library.can_preview_models(self.role, office=office),
                                     "当前岗位无权预览三维。", 403)
                            result = standard_library.inspect_assembly(
                                db, COMPANY, data, self.catalog_assets, assembly_scene_packet)
                        else:
                            result = standard_library.preview(db, COMPANY, data)
                    elif action == "mount-directory":
                        result = mount_directory.update(db, COMPANY, data, actor, now())
                    elif action == "mount-features":
                        result = mount_directory.features(db, COMPANY, data)
                    elif action == "mount-trial":
                        result = mount_reviews.trial(db, COMPANY, data, self.catalog_assets)
                    elif action == "mount-reviews":
                        result = mount_reviews.save(db, COMPANY, data, actor, now(), self.catalog_assets)
                    elif action == "model-mount":
                        import fitting_models
                        result = fitting_models.save(db, COMPANY, data, actor, now(), self.catalog_assets)
                    elif action == "check":
                        ids = data.get("ids")
                        need(isinstance(ids, list) and len(ids) <= 600 and all(isinstance(k, str) for k in ids),
                             "物料标识无效。")
                        result = dict(invalid=material_catalog.incompatible(db, COMPANY, data, ids))
                    elif action in ("bom", "bom-save"):
                        result = material_bom.configure(db, COMPANY, self.owner, actor, data,
                                                        self.role != "engineering", now(), writing)
                    elif action == "standards":
                        result = price_library.standards.save(db, COMPANY, data, actor, now())
                    elif action == "simulate":
                        result = price_library.standards.preview(db, COMPANY, data, self.role != "engineering")
                    elif action == "rates":
                        if "assemblyRate" in data:
                            import assembly_rates
                            need("auxiliary" in allowed, "当前岗位无权维护标配单价。", 403)
                            result = assembly_rates.save(db, COMPANY, data, actor)
                        else:
                            result = price_library.price_changes.apply(db, COMPANY, data, actor, allowed)
                    elif action == "linkage":
                        result = ae_linkage.save(db, COMPANY, data, actor, now())
                    elif action == "fitting":
                        result = material_catalog.fittings.save(db, COMPANY, data, actor, now(), self.catalog_assets)
                    elif action == "configure":
                        result = material_catalog.configure(db, COMPANY, data, actor)
                    elif action == "preview":
                        result = material_catalog.plan(db, COMPANY, data, self.role == "admin")
                    else:
                        result = material_catalog.apply(db, COMPANY, data, self.role == "admin", actor, now())
                    if writing and self.principal and action in ("structure", "retire"):
                        accounts.audit(db, self.owner, "维护结构分类" if action == "structure" else "移出未使用物料",
                                       str(result.get("id", result["count"])))
                    elif writing and self.principal and action == "configuration":
                        accounts.audit(db, self.owner, "发布标准配置" if data["publish"] else "保存标准配置草稿",
                                       result["target"] + " V" + str(result["revision"]))
                    elif writing and self.principal and action == "mount-directory":
                        accounts.audit(db, self.owner, "维护装配目录", data["kind"]+" "+data["task"])
                    elif writing and self.principal and action == "mount-reviews":
                        accounts.audit(db, self.owner, "核对装配规则", data["id"] + " " + data["scope"] + " R" + str(result["revision"]))
                    elif writing and self.principal and action == "model-mount":
                        accounts.audit(db, self.owner, "保存装配定义", result["id"]+" V"+str(result["version"])+" R"+str(result["revision"]))
                    elif writing and self.principal and action == "bom-save":
                        accounts.audit(db, self.owner, "保存物料清单", result["document"] + " V" + str(result["revision"]))
                    elif writing and self.principal and action == "linkage":
                        accounts.audit(db, self.owner, "维护装配联动", data["model"]+" V"+str(result["revision"]))
                    elif writing and self.principal and action in ("standards", "rates"):
                        accounts.audit(db, self.owner, "维护配置规则" if action == "standards" else "维护物料单价",
                                       result["id"] if action == "standards" else str(result["count"]))
                    elif writing and self.principal:
                        subject = str(result["id"]) if action == "apply" else data["id"] if action == "fitting" else encoded(data)
                        accounts.audit(db, self.owner, "物料管理 · " + data["action"], subject)
        return self.reply(200, encoded(result).encode())

    def serve_price_library(self, route, origin):
        base, path = price_library.BASE, route.path
        role = self.role
        office = bool(self.principal)
        maintain = office and self.principal.maintain_prices
        view_models = price_library.can_preview_models(role, office=office)
        read = self.command in {"GET", "HEAD"}
        if path == base + "/cabinet-faces":
            need(read and not route.query, "柜体面价仅供查阅。", 405)
            need(role in {"sales", "admin"}, "当前岗位无权查阅柜体面价。", 403)
            source = ROOT / "arc-segmented-control/src/price-experience-data.json"
            rows = json.loads(source.read_text(encoding="utf-8-sig"))["rows"]
            return self.reply(200, encoded({"rows": rows}).encode())
        if path == base + "/face-display":
            need(self.command == "POST" and not route.query, "仅支持设置标准展示规格。", 405)
            need(role == "admin" and material_face_prices.can_write(role, office, maintain),
                 "仅管理员可设置标准展示规格。", 403)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "prices",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 < length <= 8192, "规格数据过大或为空。", 413)
            data = json.loads(self.rfile.read(length))
            with closing(self.connect_workspace()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                result = material_face_prices.choose_display(db, COMPANY, data,
                                                             self.principal.name if office else role)
                if office:
                    accounts.audit(db, self.owner, "设置物料展示规格", result["id"])
            return self.reply(200, encoded(result).encode())
        if path == base + "/face-prices":
            need(self.command in {"GET", "POST"}, "不支持此操作。", 405)
            if read:
                query = parse_qs(route.query, keep_blank_values=True)
                need(set(query) == {"id"} and len(query["id"]) == 1 and query["id"][0],
                     "请从物料档案查看面价记录。", 403)
                with closing(self.connect_workspace()) as db:
                    rows = material_face_prices.history(db, COMPANY, query["id"][0],
                                                        material_face_prices.can_read(role, office))
                return self.reply(200, encoded({"rows": rows}).encode())
            writable = material_face_prices.can_write(role, office, maintain)
            need(writable and not route.query, "当前入口无权维护规格面价。", 403)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "prices",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 < length <= 512 * 1024, "规格面价数据过大或为空。", 413)
            data = json.loads(self.rfile.read(length))
            with closing(self.connect_workspace()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                result = material_face_prices.apply(db, COMPANY, data,
                                                    self.principal.name if office else role, writable)
                if office:
                    accounts.audit(db, self.owner, "维护规格面价", str(result["count"]) + " 条")
            return self.reply(200, encoded(result).encode())
        if path == base + "/face-catalog":
            need(read, "目录面价仅供查阅。", 405)
            need(office and role in {"sales", "admin"} and not route.query,
                 "请从销售工作台的面价库查阅目录面价。", 403)
            # Keep reference prices outside the published bundle and the automatic quote pool.
            catalog = Path(self.server.db_path).with_suffix(".face-prices.json")
            try:
                rows = json.loads(catalog.read_text(encoding="utf-8"))
            except FileNotFoundError:
                rows = []
            except (OSError, ValueError):
                raise Problem(500, "目录面价文件读取失败。") from None
            need(isinstance(rows, list), "目录面价文件格式不正确。", 500)
            return self.reply(200, encoded(rows).encode())
        if read and path == base + "/viewer.js":
            need(view_models or role == "sales", "当前岗位无权预览三维。", 403)
            bundle = self.server.price_viewer
            need(bundle and bundle.is_file(), "三维查看器暂未连接。", 404)
            return self.reply(200, bundle.read_bytes(), "text/javascript; charset=utf-8")
        query = parse_qs(route.query)
        if path.startswith(base + "/materials/"):
            return self.serve_materials(path.removeprefix(base + "/materials/"), query, origin)
        qid, lid = query.get("quote", [None])[0], query.get("line", [None])[0]
        scoped = bool(qid or lid)
        db = self.connect_workspace()
        try:
            picking = None
            if scoped or query.get("picking") == ["1"]:
                picking = {key: query.get(key, [""])[0] for key in ("series", "model")}
            if scoped:
                need(read and qid and lid and role in {"sales", "admin"}, "报价选料访问无效。", 403)
                qid, lid = uid(qid), uid(lid)
                record(db, qid)
                line = db.execute("SELECT fields,revision FROM lines WHERE quote_id=? AND id=?", (qid, lid)).fetchone()
                need(line, "找不到此报价明细。", 404)
                if not any(picking.values()):
                    fields = json.loads(line["fields"])
                    picking = {key: fields.get(key, "") for key in ("series", "model")}
            root, covers = self.catalog_assets, getattr(self.server, "price_covers", None)
            history = re.fullmatch(re.escape(base) + r"/([^/]+)/history", path)
            if read and path == base:
                need(not (query.get("assemblyItem") and "picking" in query), "请单独查询历史物料。")
                result = price_library.directory(
                    db, COMPANY, query.get("kind", ["accessory"])[0], role, root, covers, qid, lid,
                    office=office, maintain=maintain, picking=picking, assembly=query.get("assembly") == ["1"],
                    assembly_items=query.get("assemblyItem", ()),
                )
                if "materialCatalog" in result and not result.get("picking") and not scoped:
                    result["materialCatalog"]["preferenceKey"] = mount_reviews.digest([COMPANY, self.owner, role])[:24]
            elif read and history:
                need(not scoped, "报价选料不能读取其他报价明细。", 403)
                result = price_library.quote_history(
                    db, COMPANY, self.owner, history[1], role, team=self.principal.team if office else None,
                )
            elif read:
                match = re.fullmatch(re.escape(base) + r"/asset/([^/]+)/(thumbnail|mesh)", path)
                need(match is not None, "价格资源不存在。", 404)
                key, resource = match.groups()
                row = price_library.find(db, COMPANY, key)
                meta = json.loads(row["metadata"])
                assembly = "assemblyPreview" in query
                if assembly:
                    need(scoped, "请从报价明细查看附件。", 403)
                    if not meta.get("selectable"):
                        stamp = query["assemblyPreview"][0]
                        permit = query.get("placement", [""])[0].encode()
                        window = int(time.time()) // 600
                        need(any(hmac.compare_digest(permit, _placement_permit(
                            db, qid, lid, line["revision"], key, stamp, t).encode()) for t in (window, window - 1)),
                            "附件预览已失效，请重新打开附件列表。", 403)
                else:
                    need(meta.get("selectable") if scoped else price_library.can_open_library(role, office=office),
                         "无权读取此型号。", 403)
                if resource == "mesh":
                    need(scoped or view_models, "当前岗位无权预览三维。", 403)
                historical = (not assembly and resource == "mesh" and "version" in query
                              and str(meta["version"]) != query["version"][0])
                if historical:
                    prior=next((v for v in meta.get("modelArchive",[]) if str(v["version"])==query["version"][0]),None)
                    need(prior,"未找到指定模型版本。",404)
                    asset = prior["asset"]
                else:
                    asset = price_library.catalog_corrections.resolve(key, meta, root)
                if assembly:
                    need(query["assemblyPreview"] == [_assembly_stamp(db, key, meta, asset)]
                         and query.get("version") == [str(meta.get("version"))],
                         "附件模型已更新，请重新打开附件列表。", 409)
                if (assembly and resource == "thumbnail" and query.get("project") == ["1"]
                        and not (meta.get("thumbnail") and price_library.asset_path(root, asset, "thumbnail"))):
                    import assembly_thumbnail
                    file = meta.get("mesh") and price_library.asset_path(root, asset, "mesh")
                    data = file and assembly_thumbnail.render(file, asset)
                    need(data, "此版本暂无封面，请查看三维模型。", 404)
                    return self.reply(200, data, "image/png")
                need(meta.get(resource), "此版本暂无预览文件。", 404)
                selected_root = covers if resource == "thumbnail" and query.get("scale") == ["2"] else root
                file = price_library.asset_path(selected_root, asset, resource)
                need(file, "预览文件暂不可用。", 404)
                data = file.read_bytes()
                if resource == "mesh" and not historical:
                    import mount_base_rule
                    data = mount_base_rule.current_mesh(asset, data)
                return self.reply_mesh(data) if resource == "mesh" else self.reply(200, data, "image/png")
            else:
                match = re.fullmatch(re.escape(base) + r"/([^/]+)", path)
                archive = re.fullmatch(re.escape(base) + r"/([^/]+)/archive", path)
                opened = re.fullmatch(re.escape(base) + r"/([^/]+)/view", path)
                creating = self.command == "POST" and path == base
                updating = self.command == "PUT" and match
                archiving = self.command == "POST" and archive
                recording = self.command == "POST" and opened
                need(creating or updating or archiving or recording, "价格接口不存在。", 404)
                if recording:
                    need(role in {"engineering", "admin"}, "当前岗位无权记录技术资料。", 403)
                allowed_kinds = price_library.maintenance_kinds(role, office=office, maintain=maintain)
                need(recording or allowed_kinds, "当前岗位无权维护价格档案。", 403)
                need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "prices",
                     "请求来源无效。", 403)
                length = int(self.headers.get("Content-Length", 0))
                need(0 < length <= 16 * 1024, "价格档案格式无效。", 413)
                data = json.loads(self.rfile.read(length))
                need(isinstance(data, dict), "价格档案格式无效。")
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    if recording:
                        result = price_library.record_view(
                            db, COMPANY, self.owner if office else self.server.engineering_user, opened[1], data, now(),
                        )
                    elif archiving:
                        result = price_library.archive_price(db, COMPANY, archive[1], data, allowed_kinds=allowed_kinds)
                    else:
                        row = (price_library.create_price(db, COMPANY, data, allowed_kinds=allowed_kinds) if creating else
                               price_library.update_price(db, COMPANY, match[1], data, allowed_kinds=allowed_kinds,
                                                          actor=self.principal.name if office else role))
                        result = price_library.public_record(row, root=root, covers=covers, view=view_models, editable=True)
                        if row["kind"] in price_library.MODEL_KINDS:
                            material_catalog.describe(result, material_catalog.assignments(db, COMPANY))
                            material_catalog.fittings.describe(result, material_catalog.fittings.latest(db, COMPANY))
                            price_library.standards.attach(result, price_library.standards.latest(db, COMPANY))
                    if office and not recording:
                        accounts.audit(db, self.owner, "维护价格库", archive[1] if archiving else result["id"])
            return self.reply(201 if self.command == "POST" and path == base else 200, encoded(result).encode())
        finally:
            db.close()

    def run(self):
        host = "127.0.0.1:" + str(self.server.server_port)
        need(self.headers.get("Host") == host, "访问地址无效。", 403)
        origin = self.headers.get("Origin")
        need(not origin or origin in self.server.origins, "来源未获授权。", 403)
        route = urlsplit(self.path)
        path = route.path
        if path == "/favicon.ico" and self.command in ("GET", "HEAD"):
            return self.reply(204)
        if self.office_origin:
            need(self.command in {"GET", "HEAD"} or origin == self.office_origin, "请求来源无效。", 403)
            if (not path.startswith(trial_workspace.PREFIX)
                    and urlsplit(self.headers.get("Referer", "")).path.startswith(trial_workspace.PREFIX)):
                need(self.command in {"GET", "HEAD"} and not path.startswith("/api/"), "请在测试工作台内办理。", 403)
            # A protected trial page must never fall through to a production login form.
            trial_request = path.startswith(trial_workspace.PREFIX)
            if self.serve_office("/api/flow-trial" if trial_request else path):
                return
            if trial_request:
                route = trial_workspace.mount(self, route, COMPANY, STATIC | OFFICE_SALES_ASSETS,
                                              connect, init, start_workspace_jobs)
                path = route.path
                if path.startswith(WORKSPACE + "/trial-documents/"):
                    need(self.command in {"GET", "HEAD"}, "请使用下载功能。", 405)
                    sample = path.rsplit("/", 1)[1]
                    need(sample in {"signature", "drawing"}, "未找到测试样件。", 404)
                    return self.reply(200, trial_workspace.sample_pdf(sample == "signature"), "application/pdf", {
                        "Content-Disposition": f'attachment; filename="TEST-{sample}.pdf"',
                        "Content-Security-Policy": "sandbox; default-src 'none'",
                    })
            actor = self.headers.get("X-NODO-Draft-Actor")
            if actor is not None:
                need(actor == str(self.owner), "登录身份已变化，原草稿已保留。", 403)
            if path == workspace_drafts.PATH:
                need(not self.preview_account_switch, "当前入口不支持该请求。", 404)
                return workspace_drafts.serve(self)
        if self.command == "OPTIONS":
            need(not self.office_origin, "当前入口只接受同源请求。", 405)
            return self.reply(
                204,
                extra={
                    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
                    "Access-Control-Allow-Headers": "Content-Type,X-NODO-Request",
                },
            )
        if path in (workspace_update.PATH, workspace_update.PACKAGE):
            need(self.principal and not self.principal.temporary, "请登录工作台。", 401)
            need(self.command == "GET", "请求方式无效。", 405)
            current = workspace_update.build(ROOT, STATIC, OFFICE_SALES_ASSETS, OFFICE_SALES_PAGE)
            result = {"build": current, "actor": self.owner, "role": self.role}
            if path == workspace_update.PACKAGE:
                params = parse_qs(route.query)
                need(params.get("build") == [current], "版本已变更，请重新下载。", 409)
                sales = params.get("workspace") == ["sales"]
                need(self.role == "admin" or self.role == ("sales" if sales else "engineering"),
                     "请切换到对应工作台。", 403)
                result["files"] = workspace_update.package(
                    ROOT, current, OFFICE_SALES_PAGE if sales else WORKBENCH_PAGE,
                    frozenset(STATIC | OFFICE_SALES_ASSETS if sales else STATIC))
            elif self.headers.get("X-NODO-Update") == "manual":
                result.update(workspace_update.release(ROOT, self.server.db_path))
                installed = parse_qs(route.query).get("from", [""])[0]
                if installed != current:
                    result["installed"] = workspace_update.label(installed)
            else:
                # An already-open automatic client would otherwise reload once after migration.
                legacy = os.getenv("NODO_UI_AUTOMATIC_BASE", "")
                if workspace_update.previous(legacy):
                    result["build"] = legacy
            return self.reply(200, encoded(result).encode())
        if path == price_library.BASE or path.startswith(price_library.BASE + "/"):
            return self.serve_price_library(route, origin)
        if path in (staff_directory.PATH, staff_directory.MANAGE):
            return staff_directory.serve(self, COMPANY, manage=path == staff_directory.MANAGE)
        if path == releases.PATH:
            return releases.serve(self, ROOT)
        if path == messages.PATH:
            return messages.serve(self, COMPANY, route)
        if path == account_profile.PATH:
            return account_profile.serve(self)
        if path == preview_accounts.PATH:
            return self.serve_preview_accounts()
        if path == quote_ledger.BASE or path.startswith(quote_ledger.BASE + "/"):
            return self.serve_quote_ledger(route, origin)
        if path == WORKSPACE + "/order-work":
            return self.serve_order_work(route, origin)
        if path.startswith(WORKSPACE + "/"):
            return self.serve_sales_workspace(route, origin)
        if path in (quote_flow.BASE, quote_flow.ORDERS, quote_flow.DIRECT_ORDER) or path.startswith(quote_flow.BASE + "/"):
            return self.serve_quote_flow(path, origin)
        if path == engineering.BASE or path.startswith(engineering.BASE + "/"):
            return self.serve_engineering(route, origin)
        if path == quote_technical_costing.BASE or path.startswith(quote_technical_costing.BASE + "/"):
            return self.serve_quote_technical_costing(route, origin)
        if path == quote_color_options.BASE:
            need(self.principal and self.role in ("sales", "admin"), "当前账号无权设置报价色号。", 403)
            need(self.command in ("GET", "POST"), "色号接口不支持此操作。", 405)
            data = self.workspace_post(origin) if self.command == "POST" else None
            with closing(self.connect_workspace()) as db, db:
                if data is not None:
                    db.execute("BEGIN IMMEDIATE")
                    result = quote_color_options.change(db, COMPANY, self.owner, data)
                else:
                    result = quote_color_options.choices(db, COMPANY, self.owner)
            return self.reply(200, encoded(result).encode(), extra={"Cache-Control": "no-store"})
        if path == opportunities.BASE:
            need(self.principal and self.role in ("sales", "admin"), "当前账号无权使用商机管理。", 403)
            if self.command == "GET":
                with closing(self.connect_workspace()) as db, db:
                    db.execute("BEGIN")
                    result = opportunities.list_records(db, COMPANY, self.principal)
            else:
                need(self.command == "POST", "请选择有效的商机操作。", 405)
                data = self.workspace_post(origin)
                with closing(self.connect_workspace()) as db, db:
                    db.execute("BEGIN IMMEDIATE")
                    result = opportunities.save(db, COMPANY, self.principal, data)
                    accounts.audit(db, self.owner, "商机办理", result["id"])
            return self.reply(200, encoded(result).encode())
        if path == contracts.COMPANY_TEMPLATE:
            need(self.command in {"GET", "HEAD"} and self.principal and self.role in {"sales", "admin"},
                 "当前账号无权下载公司合同模板。", 403)
            name = quote("公司机柜购销合同模板.docx", safe="")
            return self.reply(200, contract_sheet.TEMPLATE.read_bytes(), contract_sheet.MIME,
                              {"Content-Disposition": f"attachment; filename*=UTF-8''{name}"})
        if path == contracts.EXPORT:
            need(self.command == "GET" and self.principal and self.role in {"sales", "admin"},
                 "当前账号无权导出合同。", 403)
            contract_id = parse_qs(route.query).get("id", [""])[0]
            with closing(self.connect_workspace()) as db:
                row = contracts.get_document(db, COMPANY, contract_id, self.principal)
                document = contracts.document_view(db, COMPANY, row)
            if self.trial and not document["id"].startswith("TEST-"):
                document["id"] = "TEST-" + document["id"]
            name = quote(document["id"] + "-合同单.docx", safe="")
            return self.reply(200, contract_sheet.render(document), contract_sheet.MIME,
                              {"Content-Disposition": f"attachment; filename*=UTF-8''{name}"})
        if path == contracts.FROM_ORDER and self.command == "GET":
            need(self.principal and self.role in {"sales", "admin"}, "当前账号无权办理合同。", 403)
            params = parse_qs(route.query)
            order_id = params.get("orderId", [""])[0]
            contract_id = params.get("contractId", [None])[0]
            parties = params.get("parties") == ["1"]
            need(order_id or contract_id or parties, "请选择订单或合同。")
            with closing(self.connect_workspace()) as db:
                result = {"parties": contracts.signing_parties(db, COMPANY, self.owner)} if parties else (
                    contracts.contract_order_choices(db, COMPANY, self.owner, order_id, contract_id))
            return self.reply(200, encoded(result).encode())
        if path in {contracts.FROM_ORDER, contracts.DISPATCH}:
            need(self.command == "POST" and self.principal and self.role in {"sales", "admin"},
                 "当前账号无权办理合同。", 403)
            data = self.workspace_post(origin, limit=contracts.MAX_TEMPLATE_REQUEST if path == contracts.FROM_ORDER else 16_384)
            with closing(self.connect_workspace()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                if path == contracts.FROM_ORDER:
                    contract_id = quote_flow.from_sales_order(
                        db, COMPANY, self.owner, data.get("orderId"), data.get("orderIds"),
                        contract_id=data.get("contractId"), revision=data.get("revision"), project=data.get("project"),
                        customer_pdf=contracts.contract_pdf_upload(data["customerPdf"]) if "customerPdf" in data else None,
                    )
                    accounts.audit(db, self.owner, "调整合同关联订单" if data.get("contractId") else "从销售订单办理合同", contract_id)
                    result = {"id": contract_id}
                else:
                    result, created = contracts.record_dispatch(db, COMPANY, self.principal, data)
                    if created:
                        accounts.audit(db, self.owner, "登记合同发送", result["id"])
            return self.reply(200, encoded(result).encode())
        if path == contracts.CUSTOMER_TEMPLATE:
            need(self.command == "GET" and self.principal and self.role in {"sales", "admin"},
                 "当前账号无权读取客户模板。", 403)
            contract_id = parse_qs(route.query).get("id", [""])[0]
            with closing(self.connect_workspace()) as db:
                name, mime, body = contracts.download_customer_template(
                    db, COMPANY, contract_id, None if self.can_review_quotes else self.owner,
                    team=self.office_team if self.can_review_quotes else None)
            return self.reply(200, body, mime, {
                "Content-Disposition": "attachment; filename*=UTF-8''" + quote(name, safe=""),
                "X-Content-Type-Options": "nosniff",
            })
        if path == contracts.REVIEW:
            need(self.command == "POST" and self.principal and self.role in {"sales", "admin"},
                 "当前账号无权办理合同审核。", 403)
            data = self.workspace_post(origin)
            with closing(self.connect_workspace()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                record = contracts.review_document(db, COMPANY, self.principal, data)
                accounts.audit(db, self.owner, {"submit": "提交合同审核", "approve": "批准合同",
                                                "return": "退回合同", "editTerms": "编辑合同条款",
                                                "sign": "确认合同签订", "complete": "确认合同办结"}[data["action"]], record["id"])
            return self.reply(200, encoded({"contract": record}).encode())
        if path == contracts.PREORDER:
            need(self.principal and self.role in {"sales", "admin"}, "当前账号无权办理合同。", 403)
            data = self.workspace_post(origin, limit=contracts.MAX_TEMPLATE_REQUEST + 2048)
            with closing(self.connect_workspace()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                self.set_contract_staff_policy(db)
                result = contracts.change_preorder(db, COMPANY, self.principal, data)
                if not result.get("reused"):
                    accounts.audit(db, self.owner, contracts.PREORDER_ACTIONS[data["action"]], result["id"])
            return self.reply(200, encoded(result).encode(), extra={"Cache-Control": "no-store"})
        if path == contracts.SIGNATURE_FILE:
            need(self.command == "GET" and self.principal and self.role in {"sales", "admin"}, "当前账号无权下载签章件。", 403)
            contract_id = parse_qs(route.query).get("id", [""])[0]
            with closing(self.connect_workspace()) as db:
                name, content = contracts.signed_file(db, COMPANY, self.principal, contract_id)
            return self.reply(200, content, "application/pdf", {
                "Content-Disposition": "attachment; filename*=UTF-8''" + quote(name, safe=""),
                "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
            })
        if path == contracts.DIRECT_NUMBER:
            need(self.command == "POST" and self.principal and self.role in {"sales", "admin"},
                 "当前账号无权获取直签合同编号。", 403)
            data = self.workspace_post(origin)
            with closing(self.connect_workspace()) as db, db:
                db.execute("BEGIN IMMEDIATE")
                number = contracts.reserve_direct_number(db, COMPANY, self.owner, data)
            return self.reply(200, encoded({"number": number}).encode())
        if path == contracts.BASE:
            need(self.role in {"sales", "admin"}, "当前岗位无权访问合同资料。", 403)
            if self.command == "POST":
                need(self.principal, "请登录销售工作区。", 403)
                data = self.workspace_post(origin, limit=256 * 1024)
                with closing(self.connect_workspace()) as db, db:
                    db.execute("BEGIN IMMEDIATE")
                    record, created = contracts.create_direct(db, COMPANY, self.owner, self.principal.name, data)
                    if created:
                        accounts.audit(db, self.owner, "提交直签合同审核", record["id"])
                return self.reply(201 if created else 200, encoded({"contract": record}).encode())
            need(self.command == "GET", "合同资料接口不支持此操作。", 405)
            with closing(self.connect_workspace()) as db:
                if self.principal:
                    self.set_contract_staff_policy(db)
                rows = contracts.list_documents(db, COMPANY, None if self.can_review_quotes else self.owner,
                                               team=self.office_team if self.can_review_quotes else None,
                                               actor=self.principal)
            return self.reply(200, encoded({"contracts": rows}).encode())
        if path == "/api/products/catalog" and self.command == "GET":
            need(self.role in {"sales", "admin"}, "当前岗位无权进入报价选型。", 403)
            return self.reply(200, encoded(quote_calculation.product_catalog(local_only=bool(self.trial))).encode())
        if self.command in ("GET", "HEAD") and path.startswith(BASE + "/pdf-assets/"):
            match = re.fullmatch(
                re.escape(BASE)
                + r"/pdf-assets/(cmaps|standard_fonts|iccs|wasm|build)/([A-Za-z0-9_.-]+)",
                path,
            )
            need(match and not match[2].startswith("."), "阅图资源不存在。", 404)
            if match[1] == "build":
                need(match[2] in {"pdf.min.mjs", "pdf.worker.min.mjs"}, "阅图资源不存在。", 404)
            asset = ROOT / "arc-segmented-control/node_modules/pdfjs-dist" / match[1] / match[2]
            need(asset.is_file(), "阅图资源未安装，请先安装锁定的前端依赖。", 404)
            mime = {
                ".wasm": "application/wasm",
                ".js": "text/javascript",
                ".mjs": "text/javascript",
            }.get(asset.suffix, "application/octet-stream")
            return self.reply(200, asset.read_bytes(), mime)
        customer_api = path == CUSTOMERS or path.startswith(CUSTOMERS + "/")
        if self.role == "engineering":
            need(
                not path.startswith(BASE + "/") and path not in {"/costing", "/costing-inbox.html"},
                "当前岗位无权访问报价选型或核算收件。", 403,
            )
        if self.command in ("GET", "HEAD") and not path.startswith(BASE + "/") and not customer_api:
            if self.principal:
                if path in {"/costing", "/costing-inbox.html"}:
                    need(self.role in {"costing", "admin"} or self.role == "sales" and parse_qs(route.query).get("receipt"),
                         "当前岗位无权访问核算收件。", 403)
                if path == WORKBENCH_PAGE:
                    need(self.role != "costing", "请从核算收件进入工作台。", 403)
            if path in ("/", "/costing"):
                path = (
                    "/costing-inbox.html"
                    if path == "/costing" or self.role == "costing"
                    else WORKBENCH_PAGE
                )
            office_sales = self.principal is not None and self.role in {"sales", "admin"}
            query = parse_qs(route.query)
            technical_page = query.get("workspace") == ["engineering"] or query.get("view") == ["models"]
            if office_sales and self.role == "sales" and path == WORKBENCH_PAGE and (
                    technical_page or query.get("role") == ["eng"]):
                return self.redirect("/")
            admin_engineering = self.role == "admin" and technical_page
            need(path in STATIC or path in COSTING_ASSETS or office_sales and path in OFFICE_SALES_ASSETS,
                 "页面不存在。", 404)
            sales_page = office_sales and path == WORKBENCH_PAGE and not admin_engineering
            static_root = ROOT
            extra = {}
            if path == WORKBENCH_PAGE and self.principal and not self.principal.temporary:
                current = workspace_update.build(ROOT, STATIC, OFFICE_SALES_ASSETS, OFFICE_SALES_PAGE)
                preference = workspace_update.preference(self.owner, self.role)
                pinned = current if self.trial else workspace_update.preferred(self.headers.get("Cookie"), preference)
                older = workspace_update.previous(pinned, page=True) if pinned != current else None
                # A bookmarked live quote must not keep loading an archived follow-up form.
                # Leave the user's manual update preference intact for the rest of the workspace.
                live_quote = (sales_page and query.get("quote") and query.get("task") == ["current"]
                              and query.get("quoteHistory") != ["1"] and query.get("version"))
                version, static_root = (pinned, older) if older and not live_quote else (current, ROOT)
                if not older and pinned != version:
                    extra["Set-Cookie"] = f"{preference}={version}; Path=/; SameSite=Lax; Max-Age=2592000"
            elif path.endswith((".js", ".css")) and "nodo" in query:
                stamp = query["nodo"][0]
                if stamp != workspace_update.build(ROOT, STATIC, OFFICE_SALES_ASSETS, OFFICE_SALES_PAGE):
                    static_root = workspace_update.previous(stamp)
                    need(static_root, "该版本已下线，请保存后更新。", 409)
                extra = {"Cache-Control": "private, max-age=31536000, immutable", "X-Nodo-Build": stamp}
            file = static_root / (OFFICE_SALES_PAGE[1:] if sales_page else path[1:])
            body = file.read_bytes()
            if path.endswith("workbench-sales.js") and "nodo" in query:
                body = workspace_update.asset(body, stamp)
            if path == WORKBENCH_PAGE:
                page_role = "engineering" if admin_engineering else self.role
                role_meta = f'<meta name="nodo-workspace-role" content="{page_role}">'.encode("ascii")
                body = body.replace(WORKSPACE_ROLE_META, role_meta, 1)
            if self.principal and path in {WORKBENCH_PAGE, "/costing-inbox.html"}:
                account = {"id": self.owner, "name": self.principal.name, "role": self.role,
                           "canReviewQuotes": self.can_review_quotes,
                           "canReviewOwnQuote": quote_flow.is_designated_admin(self.principal),
                           "messages": self.role in messages.ROLES,
                           "previewAccountSwitch": self.preview_account_switch}
                if self.trial:
                    account["flowTrial"] = self.trial
                elif trial_workspace.eligible(self.server, self.principal, accounts.read_token(self.headers.get("Cookie"))):
                    account["flowTrialAvailable"] = True
                with closing(self.connect_workspace()) as profile_db:
                    photos = account_profile.thumbnails(profile_db, self.principal)
                    if photos:
                        account["portraits"] = photos
                if (not self.preview_account_switch and not self.principal.temporary
                        and self.role in {"sales", "engineering", "admin"}):
                    account["draftSpace"] = workspace_drafts.space(self)
                if self.preview_account_switch:
                    account["number"] = self.principal.username
                    archive_path = self.server.db_path.parent / "preview-draft-archive.json"
                    if archive_path.is_file():
                        try:
                            archive = json.loads(archive_path.read_text(encoding="utf-8"))
                            if isinstance(archive, dict) and isinstance(archive.get(self.owner), dict):
                                account["previewDraftArchive"] = archive[self.owner]
                        except (OSError, ValueError):
                            pass
                    if getattr(self, "local_preview", lambda: False)():
                        account["previewDraftSpace"] = self.server.db_path.parent.name
                    account["technicalSupervisor"] = self.principal.username in getattr(
                        self.server, "preview_fulfillment", {}).get("technicalDispatcher", ())
                elif self.workspace_policy:
                    account["technicalSupervisor"] = order_work.staff_technical_supervisor(
                        self.workspace_policy, self.principal)
                if sales_page and staff_directory.available(self):
                    token = accounts.read_token(self.headers.get("Cookie"))
                    account["staffDirectory"] = accounts.is_password_session(token)
                identity = encoded(account).replace("<", "\\u003c")
                tag = f'<script type="application/json" id="nodo-account">{identity}</script>'
                if self.trial:
                    # Only this tab is mounted in the private ledger. Block every unscoped API
                    # request, including uploads from cached or incompatible clients.
                    base = self.office_origin + self.trial["prefix"] + "/"
                    extra["Content-Security-Policy"] = (
                        f"connect-src {base} blob: data:; form-action 'none'; base-uri 'none'; "
                        "frame-ancestors 'none'; object-src 'none'")
                    tag += '<script>' + (ROOT / "workbench-trial.js").read_text("utf-8") + '</script>'
                elif not self.principal.temporary:
                    tag += '<link rel="stylesheet" href="/arc-segmented-control/dist/release-center.css"><script defer src="/arc-segmented-control/dist/release-center.js"></script>'
                if path == WORKBENCH_PAGE and not self.principal.temporary:
                    if not self.trial:
                        tag += workspace_update.tags(version, "sales" if sales_page else "engineering", preference)
                    body = body.replace(WORKSPACE_ACCOUNT, tag.encode("utf-8"), 1)
                    body = workspace_update.stamp_html(body, version)
                else:
                    body = body.replace(WORKSPACE_ACCOUNT, tag.encode("utf-8"), 1)
            return self.reply(200, body, MIMES[file.suffix], extra=extra)
        db = self.connect_workspace()
        try:
            if customer_api:
                key = path[len(CUSTOMERS):].lstrip("/")
                directory = self.command == "POST" and key in ("directory", "reassign")
                if directory:
                    need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "customers",
                         "请求来源无效。", 403)
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= 512 * 1024, "客户请求过大，请缩小范围。", 413)
                    query = json.loads(self.rfile.read(length))
                    need(isinstance(query, dict), "客户请求格式无效。")
                    # Resolve role, recipients and revisions in the same transaction as the write.
                    db.execute("BEGIN IMMEDIATE" if key == "reassign" else "BEGIN")
                desk = customer_desk.Desk(db, COMPANY, self.principal, self.owner, self.role, self.server.db_path)
                if directory:
                    if key == "reassign":
                        result = desk.reassign(query)
                        db.commit()
                        return self.reply(200, encoded(result).encode())
                    result = customer_desk.directory_page(desk, query)
                    db.rollback()
                    body = encoded(result).encode()
                    headers = {"Cache-Control": "private, no-store", "Vary": "Accept-Encoding, Cookie"}
                    if mesh_encoding(",".join(self.headers.get_all("Accept-Encoding", []))) == "gzip":
                        body = gzip.compress(body, compresslevel=4)
                        headers["Content-Encoding"] = "gzip"
                    return self.reply(200, body, extra=headers)
                parts = key.split("/")
                if len(parts) > 1 and parts[1] == "contract-templates":
                    return self.serve_customer_templates(desk, parts, origin)
                if self.command == "GET":
                    if key == "quote-orders":
                        with db:
                            db.execute("BEGIN")
                            orders = quote_order_reuse.search(desk, parse_qs(route.query))
                        return self.reply(200, encoded(orders).encode())
                    result = (customer_recycle.listing(desk) if key == "recycle" else
                              customer_quote_receipt(desk, parts[1]) if len(parts) == 2 and parts[0] == "quote" else
                              quote_customers.suggestions(desk) if key == "quote" else
                              desk.options() if key == "options" else desk.view(desk.row(key), True)
                              if key else desk.directory())
                    if key == "options":
                        result["hiddenSources"] = customer_recycle.hidden_sources(desk)
                else:
                    need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "customers", "请求来源无效。", 403)
                    length = int(self.headers.get("Content-Length", 0))
                    if key == "preflight" and self.command == "POST":
                        need(desk.admin, "仅管理员可以预检客户文件。", 403)
                        need(0 < length <= customer_preflight.MAX_BYTES, "请选择不超过 5 MB 的客户文件。", 413)
                        db.execute("PRAGMA query_only=ON")
                        db.execute("BEGIN")
                        result = customer_preflight.inspect(db, COMPANY, self.rfile.read(length),
                                                            customer_preflight.staff_names(self, COMPANY))
                        return self.reply(200, encoded(result).encode())
                    action = self.command == "POST" and key.endswith("/action")
                    updating = self.command == "PUT" and bool(key)
                    recycling = self.command == "POST" and key == "recycle"
                    syncing = self.command == "POST" and key in ("quote", "quote-copy")
                    need(syncing or recycling or updating or action or (self.command == "POST" and not key), "客户接口不存在。", 404)
                    need(0 < length <= 512 * 1024, "客户资料过大。", 413)
                    data = json.loads(self.rfile.read(length))
                    need(isinstance(data, dict) and (not updating or key == data.get("id")), "客户标识无效。", 400)
                    db.execute("BEGIN IMMEDIATE")
                    if syncing and key == "quote-copy":
                        result = copy_approved_quote(desk, data)
                    elif syncing:
                        result = save_customer_quote(desk, data)
                    elif recycling:
                        result = customer_recycle.apply(desk, data)
                    else:
                        result = desk.change(uid(key[:-7]), data) if action else desk.save(key, data)
                    db.commit()
            elif path == BASE + "/materials" and self.command == "GET":
                need(self.role in {"sales", "admin"}, "当前岗位无权进入报价选型。", 403)
                result = price_library.material_options(db, COMPANY)
            elif path == BASE + "/coating-specifications" and self.command == "GET":
                need(self.role in {"sales", "admin"}, "当前岗位无权进入报价选型。", 403)
                result = price_library.coating_specifications(db, COMPANY)
            elif path == BASE + "/inbox" and self.command == "GET":
                team = self.principal.team if self.principal and self.role == "costing" else None
                owner = self.owner if self.principal and self.role == "sales" else None
                result = [
                    json.loads(row[0])
                    for row in db.execute(
                        """SELECT c.snapshot FROM costing_receipts c JOIN quotes q ON q.id=c.quote_id
                           WHERE q.company=? AND (? IS NULL OR q.owner=?)
                             AND (? IS NULL OR EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=?))
                           ORDER BY received DESC,c.revision DESC,c.seq DESC""",
                        (COMPANY, owner, owner, team, team),
                    )
                ]
            elif path.startswith(BASE + "/files/") and self.command == "GET":
                ident = uid(path.rsplit("/", 1)[1])
                row = self.selection_file(db, ident)
                if not row and self.role in {"sales", "admin"}:
                    row = db.execute(
                        """SELECT meta,content FROM draft_drawings WHERE id=? AND company=? AND owner=?
                           AND NOT EXISTS(SELECT 1 FROM quote_ledger_states s
                                          WHERE s.quote_id=draft_drawings.quote_id AND s.state='trash')""",
                        (ident, COMPANY, self.owner),
                    ).fetchone()
                need(row, "原件不存在或不可读取。", 404)
                return self.reply_file(json.loads(row["meta"])["name"], row["content"])
            else:
                need(self.role in {"sales", "admin"}, "核算收件端只读。", 403)
                prefix = BASE + "/quotes"
                need(path == prefix or path.startswith(prefix + "/"), "接口不存在。", 404)
                rest = path[len(prefix) :].strip("/").split("/") if path != prefix else []
                draft_drawings = len(rest) == 2 and rest[1] == "drawings"
                draft_history = len(rest) == 3 and rest[1:] == ["drawings", "history"]
                replace_staged = len(rest) == 3 and rest[1:] == ["drawings", "replace"]
                deletion = len(rest) == 2 and rest[1] == "deletion"
                previous_review_sheet = len(rest) == 2 and rest[1] == "previous-review-sheet"
                if self.command == "GET":
                    need(draft_drawings or draft_history or deletion or previous_review_sheet or len(rest) <= 1, "地址无效。", 404)
                    if previous_review_sheet:
                        return self.reply(200, encoded(previous_review_quote_sheet(db, uid(rest[0]))).encode())
                    if not rest and parse_qs(route.query).get("review") == ["status"]:
                        result = {"reviews": own_quote_review_states(db)}
                        if parse_qs(route.query).get("engineering") == ["1"]:
                            result.update(ownerId=self.owner, engineeringChanges=own_engineering_review_states(db, self.office_team))
                        return self.reply(200, encoded(result).encode())
                    if deletion:
                        return self.reply(200, encoded(draft_deletion(db, uid(rest[0]))).encode())
                    if rest == ["deleted-drafts"]:
                        keys = [row["id"] for row in db.execute(
                            "SELECT id FROM deleted_quote_drafts WHERE company=? AND owner=?", (COMPANY, self.owner)
                        )]
                        return self.reply(200, encoded(keys).encode())
                    if draft_drawings or draft_history:
                        return self.reply(200, encoded(list_draft_drawings(db, uid(rest[0]), historical=draft_history)).encode())
                    quote_id = uid(rest[0]) if rest else None
                    applying = db.execute(
                        """SELECT t.id FROM engineering_configuration_changes c
                           JOIN engineering_tasks t ON t.id=c.task_id JOIN quotes q ON q.id=t.quote_id
                           WHERE c.state='applying' AND c.company=? AND t.company=? AND q.company=? AND q.owner=?
                             AND (? IS NULL OR q.id=?)""",
                        (COMPANY, COMPANY, COMPANY, self.owner, quote_id, quote_id),
                    ).fetchall()
                    for row in applying:
                        task = engineering.find(db, COMPANY, row["id"], owner=self.owner, team=self.office_team)
                        engineering_changes.refresh(db, task, getattr(self.server, "cad_exchange", None), standard_parts,
                                                    cad_root=getattr(self.server, "cad_drawing_root", None))
                    family_cache = {}
                    result = (
                        documents(db, quote_id)
                        if rest
                        else [
                            documents(db, row[0], family_cache=family_cache)
                            for row in db.execute(
                                """SELECT id FROM quotes WHERE company=? AND owner=?
                                   AND json_extract(header,'$.directFlow.documentId') IS NULL AND NOT EXISTS(
                                   SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=quotes.id AND s.state='trash')
                                   ORDER BY rowid DESC""",
                                (COMPANY, self.owner),
                            )
                        ]
                    )
                    if not self.trial and self.principal and self.role in ("sales", "admin") and not self.principal.temporary:
                        exhibit_office.attach_studio_counts(self.server.db_path, self.owner, [result] if rest else result)
                else:
                    need(
                        origin in self.server.origins
                        and self.headers.get("X-NODO-Request") == "selection",
                        "请求来源无效。",
                        403,
                    )
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= MAX_BODY, "本次原图和表单合计须小于 128 MiB。", 413)
                    body = self.rfile.read(length)
                    if len(rest) >= 2 and rest[1] not in ("direct-start", "direct-finish"):
                        flow_row = db.execute("SELECT json_extract(header,'$.directFlow') FROM quotes WHERE id=? AND company=?",
                                              (rest[0], COMPANY)).fetchone()
                        if flow_row and flow_row[0]:
                            need(rest[1] not in ("quote-generated", "quote-output", "submit-review", "submit", "revision-quote-sheet"),
                                 "直接选型无须生成或送审报价单。", 409)
                            need(not json.loads(flow_row[0]).get("documentId"), "单据已生成，选型不能再修改。", 409)
                    log_state = None
                    line_files = len(rest) == 4 and rest[1] == "lines" and rest[3] == "files"
                    replace_drawing = len(rest) == 5 and rest[1] == "lines" and rest[3:] == ["files", "replace"]
                    importing = len(rest) == 2 and rest[1] == "import-drawing"
                    if self.command == "POST" and (importing or draft_drawings or replace_staged or not rest or line_files or replace_drawing):
                        header, parts = self.multipart(body)
                        db.execute("BEGIN IMMEDIATE")
                        if rest and self.role == "sales":
                            log_state = quote_log_state(db, uid(rest[0]))
                        if importing:
                            result = import_quote_drawing(db, uid(rest[0]), header, parts)
                        elif draft_drawings or replace_staged:
                            replace_id = uid(header.get("replaceId")) if replace_staged else None
                            result = save_draft_drawing(db, uid(rest[0]), header, parts, replace_id=replace_id)
                        elif rest:
                            replace_id = uid(header.get("replaceId")) if replace_drawing else None
                            result = add_originals(db, uid(rest[0]), uid(rest[2]), header, parts, replace_id=replace_id)
                        else:
                            result = register(db, header, parts)
                    else:
                        data = json.loads(body)
                        need(isinstance(data, dict), "请求格式无效。", 400)
                        calculating = len(rest) == 2 and rest[1] == "calculate" and self.command == "POST"
                        if (self.command == "POST" and len(rest) == 4 and rest[1] == "lines"
                                and rest[3] == "exhibit"):
                            need(not self.trial, "请从正式销售工作台管理分享。", 403)
                            qid, lid = uid(rest[0]), uid(rest[2])
                            result = manage_sales_exhibit(db, self.server.db_path, qid, lid, data)
                            return self.reply(200, encoded(result).encode())
                        sales_pricing = len(rest) == 2 and rest[1] == "calculate-sales" and self.command == "POST"
                        remark_preview = len(rest) == 4 and rest[1] == "lines" and rest[3] == "remark-preview" and self.command == "POST"
                        bom_preview = len(rest) == 4 and rest[1] == "lines" and rest[3] == "bom-preview" and self.command == "POST"
                        assembly_preview = (len(rest) == 4 and rest[1] == "lines"
                                            and rest[3] in ("assembly-preview", "assembly-version", "assembly-scene") and self.command == "POST")
                        material_preview = len(rest) == 4 and rest[1] == "lines" and rest[3] == "material-preview" and self.command == "POST"
                        labor_preview = len(rest) == 4 and rest[1] == "lines" and rest[3] == "labor-preview" and self.command == "POST"
                        labor_setting = len(rest) == 4 and rest[1] == "lines" and rest[3] == "labor-setting" and self.command == "PUT"
                        coating_setting = len(rest) == 4 and rest[1] == "lines" and rest[3] == "coating-setting" and self.command == "PUT"
                        cost_check = len(rest) == 2 and rest[1] in ("cost-stamps", "cost-progress") and self.command == "POST"
                        if sales_pricing or remark_preview or bom_preview or assembly_preview or material_preview or labor_preview or cost_check:
                            db.execute("BEGIN")
                        elif not calculating:
                            db.execute("BEGIN IMMEDIATE")
                            if not (labor_setting or coating_setting) and len(rest) >= 2 and self.role == "sales" and rest[1] in {
                                "quote-generated", "revision-quote-sheet", "confirm-calculation", "pricing",
                                "quote-output", "products", "lines", "bid-tracking"
                            }:
                                log_state = quote_log_state(db, uid(rest[0]))
                        if len(rest) == 2 and rest[1] == "direct-start" and self.command == "POST":
                            result = start_direct_selection(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "direct-finish" and self.command == "POST":
                            result = finish_direct_selection(db, uid(rest[0]), data)
                        elif calculating:
                            result = calculate_quote(db, uid(rest[0]), data)
                        elif sales_pricing:
                            # Pricing results already contain the sales totals, without selection fields.
                            return self.reply(200, encoded(calculate_sales_price(db, uid(rest[0]), data)).encode())
                        elif coating_setting:
                            result = save_coating_setting(db, uid(rest[0]), uid(rest[2]), data)
                        elif len(rest) == 2 and rest[1] == "cost-freight-setting" and self.command == "PUT":
                            result = save_cost_freight_setting(db, uid(rest[0]), data)
                        elif material_preview or labor_preview or labor_setting or cost_check:
                            if cost_check and rest[1] == "cost-progress":
                                need(not db.principal or db.principal.role in ("admin", "sales"), "当前岗位不能核对选型成本。", 403)
                                cost_document(db, uid(rest[0]))
                                tickets = data.get("tickets")
                                need(isinstance(tickets, list) and len(tickets) <= 512 and
                                     all(isinstance(t, str) and len(t) == 32 for t in tickets), "请核对任务编号。")
                                return self.reply(200, encoded(sales_measure_cache.progress(tickets)).encode())
                            root = engineering_drawings.legacy_root(getattr(self.server, "cad_exchange", None),
                                                                   getattr(self.server, "cad_drawing_root", None))
                            db.estimate_path = self.server.db_path
                            db.sales_assets = self.catalog_assets
                            if cost_check:
                                return self.reply(200, encoded(cost_stamps(db, uid(rest[0]), data, cad_root=root)).encode())
                            with sales_measure_cache.track(db.estimate_path) as stats:
                                if material_preview:
                                    result = preview_material_cost(db, uid(rest[0]), uid(rest[2]), data, cad_root=root)
                                else:
                                    result = labor_cost(db, uid(rest[0]), uid(rest[2]), data, cad_root=root, save=labor_setting)
                                if result.get("pending") and stats:
                                    result["timing"] = stats
                            if not labor_setting:
                                return self.reply(200, encoded(result).encode())
                        elif bom_preview:
                            return self.reply(200, encoded(preview_bom(db, uid(rest[0]), uid(rest[2]), data)).encode())
                        elif assembly_preview and rest[3] == "assembly-scene":
                            result = preview_sales_scene(db, uid(rest[0]), uid(rest[2]), data, root=self.catalog_assets)
                            if self.principal and not self.trial:
                                result["shareProof"] = exhibit_office.proof(self.owner, uid(rest[0]), uid(rest[2]),
                                                                           data["revision"], result["signature"])
                            return self.reply(200, encoded(result).encode())
                        elif assembly_preview:
                            result = preview_assembly(db, uid(rest[0]), uid(rest[2]), data,
                                                      version_only=rest[3] == "assembly-version", cache_path=self.server.db_path,
                                                      root=self.catalog_assets, covers=getattr(self.server, "price_covers", None))
                            return self.reply(200, encoded(result).encode())
                        elif len(rest) == 2 and rest[1] == "confirm-calculation" and self.command == "POST":
                            result = confirm_sales_calculation(db, uid(rest[0]), data)
                            if self.principal and self.role == "sales":
                                sales_response(result["selection"])
                        elif remark_preview:
                            result = preview_remark(db, uid(rest[0]), uid(rest[2]), data)
                        elif len(rest) == 2 and rest[1] == "submit" and self.command == "POST":
                            result = submit(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "submit-review" and self.command == "POST":
                            result = submit_sales_review(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "resubmit-review" and self.command == "POST":
                            result = resubmit_quote_review(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "revision-quote-sheet" and self.command == "POST":
                            result = generate_revision_quote_sheet(db, uid(rest[0]), data)
                            if "document" in result and self.principal and self.role == "sales":
                                sales_response(result["document"])
                            if not data.get("edits") and not result.get("generationId"):
                                log_state = None
                        elif deletion and self.command == "POST":
                            result = delete_draft(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "clear-draft" and self.command == "POST":
                            result = clear_draft_contents(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "pricing" and self.command == "PUT":
                            result = save_quote_pricing(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "freight" and self.command == "PUT":
                            result = save_quote_freight(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "quote-output" and self.command == "PUT":
                            result = save_quote_output(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "bid-tracking" and self.command == "PUT":
                            result = save_bid_tracking(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "quote-generated" and self.command == "POST":
                            result = mark_quote_generated(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "products" and self.command == "POST":
                            result = change_product(db, uid(rest[0]), data)
                        elif len(rest) == 2 and rest[1] == "lines" and self.command == "POST":
                            result = append_product(db, uid(rest[0]), data)
                        elif len(rest) == 3 and rest[1] == "lines" and self.command == "PUT":
                            result = save_line(db, uid(rest[0]), uid(rest[2]), data)
                        else:
                            raise Problem(404, "接口不存在。")
                    if log_state is not None:
                        record_quote_change(db, uid(rest[0]), log_state, rest[-1] if line_files or replace_drawing else rest[1])
                    db.commit()
            if self.principal and self.role == "sales" and not customer_api:
                sales_response(result)
            self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def selection_file(self, db, ident):
        base = """SELECT f.meta,f.content FROM files f JOIN quotes q ON q.id=f.quote_id
                  WHERE f.id=? AND q.company=? AND NOT EXISTS(
                    SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=q.id AND s.state='trash')"""
        params = (ident, COMPANY)
        # Match the administrator's quote visibility, without requiring a costing receipt.
        if self.principal and self.role == "admin":
            return db.execute(base, params).fetchone()
        if self.principal and self.role == "sales":
            # Sales can follow a shared original PDF link. Keep historical revisions and
            # other attachments private, and do not change quote, edit or customer access.
            return db.execute(
                base + """ AND (q.owner=? OR (
                    json_extract(f.meta,'$.supersededBy') IS NULL
                    AND lower(json_extract(f.meta,'$.name')) LIKE '%.pdf'
                    AND workspace_pdf(f.content)=1))""",
                (*params, self.owner),
            ).fetchone()
        if self.principal:
            if self.role != "costing":
                return None
            return db.execute(
                base + """ AND EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=?)
                   AND EXISTS(SELECT 1 FROM costing_receipts c, json_each(c.snapshot, '$.line.files') AS file
                   WHERE c.quote_id=f.quote_id AND c.line_id=f.line_id AND json_extract(file.value, '$.id')=f.id)""",
                (*params, self.principal.team),
            ).fetchone()
        return db.execute(
            base + """ AND (q.owner=? OR EXISTS(SELECT 1 FROM costing c
               WHERE c.quote_id=f.quote_id AND c.line_id=f.line_id))""",
            (*params, OWNER if self.role in {"sales", "admin"} else ""),
        ).fetchone()

    def dispatch(self):
        host = self.server
        self.trial = None
        self.trial_status = 500
        try:
            self.run()
        except Problem as e:
            if self.office_origin and self.command == "POST":
                auth_page = {"/login": "login", "/account/password": "password"}.get(urlsplit(self.path).path)
                if auth_page:
                    return self.sign_in_page(auth_page, e.message, e.status)
            self.reply(e.status, encoded({"error": e.message}).encode())
        except (ValueError, TypeError, KeyError, AttributeError):
            self.reply(400, encoded({"error": "数据格式无效，请重新核对。"}).encode())
        except (sqlite3.Error, OSError) as e:
            if isinstance(e, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
                return
            self.reply(503, encoded({"error": "工作区暂时无法读写，请重试。"}).encode())

        finally:
            if self.trial:
                # All business transactions have closed. Never contend with our own write
                # transaction or report failure for a mutation that has already committed.
                try:
                    trial_workspace.log(self, self.trial_status)
                except sqlite3.Error:
                    import logging
                    logging.exception("Trial activity log unavailable")
                self.server = host

    do_OPTIONS = do_GET = do_HEAD = do_POST = do_PUT = dispatch


def start_quote_changes(service):
    service.quote_changes = engineering_changes.coordinator(
        service.db_path, COMPANY, service.cad_exchange, getattr(service, "cad_drawing_root", None),
        connect, standard_parts)
    service.quote_changes()


def start_workspace_jobs(service):
    service.order_models = engineering_orders.coordinator(
        service.db_path, service.cad_exchange, service.cad_drawing_root, connect)
    service.order_models()
    start_quote_changes(service)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=53252)
    parser.add_argument(
        "--database",
        type=Path,
        default=Path(os.getenv("LOCALAPPDATA", Path.home()))
        / "brand-nodo"
        / "selection"
        / "workbench.sqlite3",
    )
    parser.add_argument("--role", choices=("sales", "costing", "engineering", "admin"), default="sales")
    parser.add_argument("--engineering-user", choices=tuple(engineering.MEMBERS), default="zhou",
                        help="本机技术岗预览身份，只用于售前接单验收")
    parser.add_argument("--allow-origin", action="append", default=[])
    parser.add_argument("--office-origin", help="办公网代理对浏览器提供的唯一来源，启用个人账号")
    parser.add_argument("--office-staff-network", help="人员管理专用的办公网 IPv4 网段，须由本机可信代理转发")
    parser.add_argument("--office-admin-setup-ip", help="允许管理员使用初始密码并完成改密的办公网 IPv4 地址")
    parser.add_argument("--preview-account-switch", action="store_true", help="在环回预览中启用账号切换")
    parser.add_argument("--preview-direct-accounts", nargs="+", default=[], metavar="工号",
                        help="仅允许指定的本机预览账号互相直接切换")
    parser.add_argument("--price-catalog", type=Path, help="导入当前公司已授权的本机价格目录")
    parser.add_argument("--price-assets", type=Path, help="旧模型 catalog 目录，含 meshes 和 thumbnails")
    parser.add_argument("--price-viewer", type=Path, help="已授权的旧版 viewport.min.js")
    parser.add_argument("--cad-exchange", type=Path, help="本机已授权的旧版 CAD 任务交换目录")
    parser.add_argument("--cad-drawing-root", type=Path, help="旧版 NODO 出图资源所在的本机项目目录")
    parser.add_argument("--price-covers", type=Path, help="可选的高清封面目录，含 thumbnails")
    parser.add_argument("--approved-quotes", type=Path, help="由工作区运维提供，关联原报价的已批准版本清单")
    parser.add_argument("--sales-orders", type=Path, help="导入来源系统已生成的销售订单清单")
    parser.add_argument("--contract-documents", type=Path, help="导入待核对的合同资料清单")
    args = parser.parse_args()
    if args.preview_account_switch and args.office_origin != f"http://127.0.0.1:{args.port}":
        parser.error("账号切换需要本机环回预览来源。")
    if args.preview_direct_accounts and not args.preview_account_switch:
        parser.error("直接切换需要同时启用 --preview-account-switch。")
    if not all(accounts.LOGIN_NAME.fullmatch(number) for number in args.preview_direct_accounts):
        parser.error("本机切换名单中的工号格式无效。")
    if args.office_origin:
        origin = urlsplit(args.office_origin)
        if (origin.scheme not in {"http", "https"} or not origin.hostname or origin.username is not None
                or origin.path or origin.query or origin.fragment):
            parser.error("--office-origin 需要完整来源地址，省略尾部斜杠。")
        if args.allow_origin or args.approved_quotes:
            parser.error("办公账号模式使用唯一来源。请用 account_admin.py 导入已批准版本。")
    network = None
    if args.office_staff_network is not None or args.office_admin_setup_ip is not None:
        if not (args.office_origin and args.office_staff_network and args.office_admin_setup_ip) or args.preview_account_switch:
            parser.error("办公网人员管理需要同时指定办公入口、私有网段和改密地址，不能启用预览切换。")
        try:
            network = staff_directory.OfficeNetwork(args.office_origin, args.office_staff_network,
                                                    args.office_admin_setup_ip)
        except ValueError:
            parser.error("请检查办公网段、入口及管理员首次改密地址。")
    init(args.database)
    if not args.office_origin:
        with closing(connect(args.database)) as db:
            if db.execute("SELECT 1 FROM office_accounts LIMIT 1").fetchone():
                parser.error("含办公账号的数据库须以 --office-origin 启动。")
    if args.approved_quotes:
        db = connect(args.database)
        try:
            with db:
                db.execute("BEGIN IMMEDIATE")
                quote_flow.import_approved_versions(
                    db, COMPANY, OWNER, json.loads(args.approved_quotes.read_text(encoding="utf-8-sig"))
                )
        finally:
            db.close()
    for path, importer in ((args.sales_orders, quote_flow.import_sales_orders),
                           (args.contract_documents, contracts.import_documents)):
        if path:
            manifest = json.loads(path.read_text(encoding="utf-8-sig"))
            db = connect(args.database)
            try:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    importer(db, COMPANY, manifest)
            finally:
                db.close()
    if args.price_catalog:
        db = connect(args.database)
        try:
            price_library.import_snapshot(db, COMPANY, args.price_catalog)
        finally:
            db.close()
    service = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    service.role = args.role
    service.engineering_user = args.engineering_user
    service.db_path = args.database
    service.office_origin = args.office_origin
    service.office_network = network
    service.preview_account_switch = args.preview_account_switch
    service.preview_direct_accounts = frozenset(number.lower() for number in args.preview_direct_accounts)
    service.origins = ({args.office_origin} if args.office_origin else
                       {"http://127.0.0.1:" + str(service.server_port), *args.allow_origin})
    if args.office_origin:
        service.login_attempts = accounts.LoginAttempts()
        service.auth_slots = BoundedSemaphore(4)
    service.price_assets = args.price_assets
    service.price_viewer = args.price_viewer
    service.cad_exchange = args.cad_exchange.resolve() if args.cad_exchange else None
    service.cad_drawing_root = args.cad_drawing_root.resolve() if args.cad_drawing_root else None
    service.price_covers = args.price_covers
    start_workspace_jobs(service)
    service.serve_forever()


if __name__ == "__main__":
    main()
