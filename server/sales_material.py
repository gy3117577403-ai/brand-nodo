"""Read-only material breakdown for the selected sales product, in yuan per unit."""
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
from threading import Lock

import engineering_cabinet
import engineering_stock as stock
import sheet_rates
import quote_bom
import sales_assembly
import sales_coating
import sales_freight
import sales_material_flat as flat
import sales_material_parts as parts
import sales_measure_cache as measurements
import sales_mount
import sales_supplies
from workspace_common import Problem, need


CENT = Decimal("0.01")
LOSS = Decimal("1.2")
GRADES = ("SUS304", "SUS316")


class Developments:
    """Single flight per exact geometry. Never cache prices, quantities or a quote response."""

    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="sales-flat")
        self.jobs = OrderedDict()
        self.lock = Lock()

    def get(self, spec, root):
        engine = root / ".nodo-draw/engineering/ae-cabinet/src/flats.py" if root else None
        if not engine or not engine.is_file():
            raise ValueError("AE 展开资源未连接，请稍后重试。")
        spec = deepcopy(spec)
        try:
            params = flat._parameters(spec)
        except Problem as exc:
            raise ValueError(exc.message) from exc
        except (KeyError, TypeError, AttributeError, OverflowError) as exc:
            raise ValueError("请核对本版选型和板材参数。") from exc
        # The effective bend, gauge, brace and door geometry determines the blank.
        # The same cabinet may have a different quantity, finish or lock price.
        shape = [bool(spec.get("parameters")), spec.get("doorHinge"), measurements.geometry(params)]
        return measurements.lookup("flat", root, shape, lambda: flat.measure(spec, root),
                                   jobs=self.jobs, lock=self.lock, pool=self.pool, limit=96)


_developments = Developments()


def _rate(db, company, board, rates=None):
    if rates is None:
        rates = sheet_rates.load(db, company)
    return sheet_rates.resolve(rates, board["grade"], category=stock.CATEGORIES[board["category"]],
                               condition=board.get("condition", ""))


def _plate(db, company, board, cut, grade, rates=None):
    assumed = board["category"] == "stainless" and not board.get("grade")
    board = dict(board, grade=grade if assumed else board.get("grade", ""))
    row = dict(cut, grade=board["grade"] or board["material"], unit="件", amount=None,
               weight=None, reference=False, assumed=assumed, materialSource=board["materialSource"])
    if cut.get("review"):
        return dict(row, issue=cut["review"])
    if rates is None:
        rates = sheet_rates.load(db, company)
    # Resolve plain sales categories against the live grade without overriding
    # explicit engineering grades or changing the material displayed on old orders.
    if not board["grade"]:
        default = {"cold_rolled": "SECC", "galvanized": "SGCC"}.get(board["category"])
        if default and any(sheet_rates.identity(meta)[:2] == (stock.CATEGORIES[board["category"]], default)
                           for meta, *_ in rates):
            board["grade"] = default
    rate, issue = _rate(db, company, board, rates)
    if issue:
        # Missing yuan/kg must not erase a known kg value. Only a single,
        # effective density of the exact stock and supply condition is usable.
        category, code = stock.CATEGORIES[board["category"]], sheet_rates.grade(board["grade"])
        condition = (board.get("condition") or "").strip().casefold()
        densities = {meta["density"] for meta, *_ in rates
                     if sheet_rates.identity(meta) in ((category, code, ""), (category, code, condition))}
        if len(densities) != 1 or None in densities:
            return dict(row, issue=issue)
        density, = densities
    else:
        density = rate["density"]
    # Bounding box of the actual developed face. Piercings are stock, never a deduction.
    length, width, gauge, qty, rho = (Decimal(str(v)) for v in
                                     (cut["length"], cut["width"], cut["thickness"], cut["quantity"], density))
    weight = length * width * gauge * rho * qty * LOSS / 1_000_000
    row["weight"] = float(weight)
    if issue:
        return dict(row, issue=issue, density=density)
    amount = (weight * Decimal(str(rate["unitPrice"]))).quantize(CENT, rounding=ROUND_HALF_UP)
    return dict(row, **rate, amount=float(amount))


def _subtotal(items):
    # No rows means this group is not used. Never turn a completely missing group into zero.
    amounts = [Decimal(str(row["amount"])) for row in items if row["amount"] is not None]
    return float(sum(amounts, Decimal(0)).quantize(CENT, rounding=ROUND_HALF_UP)) if amounts else None


def _result(plates, made, quantity, unit, grade, source, **context):
    rows = [*plates, *made]
    subtotal = _subtotal(rows)
    complete = bool(rows) and all(row["amount"] is not None for row in rows)
    reference = any(row["reference"] or row.get("assumed") for row in rows)
    changeable = any(row.get("assumed") for row in plates)
    return dict(plates=plates, parts=made, plateSubtotal=_subtotal(plates), partSubtotal=_subtotal(made),
                quantity=quantity, unit=unit, subtotal=subtotal, complete=complete, trial=reference,
                total=float(Decimal(str(subtotal)) * quantity) if subtotal is not None else None,
                grade=grade if changeable else None, source=source, lossPercent=int((LOSS - 1) * 100), **context)


