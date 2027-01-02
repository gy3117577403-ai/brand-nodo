"""Sales quotation scopes. A preview never creates another quote.

At submission the current document keeps its number, files and review history.
Only the unquoted work moves to an ordinary linked draft, in the same transaction.
"""
import json
import uuid

import accounts
import quote_flow
from workspace_common import encoded, need


def refs(lines):
    return [{"key": line["key"], "revision": line["revision"]} for line in lines]


def editable(doc):
    return not any(doc.get(key) for key in ("review", "hasOfficialVersion", "directFlow",
                                            "draftVersion", "copiedVersionId", "legacyAEQuote"))


def validate_links(lines, selected):
    for item in lines:
        source = item["fields"].get("accessorySource")
        if source:
            need((source in selected) == (item["key"] in selected),
                 "请将单独报价的附件与来源柜体放在同一批，避免重复计价。", 409)


def set_disposition(db, doc, key, state, at):
    need(editable(doc), "当前版本不能调整报价范围。", 409)
    need(state in ("later", "cancelled", "active"), "请选择产品报价状态。")
    item = next(line for line in doc["lines"] if line["key"] == key)
    source = item["fields"].get("accessorySource") or key
    group = [line for line in doc["lines"] if line["key"] == source or
             line["fields"].get("accessorySource") == source]
    need(all(not line.get("engineering") and not line.get("receipt") and line["status"] != "submitted"
             for line in group), "该产品已有技术交接，请先核对交接记录。", 409)
    for line in group:
        db.execute("""UPDATE lines SET seed=CASE WHEN ?='active' THEN json_remove(seed,'$.quoteDisposition')
                      ELSE json_set(seed,'$.quoteDisposition',?) END, updated=?,revision=revision+1
                      WHERE quote_id=? AND id=?""", (state, state, at, doc["id"], line["key"]))
    db.execute("""UPDATE quotes SET header=json_remove(header,'$.draftQuoteGenerated',
                  '$.draftQuoteOutput.batchLineKeys') WHERE id=?""", (doc["id"],))
    if db.principal:
        label = {"later": "暂不报价", "cancelled": "取消产品报价", "active": "恢复报价"}[state]
        accounts.audit(db, db.owner, label + " · " + item["name"][:80], doc["id"])


def check_scope(doc, keys):
    need(isinstance(keys, list) and 0 < len(keys) <= len(doc["lines"]) and
         all(isinstance(key, str) for key in keys), "请勾选本次报价产品。")
    selected = set(keys)
    rows = [line for line in doc["lines"] if line["key"] in selected]
    need([line["key"] for line in rows] == keys, "产品范围已变化，请重新核对。", 409)
    need(all(not line.get("quoteDisposition") for line in rows), "请先恢复已暂缓或取消的产品。", 409)
    if len(keys) < len(doc["lines"]):
        need(editable(doc), "已审核、修订及直接选型单据不能拆分。", 409)
        validate_links(doc["lines"], selected)
        need(all(line["status"] in ("confirmed", "submitted") for line in rows),
             "本次报价中仍有产品未完成选型。", 409)
    return rows


def selected_lines(doc):
    keys = doc.get("draftQuoteOutput", {}).get("batchLineKeys")
    return check_scope(doc, keys) if keys else doc["lines"]


def scope_for_preview(doc):
    lines = selected_lines(doc)
    # The pending rows are not part of this sale. Never price them as zero.
    need(all(not line.get("quoteDisposition") for line in lines), "请核对本次报价范围。", 409)
    return {**doc, "lines": lines}


def pending(doc, chosen):
    keys = {line["key"] for line in chosen}
    return refs([line for line in doc["lines"] if line["key"] not in keys])


def valid_generation(generated, lines, output):
    keys = set(output.get("batchLineKeys", ()))
    if not keys:
        return not generated.get("pendingLines") and generated["lines"] == refs(lines)
    return (generated["lines"] == refs([line for line in lines if line["key"] in keys])
            and generated.get("pendingLines") == refs([line for line in lines if line["key"] not in keys]))


