"""Local installation cuts. A to F refer to the same joints as AZ-01."""

import numpy as np
from shapely import box

from ae_installation import _Plot
from ae_installation_field import _rear_note
from ae_installation_fittings import _braces, _cut, _foam_corner, _upper_slot, welds
from ae_installation_joint import _axial, _cross, frame_pattern, lock_view
from ae_sheet_marks import number


class _Panel(_Plot):
    """Move a shared AZ-01 detail in paper space without resizing its callouts."""

    def __init__(self, parent, dx, dy):
        super().__init__(parent.sheet)
        self.occupied = parent.occupied
        self.dx, self.dy = dx, dy

    def path(self, points, *args, **kwargs):
        super().path(np.asarray(points)+(self.dx, self.dy), *args, **kwargs)

    def text(self, label, x, y, *args, **kwargs):
        super().text(label, x+self.dx, y+self.dy, *args, **kwargs)

    def circle(self, x, y, *args, **kwargs):
        super().circle(x+self.dx, y+self.dy, *args, **kwargs)


def _caption(g, text, x, y, width, height=3.65):
    g.text(text, x, y, height, limit=width, layer="NOTE")


def _hinge(ctx):
    """Compare the pivot with the real pin and leaf, never the tube bounding-box X."""
    plan = ctx.schema["hingePlan"]
    axis = plan["axis"]
    x, y = ctx.hinge[:2]
    edge = ctx.width-x if ctx.right else x
    inset = abs(x-ctx.bounds("door")[int(ctx.right)][0])
    fixed = sorted(ctx.parts["hinge"], key=lambda obj: obj["point"][2])
    levels = [obj["point"][2] for obj in fixed]
    levels_match = np.allclose(levels, sorted(plan["levels"]), atol=.01)
    for kind in ("tube", "hinge-pin"):
        centres = sorted(np.mean(ctx.bounds(obj), axis=0)[2] for obj in ctx.parts[kind])
        levels_match &= np.allclose(levels, centres, atol=.01)
    if (plan.get("issue") or not levels_match or not np.allclose([edge, y], [axis["edge"], axis["front"]], atol=.01)
            or any(not np.allclose(obj["point"][:2], ctx.hinge[:2], atol=.01) for obj in fixed)):
        label = "轴线与铰链规则不一致，位置待核。"
    else:
        label = f"销轴距柜侧 {number(edge)}、距门侧 {number(inset)}、距闭门外面 {number(y)}。"
    return fixed, levels, label


def door_details(g, ctx):
    g.line(345, 5, 345, 105, "FRAME", .25)
    g.line(235, 105, 415, 105, "FRAME", .25)
    g.line(323.5, 105, 323.5, 164, "FRAME", .25)
    _caption(g, "A   铰链与插销", 290, 10.5, 94, 4.4)
    _caption(g, "水平剖视  2:1", 267, 17, 49)
    _caption(g, "销轴纵剖  1:1", 321, 17, 44)
    _, levels, label = _hinge(ctx)
    pieces = {k: min(ctx.parts[k], key=lambda obj: ctx.bounds(obj)[0][2])
              for k in ("wrap", "door", "hinge", "tube", "hinge-pin")}
    hits = _cross(g, ctx, pieces, levels[0])
    pins, gap = _axial(g, ctx, pieces, levels[0])
    hits.update(pins)
    _caption(g, label, 290, 86.5, 103)
    _caption(g, "动管开口朝门折边，居中装入两耳间。", 290, 93.5, 103)
    _caption(g, "上下对正后穿销。"+gap, 290, 100.5, 103)
    _, engagement, status = lock_view(g, ctx)
    _caption(g, status, 380, 100.5, 66, 3.6)

    _braces(_Panel(g, 209.5, -107), ctx, position=True)
    _caption(g, "F   门内密封中心线   1:1", 370, 113.5, 83, 4)
    verts = np.asarray(ctx.parts["foam"][0]["solids"][0]["vertices"])
    _foam_corner(_Panel(g, 208, -107), ctx, verts)
    radius = ctx.schema["foamRule"]["radius"]
    section = f"R{number(radius)}" if np.isclose(np.ptp(verts[:, 1]), radius, atol=.01) else "待核"
    _caption(g, f"PU 截面 {section}，沿内缘连续闭合一圈。", 370, 155, 85)
    return hits, [
        engagement + "  " + status,
        "静铰链贴围板前折边，柜框孔组见 AZ-03。门折边贴合、凸焊、紧固及插销防脱待核。",
        "两根弯角件槽口相向，排孔翼朝柜内。贴门翼焊点、密封转角和合门压缩量待核。",
    ]


