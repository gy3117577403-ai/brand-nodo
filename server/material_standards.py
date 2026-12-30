"""Library-only standard configuration and cost preview. No quote or CAD writes."""
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP
import json
import math
from pathlib import Path

import material_catalog as catalog
from price_changes import unit_basis
import ae_fixings as fix
import ae_inner_door as inner
from workspace_common import encoded, need, string

SCHEMA = """
CREATE TABLE IF NOT EXISTS material_standard_versions(
 company TEXT NOT NULL, item TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL,
 created TEXT NOT NULL, definition TEXT NOT NULL,
 PRIMARY KEY(company,item,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
);
"""
AE = json.loads((Path(__file__).resolve().parents[1] /
                 "arc-segmented-control/src/ae-standard.json").read_text(encoding="utf8"))
NUMBERS = ("width", "height", "depth", "thickness", "baseHeight", "doors")
OPTIONS = {"door": ("single", "double"), "hinge": ("left", "right", "both"),
           "material": ("steel", "stainless", "galvanized"), "base": ("yes", "no")}
VARIANTS = {"普钢配置": "steel", "不锈钢配置": "stainless"}
GROUPS = {"30102000002": "门锁", "30104000002": "门锁", "30209000001": "铰链", "30315000020": "吊环"}


def available(item, code, info):
    if code == "AE-202" and item.get("code") in (fix.RING, fix.PLATE, *fix.ae_outfit.KINDS, *inner.KINDS):
        # An explicit assignment enables the new double-door adapter without
        # widening historic AE / universal tags, including reference models.
        if code not in (item.get("targets") or []) or not (item.get("liftingTrial") or item.get("plinthTrial") or fix.ae_outfit.supports(item, code)):
            return False
    entry = info["cabinetIndex"].get(code)
    if not entry or not entry["active"]:
        return False
    targets = item.get("targets") or []
    return any(t in targets for t in ("*", code, entry["parent"] or code))


def keep_variant(meta, specification):
    if meta["code"] in GROUPS and specification != meta.get("specification"):
        # A user-editable description must not change the identity of an existing AE price tier.
        variant = meta.setdefault("standardVariant", VARIANTS.get(meta.get("specification"), ""))
        need(specification not in VARIANTS or VARIANTS[specification] == variant,
             "此规格属于另一材质价档，请在对应档案中维护。")


LOCK_POLICY = AE["doorLocks"]
STOCK_LOCKS = frozenset(code for code, group in GROUPS.items() if group == "门锁")
DOOR_LOCKS = STOCK_LOCKS | catalog.fittings.TRIAL_LOCKS.keys()

# Business approval is independent of preview geometry, matching and machining.
# Only the two approved families and their existing material variants are selectable.
APPROVED_LOCKS = {"30102000002": ("JN-MS813-ZINC", "JN-MS813-STAINLESS"),
                  "30104000002": ("JN-MS821-PLASTIC", "JN-MS821-STAINLESS")}
LOCK_SELECTION_ERROR = "该门锁尚未确认选用，请选择 MS813 或 MS821，或移除门锁。"


def approved_lock_mode(kind):
    return kind in (None, "stock", "none", "MS813", "MS821")


def unapproved_lock(item):
    """Check catalogue identities, not the name or a client-supplied match flag."""
    code, model = item.get("code", ""), item.get("modelCode", "")
    fitting = item.get("fitting") or {}
    standard = item.get("standard")
    rules = standard.get("rules", ()) if isinstance(standard, dict) else ()
    if fitting.get("trialLock"):
        return True
    if code in APPROVED_LOCKS:
        # A price-only record can have the approved article code but no mesh.
        return bool(model and model not in APPROVED_LOCKS[code])
    return (code in DOOR_LOCKS or fitting.get("template") == "lock" or item.get("group") == "门锁"
            or any((value or "").upper().startswith("JN-MS") for value in (code, model))
            or any(rule.get("group") == "门锁" for rule in rules))


def policy_rows():
    # The rule editor and sales BOM evaluate cabinet height. Translate the
    # door-height breakpoints once, including the exact 600 / 800 boundaries.
    offset = LOCK_POLICY["doorDeduction"]
    pair = LOCK_POLICY["singlePairAt"] + offset
    limit = LOCK_POLICY["rodAbove"] + offset
    for part in AE["parts"]:
        if part.get("lockRole") == "point":
            yield dict(part, below=pair, single=1)
            yield dict(part, minHeight=pair, maxHeight=limit, single=2)
            yield dict(part, maxHeight=limit, double=2)
        elif part.get("lockRole") == "rod":
            yield dict(part, above=limit)
        else:
            for tier in part.get("tiers", [{}]):
                yield {**part, **tier}


