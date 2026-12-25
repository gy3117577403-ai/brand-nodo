"""Validate explicit openings and verify that CAD cut them in the specified plates."""

import math
import re

from workspace_common import need


FACES = ("door", "door_right", "top", "bottom", "back", "left", "right", "mount", "inner")
SIZES = {"circle": ("diameter",), "rectangle": ("width", "height"),
         "slot": ("width", "height"), "profile": ("width", "height")}
HOLE_ID = re.compile(r"H[1-9][0-9]{0,3}")
SOURCE_ID = re.compile(r"[0-9a-f]{32}")
MATERIAL_INTERSECTION = "material-intersection"
RESULT_LABELS = {"through": "完整贯穿", "edge": "板边缺口", "merged": "相交合并", "outside": "无可切材料"}
BOARD_MODELS = {"AE-101": ("left", "right"), "AE-202": ("",)}


def measure(value, low, high):
    return type(value) in (int, float) and low <= value <= high


def finite(value):
    try:
        return type(value) in (int, float) and math.isfinite(value)
    except OverflowError:
        return False


def normalize_datum(value):
    need(isinstance(value, dict), "请先确认图纸和板面的基准。")
    for key in ("from", "to"):
        point = value.get(key)
        need(isinstance(point, dict) and set(point) == {"x", "y"} and all(map(finite, point.values())),
             "基准坐标无效。")
    scale, turn = value.get("scale"), value.get("turn")
    need(finite(scale) and scale > 0 and type(turn) is int and turn in (0, 90, 180, 270)
         and type(value.get("flip")) is bool, "基准比例或方向无效。")
    corners = ("左下", "右下", "左上", "右上", None)
    need(value.get("sourceCorner") in corners and value.get("targetCorner") in corners, "基准角点无效。")
    return {key: value.get(key) for key in ("from", "to", "scale", "turn", "flip", "sourceCorner", "targetCorner")}


