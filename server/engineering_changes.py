"""Review and activate a configuration change against the original quotation line."""

import json
import logging
import threading
from contextlib import closing
import mount_editions as editions
import engineering_choices as choices
import uuid

import engineering_assembly as assembly
import engineering_cabinet as cabinet
import engineering_handedness as handedness
import engineering_handoff as engineering
import engineering_openings as openings
import engineering_hole_checks as review
import engineering_stock as stock
import price_library
import quote_bom
import quote_remarks
import sales_assembly
import sales_door_lock
import sales_lock_prices
import ae_lockcuts
import ae_hinges
import ae_fixings
import ae_crossbars
import ae_structure
import ae_panels
import ae_controls
import ae_entry
import ae_fastening
from workspace_common import Problem, encoded, need, string


def parts_key(parts):
    return {(p["kind"], p["id"]): (p["version"], p["perUnit"]) for p in parts}


def versions(db, task):
    rows = cabinet.previews(db, task["id"])
    candidates = {row["candidate_revision"] for row in db.execute(
        """SELECT candidate_revision FROM engineering_configuration_changes
           WHERE task_id=? AND state <> 'applied' AND candidate_revision IS NOT NULL""", (task["id"],),
    )}
    return [row for row in rows if row["revision"] not in candidates]


def baseline(db, task, rows, source=None):
    source = source or cabinet.cabinet_specs(task)
    packet = engineering.configuration_packet(task)
    saved_revision = packet.get("cabinetRevision")
    if saved_revision is not None:
        return next((row for row in rows if row["revision"] == saved_revision), None)
    if task["state"] == "superseded":
        return next((row for row in rows if row["state"] == "ready"), None)
    expected_materials, expected_gauges = stock.model_parameters(source)
    expected_parts = parts_key(assembly.source_parts(db, task))
    matching = []
    for row in rows:
        payload = json.loads(row["payload"])
        params = payload["parameters"]
        expected = dict(expected_gauges)
        if payload.get("structurePlan") and params.get("structureMachining"):
            expected.update(payload["structurePlan"]["gauge"])
        if (all(params[key] == value for key, value in source["dimensions"].items())
                and params["configuration"]["kind"] == cabinet.MODELS[source["model"]]
                and params.get("materials") == expected_materials and params.get("thickness") == expected
                and payload.get("doorLock", "stock") == source.get("doorLock", "stock")
                and payload.get("doorHinge", "") == source["doorHinge"] and not openings.with_sources(payload)
                and parts_key(payload.get("assembly", [])) == expected_parts):
            matching.append(row)
    return next((row for row in matching if row["state"] == "ready"), matching[0] if matching else None)


def open_change(db, task):
    row = engineering.latest_change(db, task["id"])
    return row if row and row["state"] in {"pending", "applying"} else None


def line_record(db, task):
    return db.execute(
        "SELECT fields,revision,status FROM lines WHERE quote_id=? AND id=?", (task["quote_id"], task["line_id"]),
    ).fetchone()


def current_base(task, line, change):
    return bool(task["state"] == "working" and line and line["status"] == "confirmed"
                and task["version"] == change["base_version"]
                and task["input_revision"] == change["base_input_revision"] == line["revision"])


def initialize(db, task, exchange):
    need(task["state"] == "working" and not open_change(db, task),
         "当前工程有待办变更或已结束，只能查看已有三维。", 409)
    rows = versions(db, task)
    source = cabinet.cabinet_specs(task)
    existing = baseline(db, task, rows, source)
    if existing and existing["state"] != "failed":
        return existing["revision"]
    items = cabinet.previews(db, task["id"])
    payload = cabinet.prepare_preview(db, task, {"dimensions": source["dimensions"]}, source, 0, {}, verify_stock=True)
    packet = engineering.configuration_packet(task)
    payload["standardParts"] = packet["parts"]["standard"]
    if packet.get("materialBom"):
        sheet = quote_bom.with_frozen_rules(packet["materialBom"])
        payload["materialBom"] = sheet
        ae_lockcuts.apply(payload, sheet, managed=packet.get("salesAssembly") or "lockPlan" in sheet, initial=True)
        ae_hinges.apply(payload, sheet, initial=True)
        ae_fixings.apply(payload, sheet, initial=True)
    else:
        sheet = ae_lockcuts.explicit(db, task["company"], payload)
        ae_lockcuts.apply(payload, sheet, initial=True)
        ae_fixings.apply(payload, sheet, initial=True)
    return cabinet.queue_preview(db, task, payload, exchange, items)


