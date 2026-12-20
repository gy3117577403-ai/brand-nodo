"""Local staff management. The signed-off import remains a read-only baseline.
Only admin-entered revisions are stored in the separate personnel workspace.
"""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import os
import re
import sqlite3
import uuid

from workspace_common import encoded, need, string
import staff_directory as directory
import staff_planning as planning
import staff_identity as identity
import staff_access as access
import staff_matching as matching
import staff_accounts as preparation
import business_permissions
import portraits


def ident():
    return uuid.uuid4().hex


def text(value, size=60, required=False):
    s = string(value, size)
    need(not required or s, "请填写必填信息。")
    need(not any(ord(c) < 32 for c in s), "请去掉换行或特殊字符。")
    return s


def one(value, options, label):
    need(isinstance(value, str) and value in options, f"请选择有效的{label}。")
    return value


def many(values, options, label):
    need(type(values) is list and len(values) <= len(options), f"{label}列表无效。")
    for value in values:
        one(value, options, label)
    need(len(set(values)) == len(values), f"{label}不能重复。")
    return values


def fields(data, allowed):
    need(isinstance(data, dict) and not set(data).difference(allowed), "包含不可编辑的内容。")


def initial(base, key):
    def ref(kind, source):
        return directory.digest([key, kind, source])[:32]

    def unit_id(code):
        return ref("unit", code) if code is not None else ""

    units = {unit_id(u["code"]): dict(name=u["name"], parent=unit_id(u["parent"]), kind=u["kind"],
                                     team="", active=True) for u in base["units"]}
    jobs, people = {}, {}
    for p in base["people"]:
        job = ref("job", p["title"]) if p["title"] else ""
        if job:
            jobs[job] = dict(name=p["title"], active=True)
        people[ref("person", p["source"])] = dict(
            name=p["name"], department=unit_id(p["department"]), job=job, extra=[], manager="",
            status="在职" if p["active"] else "停用", review=p["review"], number=p["employee_no"] or "",
            contact="", team="", roles=[])
    return dict(units=units, jobs=jobs, people=people, roles=planning.templates(), plans={})


KINDS = {"department": "部门", "workshop": "车间", "team": "班组", "project": "项目组", "company": "公司"}
STATUS = ("在职", "停用", "离职")
LABELS = dict(name="名称", department="所属部门", number="正式工号", contact="联系方式", status="在职状态",
              job="主岗位", extra="兼任岗位", manager="直属主管", review="复核状态", team="办理组",
              roles="业务角色", parent="上级部门", kind="组织类型", active="启用状态", rights="菜单与操作",
              scope="数据范围", scopes="菜单范围", sensitive="敏感字段", desk="工作台", head="已核实无直属主管")
LINKS = dict(department="units", parent="units", manager="people", job="jobs", extra="jobs", roles="roles")
BATCH = {"department", "job", "status", "review", "team", "roles", "manager"}
PERSON = BATCH | {"name", "number", "contact", "extra", "head"}


def explain(state, key, value):
    if key in LINKS:
        items = value if isinstance(value, list) else [value]
        return "、".join(state[LINKS[key]][x]["name"] for x in items if x) or "未设置"
    if key == "active":
        return "启用" if value else "停用"
    if key == "head":
        return "是" if value else "否"
    if key == "scopes":
        return "、".join(f"{menu} · {scope}" for menu, scope in value.items()) or "继承角色"
    if key == "rights":
        return "，".join(m + "（" + "、".join(ops) + "）" for m, ops in value.items()) or "未配置"
    if key == "kind":
        return KINDS[value]
    if isinstance(value, list):
        return "、".join(value) or "未设置"
    return value or "未设置"


def differences(state, before, after):
    return [[LABELS[key], explain(state, key, before[key]), explain(state, key, value)]
            for key, value in after.items() if key in before and before[key] != value]


def check_chain(items, start, link, message):
    path = set()
    while start:
        need(start in items and start not in path, message)
        path.add(start)
        start = items[start][link]


def team_of(state, person):
    node = person["department"]
    if person["team"]:
        return person["team"]
    while node:
        unit = state["units"][node]
        if unit["team"]:
            return unit["team"]
        node = unit["parent"]
    return ""


