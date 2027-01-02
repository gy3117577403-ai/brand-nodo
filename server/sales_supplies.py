"""Cabinet supplies and finished options from the verified AE installation."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json

import ae_delivery
import ae_fixings
import material_fittings
import material_standards as standards
import mount_stud_rule
import price_library
import sales_assembly
import sales_inner_cost
import sales_material_parts as parts


CENT = Decimal("0.01")
MOUNT_CODES = {material_fittings.AE_PROFILE["mountPlateRule"]["code"], mount_stud_rule.standard()["host"]}


def _money(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def _text(value):
    return format(value.normalize(), "f")


def matches_archive(sheet, fields, selected, dims, qty):
    """Bind the effective engineering BOM to this saved selection, not today's defaults."""
    if not isinstance(sheet, dict) or not sales_assembly.bound(fields) or sheet.get("warnings"):
        return False
    rows, spec = sheet.get("rows"), sheet.get("spec")
    if (not isinstance(rows, list) or not (rows or (sheet.get("configuration") or {}).get("processes"))
            or not isinstance(spec, dict) or sheet.get("units") != qty
            or any(spec.get(k) != value for k, value in dims.items())):
        return False
    try:
        for r in rows:
            if (_positive(r["perUnit"], "") * qty != _positive(r["quantity"], "")
                    or type(r["perUnit"]) not in (float, int) or not isinstance(r["id"], str)):
                return False
        optional = {p["id"]: p for p in selected}
        roots = {r["id"]: r for r in rows if not r["depth"]}
        if any(key not in roots or pick["version"] != roots[key]["modelVersion"]
               or pick["perUnit"] != roots[key]["perUnit"] for key, pick in optional.items()):
            return False
        saved = fields["salesAssembly"]
        if "innerHardware" in saved:
            # Reconcile actual installed quantities and lengths, not today's prices.
            def hardware(rows):
                return sorted((r["kind"], r["code"], r["perUnit"], r.get("lengthMm")) for r in rows)
            if hardware(saved["innerHardware"]) != hardware(sales_inner_cost.installed(sheet)):
                return False
        current = sales_assembly.rows_for_display(sheet, set(optional))
        snapshot = sales_assembly.configuration_snapshot(sheet)
        return (saved.get("doorLock", {}).get("value", "stock") == fields.get("doorLock", "stock")
                and saved.get("configuration") == snapshot.get("configuration")
                and saved.get("processes", []) == snapshot.get("processes", [])
                and sales_assembly._identity(saved["standard"]) == sales_assembly._identity(current))
    except (KeyError, TypeError, AttributeError, parts.Incomplete):
        return False


def _positive(value, issue):
    try:
        n = Decimal(str(value))
        if n.is_finite() and n > 0:
            return n
    except InvalidOperation:
        pass
    raise parts.Incomplete(issue)


def _usage(row, pick, spec):
    """The BOM's perUnit is already a per-cabinet number, never an order quantity."""
    amount = _positive(pick.get("perUnit"), "缺少每台用量")
    if row["measure"] == "piece":
        if amount % 1:
            raise parts.Incomplete("请核对计件用量")
        return amount, f'{_text(amount)} {row["unit"]}'

    rule = (pick.get("rule") or {}).get("qty") or {}
    rod = pick.get("rod") or {}
    length = rod.get("length", pick.get("lengthMm"))
    count = amount
    if rod.get("issue"):
        raise parts.Incomplete("请核对锁杆长度")
    if length is not None or "lengthMm" in pick or pick.get("code") in standards.AE_RODS or rod:
        length = _positive(length, "缺少单件长度")
    elif rule.get("type") == "length":
        # The technical rule has already converted its length and multiplicity
        # to metres. Recover the two operands only when they reproduce the BOM.
        axis = rule.get("axis")
        if axis not in ("width", "height", "depth", "perimeter") or not all(
                type(rule.get(k)) in (int, float) for k in ("offset", "value")):
            raise parts.Incomplete("请核对技术工作台的长度规则")
        span = 2 * (spec["width"] + spec["height"]) if axis == "perimeter" else spec[axis]
        length = _positive(Decimal(str(span)) + Decimal(str(rule["offset"])), "请核对单件长度")
        count = _positive(rule["value"], "请核对内部数量")
        if Decimal(str(standards.quantity(rule, spec, {}))) != amount:
            # A manual change in metres supersedes the original length rule.
            length, count = amount * 1000, Decimal(1)
    else:
        # A fixed or edited quantity in metres is one measured run. Do not
        # interpret a count of pieces as metres when its length is unknown.
        if pick.get("measure") != "metre" or pick.get("unit") not in ("米", "m"):
            raise parts.Incomplete("缺少单件长度")
        length, count = amount * 1000, Decimal(1)
    metres = length * count / 1000
    row.update(lengthMm=float(length), quantity=float(count), metres=float(metres))
    return metres, f'{_text(length)} mm × {_text(count)} ÷ 1000'


