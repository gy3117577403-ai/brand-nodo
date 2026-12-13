"""Explicit identity review. Imported rows stay intact, even for concurrent posts."""
from collections import defaultdict
import unicodedata

from staff_directory import digest
from workspace_common import need


def normalize(name):
    return unicodedata.normalize("NFKC", name).strip().casefold()


def sets(state):
    groups = defaultdict(list)
    for key, p in state["people"].items():
        groups[normalize(p["name"])].append(key)
    return {k: v for k, v in groups.items() if len(v) > 1}


def resolution(state, ids):
    record = state.get("identities", {}).get(ids[0], {})
    if record.get("ids") != ids:
        return ""
    return record.get("primary", "")


def status(state):
    rows = {}
    for ids in sets(state).values():
        primary = resolution(state, ids)
        for pid in ids:
            rows[pid] = dict(ids=ids, primary=primary)
    return rows


def check(state):
    people = state["people"]
    groups = sets(state)
    for key, record in state.get("identities", {}).items():
        ids = record["ids"]
        need(groups.get(normalize(people[key]["name"])) == ids,
             "同名关系已确认，请先在身份核对中重新打开该组，再修改姓名或新增同名档案。")
        if record["primary"] == "distinct":
            need(all(people[i]["number"] for i in ids), "已核实为不同员工，不能清空正式工号。")
            continue
        primary = record["primary"]
        extra = set(ids) - {primary}
        need(primary in ids and all(not (people[i]["number"] or people[i]["roles"]) for i in extra),
             "兼任档案不能单独配置工号或角色，请在主档案维护。")
        need(not any(p["manager"] in extra for p in people.values()), "请先将直属主管调整为主档案。")
        need(not people[primary]["manager"] in ids, "同一人的任职记录不能互为主管。")


def change(state, data, reason):
    from organization import fields, one
    fields(data, {"id", "primary"})
    people = state["people"]
    key = one(data["id"], people, "档案")
    ids = sets(state).get(normalize(people[key]["name"]))
    need(ids, "当前没有待核对的同名档案。")
    primary = one(data["primary"], ["", "distinct", *ids], "核对结论")
    before = resolution(state, ids)
    need(primary != before, "没有发生变更。")
    need(reason, "请填写核对依据，避免记录证件号码。")
    if primary and primary != "distinct":
        need(people[primary]["status"] == "在职", "请选择在职员工的主档案。")
        need(all(not people[i]["number"] and not people[i]["roles"] for i in ids if i != primary),
             "请先核对并处理其他档案已有的工号和角色，系统不会自动合并权限。")
    if primary == "distinct":
        need(all(people[i]["number"] for i in ids), "请先为每份档案填写各自的正式工号。")
    records = state.setdefault("identities", {})
    if primary:
        records[ids[0]] = dict(ids=ids, primary=primary)
    else:
        records.pop(ids[0], None)

    def label(value, pid):
        if not value:
            return "待核对"
        if value == "distinct":
            return "同名不同人"
        return "主档案" if pid == value else "兼任档案"

    return dict(title="核对同名身份", target=people[key]["name"], kind="person", ids=ids,
                changes={i: [["身份关系", label(before, i), label(primary, i)]] for i in ids})


def identity_key(state, pid, group):
    """Include secondary appointments in the primary review fingerprint."""
    if not group:
        return ""
    selected = group["ids"] if group["primary"] != "distinct" else [pid]
    return digest([group, [{k: state["people"][i][k] for k in
                            ("name", "job", "department", "extra", "status", "review", "number")}
                           for i in selected]])
