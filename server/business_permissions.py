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


def check_conditions(module, spec):
    from organization import fields, one
    one(spec.get("mode"), ("all", "any"), "条件关系")
    filters = spec.get("conditions")
    need(isinstance(filters, list) and len(filters) <= 12, "最多组合 12 个数据条件。")
    for clause in filters:
        fields(clause, {"key", "op", "value"})
        key = one(clause.get("key"), module["filters"], "条件字段")
        one(clause.get("op"), ("eq", "ne"), "比较方式")
        one(clause.get("value"), module["filters"][key]["values"], "条件值")


def validate(state, catalog, module, spec, *, publish):
    from organization import text, fields, one, many
    fields(spec, {"name", "description", "until", "targets", "children", "actions", "scope", "ref",
                  "view", "edit", "export", "mode", "conditions", "fixedTemplate"})
    spec = dict(spec)
    if "fixedTemplate" in spec:
        kind = one(spec["fixedTemplate"], module.get("fixedTemplates", []), "内置权限组")
        fixed = module["templates"][kind]
        for field in ("actions", "view", "edit", "export", "conditions"):
            need(spec.get(field) == fixed.get(field, []), "内置权限组操作、字段和数据权限不可修改。")
        for field in ("scope", "description"):
            need(spec.get(field) == fixed[field], "内置权限组的说明和范围不可修改。")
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
    check_conditions(module, spec)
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


def settings(state, module):
    current = state.get("businessSettings", {}).get(module, {})
    keys = [k for k, g in state.get("businessGroups", {}).items() if g["module"] == module]
    order = [k for k in current.get("order", ()) if k in keys]
    return dict(merged=current.get("merged", True), order=order + [k for k in keys if k not in order],
                views=current.get("views", {}), tools=current.get("tools", {}),
                noSystemPrint=[k for k in current.get("noSystemPrint", ()) if k in keys])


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
        current = {}
        if live and (not live["until"] or live["until"] >= access.today()):
            current, _ = membership(state, live, profiles, links, module) if live is not spec else (ready, pending)
            if enabled:
                effective = [p for p, mark in current.items() if group["members"].get(p) == mark]
        result[key] = dict(module=group["module"], draft=group.get("draft"), published=live,
                           enabled=enabled, version=group.get("version", 0), effective=effective,
                           publishedReady=list(current), publishedAudience=digest(current) if current else "",
                           ready=list(ready), pending=pending, audience=digest(ready))
    return dict(groups=result, linked=list(links), modules=registry, scopes=SCOPES,
                settings={m: settings(state, m) for m in registry})


def check_style(data, columns, group):
    from organization import fields, many, one
    flags = {"titles", "mobileTitles", "unclassified", "emptyGroups", "byline"}
    dates = [k for k in columns if k in ("createdAt", "due", "submittedAt", "updated")]
    amounts = [k for k in columns if k in ("amountCents", "profitCents", "costCents")]
    enums = {
        "treeSource": ("fields", "parent"),
        "desktop": ("table", "board", "gallery", "gantt", "tree"),
        "cover": ("", "first", "source1", "source2", "source3", "source4"),
        "progress": ("", "progress") if "progress" in columns else ("",), "mobile": ("table", "card"),
        "size": ("mid", "small", "large"), "height": ("auto", "low", "mid", "high"),
        "mobileHeight": ("auto", "low", "mid", "high"), "span": ("1", "2", "3"),
        "scale": ("week", "day", "month", "quarter"), "start": ("", *dates), "end": ("", *dates),
        "label": ("", *columns), "summary": ("", *amounts), "metric": ("sum", "avg", "max", "min")
    }
    fields(data, flags | set(enums) | {"mobileFields", "levels", "expanded", "groupRules", "summaries"})
    out = {k: one(data.get(k, options[0]), options, "视图样式") for k, options in enums.items()}
    for k in flags:
        need(type(data.get(k, True)) is bool, "请核对视图选项。")
        out[k] = data.get(k, k not in ("emptyGroups", "byline"))
    out["mobileFields"] = many(data.get("mobileFields", []), columns, "移动端字段")
    # Keep legacy single-field views readable without changing previously published settings.
    for name, prop in (("groupRules", "order"), ("summaries", "metric")):
        if name not in data:
            continue
        rules = data[name]
        need(type(rules) is list and len(rules) <= len(columns), "请检查分组和汇总字段。")
        out[name] = []
        seen = set()
        for rule in rules:
            fields(rule, {"key", prop})
            key = one(rule.get("key"), columns, "分组或汇总字段")
            need(key not in seen, "不能重复选择同一个分组或汇总字段。")
            seen.add(key)
            options = ["asc", "desc", "default"] if prop == "order" else ["filled", "empty"]
            if prop == "metric" and (key in amounts or key == "progress"):
                options.extend(("sum", "avg", "min", "max"))
            value = one(rule.get(prop), options, "排序或汇总方式")
            out[name].append({"key": key, prop: value})
    out["levels"] = many(data.get("levels", []), columns, "层级字段")
    out["expanded"] = data.get("expanded", False)
    need(type(out["expanded"]) is bool and len(out["levels"]) <= 5, "请选择至多五个层级字段。")
    if out["treeSource"] == "parent":
        out["levels"] = []
    elif out["desktop"] == "tree":
        need(out["levels"], "请选择层级字段。")
    if out["desktop"] == "board":
        need(group, "看板需指定分组字段。")
    if out["desktop"] == "gantt":
        need(out["start"] and out["end"] and out["start"] != out["end"], "请选择不同的开始和结束日期字段。")
    return out


