"""A3 formed components: inside door, slotted plate and the door stiffener."""

from math import hypot, isclose, sqrt

from ae_part_holes import mark
from ae_sheet_fit import Crowded
from ae_sheet_info import TOLERANCES
from ae_sheet_layout import center
from ae_sheet_marks import number


def _caption(g, text, x, y, h=3.8):
    g.text(text, x, y, h, layer="NOTE", limit=164)


def _notes(g, request, pieces, lines):
    from ae_sheet_reviews import sheet_notes

    part = g.sheet["key"]
    lines.extend(sheet_notes(part, request, pieces, g.sheet.get("reviewFacts")))
    lines.append("图签长、宽为本版展开尺寸。待核项不得据图加工，未经签审不得投产。")
    step = 5.9 if part == "formed_mount" else 6.6
    y = 285 - len(lines)*step
    g.text("技术要求（原图工艺待核）", 31, y, 4.1, left=True, layer="NOTE")
    for i, line in enumerate(lines, 1):
        g.text(f"{i}. {line}", 31, y+i*step, 3.55, left=True, layer="NOTE", limit=198)
    g.text(" ".join(request["drawingProject"].split()), 240, 228, 3.55,
           left=True, limit=170, layer="NOTE")


def _cut(g, shape, name):
    from ae_installation_fittings import _cut as hatch

    start = len(g.items)
    hatch(g, shape)
    for item in g.items[start:]:
        item["group"] = name


def _free_plane(door):
    """Prefer a section through unbroken skin, clear of this revision's door holes."""
    from ae_installation import _section

    height = door["size"][2]
    for fraction in (.5, .36, .64, .23, .77, .09, .91):
        z = door["bounds"][0][2] + fraction*height
        section = _section({"solids": [door]}, z)
        if section.is_empty or section.geom_type != "Polygon":
            continue
        x0, y0, x1, y1 = section.bounds
        if all(isclose(a, b, abs_tol=.005) for a, b in
               zip((x1-x0, y1-y0), door["size"])):
            return z, section
    raise ValueError("门板缺少贯通两个折边的完整剖面，请核对开孔")


def _door_section(g, door, cy, left, right):
    """Draw the section looking down, with X reversed as in the inside view."""
    from shapely import Polygon
    from shapely.affinity import affine_transform

    z, section = _free_plane(door)
    x0, y0, x1, y1 = section.bounds
    at = cy + (center(door, 2)-z)/g.ratio
    g.line(left-5, at, right+5, at, "CENTER", .13)
    for x, sign in ((left-5, -1), (right+5, 1)):
        g.line(x, at-7, x, at)
        g.arrow(x, at, 0, -1)
        g.text("A", x+sign*3.5, at-4)

    # A full section and a cropped section share the same sampled plane.
    width, depth = x1-x0, y1-y0
    x, y = 327, 38
    full = affine_transform(section, (-1/3, 0, 0, 1/3, x+(x0+x1)/6, y-(y0+y1)/6))
    _cut(g, full, "section_A")
    _caption(g, "A−A    俯剖    1:3", x, 15, 4.2)
    fold = x - width/6
    g.circle(fold+2, y, 6.2)
    g.path([(fold+2, y+6.2), (fold+10, y+14), (fold+18, y+14)])
    g.text("B", fold+14, y+11, 3.8)

    # Use a break across the skin instead of a false free edge at the crop.
    zoom, x, y = 5, 288, 93
    gauge = door["thickness"]
    tx, ty = x+gauge*zoom, y+depth*zoom
    u, v = x+17*zoom, y+gauge*zoom/2
    inside = affine_transform(section, (-zoom, 0, 0, zoom, x+x1*zoom, y-y0*zoom))
    clip = Polygon([(x-1, y-1), (u, y-1), (u, v-1), (u-1.5, v-.5),
                    (u+1.5, v+.5), (u, v+1), (u, ty+1), (x-1, ty+1)])
    _cut(g, inside.intersection(clip), "detail_B")
    _caption(g, "B    门板向柜内折边    5:1", 327, 66, 4.2)
    g.vertical(y, ty, x, x-14, number(depth))
    g.horizontal(x, tx, ty, ty+12, number(gauge))
    g.vertical(y, y+gauge*zoom, u, u+13, number(gauge))
    _caption(g, "门板内侧视图与柜前正视图左右相反。", 327, 199)


