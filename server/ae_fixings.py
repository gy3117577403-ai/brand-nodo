"""AE rear brackets and top lifting points. A single plan owns only new holes."""
import json
from math import hypot
from decimal import Decimal, ROUND_HALF_UP

import ae_outfit
import ae_lifting
import ae_wall
import mount_editions
import ae_structure
import ae_entry
import ae_fastening
import ae_interior
import ae_rails
import ae_inner_door
import ae_door_motion as door_motion
import ae_crossbars
import engineering_openings as openings
import material_fittings
import engineering_hole_checks as hole_checks
from workspace_common import need

WALL = tuple(v["code"] for v in material_fittings.AE_PROFILE["wallRule"]["variants"])
RING = "30315000020"
PLATE = "FJ.AE.DHJQB.50"
DEFAULT = material_fittings.AE_PROFILE["fixing"]
_LIFT = material_fittings.AE_PROFILE["liftingRule"]
_CORNERS = ae_lifting.settings(dict(_LIFT, quantity=_LIFT["deepQuantity"]))


def trial_settings(saved=None):
    """Position new assemblies without machining, preserving the catalogue's locations."""
    cfg = dict(saved or DEFAULT)
    for key in DEFAULT:
        cfg[key] = dict(cfg[key], drill=False)
    outfit = cfg.get("outfit", ae_outfit.DEFAULT)
    cfg["outfit"] = {k: dict(v, drill=False) if isinstance(v, dict) and "drill" in v else v
                     for k, v in outfit.items()}
    return cfg


def mm(x):
    return float(Decimal(str(x)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP))


def options(raw):
    if raw is None:
        return None
    need(isinstance(raw, dict) and raw.keys()-{"outfit", "interior", "innerDoor", "crossbars", "structure", "wallDirection"} == DEFAULT.keys(), "请检查壁挂和吊装尺寸。")

    def dimension(value, lo, hi):
        need(type(value) in (int, float) and lo <= value <= hi, "安装尺寸超出范围。")
        return mm(value)

    result = {}
    if "wallDirection" in raw:
        need(raw["wallDirection"] in ("vertical", "horizontal"), "请按上下或左右安装壁挂件。")
        result["wallDirection"] = raw["wallDirection"]
    if "structure" in raw:
        result["structure"] = ae_structure.options(raw["structure"])
    if "crossbars" in raw:
        result["crossbars"] = ae_crossbars.options(raw["crossbars"])
    if "innerDoor" in raw:
        result["innerDoor"] = ae_inner_door.options(raw["innerDoor"])
    if "interior" in raw:
        result["interior"] = ae_interior.options(raw["interior"])
    if "outfit" in raw:
        result["outfit"] = ae_outfit.options(raw["outfit"])
    for key, template in DEFAULT.items():
        section = raw[key]
        # Saved four-corner plans can be opened for editing. Keep the manual
        # template at two slots. The registered rule regenerates all four.
        if key == "ring" and section == _CORNERS:
            section = dict(section, points=section["points"][:2])
        need(isinstance(section, dict) and section.keys() == template.keys()
             and all(type(section[k]) is bool for k in ("sync", "drill"))
             and isinstance(section["points"], list) and len(section["points"]) == len(template["points"]),
             "请核对安装点及联动方式。")
        wall = key == "wall"
        diameter = dimension(section["diameter"], 8 if wall else 12, 10.2 if wall else 13.5)
        points = []
        for p in section["points"]:
            need(isinstance(p, dict) and set(p) == {"a", "b", "turn"}
                 and type(p["turn"]) is int and p["turn"] in range(4), "请检查挂耳或吊环朝向。")
            points.append(dict(a=dimension(p["a"], 0, 10000),
                               b=dimension(p["b"], 0 if wall else -5000, 10000 if wall else 5000),
                               turn=p["turn"]))
        if section["sync"]:
            points = [dict(points[0]) for _ in points]
        result[key] = dict(sync=section["sync"], drill=section["drill"], diameter=diameter, points=points)
    return result


