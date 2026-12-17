"""Contract documents awaiting verification, independent of sales orders."""

import base64
import hashlib
import io
import json
import re
import uuid
from decimal import Decimal, ROUND_HALF_UP
import zipfile
from datetime import date, datetime, timedelta, timezone

from customers import check_business, get as get_customer, normalized
from workspace_common import Problem, encoded, need, string

BASE = "/api/contracts"
REVIEW = BASE + "/review"
FROM_ORDER = BASE + "/from-order"
EXPORT = BASE + "/export"
DISPATCH = BASE + "/dispatch"
CUSTOMER_TEMPLATE = BASE + "/customer-template"
MAX_TEMPLATE_BYTES = 10 * 1024 * 1024
MAX_TEMPLATE_REQUEST = 14 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS contract_documents(
    company TEXT NOT NULL, id TEXT NOT NULL, owner TEXT, source_sha256 TEXT NOT NULL,
    snapshot TEXT NOT NULL, PRIMARY KEY(company,id)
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
"""


def template_input(data):
    need(not (data.keys() - {"template", "customerTemplate"}), "合同模板包含不支持的字段。")
    mode = data.get("template", "company")
    need(mode in ("company", "customer"), "请选择合同模板。")
    upload = data.get("customerTemplate")
    if mode == "company":
        need(upload is None, "使用公司模板时无需上传客户文件。")
        return mode, None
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
    return mode, (name, mime, content)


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


def save_order_contract(db, company, owner, order_id, order_ids, contract_id=None, revision=None, project=None):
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
        contract_id = "HT-" + str(uuid.uuid4()).upper()
        document.update(customer=order_values(primary_row).get("customer", ""),
                        project=string(project, 300) or primary["project"], status="待提交审核", template="company", origin="orders",
                        ownerName=json.loads(primary_row["header"]).get("owner") or owner,
                        generatedOn=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                        review={"state": "draft", "revision": 0}, reviewIssues=[])
        db.execute("INSERT INTO contract_documents(company,id,owner,source_sha256,snapshot) VALUES(?,?,?,?,?)",
                   (company, contract_id, owner, hashlib.sha256(encoded(groups).encode()).hexdigest(), encoded(document)))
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


def create_contract_order(db, company, contract_id, document, owner, team):
    from quote_flow import current_time, next_sales_order_id, sales_order_line
    check_business(db, company, document)
    order = db.execute("SELECT id FROM quote_sales_orders WHERE company=? AND direct_contract=?",
                       (company, contract_id)).fetchone()
    if order:
        return order["id"]
    number = next_sales_order_id(db, company)
    snapshot = {
        "origin": "direct-contract", "customer": document["customer"], "contractNumber": contract_id,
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
    return number


def list_documents(db, company, owner=None, *, team=None, actor=None):
    sql = ("SELECT d.id,d.owner,d.snapshot,a.team FROM contract_documents d "
           "LEFT JOIN office_accounts a ON a.id=d.owner WHERE d.company=?")
    params = (company,)
    if owner is not None:
        sql += " AND d.owner=?"
        params += (owner,)
    if team is not None:
        sql += " AND a.team=?"
        params += (team,)
    rows = []
    for row in db.execute(sql + " ORDER BY d.id DESC", params):
        document = document_view(db, company, row)
        state = approval_state(document)
        allowed = actor is not None and row["owner"] == actor.id
        ids = contract_order_ids(db, company, row["id"], document)
        if ids:
            document["orderIds"] = ids
        if document.get("completedAt"):
            document["status"] = "已完成"
        elif allowed and (state == "approved" or document.get("status") == "已核对") and orders_complete(db, company, ids, actor):
            document["canComplete"] = True
        rows.append({**document,
                     "canReview": state == "pending" and contract_reviewer(actor, row["owner"], row["team"]),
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
        need(row["owner"] == actor.id, "只能编辑本人负责的合同。", 403)
        need(state in ("draft", "returned"), "仅待提交或已退回的合同可编辑条款。", 409)
        revision = review.get("revision", 0)
        need(type(data.get("revision")) is int and data["revision"] == revision, "合同已更新，请重新打开。", 409)
        document.update(terms=string(data.get("terms"), 4000), review={**review, "state": state, "revision": revision + 1})
        db.execute("UPDATE contract_documents SET snapshot=? WHERE company=? AND id=?",
                   (encoded(document), company, contract_id))
        return {**document, "id": contract_id, "owner": row["owner"]}
    if action == "submit":
        need(row["owner"] == actor.id, "只能提交本人负责的合同。", 403)
        need(state in ("draft", "returned"), "合同不在可提交状态。", 409)
        new_state, label = "pending", "待审核"
    else:
        need(action in ("approve", "return"), "请选择合同审核操作。")
        need(contract_reviewer(actor, row["owner"], row["team"]), "仅同组销售主管可审核他人提交的合同。", 403)
        need(state == "pending", "合同已处理，请刷新审核状态。", 409)
        new_state, label = ("approved", "已审核") if action == "approve" else ("returned", "退回修改")
        if action == "approve" and not document.get("orderGroups"):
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
            document["terms"] = string(data["terms"], 4000)
    else:
        updated = {**review, "decidedAt": at, "reviewer": actor.name, "reason": note}
    document.update(status=label, review={**updated, "state": new_state, "revision": revision + 1})
    if new_state == "approved" and document.get("origin") == "direct" and document.get("orderDue"):
        document["sourceOrderId"] = create_contract_order(db, company, contract_id, document, row["owner"], row["team"])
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
    return not row or approval_state(json.loads(row["snapshot"])) == "approved"


def create_direct(db, company, owner, name, data):
    """Record a direct contract; a new contract with an order due date creates its order on approval."""
    need(not set(data) - {"id", "customer", "customerId", "project", "signedOn", "terms", "amountCents", "lines", "orderDue"},
         "直签合同包含不支持的字段。")
    now = datetime.now(timezone(timedelta(hours=8)))
    contract_id = string(data.get("id"), 100) or f"HT-{now:%Y%m%d}-{uuid.uuid4().hex[:8].upper()}"
    need(contract_id.isprintable(), "合同编号中不能包含控制字符。")
    customer, project = string(data.get("customer"), 200), string(data.get("project"), 300)
    need(customer and project, "请填写客户和合同项目。")
    customer_id = string(data.get("customerId"), 100)
    if customer_id:
        allowed_owner = None if getattr(getattr(db, "principal", None), "can_review_quotes", False) else owner
        record = get_customer(db, company, customer_id, owner=allowed_owner)
        need(normalized(record["name"]) == normalized(customer), "请选择与合同客户相符的档案。")
        customer_id = record["id"]
    order_due = None
    if "orderDue" in data:
        from order_work import checked_date
        order_due = checked_date(data["orderDue"], "承诺交期")
        check_business(db, company, {"customer": customer, "customerId": customer_id})
    signed = string(data.get("signedOn"), 10)
    if signed:
        try:
            day = date.fromisoformat(signed)
        except ValueError:
            need(False, "签订日期无效。")
        need(day.isoformat() == signed and day <= now.date(), "请填写有效的实际签订日期。")
    cents = data.get("amountCents")
    need(type(cents) is int and 0 < cents <= 99_999_999_999_999, "合同金额无效。")
    items = data.get("lines", [])
    need(isinstance(items, list) and len(items) <= 100, "合同明细最多可填 100 项。")
    lines = []
    for item in items:
        need(isinstance(item, dict), "请核对合同明细。")
        product, unit = string(item.get("name"), 200), string(item.get("unit"), 20)
        qty, price = item.get("quantity"), item.get("unitPriceCents")
        need(product and unit and type(qty) is int and 0 < qty <= 1_000_000
             and type(price) is int and 0 <= price <= cents, "请核对产品名称、数量、单位和单价。")
        lines.append({"name": product, "specification": string(item.get("specification"), 300),
                      "quantity": qty, "unit": unit, "unitPriceCents": price, "amountCents": qty * price})
    need(not order_due or lines, "自动生成销售订单需要至少一项合同明细。")
    need(not lines or sum(item["amountCents"] for item in lines) == cents, "明细合计与合同金额不一致。")
    exists = db.execute(
        """SELECT 1 FROM contract_documents WHERE company=? AND id=? COLLATE NOCASE
           UNION ALL SELECT 1 FROM quote_sales_orders WHERE company=?
           AND json_extract(snapshot,'$.contractNumber')=? COLLATE NOCASE LIMIT 1""",
        (company, contract_id, company, contract_id),
    ).fetchone()
    need(not exists, "合同编号已存在，请核对编号。", 409)
    snapshot = {
        "origin": "direct", "customer": customer, "project": project, "status": "待审核", "review": pending_review(),
        "ownerName": name, "amount": cents / 100, "amountCents": cents, "signedOn": signed,
        "generatedOn": now.isoformat(timespec="seconds"), "terms": string(data.get("terms"), 4000),
        "lines": lines, "reviewIssues": [],
        **({"orderDue": order_due} if order_due else {}),
        **({"customerId": customer_id} if customer_id else {}),
    }
    content = encoded(snapshot)
    db.execute("INSERT INTO contract_documents(company,id,owner,source_sha256,snapshot) VALUES(?,?,?,?,?)",
               (company, contract_id, owner, hashlib.sha256(content.encode()).hexdigest(), content))
    return {**snapshot, "id": contract_id, "owner": owner}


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
