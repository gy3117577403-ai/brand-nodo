"""Versioned support choices, separate from a technical verdict or a project's local overrides."""
from copy import deepcopy
import math
import json

import ae_outfit
import material_fittings as fit
import mount_editions as editions
import mount_registry as registry
import mount_parents
import mount_canopy
from workspace_common import encoded, need


def published(db, company, key, scope, case):
    return {entry["number"]: entry for name, _, stamp, entry in editions.releases(db, company)
            if name == editions.key_of(scope, key) and stamp == case["stamp"]}


def row_of(sheet, key):
    return next((r for r in sheet["rows"] if r["id"] == key and not r["depth"]), None)


def first_panel(db, company, key, scope, case, roots):
    """Temporary envelope for a selectable, unmapped solid. Never a catalog default."""
    import price_library
    import mount_reviews
    need(roots and case.get("newPanel"), "请先核对物料的三维模型及适用范围。")
    meta = json.loads(price_library.find(db, company, key)["metadata"])
    try:
        _, _, bounds, stamp = fit.read_asset(roots, meta["asset"])
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        need(False, "当前模型缺少可用的三维外形。", 409)
    lo, hi = bounds
    size = [round(b-a, 5) for a, b in zip(lo, hi)]
    need(len(size) == 3 and all(0 < v < 10000 for v in size), "当前模型无法按板面定位。")
    # The user picks the actual support before the first save. The envelope
    # centre on -Z is a geometric reference only, never an inferred drill pattern.
    model, hand = mount_reviews.SCOPES[scope]
    board = next((p for p in registry.boards(model) if p["type"] == "door" and
                  p.get("hand", hand) in (hand, "right") and "inside" in p["faces"]), None)
    need(board, "当前柜型没有可试装的门板。")
    side = board.get("hand", hand)
    position = dict(fit.initial("panel"), face=side, vertical="center", y=0)
    datum = dict(mode="fixed", surface="door", normal=[0, 0, 1], offset=0, twist=0, pitch=0,
                 pin=[(lo[0]+hi[0])/2, (lo[1]+hi[1])/2, lo[2]])
    definition = dict(template="panel", size=size, revision=0, bounds=bounds, digest=stamp,
                      datum=datum, rules={scope: position})
    return dict(number=0, moves={}, count=1, version=case["version"], baseRule=definition)


def attachment(row, roots):
    """A fixed definition already has a pin. Legacy boxes seat on the actual mesh envelope."""
    definition = row.get("fitting") or {}
    # Always derive a fresh seat from the registered model, even after a
    # previous edition changed the seat, gap or footprint reference.
    datum = definition.get("modelDatum") or definition.get("datum") or {}
    if definition.get("placeholder") or not definition.get("size"):
        return
    if datum and (datum.get("mode") != "fixed" or not definition.get("bounds")):
        return
    if not datum and definition.get("template") != "box":
        return
    if not row.get("modelAsset") or not roots:
        return
    try:
        _, _, bounds, digest = fit.read_asset(roots, row["modelAsset"])
    except (ValueError, OSError, KeyError):
        return
    if definition.get("digest") and definition["digest"] != digest:
        return
    if not datum:
        lo, hi = bounds
        reverse = row.get("modelCode") == "FJ.A4"
        pin = [(lo[0]+hi[0])/2, (lo[1]+hi[1])/2, hi[2] if reverse else lo[2]]
        datum = dict(mode="fixed", surface="door", pin=pin, normal=[0, 0, -1 if reverse else 1],
                     offset=0, twist=0, pitch=0)
    return dict(datum=datum, bounds=bounds, digest=digest)


