"""Quote hierarchy, conditional routing and local automation. Call inside the quote transaction."""
import json
import re
from datetime import date, timedelta
from decimal import Decimal
from uuid import uuid4

import accounts
import organization
import quote_ledger as ledger
import staff_access
import staff_business
from workspace_common import encoded, need, Problem, string, uid

SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_parent(
  child TEXT PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  parent TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE, CHECK(child<>parent)
);
CREATE INDEX IF NOT EXISTS quote_children ON quote_parent(parent);
CREATE TABLE IF NOT EXISTS quote_rule_set(company TEXT PRIMARY KEY, version INTEGER NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quote_gate(
  quote_id TEXT PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE, first_reviewer TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_review_feedback(
  quote_id TEXT PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE, opinion TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_runs(
  id INTEGER PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  at TEXT NOT NULL, event TEXT NOT NULL, rule TEXT NOT NULL, operation TEXT NOT NULL, result TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS quote_run_history ON quote_runs(quote_id,id);
CREATE TABLE IF NOT EXISTS quote_cc(
  run INTEGER REFERENCES quote_runs(id) ON DELETE CASCADE, recipient TEXT NOT NULL, seen TEXT, PRIMARY KEY(run,recipient)
);
CREATE INDEX IF NOT EXISTS quote_inbox ON quote_cc(recipient,run);
CREATE TABLE IF NOT EXISTS quote_destinations(
  id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  destination TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, due TEXT NOT NULL,
  handler TEXT NOT NULL, updated TEXT NOT NULL, completed TEXT, version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS quote_target_key ON quote_destinations(quote_id,destination);
"""

EVENTS = dict(create="新增报价", edit="修改报价", cost="完成核算", submit="提交审批", second="进入复审",
              approve="审核通过", sendBack="复审退回", returnCost="退回核算", reject="退回调价", dispatch="登记发出")
ROUTES = {"create": ("costing", "manual"), "submit": ("reviewer", "manual"),
          "approve": ("second", "direct"), "reject": ("recheck", "revise"),
          "sendBack": ("backReview", "revise")}
ACTIONS = dict(costing="指定核算人", reviewer="指定审批人", manual="沿用原办理规则",
               second="转交复审", backReview="退回初审", direct="按原流程批准", recheck="退回重新核算", revise="退回商务调价",
               cc="自动抄送", append="新增数据", update="仅更新已有数据", upsert="更新或新增")
SHEETS = dict(follow="报价跟进计划", register="报价同步台账")
FIELDS = dict(subject="项目名称", code="报价编号", customer="客户名称", owner="业务员", projectType="项目类型",
              progress="进度", requirement="项目要求", amount="送审金额（元）", lineCount="明细数量",
              cabinetQuantity="柜体数量", opinion="退回意见", due="交付日期", stage="报价阶段")
NUMBERS = ("amount", "cabinetQuantity", "lineCount")
OPERATORS = dict(eq="等于", ne="不等于", contains="包含", one="等于任意一个", gt="大于", ge="大于等于",
                 lt="小于", le="小于等于", empty="为空", filled="不为空")
DYNAMIC = dict(owner="报价发起人", manager="发起人的直属主管", costing="本单核算人", reviewer="本单审批人")
CROSS = ("append", "update", "upsert")


def project_tree(db, rows):
    visible = {i["id"]: i for i in rows}
    for child, parent in db.execute("SELECT child,parent FROM quote_parent"):
        if parent in visible and child in visible:
            visible[child]["parentId"] = parent


def set_parent(db, company, state, data):
    from quote_management import read_row
    child = read_row(db, company, data.get("id"))
    key, parent = child["id"], string(data.get("parent"), 36)
    old = db.execute("SELECT parent FROM quote_parent WHERE child=?", (key,)).fetchone()
    need((old[0] if old else "") == data.get("previous"), "上级报价已变化，请刷新重试。", 409)
    need(child["state"] != "trash", "请先还原报价。")
    if parent:
        other = read_row(db, company, parent)
        need(other["state"] != "trash", "上级报价已删除。", 409)
        parent = other["id"]
        loop = db.execute("""WITH RECURSIVE path(id) AS (VALUES(?) UNION
                SELECT parent FROM quote_parent JOIN path ON child=path.id) SELECT 1 FROM path WHERE id=?""",
                          (parent, key)).fetchone()
        need(not loop, "不能将本单或下级报价设为上级。")
        db.execute("INSERT OR REPLACE INTO quote_parent VALUES(?,?)", (key, parent))
    else:
        db.execute("DELETE FROM quote_parent WHERE child=?", (key,))
    ledger.log(db, key, "设置上级报价", read_row(db, company, old[0])["code"] if old else "",
               other["code"] if parent else "顶层")
    return dict(saved=True)


def config(db, company):
    row = db.execute("SELECT version,body FROM quote_rule_set WHERE company=?", (company,)).fetchone()
    return dict(version=row[0], rules=json.loads(row[1])) if row else dict(version=0, rules=[])


def people(db, state):
    links = staff_business.verified_links(db, state)[0]
    return {key: name + " · " + username for key, name, username in db.execute(
        "SELECT id,name,username FROM office_accounts WHERE active=1") if key in links}


def audiences(state):
    # Store organization keys only. Resolve current holders at the time of delivery.
    return {kind+":"+k: label+" · "+item["name"]
            for kind,label in (("roles","角色"), ("jobs","岗位"), ("units","部门"))
            for k,item in state[kind].items() if item.get("active",True)}


def operators(db, people):
    result = {"costing": {}, "reviewer": {}}
    for row in db.execute(f"SELECT {accounts.ACCOUNT_FIELDS} FROM office_accounts a WHERE a.active=1"):
        actor=accounts.account(row)
        if actor.id not in people:
            continue
        if actor.role=="sales" and actor.can_review_quotes:
            result["reviewer"][actor.id]=people[actor.id]
        if actor.role=="costing":
            result["costing"][actor.id]=people[actor.id]
    return result


def options(db, company, state):
    directory = people(db, state)
    return dict(**config(db, company), people=directory, assignees=operators(db,directory), audiences=audiences(state), events=EVENTS, actions=ACTIONS,
                fields=FIELDS, operators=OPERATORS, dynamic=DYNAMIC, destinations=SHEETS,
                routes=ROUTES, numbers=NUMBERS, cross=CROSS)


def checked(db, state, source):
    need(type(source) is list and len(source) <= 64, "最多可添加 64 条规则。")
    members = people(db, state)
    audience = audiences(state)
    roles = operators(db, members)
    result = []
    for raw in source:
        organization.fields(raw, {"name", "event", "op", "mode", "enabled", "conditions", "targets", "dest",
                                  "title", "summary", "days"})
        event = organization.one(raw.get("event"), EVENTS, "触发时机")
        op = organization.one(raw.get("op"), (*ROUTES.get(event, ()), "cc", *CROSS), "执行动作")
        rule = dict(name=string(raw.get("name"), 60), event=event, op=op, enabled=raw.get("enabled", True),
                    mode=organization.one(raw.get("mode", "all"), ("all", "any"), "匹配方式"), conditions=[])
        need(rule["name"] and type(rule["enabled"]) is bool, "请填写规则名称并核对开关。")
        conditions = raw.get("conditions", [])
        need(type(conditions) is list and len(conditions) <= 12, "每条规则最多 12 个条件。")
        for cond in conditions:
            organization.fields(cond, {"field", "op", "value"})
            field = organization.one(cond.get("field"), FIELDS, "条件字段")
            test = organization.one(cond.get("op"), OPERATORS, "比较方式")
            value = string(cond.get("value"), 300)
            need(field != "opinion" or event in ("reject", "sendBack", "returnCost"), "仅退回时可以使用退回意见。")
            need(test in ("empty", "filled") or value, "请补充比较值。")
            if field in NUMBERS:
                need(test in ("empty", "filled") or (test not in ("contains", "one")
                     and re.fullmatch(r"\d{1,14}(\.\d{1,2})?", value)), "请填写有效的数字，金额按元输入。")
            else:
                need(test not in ("gt", "ge", "lt", "le"), "该字段不支持数值比较。")
            rule["conditions"].append(dict(field=field, op=test, value=value))
        if op in ("cc", "costing", "reviewer", "second", "recheck", *CROSS):
            targets = raw.get("targets")
            need(type(targets) is list and 0 < len(targets) <= (50 if op == "cc" else 1), "请选择办理人或抄送人。")
            for key in targets:
                valid = members if op in ("cc", *CROSS) else roles["costing" if op in ("costing","recheck") else "reviewer"]
                need(isinstance(key, str) and (key in valid or (op == "cc" and key in audience) or
                     (key in DYNAMIC and (op in ("cc", *CROSS) or (op == "recheck" and key == "costing")))
                     or (not rule["enabled"] and len(key) <= 80)), "成员已失效，请重新选择或停用该规则。")
            rule["targets"] = list(dict.fromkeys(targets))
        if op in CROSS:
            days = raw.get("days")
            need(type(days) is int and 0 <= days <= 3650, "请核对截止天数。")
            rule.update(dest=organization.one(raw.get("dest"), SHEETS, "目标表"),
                        title=organization.one(raw.get("title"), FIELDS.keys()-{"opinion"}, "标题来源"),
                        summary=organization.one(raw.get("summary"), FIELDS.keys()-{"opinion"}, "摘要来源"), days=days)
        result.append(rule)
    return result


def save(db, company, state, data):
    version = config(db, company)["version"]
    need(data.get("version") == version, "规则已被其他管理员修改，请重新打开。", 409)
    rules = checked(db, state, data.get("rules"))
    db.execute("INSERT OR REPLACE INTO quote_rule_set VALUES(?,?,?)", (company, version+1, encoded(rules)))
    accounts.audit(db, db.owner, "更新报价流程规则", company)
    return dict(saved=True, version=version+1)


def matches(test, values):
    field, op, value = test["field"], test["op"], test["value"]
    actual = values.get(field)
    empty = actual is None or actual == ""
    if op in ("empty", "filled"):
        return empty == (op == "empty")
    if empty:
        return False
    a, b = str(actual).casefold(), value.casefold()
    if field in NUMBERS:
        a, b = Decimal(a), Decimal(b)
    if op == "contains":
        return b in a
    if op == "one":
        return a in [x.strip() for x in re.split("[,，、\n]", b)]
    return {"eq": a == b, "ne": a != b, "gt": a > b, "ge": a >= b, "lt": a < b, "le": a <= b}[op]


def plan(rules, event, values):
    routed = False
    for rule in rules:
        if not rule["enabled"] or rule["event"] != event:
            continue
        check = all if rule["mode"] == "all" else any
        hit = not rule["conditions"] or check(matches(cond, values) for cond in rule["conditions"])
        branch = rule["op"] in ROUTES.get(event, ())
        if hit and branch and routed:
            yield rule, "已命中靠前分支"
        else:
            yield rule, "命中" if hit else "不符合条件"
            routed |= hit and branch


def context(db, row, opinion="", amount=None):
    from quote_members import STAGES
    info = ledger.card(db, row)
    header = json.loads(row["header"])
    cents = amount if amount is not None else info["amountCents"]
    stage = info["stage"]
    if row["costing_account"] and stage in ("selection", "costing", "revision"):
        stage = "costing" if row["cost_cents"] is None else stage if stage == "revision" else "costed"
    return dict({k: info.get(k, header.get(k, "")) for k in FIELDS}, opinion=opinion,
                stage=STAGES.get(stage, stage), amount=Decimal(cents)/100 if cents is not None else None)


def preview(db, company, state, data):
    from quote_management import read_row
    row = read_row(db, company, data.get("id"))
    rules = checked(db, state, data.get("rules"))
    event = organization.one(data.get("event"), EVENTS, "触发时机")
    amount = string(data.get("amount"), 20)
    need(not amount or re.fullmatch(r"\d{1,14}(\.\d{1,2})?", amount), "金额格式有误。")
    values = context(db, row, string(data.get("opinion"), 2000), int(Decimal(amount)*100) if amount else None)
    return dict(items=[dict(name=r["name"], operation=ACTIONS[r["op"]], result=s) for r,s in plan(rules,event,values)])

def history(db, key, event, rule, result):
    return db.execute("""INSERT INTO quote_runs(quote_id,at,event,rule,operation,result)
                       VALUES(?,?,?,?,?,?)""", (key, ledger.timestamp(), EVENTS[event], rule["name"],
                                               ACTIONS[rule["op"]], result)).lastrowid


def route(db, company, state, key, event, *, amount=None, opinion=""):
    import quote_members as members
    from quote_management import read_row
    rules = config(db, company)["rules"]
    if not rules:
        return
    row = read_row(db, company, key)
    for rule, status in plan(rules, event, context(db, row, opinion, amount)):
        op = rule["op"]
        if op not in ROUTES.get(event, ()) or status != "命中":
            continue
        if op in ("direct", "manual", "revise"):
            history(db, key, event, rule, ACTIONS[op])
            return op
        kind = "costing" if op in ("costing", "recheck") else "reviewer"
        dept,crew = staff_business.verified_links(db,state)[1].get(row["owner"],("",""))
        resource = staff_access.Resource(owner=row["owner"], team=row["team"], author=row["owner"],
                                         company=company, project=key, department=dept, crew=crew)
        choices = members.candidates(db, state, resource, kind)
        if op == "backReview":
            gate = db.execute("SELECT first_reviewer FROM quote_gate WHERE quote_id=?", (key,)).fetchone()
            need(gate and opinion, "请填写退回初审的意见。")
            target = gate[0]
        else:
            target = rule["targets"][0]
        if target == "costing":
            target = row["costing_account"]
        need(target in choices, "匹配的流程分支缺少有权办理的成员，请联系管理员调整规则。", 409)
        # Explicit branch actions are assignments, independent of draft defaults.
        if op == "second":
            need(target != db.owner and target != row["reviewer"], "初审与复审不能是同一人。", 409)
            db.execute("INSERT INTO quote_gate VALUES(?,?)", (key, db.owner))
        if op == "backReview":
            db.execute("DELETE FROM quote_gate WHERE quote_id=?", (key,))
            db.execute("INSERT OR REPLACE INTO quote_review_feedback VALUES(?,?)", (key,opinion))
        if kind == "costing":
            db.execute("""INSERT INTO quote_member_work(quote_id,costing_account) VALUES(?,?)
                       ON CONFLICT(quote_id) DO UPDATE SET costing_account=excluded.costing_account,
                       cost_cents=NULL,cost_note='',revision=revision+1""", (key, target))
        else:
            db.execute("""INSERT INTO quote_member_work(quote_id,reviewer) VALUES(?,?)
                       ON CONFLICT(quote_id) DO UPDATE SET reviewer=excluded.reviewer,revision=revision+1""",
                       (key, target))
        history(db, key, event, rule, choices[target])
        ledger.log(db, key, ACTIONS[op], "", choices[target])
        return op


def allowed_recipient(db, state, row, account, links):
    import quote_members as members
    if account not in links:
        return False
    current = db.execute(f"SELECT {accounts.ACCOUNT_FIELDS} FROM office_accounts a WHERE a.id=? AND a.team=?",
                         (account, row["team"])).fetchone()
    if not current:
        return False
    actor = accounts.account(current)
    try:
        grants = members.subject(db, row["company"], actor, links[account], state)
        rights = members.evaluate(db, actor, grants, row)[0]
        return "view" in rights
    except Problem:
        return False


def sync(db, key, rule, values, handler):
    table, op = rule["dest"], rule["op"]
    title, summary = [str(values[k]) if values[k] is not None else "" for k in (rule["title"], rule["summary"])]
    due = (date.today()+timedelta(days=rule["days"])).isoformat()
    args = (title, summary, due, handler, ledger.timestamp())
    if op != "append":
        count = db.execute("""UPDATE quote_destinations SET title=?,summary=?,due=?,handler=?,updated=?,version=version+1
                            WHERE quote_id=? AND destination=?""", (*args, key, table)).rowcount
        if count or op == "update":
            return SHEETS[table] + (f" · 更新 {count} 行" if count else " · 未找到匹配行")
    db.execute("""INSERT INTO quote_destinations(id,quote_id,destination,title,summary,due,handler,updated)
               VALUES(?,?,?,?,?,?,?,?)""", (str(uuid4()), key, table, *args))
    return SHEETS[table] + " · 新增 1 行"


def resolve_targets(state, row, rule, links):
    by_person = {pid:account for account,pid in links.items()}
    manager = state["people"].get(links.get(row["owner"]),{}).get("manager")
    dynamic = dict(owner=row["owner"], costing=row["costing_account"], reviewer=row["reviewer"],
                   manager=by_person.get(manager))
    targets = []
    groups = audiences(state)
    for target in rule["targets"]:
        if ":" not in target:
            targets.append(dynamic.get(target, target))
            continue
        if target not in groups or rule["op"] != "cc":
            continue
        kind,key = target.split(":",1)
        for account,pid in links.items():
            person = state["people"][pid]
            if kind == "roles" and key in person["roles"]:
                if key in staff_access.for_person(state,pid,[row["team"]],row["company"]).roles:
                    targets.append(account)
            if kind == "jobs" and key in (person["job"], *person["extra"]):
                targets.append(account)
            if kind == "units" and person["department"] == key:
                targets.append(account)
    return list(dict.fromkeys(targets))


def notify(db, company, state, key, event, *, opinion="", amount=None):
    from quote_management import read_row
    rules = [r for r in config(db, company)["rules"] if r["enabled"] and
             r["event"] == event and r["op"] in ("cc", *CROSS)]
    if not rules:
        return
    row = read_row(db, company, key)
    values = context(db, row, opinion, amount)
    links = staff_business.verified_links(db, state)[0]
    copied = set()
    for rule, status in plan(rules, event, values):
        if status != "命中":
            continue
        targets = resolve_targets(state, row, rule, links)
        valid = [a for a in targets if allowed_recipient(db, state, row, a, links)]
        if rule["op"] == "cc":
            recipients = [a for a in valid if a not in copied]
            copied.update(recipients)
            note = f"送达 {len(recipients)} 人，跳过无权或重复 {len(targets)-len(recipients)} 人"
            run = history(db, key, event, rule, note)
            db.executemany("INSERT INTO quote_cc(run,recipient) VALUES(?,?)", [(run, a) for a in recipients])
        else:
            note = sync(db, key, rule, values, valid[0]) if valid else "跳过 · 负责人暂无本单查看权限"
            history(db, key, event, rule, note)


def on_create(db, company, state, key):
    route(db, company, state, key, "create")
    notify(db, company, state, key, "create")


def review(db, company, state, row, decision, opinion, decide):
    key = row["id"]
    gate = db.execute("SELECT first_reviewer FROM quote_gate WHERE quote_id=?", (key,)).fetchone()
    cents = ledger.card(db, row)["amountCents"]
    db.execute("DELETE FROM quote_review_feedback WHERE quote_id=?", (key,))
    if decision == "approve" and not gate and route(db, company, state, key, "approve") == "second":
        accounts.audit(db, db.owner, "报价初审通过", key)
        notify(db, company, state, key, "second")
        return "second"
    if gate:
        need(gate[0] != db.owner, "复审人不能与初审人相同。", 409)
    if gate and decision == "return":
        back = route(db, company, state, key, "sendBack", amount=cents, opinion=opinion)
        if back == "backReview":
            accounts.audit(db, db.owner, "报价退回初审", key)
            notify(db, company, state, key, "sendBack", amount=cents, opinion=opinion)
            return "backReview"
    decide()
    if gate:
        db.execute("DELETE FROM quote_gate WHERE quote_id=?", (key,))
    if decision == "return":
        if gate:
            db.execute("UPDATE quote_member_work SET reviewer=?,revision=revision+1 WHERE quote_id=?", (gate[0],key))
            event = "sendBack"
        else:
            action = route(db, company, state, key, "reject", amount=cents, opinion=opinion)
            event = "returnCost" if action == "recheck" else "reject"
    else:
        event = "approve"
    notify(db, company, state, key, event, amount=cents, opinion=opinion)
    return event


def inbox(db, actor, result):
    visible = {item["id"]: item for item in result["records"]}
    for key, count, unread, at in db.execute("""SELECT r.quote_id,COUNT(*),SUM(c.seen IS NULL),MAX(r.at)
            FROM quote_cc c JOIN quote_runs r ON r.id=c.run WHERE c.recipient=? GROUP BY r.quote_id""", (actor.id,)):
        if key in visible:
            visible[key]["copies"] = dict(total=count, unread=unread, at=at)
    for item, key, dest, due, done, version in db.execute("""SELECT id,quote_id,destination,due,completed,version
              FROM quote_destinations WHERE handler=? ORDER BY due""", (actor.id,)):
        if key in visible:
            visible[key].setdefault("tasks", []).append(dict(id=item, destination=SHEETS[dest], due=due,
                                                          completed=done, version=version))


def handle_task(db, company, state, data, member=None):
    row = db.execute("""SELECT d.*,q.company FROM quote_destinations d JOIN quotes q ON q.id=d.quote_id
                     WHERE d.id=? AND q.company=?""", (uid(data.get("task")),company)).fetchone()
    need(row and (not member or (row["handler"] == member and row["quote_id"] == data.get("id"))),
         "未找到可办理的任务。", 404)
    need(row["version"] == data.get("version"), "任务已更新，请刷新。", 409)
    stamp = ledger.timestamp()
    db.execute("UPDATE quote_destinations SET completed=?,updated=?,version=version+1 WHERE id=?",
               (None if row["completed"] else stamp, stamp, row["id"]))
    history(db, row["quote_id"], "edit", dict(name=SHEETS[row["destination"]], op="update"),
            ("重新打开" if row["completed"] else "已完成") + " · " + db.principal.name)
    return dict(saved=True)


def receive(db, company, state, actor, key, data):
    need(data.get("id") == key, "报价标识不一致。")
    if data.get("action") == "task":
        return handle_task(db, company, state, data, actor.id)
    need(data.get("action") == "readCopies", "不支持的操作。")
    items = [dict(r) for r in db.execute("""SELECT r.event,r.at FROM quote_cc c JOIN quote_runs r ON r.id=c.run
                    WHERE c.recipient=? AND r.quote_id=? ORDER BY r.id DESC""", (actor.id, key))]
    db.execute("""UPDATE quote_cc SET seen=? WHERE seen IS NULL AND recipient=?
                AND run IN (SELECT id FROM quote_runs WHERE quote_id=?)""", (ledger.timestamp(),actor.id,key))
    return dict(items=items)


def outputs(db, company, key=""):
    items = [dict(r) for r in db.execute("""SELECT d.*, q.code,COALESCE(a.name,'成员已失效') member
        FROM quote_destinations d JOIN quotes q ON q.id=d.quote_id LEFT JOIN office_accounts a ON a.id=d.handler
        WHERE q.company=? AND (?='' OR q.id=?) ORDER BY d.updated DESC,d.rowid DESC""", (company,key,key))]
    logs = [dict(r) for r in db.execute("""SELECT r.*, q.code,
        (SELECT group_concat(a.name || CASE WHEN c.seen IS NULL THEN '（未读）' ELSE '（已读）' END,'、')
         FROM quote_cc c JOIN office_accounts a ON a.id=c.recipient WHERE c.run=r.id) recipients
        FROM quote_runs r JOIN quotes q ON q.id=r.quote_id WHERE q.company=? AND (?='' OR q.id=?)
        ORDER BY r.id DESC LIMIT 500""", (company,key,key))]
    return dict(items=items, logs=logs, destinations=SHEETS)
