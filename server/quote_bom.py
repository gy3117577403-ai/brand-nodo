"""Bind AE selection, engineering handoff and costing to the same server-built material BOM."""
import hashlib
import math

import ae_linkage
import ae_lockcuts
import ae_hinges
import ae_fixings
import ae_panels
import ae_sales
import engineering_choices as choices
import engineering_stock as stock
import material_bom as bom
import material_catalog
import material_standards as rules
import price_library
import sales_mount
from workspace_common import encoded, need, string, uid


def ae(fields):
    return fields.get("kind") == "cabinet" and str(fields.get("model") or "").strip().upper() in rules.AE["doors"]


def numeric(value):
    try:
        v = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return v if math.isfinite(v) else None


def dimensions(fields):
    need(ae(fields), "请选择 AE-101 或 AE-202。")
    model = fields["model"].strip().upper()
    units = numeric(fields.get("quantity"))
    need(units and units.is_integer() and 1 <= units <= 10000 and fields.get("unit") == "台", "请按台填写有效的柜体数量。")
    hinge = "both" if model == "AE-202" else fields.get("doorHinge")
    need(hinge in (("left", "right") if model == "AE-101" else ("both",)), "请先选择单开门的铰链方向。")
    # Keep the sales grade mapping (SECC is displayed as 碳钢板 in selection).
    grade = fields.get("material", "").strip().upper()
    families = {"steel": ("SPCC", "SECC", "冷轧板", "冷轧钢板", "碳钢", "碳钢板", "普钢"),
                "stainless": ("SUS304", "SUS316", "不锈钢板", "不锈钢", "不锈钢304", "不锈钢316"),
                "galvanized": ("SGCC", "镀锌板")}
    # Current AE orders and new engineering projects use the enclosure category.
    # Older records retain their original plate-only or grade-based mapping.
    material = sales_mount.family(fields) or next((k for k, values in families.items() if grade in values), None)
    need(material, "请先核对柜体材质，未匹配的材质不会套用其他价档。")
    dims = {k: numeric(fields.get(k)) for k in ("width", "height", "depth", "thickness")}
    need(all(v and .01 <= v <= 100000 for v in dims.values()), "请先填写宽、深、高和柜体料厚。")
    return dict(model=model, material=material, hinge=hinge, baseHeight=numeric(fields.get("baseHeight") or 0),
                **dims), int(units)


def roots(sheet):
    return [r for r in sheet["rows"] if r["depth"] == 0]


def manual_roots(sheet):
    for row in roots(sheet):
        if row.get("assemblyRole"):
            continue  # Positioned once by the frozen structural plan.
        qty = row["perUnit"] - len(row.get("railLinked", ()))
        if qty:
            yield dict(row, perUnit=qty) if row.get("railLinked") else row


def included(sheet, row):
    # A configured follower can appear only after selecting its parent, so it may
    # be absent from the empty baseline. Keep it in the handoff, never in both lists.
    return row["standard"] or ("configuration" in sheet and row["id"] not in sheet["configuration"]["options"])


def standard(sheet):
    return [{k: r[k] for k in ("id", "code", "name", "specification", "unit", "perUnit")}
            for r in roots(sheet) if included(sheet, r)]


def picks(sheet):
    # Only the independent, non-standard top level is passed to existing manual CAD selection.
    result = {"accessory": [], "auxiliary": []}
    for r in manual_roots(sheet):
        if not included(sheet, r):
            result[r["kind"]].append(dict(
                **{k: r[k] for k in ("id", "code", "name", "specification", "unit", "measure", "perUnit")},
                version=r.get("modelVersion"), price=r.get("price"), revision=r.get("priceVersion"),
                basis=r.get("basis"), note=""))
    return result


def project(fields, sheet):
    fields.update(materialBom=sheet, catalogParts=picks(sheet), bomEnabled=True)


# Only geometry policies from this exact quote revision may accompany the assembly.
# Older packets kept the first seven solely inside structurePlan.
CAD_RULES = ("outerDoorRule", "doorBraceRule", "mountPlateRule", "doorStripRule",
             "lockBraceRule", "studRule", "earthRule", "entryRule", "flatEntryRule")


def with_frozen_rules(sheet):
    plan = sheet.get("structurePlan", {})
    return {**{k: plan[k] for k in CAD_RULES if k in plan}, **sheet}


