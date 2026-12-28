"""First-angle AE layouts in A3 paper mm. Dimensions use this revision's solids."""

from collections import defaultdict
from math import atan2, cos, degrees, hypot, radians, sin, sqrt

from ae_sheet_marks import number, dimension_width
from ae_sheet_fit import check_print, extent as bounds, try_mark, union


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
    west = east = 0
    if envelope is not None:
        lo, hi = envelope
        safe_top -= (hi[2]-h)/r
        west, east = -lo[0]/r, (hi[0]-w)/r
        if hi[2] - lo[2] > h + .05:
            g.vertical(safe_top, yb-lo[2]/r, xr, xr+east+(23 if outer else 19))
        if hi[0] - lo[0] > w + .05:
            g.horizontal(xl+lo[0]/r, xr+(hi[0]-w)/r, yt, safe_top-(22 if outer else 19))
    g.horizontal(xl, xr, yt, safe_top-(14 if outer else 10))
    g.vertical(yt, yb, xr, xr+east+(15 if outer else 14))
    if outer and "door" in pieces:
        # Finished door dimensions are the datums of detail B. Keep its height
        # on the hinge side and reserve the opposite rail for the lock station.
        a, b = pieces["door"]["bounds"]
        x1, x2 = xl+a[0]/r, xl+b[0]/r
        y1, y2 = yb-b[2]/r, yb-a[2]/r
        g.horizontal(x1, x2, y1, safe_top-6)
        if mesh["hinge"][0] > w/2:
            g.vertical(y1, y2, x2, xr+east+7)
        else:
            g.vertical(y1, y2, x1, xl-west-7)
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
            front_extra = max(0, -lo[1]/r) if envelope is not None else 0
            for i, z in enumerate(sorted({yy for _, yy in stations}, reverse=True)):
                xx = min((xx for xx, yy in stations if yy == z), key=lambda px: abs(px-datum))
                g.vertical(z, yb, xx, sx-sign*(span/(2*r)+front_extra+7+6*i), outside=-1)
            xx, yy = max(stations, key=lambda pt: abs(pt[0]-datum))
            qty = f"{len(studs)}-" if len(studs)>1 else ""
            g.leader(xx, yy, (xx+sign*10, yb+8), qty+studs[0]["code"]+" 接地螺柱", sign > 0,
                     h=3.5)
            if outer:
                g.text("距前折边", xx+sign*20, yb+13, 3.5)
    if not outer:
        plan = mesh["parameters"].get("hingeMachining") or {}
        axes = sorted(plan.get("levels") or
                      [center(row, 2) for k, row in pieces.items() if k.startswith("hinge_")])
        if axes and plan.get("sides") != "none":
            heights = [yt, *(yb-z/r for z in reversed(axes)), yb]
            source, rail = (xr, xr+7) if mesh["hinge"][0] > w/2 else (xl, xl-8)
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
        g.vertical(ys[0], ys[-1], xs[-1], xr+west+7)
        for stud in bosses:
            px, py = x + (w/2-center(stud, 0))/r, y + (h/2-center(stud, 2))/r
            g.cross(px, py, 2.7, 2.7)
        g.leader(xs[0], ys[-1], (xs[0]+8, yb+16),
                 f"{len(bosses)}-{bosses[0]['code']} 螺柱", h=3.5)
    if outer and "mount" in pieces:
        mount = pieces["mount"]
        mx = sorted(x+(w/2-v)/r for v in _corners(mount, 0))
        my = sorted(y+(h/2-v)/r for v in _corners(mount, 2))
        g.horizontal(*mx, my[0], safe_top-17)
        g.vertical(*my, mx[-1], xr+west+16)
        g.leader(mx[1]-18, my[1], (mx[1]-12, yb+16), "安装板", h=3.5)
        # The mounting plate and its studs are distinct from the four case bores.
        g.horizontal(xl, mx[0], my[1], yb+9, outside=-1)
        g.vertical(my[1], yb, xr, xr+west+23, outside=1)
    return west, east, yt-safe_top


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
    g.text("A−A", sx, sy-reach/(2*r)-5, 4)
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
    radius = 22
    step = radius/r/2**.5
    g.circle(px, py, radius/r)
    g.path([(px-direction*step, py-step), (px-direction*12, py-12), (px-direction*20, py-12)])
    g.text("I", px-direction*16, py-15, 4)
    # All local offsets use the detail magnification. The printed figures
    # remain the actual distances to the finished door edges.
    zoom = 2
    dx = (235+415)/2 - direction*6
    dy = (222-7*max(2, g.bom_rows))/2
    g.detail("I", views["section"], (hinge_offset, rel_y), (dx, dy), radius, ratio=1/zoom)
    axis = hinge_y-door["bounds"][0][1]
    g.sheet["reviewFacts"] = dict(axis=float(axis), inset=float(inset))
    top = dy - axis*zoom
    edge = dx + direction*inset*zoom
    rail = dx+direction*(radius*zoom+11)
    g.vertical(top, top+depth*zoom, edge, rail+direction*11, number(depth))
    g.vertical(top, dy, dx, rail, number(axis))
    g.horizontal(dx, edge, dy, dy+radius*zoom+11, number(inset))
    g.cross(dx, dy, 12, 12)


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
    radius, zoom = 16, 2
    step = radius/r/2**.5
    g.circle(cx, cy, radius/r)
    g.path([(cx-step, cy-step), (cx-12, cy-12), (cx-20, cy-12)])
    g.text("A", cx-16, cy-15, 3.5)
    tx, ty = side_x, 54
    g.detail("A", views["right"], (0, offset), (tx, ty), radius, ratio=1/zoom)
    start, end = tx-lip*zoom/2, tx+lip*zoom/2
    y0, y1, y2 = (ty+(p-offset)*zoom for p in (outer, heel, limit))
    g.horizontal(start, end, y0, ty-41, number(lip))
    g.vertical(y0, y1, start, tx-42, number(heel-outer))
    tip = (start+(limit-heel)*zoom/slope, y2)
    g.vertical(y0, y2, tip[0], tx+42, number(limit-outer))
    leg = hypot(tip[0]-start, y2-y1)/zoom
    g.line(start, y1, start-15, y1+15)
    g.line(*tip, tip[0]-15, y2+15)
    g.line(start-14, y1+14, tip[0]-14, y2+14)
    g.arrow(start-14, y1+14, 1, 1, 2.3)
    g.arrow(tip[0]-14, y2+14, -1, -1, 2.3)
    g.text(number(leg), (start+tip[0])/2-16.2, (y1+y2)/2+16.2, 3.5, angle=45)
    arc = 14
    g.path([(start+arc*cos(radians(q)), y1+arc*sin(radians(q))) for q in range(-90,46,3)])
    g.arrow(start, y1-arc, 1, 0, 2)
    g.arrow(start+arc/2**.5, y1+arc/2**.5, 1, -1, 2)
    caption = number(90+angle, 1)+"°"
    g.leader(start+arc, y1, (tx+30, ty+26), caption)
    # Point to the actual mitre, even if the stock gauge changes its endpoints.
    x0, z0, x1, z1 = max((line for line in lines("above")
                           if abs(line[0]-line[2]) > 3 and abs(line[1]-line[3]) > 3),
                          key=lambda line: line[0]+line[2])
    g.leader(ax+(x0+x1)/(2*r), ay+(z0+z1)/(2*r), (right+6, ay+8), caption)
    g.sheet["reviewFacts"] = dict(shortEdge=float(shorter), fold=float(limit-outer))



