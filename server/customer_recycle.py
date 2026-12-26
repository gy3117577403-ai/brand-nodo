"""Reversible customer removal. Keep the original ID, serial, ownership and source key reserved."""
from datetime import datetime, timezone
import json
import uuid

import customers

import accounts
from workspace_common import encoded, need, string, uid


def linked(db, company):
    # A later revision may no longer have the same customer as the approved snapshot.
    rows = db.execute("""
        WITH records(doc) AS (
            SELECT header FROM quotes WHERE company=:company
            UNION ALL SELECT snapshot FROM quote_versions WHERE company=:company
            UNION ALL SELECT snapshot FROM quote_sales_orders WHERE company=:company
            UNION ALL SELECT r.previous_snapshot FROM quote_review_rounds r
                JOIN quotes q ON q.id=r.quote_id WHERE q.company=:company
            UNION ALL SELECT r.submitted_snapshot FROM quote_review_rounds r
                JOIN quotes q ON q.id=r.quote_id WHERE q.company=:company AND r.submitted_snapshot IS NOT NULL
        )
        SELECT DISTINCT node.atom FROM records, json_tree(records.doc) node
        WHERE node.key='customerId' AND node.type='text' AND node.atom<>''
    """, {"company": company})
    return {r[0] for r in rows} | {r[0] for r in db.execute(
        "SELECT customer_id FROM quote_customer_links WHERE company=?", (company,))}


def check_admin(desk):
    need(desk.actor and desk.admin and desk.actor.role == "admin", "仅管理员可以操作客户回收站。", 403)


def listing(desk):
    check_admin(desk)
    rows = desk.db.execute("""SELECT id,serial,revision,json_extract(data,'$.name') AS name,
        json_extract(data,'$.trashed.at') AS at,json_extract(data,'$.trashed.by') AS removed_by
        FROM customers WHERE company=? AND json_extract(data,'$.trashed') IS NOT NULL
        ORDER BY at DESC, serial DESC""", (desk.company,))
    records = [dict(id=r["id"], code="KH-" + str(r["serial"]).zfill(5), revision=r["revision"],
                 name=r["name"], at=r["at"], by=r["removed_by"]) for r in rows]
    for row in desk.db.execute("SELECT * FROM customer_unfiled_trash WHERE company=?", (desk.company,)):
        records.append(dict(id=row["id"], code="待建档", revision=1, name=row["name"],
                            at=row["removed_at"], by=row["removed_by"], unfiled=True))
    return sorted(records, key=lambda record: record["at"], reverse=True)


def hidden_sources(desk):
    # A local draft can exist in only one browser. Do not suppress future namesakes.
    rows = desk.db.execute("""SELECT DISTINCT src.value FROM customer_unfiled_trash t, json_each(t.sources) src
        LEFT JOIN quotes q ON q.company=t.company AND q.id=src.value
        WHERE t.company=? AND (? OR q.owner=?)""", (desk.company, desk.admin, desk.me))
    return [row[0] for row in rows]


def record(db, row, data, operator, label, now):
    version = row["revision"] + 1
    changed = db.execute("""UPDATE customers SET data=?,revision=?
        WHERE company=? AND id=? AND revision=?""",
        (encoded(data), version, row["company"], row["id"], row["revision"])).rowcount
    need(changed == 1, "客户已变化，请刷新后重试。", 409)
    db.execute("INSERT INTO customer_changes VALUES(?,?,?,?,?)",
               (row["company"], row["id"], version, now, encoded([label + " · " + operator.name])))
    accounts.audit(db, operator.id, "客户管理 · " + label, row["id"])


def apply(desk, payload):
    check_admin(desk)
    action, items = payload.get("action"), payload.get("items")
    need(action in ("preview", "trash", "restore"), "回收站操作无效。")
    need(isinstance(items, list) and items, "请选择客户。")
    need(desk.db.in_transaction, "客户操作需要事务。", 409)
    restoring = action == "restore"
    selected, legacy, affected = {}, {}, []
    hidden = set(hidden_sources(desk))
    linked_ids = linked(desk.db, desk.company) if action == "preview" else set()
    for item in items:
        need(isinstance(item, dict) and type(item.get("revision")) is int, "请刷新列表后重新选择。")
        if item.get("unfiled") is True and not restoring:
            name = string(item.get("name"), 500)
            sources = item.get("sources")
            need(name and isinstance(sources, list) and sources and item["revision"] == 0, "请重新核对待建档来源。")
            keys = [uid(key) for key in sources]
            need(not hidden.intersection(keys) and len(set(keys)) == len(keys), "来源已处理，请刷新后再试。", 409)
            for key in keys:
                row = desk.db.execute("SELECT company,header FROM quotes WHERE id=?", (key,)).fetchone()
                if row:
                    header = json.loads(row["header"])
                    need(row["company"] == desk.company and not header.get("customerId")
                         and customers.normalized(header.get("customer", "")) == customers.normalized(name),
                         "原单据已变化，请刷新后再试。", 409)
            hidden.update(keys)
            legacy[str(uuid.uuid4())] = (name, keys)
            continue
        key = uid(item.get("id"))
        need(key not in selected and key not in legacy, "请勿重复选择同一客户。")
        if restoring and item.get("unfiled") is True:
            need(item["revision"] == 1 and desk.db.execute(
                "SELECT 1 FROM customer_unfiled_trash WHERE company=? AND id=?", (desk.company, key)).fetchone(),
                "待建档记录已变化，请刷新后再试。", 409)
            legacy[key] = None
            continue
        row = desk.db.execute("SELECT * FROM customers WHERE company=? AND id=?", (desk.company, key)).fetchone()
        need(row, "未找到本公司的客户档案。", 404)
        data = json.loads(row["data"])
        need(row["revision"] == item["revision"] and bool(data.get("trashed")) == restoring,
             "档案已变化，请刷新后重新选择。", 409)
        selected[key] = row, data
        if key in linked_ids or data.get("claim"):
            affected.append(dict(id=key, linked=key in linked_ids, claim=bool(data.get("claim"))))
    if action == "preview":
        return dict(blocked=[], affected=affected)
    now = datetime.now(timezone.utc).isoformat()
    for key, source in legacy.items():
        if restoring:
            desk.db.execute("DELETE FROM customer_unfiled_trash WHERE company=? AND id=?", (desk.company, key))
        else:
            name, keys = source
            desk.db.execute("INSERT INTO customer_unfiled_trash VALUES (?,?,?,?,?,?)",
                            (key, desk.company, name, encoded(keys), now, desk.actor.name))
        accounts.audit(desk.db, desk.actor.id, "恢复待建档记录" if restoring else "移除待建档记录", key)
    for row, data in selected.values():
        label = "恢复客户档案" if restoring else "移入回收站"
        if restoring:
            del data["trashed"]
        else:
            if data.pop("claim", None):
                label += "（已关闭认领申请）"
            data.pop("quoteGrants", None)
            data["trashed"] = dict(at=now, by=desk.actor.name)
        record(desk.db, row, data, desk.actor, label, now)
    return dict(count=len(selected) + len(legacy))
