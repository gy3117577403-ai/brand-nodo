"""Sales-only per-unit projection of a released order model. Never persisted in CAD or a quote."""
import json
from decimal import Decimal, ROUND_HALF_UP

import ae_delivery
import ae_kits
import engineering_cabinet
import price_library
import quick_quote
import quote_bom
import quote_temporary_prices
import sales_assembly
import sales_coating
import sales_door_lock
import sales_freight
import sales_inner_cost
import sales_labor
import sales_labor_cad
import sales_material
import sales_mount
import sales_supplies
import sheet_rates
from workspace_common import Problem, need


def _basis(db, company, link, revision):
    """The order handler authorizes the caller. Also pin the exact release, line and current ready model."""
    row = db.execute("""
        SELECT q.owner,coalesce(nullif(json_extract(w.document,'$.assignee'),''),
                       json_extract(o.snapshot,'$.currentOwner')) AS assignee,
               json_extract(q.header,'$.costFreightSetting') AS freight,l.seed,l.fields,
               json_extract(s.value,'$.fields') AS original,
               NOT EXISTS(SELECT 1 FROM quote_versions n WHERE n.quote_id=q.id AND n.number>v.number)
                 AND COALESCE(json_extract(q.header,'$.draftVersion'),'')='' AS current
          FROM order_engineering e JOIN engineering_project_previews p ON p.task_id=e.project
          JOIN quote_sales_orders o ON o.company=e.company AND o.id=e.number AND o.version_id=e.version
          JOIN order_work w ON w.company=e.company AND w.number=e.number
          JOIN quote_versions v ON v.id=e.version AND v.company=e.company
          JOIN quotes q ON q.id=v.quote_id AND q.company=e.company
          JOIN json_each(v.snapshot,'$.selection') s ON json_extract(s.value,'$.key')=e.source
          LEFT JOIN lines l ON l.quote_id=q.id AND l.id=e.source
         WHERE e.company=? AND e.number=? AND e.project=? AND e.version=? AND e.source=?
           AND p.revision=? AND p.state='ready' AND NOT EXISTS (
               SELECT 1 FROM engineering_project_previews n
                WHERE n.task_id=e.project AND n.state='ready' AND n.revision>p.revision)""",
        (company, link["number"], link["project"], link["version"], link["source"], revision)).fetchone()
    need(row and row["original"], "工程或订单已更新，请刷新。", 409)
    actor = getattr(db, "principal", None)
    if actor:
        need(actor.role == "admin" or actor.role == "sales" and actor.id in (row["assignee"], row["owner"]),
             "无权核对该订单成本。", 403)
    original = json.loads(row["original"])
    # Older signed selections omit line-level settings. Never borrow them from a later quote or draft.
    settings = {}
    if row["current"] and row["fields"] and json.loads(row["fields"]) == original:
        settings = json.loads(row["seed"])
        settings["costFreightSetting"] = json.loads(row["freight"] or "{}")
    return original, settings


def _lock_sales(db, company, selected, original, sheet):
    """Compare the released outer lock to the face-price kit, never to today's default."""
    value = selected.get("doorLock", "stock")
    if value == "stock":
        return []
    # A signed manual replacement already carries the original face-price group.
    # A stock selection carries the very same group in its standard installation.
    signed = original.get("salesAssembly", {})
    baseline = (signed.get("standard", []) if original.get("doorLock", "stock") == "stock"
                else signed.get("doorLock", {}).get("default", []))
    standard = [r for r in baseline if sales_door_lock.is_lock_part(r)]
    actual = [r for r in sales_assembly.rows_for_display(sheet, set()) if sales_door_lock.is_lock_part(r)]
    lock = dict(value=value, default=standard, actual=actual)
    priced = dict(selected, salesAssembly=dict(selected["salesAssembly"], doorLock=lock))
    details = quick_quote._lock_details(db, company, priced)
    if not standard:
        details.insert(0, dict(name="原标配锁具", perUnit=1, unit="套", source="pending",
                               position="外门扣除", amountCents=None))
    return details


def _sales(db, company, fields, original, sheet):
    """Keep one-off selling prices separate from all production costs."""
    selected = dict(fields)
    quote_temporary_prices.retain(original, selected)
    result = _lock_sales(db, company, selected, original, sheet)
    for part in quote_bom.selected(selected):
        item = sales_supplies.current_catalog(db, company, item=part["id"]).get(part["id"])
        rate = price_library.sales_price(item) if item and sales_freight._matches(part, item) else None
        result.append(quick_quote._detail(selected, part, part["id"], Decimal(str(part["perUnit"])),
                                          rate, "catalog", "随柜"))
    for row in sales_inner_cost.snapshot(db, company, sheet):
        if row["charged"]:
            key = "inner:" + row["kind"] + (":" + row["code"] if row.get("code") else "")
            count = Decimal(str(row["perUnit"]))
            total = row.get("saleCents")
            rate = Decimal(total) / 100 / count if total is not None else None
            result.append(quick_quote._detail(selected, row, key, count, rate, row.get("saleSource", "catalog"),
                                              "内门", total=total))
    return [dict(name=r["name"], quantity=r["perUnit"], unit=r["unit"], source=r["source"],
                 position=r["position"], amount=r["amountCents"] / 100 if r["amountCents"] is not None else None)
            for r in result]