def height_tests(part):
    return [dict(field="height", op=op, value=part[key]) for key, op in (
        ("below", "<"), ("minHeight", ">="), ("above", ">"), ("maxHeight", "<=")) if key in part]


def applies_at(part, height):
    return all(matches(test, {"height": height}, {}) for test in height_tests(part))


def presets(item):
    # Reuse the existing policy only for matching selectable price records. A reference
    # mesh, a similar name or a shared article code alone never binds a different SKU.
    found = []
    if item["code"] in catalog.fittings.TRIAL_LOCKS and item["code"] == item.get("modelCode"):
        variant = "stainless" if item["code"].endswith("-STAINLESS") else "steel"
        return [dict(target=model, mode="optional", groups=[], variant=variant, group="门锁",
                     exclusive=True, qty=dict(type="fixed", value=1)) for model in AE["doors"]
                if set(item["targets"]) & {"*", "AE", model}]
    if item["code"] in fix.WALL and item.get("modelCode") == item["code"]:
        return [dict(target=model, mode="optional", groups=[], variant="", group="壁挂件", exclusive=True,
                     qty=dict(type="fixed", value=4)) for model in AE["doors"]
                if set(item["targets"]) & {"*", "AE", model}]
    for part in policy_rows():
        if part["code"] != item["code"]:
            continue
        variant = item.get("standardVariant", VARIANTS.get(item.get("specification"), ""))
        if part["code"] in GROUPS and not variant:
            continue
        for target, door in AE["doors"].items():
            if not part.get(door) or not set(item["targets"]) & {"*", "AE", target}:
                continue
            tests = height_tests(part)
            found.append(dict(target=target, mode="conditional" if tests else "standard",
                              groups=[tests] if tests else [], variant=variant,
                              group=GROUPS.get(part["code"], ""), exclusive=True,
                              qty=dict(type="fixed", value=part[door])))
    return found


def latest(db, company):
    return {r["item"]: (r["revision"], json.loads(r["definition"])) for r in db.execute(
        """SELECT v.* FROM material_standard_versions v JOIN
        (SELECT company,item,MAX(revision) AS revision FROM material_standard_versions
        WHERE company=? GROUP BY company,item) x USING(company,item,revision)""", (company,))}


def attach(item, saved):
    if item.get("selectable"):
        revision, rules = saved.get(item["id"], (0, None))
        item["standard"] = dict(revision=revision, rules=presets(item) if rules is None else rules)
    return item


def history(db, company, key):
    return [dict(revision=r["revision"], created=r["created"], actor=r["actor"], rules=json.loads(r["definition"]))
            for r in db.execute("SELECT * FROM material_standard_versions WHERE company=? AND item=? "
                                "ORDER BY revision DESC", (company, key))]


def inventory(db, company):
    states, rules = catalog.assignments(db, company), latest(db, company)
    result = {}
    for row in db.execute("SELECT id,kind,metadata,price,revision,basis FROM price_catalog "
                          "WHERE company=? AND archived=0 AND kind IN ('accessory','auxiliary')", (company,)):
        item = json.loads(row["metadata"])
        if not item.get("selectable"):
            continue
        item.update(id=row["id"], kind=row["kind"], price=row["price"], revision=row["revision"],
                    basis=unit_basis(row["kind"], row["price"], row["basis"]))
        result[row["id"]] = attach(catalog.describe(item, states), rules)
    link_plates(result.values(), result)
    return result


def link_plates(rows, result):
    # Follow the selected price tier by item id, including a manually selected ring below 1000 mm.
    for plate in rows:
        if plate.get("selectable") and plate["code"] == plate.get("modelCode") == fix.PLATE and not plate["standard"]["revision"]:
            plate["standard"]["rules"] = [
                dict(target="AE-101", mode="conditional", groups=[[dict(field="has", op="=", value=key)]],
                     variant="", group="", exclusive=False, qty=dict(type="follow", source=key, value=1))
                for key, item in result.items() if item["code"] == fix.RING and
                item.get("modelCode") == "AE-PUR-" + fix.RING and set(item["targets"]) & {"*", "AE", "AE-101"}
            ] if set(plate["targets"]) & {"*", "AE", "AE-101"} else []


