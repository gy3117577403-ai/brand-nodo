"""Sheet-space primitives. Dimension witnesses are projected from physical mm."""

import math

from engineering_assembly_layers import LAYER as OPPOSITE


def number(value, precision=2):
    value = round(float(value), precision) or 0
    if not math.isfinite(value):
        raise ValueError("标注尺寸无效")
    return f"{value:.{precision}f}".rstrip("0").rstrip(".") if precision else str(int(value))


def label_width(value, height):
    if value == "I":
        return height * .13
    return sum(.33 if ch in " .,:" else .52 if ch.isascii() else .79 for ch in value) * height


def dimension_width(value, height=3.5):
    """Allow for the width of printed numerals and CJK dimension captions."""
    if value == "I":
        return height * .18
    return sum(.33 if ch in " .,:" else .62 if ch.isascii() or ch in "×Ø°" else .94
               for ch in value) * height


def point(cx, cy, ratio, x, y):
    return cx + x / ratio, cy + y / ratio


def placed(item, group, cx, cy, ratio):
    """Transform native projection coordinates just once, preserving curves."""
    graphic = {**item}
    if item["layer"] != OPPOSITE:
        graphic["group"] = group
    if item["op"] == "circle":
        graphic["cx"], graphic["cy"] = point(cx, cy, ratio, item["cx"], item["cy"])
        graphic["r"] /= ratio
    else:
        graphic["d"] = [[cmd, *(v / ratio + (cy if i % 2 else cx) for i, v in enumerate(coords))]
                        for cmd, *coords in item["d"]]
    return graphic


