"""Company-scoped, versioned list prices. Never replace catalogue prices or formula references."""
import hashlib
import json
import math
from datetime import datetime, timezone
from decimal import Decimal

import sheet_rates
from workspace_common import encoded, need, string


SCHEMA = """
CREATE TABLE IF NOT EXISTS material_face_prices(
 company TEXT NOT NULL, item TEXT NOT NULL, rule_version TEXT NOT NULL, material TEXT NOT NULL,
 dims TEXT NOT NULL, unit TEXT NOT NULL, revision INTEGER NOT NULL, sale TEXT NOT NULL,
 rule INTEGER NOT NULL, item_revision INTEGER NOT NULL, identity TEXT NOT NULL,
 actor TEXT NOT NULL, created TEXT NOT NULL,
 PRIMARY KEY(company,item,rule_version,material,dims,unit,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
);
"""
IDENTITY = ("code", "name", "specification", "unit", "material")
RATES = {"材质密度": "density", "材质单价": "price", "喷塑单价": "spray"}
MANAGEMENT_FIELDS = ("costLibrary", "costRule", "costRuleVersion", "facePrices", "facePriceIssue",
                     "canMaintainFaces", "facePrice", "faceVariants", "faceSource")


def can_read(role, office):
    return role in ("admin", "costing") or (office and role == "sales")


def can_write(role, office, maintain):
    import price_library
    return can_read(role, office) and "accessory" in price_library.maintenance_kinds(
        role, office=office, maintain=maintain)


def library(db, company):
    saved = db.execute("SELECT payload FROM material_cost_library WHERE company=?", (company,)).fetchone()
    if not saved:
        return {}, {}
    payload = json.loads(saved[0])
    bindings = payload.pop("bindings", {})
    # Legacy sales sheets use the first material for their unlabelled metal references.
    # Never attribute them to another grade just because the list was reordered.
    materials = payload.get("materials", [])
    codes = [m.get("code") for m in materials]
    reference = payload.pop("referenceMaterial", None)
    if reference and codes.count(reference) == 1:
        payload["referenceMaterial"] = reference
    elif not reference and codes and codes[0] == "SECC" and codes.count("SECC") == 1:
        payload["referenceMaterial"] = "SECC"
    sheet_rates.formula_rates(payload, sheet_rates.load(db, company))
    return payload, bindings


def valid_dimension(number):
    return (type(number) in (int, float) and 0 < number <= 100000 and
            Decimal(str(number)).normalize().as_tuple().exponent >= -3)


def resolve(item, binding, catalog):
    """An exact catalogue identity can be inspected even when one of its terms still needs review."""
    if not binding:
        if (item.get("name") == "内门板" and {"AE", "AE-101", "AE-202"}.intersection(item.get("targets", ()))
                and any(r.get("name") == "内门" and "AE" in r.get("series", "").split(",")
                        for r in catalog.get("rules", []))):
            return dict(facePriceIssue="AE 内门公式尚未绑定此物料，请核对单位和规格。")
        return {}
    if binding.get("identity") != [item.get(k) for k in IDENTITY]:
        return dict(facePriceIssue="物料档案与原公式绑定不一致，请重新核对。")
    selection = binding.get("selection") or {}
    number = selection.get("rule")
    rules = [r for r in catalog.get("rules", []) if r.get("id") == number]
    if type(number) is not int or len(rules) != 1:
        return dict(facePriceIssue="成本公式缺失或重复，请重新核对。")
    rule = rules[0]
    fields = dict(costRule=selection)
    if not item.get("selectable"):
        return dict(fields, facePriceIssue="仅供参考的物料不支持录价。")
    if not rule.get("unit") or rule["unit"] != item["unit"]:
        return dict(fields, facePriceIssue="公式单位与物料单位不一致，请先核对。")
    dims = rule.get("dimensions")
    if (not isinstance(dims, list) or not all(isinstance(d, str) and d for d in dims)
            or len(set(dims)) != len(dims) or not rule.get("steps")):
        return dict(fields, facePriceIssue="公式参数不完整，请先核对。")
    cabinet = selection.get("cabinet", {})
    if not isinstance(cabinet, dict):
        return dict(fields, facePriceIssue="配套尺寸无效，请先核对。")
    if any(d in rule.get("defaults", {}) and d not in cabinet for d in dims):
        return dict(fields, facePriceIssue="公式只有示例尺寸，请先核对实际配套规格。")
    required = {RATES[t] for step in rule["steps"] for t in step.get("tokens", []) if t in RATES}
    if any(s.get("label") == "喷塑面积" and s.get("tokens") == [0] for s in rule["steps"]):
        required.discard("spray")
    material = selection.get("material", "")
    if required and not material and any(d not in cabinet for d in dims):
        return dict(fields, facePriceIssue="材质和配套尺寸不完整，请先核对。")
    if required or material:
        rates = [m for m in catalog.get("materials", []) if m.get("code") == material]
        if not material or len(rates) != 1:
            return dict(fields, facePriceIssue="材质未明确或费率档案不唯一，请先核对。")
        for key in required:
            rate = rates[0].get(key)
            if type(rate) not in (int, float) or not math.isfinite(rate) or rate < 0 or (not rate and key != "spray"):
                return dict(fields, facePriceIssue="材质费率不完整，请先核对。")
    if set(cabinet) != set(dims) or not all(valid_dimension(n) for n in cabinet.values()):
        return dict(fields, facePriceIssue="配套尺寸不完整或与公式不一致，请先核对。")
    # The item's identity, selection and formula define a version. Changing a reference
    # sale, an unrelated rate or an ordinary list price cannot rewrite these records.
    shape = {k: v for k, v in rule.items() if k != "references"}
    source = [item["id"], item.get("version"), binding, shape]
    fields["costRuleVersion"] = hashlib.sha256(json.dumps(source, sort_keys=True).encode()).hexdigest()
    return fields


