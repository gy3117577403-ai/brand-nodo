"""Read-only validation and trial expansion of a price-library configuration tree."""
from collections import defaultdict
from operator import eq, ge, gt, le, lt, ne

from material_standards import DOOR_LOCKS, LOCK_POLICY
from workspace_common import need, string

DIMENSIONS = ("width", "height", "depth", "thickness", "doorHeight", "doorWidth", "doors")
LABELS = dict(width="柜宽", height="柜高", depth="柜深", thickness="料厚",
              doorHeight="门板高度", doorWidth="门板宽度", doors="门数")
CHOICES = dict(material=("steel", "stainless", "galvanized"), door=("single", "double"),
               hinge=("left", "right", "both"))
COMPARE = {"=": eq, "!=": ne, ">=": ge, ">": gt, "<": lt, "<=": le}
MODES = dict(standard="标配", linked="随上级联动", optional="选配", conditional="规则搭配", group="分组")


def _number(value, low=.0001, high=100000):
    return type(value) in (int, float) and low <= value <= high


def _axis(test):
    field = test["field"]
    if field == "has":
        return "has:" + test["value"]
    return "hinge" if field in ("door", "doors") else field


def _matches(test, value):
    if test["field"] == "has":
        return value == (test["op"] == "=")
    if test["field"] == "door":
        value = "double" if value == "both" else "single"
    elif test["field"] == "doors":
        value = 2 if value == "both" else 1
    return COMPARE[test["op"]](value, test["value"])


def _points(axis, tests):
    """One representative per open interval plus every exact boundary."""
    if axis in CHOICES:
        return CHOICES[axis]
    if axis == "parentCode":
        return {"", *(t["value"] for t in tests)}
    if axis.startswith("has:"):
        return (False, True)
    cuts = sorted({0, 100000, *(t["value"] for t in tests)})
    return [x for a, b in zip(cuts, cuts[1:]) for x in ((a + b) / 2, b)]


def _audit(branches, report, *, check_gaps=True):
    """A clause is a bit. Intersect reachable sets of clauses across independent dimensions.

    Door type, count and handing share one axis. Repeated OR clauses of the same rule
    count as one match. No Cartesian enumeration of all cabinet dimensions is needed.
    """
    masks, columns = defaultdict(int), defaultdict(dict)
    count = 0
    for owner, groups in branches:
        for clause in groups:
            bit = 1 << count
            count += 1
            masks[owner] |= bit
            for test in clause:
                columns[_axis(test)].setdefault(bit, []).append(test)
    states = {(1 << count) - 1: ""}
    for axis, conditions in columns.items():
        variants = {}
        for point in _points(axis, [t for terms in conditions.values() for t in terms]):
            denied = sum(bit for bit, tests in conditions.items() if not all(_matches(t, point) for t in tests))
            allowed = ((1 << count) - 1) ^ denied
            marker = f"{LABELS[axis]} {point:g}" if axis in LABELS else ""
            variants.setdefault(allowed, marker)
        # A common filter (e.g. stainless only) scopes the whole rule set.
        if len(variants) == 2 and 0 in variants:
            del variants[0]
        if len(states) * len(variants) > 32768:
            report("条件组合过多，请拆分规则")
            return
        states = {a & b: "、".join(filter(None, (x, y)))
                  for a, x in states.items() for b, y in variants.items()}
    reached = set()
    overlap = False
    for mask, point in states.items():
        hits = [owner for owner, bits in masks.items() if mask & bits]
        reached.update(hits)
        if len(hits) > 1 and not overlap:
            report("规则重叠" + ("，" + point if point else ""))
            overlap = True
    if check_gaps:
        if len(reached) != len(masks):
            report("条件矛盾，存在无法命中的规则")
        if len(masks) > 1 and 0 in states:
            report("规则遗漏" + ("，" + states[0] if states[0] else ""))


def _conditions(groups, references):
    need(isinstance(groups, list) and len(groups) <= 10, "每条规则最多 10 组条件。")
    for clause in groups:
        need(isinstance(clause, list) and len(clause) <= 12, "每组最多 12 个条件。")
        for test in clause:
            need(isinstance(test, dict), "请核对规则条件。")
            field = string(test.get("field"), 32)
            op, value = test.get("op"), test.get("value")
            if field in DIMENSIONS:
                if op not in ("<", "<=", "=", ">=", ">") or not _number(value, 0):
                    return False
            elif field == "parentCode":
                if op not in ("=", "!=") or not string(value, 120):
                    return False
            elif field == "has":
                if op not in ("=", "!=") or not isinstance(value, str) or not value:
                    return False
                references.add(value)
            elif field not in CHOICES or op not in ("=", "!=") or value not in CHOICES[field]:
                return False
            if field != test.get("field"):
                return False
    return bool(groups and all(groups))


