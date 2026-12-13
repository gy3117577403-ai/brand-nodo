"""Scope-aware grants. Keep each role's menu, action, resource and field checks together."""
from dataclasses import dataclass
from datetime import date, datetime, timezone, timedelta

import staff_identity as identity
import staff_matching as matching
import staff_planning as planning
from staff_directory import digest
from workspace_common import need


@dataclass(frozen=True)
class Resource:
    """Construct from trusted records only. All ids belong to one workspace."""
    owner: str = ""
    department: str = ""
    team: str = ""
    assigned: tuple = ()
    author: str = ""
    company: str = ""
    crew: str = ""
    project: str = ""


# A field is disclosed only by the role authorizing this menu and operation.
FIELDS = {
    "客户管理": {"客户联系方式"},
    "销售报价": {"销售价格", "成本", "利润", "报价底价"},
    "商机管理": {"销售价格"},
    "订单管理": {"销售价格", "成本", "利润", "回款"},
    "合同管理": {"销售价格"},
    "回款与开票": {"销售价格", "回款"},
    "采购跟进": {"成本"},
    "经营分析": {"销售价格", "成本", "利润", "回款"},
}
SEPARATE = {"审批", "审核", "复核"}
TASK_OPS = {"设计", "生产", "检验", "复检", "发货", "备货", "登记签收", "登记回款", "登记开票"}
RESTRICTED = {"配置权限", "冲正", "指派", "审批", "审核", "复核", "分配", "排产", "核算", *TASK_OPS}


def today():
    return datetime.now(timezone(timedelta(hours=8))).date().isoformat()


def crew_of(state, person):
    return next((uid for uid in matching.ancestry(state, person["department"])
                 if state["units"][uid]["kind"] == "team" and state["units"][uid]["active"]), "")


def scope_for(role, menu):
    return role.get("scopes", {}).get(menu, role["scope"])


def scopes_of(role):
    return {scope_for(role, menu) for menu in role["rights"]}


def assign(state, data, catalog, reason):
    from organization import fields, many, update_people, team_of, one
    ids = many(data["ids"], state["people"], "员工")
    available = matching.candidates(state) if len(ids) == 1 else state["roles"]
    selected = many(data["roles"], available, "角色")
    for rid in selected:
        state["roles"].setdefault(rid, available[rid])
    need(ids and (len(ids) == 1 or selected), "请选择员工和角色。")
    groups = identity.status(state)
    need(all(not item.get("secondary") for item in
             (profile(state, pid, groups, catalog["teams"]) for pid in ids)),
         "请在主档案上分配角色。")
    modified = [pid for pid in ids if state["people"][pid]["roles"] != selected]
    if modified:
        event = update_people(state, {"ids": ids, "patch": {"roles": selected}}, catalog["teams"], reason)
    else:
        need("limits" in data and len(ids) == 1, "没有发生变更。")
        event = dict(target=state["people"][ids[0]]["name"], kind="person", ids=ids, changes={ids[0]: []})
    event["title"] = "分配业务角色"
    if "limits" not in data:
        return event
    need(len(ids) == 1, "项目范围与有效期须逐人核对。")
    fields(data["limits"], selected)
    pid = ids[0]
    before = state.get("roleLimits", {}).get(pid, {})
    group = team_of(state, state["people"][pid])
    projects = {o["id"]: o["name"] for o in catalog["sources"]["order"] if group and o["team"] == group}
    after = {}
    for rid, config in data["limits"].items():
        fields(config, {"until", "project", "taskOnly"})
        until, project, task = config.get("until", ""), config.get("project", ""), config.get("taskOnly", False)
        need(type(task) is bool and isinstance(until, str) and isinstance(project, str), "授权限制格式无效。")
        if until:
            try:
                valid = date.fromisoformat(until).isoformat() == until and until >= today()
            except ValueError:
                valid = False
            need(valid, "截止日期须为今天或以后。")
        if project:
            one(project, projects, "同组在办项目")
            need(until, "指定项目必须设置截止日期。")
        if project or task or until:
            after[rid] = dict(project=project, taskOnly=task, until=until)
    need(modified or before != after, "没有发生变更。")
    def describe(v):
        return " · ".join(filter(None, [projects.get(v["project"], "项目已失效") if v.get("project") else "",
                       "仅获派任务" if v.get("taskOnly") else "", "截至 " + v["until"] if v.get("until") else ""])) or "按角色"
    for rid in sorted(set(before) | set(after)):
        if before.get(rid) != after.get(rid):
            event["changes"][pid].append([state["roles"][rid]["name"] + "限制",
                                           describe(before.get(rid, {})), describe(after.get(rid, {}))])
    state.setdefault("roleLimits", {})[pid] = after
    return event