def public(row):
    return dict(id=row["item"], rule=row["rule"], ruleVersion=row["rule_version"], material=row["material"],
                dims=json.loads(row["dims"]), unit=row["unit"], sale=row["sale"], revision=row["revision"],
                actor=row["actor"], created=row["created"], itemRevision=row["item_revision"],
                identity=json.loads(row["identity"]))


def attach(db, company, items, readable, editable):
    catalog, bindings = library(db, company)
    if not catalog:
        return {}
    current = {}
    for item in items:
        terms = resolve(item, bindings.get(item["id"]), catalog)
        if not readable:
            if "costRule" in terms:
                item["costRule"] = terms["costRule"]
            continue
        item.update(terms)
        if "costRuleVersion" in item:
            item["facePrices"] = []
            current[item["id"]] = item
    if current:
        for row in db.execute("""
            SELECT * FROM (
              SELECT *, row_number() OVER (
                PARTITION BY item,rule_version,material,dims,unit ORDER BY revision DESC
              ) AS position FROM material_face_prices WHERE company=?
            ) WHERE position=1 ORDER BY item,dims""", (company,)):
            item = current.get(row["item"])
            if item and row["rule_version"] == item["costRuleVersion"]:
                item["facePrices"].append(public(row))
    return dict(costLibrary=catalog, canMaintainFaces=editable) if readable else dict(costLibrary=catalog)


