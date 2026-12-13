"""Deterministic, explainable job suggestions. No employee identifiers or account writes."""
from staff_identity import normalize
import staff_planning as planning
from workspace_common import need


def alternatives():
    # Install a missing, limited template only when the admin accepts the suggestion.
    def template(name, desk, scope="本人", sensitive=(), **rights):
        return dict(name=name, desk=planning.DESKS[desk], active=True, scope=scope,
                    sensitive=list(sensitive), rights={m: v.split() for m, v in rights.items()})

    return {
        "overview": template("经营汇总查看", 0, "本部门", 经营分析=""),
        "assistant": template("商务协作", 0, 客户管理="协作", 订单管理=""),
        "buyer": template("采购经办", 0, 采购跟进="采购 跟单"),
        "tracking": template("采购跟单", 0, 采购跟进="跟单"),
        "buyerLead": template("采购主管", 0, "本部门", 采购跟进="采购 跟单"),
        "payments": template("收款与票据核对", 0, sensitive=["回款"], 回款与开票=""),
        "hr": template("人事档案维护", 0, "本部门", 员工目录="维护"),
        "hrCheck": template("人事档案复核", 0, "本部门", 员工目录="复核"),
        "qualityLead": template("质检主管", 1, "本部门", 质量管理="复检"),
        "preparation": template("仓库备货", 1, "指定任务", 发货管理="备货"),
        "stockLead": template("仓库主管", 1, "本部门", 发货管理="备货"),
        "schedule": template("生产协作", 1, 生产管理=""),
        "teamLead": template("生产班组长", 1, "本班组", 生产管理="生产"),
        "operator": template("工序报工", 1, "指定任务", 生产管理="生产"),
        "drawing": template("制图协作", 1, 技术交接="设计"),
        "designLead": template("技术分配与审核", 1, "本部门", 技术交接="分配 审核"),
    }


# Exact job names and optional department context. No fuzzy grants.
RULES = [
    ("商务 销售助理 商务助理", "", "assistant", "制单、签订和登记需单独确认"),
    ("销售经理 销售主管 销售服务中心经理", "销售 业务", "supervisor", "核实管理范围及审批资格"),
    ("销售人员 销售员 业务员 外贸业务员 客户经理", "销售 业务 客户 外贸", "sales", "按实际分工核实办理组"),
    ("采购 采购员 采购专员", "采购", "buyer", ""),
    ("采购助理 跟单员", "采购", "tracking", ""),
    ("采购主管 采购经理", "采购", "buyerLead", ""),
    ("财务经理 财务助理 出纳 会计", "财务", "payments", "只核对授权单据，成本核算另行指定"),
    ("人事行政助理 人事专员", "", "hr", "人事维护不包含系统管理"),
    ("综合部主管 人事主管", "", "hrCheck", "仅复核他人提交的档案"),
    ("品质主管 质检主管", "品质 质检 品控 质量", "qualityLead", ""),
    ("质检员 检验员 质量工程师 钣金质检 钣金检验 成套检验", "质量 检验 品质 质检 品控", "inspect", "限指派的检验任务"),
    ("仓库主管 仓库经理", "仓库 仓储", "stockLead", "发货确认资格另行核实"),
    ("仓库管理员 仓管员 仓库辅工 仓库劳务工 备货员", "仓库 仓储", "preparation", "仅备货，发货资格另行核实"),
    ("发货员 发货经办", "仓库 仓储 物流", "ship", "核实发货资格"),
    ("技术主管 技术经理 钣金技术部经理 电气技术经理", "技术 设计 图纸", "designLead", "审核他人提交的图纸"),
    ("成套技术 钣金技术 结构设计 电气设计 设计工程师", "技术 设计 图纸", "design", ""),
    ("CAD制图 CAD制图员 制图员", "技术 设计 图纸", "drawing", ""),
    ("车间主管 车间主任 钣金车间主任 成套车间主管 生产主管", "生产 车间 制造", "factoryLead", ""),
    ("生产文员 文员", "生产 车间 制造", "schedule", "查看获派计划，不代报完工"),
    ("班组长 下料班组长 装配班组长 接线班组长 安装班组长", "车间 制造 生产 班组", "teamLead", "核实班组范围"),
    ("激光 普冲 折弯工 折弯 数冲 焊工 碰焊工 打磨工 装配工 装配 钣金装配 接线 安装 装配技术员 焊工劳务",
     "制造 车间 项目 生产", "operator", "工序按任务指派，不自动取得整单操作权"),
    ("总经理 自动化总经理", "总经办 总经理", "overview", "确认负责范围，利润、导出和审批另行申请"),
]
LOOKUP = {normalize(name): (path.split(), role, note) for names, path, role, note in RULES
          for name in names.split()}


def candidates(state):
    return {**alternatives(), **state["roles"]}


def ancestry(state, department):
    while department:
        yield department
        department = state["units"][department]["parent"]


def rule_key(department, job):
    return department + "/" + job


def match_one(state, department, job):
    name = state["jobs"][job]["name"]
    # A saved rule applies only to that exact pair, never to siblings or descendants.
    custom = state.get("rules", {}).get(rule_key(department, job))
    if custom is not None:
        return custom, "部门与岗位的指定规则" if custom else "此岗位已设为人工选择"
    context = " / ".join(state["units"][i]["name"] for i in ancestry(state, department))
    test, role, note = LOOKUP.get(normalize(name), ([], "", ""))
    if not role:
        if name in ("司机", "保洁"):
            return "", "建议仅保留档案"
        return "", "尚无明确职责，需人工选择"
    if test and not any(word in context for word in test):
        return "", "所在部门与常用岗位范围不符"
    return role, note or "部门与岗位相符"


