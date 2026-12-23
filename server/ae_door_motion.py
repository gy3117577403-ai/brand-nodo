"""AE-101 door sequence. Coordinates in mm, viewed from the front.
Reference fixtures are deliberately separate from released manufacturing data.
"""
from math import ceil, cos, sin, radians, hypot
from functools import lru_cache
from material_fittings import AE_PROFILE

RULE = AE_PROFILE["controls"]
FIT = RULE["jointFit"]
GAP = FIT["clearance"]


def drop(q):
    return q.get("guideDrop", FIT["guideDrop"]) if q.get("low") else q["down"]


def bridge(door, leaf, thickness):
    # Keep the full sized switch behind the furthest swing of the back fold.
    # A narrow guided strip alone passes between the header and the inner leaf.
    panel = next((p for p in door.get("parts", ()) if p["kind"] == "leaf"), None)
    if panel:
        x, _, _, X, Y, _ = panel["bounds"]
        a, b = door["pivot"]
        run = abs(a - (x if panel["hand"] == "left" else X))
        rear = b + hypot(run, Y-b)
    else:
        rear = 95
    stroke = ceil(rear+GAP+1) + leaf.get("offsetY", 0)
    if leaf.get("pinSwitch") and leaf.get("fixedStroke"):
        stroke = leaf["fixedStroke"]
    return round(stroke + thickness + 85.8 - leaf["press"], 4), stroke


def box(x, y, X, Y, a=0, b=0, degrees=0):
    t = radians(degrees)
    c, s = cos(t), sin(t)
    dx, dy = (x+X)/2-a, (y+Y)/2-b
    return a+dx*c-dy*s, b+dx*s+dy*c, (X-x)/2, (Y-y)/2, c, s


def overlaps(a, b, gap=GAP):
    x, y, w, h, c, s = a
    X, Y, W, H, C, S = b
    u, v = x-X, y-Y
    r, t = abs(c*C+s*S), abs(c*S-s*C)
    # Separating axes of both oriented rectangles. Equality leaves the required gap.
    return (abs(c*u+s*v) < w+r*W+t*H+gap-1e-7 and abs(c*v-s*u) < h+r*H+t*W+gap-1e-7
            and abs(C*u+S*v) < W+r*w+t*h+gap-1e-7 and abs(C*v-S*u) < H+r*h+t*w+gap-1e-7)


@lru_cache(maxsize=96)
def path(bounds, pivot, hand):
    x, y, _, X, Y, _ = bounds
    sign = -1 if hand=="left" else 1
    return tuple(box(x,y,X,Y,*pivot,i*sign/2) for i in range(181))


def swing(door, seats, gap=0):
    if not seats or not door.get("fits") or not door.get("complete"):
        return ""
    part = next(p for p in door["parts"] if p["kind"]=="leaf")
    z, Z = part["bounds"][2::3]
    obstacles = [(seat["name"], box(x,y,X,Y)) for seat in seats
                 for x,y,lo,X,Y,hi in [seat["bounds"]] if Z+gap>lo and hi+gap>z]
    for i, pose in enumerate(path(tuple(part["bounds"]),tuple(door["pivot"]),part["hand"])):
        for name, seat in obstacles:
            if overlaps(pose,seat,gap):
                return f"内门开至约 {i/2:g}° 时与{name}干涉"
    return ""


def bands(spec, panels, boxes):
    for item in boxes:
        opt = item.get("option") or {}
        if opt.get("rule", {}).get("side", "inside") == "inside":
            u, v, U, V = item["bounds"]
            yield u, U, v, V, item["size"][2], item["name"]
    for vent in panels.get("config", {}).get("vents", ()):
        if vent["face"] != "door" or vent["kit"] == "filter":
            continue
        x = (spec["width"]-5)*vent["x"]/100
        z = (spec["height"]-6)*vent["z"]/100
        row = AE_PROFILE["panels"]["vents"][vent["model"]]
        r = (row["pitch"]+10)/2
        d = min(32, row["size"]*.26) + (8 if vent["model"] == 5 and vent["kit"] == "pair" else 0)
        yield x-r, x+r, z-r, z+r, d, "门板通风件"


def sequence(door, spec, thickness, q, limit, joint, attachments=(), pivot=None, preview_limit=None):
    if spec["model"]!="AE-101" or not door.get("fits") or not door.get("complete"):
        return None
    part = next(p for p in door["parts"] if p["kind"]=="leaf")
    width = spec["width"]
    left = spec.get("hinge")=="left"
    # Use the outer hinge as the local origin for both hands.
    x,y,z,X,Y,Z = part["bounds"]
    a,b = door["pivot"]
    if not left:
        x,X,a = width-X,width-x,width-a
    poses = path((x,y,z,X,Y,Z),(a,b),"left" if (part["hand"]=="left")==left else "right")
    end = min(q["angle"],limit) if q["stop"] else 147.6
    if preview_limit is not None:
        end = min(end, preview_limit)
    axis,front = pivot or (7.1+thickness,8.5)
    body = [(2.5,0,width-2.5,17), (width-100,0,width-18,44)]
    if q["stop"]:
        u = axis+q["pivot"]
        body.append((u-19,thickness,u+27,thickness+(32 if q.get("stopR1") else 31)))
    swept = [p for p in attachments if p[2]+3 < Z+GAP and p[3]+3 > z-GAP]
    start = len(body) + int(q["stop"] and spec["height"]-drop(q)-1.7 < Z+GAP)

    def moving(angle):
        items = [box(*p,axis,front,-angle) for p in body]
        if q["stop"] and spec["height"]-drop(q)-1.7 < Z+GAP:
            u,v = joint(q,thickness,angle,front) if pivot else joint(q,thickness,angle)
            dx,dy = q["seat"]-u,q["back"]-v
            span = max(.00001,hypot(dx,dy))
            c,s = dx/span,dy/span
            items.append((axis+u+67*c,v+67*s,75,9,c,s))
        for lo, hi, _, _, depth, _ in swept:
            items.append(box(lo+2.5, thickness, hi+2.5, thickness+depth, axis, front, -angle))
        return items

    output = dict(outer=end, minimum=None, inner=90, gap=GAP, issue="")
    for i in range(ceil(end*2)+1):
        angle = min(end,i/2)
        for j, v in enumerate(moving(angle)):
            if overlaps(poses[0],v):
                what = swept[j-start][5] if j >= start else "限位臂" if j==3 else "外门组件"
                output["blockedAt"] = 0
                output["issue"] = f"外门开至约 {angle:g}° 时{what}与内门间隙不足"
                return output
    # Lowest safe half-degree stop continuously reachable from the target.
    for i in range(ceil(end*2),-1,-1):
        angle = min(end,i/2)
        parts = moving(angle)
        clash = next((n for n,p in enumerate(poses) if any(overlaps(p,u) for u in parts)),None)
        if clash is not None:
            if output["minimum"] is None:
                j = next(i for i,v in enumerate(parts) if overlaps(poses[clash],v))
                output["blockedAt"] = clash/2
                detail = swept[j-start][5] if j>=start else "限位器门座，请将内门转轴换到对侧" if j==2 and q.get("stopR1") else ""
                output["issue"] = f"外门开至 {end:g}°，内门约 {clash/2:g}° 时受阻" + (" · "+detail if detail else "")
            break
        output["minimum"] = angle
    return output
