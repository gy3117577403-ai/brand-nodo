"""Role proposals and staff planning. This module never writes a business database."""
from contextlib import closing
from datetime import date, datetime, timezone, timedelta
from pathlib import Path
import json
import sqlite3

from workspace_common import need


MENUS = {
    "员工目录": ["维护", "复核"], "组织管理": ["维护", "配置权限"],
    "客户管理": ["新增", "编辑", "删除", "导出", "负责", "协作"], "商机管理": ["跟进", "负责", "导出"],
    "销售报价": ["新增", "编辑", "删除", "导出", "核算", "审批"],
    "订单管理": ["新增", "编辑", "审批", "导出", "指派", "登记签收"],
    "合同管理": ["核对", "确认签订"], "技术交接": ["分配", "设计", "审核"],
    "采购跟进": ["采购", "跟单"], "生产管理": ["排产", "生产"],
    "质量管理": ["检验", "复检"], "发货管理": ["备货", "发货"],
    "回款与开票": ["登记回款", "登记开票", "冲正"], "客诉处理": ["受理", "处理", "复核"],
    "经营分析": ["导出"]
}
SCOPES = ["本人", "本办理组", "本部门", "全公司", "本班组", "指定任务", "指定项目"]
DESKS = ["销售工作台", "技术工作台", "核算收件"]
SENSITIVE = ["销售价格", "成本", "利润", "回款", "客户联系方式", "报价底价"]


def templates():
    def role(name, desk, scope, fields, **rights):
        return dict(name=name, active=True, desk=DESKS[desk], scope=SCOPES[scope],
                    sensitive=[SENSITIVE[i] for i in fields], rights={k: v.split() for k, v in rights.items()})

    return {
        "admin": role("系统管理员", 0, 3, [], 员工目录="维护 复核", 组织管理="维护 配置权限"),
        "director": role("总经理", 0, 3, range(4), 经营分析="导出", 订单管理="审批", 销售报价="审批"),
        "supervisor": role("销售主管", 0, 1, [0, 3], 客户管理="负责 协作 编辑 导出", 商机管理="负责 跟进",
                           销售报价="审批 导出", 订单管理="审批 指派 导出", 回款与开票="冲正", 客诉处理="复核", 经营分析=""),
        "sales": role("销售人员", 0, 0, [0, 3], 客户管理="新增 编辑 负责 协作", 商机管理="负责 跟进",
                      销售报价="新增 编辑 导出", 订单管理="新增 编辑 登记签收", 合同管理="核对 确认签订",
                      回款与开票="登记回款 登记开票", 客诉处理="受理 处理"),
        "techLead": role("技术主管", 1, 2, [], 技术交接="分配 设计 审核", 生产管理="排产", 客诉处理="处理"),
        "design": role("技术设计人员", 1, 0, [], 技术交接="设计", 客诉处理="处理"),
        "costing": role("核算人员", 2, 1, [1], 销售报价="核算"),
        "buy": role("采购人员", 0, 1, [], 采购跟进="采购 跟单"),
        "factoryLead": role("生产主管", 1, 2, [], 生产管理="排产 生产", 质量管理="", 客诉处理="处理"),
        "factory": role("生产人员", 1, 5, [], 生产管理="生产"),
        "inspect": role("质检人员", 1, 5, [], 质量管理="检验 复检", 客诉处理="处理"),
        "ship": role("仓库及发货人员", 1, 5, [], 发货管理="备货 发货")
    }


def validate_role(item):
    from organization import fields, one, many
    rights = item["rights"]
    fields(rights, MENUS)
    need(rights, "请选择至少一个可见菜单。")
    for menu, ops in rights.items():
        many(ops, MENUS[menu], "操作权限")
    scopes = item.get("scopes", {})
    fields(scopes, rights)
    overrides = {m: one(scope, SCOPES, "菜单范围") for m, scope in scopes.items() if scope != item["scope"]}
    return dict(**({"scopes": overrides} if overrides else {}), rights=rights, desk=one(item["desk"], DESKS, "工作台"), scope=one(item["scope"], SCOPES, "数据范围"),
                sensitive=many(item["sensitive"], SENSITIVE, "敏感字段"))


# A step references a permission on one menu. Multi-person steps share one simulated handoff.
def step(label, menu, operation, multiple=False, avoid=""):
    return dict(label=label, menu=menu, op=operation, multi=multiple, avoid=avoid)


DESIGN = [step("技术分配", "技术交接", "分配"), step("图纸设计", "技术交接", "设计", True),
          step("技术审核", "技术交接", "审核", avoid="图纸设计")]
DELIVERY = [step("生产安排", "生产管理", "排产"), step("生产执行", "生产管理", "生产", True),
            step("质量检验", "质量管理", "检验"), step("备货", "发货管理", "备货", True),
            step("发货", "发货管理", "发货"), step("签收跟进", "订单管理", "登记签收")]