def tools(sheet, key, roots, request=None):
    from mount_reviews import digest
    row = row_of(sheet, key)
    host = row and mount_parents.host_of(row.get("mountEdition"))
    if not row or (row["perUnit"] != 1 and not host) or not row.get("modelVersion"):
        return
    if row["code"] == ae_outfit.CODES["cover"]:
        import mount_window_cover as covers
        parts = sheet.get("fixingPlan", {}).get("outfit", {}).get("parts", [])
        base = next((p for p in parts if p["kind"] == "base" and not p.get("invalid")), None)
        parent = base and row_of(sheet, base["item"])
        if (not parent or parent["perUnit"] != 1 or parent["code"] != ae_outfit.CODES["base"]
                or parent.get("modelVersion") not in registry.META["hosts"]["baseKit"]["versions"]):
            return
        offer = dict(kind="window", parent=parent["id"], version=parent["modelVersion"],
                     name=parent["name"], windows=registry.windows(), number=parent.get("mountEdition", {}).get("number", 1))
        rule = row.get("mountEdition", {}).get("windowRule", covers.DEFAULT)
        offer["options"] = {}
        for side in offer["windows"]:
            width, height, depth, seat, issues = covers.seating(base, side, rule, 0, ae_outfit.mm)
            offer["options"][side] = dict(width=width, height=height, depth=depth, issue=" · ".join(issues),
                                         seat=dict(seat, host=parent["id"], version=parent["modelVersion"]))
    else:
        support = (mount_canopy.offer(sheet, row) if row["code"] == ae_outfit.CODES["weld"]
                   else attachment(row, roots))
        if not support:
            return
        offer = dict(kind="panel", **support)
        if request or host:
            offer["parent"] = mount_parents.offer(sheet, request or host, roots)
            if host:
                need(all(host[k] == offer["parent"][k] for k in ("version","digest")),
                     "父部件模型已变化，请重新选择安装面。", 409)
    # Recheck the exact preview inputs including model, door hand, parent and its pinned edition.
    design = fit.CABINET_INTERFACES["cabinets"].get(sheet["spec"]["model"])
    planes = design and fit.CABINET_INTERFACES["profiles"].get(design["profile"])
    if not planes:
        return
    parents = [(r["id"],r.get("modelVersion"),r.get("mountEdition"),r.get("fitting"),r.get("perUnit"))
               for r in sheet["rows"] if not r["depth"] and r["id"] != key] if request or host else None
    return dict(offer, token=digest([offer, parents, design, planes, registry.trial_boards(sheet),
                                   sheet["spec"], row["modelVersion"], row.get("fitting"),
                                   row.get("mountEdition"), sheet.get("fixingPlan"), sheet.get("structurePlan")]))


def amount(value, low=0, high=5000):
    return type(value) in (int, float) and low <= value <= high and math.isfinite(value)


def layout_rule(offer, layout, rule, datum):
    fields = {"across", "vertical", "measure", "seat", "gap", "clearance", "fit"}
    need(isinstance(layout, dict) and set(layout) == fields, "请核对安装基准和尺寸适配。")
    horizontal = ("left", "right", "center", "ratio")
    if datum["surface"] == "door":
        horizontal += ("hinge", "latch")
    need(layout["across"] in horizontal and layout["vertical"] in ("bottom", "top", "center", "ratio"),
         "定位方向与所选板件不符。")
    for axis, key in (("across", "x"), ("vertical", "y")):
        mode = layout[axis]
        need(mode == "center" or amount(rule[key], 0, 100 if mode == "ratio" else 5000), "请核对边距或比例。")
    need(layout["measure"] in ("edge", "pin") and (layout["fit"] in ("strict", "contain") or layout["fit"] == "extend" and (offer.get("canopy") or offer.get("surface")))
         and amount(layout["clearance"]) and amount(layout["gap"], -5000), "请核对留边与法向偏移。")
    # The browser submits a named seat, never a replacement mesh, pin or normal.
    seat = layout["seat"]
    if seat != "model":
        faces = ("-x", "+x", "-y", "+y", "-z", "+z")
        need(seat in faces and layout["gap"] >= 0, "请核对配件贴合面与间距。")
        axis, high = divmod(faces.index(seat), 2)
        bounds = offer["bounds"]
        pin = [(a+b)/2 for a, b in zip(*bounds)]
        pin[axis] = bounds[high][axis]
        normal = [0, 0, 0]
        normal[axis] = -1 if high else 1
        datum.update(pin=pin, normal=normal)
    datum.update(offset=layout["gap"], fit=dict(edge=layout["measure"] == "edge",
                 clearance=layout["clearance"], contain=layout["fit"] == "contain"))
    if layout["fit"] == "extend":
        need(layout["clearance"] == 0, "外伸模式不设最小留边。")
        datum["fit"]["extend"] = True
    rule.update(across=layout["across"], vertical=layout["vertical"])


