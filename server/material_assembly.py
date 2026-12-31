"""AE material-library view over the live door rules. No CAD, BOM or price writes."""

from collections import defaultdict
from copy import deepcopy

import ae_controls
import ae_fixings
import ae_inner_door
import ae_kits
import ae_outfit
import ae_rails
import ae_sales
import configuration_rules
import material_catalog as catalog
import material_directory
import material_fittings
import material_standards as standards
import mount_editions
import mount_profiles
import mount_reviews
import sales_door_lock
import standard_library as library
from workspace_common import need


PROFILE = material_fittings.AE_PROFILE
PLATE = PROFILE["structure"]["studRule"]["host"]
SENSOR = ae_controls.CATALOG["sensor"]
BRACKET = ae_controls.CATALOG["bracket"]
LIGHT = ae_controls.CATALOG["lamp"]
BASE, COVER = (ae_outfit.CODES[k] for k in ("base", "cover"))
GROUPS = ("AE-101", "AE-202")


def _applies(choice, hand):
    # Only door axes are known here. Other predicates are resolved on the actual
    # cabinet, never by treating a single example height or material as universal.
    return any(all(configuration_rules._matches(test, hand) for test in clause
                   if configuration_rules._axis(test) == "hinge")
               for clause in choice.get("groups") or [[]])


def _branches(binding, hand):
    """Return enabled paths, including the two stock IDs behind a kit."""
    result = defaultdict(list)
    if not binding:
        return result
    index = {node["id"]: node for node in binding["nodes"]}
    members = library._members(binding["items"])
    for node in index.values():
        if node["mode"] == "group" or not library._enabled(node, index):
            continue
        parent = index.get(node["parent"])
        while parent and parent["mode"] == "group":
            parent = index.get(parent["parent"])
        for choice in node.get("rules") or [node]:
            if not _applies(choice, hand):
                continue
            target = choice.get("itemId") or node["itemId"]
            for key in members.get(target, (target,)):
                result[key].append((node, choice, parent))
    return result


def _hint(paths):
    labels = {"height": "柜高", "doorHeight": "门高", "width": "柜宽", "depth": "柜深",
              "doorWidth": "门宽", "thickness": "板厚", "baseHeight": "底座高度"}
    lines = []
    for node, choice, _ in paths:
        qty = choice.get("qty") or node["qty"]
        for clause in choice.get("groups") or [[]]:
            limits = [labels[t["field"]] + t["op"] + str(t["value"]) for t in clause if t["field"] in labels]
            text = " 且 ".join(limits)
            if qty["type"] == "fixed":
                text += (" 时 " if text else "") + str(qty["value"]) + " 件"
            if text and text not in lines:
                lines.append(text)
    return "；".join(lines[:4])


