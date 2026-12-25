"""AE optional plinth and rain canopies. Keep the pilot pattern separate from approved cuts."""
import hashlib
import mount_editions
import mount_base_rule
import mount_parameters
import json
import re
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from math import hypot, isfinite

from material_fittings import AE_PROFILE
import engineering_hole_checks as hole_checks
from workspace_common import need

DEFAULT = AE_PROFILE["outfit"]
DEPTH = AE_PROFILE["baseDepthRule"]
CODES = AE_PROFILE["outfitCodes"]
KINDS = {code: key for key, code in CODES.items()}
LABEL = dict(base="底座", cover="底座盖板", weld="焊接防雨顶", slope="FJD1 防雨顶")
SIDE = dict(front="前", back="后", left="左", right="右")
FOLD_CLEARANCE = 3

# Geometry adapters and the material assignment are independent. Only mapped
# assemblies can enter a temporary trial. A family tag never opts old jobs in.
TRIAL_MODELS = {CODES["weld"]: frozenset(("AE-101", "AE-202"))}


def supports(item, model):
    code = item.get("code")
    return (model in TRIAL_MODELS.get(code, ()) and item.get("version") == 1
            and item.get("modelCode") == code and item.get("selectable") is True)


def prepare_plinth(items, model, rule):
    if not rule or model not in ("AE-101", "AE-202"):
        return
    for key, item in items.items():
        code = item.get("code")
        if (code in (CODES["base"], CODES["cover"]) and item.get("version") == rule["modelVersion"]
                and item.get("modelCode") == code and item.get("selectable") is True
                and "AE-101" in item["targets"]):
            items[key] = dict(item, plinthTrial=True, targets=list(dict.fromkeys([*item["targets"], model])))


def prepare_trial(items, info, key, model):
    item = items.get(key)
    need(item and supports(item, model) and info["cabinetIndex"].get(model, {}).get("active"),
         "该柜型尚无可用的试装模型或安装基准，请核对物料版本。", 409)
    # Change a request-local inventory only. Preserve the SKU, model and all pricing rules.
    items[key] = dict(item, targets=list(dict.fromkeys([*item["targets"], model])))


def cabinet_install(part, model):
    """Only an explicit, validated local project choice may carry an unlisted part."""
    placement = part.get("cabinetMount")
    if placement is None:
        return None
    need(isinstance(placement, dict) and set(placement) in ({"model", "moves"}, {"model", "roofRevision"})
         and placement["model"] == model and model in TRIAL_MODELS.get(part.get("code"), ())
         and part.get("version") == 1 and part.get("perUnit") == 1 and not part.get("fitOverrides")
         and not part.get("placement"), "本柜试装物料、柜型或版本已变化，请重新试装。", 409)
    if "roofRevision" in placement:
        need(type(placement["roofRevision"]) is int and placement["roofRevision"] == 2,
             "本柜仅支持已核对的防雨顶 R2 试装版。", 409)
        return placement
    moves = placement["moves"]
    need(isinstance(moves, dict) and set(moves) <= {"0"}, "请只调整本柜的一个防雨顶。")
    if moves:
        pose = moves["0"]
        need(isinstance(pose, list) and len(pose) == 6 and
             all(type(v) in (int, float) and -5000 <= v <= 5000 for v in pose[:3]) and
             all(type(v) is int for v in pose[3:]) and pose[2:5] == [0, 0, 0] and pose[5] in (0, 2),
             "请保持防雨顶贴合柜顶，仅允许平移和前后调转。")
    return placement


def mm(value):
    return float(Decimal(str(value)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP))


def height_setting(value):
    try:
        result = mm(value) if type(value) in (int, float) and value > 0 and isfinite(value) else 0
    except (OverflowError, InvalidOperation):
        result = 0
    need(result > 0, "请输入有效的底座高度。")
    return result


def depth_setting(value):
    need(type(value) is dict and set(value) == {"anchor", "depth"} and
         value["anchor"] in ("back", "center", "front") and type(value["depth"]) in (int, float)
         and 0 < value["depth"] <= 5000 and mm(value["depth"]) > DEPTH["minimumExclusive"],
         f'请选择定位基准，底座进深须大于 {DEPTH["minimumExclusive"]} mm。')
    return dict(anchor=value["anchor"], depth=mm(value["depth"]))