def _open_detail(g, key, view, at, origin, xy, caption, hole, edge):
    # Detail only small features actually exposed on this face.
    px, py = at
    cx, cy = origin
    x, y = xy
    width = hole["diameter"] if hole["type"] == "circle" else hole["width"]
    size = max(width, hole.get("height", 0))
    radius = max(24, size * .9)
    local = (px-cx)*g.ratio, (py-cy)*g.ratio
    g.detail(key, view, local, xy, radius, ratio=2.4)
    g.cross(x, y, size/2.4+3, size/2.4+3)
    g.circle(px, py, radius/g.ratio)
    sign = 1 if px >= cx else -1
    dy = -1 if py >= cy else 1
    dx = edge-px
    factor = radius/(g.ratio*hypot(dx, 8))
    g.path([(px+factor*dx, py+dy*8*factor), (edge, py+dy*8), (edge+sign*6, py+dy*8)])
    g.text(key, edge+sign*3, py+dy*8-3, 3.5)
    g.leader(x-width/4.8, y, (x-15, y-10), caption, False, h=3.5)


def _holes(g, part, pos, mesh, pieces, request, views, envelope, assembly):
    """Bind both leaders and schedule-only holes to the actual cut in the saved solid."""
    from cut_shapes import label
    from engineering_openings import RESULT_LABELS
    size = mesh["dimensions"]
    w, h, d = size["width"], size["height"], size["depth"]
    registered = {q["id"]: q for piece in pieces.values() for q in piece.get("holes", ())}
    by_view = defaultdict(list)
    annotations = []
    swap = {"left": "right", "right": "left"} if request["doorHinge"] == "right" else {}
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

    if not assembly:
        _notes(g, part, request, pieces, len(annotations))
    if annotations:
        # Fail a bad base arrangement once, before searching for hole leaders.
        check_print(g.sheet, planning=True)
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
                span = d if view in ("left", "right") else w
                edge = cx + (1 if px >= cx else -1)*(span/(2*g.ratio)+1)
                if try_mark(g, _open_detail, letter, views[view], (px, py), (cx, cy),
                            target, caption, hole, edge):
                    for _, _, r, _ in rows:
                        r["labelPlacement"] = "view-and-table"
                        r["detail"] = letter
                    detail_count += 1
                    continue
            # In the closed assembly a lock can hide the matching machining.
            # Land its leader on the visible lock, leaving the true cut centre
            # and specification in the schedule and in the door-inside view.
            cover = None
            if assembly and row["face"] == "door":
                hx, _, hz = row["worldCenter"]
                cover = next((key for key, (x, _, z) in assembly.locks.items()
                              if hypot(hx-x, hz-z) < .01), None)
                if cover:
                    caption = "锁下孔 " + caption
            for start, bend, rightwards in _leader_sites(g, view, (px, py), caption, hole, cover):
                if not try_mark(g, type(g).leader, *start, bend, caption, rightwards):
                    continue
                for _, _, mark, _ in rows:
                    mark["labelPlacement"] = "view-and-table"
                break
    return annotations