def number(v, low=0, high=100000):
    need(type(v) in (int, float) and low <= v <= high and math.isfinite(v), "请检查尺寸、范围和每台用量。")
    return round(v, 4)


def normalize(raw, item, available_ids, info):
    need(isinstance(raw, dict), "配置格式无效。")
    target = string(raw.get("target"), 120)
    need(available(item, target, info), "请先标注适用柜型，或移除已失效的规则。")
    mode = raw.get("mode")
    need(mode in ("standard", "conditional", "optional"), "请选择配置属性。")
    variant = string(raw.get("variant"), 40)
    need(not variant or variant in OPTIONS["material"], "请选择适用材质。")

    def source(v):
        key = string(v, 120)
        need(key != item["id"] and key in available_ids, "请指定其他可选物料，不能关联自身或参考模型。")
        linked = available_ids[key]
        scopes = (target, *(m for m, row in info["cabinetIndex"].items() if row["parent"] == target))
        need(any(available(linked, m, info) for m in scopes), "关联物料不适用当前柜型。")
        return key

    def condition(c):
        need(isinstance(c, dict), "条件格式无效。")
        field = string(c.get("field"), 30)
        value = c.get("value")
        if field in NUMBERS:
            op = c.get("op")
            need(op in ("<", "<=", "=", ">=", ">", "range"), "请选择尺寸比较方式。")
            test = dict(field=field, op=op, value=number(value))
            if op == "range":
                test["max"] = number(c.get("max"), test["value"])
            return test
        if field == "has":
            return dict(field=field, op="=", value=source(value))
        need(field in OPTIONS and value in OPTIONS[field], "请选择有效的条件值。")
        return dict(field=field, op="=", value=value)

    groups = []
    if mode == "conditional":
        clauses = raw.get("groups")
        need(isinstance(clauses, list) and 1 <= len(clauses) <= 10, "至少添加一组条件。")
        for clause in clauses:
            need(isinstance(clause, list) and 1 <= len(clause) <= 12, "每组需要 1–12 个条件。")
            groups.append([condition(c) for c in clause])
    qty = raw.get("qty")
    need(isinstance(qty, dict) and qty.get("type") in ("fixed", "door", "follow", "length"), "请选择数量方式。")
    value = number(qty.get("value"), .001, 10000)
    if item["measure"] != "metre":
        need(value == int(value), "计件物料的数量必须为整数。")
    out = dict(type=qty["type"], value=value)
    if out["type"] == "follow":
        out["source"] = source(qty.get("source"))
    if out["type"] == "length":
        need(item["measure"] == "metre", "请先按米维护单价，再使用长度公式。")
        need(qty.get("axis") in ("width", "height", "depth", "perimeter"), "请选择长度依据。")
        out.update(axis=qty["axis"], offset=number(qty.get("offset", 0), -100000))
    return dict(target=target, mode=mode, groups=groups, variant=variant, qty=out,
                group=string(raw.get("group"), 40), exclusive=raw.get("exclusive") is not False)


def dependencies(rules, include_optional=True):
    for r in rules:
        if r["mode"] == "optional" and not include_optional:
            continue
        if r["qty"]["type"] == "follow":
            yield r["qty"]["source"]
        for clause in r["groups"]:
            for test in clause:
                if test["field"] == "has":
                    yield test["value"]


def save(db, company, data, actor, now):
    info, items = catalog.catalog(db, company), inventory(db, company)
    key = string(data.get("id"), 120)
    item = items.get(key)
    need(item and db.in_transaction, "该物料不可配置。")
    need(type(data.get("revision")) is int and data["revision"] == item["standard"]["revision"]
         and data.get("managementVersion") == item["managementVersion"] and data.get("priceVersion") == item["revision"],
         "物料或规则已更新，请重新打开。", 409)
    rows = data.get("rules")
    need(isinstance(rows, list) and len(rows) <= 100, "单件最多配置 100 条规则。")
    rules = [normalize(r, item, items, info) for r in rows]
    for i, r in enumerate(rules):
        for other in rules[:i]:
            if r["target"] != other["target"] or (r["variant"] and other["variant"] and r["variant"] != other["variant"]):
                continue
            need(r["mode"] == other["mode"] == "conditional" and r["groups"] != other["groups"],
                 "同一柜型和材质存在重复规则，请分开适用条件。", 409)
    item["standard"]["rules"] = rules
    # Check each cabinet separately: two independent models may have opposite dependencies.
    for code, entry in info["cabinetIndex"].items():
        if entry["active"] and available(item, code, info):
            pending, seen = [key], set()
            while pending:
                node = pending.pop()
                if node in seen or node not in items:
                    continue
                seen.add(node)
                refs = set(dependencies(rules_for(items[node], code, info)))
                need(key not in refs, "关联物料会形成循环，请检查跟随关系。", 409)
                pending.extend(refs)
    rev = data["revision"] + 1
    db.execute("INSERT INTO material_standard_versions VALUES (?,?,?,?,?,?)",
               (company, key, rev, actor, now, encoded(rules)))
    return dict(id=key, revision=rev, rules=rules)


