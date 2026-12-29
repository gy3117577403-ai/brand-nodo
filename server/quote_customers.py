"""Link quotation drafts and claim unassigned customers after the first successful sales draft."""
from datetime import datetime, timezone
import hashlib
import json
import re

import accounts
import customers
from workspace_common import encoded, need, string, uid


def suggestions(desk):
    recent = desk.db.execute("""SELECT l.customer_id, MAX(l.changed_at) AS stamp
        FROM quote_customer_links l JOIN customers c ON l.company=c.company AND c.id=l.customer_id
        WHERE l.company=? AND l.actor=? AND json_extract(c.data,'$.trashed') IS NULL
        AND NOT COALESCE(json_extract(c.data,'$.paused'),0) AND json_extract(c.data,'$.poolTeam') IS NULL
        AND (? OR c.owner=? OR (c.owner='' AND json_extract(c.data,'$.pendingOwner')=1)
             OR EXISTS(SELECT 1 FROM json_each(c.data,'$.quoteGrants') g WHERE g.key=l.actor))
        GROUP BY l.customer_id ORDER BY stamp DESC LIMIT 5""", (desk.company, desk.me, desk.admin, desk.me))
    removed = []
    if desk.admin and desk.actor:
        removed = [dict(id=r[0], name=r[1], revision=r[2], code=f"KH-{r[3]:05d}") for r in desk.db.execute("""
            SELECT id,json_extract(data,'$.name'),revision,serial FROM customers
            WHERE company=? AND json_extract(data,'$.trashed') IS NOT NULL""", (desk.company,))]
    result = dict(recent=[r[0] for r in recent], removed=removed)
    if desk.actor and desk.actor.role == "sales" and not desk.admin:
        # Keep delegated names out of the CRM directory, activity and contact endpoints.
        grants = [quote_reference(r) for r in desk.db.execute("""
            SELECT * FROM customers c WHERE company=? AND owner NOT IN ('', ?)
            AND json_extract(data,'$.trashed') IS NULL AND json_extract(data,'$.poolTeam') IS NULL
            AND NOT COALESCE(json_extract(data,'$.paused'),0)
            AND EXISTS(SELECT 1 FROM json_each(c.data,'$.quoteGrants') g WHERE g.key=?)
            ORDER BY serial DESC""", (desk.company, desk.me, desk.me))]
        if grants:
            result["granted"] = grants
    return result


def draft_receipt(desk, request_id):
    """Resolve a lost response without retrying a claim or exposing another user's draft."""
    row = desk.db.execute("""SELECT l.customer_id,q.code FROM quote_customer_links l
        LEFT JOIN quotes q ON q.company=l.company AND q.id=l.request_id AND q.owner=l.actor
        WHERE l.company=? AND l.actor=? AND l.request_id=?
        AND NOT EXISTS(SELECT 1 FROM quote_ledger_states s WHERE s.quote_id=l.request_id AND s.state='trash')
        AND NOT EXISTS(SELECT 1 FROM deleted_quote_drafts d WHERE d.company=l.company AND d.id=l.request_id)""",
        (desk.company, desk.me, uid(request_id))).fetchone()
    if not row or not row["code"]:
        return dict(customerId=row[0] if row else None)
    return dict(customerId=row["customer_id"], code=row["code"])


def quote_reference(row):
    return dict(id=row["id"], name=json.loads(row["data"])["name"],
                revision=row["revision"], code=f"KH-{row['serial']:05d}")


def draft_party(db, company, key, contact, *, delegated=False, draft=True, owner=None, private=False):
    need(not (delegated and contact), "报价授权不包含客户联系人。", 403)
    party = customers.quotation_party(db, company, key, contact, draft=draft, owner=owner, private=private)
    if delegated:
        party["customerSnapshot"]["addresses"] = []
    return party


def draft_only(db, company, qid, actor):
    row = db.execute("SELECT company,owner,code,header FROM quotes WHERE id=?", (qid,)).fetchone()
    if row:
        need(row["company"] == company and row["owner"] == actor, "只能修改本人的报价草稿。", 403)
        frozen = db.execute("""SELECT 1 FROM quote_versions WHERE quote_id=?
            UNION ALL SELECT 1 FROM quote_review_rounds WHERE quote_id=?
            UNION ALL SELECT 1 FROM costing WHERE quote_id=?
            UNION ALL SELECT 1 FROM quote_ledger_states WHERE quote_id=? AND state='trash'""", (qid,)*4)
        need(not frozen.fetchone(), "当前报价已送审、已核算或已移除，历史资料保留原样。", 409)
    return row


