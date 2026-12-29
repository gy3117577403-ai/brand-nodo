"""Fit registered view families inside the AE A3 frame. All gaps are paper mm."""

from itertools import combinations
from math import cos, hypot, radians, sin

from ae_sheet_bridge import SCALES


class Crowded(ValueError):
    """Only a placement failure may select another scale, never a CAD error."""


def extent(item):
    if item["op"] == "circle":
        x, y, r = item["cx"], item["cy"], item["r"]
        return x-r, y-r, x+r, y+r
    if item["op"] == "text":
        angle = radians(item.get("angle", 0))
        c, s = cos(angle), sin(angle)
        pts = [(item["x"] + c*u - s*v, item["y"] + s*u + c*v)
               for u in (0, item["width"]) for v in (0, -item["height"])]
    else:
        pts = [(a, b) for cmd in item["d"] for a, b in zip(cmd[1::2], cmd[2::2])]
    x, y = zip(*pts)
    return min(x), min(y), max(x), max(y)


def union(boxes):
    a, b, c, d = zip(*boxes)
    return min(a), min(b), max(c), max(d)


def _near(first, second, gap):
    x, y, u, v = first
    a, b, c, d = second
    return x < c+gap and y < d+gap and u > a-gap and v > b-gap


def arrangements(part, views):
    """Fit the largest permissible projection first, with room for witness rails.

    Preserve each original projection datum, including asymmetric fittings.
    Orthographic neighbours move as a unit. Their centres are never fitted
    independently to the visible faces.
    """
    native = {k: union(extent(e) for e in items) for k, items in views.items()}
    for ratio in SCALES[part]:
        b = {k: tuple(t / ratio for t in box) for k, box in native.items()}
        l, top, r, bottom = b["front"]
        if part == "door_weld":
            # A section can use the space to the left of the weld table.
            # Leave the last rail outside of the right-hand door edge.
            x = min(151, 235-22-r)
            low = 254 - b["section"][3] - 22
            y = (31-top + low-bottom)/2
            side = (35 + x+l - 12 - b["left"][0] - b["left"][2])/2
            section = (y+bottom+21 + 254-b["section"][3])/2
            for offset in (0, -6, 6):
                yield ratio, dict(front=(x, y+offset), left=(side, y+offset), section=(x, section+offset/2))
        elif part == "formed_top":
            # Keep the enlarged lip and the end elevation in a common column.
            x = (62 + 276 - l-r)/2
            y = (96-top + 218-bottom)/2
            above = (21-b["above"][1] + y+top-35-b["above"][3])/2
            side = (x+r + 401 - b["right"][0]-b["right"][2])/2
            for offset in (0, 7, -6):
                yield ratio, dict(front=(x, y+offset), above=(x, above+offset/2), right=(side, y+offset))
        else:
            outer = part == "assembly"
            # Back view needs three right-hand dimension rails on the GA.
            order = ("left", "front", "right", "rear")
            start, end = 39, 382 if outer else 396
            gap = (end-start-sum(b[k][2]-b[k][0] for k in order))/3
            if gap < 14:
                continue
            col = {}
            for key in order:
                col[key] = start-b[key][0]
                start = col[key]+b[key][2]+gap
            # Keep the bottom projection beyond the technical requirements.
            col["front"] = max(col["front"], 122-b["below"][0])
            up, down = b["above"], b["below"]
            y = ((100 if outer else 88)-top + 211-bottom)/2
            above = (12-up[1] + y+top-27-up[3])/2
            below = (y+bottom+15-down[1] + 285-down[3])/2
            for offset in (0, -4, 4, -9):
                pos = {key: (x, y+offset) for key, x in col.items()}
                pos.update(above=(col["front"], above+offset/2), below=(col["front"], below+offset/2))
                yield ratio, pos


def _clips(x, y, u, v, w, h, gap):
    """Clip a segment against a label in its own baseline coordinates."""
    lo, hi = 0., 1.
    for start, delta, lower, upper in ((x, u-x, -gap, w+gap), (y, v-y, -h-gap, gap)):
        if abs(delta) < 1e-9:
            if not lower <= start <= upper:
                return False
            continue
        p, q = (lower-start)/delta, (upper-start)/delta
        lo, hi = max(lo, min(p, q)), min(hi, max(p, q))
        if lo > hi:
            return False
    return True


