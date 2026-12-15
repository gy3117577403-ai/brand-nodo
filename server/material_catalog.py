"""Company-scoped part classification. Price metadata and document snapshots are immutable here."""
import hashlib
import json
from pathlib import Path
import re

from workspace_common import encoded, need, string

FAMILIES = json.loads((Path(__file__).resolve().parents[1] /
                       "arc-segmented-control/src/material-families.json").read_text("utf-8"))
LABELS = {"accessory": "自制件", "auxiliary": "采购件"}
KINDS = tuple(LABELS)
MANAGERS = {"admin", "engineering"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS material_assignments(
 company TEXT NOT NULL, item TEXT NOT NULL, category TEXT, targets TEXT NOT NULL, version INTEGER NOT NULL,
 PRIMARY KEY(company,item), FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
);
CREATE TABLE IF NOT EXISTS material_cabinets(
 company TEXT NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, parent TEXT NOT NULL,
 PRIMARY KEY(company,code)
);
CREATE TABLE IF NOT EXISTS material_filters(
 company TEXT NOT NULL, series TEXT NOT NULL, PRIMARY KEY(company,series)
);
CREATE TABLE IF NOT EXISTS material_batches(
 id INTEGER PRIMARY KEY, company TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL,
 action TEXT NOT NULL, changes TEXT NOT NULL, restored_from INTEGER
);
CREATE INDEX IF NOT EXISTS material_batches_recent ON material_batches(company,id DESC);
"""


def display_category(kind, category):
    base = category.removeprefix("其他")
    if base in ("附件", "外购件", "辅料", *LABELS.values()):
        return category.removesuffix(base) + LABELS[kind]
    return category


def catalog(db, company):
    groups = {g["code"]: {**g, "models": list(g["models"])} for g in FAMILIES}
    for code, name, parent in db.execute(
            "SELECT code,name,parent FROM material_cabinets WHERE company=? ORDER BY rowid", (company,)):
        if not parent:
            groups[code] = dict(code=code, name=name, models=[])
        else:
            groups[parent]["models"].append(dict(code=code, name=name))
    strict = [r[0] for r in db.execute("SELECT series FROM material_filters WHERE company=? ORDER BY series", (company,))]
    return dict(families=list(groups.values()), strict=strict)


def configure(db, company, data):
    info = catalog(db, company)
    parents = {family["code"] for family in info["families"]}
    if data.get("action") == "strict":
        series, enable = data.get("series"), data.get("enable")
        need(isinstance(series, str) and series in parents and type(enable) is bool, "请选择有效的柜体系列。")
        need((series in info["strict"]) != enable, "筛选状态已改变，请刷新后重试。", 409)
        if enable:
            db.execute("INSERT INTO material_filters VALUES(?,?)", (company, series))
        else:
            db.execute("DELETE FROM material_filters WHERE company=? AND series=?", (company, series))
    else:
        need(data.get("action") == "add", "未知的目录操作。")
        code, name = string(data.get("code"), 48).upper(), string(data.get("name"), 64)
        parent = string(data.get("parent"), 48)
        need(not parent or parent in parents, "请先选择一个已有系列。")
        need(re.fullmatch(r"[A-Z0-9\u4e00-\u9fff][A-Z0-9_:.\-\u4e00-\u9fff]*", code) and name,
             "请填写名称和唯一编码，编码可使用中文、字母、数字及 - _ : .。")
        need(code not in parents and not any(m["code"] == code for g in info["families"] for m in g["models"]),
             "该编码已存在，请直接选择已有系列或柜型。", 409)
        db.execute("INSERT INTO material_cabinets VALUES(?,?,?,?)", (company, code, name, parent))
    return catalog(db, company)


def assignments(db, company):
    return {row["item"]: dict(category=row["category"], targets=json.loads(row["targets"]), version=row["version"])
            for row in db.execute("SELECT * FROM material_assignments WHERE company=?", (company,))}


def context(info, model="", series=""):
    model, series = string(model, 120).upper(), string(series, 120).upper()
    model = {"AE_SINGLE": "AE-101", "AE_DOUBLE": "AE-202"}.get(model, model)
    # An exact model wins over a supplied family, including unsaved cabinet edits.
    owner = next((g["code"] for g in info["families"] if model == g["code"]
                  or any(m["code"] == model for m in g["models"])), None)
    base = re.sub(r"_(SINGLE|DOUBLE|EXP)$", "", model)
    known = {g["code"] for g in info["families"]}
    prefix = next((g for g in sorted(known, key=len, reverse=True) if model.startswith(g + "-")), None)
    family = owner or (base if base in known else prefix) or re.sub(r"_(SINGLE|DOUBLE)$", "", series) or model
    return dict(model=model, series=family, strict=family in info["strict"])


def matches(targets, ctx):
    if not ctx["series"] and not ctx["model"]:
        return True
    if not targets:
        return not ctx["strict"]
    return "*" in targets or ctx["series"] in targets or ctx["model"] in targets


def describe(record, states, ctx=None):
    state = states.get(record["id"], {})
    record.update(targets=state.get("targets", []), managementVersion=state.get("version", 0))
    if state.get("category"):
        record["category"] = state["category"]
    if ctx:
        record["applicable"] = matches(record["targets"], ctx)
    return record


def incompatible(db, company, fields, ids):
    if not ids:
        return []
    info = catalog(db, company)
    ctx = context(info, fields.get("model"), fields.get("series"))
    states = assignments(db, company)
    return [key for key in ids if not matches(states.get(key, {}).get("targets", []), ctx)]


def validate_parts(db, company, fields, parts):
    names = {p["id"]: p["name"] for p in parts}
    invalid = incompatible(db, company, fields, names)
    need(not invalid, "以下物料不适用当前柜型，请先移除或更换：" + "、".join(names[k] for k in invalid[:6]), 409)


def change_targets(info, old, mode, selected):
    families = {g["code"]: [m["code"] for m in g["models"]] for g in info["families"]}
    known = set(families).union(*families.values())
    need(mode in ("replace", "append", "remove") and isinstance(selected, list)
         and all(isinstance(k, str) and k in known for k in selected), "适用柜型无效。")
    need(selected or mode == "replace", "请选择需要调整的柜型。")
    if mode == "replace":
        result = set(selected)
    elif mode == "append":
        if old == ["*"]:
            return old
        result = set(old).union(selected)
    else:
        need(old != ["*"], "通用物料请用覆盖设置指定适用范围。")
        result = set(old)
        for group, leaves in families.items():
            if group in selected:
                result.difference_update([group, *leaves])
            elif group in result and set(leaves).intersection(selected):
                result.remove(group)
                result.update(leaves)
        result.difference_update(selected)
    for group, leaves in families.items():
        if group in result:
            result.difference_update(leaves)
    return sorted(result)


def references(db, company, ids):
    # Return counts only. Never reveal other users' quote numbers, prices or customers.
    result = {key: dict(quotes=0, receipts=0, projects=0, drafts=0) for key in ids}
    sources = [
        ("quotes", "lines l JOIN quotes q ON l.quote_id=q.id", "l.fields", "$.catalogParts", "q.company"),
        ("receipts", "costing c JOIN quotes q ON c.quote_id=q.id", "c.snapshot", "$.line.fields.catalogParts", "q.company"),
        ("drafts", "engineering_model_projects m", "m.draft", "$.parts", "m.company"),
        ("projects", "engineering_project_previews p JOIN engineering_model_projects m ON m.id=p.task_id",
         "p.payload", "$.assembly", "m.company"),
        ("projects", "engineering_cabinet_previews p JOIN engineering_tasks t ON t.id=p.task_id",
         "p.payload", "$.assembly", "t.company"),
    ]
    for kind, source, value, path, tenant in sources:
        joins = (f"json_each({value},?) AS part" if kind in ("drafts", "projects") else
                 f"json_each({value},?) AS groups, json_each(groups.value) AS part")
        for key, count in db.execute(
                f"""SELECT json_extract(part.value,'$.id') AS material_id,count(*)
                    FROM {source}, {joins}
                    WHERE {tenant}=? AND material_id IN (SELECT value FROM json_each(?))
                    GROUP BY material_id""", (path, company, encoded(list(ids)))):
            result[key][kind] += count
    return result


def history(db, company, key="", before=0):
    rows = db.execute(
        """SELECT * FROM material_batches b WHERE company=? AND (?=0 OR id<?)
           AND (?='' OR EXISTS(SELECT 1 FROM json_each(b.changes) j WHERE json_extract(j.value,'$.id')=?))
           ORDER BY id DESC LIMIT 21""", (company, before, before, key, key)).fetchall()
    items = [dict(id=r["id"], actor=r["actor"], created=r["created"], action=r["action"],
                  changes=json.loads(r["changes"]), restoredFrom=r["restored_from"]) for r in rows[:20]]
    return dict(items=items, more=len(rows) > 20)


ACTIONS = {"move": "迁移物料", "category": "修改分类", "scope": "设置适用柜型", "restore": "恢复变更"}


def plan(db, company, data, show_prices):
    action = data.get("action")
    need(isinstance(action, str) and action in ACTIONS, "请选择管理操作。")
    undo = {}
    if action == "restore":
        batch = data.get("batch")
        need(type(batch) is int, "请选择要恢复的批次。")
        row = db.execute("SELECT changes FROM material_batches WHERE company=? AND id=?", (company, batch)).fetchone()
        need(row, "找不到这一批变更。", 404)
        undo = {c["id"]: c for c in json.loads(row["changes"])}
        ids = list(undo)
    else:
        ids = data.get("ids")
    need(isinstance(ids, list) and 0 < len(ids) <= 500 and all(isinstance(k, str) for k in ids)
         and len(set(ids)) == len(ids), "每次请选择 1–500 条不同档案。")
    info = catalog(db, company)
    states = assignments(db, company)
    impacts = references(db, company, ids)
    changes = []
    for key in ids:
        row = db.execute("SELECT * FROM price_catalog WHERE company=? AND id=? AND archived=0", (company, key)).fetchone()
        need(row and row["kind"] in KINDS, "物料已不可用，请刷新目录。", 409)
        meta = json.loads(row["metadata"])
        old = dict(kind=row["kind"], **states.get(key, dict(category=None, targets=[], version=0)))
        new = old.copy()
        if action == "move":
            target = data.get("kind")
            need(target in KINDS and target != old["kind"], "物料所在库已改变，请重新选择。", 409)
            new["kind"] = target
        elif action == "category":
            category = string(data.get("category"), 60)
            need(category and category not in ("附件", "辅料", "外购件", "自制件", "采购件"), "请填写具体用途分类。")
            new["category"] = category
        elif action == "scope":
            mode = data.get("mode")
            new["targets"] = ["*"] if mode == "all" else change_targets(info, old["targets"], mode, data.get("targets"))
        else:
            need(old == undo[key]["after"], f"「{meta['name']}」有后续变更，不能直接覆盖。请先核对最新记录。", 409)
            new = undo[key]["before"].copy()
        if new == old:
            continue
        new["version"] = old["version"] + 1
        item = dict(id=key, name=meta["name"], specification=meta["specification"], code=meta["code"],
                    originalCategory=display_category(old["kind"], meta.get("category", "")),
                    targetCategory=display_category(new["kind"], meta.get("category", "")),
                    before=old, after=new, refs=impacts[key],
                    priceVersion=row["revision"])
        if show_prices:
            item.update(price=row["price"], unit=meta["unit"])
        changes.append(item)
    need(changes, "所选档案已经符合本次设置，无需更改。")
    result = dict(action=ACTIONS[action], changes=changes, skipped=len(ids)-len(changes))
    result["check"] = hashlib.sha256(encoded([company, data.get("batch"), result]).encode()).hexdigest()
    return result


def apply(db, company, data, show_prices, actor, now):
    need(db.in_transaction, "请在一次事务内完成物料管理。", 409)
    result = plan(db, company, data, show_prices)
    need(data.get("check") == result["check"], "预览后资料有更新，请重新预览再确认。", 409)
    for item in result["changes"]:
        item.pop("price", None)
        state = item["after"]
        if item["before"]["kind"] != state["kind"]:
            db.execute("UPDATE price_catalog SET kind=? WHERE company=? AND id=?", (state["kind"], company, item["id"]))
        db.execute("""INSERT INTO material_assignments VALUES(?,?,?,?,?)
                      ON CONFLICT(company,item) DO UPDATE SET category=excluded.category,
                      targets=excluded.targets, version=excluded.version""",
                   (company, item["id"], state["category"], encoded(state["targets"]), state["version"]))
    batch = db.execute("""INSERT INTO material_batches(company,actor,created,action,changes,restored_from)
                          VALUES(?,?,?,?,?,?)""",
                       (company, actor, now, result["action"], encoded(result["changes"]),
                        data["batch"] if data["action"] == "restore" else None)).lastrowid
    return dict(id=batch, count=len(result["changes"]))
