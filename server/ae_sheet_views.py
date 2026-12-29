"""Unscaled AE orthographic linework. Coordinates are relative to each view centre."""

import io
import math
from pathlib import Path


# First-angle drawing: the right face is on the left of the printed front view.
_CABINET = {"front": "front", "right": "left", "left": "right",
            "back": "rear", "bottom": "above", "top": "below"}
_TOP = {"main": "front", "front": "above", "side": "right"}


def _spline_commands(spline, point):
    """Keep degree 1–3 BREP splines exact, without tessellating straight spans."""
    commands = []
    for span in spline.bezier_decomposition():
        if not commands:
            commands.append(["M", *point(span[0])])
        if len(span) == 2:
            commands.append(["L", *point(span[1])])
            continue
        if len(span) == 3:
            a, b, c = span
            span = [a, a.lerp(b, 2 / 3), c.lerp(b, 2 / 3), c]
        commands.append(["C", *point(span[1]), *point(span[2]), *point(span[3])])
    return commands


def _commands(entity, point):
    from ezdxf.path import Command, make_path

    kind = entity.dxftype()
    if kind == "LINE":
        return [["M", *point(entity.dxf.start)], ["L", *point(entity.dxf.end)]]
    if kind == "SPLINE":
        curve = entity.construction_tool()
        if 1 <= curve.degree <= 3 and curve.is_clamped and not curve.is_rational:
            return _spline_commands(curve, point)
    segments = 1
    if kind == "ARC":
        segments = max(1, math.ceil((entity.dxf.end_angle - entity.dxf.start_angle) % 360 / 30))
    path = make_path(entity, segments=segments)
    commands = [["M", *point(path.start)]]
    prev = path.start
    for step in path:
        if step.type == Command.CURVE4_TO:
            commands.append(["C", *point(step.ctrl1), *point(step.ctrl2), *point(step.end)])
        elif step.type == Command.CURVE3_TO:
            commands.append(["C", *point(prev.lerp(step.ctrl, 2 / 3)),
                             *point(step.end.lerp(step.ctrl, 2 / 3)), *point(step.end)])
        else:
            commands.append(["M" if step.type == Command.MOVE_TO else "L", *point(step.end)])
        prev = step.end
    return commands


def _item(entity, center, layer):
    def point(v):
        return v.x - center[0], center[1] - v.y

    style = dict(layer=layer, lw=.35 if layer == "VIEW" else .18, stroke=True, fill=False)
    if entity.dxftype() == "CIRCLE":
        cx, cy = point(entity.ocs().to_wcs(entity.dxf.center))
        return dict(op="circle", cx=cx, cy=cy, r=entity.dxf.radius, **style)
    commands = _commands(entity, point)
    if len(commands) < 2:
        raise ValueError("投影边缺少有效轮廓")
    return dict(op="path", d=commands, **style)


def _entities(layers):
    """Use the same in-memory CAD conversion for newly projected BREP edges."""
    import ezdxf
    from cadgen import build123d as bd

    exporter = bd.ExportDXF()
    for layer, shape in layers.items():
        if shape.edges():
            exporter.add_layer(layer).add_shape(shape, layer=layer)
    data = io.BytesIO()
    exporter.write(data)
    return ezdxf.read(io.StringIO(data.getvalue().decode("utf-8"))).modelspace()


def _check_view(key, visible, center, size):
    """Require actual visible geometry at the registered position and native scale."""
    from ezdxf import bbox

    bounds = bbox.extents(visible)
    if not bounds.has_data:
        raise ValueError("CAD 投影缺少可见轮廓：" + key)
    for lo, hi, mid, span in zip(bounds.extmin, bounds.extmax, center, size):
        if not (math.isclose(hi - lo, span, abs_tol=.0003)
                and math.isclose((lo + hi) / 2, mid, abs_tol=.0003)):
            raise ValueError("视图与当前实体尺寸或位置不符：" + key)