class Policy:
    def __init__(self, subject, company, department, team, roles, *, crew="", limits=None):
        self.subject, self.company = subject, company
        self.department, self.team = department, team
        self.crew, self.limits = crew, limits or {}
        self.roles = {k: v for k, v in roles.items() if v["active"]} if subject and company else {}

    def matches(self, scope, resource, key=""):
        limit = self.limits.get(key, {})
        if limit.get("until") and limit["until"] < today():
            return False
        if limit.get("project") and (resource.project != limit["project"] or not self.team or resource.team != self.team):
            return False
        if limit.get("taskOnly") and self.subject not in resource.assigned:
            return False
        if resource.company != self.company:
            return False
        if scope == "本人":
            return resource.owner == self.subject or self.subject in resource.assigned
        if scope == "本班组":
            return bool(self.crew and self.crew == resource.crew)
        if scope == "指定任务":
            return self.subject in resource.assigned and bool(self.team and self.team == resource.team)
        if scope == "指定项目":
            return bool(limit.get("project") and limit.get("until"))
        if scope == "本部门":
            return bool(self.department and resource.department == self.department)
        if scope == "本办理组":
            return bool(self.team and resource.team == self.team)
        return scope == "全公司"

    def grants(self, menu, op, resource):
        if op in SEPARATE and (not resource.author or resource.author == self.subject):
            return {}
        if op in RESTRICTED and (not self.team or self.team != resource.team):
            return {}
        if op in TASK_OPS and self.subject not in resource.assigned:
            return {}
        if menu not in planning.MENUS or (op and op not in planning.MENUS[menu]):
            return {}
        return {key: role for key, role in self.roles.items()
                if menu in role["rights"] and (not op or op in role["rights"][menu])
                and self.matches(scope_for(role, menu), resource, key)}

    def authorize(self, menu, op, resource):
        grants = self.grants(menu, op, resource)
        need(grants, "当前岗位或数据范围不允许此操作。", 403)
        return grants

    def project(self, menu, op, resource, row, public=()):
        """Allowlisted projection only. Unmapped fields never leave the service."""
        grants = self.authorize(menu, op, resource)
        fields = set(public) - set(planning.SENSITIVE)
        fields.update(f for role in grants.values() for f in role["sensitive"] if f in FIELDS.get(menu, ()))
        return {k: v for k, v in row.items() if k in fields}

    def surface(self, resource):
        result = []
        for menu, ops in planning.MENUS.items():
            visible = self.grants(menu, "", resource)
            if not visible:
                continue
            operations = []
            for op in ["", *ops]:
                grants = self.grants(menu, op, resource)
                if not grants:
                    continue
                fields = self.project(menu, op, resource, dict.fromkeys(planning.SENSITIVE))
                operations.append(dict(op=op or "查看", roles=list(grants), sensitive=list(fields)))
            result.append(dict(menu=menu, roles=list(visible), sensitive=operations[0]["sensitive"],
                               actions=[x["op"] for x in operations[1:]], operations=operations))
        return result