def initialize_claimed(db, claimed, exchange, *, team, cad_root=None):
    """Start the accepted handoff independently of the browser and its draft."""
    try:
        # The claim and its audit have committed. An intervening return, new
        # drawing or reassignment must not launch a job for the earlier owner.
        with db:
            db.execute("BEGIN IMMEDIATE")
            task = engineering.find(db, claimed["company"], claimed["id"], team=team)
            if (task["state"] != "working" or task["version"] != claimed["version"]
                    or task["assignee"] != claimed["assignee"]):
                return ""
            revision = initialize(db, task, exchange)
            preview = next(row for row in cabinet.previews(db, task["id"]) if row["revision"] == revision)
        # The CAD worker and archive observer must both see the committed row.
        if preview["state"] == "queued":
            _, message = cabinet.synchronize(db, preview, exchange, cabinet.worker_state(exchange), cad_root=cad_root)
            return message
        return ""
    except Problem as error:
        return "三维暂未生成。" + error.message
    except Exception:
        # A failed launch is recoverable via the existing model page. Never
        # report a failed claim or expose a filesystem/database error to a user.
        logging.getLogger(__name__).exception("Unable to start cabinet model after engineering claim")
        return "三维暂未就绪，请打开工程查看或重试。"


def verification_view(db, task, member, exchange, viewer_available, standard_parts, *, cad_root=None):
    task = refresh(db, task, exchange, standard_parts, cad_root=cad_root)
    result = cabinet.view(db, task, member, exchange, viewer_available, cad_root=cad_root)
    rows = versions(db, task)
    allowed = {row["revision"] for row in rows}
    active = baseline(db, task, rows, result["source"])
    result["activeRevision"] = active["revision"] if active else None
    result["previews"] = [preview for preview in result["previews"] if preview["revision"] in allowed]
    original_parts = json.loads(task["packet"])["parts"]["standard"]
    for preview in result["previews"]:
        if preview["standardParts"] is None:
            preview["standardParts"] = original_parts
    change = engineering.latest_change(db, task["id"])
    if change and change["state"] == "failed":
        rejected = next((preview for preview in cabinet.previews(db, task["id"])
                         if preview["revision"] == change["candidate_revision"]), None)
        if rejected:
            result["changeError"] = rejected["message"]
    if (change and change["state"] in {"rejected", "failed"}
            and current_base(task, line_record(db, task), change)):
        stored = json.loads(change["proposal"])["preview"]
        params = stored["parameters"]
        result["returnedDraft"] = {
            **{key: stored[key] for key in ("doorHinge", "sheetStock")},
            **stock.selection(stored),
            "model": "AE-101" if params["configuration"]["kind"] == "single" else "AE-202",
            "dimensions": {key: params[key] for key in cabinet.DIMENSIONS},
            "parts": assembly.public_parts(stored["assembly"]), "holes": openings.with_sources(stored) + stored.get("suspendedHoles", []),
            **{k: stored[k] for k in ("doorLock", "lockRules", "hingeSettings", "fixingSettings", "positionPins", "holeReview", "fitReview", "fitFindings") if k in stored},
            **({"assemblyOptions": stored["requestedAssembly"]} if stored.get("requestedAssembly") else {}),
            **({"mountUpdates": stored["mountUpdates"]} if stored.get("mountUpdates") else {}),
            "reason": change["reason"],
        }
    return result


def describe_spec(spec):
    model = spec["model"]
    return model + " · " + ("双开门" if model == "AE-202" else handedness.SIDES.get(spec["doorHinge"], "门向待确认"))


def number_text(value):
    return str(value or 0).removesuffix(".0")


def describe_board(board):
    origins = (board["materialSource"], board["thicknessSource"])
    source = origins[0] if origins[0] == origins[1] else "材质" + origins[0] + " / 板厚" + origins[1]
    return " · ".join(filter(None, (
        board["material"], board["grade"], number_text(board["thickness"]) + " mm", source,
    )))


def describe_part(part, spec=None):
    if not part:
        return "未选用"
    version = f' · V{part["version"]:02}' if part["version"] else ""
    offset = part.get("placement")
    position = f' · 安装偏移 {number_text(offset["u"])}, {number_text(offset["v"])} mm' if offset else ""
    if part.get("trialFit"):
        fit = part["trialFit"]
        labels = {"right": "右", "left": "左", "inside": "内侧", "outside": "外侧", "center": "居中",
                  "hinge": "铰链边", "latch": "锁边", "ratio": "比例", "top": "上", "bottom": "下"}
        def axis(anchor, value):
            return labels[anchor] + number_text(value) + ("%" if anchor == "ratio" else "mm")
        hand = spec.get("doorHinge") if spec and spec.get("model") == "AE-101" else None
        position = " · 试装 " + "、".join(
            ({"top":"顶板","bottom":"底板","mount":"安装板","back":"背板","left":"左侧板","right":"右侧板"}
             .get(fit.get("datum",{}).get("surface"),labels[hand or r["face"]]+"门")) + labels[r["side"]] + " " + axis(r["across"], r["x"]) + " / "
            + axis(r["vertical"], r["y"]) + f' · {r["turn"] * 90}°' for r in fit["instances"])
    return f'{part["code"] or part["name"]} · {number_text(part["perUnit"])} {part["unit"]}/台' + version + position