def _door(p, records, mesh_parts=None, part="door_weld"):
    from cadgen import build123d as bd
    from incremental import load_components
    from projections import project
    from reference_assets import weld_members

    # load_components applies the job's handedness once, before projection.
    pieces = load_components({k: records[k] for k in weld_members(p, part)})
    if mesh_parts is not None:
        from ae_projection_check import check_door_solids
        check_door_solids(pieces, mesh_parts, part)
    shapes = [part["shape"] for part in pieces]
    # A complete solid below A-A belongs to both projections. Assembly children
    # can only have one parent, and HLR traverses children even when the wrapped
    # compound still contains all solids. Keep both groups geometry-only.
    whole = bd.Compound(shapes)
    # A-A looks down at the lower half, including the hinge below the cut plane.
    z = p["height"] / 2
    plane = bd.Plane(origin=(0, 0, z))
    lower = []
    for shape in shapes:
        box = shape.bounding_box()
        if box.min.Z >= z:
            continue
        kept = shape if box.max.Z <= z else shape.split(plane, bd.Keep.BOTTOM)
        if kept is not None:
            lower.extend(kept if isinstance(kept, list) else [kept])
    section = bd.Compound(lower)
    views = {}
    for key, source, direction, axis in (
        ("front", whole, (0, 1, 0), (-1, 0, 0)),
        ("left", whole, (-1, 0, 0), (0, -1, 0)),
        ("section", section, (0, 0, 1), (-1, 0, 0)),
    ):
        visible, hidden = project(source, direction, axis)
        box = source.bounding_box()
        center = box.center()
        u = bd.Vector(axis)
        v = bd.Vector(direction).cross(u)
        origin = center.dot(u), center.dot(v)
        entities = _entities({"HIDDEN": hidden, "VIEW": visible})
        size = abs(box.size.dot(u)), abs(box.size.dot(v))
        _check_view(key, [e for e in entities if e.dxf.layer == "VIEW"], origin, size)
        views[key] = [_item(e, origin, e.dxf.layer) for e in entities]
    return views


def _opposite(p, layout, body):
    from assembly_template import hole_annotations
    from engineering_assembly_layers import project_contours
    from geometry import hinge_point
    from parameters import face_specs

    holes = [h for h in p.get("holes", ()) if not body or h["face"] in ("left", "right", "top", "bottom")]
    notes = hole_annotations({**p, "holes": holes}, layout)
    info = dict(holes=holes, assemblyLayout=layout, holeAnnotations=notes)
    faces = {f["id"]: f for f in face_specs(p)}
    return project_contours(info, faces, hinge_point(p)[0] > p["width"] / 2)


def _rear_door(records, view, contours):
    """The stock rear HLR mask omits the door. Recover its real cut edges only."""
    from engineering_assembly_layers import matches
    from incremental import load_components
    from projections import project

    door, = load_components({"door": records["door"]})
    visible, hidden = project(door["shape"], view["direction"], view["uAxis"])
    dx, dy = (a - b for a, b in zip(view["origin"], view["projectionMin"]))
    for edge in _entities({"face": visible, "inside": hidden}):
        edge.translate(dx, dy, 0)
        if matches(edge, contours):
            yield edge


def project_views(part, p, job, records, pieces=None):
    """Read this job's native projection, or reproject its solids on a sheet-cache hit."""
    import ezdxf
    from engineering_assembly_layers import LAYER, matches

    if part in ("door_weld", "door_right_weld"):
        return _door(p, records, pieces, part)
    if part == "assembly":
        from assembly_template import sheet_layout
        layout = sheet_layout(p)
        filename = "projection.dxf"
    elif part == "body_weld":
        from source_design import layout as weld_layout, shape_for
        layout = weld_layout(p, part, shape_for(p, part, records))
        filename = "body_weld_projection.dxf"
    elif part.startswith("formed_"):
        from formed_template import layout as formed_layout
        from reference_models import legacy_parameters
        layout = formed_layout(part.removeprefix("formed_"), legacy_parameters(p))
        filename = f"{part}_projection.dxf"
    else:
        raise ValueError("未登记的 AE 样板视图")

    path = Path(job) / filename
    if path.is_file():
        entities = ezdxf.readfile(path).modelspace()
    else:
        from modular_drawing import views
        entities = _entities(views(records, p, part.removeprefix("formed_")))
    if part.startswith("formed_"):
        names = _TOP if part == "formed_top" else {v["id"]: v["id"] for v in layout["views"]}
        opposite = {}
    else:
        names = _CABINET
        opposite = _opposite(p, layout, part == "body_weld")
    layers = entities.groupby(dxfattrib="layer")
    result = {}
    for view in layout["views"]:
        key = names[view["id"]]
        origin = [x + span / 2 for x, span in zip(view["origin"], view["size"])]
        hidden = view["hiddenLayer"]
        contours = opposite.get(hidden, ())
        items = [_item(e, origin, LAYER if contours and matches(e, contours) else "HIDDEN")
                 for e in layers.get(hidden, ())]
        if part == "assembly" and key == "rear" and contours and "door" not in view["hiddenParts"]:
            items.extend(_item(e, origin, LAYER) for e in _rear_door(records, view, contours))
        visible = layers.get(view["visibleLayer"], ())
        _check_view(key, visible, origin, view["size"])
        items.extend(_item(e, origin, "VIEW") for e in visible)
        result[key] = (_assembly_lines(key, items, p, pieces)
                       if part == "assembly" and pieces is not None else items)
    if result.keys() != set(names.values()):
        raise ValueError("AE 样板投影视图不全")
    return result


