"""Configuration trees shared by price maintenance, sales and engineering."""
import hashlib
import json
from decimal import Decimal

import ae_kits
from ae_kits import KITS, POSTS, RODS
import ae_linkage
import configuration_rules
import material_catalog
import material_standards as standards
import mount_stud_rule
from workspace_common import encoded, need, string

SCHEMA = """
CREATE TABLE IF NOT EXISTS cabinet_configurations (
 company TEXT NOT NULL, target TEXT NOT NULL, revision INTEGER NOT NULL,
 actor TEXT NOT NULL, created TEXT NOT NULL, published INTEGER NOT NULL,
 definition TEXT NOT NULL, PRIMARY KEY(company,target,revision)
);
"""
FOAM = "process:" + ae_linkage.PROFILE["foamRule"]["family"]
INNER = ae_linkage.PROFILE["innerDoor"]["codes"]
# These are positions in the inner-leaf solver, never price-catalogue IDs.
INNER_OPTIONS = {
    "inner:lock": "内门锁",
    "inner:hinges": "内门铰链",
    "inner:brace": "内门弯角件",
    "inner:strip": "内门安装条",
    "inner:lift": "内门提升器 TS015",
}


def _kits(items, masters):
    """Resolve the two bound IDs within this target. Never swap in a lookalike SKU."""
    for key, (default, codes) in KITS.items():
        name, pair = masters.get(key, (default, ()))
        parts = []
        for member, code in zip(pair, codes):
            item = items.get(member)
            if item and item["code"] == code and item["measure"] == "piece":
                parts.append(dict(id=member, name=ae_kits.part_name(code, item["name"]), code=code))
        owner = standards.AE_LARGE_LOCK if key == RODS else INNER["leaf"]
        if not parts and not any(p["code"] == owner for p in items.values()):
            continue
        complete = len(parts) == 2
        items[key] = dict(id=key, name=name, code=" / ".join(codes), kind="kit", unit="套",
                          specification="", measure="piece", parts=parts, complete=complete,
                          priced=complete and all(items[p["id"]]["priced"] for p in parts))


def _members(items):
    return {key: {p["id"] for p in row["parts"]} for key, row in items.items() if key in KITS}