def display_defaults(db, company):
    """Preferences are directory-only. No price, quote, assembly or costing reads this table."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_display_defaults'").fetchone():
        return {}
    return {row["anchor"]: dict(json.loads(row["selection"]), generation=row["generation"])
            for row in db.execute("SELECT anchor,selection,generation FROM material_display_defaults WHERE company=?",
                                  (company,))}


def choose_display(db, company, data, actor):
    import price_library
    need(db.in_transaction and isinstance(data, dict), "请选择一个标准展示规格。")
    anchor, key = string(data.get("anchor"), 120), string(data.get("id"), 120)
    head = price_library.find(db, company, anchor)
    row = price_library.find(db, company, key)
    need(head["kind"] == row["kind"] and row["kind"] in price_library.MODEL_KINDS, "请核对物料来源。")
    price_library.check_revision(row, data)
    meta = price_library.metadata_for(row)
    need(meta.get("selectable") and not meta.get("kitId"), "该物料不能设置展示规格。")
    version, size = "", None
    if row["kind"] == "accessory":
        catalog, bindings = library(db, company)
        info = resolve(dict(meta, id=key), bindings.get(key), catalog)
        need(not info.get("facePriceIssue"), "请先核对规格面价。", 409)
        version = info.get("costRuleVersion") or ""
        need(data.get("ruleVersion") == version, "公式已更新，请重新选择规格。", 409)
        if version:
            selection = info["costRule"]
            rule = next(r for r in catalog["rules"] if r["id"] == selection["rule"])
            dims = dimensions(data.get("dims"), rule)
            size = json.loads(dims)
            face = db.execute("""SELECT revision FROM material_face_prices
                WHERE company=? AND item=? AND rule_version=? AND material=? AND dims=? AND unit=?
                ORDER BY revision DESC LIMIT 1""",
                (company, key, version, selection.get("material", ""), dims, meta["unit"])).fetchone()
            need(data.get("faceRevision") == (face[0] if face else 0), "规格面价已更新，请重新选择。", 409)
            need(face or (size == (selection.get("cabinet") or {}) and price_library.sales_price(meta)),
                 "该规格尚无面价。", 409)
    if not version:
        need(data.get("dims") is None and price_library.sales_price(meta), "该规格尚无面价。", 409)
    choice = dict(id=key, dims=size, ruleVersion=version, unit=meta["unit"],
                  specification=meta["specification"], material=meta.get("material") or "")
    # Lazily create only on an explicit administrator action. The catalog remains read-only.
    db.execute("""CREATE TABLE IF NOT EXISTS material_display_defaults(
        company TEXT NOT NULL, anchor TEXT NOT NULL, selection TEXT NOT NULL,
        generation INTEGER NOT NULL, actor TEXT NOT NULL, PRIMARY KEY(company,anchor))""")
    old = db.execute("SELECT generation FROM material_display_defaults WHERE company=? AND anchor=?",
                     (company, anchor)).fetchone()
    generation = old[0] if old else 0
    need(type(data.get("generation")) is int and data["generation"] == generation,
         "标准展示规格已更新，请重新打开。", 409)
    db.execute("""INSERT INTO material_display_defaults(company,anchor,selection,generation,actor)
        VALUES(?,?,?,?,?) ON CONFLICT(company,anchor) DO UPDATE SET selection=excluded.selection,
        generation=excluded.generation,actor=excluded.actor""",
        (company, anchor, encoded(choice), generation + 1, actor))
    return dict(choice, generation=generation + 1)


def history(db, company, key, allowed):
    import price_library
    need(allowed is True, "当前岗位无权查看规格面价。", 403)
    row = price_library.find(db, company, key)
    need(row["kind"] == "accessory", "此档案不支持规格面价。", 403)
    return [public(r) for r in db.execute(
        "SELECT * FROM material_face_prices WHERE company=? AND item=? ORDER BY rowid DESC", (company, key))]


def dimensions(values, rule):
    need(isinstance(values, dict) and set(values) == set(rule["dimensions"]), "规格尺寸与公式不一致。")
    result = {}
    for key in rule["dimensions"]:
        number = values[key]
        need(valid_dimension(number), "规格尺寸须为正数，最大 100000 mm，最多三位小数。")
        result[key] = int(number) if int(number) == number else number
    return encoded(result)


def apply(db, company, data, actor, allowed):
    """Validate the complete batch in the caller's write transaction, then append each revision."""
    import price_library
    need(allowed is True, "当前岗位无权维护规格面价。", 403)
    rows = data.get("rows") if isinstance(data, dict) else None
    need(db.in_transaction and isinstance(rows, list) and 1 <= len(rows) <= 500, "每批可录入 1–500 个规格面价。")
    catalog, bindings = library(db, company)
    created = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    pending = {}
    originals = {}
    for entry in rows:
        need(isinstance(entry, dict), "规格面价格式无效。")
        key = string(entry.get("id"), 120)
        row = price_library.find(db, company, key)
        need(row["kind"] == "accessory", "只有已绑定公式的自制件可以维护规格面价。", 403)
        price_library.check_revision(row, entry)
        info = resolve(dict(json.loads(row["metadata"]), id=key), bindings.get(key), catalog)
        version = info.get("costRuleVersion")
        need(version and entry.get("ruleVersion") == version,
             info.get("facePriceIssue", "物料或成本公式已变化，请重新打开。"), 409)
        selection = info["costRule"]
        rule = next(r for r in catalog["rules"] if r["id"] == selection["rule"])
        need(type(entry.get("rule")) is int and entry["rule"] == rule["id"] and
             entry.get("material") == selection.get("material", "") and entry.get("unit") == rule["unit"],
             "公式、材质或计量单位与当前物料不一致。", 409)
        dims = dimensions(entry.get("dims"), rule)
        target = company, key, version, entry["material"], dims, rule["unit"]
        need(target not in pending and target not in originals, "同一批次中存在重复规格。")
        previous = db.execute("""SELECT coalesce(max(revision),0) FROM material_face_prices
            WHERE company=? AND item=? AND rule_version=? AND material=? AND dims=? AND unit=?""", target).fetchone()[0]
        need(type(entry.get("faceRevision")) is int and entry["faceRevision"] == previous,
             "规格面价已更新，请刷新后重新核对。", 409)
        sale = price_library.normalized_price(entry.get("sale"), False)
        # A first write at the catalogue size belongs to that item's single sales price.
        # Other sizes (and pre-existing dimension records) keep their own version checks.
        if not previous and json.loads(dims) == (selection.get("cabinet") or {}):
            originals[target] = dict(revision=row["revision"], details={"salesPrice": sale})
            continue
        pending[target] = (*target, previous + 1, sale, rule["id"], row["revision"],
                           encoded(bindings[key]["identity"]), actor, created)
    for target, change in originals.items():
        price_library.update_price(db, company, target[1], change, actor=actor, allowed_kinds={"accessory"})
    db.executemany("INSERT INTO material_face_prices VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", pending.values())
    return dict(count=len(pending) + len(originals))