def two_decimal_measurement(value):
    text = f"{value:.2f}"
    return "0.00" if text == "-0.00" else text


def describe_hole(hole, spec, *, measurement=number_text):
    if not hole:
        return "未设置"
    kind = {"circle": "圆孔", "rectangle": "矩形孔", "slot": "长圆孔", "profile": "异形开口"}[hole["type"]]
    faces = {"door": "左门板", "door_right": "右门板", "top": "顶板", "bottom": "底板",
             "back": "围板背面", "left": "围板左侧", "right": "围板右侧", "mount": "安装板", "inner": "内门板"}
    face = faces[hole["face"]]
    if spec["doorHinge"] == "right":
        face = face.translate(str.maketrans("左右", "右左"))
    size = "Ø" + measurement(hole["diameter"]) if "diameter" in hole else (
        measurement(hole["width"]) + " × " + measurement(hole["height"])
    )
    return f'{face} · {kind} · {size} mm · U {measurement(hole["u"])} / V {measurement(hole["v"])}'


def describe_stock_reference(choice):
    if not choice.get("id"):
        return "独立设置" if choice else "未指定"
    grade = choice.get("grade") or stock.CATEGORIES[choice["category"]]
    return f'板材库 · {grade} · 版本 {choice["revision"]}'


def differences(before, after, previous, proposal, *, round_hole_measurements=False):
    entries = []

    def append(label, old, new):
        if old != new:
            entries.append({"label": label, "before": old, "after": new})

    append("柜型", describe_spec(before), describe_spec(after))
    append("外门锁", *(sales_door_lock.LABELS.get(p.get("doorLock"), "随规格") for p in (previous, proposal)))
    entries.extend(editions.differences(previous, proposal))
    if previous.get("assemblyOptions") != proposal.get("assemblyOptions"):
        old, new = (choices.summary(p.get("assemblyOptions"), catalog=p.get("choiceNames")) for p in (previous, proposal))
        entries.append(dict(label="标配调整", before=old, after=new if old != new else new + "（适用规格变更）"))
    for key, label in (("width", "柜宽"), ("height", "柜高"), ("depth", "柜深")):
        append(label, number_text(before["dimensions"][key]) + " mm", number_text(after["dimensions"][key]) + " mm")
    old_boards = {row["key"]: row for row in ae_structure.boards(before["boards"],previous.get("structurePlan"))}
    for board in ae_structure.boards(after["boards"],proposal.get("structurePlan")):
        old_board = old_boards[board["key"]]
        append(board["name"], describe_board(old_board), describe_board(board))
        for key, label in (("condition", "来料状态"), ("finish", "表面处理"), ("note", "材料依据")):
            append(board["name"] + " · " + label, old_board[key] or "未登记", board[key] or "未登记")
    old_stock, new_stock = before["sheetStock"], after["sheetStock"]
    for key in dict.fromkeys([*old_stock, *new_stock]):
        old, new = old_stock.get(key, {}), new_stock.get(key, {})
        if (old.get("id"), old.get("revision")) != (new.get("id"), new.get("revision")):
            old_label, new_label = describe_stock_reference(old), describe_stock_reference(new)
            if old_label == new_label:
                old_label += " · " + old["id"]
                new_label += " · " + new["id"]
            name = "柜体" if key == "body" else old_boards[key]["name"]
            append(name + " · 板材来源", old_label, new_label)
    old_parts = {(row["kind"], row["id"]): row for row in previous.get("assembly", [])}
    new_parts = {(row["kind"], row["id"]): row for row in proposal["assembly"]}
    for key in dict.fromkeys([*old_parts, *new_parts]):
        old, new = old_parts.get(key), new_parts.get(key)
        append(price_library.MODEL_LABELS[key[0]] + " · " + (new or old)["name"],
               describe_part(old, before), describe_part(new, after))
    def lock_text(item):
        if not item or not item.get("rule"):
            return "—"
        rule = item["rule"]
        mode = "按图开孔" if rule.get("cut", True) else "不开孔"
        status = (" · 已确认锁扣" if item.get("confirmed") else " · 锁扣待核对") if item.get("check") else ""
        return (f"{item['kind']} · 距锁边 {item['edge']:g} · 距底 {item['y']:g} mm"
                f" · {rule['turn']*90}° · {mode}{status}")

    append("基础结构", *(ae_structure.describe(p.get("structurePlan")) for p in (previous, proposal)))
    append("固定点", *(ae_fastening.describe(p.get("structurePlan",{}).get("fastening")) for p in (previous,proposal)))
    append("底部进线", *(ae_entry.describe(p.get("structurePlan",{}).get("entry")) for p in (previous,proposal)))
    append("门控与照明", *(ae_controls.describe(p.get("structurePlan",{}).get("controls")) for p in (previous,proposal)))
    append("门板与通风", *(ae_panels.describe(p.get("structurePlan",{}).get("panels")) for p in (previous,proposal)))
    plans = [p.get("fixingPlan") or {} for p in (previous, proposal)]
    if any(p.get("innerDoor") for p in plans):
        def hardware(plan):
            door = plan.get("innerDoor") or {}
            leaf = next((p for p in door.get("parts", ()) if p.get("kind") == "leaf"), {})
            parts = []
            for item in leaf.get("equipment", ()):
                if item["kind"] == "foam":
                    continue
                name = item["name"].removeprefix("内门").strip()
                length = f' · {item["length"]:g} mm' if item.get("length") else ""
                parts.append(f'{name} × {item["perUnit"]:g} {item["unit"]}{length}')
            if door.get("config", {}).get("equipment", {}).get("lock") == "auto":
                parts.append("锁型随规格")
            return "、".join(parts) or "无"
        append("内门五金", *(hardware(p) for p in plans))
    if any(p.get("crossbars") for p in plans):
        append("1U 面板与支架", *(ae_crossbars.describe(p["crossbars"]) if p.get("crossbars") else "无" for p in plans))
        plans = [{k: v for k, v in p.items() if k != "crossbars"} for p in plans]
    label = ("内门组件" if any(p.get("innerDoor") for p in plans) else
             "柜内安装" if any(p.get("interior") for p in plans) else
             "底座与防雨" if any(p.get("outfit") for p in plans) else "壁挂与吊装")
    append(label, *(ae_fixings.describe(p) for p in plans))
    def hole_state(payload):
        marks = payload.get("holeReview", {})
        mode = {"smart":"智能检查","free":"自由设计","release":"加工复核"}[marks.get("mode","smart")]
        count = len(marks.get("accepted", []))
        return mode + " · 已忽略 " + str(count) + " 项 · 停用 " + ("、".join(marks.get("disabled", [])) or "无")
    if any(previous.get(k) != proposal.get(k) for k in ("suspendedHoles", "holeReview")):
        before_state, after_state = hole_state(previous), hole_state(proposal)
        if before_state == after_state and (previous.get("suspendedHoles") != proposal.get("suspendedHoles") or
            previous.get("holeReview", {}).get("accepted") != proposal.get("holeReview", {}).get("accepted")):
            after_state += "（已调整）"
        append("孔位复核", before_state, after_state)
    before_fit, after_fit = (p.get("fitReview", {}) for p in (previous, proposal))
    if before_fit != after_fit:
        def decisions(value):
            return f"已忽略 {list(value.values()).count('ignore')} 项 · 合理接触 {list(value.values()).count('contact')} 项"
        old, new = decisions(before_fit), decisions(after_fit)
        append("装配干涉复核", old, new + ("（已调整）" if old == new else ""))
    append("位置锁定", "、".join(previous.get("positionPins", [])) or "无", "、".join(proposal.get("positionPins", [])) or "无")
    append("铰链定位", ae_hinges.describe(previous.get("hingePlan")), ae_hinges.describe(proposal.get("hingePlan")))
    prior_locks = {g["id"]: g for g in previous.get("lockPlan", ())}
    next_locks = {g["id"]: g for g in proposal.get("lockPlan", ())}
    for key in dict.fromkeys([*prior_locks, *next_locks]):
        append("门锁定位", lock_text(prior_locks.get(key)), lock_text(next_locks.get(key)))
    old_holes = {hole["id"]: hole for hole in [*previous["parameters"].get("holes", []), *previous.get("innerOpenings", ())]}
    new_holes = {hole["id"]: hole for hole in [*proposal["parameters"]["holes"], *proposal.get("innerOpenings", ())]}
    for key in dict.fromkeys([*old_holes, *new_holes]):
        old, new = old_holes.get(key), new_holes.get(key)
        old_text, new_text = describe_hole(old, before), describe_hole(new, after)
        same_measurements = old_text == new_text
        contour_changed = old is not None and new is not None and old.get("contour") != new.get("contour")
        if same_measurements and not contour_changed:
            continue
        if round_hole_measurements:
            old_text = describe_hole(old, before, measurement=two_decimal_measurement)
            new_text = describe_hole(new, after, measurement=two_decimal_measurement)
        if old_text == new_text:
            new_text += " · 轮廓已调整" if same_measurements else " · 原始值有变动"
        linked = any(key in v["parameters"].get("lockHoleIds", []) for v in (previous, proposal))
        fixing = any(key in v["parameters"].get("fixingHoleIds", []) for v in (previous, proposal))
        source=next((g["name"] for p in (proposal,previous) for g in
                     p.get("structurePlan",{}).get("panels",{}).get("groups",[]) if key in g["ids"]),None)
        if not source and any(h["id"]==key for p in (proposal,previous)
                              for h in p.get("structurePlan",{}).get("entry",{}).get("holes",())):
            source="底部进线"
        if not source and any(h["id"]==key for p in (proposal,previous)
                              for h in p.get("structurePlan",{}).get("fastening",{}).get("holes",())):
            source="资料盒固定"
        prefix=source+" · " if source else "联动锁孔 " if linked else "安装孔 " if fixing else "孔位 "
        append(prefix + key, old_text, new_text)
    return entries