def supported_version(code, version):
    return (version == 1 or ae_crossbars.panel_edition(code, version) or ae_crossbars.bracket_edition(code, version)
            or code in ae_interior.RAILS and version == ae_rails.RULE["modelVersion"])


def kind(row):
    code = row["code"]
    if not supported_version(code, row.get("modelVersion")) or (row.get("fitting") or {}).get("revision"):
        return None
    if code == RING and row.get("modelCode") == "AE-PUR-" + RING:
        return "ring"
    if code == row.get("modelCode"):
        if code in ae_crossbars.CODES:
            return "crossbars"
        if code in ae_inner_door.KINDS:
            return "innerDoor"
        if code in ae_interior.CODES:
            return "interior"
        return "wall" if code in WALL else "plate" if code == PLATE else ae_outfit.KINDS.get(code)


def explicit_rows(db, company, parts):
    """Pre-BOM handoffs can position only verified, explicitly selected hardware."""
    for part in parts:
        if (part["code"] not in (*WALL, RING, PLATE, *ae_outfit.KINDS, *ae_interior.CODES, *ae_inner_door.KINDS, *ae_crossbars.CODES)
                or not supported_version(part["code"], part.get("version")) or part.get("trialFit")):
            continue
        record = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?",
                            (company, part["id"])).fetchone()
        meta = json.loads(record[0]) if record else {}
        if part["code"] in ae_rails.LENGTHS or part["code"] in ae_crossbars.CODES:
            meta = material_fittings.at_version(meta, part["version"])
        if (not meta.get("asset") or part.get("asset") != meta["asset"] or meta.get("version") != part["version"]
                or meta["code"] != part["code"] or meta["measure"] != "piece"):
            continue
        row = dict(id=part["id"], name=meta.get("name") or part.get("name") or part["code"],
                   depth=0, code=part["code"], modelVersion=part["version"],
                   modelCode=meta.get("modelCode"), perUnit=part["perUnit"])
        if kind(row):
            yield row


distance = ae_outfit.footprint


def inner_defaults(rule):
    """Keep the sales and engineering leaf on the same (unshifted) post datum."""
    default = dict(ae_inner_door.DEFAULT)
    if rule:
        default["recess"] = rule["recess"]
        if rule.get("joint"):
            default.update(jointRevision=5, axis=rule["joint"]["axis"], pivot=rule["joint"]["pivot"])
    return default


