"""Sales opportunities and links to actual quotes and orders."""
import json
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from urllib.parse import urlsplit

from customers import normalized
from tracking_fields import inquiry, local_datetime
from workspace_common import encoded, need, string, uid


BASE = "/api/opportunities"
SCHEMA = """
CREATE TABLE IF NOT EXISTS sales_opportunities(
    company TEXT NOT NULL, id TEXT NOT NULL, owner TEXT NOT NULL,
    customer_key TEXT NOT NULL, project_key TEXT NOT NULL, revision INTEGER NOT NULL,
    snapshot TEXT NOT NULL, PRIMARY KEY(company,id)
);
CREATE TABLE IF NOT EXISTS sales_opportunity_quotes(
    company TEXT NOT NULL, opportunity_id TEXT NOT NULL, quote_id TEXT NOT NULL,
    PRIMARY KEY(company,quote_id),
    FOREIGN KEY(company,opportunity_id) REFERENCES sales_opportunities(company,id),
    FOREIGN KEY(quote_id) REFERENCES quotes(id)
);
CREATE INDEX IF NOT EXISTS sales_opportunity_quotes_by_opportunity
    ON sales_opportunity_quotes(company,opportunity_id);
CREATE TABLE IF NOT EXISTS sales_opportunity_choices(
    company TEXT NOT NULL, owner TEXT NOT NULL, field TEXT NOT NULL,
    choice_key TEXT NOT NULL, label TEXT NOT NULL,
    PRIMARY KEY(company,owner,field,choice_key)
);
"""
OPEN_STAGES = {"intent", "qualified"}


def require_text(data, key, name, limit):
    value = string(data.get(key), limit)
    need(value, f"请填写{name}。")
    return value


def remember_choice(db, company, owner, field, label):
    key = (company, owner, field, normalized(label))
    db.execute("""INSERT INTO sales_opportunity_choices(company,owner,field,choice_key,label)
                  VALUES(?,?,?,?,?) ON CONFLICT(company,owner,field,choice_key) DO NOTHING""", (*key, label))
    return db.execute("""SELECT label FROM sales_opportunity_choices
                         WHERE company=? AND owner=? AND field=? AND choice_key=?""", key).fetchone()["label"]


def amount_cents(raw):
    if raw is None or raw == "":
        return None
    raw = string(raw, 18)
    need(re.fullmatch(r"[0-9]{1,12}(?:\.[0-9]{1,2})?", raw), "请输入有效的预计金额。")
    try:
        amount = Decimal(raw)
    except InvalidOperation:
        need(False, "请输入有效的预计金额。")
    need(amount.is_finite() and 0 <= amount <= Decimal("999999999999.99")
         and amount * 100 == (amount * 100).to_integral_value(), "预计金额最多两位小数。")
    return int(amount * 100)


def owned_quotes(db, company, owner):
    return db.execute("""SELECT q.id,q.code,q.header,l.opportunity_id FROM quotes q
                         LEFT JOIN sales_opportunity_quotes l ON l.company=q.company AND l.quote_id=q.id
                         WHERE q.company=? AND q.owner=? ORDER BY q.code DESC""", (company, owner))


def quote_identity(row):
    header = json.loads(row["header"])
    bid = header.get("bid") or {}
    return {"id": row["id"], "code": row["code"], "customer": header.get("customer") or "",
            "subject": header.get("subject") or "", "opportunityId": row["opportunity_id"],
            "inquiryType": header.get("inquiryType"),
            "pendingBidDeadline": bid.get("deadline") if not bid.get("submitted") and not bid.get("result") else None,
            "pendingBidOpening": bid.get("opening") if not bid.get("result") else None}


