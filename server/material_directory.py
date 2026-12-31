"""Editable material dictionaries. Built-ins and imported price metadata stay read-only."""
from copy import deepcopy
import hashlib
import json
import re
import unicodedata

from workspace_common import encoded, need, string

SCHEMA = """
CREATE TABLE IF NOT EXISTS material_directory_entries(
 company TEXT NOT NULL, key TEXT NOT NULL, entry TEXT NOT NULL, PRIMARY KEY(company,key)
);
CREATE TABLE IF NOT EXISTS material_directory_log(
 company TEXT NOT NULL, batch INTEGER NOT NULL REFERENCES material_batches(id),
 changes TEXT NOT NULL, PRIMARY KEY(company,batch)
);
"""
GENERIC = {"附件", "辅料", "外购件", "自制件", "采购件"}
KINDS = ("accessory", "auxiliary")
ACTIONS = dict(add="新增", edit="编辑", delete="删除", merge="合并", disable="停用", enable="启用",
               order="排序", pin="置顶", unpin="取消置顶", strict="修改选料规则")
NAMES = dict(family="柜体系列", model="柜型", category="物料分类")


def normal(text):
    return unicodedata.normalize("NFKC", text).strip().casefold()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def base_entry(key, kind, name, rank, *, parent="", scope="both", preset=False, strict=False):
    return dict(key=key, kind=kind, code="" if kind == "category" else key, name=name, parent=parent,
                aliases=[], scope=scope, status="active", pinned=False, rank=rank, version=0,
                preset=preset, strict=strict)


def purpose(category):
    return category if category and category.removeprefix("其他") not in GENERIC else ""


# XL rows encode the source product family before the row/finish suffix.
# The same drawing may have a separate tariff for each size or material.
# Never infer a link from today's cabinet, folder, visibility or price.
_XL_DRAWINGS = {
    "02": "001", "04": "002", "05": "002", "08": "004",
    "13": "009-LIMIT", **dict.fromkeys(("14", "15", "16", "17"), "009-LIGHT"),
    **dict.fromkeys(map(str, range(20, 31)), "012"),
    **dict.fromkeys(map(str, range(31, 39)), "013"),
    "45": "023", "46": "024", "47": "025", "48": "026", "49": "027",
    "52": "029", "53": "030", "55": "032", "57": "033", "58": "033",
    "62": "036", "63": "036", "69": "050",
}


def cabinet_group(meta, item):
    """Identity of a product, independent of the particular SKU being displayed."""
    from ae_kits import kit_of
    kit = kit_of(meta.get("code"))
    if kit:
        return kit
    name = "".join(normal(meta["name"]).split())
    code = normal(meta.get("code", "")).upper()
    model = normal(meta.get("materialModel") or "").upper()
    if not model:
        xl = re.fullmatch(r"JN-XL-(\d{2})-\d+(?:-[A-Z0-9]+)*", code)
        if xl:
            family = xl[1]
            model = "JN-ATT-" + _XL_DRAWINGS[family] if family in _XL_DRAWINGS else "JN-XL-" + family
        elif re.fullmatch(r"JN-ATT-01[01]-SS", code):
            model = code[:-3]
        elif re.fullmatch(r"JN-MS[\w-]+-(?:STEEL|STAINLESS)", code):
            model = code.rsplit("-", 1)[0]
        elif code.startswith("JN-ATT-036-"):
            model = "JN-ATT-036"
        elif re.fullmatch(r"FJ\.AE\.KZG\.\d+", code):
            model, name = "FJ.AE.KZG", re.sub(r"\d+$", "", name)
        elif code in ("FJ.AE.HDXBGJ", "FJ.AE.HDXBGJ.40"):
            model, name = "FJ.AE.HDXBGJ", name.removesuffix("40")
        else:
            # A purchasing number identifies the product even when the two
            # finishes have different meshes. Unknown drawing numbers stay separate.
            model = code if code.isdecimal() else normal(meta.get("modelCode") or code).upper()
    if model == "JN-ATT-036" and name in ("接地线·编织带", "接地线"):
        name = "接地线"
    if not model or not name:
        return "item:" + item
    return digest([name, model])


