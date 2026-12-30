"""Adapt a saved NODO product line to the dual-quotation customer remark rules."""

import re

import engineering_stock
import sales_mount
from remark_rules.quote_configuration_remark import build_configuration_remark
from workspace_common import need, string


# A quote line may include several hundred individually specified accessories.
MAX_REMARK_LENGTH = 2_000_000
MATERIALS = {"SECC": "碳钢板", "SPCC": "冷轧钢板", "SGCC": "镀锌板"}
RAL_COLORS = {"RAL7035": "浅灰", "RAL7032": "灰", "RAL9005": "黑", "RAL9016": "白", "RAL5015": "蓝"}
DOORS = {"SINGLE": "单开门", "DOUBLE": "双开门", "PANEL": "背板",
         "LEFT_SINGLE": "左单门", "RIGHT_SINGLE": "右单门"}


def configuration_remark(fields):
    model = fields.get("model", "")
    series = fields.get("series") or re.sub(r"_(?:SINGLE|DOUBLE)$", "", model)
    if fields.get("kind") != "cabinet" or series not in {"AE", "JA", "JE"}:
        return ""

    color = fields.get("color", "").strip()
    material = fields.get("material", "")
    front = fields.get("frontDoor") or (
        model.rsplit("_", 1)[-1] if model.endswith(("_SINGLE", "_DOUBLE")) else ""
    )
    config = {
        "drawing_number": fields.get("drawingNo"),
        "front_door": DOORS.get(front),
        "rear_structure": DOORS.get(fields.get("rearDoor")),
    }
    thickness = fields.get("thickness", "").strip()
    config["body_thickness_mm"] = re.sub(r"\s*mm$", "", thickness, flags=re.I)
    plate = sales_mount.label(fields)
    cabinet = sales_mount.cabinet_label(fields)
    sheets = fields.get("sheetStock") or {}
    door = sheets.get("door") if cabinet else None
    if door:
        config["door_thickness_mm"] = door["thickness"]
    if plate:
        config["installation_plate_material"] = plate
        config["installation_plate_thickness_mm"] = sheets.get("mount", {}).get("thickness")
    chosen = fields.get("catalogParts", {})
    parts = [*fields.get("extras", []), *chosen.get("accessory", []), *chosen.get("auxiliary", [])]
    # Only pass saved technical clauses to the formatter, never pricing, internal
    # catalogue notes, or unreviewed text extracted from an uploaded drawing.
    reviewed = "。".join(
        clause.strip() for field in ("structure", "requirements")
        for clause in re.split(r"[。，,；;\n]", fields.get(field, ""))
        if clause.strip() and not re.search(r"付款|税率|含税|未税|运费|金额|报价|成本|单价|折扣", clause)
    )
    remark = build_configuration_remark({
        "product_family": "AE",
        "material_code": material, "scheme2_selected_material": cabinet or MATERIALS.get(material, material),
        "scheme2_selected_surface": "不喷塑" if fields.get("finish") == "无" else fields.get("finish"),
        "display_color": color + RAL_COLORS.get(color.upper(), ""),
        "quote_configuration": config, "quote_remark_source": reviewed,
        "attachments": [
            {"name": part["name"], "specification": part.get("specification"),
             "quantity": part.get("perUnit"), "unit": part.get("unit")}
            for part in parts if part.get("name")
        ],
    })
    if door and door["category"] != fields["cabinetMaterial"]:
        remark += f"门板材质为{engineering_stock.CATEGORIES[door['category']]}。"
    # A structural plate carries no extra billable quantity. Preserve explicit accessory rows.
    if plate and not any(part.get("name") == "安装板" for part in parts):
        remark += f"安装板材质为{plate}。"
    if fields.get("panelChoices"):
        # Read the actual sheet values, never client text or temporary rates.
        for key, (name, *_) in engineering_stock.BOARDS.items():
            if key not in fields["panelChoices"] or not (sheet := sheets.get(key)):
                continue
            if key in ("door", "mount"):
                if sheet.get("grade") in ("SUS304", "SUS316"):
                    remark += f"{name}牌号{sheet['grade']}。"
                continue
            grade = sheet.get("grade") or engineering_stock.CATEGORIES[sheet["category"]]
            remark += f"{name}采用{grade}，厚{sheet['thickness']:g} mm。"
    if series == "AE" and fields.get("doorLock"):
        remark += {"MS813": "配 MS813 小方锁一把。", "MS813-pair": "配 MS813 小方锁两把。",
                   "MS821": "配 MS821 大锁。", "none": "本柜不装锁及锁杆。"}.get(fields["doorLock"], "")
    return remark


def set_remark(fields, incoming, previous):
    # Before automatic remarks existed, any stored text (including "") was manual.
    manual = previous.get("quoteRemarkManual", "quoteRemark" in previous)
    if "quoteRemarkManual" in incoming:
        need(type(incoming["quoteRemarkManual"]) is bool, "备注编辑状态无效。")
    if "quoteRemark" in incoming:
        note = string(incoming["quoteRemark"], MAX_REMARK_LENGTH)
        if incoming.get("quoteRemarkManual") or note != previous.get("quoteRemark"):
            manual = True
    else:
        note = previous.get("quoteRemark", "")
    fields["quoteRemarkManual"] = manual
    fields["quoteRemark"] = note if manual else configuration_remark(fields)