def plan(sheet, manual=(), override=None, stock=None):
    if not sheet.get("linkage"):
        return None
    config = options(override or sheet["linkage"]["settings"].get("fixing", DEFAULT))
    spec = sheet["spec"]
    w, h, d, t = (spec[k] for k in ("width", "height", "depth", "thickness"))
    stock = stock or {}
    t = stock.get("wrap", {}).get("thickness", t)
    top = stock.get("top", {}).get("thickness", spec["thickness"])
    mirror = spec["model"] == "AE-101" and spec["hinge"] == "right"
    groups = {key: [] for key in ("wall", "ring", "plate", "interior", "innerDoor", "crossbars", *ae_outfit.CODES)}
    for row in sheet["rows"]:
        key = kind(row)
        if not row["depth"] and key:
            groups[key].append(row)
    if not any(groups.values()):
        return None

    issues, holes, stations = [], [], []
    used = {p["id"] for p in manual}
    available = (f"H{n}" for n in range(8001, 9000) if f"H{n}" not in used)
    native = [(a, b) for a in (20, w-20) for b in (20, h-20)]
    core = config.get("structure", ae_structure.DEFAULT)
    studs = ae_structure.studs(w, h, core, sheet.get("studRule"))
    gauge = ae_structure.gauges(spec, core, stock)[1]
    if "door" not in stock:
        stock = dict(stock, door={"thickness":gauge["door"]})
    counts = {k: sum(r["perUnit"] for r in rows) for k, rows in groups.items()}
    bracket = ae_wall.select(groups["wall"], sheet.get("wallRule"), config.get("wallDirection"))
    if bracket:
        config["wall"] = ae_wall.settings(sheet["wallRule"])
        if "direction" in bracket:
            config["wallDirection"] = bracket["direction"]
    lift = sheet.get("liftingRule") if counts["ring"] or counts["plate"] else None
    if lift:
        issues.extend(ae_lifting.check(sheet, groups, lift))
        config["ring"] = ae_lifting.settings(lift)
    if counts["plate"] and counts["plate"] != counts["ring"]:
        issues.append("吊环与加强板数量不一致")
    if (counts["ring"] or counts["plate"]) and not lift and spec["model"] != "AE-101":
        issues.append("吊环和加强板仅适用于 AE-101")
    for category in ("wall", "ring"):
        section = config[category]
        wall = category == "wall"
        face = "back" if wall else "top"
        if len(groups[category]) > 1 or counts[category] > len(section["points"]):
            issues.append("请选用一款壁挂件，每台最多四件" if wall else "请核对吊环型号及本柜的配套数量")
        for row in groups[category]:
            for i, p in enumerate(section["points"][:int(row["perUnit"])]):
                shift = mount_editions.move(row, i)
                if not wall and groups["plate"]:
                    plate = mount_editions.move(groups["plate"][0], i)
                    if any(plate[:2]) and any(shift[:2]) and plate[:2] != shift[:2]:
                        issues.append("吊环和加强板的校正中心不同，请核对同轴位置")
                    elif any(plate[:2]):
                        shift = plate[:2] + shift[2:]
                # X is measured from the left looking at the front. At the rear, screen left is +X.
                if wall:
                    x, y, z = mm(p["a"] if i % 2 else w-p["a"]), d, mm(h-p["b"] if i < 2 else p["b"])
                    x, z = mm(x+shift[0]), mm(z+shift[2])
                    u, v = (mm(w-x) if mirror else x), z
                else:
                    x = mm(w/2 if counts["ring"] == 1 and section["sync"] else w-p["a"] if i % 2 else p["a"])
                    if lift and lift["quantity"] == 4:
                        # Front pair first. The datum is the cabinet envelope, not the flat blank.
                        y = mm(lift["side"] if i < 2 else d-lift["side"])
                        z = h
                    else:
                        y, z = mm((d+(lift["frontAllowance"] if lift else 20))/2+p["b"]), h
                    x, y = mm(x+shift[0]), mm(y+shift[1])
                    # Face coordinates of the actual folded sheet, not the outside cabinet dimensions.
                    u, v = mm((w-x if mirror else x)-t), mm(d-t-.1-y)
                dia = section["diameter"]
                at = dict(kind=category, item=row["id"], index=i, x=x, y=y, z=z, turn=p["turn"],
                          face=face, u=u, v=v, diameter=dia, source="off", issue="")
                if not wall and lift and lift["quantity"] == 4:
                    at["corner"] = ("左前", "右前", "左后", "右后")[i]
                if wall and bracket:
                    at["wallSeat"] = ae_wall.anchor(bracket, i)
                    if bracket.get("direction") == "horizontal":
                        at["wallSeat"]["horizontal"] = True
                    need(not any(shift) and str(i) not in row.get("mountEdition", {}).get("sites", {}),
                         "壁挂件按四角原孔试装，请先清除单独移位或停用设置。", 409)
                if str(i) in row.get("mountEdition", {}).get("sites", {}):
                    at["detached"] = True
                    stations.append(at)
                    continue
                if any(shift):
                    at["offset"] = shift[:3]
                def fail(message):
                    at["issue"] = at["issue"] or message
                if wall:
                    if min(u, v, w-u, h-v) < 4+dia/2:
                        fail("壁挂孔过于靠近板边")
                    if any(hypot(x-a, z-b) <= 6+dia/2 for a, b in studs):
                        fail("避开安装板螺柱")
                elif min(u, w-2*t-u, v, d-22.6-t-v) < 27:
                    fail("吊装位置过于靠近折边")
                for other in stations:
                    if not other.get("detached") and other["face"] == face and abs(other["u"]-u) < (59 if wall else 52) and abs(other["v"]-v) < (59 if wall else 50):
                        fail("安装件相互重叠")
                        other["issue"] = other["issue"] or "安装件相互重叠"
                stations.append(at)
                if wall and (u, v) in native:
                    at.update(source="native", diameter=8.5)
                elif wall and any(hypot(u-a, v-b) <= 9.1+dia/2 for a, b in native):
                    fail("靠近背板压型，请吸附原孔或移远")
                for existing in manual:
                    if face != existing["face"] or distance(existing, u, v) > dia/2+.001:
                        continue
                    if (at["source"] == "off" and existing["type"] == "circle" and
                            abs(existing["diameter"]-dia) < .001 and hypot(u-existing["u"], v-existing["v"]) < .001):
                        at.update(source="manual", holeId=existing["id"])
                    else:
                        if not hole_checks.allow(existing, category, "与"+("壁挂件" if wall else "吊环")+"固定点重叠",
                                                 [dia,section["drill"]],at=(u,v),target=category):
                            fail("与孔位 " + existing["id"] + " 重叠")
                if wall and row["code"] == WALL[0] and at["diameter"] > 9:
                    fail("孔径超过挂耳孔")
                if at["issue"]:
                    issues.append(at["issue"])
                elif section["drill"] and at["source"] == "off":
                    at.update(source="new", holeId=next(available))
                    holes.append(dict(id=at["holeId"], type="circle", face=face, diameter=dia, u=u, v=v))
    extra = {"liftingRule": lift} if lift else {}
    if bracket:
        extra["wallRule"] = bracket
    if any(groups[key] for key in ae_outfit.CODES):
        outfit, cuts, faults = ae_outfit.arrange(
            groups, spec, config, stock, t, manual, stations, available, installed=sheet["rows"],
            window_rule=sheet.get("baseWindowRule"), fastener_rule=sheet.get("outfitFastenerRule"),
            wall_offset=bracket["gap"] if bracket else 40 if any(r["code"] == WALL[1] for r in groups["wall"]) else 15)
        if bracket:
            for roof in outfit["parts"]:
                if roof["kind"] in ("weld", "slope"):
                    problem = ae_wall.roof_issue(bracket, roof, d)
                    if problem:
                        roof["issue"] = roof["issue"] or problem
                        issues.append(problem)
        extra["outfit"] = outfit
        holes.extend(cuts)
        issues.extend(faults)
    if groups["interior"]:
        extra["interior"], faults = ae_interior.arrange(
            groups["interior"], spec, config.get("interior", {}), stock, t, manual, stations, extra.get("outfit"), core,
            sheet.get("hingePlan", {}).get("levels", ()), lamp_strip=bool(sheet.get("lampStrip")))
        issues.extend(faults)
    if groups["innerDoor"]:
        blocks = extra["interior"]["blocks"] if "interior" in extra else ae_interior.obstacles(spec, manual, t, stations, extra.get("outfit"), core)
        rule = sheet.get("innerPostRule")
        default = inner_defaults(rule)
        if not (rule and rule.get("followOuter")) and spec["model"] == "AE-101" and any(
                q.get("stopR1") for q in core.get("controls", {}).get("leaves", ())):
            default = dict(default, hand="right" if spec.get("hinge") == "left" else "left")
        selected = config.get("innerDoor", default)
        if "configuration" in sheet:
            foam = any(p["inner"] for p in sheet["configuration"]["processes"])
            selected = dict(selected, equipment=dict(selected.get("equipment", {}), foam=foam))
        with_lift = (spec["model"] == "AE-101" and rule and rule.get("followOuter")
                     and any(q["lift"] and q.get("liftR1") for q in core.get("controls", {}).get("leaves", ())))
        if with_lift:
            # Measure to the post face, not to the front of the inset leaf.
            # Preserve the requested recess in settings for removal of TS015.
            lift_post_distance = material_fittings.AE_PROFILE["controlCombinations"]["liftPostDistance"]
            selected = dict(ae_inner_door.joint_config(selected, rule),
                            recess=mm(lift_post_distance - rule["fold"] - rule["gap"]))
        inner = ae_inner_door.arrange(groups["innerDoor"], spec, selected,
                                      stock, t, blocks, extra.get("interior"), rule, manual)
        if rule and rule.get("excludeStay") and any(q.get("stop") for q in core.get("controls", {}).get("leaves", ())):
            inner["issues"].append("内门与门限位器不能同时选配，请先移除其中一项")
        if rule and rule.get("lockDepth") and inner["complete"] and spec["model"] == "AE-101":
            # With no optional door controls, the motion sequence is absent.
            mode = core.get("panels", {}).get("lock", {}).get("kind", "stock")
            kinds = [lock["kind"] for lock in sheet.get("lockPlan", ())] if mode == "stock" else ([] if mode == "none" else [mode])
            depth, label = door_motion.lock_envelope(inner, kinds, inner["gauge"])
            if inner["config"]["recess"] < depth + door_motion.GAP and label != "外门组件":
                inner["issues"].append(door_motion.lock_clearance(inner, depth, label))
        if "innerDoor" in config and not with_lift:
            config["innerDoor"] = inner["config"]
        extra["innerDoor"] = inner
        issues.extend(inner["issues"])
    if groups["crossbars"]:
        layout = ae_crossbars.arrange(groups["crossbars"], spec, config.get("crossbars", {}), stock, t, extra, manual)
        extra["crossbars"] = layout
        issues.extend(layout["issues"])
    issues.extend(ae_structure.clearance(spec, core, gauge, extra, t, studs))
    # A conflicting group is never sent to the CAD worker as a partial set of holes.
    return dict(settings=config, wrap=t, top=top, stations=stations, **extra,
                holes=[] if issues else openings.normalize(holes), issues=list(dict.fromkeys(issues)))


