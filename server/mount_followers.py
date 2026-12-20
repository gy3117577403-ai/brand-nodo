"""Scoped, versioned follower sets. Catalog identity and price rows stay independent."""
from copy import deepcopy

import material_fittings as fitting
from workspace_common import need, encoded

FAMILIES = {f["key"]: f for f in fitting.AE_PROFILE["followerFamilies"]}
MODES = {"topAutomatic", "bottomAutomatic"}
DRIVE_FIELDS = MODES | {"reverse"} | {side+field for side in ("top", "bottom")
                                      for field in ("Gap", "Extra", "Length")}


def family_for(row):
    return next((f for f in FAMILIES.values() if row["code"] == f["code"]
                 and row.get("modelCode") in f["models"] and row.get("modelVersion") == f["version"]), None)


def resolve(rows, family, reverse):
    """Bind exact instances only. Never generate missing parts, or take over a custom seat."""
    result = []
    sources = family["slots"][::-1] if reverse else family["slots"]
    for slot, source in zip(family["slots"], sources):
        matches = [r for r in rows if r["code"] == source["code"]]
        child = dict(role=slot["role"], code=source["code"])
        if len(matches) != 1 or matches[0]["perUnit"] != 1:
            child["issue"] = "缺件" if not matches else "数量或实例不唯一"
        else:
            row = matches[0]
            edition = row.get("mountEdition", {})
            child.update(id=row["id"], version=row.get("modelVersion"), revision=edition.get("revision", 0))
            if not child["version"] or not row.get("modelCode"):
                child["issue"] = "未建模"
            elif child["version"] != source["version"] or row["modelCode"] != source["model"]:
                child["issue"] = "模型版本不匹配"
            elif edition.get("sites") or edition.get("placement") or (row.get("fitting") or {}).get("revision"):
                child["issue"] = "已有独立安装规则"
        result.append(child)
    return result


def configure(rows, config, local):
    hosts = [(r, f) for r in rows if (f := family_for(r)) and f["mechanism"] == "opposedRods"]
    if len(hosts) != 1:
        return
    row, family = hosts[0]
    edition = row.get("mountEdition", {})
    rule = edition.get("followers", {})
    values = rule.get("settings", {})
    patch = {} if local else values
    slots = resolve(rows, family, patch.get("reverse", config["reverse"]))
    result = dict(family=family["key"], parent=row["id"], slots=slots, local=local)
    if row["perUnit"] != 1:
        result["issue"] = "请核对总成数量"
    elif edition.get("sites") or edition.get("placement"):
        result["issue"] = "自定义安装面缺少传动轴基准"
    elif rule and (rule.get("family") != family["key"] or
                   rule.get("slots") != resolve(rows, family, values.get("reverse", config["reverse"]))):
        result["issue"] = "配套件或安装版本已变化"
    else:
        config.update(patch)
    return result


def check(sheet, key):
    link = sheet["linkage"]
    group = link.get("followers")
    if not group or group["parent"] != key or group.get("issue"):
        return (group or {}).get("issue") or "缺少唯一总成"
    if not link.get("drive") or link["drive"]["id"] != key:
        return "需一把有效的竖装 MS821"
    for slot in group["slots"]:
        row = next((r for r in sheet["rows"] if not r["depth"] and r["id"] == slot.get("id")), {})
        rod = row.get("rod") or {}
        if slot.get("issue") or rod.get("issue") or not rod.get("length") or rod["side"] != slot["role"]:
            return slot["code"]+" · "+(slot.get("issue") or rod.get("issue") or "缺少联动尺寸")
    return ""


def review(db, company, data, actor=None, now=None):
    import ae_linkage
    import mount_editions
    import mount_reviews as reviews
    key, scope, _ = reviews.target(db, company, data)
    case = reviews.index(db, company)[key][scope]
    need(not data.get("tryScope") and scope in reviews.SCOPES and
         type(data.get("revision")) is int and data["revision"] == case["revision"], "规则已更新，请重新读取。", 409)
    active = case.get("active") or dict(number=1, moves={}, version=case["version"], count=1)
    need(not active.get("sites") and not active.get("placement"), "请先恢复原传动轴基准。")
    dims = reviews.dimensions(data)
    raw = data.get("followers")
    need(type(raw) is dict and raw.keys() <= DRIVE_FIELDS, "请核对锁杆参数。")
    values = ae_linkage.settings(raw)
    patch = {k: values[k] for k in sorted(raw)}
    moves = data.get("previewMoves", active["moves"])
    original = reviews.build(db, company, key, scope, dims)
    row = next(r for r in original["rows"] if r["id"] == key and not r["depth"])
    family = family_for(row)
    need(family and family["mechanism"] == "opposedRods" and row["perUnit"] == 1, "未匹配唯一 MS821。")
    reviews.check_moves(row, moves, case)
    moves = {i: m for i, m in moves.items() if any(m)}
    mount_editions.validate(row, scope, moves, original)
    candidate = deepcopy(active)
    candidate.pop("restore", None)
    candidate.update(moves=moves, number=active["number"]+1, baseRule=row["fitting"])
    reverse = patch.get("reverse", original["linkage"]["settings"]["reverse"])
    slots = resolve([r for r in original["rows"] if not r["depth"]], family, reverse)
    candidate["followers"] = dict(family=family["key"], settings=patch, slots=slots)
    sheet = reviews.build(db, company, key, scope, dims, candidate)
    token = reviews.digest([case["stamp"], case["revision"], dims, candidate, sheet["linkage"], sheet["lockPlan"]])
    issue = check(sheet, key)
    if not actor:
        sheet["followerCheck"] = dict(token=token, issue=issue)
        sheet["boards"] = reviews.mount_registry.trial_boards(sheet)
        return sheet
    need(db.in_transaction and token == data.get("token"), "配套件或试装尺寸已变化，请重新试装。", 409)
    need(not issue, issue)
    need(moves != active["moves"] or candidate["followers"] != active.get("followers"), "装配规则未变化。")
    need(not set(sheet["warnings"]).difference(original["warnings"]), "总成有新增装配冲突，请调整位置。")
    revision = case["revision"] + 1
    detail = dict(state="pending", directRelease=True, followerChange=True, note="", dims=dims, moves=moves,
                  version=case["version"], rule=case["rule"], link=case["link"], edition=candidate)
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company, key, scope, revision, case["stamp"], actor, now, encoded(detail)))
    return dict(detail, actor=actor, created=now, revision=revision, matches=True)