def quotation_parts(db, company, parts, previous, fields):
    existing = previous.get("catalogParts", {})
    selections = {kind: [] for kind in price_library.MODEL_KINDS}
    saved = {part["id"]: part for group in existing.values() for part in group}
    for part in parts:
        prior = saved.get(part["id"])
        if prior and prior["version"] == part["version"]:
            revision = prior["revision"]
        else:
            revision = price_library.find(db, company, part["id"])["revision"]
        selections[part["kind"]].append({"id": part["id"], "revision": revision, "perUnit": part["perUnit"]})
    if fields.get("mountMaterial") and fields["model"] in ("AE_SINGLE", "AE_DOUBLE"):
        # Recheck the hardware family on the approved stock, even if no
        # manually positioned part changed.
        fields.pop("salesAssembly", None)
        return sales_assembly.quote_picks(db, company, fields, selections, previous, confirm=True,
                                          freeze_at=engineering.timestamp())
    return price_library.quote_picks(db, company, selections, existing)


def assembly_differences(previous, current):
    """Show structural and linked changes that do not occur in the loose-parts list."""
    def indexed(sheet):
        return {(r["id"], r.get("path")): r for r in sheet["rows"]
                if r["depth"] or r.get("standard") or r.get("assemblyRole") or r["source"] == "关联"}

    def describe(row):
        if not row:
            return "无"
        return f'{row["code"]} · 每台 {number_text(row["perUnit"])} {row["unit"]} · 合计 {number_text(row["quantity"])} {row["unit"]}'

    old, new = indexed(previous), indexed(current)
    for key in dict.fromkeys([*old, *new]):
        before, after = describe(old.get(key)), describe(new.get(key))
        if before != after:
            yield dict(label="装配 · " + (new.get(key) or old[key])["name"], before=before, after=after)


