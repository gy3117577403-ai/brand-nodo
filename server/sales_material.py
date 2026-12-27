"""Read-only material breakdown for the selected sales product, in yuan per unit."""
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from hashlib import sha256
import json
from threading import Lock

import ae_delivery
import engineering_cabinet
import engineering_stock as stock
import price_library
import quote_bom
import sales_assembly
import sales_material_flat as flat
import sales_material_parts as parts
import sales_mount
import sales_supplies
from workspace_common import need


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
        # A new program starts a new cache. Include the engine stamp for in-place CAD updates.
        engine = root / ".nodo-draw/engineering/ae-cabinet/src/flats.py" if root else None
        if not engine or not engine.is_file():
            raise ValueError("AE 展开资源未连接，请稍后重试。")
        shape = json.dumps(spec, sort_keys=True, allow_nan=False).encode("utf-8")
        key = (str(root), engine.stat().st_mtime_ns, sha256(shape).digest())
        with self.lock:
            job = self.jobs.get(key)
            if job is None:
                # Bound both CPU and retained data. No SQLite connection crosses the thread boundary.
                if sum(not item.done() for item in self.jobs.values()) >= 4:
                    return None
                if len(self.jobs) >= 96:
                    del self.jobs[next(k for k, item in self.jobs.items() if item.done())]
                job = self.jobs[key] = self.pool.submit(flat.measure, spec, root)
            else:
                self.jobs.move_to_end(key)
            if not job.done():
                return None
            if job.exception():
                del self.jobs[key]
            return job.result()


_developments = Developments()


def _decimal(value):
    try:
        result = Decimal(str(value))
        if result.is_finite() and result > 0:
            return result
    except InvalidOperation:
        pass
    return None


def _grade(code, category):
    name = (code or "").strip().upper()
    # The engineering catalogue also accepts AISI and bare numbers. Never fold an L grade into a base grade.
    if category == "stainless":
        for grade in GRADES:
            if name.replace(" ", "") in (grade, grade[3:], "AISI" + grade[3:]):
                return grade
    return name


def _rate(db, company, board):
    """Respect explicit stock, grade and condition. Never use an adjacent gauge."""
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    matches = []
    category = board["category"]
    grade = _grade(board["grade"], category)
    for row in db.execute("SELECT * FROM price_catalog WHERE company=? AND kind='sheet' AND archived=0", (company,)):
        meta = price_library.metadata_for(row)
        price = _decimal(row["price"])
        if not price or meta.get("unit") != "kg" or (meta.get("effectiveFrom") or "") > today:
            continue
        label = meta.get("category")
        if label != stock.CATEGORIES[category] and not (category == "cold_rolled" and label == "碳钢"):
            continue
        code = _grade(meta.get("code"), category)
        condition = (meta.get("supplyCondition") or "").strip().casefold()
        if condition and condition != board.get("condition", "").strip().casefold():
            continue
        gauge = meta.get("thicknessMm")
        if gauge and _decimal(gauge) != _decimal(board["thickness"]):
            continue
        if code:
            # The sales catalogue uses SECC under carbon steel. This is never a galvanized rate.
            if code != grade and not (not grade and category == "cold_rolled" and label == "碳钢" and code == "SECC"):
                continue
        elif not gauge or category == "stainless":
            # Without a grade a common stainless rate cannot distinguish 304 from 316.
            continue
        if row["basis"] not in price_library.BASIS:
            continue
        rank = (row["basis"] == "业务价", bool(gauge), bool(code), bool(condition))
        matches.append((rank, price, row, meta))
    if not matches:
        return None, "缺少匹配的板材单价"
    top = max(match[0] for match in matches)
    winners = [match for match in matches if match[0] == top]
    if len(winners) != 1:
        return None, "板材单价有多条匹配，请核对价格库"
    rank, price, row, meta = winners[0]
    title = " · ".join(filter(None, ["板材价格库", meta.get("code") or meta["category"],
                                     meta["specification"] if meta.get("thicknessMm") else "不限厚度",
                                     row["basis"], meta.get("effectiveFrom")]))
    return dict(unitPrice=float(price), priceSource=title, reference=not rank[0],
                priceRevision=row["revision"]), ""


