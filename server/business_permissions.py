"""Business grants live in the revisioned organisation workspace.

A published group is a ceiling on an existing role, scoped to reviewed recipients.
Only a complete (member, group, role, record, action, field) grant is effective.
"""
from contextlib import closing
from datetime import date
from pathlib import Path
import sqlite3

import staff_access as access
import staff_business
import staff_matching
from staff_directory import digest
from workspace_common import need


# Modules own their fields, allowed filters, role actions and record adapters.
def adapters():
    import quote_members
    return {"quotes": quote_members}


def modules():
    return {key: adapter.DEFINITION for key, adapter in adapters().items()}


def verify(database, company, state, catalog, data):
    from organization import fields, one
    fields(data, {"id", "module", "record"})
    registry = adapters()
    module = one(data.get("module"), registry, "业务模块")
    adapter = registry[module]
    definition = adapter.DEFINITION
    pid = one(data.get("id"), state["people"], "成员")
    record = one(data.get("record"), {r["id"] for r in catalog["sources"][definition["source"]]}, definition["name"])
    return adapter.verify(database, company, state, pid, record)


SCOPES = {"author": "本人提交", "owner": "本人负责", "assigned": "本人获派", "crew": "本班组",
          "department": "本部门", "team": "本办理组", "unit": "指定部门", "project": "指定项目",
          "company": "全公司"}
TARGETS = ("people", "units", "jobs", "roles", "teams")


def selected(state, pid, spec, role=None):
    from organization import team_of
    person = state["people"][pid]
    targets = spec["targets"]
    units = (staff_matching.ancestry(state, person["department"]) if spec["children"]
             else [person["department"]])
    return (pid in targets["people"] or team_of(state, person) in targets["teams"]
            or bool(set(targets["roles"]).intersection([role] if role else person["roles"]))
            or bool(set(targets["jobs"]).intersection([person["job"], *person["extra"]]))
            or bool(set(targets["units"]).intersection(units)))


def validate(state, catalog, module, spec, *, publish):
    from organization import text, fields, one, many
    fields(spec, {"name", "description", "until", "targets", "children", "actions", "scope", "ref",
                  "view", "edit", "export", "mode", "conditions"})
    spec = dict(spec)
    spec["name"] = text(spec.get("name"), 50, True)
    spec["description"] = text(spec.get("description"), 180)
    spec["until"] = text(spec.get("until"), 10)
    if spec["until"]:
        try:
            need(date.fromisoformat(spec["until"]).isoformat() == spec["until"], "截止日期无效。")
        except ValueError:
            need(False, "截止日期无效。")
        need(not publish or spec["until"] >= access.today(), "权限组已过期，请更新有效期。")
    targets = spec.get("targets")
    fields(targets, set(TARGETS))
    for key in TARGETS:
        choices = catalog["teams"] if key == "teams" else state[key]
        ids = many(targets.get(key), choices, "发布对象")
        if publish and key not in ("people", "teams"):
            need(all(state[key][k]["active"] for k in ids), "发布对象包含已停用的部门、岗位或角色。")
    need(type(spec.get("children")) is bool, "请选择是否包含下级部门。")
    actions = many(spec.get("actions"), module["actions"], "操作")
    for key in ("view", "edit", "export"):
        many(spec.get(key), module["fields"], "字段")
    scope = one(spec.get("scope"), [*SCOPES, ""], "数据范围")
    ref = spec["ref"] = text(spec.get("ref"), 100)
    if scope == "unit" and (publish or ref):
        one(ref, state["units"], "指定部门")
        need(state["units"][ref]["active"], "指定部门已停用。")
    elif scope == "project" and (publish or ref):
        one(ref, {s["id"] for s in catalog["sources"][module["source"]]}, "指定项目")
    else:
        need(not ref, "请检查数据范围。")
    one(spec.get("mode"), ("all", "any"), "条件关系")
    filters = spec.get("conditions")
    need(isinstance(filters, list) and len(filters) <= 12, "最多组合 12 个数据条件。")
    for clause in filters:
        fields(clause, {"key", "op", "value"})
        key = one(clause.get("key"), module["filters"], "条件字段")
        one(clause.get("op"), ("eq", "ne"), "比较方式")
        one(clause.get("value"), module["filters"][key]["values"], "条件值")
    if publish:
        need(any(targets.values()), "请先选择发布对象。")
        need(scope, "请明确数据范围，空白不会授权全部数据。")
        need("view" in actions and spec["view"], "请授权查看并选择可见字段。")
        need(set(spec["edit"] + spec["export"]) <= set(spec["view"]), "隐藏字段不能编辑或导出。")
        need(all(set(module["fields"][f].get("write", [])).intersection(actions) for f in spec["edit"]),
             "可编辑字段缺少对应操作，或包含系统只读字段。")
        need(all(module["fields"][f].get("export", True) for f in spec["export"]), "该字段不能导出。")
        need(bool(spec["export"]) == ("export" in actions), "导出操作和导出字段必须同时授权。")
        for key in actions:
            rule = module["actions"][key]
            need(set(rule.get("reads", [])) <= set(spec["view"]), "请补齐「" + rule["name"] + "」所需的可见字段。")
            need(set(rule.get("writes", [])) <= set(spec["edit"]), "请补齐「" + rule["name"] + "」所需的可编辑字段。")
            if rule.get("some"):
                need(any(key in module["fields"][f].get("write", []) for f in spec["edit"]),
                     "「" + rule["name"] + "」未配置可编辑字段。")
    return spec


