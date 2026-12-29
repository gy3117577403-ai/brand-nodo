"""AZ-01 details A and B. The door is closed for all cabinet datums."""

import numpy as np
from shapely import LineString, Point, box, get_parts, polygons, union_all
from shapely.affinity import affine_transform

from ae_delivery import lock_hole_ids
from ae_sheet_marks import number


def _section(obj, at, axes=None):
    # Reorder a view of the vertices, never the source triangles or placements.
    from ae_installation import _section as cut

    if axes:
        obj = dict(solids=[dict(s, vertices=np.asarray(s["vertices"])[:, axes])
                           for s in obj["solids"]])
    return cut(obj, at)


def _draw_section(g, shape, transform, window, slope):
    shape = affine_transform(shape, transform).simplify(.02)
    # Trim the boundary itself. A cropped plate must not acquire a false end face.
    for stroke in get_parts(shape.boundary.intersection(window)):
        if stroke.length > .04:
            g.path(stroke.coords, "VIEW", .25)
    section = shape.intersection(window)
    if not slope:
        return section  # The longitudinally sectioned pin is not hatched.
    for poly in get_parts(section):
        if not poly.area:
            continue
        x, y, u, v = poly.bounds
        for offset in np.arange(y-(u-x), v+(u-x), 1.75):
            hatch = LineString([(x, offset), (u, offset+slope*(u-x))])
            for stroke in get_parts(poly.intersection(hatch)):
                if stroke.length > .12:
                    g.path(stroke.coords, "SECTION", .13)
    return section


def frame_pattern(ctx, fixed, levels):
    """Read two matching pairs on the actual return. Never infer holes from a screw."""
    pending = "围板前折边安装孔与静铰链配合待核。"
    wrap = ctx.parts["wrap"][0]
    front = ctx.hinge[1]
    seats = [hi[1] for lo, hi in (ctx.bounds(dict(solids=[s])) for s in fixed["solids"])
             if lo[1] < front < hi[1]]
    if len(seats) != 1:
        return pending
    y = seats[0] + wrap["solids"][0]["thickness"]/2
    flange = _section(wrap, y, (0, 2, 1))
    bores = []
    for piece in get_parts(flange):
        for ring in piece.interiors:
            x, z = ring.centroid.coords[0]
            if (x > ctx.width/2) != ctx.right:
                continue
            radii = np.linalg.norm(np.asarray(ring.coords) - (x, z), axis=1)
            if np.ptp(radii) > .02:
                return pending
            bores.append((z, min(x, ctx.width-x), 2*radii.max()))
    if len(bores) != 4:
        return pending
    heights, edges, diameters = np.array(sorted(bores)).T
    pairs = heights.reshape(2, 2)
    pitches = pairs[:, 1] - pairs[:, 0]
    if (max(np.ptp(edges), np.ptp(diameters), np.ptp(pitches)) > .02
            or not np.allclose(pairs.mean(axis=1), levels, atol=.02)):
        return pending
    # Check fasteners on that same plane. Their axes are offset from the pivot;
    # compare centres at printed precision, not against a fabrication tolerance.
    screws = sorted((piece.centroid.y, piece.centroid.x)
                    for obj in ctx.parts["hinge"]
                    for piece in get_parts(_section(obj, y, (0, 2, 1))) if piece.area)
    if len(screws) != len(bores):
        return pending
    for (sz, sx), (z, edge, _) in zip(screws, sorted(bores)):
        if number(sz) != number(z) or number(ctx.width-sx if ctx.right else sx) != number(edge):
            return "静铰链紧固件与围板孔不同心，孔位待核。"
    return edges[0], diameters[0], pitches[0]


def _frame_holes(ctx, fixed, levels):
    result = frame_pattern(ctx, fixed, levels)
    if isinstance(result, str):
        return result
    edge, bore, pitch = result
    return (f"前折边每处 2×Ø{number(bore)}，孔心距柜侧外缘 {number(edge)}，"
            f"竖距 {number(pitch)}，以铰链中心对称。")