def _line_boxes(g):
    """No leader caption in the blank middle of a large projection."""
    edges, groups = [], defaultdict(list)
    for item in g.items:
        if item["op"] == "text":
            continue
        if group := item.get("group"):
            groups[group].append(bounds(item))
        elif item["layer"] == "DIM" and not item.get("witness"):
            edges.append(bounds(item))
    return edges, {name: union(boxes) for name, boxes in groups.items()}


def _cuts_text(bounds, px, py, dx, dy, start):
    # Clip an oblique leader in parameter space against a padded text box.
    x0, y0, x1, y1 = bounds
    a, b = sorted(((x0-.45-px)/dx, (x1+.45-px)/dx))
    c, d = sorted(((y0-.45-py)/dy, (y1+.45-py)/dy))
    return max(a, c, start) <= min(b, d, 1)


def _lock_rim(g, key, px, py, dx, dy):
    """Last forward ray intersection with the installed lock silhouette."""
    hits = []
    for item in g.items:
        if item.get("group") != "front" or item.get("lock") != key:
            continue
        for (_, a, b), (_, c, d) in zip(item["d"], item["d"][1:]):
            det = dx*(d-b) - dy*(c-a)
            if abs(det) < 1e-9:
                continue
            t = ((a-px)*(d-b) - (b-py)*(c-a))/det
            u = ((a-px)*dy - (b-py)*dx)/det
            if 0 < t < 1 and 0 <= u <= 1:
                hits.append(t)
    return max(hits, default=None)


def _rim_fraction(hole, ratio, run, rise):
    """Where the ray from the centre exits this cut, in paper space."""
    if hole["type"] == "circle":
        return hole["diameter"]/(2*ratio*hypot(run, rise))
    x, y = hole["width"]/(2*ratio), hole["height"]/(2*ratio)
    if hole["type"] == "rectangle":
        return min(x/run, y/rise)
    if hole["type"] != "slot":
        # A concave profile need not even contain its envelope centre. Use
        # its verified coordinates instead of labelling the empty centre.
        return None
    if y > x:
        x, y, run, rise = y, x, rise, run
    straight = x-y
    if run*y <= straight*rise:
        return y/rise
    length2 = run**2+rise**2
    return (run*straight+sqrt(max(0, y*y*length2-(rise*straight)**2)))/length2


