"""AE depth rails. Keep manual rows separate from derived lighting supports."""
from math import hypot, radians, sin, cos, sqrt, tan

from material_fittings import AE_PROFILE
from workspace_common import need

RULE = AE_PROFILE["railRule"]
KIT = AE_PROFILE["interior"]
LENGTHS = KIT["rails"]


def length(depth):
    span = depth - RULE["deduct"]
    return span if span in RULE["lengths"] else 0


def switched_light_at(depth, controls):
    rule = AE_PROFILE["controlCombinations"]["lightWithSwitch"]
    if (depth == rule["depth"] and controls.get("light", {}).get("enabled")
            and any(leaf.get("sensor") for leaf in controls.get("leaves", ()))):
        return rule["at"]
    return None


def lamp_row(depth, target):
    n = KIT["railColumns"].get(str(int(length(depth))), 0)
    if not n:
        return target
    first = RULE["front"] + KIT["railFirst"]
    index = max(0,min(n-1, int((target-first)/KIT["pitch"]+.5)))
    return first+index*KIT["pitch"]


def match(depth):
    return next((code for code, size in LENGTHS.items() if size == length(depth)), None)


def lamp_positions(spec, settings, manual):
    """Reuse upper supports first. Only missing rails are appended, never persisted as edits."""
    light = settings["structure"]["controls"]["light"]
    width = spec["width"]
    offset = light["offset"]
    span = min(RULE["lampHalfSpan"], ((AE_PROFILE["controls"]["lightSize"][0] if light["original"]
                                     else light["length"])-36)/2)
    if not manual:
        offsets = [offset-span, offset+span]
    else:
        u = manual[0]["across"]
        distance = 2*span
        options = [u+distance, u-distance] if u <= offset else [u-distance, u+distance]
        offsets = [next((x for x in options if abs(x)+KIT["railSpan"]/2 <= width/2-1.5), options[0])]
    return [dict(face="top", across=x, along=0, pair=0) for x in offsets]


def _compatible_model(item):
    # A pinned pre-R2 draft can request lighting before its manual row is
    # included in the BOM. Only reuse the exact asset resolved by at_version.
    return item.get("version") == RULE["modelVersion"] or (
        item.get("version") == 1 and any(v["version"] == 1 and v["asset"] == item.get("asset")
                                         for v in item.get("modelArchive", ())))


def supplement(items, roots, spec, settings):
    """Called on the resolved BOM before material pricing, using validated settings."""
    code = match(spec["depth"])
    if not code:
        return
    candidates = [key for key, m in items.items() if m.get("code")==code and m.get("modelCode")==code
                  and _compatible_model(m) and m.get("selectable")
                  and not m.get("archived") and m.get("mesh") and m.get("applicable",True)
                  and set(m.get("targets",())).intersection((spec["model"],"AE","*"))]
    need(len(candidates)==1, "未找到唯一可用的灯用扩展轨 "+code+"，请核对物料库。")
    key = candidates[0]
    root = roots.get(key, dict(perUnit=0, lockFollower=False, rule=None))
    qty = int(root["perUnit"])
    points = settings.get("interior",{}).get(code,[])[:qty]
    top = [p for p in points if p["face"]=="top"]
    if len(top)>=RULE["lampCount"]:
        return
    added = lamp_positions(spec, settings, top)
    need(qty+len(added)<=12, "顶部照明还需扩展轨，本柜同规格已达上限。")
    roots[key] = dict(root, perUnit=qty+len(added), railLinked=added)


