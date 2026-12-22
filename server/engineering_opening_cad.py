"""Apply project openings to the registered material in the legacy CAD runtime."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from functools import lru_cache
import json
import math

from cadgen import build123d as bd

import engineering_hinge_cad as hinges
import engineering_structure_cad as structure
from engineering_openings import HOLE_ID, RESULT_LABELS, finite


@dataclass
class Cut:
    hole: dict
    face: dict
    center: tuple
    plane: bd.Plane
    pieces: list
    area: float
    status: str


def project_hole(hole):
    return bool(HOLE_ID.fullmatch(hole.get("id", "")))


def positive(face):
    return face if face.normal_at().Z > 0 else -face


def overlap(a, b):
    return a.min.X < b.max.X and a.max.X > b.min.X and a.min.Y < b.max.Y and a.max.Y > b.min.Y


def area_matches(first, second):
    return math.isclose(first, second, rel_tol=1e-7, abs_tol=1e-7)


def planar_material(stock, face):
    u, v = bd.Vector(*face["uAxis"]), bd.Vector(*face["vAxis"])
    normal, origin = bd.Vector(*face["normal"]), bd.Vector(*face["origin"])
    plane = bd.Plane(origin=origin, x_dir=u, z_dir=u.cross(v))
    patches = [
        positive(plane.to_local_coords(surface)) for surface in stock.faces()
        if surface.geom_type == bd.GeomType.PLANE and surface.normal_at().dot(normal) > .999
        and abs((surface.center() - origin).dot(normal)) < .001
    ]
    if not patches:
        raise ValueError(f"板面 {face['name']} 缺少可计算的实体平面。")
    return plane, [(surface, surface.bounding_box()) for surface in patches]


def intersections(material, profile, bounds):
    pieces = []
    for surface, box in material:
        if overlap(box, bounds):
            result = surface.intersect(profile)
            if result:
                pieces.extend(result.faces())
    return pieces


def plan_cuts(stock, holes, faces, parameters):
    from cut_shapes import cut_face
    from parameters import resolved_u, resolved_v
    from structural_keepouts import validate_profile

    material, previous = {}, {}
    for hole in sorted(holes, key=project_hole):
        face = faces[hole["face"]]
        key = face["id"]
        if key not in material:
            material[key] = planar_material(stock, face)
            previous[key] = []
        plane, surfaces = material[key]
        center = (resolved_u(hole, face), resolved_v(hole, face))
        try:
            profile = cut_face(hole)
            if not profile.is_valid or not profile.area > 0:
                raise ValueError("无效轮廓")
            profile = profile.translate((*center, 0))
            bounds = profile.bounding_box()
            if not project_hole(hole):
                validate_profile(hole, profile, face, parameters)
            base = intersections(surfaces, profile, bounds)
            base_area = sum(piece.area for piece in base)
            cutters = [prior for prior, box in previous[key] if overlap(box, bounds)]
            pieces = [face for piece in base
                      for face in (piece.cut(*cutters).faces() if cutters else [piece])]
            pieces = [positive(piece) for piece in pieces if piece.area > 0]
            area = sum(piece.area for piece in pieces)
        except (ValueError, RuntimeError, ArithmeticError) as error:
            if not project_hole(hole):
                raise
            raise ValueError(f"孔 {hole['id']} 的轮廓无法生成有效几何。") from error
        if not base_area:
            status = "outside"
        elif not area or not area_matches(area, base_area):
            status = "merged"
        elif not area_matches(base_area, profile.area):
            status = "edge"
        else:
            status = "through"
        if hole["id"] in parameters.get("lockHoleIds", ()) and status != "through":
            raise ValueError(f"锁孔 {hole['id']} 未完整贯穿，请核对板边及重叠孔位。")
        if hole["id"] in parameters.get("fixingHoleIds", ()) and status != "through":
            raise ValueError(f"安装孔 {hole['id']} 未完整贯穿，请核对板边及重叠孔位。")
        previous[key].extend((piece, piece.bounding_box()) for piece in pieces)
        yield Cut(hole, face, center, plane, pieces, area, status)


def by_part(parameters):
    from parameters import face_specs

    faces = {face["id"]: face for face in face_specs(parameters)}
    holes = {}
    for hole in parameters["holes"]:
        holes.setdefault(faces[hole["face"]]["part"], []).append(hole)
    return holes, faces


def cut_solids(part, cuts):
    old = part["shape"]
    tools, records = [], []
    for cut in cuts:
        normal = bd.Vector(*cut.face["normal"])
        thickness = cut.face["thickness"]
        for piece in cut.pieces:
            profile = cut.plane.from_local_coords(piece)
            tools.append(bd.Solid.extrude(profile, -normal * thickness))
        records.append({**cut.hole, "cutArea": cut.area, "cutStatus": cut.status,
                        "removedVolume": cut.area * thickness})
    new = old.cut(*tools) if tools else old
    if not new or not new.solids():
        raise ValueError(f"板件 {part['name']} 被孔组完全切除。")
    if len(new.solids()) != 1 or not new.is_valid:
        raise ValueError(f"板件 {part['name']} 被孔组切断或无法形成有效实体。")
    expected = sum(row["removedVolume"] for row in records)
    if not math.isclose(old.volume - new.volume, expected, rel_tol=1e-6, abs_tol=.01):
        raise ValueError(f"板件 {part['name']} 的实体切除量与板面交集不符。")
    new.label, new.color = old.label, old.color
    part["shape"], part["holes"] = new, records


def features(module):
    original = module.apply_holes

    def apply_holes(parts, parameters, normalize=True):
        from parameters import validate, world_point

        if not any(map(project_hole, parameters.get("holes", ()))):
            return original(parts, parameters, normalize)
        if normalize:
            validate(parameters)
        groups, faces = by_part(parameters)
        native = []
        for part in parts:
            holes = groups.get(part["id"], [])
            if not any(map(project_hole, holes)):
                native.extend(holes)
                continue
            cuts = plan_cuts(part["shape"], holes, faces, parameters)
            cut_solids(part, cuts)
            for cut in part["holes"]:
                cut["worldCenter"] = world_point(cut, parameters)
        if native:
            original(parts, {**parameters, "holes": native, "holeArrays": []}, False)

    module.apply_holes = apply_holes


def flat_pieces(cut, develop, parameters):
    u, v = cut.center
    hole = {**cut.hole, "anchor": "left", "anchorV": "bottom", "u": u, "v": v}
    x, y = develop(hole, parameters)
    if not cut.pieces:
        return x, y, []
    ax, ay = develop({**hole, "u": u + 1}, parameters)
    bx, by = develop({**hole, "v": v + 1}, parameters)
    a, b = bd.Vector(ax - x, ay - y, 0), bd.Vector(bx - x, by - y, 0)
    plane = bd.Plane(origin=(x, y, 0), x_dir=a, z_dir=a.cross(b))
    return x, y, [positive(plane.from_local_coords(piece.translate((-u, -v, 0)))) for piece in cut.pieces]


def flats(module):
    structure.flats(module)
    original = module.prepared_flat

    @lru_cache(maxsize=24)
    def prepare(part, config):
        from geometry import build_parts

        parameters = json.loads(config)
        groups, faces = by_part(parameters)
        holes = groups.get(part, [])
        if not any(map(project_hole, holes)):
            return original(part, parameters)
        stock = build_parts({**parameters, "holes": [], "holeArrays": [], "accessories": []}, only={part})[0]
        item = module.base_flat(part, parameters)
        face = item["face"]
        tools, cuts = [], []
        for cut in plan_cuts(stock["shape"], holes, faces, parameters):
            x, y, profiles = flat_pieces(cut, module.develop, parameters)
            tools.extend(profiles)
            cuts.append({**cut.hole, "flatX": x, "flatY": y, "resolvedU": cut.center[0],
                         "area": cut.area, "cutArea": cut.area, "cutStatus": cut.status})
        result = face.cut(*tools) if tools else face
        if not result or len(result.faces()) != 1 or not result.is_valid:
            raise ValueError(f"板件 {stock['name']} 的开孔结果无法形成单件展开轮廓。")
        final = positive(result.faces()[0])
        if not math.isclose(face.area - final.area, sum(cut["cutArea"] for cut in cuts),
                            rel_tol=1e-6, abs_tol=.0001):
            raise ValueError(f"板件 {stock['name']} 的展开切除量与板面交集不符。")
        return {**item, "face": final, "holes": cuts}

    module.prepared_flat = lambda part, parameters: prepare(part, json.dumps(parameters, sort_keys=True))


def cut_shapes(module):
    native = module.validate

    def validate(hole):
        if not project_hole(hole):
            return native(hole)
        keys = ("diameter",) if hole["type"] == "circle" else ("width", "height")
        if not all(finite(hole.get(key)) and hole[key] > 0 for key in keys):
            raise ValueError(f"孔 {hole['id']} 的尺寸或轮廓无效。")
        if hole["type"] == "profile":
            vertices = hole.get("contour")
            if (not isinstance(vertices, list) or not 3 <= len(vertices) <= 128
                    or any(len(point) != 3 or not all(map(finite, point)) or abs(point[2]) > 1 for point in vertices)):
                raise ValueError(f"孔 {hole['id']} 的尺寸或轮廓无效。")

    module.validate = validate


def keepouts(module):
    hinges.keepouts(module)
    structure.keepouts(module)
    original = module.preview_hole_issues
    module.preview_hole_issues = lambda p: original({**p, "holes": [h for h in p["holes"] if not project_hole(h)]})


def hole_schedule(module):
    original = module.write

    def write(parameters, job, reuse=None):
        from flats import prepared_flat

        pages = original(parameters, job, reuse)
        groups, _ = by_part(parameters)
        stats = {hole["id"]: hole for part, holes in groups.items() if any(map(project_hole, holes))
                 for hole in prepared_flat(part, parameters)["holes"]}
        path = job / "hole-coordinates.csv"
        with path.open(encoding="utf-8-sig", newline="") as stream:
            header, *rows = csv.reader(stream)
        with path.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow([*header, "切除状态", "实际切除面积/mm²"])
            for row in rows:
                result = stats.get(row[0])
                writer.writerow([*row, RESULT_LABELS[result["cutStatus"]], result["cutArea"]] if result else [*row, "", ""])
        return pages

    module.write = write


def hole_delta(module):
    module.plan = lambda *_: None


def sheet_usage(mesh_path, destination):
    from flats import prepared_flat
    from sheet_usage import build_usage

    mesh = json.loads(mesh_path.read_text(encoding="utf-8"))
    result = build_usage(mesh, destination)
    parameters = mesh["parameters"]
    groups, _ = by_part(parameters)
    for row in result["rows"]:
        if any(map(project_hole, groups.get(row["key"], ()))):
            flat = prepared_flat(row["key"], parameters)
            row["cutArea"] = sum(hole["cutArea"] for hole in flat["holes"] if project_hole(hole))
            row["netArea"] = flat["face"].area / 1e6
    (destination / "usage.json").write_text(json.dumps(result, ensure_ascii=False, allow_nan=False), encoding="utf-8")


def reference_models(module):
    # The factory single has a built-in square, the dual a fixed three-cut pattern.
    # Only new, managed requests start from unpierced blanks. Archive replay stays native.
    hinges.models(module)
    structure.models(module)
    native = module.lock_profiles
    module.lock_profiles = lambda p: [] if p.get("lockMachining") == 1 else native(p)


def reference_drawing(module):
    dimensions = module.add_dimensions

    def add(doc, part, p, *args, **kwargs):
        # Both leaves use the same sheet dimensions. The right template additionally
        # labels a fixed 35 mm lock that no longer exists. Use actual hole annotations.
        if part == "door_right" and p.get("lockMachining") == 1:
            part = "door"
        return dimensions(doc, part, p, *args, **kwargs)

    module.add_dimensions = add


def formed_drawing(module):
    structure.drawing(module)
    from copy import deepcopy
    compose, document = module.compose, module.document

    def clean(stem):
        original = document(stem)
        if stem != module.TEMPLATES["door"]:
            return original
        doc = deepcopy(original)
        space = doc.modelspace()
        # Remove the old 52.5 offset and centrelines from a private copy only.
        for item in list(space):
            if item.dxf.handle in module.LOCK_CROSSES or item.dxf.handle == "661":
                space.delete_entity(item)
        return doc

    def draw(part, p, *args, **kwargs):
        if part != "door" or p.get("lockMachining") != 1:
            return compose(part, p, *args, **kwargs)
        module.document = clean
        try:
            return compose(part, p, *args, **kwargs)
        finally:
            module.document = document

    module.compose = draw


def modular(module):
    hinges.modular(module)
    structure.modular(module)


ADAPTERS = {
    "geometry": hinges.geometry,
    "drawings": structure.sheet_title, "modular": modular, "formed_template": structure.formed_template,
    "assembly_template": structure.assembly_template, "source_design": structure.drawing,
    "reference_models": reference_models, "reference_drawing": reference_drawing, "formed_drawing": formed_drawing,
    "cut_shapes": cut_shapes, "features": features, "flats": flats, "structural_keepouts": keepouts,
    "hole_schedule": hole_schedule, "hole_delta": hole_delta,
}
