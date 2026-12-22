"""Quotation management over the existing quote, version, and account records."""

import hashlib
import json
import math
import re
import uuid
from datetime import datetime, timezone

import customers
import quote_flow
from workspace_common import Problem, encoded, need, string, uid


BASE = "/api/workspace/quote-ledger"
ACTIONS = {"trash": ("active", "trash", "移入回收站"),
           "restore": ("trash", "active", "恢复草稿"),
           "archive": ("active", "archived", "归档报价"),
           "unarchive": ("archived", "active", "移出归档")}
SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_ledger_states(
    quote_id TEXT PRIMARY KEY REFERENCES quotes(id),
    state TEXT NOT NULL CHECK(state IN ('active','trash','archived')),
    revision INTEGER NOT NULL, changed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_ledger_events(
    id INTEGER PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id),
    actor TEXT NOT NULL, action TEXT NOT NULL, before_value TEXT NOT NULL,
    after_value TEXT NOT NULL, recorded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS quote_ledger_events_quote ON quote_ledger_events(quote_id,id);
CREATE TABLE IF NOT EXISTS quote_ledger_field_changes(
    event INTEGER PRIMARY KEY REFERENCES quote_ledger_events(id) ON DELETE CASCADE,
    changes TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_retired_numbers(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, code TEXT NOT NULL,
    actor TEXT NOT NULL, retired_at TEXT NOT NULL, UNIQUE(company,code)
);
"""


def code_taken(db, company, code):
    return bool(db.execute("""SELECT 1 FROM quotes WHERE company=? AND code=?
        UNION ALL SELECT 1 FROM quote_retired_numbers WHERE company=? AND code=? LIMIT 1""",
        (company, code, company, code)).fetchone())


def highest_number(db, company):
    return db.execute("""SELECT MAX(CAST(substr(code,2) AS INTEGER)) FROM (
        SELECT code FROM quotes WHERE company=?
        UNION ALL SELECT code FROM quote_retired_numbers WHERE company=?)""",
        (company, company)).fetchone()[0] or 0


def scope(db, team_access):
    if not team_access:
        return "q.owner=?", (db.owner,)
    if not db.principal or db.principal.role == "admin":
        return "1=1", ()
    return """(q.owner=? OR EXISTS(SELECT 1 FROM office_quote_teams g
              WHERE g.quote_id=q.id AND g.team=?))""", (db.owner, db.principal.team)


def record(db, company, quote_id, team_access):
    allowed, values = scope(db, team_access)
    row = db.execute(
        f"""SELECT q.*, COALESCE(s.state,'active') AS state, COALESCE(s.revision,0) AS ledger_revision,
                   s.changed_at FROM quotes q LEFT JOIN quote_ledger_states s ON s.quote_id=q.id
            WHERE q.company=? AND q.id=? AND {allowed}""", (company, uid(quote_id), *values),
    ).fetchone()
    need(row, "找不到可访问的报价。", 404)
    return row


def quote_version_rows(db, company, quote_id):
    return db.execute(
        """SELECT v.*,q.code,q.owner,q.header FROM quote_versions v JOIN quotes q ON q.id=v.quote_id
           WHERE v.company=? AND v.quote_id=? ORDER BY v.number DESC""", (company, quote_id),
    ).fetchall()


def order_record(db, company, version_id):
    return db.execute(
        """SELECT id FROM quote_sales_orders WHERE company=? AND version_id=?
           AND json_extract(snapshot,'$.cancelled')=0 ORDER BY confirmed_at DESC LIMIT 1""",
        (company, version_id),
    ).fetchone()


def card(db, row, *, versions=None):
    header = json.loads(row["header"])
    if versions is None:
        versions = quote_version_rows(db, row["company"], row["id"])
    latest_version = quote_flow.version_view(db, versions[0]) if versions else None
    fields = db.execute(
        "SELECT id,fields,status,updated FROM lines WHERE quote_id=? ORDER BY ordinal", (row["id"],),
    ).fetchall()
    review = None
    if not versions:
        review = db.execute(
            """SELECT version,round,reason,submitted_at,submitted_snapshot,returned_at FROM quote_review_rounds
               WHERE quote_id=? ORDER BY round DESC LIMIT 1""", (row["id"],),
        ).fetchone()
    draft_stage = "costing" if fields and all(line["status"] == "submitted" for line in fields) else "selection"
    sent = latest_version and latest_version["dispatch"]
    stage = ("sent" if sent else "approved") if latest_version else (
        ("approval" if review["submitted_at"] else "revision") if review else draft_stage)
    approved_order = order_record(db, row["company"], latest_version["id"]) if latest_version else None
    submitted = json.loads(review["submitted_snapshot"]) if review and review["submitted_snapshot"] else None
    freight = submitted.get("freightCents", 0) if submitted else 0
    amount = quote_flow.review_total(submitted["lines"], freight) if submitted else None
    return {
        "id": row["id"], "code": row["code"], "ownerId": row["owner"],
        "owner": header.get("owner") or row["owner"],
        "customer": header.get("customer", ""), "subject": header.get("subject", ""),
        "createdAt": header.get("createdAt", ""), "firstLineId": fields[0]["id"] if fields else None,
        "lineCount": len(fields), "stage": stage,
        "customerAlias": customers.report_profile(db, row["company"], header.get("customerId"))["alias"],
        "cabinetQuantity": quote_flow.cabinet_quantity([json.loads(line["fields"]) for line in fields]),
        "amountCents": amount, "version": review["version"] if review else None,
        **({"freightCents": freight} if freight else {}),
        **({"productFreightCents": submitted["productFreightCents"]}
           if submitted and submitted.get("productFreightCents") else {}),
        "submittedAt": review["submitted_at"] if review else None,
        "updated": (latest_version["approvedAt"] if latest_version else
                    (review["submitted_at"] or review["returned_at"]) if review else
                    max((line["updated"] for line in fields), default=header.get("createdAt", ""))),
        "approved": latest_version, "salesOrder": approved_order["id"] if approved_order else None,
    }


def state_view(db, company, team_access):
    allowed, values = scope(db, team_access)
    rows = db.execute(
        f"""SELECT q.*,s.state,s.changed_at FROM quote_ledger_states s JOIN quotes q ON q.id=s.quote_id
            WHERE q.company=? AND s.state<>'active' AND {allowed} ORDER BY s.changed_at DESC,q.code""",
        (company, *values),
    )
    return [{**card(db, row), "state": row["state"], "changedAt": row["changed_at"]} for row in rows]


def detail(db, company, team_access, quote_id, version_id=None):
    row = record(db, company, quote_id, team_access)
    versions = quote_version_rows(db, company, row["id"])
    summary = card(db, row, versions=versions)
    publication = next((item for item in versions if item["id"] == version_id), None)
    if version_id:
        need(publication, "这张报价中找不到该版本。", 404)
    elif versions:
        publication = versions[0]
    if publication:
        snapshot = quote_flow.version_view(db, publication, detail=True)
        lines = [{"key": line["lineId"], "name": line["name"], "quantity": line["quantity"], "unit": line["unit"],
                  "specification": line.get("specification"), "drawing": line.get("drawing"),
                  "unitPriceCents": line.get("unitPriceCents")} for line in snapshot["lines"]]
        related = order_record(db, company, publication["id"])
        summary.update(approved=snapshot, salesOrder=related["id"] if related else None,
                       stage="sent" if snapshot["dispatch"] else "approved")
    elif row["owner"] == db.owner:
        lines = []
        for item in db.execute("SELECT id,fields,seed FROM lines WHERE quote_id=? ORDER BY ordinal", (row["id"],)):
            seed, fields = json.loads(item["seed"]), json.loads(item["fields"])
            lines.append({"key": item["id"], "name": seed["name"], "quantity": fields.get("quantity") or seed["quantity"],
                          "unit": fields.get("unit") or seed["unit"]})
    else:
        lines = []
    return {**summary, "state": row["state"], "changedAt": row["changed_at"], "lines": lines,
            "versions": [{"id": version["id"], "label": "V" + str(version["number"])} for version in versions]}


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def log(db, quote_id, action, before, after, *, changes=None):
    event = db.execute(
        """INSERT INTO quote_ledger_events(quote_id,actor,action,before_value,after_value,recorded_at)
           VALUES(?,?,?,?,?,?)""", (quote_id, db.owner, action, before, after, timestamp()),
    )
    if changes:
        db.execute("INSERT INTO quote_ledger_field_changes VALUES(?,?)", (event.lastrowid, encoded(changes)))


def change_state(db, quote_id, state):
    db.execute(
        """INSERT INTO quote_ledger_states(quote_id,state,revision,changed_at) VALUES(?,?,1,?)
           ON CONFLICT(quote_id) DO UPDATE SET state=excluded.state,changed_at=excluded.changed_at,
                                             revision=quote_ledger_states.revision+1""",
        (quote_id, state, timestamp()),
    )


def evidence(db, row, action, check_draft):
    current, _, _ = ACTIONS[action]
    need(row["state"] == current, "报价状态已变更，请刷新列表。", 409)
    if action in {"trash", "restore"}:
        need(row["owner"] == db.owner, "回收与恢复仅限本人的未使用草稿。", 403)
    if action == "trash":
        return check_draft(db, row["id"])["token"]
    if action == "archive":
        version = next(iter(quote_version_rows(db, row["company"], row["id"])), None)
        need(version, "报价完成前不能归档。", 409)
        decision = quote_flow.latest_version_decision(db, version)
        order = order_record(db, row["company"], version["id"])
        need(order or (decision and decision["outcome"] == "lost"), "可归档已转单或已失标的报价。", 409)
        return [version["id"], order["id"] if order else decision["outcome"]]
    return None


def changes(db, company, team_access, data, check_draft, delete_draft):
    action = string(data.get("action"), 20)
    need(action in ACTIONS, "请选择可执行的报价操作。")
    items = data.get("items")
    need(isinstance(items, list) and 0 < len(items) <= 200, "每次可处理 1 至 200 条报价。")
    ids = set()
    results = []
    apply = data.get("apply") is True
    before, after, label = ACTIONS[action]
    for item in items:
        need(isinstance(item, dict), "报价选项无效。")
        quote_id = uid(item.get("id"))
        need(quote_id not in ids, "同一报价只能处理一次。")
        ids.add(quote_id)
        result = {"id": quote_id}
        try:
            row = record(db, company, quote_id, team_access)
            result["code"] = row["code"]
            condition = evidence(db, row, action, check_draft)
            token = hashlib.sha256(encoded([quote_id, action, row["ledger_revision"], condition]).encode()).hexdigest()
            if apply:
                need(item.get("token") == token, "报价在确认后发生变更，请重新核对。", 409)
                if action == "trash":
                    delete_draft(db, quote_id, {"token": condition})
                else:
                    if action == "restore":
                        db.execute("DELETE FROM deleted_quote_drafts WHERE company=? AND owner=? AND id=?",
                                   (company, db.owner, quote_id))
                    change_state(db, quote_id, after)
                    log(db, quote_id, label, before, after)
            result.update(status="applied" if apply else "ready", token=token)
        except Problem as error:
            result.update(status="skipped", reason=error.message)
        results.append(result)
    return {"items": results}


def history(db, company, team_access, quote_id, offset, category=""):
    categories = {"": "", "batch": "批量修改报价", "print": "批量打印模板",
                  "download": "导出附件", "upload": "导入附件", "transfer": "调整负责人"}
    need(category in categories, "无效的操作记录类型。")
    action = categories[category]
    allowed, values = scope(db, team_access)
    query = f"""
        WITH visible AS (SELECT q.id,q.code FROM quotes q WHERE q.company=? AND (? IS NULL OR q.id=?) AND {allowed}),
        known_actions AS (
            SELECT q.id,q.code,CAST(a.id AS TEXT) AS event_id,a.actor,a.action,
                   '' AS before_value,'' AS after_value,strftime('%Y-%m-%dT%H:%M:%SZ',a.at,'unixepoch') AS occurred
            FROM office_audit a JOIN visible q ON q.id=a.subject
            WHERE a.action IN ('新建报价','提交报价审批','退回报价','批准报价')
            UNION ALL
            SELECT q.id,q.code,CAST(a.id AS TEXT),a.actor,a.action,'','V'||v.number,strftime('%Y-%m-%dT%H:%M:%SZ',a.at,'unixepoch')
            FROM office_audit a JOIN quote_versions v ON v.id=a.subject JOIN visible q ON q.id=v.quote_id
            WHERE a.action IN ('登记发出','报价跟进','生成合同','报价转单')
        ), events AS (
            SELECT * FROM known_actions
            UNION ALL
            SELECT q.id,q.code,'ledger-'||e.id,e.actor,e.action,e.before_value,e.after_value,e.recorded_at
            FROM quote_ledger_events e JOIN visible q ON q.id=e.quote_id
        )
        SELECT events.*,COALESCE(a.name,events.actor) AS actor_name FROM events
        LEFT JOIN office_accounts a ON a.id=events.actor
        WHERE (?='' OR events.action=?)
        ORDER BY julianday(occurred) DESC,event_id DESC LIMIT 51 OFFSET ?
    """
    rows = db.execute(query, (company, quote_id, quote_id, *values, action, action, offset)).fetchall()
    # Field values only belong in the owner's authenticated, single-record admin log.
    diffs = {}
    if quote_id and db.principal and db.principal.role == "admin":
        event_ids = [int(row["event_id"][7:]) for row in rows[:50] if row["event_id"].startswith("ledger-")]
        if event_ids:
            diffs = {"ledger-"+str(i): json.loads(data) for i,data in db.execute(
                f"""SELECT f.event,f.changes FROM quote_ledger_field_changes f
                    JOIN quote_ledger_events e ON e.id=f.event JOIN quotes q ON q.id=e.quote_id
                    WHERE q.company=? AND q.id=? AND q.owner=? AND f.event IN ({','.join('?' for _ in event_ids)})""",
                (company, quote_id, db.owner, *event_ids))}
    return {"items": [{"id": row["event_id"], "code": row["code"], "actor": row["actor_name"],
                       **({"changes": diffs[row["event_id"]]} if row["event_id"] in diffs else {}),
                       "action": row["action"], "before": row["before_value"], "after": row["after_value"],
                       "at": row["occurred"]} for row in rows[:50]], "more": len(rows) > 50}


def import_rows(db, company, data, register, *, limit=200):
    rows = data.get("rows")
    need(isinstance(rows, list) and 0 < len(rows) <= limit, f"每次可导入 1 至 {limit} 行报价。")
    batch = uid(data.get("batch"))
    # Match register() and the management customer picker for signed-in administrators.
    owner = None if db.principal and db.principal.role == "admin" else db.owner
    customer_data = customers.directory(db, company, owner, private=bool(db.principal))
    directory = {}
    for customer in customer_data:
        directory.setdefault(customer["name"].casefold(), []).append(customer)
    planned = []
    results = []
    line_numbers = set()
    entered_codes = set()
    apply = data.get("apply") is True
    for raw in rows:
        need(isinstance(raw, dict), "导入行格式不正确。")
        line = raw.get("line")
        need(type(line) is int and 1 < line <= 1_048_576 and line not in line_numbers, "Excel 行号无效。")
        line_numbers.add(line)
        request_id = str(uuid.uuid5(uuid.UUID(batch), f"{company}/{db.owner}/{line}"))
        result = {"line": line}
        results.append(result)
        existing = db.execute("SELECT code FROM quotes WHERE id=? AND company=? AND owner=?",
                              (request_id, company, db.owner)).fetchone()
        if existing and apply:
            result.update(status="applied", code=existing["code"])
            continue
        try:
            code = string(raw.get("code"), 16).upper()
            customer_name = string(raw.get("customer"), 500)
            subject = string(raw.get("subject"), 500)
            product = string(raw.get("product"), 250)
            unit = string(raw.get("unit"), 30)
            quantity = string(raw.get("quantity"), 44)
            need(subject and product and unit and quantity, "请填写项目、产品、数量和单位。")
            try:
                valid_quantity = math.isfinite(float(quantity)) and float(quantity) > 0
            except ValueError:
                valid_quantity = False
            need(valid_quantity, "数量须大于零。")
            need(not code or re.fullmatch(r"S[0-9]{1,15}", code), "报价编号应以 S 开头，或留空自动生成。")
            matched = directory.get(customer_name.casefold(), [])
            need(len(matched) == 1, "请填写可唯一匹配到现有客户档案的全称。")
            customer = matched[0]
            customers.require_available(customer)
            duplicate = bool(code and (code in entered_codes or code_taken(db, company, code)))
            if code:
                entered_codes.add(code)
            result.update(customer=customer["name"], subject=subject, code=code, duplicate=duplicate)
            if duplicate and raw.get("newCode") is not True:
                result.update(status="duplicate", reason="编号已存在，可跳过或改用新单号。")
                continue
            stamp = hashlib.sha256(encoded([
                request_id, customer["id"], customer["revision"], subject, product, unit, quantity, code, duplicate,
            ]).encode()).hexdigest()
            if apply:
                if raw.get("skip") is True:
                    result.update(status="skipped", reason="本次跳过。")
                    continue
                need(raw.get("token") == stamp, "客户或单号已变更，请重新预览。", 409)
                planned.append((result, {"id": request_id, "companyId": company, "kind": "quote",
                    "ownerId": db.owner, "customerId": customer["id"], "subject": subject,
                    "code": "" if duplicate else code, "createdAt": timestamp(), "source": "Excel 导入",
                    "lines": [{"key": str(uuid.uuid5(uuid.UUID(request_id), "line")), "number": 1,
                               "name": product, "quantity": quantity, "unit": unit}]}))
            result.update(status="ready", token=stamp)
        except Problem as error:
            result.update(status="skipped", reason=error.message)
    if not apply:
        return {"items": results}

    counter = highest_number(db, company)
    reserved = {header["code"] for _, header in planned if header["code"]}
    for result, header in planned:
        if not header["code"]:
            counter += 1
            while "S" + str(counter).zfill(5) in reserved:
                counter += 1
            header["code"] = "S" + str(counter).zfill(5)
        saved = register(db, header, {})
        log(db, saved["id"], "导入报价草稿", "", saved["code"])
        result.update(status="applied", code=saved["code"])
    return {"items": results}
