"""Parameterized A3 series sheets, all dimensions taken in the archived model datum."""

from math import hypot

from ae_part_holes import mark
from ae_projection_check import DOOR_WELDS, expected_projection, projection_axes
from ae_sheet_bridge import ADAPTIVE_RATIOS
from ae_sheet_fit import extent, try_mark, union
from ae_sheet_layout import center
from ae_sheet_marks import number
from ae_sheet_orthography import model_bounds
from engineering_assembly_layers import LAYER as OPPOSITE


# Each row or column shares a real projection datum. Preserve off-centre
# accessories when fitting the sheet, instead of centring each view by its ink.
_CASE = {"left": (0, 1), "front": (1, 1), "right": (2, 1), "rear": (3, 1),
         "above": (1, 0), "below": (1, 2)}
_LEAF = {"left": (0, 0), "front": (1, 0), "section": (1, 1)}
_PANELS = {
    "formed_top": {"above": (0, 0), "front": (0, 1), "right": (1, 1)},
    "formed_bottom": {"main": (0, 0), "front": (0, 1), "side": (1, 0)},
    "formed_wrap": {"main": (0, 0), "side": (1, 0), "plan": (0, 1)},
    "formed_mount": {"main": (0, 0)},
    "formed_door": {"side": (0, 0), "main": (1, 0)},
    "formed_door_right": {"side": (0, 0), "main": (1, 0)},
    "formed_brace": {"upper": (0, 0), "main": (0, 1), "lower": (0, 2)},
}


def _place_axis(tracks, start, end, ratio, minimum):
    """Never squash a view. Increase paper gaps only after finding a legal scale."""
    used = sum((b-a)/ratio for a, b in tracks)
    count = len(tracks)-1
    room = end-start-used
    if room < count*minimum:
        return None
    gap = min(room / count, minimum+20) if count else 0
    cursor = start + (room-count*gap)/2
    result = []
    for a, b in tracks:
        result.append(cursor-a/ratio)
        cursor += (b-a)/ratio+gap
    return result


def series_layouts(part, views):
    grid = _PANELS.get(part, _LEAF if part in DOOR_WELDS else _CASE)
    if grid.keys() != views.keys():
        raise ValueError("AE 工程图投影方向与图幅不一致")
    native = {k: union(extent(i) for i in items if i["layer"] != OPPOSITE)
              for k, items in views.items()}

    def tracks(axis):
        for i in range(max(pt[axis] for pt in grid.values())+1):
            spans = [native[k] for k in grid if grid[k][axis] == i]
            yield min(v[axis] for v in spans), max(v[axis+2] for v in spans)

    cols, rows = list(tracks(0)), list(tracks(1))
    weld = part in DOOR_WELDS
    case = grid is _CASE
    # Leave the lower right free for the weld BOM and the normal title block.
    # A second placement uses the full width for especially wide, short doors.
    windows = ((47, 221, 27, 220), (47, 394, 27, 167)) if weld else (
        ((42, 398, 13, 223),) if case else ((48, 390, 29, 218),))
    for ratio in ADAPTIVE_RATIOS:
        for left, right, top, bottom in windows:
            xs = _place_axis(cols, left, right, ratio, 26 if case else 28)
            ys = _place_axis(rows, top, bottom, ratio, 25 if case else 26)
            if xs and ys:
                yield ratio, {k: (xs[i], ys[j]) for k, (i, j) in grid.items()}


def _box(native, origin, ratio):
    x, y = origin
    l, t, r, b = native
    return x+l/ratio, y+t/ratio, x+r/ratio, y+b/ratio


def _outline(values):
    return union(extent(i) for i in values if i["layer"] != OPPOSITE)


def _project(point, mid, axes):
    return tuple((point[abs(a)-1]-mid[abs(a)-1]) * (1 if a > 0 else -1) for a in axes)


def _bounds(piece, mid, axes, origin, ratio):
    a, b = (_project(row, mid, axes) for row in piece["bounds"])
    return _box((*map(min, a, b), *map(max, a, b)), origin, ratio)


def _pitch(g, pos, axes, mid, boxes, pieces):
    """Measure actual piloting studs. Do not substitute mounting slots for holes."""
    x, y = pos["rear"]
    studs = [row for key, row in pieces.items() if key.startswith("stud_")]
    points = [_project([center(q, i) for i in range(3)], mid, axes["rear"]) for q in studs]
    if not points:
        return
    xs = sorted({x + round(u, 5)/g.ratio for u, _ in points})
    ys = sorted({y + round(v, 5)/g.ratio for _, v in points})
    l, t, r, b = boxes["rear"]
    for dx, dy in points:
        g.cross(x+dx/g.ratio, y+dy/g.ratio, 3, 3)
    if len(xs) >= 2:
        try_mark(g, type(g).horizontal, xs[0], xs[-1], ys[0], t-8)
    if len(ys) >= 2:
        try_mark(g, type(g).vertical, ys[0], ys[-1], r, r+8)
    if g.sheet["key"] == "assembly" and "mount" in pieces:
        a, c, u, v = _bounds(pieces["mount"], mid, axes["rear"], pos["rear"], g.ratio)
        try_mark(g, type(g).horizontal, a, u, v, b+10)
        try_mark(g, type(g).vertical, c, v, l, l-8)