def base_size_choice(value):
    # Older preferences contain only "standard" or "back:230". Keep those
    # values, with an optional independent @height for a non-standard frame.
    match = isinstance(value, str) and re.fullmatch(
        r"(standard|(?:back|center|front):[0-9]{1,4}(?:\.[0-9]{1,2})?)(?:@([0-9]+(?:\.[0-9]{1,2})?))?", value)
    need(match, "请核对底座高度和进深。")
    size = dict(height=DEFAULT["height"])
    depth, height = match.groups()
    if height:
        size["height"] = height_setting(float(height))
    if depth != "standard":
        anchor, length = depth.split(":")
        size["baseDepth"] = depth_setting(dict(anchor=anchor, depth=float(length)))
    return size


def options(raw):
    need(isinstance(raw, dict) and raw.keys()-{"approved", "heightOverride", "windowOrder", "windows", "baseDepth"} == DEFAULT.keys(), "请核对底座与防雨顶设置。")
    def dim(v, lo, hi):
        need(type(v) in (float, int) and lo <= v <= hi, "底座或防雨顶尺寸超出范围。")
        return mm(v)
    sides = raw["sides"]
    need(isinstance(sides, list) and len(sides) == 4 and all(k in sides for k in SIDE), "请核对盖板安装面。")
    result = dict(sides=sides[:], height=height_setting(raw["height"]))
    if "baseDepth" in raw:
        result["baseDepth"] = depth_setting(raw["baseDepth"])
    if "windows" in raw:
        windows = raw["windows"]
        need(type(windows) is list and len(windows) <= 4, "底座每面最多一个开口。")
        result["windows"] = []
        for cut in windows:
            need(type(cut) is dict and set(cut)-{"automatic"} == {"side", "u", "v", "width", "height"}
                 and type(cut.get("automatic", False)) is bool
                 and type(cut["side"]) is str and cut["side"] in SIDE
                 and not any(q["side"] == cut["side"] for q in result["windows"]), "请检查底座开口面。")
            result["windows"].append(dict(side=cut["side"], **{k:dim(cut[k], .01, 5000)
                                                   for k in ("u", "v", "width", "height")}))
            if cut.get("automatic"):
                result["windows"][-1]["automatic"] = True
    if "windowOrder" in raw:
        need(type(raw["windowOrder"]) is bool, "盖板窗口顺序无效。")
        if raw["windowOrder"]:
            result["windowOrder"] = True
    if "heightOverride" in raw:
        need(type(raw["heightOverride"]) is bool, "底座高度来源无效。")
        if raw["heightOverride"]:
            result["heightOverride"] = True
    result["weldRear"] = dim(raw["weldRear"], 0, 20)
    result["slopeRear"] = dim(raw["slopeRear"], 0, 30.1)
    for key in ("base", "weld", "slope"):
        z = raw[key]
        need(isinstance(z, dict) and z.keys() == DEFAULT[key].keys() and type(z["drill"]) is bool, "请核对安装孔。")
        result[key] = dict(across=dim(z["across"], -5000, 5000), along=dim(z["along"], -5000, 5000),
                           drill=z["drill"], diameter=dim(z["diameter"], *((8, 12) if key == "base" else (6, 9))))
    if "approved" in raw:
        tag = raw["approved"]
        need(isinstance(tag, str) and len(tag) <= 64, "请重新核对孔位。")
        result["approved"] = tag
    return result


def shape(key, w, d, height):
    # Width, depth, height and centre-to-centre pitches. Keep the folds and overhangs constant.
    if key == "base":
        mount = AE_PROFILE["baseMount"]
        depth = d-DEPTH["deduction"]
        return w-1, depth, height, w-mount["pitchXDeduction"], depth-2*DEPTH["endInset"], 0
    if key == "weld":
        return w+10, d+20, 25+(d+20)*25/270, w-41, d-130, 0
    return w+60, d+30.1, 60, w-30, d-90, 20.05


def footprint(hole, u, v):
    if hole["type"] == "circle":
        return hypot(u-hole["u"], v-hole["v"]) - hole["diameter"]/2
    return hypot(max(0, abs(u-hole["u"])-hole["width"]/2), max(0, abs(v-hole["v"])-hole["height"]/2))


def near_fold(w, d, wrap, u, v, diameter):
    return min(u, w-2*wrap-u, v, d-22.6-wrap-v) < diameter/2+FOLD_CLEARANCE


