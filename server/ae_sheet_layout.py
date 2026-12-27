"""First-angle AE layouts in A3 paper mm. Dimensions use this revision's solids."""

from collections import defaultdict
from math import atan2, cos, degrees, hypot, radians, sin

from ae_sheet_marks import number, label_width


LAYOUTS = {
    "assembly": dict(front=(161, 146), left=(67, 146), right=(256, 146), rear=(353, 146),
                     above=(161, 48), below=(161, 244)),
    "body_weld": dict(front=(175, 148), left=(82, 148), right=(267, 148), rear=(353, 148),
                      above=(175, 46), below=(175, 246)),
    "door_weld": dict(front=(160, 98), left=(78, 98), section=(160, 166)),
    "formed_top": dict(front=(188, 171), above=(188, 60), right=(329, 171)),
}
FACES = {"door": "front", "top": "below", "bottom": "above", "left": "right", "right": "left",
         "back": "rear", "mount": "rear"}


def center(piece, axis):
    lo, hi = piece["bounds"]
    return (lo[axis] + hi[axis]) / 2


def _corners(piece, axis):
    return tuple(t[axis] for t in piece["bounds"])


def _cabinet(g, part, pos, mesh, pieces, envelope):
    r = g.ratio
    outer = part == "assembly"
    size = mesh["dimensions"]
    w, h, d = size["width"], size["height"], size["depth"]
    shell = pieces["wrap"]
    span = d if outer else shell["size"][1]
    # Y=20 is the established return datum in engineering_hinge_cad.replace_wrap.
    front = d - 20
    for key, (x, y) in pos.items():
        width, height = (w, span) if key in ("above", "below") else (span if key in ("left", "right") else w, h)
        g.cross(x, y, width/r + 2.5, height/r + 2.5)
    x, y = pos["front"]
    xl, xr, yt, yb = x-w/(2*r), x+w/(2*r), y-h/(2*r), y+h/(2*r)
    # Dimension the shell separately from the accessory envelope. A foot/eye
    # must not silently change the nominal cabinet height on a drawing.
    safe_top = yt
    if envelope is not None:
        lo, hi = envelope
        safe_top -= (hi[2]-h)/r
        if hi[2] - lo[2] > h + .05:
            g.vertical(safe_top, yb-lo[2]/r, xr, xr+(23 if outer else 19))
        if hi[0] - lo[0] > w + .05:
            g.horizontal(xl+lo[0]/r, xr+(hi[0]-w)/r, yt, safe_top-(22 if outer else 19))
    g.horizontal(xl, xr, yt, safe_top-(14 if outer else 10))
    g.vertical(yt, yb, xr, xr+(15 if outer else 10))
    if outer and "door" in pieces:
        # Finished door dimensions are the datums of detail B. Keep its height
        # on the hinge side and reserve the opposite rail for the lock station.
        a, b = pieces["door"]["bounds"]
        x1, x2 = xl+a[0]/r, xl+b[0]/r
        y1, y2 = yb-b[2]/r, yb-a[2]/r
        g.horizontal(x1, x2, y1, safe_top-6)
        if mesh["hinge"][0] > w/2:
            g.vertical(y1, y2, x2, xr+7)
        else:
            g.vertical(y1, y2, x1, xl-7)
    for side in ("left", "right"):
        sx = pos[side][0]
        sign = -1 if side == "right" else 1
        back_x = sx + sign*span/(2*r)
        if not outer or side == "left":
            g.horizontal(back_x - sign*(d if outer else front)/r, back_x, yt, safe_top-10,
                         number(d)+" 柜深" if outer else None)
            if envelope is not None and hi[1] - lo[1] > d + .05:
                g.horizontal(back_x - sign*(d-lo[1])/r, back_x + sign*(hi[1]-d)/r, yt, safe_top-18,
                             number(hi[1]-lo[1])+" 含附件")
        studs = [p for k, p in pieces.items() if k.startswith("earth_")
                 and sign * (center(p, 0) - w/2) > 0]
        if studs:
            # There may be two studs on the same wall. Dimension each from
            # the return, and one height per distinct station.
            stations = [(back_x-sign*(d-center(row, 1))/r, yb-center(row, 2)/r) for row in studs]
            datum = back_x-sign*front/r
            for i, (xx, yy) in enumerate(sorted(stations, key=lambda pt: abs(pt[0]-datum))):
                g.cross(xx, yy, 2.6, 2.6)
                g.horizontal(xx, datum, yb, yb+8+7*i, outside=-sign if abs(xx-datum)<6 else 0)
            for i, z in enumerate(sorted({yy for _, yy in stations}, reverse=True)):
                xx = min((xx for xx, yy in stations if yy == z), key=lambda px: abs(px-datum))
                g.vertical(z, yb, xx, sx-sign*(span/(2*r)+7+6*i), outside=-1)
            xx, yy = max(stations, key=lambda pt: abs(pt[0]-datum))
            qty = f"{len(studs)}-" if len(studs)>1 else ""
            g.leader(xx, yy, (xx+sign*10, yb+8), qty+studs[0]["code"]+" 接地螺柱", sign > 0,
                     h=2.9 if outer else 2.65)
            if outer:
                g.text("距前折边", datum-sign*8, yb+19, 2.8)
    if not outer:
        plan = mesh["parameters"].get("hingeMachining") or {}
        axes = sorted(plan.get("levels") or
                      [center(row, 2) for k, row in pieces.items() if k.startswith("hinge_")])
        if axes and plan.get("sides") != "none":
            heights = [yt, *(yb-z/r for z in reversed(axes)), yb]
            source, rail = (xr, xr+5) if mesh["hinge"][0] > w/2 else (xl, xl-8)
            for a, b in zip(heights, heights[1:]):
                g.vertical(a, b, source, rail)

    # In a rear view the X axis is reversed. Use the actual M8 bosses, not
    # the mounting plate slot centres or a width/height deduction.
    x, y = pos["rear"]
    xl, xr = x-w/(2*r), x+w/(2*r)
    bosses = [q for k, q in pieces.items() if k.startswith("stud_")]
    xs = sorted({round(x + (w/2-center(a, 0))/r, 7) for a in bosses})
    ys = sorted({round(y + (h/2-center(a, 2))/r, 7) for a in bosses})
    if len(xs) >= 2 and len(ys) >= 2:
        g.horizontal(xs[0], xs[-1], ys[0], safe_top-8)
        g.vertical(ys[0], ys[-1], xs[-1], xr+7)
        for stud in bosses:
            px, py = x + (w/2-center(stud, 0))/r, y + (h/2-center(stud, 2))/r
            g.cross(px, py, 2.7, 2.7)
        g.leader(xs[0], ys[-1], (xs[0]+5, ys[-1]-15),
                 f"{len(bosses)}-{bosses[0]['code']} 螺柱", h=2.65)
    if outer and "mount" in pieces:
        mount = pieces["mount"]
        mx = sorted(x+(w/2-v)/r for v in _corners(mount, 0))
        my = sorted(y+(h/2-v)/r for v in _corners(mount, 2))
        g.horizontal(*mx, my[0], safe_top-17)
        g.vertical(*my, mx[-1], xr+16)
        g.leader(mx[0], my[0]+14, (mx[0]+8, my[0]+24), "安装板", h=2.9)
        # The mounting plate and its studs are distinct from the four case bores.
        g.horizontal(xl, mx[0], my[1], yb+9, outside=-1)
        g.vertical(my[1], yb, xr, xr+23, outside=1)


