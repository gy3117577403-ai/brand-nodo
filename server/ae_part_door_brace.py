"""A3 formed angle. Dimensions come from the two projected wings and an actual mesh section."""

from math import isclose, sqrt

from ae_sheet_fit import Crowded
from ae_sheet_marks import number


def _centres(view):
    return sorted((edge["cx"], edge["cy"], edge["r"]*2)
                  for edge in view if edge["op"] == "circle" and edge["layer"] == "VIEW")


def _pattern(views, length):
    """The opposite wing has the same end bores, but no through row."""
    upper, lower = _centres(views["upper"]), _centres(views["lower"])
    if len(upper) != 2 or len(lower) < 4:
        raise ValueError("弯角件端孔或排孔未投影完整")
    row = lower[1:-1]
    x0, y, bore = row[0]
    pitch = (row[-1][0]-x0)/(len(row)-1)
    first, last = lower[0], lower[-1]
    def close(a, b):
        return isclose(a, b, abs_tol=.001)

    if (pitch <= 0 or not close(first[0], -last[0]) or not close(first[2], last[2])
            or not close(x0, -row[-1][0]) or not -length/2 < first[0] < x0
            or not all(close(x, x0+i*pitch) and close(v, y) and close(d, bore)
                       for i, (x, v, d) in enumerate(row))
            or not all(close(x, u) and close(v, -w) and close(w, y) and close(a, b)
                       for (x, v, a), (u, w, b) in zip(upper, [first, last]))):
        raise ValueError("弯角件两翼孔位或排孔节距不一致，需核对本版成形投影")
    return upper, lower, pitch


def _section_view(g, piece, x, y, row, hatch):
    from ae_installation import _section
    from shapely.affinity import affine_transform

    # Cut through the web between two actual holes. Paper right on the
    # orthographic view is -Z; the section arrows therefore look along -Z.
    width, depth, length = piece["size"]
    section_at = min(((a[0]+b[0])/2 for a, b in zip(row, row[1:])),
                     key=lambda q: abs(q+length*.16))
    plane = (piece["bounds"][1][2]+piece["bounds"][0][2])/2 - section_at
    section = _section({"solids": [piece]}, plane)
    x0, y0, x1, y1 = section.bounds
    if (section.geom_type != "Polygon" or not isclose(x1-x0, width, abs_tol=.01)
            or not isclose(y1-y0, depth, abs_tol=.01)):
        raise ValueError("弯角件横剖轮廓与本版成形尺寸不符")
    at = x+section_at/g.ratio
    g.line(at, y-10, at, y+10, "CENTER", .13)
    for side in (-1, 1):
        v = y+side*10
        g.line(at-8, v, at, v)
        g.arrow(at, v, -1, 0)
        g.text("A", at-4, v+side*3.8)

    # Keep the folded web on the correct side for the mirrored door.
    cx, cy, zoom = 365, 60, 4
    left, right = cx-width*zoom/2, cx+width*zoom/2
    top, foot = cy-depth*zoom/2, cy+depth*zoom/2
    print_shape = affine_transform(section, (zoom, 0, 0, -zoom, left-x0*zoom, top+y1*zoom))
    hatch(g, print_shape, "section_A")
    g.horizontal(left, right, top, top-11, number(width))
    web, free, sign = (left, right, 1) if print_shape.centroid.x < cx else (right, left, -1)
    g.vertical(top, foot, web, web-sign*12, number(depth))
    t = piece["thickness"]
    g.vertical(foot-t*zoom, foot, free, free+sign*12, number(t), outside=1)
    g.text("A−A    4:1", cx, 108, 4, layer="NOTE")


def _end_view(g, view, x, y, end, width, length):
    """Magnify the projected end, with dimensions to the actual tangent edges."""
    dx, dy, diameter = end
    px, py = x+dx/g.ratio, y+dy/g.ratio
    span = 8.5
    size = span/g.ratio/sqrt(2)
    g.circle(px, py, span/g.ratio)
    g.path([(px+size, py-size), (px+11, py-15), (px+17, py-15)])
    g.text("B", px+14, py-18)
    cx, cy, zoom = 358, 166, 4
    g.detail("B", view, (dx, dy), (cx, cy), span, ratio=1/zoom)
    r = diameter*zoom/2
    g.cross(cx, cy, 2*r+8, 2*r+8)
    edge = length/2-dx
    g.horizontal(cx, cx+edge*zoom, cy, cy+45, number(edge))
    sign = 1 if dy > 0 else -1
    inset = width/2-abs(dy)
    g.vertical(cy, cy+sign*inset*zoom, cx, cx+45, number(inset))
    g.leader(cx-r/sqrt(2), cy-r/sqrt(2), (cx-24, cy-40), "Ø"+number(diameter), False)


def draw(g, views, piece, request, hatch):
    width, depth, length = piece["size"]
    upper, lower, pitch = _pattern(views, length)
    row = lower[1:-1]
    r, x = g.ratio, 175
    left, right = x-length/(2*r), x+length/(2*r)
    if left < 42 or right > 306:
        raise Crowded("弯角件端部标注与局部详图间距不足")
    for name, y in (("upper", 41), ("main", 102), ("lower", 171)):
        g.view(name, views[name], x, y)
    for holes, y in ((upper, 41), (lower, 171)):
        for a, b, diameter in holes:
            size = diameter/r+3.5
            g.cross(x+a/r, y+b/r, size, size)

    # Projected wing chain. The last arrow pair is outside its short span.
    x0, x1 = x+upper[0][0]/r, x+upper[1][0]/r
    y = 41+upper[0][1]/r
    g.horizontal(x0, x1, y, 21)
    g.horizontal(x1, right, y, 21, outside=1)
    g.leader(x0+upper[0][2]/(2*r), y, (x0+19, 61), "2-Ø"+number(upper[0][2]))
    g.vertical(41-width/(2*r), 41+width/(2*r), right, right+11, outside=1)
    g.horizontal(left, right, 102+depth/(2*r), 128)
    g.vertical(102-depth/(2*r), 102+depth/(2*r), left, left-10)
    _section_view(g, piece, x, 102, row, hatch)

    a, b = x+row[0][0]/r, x+row[-1][0]/r
    y = 171+row[0][1]/r
    count, diameter = len(row), row[0][2]
    span = f"{count-1}×{number(pitch)}={number(row[-1][0]-row[0][0])}"
    g.horizontal(left, a, y, 198)
    g.horizontal(a, b, y, 198, span)
    g.horizontal(b, right, y, 198)
    g.leader(a+diameter/(2*r), y, (a+18, 150), f"{count}-Ø{number(diameter)}")
    _end_view(g, views["lower"], x, 171, lower[-1], width, length)

    notes = ["去除毛刺，折弯后核对两翼尺寸、槽口方向和孔位。"]
    if piece["code"] == "FJ.WJJ.510":
        notes += [
            f"本版排孔 {count}-Ø{number(diameter)}，孔距 {span}，两翼端孔 Ø{number(lower[0][2])}。",
            "同图号原图排孔 Ø3.4，孔距 18×25=450，端孔 Ø5。孔径、孔数及位置差异待核。",
        ]
        strip = request.get("structurePlan", {}).get("panels", {}).get("strips")
        status = "与本版通用安装条的差异" if strip else "本版未选配"
        notes.append(f"嘉盛前门安装条 FJ.JSAZT.347 {status}，配合孔位待核。")
    notes.append("本图供工程核对，禁止按待核尺寸加工。未经签审不得投产。")
    return notes