def _touches(item, label, gap):
    theta = radians(label.get("angle", 0))
    c, s = cos(theta), sin(theta)
    w, h = label["width"], label["height"]

    def local(x, y):
        x, y = x-label["x"], y-label["y"]
        return x*c+y*s, -x*s+y*c

    if item["op"] == "circle":
        x, y = local(item["cx"], item["cy"])
        near = hypot(max(-x, x-w, 0), max(y, -h-y, 0))
        far = hypot(max(abs(x), abs(x-w)), max(abs(y), abs(y+h)))
        return near-gap <= item["r"] <= far+gap
    commands = item["d"]
    if any(cmd[0] == "C" for cmd in commands):
        # Only candidate edges close to a label need curve subdivision.
        from ae_sheet_dxf import _paths
        for path in _paths(commands, local):
            points = list(path.flattening(.015))
            if any(_clips(a.x, a.y, b.x, b.y, w, h, gap+.015) for a, b in zip(points, points[1:])):
                return True
        return False
    for cmd, *v in commands:
        if cmd == "M":
            prev = start = local(*v)
            continue
        nxt = start if cmd == "Z" else local(*v)
        if _clips(*prev, *nxt, w, h, gap):
            return True
        prev = nxt
    return False


def check_print(sheet, start=0, *, planning=False):
    """Reject crowded placements before the single display list goes to all formats."""
    labels, strokes, views = [], [], {}
    right = 236
    if sheet["key"] in ("door_weld", "door_right_weld"):
        right = 222 - 7*max(2, len(sheet["bom"]))
    for index, item in enumerate(sheet["items"]):
        if planning and (item.get("witness") or item["layer"] == "CENTER"):
            # These two types alone are split around labels once all rails exist.
            continue
        box = extent(item)
        layer = item["layer"]
        fixed = layer in ("FRAME", "TITLE", "BOM")
        if not fixed and index >= start:
            x, y, u, v = box
            if (x < 27 or u > 413 or y < 7 or v > 290 or
                    _near(box, (235, right, 415, 292), 2)):
                raise Crowded(f"{item.get('text', layer)} 超出可用图幅或进入明细、图签")
        if item["op"] == "text":
            if not fixed and item["height"] < 3.5:
                raise Crowded("图面字高不足 3.5 mm")
            labels.append((item, box, index))
        else:
            strokes.append((item, box, index))
            if item.get("group"):
                views.setdefault(item["group"], []).append(box)
    footprints = {k: union(boxes) for k, boxes in views.items()}
    for (a, first), (b, second) in combinations(footprints.items(), 2):
        if _near(first, second, 4):
            raise Crowded(f"视图间距不足 {a} / {b}")
    for idx, (b, second, j) in enumerate(labels):
        if j < start:
            continue
        for a, first, _ in labels[:idx]:
            gap = 1.4 if a["layer"] == b["layer"] == "DIM" else .5
            if _near(first, second, gap):
                raise Crowded(f"文字间距不足 {a['text']} / {b['text']}")
    added = [s for s in strokes if s[2] >= start] if start else strokes
    for label, bounds, i in labels:
        fixed = label["layer"] in ("FRAME", "TITLE", "BOM")
        if not fixed and any(_near(bounds, box, .4) for box in footprints.values()):
            raise Crowded(f"{label['text']} 进入视图范围")
        for item, box, _ in (added if i < start else strokes):
            gap = (.1 if fixed else .44) + item.get("lw", .18)/2
            if _near(bounds, box, gap+.02) and _touches(item, label, gap):
                raise Crowded(f"{label['text']} 距 {item['layer']} 线过近")


def try_mark(g, draw, *args):
    """Test one optional hole annotation without relocating any approved geometry."""
    start, old = len(g.items), len(g.occupied)
    draw(g, *args)
    try:
        check_print(g.sheet, start, planning=True)
    except Crowded:
        del g.items[start:]
        del g.occupied[old:]
        return False
    return True