def _door(g, pos, views, mesh, pieces):
    r = g.ratio
    door = pieces["door"]
    w, depth, h = door["size"]
    x, y = pos["front"]
    l, u = x-w/(2*r), y-h/(2*r)
    right, b = x+w/(2*r), y+h/(2*r)
    g.cross(x, y, w/r + 1.5, h/r + 1.5)
    g.horizontal(l, right, u, u-14)
    g.vertical(u, b, right, right+14)
    for key in ("brace_right", "brace_left"):
        if key not in pieces:
            continue
        xx = [x+(center(door, 0)-v)/r for v in _corners(pieces[key], 0)]
        out = l if sum(xx)/2 < x else right
        g.horizontal(out, min(xx) if out == l else max(xx), u, u-6, outside=-1 if out == l else 1)
    sx, _ = pos["left"]
    reach = max(q["bounds"][1][1] for k, q in pieces.items()
                if k == "door" or k.startswith(("brace_", "hinge_")))
    exterior = sx + (reach/2-door["bounds"][0][1])/r
    g.horizontal(exterior-depth/r, exterior, u, u-7)
    g.line(sx-2.8, y, sx+2.8, y, "CENTER")
    cut_y = y
    for side, sign in ((l, -1), (right, 1)):
        a = side+sign*3
        g.path([(side+sign*.8, cut_y), (a, cut_y), (a, cut_y+4)])
        g.arrow(a, cut_y+4, 0, -1)
        g.text("A", a+sign*2.4, cut_y+2, 3.2)

    sx, sy = pos["section"]
    g.text("A−A", sx, sy-6, 3.5)
    hinge_x, hinge_y, _ = mesh["hinge"]
    hinge_offset = center(door, 0) - hinge_x
    direction = 1 if hinge_offset >= 0 else -1
    edges = _corners(door, 0)
    inset = min(abs(hinge_x-edge) for edge in edges)
    hinges = sorted(center(p, 2) for k, p in pieces.items() if k.startswith("hinge_"))
    if not hinges:
        return
    for edge, z in ((u, hinges[-1]), (b, hinges[0])):
        cy = y+(center(door, 2)-z)/r
        side = right if direction == 1 else l
        g.vertical(edge, cy, side, side+direction*7)
    # The weld section includes the angle extending beyond the door return.
    # Centre the crop on the actual hinge tube, not a schematic U profile.
    rel_y = hinge_y - reach/2
    px, py = sx + hinge_offset/r, sy + rel_y/r
    g.circle(px, py, 2.35)
    g.path([(px-direction*1.5, py-1.8), (px-direction*9, py-10), (px-direction*14, py-10)])
    g.text("I", px-direction*11.5, py-12.2, 3.4)
    dx, dy = 318, 103
    g.detail("I", views["section"], (hinge_offset, rel_y), (dx, dy), 15)
    top = dy - (hinge_y-door["bounds"][0][1])
    edge = dx + direction*inset
    g.vertical(top, top+depth, edge, dx+direction*24, number(depth))
    g.vertical(top, dy, dx, dx+direction*18, number(dy-top))
    g.horizontal(dx, edge, dy, dy+20, number(inset))
    g.cross(dx, dy, 4, 4)