def _cross(g, ctx, pieces, level):
    # Looking down. The mirrored sheet changes the label lanes, not the mesh.
    x, y = ctx.hinge[:2]
    edge = ctx.width if ctx.right else 0
    origin = 288 if ctx.right else 247
    adjacent = 294.3 if ctx.right else 240.7
    if g.scaled:
        # Leave the larger interactive balloon clear of the section and frame.
        origin = 287.2 if ctx.right else 247.8
        adjacent = 293.6 if ctx.right else 241.4
    transform = (2, 0, 0, -2, origin-2*edge, 71)
    window = box(241, 22, 294, 72)
    cx, cy = origin+2*(x-edge), 71-2*y
    hits = {}
    for kind, slope in (("wrap", -1), ("door", 1), ("hinge", 1), ("tube", -1), ("hinge-pin", 1)):
        shape = _section(pieces[kind], level)
        _draw_section(g, shape, transform, window, slope)
        if kind == "wrap":
            # Carry the actual cabinet side forward to the axis dimension, clear
            # of the adjacent door edge, which has a different datum.
            side = shape.intersection(LineString([(edge, 0), (edge, ctx.depth)]))
            if not side.is_empty:
                g.line(origin, 71-2*side.bounds[1]+.7, origin, cy+12)
        if kind in ("tube", "hinge"):
            # Land on the first wall behind the pin, not the tube's hollow centre.
            ray = LineString([(x, y), (x, ctx.depth)])
            walls = [s for s in get_parts(shape.intersection(ray)) if s.length > .05]
            target = (min(walls, key=lambda s: s.centroid.y).centroid if walls
                      else shape.representative_point())
            pos = origin+2*(target.x-edge), 71-2*target.y
            hits[kind] = ((adjacent, 26.5 if kind == "hinge" else 43.5), pos)
    g.cross(cx, cy, 24, 24)
    g.horizontal(origin, cx, cy+12, 78, number(abs(x-edge)))
    rail = (294 if g.scaled else 293) if ctx.right else 242
    g.vertical(cy, 71, cx+(12 if ctx.right else -12), rail, number(y))
    g.text("门外", 252 if ctx.right else 283, 76.5, 3.3)
    return hits


def _axial(g, ctx, pieces, level):
    x, y = ctx.hinge[:2]
    cx, cy = 320.5, 50.5
    transform = (1, 0, 0, -1, cx-y, cy+level)
    window = box(cx-7, 19, cx+7, 82)
    sections = {}
    for kind, slope in (("hinge", 1), ("tube", -1), ("hinge-pin", 0)):
        shape = _section(pieces[kind], x, (1, 2, 0))
        sections[kind] = _draw_section(g, shape, transform, window, slope)
    g.line(cx, 19, cx, 82, "CENTER", .13)
    # This is a 1:1 cut. Dimension the actual two ears independently of the
    # moving tube and check both end clearances against the trial joint.
    ears = [piece.bounds for piece in get_parts(sections["hinge"])]
    top = max((b[3] for b in ears if b[3] < cy), default=None)
    bottom = min((b[1] for b in ears if b[1] > cy), default=None)
    pin = sections["hinge-pin"].bounds
    tube = sections["tube"].bounds
    g.vertical(pin[1], pin[3], pin[0], 302, number(pin[3]-pin[1]))
    g.vertical(tube[1], tube[3], tube[2], 332, number(tube[3]-tube[1]))
    gap = "动管与两耳的端隙待核。"
    if top is not None and bottom is not None:
        g.vertical(top, bottom, sections["hinge"].bounds[0], 309.5, number(bottom-top))
        joint = ctx.schema["hingePlan"]["joint"]
        if np.allclose([tube[1]-top, bottom-tube[3]], joint["endGap"], atol=.01):
            gap = f'管端间隙各 {number(joint["endGap"])}（试装值）。'
    return {"hinge-pin": ((338.5, 24.5), (cx+1, cy-19))}, gap


def _joint(g, ctx):
    g.text("A   铰链与插销", 290, 10.5, 4, layer="NOTE")
    g.text("水平剖视  2:1", 267.5, 16.5, 3.3)
    g.text("销轴纵剖  1:1", 321, 16.5, 3.3)
    fixed = sorted(ctx.parts["hinge"], key=lambda obj: obj["point"][2])
    levels = [obj["point"][2] for obj in fixed]
    pieces = {k: min(ctx.parts[k], key=lambda obj: ctx.bounds(obj)[0][2])
              for k in ("wrap", "door", "hinge", "tube", "hinge-pin")}
    hits = _cross(g, ctx, pieces, levels[0])
    pin, gap = _axial(g, ctx, pieces, levels[0])
    hits.update(pin)
    door = ctx.bounds(pieces["door"])
    inset = abs(ctx.hinge[0]-door[int(ctx.right)][0])
    edge = ctx.width-ctx.hinge[0] if ctx.right else ctx.hinge[0]
    lines = [
        (f"销轴中心距柜铰链侧外缘 {number(edge)}，距门板同侧成品边 {number(inset)}，"
         f"距闭门外表面 {number(ctx.hinge[1])}。"),
        _frame_holes(ctx, fixed[0], levels),
        "静铰链贴围板前折边。动管开口朝门折边，居中置于两耳间，对正后穿销。",
        gap+"门折边贴合与凸焊待核。",
        "待核  静铰链紧固、插销供货及防脱方式。",
    ]
    for i, label in enumerate(lines):
        g.text(label, 239, 86+i*6, 3.35, layer="NOTE", left=True)
    return hits