def group_members(items, ids):
    need(all(key in items for key in ids), "物料已变更，请刷新目录。", 409)
    groups = {items[key]["cabinetGroup"] for key in ids}
    # Deterministic even if another specification became the displayed default.
    return [key for key, item in items.items() if item["cabinetGroup"] in groups]


def inherited_scope(items, meta, key):
    """New variants inherit only cabinet membership, never a fitting or a tariff."""
    group = cabinet_group(meta, key)
    siblings = [i for i in items.values() if i["cabinetGroup"] == group]
    if not siblings:
        return None
    # Existing assignments keep their exact history. Use the same product
    # scope as the catalogue for a new size, including a previously emptied one.
    targets = {target for sibling in siblings for target in sibling["targets"]}
    if "AE" in targets:
        targets.difference_update(("AE-101", "AE-202"))
    return ["*"] if "*" in targets else sorted(targets)


def read_items(db, company):
    # No prices, notes, customer data or quote identifiers in the directory response.
    result = {}
    for row in db.execute(
            """SELECT p.id,p.kind,p.metadata,a.category,a.targets,a.version FROM price_catalog p
               LEFT JOIN material_assignments a ON a.company=p.company AND a.item=p.id
               WHERE p.company=? AND p.kind IN ('accessory','auxiliary') AND p.archived=0 ORDER BY p.id""",
            (company,)):
        meta = json.loads(row["metadata"])
        original = purpose(meta.get("category"))
        result[row["id"]] = dict(id=row["id"], kind=row["kind"], code=meta["code"], name=meta["name"],
            cabinetGroup=cabinet_group(meta, row["id"]), specification=meta["specification"], original=original,
            category=original if row["category"] is None else row["category"],
            targets=json.loads(row["targets"] or "[]"), version=row["version"] or 0)
    return result


def load(db, company, families, items=None):
    """Merge company overrides by stable keys. No inserts on open or on schema initialization."""
    strict = {r[0] for r in db.execute("SELECT series FROM material_filters WHERE company=?", (company,))}
    entries = {}

    def add(code, name, parent="", preset=False):
        kind = "model" if parent else "family"
        entries[code] = base_entry(code, kind, name, len(entries), parent=parent,
                                   preset=preset, strict=code in strict)

    for group in families:
        add(group["code"], group["name"], preset=True)
        for child in group["models"]:
            add(child["code"], child["name"], group["code"], True)
    for code, name, parent in db.execute(
            "SELECT code,name,parent FROM material_cabinets WHERE company=? ORDER BY rowid", (company,)):
        add(code, name, parent)
    overrides = {key: json.loads(value) for key, value in db.execute(
        "SELECT key,entry FROM material_directory_entries WHERE company=?", (company,))}
    if items is None:
        items = read_items(db, company)
    names = {}
    for item in items.values():
        for name in (item["original"], item["category"]):
            if name:
                names.setdefault(name, set()).add(item["kind"])
    known = {normal(e["name"]) for e in overrides.values() if e["kind"] == "category"}
    for name, kinds in sorted(names.items()):
        key = "~" + normal(name)
        if key not in overrides and normal(name) not in known and key not in entries:
            entries[key] = base_entry(key, "category", name, len(entries),
                                      scope="both" if len(kinds) > 1 else next(iter(kinds)), preset=True)
    entries.update(overrides)
    return entries


def enabled(entries, e):
    return e["status"] == "active" and (not e["parent"] or entries[e["parent"]]["status"] == "active")


def ordered(entries):
    return sorted(entries.values(), key=lambda e: (not e["pinned"], e["rank"], e["key"]))


def snapshot(entries, items):
    return dict(entries=ordered(entries), items=list(items.values()), revision=digest([entries, items]))


