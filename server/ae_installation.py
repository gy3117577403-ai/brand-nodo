"""Single-sheet AZ-01 from the same numbered parts as the installation viewer."""

from collections import defaultdict
from math import ceil, cos, pi, sin

import numpy as np
from shapely import LineString, MultiLineString, build_area, get_parts, polygons, union_all

from ae_delivery_paper import project, projection
from ae_installation_table import draw_table
from ae_sheet import _add_frame
from ae_sheet_bridge import FIELD_EDITION, INSTALLATION_RATIO as RATIO, installation_edition
from ae_sheet_dxf import write_dxf
from ae_sheet_marks import Paper
from ae_sheet_plot import write_plots


# Physical paper mm, top left origin. Reference centres are occupied by the
# projections, leaving separate lanes for the *printed* number and leader.
_VIEWS = {
    "front": ("正视图", 90, 82, 94, 114, 15),
    "side": ("侧视图（含内部件）", 184, 82, 60, 114, 15),
    "open": ("开门示意  110°", 93.5, 218, 107, 114, 150),
    "top": ("俯视图", 192, 187, 81, 52, 150),
}


class _Plot(Paper):
    def path(self, points, layer="DIM", lw=.18, fill=False):
        # Resolve half-way decimal ties from triangle intersections once, before
        # scaling by 5. All three formats use these same paper millimetres.
        super().path(np.round(points, 5).tolist(), layer, lw, fill)


def _section(obj, z):
    """Intersect the actual mesh with a horizontal plane through the hinge barrel."""
    segments = []
    for solid in obj["solids"]:
        triangles = np.asarray(solid["vertices"])[np.asarray(solid["triangles"], dtype=int)]
        other = np.roll(triangles, -1, axis=1)
        a, b = triangles[:, :, 2], other[:, :, 2]
        crosses = (a > z) != (b > z)
        p, q = triangles[crosses], other[crosses]
        if not len(p):
            continue
        t = (z - p[:, 2]) / (q[:, 2] - p[:, 2])
        xy = p[:, :2] + (q[:, :2] - p[:, :2]) * t[:, None]
        segments.extend(xy.round(5).reshape(-1, 2, 2).tolist())
    return build_area(MultiLineString(segments))


def _detail(g, objects, kinds, right):
    """Keep the coaxial pin, tube wall and fixed hinge distinguishable on paper."""
    pieces = {}
    for obj in objects:
        kind = kinds[obj["no"]]
        if kind in ("tube", "hinge-pin", "hinge"):
            bounds = np.concatenate([s["vertices"] for s in obj["solids"]])[:, 2]
            center = (bounds.min() + bounds.max()) / 2
            if kind not in pieces or center < pieces[kind][0]:
                pieces[kind] = center, obj
    if "tube" not in pieces:
        return {}
    z = pieces["tube"][0]
    shapes = {k: _section(o, z) for k, (_, o) in pieces.items()}
    if any(shape.is_empty for shape in shapes.values()):
        return {}
    limits = np.array([s.bounds for s in shapes.values()])
    lo, hi = limits[:, :2].min(axis=0), limits[:, 2:].max(axis=0)
    scale = next((k for k in (1.5, 1, .5, .25) if max(hi-lo) * k <= 61 and (hi-lo)[0]*k < 42), None)
    if not scale:
        return {}
    origin = [190, 255] - (lo + hi) / 2 * [scale, -scale]
    def paper(xy):
        return origin + np.array(xy) * [scale, -scale]

    g.text(f"铰链横剖  {scale:g}:1", 190, 219, 4)
    hits = {}
    for kind, shape in shapes.items():
        for poly in get_parts(shape):
            for ring in (poly.exterior, *poly.interiors):
                g.path(paper(ring.coords), "VIEW", .25)
            # Alternate the hatch angle at mating faces, clipped to the section.
            direction = -1 if kind == "tube" else 1
            x, y, u, v = poly.bounds
            for d in np.arange(y - (u-x), v+(u-x), 1.5 / scale):
                stroke = LineString([(x, d), (u, d + direction * (u-x))])
                for part in get_parts(poly.intersection(stroke)):
                    if part.length > .12:
                        g.path(paper(part.coords), "SECTION", .13)
        # Point on material, even for a hollow tube or a disconnected fixed plate.
        point = shape.centroid if kind == "hinge-pin" else shape.representative_point()
        x, y = {"hinge": (220, 239), "hinge-pin": (160, 280), "tube": (220, 279)}[kind]
        hits[pieces[kind][1]["no"]] = ((380-x if right else x, y), paper([point.x, point.y]))
    return hits