def _group(pick):
    code = pick.get("code")
    if code in standards.AE_RODS or code in standards.DOOR_LOCKS or pick.get("lockFollower"):
        return "门锁组件"
    if code in (ae_fixings.RING, ae_fixings.PLATE):
        return "吊装件"
    return pick.get("group") or "其他标配"


def foam_paths(foam, inner, length):
    """Display components of the measured path. The un-split length owns rounding."""
    if inner:
        return [dict(name="内门", mm=length)]
    if "left" in foam:
        return [dict(name=label, mm=foam.get(k)) for k, label in
                (("left", "左门"), ("right", "右门"), ("strip", "搭边"))]
    if foam.get("loops") == 2:
        return [dict(name=name, mm=foam.get("perDoor")) for name in ("左门", "右门")]
    return [dict(name="外门", mm=length)]


def _processes(configuration, linkage):
    """Use one signed measurement per installation, never the order-length or ring count."""
    foam = linkage.get("foam") or {}
    seen = set()
    for process in configuration.get("processes", ()):
        inner = bool(process.get("inner"))
        name = process["name"]
        if inner and not name.startswith("内门"):
            name = "内门 " + name
        run = dict(key="process:" + process["id"], group="内门配套" if inner else "密封件",
                   name=name, inner=inner, code="", specification=process["code"],
                   measure="metre", unit="套", perUnit=1, source="装配库 · 门板发泡轨迹")
        try:
            if inner in seen:
                raise parts.Incomplete("同一门板发泡轨迹重复，已暂停重复计价")
            seen.add(inner)
            if not inner and foam.get("issue"):
                raise parts.Incomplete("请核对发泡轨迹和长度")
            length = _positive(process.get("perUnit"), "请核对发泡轨迹和长度") * 1000
            if not inner and foam.get("perUnit") is not None and abs(
                    length - _positive(foam["perUnit"], "请核对发泡轨迹和长度")) > Decimal(".01"):
                raise parts.Incomplete("发泡取量与装配轨迹不一致，请核对")
            run["lengthMm"] = float(length)
            run["paths"] = foam_paths(foam, inner, float(length))
        except parts.Incomplete as exc:
            run.update(issue=str(exc), perUnit=None)
        yield run


