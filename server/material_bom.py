"""Personal, append-only material configurations. No writes to catalog, CAD or quotes."""
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
import hashlib
import json
import re

import ae_linkage
import ae_crossbars
import ae_panels
import ae_fastening
import ae_fixings
import ae_hinges
import ae_lockcuts
import ae_rails
import material_catalog
import material_standards as standards
import mount_editions
from workspace_common import encoded, need, string, uid

SCHEMA = """
CREATE TABLE IF NOT EXISTS material_bom_versions (
 company TEXT NOT NULL, owner TEXT NOT NULL, document TEXT NOT NULL, revision INTEGER NOT NULL,
 title TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL, snapshot TEXT NOT NULL,
 PRIMARY KEY(company,owner,document,revision)
);
"""

LABELS = {"add": "增配", "replace": "更换", "quantity": "改量", "remove": "移除",
          "group": "整组取消", "assembly": "总成组成", "restore": "恢复此项", "reset": "恢复标配", "linkage": "联动尺寸"}
PRIVATE = {"price", "priceVersion", "basis", "subtotal", "total", "known", "fee", "missing", "difference",
           "oldCost", "newCost", "cost", "unitCost", "standardCost", "reference"}


def visible(value, prices):
    if prices:
        return value
    if isinstance(value, dict):
        return {k: visible(v, False) for k, v in value.items() if k not in PRIVATE}
    if isinstance(value, list):
        return [visible(v, False) for v in value]
    return value


def amount(n):
    return str(n.quantize(Decimal(".0001"), ROUND_HALF_UP))


def decimal(value):
    return Decimal(str(value))


def count(value, item):
    need(type(value) in (int, float) and 0 < value <= 10000 and round(value, 3) == value,
         "用量应大于零且不超过一万，最多三位小数。")
    need(item["measure"] == "metre" or value == int(value), "计件物料的用量必须为整数。")
    return value


def identity(item):
    # The drawing import uses the drawing number as both SKU and model code.
    # A bare matching SKU on a legacy record does not establish a drawing link.
    drawing = item.get("drawingNumber") or item.get("drawingNo") or ""
    note = item.get("modelNote", "")
    if not drawing and note.startswith("图纸预览 · ") and item.get("modelCode") == item["code"] and item.get("asset"):
        drawing = item["code"]
    material = item.get("material", "")
    if not material:
        labels = re.split(r" · |。", item["specification"] + " · " + note)
        material = next((v for v in labels if v in {"不锈钢", "普钢", "碳钢", "冷轧板", "镀锌板", "钢制", "铝合金"}), "")
    return dict(id=item["id"], name=item["name"], kind=item["kind"], unit=item["unit"],
                code=item["code"], specification=item["specification"], measure=item["measure"],
                drawing=drawing, material=material, modelAsset=item.get("asset"),
                modelCode=item.get("modelCode", ""), modelStatus=item.get("modelStatus"),
                modelVersion=item.get("version"), priceVersion=item["revision"], basis=item["basis"],
                ruleVersion=item["standard"]["revision"], price=item["price"])


def changes(before, after):
    def index(rows):
        return {r["path"]: r for r in rows}
    old, new = index(before["rows"]), index(after["rows"])
    result = []
    for path in dict.fromkeys([*old, *new]):
        a, b = old.get(path, {}), new.get(path, {})
        keys = ("perUnit", "quantity", "price", "total", "mode", "charged", "kind", "specification", "unit")
        if all(a.get(k) == b.get(k) for k in keys):
            continue
        target = b or a
        result.append(dict(path=path, name=target["name"], code=target["code"], unit=target["unit"],
                           specification=target["specification"], before=a.get("perUnit", 0),
                           after=b.get("perUnit", 0), oldCount=a.get("quantity", 0), newCount=b.get("quantity", 0),
                           oldCost=a.get("total") if a else "0", newCost=b.get("total") if b else "0"))
    return result


def delta(before, after):
    if before is not None and after is not None:
        return amount(decimal(after) - decimal(before))


def compatible(item, spec, info, *, configured=False):
    if not item or not standards.available(item, spec["model"], info):
        return False
    if configured:
        # The active tree already filters item variants for this cabinet.
        return True
    rules = standards.rules_for(item, spec["model"], info)
    return not rules or any(not r["variant"] or r["variant"] == spec["material"] for r in rules)


def assembly(data, parent, items, spec, info, prices):
    parts = data.get("parts")
    need(isinstance(parts, list) and 1 <= len(parts) <= 80, "请添加 1–80 种子件。")
    mode = data.get("mode")
    need(mode in ("self", "children"), "请选择总成或子件核价。")
    fee = string(data.get("fee"), 15) or "0"
    need(re.fullmatch(r"(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?", fee), "加工费应为非负数，最多四位小数。")
    need(decimal(fee) == 0 or (prices and mode == "children"), "当前核价方式或岗位不能填写加工费。")
    children, seen = [], {parent}
    for p in parts:
        need(isinstance(p, dict), "子件资料无效。")
        key = string(p.get("id"), 120)
        need(key not in seen, "同一总成不能包含自身或重复子件。")
        need(compatible(items.get(key), spec, info), "该子件不适用当前柜型或材质。")
        seen.add(key)
        children.append(dict(id=key, qty=count(p.get("qty"), items[key]), unit=items[key]["unit"]))
    return dict(parts=children, fee=fee, mode=mode)


