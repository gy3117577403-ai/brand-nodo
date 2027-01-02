"""Physical freight inputs per quoted unit. No sales amounts or prices from an old BOM."""
from decimal import Decimal
from functools import lru_cache
import json
import math
import re

import ae_delivery
import price_library
import sales_material_parts
import sales_supplies


def _positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def asset_stamp(db, item):
    # The technical workbench's catalogMeasure accepts only these four original
    # single-solid boxes. Never approximate locks or other assemblies by their bounds.
    if (item.get("kind") != "accessory" or item.get("version") != 1
            or not re.fullmatch(r"JN-ATT-01[01](-SS)?", item.get("code") or "")
            or not item.get("mesh") or item.get("freightMode") in ("pending", "exempt")
            or item.get("freightUnitKg") is not None):
        return None
    try:
        path = price_library.asset_path(getattr(db, "sales_assets", None), item.get("asset"), "mesh")
        if path and not path.is_symlink():
            stat = path.stat()
            if 0 < stat.st_size <= 24 * 1024 * 1024:
                return path, stat.st_mtime_ns, stat.st_size
    except OSError:
        pass
    return None


@lru_cache(maxsize=16)
def _solid(path, modified, length):
    try:
        part, = json.loads(path.read_bytes())["parts"]
        if part.get("valid") is True and _positive(part.get("volume")) and not part.get("placeholder"):
            metal = part.get("material") or {}
            return part["volume"], " · ".join(filter(None, (metal.get("name"), metal.get("grade"))))
    except (OSError, AttributeError, ValueError, TypeError, KeyError):
        pass
    return None


def _box_mass(db, item, part):
    stamp = asset_stamp(db, item)
    solid = _solid(*stamp) if stamp else None
    if not solid or (part.get("fitting") or {}).get("placeholder"):
        return None
    volume, stock = solid
    stainless = item["code"].endswith("-SS")
    label = part.get("material") or item.get("material") or stock or ("SUS304" if stainless else "碳钢")
    label = re.sub(r"\s+", "", ae_delivery.parameter(label)).upper()
    if stainless and re.fullmatch(r"(?:不锈钢板?·?)?(?:(?:SUS|AISI)?304L?|06CR19NI10)|304L?不锈钢板?(?:·SUS304L?)?", label):
        return volume * ae_delivery.material_density({"category": "stainless", "grade": "SUS304"}) / 1e6
    if not stainless and label in ("碳钢", "冷轧板", "SPCC", "普钢", "Q235"):
        return volume * ae_delivery.material_density({"category": "cold_rolled"}) / 1e6
    return None


def _measurements(db, company, task, revision, sheet):
    # The caller has resolved the effective engineering revision for this exact
    # sales line. A workspace preview, an older drawing or another task cannot fill a gap.
    if not task or not revision or not sheet:
        return {}
    row = db.execute(
        """SELECT j.model_hash,f.content FROM engineering_tasks t
           JOIN engineering_drawing_jobs j ON j.task_id=t.id AND j.workspace=0
           JOIN engineering_drawing_files f ON f.token=j.token AND f.asset='revision.json'
           WHERE t.company=? AND t.id=? AND j.revision=? AND j.state='ready'""",
        (company, task, revision)).fetchone()
    if not row:
        return {}
    try:
        bill = json.loads(row[1])
        if (bill["hash"] == row[0] and bill["revision"] == f"V{revision:02}"
                and bill["bomRevision"] == sheet["revision"] and bill["qty"] == sheet["units"]):
            return {r["key"]: r for r in bill["rows"]
                    if ae_delivery.confirmed_mass(r.get("unitKg"), r.get("massSource"))}
    except (ValueError, TypeError, KeyError, AttributeError):
        pass
    return {}


def _matches(part, item):
    return all(part.get(field) in (None, "") or part[field] == item.get(dest) for field, dest in (
        ("code", "code"), ("unit", "unit"), ("measure", "measure"), ("version", "version"),
        ("modelVersion", "version"), ("modelCode", "modelCode"), ("modelAsset", "asset"),
        ("specification", "specification")))