def _kits(sheet):
    """Only positively identified hardware from installation plans. No inferred hole counts."""
    rules = [sheet.get("studRule") or mount_stud_rule.standard(),
             sheet.get("earthRule") or mount_stud_rule.earth_standard()]
    configuration = sheet.get("configuration")
    active_inner = bool((configuration or {}).get("innerOptions"))
    if active_inner:
        yield from sales_inner_cost.installed(sheet)
    # ae_sales.bind records the exact placement of a priced outer-door option.
    # Its controls entry can lack a code, but is still that same physical item.
    positioned = {(r["assemblyKit"], r["perUnit"]) for r in sheet["rows"]
                  if r.get("assemblyKit") and r.get("assemblyRole") and not r.get("depth")}
    for section, plan in ae_delivery.collect_kits(sheet):
        for i, kit in enumerate(plan.get("kits", ())):
            if section == "controls" and (kit.get("name"), kit.get("perUnit")) in positioned:
                continue
            if active_inner and section == "innerDoor" and kit.get("kind"):
                # The leaf's equipment is also mirrored on its post and in the kit summary.
                continue
            if not kit.get("perUnit") or kit.get("charged") is False or kit.get("charge") is False:
                continue
            if configuration is not None and kit.get("kind") == "foam":
                continue  # The inner-door process is also present on the installation drawing.
            name = kit["name"]
            code = kit.get("code", "")
            detail = kit.get("specification", "")
            for rule in rules:
                if rule.get("name") and name == f'{rule["name"]} {rule.get("code", "")}':
                    name, detail = rule["name"], rule["code"]
                    break
            inner = bool(kit.get("kind") and name.startswith("内门"))
            group = "配套紧固件" if section in ("structurePlan", "fixingPlan", "outfit") else "装配配套"
            if inner and kit["kind"] == "foam":
                detail, code = code, ""
            yield dict(key=f"kit:{section}:{i}", group="内门配套" if inner else group, inner=inner,
                       name=name, code=code, specification=detail, perUnit=kit["perUnit"],
                       unit=kit.get("unit", "套"), measure="metre" if kit.get("kind") == "foam" else "piece",
                       modelCode=kit.get("modelCode"), modelVersion=kit.get("modelVersion"),
                       modelAsset=kit.get("modelAsset"), lengthMm=kit.get("length"), owner=kit.get("owner"),
                       source="技术工作台 · 装配配套清单")

    if configuration is not None:
        # The strip is now an explicit stock row. Do not infer another strip
        # or another length of foam from the same placement on the door.
        yield from _processes(configuration, sheet.get("linkage") or {})
        return
    core = sheet.get("structurePlan") or {}
    strips = (core.get("panels") or {}).get("strips") or {}
    strip = core.get("doorStripRule") or {}
    if strips.get("points") and strip.get("code"):
        yield dict(key="panel:strip", name=strip["name"], code=strip["code"], group="门板配套",
                   unit="根", measure="piece", perUnit=len(strips["points"]), lengthMm=strips.get("length"),
                   specification=strip.get("material", ""), source="技术工作台 · 门安装条布置")

    linkage = sheet.get("linkage") or {}
    foam = linkage.get("foam") or {}
    rule = sheet.get("foamRule") or {}
    if not rule.get("name") or (linkage.get("settings") or {}).get("foam") is False:
        return
    if foam.get("issue") or not (foam.get("loops") or "left" in foam):
        yield dict(key="foam:pending", group="密封件", name=rule["name"], code="", issue="请核对发泡轨迹和长度",
                   specification=rule.get("code", ""), perUnit=None, measure="metre", unit="圈",
                   source="技术工作台 · 门板发泡轨迹")
        return
    # Older sheets may have only the individual runs. Sum before rounding a cabinet.
    length = foam.get("perUnit")
    if length is None:
        if "left" in foam and all(foam.get(k) for k in ("left", "right", "strip")):
            length = sum(Decimal(str(foam[k])) for k in ("left", "right", "strip"))
        elif "left" not in foam and foam.get("loops") and foam.get("perDoor"):
            length = Decimal(str(foam["perDoor"])) * foam["loops"]
    yield dict(key="foam:loop", group="密封件", name=rule["name"], code="",
               specification=rule.get("code", ""), perUnit=1, lengthMm=float(length) if length else None,
               paths=foam_paths(foam, False, float(length)) if length else [], measure="metre",
               unit="套", source="技术工作台 · 门板发泡轨迹")