def check_tree(definitions):
    depths = {}

    def depth(key, path):
        need(key not in path and len(path) < 8, "总成不能循环引用，层级最多八层。")
        if key not in depths:
            kids = definitions.get(key, {}).get("parts", [])
            depths[key] = 1 + max((depth(c["id"], path | {key}) for c in kids), default=0)
        return depths[key]

    for parent in definitions:
        need(depth(parent, set()) <= 8, "总成层级最多八层。")


def apply(edits, cmd, current, spec, info, items, prices):
    action = string(cmd.get("type"), 24)
    need(action in LABELS and action == cmd.get("type"), "请选择有效的调整操作。")
    if action == "reset":
        edits.clear()
        return ""
    if action == "linkage":
        model = spec["model"]
        label = model + " 装配联动尺寸"
        edits[ae_linkage.slot(model)] = dict(id=model, type=action, label=label,
                                             settings=ae_linkage.settings(cmd.get("settings")))
        return label
    key = string(cmd.get("id"), 170)
    if action == "restore":
        need(key in edits, "该调整已恢复。", 409)
        return edits.pop(key)["label"]
    need(key in items, "该物料已停用或仅供参考。")
    row = next((r for r in current["rows"] if r["id"] == key and
                (action == "assembly" or r["depth"] == 0)), None)
    need(row is not None or action == "add", "物料已不在当前清单，请重新核对。", 409)
    item = items[key]
    if (action == "add" and not row and spec["model"] in standards.AE["doors"]
            and item["code"] in standards.DOOR_LOCKS):
        fitted = [r for r in current["rows"] if not r["depth"] and r["code"] in standards.DOOR_LOCKS]
        need(len(fitted) <= 1, "请先核对清单中的门锁配置。")
        if fitted:
            return apply(edits, dict(cmd, type="replace", id=fitted[0]["id"], target=key,
                                     qty=1 if cmd.get("qty") is None else cmd["qty"]), current, spec, info, items, prices)
    # An engineering picker may send all three rows after the leaf has already brought in the posts.
    if action == "add" and row and row.get("innerFollower"):
        if cmd.get("qty") is None or count(cmd["qty"], item) == row["perUnit"]:
            return item["name"]
        action = "quantity"
    label = item["name"]
    if action == "assembly":
        need(item["measure"] != "metre", "按长度计量的物料不能作总成。")
        edits["sub:" + key] = dict(type=action, id=key, label=label,
                                   **assembly(cmd, key, items, spec, info, prices))
        check_tree({e["id"]: e for e in edits.values() if e["type"] == "assembly"})
        return label
    slot = row.get("edit") if row else None
    old = edits.pop(slot) if slot else {}
    origin = old.get("id", key)
    change = dict(type=action, id=origin, label=items.get(origin, item)["name"])
    if action == "group":
        group = old.get("group") or row.get("group")
        need(group, "此物料没有可取消的配置组。")
        for k, edit in list(edits.items()):
            if edit.get("group") == group or any(r.get("edit") == k and r.get("group") == group
                                                for r in current["rows"]):
                del edits[k]
        change.update(group=group, label=group)
        slot = "group:" + group
    elif action == "remove":
        if old.get("type") == "add" and not row["standard"]:
            return label
        slot = None
        if old.get("type") == "add":
            change.update(id=key, label=label)
        if old.get("type") == "replace":
            # After resizing, the replacement may itself now be the standard item.
            if row["defaultItem"]:
                change.update(id=key, label=label)
            else:
                change.update(alsoRemove=key, label=label)
    elif action in ("add", "replace", "quantity"):
        target = string(cmd.get("target"), 120) if action == "replace" else key
        configuration = current.get("configuration")
        need(compatible(items.get(target), spec, info, configured=configuration is not None),
             "所选物料不适用当前柜型或材质。")
        if action != "quantity":
            need(not any(r["id"] == target and r["depth"] == 0 for r in current["rows"]),
                 "该物料已在清单中，请直接修改用量。")
            need(not any(e.get("target") == target for e in edits.values()), "该物料已有调整，请先恢复。")
        to = items[target]
        if action in ("add", "replace") and "aePick" in to:
            need(not standards.unapproved_lock(to), standards.LOCK_SELECTION_ERROR, 409)
            need(to["aePick"], "此物料未匹配当前柜型或应由主件联动，请在装配规则库核对。")
        if action == "replace":
            need(target != origin, "改回原件请使用恢复操作。")
            label += " → " + to["name"]
            if old.get("type") == "add":
                change.update(type="add", id=target, label=to["name"])
                slot = None
            elif old.get("group") or (row["group"] and row["exclusive"]):
                change["group"] = old.get("group") or row["group"]
                slot = "group:" + change["group"]
        elif action == "quantity" and old:
            change = dict(old)
        if change["type"] in ("add", "replace"):
            change.update(target=target, targetName=to["name"])
            if change["type"] == "replace":
                change["label"] = items.get(origin, item)["name"] + " → " + to["name"]
        if action != "add" or cmd.get("qty") is not None:
            change.update(qty=count(cmd.get("qty"), to), unit=to["unit"])
        elif not configuration and (panels := ae_crossbars.panel_count(to, spec)):
            change.update(qty=panels, unit=to["unit"])
    slot = slot or "part:" + change["id"]
    need(slot not in edits, "该物料或配置组已有调整，请先恢复。", 409)
    edits[slot] = change
    return label


