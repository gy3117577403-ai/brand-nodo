"""Create an editable workshop model from one released order line."""

import json
from collections import Counter

import ae_fixings
import ae_hinges
import ae_lockcuts
import ae_structure
import engineering_cabinet as cabinet
import engineering_handoff as handoff
import quote_bom
import sales_assembly
import sales_mount
from workspace_common import encoded, need


def supported(fields):
    return bool(fields and sales_mount.model(fields) in cabinet.MODELS)


def _only(record, keys):
    return {k: record[k] for k in keys.split() if k in record}


def frozen_selection(fields, *, revised=False):
    # Retain only what is needed to check the original configuration on edits.
    # The order, its selling prices and the customer's data stay outside CAD.
    result = _only(fields, "kind series model frontDoor doorHinge doorLock width height depth baseHeight "
                           "quantity unit material thickness cabinetMaterial mountMaterial sheetStock innerEquipment")
    result["catalogParts"] = {
        kind: [_only(p, "id code name unit measure specification version revision perUnit") for p in rows]
        for kind, rows in fields.get("catalogParts", {}).items()
    }
    if sales_assembly.bound(fields):
        source = fields["salesAssembly"]
        frozen = _only(source, "scope configuration processes stayPosition optionParents")
        frozen["doorLock"] = _only(source.get("doorLock", {}), "value current")
        frozen["standard"] = [_only(p, "id code name unit specification version perUnit total linked "
                                       "modelVersion ruleVersion") for p in source["standard"]]
        if revised and (inner := source.get("innerEquipment")):
            # Keep display names for the handoff, without sale/cost amounts or unresolved price flags.
            frozen["innerEquipment"] = dict(parentItemId=inner.get("parentItemId"),
                rows=[_only(item, "id kind code name perUnit unit") for item in inner.get("rows", [])])
        if "innerHardware" in source:
            frozen["innerHardware"] = [_only(p, "kind code perUnit lengthMm") for p in source["innerHardware"]]
        result["salesAssembly"] = frozen
    elif fields.get("materialBom"):
        result["materialBom"] = quote_bom.for_technical(fields["materialBom"])
    return result


def initial(fields):
    need(supported(fields), "当前订单建模支持 AE 单门和双门箱。", 409)
    selection = frozen_selection(fields)
    return dict(handoff.specs(selection), _orderSelection=selection)


def packet(row, active, baseline=None):
    """Use the last approved assembly, never a mutable sales quote or a client-supplied snapshot."""
    if row is None or "initial" not in row.keys() or '"_orderSelection"' not in (row["initial"] or ""):
        return {}
    need(active, "请等待订单模型生成后再调整装配。", 409)
    previous = baseline if baseline is not None else json.loads(active["payload"])
    fields = previous.get("_orderSelection") or json.loads(row["initial"])["_orderSelection"]
    if not sales_assembly.bound(fields):
        return {}
    return dict(salesAssembly=True, orderModel=fields, materialBom=previous["materialBom"])


def enqueue(db, row, fields, exchange):
    """Queue revision one, or retry a failed first build, in the caller's transaction."""
    need(row["sales_task"] is None and "_orderSelection" in json.loads(row["initial"]),
         "请选择当前订单的柜体工程。", 409)
    items = cabinet.previews(db, row["id"], workspace=True)
    if items and items[0]["state"] == "queued":
        return items[0]["revision"]
    active = next((item for item in items if item["state"] == "ready"), None)
    if active:
        return active["revision"]
    original = json.loads(row["initial"])
    selection = original.pop("_orderSelection")
    expected = frozen_selection(fields)
    # Before seat selection was stored, an existing task retained only the per-unit
    # quantities. Compare it against the same projection, never a new default.
    for key in ("stayPosition", "optionParents"):
        if key not in selection.get("salesAssembly", {}):
            expected.get("salesAssembly", {}).pop(key, None)
    need(selection == expected, "订单选型已经变更，请刷新工程。", 409)
    spec = cabinet.cabinet_specs(None, original)
    packet = {"specs": original}
    if sales_assembly.bound(selection):
        packet["materialBom"] = sales_assembly.handoff(db, row["company"], selection)
        packet["salesAssembly"] = True
        standard = selection["salesAssembly"]["standard"]
    elif selection.get("materialBom"):
        packet["materialBom"] = selection["materialBom"]
        standard = quote_bom.standard(packet["materialBom"])
    else:
        need(False, "订单未保留已确认的装配清单，请先核对选型。", 409)
    packet["parts"] = handoff.parts(selection, standard)
    # Reuse the CAD packet reader without creating any presales task or quote revision.
    source = dict(id=row["id"], company=row["company"], input_revision=1, packet=encoded(packet))
    prior = items[0]["revision"] if items else 0
    payload = cabinet.prepare_preview(db, source, {"dimensions": spec["dimensions"]},
                                      spec, prior, {}, verify_stock=True)
    sheet = quote_bom.with_frozen_rules(packet["materialBom"])
    payload.update(materialBom=sheet, standardParts=packet["parts"]["standard"], draftVersion=0)
    ae_lockcuts.apply(payload, sheet, managed=packet.get("salesAssembly") or "lockPlan" in sheet, initial=True)
    ae_hinges.apply(payload, sheet, initial=True)
    ae_fixings.apply(payload, sheet, initial=True)
    return cabinet.queue_model(db, row["id"], payload, exchange, items, workspace=True)