def check_all(state):
    units, jobs, people, roles = [state[s] for s in ("units", "jobs", "people", "roles")]
    pairs = set()
    for uid, u in units.items():
        check_chain(units, uid, "parent", "上级部门不能是自己或下级部门。")
        if u["parent"] and u["active"]:
            need(units[u["parent"]]["active"], "请先处理下级部门或启用上级部门。")
        pair = u["parent"], u["name"].casefold()
        need(pair not in pairs, "同一层级已有这个部门名称。")
        pairs.add(pair)
    for catalog in (jobs, roles):
        names = [v["name"].casefold() for v in catalog.values()]
        need(len(set(names)) == len(names), "名称已存在，请核对后再保存。")
    numbers = set()
    for pid, p in people.items():
        check_chain(people, pid, "manager", "直属主管关系存在循环，请重新选择。")
        if p["number"]:
            code = identity.normalize(p["number"])
            need(code not in numbers, "正式工号已使用，不能重复。")
            numbers.add(code)
        need(not p["job"] or p["job"] not in p["extra"], "主岗位不能同时作为兼任岗位。")
        need(p["review"] != "已复核" or p["job"], "请先补齐所选员工的主岗位，再确认复核。")
        if p["status"] != "在职":
            continue
        need(units[p["department"]]["active"], "部门仍有在职员工，或所选部门已停用。")
        need(all(jobs[j]["active"] for j in [p["job"], *p["extra"]] if j), "岗位已停用或仍有在职员工任职。")
        need(all(roles[r]["active"] for r in p["roles"]), "角色已停用或仍有在职员工使用。")
        if p["manager"]:
            need(people[p["manager"]]["status"] == "在职", "请先调整下属的直属主管，或选择在职主管。")
    identity.check(state)


def update_people(state, payload, teams, reason=""):
    fields(payload, {"ids", "patch", "create"})
    people, patch = state["people"], payload["patch"]
    ids = many(payload["ids"], people, "员工")
    creating = payload.get("create") is True
    need(bool(ids) != creating, "请选择需要修改的员工。")
    fields(patch, BATCH if len(ids) > 1 else PERSON)
    if creating:
        pid = ident()
        people[pid] = dict(name="", department="", job="", extra=[], manager="", status="在职",
                           review="待复核", number="", contact="", team="", roles=[])
        ids = [pid]
    changed = {}
    for pid in ids:
        prev = {"head": False, **people[pid]}
        p = {**prev, **patch}
        need(type(p["head"]) is bool, "请确认直属主管。")
        if p["manager"]:
            need(not patch.get("head"), "已有直属主管，不能同时选择无直属主管。")
            p["head"] = False
        if p["head"] and not prev["head"]:
            need(reason, "核实为无直属主管时，请填写依据。")
        p["name"] = text(p["name"], 60, True)
        p["contact"] = text(p["contact"], 100)
        p["number"] = text(p["number"], 32)
        need(not p["number"] or re.fullmatch(r"[\w.-]+", p["number"]), "正式工号不能包含空格或特殊符号。")
        one(p["department"], state["units"], "所属部门")
        one(p["status"], STATUS, "在职状态")
        one(p["review"], ("待复核", "暂无复核记录", "已复核"), "复核状态")
        one(p["team"], ["", *teams], "办理组")
        one(p["job"], ["", *state["jobs"]], "主岗位")
        one(p["manager"], ["", *people], "直属主管")
        many(p["extra"], state["jobs"], "兼任岗位")
        many(p["roles"], state["roles"], "业务角色")
        if p["review"] == "暂无复核记录":
            need(prev["review"] == p["review"], "不能清除已有复核记录。")
        elif prev["review"] == "暂无复核记录":
            need(len(ids) == 1 and reason, "缺少复核记录的档案请单独核实，并在备注中填写复核依据。")
        if (prev["review"] == "已复核" and p["review"] == "已复核"
                and any(p[k] != prev[k] for k in ("name", "department", "job", "extra", "status"))):
            p["review"] = "待复核"
        delta = differences(state, prev, p)
        if delta:
            changed[pid] = delta
            people[pid] = p
    need(changed, "没有发生变更。")
    title = "新增员工" if creating else ("批量复核" if set(patch) == {"review"} else "批量修改") if len(ids) > 1 else "更新员工"
    return dict(title=title, target="、".join(people[i]["name"] for i in changed), changes=changed,
                ids=list(changed), kind="person")