def _count(part, spec):
    # A sales quantity in metres is not necessarily an actual number of pieces.
    if part.get("measure") != "metre":
        return part.get("perUnit")
    if not (part.get("rod") or part.get("lengthMm") or
            (part.get("rule") or {}).get("qty", {}).get("type") == "length"):
        return None
    try:
        measured = {"measure": "metre"}
        sales_supplies._usage(measured, part, spec)
        return measured["quantity"]
    except (sales_material_parts.Incomplete, KeyError, TypeError):
        return None


def _row(db, part, item, group, spec, measured, *, sheet=None):
    count = _count(part, spec)
    known = _positive(count) and int(count) == count
    unit = part.get("unit") or "件"
    row = dict(key=part["path"], id=part.get("id"), group=group, name=part["name"],
               code=part.get("code", ""), quantity=count if known else 0, unit="件" if unit in ("米", "m") else unit,
               unitKg=None, weight=None, status="pending", source="技术工作台 · 装配清单")
    if not item:
        return dict(row, issue="未关联有效的附件档案")
    formed = sales_material_parts.inner_part(sheet, part, item)
    resized = formed and part.get("specification") != item.get("specification")
    if not _matches(dict(part, specification=item["specification"]) if resized else part, item):
        return dict(row, issue="附件档案与装配规格不符")
    mode = item.get("freightMode")
    if mode == "exempt":
        return dict(row, status="exempt", weight=0, source="价格库 · 免计")
    if not known:
        return dict(row, issue="待核实装件数")
    if mode == "pending":
        return dict(row, issue="待确认计重方式", source="价格库 · 待确认")
    kg = item.get("freightUnitKg") if mode == "include" and not resized else None
    source = "价格库 · 附件单重"
    if kg is None:
        if (measured and measured.get("item") == part["id"] and measured.get("per") == count
                and measured.get("code") == part.get("code") and measured.get("asset") == part.get("modelAsset")
                and measured.get("model") == part.get("modelVersion")):
            kg, source = measured["unitKg"], "技术工作台 · " + measured["massSource"]
        elif not resized:
            kg, source = _box_mass(db, item, part), "技术工作台 · 原始 STEP 净体积"
    if not _positive(kg):
        return dict(row, issue="缺少已确认的单重")
    weight = float(Decimal(str(kg)) * Decimal(str(count)))
    return dict(row, status="include", unitKg=kg, weight=weight, source=source)


def calculate(db, company, sheet, selected, catalog, *, standalone=False, revision=None, task=None, supplies=None):
    rows = []
    result = dict(rate=price_library.freight_rate(db, company), source="价格库 · 自动运费", rows=rows)
    if standalone:
        for pick in selected:
            item = catalog.get(pick["id"])
            # Older saved selections contain only the catalogue ID and quantity.
            part = dict({"name": "独立附件", **(item or {}), **pick}, path="loose:" + pick["id"], perUnit=1)
            rows.append(_row(db, part, item, "独立附件", {}, None))
        return result
    if not sheet:
        return dict(result, issue="缺少与当前选型一致的技术装配清单")
    # One physical path owns a quantity. Do not add supplies, purchases and
    # self-made material weights again, or replace the actual lock by the default.
    measured = _measurements(db, company, task, revision, sheet)
    roots = {item["id"] for item in selected}
    seen = set()
    for part in sheet["rows"]:
        path = part.get("path") or part["id"]
        if (path in seen or not part.get("charged", True) or part.get("mode") == "children"
                or part.get("code") in sales_supplies.MOUNT_CODES or part.get("name") == "安装板"):
            continue
        seen.add(path)
        group = "随柜选配" if path.split("/", 1)[0] in roots else "标配附件"
        rows.append(_row(db, dict(part, path=path), catalog.get(part["id"]), group,
                         sheet["spec"], measured.get("item/" + path), sheet=sheet))
    # Matched, separately installed kits (e.g. another lock on an inner door)
    # already have an unambiguous catalogue ID and count from the assembly ledger.
    for kit in (supplies or {}).get("rows", ()):
        key = kit["key"]
        inner = key.startswith("inner:")
        if kit.get("rateOnly") or key.startswith("bom:") or key in seen or (not kit.get("id") and not inner):
            continue
        seen.add(key)
        part = dict(kit, path=key, perUnit=kit["quantity"])
        rows.append(_row(db, part, catalog.get(part.get("id")), "内门配套" if inner else "配套附件",
                         sheet["spec"], None))
    return result
