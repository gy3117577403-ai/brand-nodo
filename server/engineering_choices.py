"""Non-standard choices in an engineering draft. Never accept prices, models or hole geometry here."""
import re
from workspace_common import need

ITEM = re.compile(r"(?:accessory|auxiliary)-(?:rate-|model-)?[1-9][0-9]{0,15}")
ACTIONS = {"remove", "replace", "quantity", "group"}


def options(value):
    if value is None:
        return {}
    need(isinstance(value, dict) and set(value) <= {"actions", "foam", "foamRevision", "reset", "restore"}, "请核对装配调整。")
    result = {}
    for flag in ("foam", "reset"):
        if flag in value:
            need(type(value[flag]) is bool, "请核对装配开关。")
            if flag == "foam" or value[flag]:
                result[flag] = value[flag]
    if "foamRevision" in value:
        need(value.get("foam") is True and type(value["foamRevision"]) is int and value["foamRevision"] > 0,
             "请核对密封条选配。")
        result["foamRevision"] = value["foamRevision"]
    restore = value.get("restore", [])
    need(isinstance(restore, list) and len(restore) <= 80 and
         all(isinstance(k, str) and k.startswith(("part:", "group:")) and len(k) <= 160 for k in restore),
         "请核对需要恢复的装配项。")
    if restore:
        result["restore"] = sorted(set(restore))
    actions = value.get("actions", [])
    need(isinstance(actions, list) and len(actions) <= 60, "单个工程最多保留 60 项标配调整。")
    keys = set()
    for action in actions:
        need(isinstance(action, dict) and isinstance(action.get("type"), str) and action["type"] in ACTIONS,
             "未知标配调整。")
        key = action.get("id")
        need(isinstance(key, str) and ITEM.fullmatch(key) and key not in keys, "请核对标配物料，不能重复调整同一项。")
        keys.add(key)
        op = action["type"]
        clean = dict(type=op, id=key)
        if op == "remove" and action.get("lock") is True:
            clean["lock"] = True
        if op == "replace":
            target = action.get("target")
            need(isinstance(target, str) and ITEM.fullmatch(target) and target != key, "请核对替换物料。")
            clean["target"] = target
        if op in ("quantity", "replace"):
            qty = action.get("qty")
            need(type(qty) in (float, int) and 0 < qty <= 10000 and round(qty, 3) == qty, "请核对调整数量。")
            clean["qty"] = qty
        need(clean.keys() == action.keys(), "标配调整只能提交物料和数量。")
        result.setdefault("actions", []).append(clean)
    return result


def summary(options, before=None, after=None, *, catalog=None):
    if not options:
        return "随标配"
    labels = {"remove": "移除", "replace": "替换", "quantity": "改量", "group": "取消整组"}
    names = {r["id"]: r["name"] for s in (before, after) if s for r in s["rows"]}
    names.update({slot: e["label"] for slot, e in (before or {}).get("edits", {}).items()})
    names.update(catalog or {})
    entries = [labels[c["type"]] + " " + names.get(c["id"], "原规格物料") + (" → " + names.get(c["target"], "替换件") if "target" in c else "")
               + (" × " + str(c["qty"]) if "qty" in c else "") for c in options.get("actions", [])]
    if "foam" in options:
        entries.append("自选 PU 发泡密封条" if options.get("foamRevision") else "发泡条随门生成" if options["foam"] else "不装发泡条")
    if options.get("reset"):
        entries.insert(0, "恢复整柜标配")
    if options.get("restore"):
        entries.extend("恢复 " + names.get(k, "标配") for k in options["restore"])
    return "、".join(entries) or "随标配"


def review(sheet):
    """Only labels and the safe restore keys are exposed to technical staff."""
    return [dict(slot=slot, label=e["label"], type=e["type"], id=e["id"], target=e.get("target"))
            for slot, e in sheet.get("edits", {}).items() if e["type"] in ACTIONS]


def previous(prior, choices):
    if not prior or not (choices.get("reset") or choices.get("restore")):
        return prior
    removed = set(choices.get("restore", []))
    allowed = {entry["slot"] for entry in review(prior)}
    need(removed <= allowed, "已选的非标调整发生变化，请重新打开。", 409)
    edits = {k: v for k, v in prior["edits"].items() if k not in removed and
             not (choices.get("reset") and v["type"] != "assembly")}
    return dict(prior, edits=edits)


def commands(choices, sheet, parts):
    rows = {r["id"]: r for r in sheet["rows"] if not r["depth"]}
    explicit = {p["id"] for p in parts}
    moves = []
    for action in choices.get("actions", []):
        key = action["id"]
        row = rows.get(key)
        if not row:
            # A removed MS813 must stay removed at 800, not suppress MS821 when the height crosses 800.
            continue
        need(key not in explicit and action.get("target") not in explicit, "选配与标配调整重复，请先恢复该项。")
        if action.get("lock"):
            need(row["code"] in {"30102000002", "30104000002"}, "请重新核对锁型。")
        if action["type"] == "replace":
            need(row.get("group") and row["group"] != "门锁", "请在对应的配件设置中更换型号。")
        moves.append(dict(action, reason="工程调整标配"))
    if "foam" in choices:
        need(sheet.get("linkage"), "该工程没有发泡条设置。")
        if "foamRevision" in choices:
            need(sheet.get("foamRule", {}).get("revision") == choices["foamRevision"], "请重新选用密封条规则。", 409)
        moves.append(dict(type="linkage", id=sheet["spec"]["model"], reason="工程调整发泡条",
                          settings=dict(sheet["linkage"]["settings"], foam=choices["foam"])))
    return moves
