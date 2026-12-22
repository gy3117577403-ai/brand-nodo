"""Approved quotation snapshots, dispatch receipts and customer follow-up."""

import hashlib
import json
import re
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

import contracts
import customers

from quote_remarks import MAX_REMARK_LENGTH
from workspace_common import encoded, need, string, uid

BASE = "/api/quote-flow/versions"
ORDERS = "/api/quote-flow/orders"
ROLES = {"sales", "admin"}
CHANNELS = {"email", "wechat", "wecom", "platform", "other"}
DECISIONS = {"won", "lost"}
OUTCOMES = {"received", "negotiating", "drawing_change", "price_change", "other"} | DECISIONS
PARTY_FIELDS = dict.fromkeys(("name", "contact", "phone", "fax", "address", "invoiceTitle", "taxId",
                             "bank", "account", "manager"), 200)
DESIGN_FIELDS = {"technicalOwner": 100, "needsDrawing": "boolean", "drawingDue": "date",
                 "drawingNotes": 3000, "assignedAt": "time", "drawingStatus": 100}
NOTICE_FIELDS = {"noticeDate": "time", "noticeStatus": 100, "notes": 3000, "drawings": "files"}
ORDER_DETAIL_SECTIONS = {
    "buyer": PARTY_FIELDS, "supplier": PARTY_FIELDS,
    "contract": {"customerReference": 100, "registrant": 100, "registeredOn": "date",
                 "signedOn": "date", "place": 200, "summary": 3000, "urgency": 100,
                 "amountCents": "money", "amountInWords": 200, "taxBasis": 100, "payment": 1000, "deliveryTerms": 3000,
                 "freightTerms": 3000, "qualityTerms": 3000, "packaging": 3000,
                 "breachTerms": 3000, "disputeTerms": 3000, "notes": 3000},
    "proofreading": {"result": 1000, "submittedAt": "time"},
    "technicalProcessing": {"status": 100, "startedAt": "time", "completedAt": "time"},
    "handoff": {**DESIGN_FIELDS, **NOTICE_FIELDS, "contractFiles": "files", "successor": 100,
                "purchaseMaterials": 3000, "purchaseStatus": 100, "financeStatus": 100},
    "layout": {"required": "boolean", "assignee": 100, "status": 100, "completedBy": 100,
               "completedAt": "time", "attachments": "files"},
    "procurement": {"nonStandardCoating": "boolean", "advancePurchaseRequired": "boolean",
                    "powderReceived": "boolean", "stockConfirmed": "boolean", "noPurchaseReason": 3000},
    "finance": {"registration": 1000},
    "review": {"approved": "boolean"},
}
ORDER_RECORD_FIELDS = {"createdBy": 100, "createdAt": "time", "submittedBy": 100, "submittedAt": "time",
                       "updated": "time", "flowState": 100, "currentOwner": 100}
ORDER_TABLE = """
CREATE TABLE IF NOT EXISTS quote_sales_orders(
    company TEXT NOT NULL, id TEXT NOT NULL, version_id TEXT REFERENCES quote_dispatches(version_id),
    confirmed_at TEXT NOT NULL, snapshot TEXT NOT NULL, direct_contract TEXT,
    direct_owner TEXT, direct_team TEXT, direct_customer TEXT,
    PRIMARY KEY(company,id), UNIQUE(company,direct_contract),
    FOREIGN KEY(company,direct_contract) REFERENCES contract_documents(company,id),
    CHECK ((version_id IS NOT NULL AND direct_contract IS NULL) OR
           (version_id IS NULL AND direct_contract IS NOT NULL AND direct_owner IS NOT NULL AND direct_team IS NOT NULL))
);
"""
ORDER_VERSION_INDEX = "CREATE INDEX IF NOT EXISTS quote_sales_orders_by_version ON quote_sales_orders(version_id)"
ORDER_JOINS = """FROM quote_sales_orders o
    LEFT JOIN quote_versions v ON v.id=o.version_id AND v.company=o.company
    LEFT JOIN quotes q ON q.id=v.quote_id AND q.company=o.company
    LEFT JOIN office_quote_teams g ON g.quote_id=q.id"""
ORDER_OWNER = "coalesce(q.owner,o.direct_owner)"
ORDER_TEAM = "coalesce(g.team,o.direct_team)"
ORDER_HEADER = "coalesce(q.header,json_object('customerId',o.direct_customer))"

SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_versions(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, quote_id TEXT NOT NULL REFERENCES quotes(id),
    number INTEGER NOT NULL, snapshot TEXT NOT NULL, approved_at TEXT NOT NULL,
    approved_by TEXT NOT NULL, approval_ref TEXT NOT NULL, UNIQUE(company,quote_id,number)
);
CREATE TABLE IF NOT EXISTS quote_dispatches(
    version_id TEXT PRIMARY KEY REFERENCES quote_versions(id), company TEXT NOT NULL,
    occurred_at TEXT NOT NULL, channel TEXT NOT NULL, recipient TEXT NOT NULL,
    owner TEXT NOT NULL, recorded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_followups(
    version_id TEXT NOT NULL REFERENCES quote_dispatches(version_id), company TEXT NOT NULL,
    id TEXT NOT NULL, line_id TEXT, outcome TEXT NOT NULL, note TEXT NOT NULL,
    next_at TEXT, owner TEXT NOT NULL, recorded_at TEXT NOT NULL, PRIMARY KEY(version_id,id)
);
CREATE INDEX IF NOT EXISTS quote_followups_by_version ON quote_followups(version_id);
CREATE TABLE IF NOT EXISTS quote_order_sources(company TEXT PRIMARY KEY);
""" + ORDER_TABLE + ORDER_VERSION_INDEX + ";"


def ensure_order_sources(db):
    if "direct_contract" in {row[1] for row in db.execute("PRAGMA table_info(quote_sales_orders)")}:
        return
    db.execute("PRAGMA foreign_keys=OFF")
    try:
        with db:
            db.execute("BEGIN IMMEDIATE")
            if "direct_contract" in {row[1] for row in db.execute("PRAGMA table_info(quote_sales_orders)")}:
                return
            db.execute(ORDER_TABLE.replace("quote_sales_orders(", "quote_sales_orders_migrating(", 1))
            db.execute("""INSERT INTO quote_sales_orders_migrating(company,id,version_id,confirmed_at,snapshot)
                          SELECT company,id,version_id,confirmed_at,snapshot FROM quote_sales_orders""")
            db.execute("DROP TABLE quote_sales_orders")
            db.execute("ALTER TABLE quote_sales_orders_migrating RENAME TO quote_sales_orders")
            db.execute(ORDER_VERSION_INDEX)
            for table in ("quote_sales_orders", "order_work", "order_files"):
                need(not db.execute(f"PRAGMA foreign_key_check({table})").fetchone(), "订单来源迁移校验失败。")
    finally:
        db.execute("PRAGMA foreign_keys=ON")


def require_role(role):
    need(role in ROLES, "当前岗位无权办理或查看报价跟进。", 403)


def required_text(value, limit, label):
    value = string(value, limit)
    need(value, "请填写" + label + "。")
    return value


def is_demo_quote(header):
    return header.get("isExample") is True or header.get("source") in ("本地演示", "本地退回示例")


def iso_time(value, label):
    need(isinstance(value, str) and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})", value
    ), "请填写有效的" + label + "。")
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc).isoformat(timespec="milliseconds")
    except (ValueError, OverflowError):
        need(False, "请填写有效的" + label + "。")


def current_time():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def cabinet_quantity(fields):
    """Count classified cabinet lines with recorded quantities."""
    if not fields or any(field.get("kind") not in {"cabinet", "sheet", "other", "accessory"} for field in fields):
        return None
    total = Decimal(0)
    for field in fields:
        if field["kind"] != "cabinet":
            continue
        try:
            quantity = Decimal(str(field.get("quantity")))
        except InvalidOperation:
            return None
        if not quantity.is_finite() or quantity <= 0:
            return None
        total += quantity
    return float(total)


def checked_freight_cents(value):
    need(type(value) is int and 0 <= value <= 100_000_000_000, "运费须为有效的非负金额。")
    return value


def checked_product_freight(value, line_ids):
    need(isinstance(value, dict) and set(value).issubset(line_ids), "运费对应的产品已变化，请刷新。", 409)
    return {key: cents for key, amount in value.items() if (cents := checked_freight_cents(amount))}


def checked_product_discounts(value, line_ids):
    need(isinstance(value, dict) and set(value).issubset(line_ids), "折扣对应的产品已变化，请刷新。", 409)
    need(all(type(factor) in (int, float) and 0 <= factor <= 1 for factor in value.values()),
         "产品折扣系数须在 0 到 1 之间。")
    return value


def draft_freight_total(settings):
    return settings.get("freightCents", 0) + sum(settings.get("productFreightCents", {}).values())


def review_total(lines, freight_cents=0):
    total = freight_cents
    for line in lines:
        price = line.get("unitPriceCents")
        qty = line["fields"]["quantity"]
        if price is None or not re.fullmatch(r"\d{1,9}(?:\.\d{1,6})?", qty) or Decimal(qty) <= 0:
            return None
        total += int((Decimal(qty) * price).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    return total if total <= 9_007_199_254_740_991 else None


def approved_review(db, quote_id, number, approved_at):
    return db.execute(
        """SELECT submitted_at,submitted_snapshot FROM quote_review_rounds
           WHERE quote_id=? AND version=? AND submitted_at<=? AND submitted_snapshot IS NOT NULL
           ORDER BY round DESC LIMIT 1""",
        (quote_id, f"V{number}", approved_at),
    ).fetchone()


def approved_line_notes(db, quote_id, number, approved_at, prior):
    if prior:
        return {line["lineId"]: line["note"] for line in json.loads(prior["snapshot"])["lines"] if "note" in line}
    review = approved_review(db, quote_id, number, approved_at)
    if not review:
        return {}
    return {line["key"]: line["fields"]["quoteRemark"]
            for line in json.loads(review["submitted_snapshot"])["lines"] if "quoteRemark" in line["fields"]}


def snapshot_line(db, quote_id, line, notes):
    need(isinstance(line, dict), "报价明细格式无效。")
    line_id = uid(line.get("lineId"))
    need(db.execute("SELECT 1 FROM lines WHERE quote_id=? AND id=?", (quote_id, line_id)).fetchone(),
         "批准版明细与原报价不匹配。")
    raw_quantity = line.get("quantity")
    need(type(raw_quantity) in {int, float, str} and re.fullmatch(r"\d{1,9}(?:\.\d{1,6})?", str(raw_quantity)),
         "批准版明细数量无效。")
    quantity = Decimal(str(raw_quantity))
    price = line.get("unitPriceCents")
    need(quantity > 0 and type(price) is int and 0 <= price <= 100_000_000_000, "批准版明细数量或单价无效。")
    amount = int((quantity * price).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    need(amount <= 9_007_199_254_740_991, "批准版明细金额超出范围。")
    file_id = uid(line["fileId"]) if line.get("fileId") else None
    if file_id:
        original = db.execute(
            "SELECT meta FROM files WHERE id=? AND quote_id=? AND line_id=?", (file_id, quote_id, line_id)
        ).fetchone()
        need(original, "批准版图纸与原报价明细不匹配。")
        drawing = json.loads(original["meta"])["name"]
    else:
        drawing = string(line.get("drawing"), 250)
    display = line.get("quote_display", {})
    need(isinstance(display, dict), "批准版报价展示信息无效。")
    note = display.get("remark", line.get("note", line.get("final_remark", notes.get(line_id))))
    return {
        "lineId": line_id, "name": required_text(line.get("name"), 200, "明细名称"),
        "specification": string(line.get("specification"), 350),
        "quantity": float(quantity), "unit": required_text(line.get("unit"), 24, "计量单位"),
        "unitPriceCents": price, "amountCents": amount, "drawing": drawing,
        "revision": string(line.get("revision"), 80), "fileId": file_id,
        **({"productKind": "accessory"} if line.get("productKind") == "accessory" else {}),
        **({"note": string(note, MAX_REMARK_LENGTH)} if note is not None else {}),
    }


def import_approved_versions(db, company, owner, data):
    """Accept a manifest provided by the workspace operator, outside sales HTTP."""
    need(isinstance(data, dict) and data.get("schemaVersion") == 1 and isinstance(data.get("versions"), list),
         "批准报价清单格式无效。")
    for entry in data["versions"]:
        need(isinstance(entry, dict), "批准版格式无效。")
        quote_id = uid(entry.get("quoteId"))
        quote = db.execute("SELECT code FROM quotes WHERE id=? AND company=? AND owner=?",
                           (quote_id, company, owner)).fetchone()
        need(quote, "批准版对应的原报价不存在或不在当前工作区。", 404)
        number = entry.get("number")
        need(type(number) is int and 0 < number < 1_000_000, "报价版本号无效。")
        approval = entry.get("approval")
        need(isinstance(approval, dict), "请提供批准依据。")
        approved_at = iso_time(approval.get("at"), "批准时间")
        need(approved_at <= current_time(), "批准时间晚于当前时间。")
        approver = required_text(approval.get("by"), 100, "批准人")
        approval_ref = required_text(approval.get("reference"), 200, "批准记录编号")
        source_lines = entry.get("lines")
        need(isinstance(source_lines, list) and 0 < len(source_lines) <= 200, "请提供已批准的报价明细。")
        prior = db.execute(
            "SELECT snapshot,approved_at,approved_by,approval_ref FROM quote_versions WHERE company=? AND quote_id=? AND number=?",
            (company, quote_id, number),
        ).fetchone()
        notes = approved_line_notes(db, quote_id, number, approved_at, prior)
        lines = [snapshot_line(db, quote_id, line, notes) for line in source_lines]
        if prior:
            # Older snapshots omitted deliberately empty remarks. Preserve their
            # original representation when the same approval manifest is replayed.
            for line in lines:
                if line["lineId"] not in notes and line.get("note") == "":
                    line.pop("note")
        need(len({line["lineId"] for line in lines}) == len(lines), "批准版明细重复。")
        freight = checked_freight_cents(entry.get("freightCents", 0))
        line_ids = {line["lineId"] for line in lines}
        product_freight = checked_product_freight(entry.get("productFreightCents", {}), line_ids)
        product_discounts = checked_product_discounts(entry.get("productDiscountFactors", {}), line_ids)
        need(sum(product_freight.values()) <= freight, "产品运费大于已批准的运费合计。")
        factor = entry.get("discountFactor")
        need(factor is None or type(factor) in (int, float) and 0 <= factor <= 1, "整单折扣系数无效。")
        amount = sum(line["amountCents"] for line in lines) + freight
        need(amount <= 9_007_199_254_740_991, "批准版金额超出范围。")
        snapshot = encoded({
            "customer": required_text(entry.get("customer"), 200, "批准版客户"),
            "subject": required_text(entry.get("subject"), 200, "报价主题"),
            "material": string(entry.get("material"), 200), "process": string(entry.get("process"), 200),
            "validUntil": iso_time(entry["validUntil"], "报价截止时间") if entry.get("validUntil") else None,
            "lines": lines, "amountCents": amount,
            **({"freightCents": freight} if freight else {}),
            **({"productFreightCents": product_freight} if product_freight else {}),
            **({"productDiscountFactors": product_discounts} if product_discounts else {}),
            **({"discountFactor": factor} if factor is not None else {}),
        })
        values = (snapshot, approved_at, approver, approval_ref)
        if prior:
            need(tuple(prior) == values, "已批准版本不能覆盖，请提供新的版本号。", 409)
        else:
            db.execute(
                "INSERT INTO quote_versions VALUES(?,?,?,?,?,?,?,?)",
                (str(uuid.uuid4()), company, quote_id, number, *values),
            )


def version_rows(db, company, owner, version_id=None):
    sql = """
        SELECT v.*,q.code,q.owner,q.header FROM quote_versions v JOIN quotes q ON q.id=v.quote_id
        WHERE v.company=? AND q.company=v.company AND (? IS NULL OR q.owner=?)
    """
    if version_id is not None:
        row = db.execute(sql + " AND v.id=?", (company, owner, owner, uid(version_id))).fetchone()
        need(row, "找不到此工作区的报价版本。", 404)
        return row
    return db.execute(sql + " ORDER BY v.number DESC,v.approved_at DESC,v.id", (company, owner, owner))


def dispatch_row(db, row):
    return db.execute(
        "SELECT * FROM quote_dispatches WHERE version_id=? AND company=?", (row["id"], row["company"])
    ).fetchone()


def followup_view(row):
    return {
        "id": row["id"], "lineId": row["line_id"], "outcome": row["outcome"], "note": row["note"],
        "nextAt": row["next_at"], "ownerId": row["owner"], "recordedAt": row["recorded_at"],
    }


def legacy_ae_quote(fields):
    series = {
        re.sub(r"_(?:SINGLE|DOUBLE)$", "", string(item.get("series") or item.get("model"), 100).upper())
        for item in fields
    }
    return bool(series & {"JA", "JE"}) and "AE" not in series


def version_view(db, row, detail=False):
    snapshot = json.loads(row["snapshot"])
    header = json.loads(row["header"])
    sent = dispatch_row(db, row)
    followups = [
        followup_view(item) for item in db.execute(
            """SELECT * FROM quote_followups WHERE version_id=? AND company=? ORDER BY rowid DESC"""
            + ("" if detail else " LIMIT 1"), (row["id"], row["company"])
        )
    ]
    first = snapshot["lines"][0]
    decision = db.execute(
        """SELECT f.outcome, f.note FROM quote_followups f JOIN quote_versions v ON v.id=f.version_id
           WHERE v.company=? AND f.company=v.company AND v.quote_id=? AND f.line_id IS NULL
             AND f.outcome IN ('won','lost') ORDER BY f.recorded_at DESC,f.rowid DESC LIMIT 1""",
        (row["company"], row["quote_id"]),
    ).fetchone()
    first_feedback = db.execute(
        """SELECT MIN(f.recorded_at) FROM quote_followups f JOIN quote_versions v ON v.id=f.version_id
           WHERE v.company=? AND f.company=v.company AND v.quote_id=?""",
        (row["company"], row["quote_id"]),
    ).fetchone()[0]
    version_decision = latest_version_decision(db, row)
    sales_order = db.execute(
        """SELECT o.id FROM quote_sales_orders o JOIN quote_versions v
           ON v.id=o.version_id AND v.company=o.company WHERE o.company=? AND v.quote_id=?
           AND NOT coalesce(json_extract(o.snapshot,'$.cancelled'),0)
           ORDER BY (v.id=?) DESC,o.confirmed_at DESC,o.id LIMIT 1""",
        (row["company"], row["quote_id"], row["id"]),
    ).fetchone()
    contract = generated_contract(db, row)
    review = approved_review(db, row["quote_id"], row["number"], row["approved_at"])
    selection = snapshot.get("selection")
    if not selection and review:
        selection = json.loads(review["submitted_snapshot"])["lines"]
    kinds = {line["key"]: line["fields"].get("kind") for line in selection or []}
    if selection:
        configurations = [line["fields"] for line in selection]
    else:
        configurations = [json.loads(item["fields"]) for item in db.execute(
            "SELECT fields FROM lines WHERE quote_id=?", (row["quote_id"],)
        )]
    legacy_ae = legacy_ae_quote(configurations)
    cabinet_count = cabinet_quantity([
        {"kind": kinds.get(line["lineId"]), "quantity": line["quantity"]} for line in snapshot["lines"]
    ])
    alias = customers.report_profile(db, row["company"], header.get("customerId"))["alias"]
    summary = {
        "id": row["id"], "quoteId": row["quote_id"], "code": row["code"], "number": row["number"],
        **({"salesOrderId": sales_order["id"]} if sales_order else {}),
        "version": "V" + str(row["number"]), "owner": header.get("owner") or row["owner"], "ownerId": row["owner"],
        **({"legacyAEQuote": True} if legacy_ae else {}),
        "customer": snapshot["customer"], "subject": snapshot["subject"], "createdAt": header.get("createdAt"),
        "customerAlias": alias, "cabinetQuantity": cabinet_count,
        **({"customerId": header["customerId"]} if header.get("customerId") else {}),
        "submittedAt": review["submitted_at"] if review else None,
        "material": snapshot["material"], "process": snapshot["process"], "validUntil": snapshot["validUntil"],
        "amountCents": snapshot["amountCents"], "lineCount": len(snapshot["lines"]), "firstLine": first,
        **({"freightCents": snapshot["freightCents"]} if snapshot.get("freightCents") else {}),
        "approvedAt": row["approved_at"], "approvedBy": row["approved_by"], "approvalRef": row["approval_ref"],
        "approvalRequired": not row["approval_ref"].startswith("DIRECT-"),
        "dispatch": None if not sent else {
            "occurredAt": sent["occurred_at"], "channel": sent["channel"], "recipient": sent["recipient"],
            "ownerId": sent["owner"], "recordedAt": sent["recorded_at"],
        },
        "nextFollowup": followups[0] if followups else None,
        "customerOutcome": decision["outcome"] if decision else None,
        "versionOutcome": version_decision["outcome"] if version_decision else None,
        "contractId": contract["id"] if contract else None,
        "customerOutcomeNote": decision["note"] if decision else None,
        "firstFeedbackAt": first_feedback,
    }
    if detail:
        summary.update({
            "lines": snapshot["lines"], "followups": followups,
            **({"productFreightCents": snapshot["productFreightCents"]} if snapshot.get("productFreightCents") else {}),
            **({"productDiscountFactors": snapshot["productDiscountFactors"]} if snapshot.get("productDiscountFactors") else {}),
            **({"discountFactor": snapshot["discountFactor"]} if "discountFactor" in snapshot else {}),
            "quoteOutput": header.get("versionQuoteOutputs", {}).get(row["id"]),
        })
        if "selection" in snapshot:
            summary["selection"] = snapshot["selection"]
    return summary


def versions(db, company, owner):
    return [version_view(db, row) for row in version_rows(db, company, owner)]


def get_version(db, company, owner, version_id):
    return version_view(db, version_rows(db, company, owner, version_id), detail=True)


def sales_orders(db, company, owner=None, *, team=None):
    if not db.execute("SELECT 1 FROM quote_order_sources WHERE company=?", (company,)).fetchone():
        return None
    sql = f"""SELECT o.id,o.snapshot,o.confirmed_at,v.id AS version_id,v.number,q.id AS quote_id,q.code,
                     {ORDER_OWNER} AS owner, json_extract({ORDER_HEADER},'$.customerId') AS customer_id
              {ORDER_JOINS} WHERE o.company=?"""
    params = (company,) if owner is None else (company, owner)
    if owner is not None:
        actor = getattr(db, "principal", None)
        if actor and actor.role == "sales" and actor.id == owner:
            sql += f""" AND ({ORDER_OWNER}=? OR EXISTS(
                SELECT 1 FROM order_work w WHERE w.company=o.company AND w.number=o.id AND {ORDER_TEAM}=?
                AND json_extract(w.document,'$.assignee')=? AND json_extract(o.snapshot,'$.stage')!='closed'))"""
            params += (actor.team, owner)
        else:
            sql += f" AND {ORDER_OWNER}=?"
    if team is not None:
        sql += f" AND {ORDER_TEAM}=?"
        params += (team,)
    result = []
    for row in db.execute(sql + " ORDER BY o.confirmed_at DESC,o.id", params):
        snapshot = json.loads(row["snapshot"])
        if snapshot.pop("cancelled"):
            continue
        result.append({
            **snapshot, "id": row["id"], "owner": row["owner"], "confirmedOn": row["confirmed_at"],
            **({"customerId": row["customer_id"]} if row["customer_id"] else {}),
            "sourceQuote": {"quoteId": row["quote_id"], "code": row["code"], "version": f'V{row["number"]}',
                            "versionId": row["version_id"]} if row["version_id"] else {},
        })
    if getattr(db, "principal", None):
        import order_work
        order_work.enrich(db, company, db.principal, result)
    return result


def order_detail_fields(previous, fields, schema):
    need(isinstance(fields, dict), "订单详情信息格式无效。")
    detail = previous.copy()
    for key, kind in schema.items():
        if key not in fields:
            continue
        value = fields[key]
        target = "amount" if kind == "money" else key
        if value is None or value == "":
            detail.pop(target, None)
            continue
        if kind == "boolean":
            need(type(value) is bool, "订单详情的是非字段须为布尔值。")
        elif kind == "date":
            need(isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value), "订单详情日期无效。")
            try:
                date.fromisoformat(value)
            except ValueError:
                need(False, "订单详情日期无效。")
        elif kind == "time":
            value = iso_time(value, "订单详情时间")
        elif kind == "files":
            need(isinstance(value, list), "订单附件资料须为文件名称列表。")
            value = [required_text(name, 250, "附件名称") for name in value]
        elif kind == "money":
            need(type(value) is int and 0 <= value <= 9_007_199_254_740_991, "合同金额无效。")
            value /= 100
        else:
            value = string(value, kind)
        if value or kind in ("boolean", "money"):
            detail[target] = value
        else:
            detail.pop(target, None)
    return detail


def order_entry_visibility(entry, record):
    visible = entry.get("visibleToTechnical", False)
    need(type(visible) is bool, "技术组可见标记须为布尔值。")
    if visible:
        record["visibleToTechnical"] = True
    return record


def order_activity(entries):
    need(isinstance(entries, list), "订单流转记录须为列表。")
    result = []
    for entry in entries:
        need(isinstance(entry, dict), "订单流转记录格式无效。")
        event = {"label": required_text(entry.get("label"), 100, "流程节点名称")}
        for key, field in (("startedAt", "开始处理时间"), ("completedAt", "完成时间")):
            if entry.get(key) is not None:
                event[key] = iso_time(entry[key], field)
        need("startedAt" in event or "completedAt" in event, "流程记录须提供开始处理时间或完成时间。")
        if "startedAt" in event and "completedAt" in event:
            need(event["startedAt"] <= event["completedAt"], "完成时间不得早于开始处理时间。")
        for key, limit in (("owner", 100), ("action", 40), ("note", 1000)):
            value = string(entry.get(key), limit)
            if value:
                event[key] = value
        result.append(order_entry_visibility(entry, event))
    return result


def order_messages(entries, changes=False):
    need(isinstance(entries, list), "订单日志或评论须为列表。")
    result = []
    for entry in entries:
        need(isinstance(entry, dict), "订单日志或评论格式无效。")
        record = {"at": iso_time(entry.get("at"), "记录时间"), "owner": required_text(entry.get("owner"), 100, "记录人")}
        if changes:
            record["action"] = required_text(entry.get("action"), 40, "操作名称")
            fields = entry.get("changes", [])
            need(isinstance(fields, list), "订单字段变更须为列表。")
            record["changes"] = []
            for field in fields:
                need(isinstance(field, dict), "订单字段变更格式无效。")
                record["changes"].append({"label": required_text(field.get("label"), 100, "字段名称"),
                                          "before": string(field.get("before"), 2000), "after": string(field.get("after"), 2000)})
        else:
            record["text"] = required_text(entry.get("text"), 2000, "评论内容")
        result.append(order_entry_visibility(entry, record))
    return result


def order_rectifications(entries):
    need(isinstance(entries, list), "整改单须为列表。")
    result = []
    ids = set()
    for entry in entries:
        need(isinstance(entry, dict), "整改单格式无效。")
        record = {
            "id": required_text(entry.get("id"), 100, "整改单编号"),
            "issue": required_text(entry.get("issue"), 200, "整改事项"),
            "action": required_text(entry.get("action"), 2000, "整改说明"),
            "issuedAt": iso_time(entry.get("issuedAt"), "整改单下发时间"),
        }
        need(record["id"] not in ids, "同一订单中有重复的整改单编号。")
        ids.add(record["id"])
        for key in ("source", "issuedBy", "department"):
            if entry.get(key) is not None:
                record[key] = string(entry[key], 100)
        result.append(order_entry_visibility(entry, record))
    return result


def issue_rectification(db, company, owner, scope, data):
    order_id = required_text(data.get("orderId"), 100, "订单编号")
    row = db.execute(
        """SELECT o.snapshot,q.id AS quote_id,q.owner,q.header FROM quote_sales_orders o
           JOIN quote_versions v ON v.company=o.company AND v.id=o.version_id
           JOIN quotes q ON q.company=v.company AND q.id=v.quote_id
           WHERE o.company=? AND o.id=?""", (company, order_id),
    ).fetchone()
    need(row and (row["owner"] == owner or scope is None or row["quote_id"] in scope),
         "找不到当前账号可下发整改单的订单。", 404)
    snapshot = json.loads(row["snapshot"])
    need(not snapshot.get("cancelled") and not is_demo_quote(json.loads(row["header"])), "当前订单不可下发整改单。", 409)
    record_id = "RC-" + uid(data.get("requestId")).upper()
    issue = {key: data.get(key) for key in ("issue", "action", "source", "department")}
    need(issue["source"] in ("客户新要求", "部门工作差错"), "请选择整改来源。")
    issue["department"] = required_text(issue["department"], 100, "接收部门")
    issue.update(id=record_id, issuedAt=current_time(), issuedBy=owner,
                 visibleToTechnical=data.get("visibleToTechnical", False))
    record, = order_rectifications([issue])
    issued = snapshot.setdefault("issuedRectifications", [])
    prior = next((item for item in issued if item["id"] == record_id), None)
    if prior:
        need({**record, "issuedAt": prior["issuedAt"]} == prior, "整改单已下发，请刷新订单。", 409)
        return prior
    issued.append(record)
    db.execute("UPDATE quote_sales_orders SET snapshot=? WHERE company=? AND id=?",
               (encoded(snapshot), company, order_id))
    return record


def import_sales_orders(db, company, manifest):
    """Record orders that have already been created in the source system."""
    need(isinstance(manifest, dict) and manifest.get("schemaVersion") == 1
         and isinstance(manifest.get("orders"), list), "实际销售订单清单格式无效。")
    numbers = set()
    versions = set()
    for item in manifest["orders"]:
        need(isinstance(item, dict), "销售订单格式无效。")
        order_id = required_text(item.get("id"), 100, "销售订单编号")
        need(order_id not in numbers, "销售订单编号重复。")
        numbers.add(order_id)
        version_id = uid(item.get("versionId"))
        versions.add(version_id)
        sent = db.execute(
            """SELECT d.occurred_at,v.snapshot,q.header FROM quote_dispatches d
               JOIN quote_versions v ON v.id=d.version_id AND v.company=d.company
               JOIN quotes q ON q.id=v.quote_id AND q.company=v.company
               WHERE v.id=? AND v.company=?""", (version_id, company),
        ).fetchone()
        need(sent, "销售订单须关联已经实际发出的本公司报价版本。")
        need(not is_demo_quote(json.loads(sent["header"])), "销售订单须关联正式报价版本。")
        confirmed = iso_time(item.get("confirmedOn"), "订单确认时间")
        need(sent["occurred_at"] <= confirmed <= current_time(), "订单确认日期须在报价发出后且不晚于当前时间。")
        stage = item.get("stage", "sales")
        need(stage in ("sales", "technical", "production", "quality", "delivery", "closed"), "销售订单阶段无效。")
        amount = item.get("amountCents")
        need(amount is None or (type(amount) is int and 0 <= amount <= 9_007_199_254_740_991), "实际订单金额无效。")
        cancelled = item.get("cancelled", False)
        need(type(cancelled) is bool, "销售订单撤销状态无效。")
        due = item.get("due", "")
        if due:
            need(isinstance(due, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", due), "订单交货日期无效。")
            datetime.strptime(due, "%Y-%m-%d")
        quote = json.loads(sent["snapshot"])
        snapshot = {"name": string(item.get("name"), 200) or quote["subject"], "customer": quote["customer"],
                    "stage": stage, "amount": amount / 100 if amount is not None else None, "due": due,
                    "currentNode": string(item.get("currentNode"), 100), "cancelled": cancelled}
        if "freightCents" in item:
            snapshot["freightCents"] = checked_freight_cents(item["freightCents"])
        for field in ("type", "contractNumber"):
            if field in item:
                snapshot[field] = string(item[field], 100)
        if "lines" in item:
            lines = item["lines"]
            need(isinstance(lines, list) and len(lines) <= 1000, "订货明细格式无效。")
            snapshot["lines"] = [sales_order_line(line) for line in lines]
        previous = db.execute("SELECT version_id,snapshot FROM quote_sales_orders WHERE company=? AND id=?",
                              (company, order_id)).fetchone()
        need(not previous or previous["version_id"] == version_id, "已存在相同订单号，来源报价版本不同。", 409)
        if not previous:
            customers.check_business(db, company, json.loads(sent["header"]))
        old_snapshot = json.loads(previous["snapshot"]) if previous else {}
        if "contractNumber" not in item and old_snapshot.get("contractNumber"):
            snapshot["contractNumber"] = old_snapshot["contractNumber"]
        reserved = contracts.reserved_contract(db, company, order_id)
        if reserved and old_snapshot.get("contractNumber") == reserved:
            need(snapshot.get("contractNumber") == reserved, f"{order_id} 已关联审核通过的合同 {reserved}。", 409)
        saved_details = {key: old_snapshot[key] for key in ORDER_RECORD_FIELDS if key in old_snapshot}
        snapshot.update(order_detail_fields(saved_details, item, ORDER_RECORD_FIELDS))
        for key, fields in ORDER_DETAIL_SECTIONS.items():
            if key in item or key in old_snapshot:
                detail = order_detail_fields(old_snapshot.get(key, {}), item.get(key, {}), fields)
                if detail:
                    snapshot[key] = detail
        for key, convert in (("activity", order_activity), ("changeLog", lambda rows: order_messages(rows, changes=True)),
                             ("comments", order_messages), ("rectifications", order_rectifications)):
            if key in item:
                snapshot[key] = convert(item[key])
            elif key in old_snapshot:
                snapshot[key] = old_snapshot[key]
        processing = snapshot.get("technicalProcessing", {})
        if processing.get("startedAt") and processing.get("completedAt"):
            need(processing["startedAt"] <= processing["completedAt"], "技术完成时间不得早于开始时间。")
        if previous:
            import order_work
            order_work.guard_import(db, company, order_id, item, snapshot, old_snapshot)
        if "issuedRectifications" in old_snapshot:
            snapshot["issuedRectifications"] = old_snapshot["issuedRectifications"]
        db.execute(
            """INSERT INTO quote_sales_orders(company,id,version_id,confirmed_at,snapshot) VALUES(?,?,?,?,?)
               ON CONFLICT(company,id) DO UPDATE SET confirmed_at=excluded.confirmed_at,snapshot=excluded.snapshot""",
            (company, order_id, version_id, confirmed, encoded(snapshot)),
        )
    for version_id in versions:
        contract = generated_contract(db, {"company": company, "id": version_id})
        if contract:
            document = json.loads(contract["snapshot"])
            if contracts.approval_state(document) == "approved":
                contracts.attach_order(db, company, contract["id"], document)
    db.execute("INSERT OR IGNORE INTO quote_order_sources(company) VALUES(?)", (company,))


def sales_order_line(item):
    need(isinstance(item, dict), "订货明细格式无效。")
    line = {"name": required_text(item.get("name"), 200, "订货明细物料名称")}
    for field in ("code", "specification", "material", "color", "packaging", "unit", "due", "drawingVersion", "erpCode", "note"):
        if field in item:
            line[field] = string(item[field], 1000 if field == "note" else 200)
    if item.get("sourceQuoteLineId"):
        line["sourceQuoteLineId"] = uid(item["sourceQuoteLineId"])
    for field in ("originalQuantity", "cancelledQuantity", "quantity"):
        if field in item:
            value = item[field]
            need(type(value) in (int, float) and 0 <= value <= 999_999_999, "订货数量无效。")
            line[field] = value
    for source, field in (("unitPriceCents", "unitPrice"), ("amountCents", "amount")):
        if source in item:
            value = item[source]
            need(type(value) is int and 0 <= value <= 9_007_199_254_740_991, "订货明细金额无效。")
            line[field] = value / 100
    return line


def register_dispatch(db, company, owner, version_id, data):
    row = version_rows(db, company, owner, version_id)
    at = iso_time(data.get("occurredAt"), "实际发出时间")
    channel = string(data.get("channel"), 20)
    need(channel in CHANNELS, "请选择发出渠道。")
    recipient = required_text(data.get("recipient"), 200, "收件人")
    previous = dispatch_row(db, row)
    if previous:
        need((previous["occurred_at"], previous["channel"], previous["recipient"]) == (at, channel, recipient),
             "该版本已登记发出，请重新打开核对发出记录。", 409)
    else:
        recorded = current_time()
        need(row["approved_at"] <= at <= recorded, "实际发出时间须在批准之后且不晚于当前时间。")
        db.execute("INSERT INTO quote_dispatches VALUES(?,?,?,?,?,?,?)",
                   (row["id"], company, at, channel, recipient, owner, recorded))
    return version_view(db, row, detail=True)


def latest_version_decision(db, row):
    return db.execute(
        "SELECT outcome FROM quote_followups WHERE company=? AND version_id=? AND line_id IS NULL "
        "AND outcome IN ('won','lost') ORDER BY rowid DESC LIMIT 1",
        (row["company"], row["id"]),
    ).fetchone()


def generated_contract(db, row):
    return db.execute(
        """SELECT d.id,d.snapshot FROM contract_documents d
           WHERE d.company=? AND (json_extract(d.snapshot,'$.sourceQuote.versionId')=?
           OR EXISTS (SELECT 1 FROM contract_order_links l
                      JOIN quote_sales_orders o ON o.company=l.company AND o.id=l.order_id
                      WHERE l.company=d.company AND l.contract_id=d.id AND o.version_id=?))
           ORDER BY d.id LIMIT 1""",
        (row["company"], row["id"], row["id"]),
    ).fetchone()


def generate_contract(db, company, owner, version_id, data):
    row = version_rows(db, company, owner, version_id)
    need(not is_demo_quote(json.loads(row["header"])), "演示报价不能生成合同。", 409)
    if generated_contract(db, row):
        return version_view(db, row, detail=True)
    outcome = latest_version_decision(db, row)
    need(dispatch_row(db, row) and outcome and outcome["outcome"] == "won",
         "请先登记客户确认本版报价。", 409)
    template, upload = contracts.template_input(data)
    version = version_view(db, row, detail=True)
    order = contracts.related_order(db, company, {"sourceQuote": {"versionId": row["id"]}})
    need(not order or not order[1].get("contractNumber"), "已有生效的关联合同，请从销售订单查看。", 409)
    create_quote_contract(db, company, owner, row, version, order, template=template, upload=upload)
    return version_view(db, row, detail=True)


def from_sales_order(db, company, owner, order_id, order_ids=None, *, contract_id=None, revision=None, project=None):
    if not contract_id:
        order_id = required_text(order_id, 100, "订单编号")
    if order_ids is None and not contract_id:
        order_ids = [order_id]
    return contracts.save_order_contract(db, company, owner, order_id, order_ids, contract_id, revision, project)


def create_quote_contract(db, company, owner, row, version, order=None, *, template="company", upload=None):
    contract_id = "HT-" + row["id"].upper()
    lines = version["lines"]
    total = version["amountCents"]
    freight = version.get("freightCents", 0)
    order_fields = {}
    if order:
        order_id, snapshot = order
        need(snapshot.get("amount") is not None and snapshot.get("lines"), "请先核对订单金额与订货明细。", 409)
        total = round(snapshot["amount"] * 100)
        freight = snapshot.get("freightCents", 0)
        lines = []
        for line in snapshot["lines"]:
            need(line.get("unit") and line.get("quantity", 0) > 0 and
                 line.get("unitPrice") is not None and line.get("amount") is not None,
                 "请先补齐订单明细的单位、数量、单价和金额。", 409)
            lines.append({**line, "specification": line.get("specification", ""),
                          "unitPriceCents": round(line["unitPrice"] * 100), "amountCents": round(line["amount"] * 100)})
        need(sum(line["amountCents"] for line in lines) + freight == total,
             "订单明细与合同总价待核对。", 409)
        order_fields = {"sourceOrderId": order_id}
    document = {
        "customer": version["customer"], "project": version["subject"], "status": "待提交审核",
        "review": {"state": "draft", "revision": 0},
        "amount": total / 100, "ownerName": version["owner"],
        **order_fields, **({"freightCents": freight} if freight else {}),
        "sourceQuoteNumber": version["code"],
        "sourceQuote": {"quoteId": version["quoteId"], "versionId": version["id"], "version": version["version"]},
        "generatedOn": current_time(),
        "template": template,
        **({"customerTemplate": {"name": upload[0], "size": len(upload[2])}} if upload else {}),
        "lines": [{**{key: line[key] for key in
                    ("name", "specification", "quantity", "unit", "unitPriceCents", "amountCents")},
                   **({"note": line["note"]} if line.get("note") else {})}
                  for line in lines],
        "reviewIssues": [],
    }
    digest = hashlib.sha256(row["snapshot"].encode()).hexdigest()
    db.execute("INSERT INTO contract_documents(company,id,owner,source_sha256,snapshot) VALUES(?,?,?,?,?)",
               (company, contract_id, owner, digest, encoded(document)))
    if upload:
        db.execute("INSERT INTO contract_template_files(company,contract_id,name,mime,content) VALUES(?,?,?,?,?)",
                   (company, contract_id, *upload))
    return contract_id


def next_sales_order_id(db, company):
    # The caller holds the write transaction while allocating and inserting the order.
    highest = db.execute(
        """SELECT COALESCE(MAX(CAST(substr(id,4) AS INTEGER)),0) FROM quote_sales_orders
           WHERE company=? AND id GLOB 'PO-[0-9]*' AND substr(id,4) NOT GLOB '*[^0-9]*'""", (company,),
    ).fetchone()[0]
    return f"PO-{highest + 1:05d}"


def convert_to_sales_order(db, company, owner, version_id, data):
    """Convert the exact approved quote version, or link an explicitly supplied legacy number."""
    row = version_rows(db, company, owner, version_id)
    need(not is_demo_quote(json.loads(row["header"])), "演示报价不能转为销售订单。", 409)
    outcome = latest_version_decision(db, row)
    need(dispatch_row(db, row) and outcome and outcome["outcome"] == "won",
         "请先登记实际发出和客户对本版报价的确认。", 409)
    supplied_id = "id" in data
    order_id = required_text(data.get("id"), 100, "来源订单编号") if supplied_id else None
    existing_orders = db.execute(
        """SELECT id,version_id,snapshot FROM quote_sales_orders
           WHERE company=? AND (id=? OR version_id=?) ORDER BY (id=?) DESC""",
        (company, order_id, row["id"], order_id),
    )
    for existing in existing_orders:
        cancelled = json.loads(existing["snapshot"])["cancelled"]
        if existing["id"] == order_id:
            need(existing["version_id"] == row["id"] and not cancelled,
                 "该来源订单编号已被使用或已撤销，请核对原单。", 409)
            return {"id": order_id}
        if not cancelled:
            need(not supplied_id, "本版报价已关联销售订单，请更新后查看原订单。", 409)
            return {"id": existing["id"]}

    customers.check_business(db, company, json.loads(row["header"]))
    due = order_detail_fields({}, {"due": required_text(data.get("due"), 10, "承诺交期")}, {"due": "date"})["due"]
    approved_snapshot = json.loads(row["snapshot"])
    product_freight = approved_snapshot.get("productFreightCents", {})
    freight = approved_snapshot.get("freightCents", 0) - sum(product_freight.values())
    approved = {line["lineId"]: line for line in approved_snapshot["lines"]}
    quantities = data.get("quantities")
    need(isinstance(quantities, dict) and 0 < len(quantities) <= len(approved), "请填写实际订货数量。")
    lines = []
    for line_id, quantity in quantities.items():
        line = approved.get(line_id)
        need(line and type(quantity) in (int, float) and 0 < quantity <= line["quantity"],
             "订货数量须大于零，且不得超过该版报价的可转数量。")
        amount = (Decimal(str(quantity)) * line["unitPriceCents"]).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        freight += product_freight.get(line_id, 0)
        lines.append({
            **{key: line[key] for key in ("name", "specification", "unit", "unitPriceCents")},
            "quantity": quantity, "amountCents": int(amount), "sourceQuoteLineId": line_id,
            **({"drawingVersion": line["revision"]} if line.get("revision") else {}),
        })
    if order_id is None:
        order_id = next_sales_order_id(db, company)
    source_order = {"id": order_id, "versionId": row["id"], "confirmedOn": data.get("confirmedOn"), "due": due,
                    "lines": lines, "amountCents": sum(line["amountCents"] for line in lines) + freight,
                    **({"freightCents": freight} if freight else {})}
    import_sales_orders(db, company, {"schemaVersion": 1, "orders": [source_order]})
    return {"id": order_id}


def add_followup(db, company, owner, version_id, data):
    row = version_rows(db, company, owner, version_id)
    actual_dispatch = data.get("actualDispatch")
    if actual_dispatch is not None:
        need(isinstance(actual_dispatch, dict), "实际发出信息无效。")
        need(not is_demo_quote(json.loads(row["header"])), "演示报价不能登记实际发出。", 409)
        register_dispatch(db, company, owner, version_id, actual_dispatch)
    need(dispatch_row(db, row), "请先登记本版报价的实际发出。", 409)
    entry_id = uid(data.get("id"))
    line_id = data.get("lineId")
    if line_id is not None:
        line_id = uid(line_id)
        need(any(item["lineId"] == line_id for item in json.loads(row["snapshot"])["lines"]),
             "请选择本版已批准的明细项。")
    outcome = string(data.get("outcome"), 30)
    need(outcome in OUTCOMES, "请选择客户反馈。")
    need(outcome not in DECISIONS or line_id is None, "中标和失标请登记在整版报价上。")
    note = required_text(data.get("note"), 2000, "沟通记录")
    next_at = data.get("nextAt")
    if next_at is not None:
        next_at = iso_time(next_at, "下次跟进时间")
    previous = db.execute(
        "SELECT id,line_id,outcome,note,next_at FROM quote_followups WHERE version_id=? AND company=? AND id=?",
        (row["id"], company, entry_id),
    ).fetchone()
    if previous:
        need(tuple(previous) == (entry_id, line_id, outcome, note, next_at), "该次跟进已记录，请重新读取。", 409)
    else:
        latest = db.execute(
            "SELECT id FROM quote_followups WHERE version_id=? AND company=? ORDER BY rowid DESC LIMIT 1",
            (row["id"], company),
        ).fetchone()
        expected = data.get("previousId")
        if expected is not None:
            expected = uid(expected)
        need((latest["id"] if latest else None) == expected, "本版跟进有新记录，请重新读取后再保存。", 409)
        db.execute(
            "INSERT INTO quote_followups VALUES(?,?,?,?,?,?,?,?,?)",
            (row["id"], company, entry_id, line_id, outcome, note, next_at, owner, current_time()),
        )
    return version_view(db, row, detail=True)
