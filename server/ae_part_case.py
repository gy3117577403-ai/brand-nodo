"""First-angle AE bottom and wrap drawings from the registered part projections."""

from math import atan, cos, degrees, hypot, isclose, radians, sin, sqrt

from ae_sheet_assembly import _detail_mark, mounting_pattern
from ae_sheet_marks import number


def _segments(view):
    """Select straight edges, excluding bend arcs, spline controls and hidden edges."""
    for item in view:
        if item["layer"] != "VIEW" or item["op"] != "path" or len(item["d"]) != 2:
            continue
        a, b = item["d"]
        if b[0] == "L":
            yield a[1], a[2], b[1], b[2]


def _edge(view, axis, at):
    """First real contact of a witness with a mitred or relieved outline."""
    hits = [p[1-axis] for x, y, u, v in _segments(view) for p in ((x, y), (u, v))
            if isclose(p[axis], at, abs_tol=.005)]
    if not hits:
        raise ValueError("尺寸界线与折边投影未对齐")
    return min(hits)


def _return(view, edge, tip, direction, gauge):
    """Find the theoretical corner from the straight portion of the actual fold.

    Work toward the tip in both projections. The bottom is viewed from below
    and the wrap from above, so their returns point in opposite directions.
    """
    lines = [(x, direction*y, u, direction*v) for x, y, u, v in _segments(view)
             if min(y*direction, v*direction) > tip-30 and min(x, u) > edge-30]
    legs = [(a, b, c, d) if b < d else (c, d, a, b) for a, b, c, d in lines
            if abs(a-c) > 3 and abs(d-b) > 3 and isclose(max(b, d), tip, abs_tol=.005)]
    verticals = [a for a, b, c, d in lines if abs(a-c) < .001 and abs(d-b) > 3]
    flats = [b for a, b, c, d in lines if abs(b-d) < .001 and abs(c-a) > 12]
    if (len(legs) != 1 or not verticals or not flats
            or not isclose(max(flats)-min(flats), gauge, abs_tol=.01)):
        raise ValueError("前折边的轮廓或料厚与本版实体不符")
    x, y, u, v = legs[0]
    left = min(verticals)
    slope = (v-y)/(u-x)
    knee = y + (left-x)*slope
    if not (left < u < edge and min(flats) < knee < tip):
        raise ValueError("前折边斜边方向与实体不符")
    return left, min(flats), max(flats), knee, u, slope


def _fold(g, letter, view, origin, target, edge, tip, sign, gauge):
    """Enlarge the same DXF edge group as the parent view, including bend radii."""
    left, base, datum, knee, end, slope = _return(view, edge, tip, sign, gauge)
    tx, ty = target
    lip = edge-left
    mid = (tip+base)/2
    px, py = (left+edge)/2, sign*mid
    radius = 16
    _detail_mark(g, letter, origin[0]+px/g.ratio, origin[1]+py/g.ratio,
                 radius/g.ratio, sign, origin[0]+edge/g.ratio+sign*14, -sign*14)
    zoom = 2
    g.detail(letter, view, (px, py), target, radius, ratio=1/zoom)
    x0, x1 = tx-lip*zoom/2, tx+lip*zoom/2
    y0, y1, y2 = (ty+(p-mid)*sign*zoom for p in (base, knee, tip))
    x2 = tx+(end-px)*zoom
    g.horizontal(x0, x1, y0, ty-sign*41, number(lip))
    g.vertical(y0, y1, x0, tx-42, number(knee-base))
    g.vertical(y0, y2, x2, tx+42, number(tip-base))

    # Extend both tangent lines to the virtual sharp, so the indicated
    # inclined length is the design leg, never the shorter tangent length.
    length = hypot(x2-x0, y2-y1)
    nx, ny = -abs(y2-y1)/length, sign*(x2-x0)/length
    for x, y in ((x0, y1), (x2, y2)):
        g.line(x, y, x+21*nx, y+21*ny)
    a, b, c, d = x0+19*nx, y1+19*ny, x2+19*nx, y2+19*ny
    g.line(a, b, c, d)
    g.arrow(a, b, c-a, d-b, 2.3)
    g.arrow(c, d, a-c, b-d, 2.3)
    angle = degrees(atan(slope))
    g.text(number(length/zoom), (a+c)/2+3*nx, (b+d)/2+3*ny, angle=sign*angle)
    arc = 14
    theta = [radians(-90 + (angle+90)*n/45) for n in range(46)]
    g.path([(x0+arc*cos(t), y1+sign*arc*sin(t)) for t in theta])
    g.arrow(x0, y1-sign*arc, 1, 0, 2)
    g.arrow(x0+arc*cos(theta[-1]), y1+sign*arc*sin(theta[-1]), slope, -sign, 2)
    caption = number(90+angle, 1)+"°"
    g.leader(x0+arc, y1, (tx+30, ty+(26 if sign > 0 else -18.5)), caption)
    g.sheet["reviewFacts"] = dict(fold=float(tip-base))
    review = ""
    if number(tip-base) != "16.5":
        review = f"详图 {letter} 折边深度 {number(tip-base)}，原图 16.5，待核。"
    return datum, caption, review