def _bill(sheet):
    """Count every priced assembly once. Leaf and post share the same inner hardware."""
    quantities = Counter()
    names = {}

    def count(item, scope):
        key = (scope, item.get("id") or item.get("kind"), item.get("code"), item.get("modelVersion"),
               item.get("unit") or "件")
        names[key] = item.get("name") or item.get("code") or "配件"
        quantities[key] += item["perUnit"]

    for item in sheet["rows"]:
        count(item, "cabinet")
    inner = sheet.get("fixingPlan", {}).get("innerDoor") or {}
    for component in inner.get("parts", []):
        if component["kind"] == "leaf":
            for item in component.get("equipment", []):
                count(item, "inner")
    return quantities, names


def change_summary(db, row):
    """Only order specification and physical picks need sales approval. Holes and offsets stay technical."""
    import engineering_changes as changes
    import engineering_projects as projects

    if not row["draft"]:
        return ""
    active = projects.active_model(db, row, None)
    need(active and json.loads(row["draft_base"]) == projects.basis(None, active),
         "当前订单模型已更新，请核对草稿后重新提交。", 409)
    draft = json.loads(row["draft"])
    _, before, _, after, _ = projects.draft_inputs(db, row, None, active, draft)
    notes = []

    def compare(label, old, new):
        if old != new:
            notes.append(f"{label} {old} → {new}")

    compare("柜型", changes.describe_spec(before), changes.describe_spec(after))
    for axis, name in (("width", "柜宽"), ("height", "柜高"), ("depth", "柜深")):
        compare(name, *(changes.number_text(spec["dimensions"][axis]) + " mm" for spec in (before, after)))
    # Resolve against the archived selection and technical catalogue, never names supplied in the draft.
    proposed = projects.preview_assembly(db, row["company"], row["member"], row["id"], draft)
    boards = {board["key"]: board for board in before["boards"]}
    for board in ae_structure.boards(after["boards"], proposed.get("structurePlan")):
        def detail(item):
            return " ".join(filter(None, (item["material"], item["grade"], item["condition"], item["finish"],
                                          changes.number_text(item["thickness"]) + " mm")))
        compare(board["name"], detail(boards[board["key"]]), detail(board))
    old, prior_names = _bill(before["materialBom"])
    new, names = _bill(proposed)
    for key in dict.fromkeys((*old, *new)):
        _, _, code, version, unit = key
        title = names.get(key) or prior_names[key]
        if code == sales_assembly.ae_sales.controls.STAY["code"]:
            def seats(sheet, qty):
                rules = sales_assembly.ae_sales
                position = rules.stay_position((sheet.get("structurePlan") or {}).get("config"))
                label = rules.stay_label(position) if qty else ""
                return f"{changes.number_text(qty)}{unit}/台" + (f"（{label}）" if label else "")
            compare("门限位器 " + code, seats(before["materialBom"], old[key]), seats(proposed, new[key]))
            continue
        if code and code not in title:
            title += f"（{code}）"
        if version:
            title += f" V{version}"
        compare(title, *(f"{changes.number_text(q[key])}{unit}/台" for q in (old, new)))
    return "；".join(notes)


def requires_change(db, row):
    return bool(change_summary(db, row))
