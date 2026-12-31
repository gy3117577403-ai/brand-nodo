"""Company-scoped part classification. Price metadata and document snapshots are immutable here."""
import json
from pathlib import Path
from datetime import datetime, timezone

import material_directory as directory
import material_fittings as fittings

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
CREATE TABLE IF NOT EXISTS material_ae_admissions(
 company TEXT NOT NULL, item TEXT NOT NULL,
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
""" + directory.SCHEMA + fittings.SCHEMA


def display_category(kind, category):
    base = category.removeprefix("其他")
    if base in ("附件", "外购件", "辅料", *LABELS.values()):
        return category.removesuffix(base) + LABELS[kind]
    return category


def catalog(db, company):
    return directory.public(directory.load(db, company, FAMILIES))


def directory_view(db, company):
    items = directory.read_items(db, company)
    return directory.snapshot(directory.load(db, company, FAMILIES, items), items)


def configure(db, company, data, actor="admin"):
    # Older clients only have add and strict. Keep them on the same validation and undo path.
    if not db.in_transaction:
        with db:
            db.execute("BEGIN IMMEDIATE")
            return configure(db, company, data, actor)
    task = data.get("action")
    need(task in ("strict", "add"), "未知的目录操作。")
    payload = dict(data, action="directory", task=task, kind="model" if data.get("parent") else "family",
                   revision=directory_view(db, company)["revision"])
    if task == "strict":
        payload.update(kind="family", keys=[data.get("series")])
    result = plan(db, company, payload, False)
    apply(db, company, dict(payload, check=result["check"]), False, actor, datetime.now(timezone.utc).isoformat())
    return catalog(db, company)


def assignments(db, company):
    # Absence is intentional for all pre-existing assignments, including reviewed parts.
    return {row["item"]: dict(category=row["category"], targets=json.loads(row["targets"]), version=row["version"],
                              **({"aeRule": True} if row["admitted"] else {}))
            for row in db.execute("""SELECT a.*, b.item IS NOT NULL AS admitted FROM material_assignments a
                                     LEFT JOIN material_ae_admissions b USING(company,item)
                                     WHERE a.company=?""", (company,))}


def ae_models(info, targets):
    """The general quotation fallback '*' is not an explicit AE classification."""
    return {code for code in ("AE-101", "AE-202")
            if (entry := info["cabinetIndex"].get(code)) and entry.get("active")
            and (code in targets or entry["parent"] == "AE" and "AE" in targets)}


def context(info, model="", series=""):
    model, series = string(model, 120).upper(), string(series, 120).upper()
    ctx = directory.canonical(info, model, series)
    if not ctx["inactive"] and (model in {"AE_SINGLE", "AE_DOUBLE"} or (series == "AE" and not model)):
        # New sales AE cabinets also use parts already classified for the former series.
        aliases = {code for code in ("JA", "JE") if info["cabinetIndex"].get(code, {}).get("active")}
        if model:
            suffix = model.removeprefix("AE")
            aliases.update(code + suffix for code in tuple(aliases)
                           if info["cabinetIndex"].get(code + suffix, {}).get("active"))
        ctx["compatibleTargets"] = sorted(aliases)
    return ctx


def matches(targets, ctx):
    if not ctx["series"] and not ctx["model"]:
        return True
    if not targets:
        return not ctx["strict"]
    applicable = {ctx["series"], ctx["model"], *ctx.get("compatibleTargets", ())}
    return "*" in targets or (not ctx.get("inactive") and not applicable.isdisjoint(targets))


def detached_groups(db, company):
    """An explicitly emptied product must not enter a lenient picker as unclassified.

    Keep the distinction in the existing versioned action journal so an undo
    restores the old behaviour even for a group that was never classified.
    """
    latest = {}
    for row in db.execute("""SELECT json_extract(changes,'$[0].groupVisibility')
        FROM material_batches WHERE company=? AND instr(changes,'"groupVisibility"')>0 ORDER BY id""", (company,)):
        for group, flag in json.loads(row[0] or "{}").items():
            latest[group] = flag["detached"]
    return {key for key, detached in latest.items() if detached}


def describe(record, states, ctx=None, *, detached=()):
    state = states.get(record["id"], {})
    record.update(targets=state.get("targets", []), managementVersion=state.get("version", 0),
                  aeRule=bool(state.get("aeRule")))
    if state.get("category") is not None:
        record["category"] = state["category"]
    record["purpose"] = directory.purpose(record["category"])
    if ctx:
        blocked = (not record["targets"] and (ctx["series"] or ctx["model"])
                   and record.get("cabinetGroup") in detached)
        record["applicable"] = not blocked and matches(record["targets"], ctx)
    return record


def incompatible(db, company, fields, ids):
    if not ids:
        return []
    info = catalog(db, company)
    ctx = context(info, fields.get("model"), fields.get("series"))
    states = assignments(db, company)
    detached = detached_groups(db, company) if not ctx["strict"] and (ctx["series"] or ctx["model"]) else set()
    items = directory.read_items(db, company) if detached else {}
    result = []
    for key in ids:
        targets = states.get(key, {}).get("targets", [])
        if not matches(targets, ctx) or (not targets and items.get(key, {}).get("cabinetGroup") in detached):
            result.append(key)
    return result


def validate_parts(db, company, fields, parts, *, independent=False):
    names = {p["id"]: p["name"] for p in parts}
    invalid = list(incompatible(db, company, fields, names))
    if invalid and independent and fields.get("model") in ("AE-101", "AE-202"):
        import ae_wall, material_standards
        from mount_stud_rule import wall_registered
        wall = wall_registered(db, company)
        if wall:
            inventory = material_standards.inventory(db, company)
            ae_wall.prepare(inventory, fields["model"], wall)
            for part in parts:
                item = inventory.get(part["id"], {})
                if (part["id"] in invalid and item.get("wallTrial") and part.get("version") == item["version"]
                        and part.get("code") == item["code"]):
                    invalid.remove(part["id"])
    if invalid and independent and fields.get("model") == "AE-202":
        import ae_lifting
        import material_standards
        import ae_outfit
        from mount_stud_rule import lifting_registered, base_window_registered
        windows = base_window_registered(db, company)
        if windows:
            stock = material_standards.inventory(db, company)
            ae_outfit.prepare_plinth(stock, fields["model"], windows)
            for part in parts:
                item = stock.get(part["id"], {})
                if (part["id"] in invalid and item.get("plinthTrial") and part.get("version") == item["version"]
                        and part.get("code") == item["code"]):
                    invalid.remove(part["id"])
        rule = lifting_registered(db, company)
        if rule:
            items = material_standards.inventory(db, company)
            ae_lifting.prepare(items, fields["model"], rule)
            for part in parts:
                item = items.get(part["id"], {})
                if (part["id"] in invalid and item.get("liftingTrial") and item["code"] == rule["code"]
                        and part.get("version") == item["version"]):
                    invalid.remove(part["id"])
    if invalid:
        info = catalog(db,company)
        for part in parts:
            if part["id"] not in invalid or not part.get("version"):
                continue
            stored = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=? AND archived=0",
                                (company,part["id"])).fetchone()
            if not stored:
                continue
            row = json.loads(stored[0])
            past = fittings.at_version(row,part["version"])
            if past is not row and fields.get("model") in past.get("targets", ()) and info["cabinetIndex"].get(
                    fields["model"],{}).get("active"):
                invalid.remove(part["id"])
    need(not invalid, "以下物料不适用当前柜型，请先移除或更换：" + "、".join(names[k] for k in invalid[:6]), 409)


def change_targets(info, old, mode, selected):
    families = {g["code"]: [m["code"] for m in g["models"]] for g in info["families"]}
    known = set(families).union(*families.values())
    # Inactive links may be retained or removed, never added to new selections.
    known.update(k for k in old if k != "*")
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
    # A group can include an older SKU that already satisfied this request.
    # Never rewrite that SKU just to reorder unrelated cabinet codes.
    if mode != "replace" and result == set(old):
        return old
    for group, leaves in families.items():
        if group in result:
            result.difference_update(leaves)
    return old if result == set(old) else sorted(result)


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
                  changes=json.loads(r["changes"]), directory=directory.load_log(db, company, r["id"]),
                  restoredFrom=r["restored_from"]) for r in rows[:20]]
    return dict(items=items, more=len(rows) > 20)


ACTIONS = {"directory": "管理目录", "move": "迁移物料", "category": "修改分类", "scope": "设置适用柜型", "restore": "恢复变更"}


def moved_parts(db, company):
    """Map actual transfers to (technical fingerprint kind, current price kind).

    A classification change is not a new model. Keep the fingerprint input in
    the existing transfer log, never rewrite a match, review, or price record's
    metadata. Pre-existing transfers without that input keep their current basis.
    """
    moves = {}
    for raw, in db.execute(
            """SELECT changes FROM material_batches WHERE company=? AND action IN (?,?) ORDER BY id""",
            (company, ACTIONS["move"], ACTIONS["restore"])):
        for change in json.loads(raw):
            before, after = change["before"]["kind"], change["after"]["kind"]
            if before != after:
                moves[change["id"]] = (change.get("assemblyKind", after), after)
    return moves


def removal_impact(db, company, info, changes):
    """Use the effective configuration tree, never a draft or an old quote."""
    import material_standards as standards
    from standard_library import catalog_rules

    inventory = standards.inventory(db, company)
    if not any(c["id"] in inventory for c in changes):
        return ""
    relations = standards.catalog_relations(info, inventory)
    catalog_rules(db, company, info, inventory, relations)
    removed = {}
    for change in changes:
        for model, entry in info["cabinetIndex"].items():
            if not entry["parent"] or not entry["active"]:
                continue
            scope = {model, entry["parent"]}
            if scope.intersection(change["before"]["targets"]) and not scope.intersection(change["after"]["targets"]):
                removed.setdefault(model, set()).add(change["id"])

    notes = set()
    for model, ids in removed.items():
        for key in sorted(ids & inventory.keys()):
            item = inventory[key]
            rules = standards.rules_for(item, model, info)
            need(not any(r["mode"] == "standard" for r in rules),
                 f"「{item['name']}」是必需标配，请先在标准配置库更换。")
            for peer, link in relations.get(key, {}).items():
                if model not in link["models"] or peer in ids:
                    continue
                dependent = link["direction"] == "parent" and any(
                    r["qty"]["type"] == "follow" or r["mode"] == "conditional" for r in rules)
                need(not dependent, f"「{item['name']}」随「{link['name']}」配置，请先调整配套规则。")
                if link["direction"] == "child":
                    notes.add("随件")
            if any(r["mode"] == "conditional" for r in rules):
                notes.add("条件标配")
    return "移出将影响新选型的" + "和".join(sorted(notes)) + "。" if notes else ""


def _membership(items, members, changes=()):
    # A group undo must also check siblings which already had the requested
    # scope and therefore did not need a write in the original batch.
    patches = {change["id"]: change["after"] for change in changes}
    return directory.digest([
        (key, items[key]["cabinetGroup"], items[key]["kind"], state["version"], state["targets"])
        for key in members for state in (patches.get(key, items[key]),)
    ])


def plan(db, company, data, show_prices):
    action = data.get("action")
    need(isinstance(action, str) and action in ACTIONS, "请选择管理操作。")
    items = directory.read_items(db, company)
    entries = directory.load(db, company, FAMILIES, items)
    info = directory.public(entries)
    title, updated, patches, undo = ACTIONS[action], entries, {}, {}
    if action == "directory":
        title, updated, patches = directory.modify(db, company, entries, items, data, references)
        ids = list(patches)
    elif action == "restore":
        batch = data.get("batch")
        need(type(batch) is int, "请选择要恢复的批次。")
        row = db.execute("SELECT changes FROM material_batches WHERE company=? AND id=?", (company, batch)).fetchone()
        need(row, "找不到这一批变更。", 404)
        undo = {c["id"]: c for c in json.loads(row["changes"])}
        # The retired AE placeholder can occur in mixed, historical category batches.
        # Keep the audit trail and restore only the remaining articles in that batch.
        ids = [k for k, change in undo.items() if k in items or
               (k, change.get("code")) != ("auxiliary-model-17", "JN-AE-LOCK-ROD")]
        log = directory.load_log(db, company, batch)
        if log:
            updated = directory.reverse(db, company, entries, items, log)
    else:
        ids = data.get("ids")
    need(isinstance(ids, list) and (action in ("directory", "restore") or 0 < len(ids) <= 500)
         and all(isinstance(k, str) for k in ids)
         and len(set(ids)) == len(ids), "每次请选择 1–500 条不同档案。")
    members = []
    if action in ("scope", "category"):
        # Read before any price/permission projection. The client only needs
        # to supply one representative, even from a filtered specification.
        ids = members = directory.group_members(items, ids)
    elif action == "restore" and ids:
        stamp = next((c["groupCheck"] for c in undo.values() if "groupCheck" in c), None)
        if stamp:
            members = directory.group_members(items, ids)
            need(_membership(items, members) == stamp,
                 "这组物料的规格或柜型已变更，不能覆盖后续操作。", 409)
        elif not log and any(c["before"]["targets"] != c["after"]["targets"] for c in undo.values()):
            # A legacy single-SKU undo would silently split the group again.
            members = directory.group_members(items, ids)
            need(set(members) == set(ids), "旧记录仅涉及部分规格，请在物料总库按组调整柜型。", 409)
    states = assignments(db, company)
    impacts = references(db, company, ids) if ids else {}
    detaching = action == "scope" and data.get("mode") == "remove"
    changes = []
    check_rules = False
    for key in ids:
        row = db.execute("SELECT * FROM price_catalog WHERE company=? AND id=? AND archived=0", (company, key)).fetchone()
        need(row and row["kind"] in KINDS, "物料已不可用，请刷新目录。", 409)
        meta = json.loads(row["metadata"])
        old = dict(kind=row["kind"], **states.get(key, dict(category=None, targets=[], version=0)))
        new = old.copy()
        if action == "directory":
            new.update(patches[key])
        elif action == "move":
            target = data.get("kind")
            need(target in KINDS and target != old["kind"], "物料所在库已改变，请重新选择。", 409)
            new["kind"] = target
        elif action == "category":
            category = string(data.get("category"), 60)
            if not category:
                need(data.get("clear") is True, "请指定用途分类。")
                new["category"] = ""
            else:
                entry = directory.category_entry(updated, category)
                if not entry and not data.get("existingOnly"):
                    updated = updated.copy()
                    entry = directory.put(updated, items, dict(name=category, scope=old["kind"]), "category")
                need(entry and directory.enabled(updated, entry) and directory.supports(entry, old["kind"]),
                     "分类已停用或不适用于当前物料库，请重新选择。", 409)
                new["category"] = entry["name"]
        elif action == "scope":
            mode = data.get("mode")
            need(mode != "keep" and "aeRule" not in data, "请在物料装配预览中确认匹配。", 409)
            new["targets"] = ["*"] if mode == "all" else change_targets(info, old["targets"], mode, data.get("targets"))
        else:
            need(old == undo[key]["after"], f"「{meta['name']}」有后续变更，不能直接覆盖。请先核对最新记录。", 409)
            new = undo[key]["before"].copy()
            if new["targets"] != old["targets"]:
                need(all(t == "*" or (t in updated and updated[t]["status"] != "deleted") for t in new["targets"]),
                     "原柜型已删除，请先恢复目录。", 409)
            if new["category"] != old["category"]:
                name = items[key]["original"] if new["category"] is None else new["category"]
                category = directory.category_entry(updated, name)
                need(not name or (category and category["status"] != "deleted"), "原分类已变更，请先恢复目录。", 409)
            patches[key] = dict(category=items[key]["original"] if new["category"] is None else new["category"],
                                targets=new["targets"], kind=new["kind"])
        # Assignment controls eligibility. Detaching (or restoring) it must
        # not erase the prior AE admission or change the mounting definition.
        if (action not in ("scope", "restore") and new["targets"] != old["targets"]
                and not set(new["targets"]).intersection(("AE", "AE-101", "AE-202"))):
            new.pop("aeRule", None)
        if action == "category" and new["category"] == items[key]["category"]:
            continue
        if new == old:
            continue
        new["version"] = old["version"] + 1
        item = dict(id=key, name=meta["name"], specification=meta["specification"], code=meta["code"],
                    originalCategory=items[key]["original"], targetCategory=items[key]["original"],
                    before=old, after=new, refs=impacts[key],
                    beforeNames=directory.target_names(entries, old["targets"]),
                    afterNames=directory.target_names(updated, new["targets"]),
                    priceVersion=row["revision"])
        if show_prices:
            item.update(price=row["price"], unit=meta["unit"])
        changes.append(item)
        if members:
            item["cabinetGroup"] = items[key]["cabinetGroup"]
        if (members and action in ("scope", "restore") and meta.get("selectable")
                and old["targets"] != new["targets"]
                and (detaching or action == "restore" or data.get("mode") == "replace")):
            check_rules = True
    if action == "category":
        patches = {c["id"]: dict(category=c["after"]["category"]) for c in changes}
    delta = directory.difference(entries, updated, items, patches) if updated is not entries else []
    need(changes or delta, "所选档案已经符合本次设置，无需更改。")
    requested = len(undo) if action == "restore" else len(ids)
    result = dict(action=title, changes=changes, skipped=requested-len(changes), directory=delta)
    if members and changes:
        groups = {change["cabinetGroup"] for change in changes}
        tracked = [key for key in members if items[key]["cabinetGroup"] in groups]
        changes[0]["groupCheck"] = _membership(items, tracked, changes)
        if action == "scope":
            after = {c["id"]: c["after"] for c in changes}
            attached = {items[k]["cabinetGroup"] for k in tracked if after.get(k, items[k])["targets"]}
            previous = detached_groups(db, company)
            flags = {g: dict(previous=g in previous, detached=g not in attached) for g in groups
                     if (g in previous) != (g not in attached)}
        elif action == "restore":
            prior = next(iter(undo.values())).get("groupVisibility", {})
            flags = {g: dict(previous=f["detached"], detached=f["previous"]) for g, f in prior.items()}
        else:
            flags = {}
        if flags:
            changes[0]["groupVisibility"] = flags
        result["groupCount"] = len(groups)
        result["membership"] = _membership(items, members)
    if any(c["before"]["targets"] != c["after"]["targets"] for c in changes):
        import material_assembly
        safe_only = detaching and data.get("safeOnly") is True
        material_assembly.guard(db, company, info, items, changes, safe_only=safe_only)
        if safe_only:
            result["safeOnly"] = True
    if check_rules:
        impact = removal_impact(db, company, info, changes)
        if impact:
            result["impact"] = impact
    result["check"] = directory.digest([company, data.get("batch"), entries, result])
    return result


def apply(db, company, data, show_prices, actor, now):
    need(db.in_transaction, "请在一次事务内完成物料管理。", 409)
    result = plan(db, company, data, show_prices)
    need(data.get("check") == result["check"], "预览后资料有更新，请重新预览再确认。", 409)
    directory.retain_categories(db, company, FAMILIES, result["changes"])
    moves = None
    for item in result["changes"]:
        item.pop("price", None)
        state = item["after"]
        if item["before"]["kind"] != state["kind"]:
            if moves is None:
                moves = moved_parts(db, company)
            last = moves.get(item["id"])
            prior = item["before"]["kind"]
            item["assemblyKind"] = last[0] if last and last[1] == prior else prior
            db.execute("UPDATE price_catalog SET kind=? WHERE company=? AND id=?", (state["kind"], company, item["id"]))
        db.execute("""INSERT INTO material_assignments VALUES(?,?,?,?,?)
                      ON CONFLICT(company,item) DO UPDATE SET category=excluded.category,
                      targets=excluded.targets, version=excluded.version""",
                   (company, item["id"], state["category"], encoded(state["targets"]), state["version"]))
        if bool(item["before"].get("aeRule")) != bool(state.get("aeRule")):
            if state.get("aeRule"):
                db.execute("INSERT INTO material_ae_admissions(company,item) VALUES(?,?)", (company, item["id"]))
            else:
                db.execute("DELETE FROM material_ae_admissions WHERE company=? AND item=?", (company, item["id"]))
    batch = db.execute("""INSERT INTO material_batches(company,actor,created,action,changes,restored_from)
                          VALUES(?,?,?,?,?,?)""",
                       (company, actor, now, result["action"], encoded(result["changes"]),
                        data["batch"] if data["action"] == "restore" else None)).lastrowid
    directory.write(db, company, batch, result["directory"])
    return dict(id=batch, count=len(result["changes"]), directoryCount=len(result["directory"]))