def quote_lifecycle(db, company, quote):
    record = db.execute("""SELECT v.id,v.number,v.snapshot,
                                  (SELECT d.occurred_at FROM quote_dispatches d WHERE d.company=v.company AND d.version_id=v.id) AS sent,
                                  (SELECT f.outcome FROM quote_followups f WHERE f.company=v.company AND f.version_id=v.id
                                   AND f.line_id IS NULL AND f.outcome IN ('won','lost') ORDER BY f.rowid DESC LIMIT 1) AS outcome
                           FROM quote_versions v WHERE v.company=? AND v.quote_id=?
                           ORDER BY sent IS NOT NULL DESC, v.number DESC LIMIT 1""", (company, quote["id"])).fetchone()
    order = db.execute("""SELECT o.id,o.snapshot FROM quote_sales_orders o JOIN quote_versions v ON v.id=o.version_id AND v.company=o.company
                          WHERE o.company=? AND v.quote_id=? AND NOT coalesce(json_extract(o.snapshot,'$.cancelled'),0)
                          ORDER BY o.confirmed_at DESC,o.id LIMIT 1""", (company, quote["id"])).fetchone()
    number = json.loads(order["snapshot"]).get("contractNumber") if order else None
    documents = db.execute("""SELECT d.snapshot FROM contract_documents d
                               WHERE d.company=? AND (d.id=? OR json_extract(d.snapshot,'$.sourceQuote.quoteId')=?)""",
                           (company, number, quote["id"]))
    from contracts import approval_state
    signed = any(document.get("signedOn") and approval_state(document) == "approved"
                 for document in (json.loads(row["snapshot"]) for row in documents))
    return {**quote, "version": f"V{record['number']}" if record else "",
            "quoteAmountCents": json.loads(record["snapshot"]).get("amountCents") if record else None,
            "sent": bool(record and record["sent"]), "sentAt": record["sent"] if record else None,
            "outcome": record["outcome"] if record else None,
            "orderId": order["id"] if order else None, "signed": signed}


def projection(db, company, row, quote_rows=None):
    record = json.loads(row["snapshot"])
    links = quote_rows if quote_rows is not None else owned_quotes(db, company, row["owner"])
    quotes = sorted((quote_lifecycle(db, company, quote_identity(q)) for q in links if q["opportunity_id"] == row["id"]),
                    key=lambda quote: (quote["sentAt"] or "", quote["code"]), reverse=True)
    stage = record["stage"]
    if any(q["signed"] for q in quotes):
        stage = "won"
    elif stage != "lost":
        if any(q["sent"] and q["outcome"] == "won" for q in quotes):
            stage = "confirmed"
        elif any(q["sent"] and q["outcome"] != "lost" for q in quotes):
            stage = "quoted"
    effective = next((q["quoteAmountCents"] for q in quotes
                      if q["sent"] and q["outcome"] != "lost" and q["quoteAmountCents"] is not None), None)
    return {**record, "id": row["id"], "owner": row["owner"], "revision": row["revision"],
            "stage": stage, "quotes": quotes, "quotedAmountCents": effective,
            "amountCents": effective if effective is not None else record.get("estimateCents")}


def list_records(db, company, actor):
    sql = """SELECT s.*,a.name AS owner_name FROM sales_opportunities s
             LEFT JOIN office_accounts a ON a.id=s.owner WHERE s.company=?"""
    if actor.can_review_quotes and actor.team:
        params = (company, actor.id, actor.team)
        sql += " AND (s.owner=? OR a.team=?)"
    else:
        params = (company, actor.id)
        sql += " AND s.owner=?"
    owner_quotes = {actor.id: owned_quotes(db, company, actor.id).fetchall()}
    records = []
    for row in db.execute(sql, params):
        if row["owner"] not in owner_quotes:
            owner_quotes[row["owner"]] = owned_quotes(db, company, row["owner"]).fetchall()
        records.append({**projection(db, company, row, owner_quotes[row["owner"]]),
                        "ownerName": row["owner_name"], "canEdit": row["owner"] == actor.id})
    choices = {"kind": [], "followupStage": []}
    for choice in db.execute("""SELECT field,label FROM sales_opportunity_choices
                                WHERE company=? AND owner=? ORDER BY choice_key""", (company, actor.id)):
        choices[choice["field"]].append(choice["label"])
    return {"records": sorted(records, key=lambda item: (item["updated"], item["id"]), reverse=True), "choices": choices,
            "quotes": [quote_identity(q) for q in owner_quotes[actor.id]]}