def exceptions(edits, spec, items, info, warnings, *, configured=False):
    selected, quantities, disabled, removed, linked, definitions = [], {}, {}, set(), {}, {}
    for slot, e in edits.items():
        key, action = e["id"], e["type"]
        if action == "linkage":
            continue
        if action == "assembly":
            definitions[key] = e
            continue
        if action in ("remove", "replace"):
            removed.add(key)
            if e.get("alsoRemove"):
                removed.add(e["alsoRemove"])
        if e.get("group"):
            disabled[e["group"]] = e.get("target")
        target = e.get("target", key)
        if action in ("add", "replace", "quantity"):
            if not compatible(items.get(target), spec, info, configured=configured) or e.get("unit", items[target]["unit"]) != items[target]["unit"]:
                warnings.append(e["label"] + " 不适用当前柜型、材质或单位，请恢复该调整或改回原参数。")
                continue
            if action != "quantity" or e.get("fixedLock"):
                selected.append(target)
            if "qty" in e:
                quantities[target] = e["qty"]
            linked[target] = slot
    return selected, dict(quantities=quantities, disabled=disabled, removed=removed), linked, definitions


def calculate(info, items, spec, units, edits, base=None, *, rail_light=None, configuration=None, mounted=None):
    warnings = []
    selected, exceptions_, links, assemblies = exceptions(edits, spec, items, info, warnings,
                                                         configured=configuration is not None)
    if mounted:
        for key, quantity in mounted.items():
            if key not in selected:
                selected.append(key)
                exceptions_["quantities"][key] = quantity
    exceptions_["assemblies"] = assemblies
    view = standards.resolve(info, items, dict(spec, selected=selected), True,
                             changes=exceptions_, configuration=configuration)
    warnings.extend(view["warnings"])
    roots = {r["id"]: r for r in view["items"]}
    baseline = set(roots) if base is None else {r["id"] for r in base["rows"] if not r["depth"]}
    if rail_light:
        from ae_rails import supplement
        supplement(items, roots, spec, rail_light)
    rows, used, missing = [], set(), set()
    no_lock = exceptions_["disabled"].get("门锁", False) is None and spec["model"] in standards.AE["doors"]

    def visit(key, path, per, factor, source, standard, charged):
        need(len(rows) < 1500 and per <= 10000000, "用量或子件数量超出清单范围，请检查总成展开。")
        item = items[key]
        need((item["measure"] == "metre" or per == int(per)) and per == per.quantize(Decimal(".001")),
             "子件实际数量超出计量精度。")
        top = roots.get(key, {}) if not path else {}
        definition = assemblies.get(key, {})
        mode = definition.get("mode", "leaf")
        if definition:
            used.add(key)
        row = dict(identity(item), path="/".join([*path, key]), depth=len(path), standard=standard,
                   source=source, defaultItem=not path and key in baseline, mode=mode, perUnit=float(per), quantity=float(per * units), factor=factor,
                   group=top.get("group", ""), exclusive=top.get("exclusive", False),
                   edit=links.get(key) if not path else None, charged=charged,
                   rule=top.get("rule"), lockFollower=top.get("lockFollower", False))
        if configuration is not None and not path:
            row["ruleVersion"] = configuration["revision"]
            if item.get("assemblyRole"):
                row["assemblyRole"] = item["assemblyRole"]
        if top.get("railLinked"):
            row["railLinked"] = top["railLinked"]
        if top.get("companions"):
            row["companions"] = top["companions"]
        if top.get("innerFollower"):
            row["innerFollower"] = True
        if row["rule"]:
            sources = dict.fromkeys(standards.dependencies([row["rule"]]))
            row["dependencies"] = [dict(id=i, name=items[i]["name"]) for i in sources if i in items]
        rows.append(row)
        summed = mode == "children"
        fee = decimal(definition.get("fee", "0"))
        cost = fee * per if summed else decimal(item["price"] or 0) * per
        complete = summed or item["price"] is not None
        if not complete and charged:
            missing.add(key)
        for child in definition.get("parts", []):
            k = child["id"]
            scope = mount_editions.scope_of(spec)
            recipe = item.get("_profiles",{}).get(scope,{})
            rel = next((p for p in recipe.get("links",[]) if p["id"]==k),None)
            if rel:
                qty=rel["qty"]
                if rel["mode"]=="fastener":
                    qty *= sum(h["nx"]*h["ny"] for h in recipe["holes"])
                if rel["mode"]=="exclude":
                    warnings.append(item["name"]+" 的清单子件与装配规则互斥。")
                elif rel["mode"]!="optional":
                    expected=qty if rel["mode"]=="required" else per*qty
                    if per*decimal(child["qty"])!=expected:
                        warnings.append(item["name"]+" 的子件数量与配套规则不一致，已保留清单用量。")
            if not compatible(items.get(k), spec, info) or child["unit"] != items[k]["unit"]:
                warnings.append(item["name"] + " 有失效子件，请核对总成组成。")
                continue
            disabled = exceptions_["disabled"]
            rod = items[k]["code"] in standards.AE_RODS and not items[k]["standard"]["revision"]
            if (no_lock and rod) or any(r["group"] in disabled and disabled[r["group"]] != k
                                        for r in standards.rules_for(items[k], spec["model"], info)):
                warnings.append(items[k]["name"] + " 属于已取消或已替换的配置组，请核对总成组成。")
                continue
            if k in roots:
                warnings.append(items[k]["name"] + " 同时列在柜体和总成下，请移除重复项。")
                if configuration is not None:
                    continue
            child_cost, child_ok = visit(k, path + [key], per * decimal(child["qty"]), child["qty"],
                                         "子件", standard, charged and summed)
            if summed:
                cost += child_cost
                complete = complete and child_ok
        unit_cost = amount(cost / per) if summed else item["price"]
        cost = decimal(amount(cost))
        row.update(fee=amount(fee), unitCost=unit_cost if complete else None,
                   subtotal=amount(cost) if charged and complete else None,
                   total=amount(cost * units) if charged and complete else None)
        return cost, complete

    known = Decimal(0)
    for key, root in roots.items():
        if no_lock and items[key]["code"] in standards.AE_RODS and not items[key]["standard"]["revision"]:
            warnings.append(items[key]["name"] + " 与本柜不配门锁冲突，请恢复该调整。")
        edit = edits.get(links.get(key), {})
        standard = key in baseline or edit.get("type") == "replace"
        source = {"replace": "替换", "add": "选配", "quantity": "改量"}.get(edit.get("type"))
        if not source:
            source = "关联" if root.get("lockFollower") or root.get("innerFollower") or root.get("companions") or not standard else (
                "条件标配" if (root["rule"] or {}).get("mode") == "conditional" else "标配")
        cost, _ = visit(key, [], decimal(root["perUnit"]), 1, source, standard, True)
        known += decimal(amount(cost * units))
    for key in sorted(links.keys() - roots.keys()):
        if key in selected:
            warnings.append(items[key]["name"] + " 未能带入，请检查组限制或关联条件。")
    dormant = [links[k] for k in links.keys() - roots.keys() if k not in selected]
    dormant.extend("sub:" + key for key in assemblies.keys() - used)
    dormant.extend(k for k, e in edits.items() if e["type"] == "linkage" and e["id"] != spec["model"])
    reference = any(r["charged"] and r["mode"] != "children" and r["price"] and "参考" in r["basis"] for r in rows)
    metadata = {}
    if configuration is not None:
        # A door seal is a measured process, not a free-standing CAD part. Keep the
        # full precision of its path and charge it once, separately from physical rows.
        details = dict(view["configuration"])
        processes = []
        for process in details.get("processes", ()):
            per_unit = process.get("perUnit")
            total = float(decimal(per_unit)*units) if per_unit is not None else None
            process = dict(process, quantity=total, total=total)
            if total is None or decimal(process.get("price") or 0) <= 0:
                missing.add(("process", process["id"]))
            else:
                # The sales and engineering ledgers round a path per cabinet, then apply units.
                per_cabinet = (decimal(per_unit) * decimal(process["price"])).quantize(Decimal(".01"), ROUND_HALF_UP)
                known += per_cabinet * units
            processes.append(process)
        metadata["configuration"] = dict(details, processes=processes)
    total = None if missing or warnings else amount(known)
    return dict(**metadata, rows=rows, warnings=list(dict.fromkeys(warnings)), dormant=sorted(dormant), reference=reference,
                missing=len(missing), known=None if warnings else amount(known), total=total,
                cost=None if total is None else amount(known / units))


