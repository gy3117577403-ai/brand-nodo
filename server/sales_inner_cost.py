"""AE inner door. The leaf owns the actual installation; post hardware is its mirror."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP

import material_standards
import price_library
import sales_lock_prices
from workspace_common import need


def installed(sheet):
    """Identify installations by position, not by SKU shared with the outer door."""
    if not (sheet.get("configuration") or {}).get("innerOptions"):
        return
    door = (sheet.get("fixingPlan") or {}).get("innerDoor") or {}
    leaf = next((p for p in door.get("parts", ()) if p.get("kind") == "leaf"), {})
    stainless = sheet["spec"].get("material") == "stainless"
    for kit in leaf.get("equipment", ()):
        kind = kit["kind"]
        if kind == "foam" or not kit.get("perUnit"):
            continue
        code = kit.get("code", "")
        specification = kit.get("specification", "")
        if code in material_standards.GROUPS:
            specification = "不锈钢配置" if stainless else "普钢配置"
        yield dict(key="inner:" + kind, kind=kind, name=kit["name"], code=code, inner=True,
                   specification=specification, perUnit=kit["perUnit"], unit=kit.get("unit", "件"),
                   measure="piece", lengthMm=kit.get("length"), group="内门配套",
                   modelCode=kit.get("modelCode"), modelVersion=kit.get("modelVersion"),
                   modelAsset=kit.get("modelAsset"), source="技术工作台 · 内门装配")


def snapshot(db, company, sheet):
    """Freeze per-cabinet amounts for sale only. Costs always read the active catalogue."""
    import sales_supplies
    parts = list(installed(sheet))
    if not parts:
        return []
    catalog = sales_supplies.current_catalog(db, company)
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    result = []
    for part in parts:
        # Hinges are included in the inner leaf. Guides and fasteners accompany the main article.
        charge = part["kind"] in ("lock", "upper", "lower", "brace", "strip", "lift")
        row = {k: part[k] for k in ("kind", "name", "code", "unit", "perUnit", "lengthMm") if part[k] is not None}
        row.update(charged=charge, pending=charge, saleCents=None)
        result.append(row)
        matches = sales_supplies._match(part, catalog)
        if len(matches) != 1:
            continue
        item, = matches
        row.update(id=item["id"], revision=item["revision"], specification=item.get("specification", ""))
        if not charge or (item.get("effectiveFrom") or "") > today:
            continue
        amount = Decimal(str(part["perUnit"]))
        if item.get("measure") == "metre":
            length = part.get("lengthMm")
            if not length or length <= 0:
                continue
            amount *= Decimal(str(length)) / 1000
        unit = price_library.sales_price(item)
        if unit is None and item.get("basis") == "业务价":
            unit = price_library.sales_price({"salesPrice": item.get("price")})
        if unit is None and part["kind"] in ("lock", "upper", "lower"):
            unit = sales_lock_prices._unit_price(db, company, item)
        if unit is not None:
            cents = int((unit * amount * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
            row.update(saleCents=cents, pending=False)
    return result


def billable(assembly, requested=None):
    rows = [row for row in assembly.get("innerHardware", ()) if row["charged"]]
    if requested:
        required = {k for k in ("brace", "strip", "lift") if requested.get(k)}
        if "strip" in required:
            required.add("brace")
        if requested.get("lock", "none") != "none":
            required.add("lock")
        if requested.get("lock") == "MS821" or any(r["code"] == "30104000002" for r in rows):
            required.update(("upper", "lower"))
        need(required.issubset(r["kind"] for r in rows), "内门配件与技术装配不符，请重新核对。", 409)
    missing = [row["name"] for row in rows if row["pending"] or type(row["saleCents"]) is not int]
    need(not missing, "、".join(missing) + "待补价，请在价格库补齐后重新计算。")
    return rows