def _landing(triangles, near):
    """Nearest projected material to a preferred paper position, not an insertion base."""
    a, b, c = triangles.transpose(1, 0, 2)
    def cross(p, q):
        return p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]

    p, q, r = cross(b-a, near-a), cross(c-b, near-b), cross(a-c, near-c)
    inside = ((np.minimum(np.minimum(p, q), r) >= -1e-8)
              | (np.maximum(np.maximum(p, q), r) <= 1e-8))
    if np.any(inside & (abs(p + q + r) > 1e-8)):
        return near
    # At an edge stay on the part even for a hole or a narrow folded leg.
    xy = triangles.reshape(-1, 2)
    return xy[np.argmin(((xy-near)**2).sum(axis=1))]


def _cover(mode, objects, kinds):
    """Occlude rear features on the closed door and lid, preserving real cutouts."""
    kind = {"front": "door", "top": "top"}.get(mode)
    if not kind:
        return None
    solid = next((o["solids"][0] for o in objects if kinds[o["no"]] == kind), None)
    if not solid:
        return None
    axes, _ = projection({}, mode, 0, None)
    normal = np.cross(*axes)
    pts = np.asarray(solid["vertices"])
    faces = np.asarray(solid["triangles"], dtype=int)
    extent = (pts @ normal).max()
    plane = faces[np.all(np.isclose(pts @ normal, extent, rtol=0, atol=1e-4)[faces], axis=1)]
    if len(plane):
        return normal, extent, union_all(polygons((pts @ np.asarray(axes).T)[plane].round(4)))


def _view(g, mode, objects, kinds, width, hinge, right):
    label, cx, cy, w, h, baseline = _VIEWS[mode]
    if mode == "open" and right:
        cx = 180 - cx
    cover = _cover(mode, objects, kinds)
    segments = []
    faces = defaultdict(list)
    for obj in objects:
        no = obj["no"]
        axes, shift = projection(obj, mode, width, hinge)
        for solid in obj["solids"]:
            original = np.asarray(solid["vertices"])
            vertices = original @ np.asarray(axes).T
            vertices[:, 0] += shift
            faces[no].append(vertices[np.asarray(solid["triangles"], dtype=int)])
            paths = project(solid, axes)
            if cover and paths and (original @ cover[0]).max() < cover[1] - .001:
                clipped = MultiLineString(paths).difference(cover[2])
                paths = [np.array(path.coords) for path in get_parts(clipped) if path.length > .01]
            for line in paths:
                line[:, 0] += shift
                segments.append((no, line))
    points = np.concatenate([line for _, line in segments])
    lo, hi = points.min(axis=0), points.max(axis=0)
    ratio = max(RATIO, ceil(max((hi-lo) / [w, h]) - 1e-6))
    scale = np.array([1 / ratio, -1 / ratio])
    move = [cx, cy] - (lo+hi) * .5 * scale
    if ratio != RATIO:
        label += f"   1:{ratio}"
    g.text(label, cx, baseline, 4.4, layer="NOTE")
    for no, line in segments:
        # Suppress sub-pen triangulation; keep interior studs on the side view.
        kind = kinds[no]
        if len(line) == 2 and abs(line[0]-line[1]).max() < .16 * ratio:
            continue
        # A 6 mm stud end is only 1.2 mm on paper, shorter than a dash cycle.
        hidden = mode == "side" and kind in ("mount", "stud")
        pen = .25 if kind in ("door", "top", "wrap", "bottom") else .18
        g.path(line * scale + move, "HIDDEN" if hidden else "VIEW", pen)
        g.items[-1]["group"] = mode
    return {no: [triangles * scale + move for triangles in meshes] for no, meshes in faces.items()}