def _formed(g, pos, views, pieces):
    r = g.ratio
    width, depth, lip = pieces["top"]["size"]
    x, y = pos["front"]
    l, right = x - width/(2*r), x + width/(2*r)
    u, b = y-depth/(2*r), y+depth/(2*r)
    g.horizontal(l, right, u, u-11)
    g.vertical(u, b, l, l-25, number(depth, 1))
    g.line(x, u-4, x, b+4, "CENTER")
    # Pick the actual straight spans. The bend tangents vary with the stock gauge.
    def lines(view):
        for item in views[view]:
            if item["layer"] != "VIEW" or item["op"] != "path":
                continue
            a, c = item["d"][0], item["d"][-1]
            if len(item["d"]) == 2 and c[0] == "L":
                yield a[1], a[2], c[1], c[2]

    def horizontal(view, length):
        return [(abs(a-c), v) for a, v, c, t in lines(view) if abs(v-t)<.001 and abs(a-c)>length]

    bend = max(t for _, t in horizontal("right", lip*.6))
    flat = depth/2 + bend
    g.vertical(u, y+bend/r, l, l-12, number(flat))
    ax, ay = pos["above"]
    g.horizontal(l, right, ay-lip/(2*r), ay-12)
    g.vertical(ay-lip/(2*r), ay+lip/(2*r), l, l-7)
    shorter, z = max(horizontal("above", width*.6), key=lambda v: v[1])
    g.horizontal(ax-shorter/(2*r), ax+shorter/(2*r), ay+z/r, ay+14, number(shorter, 1))
    side_x, side_y = pos["right"]
    g.vertical(u, y+bend/r, side_x+lip/(2*r), side_x+14, number(flat))
    # Extend the visible slope to its theoretical sharp corner. Do not use a
    # rounded tangent-to-tangent length as a developed leg dimension.
    diagonal = [(a,v,c,t) for a,v,c,t in lines("right") if abs(c-a)>3 and abs(t-v)>3 and t+v > 0]
    a,v,c,t = max(diagonal, key=lambda line: max(line[1],line[3]))
    slope = (t-v)/(c-a)
    heel = v+(-lip/2-a)*slope
    angle = degrees(atan2(abs(t-v), abs(c-a)))
    limit = depth/2
    outer = bend - pieces["top"]["thickness"]
    offset = (outer+limit)/2
    cx, cy = side_x, side_y+offset/r
    g.circle(cx, cy, 5.6)
    g.path([(cx-4, cy-4), (cx-6.5, cy-8), (cx-12, cy-8)])
    g.text("A", cx-9, cy-10.5, 3.2)
    tx, ty = 337, 68
    g.detail("A", views["right"], (0, offset), (tx, ty), 16)
    start, end = tx-lip/2, tx+lip/2
    y0, y1, y2 = ty+outer-offset, ty+heel-offset, ty+limit-offset
    g.horizontal(start, end, y0, ty-21, number(lip))
    g.vertical(y0, y1, start, tx-22, number(heel-outer))
    g.vertical(y0, y2, start+(limit-heel)/slope, tx+22, number(limit-outer))
    tip = (start+(limit-heel)/slope, y2)
    leg = hypot(tip[0]-start, y2-y1)
    g.line(start, y1, start-5, y1+5)
    g.line(*tip, tip[0]-5, y2+5)
    g.line(start-4, y1+4, tip[0]-4, y2+4)
    g.arrow(start-4, y1+4, 1, 1, 1.6)
    g.arrow(tip[0]-4, y2+4, -1, -1, 1.6)
    g.text(number(leg), (start+tip[0])/2-6.2, (y1+y2)/2+6.2, 2.65, angle=45)
    g.path([(start+9*cos(radians(q)), y1+9*sin(radians(q))) for q in range(-90,46,3)])
    g.arrow(start, y1-9, 1, 0, 1.5)
    g.arrow(start+9/2**.5, y1+9/2**.5, 1, -1, 1.5)
    g.text(number(90+angle, 1)+"°", start+11, y1-4, 2.6, angle=58)
    g.leader(right-1.5, ay, (right+5, ay+5), number(90+angle, 1)+"°")



