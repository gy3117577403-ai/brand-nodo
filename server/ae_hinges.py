"""AE hinge datums for new revisions. Coordinates are measured up from the cabinet bottom."""
import math
from hashlib import sha256
import json

import ae_linkage
import mount_editions
import engineering_openings
import engineering_hole_checks as hole_checks
from workspace_common import need

HINGE = "30209000001"
TUBE = "30209000002"
ENDS = ("hingeTop", "hingeBottom")
PITCH = 17.5
FRAME_X = 10.5


def options(raw):
    if raw is None:
        return None
    need(isinstance(raw, dict) and set(raw)-{"confirmed", "sides", "middle", "tubeLength"} == set(ENDS), "请同时设置上下铰链边距。")
    config = ae_linkage.settings({k: raw[k] for k in ENDS})
    token = raw.get("confirmed", "")
    need(isinstance(token, str) and len(token) <= 64, "请核对铰链管焊接确认。")
    extra = {}
    if "tubeLength" in raw:
        need(raw["tubeLength"] in (21.2, 25), "铰链管长须为 25 或 21.2 mm。")
        extra["tubeLength"] = raw["tubeLength"]
    if "sides" in raw:
        need(raw["sides"] in ("installed", "both", "none"), "请选择铰链孔的加工侧。")
        extra["sides"] = raw["sides"]
    if raw.get("middle"):
        seq = raw["middle"]
        need(isinstance(seq, list) and len(seq) <= 10 and all(
            type(z) in (int, float) and 0 <= z <= 10000 for z in seq), "中间铰链中心尺寸无效。")
        extra["middle"] = [round(z, 6) for z in seq]
    return {k: config[k] for k in ENDS} | extra | ({"confirmed": token} if token else {})


def positions(height, count, top, bottom):
    """Never round the step before distributing the two end datums."""
    if count == 1:
        return [height/2]
    return [round(bottom + (height - bottom - top)*i/(count-1), 6) for i in range(count)]


def owned(row, code):
    return (row["code"] == code and row.get("modelCode") == "AE-PUR-"+code
            and row.get("modelVersion") == 1 and not (row.get("fitting") or {}).get("revision"))


def plan(sheet, override=None, joint_rule=None):
    spec = sheet["spec"]
    dual = spec["model"] == "AE-202"
    config = {**ae_linkage.DEFAULTS, **sheet["linkage"]["settings"], **(options(override) or {})}
    top, bottom = (config[k] for k in ENDS)
    rows = [r for r in sheet["rows"] if not r["depth"]]
    hinges = [r for r in rows if owned(r, HINGE)]
    tubes = [r for r in rows if owned(r, TUBE)]
    count = sum(r["perUnit"] for r in hinges)
    purchased = sum(r["perUnit"] for r in tubes)
    n = count / (2 if dual else 1)
    problem = ""
    if len(hinges) > 1 or len(tubes) > 1:
        problem = "请核对重复的铰链或铰链管"
    elif n != int(n):
        problem = "双门铰链数量须左右对称"
    elif count and (n < 2 or count > 12):
        problem = "每扇至少 2 个铰链，单台最多 12 个"
    elif n and (spec["height"]-bottom-top < 60*(n-1) or spec["depth"] < 45):
        problem = "铰链间距不足 60 mm 或柜深不足"
    elif purchased > count or purchased != int(purchased):
        problem = "选购铰链管数量不能超过铰链数量"
    levels = [] if problem else positions(spec["height"], int(n), top, bottom)
    sides = config.get("sides")
    if config.get("middle") and len(config["middle"]) == len(levels)-2:
        levels[1:-1] = config["middle"]
        for index, (a, b) in enumerate(zip(levels, levels[1:])):
            if b-a < 60-1e-6:
                problem = f"铰链 {index+1} 与 {index+2} 间距 {b-a:g} mm，至少需要 60 mm"
                break
    layout = dict(version=2 if sides else 1, count=count, tubeCount=purchased, top=top, bottom=bottom,
                  levels=levels, issue=problem)
    if sides:
        layout["sides"] = sides
    if config.get("middle") and len(config["middle"]) == len(levels)-2:
        layout["middle"] = levels[1:-1]
    if not problem and any(r.get("mountEdition", {}).get("moves") for r in hinges+tubes):
        layout["levels"], layout["issue"] = mount_editions.hinge_levels(hinges, tubes, levels, dual, spec["height"])
    if any(r.get("mountEdition", {}).get("sites") for r in hinges+tubes):
        # The unmodified occurrences still use their original station pattern.
        # A changed station may no longer reuse the prior machining approval.
        layout["detached"] = True
    elif count and not layout["issue"]:
        layout["axis"] = dict(ae_linkage.PROFILE["hingeAxis"])
        # A separately purchased tube keeps its original seating approval workflow.
        rule = joint_rule or (sheet.get("hingePlan") or {}).get("joint", {}).get("rule")
        if rule and not purchased:
            length = config.get("tubeLength", rule["defaultLength"])
            layout["joint"] = dict(rule=rule, length=length, manual="tubeLength" in config,
                                   perLeaf=int(n), endGap=round((rule["inside"]-length)/2, 2))
    # A stopped hinge has no joint. Keep its chosen tube length dormant in
    # the draft so a later stock restore can use it again.
    need(not (count or purchased) or "tubeLength" not in config or "joint" in layout,
         problem or "请核对铰链联动规则，已单独采购或独立定位的铰链管不能重复联动。")
    return layout