def rules_for(item, model, info):
    if not available(item, model, info):
        return []
    for target in (model, info["cabinetIndex"][model]["parent"]):
        rows = [r for r in item["standard"]["rules"] if r["target"] == target]
        if rows:
            return rows
    return []


def matches(test, spec, present):
    f, v, op = test["field"], test["value"], test["op"]
    if f == "has":
        return v in present
    if op == "range":
        return v <= spec[f] <= test["max"]
    a = spec[f]
    return {"=": a == v, ">": a > v, "<": a < v, ">=": a >= v, "<=": a <= v}[op]


def quantity(qty, spec, amounts):
    mode = qty["type"]
    if mode == "door":
        factor = spec["doors"]
    elif mode == "follow":
        factor = amounts.get(qty["source"], 0)
    elif mode == "length":
        length = 2 * (spec["width"] + spec["height"]) if qty["axis"] == "perimeter" else spec[qty["axis"]]
        factor = (length + qty["offset"]) / 1000
    else:
        factor = 1
    return round(qty["value"] * factor, 3)


def preview(db, company, data, show_price):
    import standard_library as library
    info, items = catalog.catalog(db, company), inventory(db, company)
    active = library.active(db, company, info, items, parameters(info, data))
    return resolve(info, items, data, show_price, configuration=active)


def parameters(info, data):
    need(isinstance(data, dict), "请检查柜体参数。")
    model = string(data.get("model"), 120)
    entry = info["cabinetIndex"].get(model)
    need(entry and entry["active"], "请选择有效的柜型。")
    spec = {k: number(data.get(k), 0 if k == "baseHeight" else .01)
            for k in ("width", "height", "depth", "baseHeight", "thickness")}
    door = AE["doors"].get(model, data.get("door"))
    spec.update(door=door, doors=2 if door == "double" else 1, material=data.get("material"),
                base="yes" if spec["baseHeight"] else "no", hinge="both" if door == "double" else data.get("hinge"))
    need(all(spec[k] in options for k, options in OPTIONS.items()) and
         (door == "double" or spec["hinge"] != "both"), "请检查门型、门向和柜体材质。")
    return dict(spec, model=model)


FAMILIES = {f["key"]: f for f in catalog.fittings.AE_PROFILE["followerFamilies"]}
AE_LARGE_LOCK = FAMILIES["MS821"]["code"]
AE_RODS = {s["code"] for s in FAMILIES["MS821"]["slots"]}


def follower_sources(items, eligible, model):
    # The price-only catalog need not have a mesh. A physical assembly will
    # separately bind the exact model and edition of each selected article.
    sources = defaultdict(set)
    if model in AE["doors"]:
        for family in FAMILIES.values():
            owners = {k for k in eligible if items[k]["code"] == family["code"]}
            for slot in family["slots"]:
                sources[slot["code"]].update(owners)
    return sources