def attach(sheet, override=None, manual=(), *, structure=True, stock=None):
    if sheet.get("linkage") and structure:
        config = options(override or sheet["linkage"]["settings"].get("fixing", DEFAULT))
        ae_structure.attach(sheet, config, manual, stock)
    layout = plan(sheet, manual, override, stock)
    if layout:
        sheet["fixingPlan"] = layout
        group = layout.get("innerDoor", {})
        if group.get("postRule", {}).get("joint"):
            # Catalog sizes remain source-model dimensions. Only the BOM for
            # this cabinet represents the formed leaf and the two cut posts.
            sizes = {p["item"]: " × ".join(f"{v:g}" for v in p["size"])+" mm"
                     for p in group["parts"]}
            sheet["rows"] = [dict(row, specification=sizes[row["id"]])
                             if not row.get("depth") and row["id"] in sizes else row for row in sheet["rows"]]
    else:
        sheet.pop("fixingPlan", None)
    ae_entry.attach(sheet, manual)
    ae_fastening.attach(sheet, manual)
    return layout


def apply(payload, sheet, override=None, *, initial=False):
    # Resolve the frame and interior before adding the entry. Its cutouts must
    # not be mistaken for manual holes in an existing base drilling approval.
    _apply(payload, sheet, override, initial)
    ae_entry.apply(payload, sheet, initial)
    ae_fastening.apply(payload, sheet, initial)
    # Keep inner cut IDs reserved while all native accessory cuts are assigned.
    # Only the separate moving leaf consumes them. The CAD blank has no such face.
    params = payload["parameters"]
    inner_cuts = [h for h in params["holes"] if h["face"] == "inner"]
    if inner_cuts:
        door = payload.get("fixingPlan", {}).get("innerDoor", {})
        need(door.get("complete") and sheet["spec"]["model"] == "AE-101", "内门开孔需要配齐内门板和两根立柱。")
        payload["innerOpenings"] = inner_cuts
        params["holes"] = [h for h in params["holes"] if h["face"] != "inner"]
    mount_editions.sync_instances(payload, sheet)