def profile(state, pid, groups, teams):
    from organization import team_of
    p = state["people"][pid]
    group = groups.get(pid, {})
    primary = group.get("primary")
    secondary = bool(primary and primary not in (pid, "distinct"))
    special, warnings = [], []
    if group and not primary:
        special.append("同名待核对")
    if not p["job"]:
        special.append("岗位未填")
    if p["review"] == "暂无复核记录":
        special.append("缺复核记录")
    issues = list(special)
    team = team_of(state, p)
    if secondary:
        issues.append("请使用主档案")
    if p["status"] != "在职":
        issues.append("非在职")
    if p["review"] == "待复核":
        issues.append("待复核")
    if not p["number"]:
        issues.append("缺正式工号")
    if not p["manager"] and not p.get("head"):
        issues.append("缺直属主管")
    manager = state["people"].get(p["manager"])
    if manager and p["manager"] in groups and not groups[p["manager"]]["primary"]:
        issues.append("主管身份待核对")
    if not team or team not in teams:
        issues.append("办理组无效" if team else "缺办理组")
    if not p["roles"]:
        issues.append("未分配角色")
    roles = {r: state["roles"][r] for r in p["roles"]}
    limits = state.get("roleLimits", {}).get(pid, {})
    expired = []
    for rid, role in roles.items():
        limit = limits.get(rid, {})
        if "本班组" in scopes_of(role) and not crew_of(state, p):
            issues.append("未归属班组")
        if "指定项目" in scopes_of(role) and not (limit.get("project") and limit.get("until")):
            issues.append(role["name"] + "需指定项目和截止日期")
        if limit.get("until") and limit["until"] < today():
            expired.append(rid)
            warnings.append(role["name"] + "已到期")
    if expired and len(expired) == len(roles):
        issues.append("所有角色均已到期")
    if any(not r["active"] for r in roles.values()):
        issues.append("角色已停用")
    if primary == pid and any(state["people"][i]["review"] != "已复核"
                              for i in group["ids"] if state["people"][i]["status"] == "在职"):
        issues.append("主档案与兼任均需复核")
    menus = {m for role in roles.values() for m in role["rights"]}
    if "组织管理" in menus and menus.difference({"员工目录", "组织管理"}):
        issues.append("系统管理与业务角色须分开")
    if len(roles) > 1:
        warnings.append("兼任角色按各自的数据范围校验")
    if any(matching.privileged(r) for r in roles.values()):
        warnings.append("请核实管理操作、数据范围和敏感字段")
    actions = {op for r in roles.values() for ops in r["rights"].values() for op in ops}
    if {"审批", "新增"} <= actions or {"审核", "设计"} <= actions:
        warnings.append("不能审核本人提交的内容")
    if {"登记回款", "冲正"} <= actions:
        warnings.append("登记与冲正须分别核实")
    # Bind a confirmation to the actual hierarchy, jobs, manager, fields and roles.
    posts = [pid] if primary != pid else group["ids"]
    units = {u: state["units"][u] for i in posts for u in matching.ancestry(state, state["people"][i]["department"])}
    jobs = {j: state["jobs"][j] for i in posts for j in
            [state["people"][i]["job"], *state["people"][i]["extra"]] if j}
    relevant = {k: v for k, v in p.items() if k not in ("contact", "head")}
    stamp = digest([pid, relevant, bool(p.get("head")), roles, team, units, jobs,
                    identity.identity_key(state, pid, group),
                    [manager[k] for k in ("name", "number", "status")] if manager else None])
    if limits:
        stamp = digest([stamp, limits])
    stored = state.get("authorizations", {}).get(pid, {})
    approved = not issues and stored.get("stamp") == stamp
    status = ("已确认" if approved else "已撤回" if stored.get("revoked") else
              "需重审" if stored else "待补齐" if issues else "待确认")
    return dict(crew=crew_of(state, p), expired=expired, identity=group, secondary=secondary, special=special, issues=issues, warnings=warnings,
                status=status, approved=approved, stamp=stamp, planningBlocked=bool(secondary or stored and not approved))


def directory(state, teams):
    groups = identity.status(state)
    catalog = matching.candidates(state)
    result = {}
    for pid in state["people"]:
        item = profile(state, pid, groups, teams)
        item["match"] = matching.propose(state, pid, item, catalog)
        result[pid] = item
    return result


def change(state, data, reason, teams):
    from organization import fields, one
    fields(data, {"id", "mode", "stamp"})
    pid = one(data["id"], state["people"], "员工")
    mode = one(data["mode"], ("confirm", "revoke"), "权限操作")
    need(reason, "请填写确认依据或撤回原因。")
    p = state["people"][pid]
    item = profile(state, pid, identity.status(state), teams)
    need(data["stamp"] == item["stamp"], "权限内容已变化，请刷新后核对。", 409)
    records = state.setdefault("authorizations", {})
    if mode == "confirm":
        need(not item["expired"], "请先更新或移除已到期的角色。")
        need(not item["issues"], "请先处理：" + "、".join(item["issues"]))
        need(not item["approved"], "权限已经确认。")
        records[pid] = dict(stamp=item["stamp"])
        label = "已确认"
    else:
        need(item["status"] in ("已确认", "需重审"), "没有可以撤回的权限。")
        records[pid] = dict(revoked=True)
        label = "已撤回"
    return dict(title="确认岗位权限" if mode == "confirm" else "撤回岗位权限", kind="person",
                ids=[pid], target=p["name"], changes={pid: [["权限状态", item["status"], label]]})


