"""AE enclosure stock, mounting plate and fitting family for sales and engineering."""
import engineering_stock as stock
from workspace_common import need


MODELS = {"AE_SINGLE": "AE-101", "AE_DOUBLE": "AE-202", "AE-101": "AE-101", "AE-202": "AE-202"}
HINGES = {"LEFT_SINGLE": "left", "RIGHT_SINGLE": "right"}
FAMILIES = {"cold_rolled": "steel", "galvanized": "steel", "stainless": "stainless"}
DEFAULT_PLATE = stock.DEFAULT_CATEGORIES["mount"]
# The sales face-price library names its cold-rolled tier SECC. Engineering
# catalogue records carry an explicit category and take precedence over aliases.
SALES_GRADES = {**stock.GRADES, "SECC": "cold_rolled"}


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
    """A missing cabinet marker denotes the former plate-only contract, not a new selection."""
    cabinet = "cabinetMaterial" in fields
    selected = fields.get("cabinetMaterial" if cabinet else "mountMaterial")
    if selected is None or selected == "":
        return ""
    pending_model = fields.get("kind") == "cabinet" and fields.get("series") == "AE" and not fields.get("model")
    need(isinstance(selected, str) and selected in FAMILIES and (model(fields) or pending_model),
         "请重新选择 AE 柜体材质。" if cabinet else "请重新选择 AE 安装板材质。")
    return FAMILIES[selected]


def cabinet_label(fields):
    return stock.CATEGORIES[fields["cabinetMaterial"]] if "cabinetMaterial" in fields and family(fields) else ""


def label(fields):
    return stock.CATEGORIES.get(fields.get("mountMaterial"), "")


def saved_plate(line):
    """Only documented stock or engineering can override the new galvanized plate default."""
    prior = line.get("fields", {})
    plate = (prior.get("sheetStock") or {}).get("mount") or {}
    if ("cabinetMaterial" in prior or "mountMaterial" not in prior or line.get("engineering")
            or line.get("receipt") or prior.get("materialBom") or plate.get("id")
            or any(plate.get(key) for key in stock.DETAILS)):
        return plate.get("category") or DEFAULT_PLATE
    return DEFAULT_PLATE


def apply(fields, *, previous=None):
    """Merge into trusted engineering stock. Never reuse a different material's grade or ID."""
    active = family(fields)
    if not active and "cabinetMaterial" not in fields:
        return
    sheets = dict(fields.get("sheetStock") or {})
    if "cabinetMaterial" in fields:
        fields["mountMaterial"] = saved_plate(previous if previous is not None else {"fields": fields})
        category = fields["cabinetMaterial"]
        body = sheets.get("body") or {}
        grade = fields.get("material", "")
        if active:
            gauge = body.get("thickness") or fields.get("thickness") or stock.BOARDS["wrap"][2]
            if body.get("category") != category:
                body = {"category": category, "thickness": stock.thickness(gauge, "body")}
                if "body" not in sheets and grade and SALES_GRADES.get(grade.upper()) == category:
                    body["grade"] = grade
                sheets["body"] = body
            # An absent door entry inherits the enclosure material in CAD. Explicit
            # door and individual panel overrides, including their gauges, stay intact.
            fields["material"] = body.get("grade") or stock.CATEGORIES[category]
        else:
            fields["material"] = ""
    current = sheets.get("mount") or {}
    category = fields["mountMaterial"]
    if current.get("category") != category:
        gauge = current.get("thickness", stock.BOARDS["mount"][2])
        sheets["mount"] = {"category": category, "thickness": stock.thickness(gauge, "mount")}
    fields["sheetStock"] = sheets