def guard_submission(db, company, doc, *, check_owner=False):
    key = doc.get("customerId")
    if not key:
        guard_unlinked(db, company, doc)
        return
    current = db.execute("SELECT owner,data FROM customers WHERE company=? AND id=?",
                         (company, uid(key))).fetchone()
    need(current, "找不到关联的客户档案。", 409)
    data = json.loads(current["data"])
    # Only the quote workflow can proceed before assignment. Contracts and orders keep their own checks.
    pending = (not current["owner"] and data.get("pendingOwner") and
               customers.may_quote_unassigned(db.principal) and db.principal.id == db.owner)
    customers.require_available(data, assigning=pending)
    if not pending and (check_owner or db.principal and db.principal.role == "sales"):
        need(current["owner"] == db.owner or db.owner in data.get("quoteGrants", {}),
             "客户归属或报价授权已变化，请与负责人核对。", 403)


def guard_unlinked(db, company, doc):
    # A name-only legacy quote must not bypass an existing customer's access policy.
    if db.principal and db.principal.role == "sales" and doc.get("customer"):
        name = customers.compact_name(doc["customer"])
        exists = db.execute("""SELECT 1 FROM customers WHERE company=? AND replace(name_key,' ','')=?
            AND json_extract(data,'$.trashed') IS NULL LIMIT 1""", (company, name)).fetchone()
        need(not exists, "请先从客户档案选择有权报价的客户。", 403)


def claim_after_link(desk, row, code, now):
    """The link, ownership and audit history share the caller's write transaction."""
    data = json.loads(row["data"])
    need(not row["owner"] and data.pop("pendingOwner", False), "客户归属已变化，请重新选择。", 409)
    customers.require_available(data)
    data.pop("quoteGrants", None)
    allowed = {p["id"] for p in desk.people.values() if p["team"] == desk.team and p["id"] != desk.me}
    data["assistants"] = [p for p in data.get("assistants", []) if p in allowed]
    if data.get("coordinator") not in allowed:
        data["coordinator"] = ""
    changed = desk.db.execute("""UPDATE customers SET owner=?,data=?,revision=revision+1
        WHERE company=? AND id=? AND owner='' AND revision=? AND json_extract(data,'$.pendingOwner')=1""",
        (desk.me, encoded(data), desk.company, row["id"], row["revision"]))
    need(changed.rowcount == 1, "客户已有负责人，请取得报价授权后再试。", 409)
    label = "创建报价草稿 " + code + " · 自动归属 · " + desk.actor.name
    desk.db.execute("INSERT INTO customer_changes VALUES(?,?,?,?,?)",
                    (desk.company, row["id"], row["revision"] + 1, now, encoded([label])))
    accounts.audit(desk.db, desk.me, label, row["id"])


def verify_changes(before, data, confirmed):
    # A quote may append contacts or addresses, but must never silently remove existing ones.
    for group in ("contacts", "addresses"):
        if group not in data:
            continue
        rows = data[group]
        need(isinstance(rows, list) and all(isinstance(p, dict) for p in rows), "联系人或地址无效。")
        current = {uid(p.get("id")): p for p in rows}
        for previous in before.get(group, []):
            key = previous["id"]
            need(key in current, "请在客户档案中单独移除联系人或地址。", 409)
            need(confirmed or not any(v and current[key].get(k) != v for k,v in previous.items() if k != "id"),
                 "已有资料将更新，请先确认。", 409)
    for key in ("name", "alias", "region", "category", "notes", "sourceCode", "sourceDepartment"):
        need(confirmed or not before.get(key) or key not in data or data[key] == before[key],
             "已有资料将更新，请先确认。", 409)
    need(confirmed or all(k not in data or data[k] == before.get(k, {} if k == "business" else "")
                          for k in ("business", "taxId")), "请确认商务与开票资料变更。", 409)


def created_for_quote(db, company, request_id, code):
    row = db.execute("""SELECT l.created_customer, c.fields FROM quote_customer_links l
        LEFT JOIN customer_changes c ON c.company=l.company AND c.customer_id=l.customer_id AND c.revision=1
        WHERE l.company=? AND l.request_id=?""", (company, request_id)).fetchone()
    if not row:
        return False
    if row["created_customer"] is not None:
        return bool(row["created_customer"])
    # Older links recorded the source on the customer's initial creation event.
    fields = json.loads(row["fields"]) if row["fields"] else []
    return "建立档案" in fields and any(field.endswith(" · 报价 " + code) for field in fields)


