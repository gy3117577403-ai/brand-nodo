"""Current AE model ownership and removal history. No BOM or pricing mutations."""
from collections import defaultdict
import json
from unicodedata import normalize

import ae_kits
import catalog_corrections
import material_catalog
import material_directory
import material_fittings
from workspace_common import need

WELDS = {material_fittings.AE_PROFILE["outfitCodes"][k] for k in ("base", "weld")}
PRICES = ae_kits.CATALOG["prices"]


def normalized(value):
    return "".join(normalize("NFKC", value).casefold().split()) if isinstance(value, str) else ""


def conflicts(records):
    """Match a model only to its stock owner, never to a similar name or dimension."""
    owners = defaultdict(dict)
    blocked = {}
    for key, (row, _) in records.items():
        if not row.get("mesh") or row.get("modelStatus") == "retired":
            continue
        if not ae_kits.valid_member(row):
            blocked[key] = "套件分件名称或图号与登记不一致"
        # Two finishes of one article can legitimately share geometry. Different
        # articles, including a kit's two physical roles, cannot share one model.
        identity = normalized(row.get("code")), normalized(row.get("name"))
        for field in ("asset", "modelCode", "modelSource"):
            value = normalized(row.get(field))
            if value:
                owners[field, value][key] = identity
    for group in owners.values():
        if len(set(group.values())) <= 1:
            continue
        for key, owner in group.items():
            other = next(k for k in group if group[k] != owner)
            item = records[other][0]
            blocked[key] = "模型同时指向「" + item["name"] + " · " + item["code"] + "」，请核对归属"
    return blocked


def identity_check(db, company, key, meta):
    """Run inside the import transaction, including updates without a mesh upload."""
    name = normalized(meta["name"])
    code = normalized(meta["code"])
    need(name and code and ae_kits.valid_member(meta), "物料名称、编码或套件分件图号无效。", 409)
    claimed = {code, normalized(meta.get("modelCode"))} - {""}
    for other, raw in db.execute("SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0 "
                                 "AND kind IN ('accessory','auxiliary') AND id<>?", (company, key)):
        item = json.loads(raw)
        same = code == normalized(item["code"]) and name == normalized(item["name"])
        if claimed.intersection((normalized(item.get("modelCode")), normalized(item["code"]))):
            need(same, "模型编码已绑定「" + item["name"] + "」，请在原档案维护。", 409)
        if (not meta.get("mesh") and name == normalized(item["name"]) and
                normalized(meta.get("specification")) == normalized(item.get("specification"))):
            need(same, "已有同名同规格物料 " + item["code"] + "，请检查原档案或填写不同规格。", 409)


def _removed(db, company, info, rows, current):
    # Only a real transition out of AE counts. A never-assigned sibling or an
    # item that has since returned must not appear as a removed model.
    removed = {}
    for batch, date, changes in db.execute("SELECT id,created,changes FROM material_batches "
                                           "WHERE company=? ORDER BY id", (company,)):
        for delta in json.loads(changes):
            key = delta["id"]
            if key in current or key not in rows:
                continue
            before = material_catalog.ae_models(info, delta["before"]["targets"])
            after = material_catalog.ae_models(info, delta["after"]["targets"])
            if before and not after:
                removed[key] = dict(batch=batch, date=date, targets=sorted(before))
    saved_ids = set()
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_ae_matches'").fetchone():
        for key, value in db.execute("SELECT item,binding FROM material_ae_matches WHERE company=? "
                                     "AND binding NOT IN ('','{}')", (company,)):
            saved_ids.add(key)
            if key not in removed:
                continue
            try:
                saved = json.loads(value)
            except ValueError:
                saved = {}
            removed[key].update(retained=True, previous=list(saved) if isinstance(saved, dict) else [])
    return removed, saved_ids


def project(db, company, book, roots, *, active_only=False):
    import material_assembly
    from price_library import asset_path
    info = material_catalog.catalog(db, company)
    rows = material_directory.read_items(db, company)
    assembly = material_assembly.view(db, company, book, rows=rows, info=info, candidates=not active_only)
    current = {k for k, row in rows.items() if material_catalog.ae_models(info, row["targets"])}
    removed, saved = ({}, set()) if active_only else _removed(db, company, info, rows, current)
    meta = {key: json.loads(raw) for key, raw in db.execute(
        "SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0 AND kind IN ('accessory','auxiliary')",
        (company,))}
    by_code = defaultdict(list)
    for key, item in meta.items():
        by_code[item["code"]].append(key)
    index = {}
    for key in sorted(current | removed.keys()):
        raw, row = meta[key], rows[key]
        code = raw["code"]
        record = book["adaptations"].get(key, {})
        name = ae_kits.business_name(code, raw["name"])
        group = row["cabinetGroup"]
        part_of = code.rpartition(".")[0]
        host = ""
        problem = record.get("conflict", "")
        if code in PRICES and not raw.get("mesh"):
            models = [k for k in by_code[PRICES[code]] if k in current and
                      rows[k]["cabinetGroup"] == group and meta[k].get("mesh") and
                      rows[k]["name"] == raw["name"] and meta[k].get("unit") == raw.get("unit") and
                      meta[k].get("measure") == raw.get("measure")]
            if len(models) == 1:
                host = models[0]
            elif key in current:
                problem = "价格规格没有唯一的在用图号"
        if part_of in WELDS and not raw.get("selectable") and code in (part_of + ".01", part_of + ".02"):
            parents = by_code[part_of]
            if len(parents) == 1 and parents[0] in current:
                group = rows[parents[0]]["cabinetGroup"]
            elif key in current:
                problem = "焊件缺少在用总成"
        asset = catalog_corrections.resolve(key, raw, roots) if raw.get("mesh") else None
        present = bool(raw.get("modelCode") and raw.get("version") and raw.get("modelStatus") != "retired"
                       and asset_path(roots, asset, "mesh"))
        if key in current and ae_kits.kit_of(code):
            if not ae_kits.valid_member(raw):
                problem = "套件分件名称或图号与登记不一致"
            members = ae_kits.KITS[ae_kits.kit_of(code)][1]
            if not all(len(by_code[c]) == 1 and by_code[c][0] in current for c in members):
                problem = "套件成员缺失或编码冲突"
        # Never publish asset paths, author identities, source digests or amounts.
        item = dict(name=name, group=group, code=code, version=raw.get("version"),
                    model=raw.get("modelCode") or "", present=present, issue=problem, host=host,
                    structural=record.get("structural", ""), removed=removed.get(key),
                    saved=key in saved, nameIssue=False, matches=record.get("scopes", []))
        if not host and key in current:
            states = assembly.get(key, {}).get("doors", {})
            for state in states.values():
                if state.get("nameIssue"):
                    item["nameIssue"] = True
                if problem or not present:
                    state.update(kind="issue", technical=False, sales=False, label="关联异常" if problem else "缺少模型",
                                 why=problem or "当前版次未找到可用模型")
                    assembly[key].pop("candidate", None)
        index[key] = item
    return dict(materialAssembly=assembly, modelIndex=index)