def _has_cuts(piece):
    return any(cut.get("cutStatus") != "outside" for cut in piece.get("holes", ()))


def _door(g, views, mesh, pieces, request):
    door = pieces["door"]
    w, depth, h = door["size"]
    cut = _has_cuts(door)
    ratio = g.ratio
    x, y = 149, 128 if cut else 138
    left, right = x-w/(2*ratio), x+w/(2*ratio)
    top, foot = y-h/(2*ratio), y+h/(2*ratio)
    if top < 23 or right > 232:
        raise Crowded("门板上方或右侧缺少标注空间")
    sx = (left+28)/2-7
    pos = {"main": (x, y), "side": (sx, y)}
    for key, point in pos.items():
        g.view(key, views[key], *point)
    g.horizontal(left, right, top, top-12)
    g.vertical(top, foot, left, left-15)
    g.horizontal(sx-depth/(2*ratio), sx+depth/(2*ratio), top, top-12, outside=1)
    _door_section(g, door, y, left, right)
    if not cut and any(lock.get("kind") == "MS813" for lock in request.get("lockPlan", ())):
        _caption(g, "MS813 仅定位，门板未开锁孔。固定方式待核。", 327, 210)
    _notes(g, request, pieces, [
        "去除飞边、毛刺，板面不得有划伤、破损。折弯时避免拉边，四角焊后打磨平整。",
        "工程开孔、孔号及定位基准见同版孔位表。" if cut else "本图为成形件，弯角件、铰链管位置见门板焊接图。",
    ])
    return mark(g, mesh, pieces, request, pos,
                {"door": ("door", "main", "-x", "-z", right, foot, right+9, foot+9)})


def _slots(main, w, h):
    """Match the four open U slots by their tangent endpoints, excluding round holes."""
    from ae_sheet_dxf import _paths

    ends, corners = {}, []
    for edge in main:
        if edge["op"] != "path" or edge["layer"] != "VIEW":
            continue
        path = edge["d"]
        x, y = path[0][-2:]
        u, v = path[-1][-2:]
        if len(path) == 2 and path[-1][0] == "L":
            if (isclose(min(x, u), -w/2, abs_tol=.001) and isclose(min(y, v), -h/2, abs_tol=.001)
                    and isclose(abs(u-x), abs(y-v), abs_tol=.001) and abs(u-x) > .01):
                corners.append(abs(u-x))
            continue
        if not isclose(y, v, abs_tol=.001) or abs(x-u) < 1:
            continue
        mid = (x+u)/2
        radius = abs(x-u)/2
        # A spline's control polygon can extend beyond the actual circular
        # arc. Check its traced curve and tangent legs, not the control box.
        arc = [q for curve in _paths(path, lambda a, b: (a, b)) for q in curve.flattening(.002)]
        if (not arc or not isclose(max(abs(q.y-y) for q in arc), radius, abs_tol=.01)
                or any((q.y-y)*(1 if y > 0 else -1) > .001
                       or not isclose(hypot(q.x-mid, q.y-y), radius, abs_tol=.01) for q in arc)):
            continue
        lips = [False, False]
        for item in main:
            line = item.get("d", ())
            if len(line) != 2 or line[1][0] != "L":
                continue
            (_, a, b), (_, c, d) = line
            if (isclose(a, c, abs_tol=.001) and isclose(max(abs(b), abs(d)), h/2, abs_tol=.001)
                    and min(abs(b-y), abs(d-y)) < .001):
                for i, lip in enumerate((x, u)):
                    if isclose(a, lip, abs_tol=.001):
                        lips[i] = True
        if all(lips):
            ends[mid > 0, y > 0] = (abs(mid), abs(y), radius)
    if len(ends) != 4 or len(corners) != 1:
        raise ValueError("安装板的槽口或倒角不完整，请核对成形投影")
    slot = ends[False, False]
    if not all(isclose(a, b, abs_tol=.001) for fields in ends.values() for a, b in zip(slot, fields)):
        raise ValueError("安装板四处槽口不对称，请核对成形投影")
    return (*slot, corners[0])