def privileged(role):
    return (role["scope"] not in ("本人", "指定任务") or bool(role.get("scopes") or role["sensitive"])
            or bool({"员工目录", "组织管理"}.intersection(role["rights"]))
            or any(set(actions) & {"审批", "审核", "冲正", "导出", "发货", "删除", "指派", "确认签订"}
                   for actions in role["rights"].values()))


def propose(state, pid, profile, catalog):
    person = state["people"][pid]
    reasons, roles, alerts = [], [], []
    appointments = [(person["department"], j) for j in [person["job"], *person["extra"]] if j]
    if profile["identity"].get("primary") == pid:
        for other in profile["identity"]["ids"]:
            post = state["people"][other]
            if other != pid and post["status"] == "在职":
                appointments.extend((post["department"], j) for j in [post["job"], *post["extra"]] if j)
    for dept, job in dict.fromkeys(appointments):
        role, why = match_one(state, dept, job)
        reasons.append(dict(job=state["jobs"][job]["name"], department=state["units"][dept]["name"],
                            role=role, why=why))
        if role and role not in roles:
            roles.append(role)
        if not role and why != "建议仅保留档案":
            alerts.append(why)
    missing = [r for r in roles if r not in person["roles"]]
    for rid in roles:
        if not catalog[rid]["active"]:
            alerts.append("建议角色已停用")
        if rid not in state["roles"] and any(normalize(r["name"]) == normalize(catalog[rid]["name"])
                                              for r in state["roles"].values()):
            alerts.append("已有同名角色，请明确指定规则")
        if rid in state["roles"] and rid not in person["roles"]:
            default = alternatives().get(rid) or planning.templates().get(rid)
            if default and default != catalog[rid]:
                alerts.append("模板已调整，请逐人检查")
    if person["roles"] and missing:
        alerts.append("保留现有角色，请核对兼任")
    if len(appointments) > 1:
        alerts.append("涉及兼任岗位")
    if any(privileged(catalog[r]) for r in missing):
        alerts.append("含敏感字段、管理操作或较大数据范围")
    if any("劳务" in state["jobs"][j]["name"] or state["units"][d]["kind"] == "project"
           for d, j in appointments):
        alerts.append("请核实项目范围与用工期限")
    blocked = list(profile["special"])
    if person["status"] != "在职" or profile["secondary"]:
        blocked.append("非在职或兼任档案")
    if profile["approved"]:
        blocked.append("请先撤回已确认权限")
    if any(not catalog[r]["active"] for r in roles) or any(s.startswith("已有同名") for s in alerts):
        blocked.append("需调整匹配规则")
    return dict(reasons=reasons, suggestions=roles, add=missing, alerts=list(dict.fromkeys(alerts)),
                blocks=blocked, bulk=bool(missing and not alerts and not blocked))


def set_rule(state, data, reason):
    from organization import fields, one
    fields(data, {"department", "job", "role"})
    dept = one(data["department"], state["units"], "部门")
    job = one(data["job"], state["jobs"], "岗位")
    roles = candidates(state)
    role = one(data["role"], ["", "auto", *roles], "匹配角色")
    need(reason, "请填写调整规则的原因。")
    if role in roles:
        need(roles[role]["active"], "不能指定停用的角色。")
    key = rule_key(dept, job)
    rules = state.setdefault("rules", {})
    prev = rules.get(key, "auto")
    need(prev != role, "规则没有变化。")
    if role == "auto":
        del rules[key]
    else:
        rules[key] = role
    def label(r):
        return roles[r]["name"] if r in roles else ("默认匹配" if r else "人工选择")
    return dict(title="调整匹配规则", kind="rule", ids=[key],
                target=state["units"][dept]["name"] + " / " + state["jobs"][job]["name"],
                changes={key: [["建议角色", label(prev), label(role)]]})


def adopt(state, data, reason, directory):
    from organization import fields, many, explain
    fields(data, {"ids", "proposals"})
    ids = many(data["ids"], state["people"], "员工")
    need(ids and isinstance(data["proposals"], dict) and set(data["proposals"]) == set(ids),
         "请先检查本次采纳的员工和角色。")
    changes = {}
    catalog = candidates(state)
    for pid in ids:
        p, item = state["people"][pid], directory[pid]["match"]
        need(not item["blocks"] and item["add"] and data["proposals"][pid] == item["add"],
             "岗位建议已变化或还需核对，请重新检查。")
        need(item["bulk"] or len(ids) == 1 and reason, "敏感、兼任或已有角色的员工须逐人核对并填写原因。")
        for rid in item["add"]:
            state["roles"].setdefault(rid, catalog[rid])
        before = explain(state, "roles", p["roles"])
        p["roles"] = p["roles"] + item["add"]
        changes[pid] = [["业务角色", before, explain(state, "roles", p["roles"])]]
    return dict(title="采纳岗位建议", target="、".join(state["people"][i]["name"] for i in ids),
                kind="person", changes=changes, ids=ids)