def read(db, company, owner, query, prices):
    key = query.get("id", [""])[0]
    if not key:
        return [dict(r) for r in db.execute(
            "SELECT document,revision,title,actor,created FROM material_bom_versions "
            "WHERE company=? AND owner=? ORDER BY created DESC, revision DESC", (company, owner))]
    revision = query.get("revision", [""])[0]
    need(revision.isdecimal() and len(revision) <= 9, "请指定清单版本。")
    row = db.execute("SELECT snapshot FROM material_bom_versions WHERE company=? AND owner=? AND document=? "
                     "AND revision=?", (company, owner, uid(key), int(revision))).fetchone()
    need(row, "找不到该版本。", 404)
    return visible(json.loads(row[0]), prices)


def configure(db, company, owner, actor, data, prices, now, save=False):
    """Rebuild and price every action from server records. Only a reviewed snapshot may be appended."""
    key = uid(data.get("document"))
    revision = data.get("revision")
    previous = db.execute("SELECT revision,snapshot FROM material_bom_versions "
                          "WHERE company=? AND owner=? AND document=? ORDER BY revision DESC LIMIT 1",
                          (company, owner, key)).fetchone()
    need(type(revision) is int and revision == (previous["revision"] if previous else 0),
         "该清单已有更新，请在历史清单中打开最新版。", 409)
    prior = json.loads(previous["snapshot"]) if previous else None
    result = compose(db, company, actor, key, revision, data, prior, prices)
    if save:
        need(db.in_transaction and data.get("check") == result["check"],
             "清单、规则或价格有更新，请重新预览后保存。", 409)
        freeze(result, now)
        db.execute("INSERT INTO material_bom_versions VALUES (?,?,?,?,?,?,?,?)",
                   (company, owner, key, revision + 1, result["title"], actor, now, encoded(result)))
    return visible(result, prices)