def submit(db, task, member, data, standard_parts, *, from_draft=False, plate_review=None):
    need(task["assignee"] == member, "只有当前技术经办人可申请变更。", 403)
    line = line_record(db, task)
    base = {"base_version": data.get("version"), "base_input_revision": task["input_revision"]}
    need(type(base["base_version"]) is int and current_base(task, line, base),
         "当前报价或工程已更新，请重新载入后申请变更。", 409)
    need(not open_change(db, task), "此明细已有待处理的变更申请。", 409)
    reason = string(data.get("reason"), 1600)
    need(reason, "请填写变更原因。")
    before = cabinet.cabinet_specs(task)
    current = baseline(db, task, versions(db, task), before)
    need(data.get("baseRevision") == (current["revision"] if current else None),
         "工程修订已更新，请刷新后重新核对改动。", 409)
    previous_fields = json.loads(line["fields"])
    fields = dict(previous_fields)
    model = data.get("model", before["model"])
    need(isinstance(model, str) and model in cabinet.MODELS, "请选择可核对的柜型。")
    fields["model"] = model
    if previous_fields.get("materialBom"):
        fields["frontDoor"] = "SINGLE" if model == "AE-101" else "DOUBLE"
    fields["doorHinge"] = data.get("doorHinge", before["doorHinge"]) if model == "AE-101" else ""
    need(isinstance(fields["doorHinge"], str), "单开门方向格式无效。")
    packet = engineering.configuration_packet(task)
    matched = packet.get("salesAssembly")
    if (matched or before.get("mountMaterial")) and previous_fields["model"] in ("AE_SINGLE", "AE_DOUBLE"):
        sales_assembly.sales_model(fields, model, fields["doorHinge"])
    requested = cabinet.dimensions(data.get("dimensions", before["dimensions"]))
    fields.update({key: format(value, "g") for key, value in requested.items()})
    submitted_stock = stock.requested(db, task["company"], data.get("sheetStock"), before["sheetStock"])
    fields.update(stock.proposal(submitted_stock, before))
    # A technical revision owns its explicit sheets. Do not replay the earlier sales choices over them.
    if fields.get("panelChoices") and fields["sheetStock"] != before["sheetStock"]:
        fields.pop("panelChoices")
        fields.pop("salesGauge", None)
    fields["evidence"] = {
        key: mark for key, mark in fields.get("evidence", {}).items()
        if fields.get(key) == previous_fields.get(key)
    }
    after = cabinet.cabinet_specs(task, engineering.specs(fields))
    prior = json.loads(current["payload"]) if current else {
        **before, "assembly": assembly.source_parts(db, task), "parameters": {"holes": []},
    }
    review_draft = dict(model=after["model"], parts=data.get("parts", prior.get("assembly", [])), holes=openings.normalize(data.get("holes", openings.with_sources(prior)),
                                                  keep_source=from_draft, limit=review.DRAFT_LIMIT))
    review_draft.update(review.assembly_review(data.get("fitReview")))
    review_draft.update(review.settings(data.get("holeReview"), review_draft["holes"]))
    candidate = cabinet.prepare_preview(db, task, {**data, "dimensions": requested, "holes":review.active(review_draft)}, after, 0, prior,
                                        verify_stock=True, keep_sources=from_draft)
    cabinet.check_linked_removals(db, current, candidate["parameters"]["holes"])
    if describe_spec(before) != describe_spec(after):
        holes = candidate["parameters"]["holes"]
        reviewed = candidate.get("manualHolePlacements", {}) if plate_review else {}
        need(all(hole["face"] == "inner" or hole["id"] in reviewed for hole in holes), "改变柜型或门向前，请先核对已有板面孔位。")
    overrides = ae_lockcuts.options(data.get("lockRules", prior.get("lockRules")))
    diff = []
    options = choices.options(data.get("assemblyOptions"))
    if matched and options:
        assembly.check_sales_options(options, ae_fixings.options(data.get("fixingSettings")), packet["materialBom"])
        options = {}
    need(not options or previous_fields.get("materialBom"), "原交接没有物料清单，无法更改标配。")
    if options:
        candidate["requestedAssembly"] = options
    with review.checking(after, review_draft) as audit:
        if previous_fields.get("materialBom") or matched:
            fixing = ae_fixings.options(data.get("fixingSettings", prior.get("fixingSettings")))
            offsets = ae_hinges.options(data.get("hingeSettings", prior.get("hingeSettings")))
            source = packet["materialBom"] if matched else previous_fields["materialBom"]
            policy = editions.project(db, task["company"], source.get("mountPolicy"), data.get("mountUpdates"))
            if matched:
                sheet, selection = sales_assembly.engineering_revision(
                    db, task["company"], after, previous_fields, source, candidate["assembly"],
                    fixing=fixing, hinges=offsets, locks=overrides, policy=policy, confirmed_at=engineering.timestamp())
                fields.update(catalogParts=selection["catalogParts"], salesAssembly=selection["salesAssembly"])
                if "innerEquipment" in selection:
                    fields["innerEquipment"] = selection["innerEquipment"]
                else:
                    fields.pop("innerEquipment", None)
                if fields.get("innerEquipment") != previous_fields.get("innerEquipment"):
                    fields["evidence"].pop("innerEquipment", None)
                sales_door_lock.apply_choice(fields, selection)
                sales_door_lock.apply_choice(candidate, selection)
                if fields.get("doorLock") != previous_fields.get("doorLock"):
                    fields["evidence"].pop("doorLock", None)
                quote_remarks.set_remark(fields, {}, previous_fields)
                diff.extend(assembly_differences(source, sheet))
                fixing = None  # The sheet already contains the reconciled controls and window positions.
            else:
                sheet = quote_bom.engineering_revision(
                    db, task["company"], task["line_id"], fields, previous_fields, candidate["assembly"],
                    engineering.member_name(db, member), engineering.timestamp(), lock_rules=overrides, hinge_settings=offsets,
                    fixing_settings=fixing, assembly_options=options, mount_policy=policy)
                quote_bom.project(fields, sheet)
            diff.extend(editions.differences(prior, {"materialBom": sheet}))
            if data.get("mountUpdates"):
                candidate["mountUpdates"] = data["mountUpdates"]
            if options:
                diff.append(dict(label="工程标配", before="当前清单",
                                 after=choices.summary(options, previous_fields["materialBom"], sheet)))
            candidate["materialBom"] = quote_bom.for_technical(sheet)
            ae_lockcuts.apply(candidate, sheet, overrides, managed=matched or "lockPlan" in prior or "lockPlan" in sheet)
            ae_hinges.apply(candidate, sheet, offsets)
            ae_fixings.apply(candidate, sheet, fixing)
            if not matched and sheet["revision"] != previous_fields["materialBom"]["revision"]:
                for change in sheet["comparison"]:
                    if change["before"] != change["after"]:
                        diff.append({"label": "BOM · " + change["name"], "before": number_text(change["before"]) + change["unit"],
                                     "after": number_text(change["after"]) + change["unit"]})
        else:
            sheet = ae_lockcuts.explicit(db, task["company"], candidate)
            ae_lockcuts.apply(candidate, sheet, overrides, managed="lockPlan" in prior)
            ae_fixings.apply(candidate, sheet, ae_fixings.options(data.get("fixingSettings", prior.get("fixingSettings"))))
            fields["catalogParts"] = quotation_parts(db, task["company"], candidate["assembly"], previous_fields, fields)
            if fields.get("mountMaterial"):
                quote_remarks.set_remark(fields, {}, previous_fields)
        audit.archive(candidate, review_draft)
    candidate["positionPins"] = cabinet.position_pins(data.get("positionPins", prior.get("positionPins", [])))
    diff = differences(before, after, prior, candidate) + diff
    need(diff, "当前没有可送审的配置变更。")
    candidate["standardParts"] = engineering.parts(fields, standard_parts(fields))["standard"]
    change_id = str(uuid.uuid4())
    db.execute(
        """INSERT INTO engineering_configuration_changes
           (id,task_id,company,base_version,base_input_revision,author,reason,differences,proposal,state,created)
           VALUES(?,?,?,?,?,?,?,?,?,'pending',?)""",
        (change_id, task["id"], task["company"], task["version"], task["input_revision"], member, reason,
         encoded(diff), encoded({"preview": candidate, "fields": fields, "baseRevision": data.get("baseRevision"),
                                **({"plateReview": plate_review} if plate_review else {})}),
         engineering.timestamp()),
    )