FINANCE = [step("回款登记", "回款与开票", "登记回款"), step("开票登记", "回款与开票", "登记开票")]
FLOWS = {
    "客户管理": ("customer", [step("客户负责人", "客户管理", "负责"), step("协作跟进", "客户管理", "协作", True)]),
    "商机管理": ("quote", [step("商机负责人", "商机管理", "负责"), step("商机跟进", "商机管理", "跟进", True)]),
    "销售报价": ("quote", [step("销售制单", "销售报价", "新增"), step("成本核算", "销售报价", "核算"),
                         step("报价审批", "销售报价", "审批", avoid="销售制单")]),
    "订单全流程": ("order", [step("销售制单", "订单管理", "新增"), step("订单评审", "订单管理", "审批", avoid="销售制单"),
                          *DESIGN, *DELIVERY, *FINANCE]),
    "技术交接": ("order", DESIGN),
    "生产与交付": ("order", DELIVERY),
    "采购跟进": ("order", [step("采购经办", "采购跟进", "采购"), step("跟进交期", "采购跟进", "跟单")]),
    "合同管理": ("order", [step("合同核对", "合同管理", "核对"), step("签订确认", "合同管理", "确认签订")]),
    "回款与开票": ("order", FINANCE),
    "客诉处理": ("order", [step("客诉受理", "客诉处理", "受理"), step("问题处理", "客诉处理", "处理", True),
                        step("处理复核", "客诉处理", "复核", avoid="问题处理")])
}