def panel_rule(offer, choice, original, spec):
    keys = {"kind", "board", "inside", "x", "y", "turn"}
    need(set(choice) in (keys, keys | {"layout"}, keys | {"layout", "host"}), "请重新选择板件与安装面。")
    board = choice["board"]
    target = next((b for b in registry.boards(spec["model"]) if b["id"] == board), None)
    need(target, "所选板件与当前柜型不符。")
    surface, faces = target["type"], target["faces"]
    need(type(choice["inside"]) is bool and
         ("inside" in faces if choice["inside"] else "front" in faces or "outside" in faces),
         target["name"]+"不支持该安装面。")
    need(type(choice["turn"]) is int and choice["turn"] in range(4), "请核对旋转角度。")
    need(all(amount(n, -5000) for n in (choice["x"], choice["y"])), "请核对安装偏移。")
    rules = original["rules"]
    key = fit.rule_key(spec["model"], spec["hinge"], rules)
    base = rules.get(key)
    need(fit.applicable(base, spec), "当前规格不在物料适用范围。")
    hand = target.get("hand", spec["hinge"])
    rule = dict(base, face=hand, side="inside" if choice["inside"] else "outside", across="center",
                vertical="center", x=choice["x"], y=choice["y"], turn=choice["turn"])
    # This is an edition-local datum. No change to the catalog model or its other scopes.
    datum = dict(offer["datum"], surface=surface, checkPlate=True)
    if "layout" in choice:
        layout_rule(offer, choice["layout"], rule, datum)
    if "host" in choice:
        need(rule["across"] not in ("hinge","latch"), "部件的定位应使用自身边线。")
        datum["host"] = mount_parents.link(choice["host"], offer.get("parent"))
        datum["pitch"] = 0
    return dict(original, template="panel", bounds=offer["bounds"], digest=offer["digest"],
                modelDatum=offer["datum"], datum=datum, rules={**rules, key: rule})


def validate(sheet, key, placement):
    row = row_of(sheet, key)
    if placement["kind"] == "panel":
        import fitting_models
        conflicts = [x["issue"] for x in fitting_models.mount_findings(sheet, []) if
                     x["id"] == key or x.get("other") == key+"/0"]
        need(not conflicts, " · ".join(conflicts[:2]))
    else:
        plan = sheet.get("fixingPlan", {})
        parts = plan.get("outfit", {}).get("parts", [])
        actual = next((p for p in parts if p["item"] == key and p.get("side")), None)
        need(actual and actual["side"] == placement["side"] and actual.get("parent") == placement["parent"]
             and not actual.get("issue"), "底座窗口或父部件已变化，请重新试装。")
    if placement.get("host"):
        result = row.get("mountLink") or {}
        need(result.get("instances") and not result.get("issue"),result.get("issue") or "父部件定位未完成。")
    else:
        need(row and row["perUnit"] == 1, "当前规则只支持单件定位。")