def for_technical(sheet):
    sheet = with_frozen_rules(sheet)
    # Do not forward commercial terms, notes, personal template ids or audit metadata to CAD.
    safe = bom.visible({k: sheet[k] for k in ("spec", "units", "revision", "cabinet", "rows", "warnings",
                                              "dormant", "changes", "comparison", "linkage", "lockPlan", "hingePlan", "structurePlan", "fixingPlan", "mountPolicy", "lampStrip", *CAD_RULES,
                                              "innerPostRule", "innerSpaceRule", "baseWindowRule", "outfitFastenerRule", "liftingRule", "wallRule", "railRule", "stayRule", "liftRule", "foamRule") if k in sheet}, False)
    if configuration := sheet.get("configuration"):
        safe["configuration"] = bom.visible(configuration, False)
    # The catalogue keeps the source drawing size. The engineering bill uses
    # the actual folded envelope and the faces of the current revision.
    outfit = safe.get("fixingPlan", {}).get("outfit", {}).get("parts", [])
    base = next((p for p in outfit if p["kind"] == "base" and "windows" in p), None)
    if base:
        def size(part):
            return f'{part["width"]:g} × {part["height"]:g} × {part["depth"]:g} mm'

        # One selection per catalogue id. Split only the engineering bill by size.
        variants = {}
        for part in outfit:
            if part["kind"] == "cover":
                variants.setdefault(part["item"], {}).setdefault(size(part), []).append(part["side"])
        for row in safe["rows"]:
            if row["depth"]:
                continue
            if row["id"] == base["item"]:
                row["specification"] = size(base)
            elif sizes := variants.get(row["id"]):
                row["specification"] = next(iter(sizes))
                if len(sizes) > 1:
                    row["coverSizes"] = [
                        dict(specification=label, sides=sides, perUnit=len(sides), quantity=len(sides)*safe["units"])
                        for label, sides in sizes.items()]
                    row["specification"] = "、".join(f"{label} × {len(sides)}" for label, sides in sizes.items())
    if edits := choices.review(sheet):
        safe["assemblyChanges"] = edits
    return safe


def capture(db, company, qid, fields, prior):
    sheet = fields.get("materialBom")
    if not sheet or prior and prior["revision"] == sheet["revision"]:
        return
    # Separate namespace. These versions are read only after checking access to this quote and line.
    db.execute("INSERT INTO material_bom_versions VALUES (?,?,?,?,?,?,?,?)",
               (company, "quote:" + qid, sheet["document"], sheet["revision"], sheet["title"], sheet["actor"],
                sheet["created"], encoded(sheet)))


def actor_name(db):
    return db.principal.name if db.principal else db.owner


def prices_visible(db):
    return not db.principal or db.principal.role != "sales"


def read_version(db, company, owner, document, revision):
    need(type(revision) is int and revision > 0, "请选择清单版本。")
    return bom.read(db, company, owner, {"id": [uid(document)], "revision": [str(revision)]}, True)


def reconcile(rows, before, after, reason):
    """Translate changes in the old optional picker into BOM operations. Never add an existing SKU twice."""
    current = {r["id"]: r for r in rows}
    previous = {r["id"]: r for r in before}
    wanted = {r["id"]: r for r in after}
    moves = []
    drop_inner = any(r.get("code") == ae_fixings.ae_inner_door.CODES["leaf"] and r["id"] in previous
                     and r["id"] not in wanted for r in rows)
    for key in previous:
        if drop_inner and current.get(key, {}).get("innerFollower"):
            continue
        if key not in wanted and key in current:
            moves.append(dict(type="remove", id=key, reason=reason))
    for key, item in wanted.items():
        if key in previous and previous[key]["perUnit"] == item["perUnit"]:
            continue
        if key in current and current[key]["perUnit"] == item["perUnit"]:
            continue
        moves.append(dict(type="quantity" if key in current else "add", id=key, qty=item["perUnit"], reason=reason))
    return moves


def selected(fields):
    return [p for group in fields.get("catalogParts", {}).values() for p in group]