def output_for(output, keys, carry_freight):
    value = {k: v for k, v in output.items() if k not in (
        "batchLineKeys", "projectFreightCents", "freightCents", "productFreightCents")}
    for k in ("productDiscountFactors", "edits"):
        if k in value:
            value[k] = {lid: entry for lid, entry in value[k].items() if lid in keys}
    if carry_freight:
        value["projectFreightCents"] = output["projectFreightCents"]
    else:
        value["revision"] = 0
        value["projectFreightCents"] = 0
        value.pop("orderNature", None)
    return value


def cost_scope(header, keys, carry_freight):
    if "costFreightSetting" in header:
        setting = dict(header["costFreightSetting"])
        setting["unitCents"] = {k: v for k, v in setting.get("unitCents", {}).items() if k in keys}
        if not carry_freight:
            setting.pop("projectCents", None)
        header["costFreightSetting"] = setting


def split_for_review(db, quote, doc, data, allocate_code, at):
    """Run only under BEGIN IMMEDIATE, before the usual approval path.

    A stale, reused or cross-owner request cannot move products. Any later error
    in calculation or review rolls the entire change back, including numbering.
    """
    qid = doc["id"]
    settings = doc.get("draftQuoteOutput", {})
    generated = doc.get("draftQuoteGenerated", {})
    scope = scope_for_preview(doc)
    rows = scope["lines"]
    rest = pending(doc, rows)
    if not rest:
        return False
    need(db.in_transaction and doc["ownerId"] == db.owner, "仅报价负责人可分批送审。", 403)
    need(generated.get("at") and generated["at"] == data.get("generatedAt")
         and valid_generation(generated, doc["lines"], settings)
         and generated.get("outputRevision") == settings.get("revision") == data.get("outputRevision")
         and isinstance(data.get("lines"), list)
         and all(isinstance(line, dict) for line in data["lines"])
         and [{"key": line.get("key"), "revision": line.get("revision")} for line in data["lines"]] == refs(rows),
         "本次报价范围已变化，请重新生成。", 409)
    need("projectFreightCents" in settings, "请先核对本批运费。", 409)
    left = {r["key"] for r in rest}
    keys = {line["key"] for line in rows}
    need(not any(line.get("receipt") or line.get("engineering") or line["status"] == "submitted"
                 for line in doc["lines"] if line["key"] in left),
         "未选产品已交接技术，请保留在原单核对，不能拆离已有任务。", 409)
    ids = encoded(sorted(left))
    need(not db.execute("""SELECT 1 FROM costing_receipts WHERE quote_id=? AND line_id IN (SELECT value FROM json_each(?))
                         UNION ALL SELECT 1 FROM quote_technical_costings WHERE quote_id=? AND state!='superseded'""",
                        (qid, ids, qid)).fetchone(), "本单已有技术核算记录，不能拆离核算依据。", 409)
    header = json.loads(quote["header"])
    family = header.setdefault("quoteFamily", {"id": qid, "code": quote["code"], "number": 1})
    family_id = family["id"]
    next_number = db.execute("""SELECT coalesce(max(json_extract(header,'$.quoteFamily.number')),1)+1
                              FROM quotes WHERE company=? AND json_extract(header,'$.quoteFamily.id')=?""",
                             (quote["company"], family_id)).fetchone()[0]
    next_id = str(uuid.uuid4())
    code = allocate_code(db)
    carry = {k: header[k] for k in (
        "company", "companyId", "owner", "ownerId", "customer", "customerId", "contactId",
        "customerSnapshot", "subject", "source", "project", "due", "inquiryType", "bid",
        "originInquiryId", "originOpportunityId", "costFreightSetting") if k in header}
    carry.update(id=next_id, code=code, createdAt=at, quoteFamily={**family, "number": next_number},
                 draftQuoteOutput=output_for(settings, left, False))
    header["draftQuoteOutput"] = output_for(settings, keys, True)
    header["draftQuoteGenerated"].pop("pendingLines", None)
    cost_scope(header, keys, True)
    cost_scope(carry, left, False)
    db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)",
               (next_id, quote["company"], quote["owner"], code, encoded(carry)))
    db.execute("INSERT INTO office_quote_teams SELECT ?,team FROM office_quote_teams WHERE quote_id=?",
               (next_id, qid))
    db.execute("""INSERT INTO quote_customer_links
                  (company,request_id,actor,customer_id,changed_at,fingerprint,customer_revision,created_customer)
                  SELECT company,?,actor,customer_id,?,fingerprint,customer_revision,0
                  FROM quote_customer_links WHERE company=? AND request_id=? AND actor=? AND customer_id=?""",
               (next_id, at, quote["company"], qid, db.owner, doc.get("customerId")))
    # Preserve IDs and file contents. Insert the destination before reparenting
    # file references so foreign keys remain valid throughout the transaction.
    made = db.execute("""INSERT INTO lines(quote_id,id,ordinal,seed,fields,status,revision,reason,updated)
                       SELECT ?,id,ordinal,seed,fields,status,revision,reason,updated FROM lines
                       WHERE quote_id=? AND id IN (SELECT value FROM json_each(?))""", (next_id, qid, ids))
    need(made.rowcount == len(left), "剩余产品已变化，请刷新后重试。", 409)
    db.execute("UPDATE files SET quote_id=? WHERE quote_id=? AND line_id IN (SELECT value FROM json_each(?))",
               (next_id, qid, ids))
    db.execute("UPDATE draft_drawings SET quote_id=? WHERE quote_id=?", (next_id, qid))
    moved = db.execute("DELETE FROM lines WHERE quote_id=? AND id IN (SELECT value FROM json_each(?))",
                       (qid, ids))
    need(moved.rowcount == len(left), "产品分批未完成，操作已撤回。", 409)
    for target in (qid, next_id):
        order = [r[0] for r in db.execute("SELECT id FROM lines WHERE quote_id=? ORDER BY ordinal", (target,))]
        db.executemany("UPDATE lines SET ordinal=?,seed=json_set(seed,'$.number',?) WHERE quote_id=? AND id=?",
                       [(i, i, target, key) for i, key in enumerate(order, 1)])
    db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    if db.principal:
        accounts.audit(db, db.owner, f"本批送审 {len(keys)} 项，剩余 {len(left)} 项转入 {code}", qid)
        accounts.audit(db, db.owner, "继续报价 · 来源 " + quote["code"], next_id)
    return True