class Door:
    """Read the same stock, registered hardware, sales gate and tree as a new selection."""

    def __init__(self, db, company, info, book, rows, scope, inventory):
        self.scope, self.book, self.rows = scope, book, rows
        self.model, hand = mount_reviews.SCOPES[scope]
        self.matches = book["adaptations"]
        self.by_code = defaultdict(list)
        self.groups = defaultdict(list)
        self.models = {k: catalog.ae_models(info, row["targets"]) for k, row in rows.items()}
        for key, row in rows.items():
            if self.model in self.models[key]:
                self.by_code[row["code"]].append(key)
                self.groups[row["cabinetGroup"]].append(key)
        # Use the editor's catalogue context for registered adapters only. Depth
        # rails are resolved at their own compatible depth, not the editor depth.
        spec = standards.parameters(info, dict(model=self.model, hinge=hand, width=1000,
                                   height=1800, depth=600, thickness=1.5, material="steel", baseHeight=0))
        # Sales preparation annotates the selection in place. Never let one
        # door's sales choices or companion quantities bleed into the next.
        self.items = deepcopy(inventory)
        _, lift, _, _ = ae_sales.prepare_hardware(db, company, self.items, spec)
        ae_sales.selection(self.items, db, company, spec, book, lift)
        self.binding = library.active(db, company, info, self.items, spec, book=book)
        self.paths = _branches(self.binding, hand)
        self.source = ("标准配置 V" + str(self.binding["revision"]) if self.binding and self.binding["revision"]
                       else "默认配置" if self.binding else "未加载有效配置")
        self.kits = ae_kits.masters(db, company, self.items.values())
        self.guards = {}
        self.required = defaultdict(list)
        self.kit_owner = {}
        self.owners = defaultdict(list)
        self.affects_others = set()
        self._dependencies(mount_profiles.graph(self.items, spec, {}))

    def current(self, key):
        match = self.matches.get(key, {})
        return (self.scope in match.get("scopes", ()) and self.scope in match.get("available", ())
                and match.get("managementVersion") == self.rows[key]["version"]
                and (key not in self.items or self.items[key].get("version") == match.get("version")))

    def fitted(self, code):
        return [key for key in self.by_code[code] if self.current(key)]

    def _dependencies(self, edges):
        for target, links in edges.items():
            for owner, rule, _ in links:
                if rule["mode"] not in mount_profiles.AUTOMATIC or owner not in self.rows or not self.current(owner):
                    continue
                self.affects_others.add(owner)
                self.owners[target].append(owner)
                self.guards[target] = "随「" + self.rows[owner]["name"] + "」的已发布规则装配"
                if (target not in self.rows or not self.current(target)
                        or self.model not in self.models.get(target, ())):
                    self.required[self.rows[owner]["code"]].append(self.rows.get(target, {}).get("name", "配套件"))
        for key, paths in self.paths.items():
            for node, _, parent in paths:
                if parent:
                    self.affects_others.update(library._keys(parent))
                if node["mode"] in ("standard", "conditional", "linked"):
                    self.guards[key] = ("随「" + parent["name"] + "」装配" if parent else
                                        self.source + "中的" + ("标配" if node["mode"] == "standard" else "条件标配"))
        for key in self.by_code[PLATE]:
            self.guards[key] = "AE03 柜体安装板，随柜自动装配"
        for kit, (name, codes) in ae_kits.KITS.items():
            owner = standards.AE_LARGE_LOCK if kit == ae_kits.RODS else ae_inner_door.CODES["leaf"]
            if not self.by_code[owner] and not any(self.by_code[c] for c in codes):
                continue
            for code in codes:
                self.kit_owner[code] = owner
                for key in self.by_code[code]:
                    self.guards[key] = name + "必须成套保留"
            pair = self.kits.get(kit, (None, ()))[1]
            if (len(pair) != 2 or any(k not in self.fitted(c) or k not in self.paths for k, c in zip(pair, codes))):
                self.required[owner].append(name)
        for code, owner, name in ((ae_fixings.PLATE, ae_fixings.RING, "吊环加强板"),
                                  (BRACKET, SENSOR, "行程开关支架"), (BASE, COVER, "底座")):
            owners = self.fitted(owner)
            if not owners:
                continue
            self.affects_others.update(owners)
            if len(self.fitted(code)) != 1 or (code != BRACKET and self.fitted(code)[0] not in self.paths):
                self.required[owner].append(name)
            for key in self.by_code[code]:
                self.guards[key] = name + "是「" + self.rows[owners[0]]["name"] + "」的装配依赖"
        for light in self.fitted(LIGHT):
            self.affects_others.add(light)
            value = self.items.get(light, {}).get("assemblyChoice")
            if value == "rail":
                # Any compatible installed rail can support the light at its own depth.
                support = [c for c in ae_rails.LENGTHS if self.fitted(c) and self.fitted(c)[0] in self.paths]
                if not support:
                    self.required[LIGHT].append("深度扩展轨")
            else:
                code = ae_controls.STRIP if value == "strip" else ae_controls.LAMP
                support = [code]
                if len(self.fitted(code)) != 1:
                    self.required[LIGHT].append("安装条" if value == "strip" else "灯支架")
            for code in support:
                for key in self.by_code[code]:
                    self.guards[key] = "照明灯当前安装方式所需的支撑件"
        for key, match in self.matches.items():
            if not match.get("linked") or key not in self.rows:
                continue
            code = self.rows[key]["code"]
            owner = code.rpartition(".")[0]
            if owner in (BASE, ae_outfit.CODES["weld"]) and self.by_code[owner]:
                self.guards[key] = "焊接总成的固定子件"

    def describe(self, key):
        row = self.rows[key]
        code = row["code"]
        match = self.matches.get(key, {})
        paths = self.paths.get(key, [])
        item = self.items.get(key, {})
        parent = next((n["name"] for _, _, n in paths if n), "")
        modes = {node["mode"] for node, _, _ in paths}
        config = ("标配" if "standard" in modes else "条件标配" if modes & {"conditional", "linked"} else
                  "选配" if "optional" in modes else "")
        plate = code == PLATE
        if plate:
            config = "标配"
        elif match.get("linked"):
            config = "条件标配"

        def status(kind, label, why, *, preview=key):
            return dict(kind=kind, label=label, why=why, config=config, preview=preview)

        def fault(label, message):
            return status("issue", label, message)

        if match.get("conflict"):
            return fault("模型冲突", match["conflict"])
        if self.scope in match.get("expired", ()):
            return fault("匹配失效", "模型或装配规则已变化，请重新核对当前门型")
        if not self.current(key):
            if plate or key in self.guards or paths and "optional" not in modes:
                return fault("缺少匹配", "柜体结构或配置规则仍引用此项，当前门型未有效匹配")
            if self.scope in match.get("available", ()):
                return status("pending", "待匹配", "已有定位规则，尚未确认当前门型")
            return status("pending", "未适配", "仅关联柜型，当前门型没有生效的装配匹配")
        if plate:
            if (match.get("structural") != "AE03" or self.scope not in self.book.get("mountPlateRule", {}).get("scopes", ())
                    or self.scope not in self.book.get("studRule", {}).get("scopes", ())):
                return fault("缺结构规则", "请核对 AE03 安装板和 M8 螺柱规则")
            return status("default", "随柜自动", "AE03 · 柜内背部 · 1 块 · 按 M8 螺柱定位，沿用柜体用料")
        if material_fittings.locate_only(code, match.get("version")) or standards.unapproved_lock(item):
            config = "仅参考"
            return status("trial", "仅定位" if material_fittings.locate_only(code, match.get("version")) else "仅试装",
                          "可在技术预览中查看位置，未开放销售选配")
        if self.required.get(code):
            missing = "、".join(self.required[code])
            state = fault("缺少支架" if code == SENSOR else "缺少配套", "请核对" + missing + "的柜型关联与匹配")
            if code == SENSOR and not self.by_code[BRACKET]:
                state["support"] = BRACKET
            return state
        if match.get("linked"):
            owner = SENSOR if code == BRACKET else code.rpartition(".")[0]
            parents = self.fitted(owner)
            if len(parents) != 1 or parents[0] not in self.paths or self.required.get(owner):
                return fault("主件异常", "关联主件尚未具备当前门型的装配条件")
            return status("linked", "跟随主件", "随" + self.rows[parents[0]]["name"] + "装配，无需单独选择")
        if not self.binding:
            return fault("配置缺失", "未能取得当前门型的有效标准配置")
        if key in self.owners and not paths:
            if not any(k in self.paths for k in self.owners[key]):
                return fault("主件异常", "配套主件未进入当前门型配置")
            config = "条件标配"
            return status("linked", "跟随主件", self.guards[key])
        if not paths:
            config = "仅参考"
            return status("trial", "仅试装", "已有技术匹配，" + self.source + "未开放此项")
        if key not in self.binding["items"]:
            return fault("配置不符", "当前规格不在有效配置范围内")
        if parent and "optional" not in modes:
            # The door-lock node has both MS813 and MS821 branches. A small
            # lock must never qualify the rods when the large one is missing.
            owner = self.kit_owner.get(code)
            owners = {k for _, _, n in paths if n for k in library._keys(n) if k in self.rows}
            if owner:
                owners.intersection_update(self.by_code[owner])
            if not any(self.current(k) and k in self.paths and not self.required.get(self.rows[k]["code"])
                       for k in owners):
                return fault("主件异常", "请核对" + parent + "的匹配及配套件")
            if code in standards.AE_RODS:
                parent = "MS821 大锁 · 上下杆各 1 根"
            elif code in ae_inner_door.POSTS:
                parent = "AE04 内门板 · 两侧立柱成套"
            elif code == ae_fixings.PLATE:
                parent = "吊环 · 每只配 1 块加强板"
            return status("linked", "跟随主件", self.source + " · 随" + parent)
        hint = _hint(paths)
        if "standard" in modes or "conditional" in modes:
            automatic = "standard" in modes
            return status("default", "随柜自动" if automatic else "条件自动",
                          " · ".join(x for x in (self.source, paths[0][0]["name"], hint or "按柜体配置带入") if x))
        if not item.get("selectable") or sales_door_lock.is_lock_part(item):
            return fault("条件不符", "此项未开放独立选配")
        if code in ae_rails.LENGTHS:
            depth = ae_rails.LENGTHS[code] + ae_rails.RULE["deduct"]
            if ae_rails.match(depth) != code:
                return fault("轨长不符", "当前规格不在深度扩展轨规则内")
            hint = f"柜深 {depth} mm · 轨长 {ae_rails.LENGTHS[code]} mm"
        elif code == LIGHT and item.get("assemblyChoice") == "rail":
            hint = "随适配的深度扩展轨安装，须满足柜内净宽"
        elif key not in self.binding["allowed"]:
            return fault("条件不符", "销售选配条件未满足，请核对配套件和安装规则")
        elif code == LIGHT:
            hint = ("安装条" if item.get("assemblyChoice") == "strip" else "灯支架") + " · 须满足柜内净宽"
        elif code == COVER:
            hint = "先选择底座，每面最多 1 块"
        elif code == ae_controls.STAY["code"]:
            hint = ("新选型默认每扇门上端 1 只" if item.get("assemblyChoice") == "top" else
                    "按当前门限位规则 · " + str(item.get("assemblyCount", 1)) + " 只")
        elif code == PROFILE["hingeJointRule"]["tubeCode"]:
            hint = "随铰链转轴定位，选购数量不得超过铰链数量"
        elif code in ae_fixings.WALL:
            hint = "柜背四角 · 4 件"
        elif item.get("assemblyCount") and not hint:
            hint = str(item["assemblyCount"]) + " 件"
        return status("select", "选中装配", " · ".join(x for x in (self.source, parent, hint or "按所选规格安装") if x))

    def records(self):
        for members in self.groups.values():
            by_code = defaultdict(list)
            for member in members:
                by_code[self.rows[member]["code"]].append(member)
            guard = next((self.guards[k] for k in members if k in self.guards), "")
            for key in members:
                # Explicit tariff aliases borrow only their unique host display.
                # A tariff never receives a technical match or a second sales option.
                code = self.rows[key]["code"]
                hosts = by_code.get(ae_kits.CATALOG["prices"].get(code), ())
                actual = hosts[0] if len(hosts) == 1 and not self.matches.get(key, {}).get("version") else key
                state = self.describe(actual)
                source = self.rows[actual]
                record = self.items.get(actual)
                spec = (self.binding or {}).get("items", {}).get(actual)
                name = ae_kits.business_name(source["code"], source["name"])
                captions = {ae_kits.business_name(source["code"], item["name"])
                            for item in (record, spec) if item}
                state.update(nameIssue=any(label != name for label in captions), source=self.source,
                             technical=self.current(actual),
                             configured=bool(actual in self.paths or source["code"] == PLATE or
                                             state["kind"] == "linked"),
                             sales=state["kind"] in ("default", "select", "linked"),
                             usage=_hint(self.paths.get(actual, [])))
                if actual != key:
                    state["why"] += " · 同组价档，装配以原模型为准"
                if guard:
                    state["guard"] = guard
                if actual in self.affects_others:
                    state["affectsOthers"] = True
                yield key, state