def _slot_detail(g, main, left, top, w, h, side, stop, radius, corner):
    # The enlarged view is a clip of the actual part projection, without the
    # stud. Its centre is offset from the centre of the slot's semicircle.
    x, y, zoom = 321, 109, 3
    ox, oy = side-1.3*radius, stop-.7*radius
    crop = 23
    px, py = left+ox/g.ratio, top+oy/g.ratio
    g.circle(px, py, crop/g.ratio)
    t = crop/g.ratio/sqrt(2)
    g.path([(px-t, py+t), (left-12, py+22), (left-20, py+22)])
    g.text("A", left-16, py+19, 3.8)
    g.detail("A", main, (ox-w/2, oy-h/2), (x, y), crop, ratio=1/zoom)
    u, v = x-ox*zoom, y-oy*zoom
    cx, cy = u+side*zoom, v+stop*zoom
    r = radius*zoom
    g.cross(cx, cy, 2*r+8, 2*r+10)
    g.line(u, v+corner*zoom, u, v, witness=True)
    g.horizontal(u, cx, v, y-81, number(side))
    g.line(cx, cy, cx, v, "CENTER", .13)
    g.horizontal(cx-r, cx+r, cy, y+78, number(2*radius))
    g.vertical(v, cy, cx+r, x+82, number(stop))
    g.leader(cx+r/sqrt(2), cy+r/sqrt(2), (374, 175), "4×R"+number(radius))
    c = corner*zoom/2
    g.leader(u+c, v+c, (263, 57), "4×"+number(corner)+"×45°", False)


def _mount(g, views, mesh, pieces, request):
    part, main = pieces["mount"], views["main"]
    w, _, h = part["size"]
    a, b, radius, corner = _slots(main, w, h)
    g.sheet["reviewFacts"] = dict(slotX=float(2*a), slotZ=float(2*b))
    r = g.ratio
    x, y = 128, 144
    left, right = x-w/(2*r), x+w/(2*r)
    top, foot = y-h/(2*r), y+h/(2*r)
    if top < 35 or right > 204:
        raise Crowded("安装板槽口缺少尺寸线空间")
    g.view("main", main, x, y)
    for sx in (x-a/r, x+a/r):
        for sy in (y-b/r, y+b/r):
            g.cross(sx, sy, 2*radius/r+5, 2*radius/r+5)
    g.horizontal(left, right, top+corner/r, top-23)
    g.vertical(top, foot, right-corner/r, right+23)
    g.horizontal(x-a/r, x+a/r, y-b/r, top-11)
    g.vertical(y-b/r, y+b/r, x+a/r, right+11)
    _slot_detail(g, main, left, top, w, h, w/2-a, h/2-b, radius, corner)
    _caption(g, "A    左上槽口放大，四处开口均朝板端。", 321, 200)
    studs = {round(center(piece, 2), 4) for key, piece in pieces.items() if key.startswith("stud_")}
    if len(studs) == 2:
        _caption(g, f"槽底弧心纵距 {number(2*b)}，螺柱纵距 {number(max(studs)-min(studs))}。装配见 AZ-03。", 321, 211)
    _notes(g, request, pieces, [
        TOLERANCES,
        "去除飞边、毛刺，板面不得有划伤。槽宽和槽底半径见 A。"
        + ("工程开孔见同版孔位表。" if _has_cuts(part) else "按成品外边核对槽口位置，装配时板面朝门。"),
    ])
    return mark(g, mesh, pieces, request, {"main": (x, y)},
                {"mount": ("mount", "main", "x", "-z", left, foot, left-13, foot+8)})


def annotate(g, part, views, mesh, pieces, request):
    if part == "formed_brace":
        from ae_part_door_brace import draw

        notes = draw(g, views, pieces["brace_left"], _cut)
        _notes(g, request, pieces, [TOLERANCES, *notes])
        result = []
    elif part == "formed_door":
        result = _door(g, views, mesh, pieces, request)
    elif part == "formed_mount":
        result = _mount(g, views, mesh, pieces, request)
    else:
        raise ValueError("未登记的门板系列零件图")
    g.break_centers()
    return result