def _match(pick, catalog, *, rate_only=False):
    """A kit can have a drawing code or just a signed name and specification."""
    code, name, spec = pick["code"], pick["name"], pick["specification"]
    if pick.get("inner"):
        name = name.removeprefix("内门").strip()
    matches = []
    for item in catalog.values():
        if any(pick.get(a) and pick[a] != item.get(b) for a, b in (
                ("modelCode", "modelCode"), ("modelVersion", "version"), ("modelAsset", "asset"))):
            continue
        if item.get("kind") == "assemblyRate" and (
                code or not spec or item["measure"] != pick["measure"]
                or item["name"] != name or item["specification"] != spec):
            continue
        if code:
            if code != item.get("code"):
                continue
            if pick.get("inner") and code in standards.GROUPS and spec in standards.VARIANTS:
                family = item.get("standardVariant") or standards.VARIANTS.get(item.get("specification"))
                if family != standards.VARIANTS[spec]:
                    continue
        elif not spec:
            # For an unspecified variant the caller still requires a single
            # compatible catalogue rate. Never prefer an arbitrary variant.
            if not name or item.get("name") != name or not item.get("selectable", True):
                continue
        elif not (item.get("name") == name and spec in (item.get("specification"), item.get("code"))
                  or item.get("name") == name + " " + spec):
            continue
        by_length = item.get("measure") == "metre"
        if (by_length and not rate_only and not pick.get("lengthMm")) or (not by_length and pick["measure"] == "metre"):
            continue
        if not by_length and item.get("unit") not in (pick["unit"], "件"):
            continue
        matches.append(item)
    return matches


def _purchase_rate(item, measure, today):
    if (item.get("effectiveFrom") or "") > today:
        raise parts.Incomplete("单价尚未生效")
    if item.get("price") in (None, ""):
        raise parts.Incomplete("待补单价")
    if item.get("basis") not in price_library.BASIS or not price_library.MONEY.fullmatch(str(item.get("price"))):
        raise parts.Incomplete("缺少每米单价" if measure == "metre" else "缺少单价")
    return _positive(item["price"], "缺少有效单价")


def foam_rate(db, company, rule):
    """Use the same active, unambiguous per-metre rate in the tree, BOM and cost ledger."""
    selector = dict(name=rule["name"], code="", specification=rule["code"], measure="metre")
    rows = db.execute("""SELECT id,kind,metadata,price,basis FROM price_catalog
                         WHERE company=? AND archived=0 AND kind IN ('auxiliary','accessory','assemblyRate')
                         AND json_extract(metadata,'$.name') IN (?,?)""",
                      (company, rule["name"], rule["name"] + " " + rule["code"]))
    catalog = {key: dict(json.loads(meta), kind=kind, price=price, basis=price_library.price_changes.unit_basis(kind, price, basis))
               for key, kind, meta, price, basis in rows}
    matches = _match(selector, catalog, rate_only=True)
    if len(matches) != 1 or matches[0]["kind"] not in ("auxiliary", "assemblyRate"):
        return None
    try:
        today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
        return str(_purchase_rate(matches[0], "metre", today))
    except parts.Incomplete:
        return None


def _installed_rows(sheet, selected, catalog):
    """Partition the charged BOM paths once by installation, never by stock family."""
    roots = {p["id"] for p in selected}
    parents = (sheet.get("configuration") or {}).get("parentItemIds") or {}
    seen = set()
    for part in sheet["rows"]:
        path = part.get("path") or part["id"]
        if path in seen or not part.get("charged", True) or part.get("mode") == "children":
            continue
        seen.add(path)
        item = catalog.get(part["id"]) or {}
        root = path.split("/", 1)[0]
        extra = root in roots or part.get("source") == "选配"
        # A separately billed non-standard follower can have its own root.
        # Its installation, not its make/buy classification, decides the ledger.
        if not extra and not part.get("standard"):
            visited = set()
            while root in parents and root not in visited:
                visited.add(root)
                root = parents[root]
                if root in roots:
                    extra = True
                    break
        if not extra and (part.get("code") in MOUNT_CODES or part.get("name") == "安装板" or item.get("name") == "安装板"):
            continue
        yield path, part, extra