def _leader_sites(g, view, origin, caption, hole, cover):
    """Search outwards from the aperture rim, shortest readable shank first."""
    px, py = origin
    edges, groups = _line_boxes(g)
    l, t, r, b = groups[view]
    edges.extend(groups.values())
    width = dimension_width(caption)+3
    runs = {px-l, r-px}
    rises = {py-t, b-py}
    options = {(d+gap, h) for d in runs for gap in (4, 12, 20)
               for h in (9, 17, 25, 33, 47, 58, 75)}
    options.update((w, d+gap) for d in rises for gap in (8, 16, 24)
                   for w in (7, 14, 21, 32, 45, 58))
    for run, rise in sorted(options, key=lambda p: (hypot(*p), p)):
        if min(run, rise) < 2:
            continue
        distance = hypot(run, rise)
        factor = _rim_fraction(hole, g.ratio, run, rise)
        if factor is None:
            return
        if (1-factor)*distance < 3:
            continue
        for dx, dy in ((1, -1), (-1, -1), (1, 1), (-1, 1)):
            x, y = px+dx*run, py+dy*rise
            a, end = sorted((x, x+width*dx))
            if (a < 29 or end > 410 or y < 14 or y > 286
                    or (y > 233 and end > 232) or (y > 239 and a < 125)):
                continue
            if any(a < x2+1 and end > x1-1 and y-5 < y2+1 and y > y1-1 for x1,y1,x2,y2 in g.occupied):
                continue
            if any(a < x2+1 and end > x1-1 and y-5 < y2+1 and y > y1-1 for x1,y1,x2,y2 in edges):
                continue
            if any(_cuts_text(box, px, py, dx*run, dy*rise, factor) for box in g.occupied):
                continue
            if any(k != view and _cuts_text(box, px, py, dx*run, dy*rise, factor)
                   for k, box in groups.items()):
                continue
            at = _lock_rim(g, cover, px, py, dx*run, dy*rise) if cover else factor
            if at is not None and (1-at)*distance >= 3:
                yield (px+at*dx*run, py+at*dy*rise), (x, y), dx > 0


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
        y_rail, x_rail = y0+8, cx-w/(2*r)-16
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
        if not g.scaled:
            _locations(g, coords, datum, rail, offset, horizontal)
        else:
            for candidate in (rail, rail+offset, rail-offset, rail+2*offset):
                if try_mark(g, _locations, coords, datum, candidate, offset, horizontal):
                    break


def _notes(g, part, request, pieces, count):
    from ae_sheet_reviews import sheet_notes

    lines = {
        "body_weld": ["拼焊前按图检查围板、顶板、底板及螺柱位置。",
                      "点焊固定并找平拼接边，确认后用氩弧焊满焊。",
                      "焊缝均匀，不得虚焊、脱焊或断焊。",
                      "焊后打磨光滑，接缝不得有间隙。",
                      "复查外形尺寸、开孔及螺柱位置，超差返修。"],
        "door_weld": ["主视为门板内侧，开孔与总装正视图左右相反。铰链管用工装按轴线定位，焊平、焊牢。",
                      "弯角件用模板定位焊接，复查两侧间距及焊接牢度。",
                      "焊后打磨，四角平顺无缝，板面平整，不得有裂纹、焊渣或明显的焊缝凹凸。",
                      "复核全部尺寸及开孔，表面处理须经客户确认。未经签审不得投产。"],
        "formed_top": ["去除飞边及毛刺，板面不得有划伤、破损。",
                       "折弯时避免拉边。按图复核成形尺寸、公差和折边方向，合格后转焊接。",
                       "图签长、宽取自本版展开轮廓。"],
    }[part]
    review = list(sheet_notes(part, request, pieces, g.sheet.get("reviewFacts")))
    if count:
        review.append(f"工程开孔 {count} 处，孔号、基准及坐标见同版孔位表。")
    if part == "door_weld":
        # Keep the full A–A section at the largest scale. The free band above
        # the parts table is aligned with detail I, whose offsets are reviewed.
        for i, line in enumerate(reversed(review), 1):
            g.text(line, 240, 215-7*g.bom_rows-i*6.2, 3.5, left=True, limit=170, layer="NOTE")
    else:
        lines.extend(review)
        lines.append("本图供工程核对，未经签审不得投产。")
    step = 6.0 if part == "door_weld" else 6.4
    limit = 87 if part == "body_weld" else 198
    y = 284 - len(lines)*step
    g.text("技术要求（原图工艺待核）", 31, y, 3.8, left=True, layer="NOTE")
    for i, line in enumerate(lines, 1):
        g.text(f"{i}. {line}", 31, y+i*step, 3.5, left=True, limit=limit, layer="NOTE")
    project = " ".join(request["drawingProject"].split())
    y = 228 if part != "door_weld" else 215 - 7*g.bom_rows
    # Leave the last hole-location rail free on the large top projection.
    x = 280 if part == "formed_top" and count else 240
    g.text(project, x, y, 3.5, left=True, limit=410-x, layer="NOTE")


def annotate(g, part, pos, views, mesh, pieces, request, envelope=None, assembly=None):
    if views.keys() != pos.keys():
        raise ValueError("工程视图缺失或多出未排版视图")
    for name, origin in pos.items():
        g.view(name, views[name], *origin)
    if part in ("assembly", "body_weld"):
        overhang = _cabinet(g, part, pos, mesh, pieces, envelope)
    elif part == "door_weld":
        _door(g, pos, views, mesh, pieces)
    else:
        _formed(g, pos, views, pieces)
    if part == "assembly":
        assembly.draw(g, pos, views, request, overhang)
    annotations = _holes(g, part, pos, mesh, pieces, request, views, envelope, assembly)
    if part == "assembly":
        assembly.check(g, annotations)
    g.break_centers()
    return annotations