def public(entries):
    # 'code' stays the original selection key for old tags and documents. Only displayCode is editable.
    groups, categories, index, strict = {}, [], {}, []
    for entry in ordered(entries):
        key = entry["key"]
        active = enabled(entries, entry)
        if entry["kind"] == "category":
            if active:
                categories.append(dict(name=entry["name"], scope=entry["scope"]))
            continue
        index[key] = dict(code=key, displayCode=entry["code"], name=entry["name"], active=active,
                          aliases=entry["aliases"], parent=entry["parent"])
        if entry.get("selection", {}).get("enabled") is False:
            index[key]["selectionPaused"] = True
        if entry["kind"] == "family":
            if entry["strict"]:
                strict.append(key)
            if active:
                groups[key] = dict(**index[key], models=[])
    for entry in index.values():
        if entry["parent"] and entry["active"]:
            groups[entry["parent"]]["models"].append(entry)
    return dict(families=list(groups.values()), strict=strict, cabinetIndex=index, categories=categories)


def canonical(info, model, series):
    index = info["cabinetIndex"]
    keys = {alias: key for key, e in index.items() for alias in [*e["aliases"], key, e["displayCode"]]}
    standard = {"AE_SINGLE": "AE-101", "AE_DOUBLE": "AE-202"}
    model = keys.get(model, standard.get(model, model))
    if model not in index:
        base = re.sub(r"_(SINGLE|DOUBLE|EXP)$", "", model)
        prefix = next((k for k in sorted(keys, key=len, reverse=True)
                       if not index[keys[k]]["parent"] and model.startswith(k + "-")), "")
        series = re.sub(r"_(SINGLE|DOUBLE)$", "", series)
        family = keys.get(base) or keys.get(prefix) or keys.get(series, series) or model
    else:
        family = index[model]["parent"] or model
    target = index.get(model) or index.get(family)
    return dict(model=model, series=family, strict=family in info["strict"],
                inactive=bool(target and not target["active"]))


def target_names(entries, targets):
    # Keep both sides of the preview and the audit trail independent of later dictionary changes.
    labels = []
    for key in targets:
        if key not in entries:
            labels.append("通用" if key == "*" else key)
            continue
        entry = entries[key]
        code, name = entry["code"], entry["name"]
        text = name if code in name else f"{code} {name}"
        labels.append(text if enabled(entries, entry) else text + "（停用）")
    return labels or ["柜型待分类"]


def related(entry, items):
    if entry["kind"] == "category":
        return [row for row in items.values() if normal(row["category"]) == normal(entry["name"])]
    return [row for row in items.values() if entry["key"] in row["targets"]]


def supports(entry, kind):
    return entry["scope"] in ("both", kind)


def category_entry(entries, name):
    return next((e for e in entries.values() if e["kind"] == "category"
                 and normal(e["name"]) == normal(name)), None)


def load_log(db, company, batch):
    row = db.execute("SELECT changes FROM material_directory_log WHERE company=? AND batch=?",
                     (company, batch)).fetchone()
    return json.loads(row[0]) if row else []


def retain_categories(db, company, families, changes):
    # Pre-directory labels can exist only on assignments. Keep the last one when an item leaves.
    prior = {normal(c["originalCategory"] if c["before"]["category"] is None else c["before"]["category"]) for c in changes
             if c["before"]["category"] != c["after"]["category"] or c["before"]["kind"] != c["after"]["kind"]}
    if any(prior):
        for entry in load(db, company, families).values():
            if entry["kind"] == "category" and normal(entry["name"]) in prior:
                db.execute("INSERT OR IGNORE INTO material_directory_entries VALUES(?,?,?)",
                           (company, entry["key"], encoded(entry)))


def write(db, company, batch, changes):
    if not changes:
        return
    for change in changes:
        entry = change["after"]
        db.execute("""INSERT INTO material_directory_entries VALUES(?,?,?) ON CONFLICT(company,key)
                      DO UPDATE SET entry=excluded.entry""", (company, entry["key"], encoded(entry)))
    db.execute("INSERT INTO material_directory_log VALUES(?,?,?)", (company, batch, encoded(changes)))


