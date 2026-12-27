"""AE production measurements from one archived revision, without a CAD runtime."""

from collections import Counter, defaultdict
from io import BytesIO
import math
import re


_NAMES = {"wrap": "围板", "top": "顶板", "bottom": "底板", "door": "门板",
          "door_right": "右门板", "mount": "安装板", "brace": "加强件"}
_TEMPLATES = {"single": "AE-SINGLE-02", "double": "AE-DOUBLE-02"}


class _Review(ValueError):
    pass


def _plates(mesh):
    groups = defaultdict(list)
    for part in mesh.get("parts") or ():
        identity = part.get("id") if isinstance(part, dict) else None
        if not isinstance(identity, str):
            continue
        key = "brace" if identity.startswith("brace_") else identity
        if key in _NAMES:
            groups[key].append(part)
    return groups


def _entities(data):
    """Only the engine's ASCII model-space CUT files, never a paper drawing."""
    stream = BytesIO(data)
    tags = ((int(k), v.strip()) for k, v in zip(stream, stream, strict=True))
    section = None
    seen = set()
    units = None
    entity = {}
    for code, value in tags:
        if code == 0 and entity:
            yield entity
            entity = {}
        if code == 0 and value == b"SECTION":
            tag, name = next(tags, (None, None))
            if section or tag != 2 or not name or name in seen:
                raise ValueError
            seen.add(name)
            section = name
        elif code == 0 and value == b"ENDSEC":
            if not section:
                raise ValueError
            section = None
        elif code == 0 and value == b"EOF":
            if section or next(tags, None) or b"ENTITIES" not in seen:
                raise ValueError
            if units != (70, b"4"):
                raise _Review("切割图毫米单位待核")
            return
        elif section == b"HEADER" and (code, value) == (9, b"$INSUNITS"):
            if units is not None:
                raise ValueError
            units = next(tags, None)
        elif section == b"ENTITIES":
            if code == 0 and value not in (b"LINE", b"ARC", b"CIRCLE"):
                raise _Review("切割图含未支持的实体，尺寸待核")
            if code != 100:  # repeated DXF subclass markers
                if code in entity:
                    raise ValueError
                entity[code] = value
    raise ValueError  # missing EOF


def _points(entity):
    """Endpoints first, then the cardinal extrema on the actual CCW arc."""
    if entity.get(8) != b"CUT" or entity.get(410, b"Model") != b"Model":
        raise _Review("切割图图层或布局待核")
    if any(float(entity.get(k, 0)) != 0 for k in (30, 31, 39, 67, 210, 220)) or float(entity.get(230, 1)) != 1:
        raise _Review("切割图平面或方向待核")
    x, y = float(entity[10]), float(entity[20])
    if entity[0] == b"LINE":
        return [(x, y), (float(entity[11]), float(entity[21]))]
    radius = float(entity[40])
    if not radius > 0:
        raise ValueError
    if entity[0] == b"CIRCLE":
        return [(x - radius, y - radius), (x + radius, y + radius)]
    start, end = float(entity[50]), float(entity[51])
    sweep = (end - start) % 360
    if not sweep:
        raise ValueError
    angles = [start, end] + [a for a in (0, 90, 180, 270) if (a - start) % 360 < sweep]
    return [(x + radius * math.cos(math.radians(a)), y + radius * math.sin(math.radians(a)))
            for a in angles]


def _bounds(points):
    x, y = zip(*points)
    return min(x), min(y), max(x), max(y)


def _extent(data):
    # A cut must have one closed outer profile. Inner cutouts must not
    # enlarge the blank, even if a damaged file has a stray circle or loop.
    edges = defaultdict(list)
    holes = []
    lines = set()
    for entity in _entities(data):
        points = _points(entity)
        if not all(math.isfinite(c) for point in points for c in point):
            raise ValueError
        if entity[0] == b"CIRCLE":
            holes.append(_bounds(points))
            continue
        a, b = (tuple(round(c, 5) for c in point) for point in points[:2])
        if a == b:
            raise ValueError
        if entity[0] == b"LINE":
            edge = (min(a, b), max(a, b))
            if edge in lines:
                raise ValueError
            lines.add(edge)
        edges[a].append((b, points))
        edges[b].append((a, points))
    if not edges or any(len(neighbors) != 2 for neighbors in edges.values()):
        raise _Review("切割外轮廓未闭合或有分叉，尺寸待核")
    loops = []
    for vertex in list(edges):
        if vertex not in edges:
            continue
        stack, points = [vertex], []
        while stack:
            for neighbor, segment in edges.pop(stack.pop(), ()):
                stack.append(neighbor)
                points.extend(segment)
        loops.append(_bounds(points))
    # Only the loop with the leftmost point can enclose all other profiles.
    loops.sort()
    left, low, right, high = loops[0]
    if any(not (left < a < c < right and low < b < d < high) for a, b, c, d in loops[1:] + holes):
        raise _Review("切割图含多个外轮廓或越界开孔，尺寸待核")
    size = (round(right - left, 2), round(high - low, 2))
    if not all(math.isfinite(v) and v > 0 for v in size):
        raise ValueError
    return size