def sync(desk, payload):
    db, company, me = desk.db, desk.company, desk.me
    need(db.in_transaction, "请在保存草稿时关联客户。", 409)
    qid, key = uid(payload.get("requestId")), uid(payload.get("customerId"))
    quote = draft_only(db, company, qid, me)
    code = quote["code"] if quote else string(payload.get("code"), 21)
    prefix = getattr(db, "number_prefix", "")
    need(re.fullmatch(re.escape(prefix) + r"S[0-9]{1,15}", code), "请核对报价单号。")
    link = db.execute("SELECT * FROM quote_customer_links WHERE company=? AND request_id=?",
                      (company, qid)).fetchone()
    need(not link or link["actor"] == me, "只能修改本人的报价草稿。", 403)
    header = json.loads(quote["header"]) if quote else {}
    previous = header.get("customerId") or (link and link["customer_id"])
    need(not previous or previous == key, "草稿已关联其他客户，请重新打开报价。", 409)
    raw = payload.get("fields")
    creating = payload.get("create") is True
    # Only replay the exact same request. A retry must not discard later changes or overwrite other drafts.
    fingerprint = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    replay = link and link["fingerprint"] == fingerprint
    if replay:
        raw = None
    elif creating:
        need(not previous and isinstance(raw, dict), "请核对新客户资料。")
        need(not db.execute("SELECT 1 FROM customers WHERE id=?", (key,)).fetchone(), "客户已存在，请重新搜索。", 409)
    old, delegated = (None, False) if creating and not link else desk.quote_row(key)
    need(not delegated or (raw is None and not creating), "仅获报价授权，不能修改客户资料。", 403)
    before = json.loads(old["data"]) if old else {}
    customers.require_available(before, assigning=True)
    source = "报价 " + code
    if raw is not None:
        need(isinstance(raw, dict), "请检查需要同步的客户字段。")
        fields = {k:raw[k] for k in ("name", "alias", "category", "sourceDepartment", "sourceCode", "region",
                  "taxId", "business", "notes", "contacts", "addresses") if k in raw}
        fields.update(id=key, revision=payload.get("revision"))
        verify_changes(before, fields, payload.get("confirmed") is True)
        if not old or "name" in fields and fields["name"] != before.get("name"):
            name = customers.compact_name(string(fields.get("name"), 500))
            need(not db.execute("""SELECT 1 FROM customers WHERE company=? AND id<>?
                 AND replace(name_key,' ','')=?""", (company, key, name)).fetchone(),
                 "已存在同名客户，请选择已有档案或联系管理员核对回收站。" if desk.admin else
                 "已存在同名客户，请选择已有档案。若无法选择，请联系客户负责人或管理员开通报价权限。", 409)
        if old:
            need(old["revision"] == fields["revision"], "档案已被更新，请重新载入后再编辑。", 409)
        if not old or any(value != before.get(k) for k,value in fields.items() if k not in ("id", "revision")):
            desk.save(key if old else "", fields, source=source)
        else:
            raw = None  # Choosing a contact only changes this draft, not the company directory.
    else:
        expected = link["customer_revision"] if replay else payload.get("revision")
        need(old and old["revision"] == expected, "客户资料已更新，请重新选择。", 409)
    contact = payload.get("contactId")
    party = draft_party(db, company, key, contact, delegated=delegated)
    created_customer = old is None or created_for_quote(db, company, qid, code)
    party["customerCreatedForQuote"] = created_customer
    if quote and any(header.get(k) != v for k,v in party.items()):
        header.update(party)
        header.pop("draftQuoteGenerated", None)
        db.execute("UPDATE quotes SET header=? WHERE company=? AND id=?", (encoded(header), company, qid))
    now = datetime.now(timezone.utc).isoformat()
    row = old if delegated else desk.row(key)
    claim = bool(desk.actor and desk.actor.role == "sales" and desk.actor.id == me and not desk.pending_quotes
                 and not desk.actor.temporary and not (quote or link or delegated or row["owner"])
                 and before.get("pendingOwner"))
    db.execute("""INSERT INTO quote_customer_links
                  (company,request_id,actor,customer_id,changed_at,fingerprint,customer_revision,created_customer)
                  VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(company,request_id) DO UPDATE SET
                  changed_at=excluded.changed_at, fingerprint=excluded.fingerprint,
                  customer_revision=excluded.customer_revision, created_customer=excluded.created_customer""",
               (company, qid, me, key, now, fingerprint, row["revision"] + int(claim), created_customer))
    if claim:
        claim_after_link(desk, row, code, now)
        row = desk.row(key)
    customer = quote_reference(row) if delegated else desk.view(row)
    if desk.actor and (not link or raw is not None):
        accounts.audit(db, me, source + " · 同步客户资料", key)
    return dict(party=party, customer=customer, code=code)
