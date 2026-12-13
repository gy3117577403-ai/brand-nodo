"""Local account preparation only. No account, session or business data writes."""
from contextlib import closing
from pathlib import Path
import sqlite3

import accounts
import staff_access as access
import staff_identity as identity
import staff_matching as matching
from staff_directory import digest
from workspace_common import need


def reserved(database):
    # Include stopped and temporary logins. Never send the login directory to the client.
    with closing(sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        return {identity.normalize(row[0]) for row in db.execute("SELECT username FROM office_accounts")}


def entry_for(role):
    menus = set(role["rights"])
    if menus and menus <= {"员工目录", "组织管理"}:
        return "员工账号"
    if menus == {"经营分析"}:
        return "经营汇总"
    if len(menus) == 1 and menus.intersection({"采购跟进", "回款与开票"}):
        return next(iter(menus))
    if menus.intersection({"生产管理", "质量管理", "发货管理"}) and "技术交接" not in menus:
        return "订单履约"
    return role["desk"]


def classify(state, pid, profile, taken, options):
    p = state["people"][pid]
    group = profile["identity"]
    secondary = profile["secondary"]
    linked = group.get("primary") == pid
    concurrent = bool(p["extra"] or len(p["roles"]) > 1 or linked and any(
        state["people"][i]["status"] == "在职" for i in group["ids"] if i != pid))
    login = p["number"]
    conflict = ""
    if not login:
        conflict = "缺正式工号"
    elif not accounts.LOGIN_NAME.fullmatch(login):
        conflict = "工号不符合登录格式"
    elif identity.normalize(login) in taken:
        conflict = "工号已被现有账号占用"
    # Keep the eligibility checks in sync with the underlying permission decision.
    issues = [s for s in profile["issues"] if s != "缺正式工号"]
    if conflict:
        issues.insert(0, conflict)
    if secondary:
        issues = ["请使用主档案"]
    elif p["status"] != "在职":
        issues = [p["status"] + "，暂不办理"]
    roles = p["roles"] or profile["match"]["suggestions"]
    active = {k: options[k] for k in roles if options[k]["active"] and k not in profile["expired"]}
    entries = list(dict.fromkeys(entry_for(role) for role in active.values()))
    primary = matching.match_one(state, p["department"], p["job"])[0] if p["job"] else ""
    default = entry_for(active[primary]) if primary in active else entries[0] if len(entries) == 1 else ""
    sensitive = list(dict.fromkeys(s for role in active.values() for s in role["sensitive"]))
    # Include review, administrative and financial capabilities even on custom self-scoped roles.
    critical = {"审批", "复核", "审核", "配置权限", "冲正", "登记回款", "登记开票", "指派", "导出", "分配", "核算"}
    controls = sorted({op for role in active.values() for ops in role["rights"].values() for op in ops} & critical)
    guarded = bool(controls or state.get("roleLimits", {}).get(pid) or any(matching.privileged(r) for r in active.values()))
    if secondary or p["status"] != "在职":
        status = "暂不办理"
        entries, default, roles = [], "", []
    elif any(s not in ("未分配角色", "角色已停用", "系统管理与业务角色须分开") for s in issues):
        status = "资料待完善"
    elif not profile["approved"] or issues:
        status = "权限待确认"
    else:
        status = "具备开通条件"
    if not profile["approved"] and not secondary and p["status"] == "在职":
        issues.append({"需重审": "权限需重审", "已撤回": "权限已撤回"}.get(profile["status"], "权限未确认"))
    ready = status == "具备开通条件"
    stamp = digest([pid, profile["stamp"], profile["status"], issues, entries, default, guarded, concurrent])
    saved = state.get("accountDrafts", {}).get(pid)
    prepared = bool(ready and saved and saved["stamp"] == stamp and saved["entry"] in entries)
    individual = bool(guarded or concurrent or len(entries) > 1)
    return dict(status=status, issues=issues, loginIssue=conflict, ready=ready, prepared=prepared,
                entry=saved["entry"] if prepared else default, entries=entries, roles=roles,
                suggested=bool(roles and not p["roles"]), guarded=guarded, concurrent=concurrent,
                sensitive=sensitive, controls=controls, individual=individual, stamp=stamp,
                bulk=ready and not prepared and not individual, hasDraft=bool(saved))


def summaries(state, profiles, taken):
    options = matching.candidates(state)
    return {pid: classify(state, pid, profile, taken, options) for pid, profile in profiles.items()}


def inspect(state, catalog, company, command, taken):
    from organization import fields, many, one
    data = command.get("data")
    action = command["action"]
    if action == "businessCheck":
        import staff_business
        return staff_business.check(state, catalog, company, data)
    if action == "portraitRead":
        fields(data, {"id"})
        pid = one(data.get("id"), state["people"], "员工")
        return {"photo": state.get("portraits", {}).get(pid, {}).get("full", "")}
    if action == "verify":
        return access.verify(state, catalog, company, data)
    profiles = access.directory(state, catalog["teams"])
    rows = summaries(state, profiles, taken)
    if action == "accountCheck":
        fields(data, {"ids"})
        ids = many(data.get("ids"), rows, "员工")
        need(ids, "请先选择员工。")
        return dict(items=[dict(id=pid, **rows[pid]) for pid in ids])
    need(action == "accountPreview", "不支持该预演。")
    fields(data, {"id", "case", "project"})
    pid = one(data.get("id"), rows, "员工")
    one(data.get("case"), access.CASES, "核验场景")
    item = rows[pid]
    need(item["roles"], "此档案暂无可预演的岗位，请先核对任职与角色。")
    scope = access.verify(state, catalog, company, data)
    return dict(confirmed=scope["confirmed"], suggested=scope["suggested"],
                entry=item["entry"], entries=item["entries"], prepared=item["prepared"],
                menus=scope["active"] if scope["confirmed"] else scope["draft"],
                tasks=scope["tasks"] if scope["confirmed"] and data["case"] == "mine" else [])


def change(state, data, reason, catalog, taken):
    """Only an explicit proposal can be staged. Never infer a link by login or name."""
    from organization import fields, many, one
    fields(data, {"mode", "items"})
    mode = one(data.get("mode"), ("single", "batch", "withdraw"), "准备操作")
    proposals = data.get("items")
    need(type(proposals) is list and proposals and all(type(x) is dict for x in proposals), "请先核对拟关联的档案。")
    ids = many([row.get("id") for row in proposals], state["people"], "员工")
    need(mode == "batch" or len(ids) == 1, "请逐人核对本次操作。")
    rows = summaries(state, access.directory(state, catalog["teams"]), taken)
    drafts = dict(state.get("accountDrafts", {}))
    changes = {}
    for row in proposals:
        pid = row["id"]
        item = rows[pid]
        if mode == "withdraw":
            fields(row, {"id"})
            need(pid in drafts and reason, "请核对已有准备记录并填写撤回原因。")
            previous = drafts.pop(pid)
            changes[pid] = [["账号准备", previous["login"] + " · " + previous["entry"], "已撤回"]]
            continue
        fields(row, {"id", "entry", "stamp"})
        need(item["ready"] and not item["prepared"], "包含未满足条件或已准备的档案，请重新检查。")
        need(item["stamp"] == row.get("stamp"), "账号条件已变化，请刷新后检查。", 409)
        need(mode != "batch" or item["bulk"], "兼任、敏感权限或多入口须逐人核对。")
        need(not item["individual"] or reason, "请填写逐人核对依据。")
        entry = one(row.get("entry"), item["entries"], "默认入口")
        login = state["people"][pid]["number"]
        drafts[pid] = dict(stamp=item["stamp"], entry=entry, login=login)
        changes[pid] = [["账号准备", "待重新准备" if item["hasDraft"] else "未准备", login + " · " + entry]]
    state["accountDrafts"] = drafts
    title = {"withdraw": "撤回账号准备", "batch": "批量保存账号准备", "single": "保存账号准备"}[mode]
    return dict(kind="account", title=title, ids=ids, changes=changes,
                target="、".join(state["people"][i]["name"] for i in ids))


def invalidate(state, catalog, taken, event):
    drafts = state.get("accountDrafts", {})
    if not drafts:
        return
    rows = summaries(state, access.directory(state, catalog["teams"]), taken)
    for pid, draft in drafts.items():
        if draft["stamp"] and not rows[pid]["prepared"]:
            draft["stamp"] = ""
            event.setdefault("expiredDrafts", []).append(pid)