def update_catalog(state, action, payload, teams):
    catalog = state[{"unit": "units", "job": "jobs", "role": "roles"}[action]]
    key = payload["id"]
    one(key, ["", *catalog], "记录")
    prev = catalog.get(key)
    item = dict(name=text(payload["name"], 60, True), active=payload["active"])
    need(type(item["active"]) is bool, "请选择启用状态。")
    if action == "unit":
        fields(payload, {"id", "name", "active", "parent", "kind", "team"})
        root = prev and prev["kind"] == "company"
        if root:
            need(payload["kind"] == "company" and not payload["parent"] and item["active"]
                 and item["name"] == prev["name"], "公司根节点只支持配置办理组。")
        else:
            one(payload["parent"], state["units"], "上级部门")
            one(payload["kind"], set(KINDS) - {"company"}, "组织类型")
        item.update(parent=payload["parent"], kind=payload["kind"], team=one(payload["team"], ["", *teams], "办理组"))
    elif action == "job":
        fields(payload, {"id", "name", "active"})
    else:
        fields(payload, {"id", "name", "active", "scope", "scopes", "sensitive", "rights", "desk"})
        item.update(planning.validate_role(payload))
    need(prev != item, "没有发生变更。")
    key = key or ident()
    delta = differences(state, prev, item) if prev else []
    if action == "role" and prev and ("scopes" in prev) != ("scopes" in item):
        delta.append(["菜单范围", explain(state, "scopes", prev.get("scopes", {})),
                      explain(state, "scopes", item.get("scopes", {}))])
    catalog[key] = item
    title = ("修改" if prev else "新增") + {"unit": "部门", "job": "岗位", "role": "角色"}[action]
    return dict(title=title, ids=[key], target=item["name"], changes={key: delta}, kind=action)


def store_path(database):
    return directory.store_path(database).with_suffix(".management.sqlite3")


def views(state):
    keys = list(state["units"])
    units = [{**u, "id": uid, "parent": keys.index(u["parent"]) if u["parent"] else None}
             for uid, u in state["units"].items()]
    people = []
    for pid, p in state["people"].items():
        people.append(dict(**{**p, "department": keys.index(p["department"]), "number": p["number"] or None},
                           id=pid, title=state["jobs"].get(p["job"], {}).get("name", ""),
                           active=p["status"] == "在职", group=team_of(state, p)))
    return dict(units=units, people=people)


def apply(state, command, catalog, taken, database=None):
    action, data = command.get("action"), command.get("data")
    need(type(data) is dict, "请提供有效的编辑内容。")
    if action == "accountDraft":
        return preparation.change(state, data, command.get("reason"), catalog, taken)
    if action == "businessGroup":
        return business_permissions.change(state, data, catalog, command.get("reason"), database)
    if action == "accountEdit":
        fields(data, {"ids", "patch", "create", "portrait"})
        fields(data.get("patch"), PERSON - {"roles"})
        person_data = {k: v for k, v in data.items() if k != "portrait"}
        if "portrait" in data:
            ids = many(data.get("ids"), state["people"], "员工")
            creating = data.get("create") is True
            need((creating and not ids) or (not creating and len(ids) == 1), "请单独编辑一人的头像。")
            event = (update_people(state, person_data, catalog["teams"], command.get("reason"))
                     if creating or data["patch"] else None)
            event = portraits.edit(state, event["ids"][0] if creating else ids[0], data["portrait"], event)
        else:
            event = update_people(state, person_data, catalog["teams"], command.get("reason"))
    elif action == "assignRoles":
        fields(data, {"ids", "roles", "limits"})
        need(bool(data.get("ids")) and isinstance(data.get("roles"), list), "请提供员工与角色列表。")
        event = access.assign(state, data, catalog, command.get("reason"))
    elif action == "person":
        event = update_people(state, data, catalog["teams"], command.get("reason"))
    elif action == "identity":
        event = identity.change(state, data, command.get("reason"))
    elif action == "rule":
        event = matching.set_rule(state, data, command.get("reason"))
    elif action == "adopt":
        event = matching.adopt(state, data, command.get("reason"), access.directory(state, catalog["teams"]))
    elif action == "authorize":
        event = access.change(state, data, command.get("reason"), catalog["teams"])
    elif action in ("unit", "job", "role"):
        event = update_catalog(state, action, data, catalog["teams"])
    elif action in ("plan", "move"):
        event = planning.change(state, action, data, catalog, command.get("reason"))
    else:
        need(False, "该操作未开放。", 403)
    for pid, limits in state.get("roleLimits", {}).items():
        for rid in list(limits):
            if rid not in state["people"][pid]["roles"]:
                del limits[rid]
    check_all(state)
    access.invalidate(state, catalog["teams"], event)
    business_permissions.invalidate(state)
    preparation.invalidate(state, catalog, taken, event)
    return event


SCHEMA = """
CREATE TABLE IF NOT EXISTS workspace(
    id INTEGER PRIMARY KEY CHECK(id=1), base TEXT NOT NULL,
    revision INTEGER NOT NULL, current TEXT NOT NULL, previous TEXT, stamp TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history(revision INTEGER PRIMARY KEY, entry TEXT NOT NULL);
"""