def compute(db, company, qid, line, fields, plan):
    need(isinstance(plan, dict), "请核对 BOM 调整。")
    spec, units = dimensions(fields)
    prior = line["fields"].get("materialBom")
    source = plan.get("template")
    base = prior
    if source:
        need(isinstance(source, dict), "请重新选择物料清单。")
        base = read_version(db, company, db.owner, source.get("document"), source.get("revision"))
        need(base["spec"]["model"] == spec["model"], "请使用同一柜型的物料清单。")
    # Reattaching after a model change continues this line's own immutable sequence.
    revision = prior["revision"] if prior else db.execute(
        "SELECT coalesce(max(revision),0) FROM material_bom_versions WHERE company=? AND owner=? AND document=?",
        (company, "quote:" + qid, line["key"])).fetchone()[0]
    actor = actor_name(db)
    data = dict(spec=spec, units=units, title=line["name"][:80])
    def build(steps):
        return bom.compose(db, company, actor, line["key"], revision, dict(data, steps=steps), base, prices_visible(db),
                           sheet_stock=fields.get("sheetStock"),
                           sales_trial=not prior or prior.get("hingePlan", {}).get("version") == 2, sales_assembly=True)
    commands = plan.get("steps", [])
    need(isinstance(commands, list), "请核对物料调整。")
    if not base and selected(fields):
        moves = reconcile(roots(build([])), [], selected(fields), "从原选型带入")
        commands = moves + commands
    result = build(commands)
    ae_sales.check_locks(result, prior)
    if source:
        result["template"] = dict(document=base["document"], revision=base["revision"], title=base["title"])
        if prior:
            result["comparison"] = bom.changes(prior, result)
    result.pop("check")
    result["check"] = hashlib.sha256(encoded(result).encode()).hexdigest()
    return result


def bind(db, company, qid, line, fields, data, now, *, confirm):
    """Ignore any posted sheet, money, rule metadata or headers. Keep an unchanged saved version frozen."""
    previous = line["fields"].get("materialBom")
    plan = data.get("bomPlan")
    if not previous and any(fields.get(k) != line["fields"].get(k) for k in ("model", "series", "quantity")):
        check_new_use(fields)
    if not ae(fields):
        need(not previous or data.get("detachBom") is True,
             "柜型已变更，请先确认解除原 AE 清单关联。")
        return
    if not (previous or plan is not None or data.get("bomEnabled") is True or line["fields"].get("bomEnabled")):
        return  # an existing unlinked line remains on its original workflow
    fields.update(bomEnabled=True, frontDoor="SINGLE" if fields["model"].upper() == "AE-101" else "DOUBLE")
    if confirm or plan is not None:
        need(not fields.get("extras"), "请先将手工选配改为已建档的物料，避免遗漏。")
    if previous and plan is None:
        spec, units = dimensions(fields)
        need(units == previous["units"] and all(previous["spec"].get(k) == v for k, v in spec.items()),
             "柜体参数已变化，请先在「物料 BOM」核对并应用当前清单。", 409)
        project(fields, previous)
        return
    if not confirm and plan is None:
        # A new draft can be incomplete. Confirmation must materialize a checked sheet.
        return
    result = compute(db, company, qid, line, fields, plan or {})
    if plan is not None:
        need(isinstance(plan, dict) and plan.get("check") == result["check"],
             "柜体、价格或规则有更新，请重新预览并应用清单。", 409)
    need(not result["warnings"], "请先处理物料 BOM 中的冲突。")
    bom.freeze(result, now)
    project(fields, result)


def preview(db, company, qid, line, fields, data):
    show = prices_visible(db)
    if "history" in data:
        return {"sheet": bom.visible(read_version(db, company, "quote:" + qid, line["key"], data["history"]), show)}
    plan = data.get("plan", {})
    result = {"sheet": bom.visible(compute(db, company, qid, line, fields, plan), show)}
    if data.get("options"):
        info = material_catalog.catalog(db, company)
        options = []
        inventory = rules.inventory(db, company)
        book = ae_sales.catalogue(db, company)
        if book:
            spec = result["sheet"]["spec"]
            _, lift, _, _ = ae_sales.prepare_hardware(db, company, inventory, spec)
            ae_sales.selection(inventory, db, company, spec, book, lift)
        chosen = {r["id"] for r in result["sheet"]["rows"]}
        allowed = result["sheet"].get("configuration", {}).get("options")
        for item in inventory.values():
            if allowed is not None and item["id"] not in chosen and allowed.get(item["id"]) is None:
                continue
            if rules.unapproved_lock(item) or (item.get("aePick") is False and item["id"] not in chosen):
                continue
            if rules.available(item, fields["model"], info):
                record = {k: item[k] for k in ("id", "name", "code", "kind", "unit", "measure", "specification",
                                               "targets", "selectable", "standard")}
                if book:
                    record.update(modelCode=item.get("modelCode"), version=item.get("version"),
                                  aePick=item["aePick"], assemblyCount=item.get("assemblyCount"))
                if allowed is not None and item["id"] in allowed:
                    record["assemblyCount"] = allowed[item["id"]]
                if show:
                    record["price"] = item["price"]
                options.append(record)
        result.update(info=info, items=options, templates=[dict(r) for r in db.execute(
            """SELECT document,revision,title,created,actor FROM material_bom_versions
               WHERE company=? AND owner=? AND json_extract(snapshot,'$.spec.model')=? ORDER BY created DESC,revision DESC""",
            (company, db.owner, fields["model"]))])
    return result