def lamp_tongue_contact(sheet):
    """Test the actual top supports against the MS813 release arc in cabinet coordinates."""
    from ae_door_motion import box, overlaps
    core = sheet.get("structurePlan", {})
    lamp = core.get("config", {}).get("controls", {}).get("light", {})
    if not lamp.get("enabled") or lamp.get("mount") != "rail":
        return False
    parts = sheet.get("fixingPlan", {}).get("interior", {}).get("parts", ())
    rails = [p["bounds"] for p in parts if p["code"] in LENGTHS and p["position"]["face"] == "top"]
    if not rails:
        return False
    spec = sheet["spec"]
    dual = spec["model"] == "AE-202"
    # Match the moving solid in lock-clearance.ts. Both boxes exclude 0.005 mm
    # at each face, so a tangency alone must not change the assembly.
    eps = .005
    model = AE_PROFILE["controlCombinations"]["railConflict"]["lock"]
    for lock in sheet.get("lockPlan", ()):
        if lock["kind"] != model or "x" not in lock:
            continue
        right = lock["hand"] == "right"
        frame = lock.get("frame")
        x = lock["x"] + (spec["width"]/2 if dual and right else 0) + 2.5
        z = lock["y"] + 3
        y = (19.5 + core["gauge"]["door"] if dual and not frame else 20 + core["wrap"]) + .5
        start = (lock["rule"]["turn"] + (0 if right else 2)) * 90
        clockwise = frame == "top" if frame else right
        sign = -1 if clockwise else 1
        for a, b, c, A, B, C in rails:
            if y + 4.5 <= b + 2*eps or y >= B - 2*eps or z + 46 < c or z - 46 > C:
                continue
            rail = box(a+eps, c+eps, A-eps, C-eps)
            for step in range(91):
                angle = start + sign * (step + (90 if frame else 0))
                tongue = box(x-44+eps, z-10+eps, x+9-eps, z+10-eps, x, z, angle)
                if overlaps(tongue, rail, gap=0):
                    return True
    return False


def rear_reach(t, dist):
    """Maximum inward ordinate in the mounting plate zone, measured from the R3 tangent.

    Plate and returns end 25 mm ahead of the back (t <= 6.617). In this zone
    the section recedes monotonically. The side returns stop at the first bend.
    """
    b = RULE["bend"]
    r, inner = b["radius"], b["radius"]-b["sheet"]
    axis = RULE["railPlane"]-r
    if dist >= KIT["railSpan"]/2-.005:
        return 0
    if t <= 0:
        edge = max(0, dist-(KIT["railSpan"]/2-r))
        return axis+sqrt(max(0, r*r-edge*edge))
    if t <= r:
        if dist < b["width"]/2-.005:
            return axis+sqrt(max(0, r*r-t*t))
        if dist < b["neckWidth"]/2-.005 or dist > KIT["railSpan"]/2-b["sheet"]+.005:
            return axis
        return 0
    angle = radians(b["angle"])
    x = r+inner
    tangent = x-inner*sin(angle)
    if t <= tangent:
        return b["neckHeight"]-sqrt(max(0, inner*inner-(t-x)**2))
    return b["neckHeight"]-inner*cos(angle)-(t-tangent)*tan(angle)


def plate_penetration(spec, part, keep):
    """Use the rail section at the front of each plate or return, never the front screw height."""
    face, u, g = part["position"]["face"], part["u"], part["gauge"]
    d = spec["depth"]
    side = face in ("left","right")
    axis, transverse = (0,2) if side else (2,0)
    outer = {"left":0,"right":spec["width"],"top":spec["height"],"bottom":0}[face]
    # Only snapshots predating railVersion need the original section height.
    version, size = part.get("railVersion"), part.get("size")
    legacy = version == 1 if version is not None else (
        isinstance(size, (list, tuple)) and len(size) > 2 and size[2] == 24.62)
    y0 = d-RULE["rear"]-(27.12 if legacy else RULE["rearStart"])
    depth = 0
    for b in keep:
        t = b[1]-y0
        dist = max(b[transverse]-u, u-b[transverse+3], 0)
        if legacy:
            if dist >= (17.5 if t < 0 else 13.75)-.005:
                continue
            reach = RULE["railPlane"]-max(0,min(t,1.8))*.5-max(0,t-1.8)*6.05/20.45
        else:
            reach = rear_reach(t, dist)
        edge = outer-b[axis+3] if outer else b[axis]
        if reach:
            depth = max(depth,g+reach-edge)
    return round(depth, 3)


def stud_conflict(spec, part, studs):
    face, u = part["position"]["face"], part["u"]
    for x,z in studs:
        across,normal = {"left":(z,x), "right":(z,spec["width"]-x),
                         "top":(x,spec["height"]-z), "bottom":(x,z)}[face]
        # M8 reaches 32 mm into the cabinet, across the flat rail and the ramp.
        if hypot(max(0,abs(across-u)-KIT["railSpan"]/2),max(0,normal-part["gauge"]-RULE["railPlane"]))<3.995:
            return True
    return False