def _picks(sheet, selected, catalog):
    installed = {r["id"] for r in sheet["rows"]}
    excluded = {p["id"] for p in selected}
    hinge = sheet.get("hingePlan") or {}
    joint = hinge.get("joint") or {}
    for path, part, extra in _installed_rows(sheet, selected, catalog):
        if extra:
            continue
        pick = dict(part, key="bom:" + path, group=_group(part),
                    source="技术工作台 · " + (part.get("source") or "装配清单"))
        if (joint and hinge.get("count") and part.get("code") == joint["rule"]["fixedCode"]
                and not any(p.get("code") == joint["rule"]["tubeCode"] for p in sheet["rows"])):
            pick["companions"] = f'动铰链管、铰链插销各 {hinge["count"]:g} 根，随铰链配套'
        yield pick, catalog.get(part["id"])

    for kit in _kits(sheet):
        if kit.get("owner") in excluded or kit["code"] in MOUNT_CODES or kit["name"] == "安装板":
            continue
        matches = _match(kit, catalog)
        if len(matches) == 1:
            item, = matches
            # An inner door can use the very same lock/rod as the outer door.
            # Those are separate installations even when the catalogue IDs match.
            if item.get("name") == "安装板" or item["id"] in installed and not (kit.get("inner") or kit.get("owner")):
                continue
            if kit["measure"] == "metre" and item["kind"] not in ("auxiliary", "assemblyRate"):
                kit["issue"] = "发泡条需使用每米单价，请核对价档"
            kit.update(id=item["id"], code=item.get("code", ""), measure=item.get("measure") or "piece")
            yield kit, item
        else:
            if matches:
                kit["issue"] = "存在多个匹配价档，请核对规格"
            yield kit, None


