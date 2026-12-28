"""Versioned configuration trees. Publishing here never mutates a BOM or a quote."""
import json
from decimal import Decimal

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


def _items(db, company, target, info):
    items = {}
    for key, item in standards.inventory(db, company).items():
        if not standards.available(item, target, info) or standards.unapproved_lock(item):
            continue
        items[key] = dict(id=key, name=item["name"], code=item["code"], kind=item["kind"],
                          specification=item.get("specification", ""), unit=item.get("unit") or "件",
                          measure=item.get("measure") or "piece", priced=Decimal(item.get("price") or 0) > 0)
    if target in standards.AE["doors"]:
        # A registered process can be configured before a supplier has supplied its rate.
        rule = ae_linkage.PROFILE["foamRule"]
        items[FOAM] = dict(id=FOAM, name=rule["name"], code=rule["code"], kind="process",
                           unit="米", specification="门板发泡工艺", measure="metre", priced=False)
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
                   (not variant or standards.VARIANTS.get(item["specification"]) == variant)]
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
        for code in sorted(standards.AE_RODS):
            if key := find(code):
                tests = [dict(field="parentCode", op="=", value=standards.AE_LARGE_LOCK)]
                add("rod-" + code, items[key]["name"], "conditional", "lock", rules=[branch(key, tests, 1)])
    if strip := find("FJ.AE.AZT.477"):
        add("strip", items[strip]["name"], "optional", "outside", strip)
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
        for post in ("post03", "post0301"):
            if key := find(inner[post]):
                add(post, items[key]["name"], "linked", "inner", key, "follow")
    return tree


def _catalog(db, company, target):
    info = material_catalog.catalog(db, company)
    targets = [{k: entry[k] for k in ("code", "name", "parent")}
               for entry in info["cabinetIndex"].values() if entry["active"]]
    codes = [t["code"] for t in targets]
    need(codes, "请先维护可用产品系列。")
    if target is None:
        target = "AE-101" if "AE-101" in codes else codes[0]
    need(target in codes, "该系列或柜型已停用，请重新读取。", 409)
    return targets, target, _items(db, company, target, info)


def read(db, company, query, editable):
    targets, target, items = _catalog(db, company, query.get("target", [None])[0])
    history = [dict(revision=r, actor=a, created=c, published=bool(p)) for r, a, c, p in db.execute(
        "SELECT revision,actor,created,published FROM cabinet_configurations "
        "WHERE company=? AND target=? ORDER BY revision DESC", (company, target))]
    current = history[0]["revision"] if history else 0
    chosen = query.get("revision", [str(current)])[0]
    need(chosen.isascii() and chosen.isdecimal() and len(chosen) <= 12, "版本号无效。")
    if history or int(chosen):
        row = db.execute("SELECT definition FROM cabinet_configurations WHERE company=? AND target=? AND revision=?",
                         (company, target, int(chosen))).fetchone()
        need(row, "找不到对应的配置版本。", 404)
        nodes = json.loads(row[0])
    else:
        nodes = _example(items, target)
    return dict(targets=targets, target=target, items=list(items.values()), editable=editable, nodes=nodes,
                revision=current, published=next((r["revision"] for r in history if r["published"]), 0),
                history=history, sample=bool(nodes and not current))


def _trial_lengths(nodes, spec, items, rule):
    """Use the same door paths as assembly, keeping manual trial quantities local."""
    measurements = dict(spec.get("measurements", {}))
    lookup = {node["id"]: node for node in nodes}
    inner = ae_linkage.PROFILE["innerDoor"]
    for node in nodes:
        if node.get("itemId") != FOAM or node["id"] in measurements:
            continue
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
    if side and (rule := mount_stud_rule.foam_for(db, company, side == "double")):
        spec = _trial_lengths(nodes, spec, items, rule)
    result = configuration_rules.evaluate(nodes, spec, items)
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
