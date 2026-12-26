"""Sales AE mounting plate choices, independent of enclosure stock and face prices."""
import engineering_stock as stock
from workspace_common import need


MODELS = {"AE_SINGLE": "AE-101", "AE_DOUBLE": "AE-202", "AE-101": "AE-101", "AE-202": "AE-202"}
HINGES = {"LEFT_SINGLE": "left", "RIGHT_SINGLE": "right"}
FAMILIES = {"cold_rolled": "steel", "galvanized": "steel", "stainless": "stainless"}


def model(fields):
    if fields.get("kind") != "cabinet" or (fields.get("series") or "AE") != "AE":
        return ""
    return MODELS.get(str(fields.get("model") or "").strip().upper(), "")


def hinge(fields):
    if model(fields) != "AE-101":
        return ""
    if fields.get("model") == "AE_SINGLE":
        return HINGES.get(fields.get("frontDoor"), "")
    return fields.get("doorHinge") or ""


def family(fields):
    """The selected plate determines the AE hardware family only on new sales lines."""
    plate = fields.get("mountMaterial")
    if plate is None or plate == "":
        return ""
    pending_model = fields.get("kind") == "cabinet" and fields.get("series") == "AE" and not fields.get("model")
    need(isinstance(plate, str) and plate in FAMILIES and (model(fields) or pending_model),
         "请重新选择 AE 安装板材质。")
    return FAMILIES[plate]


def label(fields):
    return stock.CATEGORIES[fields["mountMaterial"]] if family(fields) else ""


def apply(fields):
    """Merge into trusted engineering stock. Never reuse a different material's grade or ID."""
    if not family(fields):
        return
    sheets = dict(fields.get("sheetStock") or {})
    current = sheets.get("mount") or {}
    category = fields["mountMaterial"]
    if current.get("category") != category:
        gauge = current.get("thickness", stock.BOARDS["mount"][2])
        sheets["mount"] = {"category": category, "thickness": stock.thickness(gauge, "mount")}
    fields["sheetStock"] = sheets
