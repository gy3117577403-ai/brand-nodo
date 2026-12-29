"""Contract documents awaiting verification, independent of sales orders."""

import base64
import hashlib
import io
import json
import re
import uuid
from decimal import Decimal, ROUND_HALF_UP
import zipfile
from datetime import datetime, timedelta, timezone

from customers import check_business, get as get_customer, normalized, pending_order_customer
from workspace_common import Problem, encoded, need, string, uid

BASE = "/api/contracts"
REVIEW = BASE + "/review"
DIRECT_NUMBER = BASE + "/direct-number"
FROM_ORDER = BASE + "/from-order"
EXPORT = BASE + "/export"
COMPANY_TEMPLATE = BASE + "/company-template"
DISPATCH = BASE + "/dispatch"
CUSTOMER_TEMPLATE = BASE + "/customer-template"
PREORDER = BASE + "/preorder"
SIGNATURE_FILE = BASE + "/signature-file"
MAX_TEMPLATE_BYTES = 10 * 1024 * 1024
MAX_TEMPLATE_REQUEST = 14 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS contract_documents(
    company TEXT NOT NULL, id TEXT NOT NULL, owner TEXT, source_sha256 TEXT NOT NULL,
    snapshot TEXT NOT NULL, PRIMARY KEY(company,id)
);
CREATE TABLE IF NOT EXISTS direct_contract_numbers(
    company TEXT NOT NULL, owner TEXT NOT NULL, request_id TEXT NOT NULL,
    number TEXT NOT NULL, saved_digest TEXT,
    PRIMARY KEY(company,owner,request_id), UNIQUE(company,number)
);
CREATE TABLE IF NOT EXISTS contract_order_links(
    company TEXT NOT NULL, order_id TEXT NOT NULL, contract_id TEXT NOT NULL,
    PRIMARY KEY(company,order_id),
    FOREIGN KEY(company,contract_id) REFERENCES contract_documents(company,id)
);
CREATE INDEX IF NOT EXISTS contract_order_links_by_contract ON contract_order_links(company,contract_id);
CREATE TABLE IF NOT EXISTS contract_template_files(
    company TEXT NOT NULL, contract_id TEXT NOT NULL, name TEXT NOT NULL,
    mime TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY(company,contract_id),
    FOREIGN KEY(company,contract_id) REFERENCES contract_documents(company,id)
);
CREATE TABLE IF NOT EXISTS contract_signature_files(
    company TEXT NOT NULL, contract_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
    content BLOB NOT NULL, PRIMARY KEY(company,contract_id,id),
    FOREIGN KEY(company,contract_id) REFERENCES contract_documents(company,id)
);
CREATE TABLE IF NOT EXISTS contract_bank_references(
    company TEXT NOT NULL, reference TEXT NOT NULL, contract_id TEXT NOT NULL,
    PRIMARY KEY(company,reference),
    FOREIGN KEY(company,contract_id) REFERENCES contract_documents(company,id)
);
"""


def template_input(data):
    need(not (data.keys() - {"template", "customerTemplate"}), "合同模板包含不支持的字段。")
    mode = data.get("template", "company")
    need(mode in ("company", "customer"), "请选择合同模板。")
    upload = data.get("customerTemplate")
    if mode == "company":
        need(upload is None, "使用公司模板时无需上传客户文件。")
        return mode, None
    return mode, customer_template_upload(upload)


def customer_template_upload(upload):
    need(isinstance(upload, dict) and set(upload) == {"name", "content"}, "请上传客户合同模板。")
    name = string(upload["name"], 150)
    need(name and name.isprintable() and not any(ch in name for ch in "/\\:"), "客户模板文件名无效。")
    suffix = name.rsplit(".", 1)[-1].lower()
    formats = {
        "pdf": ("application/pdf", None),
        "docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "word/document.xml"),
        "xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xl/workbook.xml"),
    }
    need("." in name and suffix in formats, "客户模板仅支持 Word、Excel 或 PDF。")
    mime, document_entry = formats[suffix]
    try:
        content = base64.b64decode(string(upload["content"], MAX_TEMPLATE_REQUEST), validate=True)
    except ValueError:
        need(False, "客户模板文件数据无效。")
    need(0 < len(content) <= MAX_TEMPLATE_BYTES, "客户模板文件须在 10 MB 以内。")
    if suffix == "pdf":
        need(content.startswith(b"%PDF-"), "文件内容与 PDF 扩展名不符。")
    else:
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                entries = set(archive.namelist())
        except (zipfile.BadZipFile, ValueError):
            need(False, "客户模板文件内容无效。")
        need({"[Content_Types].xml", document_entry} <= entries, "文件内容与扩展名不符。")
    return name, mime, content


def contract_pdf_upload(upload):
    result = customer_template_upload(upload)
    need(result[1] == "application/pdf" and b"%%EOF" in result[2][-1024:], "请上传完整的合同 PDF。")
    return result


def download_customer_template(db, company, contract_id, owner=None, *, team=None):
    sql = """SELECT f.name,f.mime,f.content FROM contract_template_files f
             JOIN contract_documents d ON d.company=f.company AND d.id=f.contract_id
             LEFT JOIN office_accounts a ON a.id=d.owner WHERE f.company=? AND f.contract_id=?"""
    params = (company, string(contract_id, 100))
    if owner is not None:
        sql += " AND d.owner=?"
        params += (owner,)
    if team is not None:
        sql += " AND a.team=?"
        params += (team,)
    row = db.execute(sql, params).fetchone()
    need(row, "找不到可访问的客户模板。", 404)
    return tuple(row)


def approval_state(document):
    return document.get("review", {}).get("state", "cancelled" if document.get("status") == "已作废" else "draft")


def pending_review():
    return {"state": "pending", "revision": 1,
            "submittedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def contract_reviewer(actor, owner, team):
    return bool(actor and owner and actor.id != owner and actor.can_review_quotes
                and actor.team and actor.team == team)


def preorder_money_permission(db, company, actor, row, contract_id, operation):
    policy = getattr(db, "staff_policy", None)
    if not actor or not policy or actor.id == row["owner"]:
        return False
    from staff_access import Resource
    department, crew = policy.units.get(row["owner"], ("", ""))
    return policy.grants("回款与开票", operation,
                         Resource(row["owner"], department, row["team"], (), row["owner"],
                                  company, crew=crew, project=contract_id))


def credit_authority(db, company, actor, row, *, review=False):
    policy = getattr(db, "staff_policy", None)
    if (not policy or getattr(actor, "role", None) != "sales" or actor.temporary
            or actor.id != policy.subject or policy.company != company
            or not actor.team or actor.team != row["team"] or policy.team != actor.team):
        return False
    if review:
        return actor.id != row["owner"] and row["owner"] in getattr(policy, "credit_reports", {})
    return actor.id == row["owner"] and getattr(policy, "credit_requester", False)


def can_review_credit(db, company, actor, row, credit):
    if not credit or credit["state"] != "pending" or not credit_authority(db, company, actor, row, review=True):
        return False
    if "applicantId" in credit:
        return credit["applicantId"] == row["owner"]
    # Legacy applications stored the contract owner's name only. Never grant by name.
    return credit.get("by") == db.staff_policy.credit_reports[row["owner"]]


def finance_access(db, company, actor, row, contract_id):
    return (preorder_money_permission(db, company, actor, row, contract_id, "确认预付款")
            or credit_authority(db, company, actor, row, review=True))


def preorder_contract(document):
    return bool(document.get("sourceQuote", {}).get("versionId") or document.get("origin") == "direct")


def contract_amount(document):
    value = document.get("amountCents")
    return value if type(value) is int else cents(document.get("amount") or 0)


def preorder_fingerprint(document):
    values = [document.get(key) for key in ("customer", "project", "lines", "terms", "orderDue",
                                            "freightCents", "template", "customerTemplate")]
    if document.get("clauseTerms"):
        values.append(document["clauseTerms"])
    return hashlib.sha256(encoded([values, contract_amount(document),
                                   document.get("preorder", {}).get("requiredCents")]).encode()).hexdigest()


def readable_signature_pdf(raw):
    # Do not let a viewer's recovery of a truncated file qualify it for ordering.
    if not raw or len(raw) > MAX_TEMPLATE_BYTES or not raw.startswith(b"%PDF-") or not raw.rstrip().endswith(b"%%EOF"):
        return False
    try:
        from pypdf import PdfReader
    except ImportError:
        raise Problem(503, "签章 PDF 校验服务暂不可用，请联系管理员。")
    try:
        with PdfReader(io.BytesIO(raw), strict=True) as reader:
            if reader.is_encrypted or not reader.pages:
                return False
            for page in reader.pages:
                if page.mediabox.width <= 0 or page.mediabox.height <= 0:
                    return False
                # Resolve the content stream too, not just the page tree.
                page.get_contents()
        return True
    except Exception:
        # Malformed objects and streams can also raise built-in exceptions.
        return False


def converted_to_order(document):
    # Existing orders grouped into a contract follow their own approval workflow.
    return bool(document.get("sourceOrderId") and not document.get("orderGroups") and preorder_contract(document))


def current_signature(db, company, document, signature, *, verify=False):
    if not signature or signature.get("fingerprint") != preorder_fingerprint(document):
        return False
    # Files are inserted with fresh IDs and never overwritten. Avoid loading every
    # validated BLOB on the list page. Check actual content before workflow writes.
    checked_size = None if verify else signature.get("validatedBytes")
    row = db.execute("""SELECT length(content), CASE WHEN length(content) IS NOT ? THEN content END
                        FROM contract_signature_files WHERE company=? AND contract_id=? AND id=?""",
                     (checked_size, company, document["id"], signature.get("id"))).fetchone()
    return bool(row and row[0] and (row[0] == checked_size or readable_signature_pdf(row[1])))


def preorder_view(db, company, actor, row, document, order_ids, *, verify=False):
    from order_work import today
    if not preorder_contract(document):
        return None
    saved = document.get("preorder", {})
    state = approval_state(document)
    open_contract = not (document.get("completedAt") or state == "cancelled" or document.get("cancelled"))
    active = open_contract and not order_ids
    manages = active and actor and (actor.id == row["owner"])
    signature = saved.get("signature")
    credit = saved.get("credit")
    payments = saved.get("payments", [])
    fingerprint = preorder_fingerprint(document)
    version_credit = credit and credit.get("fingerprint") == fingerprint
    credited = bool(version_credit and credit["state"] == "approved" and credit["validUntil"] >= today())
    signed = current_signature(db, company, document, signature, verify=verify)
    needs_resign = bool(open_contract and order_ids and converted_to_order(document) and not signed)
    authorized = bool(state == "approved" and signed and signature.get("checkedAt"))
    received = sum(item["confirmedCents"] for item in payments if item["state"] == "confirmed")
    required = saved.get("requiredCents")
    paid = received > 0 and received >= (required or 0)
    funded = bool(paid or (credited and credit["approvedCents"] >= max(0, contract_amount(document) - received)))
    if funded:
        funding_status = "已通过"
    elif any(item["state"] == "pending" for item in payments):
        funding_status = "待负责人确认收款"
    elif version_credit and credit["state"] == "pending":
        funding_status = "待授信审批"
    elif required is None:
        funding_status = "待填写约定预付款"
    elif required == 0:
        funding_status = "待申请授信"
    else:
        funding_status = "待负责人登记收款"
    # Signed, paid contracts may be ordered independently of the review.
    # Credit alone still requires approval and signature verification.
    amount_valid = bool(document.get("lines") and contract_amount(document) > 0)
    if not amount_valid:
        blocked = "请先核对合同订货明细和金额。"
    elif state == "returned":
        blocked = "合同已退回，请修改并重新提交。"
    elif not signed:
        blocked = "请上传当前版本的双方签章件。" if signature else "请先上传双方签章件。"
    elif not funded:
        blocked = "请先确认收款达到约定预付款，或完成授信审批。" if required else "请先确认收款或完成授信审批。"
    elif not paid and not authorized:
        blocked = "使用授信下单须先完成合同审核和签章核验。"
    else:
        blocked = ""
    holding = saved.get("hold") if active and blocked else None
    if order_ids:
        node = "已生成销售订单"
    elif state == "cancelled" or document.get("cancelled"):
        node = "已作废"
    elif holding:
        node = "暂缓下单"
    elif not blocked:
        node = "待下单"
    elif state != "approved":
        node = {"pending": "待审核", "returned": "退回修改"}.get(state, "待提交审核")
    elif not amount_valid:
        node = "待补录明细"
    elif not signed:
        node = "待更新签章" if signature else "待签章"
    elif not funded:
        node = funding_status
    else:
        node = "待核验签章"
    return {
        "node": node, "fundingStatus": funding_status, "active": active, "revision": saved.get("revision", 0),
        "signatureCurrent": signed, "signedAndPaid": signed and paid, "orderBlockReason": blocked,
        "authorized": authorized, "funded": funded, "amountValid": amount_valid,
        "receivedCents": received, "requiredCents": required, "contractCents": contract_amount(document),
        "signature": signature, "credit": credit, "creditCurrent": bool(version_credit),
        "creditUsable": credited, "payments": payments, "hold": holding,
        "needsResign": needs_resign,
        "canAttachSignature": bool(manages or (needs_resign and actor and actor.id == row["owner"])),
        "canManage": bool(manages), "canCheckSignature": bool(open_contract and (active or converted_to_order(document))
            and state == "approved" and signed
            and not signature.get("checkedAt")
            and contract_reviewer(actor, row["owner"], row["team"])),
        "canConfirmPayments": bool(active and actor and actor.id == row["owner"]),
        "canRequestCredit": bool(active and not funded and not (version_credit and credit["state"] == "pending")
                                 and credit_authority(db, company, actor, row)),
        "canReviewCredit": bool(active and version_credit and can_review_credit(db, company, actor, row, credit)),
        "canHold": bool(manages and not holding and blocked),
        "canGenerate": bool(manages and not blocked),
    }


def order_rows(db, company, *, owner=None, order_id=None):
    from quote_flow import ORDER_HEADER, ORDER_JOINS, ORDER_OWNER
    sql = f"""SELECT o.id,o.snapshot,v.id AS version_id,v.number,q.id AS quote_id,q.code,
              {ORDER_OWNER} AS owner,{ORDER_HEADER} AS header,w.document
              {ORDER_JOINS} LEFT JOIN order_work w ON w.company=o.company AND w.number=o.id
              WHERE o.company=?"""
    params = [company]
    if owner is not None:
        sql += f" AND {ORDER_OWNER}=?"
        params.append(owner)
    if order_id is not None:
        sql += " AND o.id=?"
        params.append(order_id)
    return db.execute(sql + " ORDER BY o.confirmed_at DESC, o.id", params)


def order_values(row):
    return json.loads(row["snapshot"]) | json.loads(row["document"] or "{}").get("fields", {})


def signing_party(row, order):
    customer = normalized(order.get("customer") or "")
    customer_id = json.loads(row["header"]).get("customerId") or ""
    return ["id", customer_id] if customer_id else ["name", customer] if customer else []


def reserved_contract(db, company, order_id):
    row = db.execute("SELECT contract_id FROM contract_order_links WHERE company=? AND order_id=?",
                     (company, order_id)).fetchone()
    return row["contract_id"] if row else None


def legacy_order_contract(db, company, row):
    for contract in db.execute("""SELECT id,snapshot FROM contract_documents WHERE company=?
                                 AND json_extract(snapshot,'$.sourceQuote.versionId')=?
                                 AND json_type(snapshot,'$.orderGroups') IS NULL
                                 ORDER BY id""", (company, row["version_id"])):
        order = related_order(db, company, json.loads(contract["snapshot"]))
        if order and order[0] == row["id"]:
            return contract["id"]
    return None


def cents(value):
    return int((Decimal(str(value)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def order_group(db, company, row, party, contract_id=None):
    order = order_values(row)
    code = row["id"]
    need(not order.get("cancelled"), f"{code} 已撤销。", 409)
    need(signing_party(row, order) == party and any(party), f"{code} 的签约主体已变更或不一致。", 409)
    linked = (order.get("contractNumber"), reserved_contract(db, company, code),
              legacy_order_contract(db, company, row))
    conflict = next((key for key in linked if key and key != contract_id), None)
    need(not conflict, f"{code} 已关联或已被合同 {conflict} 选用。", 409)
    need(order.get("amount") is not None and order.get("lines"), f"{code} 缺少订单金额或订货明细。", 409)
    lines = []
    for line in order["lines"]:
        need(line.get("unit") and line.get("quantity", 0) > 0 and
             line.get("unitPrice") is not None and line.get("amount") is not None,
             f"{code} 的订货明细缺少单位、数量、单价或金额。", 409)
        lines.append({
            "name": line.get("name", ""), "specification": line.get("specification", ""),
            "quantity": line["quantity"], "unit": line["unit"],
            "unitPriceCents": cents(line["unitPrice"]), "amountCents": cents(line["amount"]),
            **({"note": line["note"]} if line.get("note") else {}),
        })
    freight = order.get("freightCents", 0)
    total = cents(order["amount"])
    need(sum(line["amountCents"] for line in lines) + freight == total,
         f"{code} 的订货明细和订单总金额不一致。", 409)
    return {"id": code, "project": order.get("name", ""), "due": order.get("due", ""),
            "customer": order.get("customer", ""),
            "sourceQuote": {"quoteId": row["quote_id"], "versionId": row["version_id"],
                            "version": f"V{row['number']}", "code": row["code"]},
            "amountCents": total, "freightCents": freight, "lines": lines}


def editable_order_contract(db, company, owner, contract_id):
    row = db.execute("SELECT owner,snapshot FROM contract_documents WHERE company=? AND id=?",
                     (company, contract_id)).fetchone()
    need(row and row["owner"] == owner, "找不到本人负责的合同。", 404)
    document = json.loads(row["snapshot"])
    need(approval_state(document) in ("draft", "returned"), "仅待提交或已退回的合同可以调整关联订单。", 409)
    need(document.get("template") != "customer", "客户模板合同请先核对原文件的供货范围。", 409)
    return document


def contract_order_choices(db, company, owner, order_id, contract_id=None):
    document = editable_order_contract(db, company, owner, contract_id) if contract_id else {}
    groups = document.get("orderGroups") or []
    legacy = related_order(db, company, document) if document and not groups else None
    selected = [group["id"] for group in groups] or ([legacy[0]] if legacy else [order_id])
    if document:
        need(groups or legacy, "该合同没有可调整的来源订单。", 409)
        order_id = selected[0]
    anchor = next(order_rows(db, company, owner=owner, order_id=order_id), None)
    need(anchor or groups, "找不到本人负责的销售订单。", 404)
    order = order_values(anchor) if anchor else {}
    party = document.get("signingParty") or signing_party(anchor, order)
    choices = []
    for row in order_rows(db, company, owner=owner):
        values = order_values(row)
        if signing_party(row, values) != party and row["id"] not in selected:
            continue
        error = ""
        try:
            order_group(db, company, row, party, contract_id)
        except Problem as problem:
            if row["id"] not in selected:
                continue
            error = problem.message
        work = json.loads(row["document"] or "{}")
        progress = ("已发货" if work.get("delivered") or values.get("stage") == "closed" else
                    "已有发货记录" if work.get("shipments") else "未发货")
        choices.append({"id": row["id"], "name": values.get("name", ""), "customer": values.get("customer", ""),
                        "amount": values.get("amount"), "due": values.get("due", ""), "progress": progress,
                        "selected": row["id"] in selected, "issue": error})
    for group in groups:
        if not any(choice["id"] == group["id"] for choice in choices):
            choices.append({"id": group["id"], "name": group["project"],
                            "customer": group.get("customer") or document.get("customer", ""),
                            "amount": group["amountCents"] / 100, "due": group["due"], "progress": "未知",
                            "selected": True, "issue": "订单已无法访问，请移除。"})
    choices.sort(key=lambda item: item["id"] != order_id)
    return {"customer": document.get("customer") or order.get("customer", ""), "orders": choices}


def signing_parties(db, company, owner):
    groups = {}
    for row in order_rows(db, company, owner=owner):
        values = order_values(row)
        party = tuple(signing_party(row, values))
        try:
            order_group(db, company, row, list(party))
        except Problem:
            continue
        if party not in groups:
            groups[party] = {"orderId": row["id"], "customer": values["customer"], "count": 0}
        groups[party]["count"] += 1
    return sorted(groups.values(), key=lambda group: group["customer"])


def save_order_contract(db, company, owner, order_id, order_ids, contract_id=None, revision=None, project=None, *, customer_pdf=None):
    need(not (contract_id and customer_pdf), "调整关联订单时不能替换合同原件。", 409)
    need(isinstance(order_ids, list) and order_ids
         and all(isinstance(key, str) and key for key in order_ids), "请至少选择一张订单。")
    need(len(set(order_ids)) == len(order_ids), "请选择不同的订单。")
    if contract_id:
        document = editable_order_contract(db, company, owner, contract_id)
        review = document["review"]
        need(type(revision) is int and revision == review["revision"], "合同已更新，请重新打开。", 409)
        groups = document.get("orderGroups")
        legacy = related_order(db, company, document) if not groups else None
        need(groups or legacy, "该合同没有可调整的来源订单。", 409)
        anchor_id = (groups[0]["id"] if groups else legacy[0])
    else:
        need(order_id in order_ids, "请保留当前订单。")
        anchor_id = order_id
        document = {}
    anchor = next(order_rows(db, company, owner=owner, order_id=anchor_id), None)
    need(anchor or document.get("signingParty"), "找不到本人负责的销售订单。", 404)
    if not contract_id:
        order = order_values(anchor)
        need(not order.get("cancelled"), f"{order_id} 已撤销。", 409)
        prior_id = order.get("contractNumber") or reserved_contract(db, company, order_id) or legacy_order_contract(db, company, anchor)
        if prior_id:
            prior = db.execute("SELECT snapshot FROM contract_documents WHERE company=? AND id=? AND owner=?",
                               (company, prior_id, owner)).fetchone()
            prior_document = json.loads(prior["snapshot"]) if prior else {}
            if customer_pdf:
                original = db.execute("SELECT name,content FROM contract_template_files WHERE company=? AND contract_id=?",
                                      (company, prior_id)).fetchone()
                need(original and tuple(original) == (customer_pdf[0], customer_pdf[2]),
                     "订单已有关联合同，请查看已有合同，不能覆盖原件。", 409)
            prior_groups = prior_document.get("orderGroups", [])
            if len(order_ids) == 1:
                if approval_state(prior_document) == "approved":
                    attach_order(db, company, prior_id, prior_document)
                return prior_id
            need({group["id"] for group in prior_groups} == set(order_ids), f"{order_id} 已有关联合同，请打开合同调整。", 409)
            return prior_id
    party = document.get("signingParty") or signing_party(anchor, order_values(anchor))
    groups = []
    for key in sorted(order_ids, key=lambda key: key != anchor_id):
        row = next(order_rows(db, company, owner=owner, order_id=key), None)
        need(row, f"{key} 不属于可办理的销售订单。", 404)
        groups.append(order_group(db, company, row, party, contract_id))
    primary = groups[0]
    primary_row = next(order_rows(db, company, owner=owner, order_id=primary["id"]))
    selected_quote = primary["sourceQuote"].copy()
    quote_code = selected_quote.pop("code")
    amount = sum(group["amountCents"] for group in groups)
    document.update(signingParty=party, orderGroups=groups, sourceOrderId=primary["id"],
                    sourceQuote=selected_quote, sourceQuoteNumber=quote_code,
                    amountCents=amount, amount=amount / 100,
                    freightCents=sum(group["freightCents"] for group in groups),
                    lines=[line for group in groups for line in group["lines"]])
    if contract_id:
        document["review"] = {**review, "revision": revision + 1}
        db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
                   (encoded(document), company, contract_id))
        db.execute("DELETE FROM contract_order_links WHERE company=? AND contract_id=?", (company, contract_id))
    else:
        contract_id = getattr(db, "number_prefix", "") + "HT-" + str(uuid.uuid4()).upper()
        document.update(customer=order_values(primary_row).get("customer", ""),
                        project=string(project, 300) or primary["project"], status="待提交审核", template="company", origin="orders",
                        ownerName=json.loads(primary_row["header"]).get("owner") or owner,
                        generatedOn=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                        review={"state": "draft", "revision": 0}, reviewIssues=[])
        if customer_pdf:
            document.update(template="customer", customerTemplate={"name": customer_pdf[0], "size": len(customer_pdf[2])})
        db.execute("INSERT INTO contract_documents(company,id,owner,source_sha256,snapshot) VALUES(?,?,?,?,?)",
                   (company, contract_id, owner, hashlib.sha256(encoded(groups).encode()).hexdigest(), encoded(document)))
        if customer_pdf:
            db.execute("INSERT INTO contract_template_files(company,contract_id,name,mime,content) VALUES(?,?,?,?,?)",
                       (company, contract_id, *customer_pdf))
    db.executemany("INSERT INTO contract_order_links(company,order_id,contract_id) VALUES(?,?,?)",
                   ((company, group["id"], contract_id) for group in groups))
    return contract_id


def check_contract_orders(db, company, owner, contract_id, document):
    for group in document["orderGroups"]:
        key = group["id"]
        row = next(order_rows(db, company, owner=owner, order_id=key), None)
        need(row and reserved_contract(db, company, key) == contract_id, f"{key} 的关联已变更，请重新核对。", 409)
        current = order_group(db, company, row, document["signingParty"], contract_id)
        need(current == group, f"{key} 的订单资料已变更，请调整关联订单后重新提交。", 409)


def related_order(db, company, document):
    """Resolve only an explicit order or the sole live order on the frozen quote version."""
    version = document.get("sourceQuote", {}).get("versionId")
    if not version:
        if not document.get("sourceOrderId"):
            return None
        row = db.execute("""SELECT id,snapshot FROM quote_sales_orders WHERE company=? AND id=?
                            AND NOT coalesce(json_extract(snapshot,'$.cancelled'),0)""",
                         (company, document["sourceOrderId"])).fetchone()
        return (row["id"], json.loads(row["snapshot"])) if row else None
    orders = db.execute(
        """SELECT id,snapshot FROM quote_sales_orders WHERE company=? AND version_id=?
           AND NOT coalesce(json_extract(snapshot,'$.cancelled'),0)
           AND (? IS NULL OR id=?) ORDER BY id LIMIT 2""",
        (company, version, document.get("sourceOrderId"), document.get("sourceOrderId")),
    ).fetchall()
    if len(orders) != 1:
        return None
    return orders[0]["id"], json.loads(orders[0]["snapshot"])


def attach_order(db, company, contract_id, document):
    if document.get("orderGroups"):
        return
    order = related_order(db, company, document)
    if order and not order[1].get("contractNumber") and not reserved_contract(db, company, order[0]):
        db.execute("""UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.contractNumber',?)
                   WHERE company=? AND id=? AND coalesce(json_extract(snapshot,'$.contractNumber'),'')=''""",
                   (contract_id, company, order[0]))


def amount_differs(document, order):
    quote_amount, order_amount = document.get("amount"), order.get("amount")
    return quote_amount is not None and order_amount is not None and round(quote_amount * 100) != round(order_amount * 100)


def document_view(db, company, row):
    document = json.loads(row["snapshot"])
    if groups := document.get("orderGroups"):
        confirmed = approval_state(document) == "approved"
        document["relatedOrders"] = [
            {"id": group["id"], "due": group["due"], "confirmed": confirmed, "amountMismatch": False}
            for group in groups
        ]
        document["relatedOrder"] = document["relatedOrders"][0]
        return {**document, "id": row["id"], "owner": row["owner"]}
    order = related_order(db, company, document)
    if order and order[1].get("contractNumber") in (None, "", row["id"]) and reserved_contract(db, company, order[0]) in (None, row["id"]):
        document["relatedOrder"] = {"id": order[0], "due": order[1].get("due", ""),
                                    "confirmed": order[1].get("contractNumber") == row["id"],
                                    "amountMismatch": amount_differs(document, order[1])}
    return {**document, "id": row["id"], "owner": row["owner"]}


def get_document(db, company, contract_id, actor):
    row = db.execute("""SELECT d.id,d.owner,d.snapshot,a.team FROM contract_documents d
                     LEFT JOIN office_accounts a ON a.id=d.owner WHERE d.company=? AND d.id=?""",
                     (company, contract_id)).fetchone()
    need(row and (row["owner"] == actor.id or
         (actor.can_review_quotes and actor.team and row["team"] == actor.team)),
         "找不到可访问的合同。", 404)
    return row


PREORDER_ACTIONS = {
    "enterOrderLines": "录入合同订货明细",
    "setPrepayment": "登记合同约定预付款", "attachSignature": "上传合同签章件", "checkSignature": "核验合同签章件",
    "recordPayment": "登记合同收款", "confirmPayment": "确认合同预付款",
    "returnPayment": "取消合同收款登记", "requestCredit": "提交合同授信申请", "approveCredit": "批准合同授信",
    "returnCredit": "退回合同授信", "holdOrder": "暂缓下单", "resumeOrder": "恢复下单", "generateOrder": "从合同生成销售订单",
}


def signed_file(db, company, actor, contract_id):
    row = get_document(db, company, contract_id, actor)
    document = json.loads(row["snapshot"])
    signature = document.get("preorder", {}).get("signature") or {}
    file = db.execute("""SELECT name,content FROM contract_signature_files WHERE company=? AND contract_id=? AND id=?""",
                      (company, contract_id, signature.get("id"))).fetchone()
    need(file, "找不到该合同的签章件。", 404)
    return tuple(file)


def money_cents(value, ceiling, label, *, allow_zero=False):
    need(type(value) is int and value >= int(not allow_zero),
         f"{label}不能为负数。" if allow_zero else f"{label}必须大于零。")
    need(value <= ceiling, f"{label}不能超过上限 {ceiling / 100:,.2f} 元。")
    return value


def direct_lines(items, total):
    need(isinstance(items, list) and len(items) <= 100, "合同明细最多可填 100 项。")
    lines = []
    for item in items:
        need(isinstance(item, dict), "请核对合同明细。")
        product, unit = string(item.get("name"), 200), string(item.get("unit"), 20)
        qty, price = item.get("quantity"), item.get("unitPriceCents")
        need(product and unit and type(qty) is int and 0 < qty <= 1_000_000
             and type(price) is int and 0 <= price <= total, "请核对产品名称、数量、单位和单价。")
        lines.append({"name": product, "specification": string(item.get("specification"), 300),
                      "quantity": qty, "unit": unit, "unitPriceCents": price, "amountCents": qty * price,
                      **({"note": string(item["note"], 1000)} if item.get("note") else {})})
    need(not lines or sum(item["amountCents"] for item in lines) == total, "明细合计与合同金额不一致。")
    return lines


def change_preorder(db, company, actor, data):
    from order_work import checked_date, today
    contract_id = string(data.get("id"), 100)
    action = data.get("action")
    # An old tab submitted a request for review, never turn that into a confirmed receipt.
    need(action != "requestPayment", "收款流程已更新，请刷新后由合同负责人登记到账。", 409)
    need(isinstance(action, str) and action in PREORDER_ACTIONS, "请选择下单办理事项。")
    row = db.execute("""SELECT d.id,d.owner,d.snapshot,a.team FROM contract_documents d LEFT JOIN office_accounts a
                      ON d.owner=a.id WHERE d.company=? AND d.id=?""", (company, contract_id)).fetchone()
    need(row, "找不到可访问的合同。", 404)
    owner = row["owner"]
    manager = actor.id == owner
    document = json.loads(row["snapshot"])
    ids = contract_order_ids(db, company, contract_id, document)
    if action == "generateOrder" and manager and ids:
        return {"id": contract_id, "orderId": ids[0], "reused": True}
    view = preorder_view(db, company, actor, row, {**document, "id": contract_id}, ids,
                         verify=action in ("generateOrder", "checkSignature"))
    need(view and (view["active"] or action in ("attachSignature", "checkSignature")),
         "当前合同无法办理下单条件。", 409)
    permission = {
        "attachSignature": view["canAttachSignature"],
        "checkSignature": view["canCheckSignature"], "recordPayment": view["canConfirmPayments"],
        "setPrepayment": view["canConfirmPayments"], "confirmPayment": view["canConfirmPayments"],
        "returnPayment": view["canConfirmPayments"], "approveCredit": view["canReviewCredit"],
        "returnCredit": view["canReviewCredit"],
        "requestCredit": view["canRequestCredit"],
    }.get(action, manager)
    if action == "requestCredit" and not permission and credit_authority(db, company, actor, row):
        raise Problem(409, "资金条件已满足，无需再次申请授信。" if view["funded"] else "本合同已有待审核的授信申请。")
    need(permission, "当前账号无权办理这项合同操作。", 403)
    need(type(data.get("revision")) is int and data["revision"] == view["revision"], "合同已更新，请刷新后再办理。", 409)
    saved = document.setdefault("preorder", {})
    total = view["contractCents"]
    at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    event = {"action": action, "by": actor.name, "at": at}
    note = string(data.get("note"), 1000)
    result = {"id": contract_id}
    if note:
        event["note"] = note
    if action == "enterOrderLines":
        need(document.get("origin") == "direct" and not document.get("lines"), "仅可补录尚无明细的直签合同。", 409)
        lines = direct_lines(data.get("lines"), total)
        need(lines, "请至少填写一项订货明细。")
        document["lines"] = lines
        reopen_contract(document)
    elif action == "setPrepayment":
        required = money_cents(data.get("amountCents"), total, "约定预付款", allow_zero=True)
        if required != view["requiredCents"]:
            saved["requiredCents"] = required
            if approval_state(document) in ("approved", "pending"):
                reopen_contract(document)
    elif action == "attachSignature":
        signed = checked_date(data.get("signedOn"), "实际签订日期")
        need(signed <= today(), "签订日期不能晚于今天。")
        need(isinstance(data.get("file"), dict), "请选择双方签章的 PDF。")
        name, mime, raw = customer_template_upload(data["file"])
        need(mime == "application/pdf", "签章件请上传 PDF。")
        need(readable_signature_pdf(raw), "签章 PDF 已损坏、加密或没有可读取的页面，请检查后重新上传。")
        file_id = str(uuid.uuid4())
        db.execute("INSERT INTO contract_signature_files VALUES(?,?,?,?,?)", (company, contract_id, file_id, name, raw))
        saved["signature"] = {"id": file_id, "name": name, "signedOn": signed, "by": actor.name, "at": at,
                              "fingerprint": preorder_fingerprint(document), "validatedBytes": len(raw)}
        document["signedOn"] = ""
    elif action == "checkSignature":
        saved["signature"].update(checkedBy=actor.name, checkedAt=at)
        document["signedOn"] = saved["signature"]["signedOn"]
    elif action in ("recordPayment", "confirmPayment", "returnPayment"):
        payments = saved.setdefault("payments", [])
        if action == "recordPayment":
            need(len(payments) < 120, "本合同已达到收款记录上限。")
            payment = {"id": str(uuid.uuid4()), "note": note, "by": actor.name, "at": at}
        else:
            # Pending entries from the previous workflow must be resolved explicitly.
            payment = next((item for item in payments if item["id"] == data.get("paymentId")), None)
            need(payment and payment["state"] == "pending", "该笔到款已经处理，请刷新。", 409)
        if action == "returnPayment":
            need(note, "请填写取消原因。")
            payment["state"] = "returned"
        else:
            amount = money_cents(data.get("amountCents"), total - view["receivedCents"], "实际到账金额")
            paid_on = checked_date(data.get("receivedOn"), "实际到账日期")
            need(paid_on <= today(), "到账日期不能晚于今天。")
            reference = string(data.get("reference"), 120)
            need(reference, "请输入银行流水号。")
            canonical = "".join(reference.split()).casefold()
            inserted = db.execute("INSERT OR IGNORE INTO contract_bank_references VALUES(?,?,?)",
                                  (company, canonical, contract_id))
            need(inserted.rowcount == 1, "此银行流水已用于确认合同预付款。", 409)
            payment.update(state="confirmed", confirmedCents=amount, bankReference=reference, confirmedOn=paid_on)
            if action == "recordPayment":
                payment.update(amountCents=amount, receivedOn=paid_on)
                payments.append(payment)
        payment.update(reviewedBy=actor.name, reviewedAt=at, reviewNote=note)
        event["paymentId"] = payment["id"]
    elif action == "requestCredit":
        amount = money_cents(data.get("amountCents"), total, "申请授信额度")
        valid = checked_date(data.get("validUntil"), "申请有效期")
        need(valid >= today() and note, "请填写尚未到期的有效期及授信理由。")
        saved["credit"] = {"state": "pending", "amountCents": amount, "requestedUntil": valid, "note": note,
                           "applicantId": actor.id,
                           "by": actor.name, "at": at, "fingerprint": preorder_fingerprint(document)}
    elif action in ("approveCredit", "returnCredit"):
        credit = view["credit"]
        need(view["creditCurrent"] and credit["state"] == "pending", "该授信已处理或合同版本变更，请刷新。", 409)
        if action == "approveCredit":
            amount = money_cents(data.get("amountCents"), credit["amountCents"], "批准授信额度")
            valid = checked_date(data.get("validUntil"), "授信有效期")
            need(today() <= valid <= credit["requestedUntil"], "有效期须在今天和申请截止日期之间。")
            credit.update(state="approved", approvedCents=amount, validUntil=valid)
        else:
            need(note, "请填写退回原因。")
            credit["state"] = "returned"
        credit.update(reviewedAt=at, reviewedBy=actor.name, reviewerId=actor.id, reviewNote=note)
    elif action == "holdOrder":
        need(view["canHold"], "签章和资金条件均通过后，暂缓下单自动失效。", 409)
        next_on = checked_date(data.get("nextOn"), "下次跟进日期")
        need(note and next_on >= today(), "请填写暂缓原因和下次跟进日期。")
        saved["hold"] = {"note": note, "nextOn": next_on, "by": actor.name, "at": at}
        event["nextOn"] = next_on
    elif action == "resumeOrder":
        need(view["hold"], "当前合同未登记暂缓。", 409)
        saved.pop("hold")
    elif action == "generateOrder":
        need(view["canGenerate"], view["orderBlockReason"] or "当前合同无法生成订单。", 409)
        due = checked_date(document.get("orderDue") or data.get("due"), "交货日期")
        source = document.get("sourceQuote", {})
        if version := source.get("versionId"):
            from quote_flow import convert_to_sales_order, current_time, get_version
            quote = get_version(db, company, owner, version)
            quantities = {line["lineId"]: line["quantity"] for line in quote["lines"]}
            order = {"due": due, "quantities": quantities, "confirmedOn": current_time()}
            if getattr(db, "trial_order_id", None):
                order["id"] = db.trial_order_id(db, company, version)
            created = convert_to_sales_order(db, company, owner, version, order,
                                             contract_id=contract_id, signed_and_paid=view["signedAndPaid"])
            order_id = created["id"]
        else:
            order_id = create_contract_order(db, company, contract_id, {**document, "orderDue": due}, owner,
                                             row["team"], signed_and_paid=view["signedAndPaid"])
        document["sourceOrderId"] = result["orderId"] = order_id
        event["orderId"] = order_id
    events = [*saved.get("events", [])[-48:], event]
    if saved.get("hold"):
        current = preorder_view(db, company, actor, row, {**document, "id": contract_id}, ())
        if current["canGenerate"]:
            saved.pop("hold")
            events.append({"action": "releaseHold", "by": "系统", "at": at, "note": "签章和资金条件均已通过"})
    saved["revision"] = view["revision"] + 1
    saved["events"] = events
    db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
               (encoded(document), company, contract_id))
    return result


def reopen_contract(document):
    review = document.get("review", {})
    document.update(status="待提交审核", signedOn="",
                    review={"state": "draft", "revision": review.get("revision", 0) + 1})
    document.pop("dispatch", None)


def record_dispatch(db, company, actor, data):
    row = get_document(db, company, string(data.get("id"), 100), actor)
    need(row["owner"] == actor.id, "仅合同负责人可登记发送。", 403)
    document = json.loads(row["snapshot"])
    need(approval_state(document) == "approved", "合同审核通过后方可发送。", 409)
    need(type(data.get("revision")) is int and data["revision"] == document["review"]["revision"],
         "合同已更新，请重新打开。", 409)
    channel, recipient = string(data.get("channel"), 20), string(data.get("recipient"), 200)
    need(channel in {"wechat", "wecom", "email", "other"} and recipient, "请选择发送渠道并填写收件人。")
    saved = document.get("dispatch")
    if saved:
        need((saved["channel"], saved["recipient"]) == (channel, recipient), "该合同已有发送记录。", 409)
        return document_view(db, company, row), False
    document["dispatch"] = {"channel": channel, "recipient": recipient,
                            "recordedAt": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
               (encoded(document), company, row["id"]))
    return {**document, "id": row["id"], "owner": row["owner"]}, True


def contract_order_ids(db, company, contract_id, document):
    ids = {row["id"] for row in db.execute(
        """SELECT id FROM quote_sales_orders WHERE company=?
           AND (direct_contract=? OR json_extract(snapshot,'$.contractNumber')=?)""",
        (company, contract_id, contract_id),
    )}
    ids.update(group["id"] for group in document.get("orderGroups", []))
    if document.get("relatedOrder") and document["relatedOrder"].get("confirmed"):
        ids.add(document["relatedOrder"]["id"])
    return sorted(ids)


def orders_complete(db, company, ids, actor):
    from fulfillment import shipping_complete
    from order_work import load
    for number in ids:
        try:
            order = load(db, company, actor, number)
        except Problem:
            return False
        if order.source.get("stage") != "closed" and not shipping_complete(order):
            return False
    return bool(ids)


def create_contract_order(db, company, contract_id, document, owner, team, *, signed_and_paid=False):
    from quote_flow import current_time, next_sales_order_id, sales_order_line
    check_business(db, company, document, allow_pending_owner=signed_and_paid)
    order = db.execute("SELECT id FROM quote_sales_orders WHERE company=? AND direct_contract=?",
                       (company, contract_id)).fetchone()
    if order:
        return order["id"]
    number = getattr(db, "trial_order_id", next_sales_order_id)(db, company)
    snapshot = {
        "origin": "direct-contract", "customer": document["customer"], "contractNumber": contract_id,
        **({"selectionId": document["selectionId"], "type": document["orderType"]} if document.get("selectionId") else {}),
        "trackingVersion": 2,
        "name": document["project"], "due": document["orderDue"], "amount": document["amount"],
        "stage": "sales", "cancelled": False, "currentNode": "",
        "lines": [sales_order_line(line) for line in document["lines"]],
        **({"customerId": document["customerId"]} if document.get("customerId") else {}),
    }
    owner_team = db.execute("SELECT team FROM office_accounts WHERE id=?", (owner,)).fetchone()
    need(owner_team and owner_team[0] == team, "合同负责人的业务组已变更，请刷新后再审核。", 409)
    db.execute("""INSERT INTO quote_sales_orders(company,id,confirmed_at,snapshot,direct_contract,
                  direct_owner,direct_team,direct_customer) VALUES(?,?,?,?,?,?,?,?)""",
               (company, number, current_time(), encoded(snapshot), contract_id, owner, team, document.get("customerId")))
    db.execute("INSERT OR IGNORE INTO quote_order_sources(company) VALUES(?)", (company,))
    import order_work
    order_work.submit_converted(db, company, number)
    return number


def can_record_signature(document):
    return (not preorder_contract(document) and not document.get("signedOn") and not document.get("completedAt")
            and approval_state(document) == "approved")


def update_terms(document, terms):
    if preorder_contract(document) and terms != document.get("terms", ""):
        document.pop("signing", None)
        document["signedOn"] = ""
    document["terms"] = terms


def list_documents(db, company, owner=None, *, team=None, actor=None):
    sql = ("SELECT d.id,d.owner,d.snapshot,a.team FROM contract_documents d "
           "LEFT JOIN office_accounts a ON a.id=d.owner WHERE d.company=?")
    rows = []
    for row in db.execute(sql + " ORDER BY d.id DESC", (company,)):
        normal_access = (owner is None or row["owner"] == owner) and (team is None or row["team"] == team)
        if not normal_access and not finance_access(db, company, actor, row, row["id"]):
            continue
        document = document_view(db, company, row)
        state = approval_state(document)
        allowed = actor is not None and (row["owner"] == actor.id)
        ids = contract_order_ids(db, company, row["id"], document)
        preorder = preorder_view(db, company, actor, row, document, ids)
        if preorder:
            document["preorderView"] = preorder
        if not normal_access:
            if not preorder or not preorder["active"]:
                continue
            document["preorderFinanceOnly"] = True
            document.pop("preorder", None)
            document.pop("lines", None)
            document.pop("terms", None)
            document.pop("sourceQuote", None)
        if ids:
            document["orderIds"] = ids
        if document.get("completedAt"):
            document["status"] = "已完成"
        elif allowed and (state == "approved" or document.get("status") == "已核对") and orders_complete(db, company, ids, actor):
            document["canComplete"] = True
        if allowed and can_record_signature(document):
            document["canSign"] = True
        rows.append({**document,
                     "canReview": normal_access and state == "pending" and contract_reviewer(actor, row["owner"], row["team"]),
                     "canEditTerms": bool(allowed and preorder and preorder["active"] and state == "approved"),
                     "canSubmit": allowed and not document.get("completedAt") and state in ("draft", "returned")})
    return rows


def review_document(db, company, actor, data):
    contract_id = string(data.get("id"), 100)
    row = db.execute("""SELECT d.owner,d.snapshot,a.team FROM contract_documents d
                     LEFT JOIN office_accounts a ON a.id=d.owner WHERE d.company=? AND d.id=?""",
                     (company, contract_id)).fetchone()
    need(row, "找不到该合同。", 404)
    document = json.loads(row["snapshot"])
    state = approval_state(document)
    review = document.get("review", {})
    action = data.get("action")
    manages = row["owner"] == actor.id
    if action == "sign":
        need(row["owner"] == actor.id, "只能确认本人负责的合同签订。", 403)
        need(can_record_signature(document), "当前合同状态无法登记签订。", 409)
        revision = review.get("revision", 0)
        need(type(data.get("revision")) is int and data["revision"] == revision, "合同已更新，请重新打开。", 409)
        from order_work import checked_date, today
        signed = checked_date(data.get("signedOn"), "实际签订日期")
        need(signed <= today(), "签订日期不能晚于今天。")
        note = string(data.get("note"), 1500)
        need(note, "请填写双方签章的确认依据。")
        at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        document.update(signedOn=signed, signing={"at": at, "by": actor.name, "actor": actor.id, "note": note},
                        review={**review, "revision": revision + 1})
        db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
                   (encoded(document), company, contract_id))
        if state == "approved":
            attach_order(db, company, contract_id, document)
        return {**document, "id": contract_id, "owner": row["owner"]}
    if action == "complete":
        need(row["owner"] == actor.id, "只能办结本人负责的合同。", 403)
        need(not document.get("completedAt"), "合同已完成。", 409)
        need(state == "approved" or document.get("status") == "已核对", "请先完成合同审核或核对。", 409)
        revision = review.get("revision", 0)
        need(type(data.get("revision")) is int and data["revision"] == revision, "合同已更新，请重新打开。", 409)
        ids = contract_order_ids(db, company, contract_id, document)
        need(orders_complete(db, company, ids, actor), "请等待所有关联订单完成后再办结合同。", 409)
        document.update(completedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                        completedBy=actor.name, review={**review, "state": state, "revision": revision + 1})
        db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
                   (encoded(document), company, contract_id))
        return {**document, "id": contract_id, "owner": row["owner"], "orderIds": ids, "status":"已完成"}
    need(not document.get("completedAt"), "合同已完成。", 409)
    if action == "editTerms":
        need(manages, "只能编辑本人负责的合同。", 403)
        reopen = state == "approved" and preorder_contract(document) and not contract_order_ids(db, company, contract_id, document)
        need(state in ("draft", "returned") or reopen, "当前合同状态无法编辑条款。", 409)
        revision = review.get("revision", 0)
        need(type(data.get("revision")) is int and data["revision"] == revision, "合同已更新，请重新打开。", 409)
        terms = string(data.get("terms"), 4000)
        if terms != document.get("terms", ""):
            update_terms(document, terms)
            if reopen:
                reopen_contract(document)
            else:
                document["review"] = {**review, "state": state, "revision": revision + 1}
        db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
                   (encoded(document), company, contract_id))
        return {**document, "id": contract_id, "owner": row["owner"]}
    if action == "submit":
        need(manages, "只能提交本人负责的合同。", 403)
        need(state in ("draft", "returned"), "合同不在可提交状态。", 409)
        new_state, label = "pending", "待审核"
    else:
        need(action in ("approve", "return"), "请选择合同审核操作。")
        need(contract_reviewer(actor, row["owner"], row["team"]), "仅有权限的主管可审核合同。", 403)
        need(state == "pending", "合同已处理，请刷新审核状态。", 409)
        if action == "approve" and converted_to_order(document):
            signature = document.get("preorder", {}).get("signature")
            need(current_signature(db, company, {**document, "id": contract_id}, signature, verify=True),
                 "合同已转单，请先由合同负责人补传当前版本的双方签章 PDF。", 409)
        new_state, label = ("approved", "已审核") if action == "approve" else ("returned", "退回修改")
        if action == "approve" and not (document.get("orderGroups") or document.get("sourceQuote", {}).get("versionId")):
            order = related_order(db, company, document)
            if document.get("sourceOrderId"):
                need(order and order[1].get("contractNumber") in (None, "", contract_id),
                     "原订单已撤销或关联合同已变更，请先核对。", 409)
            if order:
                need(not reserved_contract(db, company, order[0]), f"{order[0]} 已被其他合同选用。", 409)
            if order and amount_differs(document, order[1]):
                need(data.get("confirmOrderAmount") == "yes", "合同金额与关联订单金额不同，请先核对并确认。", 409)
    revision = review.get("revision", 0)
    need(type(data.get("revision")) is int and data["revision"] == revision, "合同已更新，请重新打开。", 409)
    if document.get("orderGroups") and action in ("submit", "approve"):
        check_contract_orders(db, company, row["owner"], contract_id, document)
    at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    note = string(data.get("note"), 2000)
    need(action != "return" or note, "请填写退回意见。")
    if action == "submit":
        updated = {"submittedAt": at, "note": note}
        if "terms" in data:
            update_terms(document, string(data["terms"], 4000))
    else:
        updated = {**review, "decidedAt": at, "reviewer": actor.name, "reason": note}
    document.update(status=label, review={**updated, "state": new_state, "revision": revision + 1})
    db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
               (encoded(document), company, contract_id))
    if new_state == "approved":
        if groups := document.get("orderGroups"):
            db.executemany("""UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.contractNumber',?)
                              WHERE company=? AND id=?""",
                           ((contract_id, company, group["id"]) for group in groups))
        else:
            attach_order(db, company, contract_id, document)
    return {**document, "id": contract_id, "owner": row["owner"]}


def review_allows_signing(db, company, contract_id):
    row = db.execute("SELECT snapshot FROM contract_documents WHERE company=? AND id=?", (company, contract_id)).fetchone()
    if not row:
        return True
    document = json.loads(row["snapshot"])
    return approval_state(document) == "approved" and not document.get("signedOn") and not document.get("completedAt")


def contract_number_taken(db, company, number):
    return db.execute(
        """SELECT 1 FROM contract_documents WHERE company=? AND id=? COLLATE NOCASE
           UNION ALL SELECT 1 FROM quote_sales_orders WHERE company=?
           AND json_extract(snapshot,'$.contractNumber')=? COLLATE NOCASE LIMIT 1""",
        (company, number, company, number),
    ).fetchone()


def new_direct_number(db, company, now):
    while True:
        number = f"{getattr(db, 'number_prefix', '')}HT-{now:%Y%m%d}-{uuid.uuid4().hex[:8].upper()}"
        reserved = db.execute("SELECT 1 FROM direct_contract_numbers WHERE company=? AND number=?",
                              (company, number)).fetchone()
        if not reserved and not contract_number_taken(db, company, number):
            return number


def reserve_direct_number(db, company, owner, data):
    need(set(data) == {"requestId"}, "请选择有效的直签合同草稿。")
    key = (company, owner, uid(data["requestId"]))
    row = db.execute("SELECT number FROM direct_contract_numbers WHERE company=? AND owner=? AND request_id=?", key).fetchone()
    if row:
        return row["number"]
    number = new_direct_number(db, company, datetime.now(timezone(timedelta(hours=8))))
    db.execute("INSERT INTO direct_contract_numbers(company,owner,request_id,number) VALUES(?,?,?,?)", (*key, number))
    return number


def create_direct(db, company, owner, name, data, *, selection_id=None, order_type=None, customer_pdf=None):
    """Record a direct contract; a new contract with an order due date creates its order on approval."""
    need("id" not in data, "直签合同编号由系统生成。")
    need(not set(data) - {"requestId", "customer", "customerId", "project", "terms", "amountCents", "lines", "orderDue", "clauseTerms"},
         "直签合同包含不支持的字段。")
    now = datetime.now(timezone(timedelta(hours=8)))
    reservation = None
    if "requestId" in data:
        key = (company, owner, uid(data["requestId"]))
        reservation = db.execute("""SELECT number,saved_digest FROM direct_contract_numbers
                                    WHERE company=? AND owner=? AND request_id=?""", key).fetchone()
        need(reservation, "合同编号尚未分配，请重新获取。", 409)
        digest = hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        if reservation["saved_digest"]:
            need(reservation["saved_digest"] == digest, "该编号已提交，请从合同列表查看。", 409)
            row = db.execute("SELECT snapshot FROM contract_documents WHERE company=? AND id=? AND owner=?",
                             (company, reservation["number"], owner)).fetchone()
            need(row, "找不到已提交的合同。", 404)
            return {**json.loads(row["snapshot"]), "id": reservation["number"], "owner": owner}, False
    customer, project = string(data.get("customer"), 200), string(data.get("project"), 300)
    need(customer, "请填写需方名称。")
    customer_id = string(data.get("customerId"), 100)
    if customer_id:
        allowed_owner = None if getattr(getattr(db, "principal", None), "can_review_quotes", False) else owner
        pending = pending_order_customer(db, company, customer_id)
        record = get_customer(db, company, customer_id, owner=None if pending else allowed_owner)
        if record.get("pendingOwner"):
            check_business(db, company, {"customerId": customer_id})
        need(normalized(record["name"]) == normalized(customer), "请选择与合同客户相符的档案。")
        customer_id = record["id"]
    order_due = None
    if "orderDue" in data:
        from order_work import checked_date
        order_due = checked_date(data["orderDue"], "交货日期")
        check_business(db, company, {"customer": customer, "customerId": customer_id})
    cents = data.get("amountCents")
    need(type(cents) is int and 0 < cents <= 99_999_999_999_999, "合同金额无效。")
    lines = direct_lines(data.get("lines", []), cents)
    need(not order_due or lines, "填写交货日期时，请至少填写一项合同明细。")
    project = project or "、".join(dict.fromkeys(line["name"] for line in lines))[:300]
    need(project, "请至少填写一项合同明细。")
    clauses = data.get("clauseTerms", {})
    need(isinstance(clauses, dict) and not set(clauses) - {"quality", "delivery", "acceptance", "payment"}, "请核对合同条款。")
    clause_terms = {key: value for key, raw in clauses.items() if (value := string(raw, 500))}
    contract_id = reservation["number"] if reservation else new_direct_number(db, company, now)
    need(not contract_number_taken(db, company, contract_id), "合同编号已存在，请核对编号。", 409)
    snapshot = {
        **({"selectionId": selection_id, "orderType": order_type} if selection_id else {}),
        "origin": "direct", "customer": customer, "project": project, "status": "待审核", "review": pending_review(),
        "ownerName": name, "amount": cents / 100, "amountCents": cents, "signedOn": "",
        "generatedOn": now.isoformat(timespec="seconds"), "terms": string(data.get("terms"), 4000),
        "lines": lines, "reviewIssues": [],
        **({"clauseTerms": clause_terms} if clause_terms else {}),
        **({"orderDue": order_due} if order_due else {}),
        **({"customerId": customer_id} if customer_id else {}),
    }
    if customer_pdf:
        snapshot.update(template="customer", customerTemplate={"name": customer_pdf[0], "size": len(customer_pdf[2])})
    content = encoded(snapshot)
    db.execute("INSERT INTO contract_documents(company,id,owner,source_sha256,snapshot) VALUES(?,?,?,?,?)",
               (company, contract_id, owner, hashlib.sha256(content.encode()).hexdigest(), content))
    if customer_pdf:
        db.execute("INSERT INTO contract_template_files(company,contract_id,name,mime,content) VALUES(?,?,?,?,?)",
                   (company, contract_id, *customer_pdf))
    if reservation:
        db.execute("""UPDATE direct_contract_numbers SET saved_digest=?
                      WHERE company=? AND owner=? AND request_id=?""", (digest, *key))
    return {**snapshot, "id": contract_id, "owner": owner}, True


def import_documents(db, company, manifest):
    need(isinstance(manifest, dict)
         and manifest.get("documentType") == "sales-order-source-candidates-not-an-import-file"
         and isinstance(manifest.get("candidates"), list), "合同资料清单格式无效。")
    seen = set()
    for item in manifest["candidates"]:
        need(isinstance(item, dict) and item.get("recordKind") == "CONTRACT_DOCUMENT_NOT_VERIFIED_SALES_ORDER",
             "清单须包含待核对的合同资料。")
        contract_id = string(item.get("contractNumber"), 100)
        customer = string(item.get("customer"), 200)
        need(contract_id and customer, "合同编号和客户不能为空。")
        need(contract_id not in seen, "清单中存在重复的合同编号。")
        seen.add(contract_id)
        need(not db.execute("SELECT 1 FROM contract_documents WHERE company=? AND id=? COLLATE NOCASE "
                            "AND json_extract(snapshot,'$.origin')='direct'", (company, contract_id)).fetchone(),
             "合同编号已用于直签合同，不能覆盖。", 409)
        amount = item.get("contractAmountCents")
        need(type(amount) is int and 0 <= amount <= 9_007_199_254_740_991, "合同金额无效。")
        source = item.get("source")
        need(isinstance(source, dict), "合同来源无效。")
        digest = string(source.get("sha256"), 64).lower()
        need(re.fullmatch(r"[0-9a-f]{64}", digest), "合同来源校验值无效。")
        issues = item.get("reviewIssues", [])
        need(isinstance(issues, list), "合同核对备注无效。")
        snapshot = {
            "customer": customer,
            "project": string(item.get("projectAsWritten"), 300),
            "status": "待核对",
            "amount": amount / 100,
            "sourceQuoteNumber": string(item.get("sourceQuoteNumber"), 100),
            "reviewIssues": [string(issue, 500) for issue in issues],
        }
        db.execute(
            """INSERT INTO contract_documents(company,id,source_sha256,snapshot) VALUES(?,?,?,?)
               ON CONFLICT(company,id) DO UPDATE SET source_sha256=excluded.source_sha256,snapshot=excluded.snapshot""",
            (company, contract_id, digest, encoded(snapshot)),
        )