def configure(state, data, catalog, reason, database, module, definition):
    from organization import fields, ident, many, one, text
    groups = state.get("businessGroups", {})
    config = settings(state, module)
    keys = config["order"]
    mode, ids = data["mode"], [module]
    name = definition["name"]
    changes = {}
    if mode == "merge":
        title = "多个权限组生效规则"
        value = data.get("merged")
        need(type(value) is bool and value != config["merged"] and reason, "请核对新规则并填写原因。")
        label = {False: "分别查看", True: "提供全部有权限的数据"}
        changes[module] = [[title, label[config["merged"]], label[value]]]
        config["merged"] = value
    elif mode == "order":
        title = "调整权限组顺序"
        order = many(data.get("order"), keys, "权限组")
        need(set(order) == set(keys) and order != keys, "请核对完整的权限组顺序。")
        def describe(seq):
            return "、".join((groups[k].get("draft") or groups[k]["published"])["name"] for k in seq)
        changes[module] = [["权限组顺序", describe(keys), describe(order)]]
        config["order"] = order
    elif mode == "delete":
        title = "删除权限组"
        key = one(data.get("id"), keys, "权限组")
        need(reason, "请填写删除原因。")
        group = groups.pop(key)
        keys.remove(key)
        if key in config["noSystemPrint"]:
            config["noSystemPrint"].remove(key)
        name = (group.get("draft") or group["published"])["name"]
        for view in [*config["views"].values(), *config["tools"].values()]:
            if key in view["groups"]:
                view["groups"].remove(key)
        ids = [key]
        changes[key] = [["权限组", name, "已删除"]]
    elif mode == "bind":
        key = one(data.get("id"), keys, "权限组")
        kind = one(data.get("kind"), ("view", "print", "button"), "设置类别")
        title = {"view": "视图设置", "print": "打印模板设置", "button": "自定义按钮设置"}[kind]
        choices = config["views"] if kind == "view" else {
            k: t for k, t in config["tools"].items() if t["kind"] == kind}
        requested = many(data.get("selected"), choices, title)
        old = [k for k, t in choices.items() if key in t["groups"]]
        disabled = config["noSystemPrint"]
        original = key not in disabled
        use_system = data.get("systemPrint", original)
        need(type(use_system) is bool and (kind == "print" or original == use_system), "系统模板设置无效。")
        need(set(old) != set(requested) or original != use_system, "使用范围没有变化。")
        if original != use_system:
            if use_system:
                disabled.remove(key)
            else:
                disabled.append(key)
        for k, tool in choices.items():
            if k in requested and k not in old:
                tool["groups"].append(key)
            if k not in requested and k in old:
                tool["groups"].remove(key)
        name = (groups[key].get("draft") or groups[key]["published"])["name"]
        ids = [key]
        changes[key] = [[title, "、".join(choices[k]["name"] for k in old),
                         "、".join(choices[k]["name"] for k in requested)]]
        if original != use_system:
            changes[key].append(["系统打印模板", "启用" if original else "停用", "启用" if use_system else "停用"])
    elif mode in ("toolSave", "toolDelete"):
        tools = config["tools"]
        key = ident() if mode == "toolSave" and data.get("id") == "" else one(data.get("id"), tools, "配置")
        ids = [key]
        old = tools.get(key, {}).get("name", "")
        if mode == "toolDelete":
            kind, name = tools.pop(key)["kind"], old
        else:
            tool = data.get("tool")
            fields(tool, {"kind", "name", "groups", "fields", "action", "position", "tone", "mode", "conditions", "preset", "layout"})
            kind = one(tool.get("kind"), ("print", "button"), "功能")
            need(not old or tools[key]["kind"] == kind, "不能改变配置类别。")
            name = text(tool.get("name"), 50, True)
            need(all(k == key or v["name"] != name or v["kind"] != kind for k,v in tools.items()), "名称已存在。")
            action = one(tool.get("action", "edit"), ("edit", "create"), "执行动作") if kind == "button" else "print"
            available = [k for k,f in definition["fields"].items()
                         if kind == "print" or action in f.get("write", ()) and (action != "create" or f.get("copyable"))]
            selected = many(tool.get("fields"), available, "字段")
            need(selected, "请至少选择一个字段。")
            saved = dict(name=name, kind=kind, fields=selected, groups=many(tool.get("groups"), keys, "权限组"))
            if kind == "print" and "layout" in tool:
                layout = tool["layout"]
                fields(layout, {"paper", "orientation", "title", "footer", "hideEmpty"})
                need(type(layout.get("hideEmpty", False)) is bool, "请核对打印选项。")
                saved["layout"] = dict(paper=one(layout.get("paper", "A4"), ("A3", "A4", "A5"), "纸张"),
                                       orientation=one(layout.get("orientation", "portrait"), ("portrait", "landscape"), "打印方向"),
                                       title=text(layout.get("title", ""), 100), footer=text(layout.get("footer", ""), 200),
                                       hideEmpty=layout.get("hideEmpty", False))
            if kind == "button":
                position = one(tool.get("position", "detail"), ("detail", "list", "batch"), "显示位置")
                need(position != "batch" or action == "create", "多条数据只支持新增数据。")
                if action == "create":
                    need(set(definition["actions"]["create"]["writes"]) <= set(selected), "请选择新增数据所需的全部必填字段。")
                saved.update(position=position, action=action, mode=tool.get("mode", "all"),
                             conditions=tool.get("conditions", []),
                             tone=one(tool.get("tone", "normal"), ("primary", "normal", "danger"), "按钮样式"))
                check_conditions(definition, saved)
                preset = tool.get("preset", {})
                fields(preset, {k for k in selected if definition["fields"][k].get("preset")})
                saved["preset"] = {k: text(v, 200, True) for k, v in preset.items()}
                for f, value in saved["preset"].items():
                    if definition["fields"][f]["preset"] == "date":
                        try:
                            need(date.fromisoformat(value).isoformat() == value, "日期格式无效。")
                        except ValueError:
                            need(False, "日期格式无效。")
            tools[key] = saved
        title = ("删除" if mode == "toolDelete" else "保存") + ("打印模板" if kind == "print" else "自定义按钮")
        changes[key] = [[title, old or "—", tools.get(key, {}).get("name", "已删除")]]
    elif mode in ("enableAll", "disableAll"):
        enable = mode == "enableAll"
        title = "启用全部已发布权限组" if enable else "停用全部权限组"
        need(reason, "请填写批量操作原因。")
        ids = [k for k in keys if groups[k].get("enabled")] if not enable else [
            k for k in keys if groups[k].get("published") and not groups[k].get("enabled")
            and (not groups[k]["published"]["until"] or groups[k]["published"]["until"] >= access.today())]
        if enable:
            profiles, links = access.directory(state, catalog["teams"]), bindings(database, state)
            ready = {k: membership(state, groups[k]["published"], profiles, links, definition)[0] for k in ids}
            ids = [k for k in ids if ready[k]]
            need(data.get("audiences") == {k: digest(ready[k]) for k in ids},
                 "发布对象已变化，请刷新后核对各权限组名单。", 409)
        need(ids, "没有可操作的已发布权限组。")
        for key in ids:
            group = groups[key]
            if enable:
                validate(state, catalog, definition, group["published"], publish=True)
                group["version"] += 1
            group.update(enabled=enable, members=ready[key] if enable else {})
            changes[key] = [[group["published"]["name"], "停用" if enable else "启用", "启用" if enable else "停用"]]
    else:
        views = config["views"]
        key = ident() if mode == "viewSave" and data.get("id") == "" else one(data.get("id"), views, "视图")
        ids = [key]
        old = views.get(key, {}).get("name", "")
        if mode == "viewDelete":
            title, name = "删除视图", old
            del views[key]
        else:
            title = "保存视图"
            view = data.get("view")
            fields(view, {"name", "groups", "columns", "sort", "descending", "group", "filters", "style", "where", "logic", "sorts"})
            name = text(view.get("name"), 50, True)
            need(all(k == key or v["name"] != name for k, v in views.items()), "视图名称已存在。")
            available = [f for f, info in definition["fields"].items() if not info.get("detailOnly")]
            columns = many(view.get("columns"), available, "显示字段")
            need(columns, "至少选择一个显示字段。")
            linked = many(view.get("groups"), keys, "关联权限组")
            sort = one(view.get("sort", ""), ["", *columns], "排序字段")
            grouping = one(view.get("group", ""), ["", *columns], "分组字段")
            need(type(view.get("descending", False)) is bool, "排序方式无效。")
            filters = view.get("filters", {})
            fields(filters, set(columns))
            style = check_style(view.get("style", {}), columns, grouping)
            where, sorts = [], []
            clauses, order = view.get("where", []), view.get("sorts", [])
            need(type(clauses) is list and len(clauses) <= 32, "默认筛选最多 32 个条件。")
            need(type(order) is list and len(order) <= 10, "默认排序最多 10 个字段。")
            logic = one(view.get("logic", "all"), ("all", "any"), "筛选关系")
            for rule in clauses:
                fields(rule, {"key", "op", "value"})
                op = one(rule.get("op"), ("eq","ne","gt","ge","lt","le","has","lacks","starts","ends","empty","filled"), "筛选方式")
                val = "" if op in ("empty","filled") else text(rule.get("value"), 80, True)
                where.append(dict(key=one(rule.get("key"), columns, "筛选字段"), op=op, value=val))
            for rule in order:
                fields(rule, {"key", "order"})
                field = one(rule.get("key"), columns, "排序字段")
                need(field != sort and all(s["key"] != field for s in sorts), "同一字段不能重复排序。")
                sorts.append(dict(key=field, order=one(rule.get("order"), ("asc","desc"), "排序顺序")))
            views[key] = dict(name=name, groups=linked, columns=columns, sort=sort, group=grouping, style=style,
                              descending=view.get("descending", False), where=where, logic=logic, sorts=sorts,
                              filters={f: text(v, 80, True) for f, v in filters.items()})
        changes[key] = [["视图", old or "—", views.get(key, {}).get("name", "已删除")]]
    state.setdefault("businessSettings", {})[module] = config
    return dict(title=title, kind="businessGroup", ids=ids, target=name, changes=changes)