def version(db, company, model, parent=""):
    """An exact publication supersedes its series. Drafts never affect a live selection."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='cabinet_configurations'").fetchone():
        return "", 0
    parent = parent or ("AE" if model in standards.AE["doors"] else "")
    row = db.execute("SELECT target,revision FROM cabinet_configurations WHERE company=? "
                     "AND target IN (?,?) AND published=1 ORDER BY (target=?) DESC,revision DESC LIMIT 1",
                     (company, model, parent, model)).fetchone()
    if row:
        return row[0], row[1]
    return (model if model in standards.AE["doors"] else ""), 0


def _items(db, company, target, info, *, inventory=None, book=None):
    import ae_sales
    import material_fittings
    from sales_supplies import foam_rate
    if inventory is None:
        inventory = standards.inventory(db, company)
    if target in standards.AE["doors"] and book is None:
        book = ae_sales.catalogue(db, company)
    matches = (book or {}).get("adaptations", {})
    items = {}
    for key, item in inventory.items():
        if not standards.available(item, target, info) or standards.unapproved_lock(item):
            continue
        match = matches.get(key) or {}
        fitted = bool(match and match.get("version") == item.get("version") and
                      any(scope.split(":")[0] == target for scope in match["scopes"]))
        items[key] = dict(id=key, name=ae_kits.business_name(item["code"], item["name"]), code=item["code"], kind=item["kind"],
                          variant=item.get("standardVariant", standards.VARIANTS.get(item.get("specification"), "")),
                          fitted=fitted, optional=fitted and not match.get("linked") and
                          not material_fittings.locate_only(item["code"], item.get("version")),
                          specification=item.get("specification", ""), unit=item.get("unit") or "件",
                          measure=item.get("measure") or "piece", priced=Decimal(item.get("price") or 0) > 0)
    if target in standards.AE["doors"] or target == "AE":
        _kits(items, ae_kits.masters(db, company, inventory.values()))
        # A registered process can be configured before a supplier has supplied its rate.
        rule = ae_linkage.PROFILE["foamRule"]
        items[FOAM] = dict(id=FOAM, name=rule["name"], code=rule["code"], kind="process",
                           unit="米", specification=rule["code"], measure="metre",
                           priced=bool(foam_rate(db, company, rule)))
    if target == "AE-101":
        for key, name in INNER_OPTIONS.items():
            items[key] = dict(id=key, name=name, code="", kind="inner", unit="组",
                              specification="内门专用位置", measure="position", priced=False)
    return items


def _example(items, target):
    """An unsaved starter, using the current AE thresholds and scoped catalogue IDs."""
    side = standards.AE["doors"].get(target)
    if not side:
        return []
    tree = []

    def add(key, name, mode, parent="", item="", quantity="fixed", rules=None):
        tree.append(dict(id=key, name=name, parent=parent, mode=mode, itemId=item, enabled=True,
                         replaceable=key == "lock", rules=rules or [], qty=dict(type=quantity, value=1)))

    def find(code, variant=None):
        matches = [k for k, item in items.items() if item["code"] == code and
                   (not variant or item.get("variant", standards.VARIANTS.get(item["specification"])) == variant)]
        return matches[0] if len(matches) == 1 else ""

    def branch(key, tests, count):
        return dict(itemId=key, groups=[tests], qty=dict(type="fixed", value=count))

    def variants(tiers):
        rules = []
        for variant in ("steel", "stainless"):
            rows = [(find(code, variant), tests, count) for code, tests, count in tiers]
            if not all(row[0] for row in rows):
                continue
            match = dict(field="material", op="=" if variant == "stainless" else "!=", value="stainless")
            rules.extend(branch(key, [*tests, match], count) for key, tests, count in rows)
        return rules

    add("outside", "外门板", "group")
    add("seal", items[FOAM]["name"], "standard", "outside", FOAM, "length")
    if side == "double" and (glue := find("30215000004")):
        add("glue", items[glue]["name"], "standard", "outside", glue, "door")
    locks, hinges = [], []
    for row in standards.policy_rows():
        if not row.get(side):
            continue
        tests = standards.height_tests(row)
        if row["code"] in standards.DOOR_LOCKS:
            for test in tests:
                test.update(field="doorHeight", value=test["value"] - standards.LOCK_POLICY["doorDeduction"])
            locks.append((row["code"], tests, row[side]))
        elif standards.GROUPS.get(row["code"]) == "铰链":
            hinges.append((row["code"], tests, row[side]))
    if rules := variants(hinges):
        add("hinges", "铰链", "conditional", "outside", rules=rules)
    if rules := variants(locks):
        add("lock", "门锁", "conditional", "outside", rules=rules)
        if RODS in items:
            tests = [dict(field="parentCode", op="=", value=standards.AE_LARGE_LOCK)]
            add("rods", items[RODS]["name"], "conditional", "lock", rules=[branch(RODS, tests, 1)])
    if strip := find("FJ.AE.AZT.477"):
        add("strip", items[strip]["name"], "optional", "outside", strip, "door")
    lift = ae_linkage.PROFILE["liftingRule"]
    tiers = [(lift["code"], [dict(field="depth", op=op, value=lift["fourFromDepth"])], lift[qty])
             for op, qty in (("<", "quantity"), (">=", "deepQuantity"))]
    plate = find(lift["plate"])
    if plate and (rules := variants(tiers)):
        add("top", "顶板", "group")
        add("ring", "吊环", "optional", "top", rules=rules)
        add("reinforcement", items[plate]["name"], "linked", "ring", plate, "follow")
    inner = ae_linkage.PROFILE["innerDoor"]["codes"]
    if leaf := find(inner["leaf"]):
        add("inner", "内门板", "optional", item=leaf)
        add("inner-seal", items[FOAM]["name"], "linked", "inner", FOAM, "length")
        if POSTS in items:
            add("posts", items[POSTS]["name"], "linked", "inner", POSTS, "follow")
        for key, name in INNER_OPTIONS.items():
            if key in items:
                add(key.replace(":", "-"), name, "optional", "inner", key)
    # Preserve confirmed options when a company opens the default tree for the first time.
    # A published tree is always read verbatim, including any deliberate omissions.
    used = {choice["itemId"] for n in tree for choice in n["rules"] or [n]}
    for key, item in sorted(items.items()):
        if (not item.get("optional") or key in used or item["code"] in
                (*standards.GROUPS, *standards.AE_RODS, lift["plate"], inner["post03"], inner["post0301"])):
            continue
        if not any(n["id"] == "extras" for n in tree):
            add("extras", "其他适配附件", "group")
        add("opt-" + hashlib.sha256(key.encode()).hexdigest()[:20], item["name"],
            "optional", "extras", key, "model")
    return tree


def _catalog(db, company, target):
    info = material_catalog.catalog(db, company)
    targets = [{k: entry[k] for k in ("code", "name", "parent", "displayCode", "selectionPaused") if k in entry}
               for entry in info["cabinetIndex"].values() if entry["active"]]
    codes = [t["code"] for t in targets]
    need(codes, "请先维护可用产品系列。")
    if target is None:
        target = "AE-101" if "AE-101" in codes else codes[0]
    need(target in codes, "该系列或柜型已停用，请重新读取。", 409)
    return targets, target, _editor_items(db, company, target, info)


def _editor_items(db, company, target, info, book=None):
    import ae_sales
    if target not in standards.AE["doors"]:
        return _items(db, company, target, info)
    if book is None:
        book = ae_sales.catalogue(db, company)
    records = standards.inventory(db, company)
    if book:
        spec = dict(model=target, hinge="left" if target == "AE-101" else "both", width=1000,
                    height=1800, depth=600, thickness=1.5, material="steel")
        _, lift, _, _ = ae_sales.prepare_hardware(db, company, records, spec)
        ae_sales.selection(records, db, company, spec, book, lift)
    return _items(db, company, target, info, inventory=records, book=book)


def read(db, company, query, editable):
    targets, target, items = _catalog(db, company, query.get("target", [None])[0])
    history = [dict(revision=r, actor=a, created=c, published=bool(p)) for r, a, c, p in db.execute(
        "SELECT revision,actor,created,published FROM cabinet_configurations "
        "WHERE company=? AND target=? ORDER BY revision DESC", (company, target))]
    current = history[0]["revision"] if history else 0
    chosen = query.get("revision", [str(current)])[0]
    need(chosen.isascii() and chosen.isdecimal() and len(chosen) <= 12, "版本号无效。")
    parent = next((r["parent"] for r in targets if r["code"] == target), "")
    source, live = version(db, company, target, parent)
    if history or int(chosen):
        row = db.execute("SELECT definition FROM cabinet_configurations WHERE company=? AND target=? AND revision=?",
                         (company, target, int(chosen))).fetchone()
        need(row, "找不到对应的配置版本。", 404)
        nodes = json.loads(row[0])
    elif live and source != target:
        nodes = _definition(db, company, source, live)
    else:
        nodes = _example(items, target)
    live_nodes = (_definition(db, company, source, live) if live else _example(items, target))
    inherited = [entry["code"] for entry in targets if entry.get("parent") == target and
                 not db.execute("SELECT 1 FROM cabinet_configurations WHERE company=? AND target=? AND published=1",
                                (company, entry["code"])).fetchone()]
    for node in [*nodes, *live_nodes]:
        keys = _keys(node)
        if len(keys) == 1:
            item = items.get(next(iter(keys)))
            if item and (item["id"] in KITS or item["code"] in ae_kits.CATALOG["names"]):
                node["name"] = item["name"]
    hidden = set().union(*_members(items).values())
    import material_structure
    choices = [v for k, v in items.items() if k not in hidden]
    material_structure.describe(db, company, choices)
    choices.sort(key=lambda item: (item["sectionRank"], item["sectionGroup"]))
    return dict(targets=targets, target=target, items=choices,
                editable=editable, nodes=nodes, source=source, live=live, liveNodes=live_nodes, inherited=inherited,
                revision=current, published=next((r["revision"] for r in history if r["published"]), 0),
                history=history, sample=bool(nodes and not current))


def describe_assembly(db, company, result, roots):
    """Add read-only library evidence to editor responses, never to a saved tree or BOM."""
    if result["target"] not in standards.AE["doors"]:
        return
    import ae_model_index
    import ae_sales
    import material_assembly
    import mount_reviews
    import price_library
    import sales_material_parts
    import sales_supplies

    book = ae_sales.catalogue(db, company)
    evidence = ae_model_index.project(db, company, book, roots, active_only=True) if book else {}
    models = evidence.get("modelIndex", {})
    states = evidence.get("materialAssembly", {})
    directory = material_catalog.directory.read_items(db, company)
    import assembly_rates
    stock = sales_supplies.current_catalog(db, company)
    result["rates"] = assembly_rates.listing(db, company, catalog=stock)
    _, bindings = sales_material_parts.cost_book(db, company)
    # Project hand restrictions using the exact same OR/AND predicate as the material library.
    # Dimensions, stock and mounting measurements are deliberately left unresolved.
    result["branches"] = {
        hand: {n["id"]: [i for i, rule in enumerate(n["rules"]) if material_assembly._applies(rule, hand)]
               for n in result["liveNodes"] if n["rules"]}
        for target, hand in mount_reviews.SCOPES.values() if target == result["target"]}
    # Structure-only parts can be absent from the sellable inventory. Keep
    # their links outside the editor choices and the set of chargeable rows.
    plate = [dict(id=k, name=directory[k]["name"], code=material_assembly.PLATE,
                  kind=directory[k]["kind"], unit="块", specification=directory[k]["specification"],
                  measure="piece", priced=False)
             for k, info in models.items() if info["code"] == material_assembly.PLATE and
             not info.get("host") and any(scope.split(":")[0] == result["target"]
                                         for scope in states.get(k, {}).get("doors", {}))]
    result["structure"] = plate
    refs = {}
    for item in [*result["items"], *plate]:
        for key in [p["id"] for p in item.get("parts", [])] or [item["id"]]:
            if key not in directory:
                continue
            entry = directory[key]
            raw = stock.get(key, {})
            info = models.get(key, {})
            doors = states.get(key, {}).get("doors", {})
            binding = bindings.get(key)
            fixed = sales_material_parts.fixed_post(raw, raw.get("price"), binding)
            data = dict(id=key, group=entry["cabinetGroup"], targets=entry["targets"], kind=entry["kind"],
                        priceReady=Decimal(str(raw.get("price") or 0)) > 0, bound=bool(binding), fixed=bool(fixed),
                        model=info.get("model") or "", version=info.get("version"), plate=entry["code"] == material_assembly.PLATE,
                        issue=info.get("issue") or "", present=bool(info.get("present")), scopes={})
            if result.get("previewModels") and info.get("present") and raw.get("thumbnail"):
                data["image"] = price_library.preview_url(key, "thumbnail", "version=" + str(info.get("version")))
            for scope, state in doors.items():
                data["scopes"][scope] = {k: state.get(k) for k in (
                    "kind", "label", "why", "usage", "technical", "nameIssue", "configured", "sales", "guard")}
            refs[key] = data
    result["references"] = refs


def _trial_lengths(nodes, spec, items, rule):
    """Use the same door paths as assembly, keeping manual trial quantities local."""
    measurements = dict(spec.get("measurements", {}))
    lookup = {node["id"]: node for node in nodes}
    inner = ae_linkage.PROFILE["innerDoor"]
    for node in nodes:
        if FOAM not in _keys(node):
            continue
        # A preview cannot override the actual drawing path with a ring count.
        measurements.pop(node["id"], None)
        parent = lookup.get(node.get("parent"), {})
        owner = items.get(parent.get("itemId"), {})
        count = spec["doors"]
        width, height = spec["doorWidth"], spec["doorHeight"]
        if owner.get("code") == inner["codes"]["leaf"]:
            edge = inner["edge"]
            width, height, count = spec["width"] - 2 * edge, spec["height"] - 2 * edge, 1
        elif parent and parent.get("mode") != "group":
            continue
        path = ae_linkage.perimeter(width, height, count, 1, dict(
            ae_linkage.DEFAULTS, foam=True, foamRule=rule, radius=rule["radius"],
            inset=rule["inset"], corner=rule["seam"]))
        if path and path.get("perUnit", 0) > 0:
            measurements[node["id"]] = path["perUnit"] / 1000
    return dict(spec, measurements=measurements)


def _keys(node):
    return {choice.get("itemId") or node.get("itemId") for choice in node.get("rules") or [node]} - {""}


def _stock_keys(node, members):
    return {part for k in _keys(node) for part in members.get(k, (k,))}


def _definition(db, company, target, revision):
    found = db.execute("SELECT definition FROM cabinet_configurations "
                       "WHERE company=? AND target=? AND revision=? AND published=1",
                       (company, target, revision)).fetchone()
    need(found, "原配置版本不可用，请核对装配库。", 409)
    return json.loads(found[0])


def _enabled(node, indexed):
    while node.get("enabled", True) and node.get("parent"):
        node = indexed[node["parent"]]
    return node.get("enabled", True)


def manual_options(db, company, info, ctx):
    """Direct, non-AE sales choices. A linked position needs its parent assembly."""
    import ae_fixings
    model, series = ctx["model"], ctx["series"]
    target, revision = version(db, company, model or series, series)
    allowed = None
    if revision:
        nodes = _definition(db, company, target, revision)
        indexed = {node["id"]: node for node in nodes}
        allowed = set()
        for node in nodes:
            if node["mode"] != "optional" or not _enabled(node, indexed):
                continue
            parent = indexed.get(node["parent"])
            while parent and parent["mode"] == "group":
                parent = indexed.get(parent["parent"])
            if not parent:
                allowed.update(_keys(node))

    # A missing member or incomplete kit must not turn the other half into a sale.
    paired = {code for _, codes in KITS.values() for code in codes}
    followers = {ae_fixings.PLATE, ae_linkage.PROFILE["hingeJointRule"]["tubeCode"]}
    result = set()
    for key, item in standards.inventory(db, company).items():
        if (not item["targets"] or not material_catalog.matches(item["targets"], ctx)
                or item["code"] in paired or material_catalog.fittings.locate_only(item["code"], item.get("version"))):
            continue
        if allowed is not None:
            if key in allowed:
                result.add(key)
            continue
        rules = item["standard"]["rules"]
        local = [r for r in rules if model and r["target"] == model] or [r for r in rules if r["target"] == series]
        if local:
            if any(r["mode"] == "optional" and r["qty"]["type"] != "follow" for r in local):
                result.add(key)
        elif item["code"] not in followers:
            result.add(key)
    return result


def catalog_rules(db, company, info, inventory, relations):
    """Index the effective trees for the item lists, never the current editor draft."""
    import ae_sales
    managed, projected = {}, {}
    book = None
    for model, entry in info["cabinetIndex"].items():
        if not entry["active"] or not entry["parent"]:
            continue
        target, revision = version(db, company, model, entry["parent"])
        if not target:
            continue
        if revision:
            nodes = _definition(db, company, target, revision)
            candidates = (_editor_items(db, company, model, info, book)
                          if any(_keys(n) & KITS.keys() for n in nodes) else {})
        else:
            if book is None:
                book = ae_sales.catalogue(db, company)
            if not book:
                continue
            candidates = _editor_items(db, company, model, info, book)
            if not _ready(candidates):
                continue
            nodes = _example(candidates, model)
        managed[model] = target
        members = _members(candidates)
        for peers in relations.values():
            for k, link in list(peers.items()):
                link["models"] = [m for m in link["models"] if m != model]
                if not link["models"]:
                    del peers[k]
        indexed = {n["id"]: n for n in nodes}
        for node in nodes:
            if node["mode"] == "group" or not _enabled(node, indexed):
                continue
            parent = indexed.get(node["parent"])
            for key in sorted(_stock_keys(node, members) & inventory.keys()):
                label = standards.GROUPS.get(inventory[key]["code"], "")
                caption = ("V" + str(revision)) if revision else "默认"
                mode = "conditional" if node["mode"] == "linked" else node["mode"]
                if parent:
                    caption += " · " + parent["name"]
                    for owner in sorted(_stock_keys(parent, members) & inventory.keys()):
                        for a, b, direction in ((owner,key,"child"),(key,owner,"parent")):
                            link = relations.setdefault(a, {}).setdefault(b, dict(
                                name=inventory[b]["name"], direction=direction, models=[]))
                            if model not in link["models"]:
                                link["models"].append(model)
                rule = dict(target=model, mode=mode, groups=[], variant="", group=label,
                            exclusive=bool(label), qty=node["qty"], tree="装配库 · " + caption)
                if any(key in members.get(k, ()) for k in _keys(node)):
                    rule["kitBranch"] = node["id"]
                projected.setdefault(key, []).append(rule)
    for key, item in inventory.items():
        trees = {m: source for m, source in managed.items() if standards.available(item, m, info)}
        if not trees:
            continue
        superseded = set(trees) | {info["cabinetIndex"][m]["parent"] for m in trees}
        kept = [rule for rule in item["standard"]["rules"] if rule["target"] not in superseded]
        item["standard"] = dict(item["standard"], rules=kept + projected.get(key, []), trees=trees)


def _ready(catalog):
    return any(v.get("fitted") and v["code"] in standards.STOCK_LOCKS for v in catalog.values())


def active(db, company, info, items, spec, *, revision=None, book=None):
    """Resolve once per spec inside the read transaction. A pin comes only from a saved sheet."""
    import ae_sales
    import ae_crossbars
    import material_fittings
    from sales_supplies import foam_rate
    model = spec["model"]
    parent = info["cabinetIndex"][model].get("parent")
    if revision is not None:
        if not revision:
            return None
        target, rev = revision["target"], revision["revision"]
        need(target in (model, parent), "原配置版本与柜型不符。", 409)
    else:
        target, rev = version(db, company, model, parent)
    if not target:
        return None
    ae = model in standards.AE["doors"]
    if ae and book is None:
        book = ae_sales.catalogue(db, company)
    # Old price-only installations have neither a live assembly nor a complete default tree.
    if not rev and not book:
        return None
    inventory = items
    if ae and book and not any("aePick" in item for item in items.values()):
        inventory = {k: dict(item) for k, item in items.items()}
        _, lift, _, _ = ae_sales.prepare_hardware(db, company, inventory, spec)
        ae_sales.selection(inventory, db, company, spec, book, lift)
        for key, item in inventory.items():
            if key not in items:
                items[key] = item
            else:
                items[key].update({k: item[k] for k in ("assemblyCount", "assemblyRole", "assemblyChoice")
                                   if k in item})
    data = _items(db, company, model, info, inventory=inventory, book=book)
    nodes = _definition(db, company, target, rev) if rev else _example(data, model)
    if not rev and not _ready(data):
        return None
    quantities, allowed = {}, set()
    for key, item in inventory.items():
        if key not in data:
            continue
        quantity = item.get("assemblyCount") or ae_crossbars.panel_count(item, spec)
        if quantity:
            quantities[key] = quantity
        if (not ae or not book or item.get("aePick")) and not material_fittings.locate_only(
                item["code"], item.get("version")):
            allowed.add(key)
    # First-time imported installation choices with no dedicated model multiplier
    # are one piece. Explicit "model" rules without a measurement stay unresolved.
    for node in nodes:
        if node["id"].startswith("opt-") and node["itemId"] in allowed:
            quantities.setdefault(node["itemId"], 1)
    rule = mount_stud_rule.foam_for(db, company, spec["doors"] == 2) if ae else None
    rate = foam_rate(db, company, rule) if rule else None
    return dict(target=target, revision=rev, nodes=nodes, items=data, allowed=allowed, measured=quantities,
                material=spec.get("configurationMaterial", spec["material"]), foam=rule, rate=rate,
                innerPanel=(book or {}).get("innerPostRule", {}).get("panel") if model == "AE-101" else None)


def _context(spec):
    geometry = ae_linkage.PROFILE["outerDoorRule"]
    gaps = geometry["sideGap"] * 2 + (geometry["middleGap"] if spec["doors"] == 2 else 0)
    return dict(spec, doorWidth=(spec["width"] - gaps) / spec["doors"],
                doorHeight=spec["height"] - geometry["endGap"] * 2)


def resolve_tree(items, spec, selected, changes, binding, show_price):
    """Expand one tree. Physical stock is billed by BOM, process lengths go to supplies only."""
    import ae_inner_door
    import mount_profiles
    need(isinstance(selected, list) and len(selected) <= 200 and
         all(isinstance(k, str) and k in items and k not in INNER_OPTIONS for k in selected),
         "选配物料已变化，请刷新选型。")
    nodes, catalog = binding["nodes"], binding["items"]
    indexed = {n["id"]: n for n in nodes}
    context = _context(spec) if spec["model"] in standards.AE["doors"] else spec
    context = dict(context, material=binding["material"])
    if binding["foam"]:
        context = _trial_lengths(nodes, context, catalog, binding["foam"])
    runtime = dict(selected=set(selected), measured=binding["measured"], removed=changes.get("removed", set()),
                   disabled=changes.get("disabled", {}), quantities=changes.get("quantities", {}))
    evaluated = configuration_rules.evaluate(nodes, context, catalog, runtime=runtime)
    warnings = evaluated["errors"]
    rows, amounts, parents, processes = {}, {}, {}, {}
    active = {r["id"]: r["itemId"] for r in evaluated["rows"]}
    def owner(node, *, direct=False):
        parent = node["parent"]
        while parent and parent in indexed:
            if parent in active and (indexed[parent]["mode"] == "optional" or
                                     direct and active[parent] not in KITS and active[parent] != FOAM):
                return active[parent]
            parent = indexed[parent]["parent"]
        return ""
    allowed = binding["allowed"]
    options = {k: n for k, n in evaluated["options"].items() if k in allowed and n is not None}
    for key, node_id in evaluated["owners"].items():
        if key in INNER_OPTIONS:
            continue
        parent = owner(indexed[node_id], direct=True)
        if parent and parent != key:
            parents[key] = parent
    option_ids = {k for n in nodes if n["mode"] == "optional" and _enabled(n, indexed)
                  for k in _keys(n) if k in allowed}
    trial = binding.get("trialIds", set())
    for key in set(selected) - options.keys() - set(trial):
        if key != runtime["disabled"].get("门锁"):
            warnings.append(items[key]["name"] + " 未匹配当前选配条件，请核对标准配置。")
    result = dict(target=binding["target"], revision=binding["revision"], optionIds=sorted(option_ids),
                  options=options, parentItemIds=parents, replaceable=False)
    for n in nodes:
        if _enabled(n, indexed) and n.get("replaceable") and any(catalog.get(k, {}).get("code") in standards.STOCK_LOCKS
                                                     for k in _keys(n)):
            result["replaceable"] = True
    related = mount_profiles.graph(items, spec, {}, changes.get("assemblies"))
    def install(key, count, mode, *, parent="", companion=None):
        item = items[key]
        group = standards.GROUPS.get(item["code"], "")
        qty = dict(type="fixed", value=count)
        rule = dict(mode=mode, group=group, exclusive=bool(group), variant="", target=spec["model"],
                    groups=[[dict(field="has", op="=", value=parent)]] if parent else [], qty=qty)
        amounts[key] = count
        row = dict(id=key, name=item["name"], code=item["code"], kind=item["kind"], unit=item["unit"],
                   specification=item["specification"], perUnit=count, rule=rule, manual=mode == "optional",
                   version=binding["revision"], group=group, exclusive=bool(group),
                   lockFollower=item["code"] in standards.AE_RODS,
                   innerFollower=item["code"] in ae_inner_door.POSTS)
        if companion:
            row["companions"] = [dict(id=k, count=q) for k, q in companion]
        if show_price:
            price = item["price"]
            row.update(price=price, subtotal=None if price is None else str(Decimal(price) * Decimal(str(count))))
        rows[key] = row
    for row in evaluated["rows"]:
        node = indexed[row["id"]]
        key, qty = row["itemId"], row["quantity"]
        parent = owner(node)
        # Display the actual parent, including standard hardware. Installation
        # rules continue to depend on the nearest selectable ancestor.
        direct = owner(node, direct=True)
        if direct and direct != key and key not in KITS and key != FOAM:
            parents[key] = direct
        if key == FOAM:
            owner_key = active.get(node["parent"], parent)
            inner = bool(owner_key and catalog[owner_key]["code"] == ae_inner_door.CODES["leaf"])
            if inner in processes:
                warnings.append("同一门板的发泡密封条重复配置。")
                continue
            measured = context.get("measurements", {}).get(node["id"])
            if not measured or qty != round(measured, 6):
                qty = None
            processes[inner] = dict(id=node["id"], parentItemId=direct, inner=inner, code=catalog[key]["code"],
                                    name=catalog[key]["name"], unit=row["unit"], perUnit=qty, price=binding["rate"])
            continue
        if qty is None:
            warnings.append(row["name"] + "：待技术取量")
            continue
        if key in KITS:
            members = [p["id"] for p in catalog[key]["parts"]]
            if not catalog[key]["complete"] or any(k not in items or k in rows or k in runtime["removed"]
                    or runtime["quantities"].get(k, qty) != qty for k in members):
                warnings.append(row["name"] + " 分件缺失、重复或数量不一致，请核对整套。")
                continue
            for part in members:
                if direct:
                    parents[part] = direct
                install(part, qty, node["mode"], parent=parent)
            continue
        if key in rows:
            warnings.append(row["name"] + " 在多个位置重复，请核对标准配置。")
            continue
        item = catalog[key]
        variant = item.get("variant")
        if variant and (variant == "stainless") != (spec["material"] == "stainless"):
            warnings.append(row["name"] + " 与柜体材质不符。")
            continue
        if node["mode"] == "optional" and key not in options:
            continue
        if key in options and node["mode"] != "optional":
            warnings.append(row["name"] + " 重复列为标配和选配。")
            options.pop(key)
        install(key, round(qty, 3), node["mode"], parent=parent)
    for key in sorted(set(selected).intersection(trial) - rows.keys()):
        install(key, runtime["quantities"].get(key, 1), "optional")
    # Physical mount requirements are constraints, never a second set of stock rules.
    for _ in range(len(related)):
        previous = len(rows)
        for key, edges in related.items():
            required = mount_profiles.required(edges, amounts)
            if not required or key in rows or key not in catalog or key in runtime["removed"]:
                continue
            install(key, sum(q for _, q in required), "linked", companion=required)
            if len(required) == 1:
                parents[key] = required[0][0]
            options.pop(key, None)
        if previous == len(rows):
            break
    mount_profiles.conflicts(related, items, amounts, warnings)
    # The technical panel owns all quantities, including lock rods and strip braces.
    # Its options must never turn into standalone lines, even when the outer door
    # uses the same stock. Only an actually installed inner leaf opens these slots.
    panel = binding.get("innerPanel")
    if panel and spec["model"] == "AE-101":
        supported = set(panel.get("accessories", ()))
        if panel.get("lockKinds"):
            supported.add("lock")
        if "defaultHinges" in panel:
            supported.add("hinges")
        inner_options = []
        for key in INNER_OPTIONS:
            node_id = evaluated["owners"].get(key)
            if not node_id:
                continue
            leaf = active.get(indexed[node_id]["parent"])
            position = key.split(":")[1]
            if position in supported and leaf in rows and rows[leaf]["code"] == INNER["leaf"]:
                inner_options.append(position)
        if inner_options:
            result["innerOptions"] = inner_options
    result["processes"] = list(processes.values())
    view = dict(items=list(rows.values()), warnings=list(dict.fromkeys(warnings)), configuration=result)
    if show_price:
        values = [r["subtotal"] for r in rows.values()] + [
            str(Decimal(p["price"]) * Decimal(str(p["perUnit"]))) if p["price"] and p["perUnit"] else None
            for p in processes.values()]
        known = sum((Decimal(v) for v in values if v is not None), Decimal(0))
        view.update(missing=values.count(None), known=None if warnings else str(known),
                    total=None if warnings or None in values else str(known))
    else:
        for item in processes.values():
            item.pop("price", None)
    return view


def _shape(nodes):
    # Only persist editable, flat trees. Incomplete business settings can remain in a draft.
    known = set()
    for node in nodes:
        need(isinstance(node, dict) and isinstance(node.get("name"), str) and
             isinstance(node.get("parent"), str) and isinstance(node.get("itemId"), str) and
             isinstance(node.get("rules"), list) and isinstance(node.get("qty"), dict) and
             type(node.get("enabled")) is bool and type(node.get("replaceable")) is bool,
             "配置节点不完整。")
        for rule in node["rules"]:
            need(isinstance(rule, dict) and isinstance(rule.get("groups"), list) and
                 isinstance(rule.get("qty"), dict) and isinstance(rule.get("itemId"), str),
                 "请补全规则结构。")
        for row in [node, *node["rules"]]:
            qty = row["qty"]
            need(qty.get("type") in ("fixed", "follow", "door", "length", "model")
                 and type(qty.get("value")) in (float, int), "请检查数量来源。")
        known.add(string(node.get("id"), 120))
    need(all(not n["parent"] or n["parent"] in known for n in nodes), "上级配置不存在。")
    parents = {n["id"]: n["parent"] for n in nodes}
    for key in parents:
        path = set()
        while key:
            need(key not in path, "请先解除上下级循环关联。")
            path.add(key)
            key = parents[key]


def preview(db, company, data):
    target = string(data.get("target"), 48)
    _, _, items = _catalog(db, company, target)
    spec, nodes = data.get("spec"), data.get("nodes")
    need(isinstance(spec, dict) and isinstance(nodes, list) and len(nodes) <= 200, "请核对配置及试算参数，每棵树最多 200 项。")
    _shape(nodes)
    configuration_rules.parameters(spec)
    side = standards.AE["doors"].get(target)
    need(not side or (side == spec.get("door") and all(k in spec for k in
         ("width", "height", "doors", "doorWidth", "doorHeight"))), "请核对试算门型和尺寸。")
    if (side or target == "AE") and (rule := mount_stud_rule.foam_for(db, company, spec.get("doors") == 2)):
        spec = _trial_lengths(nodes, spec, items, rule)
    # A strip always requires its own pair of braces, even when standalone
    # selection of inner braces is disabled. Keep this trial local to the editor.
    selected = set(spec.get("selected", ()))
    strips = {n["parent"] for n in nodes if n["enabled"] and n["itemId"] == "inner:strip" and n["id"] in selected}
    linked = {n["id"] for n in nodes if n["enabled"] and n["itemId"] == "inner:brace" and n["parent"] in strips}
    if linked:
        spec = dict(spec, selected=sorted(selected | linked))
    result = configuration_rules.evaluate(nodes, spec, items)
    foam_positions = set()
    for row in result["rows"]:
        if row["itemId"] == FOAM:
            if not items[FOAM]["priced"]:
                row["costStatus"] = "待补单价"
            row["name"] = items[FOAM]["name"]
        if row["id"] in linked - selected:
            row["reason"] = "随安装条联动"
        if row["itemId"] == "inner:strip" and not linked:
            row["reason"] = "选配 · 含弯角件"
    indexed = {node["id"]: node for node in nodes}
    members = _members(items)
    slots = {n["id"] for n in nodes if n["itemId"] in INNER_OPTIONS}
    seen = set()
    for node in nodes:
        if not _enabled(node, indexed):
            continue
        keys = _keys(node)
        if node["parent"] in slots or any(
                t.get("field") == "has" and isinstance(t.get("value"), str) and t["value"] in slots
                for r in node["rules"] for g in r["groups"] if isinstance(g, list) for t in g if isinstance(t, dict)):
            result["errors"].append(node["name"] + " 不能依赖内门专用位置。")
        if FOAM in keys:
            parent = indexed.get(node.get("parent"))
            inside = bool(parent and items.get(parent["itemId"], {}).get("code") == INNER["leaf"])
            if parent and not inside and parent["mode"] != "group":
                result["errors"].append("发泡条需按外门或内门板轨迹配置。")
            if inside in foam_positions:
                result["errors"].append("同一门板的发泡密封条只能配置一次。")
            foam_positions.add(inside)
            if any(q.get("qty") != dict(type="length", value=1) for q in node["rules"] or [node]
                   if (q.get("itemId") or node["itemId"]) == FOAM):
                result["errors"].append("发泡条按实际米数计价，长度倍率应为 1。")
        for key in keys & INNER_OPTIONS.keys():
            parent = indexed.get(node["parent"])
            owners = {items.get(k, {}).get("code") for k in _keys(parent)} if parent else set()
            if (target != "AE-101" or owners != {INNER["leaf"]} or node["itemId"] != key
                    or node["mode"] != "optional" or node["rules"] or node["replaceable"]
                    or node["qty"] != dict(type="fixed", value=1) or key in seen):
                result["errors"].append(INNER_OPTIONS[key] + " 仅可在内门板下设置一个专用选配位置。")
            seen.add(key)
        if node["mode"] == "group":
            continue
        for key, parts in members.items():
            name = items[key]["name"]
            if keys & parts:
                result["errors"].append(name + " 请按套配置，不能单独添加分件。")
            if key not in keys:
                continue
            if not items[key]["complete"] or key in seen:
                result["errors"].append(name + " 分件缺失或配置重复。")
            seen.add(key)
            parent = indexed.get(node["parent"])
            owners = {items.get(k, {}).get("code") for k in _keys(parent)} if parent else set()
            if key == RODS:
                valid = node["mode"] == "conditional" and standards.AE_LARGE_LOCK in owners and all(
                    r["qty"] == dict(type="fixed", value=1) and all(
                        dict(field="parentCode", op="=", value=standards.AE_LARGE_LOCK) in group
                        for group in r["groups"])
                    for r in node["rules"] if (r["itemId"] or node["itemId"]) == key)
            else:
                valid = (node["mode"] == "linked" and owners == {INNER["leaf"]} and
                         node["qty"] == dict(type="follow", value=1))
            if not valid:
                result["errors"].append(name + (" 请随 MS821 门锁搭配。" if key == RODS else " 请随内门板联动。"))
    if not any(n.get("enabled", True) and n["mode"] != "group" for n in nodes):
        result["errors"].append("请至少启用一项配件。")
    return result


def save(db, company, data, actor, created):
    target = string(data.get("target"), 48)
    revision, publish = data.get("revision"), data.get("publish")
    need(type(revision) is int and type(publish) is bool, "请核对配置版本和发布方式。")
    latest = db.execute("SELECT COALESCE(MAX(revision),0) FROM cabinet_configurations "
                        "WHERE company=? AND target=?", (company, target)).fetchone()[0]
    need(revision == latest, "配置已被其他人更新，请重新读取后再保存。", 409)
    result = preview(db, company, data)
    if publish:
        need(not result["errors"], "、".join(result["errors"][:3]))
    db.execute("INSERT INTO cabinet_configurations(company,target,revision,actor,created,published,definition) "
               "VALUES(?,?,?,?,?,?,?)", (company, target, latest + 1, actor, created, publish, encoded(data["nodes"])))
    return read(db, company, {"target": [target]}, True)


def _installation(db, company, target, spec, selected):
    """One cabinet, current publications only. Never accept a bill, a price, a mesh or a pin from a client."""
    import sales_assembly
    import sales_mount
    need(isinstance(target, str) and target in standards.AE["doors"] and isinstance(spec, dict),
         "请选择 AE 单门或双门。")
    double = target == "AE-202"
    hinge = spec.get("hinge")
    need(hinge in (("both",) if double else ("left", "right")), "门型与开向不符。")
    materials = {"steel": ("cold_rolled", "SPCC"), "stainless": ("stainless", "SUS304"),
                 "galvanized": ("galvanized", "SGCC")}
    family = spec.get("material")
    need(isinstance(family, str) and family in materials, "请核对柜体材质。")
    dims = {k: spec.get(k) for k in ("width", "height", "depth", "thickness")}
    need(all(type(n) in (int, float) and .01 <= n <= 5000 for n in dims.values()), "请核对柜体尺寸和板厚。")
    need(isinstance(selected, list) and len(selected) <= 100 and all(isinstance(k, str) for k in selected)
         and len(set(selected)) == len(selected), "请勿重复选择同一附件。")
    category, grade = materials[family]
    fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE" if double else "AE_SINGLE",
                  frontDoor="DOUBLE" if double else hinge.upper() + "_SINGLE", quantity=1, unit="台",
                  material=grade, cabinetMaterial=category, **dims)
    sales_mount.apply(fields)
    cabinet = sales_assembly.Assembly(db, company, fields)
    need(cabinet.book, "该门型尚未接入技术装配。", 409)
    picks = []
    for key in selected:
        item = cabinet.options.get(key)
        need(item, "该选配已失效或不适用当前门型，请清除试装。", 409)
        pick = dict(item, perUnit=item.get("assemblyCount"))
        cabinet.require_sale(pick)
        picks.append(pick)
    sheet = cabinet.check(picks) if picks else cabinet.base
    return cabinet, picks, sheet


def _sheet_scope(safe):
    """Project the technical book route, never submit a drawing job or claim an archived drawing."""
    import ae_sheet_bridge as bridge
    import ae_lockcuts
    spec = safe["spec"]
    dual = spec["model"] == "AE-202"
    structure = safe.get("structurePlan") or {}
    panels = structure.get("panels") or {}
    params = {k: spec[k] for k in ("width", "height", "depth")}
    params.update(configuration=dict(version=2, kind="double" if dual else "single",
                                     templateId="AE-DOUBLE-02" if dual else "AE-SINGLE-02"),
                  structureMachining=dict(braceDisabled=not bool(panels.get("brace"))))
    request = dict(drawingProject=True, parameters=params, materialBom=safe)
    titles = {part: bridge.sheet_title(part, request)[0] for part in bridge.print_parts(request)}
    issue = ae_lockcuts.geometry_issue({k: v for k, v in safe.items() if v is not None})
    return titles, issue


def _cost_destinations(db, company, sheet, picks):
    """Expose ownership and readiness only. Never send rates or amounts in an inspection."""
    import sales_inner_cost
    import sales_material_parts as parts
    import sales_supplies

    catalog = sales_supplies.current_catalog(db, company)
    formulas = parts.cost_book(db, company)
    routes, checks, installed = {}, {}, {}

    def method(key):
        if key not in checks:
            checks[key] = parts.option_method(catalog.get(key), formulas, sheet["spec"])
        return checks[key]

    def classify(key, item, extra):
        group = routes.setdefault(key, [])
        if not item:
            group.append("待核对")
        elif extra:
            group.append("附件成本")
            installed.setdefault(key, []).append(method(item["id"]))
        elif item["kind"] == "auxiliary":
            group.append("辅材成本")
        elif item["kind"] == "accessory":
            group.append("材料成本")
            if not parts.fixed_post(item, item.get("price"), formulas[1].get(item["id"])):
                group.append("辅材成本")

    def option_method(key):
        # A parent billed through its children inherits their readiness only.
        if key not in installed:
            return method(key)
        methods = set(installed[key])
        for issue in ("待补公式", "待核对"):
            if issue in methods:
                return issue
        return next(iter(methods)) if len(methods) == 1 else "分件核算"

    # Reuse the partition used by both ledgers, including child-billed assemblies.
    for path, row, extra in sales_supplies._installed_rows(sheet, picks, catalog):
        classify(path.split("/", 1)[0], catalog.get(row["id"]), extra)
    for kit in sales_inner_cost.installed(sheet):
        members = sales_supplies._match(kit, catalog)
        slot = "rods" if kit["kind"] in ("upper", "lower") else kit["kind"]
        classify("inner:" + slot, members[0] if len(members) == 1 else None, False)
    return {key: list(dict.fromkeys(labels)) for key, labels in routes.items()}, option_method


def _installation_report(db, company, cabinet, sheet, safe, roots, picks):
    import ae_model_index
    import material_assembly
    import material_structure
    import sales_assembly
    from ae_bom_integrity import has_assembly_owner
    from sales_supplies import MOUNT_CODES, foam_paths, foam_rate
    unit = sales_assembly.unit_scope(sheet)
    costs, option_method = _cost_destinations(db, company, sheet, picks)
    evidence = ae_model_index.project(db, company, cabinet.book, roots, active_only=True)
    scope = cabinet.scope
    records = []
    for key, info in evidence["modelIndex"].items():
        if info.get("removed") or info.get("host"):
            continue
        match = evidence["materialAssembly"].get(key, {}).get("doors", {}).get(scope)
        if not match:
            continue
        record = {k: info.get(k) for k in ("name", "code", "model", "version", "present", "issue", "structural")}
        record.update(id=key, optionMethod=option_method(key), cabinetGroup=info["group"], plate=info["code"] == material_assembly.PLATE,
                      **{k: match.get(k) for k in ("kind", "label", "why", "technical", "configured", "sales",
                                                   "nameIssue", "usage", "guard")})
        records.append(record)
    material_structure.describe(db, company, records)
    for record in records:
        del record["cabinetGroup"]
    config = sheet.get("configuration") or {}
    titles, issue = _sheet_scope(safe)
    core = safe.get("structurePlan") or {}
    panels = core.get("panels") or {}
    strips = (panels.get("strips") or {}).get("points")
    tech = {row["id"]: row for row in safe["rows"] if not row["depth"]}
    drawing_issues = [issue] if issue else []
    actual = []
    for row in sheet["rows"]:
        if row["depth"]:
            continue
        key, code = row["id"], row["code"]
        source = tech.get(key)
        route = []
        if source:
            route.append(titles["assembly"])
            if code in standards.DOOR_LOCKS and safe.get("lockPlan"):
                if any(lock.get("holes") or lock.get("reused") for lock in safe["lockPlan"]):
                    route.append("门板锁孔")
                if any(lock.get("check") and not lock.get("confirmed") for lock in safe["lockPlan"]):
                    drawing_issues.append("门锁位置待技术复核")
            elif standards.GROUPS.get(code) == "铰链" and safe.get("hingePlan"):
                route.append("铰链定位")
            elif has_assembly_owner(safe, source, strips):
                route.append("随结构件")
            elif source.get("fitting") or (source.get("mountEdition") or {}).get("placement"):
                route.append("附件定位")
        actual.append(dict(id=key, name=ae_kits.business_name(code, row["name"]), code=code,
                           qty=row["perUnit"], unit=row["unit"], standard=bool(row["standard"]),
                           mode=(row.get("rule") or {}).get("mode", ""),
                           spec=sales_assembly.canopy_spec(sheet, key) or (source or row).get("specification", ""),
                           parents=unit["roots"][key]["parents"],
                           costs=["材料成本"] if code in MOUNT_CODES else costs.get(key, []),
                           version=row.get("modelVersion"), route=route))
    foam = (safe.get("linkage") or {}).get("foam") or {}
    rated = bool(foam_rate(db, company, ae_linkage.PROFILE["foamRule"]))
    processes = []
    for entry in config.get("processes", []):
        inner = entry.get("inner")
        ready = bool(entry.get("perUnit")) and (bool((safe.get("fixingPlan") or {}).get("innerDoor"))
                if inner else not foam.get("issue") and bool(foam.get("perUnit") or foam.get("loops") or "left" in foam))
        processes.append(dict(id=entry["id"], name=entry["name"], code=entry["code"], inner=inner,
                              parent=entry.get("parentItemId"), qty=1 if inner else unit["doors"], ready=ready,
                              priced=rated, metres=entry.get("perUnit") if ready else None,
                              paths=foam_paths(foam, inner, round(entry["perUnit"] * 1000, 2)) if ready else []))
    # A matching structural plate belongs to the cabinet. Never inject it as a sales option or a bill row.
    plate = unit["plate"]
    inner = sales_assembly.inner_snapshot(db, company, sheet).get("innerEquipment") or {}
    positions = [dict({k: r[k] for k in ("name", "code", "perUnit", "unit", "kind")},
                      costs=costs.get("inner:" + r["kind"], [])) for r in inner.get("rows", ())]
    inner_id = inner.get("parentItemId")
    issues = list(sheet.get("warnings") or ())
    if not config:
        issues.append("尚未解析有效装配规则，请核对配置和模型版本。")
    return dict(scope=scope, doors=unit["doors"], actual=actual, records=records, processes=processes, issues=issues,
                drawings=titles, drawingIssues=list(dict.fromkeys(drawing_issues)), plate=plate,
                configured=bool(config), source=config.get("target"), revision=config.get("revision"),
                parents=config.get("parentItemIds", {}), innerId=inner_id, positions=positions)


def inspect_assembly(db, company, data, roots, scene_packet):
    """Read-only, scoped like configuration-preview. No quote, job, saved selection or price is touched."""
    import quote_bom
    mode = data.get("inspection")
    need(mode in ("report", "model", "choices"), "装配视图无效。")
    cabinet, picks, sheet = _installation(db, company, data.get("target"), data.get("spec"), data.get("picks", []))
    binding = sheet.get("configuration") or {}
    from sales_estimate_cache import digest
    stamp = digest([cabinet.book.get("revision"), cabinet.scope, cabinet.spec,
                    binding.get("target"), binding.get("revision"),
                    [(r["id"], r.get("modelVersion"), r["perUnit"]) for r in sheet["rows"]]])
    if mode != "report":
        need(data.get("stamp") == stamp, "装配规则或物料版本已更新，请重新读取。", 409)
    if mode == "choices":
        return dict(choices=list(cabinet.choices(picks, sheet=sheet)) if not sheet["warnings"] else [])
    safe = quote_bom.for_technical(sheet)
    if mode == "model":
        need(not sheet["warnings"], "请先处理装配清单中的异常。", 409)
        return scene_packet(safe, {}, roots)
    return dict(_installation_report(db, company, cabinet, sheet, safe, roots, picks), stamp=stamp)