def _cabinet(g, part, pos, axes, mid, boxes, pieces, mesh, envelope):
    size = mesh["dimensions"]
    w, h, d = (size[k] for k in ("width", "height", "depth"))
    r = g.ratio
    outer = part == "assembly"
    depth = d if outer else pieces["wrap"]["size"][1]
    x, y = pos["front"]
    x0, x1 = x-w/(2*r), x+w/(2*r)
    y0, y1 = y-h/(2*r), y+h/(2*r)
    l, t, u, v = boxes["front"]
    g.horizontal(x0, x1, y0, t-8, number(w))
    g.vertical(y0, y1, x0, l-8, number(h))
    side, _ = pos["left"]
    g.horizontal(side-depth/(2*r), side+depth/(2*r), y0, boxes["left"][1]-8, number(depth))
    for name, (x, y) in pos.items():
        dw = depth if name in ("left", "right") else w
        dh = depth if name in ("above", "below") else h
        g.cross(x, y, dw/r+3, dh/r+3)
    if envelope:
        low, high = envelope
        for axis, nominal, fn, key in ((2, h, type(g).vertical, "front"),
                                       (0, w, type(g).horizontal, "front"),
                                       (1, d, type(g).horizontal, "left")):
            span = high[axis] - low[axis]
            if span > nominal+.05:
                a, b, c, e = boxes[key]
                coord = (b, e, c, c+10) if axis == 2 else (a, c, b, b-16)
                try_mark(g, fn, *coord, number(span)+" 含附件")
    if outer:
        for leaf in ("door", "door_right"):
            if leaf not in pieces:
                continue
            a, b, c, e = _bounds(pieces[leaf], mid, axes["front"], pos["front"], r)
            try_mark(g, type(g).horizontal, a, c, e, v+10)
            if leaf == "door":
                try_mark(g, type(g).vertical, b, e, u, u+8)
    _pitch(g, pos, axes, mid, boxes, pieces)


def _leaf(g, part, pos, axes, mid, boxes, pieces):
    door = pieces[part.removesuffix("_weld")]
    l, t, r, b = _bounds(door, mid, axes["front"], pos["front"], g.ratio)
    x, y = pos["front"]
    g.horizontal(l, r, t, t-9)
    g.vertical(t, b, r, r+15)
    g.cross(x, y, r-l+4, b-t+4)
    # The section is taken at the common cabinet mid-height, looking down.
    for a, sign in ((l, -1), (r, 1)):
        u = a+sign*5
        g.line(a, y, u, y)
        g.line(u, y-8, u, y)
        g.arrow(u, y, 0, -1)
        g.text("A", u, y-12)
    a, c, u, v = boxes["section"]
    g.text("A–A", (a+u)/2, c-8)
    g.vertical(c, v, u, u+9)
    a, c, u, v = boxes["left"]
    g.horizontal(a, u, c, c-9)
    hinges = [pieces[k] for k in expected_projection(part, pieces)["front"] if k.startswith("hinge_")]
    levels = sorted({y+(mid[2]-center(q, 2))/g.ratio for q in hinges})
    for aa, bb in zip([t, *levels], [*levels, b]):
        try_mark(g, type(g).vertical, aa, bb, l, l-11)


def _formed(g, part, pos, boxes):
    key = "front" if part == "formed_top" else "main"
    l, t, r, b = boxes[key]
    g.horizontal(l, r, t, t-9)
    g.vertical(t, b, l, l-9)
    g.cross(*pos[key], r-l+3, b-t+3)
    if part == "formed_brace":
        for name in ("upper", "lower"):
            u, a, v, c = boxes[name]
            g.vertical(a, c, v, v+9)
    elif "side" in boxes or "right" in boxes:
        name = "side" if "side" in boxes else "right"
        a, c, u, v = boxes[name]
        g.horizontal(a, u, c, c-9)
    if "plan" in boxes:
        a, c, u, v = boxes["plan"]
        g.vertical(c, v, a, a-9)