def decide(db, task, change_id, owner, data, exchange):
    change = engineering.latest_change(db, task["id"])
    action = data.get("action")
    need(action in ("approve", "return"), "审批操作无效。")
    need(change and change["id"] == change_id, "未找到当前变更申请。", 404)
    if (action == "approve" and change["state"] in {"applying", "applied"}
            or action == "return" and change["state"] == "rejected"):
        return
    need(change["state"] == "pending" and current_base(task, line_record(db, task), change),
         "此申请的报价明细或版本已变更，请返回原单核对。", 409)
    note = string(data.get("note"), 1600)
    revision = None
    if action == "approve":
        proposal = json.loads(change["proposal"])
        review = proposal.get("plateReview")
        mesh = cabinet.mesh_bytes(db, review["subject"], review["revision"], plate_review=True) if review else None
        revision = cabinet.queue_preview(db, task, proposal["preview"], exchange, cabinet.previews(db, task["id"]),
                                         base_revision=proposal["baseRevision"], base_mesh=mesh)
        state = "applying"
    else:
        need(note, "请填写退回原因。")
        state = "rejected"
    db.execute(
        """UPDATE engineering_configuration_changes SET state=?, decision_by=?, decision_note=?, candidate_revision=?,decided=?
           WHERE id=?""",
        (state, owner, note, revision, engineering.timestamp(), change_id),
    )