def review_plate(sheet, key):
    # Use the very same fold envelope for a library trial and a local cabinet.
    fixing = sheet.get("fixingPlan") or {}
    spec = sheet["spec"]
    wrap = fixing.get("wrap", spec["thickness"])
    w, d = spec["width"], spec["depth"]
    for part in fixing.get("outfit", {}).get("parts", []):
        if part["item"] == key:
            return dict(width=round(w-2*wrap, 4), depth=round(d-22.6-wrap, 4), clearance=FOLD_CLEARANCE,
                        conflicts=[i for i, p in enumerate(part["points"])
                                   if near_fold(w, d, wrap, p["u"], p["v"], p["diameter"])])


def installation_check(sheet, key):
    layout = sheet.get("fixingPlan") or {}
    part = next((p for p in layout.get("outfit", {}).get("parts", []) if p["item"] == key), None)
    warnings = list(layout.get("issues", []))
    if not sheet.get("reviewPlate") or not part or part.get("invalid") or len(part.get("points", [])) != 4:
        warnings.append("缺少完整的四孔安装基准")
    if conflicts := (sheet.get("reviewPlate") or {}).get("conflicts"):
        warnings = [w for w in warnings if w != LABEL[part["kind"] if part else "weld"]+"孔过于靠近折边"]
        warnings.append("、".join(str(i+1) for i in conflicts)+" 号孔靠近折边")
    # The project preview reports nearby hand-drilled openings in its audit,
    # separate from the layout. Do not silently waive these for a new placement.
    for finding in sheet.get("holeFindings", []):
        if finding.get("face") == (part["face"] if part else "top") and finding.get("code") == "outfit":
            warnings.append(finding["point"]+" · "+finding["title"])
    return list(dict.fromkeys(warnings))