def check_source_placement(candidate, hole, scale, *, reverse_u):
    datum = hole.get("sourceDatum")
    if datum is None:
        return
    need(datum["reverseU"] == reverse_u and datum["scale"] == scale, "孔位的基准比例或板面方向已变化，请重新核对。")
    x = (candidate["x"] - datum["from"]["x"]) * scale * (-1 if datum["flip"] else 1)
    y = (candidate["y"] - datum["from"]["y"]) * scale
    u, v = ((x, y), (-y, x), (-x, -y), (y, -x))[datum["turn"] // 90]
    expected = (datum["to"]["x"] + u * (-1 if reverse_u else 1), datum["to"]["y"] + v)
    need(all(math.isclose(hole[axis], point, rel_tol=0, abs_tol=1e-6) for axis, point in zip(("u", "v"), expected)),
         "孔位与选定基准不符，请重新核对。")


def uses_material_intersection(parameters):
    return parameters.get("openingGeometry") == MATERIAL_INTERSECTION


def manual_board(face, model, hinge):
    return {"model": model, "doorHinge": hinge, "width": face["width"], "height": face["height"],
            "reverseU": hinge == "right" and (face.get("uAxis") or [0])[0] < 0}


def manual_datum(value, hole, board):
    need(isinstance(value, dict) and set(value) == {"reference", "horizontal", "vertical"}
         and all(finite(value[key]) for key in ("horizontal", "vertical")), "基点定位数值无效。")
    reference = value["reference"]
    need(isinstance(reference, dict) and reference.get("kind") in ("corner", "point"), "请选择有效的手动基点。")
    if reference["kind"] == "corner":
        need(set(reference) == {"kind", "corner"} and reference["corner"] in ("左下", "右下", "左上", "右上"),
             "板框基点无效。")
        right, top = reference["corner"].startswith("右"), reference["corner"].endswith("上")
        origin_u = 0 if right == board["reverseU"] else board["width"]
        origin_v = board["height"] if top else 0
        sign_u, sign_v = (1 if right == board["reverseU"] else -1), (-1 if top else 1)
    else:
        need(set(reference) == {"kind", "u", "v"} and all(finite(reference[axis]) for axis in ("u", "v")),
             "自选基点坐标无效。")
        origin_u, origin_v = reference["u"], reference["v"]
        sign_u, sign_v = 1, 1
    expected = (origin_u + sign_u * value["horizontal"], origin_v + sign_v * value["vertical"])
    need(all(finite(point) and math.isclose(hole[axis], point, rel_tol=0, abs_tol=1e-6)
             for axis, point in zip(("u", "v"), expected)), "孔心与手动基点及距离不符。")
    return value


def manual_placement(value, hole):
    need(isinstance(value, dict), "手动孔位的定位记录无效。")
    board = value.get("board")
    need(isinstance(board, dict) and set(board) == {"model", "doorHinge", "width", "height", "reverseU"}
         and isinstance(board["model"], str) and board["doorHinge"] in BOARD_MODELS.get(board["model"], ())
         and all(finite(board[key]) and board[key] > 0 for key in ("width", "height"))
         and type(board["reverseU"]) is bool, "手动孔位的板面基准无效。")
    result = {"board": board}
    if "copiedFrom" in value:
        copied = value["copiedFrom"]
        need(isinstance(copied, str) and HOLE_ID.fullmatch(copied) and copied != hole["id"], "复制孔位编号无效。")
        result["copiedFrom"] = copied
    if "datum" in value:
        need("edges" not in value, "请选择基点定位或板边定位。")
        result["datum"] = manual_datum(value["datum"], hole, board)
    if "edges" in value:
        edges = value["edges"]
        need(isinstance(edges, dict) and set(edges) == {"horizontal", "vertical"}, "板边定位资料不完整。")
        for key, axis, span, sides in (("horizontal", "u", "width", ("left", "right")),
                                      ("vertical", "v", "height", ("bottom", "top"))):
            edge = edges[key]
            need(isinstance(edge, dict) and set(edge) == {"from", "to", "distance"}
                 and edge["from"] in sides and edge["to"] in ("center", "edge") and finite(edge["distance"]),
                 "板边定位数值无效。")
            size = hole["diameter"] if hole["type"] == "circle" else hole[span]
            distance = edge["distance"] + (size / 2 if edge["to"] == "edge" else 0)
            from_far_edge = (edge["from"] == sides[1]) != (axis == "u" and board["reverseU"])
            position = board[span] - distance if from_far_edge else distance
            need(math.isclose(position, hole[axis], rel_tol=0, abs_tol=1e-6), "孔心与板边定位数值不符。")
        result["edges"] = edges
    return result


def profile_contour(row, ident):
    vertices = row.get("contour")
    need(isinstance(vertices, list) and 3 <= len(vertices) <= 128,
         f"{ident} 的异形轮廓须包含 3 至 128 个节点。")
    need(all(isinstance(vertex, list) and len(vertex) == 3
             and all(finite(value) for value in vertex[:2])
             and measure(vertex[2], -1, 1) for vertex in vertices),
         f"{ident} 的异形轮廓节点或圆弧无效。")
    need(len({tuple(vertex[:2]) for vertex in vertices}) == len(vertices), f"{ident} 的轮廓有重复节点。")
    # Arc extrema, not just endpoints, determine the manufacturing envelope.
    points = [vertex[:2] for vertex in vertices]
    for index, (x, y, bulge) in enumerate(vertices):
        end_x, end_y, _ = vertices[(index + 1) % len(vertices)]
        dx, dy = end_x - x, end_y - y
        chord = math.hypot(dx, dy)
        need(finite(chord) and chord > 0, f"{ident} 的轮廓边长无效。")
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


def same_cut(a, b, tol=1e-5):
    """Compare finished geometry; source and operation ID remain with the original."""
    if a["face"] != b["face"] or a["type"] != b["type"]:
        return False
    if math.hypot(a["u"]-b["u"], a["v"]-b["v"]) > tol or any(abs(a[k]-b[k]) > tol for k in SIZES[a["type"]]):
        return False
    if a["type"] != "profile":
        return True

    def edges(path):
        result = []
        for i,(x,y,arc) in enumerate(path):
            start = (x, y)
            end = tuple(path[(i+1)%len(path)][:2])
            result.append((start, end, arc) if start < end else (end, start, -arc))
        return sorted(result)
    return edges(a["contour"]) == edges(b["contour"])


def split_cuts(pattern, existing):
    """Return only genuinely new holes and the corresponding IDs of reused cuts."""
    fresh, reused = [], []
    for cut in pattern:
        match = next((h for h in existing if same_cut(cut,h) and h["id"] not in reused), None)
        if match:
            reused.append(match["id"])
        else:
            fresh.append(cut)
    return fresh, reused


def normalize(raw, *, keep_source=False, limit=300):
    need(isinstance(raw, list) and len(raw) <= limit, f"单柜最多可保存 {limit} 个加工孔位。")
    holes = []
    seen = set()
    for row in raw:
        need(isinstance(row, dict), "孔位格式无效。")
        ident, face, kind = row.get("id"), row.get("face"), row.get("type")
        need(isinstance(ident, str) and HOLE_ID.fullmatch(ident) and ident not in seen,
             "孔位编号无效或重复。")
        seen.add(ident)
        need(face in FACES and kind in tuple(SIZES), f"{ident} 的板面或孔型无效。")
        need(all(finite(row.get(axis)) for axis in ("u", "v")),
             f"{ident} 的孔中心坐标须为有效毫米数。")
        need(all(finite(row.get(key)) and row[key] > 0 for key in SIZES[kind]),
             f"{ident} 的孔尺寸须为有效正数。")
        if kind == "slot" and row["width"] == row["height"]:
            row = {**row, "diameter": row["width"]}
            kind = "circle"
        # The legacy engine owns accessory and template openings.
        holes.append({"id": ident, "face": face, "type": kind, "u": row["u"], "v": row["v"],
                      "anchor": "left", "anchorV": "bottom", **{key: row[key] for key in SIZES[kind]}})
        if face == "inner" and "innerTemplate" in row:
            token = row["innerTemplate"]
            need(token in ("lock","window0","window1","window2","window3")
                 and "sourceId" not in row and "manualPlacement" not in row, "内门快捷孔的来源无效。")
            holes[-1]["innerTemplate"] = token
        if kind == "profile":
            holes[-1]["contour"] = profile_contour(row, ident)
        if keep_source and "manualPlacement" in row:
            need("sourceId" not in row, "手动孔位与原图导入的来源不可同时填写。")
            holes[-1]["manualPlacement"] = manual_placement(row["manualPlacement"], holes[-1])
        if keep_source and "sourceId" in row:
            source = row["sourceId"]
            need(isinstance(source, str) and SOURCE_ID.fullmatch(source), "孔组原图编号无效。")
            holes[-1]["sourceId"] = source
            if "sourceContourId" in row:
                contour_id = row["sourceContourId"]
                need(type(contour_id) is int and contour_id >= 0, "孔组原图轮廓编号无效。")
                holes[-1]["sourceContourId"] = contour_id
            if "sourceDatum" in row:
                datum = normalize_datum(row["sourceDatum"])
                reverse_u = row["sourceDatum"].get("reverseU")
                need("sourceContourId" in row and type(reverse_u) is bool, "孔组原图基准缺少轮廓或板面方向。")
                holes[-1]["sourceDatum"] = {**datum, "reverseU": reverse_u}
    return holes


def with_sources(payload):
    sources = payload.get("holeSources", {})
    contours = payload.get("holeSourceContours", {})
    datums = payload.get("holeSourceDatums", {})
    manual = payload.get("manualHolePlacements", {})
    return [
        {**hole, **({"sourceId": sources[hole["id"]]} if hole["id"] in sources else {}),
         **({"sourceContourId": contours[hole["id"]]} if hole["id"] in contours else {}),
         **({"sourceDatum": datums[hole["id"]]} if hole["id"] in datums else {}),
         **({"manualPlacement": manual[hole["id"]]} if hole["id"] in manual else {})}
        for hole in [*payload.get("parameters", {}).get("holes", []), *payload.get("innerOpenings", ())]
        if hole["id"] not in payload["parameters"].get("lockHoleIds", ())
        and hole["id"] not in payload["parameters"].get("fixingHoleIds", ())
    ]


def validate_faces(mesh, holes):
    faces = {face["id"]: face for face in mesh.get("faces", [])}
    for hole in holes:
        ident = hole["id"]
        face = faces.get(hole["face"])
        need(face, f"{ident} 对应的加工板面不可用。")


def linked_holes(mesh):
    records = [*mesh.get("parameters", {}).get("holes", ()),
               *(hole for part in mesh["parts"] for hole in part.get("holes", ()))]
    return {hole["id"] for hole in records if hole.get("ownerAccessory") or hole.get("accessoryUsers")}


def verify_cut_mesh(mesh, holes, *, material_intersection=False):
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
                and all(actual.get(key) == value for key, value in hole.items())):
            raise ValueError("开孔产物缺少指定板面的实体切孔")
        volume = actual.get("removedVolume")
        if material_intersection:
            area, mode = actual.get("cutArea"), actual.get("cutStatus")
            if hole["id"] in mesh.get("parameters", {}).get("lockHoleIds", ()) and mode != "through":
                raise ValueError("锁孔未完整贯穿")
            if hole["id"] in mesh.get("parameters", {}).get("fixingHoleIds", ()) and mode != "through":
                raise ValueError("安装孔未完整贯穿")
            if (mode not in RESULT_LABELS or not finite(volume) or volume < 0 or not finite(area) or area < 0
                    or (mode in ("through", "edge") and area <= 0) or (mode == "outside" and area != 0)
                    or not finite(face.get("thickness"))
                    or not math.isclose(volume, area * face["thickness"], rel_tol=1e-6, abs_tol=1e-6)):
                raise ValueError("孔位实际切除面积或状态无效")
        elif not measure(volume, 1e-9, 1e9):
            raise ValueError("开孔产物缺少指定板面的实体切孔")
        center = actual.get("worldCenter")
        expected = [origin + hole["u"] * u + hole["v"] * v
                    for origin, u, v in zip(face["origin"], face["uAxis"], face["vAxis"])]
        if not (isinstance(center, list) and len(center) == 3 and all(
                finite(value) and math.isclose(value, target, abs_tol=1e-5)
                for value, target in zip(center, expected))):
            raise ValueError("开孔产物的实体坐标与板面基准不符")


def failure_message(status):
    error = status.get("error")
    if isinstance(error, str) and re.fullmatch(
        r"(?:实体开孔计算(?:超时|未能启动)|孔 H[1-9][0-9]{0,3} 的轮廓无法生成有效几何|"
        r"板面 [^\r\n]{1,24} 缺少可计算的实体平面|板件 [^\r\n]{1,24} "
        r"(?:被孔组完全切除|被孔组切断或无法形成有效实体|的实体切除量与板面交集不符|的展开切除量与板面交集不符|的开孔结果无法形成单件展开轮廓))。",
        error,
    ):
        return error
    issues = status.get("issues")
    for issue in issues if isinstance(issues, list) else []:
        if isinstance(issue, str) and re.fullmatch(r"孔 H[1-9][0-9]{0,3} · 安装孔[^\r\n]{1,80}（预留区冲突）", issue):
            return issue
    return "CAD 未完成实体开孔，请核对轮廓或检查计算进程。"