def cut_sizes(manifest, files, mesh):
    """Measure each present plate by its unique archived flat, in mm."""
    config = (mesh.get("parameters") or {}).get("configuration") or {}
    kind = config.get("kind")
    keys = Counter(row.get("key") for row in manifest)
    result = {}
    for key, parts in _plates(mesh).items():
        name = "左门板" if key == "door" and kind == "double" else _NAMES[key]
        flats = [r for r in manifest if r.get("category") == "flat" and r.get("name") == name + "展开图"]
        try:
            if kind not in _TEMPLATES or config.get("templateId") != _TEMPLATES[kind]:
                raise _Review("板件展开模板及长宽方向待核")
            if len(flats) != 1 or (key == "door_right" and kind != "double"):
                raise _Review("缺少唯一对应的展开图，尺寸待核")
            flat = flats[0]
            doc = flat["key"]
            code = parts[0]["code"]
            if (not code or (flat.get("code") and flat["code"] != code) or flat.get("part", key) != key
                    or len({p["id"] for p in parts}) != len(parts)
                    or any((p["code"], p["thickness"]) != (code, parts[0]["thickness"]) for p in parts)):
                raise _Review("板件与展开图对应关系待核")
            if not re.fullmatch(r"d[1-9][0-9]*", doc) or keys[doc] != 1 or not files.get(doc + ".dxf"):
                raise _Review("缺少唯一对应的切割文件，尺寸待核")
            x, y = _extent(files[doc + ".dxf"])
            # Preserve the single-door cutting form's depth/height-first
            # convention, also used by the A3 single-part titles in ae_sheet._title.
            # Dual leaves have separate cutting files and use their own
            # X/Y title order, as bound by CAD drawing_blank.prepare.
            swap = kind == "single" and key in ("top", "bottom", "door", "mount")
            length, width = (y, x) if swap else (x, y)
            item = {"length": length, "width": width}
            titles = [r for r in manifest if r.get("category") == "formed" and r.get("code") == code]
            check_title = swap and key in ("top", "bottom", "mount")
            if (kind == "double" or check_title) and len(titles) != 1:
                item["review"] = "未匹配唯一零件图，排料方向待核"
            elif check_title and titles[0].get("name") != name + "零件图":
                item["review"] = "长宽按下料表列序，与零件图轴向相反，排料方向待核"
            result[key] = item
        except _Review as exc:
            result[key] = {"length": None, "width": None, "review": str(exc)}
        except (KeyError, ValueError, TypeError, OverflowError):
            result[key] = {"length": None, "width": None, "review": "切割图数据异常，尺寸待核"}
    return result


def _mesh_area(part):
    """Approximate whole surface of a single closed solid, in mm²."""
    vertices = part["vertices"]
    if part["valid"] is not True or part["solids"] != 1 or not vertices or not part["triangles"]:
        raise ValueError
    # CAD tessellation duplicates the same vertex at shared face boundaries.
    nodes, welded = {}, []
    for point in vertices:
        if len(point) != 3 or any(type(c) not in (int, float) or not math.isfinite(c) for c in point):
            raise ValueError
        position = tuple(round(c, 5) for c in point)
        welded.append(nodes.setdefault(position, len(nodes)))
    edges = Counter()
    area = signed_volume6 = 0.0
    for triangle in part["triangles"]:
        if len(triangle) != 3 or any(type(i) is not int or not 0 <= i < len(vertices) for i in triangle):
            raise ValueError
        a, b, c = (welded[i] for i in triangle)
        edges.update(((a, b), (b, c), (c, a)))
        p, q, r = (vertices[i] for i in triangle)
        ux, uy, uz = (end - start for start, end in zip(p, q))
        vx, vy, vz = (end - start for start, end in zip(p, r))
        cross = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
        twice_area = math.hypot(*cross)
        if not twice_area > 0:
            raise ValueError
        area += twice_area / 2
        signed_volume6 += sum((x - base) * n for x, base, n in zip(p, vertices[0], cross))
    if not math.isfinite(signed_volume6) or signed_volume6 == 0:
        raise ValueError
    if any(a == b or count != 1 or edges[b, a] != 1 for (a, b), count in edges.items()):
        raise ValueError
    return area


def mesh_areas(mesh):
    """Reference only. Per-cabinet totals in m², never a coating selection."""
    rows = []
    for key, parts in _plates(mesh).items():
        try:
            if len({part["id"] for part in parts}) != len(parts):
                continue
            area = math.fsum(_mesh_area(part) for part in parts) / 1e6
            if math.isfinite(area) and area > 0:
                rows.append({"key": key, "area": area})
        except (KeyError, ValueError, TypeError, OverflowError):
            continue  # An incomplete instance makes the entire group unsafe.
    return rows