def _annotate_cuts(g, part, pos, axes, mid, boxes, mesh, pieces, request):
    """Project every saved aperture in its own wall coordinates, including AE05."""
    if part in ("assembly", "body_weld"):
        faces = {"top": "below", "bottom": "above", "back": "rear", "right": "left", "left": "right"}
        if part == "assembly":
            faces.update(door="front", door_right="front", mount="rear")
    elif part in DOOR_WELDS:
        faces = {part.removesuffix("_weld"): "front"}
    elif part == "formed_wrap":
        faces = {"back": "main", "left": "side", "right": "side"}
    elif part == "formed_brace":
        return []
    else:
        faces = {part.removeprefix("formed_"): "front" if part == "formed_top" else "main"}
    mapping = {}
    for face, view in faces.items():
        # Rails may move around the installed hardware. The measurement
        # datum must stay on the panel and must never follow an overhang.
        if face in ("top", "bottom") or part in DOOR_WELDS:
            native = pieces[face]
        else:
            native = {"bounds": model_bounds(part, pieces)}
        l, t, r, b = _bounds(native, mid, axes[view], pos[view], g.ratio)
        x0 = r if face in ("back", "right") or part in DOOR_WELDS else l
        y0 = b if face == "bottom" or part in DOOR_WELDS else t
        u, v = (("-" if a < 0 else "")+"xyz"[abs(a)-1] for a in axes[view])
        mapping[face] = ("datum", view, u, v, x0, y0, boxes[view][2]+8, boxes[view][3]+9)
    hidden = ("mount",) if part == "assembly" else ("right", "back") if part == "formed_wrap" else ()
    datum = dict(pieces, datum=dict(bounds=[mid, mid]))
    return mark(g, mesh, datum, request, pos, mapping, hidden_faces=hidden)


def _instructions(part, pieces, notes, marks):
    if part == "assembly":
        return notes
    if part == "body_weld":
        lines = ["拼焊前核对围板、顶板、底板及螺柱定位。",
                 "找平拼接边，焊后打磨光滑，复查外形与开孔。"]
        for prefix, title in (("stud_", "安装板螺柱"), ("earth_", "接地螺柱")):
            members = [q for k, q in pieces.items() if k.startswith(prefix)]
            if members:
                lines.append(f"{title} {len(members)} 根，" + "、".join(sorted({q["code"] for q in members})) + "。")
    elif part in DOOR_WELDS:
        members = expected_projection(part, pieces)["front"]
        panels = [pieces[k] for k in members if k.startswith("brace_")]
        levels = sorted({center(pieces[k], 2) for k in members if k.startswith("hinge_")})
        lines = ["主视为门板内侧，开孔与总装正视图左右相反。",
                 "铰链管按实际轴线定位。焊后复核外形及开孔，打磨平整。"]
        if levels:
            edge = pieces[part.removesuffix("_weld")]["bounds"][0][2]
            lines.append("铰链轴心距门板下边 " + "、".join(number(z-edge) for z in levels) + " mm。")
        if panels:
            lines.append(f"弯角件 {len(panels)} 根，检查两侧间距及焊接牢度。")
    else:
        lines = ["图签长、宽按同版展开切割轮廓标注，图中尺寸为成形尺寸。",
                 "去除毛刺，复核板面及折弯方向。"]
        if part in ("formed_door", "formed_door_right"):
            lines.append("主视为门板内侧，开孔与总装正视图左右相反。")
        if part == "formed_brace":
            qty = sum(k.startswith("brace_") for k in pieces)
            lines.append(f"每柜 {qty} 根，具体装配方向见门板焊接图。")
    if marks:
        lines.append(f"工程开孔 {len(marks)} 处，孔号、基准及坐标见同版孔位表。")
    lines.append("本图供工程核对，未经签审不得投产。")
    return lines