def catalog_relations(info, items):
    """Describe possible companions by model, without running a quote or exposing price records."""
    links = {}

    def link(source, part, model):
        if source not in items or source == part or not available(items[source], model, info):
            return
        for key, other, direction in ((source, part, "child"), (part, source, "parent")):
            label = items[other]["name"]
            if items[other]["code"] in GROUPS:
                label += " · " + items[other].get("specification", "").removesuffix("配置")
            links.setdefault(key, {}).setdefault(other, dict(name=label, direction=direction, models=[]))["models"].append(model)

    for model, entry in info["cabinetIndex"].items():
        if not entry["active"] or not entry["parent"]:
            continue
        active = {i: rules_for(item, model, info) for i, item in items.items()}
        sources = follower_sources(items, [i for i in items if active[i]], model)
        for i, rules in active.items():
            for source in set(dependencies(rules)):
                link(source, i, model)
            if rules and not items[i]["standard"]["revision"]:
                for owner in sorted(sources.get(items[i]["code"], ())):
                    link(owner, i, model)
        if model == "AE-101":
            members = [i for i in items if inner.catalog_part(items[i]) and available(items[i], model, info)]
            for code in inner.POSTS:
                matches_ = [i for i in members if items[i]["code"] == code]
                if len(matches_) == 1 and not items[matches_[0]]["standard"]["revision"]:
                    for leaf in members:
                        if items[leaf]["code"] == inner.CODES["leaf"]:
                            link(leaf, matches_[0], model)
    return links


