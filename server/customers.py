"""Company-scoped customer master used by both the sales directory and intake."""

import hashlib
import json
import re
import unicodedata
from datetime import date, datetime, timezone

from customer_retention import SCHEMA as RETENTION_SCHEMA
from workspace_common import encoded, need, string, uid


SCHEMA = RETENTION_SCHEMA + """
CREATE TABLE IF NOT EXISTS customers(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, serial INTEGER NOT NULL,
    owner TEXT NOT NULL, name_key TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL,
    UNIQUE(company,serial)
);
CREATE INDEX IF NOT EXISTS customers_name ON customers(company,name_key);
CREATE TABLE IF NOT EXISTS customer_activity(
    company TEXT NOT NULL, customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    id TEXT NOT NULL, payload TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL,
    PRIMARY KEY(company,customer_id,id)
);
CREATE TABLE IF NOT EXISTS customer_changes(
    company TEXT NOT NULL, customer_id TEXT NOT NULL, revision INTEGER NOT NULL,
    recorded_at TEXT NOT NULL, fields TEXT NOT NULL,
    PRIMARY KEY(company,customer_id,revision)
);
CREATE TABLE IF NOT EXISTS customer_unfiled_trash(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, name TEXT NOT NULL, sources TEXT NOT NULL,
    removed_at TEXT NOT NULL, removed_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_customer_links(
    company TEXT NOT NULL, request_id TEXT NOT NULL, actor TEXT NOT NULL,
    customer_id TEXT NOT NULL REFERENCES customers(id), changed_at TEXT NOT NULL,
    fingerprint TEXT NOT NULL, customer_revision INTEGER NOT NULL, created_customer INTEGER,
    PRIMARY KEY(company, request_id)
);
CREATE INDEX IF NOT EXISTS quote_customer_recent ON quote_customer_links(company, actor, changed_at);
CREATE TABLE IF NOT EXISTS customer_import_sources(
    company TEXT NOT NULL, customer_id TEXT NOT NULL REFERENCES customers(id), batch TEXT NOT NULL,
    source_key TEXT NOT NULL, source_line INTEGER NOT NULL, original TEXT NOT NULL,
    PRIMARY KEY(company,customer_id), UNIQUE(company,source_key), UNIQUE(company,batch,source_line)
);
"""

def ensure_schema(db):
    columns = {column["name"] for column in db.execute("PRAGMA table_info(quote_customer_links)")}
    if "created_customer" not in columns:
        db.execute("ALTER TABLE quote_customer_links ADD COLUMN created_customer INTEGER")


CHANGE_LABELS = {
    "name": "客户名称", "alias": "客户简称", "region": "地区", "taxId": "税号", "notes": "商务备注",
    "legalRepresentative": "法人代表", "groupName": "集团名称", "customerGrade": "客户等级", "profile": "所属行业",
    "nextFollowupOn": "下次跟进",
    "contacts": "联系人", "addresses": "地址", "status": "客户状态", "priority": "重点客户标记",
    "sourceCode": "原客户编码", "category": "客户类别", "sourceDepartment": "原所属部门",
    "assistants": "协办人", "coordinator": "销售内勤", "business": "商务与开票",
}

BUSINESS_FIELDS = ("invoiceTitle", "invoicePhone", "bank", "bankAccount", "bankAddress",
                   "taxMethod", "taxRate", "paymentMethod", "creditTerm", "creditLimit", "statementDay")


def normalized(text):
    return " ".join(unicodedata.normalize("NFKC", text).casefold().split())


def compact_name(text):
    return normalized(text).replace(" ", "")


# Match the two existing sales identities by stable id without publishing directory ids.
# The local administrator mirror is a sales account, not a global administrator.
UNASSIGNED_QUOTE_ACCOUNT = "4386851579dbae7d1da4d8feaa44a6772e29be39ebb004d154986896748eb245"
LOCAL_ADMIN_MIRROR = "28e2ada22a95013b355149fd58f383db77ca34062f43b2919cafa66a9fda87bb"


def may_quote_unassigned(actor):
    return may_order_unassigned(actor) or bool(actor and not actor.temporary and actor.role == "sales"
                                                and actor.can_review_quotes)