def referenced_cabinets(db, company, entries, *, standards=True):
    # Documents can reference a model without containing a selected material.
    found = set()
    queries = [
        "SELECT l.fields FROM lines l JOIN quotes q ON l.quote_id=q.id WHERE q.company=?",
        "SELECT c.snapshot FROM costing_receipts c JOIN quotes q ON c.quote_id=q.id WHERE q.company=?",
        "SELECT snapshot FROM quote_versions WHERE company=?",
        "SELECT initial,draft FROM engineering_model_projects WHERE company=?",
        "SELECT packet FROM engineering_tasks WHERE company=?",
        "SELECT p.payload FROM engineering_project_previews p JOIN engineering_model_projects m ON m.id=p.task_id WHERE m.company=?",
        "SELECT p.payload FROM engineering_cabinet_previews p JOIN engineering_tasks t ON t.id=p.task_id WHERE t.company=?",
    ]

    def scan(value):
        if isinstance(value, list):
            for v in value:
                scan(v)
        elif isinstance(value, dict):
            for k, v in value.items():
                if k in ("model", "series", "product_code") and isinstance(v, str):
                    found.add(v.upper())
                elif k == "configuration" and isinstance(v, dict) and v.get("kind") in ("single", "double"):
                    found.add("AE-101" if v["kind"] == "single" else "AE-202")
                elif isinstance(v, (list, dict)):
                    scan(v)

    for sql in queries:
        for row in db.execute(sql, (company,)):
            for field in row:
                if field:
                    scan(json.loads(field))
    if standards and db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cabinet_configurations'").fetchone():
        # Protect both published configurations and drafts from a deletion or an undo of a new family.
        found.update(row[0] for row in db.execute("SELECT DISTINCT target FROM cabinet_configurations WHERE company=?",
                                                 (company,)))
    info = public(entries)
    codes = set()
    for code in found:
        ctx = canonical(info, code, "")
        codes.update((ctx["model"], ctx["series"]))
    return codes


def valid_name(value, kind):
    name = string(value, 60 if kind == "category" else 64)
    need(name and not any(ord(c) < 32 for c in name), "请填写有效的名称。")
    if kind == "category":
        need(purpose(name) and name not in {"未分类", "用途未分类", "待分类", "柜型待分类"}, "请填写具体用途分类。")
    return name


def ensure_unique(entries, entry):
    kind, key = entry["kind"], entry["key"]
    if kind == "category":
        other = any(e["key"] != key and e["kind"] == kind and normal(e["name"]) == normal(entry["name"])
                    for e in entries.values())
        need(not other, "分类名称已存在。请选用已有分类或恢复已删除的分类。", 409)
        return
    code = entry["code"]
    need(re.fullmatch(r"[A-Z0-9\u4e00-\u9fff][A-Z0-9_:.\-\u4e00-\u9fff]*", code),
         "编码可使用中文、字母、数字及 - _ : .，请以中文、字母或数字开头。")
    need(code not in ("AE_SINGLE", "AE_DOUBLE") and not any(
        code in (e["key"], e["code"], *e["aliases"]) for e in entries.values() if e["key"] != key),
        "编码已存在或已用于历史记录，请换一个编码。", 409)


def put(entries, items, data, kind, editing=None):
    name = valid_name(data.get("name"), kind)
    code = "" if kind == "category" else string(data.get("code"), 48).upper()
    key = editing["key"] if editing else ("~" + normal(name) if kind == "category" else code)
    if not editing and kind == "category" and key in entries and not category_entry(entries, name):
        # An earlier rename may have freed the label. Never reuse that entry's stable key.
        key = "~" + digest([key, len(entries)])
    need(editing or key not in entries, "目录中已有该编码或名称，请检查停用和已删除的条目。", 409)
    entry = dict(editing) if editing else base_entry(key, kind, name, max((e["rank"] for e in entries.values()), default=0) + 1)
    if editing and editing["code"] != code:
        entry["aliases"] = sorted(({*entry["aliases"], entry["code"]} - {code, key}))
    entry.update(name=name, code=code)
    if kind == "category":
        scope = data.get("scope", entry["scope"])
        need(scope in (*KINDS, "both"), "请选择适用物料库。")
        entry["scope"] = scope
        if editing and scope != editing["scope"]:
            need(all(supports(entry, row["kind"]) for row in related(editing, items)),
                 "已有其他库的物料使用此分类，请先转移这些物料。", 409)
    if kind == "model":
        parent = string(data.get("parent"), 48)
        need(parent in entries and entries[parent]["kind"] == "family" and enabled(entries, entries[parent]),
             "请选择已启用的所属系列。")
        entry["parent"] = parent
    ensure_unique(entries, entry)
    entries[key] = entry
    return entry


