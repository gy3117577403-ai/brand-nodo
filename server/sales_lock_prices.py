"""AE face prices include one standard installation. Only replace the lock kit."""
import json
from decimal import Decimal, ROUND_HALF_UP

import material_standards
import price_library


def unit_rate(db, company, row):
    # Only assembly-resolved locks and their matched AE rods can fall back to unit cost.
    code = row["code"]
    models = material_standards.APPROVED_LOCKS.get(code)
    if not models and code not in material_standards.AE_RODS:
        return None, "pending"
    record = db.execute("SELECT price,basis,metadata FROM price_catalog "
                        "WHERE company=? AND id=? AND kind='auxiliary' AND archived=0",
                        (company, row["id"])).fetchone()
    if not record:
        return None, "pending"
    meta = json.loads(record["metadata"])
    if meta.get("code") != code or (models and meta.get("modelCode") not in models):
        return None, "pending"
    sales = price_library.sales_price(meta)
    if sales is not None:
        return sales, "catalog"
    reference = str(record["price"] or "")
    if (price_library.price_changes.unit_basis("auxiliary", reference, record["basis"]) == "业务价"
            and price_library.MONEY.fullmatch(reference) and Decimal(reference) > 0):
        # Preserve the source key used by existing private difference snapshots.
        return Decimal(reference), "reference"
    return None, "pending"


def _unit_price(db, company, row):
    return unit_rate(db, company, row)[0]


def net_parts(lock):
    """Unchanged positions cancel out before either a charge or a missing-price notice."""
    quantities, rows = {}, {}
    for group, sign in (("default", -1), ("actual", 1)):
        for row in lock[group]:
            key = row["id"]
            rows[key] = row
            quantities[key] = quantities.get(key, 0) + sign * Decimal(str(row["perUnit"]))
    for key, quantity in quantities.items():
        if quantity:
            yield rows[key], quantity


def freeze(db, company, lock):
    """Net unchanged quantities first. Never send raw reference prices to the browser."""
    difference = Decimal(0)
    for row, quantity in net_parts(lock):
        unit = _unit_price(db, company, row)
        if unit is None:
            return dict(lock, pricingVersion=1, deltaCents=None)
        difference += unit * quantity
    cents = int((difference * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    return dict(lock, pricingVersion=1, deltaCents=cents)


def _inner_prices(data):
    return [(row.get("id"), row["kind"], row["perUnit"], row.get("saleCents"))
            for row in data.get("salesAssembly", {}).get("innerHardware", ()) if row["charged"]]


def price_changed(prior, fields):
    if prior.get("innerEquipment") != fields.get("innerEquipment"):
        return True
    if "salesAssembly" in fields and _inner_prices(prior) != _inner_prices(fields):
        return True
    old, new = prior.get("doorLock", "stock"), fields.get("doorLock", "stock")
    if old != new:
        return True
    if new == "stock":
        return False
    if any(prior.get(k) != fields.get(k) for k in (
            "series", "model", "frontDoor", "doorHinge", "width", "height", "depth",
            "material", "cabinetMaterial", "thickness")):
        return True
    before = prior.get("salesAssembly", {}).get("doorLock")
    after = fields.get("salesAssembly", {}).get("doorLock")
    return bool(before and after and before.get("deltaCents") != after.get("deltaCents"))


def clear_price(header, line_key, fields):
    """A manual total or cabinet edit for the old installation no longer applies."""
    fields.pop("reviewUnitPriceCents", None)
    header.pop("draftQuoteGenerated", None)
    output = header.get("draftQuoteOutput", {})
    edits = output.get("edits", {})
    row = edits.get(line_key)
    if row and ("unitPriceCents" in row or "componentPrices" in row):
        row.pop("unitPriceCents", None)
        row.pop("componentPrices", None)
        if not row:
            edits.pop(line_key)
        output["revision"] = output.get("revision", 0) + 1