def _apply(payload, sheet, override, initial):
    if sheet.get("structurePlan") and "configuration" in payload["parameters"]:
        config = options(override or sheet.get("fixingPlan", {}).get("settings")
                         or sheet["linkage"]["settings"].get("fixing", DEFAULT))
        if not override:
            config["structure"] = sheet["structurePlan"]["config"]
        ae_structure.apply(payload, sheet, config, initial)
    if "fixingPlan" not in sheet:
        return
    params = payload["parameters"]
    settings = override or sheet["fixingPlan"]["settings"]
    if not override and "structurePlan" in payload and payload["structurePlan"]["config"] != ae_structure.DEFAULT:
        settings = dict(settings, structure=payload["structurePlan"]["config"])
    layout = plan(sheet, params["holes"], settings, payload.get("sheetStock"))
    if not layout:
        return
    if initial and layout.get("outfit", {}).get("approved"):
        # An initial handoff is not a technical drilling approval.
        clean = dict(layout["settings"])
        clean["outfit"] = dict(clean["outfit"])
        clean["outfit"].pop("approved", None)
        layout = plan(sheet, params["holes"], clean, payload.get("sheetStock"))
    if layout["issues"]:
        need(initial, " · ".join(layout["issues"]))
        layout["holes"] = []
    need(initial or hole_checks.model_only() or not layout.get("outfit", {}).get("pending"), "请先核对底座与防雨顶孔位，或关闭新增孔。")
    cuts = layout["holes"]
    if cuts:
        params.update(openingGeometry=openings.MATERIAL_INTERSECTION,
                      fixingHoleIds=[*params.get("fixingHoleIds",()),*(h["id"] for h in cuts)], holes=openings.normalize([*params["holes"], *cuts]))
    payload.update(fixingPlan=layout, fixingSettings=layout["settings"])
    if layout.get("innerDoor") or any(part.get("hardware") for part in layout.get("outfit", {}).get("parts", ())):
        # The technical BOM is frozen after this pass. Keep the final manual
        # and approved holes, not the earlier catalogue-only preview.
        sheet["fixingPlan"] = layout
    if "materialBom" in payload:
        payload["materialBom"] = dict(payload["materialBom"], fixingPlan=layout)