def freeze(result, now):
    need(not result["warnings"], "请先处理清单中的冲突。")
    result.pop("check")
    result.update(created=now, revision=result["revision"] + 1)
    for event in result["events"]:
        event.update(created=now, actor=result["actor"])


def reset_panel_selection(edits,cmd,spec,items):
    # Editing the lock from the existing BOM picker takes precedence over a previous studio
    # selection. Keep the unrelated brace and ventilation settings on that same sheet.
    if spec["model"] not in standards.AE["doors"]:
        return
    key=ae_linkage.slot(spec["model"])
    link=edits.get(key)
    if not link or cmd.get("type") not in ("add","replace","quantity","remove","group","restore"):
        return
    settings=link["settings"]
    fixing=settings.get("fixing",{})
    core=fixing.get("structure",{})
    panel=core.get("panels")
    if not panel or panel["lock"]["kind"]=="stock":
        return
    old=edits.get(string(cmd.get("id"),170),{}) if cmd["type"]=="restore" else cmd
    if not any(items.get(string(old.get(k),170),{}).get("code") in standards.DOOR_LOCKS for k in ("id","target")):
        return
    new=dict(panel,lock=ae_panels.DEFAULT["lock"])
    new.pop("approved",None)
    edits[key]=dict(link,settings=dict(settings,fixing=dict(fixing,structure=dict(core,panels=new))))


def select_door_lock(edits, lock, base, spec, info, items, prices, *, configuration=None):
    """Replace the exclusive lock group in one edit. Recalculate its dependent rods normally."""
    def model(item):
        if item.get("code") in material_catalog.fittings.TRIAL_LOCKS:
            return item["code"]
        return ae_lockcuts.MODELS.get((item.get("code"),item.get("modelCode")))
    for key,edit in list(edits.items()):
        if edit["type"] in ("linkage","assembly"):
            continue
        if model(items.get(edit["id"],{})) or model(items.get(edit.get("target"),{})):
            edits.pop(key)
    kind=lock["kind"]
    if kind=="stock":
        return
    current=calculate(info,items,spec,1,edits,base,configuration=configuration) if edits else base
    fitted=[r for r in current["rows"] if not r["depth"] and model(r)]
    need(len(fitted)<=1,"清单有多种门锁，请先核对用量。")
    old=fitted[0]["id"] if fitted else ""
    if kind not in ae_panels.KNOWN.values():
        if old:
            apply(edits,dict(type="group" if fitted[0]["group"] else "remove",id=old),current,spec,info,items,prices)
        return
    targets=[k for k,item in items.items() if model(item)==kind and compatible(item,spec,info,configured=configuration is not None)
             and item["modelCode"].endswith("-STAINLESS")==(spec["material"]=="stainless")]
    need(len(targets)==1,"请先核对该材质的 "+kind+" 价档和模型。")
    key=targets[0]
    cmd=dict(type="quantity" if old==key else "replace" if old else "add",id=old or key,target=key,qty=lock["count"])
    apply(edits,cmd,current,spec,info,items,prices)
    # Explicit lock selection stays on the chosen model when height crosses the standard rule.
    if old==key:
        edit=edits["part:"+key]
        edit.update(fixedLock=True,group=fitted[0]["group"],target=key)


def resize_panels(edits, items, previous, spec):
    """Replay a height change without overriding custom counts or hand-placed rows."""
    if not previous or previous["model"] != spec["model"] or spec["model"] not in standards.AE["doors"]:
        return
    old = ae_crossbars.PANEL_COUNTS.get(previous["height"])
    if not old or previous["height"] == spec["height"]:
        return
    link = edits.get(ae_linkage.slot(spec["model"]), {}).get("settings", {})
    if link.get("fixing", {}).get("crossbars", {}).get(ae_crossbars.PANEL):
        return
    for slot, edit in edits.items():
        if edit.get("qty") == old and edit["type"] in ("add", "replace", "quantity"):
            item = items.get(edit.get("target", edit["id"]), {})
            if panels := ae_crossbars.panel_count(item, spec):
                edits[slot] = dict(edit, qty=panels)


def ordered_additions(commands, sheet):
    """A quote may submit a child before its owner. Keep interactive edit order intact."""
    parents = sheet.get("configuration", {}).get("parentItemIds")
    if not parents or len(commands) < 2 or not all(
            isinstance(c, dict) and c.get("type") == "add" and isinstance(c.get("id"), str)
            and "spec" not in c and "units" not in c for c in commands):
        return commands
    pending, ordered = list(commands), []
    while pending:
        ids = {c["id"] for c in pending}
        ready = [c for c in pending if parents.get(c["id"]) not in ids]
        need(ready, "选配件存在循环关联，请核对装配库。")
        ordered.extend(ready)
        pending = [c for c in pending if parents.get(c["id"]) in ids]
    return ordered