def _slot(g, ctx):
    """An enlarged front view of the actual left slot, using the M8 axis as a separate datum."""
    lo, hi = ctx.bounds("mount")
    records = list(welds(ctx, "stud"))
    centre, tip, root = min(records, key=lambda rec: (-rec[0][2], rec[0][0]))
    x, _, z = centre
    side, end = x-lo[0], hi[2]-z
    r = (root[0]-tip[0])/2
    vertices = np.asarray(ctx.parts["mount"][0]["solids"][0]["vertices"])
    slot = _upper_slot(vertices, lo, hi, side)
    plan = ctx.schema["structurePlan"]
    rule = plan.get("mountPlateRule")
    actual = sorted((p[0], p[2]) for p, _, _ in records)
    expected = sorted(plan.get("studs", []))
    ok = (len(expected) == len(actual) and np.allclose(expected, actual, atol=.01)
          and slot and r < slot[1] < 7 and r < end <= slot[2] and side+slot[1] < 32
          and slot[1]+slot[2] < 20 and (not rule or np.allclose(
              [slot[1]*2, slot[2]-end], [rule["slotWidth"], rule["arcInset"]], atol=.01)))
    _caption(g, "C   安装板左上槽与柱心   2:1", 280, 12, 84, 4.35)
    if not ok:
        _caption(g, "板端槽口与柱位待核", 280, 47, 78)
        return None, r, tip, root, "安装板槽口或螺柱位置与装配规则不符，待核。"
    corner, radius, stop = slot
    ax, ay = 243, 30
    cx, cy = ax+side*2, ay+end*2
    sy, rad = ay+stop*2, radius*2
    arc = [(cx-rad*np.cos(t), sy+rad*np.sin(t)) for t in np.linspace(0, np.pi, 41)]
    g.path([(ax, 72), (ax, ay+corner*2), (ax+corner*2, ay), (cx-rad, ay),
            *arc, (cx+rad, ay), (303, ay)], "VIEW", .34)
    g.circle(cx, cy, 2*r, "VIEW", .35)
    g.cross(cx, cy, 24, 32)
    g.line(ax, ay+corner*2, ax, ay)
    g.horizontal(ax, cx, ay, 22, number(side))
    g.line(cx, ay, cx, cy, "CENTER", .13)
    g.line(cx, cy, 304, cy, "CENTER", .13)
    g.line(cx, sy, 304, sy, "CENTER", .13)
    g.vertical(ay, cy, 303, 310, number(end))
    g.vertical(ay, sy, 303, 319, number(stop))
    t = rad/np.sqrt(2)
    g.leader(cx-t, sy+t, (cx-16, 69), f"R{number(radius)}", False)
    _caption(g, f"槽宽 {number(2*radius)}，弧心距板端 {number(stop)}，下槽反向。", 280, 79, 84)
    return radius, r, tip, root, f"柱心距柜侧 {number(x)}、距柜端 {number(ctx.height-z)}。"


def _section(g, ctx, radius, r, tip, root):
    """2:1 section. Root = back inner face. Seat = mounting plate back face."""
    _caption(g, "C   板背与螺柱横剖   2:1", 370, 12, 84, 4.35)
    lo, hi = ctx.bounds("mount")
    rear, cy = 406, 47
    inner, seat, face, nose = rear+2*(np.array([root[1], hi[1], lo[1], tip[1]])-ctx.depth)
    _cut(g, box(inner, 28, rear, 65))
    if radius:
        _cut(g, box(face, 28, seat, cy-2*radius), -1)
        _cut(g, box(face, cy+2*radius, seat, 65), -1)
        g.horizontal(seat, rear, 27, 22, number((rear-seat)/2))
        g.horizontal(seat, inner, 66, 70, number((inner-seat)/2))
        g.horizontal(nose, face, 66, 70, number((face-nose)/2))
        g.line(nose, cy+2*r, nose, 66)
        g.leader(seat, 33, (366, 37), "板背")
    g.path([(inner, cy-2*r), (nose, cy-2*r), (nose, cy+2*r), (inner, cy+2*r)], "VIEW", .35)
    g.line(nose-4, cy, rear+3, cy, "CENTER", .13)
    g.text("柜背", 411, cy, 3.65, angle=-90)
    _caption(g, "背板内面向门种焊，垫高和紧固待核。", 370, 79, 85)
    return (334, 32), (nose+5, cy-r)


