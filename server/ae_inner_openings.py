"""Front-view coordinates of the removable AE inner sheet. Never cut the outer blank."""
from math import hypot
from material_fittings import AE_PROFILE

P = AE_PROFILE["innerDoor"]


def add_face(mesh, draft):
    if draft.get("model") != "AE-101" or not any(p.get("code") == P["codes"]["leaf"] for p in draft.get("parts", ())):
        return mesh
    w, h = (round(float(draft["dimensions"][k])-2*P["edge"], 2) for k in ("width", "height"))
    if w <= 0 or h <= 0:
        return mesh
    gauge = draft.get("sheetStock", {}).get("door", {}).get("thickness", P["doorGauge"])
    face = dict(id="inner", part="inner", name="内门板", width=w, height=h, thickness=gauge, margin=gauge,
                axes="正面 · 左下角为原点", origin=[0,0,0], uAxis=[1,0,0], vAxis=[0,0,1], normal=[0,-1,0])
    return dict(mesh, faces=[*mesh.get("faces", ()), face])


def half_size(h):
    return tuple(h.get("diameter", h.get(axis))/2 for axis in ("width", "height"))


def overlaps(a, b):
    # Straight and obround cuts are rounded rectangles. A profile first reserves its envelope.
    def core(h):
        x,y = half_size(h)
        r = min(x,y) if h["type"] in ("slot","circle") else 0
        return x-r,y-r,r
    x,y,r = core(a)
    u,v,t = core(b)
    return hypot(max(0, abs(a["u"]-b["u"])-x-u), max(0, abs(a["v"]-b["v"])-y-v)) <= r+t+1e-6


def resolve(w, h, gauge, holes, issues):
    cuts = []
    for item in holes:
        if item["face"] != "inner":
            continue
        x,y = half_size(item)
        u,v = item["u"],item["v"]
        if min(u-x, w-u-x, v-y, h-v-y) <= gauge:
            issues.append(f'内门板 {item["id"]} 超出可开孔区或碰到折边')
            continue
        other = next((c for c in cuts if overlaps(item,c)), None)
        if other:
            issues.append(f'内门板 {item["id"]} 与 {other["id"]} 的开孔范围重叠')
            continue
        cuts.append(item)
    return cuts