def fit_fasteners(rule, part, local_xy, kit, spec, wrap, manual, notes):
    """Attach to the existing four bores, after freezing the independent drill approval."""
    floor = part["kind"] == "base"
    model = rule["base" if floor else "roof"]
    bolt, points = model["bolt"], part["points"]
    name = LABEL[part["kind"]]
    names = {model["name"]} if floor else {model["name"], "M6 不锈钢螺栓及防水垫圈"}
    if (len(points) != rule["count"] or kit["perUnit"] != len(points) or kit["name"] not in names
            or any(p.get("detached") for p in points)):
        notes.append(name+"自定义安装点或紧固件未匹配标准四点组件")
        return []
    # The host is transformed once in Three.js. Keep a separate copy of its sketch anchors.
    problems = []
    gauge = part["gauge"]
    seat = 0 if floor else model["seal"]["seat"]
    protrusion = mm(bolt["length"]-gauge-seat)
    contact = bolt["flats"] if floor else model["seal"]["contact"]
    clearance = min(mm((p["diameter"]-bolt["diameter"])/2) for p in points)
    if clearance <= 0 or any(p["diameter"] >= contact for p in points):
        problems.append(name+"螺栓通孔或承压面尺寸不符")
    radius = max(bolt["flats"]/3**.5, model.get("seal", {}).get("outer", 0)/2)
    for i, pt in enumerate(points, 1):
        u, v = pt["u"], pt["v"]
        if near_fold(spec["width"], spec["depth"], wrap, u, v, radius*2):
            problems.append(f"{name}第{i}处螺栓头靠近柜体折边")
        if any(q["face"] == part["face"] and q["id"] != pt.get("holeId") and
               footprint(q, u, v) < radius for q in manual):
            problems.append(f"{name}第{i}处紧固件与相邻孔重叠")
    if min(part["pitchX"], part["pitchY"]) < 2*radius:
        problems.append(name+"螺栓头相互重叠")
    fit = part["hardware"] = dict(model=model, local=local_xy, clearance=clearance, tip=protrusion,
                                  revision=rule["revision"], pending=rule["pending"])
    if floor:
        cage = model["cage"]
        # The cabinet bottom stays at Z=0. An installed clip bridges the gap
        # between that plane and the return. R1 snapshots used a flush return.
        lip = model.get("flangeGauge", 2)
        drop = model.get("seatDrop", 0)
        gap = mm(drop - cage["gauge"])
        installed = cage.get("installedHeight")
        if installed is not None:
            part["baseDrop"] = drop
            fit["seatGap"] = gap
            if gap < 0:
                problems.append(f"底座 M8 卡舌与柜底重叠 {-gap:g} mm")
            elif gap > 0:
                problems.append(f"底座 M8 卡舌距柜底 {gap:g} mm，未贴合")
            if installed < cage["nutHeight"] + 2*cage["gauge"] or installed + 2*lip >= part["height"]:
                problems.append("底座 M8 卡笼安装高度不足或碰到底边")
        edge = (part["depth"]-part["pitchY"])/2
        inset = (part["width"]-part["pitchX"])/2
        pair = part.get("members")
        flange = min(mount_base_rule.member_on(pair, side)["flange"] for side in ("front", "back")) if pair else 50
        free = min(edge-lip, flange-edge)-cage["envelope"]/2
        fit.update(neckGap=mm((cage["square"]-cage["neck"])/2), tabOverlap=mm(max(0, min(gauge, -gap))),
                   threadOut=mm(protrusion-drop-lip-cage["gauge"]-cage["nutHeight"]),
                   edgeGap=mm(min(free, (inset-edge-(cage["width"]+cage["envelope"])/2)/2**.5)))
        if not cage["min"] <= lip <= cage["max"] or fit["neckGap"] < 0 or fit["edgeGap"] < 0:
            problems.append("底座卡扣螺母超出方孔或碰到翻边")
        if fit["threadOut"] < 0 or protrusion >= drop+part["height"]-lip:
            problems.append("底座螺栓未穿透螺母或碰到底边")
        if installed is not None:
            notes.append("底座 M8 · 螺栓长度、锁紧方式和卡舌实际压缩量待核")
        else:
            notes.append(f"底座 M8 · 卡舌与柜底名义重叠 {fit['tabOverlap']:g} mm，需核对让位、螺栓长度和锁紧方式")
    else:
        if part["kind"] == "weld":
            slope = (part["height"]-part.get("low", 25))/part["depth"]
            skin = part.get("structure", {}).get("skin", part.get("skin", 1.5))
            underside = part.get("low", 25)-part.get("roofSeat", {}).get("drop", 0)-skin*hypot(1, slope)
            # Check the entire bolt radius against the low side of the inclined sheet.
            fit["skinGap"] = mm(min(underside+(y-part["front"]-bolt["diameter"]/2)*slope-protrusion
                                    for x, y in local_xy))
            if fit["skinGap"] < 0:
                problems.append(f"防雨顶 M6 杆端与坡面重叠 {-fit['skinGap']:g} mm")
        if protrusion <= part.get("supportGauge", 1.5):
            problems.append(name+"螺栓未穿过固定板")
        notes.append(name+" M6 · 长度、固定板锁紧和防水密封待核")
    if any(p["source"] == "off" for p in points):
        notes.append(name+"安装孔未开，紧固件仅作定位")
    kit.update(specification=f"M{bolt['diameter']}×{bolt['length']} · 试装",
               pending=rule["pending"], owner=part["item"], unit="套")
    return problems