def _earth(g, ctx):
    """Project both shaft axes, looking at the inside of their own side wall."""
    plan = ctx.schema["structurePlan"]
    rule = plan["earthRule"]
    records = sorted(welds(ctx, "earth"), key=lambda rec: rec[0][1])
    first, base, end = records[0]
    second = records[1][0]
    left = first[0] < ctx.width/2
    sign, wall = (1, "左") if left else (-1, "右")
    a, b = first[1]-rule["frontPlane"], second[1]-rule["frontPlane"]
    h = first[2]
    r, length = (end[2]-base[2])/2, end[0]-base[0]
    _caption(g, f"D   接地柱   {wall}侧板内视   1:2", 272, 92, 69, 4.2)
    _caption(g, "根部剖视  1:1", 325, 92, 32, 3.8)
    root, y = (318 if left else 332), 119
    tip = root+sign*length
    _cut(g, box(root-sign*plan["wrap"], 108, root, 131))
    g.path([(root, y-r), (tip, y-r), (tip, y+r), (root, y+r)], "VIEW", .32)
    g.line(root-sign*3, y, tip+sign*3, y, "CENTER", .13)
    g.horizontal(root, tip, 108, 103, number(length))
    g.line(tip, 108, tip, y-r-1)
    g.text("朝柜内", (tip+root)/2, 134, 3.6)
    g.line(root, 139, tip, 139)
    g.arrow(tip, 139, -sign, 0)
    expected = sorted((s, round(y, 2), round(z, 2)) for s, y, z in plan.get("earthPoints", []))
    actual = sorted(("left" if p[0] < ctx.width/2 else "right", *p[1:].round(2)) for p, _, _ in records)
    aligned = np.allclose(first[[0, 2]], second[[0, 2]], atol=.01)
    valid = (left != ctx.right and aligned and actual == expected and np.isclose(b-a, rule["pitch"])
             and np.allclose([a, h], [rule["front"], rule["bottom"]], atol=.01))
    if aligned and 14 <= a and 55 <= b-a and b <= 100 and 14 <= h <= 24:
        from ae_installation_fittings import _earth_face

        dx, dy = 100, -63
        site, target = _earth_face(_Panel(g, dx, dy), sign, a, b-a, h, r, plan["wrap"])
        hit = (site[0]+dx, site[1]+dy-1), (target[0]+dx, target[1]+dy)
    else:
        _caption(g, "自定义柱位，内视待核", 272, 120, 56)
        hit = (324, 111), (tip-sign*2, y-1)
        valid = False
    if valid:
        note = f"由前折面向后量 {number(a)}、{number(b)}，距柜底 {number(h)}。"
    else:
        note = "接地螺柱位置与铰链侧规则不符，待核。"
    _caption(g, note, 289, 150, 100, 3.85)
    _caption(g, "深度起点为围板前折面，非闭门外面。", 289, 160, 100)
    return hit


def _flange(g, ctx):
    """Show the return hole pair, distinct from the pivot centre and the rear bores."""
    fixed, levels, label = _hinge(ctx)
    pattern = frame_pattern(ctx, fixed[0], levels)
    wall = "右" if ctx.right else "左"
    _caption(g, f"A   静铰链   {wall}框前视   2:1", 379, 92, 66, 4.2)
    if isinstance(pattern, str):
        _caption(g, pattern, 379, 124, 63)
        return label
    edge, dia, pitch = pattern
    sign, outer = (-1, 403) if ctx.right else (1, 355)
    cx, cy = outer+sign*edge*2, 121
    g.line(outer, 101, outer, 141, "VIEW", .35)
    g.line(outer, cy, cx+sign*11, cy, "CENTER", .13)
    for y in (cy-pitch, cy+pitch):
        g.circle(cx, y, dia, "VIEW", .32)
        g.cross(cx, y, 15, 15)
    g.line(cx, cy-pitch-7, cx, cy+pitch+7, "CENTER", .13)
    g.vertical(cy-pitch, cy+pitch, cx+sign*6, cx+sign*18, number(pitch))
    g.horizontal(outer, cx, cy+pitch+4, 146, number(edge))
    _caption(g, f"每处 2×Ø{number(dia)}，以铰链中心对称。", 379, 154, 65)
    _caption(g, "紧固方式待核，装配见 AZ-02。", 379, 162, 65)
    return label


def body_details(g, ctx):
    g.line(325, 5, 325, 85, "FRAME", .25)
    g.line(235, 85, 415, 85, "FRAME", .25)
    g.line(343, 85, 343, 172, "FRAME", .25)
    radius, r, tip, root, note = _slot(g, ctx)
    hits = {"stud": _section(g, ctx, radius, r, tip, root), "earth": _earth(g, ctx)}
    axis = _flange(g, ctx)
    lo, hi = ctx.bounds("mount")
    margins = np.array([lo[0], ctx.width-hi[0], lo[2], ctx.height-hi[2]])
    if np.allclose(margins[::2], margins[1::2], atol=.01):
        pos = f"安装板距柜左右各 {number(lo[0])}、上下各 {number(lo[2])}。"
    else:
        pos = "安装板四边余量不一致，待核。"
    return hits, [
        pos+note+"四槽对准柱心，板面朝门。",
        axis+"静铰链固定于前折边，接地柱位于同侧内壁。",
        _rear_note(ctx)+"柜背挂装孔与安装板螺柱分别核对。",
    ]
