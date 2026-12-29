"""Unscaled, current-solid orthography for variable AE single and double doors.

The stock CAD template chooses its paper windows before projecting. Keep this
job's projections in world coordinates until the real outlines and fitted
accessories have been measured. The A3 planner then applies one paper scale.
"""

from functools import wraps

from ae_projection_check import DOOR_WELDS, projection_axes
from ae_sheet_views import _CABINET, _assembly_lines, _check_view, _door, _entities, _item


def _axis(index):
    return tuple((1 if index > 0 else -1) if i == abs(index) else 0 for i in (1, 2, 3))


def _directions(part):
    for key, (x, y) in projection_axes(part).items():
        u, v = _axis(x), _axis(-y)
        normal = tuple(u[i-2]*v[i-1] - u[i-1]*v[i-2] for i in range(3))
        yield key, u, v, normal


def _layers(key):
    # CADGen recognises the REFERENCE_ namespace as non-cutting geometry.
    prefix = "REFERENCE_AE_" + key.upper()
    return prefix + "_VISIBLE", prefix + "_HIDDEN"


def _project(part, records):
    """Return the exact visible and occluded BREP curves, with no paper offsets."""
    from cadgen import build123d as bd
    from incremental import load_components
    from projections import project
    from ae_sheet_bridge import BLANKS

    if part in BLANKS:
        key = BLANKS[part][0]
        records = {key: records[key]}
    elif part == "body_weld":
        records = {k: r for k, r in records.items()
                   if k in ("wrap", "top", "bottom") or k.startswith(("stud_", "earth_"))}
    parts = load_components(records)
    shape = bd.Compound(children=[q["shape"] for q in parts])
    result = {}
    for key, u, _, normal in _directions(part):
        # In particular, do not apply the old two-hinge/four-stud mask.
        visible, hidden = project(shape, normal, u)
        outer, inner = _layers(key)
        result[outer] = visible
        if hidden.edges():
            result[inner] = hidden
    return result


def series_adapters(parts):
    """Register before CADGen writes its projection cache, never after export."""
    def modular(module):
        native = module.views

        @wraps(native)
        def views(records, p, kind):
            part = "assembly" if kind == "assembly" else "formed_" + kind
            return _project(part, records) if part in parts else native(records, p, kind)

        module.views = views

    def incremental(module):
        native = module.keys

        @wraps(native)
        def keys(*args, **kwargs):
            result = native(*args, **kwargs)
            # CAD solids, blanks and non-series drawings remain independently reusable.
            result["projections"] = {
                kind: module.digest(["ae-world-hlr-2", key])
                if kind == "assembly" or "formed_" + kind in parts else key
                for kind, key in result["projections"].items()}
            return result

        module.keys = keys

    return {"modular_drawing": modular, "incremental": incremental}


def _opposite(part, mesh, mirrored):
    """Use saved, handed cut centres for both leaves and for all opposing walls."""
    from engineering_assembly_layers import project_contours
    from parameters import face_specs

    p = mesh["parameters"]
    contours = [dict(id=n, uAxis=u, vAxis=v, hiddenLayer=_layers(key)[1],
                     origin=(0, 0), projectionMin=(0, 0))
                for key, u, v, _ in _directions(part) for n, mapped in _CABINET.items() if mapped == key]
    cuts = {cut["id"]: cut for q in mesh["parts"] for cut in q.get("holes", ())}
    primary = {"door": "front", "door_right": "front", "back": "back",
               "top": "top", "bottom": "bottom", "right": "left" if mirrored else "right",
               "left": "right" if mirrored else "left"}
    notes = []
    for hole in p.get("holes", ()):
        face = hole["face"]
        if face not in primary or part == "body_weld" and face in ("door", "door_right"):
            continue
        cut = cuts[hole["id"]]
        if cut.get("cutStatus") != "outside":
            notes.append(dict(id=hole["id"], view=primary[face], worldCenter=cut["worldCenter"]))
    if not notes:
        return {}
    info = dict(holes=p["holes"], assemblyLayout=dict(views=contours), holeAnnotations=notes)
    return project_contours(info, {f["id"]: f for f in face_specs(p)}, mirrored)


def model_bounds(part, pieces):
    """Keep the same datum in all views of a part, even for lapped leaves."""
    from ae_sheet_bridge import BLANKS
    from ae_projection_check import expected_projection

    if part in BLANKS:
        return pieces[BLANKS[part][0]]["bounds"]
    members = set().union(*expected_projection(part, pieces).values())
    return tuple(tuple(op(pieces[k]["bounds"][end][i] for k in members) for i in range(3))
                 for end, op in enumerate((min, max)))


def project_series(part, p, job, records, pieces, mesh, *, mirrored):
    """Read native 1:1 views at the same datum used by the hole schedule."""
    import ezdxf
    from engineering_assembly_layers import LAYER, matches

    if part in DOOR_WELDS:
        return _door(p, records, pieces, part)
    if part == "body_weld":
        entities = _entities(_project(part, records))
    else:
        path = job / ("projection.dxf" if part == "assembly" else part + "_projection.dxf")
        entities = ezdxf.readfile(path).modelspace()
    opposite = _opposite(part, mesh, mirrored) if part in ("assembly", "body_weld") else {}
    layers = entities.groupby(dxfattrib="layer")
    low, high = model_bounds(part, pieces)
    views = {}
    for key, (x, y) in projection_axes(part).items():
        origin, size = [], []
        for axis in (x, -y):
            i = abs(axis)-1
            origin.append((low[i]+high[i])/2 * (1 if axis > 0 else -1))
            size.append(high[i]-low[i])
        outer, inner = _layers(key)
        visible = layers.get(outer, ())
        _check_view(key, visible, origin, size)
        contours = opposite.get(inner, ())
        items = [_item(e, origin, LAYER if contours and matches(e, contours) else "HIDDEN")
                 for e in layers.get(inner, ())]
        items.extend(_item(e, origin, "VIEW") for e in visible)
        views[key] = _assembly_lines(key, items, p, pieces) if part == "assembly" else items
    return views
