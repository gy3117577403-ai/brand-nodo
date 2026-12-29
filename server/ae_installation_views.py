"""AZ-01 front elevations. The two views share a vertical cabinet datum."""

import numpy as np
from shapely import MultiLineString, Polygon, area, get_parts, polygons, union_all

from ae_delivery import lock_hole_ids
from ae_delivery_paper import project
from ae_sheet_marks import label_width, number


_FRONT = ([1, 0, 0], [0, 0, 1])
_MID_Y = 82


def _return_profile(solid, depth):
    """The front returns mask the plate ends. Avoid projecting the rear fixing
    holes and embossing through them. The mid-depth split is in the straight
    part of the AE shell, which is edge-on in this view.
    """
    faces = np.asarray(solid["vertices"])[np.asarray(solid["triangles"], dtype=int)]
    front = faces[faces[:, :, 1].max(axis=1) < depth / 2]
    triangles = polygons(front[:, :, [0, 2]].round(4))
    return union_all(triangles[area(triangles) > 1e-5]).simplify(.12)


def _callout(g, target, elbow, label):
    """Local detail reference inside an unobstructed region of the plate."""
    x, y = elbow
    u, v = target
    span = (label_width(label, 3.3) + 2) * (1 if u < x else -1)
    g.path([target, elbow, (x + span, y)])
    g.arrow(u, v, x - u, y - v, 2.2)
    g.text(label, x + span / 2, y - 2.65, 3.3, layer="NOTE")


class _Elevation:
    def __init__(self, g, ctx, door, *, centre=None):
        self.g = g
        self.ctx = ctx
        self.cx, self.cy = centre or ((182.5 if door else 77.5), _MID_Y)
        self.scale = np.array([-1 if door else 1, -1]) / g.ratio
        self.origin = [self.cx, self.cy] - self.scale * [ctx.width / 2, ctx.height / 2]
        self.group = "door_inner" if door else "body_front"
        # Positive offsets go towards the latch. Looking at the back of the
        # door reverses X only. Both views keep the cabinet top uppermost.
        self.hand = -1 if ctx.right != door else 1

    def x(self, x):
        return self.origin[0] + self.scale[0] * x

    def y(self, z):
        return self.origin[1] + self.scale[1] * z

    def side(self, offset):
        return self.cx + self.hand * offset

    def stroke(self, lines, pen):
        for line in lines:
            points = np.asarray(line) * self.scale + self.origin
            if len(points) == 2 and np.linalg.norm(points[1] - points[0]) < .16:
                continue
            self.g.path(points, "VIEW", pen)
            self.g.items[-1]["group"] = self.group

    def plate_target(self, kind, x, y, *, member=None):
        """A project-specific opening may remove the intended landing."""
        from ae_installation import _landing

        solid = (member or self.ctx.parts[kind][0])["solids"][0]
        faces = np.asarray(solid["vertices"])[:, [0, 2]][np.asarray(solid["triangles"], dtype=int)]
        target = _landing(faces, ([x, y] - self.origin) / self.scale)
        return self.origin + target * self.scale

    def dimensions(self, title, bounds, levels):
        g = self.g
        lo, hi = bounds
        left, right = sorted((self.x(lo[0]), self.x(hi[0])))
        top, bottom = self.y(hi[2]), self.y(lo[2])
        g.text(f"{title}   1:{g.ratio:g}", self.cx, 10.5, 4, layer="NOTE")
        g.text("铰链侧", self.side(-38), 10.5, 3.4, layer="NOTE")
        g.text("锁侧", self.side(38), 10.5, 3.4, layer="NOTE")
        g.horizontal(left, right, top, 19, number(hi[0] - lo[0]))
        edge = left if self.hand > 0 else right
        outside, inside = (edge - 6.6, edge - 2.1) if self.hand > 0 else (edge + 9.4, edge + 4.6)
        g.vertical(top, bottom, edge, outside, number(hi[2] - lo[2]))
        low, high = sorted(levels)
        for z in (low, high):
            g.line(inside - self.hand * 1.4, self.y(z), edge, self.y(z))
            g.line(edge, self.y(z), self.x(self.ctx.hinge[0]) + self.hand * 2, self.y(z), "CENTER", .13)
        # One shared string of dimensions. Only the dependent pitch is in
        # parentheses. Reuse the overall height witnesses at the two ends.
        g.line(inside, top, inside, bottom)
        for start, end, label in ((top, self.y(high), number(hi[2] - high)),
                                  (self.y(high), self.y(low), f"({number(high - low)})"),
                                  (self.y(low), bottom, number(low - lo[2]))):
            g.arrow(inside, start, 0, 1)
            g.arrow(inside, end, 0, -1)
            g.text(label, inside - 2.3, (start + end) / 2, 2.8, angle=-90)


