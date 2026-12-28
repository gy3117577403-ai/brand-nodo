"""Compute sales prices from cabinet face prices and approved accessory prices."""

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
    label = "辅材" if meta.get("supplySource") else price_library.MODEL_LABELS[kind]
    need(price is not None, f"「{part['name']}」缺少销售价。请联系管理员在{label}库补价，或移除此附件后重新计算。")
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


def _selected_sale(db, company, kind, part):
    # Only use this with saved or freshly resolved picks. A client-supplied
    # assemblyScope, price or basis never survives the catalogue resolver.
    if not part.get("assemblyScope"):
        return catalog_sale(db, company, kind, part)
    need(part.get("price") is not None and part.get("basis") == "业务价",
         f"{price_library.MODEL_LABELS[kind]}「{part['name']}」暂无可用于报价的业务价。")
    record = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?", (company, part["id"])).fetchone()
    return Decimal(part["price"]), json.loads(record["metadata"]).get("category", "") if record else ""


def check_catalog_sales(db, company, fields):
    sales_inner_cost.billable(fields.get("salesAssembly", {}), fields.get("innerEquipment"))
    for kind, parts in fields.get("catalogParts", {}).items():
        for part in parts:
            _selected_sale(db, company, kind, part)


def attachment_groups(db, company, line, fields, factor):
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
    for row in sales_inner_cost.billable(cabinet.get("salesAssembly", {}), cabinet.get("innerEquipment")):
        # This fitting belongs to this leaf, even if another installation shares its SKU.
        amount = Decimal(row["saleCents"]) / 100
        count = Decimal(str(row["perUnit"]))
        length = f'{row["lengthMm"]:g} mm' if row.get("lengthMm") else ""
        part = dict(id="inner-" + row["kind"] + "-" + row["id"], type="内门配套", name=row["name"],
                    specification=" · ".join(filter(None, (row.get("specification"), length))), unit=row["unit"])
        yield part, amount / count, count, False, amount
    for kind, original in ((k, p) for k in price_library.MODEL_KINDS for p in picks.get(k, [])):
        part = {**original, "type": price_library.MODEL_LABELS[kind]}
        name = part["name"]
        sale, category = _selected_sale(db, company, kind, part)
        description = " ".join((category, name, part["code"]))
        eligible = (category != "其他附件" and "填充安装板" not in description and "安装板单发" not in description
                    and any(token in description for token in DISCOUNTED_ACCESSORIES))
        unit = money(sale)
        per_unit = Decimal(str(part["perUnit"]))
        yield part, unit, per_unit, eligible, money(money(unit * factor) * per_unit) if eligible else money(unit * per_unit)


def standalone_accessory_price(db, company, fields):
    parts = [(kind, part) for kind, items in fields.get("catalogParts", {}).items() for part in items]
    if parts:
        need(len(parts) == 1, "独立附件每行只能选择一个目录规格。")
        return money(catalog_sale(db, company, *parts[0], matched=bool(fields.get("accessorySource")))[0])
    raw = fields.get("accessoryFacePrice", "")
    need(ACCESSORY_FACE_PRICE.fullmatch(raw), "请填写独立附件的销售面价单价，最多保留两位小数。")
    return money(Decimal(raw))


def standalone_quote_row(db, company, line, fields, factor):
    quantity = positive_field(fields, "quantity", "数量")
    need(quantity == int(quantity), "独立附件数量须为正整数。")
    need(fields["model"] and fields["unit"], "请填写独立附件的规格型号和单位。")
    face = standalone_accessory_price(db, company, fields)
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


def lock_delta_cents(db, company, prior, fields):
    """Price the replacement once inside cabinet face value, before the cabinet discount."""
    if fields.get("doorLock", "stock") == "stock":
        return 0
    # Only a server-saved snapshot can pin the amount. Client projections are untrusted.
    frozen = prior.get("salesAssembly", {}).get("doorLock", {})
    if (frozen.get("value") == fields["doorLock"] and type(frozen.get("deltaCents")) is int
            and sales_assembly.same_configuration(fields, prior)):
        return frozen["deltaCents"]
    groups = sales_assembly.door_lock_groups(db, company, fields)
    cents = sales_lock_prices.freeze(db, company, groups)["deltaCents"]
    need(cents is not None, "门锁或配套锁杆缺少销售价和参考价，请联系管理员补价后再报价。")
    return cents


def calculate_sales(db, company, checked_rows):
    records = face_rows()
    fixed, discounted, details, accessories = [], [], [], []
    price_audit = {}
    total = Decimal(0)
    for line, item in checked_rows:
        try:
            fields = item.get("fields")
            need(isinstance(fields, dict), "报价字段无效。")
            if fields.get("kind") == "accessory":
                subtotal, row = standalone_quote_row(db, company, line, fields, item["factor"])
                details.append(row)
                matched = [part for group in fields.get("catalogParts", {}).values() for part in group]
                cost = matched[0].get("price") if len(matched) == 1 else None
                price_audit[line["key"]] = dict(
                    costCents=int(money(Decimal(str(cost))) * 100) if cost is not None else None,
                    standalone=True, discountable=row["discount"], cabinetCents=round(row["unitPrice"] * 100),
                    cabinetDiscountedCents=int(subtotal * 100 / row["quantity"]),
                    factor=item["factor"] if row["discount"] else 1, attachments=[]
                )
                (discounted if row["discount"] else fixed).append(
                    dict(lineId=line["key"], name=line["name"], specification=row["specification"], amount=float(subtotal))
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
            lock_delta = lock_delta_cents(db, company, line["fields"], fields)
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
            for part, price, per_unit, eligible, amount in attachment_groups(db, company, line, fields, factor):
                attachment_total = amount * quantity
                usage = f"每台 {format(per_unit.normalize(), 'f')} {part['unit']}"
                (discounted if eligible else fixed).append(dict(
                    lineId=line["key"], name=part["name"],
                    specification=" · ".join(filter(None, (part["specification"], usage))),
                    amount=float(attachment_total),
                ))
                accessories.append(dict(id=line["key"] + ":" + part["id"], lineId=line["key"], name=part["name"],
                                        specification=part["specification"], price=float(price), type=part["type"],
                                        **({"perUnit": float(per_unit)} if part["id"].startswith("inner-") else {})))
                original = money(price * per_unit)
                unit += original
                components.append(dict(id=part["id"], name=part["name"], specification=part["specification"],
                                       amountCents=int(original * 100), discountedCents=int(amount * 100),
                                       costCents=(int(money(Decimal(str(part["price"])) * per_unit) * 100)
                                                  if part.get("price") is not None else None),
                                       discountable=eligible))
                subtotal += attachment_total
                mixed_discount |= not eligible
            details.append(dict(id=line["key"], number=line["number"], name=line["name"],
                                specification=f"{specification} mm", material=material, unit="台", quantity=int(quantity),
                                type="AE", discount="partial" if mixed_discount else True,
                                unitPrice=float(unit), amount=float(subtotal)))
            price_audit[line["key"]] = dict(cabinetCents=int(base * 100),
                                            cabinetDiscountedCents=int(cabinet_after_discount * 100),
                                            factor=item["factor"], attachments=components)
            if fields.get("doorLock", "stock") != "stock":
                price_audit[line["key"]]["doorLockDeltaCents"] = lock_delta
            total += subtotal
        except Problem as error:
            raise Problem(error.status, f"第 {line['number']} 项「{line['name']}」：{error.message}") from None
    return dict(quote=float(total), total=float(total), fixed=fixed, discounted=discounted,
                lines=details, accessories=accessories, priceAudit=price_audit)
