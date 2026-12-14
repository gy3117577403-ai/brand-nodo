"""Read NODO's development catalog in an Odoo shell. Only exports catalog fields and preview keys."""

import json
from collections import defaultdict
from pathlib import Path

from odoo.addons.nodo_contract_draw.models.ae_selection import (
    DOCUMENT_BOX_PREVIEW_SPECS,
    _linked_auxiliary_model,
    _quote_attachment_model,
)
from odoo.addons.nodo_cost.models.accessory_price import CATEGORIES, DEFAULT_SPECIFICATION
from odoo.addons.nodo_cost.models.auxiliary_price import UNITS
from odoo.addons.nodo_draw.models.workbench import EXCHANGE


UNIT_LABELS = dict(UNITS)
BASIS = {"reference": "参考价", "business": "业务价", "trial": "试算参考价"}


def model_info(model, status="unlinked"):
    has_mesh = bool(model and model._preview_path("mesh"))
    has_thumbnail = bool(model and model._preview_path("thumbnail"))
    return {
        "asset": model.preview_key if has_mesh or has_thumbnail else None,
        "thumbnail": has_thumbnail,
        "mesh": has_mesh,
        "version": model.version if model else None,
        "modelStatus": (model.state if has_mesh else "no_mesh") if model else status,
        "modelCode": model.code if model else None,
    }


def price_info(rate, member, default_basis="reference"):
    amount = rate[member] if rate else 0
    return {
        "price": format(amount, ".4f") if amount > 0 else None,
        "basis": BASIS[rate["basis"] if rate and "basis" in rate._fields else default_basis],
        "note": rate.source_note or "" if rate else "",
        "effectiveFrom": str(rate.effective_from) if rate and "effective_from" in rate._fields else None,
    }


def catalog(env):
    if env.cr.dbname != "nodo_dev":
        raise ValueError("此导出器只读取 nodo_dev 开发库。")
    company = env["res.company"].search([("name", "=", "NODO")])
    company.ensure_one()
    domain = [("company_id", "=", company.id)]
    models = env["nodo.draw.accessory"].search(domain + [("state", "!=", "retired")])
    attachments = defaultdict(dict)
    auxiliary_models = {}
    for model in models.sorted(key=lambda item: -item.version):
        if model.definition.get("auxiliary"):
            auxiliary_models.setdefault(model.code, model)
        elif _quote_attachment_model(model):
            spec = model.definition.get("catalogSpecification") or DEFAULT_SPECIFICATION
            attachments[model.code].setdefault(spec.strip().casefold(), model)
    result = []
    covered = set()
    for rate in env["nodo.cost.accessory.price"].search(domain + [("category", "!=", "sample")]):
        candidates = attachments[rate.code]
        key = rate.specification.strip().casefold()
        model = candidates.get(key) or candidates.get(DOCUMENT_BOX_PREVIEW_SPECS.get((rate.code, key)))
        if model:
            covered.add(model.id)
        result.append(dict(
            id=f"accessory-rate-{rate.id}", kind="accessory", code=rate.code, name=rate.name,
            specification=rate.specification, category=dict(CATEGORIES).get(rate.category, "自制件"),
            unit=UNIT_LABELS[rate.unit], measure=rate.unit, selectable=True,
            **model_info(model, "unmatched" if candidates else "unlinked"),
            **price_info(rate, "price_per_unit"),
        ))
    for model in (item for specs in attachments.values() for item in specs.values() if item.id not in covered):
        result.append(dict(
            id=f"accessory-model-{model.id}", kind="accessory", code=model.code, name=model.name,
            specification=model.definition.get("catalogSpecification") or DEFAULT_SPECIFICATION,
            category=model.category, unit="件", measure="piece", selectable=True,
            **model_info(model), **price_info(None, "price_per_unit"),
        ))

    covered = set()
    for rate in env["nodo.cost.auxiliary.price"].search(domain):
        model = _linked_auxiliary_model(rate)
        if model:
            covered.add(model.code)
        result.append(dict(
            id=f"auxiliary-rate-{rate.id}", kind="auxiliary", code=rate.code, name=rate.name,
            specification=rate._fields["variant"].convert_to_export(rate.variant, rate) or "",
            category=rate.directory_info["category"]["label"], unit=UNIT_LABELS[rate.unit],
            measure=rate.unit, selectable=rate.selectable,
            **model_info(model, rate.cad_model_status), **price_info(rate, "price_per_unit"),
        ))
    for model in auxiliary_models.values():
        if model.code in covered:
            continue
        result.append(dict(
            id=f"auxiliary-model-{model.id}", kind="auxiliary", code=model.code, name=model.name,
            specification=model.definition.get("catalogSpecification") or "", category=model.category,
            unit="件", measure="piece", selectable=False, **model_info(model), **price_info(None, "price_per_unit"),
        ))
    for rate in env["nodo.cost.sheet.price"].search(domain):
        spec = " · ".join(x for x in (rate.supply_condition, f"{rate.thickness_mm:g} mm") if x)
        category = rate._fields["category"].convert_to_export(rate.category, rate)
        result.append(dict(
            id=f"sheet-{rate.id}", kind="sheet", code=rate.grade or "", name=rate.grade or category,
            specification=spec, category=category, unit="kg", **price_info(rate, "price_per_kg"),
        ))
    for rate in env["nodo.cost.coating.price"].search(domain):
        result.append(dict(
            id=f"coating-{rate.id}", kind="coating", code=rate.color_code, name=rate.color_name,
            specification=rate._fields["finish"].convert_to_export(rate.finish, rate), category="自喷原料",
            unit="㎡", **price_info(rate, "price_per_m2"),
        ))
    for rate in env["nodo.cost.packaging.price"].search(domain):
        result.append(dict(
            id=f"packaging-{rate.id}", kind="packaging", code="", name=rate.name,
            specification=rate.specification or "", category="包装", unit=rate.unit,
            **price_info(rate, "price_per_unit", "business"),
        ))
    return {"company": "nodo", "source": "nodo_dev", "items": result}


def export(env, filename):
    if Path(filename).name != filename or not filename.startswith("brand-nodo-prices-") or not filename.endswith(".json"):
        raise ValueError("请使用开发交换目录下的 brand-nodo-prices-*.json 文件名。")
    env.cr.rollback()
    env.cr.execute("SET TRANSACTION READ ONLY")
    try:
        payload = catalog(env)
        path = EXCHANGE / filename
        with path.open("x", encoding="utf-8") as out:
            json.dump(payload, out, ensure_ascii=False)
        print("PRICE_EXPORT", path.name, len(payload["items"]))
    finally:
        env.cr.rollback()