def _open_detail(g, key, view, at, origin, xy, caption, size):
    # Detail only small features actually exposed on this face.
    px, py = at
    cx, cy = origin
    x, y = xy
    radius = max(24, size * .9)
    local = (px-cx)*g.ratio, (py-cy)*g.ratio
    g.detail(key, view, local, xy, radius, ratio=2.4)
    g.cross(x, y, size/2.4+3, size/2.4+3)
    g.circle(px, py, radius/g.ratio)
    sign = -1 if px >= cx else 1
    dy = -1 if py >= cy else 1
    g.path([(px+sign*.8*radius/g.ratio, py+dy*.6*radius/g.ratio),
            (px+sign*10, py+dy*8), (px+sign*15, py+dy*8)])
    g.text(key, px+sign*12.5, py+dy*8-2.25, 3.1)
    g.leader(x-size/4.8, y, (x-15, y-10), caption, False, h=2.9)


def _holes(g, part, pos, mesh, pieces, right, views, envelope, assembly):
    """Bind both leaders and schedule-only holes to the actual cut in the saved solid."""
    from cut_shapes import label
    from engineering_openings import RESULT_LABELS
    size = mesh["dimensions"]
    w, h, d = size["width"], size["height"], size["depth"]
    registered = {q["id"]: q for piece in pieces.values() for q in piece.get("holes", ())}
    by_view = defaultdict(list)
    annotations = []
    swap = {"left": "right", "right": "left"} if right else {}
    for hole in mesh["parameters"]["holes"]:
        face = swap.get(hole["face"], hole["face"])
        if ((part == "formed_top" and face != "top") or (part == "door_weld" and face != "door")
                or (part == "body_weld" and face in ("door", "mount"))):
            continue
        cut = registered[hole["id"]]
        if cut.get("cutStatus") == "outside":
            continue
        x, y, z = cut["worldCenter"]
        view = FACES[face]
        dx = x-w/2
        dy = y-(center(pieces["wrap"], 1) if part == "body_weld" else d/2)
        dz = h/2-z
        if part == "door_weld":
            view, local = "front", (center(pieces["door"], 0)-x, center(pieces["door"], 2)-z)
        elif part == "formed_top":
            view, local = "front", (x-center(pieces["top"], 0), center(pieces["top"], 1)-y)
        else:
            local = {"front": (dx, dz), "rear": (-dx, dz), "left": (dy, dz),
                     "right": (-dy, dz), "above": (dx, dy), "below": (dx, -dy)}[view]
        cx, cy = pos[view]
        px, py = cx + local[0]/g.ratio, cy + local[1]/g.ratio
        state = cut.get("cutStatus", "through")
        spec = label(hole) if state == "through" else RESULT_LABELS.get(state, "见孔位表")
        row = dict(id=cut["id"], face=face, view=view, worldCenter=cut["worldCenter"],
                   center=[px*g.ratio, (297-py)*g.ratio], spec=spec,
                   visibility="hidden" if face == "mount" else "visible", labelPlacement="schedule")
        annotations.append(row)
        by_view[view].append((px, py, row, hole))

    detail_count = 0
    for view, entries in by_view.items():
        visible = [(px, py) for px, py, row, _ in entries if row["visibility"] == "visible"]
        face = next((row["face"] for _, _, row, _ in entries if row["visibility"] == "visible"), None)
        if visible and face in ("door", "top", "bottom", "left", "right", "back"):
            _locate(g, part, face, visible, *pos[view], pieces, size, envelope, assembly)
        # A dense array has its own verified coordinate table. Group identical
        # apertures and place only leaders that fit without obscuring a neighbour.
        grouped = defaultdict(list)
        for px, py, row, hole in entries:
            if row["visibility"] == "hidden":
                continue
            grouped[(row["face"], row["spec"])].append((px, py, row, hole))
        occupied = _line_boxes(g)
        for (_, spec), rows in grouped.items():
            px, py, row, hole = rows[0]
            if len(rows) > 1:
                caption = f"{len(rows)}-{spec}"
            else:
                caption = f"{row['id']}  {spec}"
            cx, cy = pos[view]
            if (part == "assembly" and detail_count < 2 and
                    assembly.detail_size(hole, views[view], px-cx, py-cy, g.ratio)):
                letter = assembly.cut_letter(detail_count)
                target = ((73, 39), (390, 39))[detail_count]
                extent = max(hole.get(k, 0) for k in ("width", "diameter", "height"))
                if assembly.try_mark(g, _open_detail, letter, views[view], (px, py), (cx, cy),
                                     target, caption, extent):
                    for _, _, r, _ in rows:
                        r["labelPlacement"] = "view-and-table"
                        r["detail"] = letter
                    detail_count += 1
                    occupied = _line_boxes(g)
                    continue
            leader = _leader_site(g, occupied, (px, py), (cx, cy), caption, hole)
            if leader is not None:
                start, bend, rightwards = leader
                g.leader(*start, bend, caption, rightwards, h=2.65)
                for _, _, mark, _ in rows:
                    mark["labelPlacement"] = "view-and-table"
    return annotations