def _place(g, views, pos):
    if views.keys() != pos.keys():
        raise ValueError("零件投影视图缺失或多出未排版视图")
    for name, xy in pos.items():
        g.view(name, views[name], *xy)


def _bottom(g, views, piece):
    width, depth, lip = piece["size"]
    r = g.ratio
    # Allow an uninterrupted rail between the main face and the return.
    x, y = 168, 88
    l, right = x-width/(2*r), x+width/(2*r)
    u, b = y-depth/(2*r), y+depth/(2*r)
    side = (right+410)/2
    front = (b+249)/2
    pos = {"main": (x, y), "side": (side, y), "front": (x, front)}
    _place(g, views, pos)
    datum, caption, review = _fold(g, "A", views["side"], pos["side"], (side, 188),
                                   lip/2, depth/2, -1, piece["thickness"])
    bend = y-datum/r
    g.horizontal(l, right, y+_edge(views["main"], 0, -width/2)/r, u-11)
    g.line(l, u, x+_edge(views["main"], 1, -depth/2)/r, u, witness=True)
    g.vertical(u, b, l, l-25, number(depth, 1))
    g.vertical(bend, b, l, l-12)
    g.line(x, u-4, x, b+4, "CENTER", .13)
    g.vertical(bend, b, side+lip/(2*r), side+16)
    top, low = front-lip/(2*r), front+lip/(2*r)
    g.vertical(top, low, l, l-10)
    g.horizontal(l, right, low, low+12)
    lines = list(_segments(views["front"]))
    a, v, c, t = min((row for row in lines if abs(row[1]-row[3]) < .001
                      and abs(row[0]-row[2]) > .6*width), key=lambda row: row[1])
    g.line(l, top, x+min(a, c)/r, top, witness=True)
    g.horizontal(x+a/r, x+c/r, front+v/r, top-12, number(abs(c-a), 1))
    a, v, c, t = max((row for row in lines if abs(row[0]-row[2]) > 3 and abs(row[1]-row[3]) > 3),
                     key=lambda row: row[0]+row[2])
    g.leader(x+(a+c)/(2*r), front+(v+t)/(2*r), (right+7, front-12), caption)
    notes = ["主视为仰视。去除飞边及毛刺，板面不得有划伤、破损。",
             "折边朝柜内，折弯时避免拉边。"+review,
             "按图复核成形尺寸和公差，合格后转焊接。图签长、宽取自本版展开轮廓。"]
    return pos, {"bottom": ("bottom", "main", "x", "y", l, b, right+10, b+10)}, notes