def standalone_quantity(fields):
    selected = quote_bom.selected(fields)
    need(len(selected) == 1 and selected[0].get("perUnit") == 1, "独立附件需关联一个物料档案。")
    qty = quote_bom.numeric(fields.get("quantity"))
    need(qty and 0 < qty <= 10000 and qty.is_integer(), "请核对独立附件数量。")
    return int(qty)


def _standalone_result(fields, components):
    from sales_estimate_cache import for_quantity
    qty = standalone_quantity(fields)
    return _result([], components["made"], qty, fields["unit"], None, "独立附件",
                   purchases=for_quantity(components["purchases"], qty), freight=components["freight"])


def _standalone(db, company, fields, source, book=None):
    # Keep the saved line intact. Its own quantity multiplies a single finished
    # option, sized from the related cabinet, never the cabinet quantity.
    standalone_quantity(fields)
    need(source and sales_mount.model(source), "请先核对关联的 AE 柜体。", 409)
    components = book.data.get("parts") if book else None
    if components is None:
        selected = quote_bom.selected(fields)
        catalog = sales_supplies.current_catalog(db, company, item=selected[0]["id"])
        dimensions = {k: source.get(k) for k in ("width", "height", "depth", "baseHeight")}
        purchases = sales_supplies.purchases(dict(fields, **dimensions), None, selected, catalog, 1,
                                             standalone=True, formulas=parts.cost_book(db, company))
        components = dict(made=[], purchases=purchases,
                          freight=sales_freight.calculate(db, company, None, selected, catalog, standalone=True))
        if book:
            book.put("parts", components)
    return _standalone_result(fields, components)


@dataclass
class Cabinet:
    spec: dict
    quantity: int
    fields: dict
    source: dict
    sheet: dict | None
    picks: list

    def boards(self):
        parameters = self.spec.get("parameters")
        if parameters:
            return stock.rows(parameters["materials"], parameters["thickness"], self.spec.get("sheetStock", {}),
                              double=self.spec["model"] == "AE-202")
        return engineering_cabinet.cabinet_specs(None, dict(self.spec, kind="cabinet"))["boards"]


def check_handoff(line, fields):
    prior = line["fields"]
    unchanged = (sales_assembly.same_configuration(fields, prior)
                 and fields.get("sheetStock") == prior.get("sheetStock")
                 and fields.get("catalogParts", {}) == prior.get("catalogParts", {}))
    if not unchanged and line.get("engineering") and line["engineering"]["state"] != "superseded":
        need(False, "选型与技术交接版本不同，请先核对工程变更。", 409)
    return unchanged


def cabinet_context(db, company, qid, line, fields, *, include_mesh=False):
    """Resolve one selection and engineering revision for blanks, fittings and solid measurements."""
    need(sales_mount.model(fields) and fields.get("cabinetMaterial"), "请先选择 AE 柜体材质。")
    dims, qty = sales_assembly.dimensions(fields)
    prior = line["fields"]
    unchanged = check_handoff(line, fields)
    spec = dict(dims, doorHinge=dims["hinge"], **{k: fields[k] for k in
                ("sheetStock", "cabinetMaterial", "mountMaterial", "doorLock") if k in fields})
    spec["material"] = fields["material"]
    source = {}
    try:
        parameters = flat.archive(db, qid, line, spec, source=source, include_mesh=include_mesh) if unchanged else None
    except ValueError as exc:
        need(False, str(exc))
    independent = sales_assembly.independent_parts(db, qid, line["key"])
    if parameters:
        spec["parameters"] = parameters
        source["task"] = (line.get("engineering") or {}).get("id")
        fields = prior
        picks = quote_bom.selected(fields)
        sheet = source.get("assembly")
        if not sales_supplies.matches_archive(sheet, fields, picks, dims, qty):
            sheet = None
        elif independent:
            sales_assembly.check_distinct({r["id"] for r in sheet["rows"]}, independent)
    else:
        frozen = prior["salesAssembly"] if unchanged and sales_assembly.bound(prior) else None
        assembly = sales_assembly.Assembly(db, company, fields, frozen=frozen)
        if frozen:
            sheet = sales_assembly.verified_selection(assembly, prior)
            fields = prior
            picks = sales_assembly.installation_picks(assembly, quote_bom.selected(fields))
        else:
            picks = sales_assembly.installation_picks(assembly, quote_bom.selected(fields))
            for pick in picks:
                assembly.require_sale(pick, prior)
            sheet = assembly.check(picks)
            fields = dict(fields, salesAssembly=assembly.snapshot(sheet, picks, None))
        if independent:
            sales_assembly.check_independent(assembly, picks, independent, sheet=sheet)
    return Cabinet(spec, qty, fields, source, sheet, picks)