def change(state, data, catalog, reason, database):
    from organization import fields, ident, one
    fields(data, {"id", "module", "mode", "spec", "audience", "audiences", "merged", "order", "view",
                  "tool", "kind", "selected", "systemPrint"})
    registry = modules()
    module = one(data.get("module"), registry, "业务模块")
    config_modes = ("merge", "order", "delete", "enableAll", "disableAll", "viewSave", "viewDelete",
                    "toolSave", "toolDelete", "bind")
    mode = one(data.get("mode"), ("save", "publish", "disable", "discard", *config_modes), "权限组操作")
    if mode in config_modes:
        return configure(state, data, catalog, reason, database, module, registry[module])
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
        previous = group.get("draft") or old
        if previous:
            need(previous.get("fixedTemplate") == spec.get("fixedTemplate"), "请新建权限组选择其他模板。")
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
    return permitted and conditions_met(spec, facts)


def conditions_met(spec, facts):
    clauses = spec.get("conditions", [])
    def test(c):
        return c["key"] in facts and ((facts[c["key"]] == c["value"]) == (c["op"] == "eq"))
    return not clauses or (all if spec["mode"] == "all" else any)(map(test, clauses))


class Grants:
    def __init__(self, state, pid, policy, module):
        self.policy = policy
        self.schema = modules()[module]
        self.groups = {}
        self.roles = {}
        self.config = settings(state, module)
        stamp = state.get("authorizations", {}).get(pid, {}).get("stamp")
        if not stamp or not policy.roles:
            return
        mark = digest([policy.subject, stamp])
        for key in self.config["order"]:
            group = state["businessGroups"][key]
            if (group["module"] != module or not group.get("enabled")
                    or group["members"].get(pid) != mark):
                continue
            spec = group["published"]
            if (not spec["until"] or spec["until"] >= access.today()) and selected(state, pid, spec):
                self.groups[key] = spec
                self.roles[key] = {rid for rid in policy.roles if selected(state, pid, spec, rid)}

    def choose(self, key):
        """Apply the selection before resolving any action, including files and writes."""
        need(self.groups, "没有可用的权限组。", 403)
        choices = {k: s["name"] for k, s in self.groups.items()}
        if self.config["merged"] and len(choices) > 1:
            choices = {"all": "全部有权限的数据", **choices}
        selected_key = key or next(iter(choices))
        need(selected_key in choices, "权限组已变更，请重新选择。", 403)
        if selected_key != "all":
            self.groups = {selected_key: self.groups[selected_key]}
        return dict(groups=choices, group=selected_key)

    def views(self, visible):
        # A view cannot grant access. Never use a hidden value for filtering or sorting.
        result = {}
        for key, view in self.config["views"].items():
            if not set(view["groups"]).intersection(self.groups):
                continue
            columns = [k for k in view["columns"] if k in visible]
            if columns and set(view["filters"]) <= set(columns):
                style = dict(view.get("style", {}))
                required = [style.get(k) for k in ("start", "end", "label", "summary", "progress") if style.get(k)]
                required.extend(c["key"] for c in view.get("where", ()))
                for rule_type in ("groupRules", "summaries"):
                    if rule_type in style:
                        style[rule_type] = [r for r in style[rule_type] if r["key"] in columns]
                if style.get("desktop") == "tree" and style.get("treeSource") != "parent":
                    required.extend(style.get("levels", []))
                if style.get("desktop") == "board":
                    required.append(view["group"])
                if not set(required) <= set(columns):
                    continue
                style["mobileFields"] = [k for k in style.get("mobileFields", []) if k in columns]
                result[key] = dict(name=view["name"], columns=columns, style=style, descending=view["descending"],
                                   where=view.get("where", []), logic=view.get("logic", "all"),
                                   sorts=[s for s in view.get("sorts", []) if s["key"] in columns],
                                   sort=view["sort"] if view["sort"] in columns else "",
                                   group=view["group"] if view["group"] in columns else "", filters=view["filters"])
        return result

    def system_print(self, rights):
        """Only include data from the very groups that permit the system template."""
        grant = rights.get("print")
        fields = set()
        if grant:
            for key, allowed in grant["byGroup"].items():
                if key not in self.config["noSystemPrint"]:
                    fields.update(allowed & grant["fields"])
        return fields

    def tools(self, rights, facts=None, create=None):
        result = {}
        for key, tool in self.config["tools"].items():
            action = tool.get("action", "edit") if tool["kind"] == "button" else "print"
            right = create if action == "create" else rights.get(action)
            if not right or not conditions_met(tool, facts or {}):
                continue
            permitted = set()
            for group in tool["groups"]:
                fields = set(right["byGroup"].get(group, ()))
                view = rights.get("view", {}).get("byGroup", {}).get(group, ())
                if action == "create":
                    fields.intersection_update(view)
                if any(c["key"] in self.schema["fields"] and c["key"] not in view
                       for c in tool.get("conditions", ())):
                    continue
                permitted.update(fields)
            selected = [k for k in tool["fields"] if k in permitted and k in right["fields"]]
            if not selected or (action == "create" and not set(self.schema["actions"]["create"]["writes"]) <= set(selected)):
                continue
            item = dict(name=tool["name"], kind=tool["kind"], fields=selected)
            if action == "print" and tool.get("layout"):
                item["layout"] = tool["layout"]
            if action != "print":
                item.update(action=action, position=tool.get("position", "detail"), tone=tool.get("tone", "normal"),
                            preset={f: v for f, v in tool.get("preset", {}).items() if f in selected})
            result[key] = item
        return result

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
                        grant = rights.setdefault(action, dict(fields=set(), groups=set(), byGroup={}))
                        grant["fields"].update(allowed)
                        grant["groups"].add(key)
                        grant["byGroup"].setdefault(key, set()).update(allowed)
        return rights