def _line_boxes(g):
    """Conservative bounds for avoiding printed edges, braces and dimension lines."""
    edges = []
    for item in g.items:
        if item["layer"] not in {"VIEW", "HIDDEN", "FITTING", "DIM"} or item["op"] == "text":
            continue
        if item["op"] == "circle":
            x, y, r = item["cx"], item["cy"], item["r"]
            edges.append((x-r, y-r, x+r, y+r))
        else:
            coords = [(v[i], v[i+1]) for v in item["d"] for i in range(1, len(v), 2)]
            xs, ys = zip(*coords)
            edges.append((min(xs), min(ys), max(xs), max(ys)))
    return edges


def _cuts_text(bounds, px, py, dx, dy, start):
    # Clip an oblique leader in parameter space against a padded text box.
    x0, y0, x1, y1 = bounds
    a, b = sorted(((x0-.45-px)/dx, (x1+.45-px)/dx))
    c, d = sorted(((y0-.45-py)/dy, (y1+.45-py)/dy))
    return max(a, c, start) <= min(b, d, 1)


def _leader_site(g, edges, origin, center, caption, hole):
    """Keep aperture labels clear of the geometry and the other dimensions."""
    px, py = origin
    sx = -1 if px >= center[0] else 1
    sy = -1 if py >= center[1] else 1
    width = label_width(caption, 2.65)+2
    for run, rise in ((7, 10), (6, 16), (11, 21), (4, 24), (15, 8), (13, 29), (24, 16), (39, 14), (48, 20)):
        distance = hypot(run, rise)
        factor = hole.get("diameter", 0)/(2*g.ratio*distance)
        if hole["type"] == "rectangle":
            factor = min(hole["width"]/run, hole["height"]/rise)/(2*g.ratio)
        if (1-factor)*distance < 3:
            continue
        for dx, dy in ((sx, sy), (sx, -sy), (-sx, sy), (-sx, -sy)):
            x, y = px+dx*run, py+dy*rise
            a, b = sorted((x, x+width*dx))
            if (a < 29 or b > 410 or y < 13 or y > 286
                    or (y > 220 and b > 232) or (y > 239 and a < 125)):
                continue
            if any(a < x2+1 and b > x1-1 and y-4 < y2+1 and y > y1-1 for x1,y1,x2,y2 in g.occupied):
                continue
            if any(a < x2+.35 and b > x1-.35 and y-4 < y2+.35 and y > y1-.35 for x1,y1,x2,y2 in edges):
                continue
            if any(_cuts_text(box, px, py, dx*run, dy*rise, factor) for box in g.occupied):
                continue
            return (px+factor*dx*run, py+factor*dy*rise), (x, y), dx > 0


