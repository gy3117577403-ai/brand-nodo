"""Compute sales prices from cabinet face prices and approved accessory prices."""

from copy import deepcopy
import hashlib
import json
import re
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

import material_catalog
import price_library
import sales_assembly
import sales_inner_cost
import sales_lock_prices
import sales_mount
from workspace_common import Problem, need, string


FACE_PRICES = Path(__file__).resolve().parents[1] / "arc-segmented-control" / "src" / "price-experience-data.json"
AE_FACE_SERIES = frozenset({"AE", "JA", "JE"})
DIMENSIONS = (("width", "宽度"), ("height", "高度"), ("depth", "深度"))
DECIMAL = re.compile(r"[0-9]{1,8}(?:\.[0-9]{1,8})?")
CENT = Decimal("0.01")
FACE_PRECISION = Decimal("0.000001")
ACCESSORY_FACE_PRICE = re.compile(r"(?:[0-9]{1,9}(?:\.[0-9]{1,2})?|\.[0-9]{1,2})")
DISCOUNTED_ACCESSORIES = ("底座", "侧板", "安装板", "填充板", "内门", "玻璃门", "通风顶罩", "防雨顶", "分段板", "无孔承板", "有孔承板")


def money(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def positive_field(fields, key, label):
    value = string(fields.get(key), 32)
    need(DECIMAL.fullmatch(value) and Decimal(value) > 0, f"请填写有效的{label}。")
    return Decimal(value)


def face_rows():
    return json.loads(FACE_PRICES.read_text(encoding="utf-8"), parse_float=Decimal)["rows"]


def cabinet_material(fields, *, verify_price=True):
    """Only an established enclosure material can select a sales face-price tier."""
    material = string(fields.get("material"), 100).upper()
    if "cabinetMaterial" in fields:
        need(sales_mount.model(fields), "请先选择 AE 门型。")
        label = sales_mount.cabinet_label(fields)
        need(label, "请选择柜体材质。")
        # Never turn a generic enclosure choice into an invented alloy grade.
        if sales_mount.SALES_GRADES.get(material) != fields["cabinetMaterial"]:
            material = label
        if verify_price:
            price_tier(face_rows(), material)
    elif "mountMaterial" in fields:
        need(sales_mount.model(fields), "请先选择 AE 门型。")
        need(sales_mount.family(fields), "请选择安装板材质。")
        need(material, "箱体材质待定，暂不能计算柜体面价。安装板暂不单独计价。")
    else:
        need(material, "请选择材质。")
    return material


def price_tier(records, material):
    # Price by AE grade without changing the material on the customer's document.
    price_code = {"冷轧板": "SECC", "冷轧钢板": "SECC", "SPCC": "SECC", "普钢": "SECC",
                  "碳钢板": "SECC", "碳钢": "SECC", "不锈钢304": "SUS304", "不锈钢316": "SUS316"}.get(material, material)
    rows = [row for row in records if row["series"] in AE_FACE_SERIES and
            type(row.get("unitPrice")) in (int, float, Decimal) and row["unitPrice"] > 0]
    if price_code in ("镀锌板", "SGCC"):
        candidates = [row for row in rows if row["material"] in ("镀锌板", "SGCC")]
        need(candidates, "暂无 镀锌板 材质的柜体面价。可先确认选型并交技术核对。安装板已包含在柜体内，不单独计价。")
    elif price_code == "不锈钢板":
        candidates = [row for row in rows if set(row["material"].split("/")) == {"SUS304", "SUS316"}]
        need(candidates, "暂无不锈钢板柜体的共用面价，请联系管理员核对。")
    else:
        candidates = [row for row in rows if price_code in row["material"].split("/")]
        need(candidates, f"AE 系列暂无 {material} 材质的柜体面价。")
    return candidates


def reference_price(records, material, actual):
    candidates = price_tier(records, material)

    def rank(row):
        reference = tuple(row[key] for key, _ in DIMENSIONS)
        return (abs(reference[0] - actual[0]), abs(sum(reference) - sum(actual)),
                sum((a - b) ** 2 for a, b in zip(actual, reference)), row["serial"])

    row = min(candidates, key=rank)
    reference = tuple(row[key] for key, _ in DIMENSIONS)
    face = (row["unitPrice"] * sum(actual) / sum(reference)).quantize(FACE_PRECISION, rounding=ROUND_HALF_UP)
    return money(face), " × ".join(map(str, reference))


def catalog_sale(db, company, kind, part, *, matched=False):
    record = price_library.find(db, company, part["id"])
    meta = json.loads(record["metadata"])
    # A server-bound standalone line retains its original pick. A recorded
    # transfer may change its library, never its model or commercial price source.
    if matched and record["kind"] != kind and meta.get("version") == part.get("version"):
        move = material_catalog.moved_parts(db, company).get(part["id"])
        if move and move[1] == record["kind"]:
            kind = record["kind"]
    need(record["kind"] == kind and (meta.get("selectable") or matched and meta.get("version") == part.get("version")) and
         all(meta.get(k) == part.get(k) for k in ("code", "name", "specification", "unit")),
         "附件档案已变更，请重新选用对应规格。", 409)
    price = price_library.sales_price(meta)
    return price, meta.get("category", "")


def uses_sales_assembly(fields, prior):
    """Only server-saved markers or a sales AE model can enter the fitting resolver."""
    if prior.get("materialBom") or fields.get("kind", "cabinet") != "cabinet":
        return False
    return (sales_assembly.bound(prior) or "mountMaterial" in prior
            or prior.get("model") in ("JA_SINGLE", "JA_DOUBLE", "JE_SINGLE", "JE_DOUBLE")
            or any(p.get("assemblyScope") for p in sales_assembly.parts(prior.get("catalogParts", {})))
            or (fields.get("model") in ("AE_SINGLE", "AE_DOUBLE") and fields.get("series", "AE") == "AE"))


def cabinet_picks(db, company, fields, raw, prior, *, confirm=False, copying=False, freeze_at=None, confirmed=False):
    """Keep price-only quotes independent of the matched sales catalogue."""
    saved = prior.get("catalogParts", {})
    if uses_sales_assembly(fields, prior):
        managed = (sales_assembly.bound(prior) or "mountMaterial" in fields or "mountMaterial" in prior
                   or "doorLock" in fields or "doorLock" in prior
                   or "innerEquipment" in fields or "innerEquipment" in prior
                   or any(p.get("assemblyScope") for p in sales_assembly.parts(saved)))
        # Freeze real standards on confirmation, even with no optional parts.
        # Preserve pre-matching rows through the assembly resolver on copies and edits.
        if managed or freeze_at or fields.get("extras") or any(saved.values()) or (
                raw is not None and any(price_library.quote_groups(raw, saved).values())):
            return sales_assembly.quote_picks(db, company, fields, raw, prior, confirm=confirm, copying=copying,
                                              freeze_at=freeze_at, confirmed=confirmed)
    return price_library.quote_picks(db, company, raw, saved, cabinet=fields, confirm=confirm)


def _selected_sale(db, company, kind, part, *, legacy=False):
    if not part.get("assemblyScope"):
        return catalog_sale(db, company, kind, part)
    record = price_library.find(db, company, part["id"])
    meta = json.loads(record["metadata"])
    need(meta.get("code") == part["code"] and meta.get("version") == part.get("version"),
         "附件档案已变更，请重新选用对应规格。", 409)
    # Only old confirmed selections were priced from the frozen business-price column.
    # New quotations must never promote a purchase or archive cost to a sales price.
    sale = (Decimal(str(part["price"])) if legacy and part["price"] is not None and part["basis"] == "业务价"
            else price_library.sales_price(meta))
    return sale, meta.get("category", "")


def _detail(fields, part, key, count, price, source, position, *, refresh=False, capture=None, total=None):
    identity = [part.get(k) for k in ("code", "version", "modelVersion", "specification", "unit", "lengthMm")]
    rate = int(money(price) * 100) if price is not None else None
    frozen = fields.get("salesPriceSnapshot", {}).get(key)
    if not refresh and frozen and frozen.get("identity") == identity:
        rate, source, total = frozen["unitCents"], frozen["source"], frozen.get("total")
    if rate is None:
        source = "pending"
    if capture is not None:
        capture[key] = dict(identity=identity, unitCents=rate, source=source, total=total)
    temporary = fields.get("temporaryPrices", {})
    if key in temporary:
        rate = temporary[key]
        need(type(rate) is int and 0 <= rate <= 9_007_199_254_740_991, "临时单价须为非负整数分。")
        source, total = "temporary", None
    if total is None and rate is not None:
        total = int((rate * count).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    return dict(key=key, name=part["name"], code=part.get("code", ""), unit=part.get("unit", "件"),
                perUnit=float(count), unitCents=rate, amountCents=total, source=source, position=position)


def manual_price_key(fields):
    spec = [fields.get(k) for k in ("model", "unit", "material", "accessoryFacePrice")]
    return "manual:" + hashlib.sha256(json.dumps(spec).encode()).hexdigest()


def _parts(db, company, fields, *, refresh=False, capture=None, legacy=None):
    independent = fields.get("kind") == "accessory"
    picks = fields.get("catalogParts", {})
    if independent:
        need(sum(map(len, picks.values())) <= 1, "独立附件每行只能选择一个目录规格。")
        if not any(picks.values()):
            raw = fields.get("accessoryFacePrice", "")
            need(not raw or ACCESSORY_FACE_PRICE.fullmatch(raw), "独立附件销售单价须为非负数，最多保留两位小数。")
            part = dict(name=fields.get("model", ""), unit=fields.get("unit", "件"))
            yield part, False, _detail(fields, part, manual_price_key(fields), Decimal(1), Decimal(raw) if raw else None,
                                       "manual", "独立附件", refresh=True)
            return
    else:
        assembly = fields.get("salesAssembly", {})
        for row in sales_inner_cost.billable(assembly, fields.get("innerEquipment")):
            key = "inner:" + row["kind"] + (":" + row["code"] if row.get("code") else "")
            count = Decimal(str(row["perUnit"]))
            total = row.get("saleCents")
            unit = Decimal(total) / 100 / count if total is not None else None
            length = f'{row["lengthMm"]:g} mm' if row.get("lengthMm") else ""
            part = dict(row, id="inner-" + row["kind"] + "-" + (row.get("id") or row.get("code", "")),
                        type="内门配套", specification=" · ".join(filter(None, (row.get("specification"), length))))
            yield part, False, _detail(fields, part, key, count, unit, row.get("saleSource", "catalog"),
                                       "内门", refresh=refresh, capture=capture, total=total)
    for kind in price_library.MODEL_KINDS:
        for original in picks.get(kind, []):
            part = dict(original, type=price_library.MODEL_LABELS[kind])
            if independent:
                unit, category = catalog_sale(db, company, kind, part, matched=bool(fields.get("accessorySource")))
            else:
                unit, category = _selected_sale(db, company, kind, part, legacy=part["id"] in (legacy or ()))
            description = " ".join((category, part["name"], part["code"]))
            eligible = (category != "其他附件" and "填充安装板" not in description and "安装板单发" not in description
                        and any(token in description for token in DISCOUNTED_ACCESSORIES))
            count = Decimal(1) if independent else Decimal(str(part["perUnit"]))
            yield part, eligible, _detail(fields, part, part["id"], count, unit, "catalog",
                                          "独立附件" if independent else "随柜", refresh=refresh, capture=capture)


def _lock_details(db, company, fields, *, refresh=False, capture=None):
    value = fields.get("doorLock", "stock")
    if value == "stock":
        return []
    lock = fields.get("salesAssembly", {}).get("doorLock", {})
    if lock.get("value") != value or "default" not in lock or "actual" not in lock:
        lock = sales_assembly.door_lock_groups(db, company, fields)
    details = []
    for row, count in sales_lock_prices.net_parts(lock):
        unit, source = sales_lock_prices.unit_rate(db, company, row)
        details.append(_detail(fields, row, "outer:" + value + ":" + row["id"], count, unit, source,
                               "外门扣除" if count < 0 else "外门新增", refresh=refresh, capture=capture))
    return details


def _refreshed(db, company, fields):
    result = deepcopy(fields)
    assembly = result.get("salesAssembly", {})
    if assembly.get("innerHardware"):
        assembly["innerHardware"] = sales_inner_cost.refresh(db, company, assembly["innerHardware"])
    lock = assembly.get("doorLock", {})
    if "default" in lock and "actual" in lock:
        assembly["doorLock"] = sales_lock_prices.freeze(db, company, lock)
    return result


def _details(db, company, fields, *, refresh, capture=None):
    return (_lock_details(db, company, fields, refresh=refresh, capture=capture) +
            [detail for _, _, detail in _parts(db, company, fields, refresh=refresh, capture=capture)])


def price_details(db, company, fields, *, refresh=False):
    """Resolve only trusted selections. A missing selling rate is not a zero rate."""
    if refresh:
        fields = _refreshed(db, company, fields)
    return _details(db, company, fields, refresh=refresh)


def refresh_sales_prices(db, company, fields):
    """Freeze catalogue rates separately from the editable per-product temporary prices."""
    result = _refreshed(db, company, fields)
    snapshot = {}
    _details(db, company, result, refresh=True, capture=snapshot)
    if snapshot:
        result["salesPriceSnapshot"] = snapshot
    else:
        result.pop("salesPriceSnapshot", None)
    return result


def check_catalog_sales(db, company, fields):
    sales_inner_cost.billable(fields.get("salesAssembly", {}), fields.get("innerEquipment"))
    for kind, parts in fields.get("catalogParts", {}).items():
        for part in parts:
            _selected_sale(db, company, kind, part)


def attachment_groups(db, company, line, fields, factor, *, refresh=False, details=None):
    extras = fields.get("extras", [])
    need(isinstance(extras, list) and all(isinstance(part, dict) for part in extras), "自制件清单无效。")
    need(not any(string(part.get("name"), 200) for part in extras), "手工自制件缺少报价，请从自制件库选用有销售价的自制件。")
    # Only explicitly selected lines enter the sales price. Cabinet defaults are separate.
    raw = {kind: fields[key] for kind, key in (("accessory", "accessories"), ("auxiliary", "purchased"))
           if fields.get(key) is not None}
    cabinet = dict(fields, kind="cabinet")
    cabinet.pop("salesAssembly", None)
    if not raw and uses_sales_assembly(cabinet, line["fields"]):
        raw = fields.get("catalogParts")
    # An assembly in the request is not evidence of a sale price. Let the server
    # restore the saved version or resolve a fresh one for this calculation.
    inner = fields.get("innerEquipment") or line["fields"].get("salesAssembly", {}).get("innerHardware")
    picks = cabinet_picks(db, company, cabinet, raw or None, line["fields"], confirm=True,
                          freeze_at="preview" if inner else None)
    cabinet["catalogParts"] = picks
    cabinet["salesPriceSnapshot"] = line["fields"].get("salesPriceSnapshot", {})
    if refresh:
        cabinet = _refreshed(db, company, cabinet)
    legacy = set()
    if not refresh and line.get("status") in ("submitted", "confirmed") and not cabinet["salesPriceSnapshot"]:
        legacy = {part["id"] for part in sales_assembly.parts(line["fields"].get("catalogParts", {}))}
    for part, eligible, detail in _parts(db, company, cabinet, refresh=refresh, legacy=legacy):
        if details is not None:
            details.append(detail)
        count = Decimal(str(detail["perUnit"]))
        if detail["unitCents"] is None:
            yield part, None, count, eligible, None
            continue
        unit = Decimal(detail["unitCents"]) / 100
        amount = money(money(unit * factor) * count) if eligible else Decimal(detail["amountCents"]) / 100
        yield part, unit, count, eligible, amount


def standalone_accessory_price(db, company, fields, *, refresh=False, details=None):
    detail, = price_details(db, company, fields, refresh=refresh)
    if details is not None:
        details.append(detail)
    return Decimal(detail["unitCents"]) / 100 if detail["unitCents"] is not None else None


def standalone_quote_row(db, company, line, fields, factor, *, refresh=False, details=None):
    quantity = positive_field(fields, "quantity", "数量")
    need(quantity == int(quantity), "独立附件数量须为正整数。")
    need(fields["model"] and fields["unit"], "请填写独立附件的规格型号和单位。")
    face = standalone_accessory_price(db, company, fields, refresh=refresh, details=details) or Decimal(0)
    discountable = fields.get("accessoryDiscountable", False)
    subtotal = money(face * Decimal(str(factor))) * quantity if discountable else face * quantity
    need(subtotal * 100 <= 9_007_199_254_740_991, "附件金额超出可保存范围。")
    return subtotal, dict(id=line["key"], number=line["number"], name=line["name"],
                          specification=fields["model"], material=fields["material"],
                          unit=fields["unit"], quantity=int(quantity), type="独立附件",
                          discount=discountable, unitPrice=float(face), amount=float(subtotal))


def component_unit_cents(audit, prices):
    factor = Decimal(str(audit["factor"]))

    def discounted(base, original, after_discount, eligible=True):
        if base == original:
            return after_discount
        return int((base * factor).quantize(Decimal("1"), rounding=ROUND_HALF_UP)) if eligible else base

    cabinet = audit["cabinetCents"]
    return discounted(prices.get("cabinet", cabinet), cabinet, audit["cabinetDiscountedCents"]) + sum(
        discounted(prices.get("attachment:" + part["id"], part["amountCents"]),
                   part["amountCents"], part["discountedCents"], part["discountable"])
        for part in audit["attachments"]
    )


def lock_delta_cents(db, company, prior, fields, *, refresh=False, details=None):
    """Price the replacement once inside cabinet face value, before the cabinet discount."""
    if fields.get("doorLock", "stock") == "stock":
        return 0
    trusted = dict(fields, salesAssembly={})
    if sales_assembly.same_configuration(fields, prior):
        trusted["salesAssembly"] = prior.get("salesAssembly", {})
    rows = _lock_details(db, company, trusted, refresh=refresh)
    frozen = trusted["salesAssembly"].get("doorLock", {})
    if (not refresh and not prior.get("salesPriceSnapshot") and type(frozen.get("deltaCents")) is int
            and not any(row["source"] == "temporary" for row in rows)):
        # Legacy confirmations stored only the total. Never invent historic per-part prices.
        if any(r["amountCents"] is None for r in rows) or sum(r["amountCents"] for r in rows) != frozen["deltaCents"]:
            return frozen["deltaCents"]
    if details is not None:
        details.extend(rows)
    return sum(row["amountCents"] or 0 for row in rows)


def _audit_costs(db, company, checked_rows):
    """Resolve only explicit choices for a new audit. Existing issued snapshots are never re-priced."""
    from datetime import datetime, timedelta, timezone
    import sales_material_parts
    import sales_supplies

    cabinets = {line.get("key"): item.get("fields") for line, item in checked_rows
                if line.get("key") and isinstance(item.get("fields"), dict)}
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    catalog = formulas = None

    def cost(fields, part, count):
        nonlocal catalog, formulas
        independent = fields.get("kind") == "accessory"
        if (independent and fields.get("accessorySource")) or (not independent and sales_mount.model(fields)):
            if not part or part.get("type") == "内门配套":
                return None
            if catalog is None:
                catalog = sales_supplies.current_catalog(db, company)
                formulas = sales_material_parts.cost_book(db, company)
            cabinet = cabinets.get(fields.get("accessorySource"), {}) if independent else fields
            basis = "独立附件" if independent else "随柜选配"
            row = sales_supplies.option_row(cabinet, None, part["id"], dict(part, perUnit=float(count)),
                                            part, catalog, formulas, basis, basis, today)
            value = row["amount"]
            return int(money(Decimal(str(value))) * 100) if value is not None else None
        if part and part.get("price") is not None:
            return int(money(Decimal(str(part["price"])) * count) * 100)
        return None

    return cost


def calculate_sales(db, company, checked_rows, *, refresh=False):
    checked_rows = list(checked_rows)
    audit_cost = _audit_costs(db, company, checked_rows)
    records = face_rows()
    fixed, discounted, details, accessories = [], [], [], []
    price_audit = {}
    total = Decimal(0)
    for line, item in checked_rows:
        try:
            fields = item.get("fields")
            need(isinstance(fields, dict), "报价字段无效。")
            price_rows = []
            reprice = refresh and line.get("status") != "submitted"
            prior = line.get("fields", {})
            fields = dict(fields, salesPriceSnapshot=prior.get("salesPriceSnapshot", {}),
                          temporaryPrices=fields.get("temporaryPrices", {}))
            if fields.get("kind") == "accessory":
                subtotal, row = standalone_quote_row(db, company, line, fields, item["factor"],
                                                     refresh=reprice, details=price_rows)
                pending = any(p["source"] == "pending" for p in price_rows)
                if pending:
                    row["pending"] = True
                details.append(row)
                matched = [part for group in fields.get("catalogParts", {}).values() for part in group]
                cost = audit_cost(fields, matched[0], Decimal(1)) if len(matched) == 1 else None
                price_audit[line["key"]] = dict(
                    costCents=cost,
                    priceDetails=price_rows, pending=pending,
                    standalone=True, discountable=row["discount"], cabinetCents=round(row["unitPrice"] * 100),
                    cabinetDiscountedCents=int(subtotal * 100 / row["quantity"]),
                    factor=item["factor"] if row["discount"] else 1, attachments=[]
                )
                (discounted if row["discount"] else fixed).append(
                    dict(lineId=line["key"], name=line["name"], specification=row["specification"], amount=None if pending else float(subtotal))
                )
                total += subtotal
                continue
            series = string(fields.get("series"), 100).upper()
            series = re.sub(r"_(?:SINGLE|DOUBLE)$", "", series)
            need(series, "请选择产品系列。")
            need(series in AE_FACE_SERIES, f"{series} 系列暂无柜体面价，当前支持 AE。")
            quantity = positive_field(fields, "quantity", "数量")
            need(quantity == int(quantity), "柜体数量须按台填写正整数。")
            actual = tuple(positive_field(fields, key, label) for key, label in DIMENSIONS)
            material = cabinet_material(fields, verify_price=False)
            base, reference = reference_price(records, material, actual)
            lock_delta = lock_delta_cents(db, company, prior, fields, refresh=reprice, details=price_rows)
            base += Decimal(lock_delta) / 100
            need(base >= 0, "锁组扣减超过柜体面价，请核对门锁和锁杆价格。")
            factor = Decimal(str(item["factor"]))
            cabinet_after_discount = money(base * factor)
            subtotal = cabinet_after_discount * quantity
            specification = " × ".join(format(value.normalize(), "f") for value in (actual[0], actual[2], actual[1]))
            discounted.append(dict(lineId=line["key"], name="柜体", specification=f"AE · {material} · 参考宽×高×深 {reference} mm",
                                   amount=float(subtotal)))
            unit = base
            mixed_discount = False
            components = []
            for part, price, per_unit, eligible, amount in attachment_groups(
                    db, company, line, fields, factor, refresh=reprice, details=price_rows):
                missing = price is None
                attachment_total = (amount or Decimal(0)) * quantity
                usage = f"每台 {format(per_unit.normalize(), 'f')} {part['unit']}"
                (discounted if eligible else fixed).append(dict(
                    lineId=line["key"], name=part["name"],
                    specification=" · ".join(filter(None, (part["specification"], usage))),
                    amount=None if missing else float(attachment_total),
                ))
                accessories.append(dict(id=line["key"] + ":" + part["id"], lineId=line["key"], name=part["name"],
                                        specification=part["specification"], price=None if missing else float(price), type=part["type"],
                                        **({"perUnit": float(per_unit)} if part["id"].startswith("inner-") else {})))
                original = Decimal(price_rows[-1]["amountCents"] or 0) / 100
                unit += original
                components.append(dict(id=part["id"], name=part["name"], specification=part["specification"],
                                       amountCents=int(original * 100), discountedCents=int((amount or 0) * 100),
                                       **({"pending": True} if missing else {}),
                                       costCents=audit_cost(fields, part, per_unit),
                                       discountable=eligible))
                subtotal += attachment_total
                mixed_discount |= not eligible
            details.append(dict(id=line["key"], number=line["number"], name=line["name"],
                                specification=f"{specification} mm", material=material, unit="台", quantity=int(quantity),
                                type="AE", discount="partial" if mixed_discount else True,
                                unitPrice=float(unit), amount=float(subtotal)))
            pending = any(p["source"] == "pending" for p in price_rows)
            if pending:
                details[-1]["pending"] = True
            price_audit[line["key"]] = dict(cabinetCents=int(base * 100), pending=pending, priceDetails=price_rows,
                                            cabinetDiscountedCents=int(cabinet_after_discount * 100),
                                            factor=item["factor"], attachments=components)
            if sales_mount.model(fields):
                price_audit[line["key"]]["finishedOptions"] = True
            if fields.get("doorLock", "stock") != "stock":
                price_audit[line["key"]]["doorLockDeltaCents"] = lock_delta
            total += subtotal
        except Problem as error:
            raise Problem(error.status, f"第 {line['number']} 项「{line['name']}」：{error.message}") from None
    return dict(quote=float(total), total=float(total), fixed=fixed, discounted=discounted,
                lines=details, accessories=accessories, priceAudit=price_audit)
