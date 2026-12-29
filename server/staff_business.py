"""Policy boundary for office operations and record-by-record verification.

Only operator-enrolled, approved employees can enter a full workspace. Task
bindings alone do not grant it. A request cannot supply an identity or scope.
"""
from contextlib import closing
from dataclasses import replace
import json
from pathlib import Path
import sqlite3

import staff_access as access
import staff_directory as directory
import staff_identity
import staff_matching
import staff_planning
from workspace_common import need


def binding(db, actor):
    row = db.execute("SELECT employee_id FROM office_staff_bindings WHERE account_id=?", (actor.id,)).fetchone()
    return row[0] if row else None


def verified_links(db, state, *, enrolled=None):
    """Only trusted current links supply a business record's department or crew."""
    import staff_accounts
    links, units = {}, {}
    identities = staff_identity.status(state)
    for row in staff_accounts.binding_rows(db):
        if not row["active"] or row["temporary"] or not staff_accounts.matches_employee(state, row):
            continue
        account, pid = row["account_id"], row["employee_id"]
        if row["role_key"] and (not staff_accounts.matches_role(state, row)
                                or not access.profile(state, pid, identities, [row["team"]])["approved"]):
            continue
        person = state["people"][pid]
        links[account] = pid
        if enrolled is not None and row["role_key"]:
            enrolled[account] = row["role_key"]
        units[account] = (person["department"], access.crew_of(state, person))
    return links, units


def workspace_policy(database, db, actor, employee, company):
    """Recheck the explicit enrolment and current approval on every office request."""
    row = db.execute("SELECT employee_id FROM office_staff_workspaces WHERE account_id=?",
                     (actor.id,)).fetchone()
    if not row:
        return None
    need(employee and employee == row[0], "员工账号关联已变更，请联系管理员。", 403)
    return read_policy(database, db, actor, employee, company)


def workspace_people(db, people):
    """Exclude task-only and suspended staff from the office messaging roster."""
    bound = {row[0] for row in db.execute("SELECT account_id FROM office_staff_bindings")}
    enrolled = {row[0] for row in db.execute("SELECT account_id FROM office_staff_workspaces")}
    active = set()
    if enrolled and getattr(db, "staff_database", None):
        links, _ = verified_links(db, verified_state(db.staff_database))
        active = enrolled.intersection(links)
    return {k: p for k, p in people.items() if k in active or k not in bound | enrolled}