def _plate(db, company, board, cut, grade):
    assumed = board["category"] == "stainless" and not board.get("grade")
    board = dict(board, grade=grade if assumed else board.get("grade", ""), thickness=cut["thickness"])
    density = ae_delivery.material_density(board)
    row = dict(cut, grade=board["grade"] or board["material"], unit="件", density=density, amount=None,
               weight=None, reference=False, assumed=assumed, materialSource=board["materialSource"])
    if cut.get("review") or not density:
        return dict(row, issue=cut.get("review") or "请确认板材牌号和密度")
    # Bounding box of the actual developed face. Piercings are stock, never a deduction.
    length, width, gauge, qty, rho = (Decimal(str(v)) for v in
                                     (cut["length"], cut["width"], cut["thickness"], cut["quantity"], density))
    weight = length * width * gauge * rho * qty * LOSS / 1_000_000
    row["weight"] = float(weight)
    rate, issue = _rate(db, company, board)
    if issue:
        return dict(row, issue=issue)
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


def _standalone(db, company, fields, source):
    # A migrated item keeps its original group in the quote. Its live catalogue
    # kind determines whether this line contributes a material cost.
    need(len(quote_bom.selected(fields)) == 1, "独立附件需关联一个物料档案。")
    qty = quote_bom.numeric(fields.get("quantity"))
    need(qty and 0 < qty <= 10000 and qty.is_integer(), "请核对独立附件数量。")
    need(source and sales_mount.model(source), "请先核对关联的 AE 柜体。", 409)
    dimensions = {k: source.get(k) for k in ("width", "height", "depth", "baseHeight")}
    made = parts.calculate(db, company, dict(fields, **dimensions))
    return _result([], made, int(qty), fields["unit"], None, "独立附件")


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


def cabinet_context(db, company, qid, line, fields, *, include_mesh=False):
    """Resolve one selection and engineering revision for blanks, fittings and solid measurements."""
    need(sales_mount.model(fields) and fields.get("cabinetMaterial"), "请先选择 AE 柜体材质。")
    dims, qty = sales_assembly.dimensions(fields)
    prior = line["fields"]
    unchanged = (sales_assembly.same_configuration(fields, prior)
                 and fields.get("sheetStock") == prior.get("sheetStock")
                 and fields.get("catalogParts", {}) == prior.get("catalogParts", {}))
    if not unchanged and line.get("engineering") and line["engineering"]["state"] != "superseded":
        need(False, "选型与技术交接版本不同，请先核对工程变更。", 409)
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
        fields = prior
        picks = quote_bom.selected(fields)
        sheet = source.get("assembly")
        if not sales_supplies.matches_archive(sheet, fields, picks, dims, qty):
            sheet = None
        elif independent:
            sales_assembly.check_distinct({r["id"] for r in sheet["rows"]}, independent)
    else:
        assembly = sales_assembly.Assembly(db, company, fields)
        if unchanged and sales_assembly.bound(prior):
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


def preview(db, company, qid, line, fields, grade, cad_root, *, source=None, parts_only=False):
    need(grade is None or grade in GRADES, "请选择 SUS304 或 SUS316。")
    if fields["kind"] == "accessory":
        return _standalone(db, company, fields, source)
    cabinet = cabinet_context(db, company, qid, line, fields)
    spec, qty, fields, source = cabinet.spec, cabinet.quantity, cabinet.fields, cabinet.source
    sheet, picks = cabinet.sheet, cabinet.picks
    try:
        cuts = None if parts_only else _developments.get(spec, cad_root)
    except ValueError as exc:
        need(False, str(exc))
    if not parts_only and cuts is None:
        return {"pending": True}
    companions = ()
    if sheet is None:
        auxiliary = dict(supplyIssue="缺少与当前选型一致的技术装配清单，请核对生效模型。")
    else:
        ledger = sales_supplies.calculate(db, company, fields, sheet, picks, qty, revision=source.get("revision"))
        auxiliary = dict(supplies=ledger)
        companions = sales_supplies.companion_parts(ledger)
    made = parts.calculate(db, company, fields, companions=companions)
    if parts_only:
        # A quick verified BOM lookup must work even when development is unavailable.
        return dict(_result([], made, qty, "台", None, "自制件成本库"), complete=False, partsOnly=True, **auxiliary)
    lookup = {board["key"]: board for board in cabinet.boards()}
    choice = grade or GRADES[0]
    plates = [_plate(db, company, lookup["door" if cut["key"] == "door_right" else cut["key"]], cut, choice)
              for cut in cuts]
    origin = f"技术工作台 · 模型 V{source['revision']:02}" if spec.get("parameters") else "技术工作台 · 按本次选型展开"
    size = " × ".join(format(spec[k], "g") for k in ("width", "height", "depth"))
    return _result(plates, made, qty, "台", choice, origin, model=spec["model"], size=size, **auxiliary)