def _drawing_weights(db, company, pid, revision, sheet, parts):
    # The quote calculator looks up pre-sale jobs. Only a verified *workspace* bill is valid here.
    job = db.execute("""SELECT j.model_hash, f.content FROM engineering_drawing_jobs j
        JOIN engineering_drawing_files f ON f.token=j.token AND f.asset='revision.json'
        WHERE j.workspace=1 AND j.task_id=? AND j.revision=? AND j.state='ready'""", (pid, revision)).fetchone()
    if not job:
        return
    try:
        bill = json.loads(job[1])
    except (ValueError, TypeError):
        # The CAD archive carries supplementary measurements, never a price.
        return
    if not isinstance(bill, dict) or not isinstance(bill.get("rows"), list):
        return
    if (bill.get("hash") != job[0] or bill.get("revision") != f"V{revision:02}"
            or bill.get("bomRevision") != sheet["revision"] or bill.get("qty") != sheet["units"]):
        return
    measured = {r["key"]: r for r in bill["rows"] if isinstance(r, dict) and r.get("key")
                and ae_delivery.confirmed_mass(r.get("unitKg"), r.get("massSource"))}
    installed = {r["path"]: r for r in sheet["rows"]}
    for part in parts:
        key = part["key"]
        weight = measured.get("item/" + key)
        if part["status"] == "pending" and weight and key in installed:
            item = sales_supplies.current_catalog(db, company, item=part["id"]).get(part["id"])
            fresh = sales_freight._row(db, installed[key], item, part["group"], sheet["spec"], weight, sheet=sheet)
            if fresh["status"] == "include":
                part.clear()
                part.update(fresh)


def _freight(parts, plates, setting, source):
    # Same basis as quote-cost-freight.ts. Self-made material kg already belong to the assembly.
    weights = [Decimal(str(r["weight"])) for r in [*plates, *parts["rows"]] if r.get("weight") is not None]
    kg = sum(weights, Decimal(0))
    rate = parts["rate"]
    issues = [dict(name=r["name"], code=r.get("code"), amount=None, issue=r.get("issue") or "待补计价重量")
              for r in [*plates, *parts["rows"]] if r.get("weight") is None]
    if not plates:
        issues.append(dict(name="柜体板件", amount=None, issue="待补柜体计价重量"))
    info = dict(rate=rate, knownKg=float(kg) if weights else None, pending=len(issues))
    if setting.get("projectCents") is not None:
        # A single product must never absorb the whole project's freight.
        return info, [dict(name="整单实际运费", amount=None, issue="须按整单全部产品分摊")]
    if source in setting.get("unitCents", {}):
        return info, [dict(name="手填单台运费", amount=setting["unitCents"][source] / 100)]
    if kg or not issues:
        amount = (kg * Decimal(str(rate))).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
        issues.insert(0, dict(name="已核计价重量", quantity=float(kg), unit="kg", amount=float(amount)))
    return info, issues


def _display_items(entries):
    # Resolve the kit only inside its original ledger and installation. An
    # incomplete or ambiguous pair must never hide a missing cost.
    groups = {}
    for index, row in enumerate(entries):
        kit = ae_kits.kit_of(row.get("code"))
        if kit:
            inner = row.get("inner") or str(row.get("key", "")).startswith("inner:")
            scope = (kit, row.get("parentItemId"), row.get("group"), bool(inner))
            groups.setdefault(scope, []).append(index)
    combined, hidden = {}, set()
    for (kit, *_), ids in groups.items():
        if len(ids) != 2:
            continue
        first, second = (entries[i] for i in ids)
        name, codes = ae_kits.KITS[kit]
        qty = first.get("quantity")
        if (not qty or qty != second.get("quantity") or first.get("unit") != second.get("unit")
                or set(codes) != {first["code"], second["code"]}):
            continue
        pair = (first, second)
        known = all(p["amount"] is not None for p in pair)
        item = dict(name=name, unit="套", quantity=qty, amount=sales_material._subtotal(pair) if known else None,
                    code=" / ".join(codes), reference=any(p.get("reference") for p in pair))
        reason = "、".join(dict.fromkeys(p["issue"] for p in pair if p.get("issue")))
        if reason:
            item["issue"] = reason
        combined[ids[0]] = item
        hidden.add(ids[1])
    for i, entry in enumerate(entries):
        if i in hidden:
            continue
        if i in combined:
            yield combined[i]
        else:
            item = {k: entry[k] for k in ("name", "quantity", "unit", "amount", "issue", "code", "reference",
                                          "stockKind", "fittedSpec") if k in entry}
            if entry.get("measure") == "metre" and entry.get("metres") is not None:
                item.update(quantity=entry["metres"], unit="米")
                if entry.get("unitPrice") is not None:
                    item["unitPrice"] = entry["unitPrice"]
                if entry.get("paths"):
                    item["paths"] = entry["paths"]
            if entry.get("costComponents"):
                item["costComponents"] = [dict(name=part["name"], amount=part["amount"])
                                          for part in entry["costComponents"]]
            code = item.get("code")
            if not ae_kits.kit_of(code):
                item["name"] = ae_kits.business_name(code, item["name"])
            else:
                item["name"] = ae_kits.part_name(code, item["name"])
            yield item