def _locations(g, coordinates, datum, rail, offset, horizontal):
    """Use separate chains when adjacent centres are too close for arrows."""
    points = {}
    for pos, source in coordinates:
        key = round(pos, 6)
        if key not in points or abs(source-rail) < abs(points[key]-rail):
            points[key] = source
    chains = [[], []]
    for pos in sorted(points, key=lambda v: abs(v-datum)):
        chain = next((row for row in chains if not row or abs(row[-1]-pos) >= 7), None)
        if chain is None or len(chain) >= 7:
            return  # Dense patterns keep the separately verified coordinate table.
        chain.append(pos)
    dimension = g.horizontal if horizontal else g.vertical
    for i, row in enumerate(chains):
        start = datum
        for stop in row:
            outside = (1 if stop<start else -1) if abs(start-stop)<6 else 0
            dimension(start, stop, points[stop], rail+i*offset, outside=outside)
            start = stop


def _locate(g, part, face, points, cx, cy, pieces, size, envelope, assembly=None):
    """Witness from actual edges. The inside door reverses the horizontal datum."""
    r = g.ratio
    for px, py in points:
        g.cross(px, py, 6.4, 6.4)
    if part == "door_weld":
        w, _, h = pieces["door"]["size"]
        x0, y0 = cx+w/(2*r), cy+h/(2*r)
        y_rail, x_rail = y0+8, cx-w/(2*r)-12
    elif part == "formed_top":
        w, h, _ = pieces["top"]["size"]
        x0, y0 = cx-w/(2*r), cy-h/(2*r)
        y_rail, x_rail = cy+h/(2*r)+10, cx+w/(2*r)+10
    elif face == "door":
        x0, y0 = cx-size["width"]/(2*r), cy-size["height"]/(2*r)
        foot = -envelope[0][2] if envelope else 0
        y_rail, x_rail = y0+(size["height"]+foot)/r+8, x0-16
    elif face in ("left", "right"):
        direction = 1 if face == "right" else -1
        span = size["depth"] if part == "assembly" else pieces["wrap"]["size"][1]
        x0 = cx + direction*span/(2*r)
        y0 = cy - size["height"]/(2*r)
        y_rail = y0 - (27 if part=="assembly" else 18)
        x_rail = cx - direction*(span/(2*r)+9)
    elif face == "back":
        x0, y0 = cx+size["width"]/(2*r), cy-size["height"]/(2*r)
        distance = 17 if part == "assembly" else 8
        y_rail, x_rail = cy+size["height"]/(2*r)+distance, cx-size["width"]/(2*r)-distance
    else:
        plate = pieces[face]
        width, depth, _ = plate["size"]
        origin = size["depth"]/2 if part=="assembly" else center(pieces["wrap"], 1)
        sign = 1 if face == "top" else -1
        x0 = cx-width/(2*r)
        y0 = cy+sign*(origin-plate["bounds"][1][1])/r
        y_rail, x_rail = y0+sign*(depth/r+8), x0-8
    for coords, datum, rail, centre, horizontal in (
            (points, x0, y_rail, cy, True), ([(v, u) for u, v in points], y0, x_rail, cx, False)):
        offset = 6 if rail > centre else -6
        if assembly is None:
            _locations(g, coords, datum, rail, offset, horizontal)
        else:
            for candidate in (rail, rail+offset):
                if assembly.try_mark(g, _locations, coords, datum, candidate, offset, horizontal):
                    break