def read_archive(sheet, payload):
    """A local V01 preview may predate the kit. Never project today's new defaults onto it."""
    if "structurePlan" in payload:
        sheet["structurePlan"] = payload["structurePlan"]
    else:
        sheet.pop("structurePlan", None)
    if "fixingPlan" in payload:
        sheet["fixingPlan"] = payload["fixingPlan"]
    else:
        sheet.pop("fixingPlan", None)
    selected = {p["id"] for p in payload.get("assembly", [])}
    prior = {p["code"] for p in payload.get("standardParts") or []}
    if "fixingRows" in payload:
        # Keep the original lines on older revisions but never invent placements for them.
        plan = payload.get("fixingPlan", {})
        def historical(row):
            key = kind(row)
            absent = (key in ae_outfit.CODES and not plan.get("outfit")) or (key in ("interior", "innerDoor", "crossbars") and not plan.get(key))
            return row["depth"] or not key or (absent and (row["id"] in selected or row["code"] in prior))
        sheet["rows"] = [r for r in sheet["rows"] if historical(r)] + payload["fixingRows"]
    elif "fixingPlan" not in payload:
        sheet["rows"] = [r for r in sheet["rows"] if r["depth"] or not kind(r)
                         or r["id"] in selected or r["code"] in prior]


def describe(layout):
    if not layout:
        return "无"
    groups = []
    for key, name in (("wall", "背板"), ("ring", "顶板")):
        points = [p for p in layout["stations"] if p["kind"] == key]
        if not points:
            continue
        settings = layout["settings"][key]
        mode = "同步" if settings["sync"] else "单独"
        cuts = f'新孔 Ø{settings["diameter"]:g}' if settings["drill"] else "不开新孔"
        coords = "、".join(f'{p["u"]:g} × {p["v"]:g} mm / {p["turn"]*90}°' for p in points)
        groups.append(f"{name} · {mode} · {cuts} · {coords}")
    if layout.get("outfit"):
        groups.append(ae_outfit.describe(layout["outfit"]))
    if layout.get("crossbars"):
        groups.append(ae_crossbars.describe(layout["crossbars"]))
    if layout.get("innerDoor"):
        groups.append(ae_inner_door.describe(layout["innerDoor"]))
    if layout.get("interior"):
        groups.append(ae_interior.describe(layout["interior"]))
    return "，".join(groups) or "无"
