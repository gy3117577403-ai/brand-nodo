"""AZ-01 details C to F. All offsets are from the finished faces in this job."""

from math import isclose, pi, sqrt

import numpy as np
from shapely import LineString, Polygon, box, get_parts
from shapely.affinity import affine_transform

from ae_sheet_marks import number


def _cut(g, shape, slope=1):
    """Hatch only sectioned sheet metal, leaving slots and fasteners clear."""
    for poly in get_parts(shape.simplify(.01)):
        if poly.area < .001:
            continue
        for ring in (poly.exterior, *poly.interiors):
            g.path(list(ring.coords), "VIEW", .3)
        x, y, u, v = poly.bounds
        for start in np.arange(y-max(0, slope*(u-x)), v+max(0, -slope*(u-x)), 2):
            stroke = LineString([(x, start), (u, start+slope*(u-x))])
            for mark in get_parts(poly.intersection(stroke)):
                if mark.length > .15:
                    g.path(list(mark.coords), "SECTION", .13)


def welds(ctx, kind):
    # The CAD bounds preserve the exact cylinder diameters and centre. Mesh
    # polygons on opposite sides of a thread need not have antipodal vertices.
    for obj in ctx.parts[kind]:
        bounds = obj["solids"][0].get("bounds")
        lo, hi = np.asarray(bounds) if bounds is not None else ctx.bounds(obj)
        yield (lo+hi)/2, lo, hi


def _upper_slot(mesh, lo, hi, side):
    """Read the two lips, chamfer and arc from the plate, not the weld grid."""
    u, v = (mesh[:, 0]-lo[0]).round(5), (hi[2]-mesh[:, 2]).round(5)
    top = u[v == 0]
    if not ((top < side).any() and (top > side).any()):
        return
    left, right = top[top < side].max(), top[top > side].min()
    radius = (right-left)/2
    # A separate manual cut far below the same column must not deepen the slot.
    shoulders = v[((u == left) | (u == right)) & (v > 0)]
    if not len(shoulders) or not isclose((left+right)/2, side, abs_tol=.01):
        return
    stop = shoulders.min()
    arc = (v >= stop) & np.isclose(np.hypot(u-side, v-stop), radius, atol=.001)
    if not arc.any() or not isclose(v[arc].max(), stop+radius, abs_tol=.01):
        return
    return top.min(), radius, stop


def _slot_face(g, side, end, slot, r):
    corner, radius, stop = slot
    a, b = 30, 176
    cx, cy = a+side, b+end
    arc = [(cx-radius*np.cos(t), b+stop+radius*np.sin(t))
           for t in np.linspace(0, pi, 33)]
    g.path([(a, 197), (a, b+corner), (a+corner, b), (cx-radius, b),
            *arc, (cx+radius, b), (63, b)], "VIEW", .32)
    g.circle(cx, cy, r, "VIEW", .35)
    g.cross(cx, cy, 12, 13)
    g.line(a, b+corner-1, a, b)
    g.horizontal(a, cx, b, 169.5, number(side))
    g.vertical(b, cy, 63, 66.5, number(end))
    g.line(cx, cy, 63, cy, "CENTER", .13)
    g.line(cx, b+stop, 63, b+stop, "CENTER", .13)
    g.vertical(b, b+stop, 63, 74, number(stop))
    t = radius/sqrt(2)
    g.leader(cx-t, b+stop+t, (cx-10, 197), f"R{number(radius)}", False)


