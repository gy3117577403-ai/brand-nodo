"""Separate projected openings from structural hidden lines on generated assemblies."""

from functools import wraps
import json
import math
from pathlib import Path
from tempfile import TemporaryDirectory

LAYER = "REFERENCE_OPPOSITE_HIDDEN"
OPPOSITE = {"top": "bottom", "bottom": "top", "left": "right", "right": "left",
            "front": "back", "back": "front"}
LABELS = {"top": "俯视（顶板）", "bottom": "仰视（底板）"}
EPS = 1e-4  # CAD millimetres. Only compare entities on the opposite hidden layer.


def on_segment(point, start, end):
    dx, dy = end[0] - start[0], end[1] - start[1]
    length = math.hypot(dx, dy)
    if length <= EPS:
        return False
    x, y = point[0] - start[0], point[1] - start[1]
    return (abs(dx * y - dy * x) <= EPS * length and
            -EPS <= (dx * x + dy * y) / length <= length + EPS)


def on_arc(point, center, start, sweep):
    angle = math.atan2(point[1] - center[1], point[0] - center[0])
    delta = ((angle - start) * (1 if sweep > 0 else -1)) % math.tau
    return delta <= abs(sweep) + 1e-5 or delta >= math.tau - 1e-5


def matches(entity, contours):
    """HLR may split an edge into several segments. Never select by bounding box."""
    kind = entity.dxftype()
    if kind == "LINE":
        return any(tag == "line" and on_segment(entity.dxf.start, *args) and on_segment(entity.dxf.end, *args)
                   for tag, args in contours)
    if kind not in ("CIRCLE", "ARC"):
        return False
    center = tuple(entity.ocs().to_wcs(entity.dxf.center))[:2]
    for tag, args in contours:
        if tag == "line" or math.dist(center, args[0]) > EPS or abs(entity.dxf.radius - args[1]) > EPS:
            continue
        if tag == "circle":
            return True
        if kind == "ARC" and all(on_arc(p, center, *args[2:]) for p in entity.vertices(entity.angles(3))):
            return True
    return False


def project_contours(info, faces, mirrored):
    from assembly_template import project_point
    from cut_shapes import arc, vertices

    views = {v["id"]: v for v in info["assemblyLayout"]["views"]}
    holes = {h["id"]: h for h in info["holes"]}
    contours = {}
    for note in info["holeAnnotations"]:
        hole = holes[note["id"]]
        if hole["face"] == "mount":
            continue  # An internal mounting plate is not the opposing cabinet wall.
        view = views[OPPOSITE[note["view"]]]
        target = contours.setdefault(view["hiddenLayer"], [])
        center = project_point(view, note["worldCenter"])
        if hole["type"] == "circle":
            target.append(("circle", (center, hole["diameter"] / 2)))
            continue
        # The saved annotation already has the handed world center. Mirror only
        # the local basis vectors, then project into the other view's axes.
        face = faces[hole["face"]]

        def vector(axis):
            xyz = [axis[0] * (-1 if mirrored else 1), axis[1], axis[2]]
            return [sum(a*b for a, b in zip(xyz, view[k])) for k in ("uAxis", "vAxis")]

        u, v = vector(face["uAxis"]), vector(face["vAxis"])
        sign = u[0] * v[1] - u[1] * v[0]
        points = [[center[0] + x*u[0] + y*v[0], center[1] + x*u[1] + y*v[1],
                   (rest[0] if rest else 0) * sign] for x, y, *rest in vertices(hole)]
        for a, b in zip(points, points[1:] + points[:1]):
            bend = arc(a, b)
            target.append(("arc", (bend[:2], *bend[2:])) if bend else ("line", (a, b)))
    return contours


def separate(doc, contours):
    counts = {}
    for entity in doc.modelspace():
        layer = entity.dxf.layer
        if layer in contours and matches(entity, contours[layer]):
            if not counts:
                doc.layers.new(LAYER, dxfattribs={"color": 6, "linetype": "AE_DASHED"}).off()
            entity.dxf.layer = LAYER
            counts[layer] = counts.get(layer, 0) + 1
    return counts