def _group(key, name, entries):
    # Sum the unchanged calculation, independently of any visual grouping.
    return dict(key=key, name=name, items=list(_display_items(entries)), amount=sales_material._subtotal(entries),
                pending=sum(item["amount"] is None for item in entries))


def breakdown(db, company, link, revision, payload, fields):
    original, saved = _basis(db, company, link, revision)
    dims, quantity = sales_assembly.dimensions(fields)
    sheet = payload.get("materialBom")
    selected = quote_bom.selected(fields)
    params = payload["parameters"]
    need(params.get("revision") == f"V{revision:02}" and
         sales_supplies.matches_archive(sheet, fields, selected, dims, quantity),
         "生效修订与装配清单不一致，请核对工程版本。", 409)
    spec = dict(dims, parameters=params, sheetStock=payload.get("sheetStock", {}), doorHinge=dims["hinge"])
    cabinet = sales_material.Cabinet(spec, quantity, fields, {"revision": revision}, sheet, selected)
    components = sales_material._components(db, company, cabinet)
    aux = components["auxiliary"]
    source = f"订单工程 V{revision:02}"
    grade = (spec["sheetStock"].get("body") or {}).get("grade")
    if grade not in sales_material.GRADES:
        grade = sales_material.GRADES[0]
    issue = "待核对板件展开"
    try:
        with sales_material.measurements.track(getattr(db, "estimate_path", None)) as timing:
            cuts = sales_material._developments.get(spec, getattr(db, "cad_drawing_root", None))
    except ValueError as exc:
        cuts, timing = [], {}
        issue = str(exc)
    if cuts:
        boards = {row["key"]: row for row in cabinet.boards()}
        rates = sheet_rates.load(db, company)
        plates = [sales_material._plate(db, company, boards["door" if r["key"] == "door_right" else r["key"]],
                                        r, grade, rates) for r in cuts]
        coating = sales_coating.calculate(db, company, cuts, fields.get("finish"),
                                          saved.get("coatingSetting", {}), quantity, source,
                                          fields.get("surfaceRates"))["rows"]
    else:
        issue = "正在读取板件展开" if cuts is None else issue
        plates = [dict(name="柜体板件", amount=None, issue=issue)]
        coating = [dict(name="柜体喷涂", amount=None, issue=issue)]
    labor = saved.get("laborSetting") or {}
    method = labor.get("method")
    pid = link["project"]
    if method in sales_labor.RATES:
        try:
            mesh = json.loads(engineering_cabinet.mesh_bytes(db, pid, revision, workspace=True))
            solids = sales_labor_cad.get(spec, sheet, None, mesh=mesh)
            result = sales_labor.calculate(solids, sales_mount.family(fields), grade, quantity, method,
                                           labor.get("discount", 1), source)
            labor_row = dict(name=method, amount=result["subtotal"], quantity=result["netWeight"], unit="kg")
        except (ValueError, Problem) as exc:
            labor_row = dict(name=method, amount=None, issue=exc.message if isinstance(exc, Problem) else str(exc))
    else:
        labor_row = dict(name="人工", amount=None, issue="原报价未保留可核对的 JA / JE 设置")
    _drawing_weights(db, company, pid, revision, sheet, aux["freight"]["rows"])
    freight, shipping = _freight(aux["freight"], plates, saved.get("costFreightSetting", {}), link["source"])
    groups = [
        _group("material", "材料成本", [*plates, *components["made"]]),
        _group("supplies", "辅材成本", aux["supplies"]["rows"]),
        _group("labor", "人工成本", [labor_row]),
        _group("coating", "喷涂费用", coating),
        _group("purchases", "附件成本", aux["purchases"]["rows"]),
        _group("freight", "成本运费", shipping),
    ]
    pending = sum(g["pending"] for g in groups)
    issues = list(dict.fromkeys(r["issue"] for g in groups for r in g["items"] if r.get("issue")))
    return dict(revision=revision, quantity=quantity, subtotal=sales_material._subtotal(groups), complete=not pending,
                pending=pending, rows=groups, freight=freight, issues=issues, loading=cuts is None, timing=timing,
                salesItems=_sales(db, company, fields, original, sheet))