def _plate(g, ctx):
    g.text("C   安装板左上口与螺柱横剖   1:1", 80, 160.5, 4, layer="NOTE")
    lo, hi = ctx.bounds("mount")
    records = list(welds(ctx, "stud"))
    centre, tip, root = min(records, key=lambda b: (-b[0][2], b[0][0]))
    x, _, z = centre
    side, end = x-lo[0], hi[2]-z
    r = (root[0]-tip[0])/2
    mesh = np.asarray(ctx.parts["mount"][0]["solids"][0]["vertices"])
    slot = _upper_slot(mesh, lo, hi, side)
    note = "板端槽口与种焊螺柱的配合待核。"
    if slot and r < slot[1] < 7 and r < end <= slot[2]:
        _, radius, stop = slot
        if side+radius < 32 and stop+radius < 20:
            _slot_face(g, side, end, slot, r)
        else:
            g.text(f"柱心距板侧 {number(side)}", 51, 180, 3.5)
            g.text("非标准槽位，详图待核", 51, 187, 3.5)
        note = f"槽宽 {number(2*radius)}，柱心距板端 {number(end)}，弧心距板端 {number(stop)}。下槽反向。"
        plan = ctx.schema["structurePlan"]
        actual = sorted((p[0], p[2]) for p, _, _ in records)
        expected = sorted(plan.get("studs", []))
        rule = plan.get("mountPlateRule")
        if (len(actual) != len(expected) or not np.allclose(actual, expected, atol=.01)
                or (rule and not np.allclose([2*radius, stop-end], [rule["slotWidth"], rule["arcInset"]], atol=.01))):
            note = "安装板槽口或柱位与本版装配规则不符，待核。"
    else:
        g.text("槽口轮廓待核", 51, 183, 3.5)
        slot = None

    # Horizontal cut through the same stud. Left is toward the door. The
    # dimension to the outside of the back is not the clear inside distance.
    rear, axis = 121, 185
    inner, seat, face, nose = rear-ctx.depth+np.array([root[1], hi[1], lo[1], tip[1]])
    _cut(g, box(inner, 174, rear, 196))
    if slot:
        _cut(g, box(face, 174, seat, axis-radius), -1)
        _cut(g, box(face, axis+radius, seat, 196), -1)
        g.horizontal(seat, rear, 173, 169.5, number(rear-seat))
        g.horizontal(seat, inner, 197, 200, number(inner-seat))
        # Dimension the small exposed tip beside the clear depth without
        # carrying an outside arrow through the plate thickness.
        g.line(nose, axis+r+1, nose, 201.4)
        g.line(face, 197, face, 201.4)
        g.line(nose-7, 200, face, 200)
        size = min(2.5, (face-nose)/2-.3)
        g.arrow(nose, 200, 1, 0, size=size)
        g.arrow(face, 200, -1, 0, size=size)
        g.text(number(face-nose), nose-4, 197.7, 2.8)
        g.leader(seat, 178, (100, 176), "板背")
    g.path([(inner, axis-r), (nose, axis-r), (nose, axis+r), (inner, axis+r)], "VIEW", .3)
    g.line(nose-3, axis, rear+3, axis, "CENTER", .13)
    g.text("柜背", 128, 185, 3.2, angle=-90)
    g.text(note, 80, 205.2, 3.3, layer="NOTE")
    g.text(f"向门种焊，柱心距柜侧 {number(x)}、距柜端 {number(ctx.height-z)}。垫高和紧固方式待核。",
           80, 211, 3.3, layer="NOTE")
    return (81, 175.5), (nose+2, axis-1.8)


def _earth_face(g, sign, depth, pitch, height, r, gauge):
    # Looking at the opposite wall reverses the depth axis, but both offsets
    # still start at the front return, never at the closed door face.
    # Leave the vertical dimension's lettering inside the left grid on both hands.
    front = 144 if sign > 0 else 200.5
    stop = front+sign*55
    bottom = 195
    x, y = front+sign*depth/2, bottom-height/2
    u = x+sign*pitch/2
    g.path([(front, 174), (front, bottom), (stop, bottom)], "VIEW", .32)
    inner = front+sign*gauge/2
    g.line(inner, 174, inner, bottom, "VIEW", .2)
    for cx in (x, u):
        g.circle(cx, y, r/2, "VIEW", .32)
        g.cross(cx, y, 6, 6)
    g.horizontal(front, x, 174, 169.5, number(depth))
    g.horizontal(x, u, 174, 169.5, number(pitch))
    for cx in (x, u):
        g.line(cx, 174, cx, y-3, "CENTER", .13)
    g.horizontal(front, u, bottom+1, 202, number(depth+pitch))
    g.line(u, y+3, u, bottom+1, "CENTER", .13)
    g.vertical(y, bottom, stop, stop+sign*4, number(height))
    g.line(u+sign*3, y, stop, y, "CENTER", .13)
    g.text("前折面", front-sign*4.5, 184, 3.2, angle=-90)
    return ((x+u)/2, 177.5), (u-sign*.4, y-.5)


