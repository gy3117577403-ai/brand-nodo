"""Dimension the frozen single-door assembly from its projected geometry, in paper mm."""

from collections import defaultdict
from math import ceil, copysign, hypot, isclose, sqrt

from ae_sheet_marks import number
from ae_sheet_fit import Crowded


def mounting_pattern(rear, width, height):
    """Find the four pressed bosses before fittings occlude the rear face.

    The bore is the smallest concentric edge. The outer rings are the press
    profile, not additional holes. The M8 weld studs are on a different pitch.
    """
    circles = defaultdict(set)
    for e in rear:
        if e["op"] == "circle" and e["layer"] == "VIEW":
            circles[round(e["cx"], 4), round(e["cy"], 4)].add(round(2*e["r"], 4))
    corners = {}
    for (x, y), diameters in circles.items():
        if len(diameters) >= 3 and 0 < width/2-abs(x) < 30 and 0 < height/2-abs(y) < 30:
            corners[x, y] = min(diameters)
    xs, ys = (sorted({p[i] for p in corners}) for i in (0, 1))
    if len(corners) != 4 or len(xs) != 2 or len(ys) != 2 or len(set(corners.values())) != 1:
        raise ValueError("背部四角压凸孔投影不完整或孔径不一致，请核对本版模型")
    return xs, ys, corners[xs[-1], ys[0]]


def _detail_mark(g, name, x, y, radius, side, edge, rise):
    """Route the flag into the free strip immediately outside the case."""
    g.circle(x, y, radius)
    dx = edge - x
    if hypot(dx, rise) <= radius:
        raise Crowded(f"详图 {name} 的引线折点落入索引圈")
    if abs(dx) < radius:
        # The corner bubble already crosses the cabinet edge. Take the flag
        # from its outer arc, rather than crossing the outline a second time.
        source = (edge, y + copysign(sqrt(radius**2-dx**2), rise))
    else:
        fraction = radius / hypot(dx, rise)
        source = (x+dx*fraction, y+rise*fraction)
    g.path([source, (edge, y+rise), (edge+side*5.5, y+rise)])
    g.text(name, edge+side*2.75, y+rise-3, 3.5)


def _bore_edges(rear, x, y, bore):
    """Omit edges seen through the opening only on the machined-hole detail."""
    for item in rear:
        if (item["layer"] == "VIEW" and item["op"] == "path"
                and all(hypot(px-x, py-y) <= bore/2+.0001 for cmd in item["d"]
                        for px, py in zip(cmd[1::2], cmd[2::2]))):
            continue
        yield item


def _check_labels(g):
    """Reject ambiguous mandatory dimensions before producing any release files."""
    for i, (x, y, u, v) in enumerate(g.occupied):
        if x < 25 or u > 415 or y < 5 or v > 292 or (u > 235 and v > 236):
            raise Crowded("总装图标注越出图框或进入图签")
        if any(min(u, c)-max(x, a) > 0 and min(v, d)-max(y, b) > 0
               for a, b, c, d in g.occupied[:i]):
            raise Crowded("总装图文字重叠，请核对尺寸及局部放大图")


