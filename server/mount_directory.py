"""Display taxonomy for the review queue. No changes to catalog assignments or CAD datums."""
import json
from uuid import uuid4

import ae_interior
import ae_crossbars
import mount_reviews as reviews
import mount_registry as registry
from workspace_common import encoded, need, Problem

# First explicit edit creates this independent store, including in pre-existing workspaces.
SCHEMA = """CREATE TABLE IF NOT EXISTS mount_review_directory(
 company TEXT PRIMARY KEY, data TEXT NOT NULL, actor TEXT NOT NULL, updated TEXT NOT NULL)"""
GROUPS = (
    ("roof", "防雨顶组件"), ("base", "底座组件"), ("lock", "锁具与锁杆"), ("hinge", "铰链组件"),
    ("seal", "密封组件"), ("door", "门板附件"), ("inner", "内门组件"), ("mount", "安装板组件"),
    ("inside", "柜内安装件"), ("light", "照明与门控"), ("fan", "通风与散热"), ("lift", "壁挂与吊装"),
    ("entry", "进线组件"), ("other", "其他物料"),
)
LEGACY_PLACES = (
    ("roof", "柜顶", "sky"), ("top", "顶板内侧", "slate"), ("topOut", "顶板外侧", "sky"),
    ("outside", "门板外侧", "violet"), ("inside", "门板内侧", "orchid"), ("hinge", "门板铰链侧", "teal"),
    ("frame", "柜框铰链侧", "teal"), ("seam", "双门中缝", "amber"), ("back", "柜体背板", "green"),
    ("cabinet", "柜内", "sky"), ("side", "侧板", "cyan"), ("inner", "内门", "sand"),
    ("base", "柜底", "slate"), ("baseSide", "底座侧面", "slate"), ("bottom", "底板内侧", "cyan"),
    ("mount", "安装板", "teal"), ("unset", "待定义", "gray"),
)
# A directory entry names the support, not its inside/outside, view or datum.
# Assembly children are deliberately separate from the panels supporting their parent.
PLACES = (*registry.labels(), ("unset", "未指定", "gray"))
COLORS = {p[2] for p in (*PLACES, *LEGACY_PLACES)}
PREVIOUS = {"roof": ["top"], "topOut": ["top"], "base": ["bottom"], "outside": ["door"],
            "inside": ["door"], "hinge": ["door"], "frame": ["left", "right"], "side": ["left", "right"],
            "seam": ["top", "bottom"], "baseSide": ["baseKit"], "cabinet": ["unset"]}

FALLBACK = {"groups": "other", "places": "unset"}


def unassigned_group(meta):
    """A navigation hint only. Never used to qualify an installation."""
    name = meta.get("name") or ""
    for keyword, group in (("防雨顶", "roof"), ("铰链", "hinge"), ("内门", "inner"),
                           ("安装板", "mount"), ("门限位", "door"), ("照明灯", "light"),
                           ("行程开关", "light"), ("吊环", "lift"), ("壁挂", "lift"),
                           ("福马轮", "base")):
        if keyword in name:
            return group
    return {"柜内安装": "inside", "门与隔板": "door", "柜门及配件": "door",
            "电气与布线": "inside", "接地": "inside", "底座与支撑": "base",
            "通风与防护": "fan", "铰链与连接": "hinge", "锁具与门控": "lock",
            "挂装与移动": "lift"}.get(meta.get("category"), "other")