def has_sales_order(db, company, customer_key):
    for order in db.execute("""SELECT snapshot FROM quote_sales_orders WHERE company=?
                               AND NOT coalesce(json_extract(snapshot,'$.cancelled'),0)""", (company,)):
        customer = json.loads(order["snapshot"]).get("customer") or ""
        if normalized(customer) == customer_key:
            return True
    return False


def public_tender(data):
    url = require_text(data, "tenderUrl", "招标公告链接", 2000)
    try:
        parsed = urlsplit(url)
        valid_url = (parsed.scheme in ("http", "https") and parsed.hostname and parsed.username is None
                     and not re.search(r"[\s\x00-\x1f\x7f\\]", url))
        parsed.port
    except ValueError:
        valid_url = False
    need(valid_url, "请填写有效的 HTTP 或 HTTPS 招标公告链接。")
    deadline = local_datetime(data.get("tenderDeadline"), "截标时间", required=True)
    opening = local_datetime(data.get("tenderOpening"), "开标时间")
    need(not opening or deadline <= opening, "开标时间不能早于截标时间。")
    return {"url": url, "deadline": deadline, "opening": opening}


def record_change(record, label, note, actor_name):
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    record["updated"] = now
    record["history"].append({"label": label, "note": note, "at": now, "by": actor_name})


def link_created_quote(db, company, owner, opportunity_id, quote, actor_name):
    row = db.execute("SELECT * FROM sales_opportunities WHERE company=? AND id=? AND owner=?",
                     (company, opportunity_id, owner)).fetchone()
    need(row, "找不到本人负责的商机。", 404)
    need(projection(db, company, row)["stage"] not in ("won", "lost"), "商机已结案。", 409)
    need(normalized(quote["customer"]) == row["customer_key"], "询单与商机的客户不一致。", 409)
    record = json.loads(row["snapshot"])
    is_tender = record.get("publicTender") or record.get("inquiryType") == "投标"
    need(not is_tender or quote.get("inquiryType") == "投标", "请从此商机建立投标询单。", 409)
    db.execute("INSERT INTO sales_opportunity_quotes VALUES(?,?,?)", (company, opportunity_id, quote["id"]))
    label = "确认参投并关联询单" if is_tender else "关联询单"
    record_change(record, label, quote["code"], actor_name)
    db.execute("""UPDATE sales_opportunities SET revision=revision+1,snapshot=? WHERE company=? AND id=?""",
               (encoded(record), company, opportunity_id))


