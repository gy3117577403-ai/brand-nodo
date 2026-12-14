"""Reversible customer removal. Keep the original ID, serial, ownership and source key reserved."""
from datetime import datetime, timezone
import json

import accounts
from workspace_common import encoded, need, uid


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
    return {r[0] for r in rows}


def check_admin(desk):
    need(desk.actor and desk.admin and desk.actor.role == "admin", "仅管理员可以操作客户回收站。", 403)


def listing(desk):
    check_admin(desk)
    rows = desk.db.execute("""SELECT id,serial,revision,json_extract(data,'$.name') AS name,
        json_extract(data,'$.trashed.at') AS at,json_extract(data,'$.trashed.by') AS removed_by
        FROM customers WHERE company=? AND json_extract(data,'$.trashed') IS NOT NULL
        ORDER BY at DESC, serial DESC""", (desk.company,))
    return [dict(id=r["id"], code="KH-" + str(r["serial"]).zfill(5), revision=r["revision"],
                 name=r["name"], at=r["at"], by=r["removed_by"]) for r in rows]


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
    need(isinstance(items, list) and 1 <= len(items) <= 30, "请在本页选择 1 至 30 家客户。")
    need(desk.db.in_transaction, "客户操作需要事务。", 409)
    restoring = action == "restore"
    protected = set() if restoring else linked(desk.db, desk.company)
    selected, blocked = {}, []
    for item in items:
        need(isinstance(item, dict) and type(item.get("revision")) is int, "请刷新列表后重新选择。")
        key = uid(item.get("id"))
        need(key not in selected, "请勿重复选择同一客户。")
        row = desk.db.execute("SELECT * FROM customers WHERE company=? AND id=?", (desk.company, key)).fetchone()
        need(row, "未找到本公司的客户档案。", 404)
        data = json.loads(row["data"])
        need(row["revision"] == item["revision"] and bool(data.get("trashed")) == restoring,
             "档案已变化，请刷新后重新选择。", 409)
        selected[key] = row, data
        if key in protected:
            blocked.append(dict(id=key, reason="已关联业务单据，只能停用"))
        elif data.get("claim"):
            blocked.append(dict(id=key, reason="需先处理认领审批"))
    if action == "preview":
        return dict(blocked=blocked)
    need(not blocked, "有客户已关联业务或正在审批，未删除任何客户。请重新核对。", 409)
    now = datetime.now(timezone.utc).isoformat()
    for row, data in selected.values():
        if restoring:
            del data["trashed"]
        else:
            data["trashed"] = dict(at=now, by=desk.actor.name)
        record(desk.db, row, data, desk.actor, "恢复客户档案" if restoring else "移入回收站", now)
    return dict(count=len(selected))