def parameters(spec):
    need(isinstance(spec, dict), "请检查试算参数。")
    door = spec.get("door", "double" if spec.get("doors") == 2 else "single")
    doors = 2 if door == "double" else 1
    hand = spec.get("hinge", "both" if doors == 2 else "left")
    material = spec.get("material", "steel")
    need(door in CHOICES["door"] and hand in CHOICES["hinge"] and material in CHOICES["material"]
         and (hand == "both") == (doors == 2) and spec.get("doors", doors) == doors, "请核对门型、门数、开向和材质。")
    context = dict(hinge=hand, material=material)
    for field in DIMENSIONS:
        if field in spec:
            need(_number(spec[field]), "请核对试算参数中的" + LABELS[field] + "。")
            context[field] = spec[field]
    if "height" in context and context["height"] > LOCK_POLICY["doorDeduction"]:
        context.setdefault("doorHeight", context["height"] - LOCK_POLICY["doorDeduction"])
    selected, measures = spec.get("selected", []), spec.get("measurements", {})
    need(isinstance(selected, list) and all(isinstance(k, str) for k in selected) and isinstance(measures, dict)
         and all(_number(v) for v in measures.values()), "请检查试选物料和技术取量。")
    return context, doors, set(selected), measures


def _slot(item):
    # Identical stock on separate doors is legitimate, two locks at one location are not.
    return "门锁" if item.get("code") in DOOR_LOCKS else item["id"]