# Paper right, paper down and towards the observer, in the closed cabinet datum.
_DIRECTIONS = {
    "front": ((1, 0, 0), (0, 0, -1), (0, -1, 0)),
    "rear": ((-1, 0, 0), (0, 0, -1), (0, 1, 0)),
    "left": ((0, 1, 0), (0, 0, -1), (1, 0, 0)),
    "right": ((0, -1, 0), (0, 0, -1), (-1, 0, 0)),
    "above": ((1, 0, 0), (0, 1, 0), (0, 0, -1)),
    "below": ((1, 0, 0), (0, -1, 0), (0, 0, 1)),
}


def _assembly_lines(view, items, size, pieces):
    """Keep the assembly datums legible without changing the native HLR or its cache."""
    # HLR has already merged the solids into one layer per view. Restrict ordinary
    # hidden strokes to the projected extent of each relevant installed component.
    # These bounds are in the final, handed cabinet frame (no second mirror).
    front = ("brace", "hinge", "door") if "door_right" in pieces else ("brace", "hinge")
    side = ("earth", "door") if "door_right" in pieces else ("earth",)
    families = {"front": front, "rear": ("mount", "stud"),
                "left": side, "right": side}.get(view, ())
    u, v, normal = _DIRECTIONS[view]
    center = tuple(size[name]/2 for name in ("width", "depth", "height"))
    windows = []
    for key, piece in pieces.items():
        family = key.partition("_")[0]
        if family not in families:
            continue
        low, high = piece["bounds"]
        if family == "earth" and sum((a+b-2*c)*n for a, b, c, n in zip(low, high, center, normal)) <= 0:
            continue  # Show a ground stud only from its own cabinet wall.
        limits = []
        for axis in (u, v):
            limits.append(sorted(sum((x-c)*n for x, c, n in zip(point, center, axis))
                                 for point in (low, high)))
        windows.append((family, *limits))

    def selected(item):
        if not windows:
            return False
        if item["op"] == "circle":
            x, y, r = item["cx"], item["cy"], item["r"]
            left, right, top, bottom = x-r, x+r, y-r, y+r
        else:
            # Include the controls of curved edges, not just the end points.
            x = [x for cmd in item["d"] for x in cmd[1::2]]
            y = [y for cmd in item["d"] for y in cmd[2::2]]
            left, right, top, bottom = min(x), max(x), min(y), max(y)
        for family, (xmin, xmax), (ymin, ymax) in windows:
            if family == "brace" and item["op"] == "circle":
                continue  # Concealed perforations belong on the door weld sheet.
            if (left >= xmin-.0001 and right <= xmax+.0001
                    and top >= ymin-.0001 and bottom <= ymax+.0001):
                return True
        return False

    result = []
    for item in items:
        if item["layer"] == "HIDDEN":
            if selected(item):
                result.append({**item, "lw": .13})
        elif item["layer"] == "VIEW":
            result.append({**item, "lw": .25})
        else:
            # Opposite openings remain available on their own toggleable layer.
            result.append(item)
    return result