def _components(db, company, cabinet):
    companions = ()
    formulas = parts.cost_book(db, company)
    catalog = sales_supplies.current_catalog(db, company)
    if cabinet.sheet is None:
        auxiliary = dict(supplyIssue="缺少与当前选型一致的技术装配清单，请核对生效模型。")
    else:
        ledger = sales_supplies.calculate(db, company, cabinet.fields, cabinet.sheet, cabinet.picks,
                                          cabinet.quantity, revision=cabinet.source.get("revision"),
                                          catalog=catalog, formulas=formulas)
        auxiliary = dict(supplies=ledger)
        companions = sales_supplies.companion_parts(ledger)
    auxiliary["purchases"] = sales_supplies.purchases(
        cabinet.fields, cabinet.sheet, cabinet.picks, catalog, cabinet.quantity,
        supplies=auxiliary.get("supplies"), formulas=formulas)
    auxiliary["freight"] = sales_freight.calculate(
        db, company, cabinet.sheet, cabinet.picks, catalog, supplies=auxiliary.get("supplies"),
        revision=cabinet.source.get("revision"), task=cabinet.source.get("task"))
    return dict(made=parts.calculate(db, company, cabinet.fields, companions=companions, sheet=cabinet.sheet,
                                     selected=cabinet.picks, catalog=catalog, formulas=formulas),
                auxiliary=auxiliary)


def _summary(components, qty, blanks=None, plates=None, grade=None, coating=None, setting=None):
    from sales_estimate_cache import for_quantity
    auxiliary = dict(components["auxiliary"])
    for category in ("supplies", "purchases"):
        if category in auxiliary:
            auxiliary[category] = for_quantity(auxiliary[category], qty)
    if blanks is None:
        return dict(_result([], components["made"], qty, "台", None, "自制件成本库"),
                    complete=False, partsOnly=True, **auxiliary)
    spray = dict(for_quantity(coating, qty), version=(setting or {}).get("version", 0))
    return _result(plates, components["made"], qty, "台", grade, blanks["source"], model=blanks["model"],
                   size=blanks["size"], coating=spray, **auxiliary)


def stored(book):
    if book.fields.get("kind") == "accessory":
        return _standalone_result(book.fields, book.data["parts"])
    _, qty = sales_assembly.dimensions(book.fields)
    data = book.data
    return _summary(data["parts"], qty, data["blanks"], data["plates"], book.grade,
                    data["coating"], book.mode)


def preview(db, company, qid, line, fields, grade, cad_root, *, source=None, parts_only=False, book=None):
    need(grade is None or grade in GRADES, "请选择 SUS304 或 SUS316。")
    if fields["kind"] == "accessory":
        return _standalone(db, company, fields, source, book)
    choice = grade or GRADES[0]
    _, qty = sales_assembly.dimensions(fields)
    assembly_fields = book.assembly_fields if book else fields
    cached = book.data if book else {}
    cabinet = None
    components = cached.get("parts")
    if components is None:
        cabinet = cabinet_context(db, company, qid, line, assembly_fields)
        components = _components(db, company, cabinet)
        if book:
            book.put_parts(components, cabinet.sheet)
    if parts_only:
        return _summary(components, qty)
    blanks = cached.get("blanks")
    if blanks is None:
        # Only the validated input to a regular drawing is needed while it is unfolding.
        # Never retain a reference mesh or a full engineering archive in the sales ledger.
        context = cached.get("geometry")
        if not context:
            cabinet = cabinet or cabinet_context(db, company, qid, line, assembly_fields)
            spec = cabinet.spec
            origin = (f"技术工作台 · 模型 V{cabinet.source['revision']:02}" if spec.get("parameters")
                      else "技术工作台 · 按本次选型展开")
            context = dict(spec=spec, boards=cabinet.boards(), source=origin)
            if book and not spec.get("parameters"):
                book.put("geometry", context)
        spec = context["spec"]
        try:
            cuts = _developments.get(spec, cad_root)
        except ValueError as exc:
            need(False, str(exc))
        if cuts is None:
            return dict(pending=True, partial=_summary(components, qty)) if book else {"pending": True}
        size = " × ".join(format(spec[k], "g") for k in ("width", "height", "depth"))
        blanks = dict(cuts=cuts, boards=context["boards"], model=spec["model"], size=size, source=context["source"])
        if book:
            book.put("blanks", blanks)
    plates = cached.get("plates")
    if plates is None:
        lookup = {board["key"]: board for board in blanks["boards"]}
        rates = sheet_rates.load(db, company)
        plates = [_plate(db, company, lookup["door" if cut["key"] == "door_right" else cut["key"]],
                         cut, choice, rates) for cut in blanks["cuts"]]
        if book:
            book.put("plates", plates)
    setting = line.get("coatingSetting", {})
    coating = cached.get("coating")
    if coating is None:
        coating = sales_coating.calculate(db, company, blanks["cuts"], fields.get("finish"), setting, qty, blanks["source"],
                                          fields.get("surfaceRates"))
        if book:
            book.put("coating", coating)
    return _summary(components, qty, blanks, plates, choice, coating, setting)