def suggested_labels(meta, rule, scope):
    code = meta["code"]
    if code in reviews.fit.AE_PROFILE["controlMaterials"].values():
        return "light", "top"
    if code == "JN-ATT-002":
        return "mount", "back"
    if code in (reviews.fit.AE_PROFILE["stayRule"]["code"], reviews.fit.AE_PROFILE["liftRule"]["code"]):
        return "door", "door"
    if scope == "reference":
        return unassigned_group(meta), "unset"
    if code in reviews.LOCKS | reviews.RODS:
        group = "lock"
    elif code in (reviews.hinges.HINGE, reviews.hinges.TUBE):
        return "hinge", "frame" if code == reviews.hinges.HINGE else "door"
    elif code == reviews.ae_linkage.SEAL:
        return "seal", "seam"
    elif code in reviews.inner.KINDS:
        kind = reviews.inner.KINDS[code]
        if kind == "leaf":
            return "inner", "inner"
        hand = reviews.inner.DEFAULT["hand"]
        return "inner", hand if kind == "post03" else ae_interior.OPPOSITE[hand]
    elif code in reviews.fix.WALL:
        return "lift", "back"
    elif code in (reviews.fix.PLATE, reviews.fix.RING):
        return "lift", "top"
    elif code in ae_interior.RAILS:
        return "inside", "side"
    elif code == ae_interior.LAMP:
        return "light", "top"
    elif code == ae_interior.STRIP:
        return "inside", "bottom"
    elif code in ae_crossbars.CODES:
        # The four support points alone do not establish which panel carries a crossbar.
        return "inside", "unset"
    else:
        codes = reviews.ae_outfit.CODES
        if code == codes["cover"] or code.startswith(codes["base"] + "."):
            return "base", "baseKit"
        if code == codes["base"]:
            return "base", "bottom"
        if code.startswith(codes["weld"] + "."):
            return "roof", "roofKit"
        if code in (codes["weld"], codes["slope"]):
            return "roof", "top"
        group = {"lock": "lock", "box": "door"}.get(rule.get("template"), "other")
    if code in reviews.RODS:
        return group, "door"
    return (unassigned_group(meta) if group == "other" else group), rule_place(rule, scope) or "unset"


def rule_place(rule, scope):
    model, hand = reviews.SCOPES[scope]
    rules = rule.get("rules", {})
    value = rules.get(reviews.fit.rule_key(model, hand, rules))
    if not value:
        return None
    face = (rule.get("datum") or {}).get("surface", "door")
    profile = reviews.fit.CABINET_INTERFACES["cabinets"][model]["profile"]
    return face if face in reviews.fit.CABINET_INTERFACES["profiles"][profile] else "unset"


def supports(place, scope):
    if place == "frame":
        hand = reviews.SCOPES.get(scope, ("", None))[1]
        if hand in ("left", "right"):
            return [hand]
    return PREVIOUS.get(place, [place])


def defaults():
    return dict(placeVersion=2, groups=[dict(id=k, name=n, active=True) for k, n in GROUPS],
                places=[dict(id=k, name=n, color=c, targets=[], active=True) for k, n, c in PLACES],
                overrides=dict(groups={}, places={}), aliases=dict(groups={}, places={}))


def panel_directory(data):
    """Adapt previously edited label sets in memory. A read must never write or invalidate reviews."""
    if data.get("placeVersion") == 2:
        # Saved label sets can predate a new physical support. Read it without
        # reviving an explicit merge, deletion or an edited/disabled label.
        known = {r["id"] for r in data["places"]} | set(data["aliases"]["places"])
        names = {r["name"].casefold() for r in data["places"]}
        for row in defaults()["places"]:
            if row["id"] not in known and row["name"].casefold() not in names:
                data["places"].insert(-1, row)
        return data
    original = {key: (name, color) for key, name, color in LEGACY_PLACES}
    rows = defaults()["places"]
    prior = data["aliases"]["places"]
    # Respect earlier merges/deletions. Only the newly introduced boards are synthesized.
    rows = [r for r in rows if r["id"] not in prior]
    canonical = {r["id"]: r for r in rows}
    # Keep custom names, restrictions, disabled labels and explicit redirects. Former
    # labels that were never edited split by side or collapse onto the same board.
    renamed = {}
    for entry in data["places"]:
        key = entry["id"]
        if key not in original:
            rows.insert(-1, entry)
        elif key in canonical:
            if entry["name"] == original[key][0]:
                entry = dict(entry, name=canonical[key]["name"])
            canonical[key].update(entry)
        elif entry["name"] != original[key][0] or not entry["active"] or entry.get("targets"):
            new = "legacy-" + key
            renamed[key] = new
            name = entry["name"]
            if name == original[key][0]:
                name = "、".join(r["name"] for r in rows if r["id"] in supports(key, "")) or "未指定"
                name += "（原标签）"
            rows.insert(-1, dict(entry, id=new, name=name))

    def resolve(key, scope):
        old = prior.get(key, key)
        return [renamed[old]] if old in renamed else supports(old, scope)

    data["overrides"]["places"] = {k: resolve(v, k.rpartition("@")[2])
                                   for k, v in data["overrides"]["places"].items()}
    data["aliases"]["places"] = {k: resolve(v, "")[0] for k, v in prior.items() if k not in PREVIOUS}
    data["legacyPlaces"] = {k: resolve(k, "") for k in set(prior) | set(renamed) if k in PREVIOUS}
    data.update(places=rows, placeVersion=2)
    return data