def _price(pick, item, sheet, fields, library, bindings, today):
    row = {k: pick[k] for k in ("key", "id", "name", "group", "code", "specification", "unit", "source", "companions")
           if k in pick}
    row.update(measure=pick.get("measure") or "piece", quantity=pick["perUnit"], amount=None, reference=False)
    if pick["key"].startswith("inner:"):
        if pick.get("lengthMm"):
            row["lengthMm"] = pick["lengthMm"]
        if item:
            row.update(specification=item.get("specification", ""), unit=item["unit"])
    try:
        if pick.get("issue"):
            raise parts.Incomplete(pick["issue"])
        if item:
            if item["kind"] == "accessory" and parts.inner_part(sheet, pick, item):
                # Keep the actual formed size on the ledger, but verify the original binding.
                pick = dict(pick, specification=item["specification"])
            if pick["key"].startswith(("bom:", "purchase:")) and (pick["unit"] != item.get("unit") or
                    pick.get("specification") != item.get("specification") and not pick.get("coverSizes")
                    and pick.get("assemblyRole") not in ("cover", "base")):
                raise parts.Incomplete("当前价档与装配规格不符")
            if any(pick.get(a) and pick[a] != item.get(b) for a, b in
                   (("code", "code"), ("modelVersion", "version"), ("modelCode", "modelCode"),
                    ("modelAsset", "asset"), ("measure", "measure"))):
                raise parts.Incomplete("当前价档与装配规格不符")
            row.update(priceRevision=item["revision"])
            if item["kind"] == "assemblyRate":
                row["rateOnly"] = True
        usage, operands = _usage(row, pick, sheet["spec"])
        row["formula"] = operands + (" × 每米单价" if row["measure"] == "metre" else " × 单价")
        if pick.get("paths"):
            row["paths"] = pick["paths"]
            row["formula"] = f'每米单价 × {_text(usage)} 米'
        if not item:
            raise parts.Incomplete("待补单价")
        if item["kind"] == "accessory" and pick["key"].startswith("purchase:"):
            identity = dict(perUnit=pick["perUnit"], modelVersion=pick.get("modelVersion"))
            unit, breakdown, basis = parts.finished_unit(identity, item, library, bindings.get(item["id"]), fields)
            amount = _money(unit * usage)
            row.update(priceSource=basis, reference=bool(breakdown), unitPrice=float(unit),
                       costComponents=breakdown, amount=float(amount),
                       formula=f'{operands} × {_text(unit)} = {amount:.2f} 元')
        elif item["kind"] == "accessory" and parts.fixed_post(item, item.get("price"), bindings.get(item["id"])):
            row.update(priceSource="内门立柱 · 已计入自制件", amount=0, formula="随套计价")
        elif item["kind"] == "accessory":
            # Use the signed catalogue identity, not the material name inferred
            # by the technical renderer. The full manufactured rate is never added.
            identity = dict(perUnit=pick["perUnit"], modelVersion=pick.get("modelVersion"))
            if pick["key"].startswith("bom:"):
                identity.update({k: pick[k] for k in ("code", "name", "unit", "specification") if k in pick})
            row["priceSource"] = "自制件成本库"
            result = parts.supply_components(identity, item, library, bindings.get(item["id"]), fields)
            unit = result["baseUnit"]
            base, spray = _money(unit * usage), _money(result["sprayUnit"] * usage)
            row.update(priceSource=f'自制件成本库 · 第 {result["ruleId"]} 行', reference=True,
                       priceRevision=None, unitPrice=float(unit + result["sprayUnit"]), baseAmount=float(base),
                       formula=f'{result["formula"]}，{operands} × {_text(unit)} = {base:.2f} 元',
                       amount=float(base + spray))
            if result["sprayUnit"]:
                row.update(sprayAmount=float(spray), sprayFormula=(
                    f'{result["sprayFormula"]}，{operands} × {_text(result["sprayUnit"])} = {spray:.2f} 元'))
        else:
            basis = item.get("basis")
            row["priceSource"] = ("装配库 · 标配单价" if item["kind"] == "assemblyRate" else "价格库 · 采购件")
            unit = _purchase_rate(item, row["measure"], today)
            base = _money(unit * usage)
            formula = (f'{_text(unit)} 元/米 × {_text(usage)} 米 = {base:.2f} 元'
                       if row["measure"] == "metre" else f'{operands} × {_text(unit)} = {base:.2f} 元')
            row.update(reference=basis != "业务价", unitPrice=float(unit), baseAmount=float(base),
                       formula=formula, amount=float(base))
    except parts.Incomplete as exc:
        row["issue"] = str(exc)
    return row


def companion_parts(ledger):
    """Give the materials ledger only additional physical kits, in catalogue units.

    The standard/optional rows are already present in the sales selection. A
    linked kit may move from purchasing to in-house production independently.
    """
    for row in ledger["rows"]:
        if row.get("id") and not row.get("rateOnly") and not row["key"].startswith("bom:"):
            amount = row.get("metres") if row["measure"] == "metre" else row["quantity"]
            if amount:
                source = {"installation": row["key"], "label": row["name"]} if row["key"].startswith("inner:") else {}
                yield dict(id=row["id"], perUnit=amount, **source)


def current_catalog(db, company, *, item=None):
    # Standalone lines only need their one stable catalogue ID. For a cabinet
    # the assembly kits also need to be matched by code and specification.
    sql = ("SELECT id,kind,metadata,price,basis,revision FROM price_catalog "
           "WHERE company=? AND archived=0 AND kind IN ('auxiliary','accessory','assemblyRate')")
    rows = db.execute(sql + " AND id=?", (company, item)) if item else db.execute(sql, (company,))
    return {key: dict(json.loads(meta), id=key, kind=kind, price=price, basis=price_library.price_changes.unit_basis(kind, price, basis), revision=version)
            for key, kind, meta, price, basis, version in rows}