def may_order_unassigned(actor):
    if not actor or actor.temporary or actor.role not in ("admin", "sales"):
        return False
    if actor.role == "admin":
        return True
    identity = hashlib.sha256(actor.id.encode()).hexdigest()
    return identity == UNASSIGNED_QUOTE_ACCOUNT or (
        actor.username == "dev-sales" and identity == LOCAL_ADMIN_MIRROR)


def pending_order_customer(db, company, customer_id):
    actor = getattr(db, "principal", None)
    if not may_order_unassigned(actor) or actor.id != db.owner:
        return False
    row = db.execute("SELECT data FROM customers WHERE company=? AND id=? AND owner=''",
                     (company, uid(customer_id))).fetchone()
    return bool(row and json.loads(row[0]).get("pendingOwner"))


def require_available(data, *, assigning=False):
    need(not data.get("trashed"), "该客户已移入回收站。", 409)
    need(assigning or not data.get("pendingOwner"), "请先分配客户负责人，再办理新业务。", 409)
    need(not data.get("paused"), "该客户已停用，仅可查阅历史业务。", 409)
    need(not data.get("poolTeam"), "请先完成公海认领审批，再办理新业务。", 409)


def check_business(db, company, header, *, allow_pending_owner=False):
    """Only for new transactions. Reopening a past order must not revalidate its snapshot."""
    if header.get("customerId"):
        row = db.execute("SELECT data FROM customers WHERE company=? AND id=?",
                         (company, uid(header["customerId"]))).fetchone()
        need(row, "找不到关联的客户档案。", 409)
        # Existing signed and paid contracts can proceed without assigning the customer.
        data = json.loads(row[0])
        pending = data.get("pendingOwner") and pending_order_customer(db, company, header["customerId"])
        require_available(data, assigning=allow_pending_owner or pending)
    elif header.get("customer"):
        rows = db.execute("SELECT data FROM customers WHERE company=? AND replace(name_key,' ','')=?",
                          (company, compact_name(header["customer"])))
        candidates = [json.loads(row[0]) for row in rows]
        if allow_pending_owner and len(candidates) == 1:
            require_available(candidates[0], assigning=True)
            return
        need(not any(c.get("paused") or c.get("poolTeam") or c.get("pendingOwner") or c.get("trashed")
                     for c in candidates),
             "该名称有停用、已删除或未分配的客户，请先核对客户档案。", 409)


def public(row):
    data = json.loads(row["data"])
    data.pop("quoteGrants", None)  # Only the owner and administrators manage this list.
    return {
        **data, "id": row["id"], "code": "KH-" + str(row["serial"]).zfill(5),
        "ownerId": row["owner"], "revision": row["revision"],
    }


def directory(db, company, owner=None, *, private=False):
    return [public(row) for row in db.execute(
        """SELECT c.* FROM customers c WHERE c.company=? AND json_extract(c.data,'$.trashed') IS NULL
           AND (? IS NULL OR c.owner=? OR (NOT ? AND EXISTS (
               SELECT 1 FROM quotes q WHERE q.company=c.company AND q.owner=? AND json_extract(q.header,'$.customerId')=c.id
           ))) ORDER BY c.serial DESC""", (company, owner, owner, private, owner),
    )]