def arrange(groups, spec, config, stock, wrap, manual, stations, available, *, wall_offset, installed=(), window_rule=None, fastener_rule=None):
    w, h, d = (spec[k] for k in ("width", "height", "depth"))
    mirrored = spec["hinge"] == "right"
    setup = config.setdefault("outfit", options(DEFAULT))
    base = bool(groups["base"])
    specified = spec.get("baseHeight", 0) if base else 0
    if specified and not setup.get("heightOverride"):
        setup["height"] = height_setting(specified)
    count = sum(r["perUnit"] for r in groups["cover"])
    fasteners = []
    parts, pending, issues, notes, kits = [], [], [], [], []
    windows = setup.get("windows")
    linked = windows is not None and (window_rule or {}).get("revision", 0) >= 2
    if windows is not None and (count != len(windows) or not base):
        issues.append("底座开口与配套盖板数量不一致，请重新选配")
    if spec["model"] != "AE-101":
        for kind, code in CODES.items():
            if spec["model"] == "AE-202" and kind in ("base", "cover") and windows is not None:
                continue
            if groups[kind] and spec["model"] not in TRIAL_MODELS.get(code, ()):
                issues.append(LABEL[kind]+"仅用于 AE-101")
    if groups["weld"] and groups["slope"]:
        issues.append("两款防雨顶只能选一种")
    if count and not base:
        issues.append("盖板需要底座")
    if count > 4 or count != int(count) or len(groups["cover"]) > 1:
        issues.append("每面一块盖板，最多四块")
    frame_height = setup["height"] if base else 0
    roof_height = 0
    for key in ("base", "weld", "slope"):
        if not groups[key]:
            continue
        row = groups[key][0]
        floor = key == "base"
        face = "bottom" if floor else "top"
        name = LABEL[key]
        settings = setup[key]
        dia = settings["diameter"]
        bw, bd, bh, px, py, offset = shape(key, w, d, frame_height)
        params = row.get("mountEdition", {}).get("parameters") if key == "weld" else None
        roof_revision = row.get("mountEdition", {}).get("roofRevision") if key == "weld" else None
        if roof_revision:
            # A pinned trial owns its seat, hole pattern and placement. Ignore
            # legacy deltas without rewriting the draft's other outfit settings.
            settings = dict(DEFAULT["weld"], diameter=params["diameter"], drill=False)
            dia = settings["diameter"]
        extra, faults, invalid = {}, [], False
        rear = 0 if floor else DEFAULT["weldRear"] if roof_revision else setup[key+"Rear"]
        left = (w-bw)/2
        plinth = row.get("mountEdition", {}).get("plinth") if floor else None
        custom = setup.get("baseDepth") if floor else None
        if custom:
            # Reuse the weldment solver so a project override preserves member
            # geometry, width and the pinned mounting edition. Never scale holes.
            plinth = dict(plinth or mount_base_rule.defaults(), y=custom["anchor"], sample=False,
                          depth=dict(mode="fixed", value=custom["depth"]),
                          pitchY=dict(mode="inset", value=DEPTH["endInset"]))
            settings["along"] = 0
            if custom["depth"] > d:
                faults.append(f'底座进深 {custom["depth"]:g} mm 超过柜深 {d:g} mm，请缩短底座或恢复随柜深')
                invalid = True
        if plinth:
            bw,bd,bh,px,py,left,start = mount_base_rule.resolve(
                plinth,w,d,(bw,bd,bh,px,py,offset),mm,
                local_height=bool(linked or specified or setup.get("heightOverride") or setup["height"]!=DEFAULT["height"]))
            frame_height=bh
            extra["left"]=left
            rear=start+bd-d
            problem=mount_base_rule.envelope(bw,bd,bh,mm(px+settings["across"]),mm(py+settings["along"]))
            if "members" in plinth:
                extra["members"]=plinth["members"]
                problem=problem or mount_base_rule.member_clearance(plinth["members"],bw,bd,bh,mm(py+settings["along"]),
                                                                    stock_windows=windows is None)
            if problem:
                faults.append(problem)
                invalid=True
        if params:
            fitted, faults, invalid = mount_parameters.roof(params, spec, mm)
            left = fitted["left"]
            bw, bd, bh, px, py = (fitted[k] for k in ("width", "depth", "height", "pitchX", "pitchY"))
            # Project settings are explicit deltas from the standard installation.
            rear = mm(fitted["front"]+bd-d+rear-DEFAULT["weldRear"])
            if dia == DEFAULT["weld"]["diameter"]:
                dia = params["diameter"]
            extra = {k: fitted[k] for k in ("left","low","skin","supportGauge","supportLength")}
            extra["kit"] = params["kit"]
            extra["kitQty"] = params["quantity"]
            if roof_revision:
                extra["roofRevision"] = roof_revision
            for other in installed:
                if other["id"] in params["excludes"]:
                    faults.append("与"+other["name"]+"互斥")
        nested = row.get("mountEdition", {}).get("roofKit") if key == "weld" else None
        drawing = nested and nested.get("schema")==2
        seated = drawing and nested.get("seat") == "plate"
        if drawing:
            import roof_drawing
            bh = roof_drawing.envelope(nested["rules"], bd, bh, extra, mm)
        px, py = mm(px+settings["across"]), mm(py+settings["along"])
        front = mm(d+rear-bd)
        cx, cy = (left+bw/2 if params or plinth else w/2), front+bd/2+offset
        independent = key == "weld" and row.get("mountEdition", {}).get("placement", {}).get("kind") == "panel"
        if not floor and not independent and not seated:
            roof_height = max(roof_height, bh)
        gauge = stock.get(face, {}).get("thickness", spec["thickness"])
        p = dict(kind=key, item=row["id"], index=0, width=mm(bw), depth=mm(bd), height=mm(bh),
                 pitchX=px, pitchY=py, front=front, face=face, gauge=mm(gauge), points=[], issue="", warning="", **extra)
        if floor and windows is not None:
            p["windows"] = windows
            if linked:
                # Keep the pitch on the frozen plan, never in the user-editable cuts.
                offset = 2 * window_rule["cornerOffset"]
                p["windows"] = [dict(q, pitch=[mm(q["width"]+offset), mm(q["height"]+offset)]) for q in windows]
                p["windowRevision"] = window_rule["revision"]
        parts.append(p)
        def fail(text):
            p["issue"] = p["issue"] or text
            if text not in issues:
                issues.append(text)
        for fault in faults:
            fail(fault)
        if invalid:
            p["invalid"] = True
            continue
        if len(groups[key]) != 1 or row["perUnit"] != 1:
            fail(name+"每台只能安装一件")
        minimum = {"base": (431, 225), "weld": (330, 238), "slope": (350, 220)}[key]
        if w < minimum[0] or d < minimum[1]:
            fail(f"{name}试装需要柜宽 ≥ {minimum[0]}、深 ≥ {minimum[1]} mm")
            p["invalid"] = True
            continue
        if drawing:
            p["holeDiameter"] = dia
            turn = mount_editions.move(row)[5]
            structure = p["structure"] = roof_drawing.resolve(p,nested["rules"],turn)
            if seated and not independent:
                p["roofSeat"] = roof_drawing.plate_seat(p, w, d, turn, mm)
                roof_height = max(roof_height, bh - p["roofSeat"]["drop"])
            if settings["across"] or settings["along"]:
                structure["issues"].append("本柜有手动孔距调整，请先核对与固定板的关系")
            if structure["pending"]:
                fail("未定义随动 · "+"、".join(structure["pending"]))
                p["invalid"] = True
                continue
            px,py = p["pitchX"],p["pitchY"] = [mm(v[1]-v[0]) for v in (structure["xs"],structure["ys"])]
            for problem in structure["issues"]:
                fail(problem)
            if structure["issues"]:
                # Invalid features cannot supply a drill pattern, even in preview.
                p["invalid"] = True
                continue
        elif nested:
            import mount_roof_kit
            p["holeDiameter"] = dia
            p["structure"] = mount_roof_kit.resolve(p, nested["rules"], mount_editions.move(row)[5])
            for problem in p["structure"]["issues"]:
                fail(problem)
        if floor:
            # The M8 cage nuts sit in 14 mm square openings on the 50 mm return.
            if not (100 <= px <= bw-100 and 20 <= bd-py <= 80):
                fail("底座方孔超出翻边")
            if any(s["kind"] == "wall" for s in stations):
                p["warning"] = "底座与壁挂组合，核对离墙和落地空间"
        else:
            if key == "weld" and not (50 <= px <= bw-34 and 30 <= py <= bd-75):
                fail("孔距超出顶盖固定板")
            elif params and not drawing and (py > extra["supportLength"]-27 or px > bw-36):
                fail("固定板超出顶盖或孔距超出固定板")
            if key == "slope" and not (15 <= bw-px <= 92 and 30 <= py <= bd-60):
                fail("孔距超出 FJD1 翻边")
            if independent:
                # A new carrier has no inherited machining plan. Keep the
                # generated cover, stock and exclusions, never drill its old plate.
                import mount_canopy
                parts.pop()
                mount_canopy.rebuild(row, p, spec)
                kits.append(dict(name=params["kit"], perUnit=params["quantity"]) if params else
                            dict(name="M6 不锈钢螺栓及防水垫圈", perUnit=4))
                continue
            for anchor in stations:
                if anchor["kind"] == "ring":
                    fail("防雨顶遮挡吊环，请移除吊环或防雨顶")
                    anchor["issue"] = anchor["issue"] or "吊环与防雨顶重叠"
                elif rear > wall_offset:
                    p["warning"] = f"后檐超出挂耳贴墙面 {mm(rear-wall_offset):g} mm，请缩小后伸量"
                elif rear > 0 and not anchor.get("wallSeat", {}).get("horizontal") and anchor["z"]+47 > h and not p["warning"]:
                    p["warning"] = "上方挂耳靠近后檐，核对离墙空间"
        if p["warning"]:
            notes.append(p["warning"])
        kits.append(dict(name=params["kit"], perUnit=params["quantity"]) if params else
                    dict(name="M8 紧固件及卡扣螺母" if floor else "M6 不锈钢螺栓及防水垫圈", perUnit=4))
        dx, dy, _, _, _, turn = mount_editions.move(row)
        # Coordinates in the unturned roof sketch. Apply the parent pose exactly once.
        xs = [left+x for x in structure["xs"]] if drawing else (cx-px/2, cx+px/2)
        ys = [front+y for y in structure["ys"]] if drawing else (cy-py/2, cy+py/2)
        if fastener_rule:
            fasteners.append((p, [[mm(x), mm(y)] for y in ys for x in xs], kits[-1]))
        for vy in ys:
            for vx in xs:
                x, y = vx, vy
                if dx or dy or turn:
                    rx, ry = mount_editions.rotate(vx-cx, vy-front-bd/2, turn)
                    x, y = cx+rx+dx, front+bd/2+ry+dy
                u, v = mm((w-x if mirrored else x)-wrap), mm(d-wrap-.1-y)
                a = dict(x=mm(x), y=mm(y), u=u, v=v, diameter=dia, source="preview" if settings["drill"] else "off")
                p["points"].append(a)
                if row.get("mountEdition", {}).get("sites"):
                    a.update(source="off", detached=True)
                    continue
                if near_fold(w, d, wrap, u, v, dia):
                    fail(name+"孔过于靠近折边")
                for hole in manual:
                    if hole["face"] != face:
                        continue
                    gap = footprint(hole, u, v)
                    if (hole["type"] == "circle" and abs(hole["diameter"]-dia) < .001 and
                            hypot(u-hole["u"], v-hole["v"]) < .001 and a["source"] != "manual"):
                        a.update(source="manual", holeId=hole["id"])
                    elif gap <= dia/2+1 and not hole_checks.allow(
                            hole,"outfit","靠近"+name+"安装孔",[dia,settings["drill"]],at=(u,v),gap=gap-dia/2,limit=1,target="assembly"):
                        fail(name+"与孔位 "+hole["id"]+" 冲突")
                if a["source"] == "preview":
                    pending.append((face, a))
        if floor and not row.get("mountEdition", {}).get("sites"):
            # Preserve the clear central cable entry. Check manual and imported profile envelopes too.
            for hole in manual:
                if hole["face"] != "bottom" or any(a.get("holeId") == hole["id"] for a in p["points"]):
                    continue
                x, y = hole["u"]+wrap, d-wrap-.1-hole["v"]
                tx,ty=(w-x if mirrored else x),y
                ax,ay=(cx+dx,cy+dy) if plinth else (w/2,(d+20)/2)
                hx,hy=mount_editions.rotate(tx-ax,ty-ay,-turn if plinth else 0)
                rx,ry=(hole.get(k,hole.get("diameter",0))/2 for k in ("width","height"))
                if plinth and turn%2:
                    rx,ry=ry,rx
                pair=p.get("members")
                edge=[mount_base_rule.member_on(pair,s)["flange"] for s in ("left","right","front","back")] if pair else [50]*4
                if (-hx+rx>bw/2-edge[0] or hx+rx>bw/2-edge[1] or
                        -hy+ry>bd/2-edge[2] or hy+ry>bd/2-edge[3]):
                    basis=[bw,bd,wrap]+([ax,ay,turn] if plinth else [])
                    if edge!=[50]*4:
                        basis.extend(edge)
                    if hole_checks.allow(hole,"base","底座翻边遮挡开口",basis,target="assembly"):
                        continue
                    p.setdefault("blocked", []).append(hole["id"])
                    fail("底座翻边遮挡底部开口 "+hole["id"])
    seats = []
    if base and groups["cover"] and not any(p.get("invalid") for p in parts if p["kind"]=="base"):
        child, host = groups["cover"][0], groups["base"][0]
        target = child.get("mountEdition", {}).get("placement")
        order = setup["sides"][:]
        if target:
            need(target["kind"] == "window" and (target["parent"], target["version"]) ==
                 (host["id"], host.get("modelVersion")), "底座版本或配套已变化，请重新选择盖板安装面。", 409)
            # A per-project window order wins. The library default rotates the other instances
            # into the vacated seats without assigning a window twice.
            if not setup.get("windowOrder") and order == DEFAULT["sides"]:
                i = order.index(target["side"])
                order[0], order[i] = order[i], order[0]
        preview_side = child.get("mountEdition", {}).get("_previewSeat")
        if preview_side:
            order = [preview_side]
        parent = next(p for p in parts if p["kind"] == "base")
        import mount_window_cover as covers
        preview = host.get("mountEdition", {}).get("_trialWindows")
        rule = child.get("mountEdition", {}).get("windowRule", covers.DEFAULT)
        turn = mount_editions.move(host)[5]
        if preview:
            order, rule = preview["seats"], preview["rule"]
            need(len(order) == count, "盖板试装数量与窗口不一致。")
        if windows is not None:
            order = [cut["side"] for cut in windows]
            if linked:
                margin = window_rule["coverMargin"]
                rule = dict(mode="window", x=margin, y=margin, thickness=window_rule["coverGauge"])
        for i, side in enumerate(order[:int(count)]):
            width, height, gauge, seat, faults = covers.seating(
                parent, side, rule, (target or {}).get("clearance", 0), mm)
            seat["facing"] = covers.SIDES[(covers.SIDES.index(side)+turn) % 4]
            problems = [SIDE[seat["facing"]]+"盖板"+reason for reason in faults]
            issues.extend(problems)
            parts.append(dict(kind="cover", item=child["id"], index=i, side=side, width=width,
                              **({"parent": host["id"]} if target or "left" in parent else {}),
                              **({"frame":{k:parent[k] for k in ("width","depth","left","front")}} if "left" in parent else {}),
                              height=height, depth=gauge, face="bottom", points=[], issue=" · ".join(problems), warning=""))
            seats.append((parts[-1], dict(seat, host=host["id"], version=host.get("modelVersion"))))
    # Approval belongs to the engineering draft. It cannot be inherited from a default or a sales edit.
    inputs = [mm(w), mm(h), mm(d), spec["hinge"], mm(wrap), parts,
              [a for a in manual if a["face"] in ("top", "bottom")]]
    token = hashlib.sha256(json.dumps(inputs, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    # Purely descriptive links must not invalidate an existing hole approval.
    for cover, seat in seats:
        # Pre-parametric bases can already be moved or turned. Supply their
        # mounting frame too, without changing historical hole-token inputs.
        cover.update(seat=seat, parent=seat["host"])
        if "frame" not in cover:
            cover["frame"] = dict(width=parent["width"], depth=parent["depth"],
                                  left=(w-parent["width"])/2, front=parent["front"])
    for parent, anchors, kit in fasteners:
        for issue in fit_fasteners(fastener_rule, parent, anchors, kit, spec, wrap, manual, notes):
            parent["issue"] = parent["issue"] or issue
            if issue not in issues:
                issues.append(issue)
        if "baseDrop" in parent:
            # The spacer changes the assembly envelope, never the cut sheet
            # dimensions, the window's local coordinates, or the bore approval.
            frame_height += parent["baseDrop"]
            for cover, seat in seats:
                if seat["host"] == parent["item"]:
                    cover["baseDrop"] = parent["baseDrop"]
    approved = bool(pending) and not issues and setup.get("approved") == token
    cuts = []
    if approved:
        for face, a in pending:
            a.update(source="new", holeId=next(available))
            cuts.append(dict(id=a["holeId"], type="circle", face=face, u=a["u"], v=a["v"], diameter=a["diameter"]))
    return dict(parts=parts, kits=kits, notes=notes, token=token, approved=approved, pending=bool(pending) and not approved,
                totalHeight=mm(h+frame_height+roof_height), fixedHeight=False), cuts, issues


def describe(outfit):
    labels = []
    for p in outfit["parts"]:
        if p["kind"] == "cover":
            size = f' {p["width"]:g}×{p["height"]:g} mm' if p.get("seat", {}).get("mode") == "window" else ""
            labels.append(SIDE[p.get("seat", {}).get("facing", p["side"])]+"盖板"+size)
        else:
            state = "不开孔" if all(pt["source"]=="off" for pt in p["points"]) else "待核孔" if outfit["pending"] else "已核孔"
            if p.get("windowRevision"):
                state = "柜底"+state
            start = f' · 前缘 {p["front"]:g} mm' if p["face"] == "top" else ""
            labels.append(f'{LABEL[p["kind"]]} {p["width"]:g}×{p["height"]:g}×{p["depth"]:g} mm{start} · '
                          f'孔距 {p["pitchX"]:g}×{p["pitchY"]:g} · {state}')
    return "，".join(labels)