def cabinet_outline(view, ctx):
    """Occlude internal edges behind the returns, in both assembly and position views."""
    front = Polygon()
    for kind in ("hinge", "top", "bottom", "wrap"):
        for obj in ctx.parts[kind]:
            # The fixed leaf is in front of its backing plate and screws.
            solid = min(obj["solids"], key=lambda s: np.asarray(s["vertices"])[:, 1].min())
            profile = _return_profile(solid, ctx.depth)
            contour = MultiLineString(project(solid, _FRONT)) if kind == "hinge" else profile.boundary
            view.stroke((p.coords for p in get_parts(contour.difference(front)) if p.length > .35),
                        .18 if kind == "hinge" else .3)
            front = front.union(profile)
    for kind in ("mount", "stud"):
        for obj in ctx.parts[kind]:
            for solid in obj["solids"]:
                visible = MultiLineString(project(solid, _FRONT)).difference(front)
                view.stroke((p.coords for p in get_parts(visible) if p.length > .35), .23)


def _cabinet(g, ctx):
    from ae_installation_fittings import welds

    view = _Elevation(g, ctx, False)
    x, y, side = view.x, view.y, view.side
    cabinet_outline(view, ctx)
    view.dimensions("柜体正视图（去门）", ctx.bounds("wrap"), [o["point"][2] for o in ctx.parts["hinge"]])
    # Dimension the M8 stud centres, not the slightly offset slot arcs.
    studs = [point[[0, 2]] for point, _, _ in welds(ctx, "stud")]
    for u, v in studs:
        g.cross(x(u), y(v), 3.1, 3.1)
    left, base = np.min(studs, axis=0)
    right, head = np.max(studs, axis=0)
    g.horizontal(x(left), x(right), y(base), 145.5, number(right - left))
    near, far = (right, left) if ctx.right else (left, right)
    g.vertical(y(head), y(base), x(far), side(19), number(head - base))
    _callout(g, (x(near), y(head)), (side(-19), 45), "C  板槽对螺柱")
    earth, _, _ = next(welds(ctx, "earth"))
    _callout(g, (x(earth[0]), y(earth[2])), (side(-20), 121), "D  内壁接地柱")
    a, b = ctx.bounds("mount")
    g.text(f"安装板距柜左边 {number(a[0])}    距柜顶 {number(ctx.height - b[2])}",
           view.cx, 151, 3.4, layer="NOTE")
    return {
        "top": ((side(46.2), 36), (side(32), y(np.mean(ctx.bounds("top"), axis=0)[2]))),
        "bottom": ((side(46.2), 128), (side(32), y(np.mean(ctx.bounds("bottom"), axis=0)[2]))),
        "wrap": ((side(46.2), 82), (side(38), 75)),
        "mount": ((side(-7), 78), view.plate_target("mount", side(6), 86)),
    }


def door_outline(view, ctx):
    for kind in ("door", "tube", "brace", "foam"):
        for obj in ctx.parts[kind]:
            for solid in obj["solids"]:
                view.stroke(project(solid, _FRONT), .26 if kind == "door" else .18)


def _leaf(g, ctx):
    view = _Elevation(g, ctx, True)
    x, y, side = view.x, view.y, view.side
    door_outline(view, ctx)
    lo, hi = ctx.bounds("door")
    levels = [np.mean(ctx.bounds(o), axis=0)[2] for o in ctx.parts["tube"]]
    view.dimensions("门板内侧视图", (lo, hi), levels)
    _callout(g, (x(ctx.hinge[0]), y(max(levels))), (side(-23), 42), "A  动铰链管")
    # Only the actual door projection supplies a cut. The cross represents
    # the placement even when the project explicitly has no lock opening.
    u, _, v = ctx.parts["lock"][0]["point"]
    g.cross(x(u), y(v), 5, 7)
    lock_note = "B  门锁中心" if lock_hole_ids(ctx.schema["lockPlan"][0]) else "B  门锁中心（仅定位）"
    _callout(g, (x(u), y(v)), (side(16), 89), lock_note)

    # Measure from the finished door edges, not the cabinet edges.
    a, b = ctx.bounds("brace")
    for outer, inner in ((lo, a), (hi, b)):
        g.horizontal(x(outer[0]), x(inner[0]), y(a[2]), 145.5, number(abs(outer[0] - inner[0])))
    g.text(f"弯角件距门上边 {number(hi[2] - b[2])}    距门下边 {number(a[2] - lo[2])}",
           view.cx, 151, 3.4, layer="NOTE")
    bars = sorted(x(np.mean(ctx.bounds(o), axis=0)[0]) for o in ctx.parts["brace"])
    latch, hinge = bars if not ctx.right else bars[::-1]
    _callout(g, (hinge, 112), (side(-20), 123), "E  弯角件开口相向")
    inset = ctx.schema["foamRule"]["inset"]
    seal = x(lo[0] + inset if ctx.right else hi[0] - inset)
    _callout(g, (side(24), y(hi[2] - inset)), (side(20), 42), "F  发泡路径")
    return {
        "door": ((side(7), 69), view.plate_target("door", side(-6), 77)),
        "brace": ((side(46.2), 115), (latch, 107)),
        "foam": ((side(46.2), 51), (seal, 44)),
    }


def draw_views(g, ctx):
    """Seven numbered leaders, plus references to all six detail groups."""
    return {**_cabinet(g, ctx), **_leaf(g, ctx)}