def _hinges(g, main, origin, width, height, mesh, side):
    """Measure the real front-return station pairs, preserving door handedness."""
    plan = mesh["parameters"].get("hingeMachining") or {}
    mode = plan.get("sides", "both")

    def flange(direction):
        return sorted((e["cy"], direction*e["cx"], e["r"]) for e in main if e["op"] == "circle"
                      and e["layer"] == "VIEW" and 0 < width/2-direction*e["cx"] < 22)

    circles, opposite = flange(side), flange(-side)
    if mode == "none":
        if circles or opposite:
            raise ValueError("围板前折边孔与无孔配置不符")
        return "本版前折边无铰链安装孔。装配方式待核。"
    if mode == "both":
        if (len(opposite) != len(circles) or any(abs(a-b) > .01 for pair in zip(circles, opposite)
                                                 for a, b in zip(*pair))):
            raise ValueError("围板两侧前折边的铰链孔组不对称")
    elif opposite:
        raise ValueError("围板未装铰链侧仍有铰链孔")
    if not circles or len(circles) % 2:
        raise ValueError("围板前折边未找到成对的铰链孔")
    y1, distance, radius = circles[0]
    x = side*distance
    pitch = circles[1][0]-y1
    centers = [(a[0]+b[0])/2 for a, b in zip(circles[::2], circles[1::2])]
    levels = sorted(height/2-z for z in plan.get("levels", ()))
    if (any(abs(u-distance) > .01 or abs(r-radius) > .01 for _, u, r in circles)
            or any(abs(b[0]-a[0]-pitch) > .01 for a, b in zip(circles[::2], circles[1::2]))
            or (levels and (len(levels) != len(centers)
                            or any(abs(a-b) > .01 for a, b in zip(levels, centers))))):
        raise ValueError("围板铰链孔与本版轴线或孔组不一致")
    ox, oy = origin
    edge = ox+side*width/(2*g.ratio)
    outer = ox+x/g.ratio
    stations = [oy+t/g.ratio for t in (-height/2, *centers, height/2)]
    for a, b in zip(stations, stations[1:]):
        g.vertical(a, b, outer, edge+10*side)
    for station in stations[1:-1]:
        g.cross(outer, station, 5, pitch/g.ratio+3)
    _detail_mark(g, "B", outer, stations[1], 17/g.ratio, side, edge+17*side, 24)

    tx, ty = 345, 57
    g.detail("B", main, (x, centers[0]), (tx, ty), 17, ratio=.5)
    for cy in (ty-pitch, ty+pitch):
        g.cross(tx, cy, 4*radius+4, 4*radius+4)
    setback = width/2-side*x
    g.horizontal(tx, tx+2*side*setback, ty-pitch, ty-42, number(setback))
    g.vertical(ty-pitch, ty+pitch, tx, tx-43, number(pitch))
    delta = sqrt(2)*radius
    count = len(circles)+len(opposite)
    g.leader(tx+delta, ty+pitch+delta, (tx+32, ty+33), f"{count}-Ø{number(2*radius)}")
    where = "两侧对称" if mode == "both" else ("位于右侧" if side > 0 else "位于左侧")
    return f"前折边铰链孔{where}，按孔组中心定位，紧固方式待核。"


def _rear(g, main, origin, width, height, side):
    """Read the pressed rings through the shell, not the nearby hinge holes."""
    rings = ({**item, "layer": "VIEW"} for item in main if item["op"] == "circle")
    xs, ys, bore = mounting_pattern(rings, width, height)
    cx, cy = origin
    x1, x2 = (cx+a/g.ratio for a in xs)
    y1, y2 = (cy+b/g.ratio for b in ys)
    left, top = cx-width/(2*g.ratio), cy-height/(2*g.ratio)
    edge = cx+side*width/(2*g.ratio)
    source = x1 if side < 0 else x2
    for x in (x1, x2):
        for y in (y1, y2):
            g.cross(x, y, 6, 6)
    g.horizontal(left, x1, y1, top-10, outside=-1)
    g.horizontal(x1, x2, y1, top-10)
    g.vertical(top, y1, source, edge+side*10, outside=-1)
    g.vertical(y1, y2, source, edge+side*10)
    g.vertical(top, 2*cy-top, edge, edge+side*20)
    delta = bore/sqrt(8)/g.ratio
    g.leader(x2+delta, y2+delta, (cx+width/(2*g.ratio)+15, y2+26), f"4-Ø{number(bore)} 柜背挂装孔")
    return bore