def _earth(g, ctx):
    plan = ctx.schema["structurePlan"]
    rule = plan["earthRule"]
    records = sorted(welds(ctx, "earth"), key=lambda b: b[0][1])
    first, base, end = records[0]
    second = records[1][0]
    left = first[0] < ctx.width/2
    sign, wall = (1, "左") if left else (-1, "右")
    g.text(f"D   接地螺柱   {wall}侧板内视   1:2", 169, 160.5, 4, layer="NOTE")
    g.text("根部剖视   1:1", 218.5, 160.5, 3.6, layer="NOTE")
    depth, pitch = first[1]-rule["frontPlane"], second[1]-first[1]
    r = (end[2]-base[2])/2
    root, y = (211 if left else 226), 185
    tip, gauge = root+sign*(end[0]-base[0]), plan["wrap"]
    _cut(g, box(root-sign*gauge, 174, root, 194))
    g.path([(root, y-r), (tip, y-r), (tip, y+r), (root, y+r)], "VIEW", .3)
    g.line(root-sign*3, y, tip+sign*3, y, "CENTER", .13)
    g.horizontal(root, tip, 173, 169.5, number(abs(tip-root)))
    g.line(tip, 173, tip, y-r-1)
    g.line(root, 199, tip, 199)
    g.arrow(tip, 199, -sign, 0)
    g.text("朝柜内", (tip+root)/2, 195.8, 3.2)
    note = f"两根均焊于{wall}内壁。前折面向后量 {number(depth)}、{number(depth+pitch)}，距柜底 {number(first[2])}。"
    aligned = np.allclose(first[[0, 2]], second[[0, 2]], atol=.01)
    actual = sorted(("left" if p[0] < ctx.width/2 else "right", *p[1:].round(2)) for p, _, _ in records)
    expected = sorted((hand, round(y, 2), round(z, 2)) for hand, y, z in plan.get("earthPoints", []))
    if left == ctx.right or not aligned or actual != expected or not isclose(pitch, rule["pitch"], abs_tol=.01):
        note = "接地螺柱位置与铰链侧定位规则不符，待核。"
    g.text(note, 185, 209.5, 3.4, layer="NOTE")
    if aligned and 14 <= depth and 55 <= pitch and depth+pitch <= 100 and 14 <= first[2] <= 24:
        return _earth_face(g, sign, depth, pitch, first[2], r, gauge)
    g.text("侧板自定义位置，视图待核", 170, 183, 3.5)
    return (202.5, 175.5), (218, y-1.3)


def _exposed_hole(shape, thickness, left):
    """The cut has two pieces at the exposed wing and one on the door."""
    if shape.is_empty:
        return
    x, y, u, v = shape.bounds

    def spans(at):
        section = shape.intersection(LineString([(x-1, at), (u+1, at)]))
        return sorted(line.bounds for line in get_parts(section) if line.length > .01)

    wing, web = spans(v-thickness/2), spans((v+y)/2)
    if (len(wing) == 2 and len(spans(y+thickness/2)) == 1 and len(web) == 1
            and (web[0][0]+web[0][2] < x+u) == left):
        a, b = wing[0][2], wing[1][0]
        return (a+b)/2, b-a