def original_label(meta, rule, scope, place):
    """Only needed when a saved directory redirected or renamed an earlier face label."""
    model, hand = reviews.SCOPES.get(scope, ("", ""))
    rules = rule.get("rules", {})
    inside = rules.get(reviews.fit.rule_key(model, hand, rules), {}).get("side") == "inside"
    code = meta["code"]
    if place == "door":
        if code == reviews.hinges.TUBE:
            return "hinge"
        return "inside" if inside or code in reviews.RODS else "outside"
    if place == "top":
        if code in (reviews.ae_outfit.CODES["weld"], reviews.ae_outfit.CODES["slope"]):
            return "roof"
        return "top" if inside or code in (reviews.fix.PLATE, ae_interior.LAMP) else "topOut"
    if place == "bottom":
        return "bottom" if inside or code == ae_interior.STRIP else "base"
    if place == "unset" and code in ae_crossbars.CODES:
        return "cabinet"
    if place == "baseKit":
        return "baseSide" if code == reviews.ae_outfit.CODES["cover"] else "base"
    return "roof" if place == "roofKit" else place


def snapshot(db, company, models=None, *, cases=None, records=None):
    from mount_stud_rule import lock_brace_registered
    lock_brace = lock_brace_registered(db, company)
    row = None
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mount_review_directory'").fetchone():
        row = db.execute("SELECT data FROM mount_review_directory WHERE company=?", (company,)).fetchone()
    data = panel_directory(json.loads(row[0])) if row else defaults()
    index = cases if cases is not None else reviews.subjects(db, company)
    saved = reviews.fit.latest(db, company)
    links = dict(groups={}, places={}, boards={})
    places = {p["id"]: p for p in data["places"]}
    for item, raw in db.execute("SELECT id, metadata FROM price_catalog WHERE company=? AND archived=0 "
                                "AND kind IN ('accessory','auxiliary')", (company,)):
        meta = json.loads(raw)
        rule = saved.get((item, meta.get("version"))) or reviews.fit.defaults(meta, lock_brace) or {}
        if records is not None:
            records[item] = (meta, rule)
        if models is not None and (meta.get("version") or meta.get("modelCode") or item in index):
            models[item] = registry.describe(meta, rule, index.get(item, {}))
        if item not in index:
            group, _ = suggested_labels(meta, rule, "reference")
            group = data["overrides"]["groups"].get(item, group)
            links["groups"][item] = data["aliases"]["groups"].get(group, group)
            continue
        for scope in index[item]:
            group, place = suggested_labels(meta, rule, scope)
            if scope in reviews.SCOPES and rule.get("datum"):
                place = rule_place(rule, scope) or place
            group = data["overrides"]["groups"].get(item, group)
            links["groups"][item] = data["aliases"]["groups"].get(group, group)
            key = item + "@" + scope
            default = supports(place, scope)
            if data.get("legacyPlaces"):
                default = data["legacyPlaces"].get(original_label(meta, rule, scope, place), default)
            assigned = data["overrides"]["places"].get(key, default)
            ids = [data["aliases"]["places"].get(k, k) for k in assigned]
            boards = list(dict.fromkeys(k for k in ids if k in places and applicable(places[k], key))) or ["unset"]
            links["boards"][key] = boards
            links["places"][key] = boards[0]  # single-place clients
    return data, links