def resolve(info, items, data, show_price, *, changes=None, configuration=None):
    """Evaluate the library rules with any per-cabinet exceptions applied before dependencies."""
    spec = parameters(info, data)
    if configuration is not None:
        from standard_library import resolve_tree
        return resolve_tree(items, spec, data.get("selected", []), changes or {}, configuration, show_price)
    model, door = spec["model"], spec["door"]
    bom = changes is not None
    changes = changes or {}
    removed = changes.get("removed", set())
    disabled = changes.get("disabled", {})
    overrides = changes.get("quantities", {})
    selected = data.get("selected", [])
    need(isinstance(selected, list) and len(selected) <= 200 and all(
        isinstance(i, str) and i in items and available(items[i], model, info) for i in selected),
        "试选物料已不适用，请重新选择。")
    active = {i: rules_for(item, model, info) for i, item in items.items()}
    amounts, rows, warnings = {}, {}, []
    pending = {i: set(dependencies(rules, i in selected))
               for i, rules in active.items() if rules or i in selected}
    if model in AE["doors"]:
        chosen = {k for k in selected if items[k]["code"] in DOOR_LOCKS}
        need(len(chosen) <= 1, "同一柜体只能选择一种门锁方案，请先更换原锁。")
        if chosen:
            disabled = {**disabled, "门锁": next(iter(chosen))}
    # Only the verified inner leaf can request the two handed posts. Explicit choices,
    # deletions and saved quantity rules keep their existing precedence.
    leaves, posts = set(), set()
    if model == "AE-101":
        members = [i for i, item in items.items() if inner.catalog_part(item) and available(item, model, info)]
        leaves = {i for i in members if items[i]["code"] == inner.CODES["leaf"] and i in pending}
        if leaves:
            for code in inner.POSTS:
                matches_ = [i for i in members if items[i]["code"] == code]
                if len(matches_) == 1:
                    key = matches_[0]
                    if key not in selected and not items[key]["standard"]["revision"]:
                        posts.add(key)
                        pending.setdefault(key, set()).update(leaves)
    sources = follower_sources(items, pending, model) if bom or disabled.get("门锁") else {}
    followers = {i: sources[items[i]["code"]] for i in pending if items[i]["code"] in sources
                 and not items[i]["standard"]["revision"] and active[i]}
    for i, owners in followers.items():
        pending[i].update(owners)
    import mount_profiles
    related = mount_profiles.graph(items, spec, pending, changes.get('assemblies')) if bom else {}
    groups = defaultdict(list)
    variants = defaultdict(list)
    while pending:
        ready = [i for i in pending if not pending[i].intersection(pending)]
        if not ready:
            warnings.append("存在循环关联，请核对配置。")
            break
        for key in ready:
            del pending[key]
            item = items[key]
            name = item["name"]
            if key in removed:
                continue
            candidates = [r for r in active[key] if not r["variant"] or r["variant"] == spec["material"]]
            hits = [r for r in candidates if r["mode"] != "optional"
                    and (not r["groups"] or any(all(matches(c, spec, amounts) for c in clause)
                                                  for clause in r["groups"]))
                    and (r["qty"]["type"] != "follow" or r["qty"]["source"] in amounts)]
            parent_count = sum(amounts.get(i, 0) for i in followers.get(key, ()))
            if key in followers:
                hits = candidates[:1] if parent_count else []
            if len(hits) > 1:
                warnings.append(name + " 同时命中多条用量规则。")
                continue
            follow_leaf = key in posts and any(i in amounts for i in leaves)
            paired = mount_profiles.required(related.get(key, ()), amounts)
            auto = paired and not (hits or key in followers or key in posts or item["standard"]["revision"])
            if auto and (not available(item, model, info) or item["measure"] != "piece" or
                         any(r["version"] != item.get("version") for _,r,_ in related[key])):
                auto = False
            if not hits and key not in selected and not follow_leaf and not auto:
                continue
            if not candidates and active[key]:
                warnings.append(name + " 与柜体材质不匹配。")
                continue
            rule = hits[0] if hits else next((r for r in candidates if r["mode"] == "optional"), None)
            assigned = rule or (candidates[0] if candidates else None)
            label = "门锁" if model in AE["doors"] and item["code"] in DOOR_LOCKS else (
                assigned["group"] if assigned else "")
            if label and label in disabled and key != disabled[label]:
                continue
            qty = rule["qty"] if rule else dict(type="fixed", value=1)
            if model == "AE-101" and item["code"] == fix.RING and not rule and not item["standard"]["revision"]:
                qty = dict(type="fixed", value=2)
            if key in selected and (panels := fix.ae_crossbars.panel_count(item, spec)):
                qty = dict(type="fixed", value=panels)
            required = sum(n for _,n in paired) if auto else quantity(qty, spec, amounts) * (parent_count or 1)
            count = item.get("assemblyCount", overrides.get(key, required))
            metre = item["measure"] == "metre"
            if not 0 < count <= 10000 or not metre and (int(count) != count or qty["type"] == "length"):
                warnings.append(name + " 的用量或计量单位不匹配。")
                continue
            amounts[key] = count
            if assigned and assigned["group"]:
                groups[assigned["group"]].append(assigned["exclusive"])
            if item.get("code") and item["code"] in GROUPS:
                variants[item["code"]].append(name)
            result = dict(id=key, name=name, kind=item["kind"], code=item["code"], specification=item["specification"],
                          unit=item["unit"], perUnit=count, rule=rule, manual=not hits,
                          version=item["standard"]["revision"])
            if bom:
                result.update(group=label, exclusive=label == "门锁" or bool(assigned and assigned["exclusive"]),
                              lockFollower=bool(parent_count))
            if paired:
                result["companions"] = [dict(id=k, count=n) for k,n in paired]
                if auto and key not in selected:
                    result.update(manual=False)
            if follow_leaf:
                result.update(innerFollower=True, manual=False)
            if show_price:
                price = item["price"]
                result.update(price=price, subtotal=None if price is None else
                              str((Decimal(price) * Decimal(str(count))).quantize(Decimal(".0001"), ROUND_HALF_UP)))
            rows[key] = result
    mount_profiles.conflicts(related, items, amounts, warnings)
    if any(i in amounts for i in leaves):
        for code in inner.POSTS:
            if sum(items[i]["code"] == code for i in amounts) != 1:
                warnings.append("请核对内门立柱 "+code.split("800.")[-1]+" 的选配和适用范围。")
    for label, flags in groups.items():
        if len(flags) > 1 and any(flags):
            warnings.append("「" + label + "」只能带入一款，请检查替换组。")
    for names in variants.values():
        if len(names) > 1:
            warnings.append(names[0] + " 有多条同编码价档，需确认材质。")
    # Never silently omit a legacy AE component when its price record is absent or
    # its material has no variant. Saved optional rules may intentionally disable it.
    if model in AE["doors"]:
        for part in policy_rows():
            expected = applies_at(part, spec["height"])
            if part["code"] in sources:
                expected = bool(sources[part["code"]].intersection(rows))
            if door not in part or not expected or GROUPS.get(part["code"]) in disabled:
                continue
            same = [i for i, item in items.items() if item["code"] == part["code"] and available(item, model, info)]
            if any(i in removed or items[i].get("liftingTrial") for i in same):
                continue
            if (not any(i in rows for i in same) and not any(items[i]["standard"]["revision"] for i in same)):
                warnings.append(part["name"] + " 缺少匹配的柜型或材质档案。")
    result = dict(items=list(rows.values()), warnings=warnings)
    if show_price:
        missing = sum(row["price"] is None for row in rows.values())
        total = sum((Decimal(row["subtotal"]) for row in rows.values() if row["subtotal"] is not None), Decimal(0))
        result.update(missing=missing, known=None if warnings else str(total),
                      total=None if missing or warnings else str(total))
    return result