def compose(db, company, actor, key, revision, data, prior, prices, **options):
    """Build a new version without committing it. A quote supplies its own verified prior."""
    args = db, company, actor, key, revision, data, prior, prices
    sheet = _compose(*args, **options)
    if ae_rails.lamp_tongue_contact(sheet):
        # Start again from the original selections, never delete user-owned
        # rails or leave the cost, clips and children of a discarded support.
        return _compose(*args, lamp_strip=True, **options)
    return sheet


def _compose(db, company, actor, key, revision, data, prior, prices, *, project_parts=(), lock_rules=None, hinge_settings=None, fixing_settings=None, sheet_stock=None,
             sales_trial=False, mount_policy=None, mount_trial=None, trial_item=None, ensure_trial_parts=False,
             lifting_trial=False, lamp_strip=False, sales_assembly=False, assembly_book=None, sales_lock=None,
             configuration_revision=None, sales_inner=None):
    units = data.get("units")
    need(type(units) is int and 1 <= units <= 10000, "台数需为 1 至 10000 的整数。")
    info = material_catalog.catalog(db, company)
    items = standards.inventory(db, company)
    commands = data.get("steps", [])
    need(isinstance(commands, list) and len(commands) <= 100, "单次最多调整 100 次，请分版本保存。")
    # Preserve the original panel and bracket editions until explicitly reselected.
    # Explicit engineering choices already pin their own versions below.
    if prior and not project_parts:
        for row in prior["rows"]:
            if row["depth"] or row["code"] not in ae_crossbars.CODES or row.get("modelVersion") != 1:
                continue
            item = row["id"]
            if item in items and not any(isinstance(c, dict) and (
                    c.get("type") == "add" and c.get("id") == item or
                    c.get("type") == "replace" and c.get("target") == item) for c in commands):
                items[item] = material_catalog.fittings.at_version(items[item], 1)
    # Resolve a revision before applying edits, pricing and the final quantity/version guard.
    for part in project_parts:
        key = part["id"]
        if key in items and items[key].get("modelArchive"):
            items[key] = material_catalog.fittings.at_version(items[key], part.get("version"))
        if key in items and part.get("mountRevision") and items[key].get("version")==part.get("version"):
            items[key]["mountRevision"] = part["mountRevision"]
    spec = standards.parameters(info, data.get("spec"))
    wall = lift = windows = outfit_fastener = None
    book = None
    if (lifting_trial or sales_assembly) and spec["model"] in ("AE-101", "AE-202"):
        import ae_sales
        if sales_assembly:
            # A sales preview can trial multiple combinations against one server-side read transaction.
            book = ae_sales.catalogue(db, company) if assembly_book is None else assembly_book
        if lifting_trial or book:
            wall, lift, windows, outfit_fastener = ae_sales.prepare_hardware(db, company, items, spec)
        if book:
            ae_sales.selection(items, db, company, spec, book, lift)
    for part in project_parts:
        local = ae_fixings.ae_outfit.cabinet_install(part, spec["model"])
        if local:
            need(trial_item is None and mount_trial is None and items.get(part["id"], {}).get("code") == part["code"],
                 "请核对本柜试装物料及版本。", 409)
            trial_item = part["id"]
            if "roofRevision" in local:
                import mount_roof_standard
                correction = mount_roof_standard.project_edition(
                    db, company, trial_item, mount_editions.scope_of(spec), local["roofRevision"])
            else:
                correction = dict(number=0, local=True, moves=local["moves"], version=part["version"], count=1)
            mount_trial = (trial_item, correction)
    if trial_item is not None:
        ae_fixings.ae_outfit.prepare_trial(items, info, trial_item, spec["model"])
    if spec["model"] in standards.AE["doors"]:
        if mount_policy is None:
            mount_policy = prior.get("mountPolicy", {}) if prior else mount_editions.current(db, company)
        mount_editions.pin_models(db, company, items, spec, mount_policy, project_parts)
        import mount_profiles
        mount_profiles.install(db, company, items, mount_policy, mount_trial, spec)
    import standard_library
    # Use the same configuration snapshot for stock, edits and final cost. A replayed
    # edit may have a different cabinet specification. Never accept a revision or
    # trial authorisation from the client payload.
    trial_ids = {trial_item} if trial_item else set()
    if ensure_trial_parts:
        trial_ids.update(c.get("target") or c.get("id") for c in commands
                         if c.get("type") in ("add", "replace"))
    bindings = {}

    def binding(at):
        identity = tuple(sorted(at.items()))
        if identity not in bindings:
            actual = at
            if at["material"] == "steel" and ((sheet_stock or {}).get("body") or {}).get("category") == "galvanized":
                actual = dict(at, configurationMaterial="galvanized")
            active = standard_library.active(db, company, info, items, actual, revision=configuration_revision, book=book)
            if active is not None and trial_ids:
                active = dict(active, trialIds=trial_ids)
            bindings[identity] = active
        return bindings[identity]

    def build(at, count_, actions, baseline=None, **kwargs):
        return calculate(info, items, at, count_, actions, baseline, configuration=binding(at), **kwargs)

    title = string(data.get("title"), 80) or (spec["model"] + " 物料清单")
    edits = dict(prior["edits"]) if prior else {}
    events = []
    latest = last_units = None
    last_spec = prior["spec"] if prior else None
    if sales_lock is not None or commands and binding(spec) is not None and all(
            isinstance(c, dict) and c.get("type") == "add" and "spec" not in c for c in commands):
        # Select the exclusive group before any sales additions. The normal BOM
        # calculation then owns the lock count, dependent rods and geometry.
        base = build(spec, units, {})
        if sales_lock is not None:
            select_door_lock(edits, sales_lock, base, spec, info, items, prices, configuration=binding(spec))
        latest = build(spec, units, edits, base) if edits else base
        commands = ordered_additions(commands, latest)
        last_spec, last_units = spec, units
    for cmd in commands:
        need(isinstance(cmd, dict), "请核对物料调整。")
        at = standards.parameters(info, cmd["spec"]) if "spec" in cmd else spec
        at_units = cmd.get("units", units)
        need(type(at_units) is int and 1 <= at_units <= 10000, "请核对操作时的台数。")
        if not latest or at != last_spec or at_units != last_units:
            if not project_parts and binding(at) is None:
                resize_panels(edits, items, last_spec, at)
            base = build(at, at_units, {})
            latest = build(at, at_units, edits, base) if edits else base
        before = latest
        last_spec, last_units = at, at_units
        if ensure_trial_parts and cmd.get("type")=="add" and any(
                r.get("companions") and not r["depth"] and r["id"]==cmd.get("id") for r in before["rows"]):
            # The trial material may already follow its required parent. This
            # never bypasses the duplicate checks on explicit project edits.
            continue
        reset_panel_selection(edits,cmd,at,items)
        label = apply(edits, cmd, before, at, info, items, prices)
        if cmd["type"]=="linkage" and cmd.get("panelLock") is True:
            core=edits[ae_linkage.slot(at["model"])]["settings"].get("fixing",{}).get("structure",{})
            need("panels" in core,"缺少门板设置。")
            select_door_lock(edits,core["panels"]["lock"],base,at,info,items,prices,configuration=binding(at))
        latest = build(at, at_units, edits, base)
        if at["model"] in standards.AE["doors"] and cmd["type"] in ("replace","remove","quantity","group","restore"):
            ae_fastening.prune(edits, ae_linkage.slot(at["model"]), latest["rows"])
        reason = string(cmd.get("reason"), 180) or LABELS[cmd["type"]]
        performed = string(cmd.get("performed"), 40)
        if performed:
            try:
                need(datetime.fromisoformat(performed).tzinfo is not None, "请核对操作时间。")
            except ValueError:
                need(False, "请核对操作时间。")
        events.append(dict(type=cmd["type"], label=label, reason=reason, spec=at, units=at_units, performed=performed,
                           difference=delta(before["cost"], latest["cost"]), changes=changes(before, latest)))
    if not latest or last_spec != spec or last_units != units:
        if not project_parts and binding(spec) is None:
            resize_panels(edits, items, last_spec, spec)
        base = build(spec, units, {})
        latest = build(spec, units, edits, base) if edits else base
    mounted = {}
    configured = latest.get("configuration")
    independent = (configured and spec["model"] in standards.AE["doors"] and not sales_assembly
                   and not trial_ids and key != "mount-review")
    if independent:
        import ae_sales
        # The technical cabinet editor stores strips and door controls as positions,
        # not extra loose parts. Bring those choices through the very same BOM once.
        options = {k: dict(items[k], assemblyCount=n) for k, n in configured["options"].items()
                   if k in items and items[k].get("assemblyRole")}
        mounted = ae_sales.engineering_roles(latest, fixing_settings, options)
        if mounted.keys() - {r["id"] for r in latest["rows"] if not r["depth"]}:
            latest = build(spec, units, edits, base, mounted=mounted)
        fixing_settings = ae_sales.configured_settings(latest, items, spec, fixing_settings)
    if book and sales_trial:
        prior_fixing = (edits.get(ae_linkage.slot(spec["model"])) or {}).get("settings", {}).get("fixing")
        fixing_settings = ae_sales.settings(latest["rows"], items, spec, ae_fixings.trial_settings(prior_fixing), windows)
        if sales_lock is not None:
            import sales_door_lock
            fixing_settings = sales_door_lock.panel_settings(fixing_settings, sales_lock)
    if spec["model"] in ("AE-101", "AE-202"):
        config = fixing_settings or (edits.get(ae_linkage.slot(spec["model"])) or {}).get("settings",{}).get("fixing") or {}
        light = config.get("structure",{}).get("controls",{}).get("light",{})
        if not lamp_strip and light.get("enabled") and light.get("mount")=="rail":
            from mount_stud_rule import rail_registered
            if rail_registered(db,company):
                latest = build(spec, units, edits, base, rail_light=ae_fixings.options(config), mounted=mounted)
    comparison = changes(prior, latest) if prior else []
    entry = info["cabinetIndex"][spec["model"]]
    cabinet = entry["name"]
    if entry.get("displayCode") and entry["displayCode"] not in cabinet:
        cabinet = entry["displayCode"] + " " + cabinet
    result = dict(latest, edits=edits, events=events, standardCost=base["cost"], difference=delta(base["cost"], latest["cost"]),
                  changes=changes(base, latest), comparison=comparison, document=key, title=title,
                  revision=revision, units=units, spec=spec, actor=actor, baseline=base["rows"],
                  cabinet=cabinet)
    if lamp_strip:
        result["lampStrip"] = True
    if wall:
        result["wallRule"] = wall
    if lift:
        result["liftingRule"] = lift
    if windows:
        result["baseWindowRule"] = windows
    if outfit_fastener:
        result["outfitFastenerRule"] = outfit_fastener
    rules = material_catalog.fittings.attach_assembly(db, company, result, items)
    if rules is not None:
        if trial_item:
            for r in result["rows"]:
                if r["id"] == trial_item and not r["depth"]:
                    need(ae_fixings.kind(r) == "weld" and r["perUnit"] == 1, "安装基准或数量已变化，请重新试装。", 409)
        mount_editions.attach(db, company, result, mount_policy, mount_trial, project_parts)
        if sales_inner is not None:
            # Options belong to the inset leaf. Do not edit the outer lock, controls
            # or independent picks, or copy the derived TS015 offset back to the datum.
            allowed = set(result.get("configuration", {}).get("innerOptions", ()))
            rule = result.get("innerPostRule", {})
            need(allowed and rule.get("panel") and spec["model"] == "AE-101",
                 "当前内门板未开放附件选配，请核对标准配置。")
            if sales_inner.get("strip") and "strip" in allowed:
                allowed.add("brace")
            need(allowed.issuperset(sales_inner), "内门配件配置已变更，请重新核对内门板。")
            fixing_settings = dict(fixing_settings or ae_fixings.trial_settings())
            leaf = fixing_settings.get("innerDoor") or ae_fixings.inner_defaults(rule)
            fixing_settings["innerDoor"] = dict(leaf, equipment=sales_inner)
        for part in result["rows"]:
            mount_profiles.attach(part)
        ae_linkage.attach(result, ae_linkage.defaults(rules, spec["model"]), project_parts, lock_rules, fixing_settings)
        # Legacy price-only libraries do not opt old jobs into a new CAD interpreter.
        modeled = any(r.get("modelCode") for r in items.values())
        settings = result["linkage"]["settings"]
        if sales_trial and modeled:
            hinge_settings = dict(hingeTop=settings["hingeTop"], hingeBottom=settings["hingeBottom"], sides="installed")
            fixing_settings = fixing_settings or ae_fixings.trial_settings(settings.get("fixing"))
            # No fixing plan is emitted until a wall mount or lifting kit is selected.
            # Carry the drilling preference with this sheet for later additions.
            settings["fixing"] = fixing_settings
        configured = fixing_settings or settings.get("fixing", {})
        if any(r.get("modelCode") == "AE-PUR-"+ae_hinges.HINGE for r in items.values()):
            from mount_stud_rule import hinge_joint_registered
            result["hingePlan"] = ae_hinges.plan(result, hinge_settings, hinge_joint_registered(db, company))
        layout = ae_fixings.attach(result, fixing_settings, structure=modeled or "structure" in configured, stock=sheet_stock)
        if book or independent:
            ae_sales.bind(result, items)
        if "structurePlan" in result:
            result["warnings"].extend(x for x in result["structurePlan"]["issues"] if x not in result["warnings"])
        if layout and (layout.get("outfit") or layout.get("interior") or layout.get("innerDoor") or layout.get("crossbars")):
            result["warnings"].extend(x for x in layout["issues"] if x not in result["warnings"])
            # Unbound kits must stay visible without inventing prices, SKUs or a complete quote.
            if any(layout.get(k, {}).get("kits") for k in ("outfit","innerDoor","crossbars")):
                result["total"] = result["cost"] = result["difference"] = None
        if any((item.get("code"), item.get("modelCode")) in ae_lockcuts.MODELS for item in items.values()):
            result["lockPlan"] = ae_lockcuts.plan(result, project_parts, lock_rules)
        if result.get("structurePlan"):
            ae_panels.attach(result,parts=project_parts)
            work = result["structurePlan"]["panels"]
            result["warnings"].extend(x for x in work["issues"] if x not in result["warnings"])
            controls=result["structurePlan"].get("controls",{})
            result["warnings"].extend(x for x in controls.get("issues",[]) if x not in result["warnings"])
            entry=result["structurePlan"].get("entry",{})
            result["warnings"].extend(x for x in entry.get("issues",[]) if x not in result["warnings"])
            points=result["structurePlan"].get("fastening",{})
            result["warnings"].extend(x for x in points.get("issues",[]) if x not in result["warnings"])
            for fault in (result.get("hingePlan",{}).get("issue"),
                          *(g.get("issue") for g in result.get("lockPlan",[])),
                          *(r.get("rod",{}).get("issue") for r in result["rows"] if not r["depth"])):
                if fault and fault not in result["warnings"]:
                    result["warnings"].append(fault)
            # Conflicts block freezing. Keep the existing priced subtotal visible for comparison.
            if work["kits"] or controls.get("kits") or entry.get("kits") or points.get("kits"):
                result["total"] = result["cost"] = result["difference"] = None
    if any(r.get("mountEdition", {}).get("placement", {}).get("host") or
           r.get("mountEdition", {}).get("sites") or ((r.get("fitting") or {}).get("datum") or {}).get("profile") for r in result["rows"]):
        import mount_parents
        mount_parents.resolve(result, project_parts)
    result["check"] = hashlib.sha256(encoded(result).encode()).hexdigest()
    return result