def catalog(database, company):
    """Return only the references required to plan work, not order lines, prices or contact data."""
    with closing(sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        teams = [r[0] for r in db.execute(
            "SELECT DISTINCT team FROM office_accounts WHERE active=1 AND temporary=0 ORDER BY team")]
        targets = {"customer": [], "quote": [], "order": []}
        for cid, data, team in db.execute("""SELECT c.id,c.data,a.team FROM customers c
                LEFT JOIN office_accounts a ON a.id=c.owner WHERE c.company=?
                AND json_extract(c.data,'$.trashed') IS NULL ORDER BY c.serial DESC""", (company,)):
            targets["customer"].append(dict(id=cid, name=json.loads(data).get("name") or cid, team=team))
        for qid, code, header, team in db.execute("""SELECT q.id,q.code,q.header,coalesce(g.team,a.team) FROM quotes q
                LEFT JOIN office_quote_teams g ON g.quote_id=q.id LEFT JOIN office_accounts a ON a.id=q.owner
                WHERE q.company=? ORDER BY q.rowid DESC""", (company,)):
            meta = json.loads(header)
            title = meta.get("subject") or meta.get("project") or meta.get("customer")
            name = str(code or qid) + (" · " + title if isinstance(title, str) and title else "")
            targets["quote"].append(dict(id=qid, name=name, team=team, code=code))
        for oid, raw, team in db.execute("""SELECT o.id,o.snapshot,coalesce(g.team,a.team)
                FROM quote_sales_orders o JOIN quote_versions v ON v.id=o.version_id AND v.company=o.company
                JOIN quotes q ON q.id=v.quote_id AND q.company=o.company
                LEFT JOIN office_quote_teams g ON g.quote_id=q.id LEFT JOIN office_accounts a ON a.id=q.owner
                WHERE o.company=? ORDER BY o.confirmed_at DESC""", (company,)):
            order = json.loads(raw)
            if not order.get("cancelled") and order.get("stage") != "closed":
                name = order.get("name") or ""
                targets["order"].append(dict(id=oid, name=oid + (" · " + name if name else ""), team=team))
    return dict(teams=teams, sources=targets, flows={k: dict(type=v[0], steps=v[1]) for k, v in FLOWS.items()},
                scopes=SCOPES, desks=DESKS, sensitive=SENSITIVE, menus=MENUS)


def allowed(state, pid, group, step, project=""):
    from organization import team_of
    from staff_access import for_person, Resource
    person = state["people"].get(pid)
    if not person or person["status"] != "在职" or person["review"] != "已复核" or not person["job"]:
        return False
    if team_of(state, person) != group:
        return False
    # A candidate receives exactly this assignment. Same-person conflicts are
    # checked across the actual slots in issues() below, never supplied by a client.
    policy = for_person(state, pid, [group], "planning", rehearsal=True)
    task = Resource("", person["department"], group, (pid,), "separate", "planning", policy.crew, project)
    return bool(policy.grants(step["menu"], step["op"], task))


def find_source(catalog, flow, source):
    return next((r for r in catalog["sources"][FLOWS[flow][0]] if r["id"] == source), None)


def issues(state, plan, catalog):
    if plan["status"] in ("已完成", "已撤销"):
        return []
    flow, group = plan["flow"], plan["team"]
    target = find_source(catalog, flow, plan["ref"])
    messages = []
    if group not in catalog["teams"] or (plan["ref"] and (not target or target["team"] != group)):
        messages.append("来源已失效或办理组发生变化，请核对后重新预排。")
    for i, step in enumerate(FLOWS[flow][1]):
        if i < plan["index"]:
            continue
        ids = plan["slots"].get(step["label"], [])
        if ids and not all(allowed(state, pid, group, step, plan["ref"] if FLOWS[flow][0] == "order" else "") for pid in ids):
            messages.append(step["label"] + "的人员已调岗、停用或权限不匹配。")
        if step["avoid"] and set(plan["slots"].get(step["avoid"], [])) & set(ids):
            messages.append(step["label"] + "须与" + step["avoid"] + "分开安排。")
    return messages


def change(state, action, data, catalog, reason):
    from organization import ident, fields, text, one, many
    plans = state["plans"]
    key = one(data["id"], ["", *plans], "预排")
    plan = plans.get(key)
    need(not plan or plan["status"] in ("草稿", "模拟中"), "该预排已经结束。")
    time = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    if action == "plan":
        fields(data, {"id", "flow", "label", "ref", "team", "slots", "due"})
        flow = one(data["flow"], FLOWS, "流程")
        group = one(data["team"], catalog["teams"], "办理组")
        ref = text(data["ref"], 180)
        source = find_source(catalog, flow, ref)
        need(not ref or source and source["team"] == group, "来源未找到或办理组不匹配。")
        label = source["name"] if ref else text(data["label"], 100, True)
        due = text(data.get("due"), 10)
        if due:
            need(date.fromisoformat(due).isoformat() == due, "请填写有效的计划日期。")
        steps = FLOWS[flow][1]
        fields(data["slots"], {s["label"] for s in steps})
        slots = {}
        for item in steps:
            selected = many(data["slots"].get(item["label"], []), state["people"], "计划负责人")
            need(item["multi"] or len(selected) <= 1, "该节点只允许一名负责人。")
            slots[item["label"]] = selected
        need(any(slots.values()), "请至少安排一个节点的负责人。")
        if plan:
            need((plan["flow"], plan["ref"], plan["team"]) == (flow, ref, group), "来源、流程或办理组不同，请新建预排。")
            need(reason, "调整分工请填写原因。")
            for step in steps[:plan["index"]]:
                need(plan["slots"][step["label"]] == slots[step["label"]], "不能修改已完成的节点。")
            need(plan["status"] == "草稿" or all(slots.values()), "模拟中的节点必须有负责人。")
            need(plan["slots"] != slots or plan["due"] != due or plan["label"] != label, "没有发生变更。")
            title = "调整预排"
        else:
            key = ident()
            plan = dict(flow=flow, ref=ref, team=group, index=0, status="草稿", trace=[])
            plans[key] = plan
            title = "新建预排"
        plan.update(slots=slots, due=due, label=label)
        errors = issues(state, plan, catalog)
        need(not errors, " ".join(errors))
        note = "，".join(k + " · " + "、".join(state["people"][p]["name"] for p in ids)
                        for k, ids in slots.items() if ids)
    else:
        fields(data, {"id", "move"})
        need(plan, "预排不存在。")
        move = one(data["move"], ["start", "next", "back", "cancel"], "模拟操作")
        if move == "cancel":
            need(reason, "请填写撤销原因。")
            title, note, plan["status"] = "撤销预排", "", "已撤销"
        else:
            need(all(plan["slots"].values()), "请先补齐各节点的负责人。")
            errors = issues(state, plan, catalog)
            need(not errors, " ".join(errors))
            steps = FLOWS[plan["flow"]][1]
            current = steps[plan["index"]]["label"]
            note = current + " · " + "、".join(state["people"][p]["name"] for p in plan["slots"][current])
            if move == "start":
                need(plan["status"] == "草稿", "模拟已经开始。")
                title, plan["status"] = "开始模拟", "模拟中"
            else:
                need(plan["status"] == "模拟中", "请先开始模拟。")
                if move == "back":
                    need(plan["index"] > 0 and reason, "退回时请填写原因，首个节点不能退回。")
                    plan["index"] -= 1
                    title = "退回上一步"
                else:
                    plan["index"] += 1
                    title = "模拟通过"
                    if plan["index"] == len(steps):
                        plan["status"], title = "已完成", "完成模拟"
                if plan["status"] == "模拟中":
                    note += " → " + steps[plan["index"]]["label"]
    plan["trace"].insert(0, dict(at=time, title=title, note=note, reason=reason or ""))
    plan["updated"] = time
    return dict(kind="plan", title=title, target=plan["label"], ids=[key], changes={})