def _braces(g, ctx, *, position=False):
    from ae_installation import _section

    g.text("E   弯角件   排孔处俯剖   1:1", 70, 220.5, 4, layer="NOTE")
    plan = ctx.schema["structurePlan"]["panels"]["brace"]
    rule = ctx.schema["doorBraceRule"]
    door_lo, door_hi = ctx.bounds("door")
    lo, hi = ctx.bounds("brace")
    z = lo[2]+plan["first"]
    outer = 249
    # The middle of the door is broken away. Each C-section is cut from
    # its own actual mesh, including the through-hole in the exposed wing.
    door = _section(ctx.parts["door"][0], z)
    braces = sorted(ctx.parts["brace"], key=lambda obj: ctx.bounds(obj)[0][0])
    sections = [_section(obj, z) for obj in braces]
    holes = [_exposed_hole(shape, rule["thickness"], i == 0) for i, shape in enumerate(sections)]
    sides = [lo[0]-door_lo[0], door_hi[0]-hi[0]]
    gaps = [lo[2]-door_lo[2], door_hi[2]-hi[2]]
    if not (all(holes) and max(sides) <= 26.5 and min(sides) >= 19
            and np.allclose(gaps, gaps[0], atol=.01)
            and isclose(2*plan["first"]+(plan["count"]-1)*rule["pitch"], hi[2]-lo[2], abs_tol=.01)
            and np.allclose([hole[1] for hole in holes], rule["bore"], atol=.01)):
        g.text(f"左、右距门侧 {number(sides[0])}、{number(sides[1])}。"
               f"上、下距门端 {number(gaps[1])}、{number(gaps[0])}。", 70, 238, 3.5)
        g.text("弯角件位置或排孔与标准剖面不符，待核。", 70, 247, 3.5)
        return
    for i, (shape, sx) in enumerate(zip(sections, (29, 111))):
        sign = 1-2*i
        edge = (door_lo if not i else door_hi)[0]
        transform = (1, 0, 0, -1, sx-edge, outer)
        # Break the continuous skin at each crop, so two sections of one
        # door cannot be mistaken for the free edges of separate leaves.
        cut, top = sx+sign*39, outer-door_hi[1]-1
        mid = outer-ctx.schema["structurePlan"]["gauge"]["door"]/2
        crop = Polygon([(sx-sign, top), (cut, top), (cut, mid-.4),
                        (cut-.65, mid-.3), (cut+.65, mid+.3), (cut, mid+.4),
                        (cut, outer+1), (sx-sign, outer+1)])
        _cut(g, affine_transform(door, transform).intersection(crop))
        _cut(g, affine_transform(shape, transform), -1)
        dist = sides[i]
        g.line(sx+holes[i][0]-edge, outer-hi[1]-2, sx+holes[i][0]-edge,
               outer-hi[1]+4, "CENTER", .13)
        g.horizontal(sx, sx+sign*dist, outer-door_hi[1]-1, 229, number(dist))
        g.line(sx+sign*(dist+3), 240, sx+sign*(dist+9), 240)
        g.arrow(sx+sign*(dist+9), 240, -sign, 0, size=2)
    g.leader(29+sides[0]+.5, outer-hi[1]+.6, (23+sides[0], 237), "排孔翼", False)
    g.leader(111-sides[1]-.5, outer-lo[1]-.6, (117-sides[1], 241), "贴门翼")
    distances = [holes[0][0]-door_lo[0], door_hi[0]-holes[1][0]]
    row = f"孔心距门边 {number(distances[0])}" if abs(distances[0]-distances[1]) < .01 else "排孔侧距待核"
    g.text(row, 70, 227, 3.1)
    holes_note = (f'{plan["count"]}-Ø{number(rule["bore"])} 节距 {number(rule["pitch"])}，'
                  f'首孔距件端 {number(plan["first"])}。')
    end_note = f'端孔 Ø{number(plan["endBore"])} 距端 {number(rule["endInset"])} 待核。'
    if position:
        g.text(holes_note, 70, 255, 3.5, layer="NOTE")
        g.text(end_note, 70, 262, 3.5, layer="NOTE")
    else:
        g.text(f"槽口相对，排孔翼朝柜内。距门上、下各 {number(gaps[0])}，焊点待核。", 70, 255, 3.3, layer="NOTE")
        g.text(holes_note+end_note, 70, 262, 3.3, layer="NOTE")