def review(layout, spec, stock, override=None, structure=None):
    if not layout or layout.get("detached") or not layout["tubeCount"] or layout["issue"]:
        return layout
    # A different stock selection, door hand, set of stations or quantity needs a new review.
    key = [spec["model"], spec["hinge"], *[float(spec[k]) for k in ("width","height","depth")],
           stock, layout["levels"], int(layout["tubeCount"]), layout["version"]]
    if layout.get("sides"):
        key.append(layout["sides"])
    if "axis" in layout:
        key.append(layout["axis"])
    if structure and "door" not in stock and structure["gauge"]["door"] != 2:
        key.append(float(structure["gauge"]["door"]))
    token = sha256(json.dumps(key, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return dict(layout, check=token, confirmed=token==(override or {}).get("confirmed"))


def apply(payload, sheet, override=None, *, initial=False):
    layout = sheet.get("hingePlan")
    if layout is None:
        return
    if override:
        layout = plan(sheet, override)
    layout = review(layout, sheet["spec"], payload.get("sheetStock", {}), override, sheet.get("structurePlan"))
    payload["hingePlan"] = layout
    if "materialBom" in payload:
        payload["materialBom"] = dict(payload["materialBom"], hingePlan=layout)
    payload["hingeSettings"] = dict(hingeTop=layout["top"], hingeBottom=layout["bottom"])
    payload["hingeSettings"].update({k:layout[k] for k in ("sides","middle") if k in layout})
    if not layout["count"] and override and "tubeLength" in override:
        payload["hingeSettings"]["tubeLength"] = override["tubeLength"]
    if layout.get("joint", {}).get("manual"):
        payload["hingeSettings"]["tubeLength"] = layout["joint"]["length"]
    if layout.get("confirmed"):
        payload["hingeSettings"]["confirmed"] = layout["check"]
    if layout["issue"] or layout.get("check") and not layout["confirmed"]:
        need(initial or (hole_checks.model_only() and not layout["issue"]), layout["issue"] or "请技术岗在三维装配中确认 25 mm 铰链管焊接贴合，门板不开槽。")
        return
    params = payload["parameters"]
    params.update(openingGeometry=engineering_openings.MATERIAL_INTERSECTION,
                  hingeMachining={k: layout[k] for k in ("version", "tubeCount", "levels")})
    if layout.get("sides"):
        params["hingeMachining"]["sides"] = layout["sides"]
    if "axis" in layout:
        params["hingeMachining"]["axis"] = layout["axis"]
    if layout["tubeCount"]:
        params["hingeMachining"]["seated"] = True
    if layout.get("joint", {}).get("length") == 25:
        params["hingeMachining"].update(tubeCount=int(layout["count"]), trialSeat=1)


def axis_label(axis):
    return (f'转轴距柜侧边 {axis["edge"]:.2f}、距柜前沿 {axis["front"]:.2f} mm'
            + (f' · 试装上限 {axis["previewLimit"]:g}°' if axis.get("previewLimit") else "")
            + (" · 试装待核" if axis.get("pending") else ""))


def describe(layout):
    if not layout:
        return "原图模板"
    if layout["issue"]:
        return layout["issue"]
    if not layout["count"]:
        return "无铰链"
    mode = {"installed":"仅安装侧", "both":"双侧预留", "none":"不开孔"}[layout.get("sides","both")]
    custom = (" · 中间 " + " / ".join(f"{v:g}" for v in layout["middle"])) if layout.get("middle") else ""
    if layout.get("axis"):
        custom += " · " + axis_label(layout["axis"])
    if joint := layout.get("joint"):
        return (mode+custom+f' · 每扇 {joint["perLeaf"]} 套 · 动铰链管 {joint["length"]:g} mm'
                f' · 两端各 {joint["endGap"]:g} mm · 插销同步 · 试装待核')
    return (mode+custom+" · "+f'{layout["count"]:g} 个 · 上 {layout["top"]:g} / 下 {layout["bottom"]:g} mm'
            f' · 选购 25 mm 管 {layout["tubeCount"]:g} 件' +
            ((" · 已确认贴合" if layout.get("confirmed") else " · 待核对凸焊") if layout["tubeCount"] else ""))


def verify_mesh(model, params):
    machining = params.get("hingeMachining")
    if not machining:
        return
    levels = machining["levels"]
    parts = model["parts"]
    double = params["configuration"]["kind"] == "double"
    axis = machining.get("axis")
    if axis and (len(model.get("hinge") or []) < 2 or
                 math.dist(model["hinge"][:2], (axis["edge"], axis["front"])) > .001):
        raise ValueError("整柜转轴与铰链试装规则不一致")
    for side in (["door", "door_right"] if double else ["door"]):
        tubes = sorted((p for p in parts if p["id"].startswith("hinge_") and p["group"] == side),
                       key=lambda p: p["bounds"][0][2])
        if len(tubes) != len(levels):
            raise ValueError("铰链管数量与本版清单不符")
        for index, (tube, z) in enumerate(zip(tubes, levels)):
            slot = index*2+int(side == "door_right") if double else index
            length = 25 if slot < machining["tubeCount"] else 21.2
            if axis:
                # Check the circular section as well as the declared revolute joint.
                x = params["width"]-axis["edge"] if side == "door_right" else axis["edge"]
                y = axis["front"]
                radius = 4.75 if length == 25 else 4.8
                for r in (radius, radius-1.5):
                    arc = {(u,v) for u,v,_ in tube["vertices"]
                           if (u-x)*(-1 if side == "door_right" else 1) > 0
                           and abs(math.hypot(u-x,v-y)-r) < .005}
                    if len(arc) < 4:
                        raise ValueError("焊接管与铰链转轴不同心")
            a, b = (end[2] for end in tube["bounds"])
            if not math.isclose((a+b)/2,z,abs_tol=.01) or not math.isclose(b-a,length,abs_tol=.01):
                raise ValueError("铰链管与围板孔组未对正")
    wrap = next((r for r in parts if r["id"] == "wrap"), None)
    if not wrap:
        raise ValueError("未找到铰链对应围板")
    # Check both surfaces on the formed part, including the heights of the two bores per station.
    thickness = wrap["thickness"]
    vertices = {(round(x, 4),round(y, 4),round(z, 4)) for x,y,z in wrap["vertices"]
                if abs(y-20)<.01 or abs(y-20-thickness)<.01}
    # Mesh validation precedes the single door reflection.
    mode = machining.get("sides", "both")
    for i, x in enumerate((FRAME_X, params["width"]-FRAME_X)):
        expected = mode != "none" and (i == 0 or double or mode == "both")
        for center in levels:
            for z in (center-PITCH/2,center+PITCH/2):
                for y in (20,20+thickness):
                    exists = sum(abs(v-y)<.01 and abs(math.hypot(u-x,w-z)-2.5)<.01 for u,v,w in vertices)>=4
                    if exists and not expected:
                        raise ValueError("非加工侧仍有铰链孔")
                    if expected and not exists:
                        raise ValueError("围板铰链孔未完整贯穿")
