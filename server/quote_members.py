"""Field projections and commands for verified employees on the sales quote ledger."""
from contextlib import closing
from dataclasses import replace
from datetime import date
import json
from pathlib import Path
import sqlite3
from urllib.parse import parse_qs
from uuid import uuid4

import accounts
from business_permissions import Grants
import organization
import quote_bom
import quote_customers
import quote_flow
import quote_ledger as ledger
import staff_access
import staff_business
from staff_directory import digest
from workspace_common import encoded, need, string, uid


# Supplement the existing quote. Do not duplicate headers, line items or approved versions.
SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_member_work(
    quote_id TEXT PRIMARY KEY REFERENCES quotes(id),
    costing_account TEXT NOT NULL DEFAULT '', reviewer TEXT NOT NULL DEFAULT '',
    cost_cents INTEGER, cost_note TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1
);
"""
STAGES = {"selection": "待选型", "costing": "待核算", "costed": "待送审", "revision": "待修改", "approval": "待审批",
          "approved": "待发出", "sent": "已发出"}
STATES = {"active": "日常报价", "archived": "已归档", "trash": "回收站"}
REFERENCE_FIELDS = ["code", "customer", "subject", "owner", "stage", "state", "due", "lines"]
DEFINITION = dict(name="销售报价", source="quote", recordName="报价", defaults=REFERENCE_FIELDS[:5], templates={
    "author": dict(name="销售制单", scope="author", actions=["view", "create", "edit", "submit", "revise", "dispatch"],
                   view=REFERENCE_FIELDS + ["amountCents", "unitPrices", "opinion", "costing", "reviewer", "recipient"],
                   edit=["customer", "subject", "lines", "due", "costing", "reviewer", "unitPrices", "recipient"]),
    "costing": dict(name="指定核算", scope="assigned", actions=["view", "cost"],
                    view=["code", "subject", "owner", "stage", "due", "lines", "costCents", "costNote"],
                    edit=["costCents", "costNote"]),
    "review": dict(name="主管审批", scope="assigned", actions=["view", "review"],
                   view=REFERENCE_FIELDS + ["amountCents", "unitPrices", "opinion", "version"], edit=["opinion"]),
    "browse": dict(name="团队查阅", scope="team", actions=["view"], view=REFERENCE_FIELDS),
}, actions={
    "view": dict(name="查看", role=""),
    "create": dict(name="发起报价", role="新增", writes=["customer", "subject", "lines"]),
    "edit": dict(name="编辑草稿", role="编辑", some=True),
    "revise": dict(name="退回调价", role="编辑", reads=["lines", "opinion"], writes=["unitPrices"]),
    "cost": dict(name="成本核算", role="核算", writes=["costCents"], reads=["lines"]),
    "submit": dict(name="提交审批", role="编辑", reads=["customer", "lines", "amountCents"]),
    "review": dict(name="审批与退回", role="审批", reads=["customer", "lines", "amountCents"], writes=["opinion"]),
    "dispatch": dict(name="登记发出", role="编辑", reads=["customer", "amountCents"], writes=["recipient"]),
    "download": dict(name="下载原件", role="", reads=["files"]),
    "print": dict(name="打印", role=""),
    "export": dict(name="导出", role="导出"),
    "archive": dict(name="归档", role="编辑"), "unarchive": dict(name="移出归档", role="编辑"),
    "trash": dict(name="回收草稿", role="删除"), "restore": dict(name="恢复草稿", role="删除"),
}, fields={
    "code": dict(name="报价编号"), "owner": dict(name="所属业务员"),
    "customer": dict(name="客户名称", write=["create"]),
    "subject": dict(name="项目名称", write=["create", "edit"]),
    "due": dict(name="最迟报价日期", write=["create", "edit"]),
    "stage": dict(name="办理阶段"), "state": dict(name="台账状态"),
    "createdAt": dict(name="创建时间"), "version": dict(name="报价版本"),
    "lines": dict(name="产品与规格", write=["create"]), "files": dict(name="原始附件", export=False),
    "costing": dict(name="指定核算人", write=["create", "edit"]),
    "reviewer": dict(name="指定审批人", write=["create", "edit"]),
    "costCents": dict(name="核算成本", sensitive="成本", write=["cost"]),
    "costNote": dict(name="核算说明", sensitive="成本", write=["cost"]),
    "amountCents": dict(name="销售报价", sensitive="销售价格"),
    "unitPrices": dict(name="明细单价", sensitive="销售价格", write=["revise"]),
    "profitCents": dict(name="毛利润", sensitive="利润"),
    "opinion": dict(name="审批意见", write=["review"]),
    "recipient": dict(name="发出收件人", write=["dispatch"]),
}, filters={
    "stage": dict(name="办理阶段", values=STAGES), "state": dict(name="台账状态", values=STATES),
    "mine": dict(name="提交人", values={"me": "当前成员", "other": "其他成员"}),
    "assigned": dict(name="办理人", values={"me": "本人获派", "other": "未派给本人"}),
})
MEMBER_JS = "/sales-workbench/quote-members.js"
MEMBER_CSS = "/sales-workbench/quote-members.css"
ALLOWED = {"sales": {"view", "create", "edit", "revise", "submit", "review", "dispatch", "download",
                     "print", "export", "archive", "unarchive", "trash", "restore"},
           "costing": {"view", "cost", "print", "export", "download"},
           "engineering": {"view", "print", "export", "download"}}


ROWS = """SELECT q.*, COALESCE(s.state,'active') AS state, COALESCE(s.revision,0) AS ledger_revision,
            g.team, w.costing_account, w.reviewer, w.cost_cents, w.cost_note, w.revision AS task_revision
            FROM quotes q JOIN office_quote_teams g ON g.quote_id=q.id
            LEFT JOIN quote_ledger_states s ON s.quote_id=q.id LEFT JOIN quote_member_work w ON w.quote_id=q.id
            WHERE q.company=? AND g.team=?"""


def entry(db, company, account, qid):
    row = db.execute(ROWS + " AND q.id=?", (company, account.team, qid)).fetchone()
    need(row, "未找到可访问的报价。", 404)
    return row


def subject(db, company, account, pid, state):
    policy = staff_business.policy_from_state(state, db, account, pid, company)
    return Grants(state, pid, policy, "quotes")


def facts(resource, actor, stage, state):
    return dict(stage=stage, state=state, mine="me" if actor.id == resource.author else "other",
                assigned="me" if actor.id in resource.assigned else "other")


def limit(grants, resource, actor, stage, state):
    rights = grants.resolve(resource, facts(resource, actor, stage, state))
    for action in list(rights):
        if action not in ALLOWED.get(actor.role, ()) or (action == "review" and not actor.can_review_quotes):
            del rights[action]
            continue
        if actor.role != "sales":
            rights[action]["fields"].difference_update({"unitPrices", "amountCents", "profitCents", "recipient", "opinion"})
        if actor.role == "engineering":
            rights[action]["fields"].difference_update({"costCents", "costNote"})
        if not rights[action]["fields"]:
            del rights[action]
    return rights if "view" in rights else {}


def new_fields(grants, actor):
    p = grants.policy
    resource = staff_access.Resource(actor.id, p.department, actor.team, (), actor.id, p.company, p.crew)
    return limit(grants, resource, actor, "selection", "active").get("create", {}).get("fields", set())


def evaluate(db, actor, grants, row):
    qid, owner = row["id"], row["owner"]
    info = ledger.card(db, row)
    stage = info["stage"]
    if row["costing_account"] and stage in ("selection", "costing"):
        stage = "costing" if row["cost_cents"] is None else "costed"
    assigned = {r[0] for r in db.execute("""SELECT assignee FROM engineering_tasks WHERE company=?
                AND quote_id=? AND state='working' AND assignee<>''""", (row["company"], qid))}
    if stage == "costing" and row["costing_account"]:
        assigned.add(row["costing_account"])
    if stage == "approval" and row["reviewer"]:
        assigned.add(row["reviewer"])
    dept, crew = grants.policy.units.get(owner, ("", ""))
    resource = staff_access.Resource(owner, dept, row["team"], tuple(assigned), owner, row["company"], crew, qid)
    rights = limit(grants, resource, actor, stage, row["state"])
    valid = {"view", "print", "export", "download"}
    if row["state"] == "active":
        if stage == "approval" and (not row["reviewer"] or row["reviewer"] == actor.id):
            valid.add("review")
        if stage == "costing" and row["costing_account"] == actor.id:
            valid.add("cost")
        if owner == actor.id:
            if stage in ("selection", "costing", "costed") and not db.execute(
                    "SELECT 1 FROM costing WHERE quote_id=?", (qid,)).fetchone():
                valid.add("edit")
            if stage == "revision":
                valid.add("revise")
            if stage in ("selection", "revision", "costing", "costed") and (not row["costing_account"] or row["cost_cents"] is not None):
                valid.add("submit")
            if stage == "approved":
                valid.add("dispatch")
            if stage == "selection" and not row["task_revision"]:
                valid.add("trash")
        if info["approved"] and (info["salesOrder"] or info["approved"].get("versionOutcome") == "lost"):
            valid.add("archive")
    elif row["state"] == "trash":
        valid = {"view", "restore"} if owner == actor.id else set()
    elif row["state"] == "archived":
        valid.add("unarchive")
    info.update(stage=stage, state=row["state"])
    if "edit" in rights:
        if stage == "costed":
            rights["edit"]["fields"].intersection_update({"reviewer"})
        for key, column in (("costing", "costing_account"), ("reviewer", "reviewer")):
            if row[column]:
                rights["edit"]["fields"].discard(key)
        if not rights["edit"]["fields"]:
            valid.discard("edit")
    return {a: g for a, g in rights.items() if a in valid}, info, resource


def verify(database, company, state, pid, qid):
    """Administrator diagnostic. Never return quote values or an impersonation token."""
    with closing(sqlite3.connect(Path(database).resolve().as_uri()+"?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        account = next((k for k, v in staff_business.verified_links(db, state)[0].items() if v == pid), None)
        if not account:
            return dict(items=[], note="账号尚未核实，当前没有实际业务授权。")
        actor = accounts.account(db.execute(f"SELECT {accounts.ACCOUNT_FIELDS} FROM office_accounts a WHERE a.id=?",
                                            (account,)).fetchone())
        if not staff_access.for_person(state, pid, [actor.team], company).roles:
            return dict(items=[], note="岗位权限尚未确认、已到期或需要重审。")
        grants = subject(db, company, actor, pid, state)
        if not db.execute("SELECT 1 FROM office_quote_teams WHERE quote_id=? AND team=?", (qid, actor.team)).fetchone():
            return dict(items=[], note="不在同一办理组")
        rights, _, _ = evaluate(db, actor, grants, entry(db, company, actor, qid))
        return dict(items=[dict(action=key, fields=sorted(g["fields"]), groups=sorted(g["groups"]))
                           for key, g in rights.items()])


def candidates(db, state, resource, kind):
    """Only verified employees with actual rights on this assignment may be selected."""
    result = {}
    links = staff_business.verified_links(db, state)[0]
    for r in db.execute(f"SELECT {accounts.ACCOUNT_FIELDS} FROM office_accounts a WHERE team=? AND active=1",
                        (resource.team,)):
        actor = accounts.account(r)
        if actor.id not in links or actor.id == resource.owner or not state.get("authorizations", {}).get(links[actor.id], {}).get("stamp"):
            continue
        policy = staff_access.for_person(state, links[actor.id], [actor.team], resource.company)
        policy.subject = actor.id
        grants = Grants(state, links[actor.id], policy, "quotes")
        rights = limit(grants, replace(resource, assigned=(actor.id,)), actor,
                       "approval" if kind == "reviewer" else "costing", "active")
        if ("review" if kind == "reviewer" else "cost") in rights:
            result[actor.id] = actor.name + " · " + state["units"][policy.department]["name"]
    return result


def selected_lines(db, row, info):
    if info["approved"]:
        snap = db.execute("SELECT snapshot FROM quote_versions WHERE id=?", (info["approved"]["id"],)).fetchone()
        lines = json.loads(snap[0])["lines"]
        return [dict(name=l["name"], quantity=l["quantity"], unit=l["unit"],
                     specification=l.get("specification") or "") for l in lines]
    result = []
    for item in db.execute("SELECT seed,fields FROM lines WHERE quote_id=? ORDER BY ordinal", (row["id"],)):
        seed, fields = json.loads(item["seed"]), json.loads(item["fields"])
        spec = " × ".join(str(fields.get(k) or "") for k in ("width", "height", "depth")).strip(" ×")
        result.append(dict(name=seed["name"], quantity=fields.get("quantity") or seed["quantity"],
                           unit=fields.get("unit") or seed["unit"], specification=spec,
                           material=fields.get("material", ""), model=fields.get("model") or fields.get("series", "")))
    return result


def projection(db, row, info, fields, *, detail=False, download=False):
    """Build a new allowlisted result. Never serialize raw snapshots/header dictionaries."""
    approved = info["approved"] or {}
    header = json.loads(row["header"])
    values = {k: info[k] for k in ("code", "customer", "owner", "subject", "createdAt")}
    values.update(stage=STAGES[info["stage"]], state=STATES[info["state"]], due=header.get("due", ""),
                  version=approved.get("version") or info["version"], costCents=row["cost_cents"],
                  costNote=row["cost_note"], amountCents=approved.get("amountCents", info["amountCents"]),
                  recipient=(approved.get("dispatch") or {}).get("recipient"))
    if row["cost_cents"] is not None and values["amountCents"] is not None:
        values["profitCents"] = values["amountCents"] - row["cost_cents"]
    if "opinion" in fields:
        review = db.execute("SELECT reason FROM quote_review_rounds WHERE quote_id=? ORDER BY round DESC LIMIT 1",
                            (row["id"],)).fetchone()
        values["opinion"] = "已批准" if approved else review[0] if review else ""
    for kind, column in (("costing", "costing_account"), ("reviewer", "reviewer")):
        if kind in fields and row[column]:
            member = db.execute("SELECT name FROM office_accounts WHERE id=?", (row[column],)).fetchone()
            values[kind] = member[0] if member else ""
    if detail and "unitPrices" in fields:
        if approved:
            snap = db.execute("SELECT snapshot FROM quote_versions WHERE id=?", (approved["id"],)).fetchone()
            values["unitPrices"] = [l["unitPriceCents"] for l in json.loads(snap[0])["lines"]]
        else:
            edits = header.get("draftQuoteOutput", {}).get("edits", {})
            values["unitPrices"] = [json.loads(r["fields"]).get("reviewUnitPriceCents", edits.get(r["id"], {}).get("unitPriceCents"))
                                    for r in db.execute("SELECT id,fields FROM lines WHERE quote_id=? ORDER BY ordinal", (row["id"],))]
    if detail and "lines" in fields:
        values["lines"] = selected_lines(db, row, info)
    if detail and "files" in fields:
        values["files"] = [dict(name=json.loads(r["meta"])["name"], **({"id": r["id"]} if download else {}))
                           for r in db.execute("SELECT id,meta FROM files WHERE quote_id=?", (row["id"],))
                           if not json.loads(r["meta"]).get("supersededBy")]
    return {f: v for f, v in values.items() if f in fields}


def revision(db, row, info):
    lines = list(map(tuple, db.execute("SELECT id,revision,updated FROM lines WHERE quote_id=? ORDER BY ordinal",
                                      (row["id"],))))
    return digest([row["id"], row["header"], row["ledger_revision"], row["task_revision"],
                   info["updated"], info["stage"], lines])


def roster(db, state, resource, fields):
    return {key: candidates(db, state, resource, key) for key in ("reviewer", "costing") if key in fields}


def due(value):
    raw = string(value, 10)
    if raw:
        try:
            need(date.fromisoformat(raw).isoformat() == raw, "请选择有效的最迟报价日期。")
        except ValueError:
            need(False, "请选择有效的最迟报价日期。")
    return raw


def assignment(db, state, resource, values, row=None):
    if not {"costing", "reviewer"}.intersection(values):
        return
    dest = {}
    for kind, column in (("costing", "costing_account"), ("reviewer", "reviewer")):
        dest[kind] = row[column] or "" if row else ""
        if kind in values:
            selected = string(values[kind], 80)
            need(not selected or selected in candidates(db, state, resource, kind),
                 "办理人不在当前候选范围，请重新选择。", 409)
            # Changes after assignment need an explicit transfer workflow.
            need(not dest[kind] or selected == dest[kind], "已指定的办理人不能在草稿编辑中更换。", 409)
            dest[kind] = selected
    if any(dest.values()):
        db.execute("""INSERT INTO quote_member_work(quote_id,costing_account,reviewer) VALUES(?,?,?)
                    ON CONFLICT(quote_id) DO UPDATE SET costing_account=excluded.costing_account,
                    reviewer=excluded.reviewer,revision=revision+1""",
                   (resource.project, dest["costing"], dest["reviewer"]))


def create(db, state, grants, actor, payload):
    from workbench import register, now
    allowed = new_fields(grants, actor)
    need(allowed, "没有发起报价权限。", 403)
    organization.fields(payload, allowed)
    customer = uid(payload.get("customer"))
    p = grants.policy
    # An existing, active customer of this salesperson supplies the name and business snapshot.
    permitted = db.execute("""SELECT data FROM customers WHERE company=? AND owner=? AND id=?""",
                           (p.company, actor.id, customer)).fetchone()
    need(permitted, "请选择本人负责的有效客户。", 403)
    rows = payload.get("lines")
    need(isinstance(rows, list) and 0 < len(rows) <= 100, "请填写 1 至 100 项报价明细。")
    lines = []
    for n, item in enumerate(rows, 1):
        organization.fields(item, {"name", "quantity", "series", "material", "width", "height", "depth"})
        series = organization.one(item.get("series"), ("JA", "JE"), "报价系列")
        qty = item.get("quantity")
        need(type(qty) is int and 0 < qty <= 999999, "请填写有效台数。")
        fields = dict(kind="cabinet", quantity=str(qty), unit="台", series=series,
                      material=organization.text(item.get("material"), 60, True))
        for dimension in ("width", "height", "depth"):
            v = item.get(dimension)
            need(type(v) is int and 0 < v <= 100000, "请核对柜体尺寸。")
            fields[dimension] = str(v)
        lines.append(dict(number=n, key=str(uuid4()), name=organization.text(item.get("name"), 150, True),
                          quantity=str(qty), unit="台", selectionFields=fields))
    qid = str(uuid4())
    number = db.execute("SELECT MAX(CAST(substr(code,2) AS INTEGER)) FROM quotes WHERE company=?",
                        (p.company,)).fetchone()[0] or 0
    register(db, dict(id=qid, code=f"S{number+1:05d}", companyId=p.company, ownerId=actor.id, kind="quote",
                      customerId=customer, customer=json.loads(permitted[0])["name"], createdAt=now(),
                      subject=organization.text(payload.get("subject"), 200, True), due=due(payload.get("due")),
                      lines=lines), {})
    assignment(db, state, staff_access.Resource(actor.id, p.department, actor.team, (), actor.id, p.company,
                                                p.crew, qid), payload)
    return qid


def review_payload(db, qid):
    from workbench import documents
    doc = documents(db, qid)
    output = doc.get("draftQuoteOutput", {})
    return doc, dict(lines=[dict(key=l["key"], revision=l["revision"], configuration=l["fields"],
                                 factor=output.get("discountFactor", 1)) for l in doc["lines"]],
                     outputRevision=output.get("revision", 0), round=(doc.get("review") or {}).get("round"))


def calculate(db, qid):
    from workbench import quick_quote, sales_result_unit_cents, prepared_sales_lines
    doc, payload = review_payload(db, qid)
    settings = doc.get("draftQuoteOutput", {})
    if doc.get("review"):
        need(doc["review"]["ready"], "请先根据退回意见保存修改，再重新送审。", 409)
        return quote_flow.review_total(doc["lines"], quote_flow.draft_freight_total(settings))
    # Price preview must never update a configuration, BOM or quote.
    db.execute("SAVEPOINT member_price")
    try:
        checked = list(prepared_sales_lines(db, doc, payload["lines"]))
        priced = quick_quote.calculate_sales(db, doc["companyId"], checked)
        lines = [dict(fields=item["fields"], unitPriceCents=settings.get("edits", {}).get(line["key"], {})
                      .get("unitPriceCents", sales_result_unit_cents(price)))
                 for (line, item), price in zip(checked, priced["lines"])]
        return quote_flow.review_total(lines, quote_flow.draft_freight_total(settings))
    finally:
        db.execute("ROLLBACK TO member_price")
        db.execute("RELEASE member_price")


def write(db, state, actor, row, info, resource, rights, data):
    from workbench import (draft_deletion, delete_draft, submit_sales_review, resubmit_quote_review,
                           decide_supervisor_review)
    action, qid, company = data.get("action"), row["id"], row["company"]
    organization.fields(data, {"action", "id", "revision", "values"})
    need(isinstance(action, str) and action in rights and action not in {"view", "download", "export", "print"},
         "无权执行此操作。", 403)
    need(data.get("revision") == revision(db, row, info), "报价已变化，请重新核对。", 409)
    payload = data.get("values", {})
    allowed = rights[action]["fields"]
    if action == "edit":
        organization.fields(payload, allowed)
        need(payload, "请选择要编辑的字段。")
        quote_customers.draft_only(db, company, qid, actor.id)
        header = json.loads(row["header"])
        if "subject" in payload:
            header["subject"] = organization.text(payload["subject"], 200, True)
        if "due" in payload:
            header["due"] = due(payload["due"])
        assignment(db, state, resource, payload, row)
        header.pop("draftQuoteGenerated", None)
        db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), qid))
    elif action == "revise":
        from workbench import documents, save_line
        organization.fields(payload, {"unitPrices"})
        doc = documents(db, qid)
        prices = payload.get("unitPrices")
        need(isinstance(prices, list) and len(prices) == len(doc["lines"])
             and all(type(p) is int and 0 <= p <= 100_000_000_000 for p in prices), "请逐项核对拟报价单价。")
        changed = [(line, price) for line, price in zip(doc["lines"], prices) if line.get("unitPriceCents") != price]
        need(changed, "请先按退回意见调整单价。")
        for line, price in changed:
            save_line(db, qid, line["key"], dict(status="confirmed", fields=line["fields"],
                                                 revision=line["revision"], unitPriceCents=price))
    elif action == "cost":
        organization.fields(payload, allowed)
        for line in db.execute("SELECT fields FROM lines WHERE quote_id=?", (qid,)):
            quote_bom.guard_price(json.loads(line["fields"]))
        cents = payload.get("costCents")
        need(type(cents) is int and 0 <= cents <= 100_000_000_000, "核算成本无效。")
        db.execute("""UPDATE quote_member_work SET cost_cents=?,cost_note=?,revision=revision+1
                   WHERE quote_id=? AND costing_account=?""",
                   (cents, string(payload.get("costNote", row["cost_note"]), 1000), qid, actor.id))
    elif action == "submit":
        organization.fields(payload, {"amountCents"})
        reviewers = candidates(db, state, resource, "reviewer")
        need(reviewers, "当前没有符合条件的审批人。", 409)
        if row["reviewer"]:
            need(row["reviewer"] in reviewers, "指定审批人已失效，请先核对权限。", 409)
        elif len(reviewers) == 1:
            # An assignment-only reviewer must receive the task before the approval step.
            assignment(db, state, resource, {"reviewer": next(iter(reviewers))}, row)
        else:
            need(False, "存在多名审批人，请先指定审批人。", 409)
        doc, request = review_payload(db, qid)
        if doc.get("review"):
            resubmit_quote_review(db, qid, request)
        else:
            submit_sales_review(db, qid, request)
        submitted = ledger.card(db, row)["amountCents"]
        need(type(payload.get("amountCents")) is int and submitted == payload["amountCents"],
             "送审金额已变化，请重新试算。", 409)
    elif action == "review":
        organization.fields(payload, {"decision", "opinion"})
        current = db.execute("SELECT MAX(round) FROM quote_review_rounds WHERE quote_id=?", (qid,)).fetchone()
        decide_supervisor_review(db, qid, (row["owner"],),
                                 dict(round=current[0], decision=payload.get("decision"), reason=payload.get("opinion")))
    elif action == "dispatch":
        organization.fields(payload, {"recipient", "channel", "occurredAt"})
        quote_flow.register_dispatch(db, company, actor.id, info["approved"]["id"], payload)
    else:
        need(action in ledger.ACTIONS and payload == {}, "该操作未开放。", 403)
        change = dict(action=action, items=[dict(id=qid)])
        check = ledger.changes(db, company, True, change, draft_deletion, delete_draft)["items"][0]
        need(check["status"] == "ready", check.get("reason", "当前报价无法执行此操作。"), 409)
        change.update(apply=True, items=[dict(id=qid, token=check["token"])])
        done = ledger.changes(db, company, True, change, draft_deletion, delete_draft)["items"][0]
        need(done["status"] == "applied", done.get("reason", "报价未更新。"), 409)
    if action not in ("review", "submit"):
        accounts.audit(db, actor.id, DEFINITION["actions"][action]["name"], qid)
    return dict(id=qid, saved=True)


def read_list(db, state, actor, grants, company):
    visible = []
    sql, params = ROWS, [company, actor.team]
    scopes = {g["scope"] for g in grants.groups.values()}
    if scopes <= {"author", "owner"}:
        sql += " AND q.owner=?"
        params.append(actor.id)
    elif scopes == {"assigned"}:
        sql += """ AND (w.costing_account=? OR w.reviewer=? OR EXISTS(
                    SELECT 1 FROM engineering_tasks t WHERE t.quote_id=q.id AND t.company=q.company
                    AND t.assignee=? AND t.state='working'))"""
        params.extend([actor.id] * 3)
    for row in db.execute(sql + " ORDER BY q.rowid DESC", params):
        rights, info, _ = evaluate(db, actor, grants, row)
        if "view" not in rights:
            continue
        fields = rights["view"]["fields"]
        values = projection(db, row, info, fields)
        visible.append(dict(id=row["id"], values=values))
    create_fields = new_fields(grants, actor)
    result = dict(records=visible, create=sorted(create_fields), name=actor.name,
                  fields={k: v["name"] for k, v in DEFINITION["fields"].items()},
                  actions={k: v["name"] for k, v in DEFINITION["actions"].items()})
    if create_fields:
        result["customers"] = [dict(id=r["id"], name=json.loads(r["data"])["name"]) for r in db.execute(
            """SELECT id,data FROM customers WHERE company=? AND owner=?
               AND json_extract(data,'$.trashed') IS NULL AND NOT COALESCE(json_extract(data,'$.paused'),0)
               AND NOT COALESCE(json_extract(data,'$.pendingOwner'),0) AND json_extract(data,'$.poolTeam') IS NULL
               ORDER BY serial DESC""", (company, actor.id))]
        p = grants.policy
        target = staff_access.Resource(actor.id, p.department, actor.team, (), actor.id, company, p.crew)
        result["choices"] = roster(db, state, target, create_fields)
    return result


def serve(handler, route, origin, company):
    actor = handler.principal
    suffix = route.path.removeprefix(ledger.BASE).strip("/")
    query = parse_qs(route.query)
    method = handler.command
    need(method in ("GET", "POST"), "不支持的请求。", 405)
    data = handler.workspace_post(origin, limit=128*1024) if method == "POST" else None
    with closing(handler.connect_workspace()) as db, db:
        db.execute("BEGIN IMMEDIATE" if data is not None else "BEGIN")
        token = accounts.read_token(handler.headers.get("Cookie"))
        pid = staff_business.binding(db, actor)
        need(pid and pid == handler.bound_employee and accounts.session_account(db, token) == actor,
             "登录身份已变更，请重新登录。", 403)
        state = staff_business.verified_state(handler.server.db_path)
        grants = subject(db, company, actor, pid, state)
        need(grants.groups, "尚无生效的销售报价权限。", 403)
        if not suffix and method == "GET":
            result = read_list(db, state, actor, grants, company)
        elif suffix == "create" and data is not None:
            result = dict(id=create(db, state, grants, actor, data), saved=True)
        else:
            qid = uid(suffix)
            row = entry(db, company, actor, qid)
            rights, info, resource = evaluate(db, actor, grants, row)
            need("view" in rights, "未找到可访问的报价。", 404)
            if data is not None:
                need(data.get("id") == qid, "报价标识不一致。")
                result = write(db, state, actor, row, info, resource, rights, data)
            else:
                mode = query.get("mode", ["view"])[0]
                if mode == "calculate":
                    need("submit" in rights, "无权试算该报价。", 403)
                    result = dict(amountCents=calculate(db, qid), revision=revision(db, row, info))
                elif mode == "download":
                    need("download" in rights, "没有原件下载权限。", 403)
                    part = db.execute("SELECT meta,content FROM files WHERE id=? AND quote_id=?",
                                      (uid(query.get("file", [""])[0]), qid)).fetchone()
                    need(part and not json.loads(part["meta"]).get("supersededBy"), "原件不存在。", 404)
                    return handler.reply_file(json.loads(part["meta"])["name"], part["content"])
                else:
                    need(mode in ("view", "print", "export") and mode in rights, "无权读取此内容。", 403)
                    result = dict(values=projection(db, row, info, rights[mode]["fields"], detail=True,
                                                    download=mode == "view" and "download" in rights))
                    if mode == "view":
                        editable = rights.get("edit", {}).get("fields", set())
                        result.update(id=qid, revision=revision(db, row, info),
                                      rights={a: sorted(v["fields"]) for a, v in rights.items()},
                                      choices=roster(db, state, resource, editable))
        if data is not None:
            need(staff_business.verified_state(handler.server.db_path) == state, "组织权限已变化，请重新核对。", 409)
    return handler.reply(200, encoded(result).encode())
