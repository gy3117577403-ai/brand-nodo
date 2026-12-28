"""Per-cabinet labor from the selected AE rate card and machined technical solids."""
from decimal import Decimal, ROUND_HALF_UP
import math

import ae_delivery
import sales_labor_cad
import sales_material
import sales_mount
from workspace_common import need


# (yuan per cabinet, yuan per kg). JA/JE are explicit costing choices only.
RATES = {
    "JA": {"steel": ("66.2737", "4.507871"), "stainless": ("172.3497", "4.771904")},
    "JE": {"steel": ("160.7556", "1.685943"), "stainless": ("217.5626", "2.898569")},
}
CENT = Decimal("0.01")
MAX_CENTS = 2**53 - 1


def _solid(item, stainless, grade):
    board = item["board"]
    excluded = stainless and item["key"] == "mount"
    assumed = board["category"] == "stainless" and not board.get("grade")
    if assumed:
        board = dict(board, grade=grade)
    density = ae_delivery.material_density(board)
    volume = item["volume"]
    need(type(volume) in (int, float) and 0 < volume < math.inf and item["quantity"] == 1,
         f'{item["name"]}缺少有效的三维实体净体积。')
    need(density or excluded, f'请核对{item["name"]}的材质牌号与密度。')
    kg = Decimal(str(volume)) * Decimal(str(density)) / 1_000_000 if density else None
    row = dict(id=item["id"], key=item["key"], name=item["name"], thickness=item["thickness"],
               grade=board.get("grade") or board["material"], assumed=assumed,
               source=item["source"], quantity=1, volume=volume, density=density,
               weight=float(kg) if kg is not None else None, excluded=excluded)
    return row, Decimal(0) if excluded else kg


def calculate(solids, family, grade, quantity, method, discount, source):
    """Keep full precision until the discounted per-unit amount is rounded once."""
    need(isinstance(method, str) and method in RATES and family in RATES[method], "请选择适用的人工计算方式。")
    need(type(discount) in (int, float) and 0 <= discount < math.inf, "请输入有效的人工折扣。")
    need(type(quantity) == int and quantity > 0, "请核对选型数量。")
    fixed, coefficient = map(Decimal, RATES[method][family])
    seen = set()
    parts = []
    net = Decimal(0)
    for item in solids:
        need(item["id"] not in seen, "技术零件重复，请核对本版模型。")
        seen.add(item["id"])
        part, weight = _solid(item, family == "stainless", grade)
        parts.append(part)
        net += weight
    need(net > 0, "缺少计工零件的三维净重。")
    value = (fixed + coefficient * net) * Decimal(str(discount))
    need(value * quantity * 100 <= MAX_CENTS, "人工金额超出范围，请核对折扣和台数。")
    cost = value.quantize(CENT, rounding=ROUND_HALF_UP)
    return dict(method=method, discount=discount, quantity=quantity, unit="台",
                family=family, fixed=float(fixed), coefficient=float(coefficient),
                source=source, netWeight=float(net), parts=parts,
                trial=any(row["assumed"] and not row["excluded"] for row in parts),
                complete=True, subtotal=float(cost), total=float(cost * quantity))


def preview(db, company, qid, line, fields, grade, cad_root, method, discount, *, book=None):
    need(grade is None or grade in sales_material.GRADES, "请选择 SUS304 或 SUS316。")
    cached = book.data if book else {}
    if method and "labor" in cached:
        return cached["labor"]
    _, qty = sales_material.sales_assembly.dimensions(fields)
    net = cached.get("solids")
    if net is None:
        cabinet = sales_material.cabinet_context(db, company, qid, line, book.assembly_fields if book else fields,
                                                 include_mesh=True)
        mesh = cabinet.source.get("mesh")
        need(mesh is not None or cabinet.sheet is not None, "请核对生效的技术装配。")
        try:
            solids = sales_labor_cad.get(cabinet.spec, cabinet.sheet, cad_root, mesh=mesh)
        except ValueError as exc:
            need(False, str(exc))
        if solids is None:
            return {"pending": True}
        source = (f"技术工作台 · 模型 V{cabinet.source['revision']:02}" if mesh is not None
                  else "技术工作台 · 按当前选型建模")
        net = dict(rows=solids, source=source, family=sales_mount.family(cabinet.fields))
        if book:
            book.put("solids", net)
    if method is None:
        # Pre-measure solids only. A choice of JA/JE always belongs to the salesperson.
        return {"measured": True}
    result = calculate(net["rows"], net["family"], grade or sales_material.GRADES[0],
                       qty, method, discount, net["source"])
    return book.put("labor", result) if book else result