def directory(db, company, *, editing=None):
    from mount_stud_rule import registered, earth_registered, inner_registered, entry_registered, flat_entry_registered
    import mount_adaptations
    models, records = {}, {}
    cases = reviews.index(db, company)
    data, links = snapshot(db, company, models, cases=cases, records=records)
    stud_rule = registered(db, company)
    earth_rule = earth_registered(db, company)
    inner_rule = inner_registered(db, company)
    entry_rule = entry_registered(db, company)
    from mount_stud_rule import lifting_registered, wall_registered, outer_door_registered, door_brace_registered, foam_for
    outer = outer_door_registered(db, company)
    from mount_stud_rule import hinge_joint_registered, lock_brace_registered
    lock_brace = lock_brace_registered(db, company)
    joint = hinge_joint_registered(db, company)
    foam = foam_for(db, company, True)
    from mount_stud_rule import door_strip_registered, mount_plate_registered
    plate = mount_plate_registered(db, company) if stud_rule else None
    brace = door_brace_registered(db, company)
    strip = door_strip_registered(db, company) if brace else None
    from mount_stud_rule import rail_registered, stay_registered, door_lift_registered
    lifter = door_lift_registered(db, company)
    stay = stay_registered(db, company)
    rail = rail_registered(db, company)
    wall = wall_registered(db, company)
    from mount_stud_rule import base_window_registered, outfit_fastener_registered
    windows = base_window_registered(db, company)
    outfit_fastener = outfit_fastener_registered(db, company)
    lift = lifting_registered(db, company)
    flat_rule = flat_entry_registered(db, company)
    result = dict(groups=data["groups"], places=data["places"], links=links,
                **({"entryRule": entry_rule} if entry_rule else {}),
                **({"liftRule": lifter} if lifter else {}),
                **({"stayRule": stay} if stay else {}),
                **({"railRule": rail} if rail else {}),
                **({"wallRule": wall} if wall else {}),
                **({"outfitFastenerRule": outfit_fastener} if outfit_fastener else {}),
                **({"baseWindowRule": windows} if windows else {}),
                **({"liftingRule": lift} if lift else {}),
                **({"flatEntryRule": flat_rule} if flat_rule else {}),
                **({"studRule": stud_rule} if stud_rule else {}),
                **({"mountPlateRule": plate} if plate else {}),
                **({"outerDoorRule": outer} if outer else {}),
                **({"foamRule": foam} if foam else {}),
                **({"hingeJointRule": joint} if joint else {}),
                **({"lockBraceRule": lock_brace} if lock_brace else {}),
                **({"doorBraceRule": brace} if brace else {}),
                **({"doorStripRule": strip} if strip else {}),
                **({"earthRule": earth_rule} if earth_rule else {}),
                **({"innerPostRule": inner_rule} if inner_rule else {}),
                registry=registry.library(reviews.catalog.catalog(db, company), models),
                formerPlaces=PREVIOUS, revision=reviews.digest([data, links]))
    result["adaptations"] = mount_adaptations.catalog(db, company, result, cases, records, editing)
    return result


def applicable(entry, key):
    if not entry.get("targets"):
        return True
    scope = key.rpartition("@")[2]
    model = reviews.SCOPES.get(scope, ("", ""))[0]
    return model in entry["targets"]


def validate_target(entry, key):
    need(applicable(entry, key), "所选安装位置不适用于全部勾选的柜型。")