def _foam_corner(g, ctx, vertices):
    # Read the crown of the actual swept seal. The inside view reverses X.
    # The path blends from the corner tangent back to the straight run.
    _, door_hi = ctx.bounds("door")
    crown = vertices[np.isclose(vertices[:, 1], vertices[:, 1].max())]
    rule = ctx.schema["foamRule"]
    inset, radius, edge = rule["inset"], rule["outer"], rule["edge"]
    blend = rule["blend"]
    corner = inset+radius
    points = sorted((door_hi[0]-x, door_hi[2]-z) for x, _, z in crown
                    if door_hi[0]-x < 72 and door_hi[2]-z < 21)
    if (not points or not np.allclose([points[0], min(points, key=lambda p: p[1]), points[-1]],
                                     [(inset, edge+radius), (corner, edge), (corner+blend, inset)], atol=.01)):
        g.text("发泡模型与转角定位不符，轨迹待核。", 162, 242, 3.5)
        return
    a, b = 127, 233
    start = a+corner
    g.path([(a, 253.5), (a, b), (199, b)], "VIEW", .27)
    g.path([(a+inset, 254), *(np.array(points)+(a, b)), (199, b+inset)], "VIEW", .42)
    g.horizontal(start, start+blend, b+edge, 229, number(blend))
    g.line(start+blend, b+edge, start+blend, b+inset, "CENTER", .13)
    g.horizontal(a, a+inset, 254, 257, number(inset))
    g.vertical(b, b+edge, a, 121.5, number(edge))
    g.line(a, b+edge, start, b+edge)
    g.vertical(b, b+inset, 199, 203, number(inset))
    arc_y = b+edge+radius
    t = radius/sqrt(2)
    g.leader(start-t, arc_y-t, (start+2, arc_y+2), f"R{number(radius)}")
    g.cross(start, arc_y, 3, 3)


def _foam(g, ctx):
    g.text("F   发泡密封   门内角部中心线   1:1", 163, 220.5, 4, layer="NOTE")
    g.text("截面   2:1", 220, 220.5, 4, layer="NOTE")
    vertices = np.asarray(ctx.parts["foam"][0]["solids"][0]["vertices"])
    _foam_corner(g, ctx, vertices)
    g.text("沿门内面连续发泡一圈。直段与角部平滑过渡，转角轨迹和合门压缩量待核。", 175, 262, 3.3, layer="NOTE")
    cx, base = 220, 246
    radius = ctx.schema["foamRule"]["radius"]
    if radius > 6.5 or not isclose(np.ptp(vertices[:, 1]), radius, abs_tol=.01):
        g.text("截面尺寸待核", cx, 242, 3.2)
        return
    r = radius*2
    _cut(g, box(207, base, 233, base+2*ctx.schema["structurePlan"]["gauge"]["door"]))
    g.path([(cx-r*np.cos(t), base-r*np.sin(t)) for t in np.linspace(0, pi, 37)], "VIEW", .35)
    g.line(cx, base, cx+r/sqrt(2), base-r/sqrt(2))
    g.arrow(cx+r/sqrt(2), base-r/sqrt(2), -1, 1)
    g.text(f"R{number(radius)}", cx-3.5, base-5, 3.3)
    g.text("门内面", cx, 255, 3.2)


def draw_fittings(g, ctx):
    hits = {"stud": _plate(g, ctx), "earth": _earth(g, ctx)}
    _braces(g, ctx)
    _foam(g, ctx)
    return hits
