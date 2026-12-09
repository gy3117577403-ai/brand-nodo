"""Validate explicit openings and verify that CAD cut them in the specified plates."""

import math
import re

from workspace_common import need


FACES = ("door", "door_right", "top", "bottom", "back", "left", "right", "mount")
SIZES = {"circle": ("diameter",), "rectangle": ("width", "height"),
         "slot": ("width", "height"), "profile": ("width", "height")}
HOLE_ID = re.compile(r"H[1-9][0-9]{0,3}")
SOURCE_ID = re.compile(r"[0-9a-f]{32}")


def measure(value, low, high):
    return type(value) in (int, float) and low <= value <= high


def profile_contour(row, ident):
    vertices = row.get("contour")
    need(isinstance(vertices, list) and 3 <= len(vertices) <= 128,
         f"{ident} 的异形轮廓须包含 3 至 128 个节点。")
    need(all(isinstance(vertex, list) and len(vertex) == 3
             and all(measure(value, -125.001, 125.001) for value in vertex[:2])
             and measure(vertex[2], -1, 1) for vertex in vertices),
         f"{ident} 的异形轮廓节点或圆弧无效。")
    need(len({tuple(vertex[:2]) for vertex in vertices}) == len(vertices), f"{ident} 的轮廓有重复节点。")
    # Arc extrema, not just endpoints, determine the manufacturing envelope.
    points = [vertex[:2] for vertex in vertices]
    for index, (x, y, bulge) in enumerate(vertices):
        end_x, end_y, _ = vertices[(index + 1) % len(vertices)]
        dx, dy = end_x - x, end_y - y
        chord = math.hypot(dx, dy)
        need(chord >= 1e-6, f"{ident} 的轮廓有零长度边。")
        if abs(bulge) < 1e-12:
            continue
        offset = (1 - bulge * bulge) / (4 * bulge)
        cx, cy = (x + end_x) / 2 - dy * offset, (y + end_y) / 2 + dx * offset
        radius = chord * (1 + bulge * bulge) / (4 * abs(bulge))
        start, sweep = math.atan2(y - cy, x - cx), 4 * math.atan(bulge)
        for angle in (0, math.pi / 2, math.pi, 3 * math.pi / 2):
            advance = (angle - start if sweep > 0 else start - angle) % math.tau
            if advance <= abs(sweep) + 1e-10:
                points.append([cx + radius * math.cos(angle), cy + radius * math.sin(angle)])
    for samples, size in zip(zip(*points), (row["width"], row["height"])):
        low, high = min(samples), max(samples)
        need(abs(low + high) <= .001 and abs(high - low - size) <= .001,
             f"{ident} 的异形轮廓与外形尺寸或基准点不符。")
    return vertices


def normalize(raw, *, keep_source=False):
    need(isinstance(raw, list) and len(raw) <= 300, "单柜最多可保存 300 个加工孔位。")
    holes = []
    seen = set()
    for row in raw:
        need(isinstance(row, dict), "孔位格式无效。")
        ident, face, kind = row.get("id"), row.get("face"), row.get("type")
        need(isinstance(ident, str) and HOLE_ID.fullmatch(ident) and ident not in seen,
             "孔位编号无效或重复。")
        seen.add(ident)
        need(face in FACES and kind in tuple(SIZES), f"{ident} 的板面或孔型无效。")
        need(all(measure(row.get(axis), 0, 10000) for axis in ("u", "v")),
             f"{ident} 的孔中心坐标须为有效毫米数。")
        maximum = 200 if kind == "circle" else 250
        need(all(measure(row.get(key), 2, maximum) for key in SIZES[kind]),
             f"{ident} 的孔尺寸须在 2 至 {maximum} mm 之间。")
        need(kind != "slot" or abs(row["width"] - row["height"]) >= 1e-6,
             f"{ident} 的长圆孔宽高相同时请使用圆孔。")
        # The legacy engine owns accessory and template openings.
        holes.append({"id": ident, "face": face, "type": kind, "u": row["u"], "v": row["v"],
                      "anchor": "left", "anchorV": "bottom", **{key: row[key] for key in SIZES[kind]}})
        if kind == "profile":
            holes[-1]["contour"] = profile_contour(row, ident)
        if keep_source and "sourceId" in row:
            source = row["sourceId"]
            need(isinstance(source, str) and SOURCE_ID.fullmatch(source), "孔组原图编号无效。")
            holes[-1]["sourceId"] = source
    return holes


def with_sources(payload):
    sources = payload.get("holeSources", {})
    return [{**hole, "sourceId": sources[hole["id"]]} if hole["id"] in sources else hole
            for hole in payload.get("parameters", {}).get("holes", [])]


def validate_faces(mesh, holes, check_dimensions):
    faces = {face["id"]: face for face in mesh.get("faces", [])}
    for hole in holes:
        ident = hole["id"]
        face = faces.get(hole["face"])
        need(face, f"{ident} 对应的加工板面不可用。")
        if check_dimensions:
            width, height = ((hole["diameter"],) * 2 if hole["type"] == "circle"
                             else (hole["width"], hole["height"]))
            margin = face["margin"]
            need(margin + width / 2 <= hole["u"] <= face["width"] - margin - width / 2
                 and margin + height / 2 <= hole["v"] <= face["height"] - margin - height / 2,
                 f"{ident} 超出板面加工范围，请核对坐标和边距。")


def linked_holes(mesh):
    records = [*mesh.get("parameters", {}).get("holes", ()),
               *(hole for part in mesh["parts"] for hole in part.get("holes", ()))]
    return {hole["id"] for hole in records if hole.get("ownerAccessory") or hole.get("accessoryUsers")}


def verify_cut_mesh(mesh, holes):
    requested = {hole["id"] for hole in holes}
    for part in mesh["parts"]:
        for cut in part.get("holes", ()):
            ident = cut.get("id", "")
            if isinstance(ident, str) and HOLE_ID.fullmatch(ident) and not cut.get("ownerAccessory") and ident not in requested:
                raise ValueError("开孔产物仍含本次已删孔位")
    faces = {face["id"]: face for face in mesh.get("faces", [])}
    parts = {part.get("id"): part for part in mesh["parts"]}
    for hole in holes:
        face = faces.get(hole["face"])
        part = parts.get(face["part"], {}) if face else {}
        actual = next((cut for cut in part.get("holes", ()) if cut.get("id") == hole["id"]), {})
        if not (part.get("valid") and part.get("solids") == 1
                and all(actual.get(key) == value for key, value in hole.items())
                and measure(actual.get("removedVolume"), 1e-9, 1e9)):
            raise ValueError("开孔产物缺少指定板面的实体切孔")
        center = actual.get("worldCenter")
        expected = [origin + hole["u"] * u + hole["v"] * v
                    for origin, u, v in zip(face["origin"], face["uAxis"], face["vAxis"])]
        if not (isinstance(center, list) and len(center) == 3 and all(
                measure(value, -30000, 30000) and math.isclose(value, target, abs_tol=1e-5)
                for value, target in zip(center, expected))):
            raise ValueError("开孔产物的实体坐标与板面基准不符")


def failure_message(status):
    issues = status.get("issues")
    for issue in issues if isinstance(issues, list) else []:
        if isinstance(issue, str) and re.fullmatch(r"孔 H[1-9][0-9]{0,3} · 安装孔[^\r\n]{1,80}（预留区冲突）", issue):
            return issue
    return "CAD 未完成实体开孔，请核对孔位与板件边界、结构预留区或其他孔的关系。"
