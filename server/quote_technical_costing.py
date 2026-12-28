"""Technical costing requests sourced from saved sales quote details."""
import json
import re
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

import order_work
import staff_business
from customers import normalized
from staff_access import Resource
from workspace_common import Problem, encoded, need, string


BASE = "/api/quote-technical-costing"
SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_technical_costings(
    company TEXT NOT NULL, id TEXT NOT NULL, quote_id TEXT NOT NULL REFERENCES quotes(id),
    owner TEXT NOT NULL, team TEXT NOT NULL, state TEXT NOT NULL, assignee TEXT,
    revision INTEGER NOT NULL DEFAULT 0, snapshot TEXT NOT NULL, weights TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL, completed_at TEXT, results TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY(company,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS active_quote_technical_costing
    ON quote_technical_costings(company,quote_id) WHERE state != 'superseded';
CREATE INDEX IF NOT EXISTS quote_technical_costing_team ON quote_technical_costings(company,team,state);
"""

DEFAULT_FIELDS = ["重量"]
NUMERIC_FIELDS = {normalized(name) for name in ("重量", "厚度", "板厚", "重量（kg）", "板厚（mm）", "厚度（mm）")}


def ensure_schema(db):
    if not any(column["name"] == "results" for column in db.execute("PRAGMA table_info(quote_technical_costings)")):
        db.execute("ALTER TABLE quote_technical_costings ADD COLUMN results TEXT NOT NULL DEFAULT '{}'")


def requested_fields(values):
    need(isinstance(values, list) and len(values) <= 30, "核算信息最多填写 30 项。")
    fields = {}
    for value in values:
        label = string(value, 50)
        need(label and not any(ord(ch) < 32 for ch in label), "请填写有效的核算信息名称。")
        fields.setdefault(normalized(label), label)
    need(fields, "请填写需要技术核算的信息。")
    return list(fields.values())


def costing_fields(data):
    return data.get("fields", DEFAULT_FIELDS)


def public_products(data):
    return [{key: value for key, value in product.items() if key != "configuration"} for product in data["products"]]


def saved_results(row):
    saved = json.loads(row["results"])
    if saved:
        return saved
    return {entry: {"0": weight} for entry, weight in json.loads(row["weights"]).items()}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def snapshot(doc):
    products = []
    for line in doc["lines"]:
        fields = line["fields"]
        single = fields.get("kind") == "accessory"
        dimensions = " × ".join(fields.get(key) or "" for key in ("width", "depth", "height"))
        dimensions = dimensions if all(fields.get(key) for key in ("width", "depth", "height")) else ""
        spec = fields.get("model", "") if single else dimensions or fields.get("model", "")
        picks = fields.get("catalogParts") or {}
        standalone_pick = next((part for group in picks.values() for part in group), {}) if single else {}
        quantity = fields.get("quantity") or line.get("quantity", "")
        unit = fields.get("unit") or line.get("unit", "") or ("件" if single else "台")
        material = fields.get("material") or standalone_pick.get("material") or ""
        entries = [{"id": line["key"], "name": line["name"], "kind": "附件" if single else "柜体",
                    "specification": spec, "material": material, "quantity": quantity, "unit": unit}]
        if not single:
            for kind, parts in picks.items():
                for index, part in enumerate(parts):
                    entries.append({"id": f"{line['key']}:{kind}:{index}", "name": part["name"],
                                    "kind": "附件", "specification": part.get("specification", ""),
                                    "material": part.get("material", ""), "quantity": part["perUnit"],
                                    "unit": part["unit"], "perCabinet": True})
            for index, part in enumerate(fields.get("extras", [])):
                if part.get("name"):
                    entries.append({"id": f"{line['key']}:extra:{index}", "name": part["name"], "kind": "附件",
                                    "specification": "", "material": "", "quantity": part["perUnit"],
                                    "unit": "件", "perCabinet": True})
        files = [{key: file[key] for key in ("id", "name", "size", "sha256", "revisionLabel") if key in file}
                 for file in [*line["files"], *doc.get("draftDrawings", [])]]
        products.append({"id": line["key"], "name": line["name"], "quantity": quantity, "unit": unit,
                         "revisionLabel": line.get("revisionLabel", ""), "files": files, "entries": entries})
        products[-1]["configuration"] = {key: fields.get(key, "") for key in
            ("width", "depth", "height", "model", "material", "thickness", "finish", "structure",
             "frontDoor", "rearDoor", "doorHinge", "requirements", "baseHeight")}
    return {"code": doc["code"], "customer": doc.get("customer", ""), "products": products}


def active(db, company, quote_id):
    return db.execute("""SELECT * FROM quote_technical_costings
                         WHERE company=? AND quote_id=? AND state!='superseded'""", (company, quote_id)).fetchone()


def eligible_designers(db, row, actor):
    target = Resource(owner=row["owner"], team=row["team"], company=row["company"], project=row["quote_id"])
    candidates = order_work.design_candidates(db, actor, order_work.roster(db).values(), target, costing=True)
    people = {person.id: person for person in candidates}
    if actor.role == "admin":
        people[actor.id] = actor
    return people


def sales_designers(db, company, actor, quote_id):
    target = {"company": company, "team": actor.team, "owner": actor.id, "quote_id": quote_id}
    return eligible_designers(db, target, actor)


def create(db, company, actor, doc, fields=None, *, person_id=None):
    current = active(db, company, doc["id"])
    data = snapshot(doc)
    data["fields"] = requested_fields(DEFAULT_FIELDS if fields is None else fields)
    need(data["products"], "请先添加并保存报价产品。")
    need(actor.team, "该账号未分配业务组，无法发送技术核算申请。", 403)
    if person_id is not None:
        need(person_id, "请选择技术人员。")
        need(person_id in sales_designers(db, company, actor, doc["id"]),
             "请选择本组具备技术核算权限的人员。", 403)
    if current:
        previous = json.loads(current["snapshot"])
        if {**previous, "fields": costing_fields(previous)} == data:
            if person_id is None or person_id == current["assignee"]:
                return current
            if current["state"] in ("pending", "working"):
                db.execute("""UPDATE quote_technical_costings SET assignee=?,state='working',revision=revision+1
                              WHERE company=? AND id=?""", (person_id, company, current["id"]))
                return active(db, company, doc["id"])
        db.execute("UPDATE quote_technical_costings SET state='superseded',revision=revision+1 WHERE company=? AND id=?",
                   (company, current["id"]))
    task_id = str(uuid4())
    db.execute("""INSERT INTO quote_technical_costings(company,id,quote_id,owner,team,state,assignee,snapshot,created_at)
                  VALUES(?,?,?,?,?,?,?,?,?)""",
               (company, task_id, doc["id"], actor.id, actor.team, "working" if person_id else "pending",
                person_id, encoded(data), now()))
    return active(db, company, doc["id"])


def technical_permission(db, row, actor, action):
    if actor.role == "admin":
        return action in {"分配", "设计"}
    if actor.role != "engineering" or actor.team != row["team"]:
        return False
    if action == "设计" and row["assignee"] != actor.id:
        return False
    if employee := staff_business.binding(db, actor):
        try:
            policy = getattr(db, "staff_policy", None)
            if not policy or policy.subject != actor.id or policy.company != row["company"]:
                policy = staff_business.workspace_policy(db.staff_database, db, actor, employee, row["company"])
            if not policy:
                return False
            # After dispatch the actual recipient determines the department.
            unit = policy.units.get(row["assignee"] or actor.id)
            if not unit:
                return False
            department, crew = unit
            target = Resource(row["owner"], department, row["team"], (row["assignee"],),
                              company=row["company"], crew=crew, project=row["quote_id"])
            return bool(policy.grants("技术交接", action, target))
        except Problem:
            return False
    return action == "设计" or actor.username in getattr(db, "preview_fulfillment", {}).get("technicalDispatcher", ())


def readable(db, row, actor):
    return technical_permission(db, row, actor, "分配") or technical_permission(db, row, actor, "设计")


def summary(db, row, actor):
    details = json.loads(row["snapshot"])
    owner = db.execute("SELECT name FROM office_accounts WHERE id=?", (row["assignee"],)).fetchone()
    assign = row["state"] == "pending" and technical_permission(db, row, actor, "分配")
    edit = row["state"] == "working" and technical_permission(db, row, actor, "设计")
    return {"id": row["id"], "code": details["code"], "customer": details["customer"],
            "state": row["state"], "assignee": owner["name"] if owner else "",
            "assignedToMe": row["assignee"] == actor.id, "canAssign": assign, "canEdit": edit}


def detail(db, row, actor):
    data = json.loads(row["snapshot"])
    state = summary(db, row, actor)
    fields = costing_fields(data)
    results = saved_results(row)
    weight_index = str(fields.index("重量")) if "重量" in fields else ""
    weights = {key: values[weight_index] for key, values in results.items() if weight_index in values}
    return {**state, "products": public_products(data), "fields": fields, "results": results, "weights": weights,
            "revision": row["revision"], "assigneeId": row["assignee"] if row["owner"] == actor.id else None,
            "designers": [{"id": person.id, "name": person.name} for person in eligible_designers(db, row, actor).values()]
            if state["canAssign"] else []}


def queue(db, company, actor):
    if not actor or actor.role not in {"engineering", "admin"}:
        return []
    query = "SELECT * FROM quote_technical_costings WHERE company=? AND state!='superseded'"
    params = [company]
    if actor.role == "engineering":
        query += " AND team=?"
        params.append(actor.team)
    rows = db.execute(query + " ORDER BY created_at DESC,id", params)
    return [summary(db, row, actor) for row in rows if readable(db, row, actor)]


def sales_queue(db, company, actor):
    rows = db.execute("""SELECT c.*,q.code FROM quote_technical_costings c
                         JOIN quotes q ON q.company=c.company AND q.id=c.quote_id
                         WHERE c.company=? AND c.owner=? AND c.state!='superseded'
                           AND NOT EXISTS(SELECT 1 FROM quote_ledger_states l WHERE l.quote_id=q.id AND l.state='trash')
                           AND NOT EXISTS(SELECT 1 FROM quote_versions v WHERE v.company=q.company AND v.quote_id=q.id)
                         ORDER BY coalesce(c.completed_at,c.created_at) DESC,c.id""", (company, actor.id))
    return [{**summary(db, row, actor), "code": row["code"], "quoteId": row["quote_id"],
             "createdAt": row["created_at"], "completedAt": row["completed_at"],
             "updated": row["completed_at"] or row["created_at"]} for row in rows]


def lookup(db, company, task_id, actor):
    row = db.execute("SELECT * FROM quote_technical_costings WHERE company=? AND id=?", (company, task_id)).fetchone()
    need(row and readable(db, row, actor), "找不到此技术核算任务。", 404)
    return row


def drawing(db, row, file_id):
    files = (file for product in json.loads(row["snapshot"])["products"] for file in product["files"])
    file = next((file for file in files if file["id"] == file_id), None)
    need(file, "此图纸不属于本次技术核算。", 404)
    content = db.execute("""SELECT content FROM files WHERE quote_id=? AND id=?
                            UNION ALL SELECT content FROM draft_drawings WHERE quote_id=? AND id=?""",
                         (row["quote_id"], file_id, row["quote_id"], file_id)).fetchone()
    need(content, "此图纸已不可用。", 404)
    return file["name"], content["content"]


def merge_results(row, data):
    snapshot = json.loads(row["snapshot"])
    fields = costing_fields(snapshot)
    entries = {entry["id"] for product in snapshot["products"] for entry in product["entries"]}
    columns = {str(index): label for index, label in enumerate(fields)}
    values = data.get("results")
    if values is None and fields == DEFAULT_FIELDS and isinstance(data.get("weights"), dict):
        values = {entry: {"0": value} for entry, value in data["weights"].items()}
    need(isinstance(values, dict) and values.keys() <= entries, "请核对本次核算的柜体和附件。")
    saved = saved_results(row)
    for entry, cells in values.items():
        need(isinstance(cells, dict) and cells.keys() <= columns.keys(), "请核对本次申请的核算信息。")
        row_values = saved.setdefault(entry, {})
        for column, value in cells.items():
            value = string(value, 500)
            if not value:
                row_values.pop(column, None)
                continue
            label = columns[column]
            if normalized(label) in NUMERIC_FIELDS:
                need(re.fullmatch(r"(?:[0-9]{1,9}(?:\.[0-9]{1,6})?|\.[0-9]{1,6})", value) and Decimal(value) > 0,
                     f"「{label}」须填写大于 0 的数值，最多保留 6 位小数。")
                value = format(Decimal(value), "f")
            row_values[column] = value
    return saved, all(saved.get(entry, {}).keys() == columns.keys() for entry in entries)


def update(db, row, actor, data):
    need(type(data.get("revision")) is int and data["revision"] == row["revision"],
         "技术核算已更新，请刷新后再办理。", 409)
    action = data.get("action")
    if action == "assign":
        need(row["state"] == "pending" and technical_permission(db, row, actor, "分配"),
             "仅技术主管可分配待核算任务。", 403)
        person = eligible_designers(db, row, actor).get(string(data.get("person"), 100))
        need(person, "请选择具备技术核算权限的经办人。", 403)
        db.execute("""UPDATE quote_technical_costings SET assignee=?,state='working',revision=revision+1
                      WHERE company=? AND id=?""", (person.id, row["company"], row["id"]))
    else:
        need(action in {"save", "complete"} and row["state"] == "working"
             and technical_permission(db, row, actor, "设计"), "仅技术经办人可填写核算结果。", 403)
        saved, filled = merge_results(row, data)
        complete = action == "complete"
        need(not complete or filled, "请先填齐所有柜体和附件的核算信息。")
        db.execute("""UPDATE quote_technical_costings SET results=?,state=?,completed_at=?,revision=revision+1
                      WHERE company=? AND id=?""",
                   (encoded(saved), "done" if complete else "working", now() if complete else None,
                    row["company"], row["id"]))
    return lookup(db, row["company"], row["id"], actor)