def invalidate(state, teams, event):
    """A stale confirmation cannot silently resume when a role is changed back."""
    groups = identity.status(state)
    for pid, auth in state.get("authorizations", {}).items():
        if auth.get("stamp") and not profile(state, pid, groups, teams)["approved"]:
            auth.clear()
            auth["stale"] = True
            event.setdefault("affected", []).append(pid)


def for_person(state, pid, teams, company, *, rehearsal=False):
    from organization import team_of
    person = state["people"].get(pid)
    need(person, "未找到员工。", 404)
    item = profile(state, pid, identity.status(state), teams)
    ready = item["approved"]
    if rehearsal:
        ready = (not item["planningBlocked"] and person["status"] == "在职"
                 and person["job"] and person["review"] == "已复核" and team_of(state, person) in teams)
    roles = {r: state["roles"][r] for r in person["roles"] if r not in item["expired"]} if ready else {}
    return Policy(pid, company, person["department"], team_of(state, person), roles,
                  crew=item["crew"], limits=state.get("roleLimits", {}).get(pid))


CASES = {"mine": "本人获派", "self": "本人提交", "peer": "同组同部门他人",
         "team": "同组跨部门", "department": "同部门跨组", "other": "跨组跨部门",
         "crew": "本班组他人", "outsideCrew": "同部门其他班组", "unassigned": "本人负责但未获派",
         "outsideProject": "项目范围外"}


def verify(state, catalog, company, data):
    """A read-only diagnostic. No credentials, business side effects or impersonation."""
    from organization import fields, one, team_of
    fields(data, {"id", "case", "project"})
    pid = one(data["id"], state["people"], "员工")
    case = one(data["case"], CASES, "核验场景")
    person = state["people"][pid]
    own = case in ("mine", "self", "outsideProject", "unassigned")
    crew = crew_of(state, person)
    limits = state.get("roleLimits", {}).get(pid, {})
    projects = list(dict.fromkeys(v["project"] for v in limits.values() if v.get("project")))
    project = one(data["project"], projects, "授权项目") if "project" in data else next(iter(projects), "")
    resource = Resource(pid if own else "peer", person["department"] if case not in ("other", "team") else "#other",
                        (team_of(state, person) or "#unconfigured") if case not in ("other", "department") else "#other",
                        (pid,) if own and case != "unassigned" else (), pid if case == "self" else "peer", company,
                        crew if own or case == "crew" else "#other", "" if case == "outsideProject" else project)
    policy = for_person(state, pid, catalog["teams"], company)
    options = matching.candidates(state)
    proposed = person["roles"] or matching.propose(
        state, pid, profile(state, pid, identity.status(state), catalog["teams"]), options)["suggestions"]
    draft = Policy(pid, company, person["department"], team_of(state, person) or "#unconfigured",
                   {rid: options[rid] for rid in proposed}, crew=crew, limits=limits)
    # Only work actually assigned to the subject may be returned. Do not disclose source
    # records, other participants, free text, traces or amounts through this interface.
    tasks = []
    for plan in state["plans"].values():
        if (plan["status"] != "模拟中" or planning.issues(state, plan, catalog)
                or plan["team"] != policy.team):
            continue
        step = planning.FLOWS[plan["flow"]][1][plan["index"]]
        assignees = tuple(plan["slots"].get(step["label"], []))
        if pid not in assignees:
            continue
        author = plan["slots"].get(step["avoid"], []) if step["avoid"] else []
        task = Resource("", person["department"], plan["team"], assignees,
                        author[0] if author else "", company, crew,
                        plan["ref"] if planning.FLOWS[plan["flow"]][0] == "order" else "")
        if policy.grants(step["menu"], step["op"], task):
            tasks.append(policy.project(step["menu"], step["op"], task,
                                        dict(flow=plan["flow"], step=step["label"], due=plan["due"]),
                                        ("flow", "step", "due")))
    return dict(confirmed=bool(policy.roles), suggested=bool(proposed and not person["roles"]), roles=proposed,
                active=policy.surface(resource),
                draft=draft.surface(resource), tasks=tasks)