def _notes(g, lines, request):
    # Keep a full-width note area for long part instructions. The assembly
    # uses two columns so the six views always remain clear of the title block.
    g.text("技术要求", 32, 241, 4, left=True, layer="NOTE")
    project = " ".join(request["drawingProject"].split())
    g.text(project, 72, 241, 3.5, left=True, limit=151, layer="NOTE")
    columns = max(1, (len(lines)+6)//7)
    rows = (len(lines)+columns-1)//columns
    for i, value in enumerate(lines):
        column, index = divmod(i, rows)
        g.text(f"{i+1}. {value}", 32+198*column/columns, 248+6.15*index,
               3.5, left=True, limit=198/columns-6, layer="NOTE")


def _detail(g, source, origin, key, target, tag, label, scale, layers):
    x, y = target
    # Only use actual outlines. Prefer a point on the member to a clipping
    # rectangle or an inferred location that has no projected geometry.
    g.detail(tag, source, key, target, radius=20*scale, ratio=scale, layers=layers)
    g.text(label, x, y+25.5, 3.5, limit=64)
    a = origin[0]+key[0]/g.ratio
    b = origin[1]+key[1]/g.ratio
    g.circle(a, b, 20*scale/g.ratio)
    g.cross(x, y, 42, 42)


def _vertex(items, location, layers):
    x, y = location
    points = []
    for item in items:
        if item["layer"] not in layers:
            continue
        if item["op"] == "circle":
            points.append((item["cx"]+item["r"], item["cy"]))
        else:
            points.extend((v[-2], v[-1]) for v in item["d"] if len(v) > 1)
    return min(points, key=lambda p: hypot(p[0]-x, p[1]-y)) if points else None


def _details(g, part, pos, views, bare, boxes, mesh, pieces, mid, scene):
    """Enlarge native geometry, never any inherited example dimensions or blocks."""
    if g.ratio <= 1:
        return
    candidates = []
    axes = projection_axes(part)
    if part in ("assembly", "body_weld"):
        rear = bare["rear"]
        w, h = (mesh["dimensions"][k] for k in ("width", "height"))
        corner = [item for item in rear if item["layer"] == "VIEW" and item["op"] == "circle"
                  and 0 < w/2-item["cx"] < 30 and 0 < h/2+item["cy"] < 30]
        if corner:
            bore = min(corner, key=lambda c: c["r"])
            candidates.append(("rear", rear, (bore["cx"], bore["cy"]),
                               "背板孔 Ø"+number(2*bore["r"]), 1, ("VIEW",)))
        if part == "assembly":
            for placement in (scene or {}).get("placements", ()):
                if placement.get("type") != "lock":
                    continue
                lock = [i for i in views["front"] if i.get("lock") == placement["id"]]
                if lock:
                    a, b, c, e = _outline(lock)
                    scale = max(1, int(hypot(c-a, e-b)/39)+1)
                    candidates.append(("front", views["front"], ((a+c)/2, (b+e)/2),
                                       "门锁安装", scale, ("FITTING", "VIEW")))
                    break
    elif part in DOOR_WELDS:
        for family, label in (("hinge_", "铰链管焊接"), ("brace_", "弯角件焊接")):
            member = next((pieces[k] for k in expected_projection(part, pieces)["section"]
                           if k.startswith(family)), None)
            if member:
                loc = _project([center(member, i) for i in range(3)], mid, axes["section"])
                candidates.append(("section", views["section"], loc, label, 1, ("VIEW", "HIDDEN")))
    else:
        view = "main" if "main" in views else "front"
        if part == "formed_brace":
            view = "upper"
        a, b, _, _ = _outline(views[view])
        candidates.append((view, views[view], (a+10, b+10), "零件局部", 1, ("VIEW", "HIDDEN")))
    targets = [(346, 38), (82, 38), (345, 198), (80, 198)]
    if part in DOOR_WELDS:
        targets = [(325, 60), (325, 144), (59, 203)]
    for idx, (view, source, loc, caption, scale, layers) in enumerate(candidates):
        if scale >= g.ratio:
            continue
        # Centre on the actual bore or the full handle, even if its edge
        # is offset. A folded corner instead uses a visible BREP vertex.
        key = loc if view in ("rear", "front") and part in ("assembly", "body_weld") else _vertex(source, loc, layers)
        if key is None:
            continue
        for x, y in targets:
            if any(l < x+41 and r > x-26 and t < y+31 and b > y-27 for l, t, r, b in boxes.values()):
                continue
            tag = chr(ord("A")+idx+(1 if part in DOOR_WELDS else 0))
            if try_mark(g, _detail, source, pos[view], key, (x, y), tag, caption, scale, layers):
                targets.remove((x, y))
                break


def annotate_series(g, part, pos, views, bare, mesh, pieces, request, notes, scene, envelope):
    axes = projection_axes(part)
    low, high = model_bounds(part, pieces)
    mid = tuple((a+b)/2 for a, b in zip(low, high))
    boxes = {key: _box(_outline(values), pos[key], g.ratio) for key, values in views.items()}
    for key, origin in pos.items():
        g.view(key, views[key], *origin)
    if part in ("assembly", "body_weld"):
        _cabinet(g, part, pos, axes, mid, boxes, pieces, mesh, envelope)
    elif part in DOOR_WELDS:
        _leaf(g, part, pos, axes, mid, boxes, pieces)
    else:
        _formed(g, part, pos, boxes)
    marks = _annotate_cuts(g, part, pos, axes, mid, boxes, mesh, pieces, request)
    _notes(g, _instructions(part, pieces, notes, marks), request)
    _details(g, part, pos, views, bare, boxes, mesh, pieces, mid, scene)
    g.break_centers()
    return marks