def save(db, company, data, actor, now, roots):
    import mount_reviews as reviews
    need(db.in_transaction and not data.get("tryScope"), "请在已适用的柜型中保存安装位置。")
    key, scope, case = reviews.target(db, company, data)
    dims = reviews.dimensions(data)
    last = db.execute("SELECT MAX(revision) FROM material_mount_reviews WHERE company=? AND item=? AND scope=?",
                      (company, key, scope)).fetchone()[0] or 0
    need(type(data.get("revision")) is int and last == data["revision"], "本条规则已更新，请重新打开。", 409)
    versions = published(db, company, key, scope, case)
    active = versions.get(max(versions, default=1), dict(number=1, moves={}))
    # Only a native box correction has already been converted into rule coordinates.
    # An independent assembly-space transform must not disappear on editing.
    canopy = bool(case.get("template"))
    if active.get("moves") and not canopy:
        base = reviews.build(db, company, key, scope, dims, active)
        need(row_of(base, key).get("mountEdition", {}).get("native"), "当前校正需要保留原装配坐标。")
    prior = active if active.get("placement") or active.get("sites") or "windowRule" in active or canopy and "version" in active else None
    request = mount_parents.sample(data)
    if data.get("repair") is True and mount_parents.host_of(prior):
        prior = mount_canopy.native(prior) if canopy else None
    baseline = prior if not request else mount_canopy.native(prior) if canopy else None
    if case.get("newPanel") and not baseline:
        baseline = first_panel(db, company, key, scope, case, roots)
    origin = reviews.build(db, company, key, scope, dims, baseline, sample_parent=request)
    row = row_of(origin, key)
    reviews.check_moves(row, {}, case)
    offer = tools(origin, key, roots, request)
    need(offer and data.get("supportToken") == offer["token"], "试装基准已变化，请重新打开。", 409)
    placement = data.get("placement")
    need(isinstance(placement, dict) and placement.get("kind") == offer["kind"], "请重新选择安装位置。")
    need(placement != active.get("placement"), "位置未变化。")
    if case.get("newPanel"):
        need(offer["kind"] == "panel" and "layout" in placement, "请明确选择板件、安装面和定位基准。")
    edition = dict(number=active["number"]+1, version=case["version"], count=1, moves={}, placement=placement)
    if offer.get("canopy"):
        edition = mount_canopy.relocate(edition, active, placement, offer, origin["spec"])
    elif offer["kind"] == "panel":
        edition["baseRule"] = panel_rule(offer, placement, row["fitting"], origin["spec"])
        host = placement.get("host")
        if host and host["mode"] == "each":
            edition["count"] = host["count"]
    else:
        if "windowRule" in active:
            edition["windowRule"] = active["windowRule"]
        fields = {"kind", "side", "parent", "version"}
        need(set(placement) in (fields, fields | {"clearance"}) and amount(placement.get("clearance", 0)) and
             placement["parent"] == offer["parent"] and type(placement["version"]) is int and
             placement["version"] == offer["version"]
             and placement["side"] in offer["windows"], "请在当前配套底座上选择窗口。")
    if active.get("sites"):
        edition["sites"] = deepcopy(active["sites"])
    import mount_profiles
    mount_profiles.preserve(edition, active)
    candidate = reviews.build(db, company, key, scope, dims, edition)
    added = [w for w in candidate.get("warnings", []) if w not in origin.get("warnings", [])]
    need(not added, " · ".join(added[:2]))
    if edition.get("placement"):
        validate(candidate, key, placement)
    else:
        need(candidate.get("reviewPlate"), "未能恢复原顶板安装基准。")
    # Activation is not technical verification. The previous evidence remains immutable.
    return append(db, company, key, scope, case, last, actor, now, dims, edition,
                  direct=data.get("directRelease") is True)


def append(db, company, key, scope, case, last, actor, now, dims, edition, direct=False):
    detail = dict(placementChange=True, state="pending", note="", dims=dims, moves=edition["moves"],
                  version=case["version"], rule=case["rule"], link=case["link"], edition=edition)
    if direct:
        detail["directRelease"] = True
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company, key, scope, last+1, case["stamp"], actor, now, encoded(detail)))
    return dict(detail, actor=actor, created=now, revision=last+1, matches=True)


def restore(db, company, key, scope, case, last, actor, now, dims, published, number, roots=None):
    import mount_reviews as reviews
    active = max(published)
    original = dict(version=case["version"], count=1, moves={})
    edition = dict(deepcopy(published.get(number, original)), number=active+1, restore=number)
    candidate = reviews.build(db, company, key, scope, dims, edition)
    if edition.get("sites"):
        result = row_of(candidate, key).get("mountLink", {})
        need(result.get("instances") and not result.get("issue"), result.get("issue") or "历史安装面已失效。")
    if mount_parents.host_of(edition):
        need(roots and tools(candidate, key, roots), "历史父部件不可用，请重新选面。")
    if edition.get("placement"):
        validate(candidate, key, edition["placement"])
    else:
        editions.validate(row_of(candidate, key), scope, edition["moves"], reviews.build(db, company, key, scope, dims))
    return append(db, company, key, scope, case, last, actor, now, dims, edition)