class Assembly:
    def __init__(self, rear, mesh, pieces, scene):
        size = mesh["dimensions"]
        self.w, self.h, self.d = (size[k] for k in ("width", "height", "depth"))
        self.pieces = pieces
        self.rear = rear
        self.pattern = mounting_pattern(rear, self.w, self.h)
        self.locks = {p["id"]: p["point"] for p in (scene or {}).get("placements", ())
                      if p["type"] == "lock"}
        self.notes = []

    def _rear(self, g, origin, detail_x, overhang):
        ox, oy = origin
        xs, ys, bore = self.pattern
        left, right = [ox + x/g.ratio for x in xs]
        top, bottom = [oy + y/g.ratio for y in ys]
        for a in (left, right):
            for b in (top, bottom):
                g.cross(a, b, 4, 4)
        # The back projection reverses horizontal handedness. Route outside
        # the installed cover, but measure from the original hole centres.
        west, east, above = overhang
        g.horizontal(left, right, top, oy-self.h/(2*g.ratio)-above-26)
        g.vertical(top, bottom, left, ox-self.w/(2*g.ratio)-east-8)
        offset = 4  # Include the actual outer corner in the enlarged projection.
        _detail_mark(g, "A", right+offset/g.ratio, top-offset/g.ratio, 24/g.ratio, 1, ox+self.w/(2*g.ratio)+west+.8, 18)

        # The detail shows the parent metal even if a bracket covers the bore.
        # Its 1:1 dimensions are measured from the real, unscaled part edges.
        x, y = detail_x-offset, 41+offset
        crop = xs[-1]+offset, ys[0]-offset
        g.detail("A", _bore_edges(self.rear, xs[-1], ys[0], bore), crop, (detail_x, 41), 24)
        dx, dy = self.w/2-xs[-1], self.h/2+ys[0]
        g.horizontal(x, x+dx, y-bore/2-2, 12, number(dx))
        g.vertical(y-dy, y, x-bore/2-2, detail_x-29, number(dy))
        g.cross(x, y, bore+5, bore+5)
        delta = bore/sqrt(8)
        g.leader(x+delta, y+delta, (detail_x+26, 56), f"4-Ø{number(bore)} 通孔", h=3.5)
        if not isclose(bore, 10, abs_tol=.001):
            g.text("原图 Ø10，孔径待核", detail_x+26, 61, 3.5, left=True)

    def _lock(self, g, origin, view, request, overhang):
        if not self.locks:
            return
        door = self.pieces["door"]
        low, high = door["bounds"]
        planned = {p["id"]: p for p in request.get("lockPlan", ())}
        ox, oy = origin
        # Use the installed scene's world point, not a local U mirrored a second
        # time. The horizontal datum is the finished door edge, not the cabinet.
        stations = sorted(self.locks.items(), key=lambda row: -row[1][2])
        for i, (key, (px, _, pz)) in enumerate(stations):
            lock = planned.get(key)
            if not lock:
                raise ValueError("门锁定位与本版选料不一致")
            sign = 1 if px > self.w/2 else -1
            edge = high[0] if sign > 0 else low[0]
            setback = abs(edge-px)
            u, v = px-self.w/2, self.h/2-pz
            x, y = ox+u/g.ratio, oy+v/g.ratio
            g.cross(x, y, 8, 8)
            outside = ox+sign*(self.w/(2*g.ratio)+overhang[int(sign > 0)])
            rail = outside+sign*7
            end = high[2] if i == 0 else low[2]
            g.vertical(oy+(self.h/2-end)/g.ratio, y, x, rail)
            if i:
                continue
            # Crop the fitting and the mating edge from the same front view.
            # The longer handle needs a different scale to fit the same paper area.
            shift = sign * min(16, setback/3)
            pts = [(cmd[1], cmd[2]) for e in view if e.get("lock") == key
                   for cmd in e["d"] if len(cmd) == 3]
            if not pts:
                raise ValueError("门锁外轮廓与定位详图不符")
            extent = max(hypot(a-u-shift, b-v) for a, b in pts)
            ratio = max(2, ceil(max(extent+1, setback-abs(shift)+2)/23))
            radius = 23*ratio
            _detail_mark(g, "B", x+shift/g.ratio, y, radius/g.ratio, sign, outside+sign*.8, -13)
            cx, cy = 332, 41
            g.detail("B", view, (u+shift, v), (cx, cy), radius, ratio=ratio,
                     layers=("VIEW", "FITTING"))
            axis = cx-shift/ratio
            g.cross(axis, cy, 22, 6 if lock["kind"] == "MS821" else 23)
            g.horizontal(axis, axis+sign*setback/ratio, cy-6, cy-29, number(setback))
            name = lock["kind"] + (" 小方锁" if lock["kind"] == "MS813" else " 大锁")
            # Anchor the arrow on the real, visible lower-right lock contour.
            ax, ay = max(pts, key=lambda p: p[0]+p[1])
            if lock["kind"] == "MS821":
                # Intersect the actual long handle edge, clear of the keyway.
                section = v+25
                hits = [a+(section-b)*(c-a)/(d-b) for item in view if item.get("lock") == key
                        for (_, a, b), (_, c, d) in zip(item["d"], item["d"][1:])
                        if min(b, d) <= section < max(b, d)]
                if hits:
                    ax, ay = max(hits), section
            g.leader(axis+(ax-u)/ratio, cy+(ay-v)/ratio, (cx+24, cy+15), name, h=3)
            g.text("以成品门边为基准", cx+24, cy+20, 2.9, left=True)

    def draw(self, g, pos, views, request, overhang=(0, 0, 0)):
        edge = pos["above"][0]+self.w/(2*g.ratio)+overhang[1]
        self._rear(g, pos["rear"], max(234, edge+39), overhang)
        self._lock(g, pos["front"], views["front"], request, overhang)
        start = 284 - len(self.notes)*6.35
        g.text("技术要求", 31, start, 3.8, left=True, layer="NOTE")
        for i, line in enumerate(self.notes, 1):
            g.text(f"{i}. {line}", 31, start+i*6.35, 3.3, left=True, limit=87, layer="NOTE")
        _check_labels(g)

    def cut_letter(self, index):
        return "BCD"[index+bool(self.locks)]

    @staticmethod
    def detail_size(hole, view, dx, dy, ratio):
        """Qualify only cuts with a matching visible boundary, never a lock outline."""
        size = hole.get("diameter", 0)
        if 0 < size <= 36:
            return any(e["layer"] == "VIEW" and e["op"] == "circle"
                       and abs(e["cx"]-dx*ratio) < .001 and abs(e["cy"]-dy*ratio) < .001
                       and abs(2*e["r"]-size) < .001 for e in view)
        if hole.get("type") != "rectangle" or not 0 < hypot(hole["width"], hole["height"]) <= 48:
            return False
        corners = {(round(dx*ratio+a*hole["width"]/2, 3), round(dy*ratio+b*hole["height"]/2, 3))
                   for a in (-1, 1) for b in (-1, 1)}
        for e in view:
            if e["layer"] == "VIEW" and e["op"] == "path":
                for _, *coords in e["d"]:
                    if coords:
                        corners.discard((round(coords[-2], 3), round(coords[-1], 3)))
        return not corners

    def check(self, g, annotations):
        _check_labels(g)
        texts = {e["text"] for e in g.items if e["op"] == "text"}
        xs, ys, bore = self.pattern
        required = {number(self.w), number(self.h), number(self.d)+" 柜深",
                    f"4-Ø{number(bore)} 通孔", number(xs[1]-xs[0]), number(ys[1]-ys[0])}
        plate = self.pieces.get("mount")
        if plate:
            required.update(number(plate["bounds"][1][k]-plate["bounds"][0][k]) for k in (0, 2))
        if required - texts:
            raise ValueError("总装图缺少定位尺寸：" + "、".join(sorted(required - texts)))
        if annotations and not any("孔位表" in line for line in self.notes):
            raise ValueError("总装图开孔缺少同版坐标表索引")