def reorder(entries, entry, anchor, after):
    need(anchor in entries and anchor != entry["key"], "请指定有效的排序位置。")
    siblings = [e for e in ordered(entries) if e["kind"] == entry["kind"] and e["parent"] == entry["parent"]
                and e["status"] != "deleted" and e["pinned"] == entry["pinned"]]
    need(entries[anchor] in siblings, "仅可在同一层级、同一置顶分组内排序。")
    siblings.remove(entry)
    siblings.insert(siblings.index(entries[anchor]) + int(after), entry)
    # Preserve gaps in the legacy order to avoid editing unrelated siblings.
    for rank, sibling in zip(sorted(e["rank"] for e in siblings), siblings):
        sibling["rank"] = rank


def dependency(entries, items, entry):
    # A directory undo must never orphan later assignments, children, or category transfers.
    members = [(r["id"], r["kind"], r["category"] if entry["kind"] == "category" else r["targets"])
               for r in related(entry, items)]
    children = sorted(e["key"] for e in entries.values()
                      if e["parent"] == entry["key"] and e["status"] != "deleted")
    return digest([members, children])


def position(entries, entry):
    siblings = (e for e in ordered(entries) if e["kind"] == entry["kind"] and e["parent"] == entry["parent"]
                and e["pinned"] == entry["pinned"] and e["status"] != "deleted")
    return next((i for i, e in enumerate(siblings, 1) if e["key"] == entry["key"]), None)


def difference(entries, updated, items, patches):
    future = {k: {**r, **patches.get(k, {})} for k, r in items.items()}
    changed = []
    for key, entry in updated.items():
        prior = entries.get(key)
        if prior == entry:
            continue
        entry["version"] = (prior or {}).get("version", 0) + 1
        previous = related(prior, items) if prior else []
        covers = set()
        if entry["kind"] == "family":
            covers = {e["key"] for e in entries.values() if e["parent"] == key and e["status"] != "deleted"}
        elif entry["kind"] == "model":
            covers = {entry["parent"], (prior or {}).get("parent")}
        direct = {r["id"] for r in previous}
        inherited = sum(1 for r in items.values() if r["id"] not in direct and covers.intersection(r["targets"]))
        change = dict(before=prior, after=entry, linked=len(previous), coverage=inherited,
                      links=dependency(updated, future, entry))
        if prior and prior["rank"] != entry["rank"]:
            change.update(fromPosition=position(entries, prior), toPosition=position(updated, entry))
        changed.append(change)
    return changed


def reverse(db, company, entries, items, log):
    restored = deepcopy(entries)
    retiring = [c["after"] for c in log if not c["before"] or c["before"]["status"] == "deleted"]
    historic = referenced_cabinets(db, company, entries) if any(e["kind"] != "category" for e in retiring) else set()
    for change in log:
        after, before = change["after"], change["before"]
        key = after["key"]
        need(entries.get(key) == after and change["links"] == dependency(entries, items, after),
             f"「{after['name']}」或其关联已更改，无法覆盖后续操作。", 409)
        restored[key] = {**(before or dict(after, status="deleted")), "version": after["version"]}
        if key in historic and restored[key]["status"] == "deleted":
            restored[key]["status"] = "disabled"
    for change in log:
        entry = restored[change["after"]["key"]]
        if entry["status"] == "deleted":
            continue
        ensure_unique(restored, entry)
        if entry["parent"]:
            need(restored[entry["parent"]]["status"] != "deleted", "请先恢复所属系列。", 409)
    return restored