def evaluate(nodes, spec, items, *, runtime=None):
    """Validate even unselected branches. Draft errors are returned, not written to a quote."""
    need(isinstance(nodes, list) and len(nodes) <= 200, "每棵配置树最多 200 个节点。")
    context, doors, selected, measures = parameters(spec)
    # Only the application's BOM adapter can supply physical selections or overrides.
    # The editor continues to address nodes, including alternatives with the same SKU.
    live = runtime is not None
    runtime = runtime or {}
    chosen = runtime.get("selected", set())
    candidates, owners = {}, {}
    errors, warnings = [], []
    tree, dependencies, options = {}, {}, {}
    slots = defaultdict(list)
    budget = 2400
    for node in nodes:
        need(isinstance(node, dict), "请核对配置节点。")
        key = string(node.get("id"), 120)
        need(key and key == node["id"] and key not in tree, "节点编号为空或重复。")
        tree[key] = node
        parent = string(node.get("parent"), 120)
        mode = string(node.get("mode"), 20)
        need(mode in MODES and mode == node["mode"] and parent == node.get("parent", "")
             and all(type(node.get(k, False)) is bool for k in ("enabled", "replaceable")), "配置类型或节点属性无效。")
        name = string(node.get("name"), 120)
        if not name:
            errors.append("请填写配置名称")
        prefix = (name or "未命名") + "："
        refs = dependencies[key] = {parent} if parent else set()
        rules = node.get("rules", [])
        need(isinstance(rules, list) and len(rules) <= 50, "单个节点最多 50 条规则。")
        options[key] = []
        if mode == "linked" and not parent:
            errors.append(prefix + "自动联动需指定上级")
        if (mode == "conditional" and not rules) or (rules and mode not in ("conditional", "optional")):
            errors.append(prefix + "请核对配置方式与搭配规则")
            continue
        if mode == "group":
            continue
        branches = []
        for i, rule in enumerate(rules or [{}]):
            need(isinstance(rule, dict), "请核对搭配规则。")
            groups = rule.get("groups", [])
            if rules and not _conditions(groups, refs):
                errors.append(prefix + f"请补全第 {i + 1} 条规则的条件")
                continue
            groups = groups or [[]]
            budget -= sum(len(clause) for clause in groups)
            need(budget >= 0, "条件总数超出限制，请拆分配置。")
            item_id = string(rule.get("itemId") or node.get("itemId"), 120)
            item = items.get(item_id)
            qty = rule.get("qty") or node.get("qty") or {}
            need(isinstance(qty, dict), "数量设置无效。")
            source, value = qty.get("type"), qty.get("value")
            if not item:
                errors.append(prefix + "请绑定当前可用物料")
                continue
            if source not in ("fixed", "door", "follow", "length", "model") or not _number(value, .001, 10000):
                errors.append(prefix + "请核对数量和用量方式")
                continue
            if source == "follow" and not parent:
                errors.append(prefix + "跟随数量需指定上级")
                continue
            if source == "length" and item.get("measure") == "piece":
                errors.append(prefix + "按长度需选择按米计价的物料")
                continue
            if item.get("measure") == "piece" and value != int(value):
                errors.append(prefix + "计件用量应为整数")
                continue
            options[key].append((groups, item_id, source, value, i))
            branches.append((i, groups))
            if node.get("enabled", True):
                slots[parent, _slot(item)].append((key, groups))
        if rules and branches:
            _audit(branches, lambda message: errors.append(prefix + message))

    for entries in slots.values():
        if len({key for key, _ in entries}) > 1:
            names = "、".join(dict.fromkeys(tree[key].get("name") or "未命名" for key, _ in entries))
            _audit(entries, lambda message: errors.append(names + "：同一位置物料重复或互斥，" + message), check_gaps=False)

    pending, active, rows, occupied = dict(dependencies), {}, {}, set()
    while pending:
        ready = [key for key, refs in pending.items() if not refs.intersection(pending)]
        if not ready:
            errors.append("存在循环关联，请检查上下级和已选条件")
            break
        for key in ready:
            node = tree[key]
            refs = pending.pop(key)
            name, parent, mode = node.get("name") or "未命名", node.get("parent", ""), node["mode"]
            if refs - tree.keys():
                errors.append(name + "：上级或关联配置不存在")
                continue
            parent_codes = {items[choice[1]]["code"] for choice in options.get(parent, [])}
            if any(t["field"] == "parentCode" and t["value"] not in parent_codes
                   for groups, *_ in options[key] for group in groups for t in group):
                errors.append(name + "：请重新匹配上级物料")
                continue
            if not node.get("enabled", True) or (parent and parent not in active):
                continue
            if mode == "group":
                active[key] = 1
                continue
            if mode == "optional" and not live and key not in selected:
                continue
            def matches(test):
                axis = _axis(test)
                if axis.startswith("has:"):
                    return _matches(test, test["value"] in active)
                if axis == "parentCode":
                    return parent in rows and _matches(test, items[rows[parent]["itemId"]]["code"])
                if axis not in context:
                    errors.append(name + "：请填写试算" + LABELS[axis])
                    return False
                return _matches(test, context[axis])

            hits = []
            for groups, item_id, source, value, i in options[key]:
                if any(all(matches(test) for test in clause) for clause in groups):
                    hits.append((item_id, source, value, i))
            if len(hits) != 1:
                continue
            item_id, source, value, i = hits[0]
            item = items[item_id]
            if live:
                label = "门锁" if item["code"] in DOOR_LOCKS else ""
                if label and label in runtime["disabled"]:
                    change = runtime["disabled"][label]
                    if not node.get("replaceable"):
                        errors.append(name + "：当前标准配置不允许更换")
                        continue
                    if not change:
                        continue
                    if change not in items or items[change]["code"] not in DOOR_LOCKS:
                        errors.append(name + "：换锁物料不适用")
                        continue
                    item_id, item = change, items[change]
                    source, value = "fixed", runtime["quantities"].get(change, 1)
                elif item_id in runtime["removed"]:
                    continue
                if source in ("model", "length") and key not in measures:
                    measured = runtime["measured"].get(item_id)
                    if measured is not None:
                        measures[key] = measured
            factor = (doors if source == "door" else active.get(parent) if source == "follow"
                      else measures.get(key) if source in ("model", "length") else 1)
            quantity = None if factor is None else round(value * factor, 6)
            if live and mode == "optional":
                if item_id in candidates:
                    errors.append(name + "：多处选配指向同一物料，请核对安装位置")
                    continue
                candidates[item_id] = quantity
                owners[item_id] = key
                if item_id not in chosen:
                    continue
            if live and item_id in runtime["quantities"] and quantity is not None:
                requested = runtime["quantities"][item_id]
                if requested != quantity:
                    errors.append(name + "：数量与标准配置不一致，请重新核对")
            slot = (parent, _slot(item))
            if slot in occupied:
                continue  # Conflicts already reported above; never show duplicate quantities.
            occupied.add(slot)
            reason = MODES[mode]
            if node.get("rules"):
                reason += f" · 第 {i + 1} 条"
            if quantity is None:
                warnings.append(name + "：待技术取量")
                reason += " · 待技术取量"
            elif not _number(quantity, .000001, 100000000) or item.get("measure") == "piece" and int(quantity) != quantity:
                errors.append(name + "：试算用量无效")
                continue
            if item.get("kind") != "inner" and not item.get("priced"):
                warnings.append(name + "：待补价")
            active[key] = quantity
            row = dict(id=key, itemId=item_id, name=item["name"], quantity=quantity, unit=item["unit"], reason=reason)
            if node.get("rules"):
                row["ruleIndex"] = i
            rows[key] = row
    result = dict(errors=list(dict.fromkeys(errors)), warnings=list(dict.fromkeys(warnings)),
                  rows=[rows[key] for key in tree if key in rows])
    if live:
        result.update(options=candidates, owners=owners)
    return result
