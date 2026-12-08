"""Company-scoped customer master used by both the sales directory and intake."""

import json
import re
import unicodedata

from workspace_common import encoded, need, string, uid


SCHEMA = """
CREATE TABLE IF NOT EXISTS customers(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, serial INTEGER NOT NULL,
    owner TEXT NOT NULL, name_key TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL,
    UNIQUE(company,serial)
);
CREATE INDEX IF NOT EXISTS customers_name ON customers(company,name_key);
"""


def public(row):
    return {
        **json.loads(row["data"]), "id": row["id"], "code": "KH-" + str(row["serial"]).zfill(5),
        "ownerId": row["owner"], "revision": row["revision"],
    }


def directory(db, company, *, owner=None):
    return [public(row) for row in db.execute(
        "SELECT * FROM customers WHERE company=? AND (? IS NULL OR owner=?) ORDER BY serial DESC",
        (company, owner, owner),
    )]


def get(db, company, customer_id, *, owner=None):
    row = db.execute(
        "SELECT * FROM customers WHERE company=? AND id=? AND (? IS NULL OR owner=?)",
        (company, uid(customer_id), owner, owner),
    ).fetchone()
    need(row, "找不到此公司的客户档案。", 404)
    return public(row)


def child_rows(data, field):
    rows = data.get(field, [])
    need(isinstance(rows, list) and len(rows) <= 150, "联系人或地址列表无效。")
    result, keys, defaults = [], set(), set()
    for raw in rows:
        need(isinstance(raw, dict), "联系人或地址格式无效。")
        key = uid(raw.get("id"))
        need(key not in keys, "同一联系人或地址重复。")
        keys.add(key)
        fields = ("name", "role", "phone", "email") if field == "contacts" else ("kind", "label", "address")
        item = {k: string(raw.get(k), 500) for k in fields}
        if field == "contacts":
            need(item["name"], "请填写联系人姓名或部门。")
            need(not item["email"] or re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", item["email"]), "请核对联系人邮箱。")
        else:
            need(item["kind"] in ("main", "delivery", "invoice") and item["address"], "请选择地址类型并填写地址。")
        is_default = raw.get("isDefault", False)
        need(isinstance(is_default, bool), "默认标记无效。")
        kind = item.get("kind", "contact")
        if is_default:
            need(kind not in defaults, "每类资料只可设一个默认项。")
            defaults.add(kind)
        result.append({**item, "id": key, "isDefault": is_default})
    return result


def save(db, company, owner, raw, *, updating=False, private=False):
    key = uid(raw.get("id"))
    old = db.execute("SELECT * FROM customers WHERE id=? AND company=?", (key, company)).fetchone()
    if old and private:
        need(old["owner"] == owner, "找不到本人可办理的客户档案。", 404)
    if updating:
        need(old, "找不到此公司的客户档案。", 404)
        need(old["revision"] == raw.get("revision"), "档案已被更新，请重新载入后再编辑。", 409)
    elif old:
        return public(old)  # Same create request retried after an interrupted response.
    data = {k: string(raw.get(k), 500 if k != "notes" else 4000) for k in ("name", "alias", "region", "taxId", "notes")}
    need(data["name"] and data["name"] != "客户待补录", "请填写客户全称。")
    normalized = " ".join(unicodedata.normalize("NFKC", data["name"]).casefold().split())
    if not old or old["name_key"] != normalized:
        same = db.execute(
            "SELECT 1 FROM customers WHERE company=? AND name_key=? AND (? IS NULL OR owner=?) LIMIT 1",
            (company, normalized, owner if private else None, owner),
        ).fetchone()
        need(not same or raw.get("allowSameName") is True, "已有同名客户，请先核对档案，或确认另建。", 409)
    data["contacts"] = child_rows(raw, "contacts")
    data["addresses"] = child_rows(raw, "addresses")
    data["status"] = raw.get("status", "跟进中")
    data["priority"] = raw.get("priority", False)
    need(data["status"] in ("跟进中", "合作中") and isinstance(data["priority"], bool), "客户标记无效。")
    if updating:
        db.execute("UPDATE customers SET data=?, name_key=?, revision=revision+1 WHERE company=? AND id=?",
                   (encoded(data), normalized, company, key))
    else:
        number = db.execute("SELECT COALESCE(MAX(serial),0)+1 FROM customers WHERE company=?", (company,)).fetchone()[0]
        db.execute("INSERT INTO customers(id,company,serial,owner,name_key,revision,data) VALUES(?,?,?,?,?,1,?)",
                   (key, company, number, owner, normalized, encoded(data)))
    return get(db, company, key)


def quotation_party(db, company, customer_id, contact_id, *, owner=None):
    customer = get(db, company, customer_id, owner=owner)
    contact = None
    if contact_id:
        contact = next((c for c in customer["contacts"] if c["id"] == uid(contact_id)), None)
        need(contact, "本单联系人不属于所选客户，请重新选择。")
    return {"customerId": customer["id"], "customer": customer["name"], "contactId": contact_id or None,
            "customerSnapshot": {"code": customer["code"], "name": customer["name"], "contact": contact,
                                 "addresses": [a for a in customer["addresses"] if a["isDefault"]]}}