def _notes(g, part, request, count):
    lines = {
        "body_weld": ["拼焊前核对围板、顶板、底板及螺柱位置。",
                      "焊后检查箱体外形尺寸及开孔，核对接地螺柱位置。"],
        "door_weld": ["主视图为门板内侧，开孔与总装正视图左右相反。",
                      "铰链按轴线定位，弯角件与门板焊接后核对位置及平整度。"],
        "formed_top": ["去除飞边及毛刺，板面不得有划伤、破损。",
                       "折弯时避免拉边，按图核对成形尺寸和折边方向。",
                       "图签长、宽取自本版展开轮廓。"],
    }[part]
    if count:
        lines.append(f"本图涉及 {count} 处工程开孔，孔号、基准及完整坐标见同版孔位表。")
    lines.append("本图供工程核对，未经签审不得投产。")
    y = 284 - len(lines)*6.4
    g.text("技术要求", 31, y, 3.6, left=True, layer="NOTE")
    for i, line in enumerate(lines, 1):
        g.text(f"{i}. {line}", 31, y+i*6.4, 3.35, left=True, limit=96, layer="NOTE")
    project = " ".join(request["drawingProject"].split())
    y = 228 if part != "door_weld" else 215 - 7*g.bom_rows
    g.text(project, 240, y, 3.2, left=True, limit=160, layer="NOTE")


def annotate(g, part, views, mesh, pieces, request, envelope=None, assembly=None):
    pos = LAYOUTS[part]
    if views.keys() != pos.keys():
        raise ValueError("工程视图缺失或多出未排版视图")
    for name, origin in pos.items():
        g.view(name, views[name], *origin)
    if part in ("assembly", "body_weld"):
        _cabinet(g, part, pos, mesh, pieces, envelope)
    elif part == "door_weld":
        _door(g, pos, views, mesh, pieces)
    else:
        _formed(g, pos, views, pieces)
    if part == "assembly":
        assembly.draw(g, pos, views, request)
    annotations = _holes(g, part, pos, mesh, pieces, request["doorHinge"] == "right", views, envelope, assembly)
    if part == "assembly":
        assembly.check(g, annotations)
    else:
        _notes(g, part, request, len(annotations))
    g.break_centers()
    return annotations