def _silhouette(triangles, clip=None):
    """Projected material, including real gaps. Never fill a convex bounding hull."""
    import numpy as np
    import shapely as sh

    a, b = (triangles[:, 1:, :2] - triangles[:, :1, :2]).transpose(1, 0, 2)
    triangles = triangles[abs(a[:, 0]*b[:, 1] - a[:, 1]*b[:, 0]) > 1e-8]
    crossing = []
    if clip is not None:
        # Clip straddling triangles in 3D. A lock spindle inside the door must
        # not be visible just because the handle is outside that same door.
        near = triangles[:, :, 2] >= clip
        for triangle in triangles[near.any(axis=1) & ~near.all(axis=1)]:
            vertices = []
            for i, q in enumerate(triangle):
                p = triangle[i-1]
                if (p[2] >= clip) != (q[2] >= clip):
                    vertices.append(p[:2] + (q[:2]-p[:2])*((clip-p[2])/(q[2]-p[2])))
                if q[2] >= clip:
                    vertices.append(q[:2])
            if len(vertices) >= 3:
                crossing.append(sh.Polygon(vertices))
        triangles = triangles[near.all(axis=1)]
    polygons = sh.polygons(triangles[:, :, :2])
    if crossing:
        polygons = np.concatenate((polygons, crossing))
    footprint = sh.union_all(polygons, grid_size=.0001)
    # Projected triangles may leave sub-pixel cracks where separately meshed
    # surfaces meet. Keep real openings (notably the lifting eye) as islands.
    material = []
    for part in sh.get_parts(footprint):
        if part.geom_type == "Polygon":
            holes = [ring for ring in part.interiors if sh.Polygon(ring).area > .001]
            material.append(sh.Polygon(part.exterior, holes))
    return sh.union_all(material) if material else sh.Polygon()


def _lines(shape, layer):
    """Return drawing strokes, keeping closed outlines and through openings separate."""
    if shape.is_empty:
        return
    if hasattr(shape, "geoms"):
        for piece in shape.geoms:
            yield from _lines(piece, layer)
    elif shape.geom_type in ("LineString", "LinearRing") and shape.length > .001:
        points = list(shape.simplify(.08 if layer == "FITTING" else .005).coords)
        yield dict(op="path", layer=layer, lw=.25 if layer == "FITTING" else .13,
                   d=[["M", *points[0]], *[["L", *p] for p in points[1:]]])


def _screen(items, material):
    """Keep machined features behind an external fitting on the hidden layer."""
    import shapely as sh
    from ae_sheet_dxf import _paths

    if material.is_empty:
        yield from items
        return
    sh.prepare(material)
    for item in items:
        if item["layer"] != "VIEW":
            yield item
            continue
        if item["op"] == "circle":
            radius = item["r"]
            steps = math.ceil(math.pi / (4 * math.acos(1 - min(.005 / radius, .01))))
            shape = sh.Point(item["cx"], item["cy"]).buffer(radius, quad_segs=steps).boundary
        else:
            paths = _paths(item["d"], lambda x, y: (x, y))
            shape = sh.MultiLineString([[(v.x, v.y) for v in path.flattening(.005)] for path in paths])
        if not material.intersects(shape):
            yield item
        elif material.covers(shape):
            yield {**item, "layer": "HIDDEN", "lw": .18}
        else:
            # Retain exact CAD curves unless the fitting splits the stroke.
            for layer, edge in (("VIEW", shape-material), ("HIDDEN", shape & material)):
                for part in _lines(edge, layer):
                    yield {**part, "lw": item["lw"] if layer == "VIEW" else .18}