def refresh(db, task, exchange, standard_parts, *, cad_root=None, expected_change=None):
    change = open_change(db, task)
    if (not change or change["state"] != "applying" or change["company"] != task["company"]
            or (expected_change is not None and change["id"] != expected_change)):
        return task
    # The decision endpoint reaches refresh only after the approval transaction commits.
    resume = getattr(db, "resume_quote_changes", None)
    if resume:
        resume()
        return task
    change_id, revision = change["id"], change["candidate_revision"]
    candidate = db.execute(
        """SELECT task_id,revision,token,payload,state FROM engineering_cabinet_previews
           WHERE task_id=? AND revision=?""", (task["id"], revision),
    ).fetchone()
    if candidate and candidate["state"] == "queued" and current_base(task, line_record(db, task), change):
        cabinet.synchronize(db, candidate, exchange, cabinet.worker_state(exchange), cad_root=cad_root)
        # Polling a running model must not take the workspace writer lock.
        if db.execute("""SELECT 1 FROM engineering_cabinet_previews
                         WHERE task_id=? AND revision=? AND token=? AND state='queued'""",
                      (task["id"], revision, candidate["token"])).fetchone():
            return task
    with db:
        db.execute("BEGIN IMMEDIATE")
        task = engineering.find(db, task["company"], task["id"])
        change = open_change(db, task)
        if (not change or change["id"] != change_id or change["state"] != "applying"
                or change["candidate_revision"] != revision or change["company"] != task["company"]):
            return task
        archived = db.execute("""SELECT state,token FROM engineering_cabinet_previews
                                 WHERE task_id=? AND revision=?""", (task["id"], revision)).fetchone()
        line = line_record(db, task)
        if not current_base(task, line, change):
            state = "superseded"
        elif not archived or archived["state"] == "failed":
            state = "failed"
        elif not candidate or archived["token"] != candidate["token"]:
            return task
        elif archived["state"] == "ready":
            state = "applied"
            proposal = json.loads(change["proposal"])
            fields = proposal["fields"]
            # A series discount can be saved while CAD is running. Its pricing
            # revision is independent of the engineering input revision.
            current_fields = json.loads(line["fields"])
            if "reviewUnitPriceCents" in current_fields:
                fields["reviewUnitPriceCents"] = current_fields["reviewUnitPriceCents"]
            if sales_assembly.bound(fields) and sales_lock_prices.price_changed(current_fields, fields):
                # Reprice only after the reviewed geometry is active. A rejected
                # or failed revision cannot clear the current commercial terms.
                row = db.execute("SELECT header FROM quotes WHERE id=?", (task["quote_id"],)).fetchone()
                header = json.loads(row["header"])
                sales_lock_prices.clear_price(header, task["line_id"], fields)
                db.execute("UPDATE quotes SET header=? WHERE id=?", (encoded(header), task["quote_id"]))
            packet = {
                **engineering.configuration_packet(task), "cabinetRevision": candidate["revision"],
                "specs": engineering.specs(fields), "parts": engineering.parts(fields, standard_parts(fields)),
            }
            if fields.get("materialBom"):
                quote_bom.capture(db, task["company"], task["quote_id"], fields, current_fields.get("materialBom"))
                packet["materialBom"] = quote_bom.for_technical(fields["materialBom"])
            elif packet.get("salesAssembly"):
                # Only a successful CAD revision activates the reviewed installation.
                packet["materialBom"] = proposal["preview"]["materialBom"]
            at = engineering.timestamp()
            db.execute("UPDATE lines SET fields=?,revision=revision+1,updated=? WHERE quote_id=? AND id=?",
                       (encoded(fields), at, task["quote_id"], task["line_id"]))
            db.execute(
                """UPDATE engineering_tasks SET effective_packet=?,input_revision=input_revision+1,
                   version=version+1,updated=? WHERE id=?""", (encoded(packet), at, task["id"]),
            )
            engineering.event(db, task["id"], task["version"] + 1, "销售批准工程变更", change["decision_by"],
                              "生效工程修订 V" + str(candidate["revision"]).zfill(2), at)
        else:
            return task
        updated = db.execute("""UPDATE engineering_configuration_changes SET state=?
                                WHERE id=? AND state='applying' AND candidate_revision=?""",
                             (state, change_id, revision))
        need(updated.rowcount == 1, "工程变更状态已更新，请刷新后重试。", 409)
        return engineering.find(db, task["company"], task["id"])