def modify(db, company, entries, items, data, references):
    task, kind = data.get("task"), data.get("kind")
    need(isinstance(task, str) and task in ACTIONS and isinstance(kind, str) and kind in NAMES,
         "目录操作不正确。")
    need(data.get("revision") == digest([entries, items]), "目录或物料已更新，请刷新目录后重试。", 409)
    updated = deepcopy(entries)
    title = ACTIONS[task] + ("" if task == "strict" else NAMES[kind])
    patches = {}
    if task == "add":
        put(updated, items, data, kind)
        return title, updated, patches
    keys = data.get("keys")
    need(isinstance(keys, list) and 0 < len(keys) <= 500 and
         all(isinstance(k, str) and k in updated and updated[k]["kind"] == kind for k in keys)
         and len(keys) == len(set(keys)), "请选择同一类型的有效条目。")
    need(len(keys) == 1 or task in ("enable", "disable", "merge"), "请逐项处理。")
    rows = [updated[k] for k in keys]
    entry = rows[0]
    need(task == "enable" or all(e["status"] != "deleted" for e in rows), "请先恢复已删除的条目。", 409)

    if task == "edit":
        new = put(updated, items, data, kind, entry)
        if kind == "category" and new["name"] != entry["name"]:
            for row in related(entry, items):
                patches[row["id"]] = dict(category=new["name"])
    elif task in ("enable", "disable"):
        for e in rows:
            if task == "enable" and e["parent"]:
                need(enabled(updated, updated[e["parent"]]), "请先启用所属系列。")
            e["status"] = "active" if task == "enable" else "disabled"
    elif task == "order":
        reorder(updated, entry, string(data.get("anchor"), 180), data.get("after") is True)
    elif task in ("pin", "unpin"):
        entry["pinned"] = task == "pin"
    elif task == "strict":
        need(kind == "family" and type(data.get("enable")) is bool and enabled(updated, entry), "请先启用该系列。")
        entry["strict"] = data["enable"]
    elif task in ("delete", "merge"):
        need(task != "merge" or kind == "category", "仅支持合并用途分类。")
        to = string(data.get("to"), 180)
        dest = updated.get(to)
        need(not to or (dest and to not in keys and enabled(updated, dest) and
             (kind == "category") == (dest["kind"] == "category")), "请选择有效的转移目标。")
        need(task != "merge" or dest, "请选择要合并到的分类。")
        historic = referenced_cabinets(db, company, entries) if kind != "category" else set()
        linked_ids = {r["id"] for e in rows for r in related(e, items)}
        refs = references(db, company, sorted(linked_ids)) if linked_ids else {}
        for e in rows:
            key = e["key"]
            if kind == "family":
                need(not any(v["parent"] == key and v["status"] != "deleted" for v in updated.values()),
                     "该系列仍有子柜型，请先调整子柜型的所属系列、删除子柜型或停用整个系列。", 409)
            linked = related(e, items)
            if kind == "category":
                need(not linked or dest or data.get("clear") is True, "请指定转移分类或选择用途未分类。")
            else:
                need(not linked or dest, "该柜型仍关联物料，请指定转移目标或停用以保留原关联。", 409)
            for row in linked:
                if kind == "category":
                    need(not dest or supports(dest, row["kind"]), "目标分类不适用于所有关联物料，请先调整适用库。")
                    patches[row["id"]] = dict(category=dest["name"] if dest else "")
                else:
                    targets = set(row["targets"])
                    targets.remove(key)
                    targets.add(to)
                    targets = {v for v in targets if updated[v]["parent"] not in targets}
                    patches[row["id"]] = dict(targets=sorted(targets))
            protected = key in historic or any(any(refs[r["id"]].values()) for r in linked)
            e["status"] = "disabled" if protected else "deleted"
            if protected:
                title = "转移后停用（保留历史引用）" if linked else "停用（保留历史引用）"
    return title, updated, patches