def _locations(g, objects, kinds, hinge, width):
    right = hinge[0] > width / 2
    # The shared projection takes the hinge inset, while the mesh records
    # the absolute axis (390.95 on a right-hinged 400 mm door).
    inset = [width - hinge[0] if right else hinge[0], hinge[1]]
    views = {mode: _view(g, mode, objects, kinds, width, inset, right) for mode in _VIEWS}
    hits = _detail(g, objects, kinds, right)
    # Plan the leader lanes by function. Numbers are always assigned by this
    # revision's bill, which need not use the same mesh order on every worker.
    layout = {
        "door": ("front", (34, 50), (78, 68)),
        "lock": ("front", (145, 68), (121, 82)),
        "stud": ("side", (224, 25), (206, 30)),
        "earth": ("side", (224, 121), (182, 135)),
        "wrap": ("side", (224, 74), (189, 79)),
        "top": ("top", (222, 150), (201, 180)),
        "bottom": ("open", (133, 284), (118, 273)),
        "mount": ("open", (140, 151), (119, 193)),
        "brace": ("open", (34, 243), (45.3, 239)),
        "foam": ("open", (34, 177), (55, 165)),
    }
    for no, kind in kinds.items():
        if kind in layout and kind not in {kinds[n] for n in hits}:
            view, site, target = layout[kind]
            if right and view in ("open", "front"):
                site, target = (180-site[0], site[1]), (180-target[0], target[1])
                if kind == "foam":
                    site = (143, 150)
            parts = views[view][no]
            if kind in ("stud", "earth"):
                centres = [(p.min(axis=(0, 1)) + p.max(axis=(0, 1))) / 2 for p in parts]
                target = min(centres, key=lambda p: np.linalg.norm(p-target))
            hits[no] = site, _landing(np.concatenate(parts), target)
    # Additional options use unoccupied lanes, never a guessed BOM number.
    extra = set(kinds) - hits.keys()
    if extra:
        from scipy.optimize import linear_sum_assignment
        lanes = [(x, y) for x in (34, 145, 224) for y in range(26, 141, 14)
                 if all(np.hypot(x-a, y-b) >= 12 for (a, b), _ in hits.values())]
        targets = {n: [_landing(np.concatenate(views["side" if x == 224 else "front"][n]), (x, y))
                       for x, y in lanes] for n in sorted(extra)}
        costs = [np.linalg.norm(np.array(dst)-lanes, axis=1) for dst in targets.values()]
        for i, j in zip(*linear_sum_assignment(costs)):
            no = list(targets)[i]
            hits[no] = lanes[j], targets[no][j]
    return hits


def _leader(g, no, site, target, kind, *, compact=False):
    """Use the printed balloon and landing for the viewer's two hit targets."""
    x, y = site
    tx, ty = map(float, target)
    direction = 1 if tx > x else -1
    radius, elbow, height = (3.7, 4.7, 3.25) if compact else (4.6, 6.4, 3.9)
    g.path([(x+radius*direction, y), (x+elbow*direction, y), (tx, ty)], "INDEX", .25)
    r = .27 if kind in ("stud", "earth") else (.42 if compact else .55)
    g.path([(tx + r*cos(i*pi/8), ty + r*sin(i*pi/8)) for i in range(16)], "INDEX", fill=True)
    g.circle(x, y, radius, "INDEX", .35)
    g.text(no, x, y, height, layer="INDEX")
    return dict(no=no, x=round(x/4.2, 4), y=round(y/2.97, 4), u=round(tx/4.2, 4), v=round(ty/2.97, 4))


class Installation:
    def __init__(self, bill, objects, hinge, schema):
        rows = [r for r in bill["rows"] if r["points"]]
        size = " × ".join(f"{n:g}" for n in bill["size"])
        title = dict(number="AZ-01", name="整柜装配图", revision=bill["revision"],
                     material=bill["cabinet"], count="1", page="1")
        self.sheet = dict(key="installation", width=420, height=297, ratio=RATIO, items=[], title=title)
        g = _Plot(self.sheet)
        _add_frame(self.sheet)
        self.edition = installation_edition(schema, rows)
        if self.edition == FIELD_EDITION:
            from ae_installation_field import FieldAssembly, draw_field
            ctx = FieldAssembly(bill, objects, hinge, schema)
            sites = draw_field(g, ctx)
            self.hits = []
            for row in rows:
                no = row["no"]
                kind = ctx.kinds[no]
                self.hits.append(_leader(g, no, *sites[kind], kind, compact=True))
            return
        draw_table(g, rows)
        g.text(f'{bill["cabinet"]}    {size} mm', 238, 10.5, 4, left=True, layer="NOTE")
        g.text("工程核对版 · 未生产放行", 386, 10.5, 3.6, layer="NOTE")
        types = {o["no"]: o.get("type") for o in objects}
        kinds = {r["no"]: (types[r["no"]] or r.get("part")) for r in rows}
        for obj in objects:
            if obj["id"].startswith("earth_"):
                kinds[obj["no"]] = "earth"
        locations = _locations(g, objects, kinds, hinge, bill["size"][0])
        self.hits = [_leader(g, n, *locations[n], kind) for n, kind in kinds.items()]

    def save(self, folder, key):
        write_dxf(self.sheet, folder / f"{key}.dxf")
        write_plots(folder, [dict(self.sheet, key=key)], combined=False)