def _latch(g, lock, right):
    """Plan silhouette of the lock alone, so an uncut door remains uncut."""
    solids = []
    for solid in lock["solids"]:
        xy = np.asarray(solid["vertices"])[:, :2]
        solids.append(union_all(polygons(xy[np.asarray(solid["triangles"], dtype=int)].round(4))))
    shape = union_all(solids).simplify(.1)
    a, b, c, d = shape.bounds
    tx, ty = 380-(a+c)/4, 88.5+(b+d)/4
    for poly in get_parts(affine_transform(shape, (.5, 0, 0, -.5, tx, ty))):
        g.path(poly.exterior.coords, "VIEW", .25)
    x = tx+lock["point"][0]/2
    g.line(x, 78.5, x, 98.5, "CENTER", .13)
    tip = a+1 if right else c-1
    tongue = shape.intersection(LineString([(tip, b), (tip, d)])).centroid
    g.leader(tx+tip/2, ty-tongue.y/2, (358 if right else 402, 87.5), "锁舌", not right, h=3.3)
    caption = 405 if right else 355
    g.text("锁具俯视", caption, 85.5, 3.3)
    g.text("1:2", caption, 91, 3.3)


def lock_view(g, ctx):
    lock = ctx.parts["lock"][0]
    plan = ctx.schema["lockPlan"][0]
    right = ctx.right
    g.text(f'B   门锁定位   {plan["kind"]}', 380, 10.5, 4, layer="NOTE")
    hand = "右铰左锁" if right else "左铰右锁"
    g.text("闭门正视  1:10    "+hand, 380, 16.5, 3.3)
    lo, hi = ctx.bounds("door")
    x, y, z = lock["point"]
    center = 381 if right else 379
    left, end = center-(hi[0]-lo[0])/20, center+(hi[0]-lo[0])/20
    top, base = 48-(hi[2]-lo[2])/20, 48+(hi[2]-lo[2])/20
    g.path([(left, top), (end, top), (end, base), (left, base), (left, top)], "VIEW", .25)
    for hinge in ctx.parts["hinge"]:
        hx, _, hz = hinge["point"]
        g.cross(left+(hx-lo[0])/10, base-(hz-lo[2])/10, 5, 7)
    cx, cy = left+(x-lo[0])/10, base-(z-lo[2])/10
    g.cross(cx, cy, 8, 8)
    for solid in lock["solids"]:
        xyz = np.asarray(solid["vertices"])
        if xyz[:, 1].min() < y and abs(xyz[:, 1].max()-y) < .01:
            triangles = xyz[:, [0, 2]][np.asarray(solid["triangles"], dtype=int)]
            outer = union_all(polygons(triangles.round(4)))
            for face in get_parts(outer.simplify(.1)):
                g.path((np.asarray(face.exterior.coords)-[x, z])*[.1, -.1]+[cx, cy], "VIEW", .25)
    edge = x-lo[0] if right else hi[0]-x
    lane = 1 if cy < top+16 else -1
    g.horizontal(cx, left if right else end, cy, cy+12*lane, number(edge), outside=1 if right else -1)
    g.vertical(cy, base, cx, 354 if right else 406, number(z-lo[2]))
    _latch(g, lock, right)
    side = "左" if right else "右"
    # Check the trial engagement against this closed leaf and its frame return.
    start, finish = ctx.bounds(lock)
    half = ctx.width/2
    window = box(0 if right else half, y, half if right else ctx.width, finish[1])
    frame = _section(ctx.parts["wrap"][0], z).intersection(window)
    overlap = frame.bounds[2]-start[0] if right else finish[0]-frame.bounds[0]
    if (not plan.get("issue") and overlap > 0 and np.allclose(
            [edge, z-lo[2], overlap], [plan["edge"], plan["y"], plan["overlap"]], atol=.01)):
        note = f"按门板成品边定位，锁舌朝{side}搭接 {number(overlap)}（试装值）。"
    else:
        note = "门锁定位、锁舌方向及搭接量待核。"
    door = ctx.parts["door"][0]
    panel = _section(door, lo[1]+door["solids"][0]["thickness"]/2, (0, 2, 1))
    solid = panel.covers(Point(x, z))
    associated = lock_hole_ids(plan)
    if solid and not associated:
        status = "仅定位，门板未开锁孔。开孔与固定方式待核。"
    elif not solid and associated:
        status = "锁孔见本版门板图。固定方式待核。"
    else:
        status = "锁孔与定位不符，孔位及固定方式待核。"
    return ((center+(6 if right else -6), cy+9*lane), (cx, cy)), note, status


def _lock(g, ctx):
    site, note, status = lock_view(g, ctx)
    g.text(note, 380, 103, 3.35, layer="NOTE")
    g.text(status, 380, 110, 3.35, layer="NOTE")
    return {"lock": site}


def draw_joints(g, ctx):
    return {**_joint(g, ctx), **_lock(g, ctx)}