def verified_state(database):
    """Revalidate the signed personnel snapshot at use time. Never cache across requests."""
    import organization
    path = organization.store_path(database)
    need(path.is_file() and directory.store_path(database).is_file(), "员工身份尚未确认。", 403)
    key = directory.workspace_key(database)
    mark = directory.digest([key, directory.snapshot(directory.store_path(database), database)])
    with closing(sqlite3.connect(path.resolve().as_uri()+"?mode=ro", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        row = db.execute("SELECT base,revision,current,previous,stamp FROM workspace WHERE id=1").fetchone()
    need(row and row[0] == mark and row[4] == directory.digest(list(row[:4])), "员工权限版本无效。", 403)
    return json.loads(row[2])


def read_policy(database, office, actor, pid, company):
    import organization
    state = verified_state(database)
    p = state["people"].get(pid)
    need(p and p["number"] and p["number"].casefold() == actor.username.casefold()
         and actor.team == organization.team_of(state, p), "账号与任职资料不一致。", 403)
    policy = access.for_person(state, pid, [actor.team], company)
    need(policy.roles, "岗位权限尚未确认或需要重审。", 403)
    # Convert the subject only after checking the one-to-one binding. Business
    # records always use office ids. Never equate a name or a login with an id.
    enrolled = {}
    links, policy.units = verified_links(office, state, enrolled=enrolled)
    need(links.get(actor.id) == pid, "员工绑定需要重新核实。", 403)
    policy.subject = actor.id
    # A quote reviewer's team is wider than the direct reports eligible for credit.
    policy.credit_requester = enrolled.get(actor.id) == "sales" and "sales" in policy.roles
    policy.credit_reports = {}
    if enrolled.get(actor.id) == "supervisor" and "supervisor" in policy.roles:
        for account, role in enrolled.items():
            person = state["people"][links[account]]
            if (role == "sales" and account != actor.id and person.get("manager") == pid
                    and organization.team_of(state, person) == actor.team):
                policy.credit_reports[account] = person["name"]
    return policy


def order_resource(case, menu, author="", *, units=None, subject=""):
    if units is None:
        policy = getattr(case.db, "staff_policy", None)
        units, subject = getattr(policy, "units", {}), getattr(policy, "subject", "")
    assigned = []
    data = case.data
    sales = menu in ("订单管理", "回款与开票", "合同管理", "客诉处理")
    if sales:
        assigned = [data.get("assignee")]
    elif menu == "技术交接":
        assigned = [task.get("person") for task in data.get("tasks", []) if task.get("state") != "done"]
    else:
        key = {"生产管理": "factory", "质量管理": "inspector", "发货管理": "dispatcher"}.get(menu)
        if key:
            assigned = [data.get("operators", {}).get(key)]
    # An order belongs to its owner. A shop-floor or design task belongs
    # to its assigned staff. Missing or ambiguous membership grants no unit.
    assigned = tuple(i for i in assigned if i)
    targets = (case.owner,) if sales else (subject,) if subject in assigned else assigned
    affiliations = {units.get(key, ("", "")) for key in targets}
    department, crew = next(iter(affiliations)) if len(affiliations) == 1 else ("", "")
    return access.Resource(case.owner, department, case.team, assigned, author,
                           case.company, crew=crew, project=case.id)


# Every linked write touches a specific, server-resolved assignment. Unsupported
# actions and endpoints stay closed until their own reviewed projection exists.
WRITES = {
    "acceptTechnical": ("技术交接", "分配"), "assignTechnical": ("技术交接", "分配"),
    "approveDrawings": ("技术交接", "审核"), "returnDrawings": ("技术交接", "审核"),
    "scheduleProduction": ("生产管理", "排产"), "recordMaterials": ("生产管理", "排产"),
    "receiveProduction": ("生产管理", "生产"), "recordCoatingDispatch": ("生产管理", "生产"), "step": ("生产管理", "生产"),
    "receiveQuality": ("质量管理", "检验"), "inspect": ("质量管理", "检验"), "ship": ("发货管理", "发货"),
    "stock": ("质量管理", "检验"), "recordArrival": ("发货管理", "发货"),
    "plan": ("发货管理", "备货"),
    "take": ("技术交接", "设计"), "finish": ("技术交接", "设计"), "return": ("技术交接", "设计"),
    "question": ("技术交接", "设计"), "supplement": ("订单管理", "编辑"),
    "answerQuestion": ("订单管理", "编辑"),
    "decideEngineering": ("订单管理", "编辑"),
    "resolveQuestion": ("技术交接", "设计"), "reopenQuestion": ("技术交接", "设计"),
    "upload": ("技术交接", "设计"), "payment": ("回款与开票", "登记回款"), "invoice": ("回款与开票", "登记开票"),
    "reverse": ("回款与开票", "冲正"), "approve": ("订单管理", "审批"), "reject": ("订单管理", "审批"),
    "assign": ("订单管理", "指派"), "delegate": ("订单管理", "指派"),
    "edit": ("订单管理", "编辑"), "submit": ("订单管理", "编辑"), "confirmDelivery": ("订单管理", "编辑"),
    "confirmProductionOrder": ("订单管理", "编辑"), "recordProductionBlocker": ("订单管理", "编辑"),
    "signContract": ("合同管理", "确认签订"),
}


def department_task_resource(case, menu):
    policy = getattr(case.db, "staff_policy", None)
    if not policy or case.actor.team != case.team or case.actor.id not in policy.units:
        return None
    department, crew = policy.units[case.actor.id]
    return replace(order_resource(case, menu), assigned=(case.actor.id,), department=department, crew=crew)


def technical_assignment(case, task):
    if not task or case.actor.role != "engineering" or case.actor.team != case.team:
        return None
    target = order_resource(case, "技术交接")
    if task.get("person") == case.actor.id:
        return replace(target, assigned=(case.actor.id,))
    return None


def check_write(case, action, data):
    policy = getattr(case.db, "staff_policy", None)
    if policy is None:
        return
    need(action in WRITES, "该业务操作未向员工账号开放。", 403)
    menu, op = WRITES[action]
    if action == "supplement" or (action == "upload" and case.sales):
        need(action == "supplement" or data.get("category") == "技术资料", "仅可补充技术资料。", 403)
        need(any(t["type"] == "handoff" and t["state"] == "returned"
                 and (action == "upload" or t["id"] == data.get("ref")) for t in case.data.get("tasks", [])),
             "找不到待补资料的技术交接。", 403)
        menu, op = "订单管理", "编辑"
    if action in ("acceptTechnical", "assignTechnical"):
        # Dispatch validates both the live supervisor and the exact work item.
        return
    if action in ("approveDrawings", "returnDrawings", "scheduleProduction", "recordMaterials", "receiveProduction",
                  "recordCoatingDispatch", "step", "receiveQuality", "inspect", "stock", "plan", "ship", "recordArrival"):
        from fulfillment import actions
        need(action in actions(case), "当前岗位或履约阶段不允许此操作。", 403)
        return
    target = order_resource(case, menu, case.data.get("submittedBy"))
    if action == "decideEngineering" and case.actor.id != case.assignee:
        # Resolve the prior signer from the actual engineering record. The
        # caller's claimed stage/role can never switch the permission checked.
        import engineering_orders
        task = next((t for t in case.data.get("tasks", []) if t["id"] == data.get("ref")), None)
        link = task and next((r for r in engineering_orders.links(case,task)
                              if r["project"] == data.get("projectId")), None)
        change = link and engineering_orders.change(case.db,link["project"])
        need(change and change.get("stage") == "supervisor" and change.get("salesBy"),
             "请选择当前待复核的工程变更。", 403)
        op = "审批"
        target = order_resource(case, menu, change["salesBy"])
    if menu == "技术交接":
        task = next((x for x in case.data.get("tasks", []) if x["id"] == data.get("ref")), None)
        if action in ("return", "question", "resolveQuestion", "reopenQuestion") and task and task["type"] == "handoff":
            from order_work import manages_technical_task
            if manages_technical_task(case, task):
                return
        need(task and (action == "take" or task.get("person") == case.actor.id),
             "不能处理未指派的技术任务。", 403)
        target = technical_assignment(case, task)
        need(target, "不能处理未指派的技术任务。", 403)
    policy.authorize(menu, op, target)


def check(state, catalog, company, data):
    """Use actual record facts. Do not promote an unlinked employee to owner or operator."""
    import organization
    import order_work
    organization.fields(data, {"id", "kind", "ref"})
    pid = organization.one(data.get("id"), state["people"], "员工")
    kind = organization.one(data.get("kind"), ("order", "customer", "quote"), "业务类型")
    ref = organization.one(data.get("ref"), {x["id"] for x in catalog["sources"][kind]}, "业务记录")
    person = state["people"][pid]
    profile = access.profile(state, pid, staff_identity.status(state), catalog["teams"])
    roles = staff_matching.candidates(state)
    role_ids = person["roles"] or staff_matching.propose(state, pid, profile, roles)["suggestions"]
    team = organization.team_of(state, person)
    with closing(sqlite3.connect(Path(catalog["_database"]).resolve().as_uri()+"?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        links, units = verified_links(db, state)
        login = next((k for k, v in links.items() if v == pid), "")
        if kind == "order":
            row = db.execute(order_work.SOURCE + " AND o.id=?", (company, ref)).fetchone()
            need(row and row["team"], "订单办理组尚未确认。", 409)
            source = json.loads(row["snapshot"])
            need(not source.get("cancelled") and source.get("stage") != "closed", "订单已结束。", 409)
            from types import SimpleNamespace
            case = SimpleNamespace(id=ref, owner=row["owner"], team=row["team"], company=company,
                                   data=json.loads(row["document"] or "{}"))
            records = {m: order_resource(case, m, case.data.get("submittedBy"), units=units, subject=login) for m in
                       ("订单管理", "合同管理", "回款与开票", "技术交接", "生产管理", "质量管理", "发货管理", "客诉处理")}
        else:
            if kind == "customer":
                sql = """SELECT c.owner,a.team FROM customers c JOIN office_accounts a ON a.id=c.owner
                         WHERE c.company=? AND c.id=? AND json_extract(c.data,'$.trashed') IS NULL"""
            else:
                sql = """SELECT q.owner,g.team FROM quotes q JOIN office_quote_teams g ON g.quote_id=q.id
                         WHERE q.company=? AND q.id=?"""
            row = db.execute(sql, (company, ref)).fetchone()
            need(row and row["team"], "业务归属尚未确认。", 409)
            department, crew = units.get(row["owner"], ("", ""))
            records = {"客户管理" if kind == "customer" else "销售报价":
                       access.Resource(row["owner"], department, row["team"], (), row["owner"], company, crew)}
    policy = access.Policy(login or "#unlinked", company, person["department"], team,
                           {key: roles[key] for key in role_ids}, crew=profile["crew"],
                           limits=state.get("roleLimits", {}).get(pid))
    result = []
    for menu, resource in records.items():
        if not any(menu in r["rights"] for r in policy.roles.values()):
            continue
        info = next((r for r in policy.surface(resource) if r["menu"] == menu), None)
        result.append(dict(menu=menu, visible=bool(info), actions=info["actions"] if info else [],
                           fields=info["sensitive"] if info else []))
    return dict(items=result, linked=bool(login), confirmed=profile["approved"],
                sameTeam=bool(team and team == row["team"]))


def review_quote(actor, company, author):
    """Team ownership is resolved by the quote query before applying this gate."""
    need(actor.can_review_quotes, "当前账号无权审批报价。", 403)
    role = staff_planning.templates()["supervisor"]
    policy = access.Policy(actor.id, company, "", actor.team, {"supervisor": role})
    policy.authorize("销售报价", "审批", access.Resource(author, "", actor.team, (), author, company))