def layer_body_weld(info, params, path, mirrored):
    """The weldment has its own projection origins and no door or mounting plate."""
    from assembly_template import hole_annotations
    from drawings import add_text
    from ezdxf.enums import TextEntityAlignment
    from parameters import face_specs
    import ezdxf

    layout = info["sourceLayout"]
    holes = [h for h in params.get("holes", ()) if h["face"] in {"top", "bottom", "left", "right"}]
    notes = hole_annotations({**params, "holes": holes}, layout)
    data = {"holes": holes, "holeAnnotations": notes, "assemblyLayout": layout}
    faces = {face["id"]: face for face in face_specs(params)}
    doc = ezdxf.readfile(path)
    counts = separate(doc, project_contours(data, faces, mirrored))
    if counts:
        info["oppositeEdges"] = counts
    for view in layout["views"]:
        if view["id"] in LABELS:
            view["name"] = LABELS[view["id"]]
            x, y = view["origin"]
            scale = layout["plotRatio"]
            where = x + view["size"][0] / 2, y - 5 * scale
            text = add_text(doc, view["name"], where, 2.2 * scale)
            text.set_placement(where, align=TextEntityAlignment.MIDDLE_CENTER)
    doc.saveas(path)


def adapt_assembly(mirrored):
    """Apply only to six-view assemblies composed in the current CAD job."""
    def configure(module):
        from parameters import face_specs
        layout = module.sheet_layout
        compose = module.compose

        @wraps(layout)
        def labelled(params):
            result = layout(params)
            return {**result, "views": [{**v, "name": LABELS.get(v["id"], v["name"])} for v in result["views"]]}

        @wraps(compose)
        def layered(params, projection_path, out):
            info = compose(params, projection_path, out)
            if info.get("holeAnnotations"):
                faces = {f["id"]: f for f in face_specs(params)}
                doc = module.ezdxf.readfile(out)
                counts = separate(doc, project_contours(info, faces, mirrored))
                if counts:
                    info["oppositeEdges"] = counts
                    doc.saveas(out)
            return info

        module.sheet_layout = labelled
        module.compose = layered

    def configure_weld(module):
        compose = module.compose

        @wraps(compose)
        def layered(ident, params, job, records):
            info = compose(ident, params, job, records)
            if ident == "body_weld" and info.get("sourceLayout") and not info.get("originalDesign"):
                layer_body_weld(info, params, job / "drawing/body_weld.dxf", mirrored)
            return info

        module.compose = layered
    return {"assembly_drawing": configure, "weld_drawing": configure_weld}


def render_hidden_preview(work, files):
    """Render from the DWG round trip. Leave the archived CAD layer switched off."""
    import ezdxf
    from build import render_svg
    from ae_sheet_bridge import STYLE

    result = json.loads((work / "result.json").read_bytes())
    for index, item in enumerate(result["drawings"], start=1):
        if not item.get("oppositeEdges"):
            continue
        key = f"d{index}"
        part = item["part"]
        if (item["category"], part) not in {("assembly", "assembly"), ("weld", "body_weld")} or files[key] != f"dwg/{part}.dwg":
            raise ValueError("六视图映射不符")
        doc = ezdxf.readfile(work / f"roundtrip/{part}.dxf")
        layer = doc.layers.get(LAYER)
        count = sum(e.dxf.layer == LAYER for e in doc.modelspace())
        if not layer.is_off() or count != sum(item["oppositeEdges"].values()):
            raise ValueError("六视图隐藏线图层回读不符")
        relative = f"preview/{part}-hidden.svg"
        if item.get("sheetStyle") == STYLE:
            # The drawing and its through-hole layer share a fixed A3 viewport.
            (work / relative).write_bytes((work / "standard" / f"{part}-hidden.svg").read_bytes())
        else:
            layer.on()
            with TemporaryDirectory(dir=work) as folder:
                source = Path(folder) / "visible.dxf"
                doc.saveas(source)
                render_svg(source, work / relative)
        files[key + "h"] = relative