def related(db, quote, family, *, cache=None):
    """Limit navigation to the same company, customer and accessible sales records."""
    if not family or db.principal and db.principal.role not in ("sales", "admin"):
        return []
    if quote["owner"] != db.owner and not db.team_read:
        return []
    # Request-local only. Never share one owner's siblings with another account.
    key = (quote["company"], quote["owner"], family["id"], json.loads(quote["header"]).get("customerId"))
    if cache is not None and key in cache:
        return cache[key]
    rows = db.execute("""
        SELECT q.id,q.code,json_extract(q.header,'$.quoteFamily.number') AS seq,
          json_extract(q.header,'$.draftVersion') AS draft,
          (SELECT count(*) FROM lines l WHERE l.quote_id=q.id) AS total,
          (SELECT count(*) FROM lines l WHERE l.quote_id=q.id AND
           json_extract(l.seed,'$.quoteDisposition') IS NULL) AS available,
          (SELECT count(*) FROM lines l WHERE l.quote_id=q.id AND l.status='confirmed'
           AND json_extract(l.seed,'$.quoteDisposition') IS NULL) AS ready,
          (SELECT count(*) FROM lines l WHERE l.quote_id=q.id AND
           json_extract(l.seed,'$.quoteDisposition')='later') AS deferred,
          r.submitted_at AS submitted, r.version AS review,
          CASE WHEN r.submitted_at IS NOT NULL AND (v.id IS NULL OR json_extract(q.header,'$.draftVersion')=r.version)
            THEN r.submitted_snapshot END AS pending,
          v.id AS version_id,v.number,json_extract(v.snapshot,'$.freightCents') AS freight,
          d.occurred_at, json_extract(v.snapshot,'$.amountCents') AS amount,
          (SELECT f.outcome FROM quote_followups f WHERE f.version_id=v.id AND f.company=q.company
           AND f.outcome IN ('won','lost','reopen','hold','resume') ORDER BY f.rowid DESC LIMIT 1) AS feedback,
          (SELECT o.id FROM quote_sales_orders o WHERE o.company=q.company AND o.version_id=v.id
           AND NOT coalesce(json_extract(o.snapshot,'$.cancelled'),0) LIMIT 1) AS order_id
        FROM quotes q LEFT JOIN quote_versions v ON v.quote_id=q.id AND v.company=q.company AND
          v.number=(SELECT max(v2.number) FROM quote_versions v2 WHERE v2.quote_id=q.id)
        LEFT JOIN quote_review_rounds r ON r.quote_id=q.id AND
          r.round=(SELECT max(r2.round) FROM quote_review_rounds r2 WHERE r2.quote_id=q.id)
        LEFT JOIN quote_dispatches d ON d.version_id=v.id
        WHERE q.company=? AND q.owner=? AND json_extract(q.header,'$.quoteFamily.id')=?
         AND json_extract(q.header,'$.customerId') IS ?
         AND NOT EXISTS(SELECT 1 FROM quote_ledger_states l WHERE l.quote_id=q.id AND l.state='trash')
        ORDER BY seq""", key)
    result = []
    for r in rows:
        approved = r["number"] and not r["draft"]
        state = ("已转订单" if r["order_id"] else "已发出" if r["occurred_at"] else "已批准") if approved else (
            ("审核中" if r["submitted"] else "待修改") if r["review"] and r["review"] == (r["draft"] or "V1")
            else "待报价" if r["ready"] else "待选型" if r["available"] else "暂缓" if r["deferred"] else "已取消")
        if approved and not r["order_id"]:
            state = {"won": "客户已确认", "lost": "输单", "hold": "已搁置"}.get(r["feedback"], state)
        amount, freight = (r["amount"], r["freight"] or 0) if approved else (None, None)
        if state == "审核中" and r["pending"]:
            snapshot = json.loads(r["pending"])
            freight = snapshot.get("freightCents", 0)
            amount = quote_flow.review_total(snapshot["lines"], freight)
        result.append(dict(id=r["id"], code=r["code"], number=r["seq"], count=r["total"], state=state,
                           deferred=r["deferred"], cancelled=r["total"] - r["available"] - r["deferred"],
                           version=("V" + str(r["number"])) if approved else None,
                           versionId=r["version_id"] if approved else None,
                           amountCents=amount, freightCents=freight))
    if cache is not None:
        cache[key] = result
    return result


def add_navigation(db, company, versions, *, details=False):
    """Enrich authorized sales responses only. Never embed links in a frozen document."""
    if not versions or (db.principal and db.principal.role not in ("sales", "admin")):
        return
    wanted = {row["quoteId"] for row in versions}
    families = {row["id"]: row for row in db.execute("""
        SELECT id,company,owner,header FROM quotes WHERE company=?
          AND id IN (SELECT value FROM json_each(?))
          AND json_type(header,'$.quoteFamily')='object'
          AND (owner=? OR ?)""", (company, encoded(sorted(wanted)), db.owner, db.team_read))}
    cache = {}
    for version in versions:
        quote = families.get(version["quoteId"])
        if quote:
            family = json.loads(quote["header"])["quoteFamily"]
            version["quoteFamily"] = family
            # List views need the same current project status, once per family.
            if details or quote["owner"] == db.owner:
                version["relatedQuotes"] = related(db, quote, family, cache=cache)