def get(db, company, customer_id, *, owner=None, private=False):
    row = db.execute(
        """SELECT c.* FROM customers c WHERE c.company=? AND c.id=? AND json_extract(c.data,'$.trashed') IS NULL
           AND (? IS NULL OR c.owner=? OR (NOT ? AND EXISTS (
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


def child_rows(data, field, *, incomplete=()):
    rows = data.get(field, [])
    need(isinstance(rows, list) and len(rows) <= 150, "联系人或地址列表无效。")
    result, keys, defaults = [], set(), set()
    for raw in rows:
        need(isinstance(raw, dict), "联系人或地址格式无效。")
        key = uid(raw.get("id"))
        need(key not in keys, "同一联系人或地址重复。")
        keys.add(key)
        fields = (("name", "role", "decisionRole", "phone", "email", "sourceId", "department", "mobile", "fax", "notes")
                  if field == "contacts" else ("kind", "label", "address", "postalCode"))
        item = {k: string(raw.get(k), 4000 if k == "notes" else 500) for k in fields}
        if field == "contacts":
            if key in incomplete and not item["name"]:
                need(raw.get("paused") is True, "请先补全联系人姓名再启用。")
                item["needsName"] = True
            else:
                need(any(x.isalnum() for x in item["name"]), "请填写有效的联系人姓名或部门。")
            item["paused"] = raw.get("paused", False)
            need(isinstance(item["paused"], bool) and not (item["paused"] and raw.get("isDefault")),
                 "停用的联系人不能设为主联系人。")
            need(not item["email"] or re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", item["email"]), "请核对联系人邮箱。")
        else:
            need(item["kind"] in ("main", "delivery", "invoice") and item["address"], "请选择地址类型并填写地址。")
            refs = raw.get("contactIds", [])
            need(isinstance(refs, list) and len(refs) <= 150, "关联联系人无效。")
            item["contactIds"] = list(dict.fromkeys(uid(v) for v in refs))
        is_default = raw.get("isDefault", False)
        need(isinstance(is_default, bool), "默认标记无效。")
        kind = item.get("kind", "contact")
        if is_default:
            need(kind not in defaults, "每类资料只可设一个默认项。")
            defaults.add(kind)
        result.append({**item, "id": key, "isDefault": is_default})
    return result


def save(db, company, owner, raw, *, updating=False, own_only=False, private=False, members=None, attribution="",
         pending=False):
    key = uid(raw.get("id"))
    old = db.execute("SELECT * FROM customers WHERE id=? AND company=?", (key, company)).fetchone()
    need(not old or not json.loads(old["data"]).get("trashed"), "找不到此公司的客户档案。", 404)
    if old and private:
        need(old["owner"] == owner, "找不到本人可办理的客户档案。", 404)
    if updating:
        need(old, "找不到此公司的客户档案。", 404)
        need(not own_only or old["owner"] == owner, "只能修改本人负责的客户档案。", 403)
        need(old["revision"] == raw.get("revision"), "档案已被更新，请重新载入后再编辑。", 409)
    elif old:
        need(not own_only or old["owner"] == owner, "只能保存本人负责的客户档案。", 403)
        return public(old)  # Same create request retried after an interrupted response.
    previous = json.loads(old["data"]) if old else {}
    need(not previous.get("paused"), "客户已停用，请恢复使用后再编辑。", 409)
    need(not previous.get("poolTeam"), "未分配的客户不能直接编辑。", 409)
    data = dict(previous)
    for k in ("name", "alias", "region", "taxId", "notes", "sourceCode", "category", "sourceDepartment",
              "legalRepresentative", "groupName", "customerGrade"):
        data[k] = string(raw.get(k, previous.get(k)), 4000 if k == "notes" else 500)
    if "nextFollowupOn" in raw:
        next_followup = string(raw["nextFollowupOn"], 32)
        if next_followup:
            try:
                need(date.fromisoformat(next_followup).isoformat() == next_followup, "请核对下次跟进日期。")
            except ValueError:
                need(False, "请核对下次跟进日期。")
        data["nextFollowupOn"] = next_followup
    profile = raw.get("profile")
    if isinstance(profile, dict) and "industry" in profile:
        data["profile"] = {**(previous.get("profile") or {}), "industry": string(profile["industry"], 500)}
    if previous.get("imported"):
        need(data["sourceCode"] == previous.get("sourceCode"), "已导入的原客户编码不可更改。", 409)
    if data["sourceCode"] and data["sourceCode"] != previous.get("sourceCode"):
        duplicates = db.execute("SELECT json_extract(data,'$.sourceCode') FROM customers WHERE company=? AND id<>?",
                                (company, key))
        need(not any(code and normalized(code) == normalized(data["sourceCode"]) for code, in duplicates),
             "原客户编码已存在，请核对后再保存。", 409)
    need(data["name"] and data["name"] != "客户待补录", "请填写客户全称。")
    name_key = normalized(data["name"])
    if not old or old["name_key"] != name_key:
        check_business(db, company, {"customer": data["name"]})
        same = db.execute(
            "SELECT 1 FROM customers WHERE company=? AND id<>? AND replace(name_key,' ','')=? LIMIT 1",
            (company, key, compact_name(name_key)),
        ).fetchone()
        need(not same or raw.get("allowSameName") is True, "已有同名客户，请先核对档案，或确认另建。", 409)
    incomplete = {p["id"] for p in previous.get("contacts", []) if p.get("needsName")}
    data["contacts"] = child_rows(raw, "contacts", incomplete=incomplete) if "contacts" in raw else previous.get("contacts", [])
    data["addresses"] = child_rows(raw, "addresses") if "addresses" in raw else previous.get("addresses", [])
    refs = {c["id"] for c in data["contacts"]}
    ids = [normalized(c["sourceId"]) for c in data["contacts"] if c.get("sourceId")]
    need(len(ids) == len(set(ids)), "原联系人 ID 不能重复。")
    need(all(set(a.get("contactIds", [])) <= refs for a in data["addresses"]), "收货地址只能关联本客户的联系人。")
    biz = raw.get("business", {})
    need(isinstance(biz, dict), "商务资料无效。")
    data["business"] = {k: string(biz.get(k, previous.get("business", {}).get(k)), 500) for k in BUSINESS_FIELDS}
    for k, upper, pattern in (("taxRate", 100, r"\d{1,3}(?:\.\d{1,4})?"), ("statementDay", 31, r"\d{1,2}"),
                              ("creditLimit", 10**15, r"\d{1,15}(?:\.\d{1,2})?")):
        v = data["business"][k]
        need(not v or (re.fullmatch(pattern, v) and float(v) <= upper), "请核对税率、对账日或信用额度。")
    others = raw.get("assistants", previous.get("assistants", []))
    need(isinstance(others, list) and len(others) <= 30 and all(isinstance(v, str) and v for v in others),
         "协办人无效。")
    data["assistants"] = list(dict.fromkeys(others))
    data["coordinator"] = string(raw.get("coordinator", previous.get("coordinator")), 100)
    allowed = set(members or ())
    need(set(others) <= allowed.union(previous.get("assistants", []))
         and (not data["coordinator"] or data["coordinator"] in allowed or data["coordinator"] == previous.get("coordinator")),
         "请选择可用的同组人员。", 403)
    need((old["owner"] if old else owner) not in others, "负责人不能同时列为协办人。")
    data["status"] = raw.get("status", previous.get("status", "跟进中"))
    data["priority"] = raw.get("priority", previous.get("priority", False))
    need((data["status"] in ("跟进中", "合作中") or (previous.get("imported") and data["status"] == ""))
         and isinstance(data["priority"], bool), "客户标记无效。")
    if updating:
        fields = [label for key, label in CHANGE_LABELS.items() if previous.get(key) != data.get(key)
                  and (key in previous or data[key] and (key != "business" or any(data[key].values())))]
        revision = old["revision"] + 1
        db.execute("UPDATE customers SET data=?, name_key=?, revision=revision+1 WHERE company=? AND id=?",
                   (encoded(data), name_key, company, key))
    else:
        fields, revision = ["建立档案"], 1
        if pending:
            owner = ""
            data["pendingOwner"] = True
        number = db.execute("SELECT COALESCE(MAX(serial),0)+1 FROM customers WHERE company=?", (company,)).fetchone()[0]
        db.execute("INSERT INTO customers(id,company,serial,owner,name_key,revision,data) VALUES(?,?,?,?,?,1,?)",
                   (key, company, number, owner, name_key, encoded(data)))
    if fields:
        if attribution:
            fields.append(attribution)
        db.execute("INSERT INTO customer_changes VALUES(?,?,?,?,?)",
                   (company, key, revision, datetime.now(timezone.utc).isoformat(), encoded(fields)))
    return get(db, company, key)


def quotation_party(db, company, customer_id, contact_id, *, owner=None, private=False, draft=False):
    customer = get(db, company, customer_id, owner=owner, private=private)
    require_available(customer, assigning=draft)
    contact = None
    if contact_id:
        contact = next((c for c in customer["contacts"] if c["id"] == uid(contact_id)), None)
        need(contact, "本单联系人不属于所选客户，请重新选择。")
        need(not contact.get("paused"), "本单联系人已停用，请重新选择。")
        contact = {k: contact[k] for k in ("id", "name", "role", "phone", "mobile", "email", "department", "isDefault") if k in contact}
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