def with_fittings(views, mesh, scene):
    """Project the frozen delivery scene without changing its meshes or CAD datums."""
    import numpy as np
    import shapely as sh
    from ae_delivery_paper import features, project

    size = np.array([mesh["dimensions"][key] for key in ("width", "depth", "height")], dtype=float)
    center = size / 2
    low, high = np.zeros(3), size.copy()
    solids = []
    hidden = []
    for placement in scene["placements"]:
        internal = []
        for source in placement["solids"]:
            # project() caches its extracted feature edges. Keep that cache private.
            vertices = np.asarray(source["vertices"], dtype=float)
            faces = np.asarray(source["triangles"], dtype=int)
            if (vertices.ndim != 2 or vertices.shape[1] != 3 or not np.isfinite(vertices).all()
                    or faces.ndim != 2 or faces.shape[1] != 3 or not len(faces)
                    or faces.min() < 0 or faces.max() >= len(vertices)):
                raise ValueError("装配参考缺少有效网格")
            lo, hi = vertices.min(axis=0), vertices.max(axis=0)
            low, high = np.minimum(low, lo), np.maximum(high, hi)
            local = vertices - center
            solid = dict(vertices=local, triangles=faces)
            if (lo >= -.001).all() and (hi <= size+.001).all():
                # The closed door hides internal fittings. Keep only significant
                # outer outlines on the front; AZ-01 retains the complete details.
                if max((hi-lo)[[0, 2]]) >= 12:
                    internal.extend(project(solid, _DIRECTIONS["front"][:2]))
            else:
                solid["_edges"] = features(solid)
                solid["lock"] = placement.get("id") if placement.get("type") == "lock" else None
                solids.append(solid)
        if internal:
            outlines = sh.polygonize(sh.get_parts(sh.node(sh.MultiLineString(internal))))
            for polygon in sh.get_parts(sh.union_all(sh.get_parts(outlines))):
                if polygon.area >= 36:
                    hidden.extend(_lines(polygon.exterior, "HIDDEN"))

    result = {}
    for name, original in views.items():
        u, v, normal = _DIRECTIONS[name]
        axes = np.array((u, v, normal))
        w, h, depth = abs(axes @ center)
        shell = sh.box(-w, -h, w, h)
        exposed = []
        for solid in solids:
            xyz = solid["vertices"] @ axes.T
            reach = xyz[:, 2].max()
            beyond = (abs(xyz[:, :2]) > (w+.001, h+.001)).any()
            if reach <= depth+.001 and not beyond:
                continue
            triangles = xyz[solid["triangles"]]
            front = (_silhouette(triangles, depth) if reach > depth+.001 else sh.Polygon())
            back = (_silhouette(triangles) - shell if beyond else sh.Polygon())
            region = front | back
            if region.is_empty:
                # A supplied reference surface can be edge-on. Its projection
                # then has zero area but must still extend the envelope.
                if beyond:
                    edges = triangles[:, (0, 1, 2, 0), :2]
                    profile = sh.line_merge(sh.node(sh.multilinestrings(edges)) - shell)
                    exposed.append((reach, region, profile, solid["lock"]))
                continue
            # Avoid drawing an artificial closing edge along the cabinet clipping
            # rectangle. Retain front-face creases in addition to the silhouette.
            outline = region.boundary - (shell.boundary - front)
            edge, n, m = solid["_edges"]
            forward = (edge @ normal).min(axis=1) >= reach-.01
            if forward.any():
                lines = project({"_edges": (edge[forward], n[forward], m[forward])}, (u, v))
                if lines:
                    crease = sh.MultiLineString(lines).intersection(region) - region.boundary.buffer(.2)
                    outline = sh.GeometryCollection([outline, crease])
            exposed.append((reach, region, outline, solid["lock"]))
        cover, ink = sh.Polygon(), []
        for _, region, outline, lock in sorted(exposed, key=lambda t: -t[0]):
            for line in _lines(sh.line_merge(outline - cover), "FITTING"):
                if lock:
                    line["lock"] = lock
                ink.append(line)
            cover = cover | region
        expected = np.array([low-center, high-center]) @ axes[:2].T
        points = [(-w, -h), (w, h)]
        points.extend(cmd[1:] for item in ink for cmd in item["d"])
        if (not np.allclose(np.min(points, axis=0), expected.min(axis=0), atol=.1)
                or not np.allclose(np.max(points, axis=0), expected.max(axis=0), atol=.1)):
            raise ValueError("配件投影外廓与本版三维模型不符：" + name)
        items = hidden.copy() if name == "front" else []
        # Contact only (e.g. a plinth meeting the floor) does not hide the seam.
        items.extend(_screen(original, (cover & shell).buffer(0)))
        items.extend(ink)
        result[name] = items
    return result, (tuple(low.tolist()), tuple(high.tolist()))