def update(db, company, body, actor, now):
    need(db.in_transaction, "请在事务中维护装配目录。")
    data, links = snapshot(db, company)
    need(body.get("revision") == reviews.digest([data, links]), "装配目录已更新，请刷新后重试。", 409)
    if body.get("kind") == "default":
        from mount_choices import save
        return save(db, company, body, actor, now)
    if body.get("kind") == "material":
        from mount_adaptations import set_match
        return set_match(db, company, body, actor, now)
    kind, key, task = body.get("kind"), body.get("id"), body.get("task")
    need(kind in ("groups", "places"), "请选择分类或安装位置。")
    rows = data[kind]
    row = next((r for r in rows if r["id"] == key), None)
    need(row or task == "add", "请重新选择目录项。")
    neutral = FALLBACK[kind]
    locked = row and key == neutral
    attached = ([k for k, boards in links["boards"].items() if key in boards] if kind == "places"
                else [k for k, v in links[kind].items() if v == key])
    if task in ("add", "edit"):
        name = body.get("name")
        need(isinstance(name, str) and 0 < len(name.strip()) <= 24 and name.isprintable(), "请填写 1–24 字的名称。")
        name = name.strip()
        need(not any(r["name"].casefold() == name.casefold() and (task == "add" or r != row) for r in rows)
             and name not in ("全部物料", "关联参考", "参考模型", "全部位置"), "名称重复或已保留。")
        if task == "add":
            need(len(rows) < 256, "目录已满，请先合并不用的项。")
            row = dict(id=uuid4().hex, active=True)
            rows.insert(len(rows)-1, row)
            attached = []
        else:
            need(not locked, "保留项不能编辑。")
        row["name"] = name
        if kind == "places":
            color, targets = body.get("color"), body.get("targets")
            need(isinstance(color, str) and color in COLORS, "请选择标签颜色。")
            cabinets = reviews.catalog.catalog(db, company)["cabinetIndex"]
            need(isinstance(targets, list) and all(isinstance(t, str) and
                 (cabinets.get(t, {}).get("active") or t in row.get("targets", [])) for t in targets),
                 "请选择有效的适用柜型。")
            row.update(color=color, targets=sorted(set(targets)))
            for k in attached:
                validate_target(row, k)
    elif task == "assign":
        keys = body.get("keys")
        need(row["active"] and isinstance(keys, list) and keys and
             all(isinstance(k, str) and k in links[kind] for k in keys), "请勾选有效的物料并选择启用的目录项。")
        for k in keys:
            validate_target(row, k)
            data["overrides"][kind][k] = [key] if kind == "places" else key
    elif task == "reset":
        keys = body.get("keys")
        need(isinstance(keys, list) and keys and all(isinstance(k, str) and k in links[kind] for k in keys),
             "请选择需要还原的物料。")
        for k in keys:
            data["overrides"][kind].pop(k, None)
    elif task in ("up", "down"):
        i = rows.index(row)
        j = i + (-1 if task == "up" else 1)
        need(not locked and 0 <= j < len(rows)-1, "已经到达边界。")
        rows[i], rows[j] = rows[j], rows[i]
    elif task == "toggle":
        need(not locked, "保留项不能停用。")
        row["active"] = not row["active"]
    elif task in ("delete", "merge"):
        need(not locked, "保留项不能删除或合并。")
        if task == "delete":
            need(not attached, "仍有关联物料，请先合并或重新归类。")
            dest = neutral
        else:
            target = next((r for r in rows if r["id"] == body.get("to") and r["active"] and r != row), None)
            need(target, "请选择不同的、已启用的目标。")
            for k in attached:
                validate_target(target, k)
            dest = target["id"]
        # Flatten redirects so later merges also cover dormant items and default mappings.
        aliases = data["aliases"][kind]
        for old in list(aliases):
            if aliases[old] == key:
                aliases[old] = dest
        aliases[key] = dest
        rows.remove(row)
    else:
        need(False, "未知的装配目录操作。")
    db.execute(SCHEMA)
    db.execute("INSERT INTO mount_review_directory VALUES(?,?,?,?) ON CONFLICT(company) DO UPDATE SET "
               "data=excluded.data, actor=excluded.actor, updated=excluded.updated", (company, encoded(data), actor, now))
    return directory(db, company)


def drawings(db, company, roots):
    index = reviews.subjects(db, company)
    return [item for item, raw in db.execute("SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0",
                                             (company,)) if item in index and reviews.original_files(roots, item, json.loads(raw))]


def features(db, company, body):
    """Read-only, on demand. Use the actual default trial, never infer drilling from a fixed point."""
    rows = body.get("cases")
    need(isinstance(rows, list) and len(rows) <= 128, "请分组读取装配属性。")
    index = reviews.index(db, company)
    result = {}
    for r in rows:
        need(isinstance(r, dict), "装配项无效。")
        item, scope = r.get("id"), r.get("scope")
        need(isinstance(item, str) and isinstance(scope, str) and scope in reviews.SCOPES and
             index.get(item, {}).get(scope, {}).get("stamp") == r.get("stamp") and r.get("stamp"),
             "物料或规则已更新，请刷新。", 409)
        dims = reviews.dimensions(r)
        key = item + "@" + scope
        try:
            active = index[item][scope].get("active", {})
            placed = active if active.get("placement", {}).get("host") or "roofTop" in active else None
            sheet = reviews.build(db, company, item, scope, dims, placed)
        except Problem as exc:
            result[key] = dict(error=exc.message)
            continue
        view = sheet.get("reviewView") or {}
        roof = sheet.get("reviewPlate")
        result[key] = dict(holes=bool(roof or view.get("action") in ("联动孔位", "底座孔位")),
                           kit=bool(placed or view.get("related") or view.get("kits") or
                                    (roof and sheet["fixingPlan"]["outfit"].get("kits"))))
    return result
