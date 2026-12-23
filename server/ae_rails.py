"""AE depth rails. Keep manual rows separate from derived lighting supports."""
from math import hypot

from material_fittings import AE_PROFILE
from workspace_common import need

RULE = AE_PROFILE["railRule"]
KIT = AE_PROFILE["interior"]
LENGTHS = KIT["rails"]


def length(depth):
    span = depth - RULE["deduct"]
    return span if span in RULE["lengths"] else 0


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


def supplement(items, roots, spec, settings):
    """Called on the resolved BOM before material pricing, using validated settings."""
    code = match(spec["depth"])
    if not code:
        return
    candidates = [key for key, m in items.items() if m.get("code")==code and m.get("modelCode")==code
                  and m.get("version")==RULE["modelVersion"] and m.get("selectable")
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


def plate_penetration(spec, part, keep):
    """Rear tab profile from the actual KZG mesh, in depth/inward coordinates.
    Front clamp fastener heads project farther but never approach the rear plate.
    """
    face, u, g = part["position"]["face"], part["u"], part["gauge"]
    d = spec["depth"]
    side = face in ("left","right")
    axis, transverse = (0,2) if side else (2,0)
    outer = {"left":0,"right":spec["width"],"top":spec["height"],"bottom":0}[face]
    y0 = d-RULE["rear"]-RULE["rearStart"]
    peak = g+RULE["railPlane"]
    depth = 0
    for b in keep:
        a = max(b[1]-y0, 0)
        # The folded sheet and the 27.5 mm rear tongue have different widths.
        dist = max(b[transverse]-u, u-b[transverse+3], 0)
        if b[1] < y0 and dist < KIT["railSpan"]/2-.005:
            reach = peak
        elif dist < RULE["rearWidth"]/2-.005 and b[1] < d-RULE["rear"]:
            # Leading slope 1.8 x .9, then 20.45 x 6.05 and a turned-back foot.
            drop = min(a,1.8)*.5 + max(0,min(a-1.8,20.45))*6.05/20.45
            reach = peak-(min(drop,1.3) if b[4]>=y0+24.12 else drop)
        else:
            continue
        edge = outer-b[axis+3] if outer else b[axis]
        depth = max(depth,reach-edge)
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