def view(db, company, book, *, rows=None, info=None, models=GROUPS, candidates=True):
    rows = rows if rows is not None else material_directory.read_items(db, company)
    info = info or catalog.catalog(db, company)
    entries = {}
    protected = set()
    inventory = standards.inventory(db, company)
    # Pull only published, current companion rules. Avoid rebuilding the CAD
    # review index on installations without an explicit hardware recipe.
    if any((edition.get("profile") or {}).get("links")
           for _, _, _, edition in mount_editions.releases(db, company)):
        policy = mount_editions.current(db, company)
        mount_profiles.install(db, company, inventory, policy, None, None)
    for scope, (model, _) in mount_reviews.SCOPES.items():
        if model not in models or not info["cabinetIndex"].get(model, {}).get("active"):
            continue
        door = Door(db, company, info, book, rows, scope, inventory)
        for key, state in door.records():
            row = rows[key]
            entry = entries.setdefault(key, dict(version=row["version"], doors={}))
            entry["doors"][scope] = state
            if (not door.binding or state["kind"] != "pending" or state.get("guard") or key in door.paths
                    or scope in door.matches.get(key, {}).get("available", ())):
                protected.add(row["cabinetGroup"])
    if not candidates:
        return entries
    # Do not count a filtered-out sibling, prior engineering approval or quote
    # reference as an empty slot. This flag is for a shortlist, never a deletion.
    groups = {rows[key]["cabinetGroup"] for key in entries} - protected
    if groups:
        # A detached sibling may still have an approval recorded outside
        # the current scope. That history excludes the entire group.
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_ae_matches'").fetchone():
            for (key,) in db.execute("SELECT item FROM material_ae_matches WHERE company=? "
                                     "AND binding NOT IN ('', '{}')", (company,)):
                if key in rows:
                    groups.discard(rows[key]["cabinetGroup"])
    if groups:
        related = [k for k, v in rows.items() if v["cabinetGroup"] in groups]
        refs = catalog.references(db, company, related)
        for key in related:
            match = book["adaptations"].get(key, {})
            if any(refs[key].values()) or any(match.get(field) for field in ("scopes", "available", "expired", "linked")):
                groups.discard(rows[key]["cabinetGroup"])
        for key, entry in entries.items():
            entry["candidate"] = rows[key]["cabinetGroup"] in groups
    return entries


