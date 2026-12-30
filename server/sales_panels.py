"""Resolve optional sales overrides to the existing engineering sheet stock.
Only this projection can set individual sheets from the sales configurator.
"""
import re

import engineering_stock as stock
import selection_foundation as foundation
import sheet_rates
import series_catalog
from workspace_common import need


METALS = {"冷轧板": "cold_rolled", "SUS304": "stainless", "SUS316": "stainless", "SGCC": "galvanized"}


def catalogue(db, company, priced):
    # The UI never invents material prices, template thicknesses or ranges.
    rates = sheet_rates.load(db, company)
    metals = {}
    for code, kind in METALS.items():
        family = stock.CATEGORIES[kind]
        grade = "SECC" if kind == "cold_rolled" else code
        if kind != "stainless" and not any(sheet_rates.identity(m)[:2] == (family, grade) for m, *_ in rates):
            grade = ""
        rate, issue = sheet_rates.resolve(rates, grade, category=family)
        metals[code] = dict(category=kind, label=family if kind != "stainless" else code, issue=issue)
        if priced and rate:
            metals[code].update(unitPrice=rate["unitPrice"], source=rate["priceSource"])
    return dict(boards=[dict(key=k, label=label, group=group, gauge=g, min=low, max=high)
                        for k, (label, group, g, low, high) in stock.BOARDS.items()], metals=metals)


def drawing_check(data, valid_files):
    raw = data.get("drawingCheck")
    if raw is None:
        return None
    need(isinstance(raw, dict), "请重新核对图纸要求。")
    file = raw.get("file")
    if not isinstance(file, str) or file not in valid_files:
        return None  # file replaced, detached or not carried to a new quote
    result = {"file": file}
    for k in ("width", "height", "depth", "thickness", "door", "mount"):
        if k in raw:
            val = raw[k]
            need(isinstance(val, str) and re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,8})?", val)
                 and float(val) > 0, "请核对图纸上的尺寸或板厚。")
            result[k] = val
    if raw.get("frontDoor"):
        need(isinstance(raw["frontDoor"], str) and raw["frontDoor"] in ("LEFT_SINGLE", "RIGHT_SINGLE", "DOUBLE"), "请核对图纸门型。")
        result["frontDoor"] = raw["frontDoor"]
    return result if len(result) > 1 else None


def _validate(raw):
    need(isinstance(raw, dict) and raw.keys() <= stock.BOARDS.keys(), "存在未知板件。")
    for key, entry in raw.items():
        need(isinstance(entry, dict) and entry and entry.keys() <= {"material", "thickness"},
             "请核对板件选项。")
        if "material" in entry:
            code = entry["material"]
            need(isinstance(code, str) and code in METALS, "请重新选择板件材质。")
        if "thickness" in entry:
            gauge = entry["thickness"]
            need(isinstance(gauge, str) and re.fullmatch(r"\d{1,2}(?:\.\d{1,4})?", gauge), "请核对板件料厚。")
            stock.thickness(gauge, key)


def bind(db, company, line, data, fields):
    """Omission preserves saved choices. An explicit empty set restores only sales-owned overrides."""
    prior = line.get("fields", {})
    saved = prior.get("panelChoices", {})
    raw = data.get("panelChoices", saved)
    if raw == {} and not saved:
        return
    _validate(raw)
    need(fields.get("series", "AE") == "AE" and "cabinetMaterial" in fields and fields["kind"] == "cabinet",
         "板件配置仅适用于 AE 柜体。")
    sheets = dict(fields.get("sheetStock") or {})
    old = prior.get("sheetStock") or {}
    controlled = (line.get("engineering") or line.get("receipt") or prior.get("materialBom")
                  or line.get("status") == "submitted" or not fields.get("salesGauge"))
    if controlled or (saved and raw == saved and sheets == old):
        need(raw == saved, "板件已交技术，请通过技术变更调整。", 409)
        if saved:
            fields["panelChoices"] = saved
        return

    body = sheets.get("body")
    if raw:
        need(body and fields.get("cabinetMaterial") and fields.get("thickness"), "请先选择柜体材质与料厚。")
    materials = {r["code"]: r for r in foundation.listing(db, company)["material"]}
    for key, (label, group, gauge, _, _) in stock.BOARDS.items():
        if key not in saved and key not in raw:
            continue
        if key not in saved and key in old:
            # A plain, sales-generated mounting plate is a template. A specified one is not.
            need(key == "mount" and prior.get("salesGauge") and
                 old[key] == dict(category=stock.DEFAULT_CATEGORIES["mount"], thickness=gauge),
                 label + "已指定技术参数，请通过技术变更调整。", 409)
        if key not in raw:
            if key == "mount":
                sheets[key] = dict(category=stock.DEFAULT_CATEGORIES["mount"], thickness=gauge)
            else:
                sheets.pop(key, None)
            continue
        pick = raw[key]
        code = pick.get("material")
        if code:
            category = METALS[code]
            plate = {"category": category}
            if category == "stainless":
                plate["grade"] = code
        elif group == "mount":
            plate = {"category": stock.DEFAULT_CATEGORIES["mount"]}
            code = "SGCC"
        else:
            plate = {k: body[k] for k in ("category", "grade") if body.get(k)}
            code = foundation.canonical("material", plate.get("grade") or stock.CATEGORIES[body["category"]])
        default = body["thickness"] if group == "body" and key != "brace" else gauge
        plate["thickness"] = stock.thickness(pick.get("thickness", default), key)
        if code != "SGCC" and (old.get(key) != plate or pick != saved.get(key)):
            material = materials.get(code)
            need(material and material["active"] and material["available"], label + "材质已停用或不存在。", 409)
            if pick.get("material"):
                series_catalog.check_change(db, company, {"series": "AE"},
                                            {"kind": "cabinet", "series": "AE", "material": code})
            if material.get("gauges"):
                need(any(float(n) == plate["thickness"] for n in material["gauges"]),
                     label + "料厚不适用于所选材质。")
        sheets[key] = plate
    fields["sheetStock"] = sheets
    if "mount" in sheets:
        fields["mountMaterial"] = sheets["mount"]["category"]
    if raw:
        fields["panelChoices"] = raw
