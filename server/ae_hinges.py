"""AE hinge datums for new revisions. Coordinates are measured up from the cabinet bottom."""
import math
from hashlib import sha256
import json

import ae_linkage
import engineering_openings
from workspace_common import need

HINGE = "30209000001"
TUBE = "30209000002"
ENDS = ("hingeTop", "hingeBottom")
PITCH = 17.5
FRAME_X = 10.5


def options(raw):
    if raw is None:
        return None
    need(isinstance(raw, dict) and set(raw)-{"confirmed"} == set(ENDS), "请同时设置上下铰链边距。")
    config = ae_linkage.settings({k: raw[k] for k in ENDS})
    token = raw.get("confirmed", "")
    need(isinstance(token, str) and len(token) <= 64, "请核对铰链管焊接确认。")
    return {k: config[k] for k in ENDS} | ({"confirmed": token} if token else {})


def positions(height, count, top, bottom):
    """Never round the step before distributing the two end datums."""
    if count == 1:
        return [height/2]
    return [round(bottom + (height - bottom - top)*i/(count-1), 6) for i in range(count)]


def owned(row, code):
    return (row["code"] == code and row.get("modelCode") == "AE-PUR-"+code
            and row.get("modelVersion") == 1 and not (row.get("fitting") or {}).get("revision"))


def plan(sheet, override=None):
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
    return dict(version=1, count=count, tubeCount=purchased, top=top, bottom=bottom,
                levels=levels, issue=problem)


def review(layout, spec, stock, override=None, structure=None):
    if not layout or not layout["tubeCount"] or layout["issue"]:
        return layout
    # A different stock selection, door hand, set of stations or quantity needs a new review.
    key = [spec["model"], spec["hinge"], *[float(spec[k]) for k in ("width","height","depth")],
           stock, layout["levels"], int(layout["tubeCount"]), layout["version"]]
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
    if layout.get("confirmed"):
        payload["hingeSettings"]["confirmed"] = layout["check"]
    if layout["issue"] or layout.get("check") and not layout["confirmed"]:
        need(initial, layout["issue"] or "请技术岗在三维装配中确认 25 mm 铰链管焊接贴合，门板不开槽。")
        return
    params = payload["parameters"]
    params.update(openingGeometry=engineering_openings.MATERIAL_INTERSECTION,
                  hingeMachining={k: layout[k] for k in ("version", "tubeCount", "levels")})
    if layout["tubeCount"]:
        params["hingeMachining"]["seated"] = True


def describe(layout):
    if not layout:
        return "原图模板"
    if layout["issue"]:
        return layout["issue"]
    if not layout["count"]:
        return "无铰链"
    return (f'{layout["count"]:g} 个 · 上 {layout["top"]:g} / 下 {layout["bottom"]:g} mm'
            f' · 选购 25 mm 管 {layout["tubeCount"]:g} 件' +
            ((" · 已确认贴合" if layout.get("confirmed") else " · 待核对凸焊") if layout["tubeCount"] else ""))


def verify_mesh(model, params):
    machining = params.get("hingeMachining")
    if not machining:
        return
    levels = machining["levels"]
    parts = model["parts"]
    double = params["configuration"]["kind"] == "double"
    for side in (["door", "door_right"] if double else ["door"]):
        tubes = sorted((p for p in parts if p["id"].startswith("hinge_") and p["group"] == side),
                       key=lambda p: p["bounds"][0][2])
        if len(tubes) != len(levels):
            raise ValueError("铰链管数量与本版清单不符")
        for index, (tube, z) in enumerate(zip(tubes, levels)):
            slot = index*2+int(side == "door_right") if double else index
            length = 25 if slot < machining["tubeCount"] else 21.2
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
    for x in (FRAME_X, params["width"]-FRAME_X):
        for center in levels:
            for z in (center-PITCH/2,center+PITCH/2):
                for y in (20,20+thickness):
                    if sum(abs(v-y)<.01 and abs(math.hypot(u-x,w-z)-2.5)<.01 for u,v,w in vertices)<4:
                        raise ValueError("围板铰链孔未完整贯穿")