def check_new_use(fields):
    """Copy and submission create new work even if the source snapshot is unchanged."""
    if fields.get("kind") != "cabinet" or not price_library.ae_picking(fields):
        return
    if sheet := fields.get("materialBom"):
        ae_sales.check_locks(sheet, None)
    need(not any(rules.unapproved_lock(part) for part in selected(fields)), rules.LOCK_SELECTION_ERROR, 409)


def require_handoff(fields):
    check_new_use(fields)
    if fields.get("bomEnabled"):
        need(fields.get("materialBom") and not fields["materialBom"]["warnings"],
             "请先在报价选型中应用并确认物料 BOM。", 409)
        need(not fields.get("extras"), "手工项未计入 BOM，请先改用物料档案。")


def guard_price(fields):
    if ae(fields) or fields.get("materialBom") or fields.get("bomEnabled"):
        need(False, "AE 箱当前仅支持交核算岗核对物料 BOM，暂不计算报价。")


def require_business(picked):
    for part in picked:
        need(part.get("price") is not None and part.get("basis") == "业务价",
             "「" + part["name"] + "」缺少业务价，请先在物料库核对。")


def engineering_revision(db, company, key, fields, original, parts, actor, now, *, lock_rules=None, hinge_settings=None,
                         fixing_settings=None, assembly_options=None, mount_policy=None):
    """Build a candidate, never write the linked line until approval and CAD success."""
    options = choices.options(assembly_options)
    prior = choices.previous(original.get("materialBom"), options)
    # A technician can edit the handoff before the first CAD revision exists.
    plan = (prior or {}).get("hingePlan", {})
    if plan.get("version") == 2:
        if hinge_settings is None:
            hinge_settings = dict(hingeTop=plan["top"], hingeBottom=plan["bottom"], sides=plan["sides"],
                                  **({"middle": plan["middle"]} if plan.get("middle") else {}))
        if fixing_settings is None:
            fixing_settings = (prior.get("fixingPlan", {}).get("settings")
                               or prior.get("linkage", {}).get("settings", {}).get("fixing"))
    spec, units = dimensions(fields)
    old = [] if options.get("reset") else selected(original)
    # A reselected panel can keep its SKU and count but change the physical model.
    previous = {p["id"]: (p["perUnit"], p.get("version")) for p in old}
    actual = {p["id"]: (p["perUnit"], p.get("version")) for p in parts}
    panel=(fixing_settings or {}).get("structure",{}).get("panels")
    old_panel=(prior or {}).get("structurePlan",{}).get("config",{}).get("panels",ae_panels.DEFAULT)
    def choice(p):
        return p["lock"]["kind"],p["lock"]["count"]
    reselect=panel and choice(panel)!=choice(old_panel)
    if reselect and old_panel["lock"]["kind"]=="stock":
        active=(prior or {}).get("lockPlan") or []
        if active and choice(panel)==(active[0]["kind"],len(active)):
            reselect=False
    local_mount = any(p.get("cabinetMount") for p in parts) or any(
        (r.get("mountEdition") or {}).get("local") for r in (prior or {}).get("rows", []))
    rail_light = ((fixing_settings or {}).get("structure") or {}).get("controls",{}).get("light",{})
    if (rail_light.get("enabled") and rail_light.get("mount")=="rail" or (prior or {}).get("lampStrip")
            or any(r.get("railLinked") for r in (prior or {}).get("rows",()))):
        local_mount=True  # Recompute paired supports even when only a rail position changed.
    if prior and not local_mount and not options and not reselect and all(prior["spec"].get(k) == v for k, v in spec.items()) and units == prior["units"] and actual == previous:
        # A moved MS821 can change rod lengths without changing the sales selection or its prices.
        linkage = prior.get("linkage")
        if not linkage:
            return prior
        # A position-only change uses the original prices, model versions, fitting rules and gaps.
        # Keep the archived rows untouched until a new revision is reviewed.
        sheet = dict(prior, rows=[dict(r) for r in prior["rows"]], actor=actor, comparison=[])
        ae_linkage.attach(sheet, linkage, parts, lock_rules, fixing_settings or prior.get("fixingPlan",{}).get("settings"))
        fixing_edit = False
        if "fixingPlan" in prior or "structurePlan" in prior or fixing_settings:
            previous = prior.get("fixingPlan", {})
            config = fixing_settings or previous.get("settings")
            if not fixing_settings and prior.get("structurePlan") and (not config or "structure" in config):
                config = dict(config or linkage["settings"].get("fixing", ae_fixings.DEFAULT),
                              structure=prior["structurePlan"]["config"])
            layout = ae_fixings.attach(sheet, config, structure="structurePlan" in prior or "structure" in (config or {}),
                                      stock=fields.get("sheetStock"))
            fixing_edit = bool(layout) and layout["settings"] != previous.get("settings")
        sheet["lockPlan"] = ae_lockcuts.plan(sheet, parts, lock_rules)
        ae_panels.attach(sheet,parts=parts)
        def unpriced(s):
            return s.get("fixingPlan",{}).get("crossbars",{}).get("kits") or any(s.get("structurePlan",{}).get(k,{}).get("kits") for k in ("panels","controls","entry","fastening"))
        if unpriced(sheet):
            sheet["total"] = sheet["cost"] = sheet["difference"] = None
        elif unpriced(prior) and sheet.get("known") is not None and not sheet.get("missing"):
            current=sheet.get("fixingPlan",{})
            if not any(current.get(k,{}).get("kits") for k in ("outfit","innerDoor","crossbars")):
                sheet["total"]=sheet["known"]
                sheet["cost"]=bom.amount(bom.decimal(sheet["known"])/units)
                sheet["difference"]=bom.delta(sheet["standardCost"],sheet["cost"])
        core_edit = sheet.get("structurePlan") != prior.get("structurePlan")
        hinge_edit = False
        if "hingePlan" in prior or hinge_settings:
            sheet["hingePlan"] = ae_hinges.plan(sheet, hinge_settings)
            hinge_edit = sheet["hingePlan"] != prior.get("hingePlan")
        if not core_edit and not fixing_edit and not hinge_edit and sheet["linkage"]["drive"] == linkage["drive"] and sheet["lockPlan"] == prior.get("lockPlan", []):
            return prior
        label = "铰链定位" if hinge_edit else "锁具安装位置"
        reason = "按工程定位更新装配与开孔" if hinge_edit or fixing_edit else "按工程定位更新锁孔与锁杆"
        if fixing_edit:
            label = ("内门定位" if layout.get("innerDoor") else "安装件定位"
                     if layout.get("outfit") or layout.get("interior") else "壁挂与吊装")
            if layout.get("crossbars") != previous.get("crossbars"):
                label = "1U 面板与支架"
                reason = "按工程定位更新柜内横装位置，固定支承待核"
        if core_edit:
            label, reason = "基础结构", "按工程定位更新安装板、焊点或槽口配合"
        if sheet.get("structurePlan",{}).get("panels",{}).get("config") != prior.get("structurePlan",{}).get("panels",{}).get("config"):
            label, reason = "门板与通风", "按工程定位更新弯角件、门锁及通风孔组"
        if sheet.get("structurePlan",{}).get("controls") != prior.get("structurePlan",{}).get("controls"):
            label, reason = "门控与照明", "更新门控组件及顶板种焊位置"
        if sheet.get("structurePlan",{}).get("entry") != prior.get("structurePlan",{}).get("entry"):
            label, reason = "底部进线", "按底盖配置更新密封、进线开口和固定位置"
        if sheet.get("structurePlan",{}).get("fastening") != prior.get("structurePlan",{}).get("fastening"):
            label, reason = "固定点", "按内门与资料盒位置更新接地、种焊或固定孔"
        sheet["events"] = [dict(type="linkage", label=label, reason=reason, changes=[], spec=prior["spec"], units=units)]
        sheet.pop("created", None)
        sheet.pop("check", None)
        sheet["check"] = hashlib.sha256(encoded(sheet).encode()).hexdigest()
        if now is not None:
            bom.freeze(sheet, now)
        return sheet
    if prior and prior["spec"]["model"] == spec["model"] and fixing_settings is None:
        fixing_settings = prior.get("fixingPlan", {}).get("settings")
        if prior.get("structurePlan"):
            fixing_settings = dict(fixing_settings or prior.get("linkage", {}).get("settings", {}).get("fixing", ae_fixings.DEFAULT),
                                   structure=prior["structurePlan"]["config"])
    revision = prior["revision"] if prior else 0
    data = dict(spec=spec, units=units, title=prior["title"] if prior else spec["model"] + " 工程物料")
    frozen = None
    if prior and not options and all(prior["spec"].get(k) == v for k, v in spec.items()):
        version = prior.get("configuration", {})
        frozen = {k: version[k] for k in ("target", "revision") if k in version}
    def evaluate(steps):
        return bom.compose(db, company, actor, key, revision, dict(data, steps=steps), prior, False,
                           configuration_revision=frozen,
                           project_parts=parts, lock_rules=lock_rules, hinge_settings=hinge_settings, lifting_trial=not original, sales_assembly=bool(original),
                           fixing_settings=fixing_settings, sheet_stock=fields.get("sheetStock"),
                           mount_policy=(original.get("materialBom") or {}).get("mountPolicy", {}) if mount_policy is None else mount_policy)
    sheet = evaluate([])
    moves = reconcile(list(manual_roots(sheet)), old, parts, "技术调整选配")
    if moves:
        sheet = evaluate(moves)
    panels=(fixing_settings or {}).get("structure",{}).get("panels")
    if panels and (reselect or panels["lock"]["kind"]!="stock") and not any(
            p.get("code") in rules.DOOR_LOCKS
            for p in parts):
        settings=dict(sheet["linkage"]["settings"],fixing=fixing_settings)
        moves.append(dict(type="linkage",id=spec["model"],settings=settings,panelLock=True,
                          reason="按工程门板更新门锁"))
        sheet=evaluate(moves)
    adjustments = choices.commands(options, sheet, parts)
    if adjustments:
        before = {r["id"]: r for r in roots(sheet)}
        sheet = evaluate(moves + adjustments)
        after = {r["id"]: r for r in roots(sheet)}
        for cmd in adjustments:
            if cmd["type"] == "replace":
                target = after.get(cmd["target"])
                need(target and target["group"] == before[cmd["id"]]["group"], "替换物料须在同一配置组且适用当前柜体。")
    # A changed cabinet can turn a manually placed option into a standard part.
    # Never silently change the count or bind a different model to that placement.
    actual_rows = {r["id"]: r for r in manual_roots(sheet)}
    for part in parts:
        row = actual_rows.get(part["id"])
        need(row and part["perUnit"] == row["perUnit"] and part.get("version") == row["modelVersion"],
             "工程选配与当前 BOM 用量或模型版本不一致，请核对「" + part["name"] + "」。", 409)
    if options.get("foamRevision"):
        path = sheet["linkage"].get("foam")
        need(path and not path.get("issue"), "密封条轨迹不适用，请重新试装。", 409)
        path["manual"] = True
    if now is not None:
        need(not sheet["warnings"], "请核对工程物料 BOM。" + " ".join(sheet["warnings"][:3]))
        bom.freeze(sheet, now)
    return sheet


def engineering_fields(spec, previous=None):
    body = spec["sheetStock"]["body"]
    material = body.get("grade") or {"cold_rolled": "冷轧板", "stainless": "不锈钢板",
                                    "galvanized": "镀锌板"}.get(body["category"], "")
    if spec.get("mountMaterial"):
        material = spec.get("material", material)
    return {**(previous or {"quantity": "1", "unit": "台"}), "kind": "cabinet", "model": spec["model"],
            "doorHinge": spec["doorHinge"], "material": material, "thickness": body["thickness"],
            **({"doorLock": spec["doorLock"]} if spec.get("doorLock") else {}),
            **stock.selection(spec),
            "sheetStock":spec["sheetStock"],
            **spec["dimensions"]}