def dispatch(db, company, exchange, standard_parts, *, cad_root=None):
    """Resume approved quote revisions only. The approval owns the single CAD job."""
    pending = """SELECT c.id,c.task_id FROM engineering_configuration_changes c
                 JOIN engineering_tasks t ON t.id=c.task_id AND t.company=c.company
                 JOIN quotes q ON q.id=t.quote_id AND q.company=c.company
                 WHERE c.company=? AND c.state='applying'"""
    for row in db.execute(pending, (company,)).fetchall():
        try:
            task = engineering.find(db, company, row["task_id"])
            refresh(db, task, exchange, standard_parts, cad_root=cad_root, expected_change=row["id"])
        except Exception:
            db.rollback()
            logging.exception("Failed to activate quote change %s", row["id"])
    return exchange is not None and db.execute(pending + " LIMIT 1", (company,)).fetchone() is not None


def coordinator(path, company, exchange, cad_root, connect, standard_parts):
    """Wake after commit and at startup. A wake racing with idle exit is never lost."""
    lock = threading.Lock()
    wake = threading.Event()
    worker = None

    def work():
        nonlocal worker
        delay = 1
        while True:
            wake.clear()
            try:
                with closing(connect(path)) as db:
                    more = dispatch(db, company, exchange, standard_parts, cad_root=cad_root)
                delay = 1
            except Exception:
                logging.exception("Failed to resume quote changes")
                more = True
                delay = min(30, delay * 2)
            with lock:
                if not more and not wake.is_set():
                    worker = None
                    return
            wake.wait(delay)

    def start():
        nonlocal worker
        with lock:
            wake.set()
            if worker is None:
                worker = threading.Thread(target=work, name="quote-changes", daemon=True)
                worker.start()
            return worker
    return start