def _clipped_line(a, b, x, y, radius):
    """Clip a stroke exactly to a circular local view."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    length2 = dx * dx + dy * dy
    if length2 < 1e-12:
        return
    ax, ay = a[0] - x, a[1] - y
    t = -(ax * dx + ay * dy) / length2
    d = t*t + (radius*radius - ax*ax - ay*ay) / length2
    if d <= 0:
        return
    lo, hi = max(0, t - math.sqrt(d)), min(1, t + math.sqrt(d))
    if hi - lo > 1e-8:
        return [["M", ax + dx*lo, ay + dy*lo], ["L", ax + dx*hi, ay + dy*hi]]


def _crop(items, x, y, radius, layers=("VIEW",)):
    # Preserve curves entirely within the circle. Only trim crossing edges.
    for item in items:
        if item["layer"] not in layers:
            continue
        if item["op"] == "circle":
            dist = math.hypot(item["cx"]-x, item["cy"]-y)
            if dist + item["r"] <= radius:
                yield {**item, "cx": item["cx"]-x, "cy": item["cy"]-y}
                continue
            if abs(dist - item["r"]) >= radius:
                continue
            vertices = [(item["cx"] + item["r"]*math.cos(i*math.pi/90),
                         item["cy"] + item["r"]*math.sin(i*math.pi/90)) for i in range(181)]
        else:
            commands = item["d"]
            coords = [(c[i], c[i+1]) for c in commands for i in range(1, len(c), 2)]
            if all(math.hypot(px-x, py-y) <= radius for px, py in coords):
                yield placed(item, "local", -x, -y, 1)
                continue
            if (min(px for px, _ in coords) > x + radius or max(px for px, _ in coords) < x - radius
                    or min(py for _, py in coords) > y + radius or max(py for _, py in coords) < y - radius):
                continue
            if all(c[0] == "L" for c in commands[1:]):
                for a, b in zip(coords, coords[1:]):
                    if segment := _clipped_line(a, b, x, y, radius):
                        yield dict(op="path", layer=item["layer"], lw=item["lw"], d=segment)
                continue
            from ezdxf import path
            curve = path.Path(commands[0][1:])
            for cmd, *v in commands[1:]:
                if cmd == "C":
                    curve.curve4_to(v[4:], v[:2], v[2:4])
                elif cmd == "L":
                    curve.line_to(v)
                else:
                    raise ValueError("局部视图轮廓不连续")
            vertices = list(curve.flattening(.005))
        for a, b in zip(vertices, vertices[1:]):
            if segment := _clipped_line(a, b, x, y, radius):
                yield dict(op="path", layer=item["layer"], lw=item["lw"], d=segment)


class Paper:
    def __init__(self, sheet):
        self.sheet = sheet
        self.ratio = sheet["ratio"]
        self.items = sheet["items"]
        self.occupied = []
        from ae_sheet_bridge import SHEETS
        self.scaled = sheet.get("key") in SHEETS or sheet.get("key") == "position"
        self.bom_rows = len(sheet.get("bom", ()))

    def path(self, points, layer="DIM", lw=.18, fill=False):
        d = [["M", *points[0]], *[["L", *v] for v in points[1:]]]
        if fill:
            d.append(["Z"])
        self.items.append(dict(op="path", layer=layer, lw=lw, d=d, stroke=not fill, fill=fill))

    def line(self, x, y, u, v, layer="DIM", lw=.18, *, witness=False):
        if math.hypot(u-x, v-y) > .0001:
            self.path([(x, y), (u, v)], layer, lw)
            if witness and self.scaled:
                self.items[-1]["witness"] = True

    def circle(self, x, y, r, layer="DIM", lw=.18):
        self.items.append(dict(op="circle", layer=layer, cx=x, cy=y, r=r, lw=lw))

    def text(self, label, x, y, h=3, *, left=False, angle=0, limit=100, layer="DIM"):
        """Place by centre (or start) of the text box, not an unmeasured baseline."""
        text = str(label)
        if not text.strip():
            return
        if self.scaled:
            h = max(3.5, h)
            width = min(limit, dimension_width(text, h))
        else:
            width = min(limit, label_width(text, h))
        a = math.radians(angle)
        dx = 0 if left else -width / 2
        x0 = x + dx*math.cos(a) - h*math.sin(a)/2
        y0 = y + dx*math.sin(a) + h*math.cos(a)/2
        self.items.append(dict(op="text", layer=layer, x=x0, y=y0, angle=angle, text=text,
                               height=h, width=width, lw=.18, stroke=False, fill=True))
        corners = [(x0 + u*math.cos(a) - v*math.sin(a), y0 + u*math.sin(a) + v*math.cos(a))
                   for u in (0, width) for v in (0, -h)]
        xx, yy = zip(*corners)
        self.occupied.append((min(xx), min(yy), max(xx), max(yy)))

    def arrow(self, x, y, dx, dy, size=2.7):
        scale = size / math.hypot(dx, dy)
        u, v = dx*scale, dy*scale
        self.path([(x, y), (x+u-v*.105, y+v+u*.105), (x+u+v*.105, y+v-u*.105)], fill=True)

    def _spacing(self, label):
        if not self.scaled:  # AZ installation sheets use their own table and annotation sizes.
            return label_width(label, 2.8)+.8, 4, 2.3, 2.8
        width = dimension_width(label)
        return width+2, max(4, width/2+2), 2.9, 3.5

    def horizontal(self, x1, x2, source, y, value=None, *, outside=0):
        x1, x2 = sorted((x1, x2))
        if x2-x1 < .02:
            return
        label = value if value is not None else number((x2-x1)*self.ratio)
        s = 1 if y > source else -1
        for x in (x1, x2):
            self.line(x, source, x, y + s*1.4, witness=True)
        short = x2 - x1 < 7
        needed, offset, rise, height = self._spacing(label)
        if not outside and x2-x1 < needed:
            outside = -1
        ext = 4 if short or outside else 0
        self.line(x1-ext, y, x2+ext, y)
        self.arrow(x1, y, -1 if short else 1, 0)
        self.arrow(x2, y, 1 if short else -1, 0)
        x = (x1+x2)/2 if not outside else (x2 if outside > 0 else x1) + offset*outside
        self.text(label, x, y-rise, height)

    def vertical(self, y1, y2, source, x, value=None, *, outside=0):
        y1, y2 = sorted((y1, y2))
        if y2-y1 < .02:
            return
        label = value if value is not None else number((y2-y1)*self.ratio)
        s = 1 if x > source else -1
        for y in (y1, y2):
            self.line(source, y, x + s*1.4, y, witness=True)
        short = y2 - y1 < 7
        needed, offset, rise, height = self._spacing(label)
        if not outside and y2-y1 < needed:
            outside = -1
        ext = 4 if short or outside else 0
        self.line(x, y1-ext, x, y2+ext)
        self.arrow(x, y1, 0, -1 if short else 1)
        self.arrow(x, y2, 0, 1 if short else -1)
        y = (y1+y2)/2 if not outside else (y2 if outside > 0 else y1) + offset*outside
        self.text(label, x-rise, y, height, angle=-90)

    def break_centers(self):
        """Clear labels on centre and witness lines, never on physical outlines."""
        result = []
        for item in self.items:
            if ((item["layer"] != "CENTER" and not item.get("witness"))
                    or item["op"] != "path" or len(item["d"]) != 2):
                result.append(item)
                continue
            (_, x, y), (_, u, v) = item["d"]
            if x != u and y != v:
                result.append(item)
                continue
            horizontal = y == v
            a, b = sorted((x, u) if horizontal else (y, v))
            spans = []
            margin, clear = (1., 1.) if self.scaled else (.5, .6)
            for x0, y0, x1, y1 in self.occupied:
                if horizontal and y0-margin < y < y1+margin:
                    spans.append((x0-clear, x1+clear))
                elif not horizontal and x0-margin < x < x1+margin:
                    spans.append((y0-clear, y1+clear))
            for lo, hi in sorted(spans) + [(b, b)]:
                end = min(lo, b)
                if end > a + .01:
                    points = ((a, y), (end, y)) if horizontal else ((x, a), (x, end))
                    result.append({**item, "d": [["M", *points[0]], ["L", *points[1]]]})
                a = max(a, hi)
                if a >= b:
                    break
        if self.scaled:
            # Adjacent dimensions can share a witness and, next to a short
            # span, exactly the same outward arrow. Keep one editable mark
            # in all three outputs. Never consolidate projected part edges.
            seen = set()
            self.items.clear()
            for item in result:
                if item["layer"] == "DIM" and item["op"] == "path" and (item.get("witness") or item.get("fill")):
                    key = (item.get("group"), item["lw"], tuple(map(tuple, item["d"])))
                    if key in seen:
                        continue
                    seen.add(key)
                self.items.append(item)
        else:
            self.items[:] = result

    def cross(self, cx, cy, w, h):
        self.line(cx-w/2, cy, cx+w/2, cy, "CENTER", .13)
        self.line(cx, cy-h/2, cx, cy+h/2, "CENTER", .13)

    def leader(self, x, y, end, label, right=True, *, h=3):
        ex, ey = end
        if self.scaled:
            h = max(h, 3.5)
            width = dimension_width(label, h) + 3
        else:
            width = label_width(label, h) + 2
        self.path([(x, y), (ex, ey), (ex + (width if right else -width), ey)])
        self.arrow(x, y, ex-x, ey-y)
        self.text(label, ex + (width if right else -width)/2, ey-(h/2+1.25 if self.scaled else h*.72), h)

    def view(self, key, values, x, y, ratio=None):
        self.items.extend(placed(v, key, x, y, ratio or self.ratio) for v in values)

    def detail(self, key, view, origin, target, radius, *, ratio=1, layers=("VIEW",)):
        local = list(_crop(view, *origin, radius, layers))
        if not local:
            raise ValueError("局部视图没有实体：" + key)
        x, y = target
        self.circle(x, y, radius/ratio)
        self.view("detail_" + key, local, x, y, ratio)
        scale = number(1/ratio)+":1" if ratio < 1 else "1:"+number(ratio)
        half = max(5, dimension_width(scale)/2+1)
        caption = x + radius/ratio + half+2
        self.line(caption-half, y-radius/ratio, caption+half, y-radius/ratio)
        self.text(key, caption, y-radius/ratio-3, 3.5)
        self.text(scale, caption, y-radius/ratio+3, 3.5)