def guard(db, company, info, rows, changes, *, safe_only=False):
    """Called from both preview and commit, including replace, directory transfer and undo."""
    removed = {}
    for change in changes:
        before = catalog.ae_models(info, change["before"]["targets"])
        lost = before - catalog.ae_models(info, change["after"]["targets"])
        if lost:
            removed[change["id"]] = lost
    if not removed:
        need(not safe_only, "当前柜型已变化，请重新筛选。", 409)
        return
    structural = {v["cabinetGroup"] for v in rows.values() if v["code"] == PLATE}
    for key in removed:
        need(rows[key]["cabinetGroup"] not in structural, "安装板是 AE03 柜体标配，不能移出。", 409)
    book = ae_sales.catalogue(db, company)
    if not book:
        need(not safe_only, "装配状态不可用，暂时不能安全清理。", 409)
        return  # Legacy price-only catalogues retain the standard configuration checks.
    models = GROUPS if safe_only else set.union(*removed.values())
    entries = view(db, company, book, rows=rows, info=info, models=models, candidates=safe_only)
    if safe_only:
        need(len(changes) == len(removed) and all(entries.get(key, {}).get("candidate") for key in removed),
             "所选物料已有装配、配置或单据引用，请重新筛选。", 409)
    for key, models in removed.items():
        for scope, state in entries.get(key, {}).get("doors", {}).items():
            if scope.split(":")[0] in models and state.get("guard"):
                need(False, f"「{rows[key]['name']}」{state['guard']}，不能直接移出。", 409)
