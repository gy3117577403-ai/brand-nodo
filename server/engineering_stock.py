"""Edition-bound sheet stock for the AE drawing templates."""

import math

import price_library
from workspace_common import need, string


CATEGORIES = {"cold_rolled": "冷轧板", "galvanized": "镀锌板", "stainless": "不锈钢板"}
GRADES = {"SPCC": "cold_rolled", "SECC": "galvanized", "SGCC": "galvanized",
          "SUS304": "stainless", "SUS316": "stainless"}
GROUPS = {"body": "箱体", "door": "门板", "mount": "安装板"}
BOARDS = {
    "wrap": ("围板", "body", 1.5, .8, 2),
    "top": ("顶板", "body", 1.5, .8, 2),
    "bottom": ("底板", "body", 1.5, .8, 2),
    "door": ("门板", "door", 2, 1, 3),
    "mount": ("安装板", "mount", 2.5, 1, 4),
    "brace": ("门内加强件", "body", 1.5, .8, 2),
}
GROUP_BOARD = {"body": "wrap", "door": "door", "mount": "mount"}
DEFAULT_CATEGORIES = {"body": "cold_rolled", "door": "cold_rolled", "mount": "galvanized"}
STOCK_KEYS = set(GROUPS) | set(BOARDS)
DETAILS = ("grade", "condition", "finish", "note")


def thickness(value, key):
    name, _, _, low, high = BOARDS[GROUP_BOARD.get(key, key)]
    try:
        amount = float(value)
    except (ValueError, TypeError, OverflowError):
        amount = math.nan
    need(type(value) in (int, float, str) and low <= amount <= high,
         f"{name}板厚须在 {low:g} 至 {high:g} mm 之间。")
    return amount


def requested(db, company, raw, saved=None):
    if raw is None:
        return saved or {}
    need(isinstance(raw, dict) and set(raw) <= STOCK_KEYS, "板材配置包含未知板件。")
    result = {}
    for key, entry in raw.items():
        need(isinstance(entry, dict), "板材规格无效。")
        previous = (saved or {}).get(key)
        if previous and entry == previous:
            result[key] = previous
            continue
        if "id" in entry:
            item_id = entry.get("id")
            need(isinstance(item_id, str) and price_library.ITEM_KEY.fullmatch(item_id), "板材档案标识无效。")
            row = price_library.find(db, company, item_id)
            need(row["kind"] == "sheet" and row["revision"] == entry.get("revision"),
                 "板材档案已更新，请重新选择。", 409)
            meta = price_library.metadata_for(row)
            category = next((code for code, label in CATEGORIES.items() if label == meta["category"]), "")
            need(category, "此板材类别暂无对应的 AE 工程模板。")
            result[key] = {
                "id": item_id, "revision": row["revision"], "category": category,
                "grade": meta["code"], "condition": meta.get("supplyCondition", ""),
                "thickness": thickness(meta.get("thicknessMm"), key),
                "note": string(row["note"], 120),
            }
        else:
            category = entry.get("category")
            need(isinstance(category, str) and category in CATEGORIES, "请选择有效的板材类别。")
            result[key] = {
                "category": category, "thickness": thickness(entry.get("thickness"), key),
                **{name: string(entry.get(name), 120) for name in DETAILS if entry.get(name)},
            }
    return result


def material(entry):
    return {key: entry[key] for key in ("category", *DETAILS) if key in entry}


def proposal(sheets, source):
    """Project technical board edits without promoting a template to a sales choice."""
    sheets = dict(sheets)
    original = source["sheetStock"]
    body = sheets.setdefault("body", original["body"])
    result = {"sheetStock": sheets, "material": body.get("grade") or CATEGORIES[body["category"]],
              "thickness": format(body["thickness"], "g")}
    if source.get("mountMaterial"):
        result["mountMaterial"] = sheets.setdefault("mount", original["mount"])["category"]
        if (source.get("material") == "" and not body.get("id")
                and material(body) == material(original["body"])):
            # A gauge-only change does not select an enclosure grade.
            result["material"] = ""
            del sheets["body"]
    return result


def cad_parameters(stock):
    materials = {key: material(entry) for key, entry in stock.items() if key in GROUPS}
    gauges = {key: entry["thickness"] for key, entry in stock.items() if key in GROUPS}
    parts = {key: entry for key, entry in stock.items() if key not in GROUPS}
    if parts:
        materials["parts"] = {key: material(entry) for key, entry in parts.items()}
        gauges["parts"] = {key: entry["thickness"] for key, entry in parts.items()}
    return materials, gauges


def model_parameters(spec):
    materials, gauges = cad_parameters(spec["sheetStock"])
    if spec.get("mountMaterial") and spec.get("material") == "":
        # An explicit CAD material would also override the template finish.
        # Only the enclosure gauge was specified on this sales line.
        materials.pop("body", None)
    return materials, gauges


def rows(materials, gauges, stock, *, double):
    entries = []
    for key, (name, group, default_gauge, _, _) in BOARDS.items():
        part = materials.get("parts", {}).get(key)
        custom_gauge = gauges.get("parts", {}).get(key)
        group_material = materials.get(group)
        inherited = group_material or {"category": DEFAULT_CATEGORIES[group]}
        choice = part or inherited
        group_gauge = None if key == "brace" else gauges.get(group)
        value = custom_gauge if custom_gauge is not None else group_gauge
        origin = "独立板件" if part else ("跟随" + GROUPS[group]) if group_material else "原图模板"
        gauge_origin = "独立板件" if custom_gauge is not None else (
            "跟随" + GROUPS[group] if group_gauge is not None else "原图模板")
        entry = {
            "key": key, "name": name + ("（双门共用）" if key == "door" and double else ""),
            "category": choice["category"], "material": CATEGORIES[choice["category"]],
            "thickness": value if value is not None else default_gauge,
            "materialSource": origin, "thicknessSource": gauge_origin,
            "override": key in stock and key not in GROUPS,
            "group": group,
            **{name: choice.get(name, "") for name in DETAILS},
        }
        entries.append(entry)
    return entries


def verify_mesh(mesh, parameters):
    actual = mesh.get("parameters", {})
    keys = ("configuration", "materials", "thickness")
    if not isinstance(actual, dict) or any(actual.get(key) != parameters[key] for key in keys):
        raise ValueError("板材与工程配置不一致")
    double = parameters["configuration"]["kind"] == "double"
    boards = rows(parameters["materials"], parameters["thickness"], {}, double=double)
    expected = {board["key"]: board["thickness"] for board in boards}
    pieces = {part.get("id"): part.get("thickness") for part in mesh["parts"]}
    required = {key: value for key, value in expected.items() if key != "brace"}
    if double:
        required["door_right"] = expected["door"]
    if parameters.get("structureMachining", {}).get("braceDisabled"):
        if any(key and key.startswith("brace_") for key in pieces):
            raise ValueError("弯角件已停用，模型仍有加强件")
    else:
        for key in ("brace_left", "brace_right"):
            required[key] = expected["brace"]
            if double:
                required[key + "_right"] = expected["brace"]
    if any(pieces.get(key) != value for key, value in required.items()):
        raise ValueError("模型板厚与工程配置不一致")