def _ledger(rows, quantity, source):
    amounts = [Decimal(str(row["amount"])) for row in rows if row["amount"] is not None]
    complete = bool(amounts) and len(amounts) == len(rows)
    return dict(rows=rows, quantity=quantity, subtotal=float(sum(amounts)) if amounts else None,
                total=float(sum(amounts) * quantity) if complete else None,
                complete=complete, trial=any(row["reference"] for row in rows), source=source)


def calculate(db, company, fields, sheet, selected, quantity, *, revision=None, catalog=None, formulas=None):
    """Reprice only the installed, chargeable parts at this company's current cost rates."""
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    if catalog is None:
        catalog = current_catalog(db, company)
    library, bindings = formulas or parts.cost_book(db, company)
    rows = [_price(pick, item, sheet, fields, library, bindings, today)
            for pick, item in _picks(sheet, selected, catalog)]
    source = f"技术工作台 · 模型 V{revision:02}" if revision else "技术工作台 · 当前装配清单"
    return _ledger(rows, quantity, source)


def _selected_installations(sheet, selected, standalone, catalog):
    """The same item can be installed under two parents, or in an automatic kit and as an option."""
    if standalone:
        for pick in selected:
            yield pick["id"], dict(pick, perUnit=1), pick
        return
    roots = {p["id"]: p for p in selected}
    sheet = sheet or {"rows": []}
    # A parent billed via its children still counts as an installed selection.
    seen = {part.get("path") or part["id"] for part in sheet["rows"]}
    for path, part, extra in _installed_rows(sheet, selected, catalog):
        if extra:
            yield path, part, roots.get(path)
    for key in roots.keys() - seen:
        yield key, dict(roots[key], issue="缺少与选型一致的装配用量"), roots[key]


def option_row(fields, sheet, path, part, saved, catalog, formulas, source, group, today):
    """Shared by the live cost ledger and new sales audit entries. No selling rate enters this row."""
    library, bindings = formulas
    key = part["id"]
    item = catalog.get(key)
    kind = (item or part).get("kind")
    # A frozen sales revision is evidence of the selected specification, never a cost rate.
    pick = {k: (item or {}).get(k, "") for k in ("name", "code", "unit", "measure", "specification")}
    pick.update(part, key="purchase:" + path, source=source, group=group)
    if not item:
        pick["issue"] = "附件档案不存在或已停用"
    elif saved and any(k in saved and saved[k] != item.get(k) for k in
                       ("code", "name", "unit", "measure", "specification", "version")):
        pick["issue"] = "当前附件与选用规格不符"
    row = _price(pick, item, sheet or {"spec": {}}, fields, library, bindings, today)
    if fitted := sales_assembly.canopy_spec(sheet, key):
        row.update(specification=fitted, fittedSpec=fitted)
    elif pick.get("code") in (material_fittings.AE_PROFILE["outfitCodes"][k] for k in ("weld", "slope")):
        # A standalone item has a cabinet reference, but no installed geometry on its own line.
        if fields.get("width") and fields.get("depth"):
            row["specification"] = f'配套柜宽 {fields["width"]} × 柜深 {fields["depth"]} mm'
    row["stockKind"] = kind
    return row


def purchases(fields, sheet, selected, catalog, quantity, *, supplies=None, standalone=False, formulas=None):
    """Finished options and separately billed descendants, once per installation."""
    source = "独立附件" if standalone else (supplies or {}).get("source", "技术工作台 · 选配清单")
    group = "独立附件" if standalone else "随柜选配"
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    excluded = [dict(row, group="辅材已计" if row["amount"] is not None else "辅材待补")
                for row in (supplies or {}).get("rows", ())
                if catalog.get(row.get("id"), {}).get("kind") == "auxiliary"]
    rows = []
    for path, part, saved in _selected_installations(sheet, selected, standalone, catalog):
        rows.append(option_row(fields, sheet, path, part, saved, catalog, formulas or ({}, {}), source, group, today))
    return dict(_ledger(rows, quantity, source), excluded=excluded, finishedOptions=True)
