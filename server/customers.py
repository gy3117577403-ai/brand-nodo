"""Company-scoped customer master used by both the sales directory and intake."""

import json
import re
import unicodedata
from datetime import datetime, timezone

from workspace_common import encoded, need, string, uid


SCHEMA = """
CREATE TABLE IF NOT EXISTS customers(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, serial INTEGER NOT NULL,
    owner TEXT NOT NULL, name_key TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL,
    UNIQUE(company,serial)
);
CREATE INDEX IF NOT EXISTS customers_name ON customers(company,name_key);
CREATE TABLE IF NOT EXISTS customer_changes(
    company TEXT NOT NULL, customer_id TEXT NOT NULL, revision INTEGER NOT NULL,
    recorded_at TEXT NOT NULL, fields TEXT NOT NULL,
    PRIMARY KEY(company,customer_id,revision)
);
"""

CHANGE_LABELS = {
    "name": "客户名称", "alias": "客户简称", "region": "地区", "taxId": "税号", "notes": "商务备注",
    "contacts": "联系人", "addresses": "地址", "status": "客户状态", "priority": "重点客户标记",
}


def public(row):
    return {
        **json.loads(row["data"]), "id": row["id"], "code": "KH-" + str(row["serial"]).zfill(5),
        "ownerId": row["owner"], "revision": row["revision"],
    }


def directory(db, company, owner=None, *, private=False):
    return [public(row) for row in db.execute(
        """SELECT c.* FROM customers c WHERE c.company=? AND (? IS NULL OR c.owner=? OR (NOT ? AND EXISTS (
               SELECT 1 FROM quotes q WHERE q.company=c.company AND q.owner=? AND json_extract(q.header,'$.customerId')=c.id
           ))) ORDER BY c.serial DESC""", (company, owner, owner, private, owner),
    )]


def get(db, company, customer_id, *, owner=None, private=False):
    row = db.execute(
        """SELECT c.* FROM customers c WHERE c.company=? AND c.id=? AND (? IS NULL OR c.owner=? OR (NOT ? AND EXISTS (
               SELECT 1 FROM quotes q WHERE q.company=c.company AND q.owner=? AND json_extract(q.header,'$.customerId')=c.id
           )))""", (company, uid(customer_id), owner, owner, private, owner),
    ).fetchone()
    need(row, "找不到此公司的客户档案。", 404)
    customer = public(row)
    customer["changes"] = [
        {"revision": change["revision"], "at": change["recorded_at"], "fields": json.loads(change["fields"])}
        for change in db.execute(
            "SELECT * FROM customer_changes WHERE company=? AND customer_id=? ORDER BY revision DESC",
            (company, row["id"]),
        )
    ]
    return customer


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


def save(db, company, owner, raw, *, updating=False, own_only=False, private=False):
    key = uid(raw.get("id"))
    old = db.execute("SELECT * FROM customers WHERE id=? AND company=?", (key, company)).fetchone()
    if old and private:
        need(old["owner"] == owner, "找不到本人可办理的客户档案。", 404)
    if updating:
        need(old, "找不到此公司的客户档案。", 404)
        need(not own_only or old["owner"] == owner, "只能修改本人负责的客户档案。", 403)
        need(old["revision"] == raw.get("revision"), "档案已被更新，请重新载入后再编辑。", 409)
    elif old:
        need(not own_only or old["owner"] == owner, "只能保存本人负责的客户档案。", 403)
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
        previous = json.loads(old["data"])
        fields = [label for key, label in CHANGE_LABELS.items() if previous.get(key) != data[key]]
        revision = old["revision"] + 1
        db.execute("UPDATE customers SET data=?, name_key=?, revision=revision+1 WHERE company=? AND id=?",
                   (encoded(data), normalized, company, key))
    else:
        fields, revision = ["建立档案"], 1
        number = db.execute("SELECT COALESCE(MAX(serial),0)+1 FROM customers WHERE company=?", (company,)).fetchone()[0]
        db.execute("INSERT INTO customers(id,company,serial,owner,name_key,revision,data) VALUES(?,?,?,?,?,1,?)",
                   (key, company, number, owner, normalized, encoded(data)))
    if fields:
        db.execute("INSERT INTO customer_changes VALUES(?,?,?,?,?)",
                   (company, key, revision, datetime.now(timezone.utc).isoformat(), encoded(fields)))
    return get(db, company, key)


def quotation_party(db, company, customer_id, contact_id, *, owner=None, private=False):
    customer = get(db, company, customer_id, owner=owner, private=private)
    contact = None
    if contact_id:
        contact = next((c for c in customer["contacts"] if c["id"] == uid(contact_id)), None)
        need(contact, "本单联系人不属于所选客户，请重新选择。")
    return {"customerId": customer["id"], "customer": customer["name"], "contactId": contact_id or None,
            "customerSnapshot": {"code": customer["code"], "name": customer["name"], "contact": contact,
                                 "addresses": [a for a in customer["addresses"] if a["isDefault"]]}}


def report_profile(db, company, customer_id):
    row = db.execute(
        "SELECT data FROM customers WHERE id=? AND company=?", (customer_id, company),
    ).fetchone() if customer_id else None
    value = json.loads(row["data"]) if row else {}
    return {"industry": string(value.get("industry"), 200), "alias": string(value.get("alias"), 500)}


def report_industry(db, company, customer_id):
    return report_profile(db, company, customer_id)["industry"]