def bindings(database, state):
    with closing(sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        return {pid: account for account, pid in staff_business.verified_links(db, state)[0].items()}


def membership(state, spec, profiles, links, module):
    ready, pending = {}, {}
    for pid in state["people"]:
        if not selected(state, pid, spec):
            continue
        p = profiles[pid]
        if not p["approved"] or pid not in links:
            pending[pid] = p["status"] if not p["approved"] else "账号待核实"
        elif not any(rid not in p["expired"] and selected(state, pid, spec, rid)
                     and module["name"] in state["roles"][rid]["rights"]
                     for rid in state["people"][pid]["roles"]):
            pending[pid] = "无有效的业务角色"
        else:
            ready[pid] = digest([links[pid], p["stamp"]])
    return ready, pending


def overview(state, profiles, database):
    links = bindings(database, state)
    registry = modules()
    result = {}
    for key, group in state.get("businessGroups", {}).items():
        spec = group.get("draft") or group["published"]
        module = registry[group["module"]]
        ready, pending = membership(state, spec, profiles, links, module)
        live = group.get("published")
        enabled = group.get("enabled", False)
        effective = []
        if enabled and (not live["until"] or live["until"] >= access.today()):
            current, _ = membership(state, live, profiles, links, module) if live is not spec else (ready, pending)
            effective = [p for p, mark in current.items() if group["members"].get(p) == mark]
        result[key] = dict(module=group["module"], draft=group.get("draft"), published=live,
                           enabled=enabled, version=group.get("version", 0), effective=effective,
                           ready=list(ready), pending=pending, audience=digest(ready))
    return dict(groups=result, linked=list(links), modules=registry, scopes=SCOPES)


def change(state, data, catalog, reason, database):
    from organization import fields, ident, one
    fields(data, {"id", "module", "mode", "spec", "audience"})
    registry = modules()
    module = one(data.get("module"), registry, "业务模块")
    mode = one(data.get("mode"), ("save", "publish", "disable", "discard"), "权限组操作")
    groups = state.setdefault("businessGroups", {})
    if mode == "save" and data.get("id") == "":
        key = ident()
        groups[key] = {"module": module}
    else:
        key = one(data.get("id"), groups, "权限组")
    group = groups[key]
    need(group["module"] == module, "权限组与业务不匹配。")
    old = group.get("published")
    if mode == "save":
        spec = validate(state, catalog, registry[module], data.get("spec"), publish=False)
        group["draft"] = spec
        title = "保存权限组草稿"
    elif mode == "discard":
        need(old and group.get("draft"), "没有可丢弃的修订。")
        del group["draft"]
        title = "放弃权限组修订"
    elif mode == "disable":
        need(reason and group.get("enabled"), "请填写停用原因，并核对发布状态。")
        group.update(enabled=False, members={})
        title = "停用权限组"
    else:
        need(reason, "请填写发布依据。")
        spec = validate(state, catalog, registry[module], group.get("draft") or old, publish=True)
        profiles = access.directory(state, catalog["teams"])
        ready, pending = membership(state, spec, profiles, bindings(database, state), registry[module])
        need(ready or pending, "当前发布对象未匹配到员工。")
        need(data.get("audience") == digest(ready), "成员范围已变化，请刷新并重新核对。", 409)
        group.update(published=spec, enabled=True, version=group.get("version", 0)+1, members=ready)
        group.pop("draft", None)
        title = "发布业务权限"
    active = group.get("draft") or group["published"]
    changes = [[registry[module]["name"], (old or {}).get("name", "—"), active["name"]]]
    if mode == "publish":
        changes.append(["发布版本", str(group["version"]-1), str(group["version"])])
        changes.append(["已核实 / 待核实", "", f"{len(ready)} / {len(pending)}"])
        for part, label in (("actions", "操作"), ("view", "可见"), ("edit", "编辑"), ("export", "导出")):
            source = registry[module]["actions" if part == "actions" else "fields"]
            changes.append([label, "、".join(source[k]["name"] for k in (old or {}).get(part, []) if k in source),
                            "、".join(source[k]["name"] for k in active[part])])
        changes.append(["数据范围", SCOPES.get((old or {}).get("scope"), ""), SCOPES[active["scope"]]])
    return dict(title=title, kind="businessGroup", ids=[key], target=active["name"], changes={key: changes})


def invalidate(state):
    # A subsequent re-confirmation must not implicitly re-publish a revoked grant.
    for group in state.get("businessGroups", {}).values():
        for pid in list(group.get("members", {})):
            if not state.get("authorizations", {}).get(pid, {}).get("stamp"):
                del group["members"][pid]


def applies(spec, policy, resource, facts):
    if resource.company != policy.company:
        return False
    scope = spec["scope"]
    permitted = {
        "author": resource.author == policy.subject, "owner": resource.owner == policy.subject,
        "assigned": policy.subject in resource.assigned, "crew": bool(policy.crew and resource.crew == policy.crew),
        "team": bool(policy.team and resource.team == policy.team),
        "department": bool(policy.department and resource.department == policy.department),
        "unit": bool(resource.department and resource.department == spec["ref"]),
        "project": bool(resource.project and resource.project == spec["ref"]), "company": True,
    }.get(scope, False)
    clauses = spec["conditions"]
    def test(c):
        return c["key"] in facts and ((facts[c["key"]] == c["value"]) == (c["op"] == "eq"))
    return permitted and (not clauses or (all if spec["mode"] == "all" else any)(map(test, clauses)))


class Grants:
    def __init__(self, state, pid, policy, module):
        self.policy = policy
        self.schema = modules()[module]
        self.groups = {}
        self.roles = {}
        stamp = state.get("authorizations", {}).get(pid, {}).get("stamp")
        if not stamp or not policy.roles:
            return
        mark = digest([policy.subject, stamp])
        for key, group in state.get("businessGroups", {}).items():
            if (group["module"] != module or not group.get("enabled")
                    or group["members"].get(pid) != mark):
                continue
            spec = group["published"]
            if (not spec["until"] or spec["until"] >= access.today()) and selected(state, pid, spec):
                self.groups[key] = spec
                self.roles[key] = {rid for rid in policy.roles if selected(state, pid, spec, rid)}

    def resolve(self, resource, facts):
        """Return only fields permitted by the same group AND role for each operation."""
        rights = {}
        menu = self.schema["name"]
        for key, spec in self.groups.items():
            if not applies(spec, self.policy, resource, facts):
                continue
            for action in spec["actions"]:
                rule = self.schema["actions"].get(action)
                if not rule:
                    continue
                for rid, role in self.policy.grants(menu, rule["role"], resource).items():
                    if rid not in self.roles[key]:
                        continue
                    allowed = {f for f in spec["view"] if f in self.schema["fields"] and
                               (not self.schema["fields"][f].get("sensitive") or
                                self.schema["fields"][f]["sensitive"] in role["sensitive"])}
                    if not set(rule.get("reads", [])) <= allowed:
                        continue
                    if action == "export":
                        allowed &= set(spec["export"])
                    elif rule.get("writes") or rule.get("some"):
                        allowed &= {f for f in spec["edit"] if action in self.schema["fields"][f].get("write", [])}
                        if not set(rule.get("writes", [])) <= allowed:
                            continue
                    if allowed:
                        grant = rights.setdefault(action, dict(fields=set(), groups=set()))
                        grant["fields"].update(allowed)
                        grant["groups"].add(key)
        return rights