def _wrap(g, views, piece, mesh, request):
    width, depth, height = piece["size"]
    r = g.ratio
    x, y = 115, 105
    left, right = x-width/(2*r), x+width/(2*r)
    top, bottom = y-height/(2*r), y+height/(2*r)
    sx = (right+295)/2
    py = (bottom+256)/2
    pos = {"main": (x, y), "side": (sx, y), "plan": (x, py)}
    _place(g, views, pos)
    g.horizontal(left, right, top, top-20)
    g.cross(x, y, width/r+4, height/r+4)
    side = 1 if request["doorHinge"] == "right" else -1
    hinge_note = _hinges(g, views["main"], pos["main"], width, height, mesh, side)
    bore = _rear(g, views["main"], pos["main"], width, height, -side)
    datum, _, review = _fold(g, "C", views["plan"], pos["plan"], (345, 168),
                             width/2, depth/2, 1, piece["thickness"])
    g.sheet["reviewFacts"]["bore"] = float(bore)
    back = sx-depth/(2*r)
    g.horizontal(back, sx+datum/r, top, top-10)
    g.horizontal(back, sx+depth/(2*r), top, top-20, number(depth, 1))
    for at in (datum, depth/2):
        px = sx+at/r
        g.line(px, top, px, y+_edge(views["side"], 0, at)/r, witness=True)
    g.vertical(py-depth/(2*r), py+datum/r, left, left-11)
    g.line(x, py-depth/(2*r)-3, x, py+depth/(2*r)+3, "CENTER", .13)
    notes = ["去除飞边、毛刺，板面无划伤、破损。折弯避免拉边。"+review,
             "主视为柜内正视，左视图在右，对侧孔为虚线。按图复核尺寸和公差，合格后转焊接。",
             hinge_note]
    if not isclose(bore, 10, abs_tol=.01):
        notes.append(f"柜背挂装孔按模型 Ø{number(bore)} 标注，原图 Ø10，孔径待核。")
    mapping = {"back": ("wrap", "main", "x", "-z", left, bottom, left-28, bottom+5),
               "left": ("wrap", "side", "-y", "-z", back, bottom, sx+depth/(2*r)+10, bottom+10)}
    mapping["right"] = mapping["left"]
    return pos, mapping, notes


def annotate(g, part, views, mesh, pieces, request):
    """Compose all marks in paper millimetres with unscaled cut coordinates."""
    from ae_part_holes import mark
    from ae_sheet_reviews import sheet_notes

    if part == "formed_bottom":
        pos, mapping, notes = _bottom(g, views, pieces["bottom"])
    elif part == "formed_wrap":
        pos, mapping, notes = _wrap(g, views, pieces["wrap"], mesh, request)
    else:
        raise ValueError("未登记的箱体零件视图")
    notes.extend(sheet_notes(part, request, pieces, g.sheet.get("reviewFacts")))
    notes.append("开孔按同版孔位表复核。待核项不得据图加工，未经签审不得投产。")
    step = 5.6 if part == "formed_wrap" else 6.3
    y = 284-len(notes)*step
    g.text("技术要求（原图工艺待核）", 31, y, 3.8, left=True, layer="NOTE")
    for i, text in enumerate(notes, 1):
        g.text(f"{i}. {text}", 31, y+i*step, 3.5, left=True, limit=195, layer="NOTE")
    project = " ".join(request["drawingProject"].split())
    g.text(project, 240, 229, 3.5, left=True, layer="NOTE",
           limit=66 if part == "formed_bottom" else 170)
    annotations = mark(g, mesh, pieces, request, pos, mapping)
    g.break_centers()
    return annotations