def save(db, company, actor, data):
    action = data.get("action")
    need(action in ("create", "update", "link", "unlink", "lost"), "请选择商机操作。")
    creating = action == "create"
    opportunity_id = "SJ-" + uuid.uuid4().hex[:12].upper() if creating else string(data.get("id"), 100)
    if creating:
        record, revision = {"stage": "intent", "history": []}, 0
    else:
        row = db.execute("SELECT * FROM sales_opportunities WHERE company=? AND id=? AND owner=?",
                         (company, opportunity_id, actor.id)).fetchone()
        need(row, "找不到本人负责的商机。", 404)
        revision = row["revision"]
        need(type(data.get("revision")) is int and data["revision"] == revision, "商机已有更新，请刷新。", 409)
        record = json.loads(row["snapshot"])
        need(projection(db, company, row)["stage"] not in ("won", "lost"), "商机已结案。", 409)
    label, note = "登记商机", ""
    if action in ("create", "update"):
        was_public_tender = bool(record.get("publicTender"))
        source_type = data.get("sourceType")
        if source_type is not None:
            need(source_type in ("general", "publicTender"), "请选择有效的线索来源。")
            if source_type == "publicTender":
                record["publicTender"] = public_tender(data)
            else:
                record.pop("publicTender", None)
        customer_label = "招标单位" if record.get("publicTender") else "客户名称"
        customer = require_text(data, "customer", customer_label, 200)
        project = require_text(data, "project", "产品", 200)
        kind = require_text(data, "kind", "意向类型", 50)
        followup_stage = None
        if "stage" in data and "followupStage" not in data:
            stage = string(data["stage"], 50)
            need(stage in OPEN_STAGES, "请选择有效的跟进阶段。")
            record["stage"] = stage
        else:
            followup_stage = require_text(data, "followupStage", "跟进阶段", 50)
        if "nextOn" in data:
            due = string(data.get("nextOn"), 10)
            try:
                need(not due or date.fromisoformat(due).isoformat() == due, "下次跟进日期格式无效。")
            except ValueError:
                need(False, "下次跟进日期格式无效。")
            record["nextOn"] = due
        bid = {key: data[name] for key, name in (("deadline", "bidDeadline"), ("opening", "bidOpening"),
               ("submitted", "bidSubmitted"), ("result", "bidResult"), ("lossReason", "bidLossReason")) if name in data}
        if data.get("inquiryType") or bid:
            record.update(inquiry({"inquiryType": data.get("inquiryType"), "bid": bid}, record))
        if "estimate" in data:
            record["estimateCents"] = amount_cents(data["estimate"])
        customer_key, project_key = normalized(customer), normalized(project)
        if not record.get("publicTender") and (creating or was_public_tender or customer_key != row["customer_key"]):
            need(not has_sales_order(db, company, customer_key), "该客户已有正式订单，请按现有客户业务办理。", 409)
        if not creating and customer_key != row["customer_key"]:
            need(not db.execute("SELECT 1 FROM sales_opportunity_quotes WHERE company=? AND opportunity_id=?",
                                (company, opportunity_id)).fetchone(), "请先解除报价关联，再调整客户。", 409)
        for existing in db.execute("""SELECT * FROM sales_opportunities WHERE company=? AND customer_key=? AND project_key=?
                                      AND id!=?""", (company, customer_key, project_key, opportunity_id)):
            need(projection(db, company, existing)["stage"] in ("won", "lost"), "该客户已有同产品的在跟商机。", 409)
        if followup_stage:
            kind = remember_choice(db, company, actor.id, "kind", kind)
            record["followupStage"] = remember_choice(db, company, actor.id, "followupStage", followup_stage)
        record.update(customer=customer, project=project, kind=kind,
                      source=string(data.get("source"), 150), details=string(data.get("details"), 2000))
        note = string(data.get("note"), 1500)
        if not creating:
            label = "更新跟进"
    elif action in ("link", "unlink"):
        quote_id = uid(data.get("quoteId"))
        quote = next((quote_identity(q) for q in owned_quotes(db, company, actor.id) if q["id"] == quote_id), None)
        need(quote and normalized(quote["customer"]) == row["customer_key"], "请选择本人负责且客户一致的报价。", 409)
        if action == "link":
            need(quote["opportunityId"] in (None, opportunity_id), "该报价已关联其他商机。", 409)
            if quote["opportunityId"] is None:
                db.execute("INSERT INTO sales_opportunity_quotes VALUES(?,?,?)", (company, opportunity_id, quote_id))
            label = "关联报价"
        else:
            need(quote["opportunityId"] == opportunity_id, "此报价已解除关联。", 409)
            db.execute("DELETE FROM sales_opportunity_quotes WHERE company=? AND quote_id=?", (company, quote_id))
            label = "解除报价关联"
        note = quote["code"]
    elif action == "lost":
        note = require_text(data, "reason", "失标原因", 1500)
        record.update(stage="lost", lossReason=note)
        label = "登记失标"
    record_change(record, label, note, actor.name)
    if creating:
        db.execute("INSERT INTO sales_opportunities VALUES(?,?,?,?,?,?,?)",
                   (company, opportunity_id, actor.id, normalized(record["customer"]), normalized(record["project"]),
                    revision, encoded(record)))
    else:
        db.execute("""UPDATE sales_opportunities SET customer_key=?,project_key=?,revision=revision+1,snapshot=?
                      WHERE company=? AND id=?""",
                   (normalized(record["customer"]), normalized(record["project"]), encoded(record), company, opportunity_id))
    return {"id": opportunity_id}