def session(database, base, company, actor, command=None, *, summary=False):
    """Serialise changes against a revision checked inside the write transaction."""
    path = store_path(database)
    key = directory.workspace_key(database)
    mark = directory.digest([key, base])
    inspect = command is not None and command.get("action") in ("verify", "accountCheck", "accountPreview", "portraitRead", "businessCheck", "groupCheck")
    changing = command is not None and not inspect
    if command is not None:
        fields(command, {"revision", "action", "reason", "data"})
        need(type(command.get("revision")) is int, "缺少当前版本，请刷新。", 409)
    catalog = planning.catalog(database, company) if not summary else {}
    def inspection(state):
        if command["action"] == "groupCheck":
            return business_permissions.verify(database, company, state, catalog, command.get("data"))
        return preparation.inspect(state, catalog, company, command, taken)
    if inspect and command["action"] == "businessCheck":
        catalog["_database"] = database
    taken = preparation.reserved(database) if not summary and (not inspect or command["action"] != "verify") else set()
    if not changing and not path.exists():
        state = initial(base, key)
        if inspect:
            need(command["revision"] == 0, "请刷新后重新核验。", 409)
            return inspection(state)
        return result(state, base, catalog, 0, [], False, summary, taken, database)
    uri = path.resolve().as_uri() + ("?mode=rwc" if changing else "?mode=ro")
    with closing(sqlite3.connect(uri, uri=True, timeout=6)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        if changing:
            if os.name != "nt":
                path.chmod(0o600)
            db.executescript(SCHEMA)
        db.execute("BEGIN IMMEDIATE" if changing else "BEGIN")
        row = db.execute("SELECT base, revision, current, previous, stamp FROM workspace WHERE id=1").fetchone()
        if row:
            root, revision, content, previous, stamp = row
            need(root == mark and stamp == directory.digest([mark, revision, content, previous]),
                 "组织变更与当前人员库不一致，已停止读取。", 409)
            state = json.loads(content)
        else:
            state, revision, previous = initial(base, key), 0, None
            content = encoded(state)
        if inspect:
            need(command["revision"] == revision, "权限已变更，请刷新后重新核验。", 409)
            return inspection(state)
        history = [] if summary else [json.loads(r[0]) for r in db.execute(
            "SELECT entry FROM history ORDER BY revision DESC")]
        if changing:
            need(revision == command["revision"], "其他页面已保存新版本。请核对最新资料后再提交。", 409)
            reason = text(command.get("reason"), 250)
            command = {**command, "reason": reason}
            if command["action"] == "undo":
                need(previous is not None and history, "当前没有可撤销的修改。")
                need(command.get("data") == {}, "撤销参数无效。")
                original = history[0]
                state = json.loads(previous)
                check_all(state)
                previous = None
                entry = dict(kind=original["kind"], title="撤销" + original["title"], ids=original["ids"],
                             target=original["target"], changes={})
            else:
                entry = apply(state, command, catalog, taken, database)
                previous = content
            revision += 1
            entry.update(revision=revision, actor=actor, reason=reason,
                         at=datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"))
            content = encoded(state)
            stamp = directory.digest([mark, revision, content, previous])
            db.execute("INSERT OR REPLACE INTO workspace VALUES(1,?,?,?,?,?)",
                       (mark, revision, content, previous, stamp))
            db.execute("INSERT INTO history VALUES(?,?)", (revision, encoded(entry)))
            history.insert(0, entry)
        response = result(state, base, catalog, revision, history, previous is not None, summary, taken, database)
        db.commit()
        return response


def result(state, base, catalog, revision, history, can_undo, summary, taken, database):
    response = views(state)
    response["asOf"] = base["asOf"]
    if summary:
        response["people"] = [{k: p[k] for k in ("name", "department", "title", "number", "active", "review")}
                              for p in response["people"]]
        response["units"] = [{k: u[k] for k in ("name", "parent", "kind")} for u in response["units"]]
    else:
        for plan in state["plans"].values():
            plan["issues"] = planning.issues(state, plan, catalog)
        response["roleLimits"] = state.get("roleLimits", {})
        response["today"] = access.today()
        response["thumbnails"] = {pid: v["thumb"] for pid, v in state.get("portraits", {}).items()}
        response.update(revision=revision, history=history, canUndo=can_undo, roles=state["roles"],
                        jobs=state["jobs"], plans=state["plans"], catalog=catalog, kinds=KINDS)
        response.update(profiles=access.directory(state, catalog["teams"]), cases=access.CASES,
                        rules=state.get("rules", {}), proposals=matching.candidates(state))
        response["entries"] = {rid: preparation.entry_for(role) for rid, role in response["proposals"].items()}
        response["accountChecks"] = preparation.summaries(state, response["profiles"], taken)
        response["business"] = business_permissions.overview(state, response["profiles"], database)
        response["personalAccounts"] = {}  # No provisioned principals in the preparation phase.
    return response
