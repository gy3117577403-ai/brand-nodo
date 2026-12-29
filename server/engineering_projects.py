"""Private engineering drafts and standalone cabinets alongside sales handoffs."""

import json
import mount_editions as editions
import engineering_choices as choices
import uuid
from hashlib import sha256

import engineering_assembly as assembly
import material_catalog
import quote_bom
import sales_assembly
import sales_door_lock
import ae_lockcuts
import ae_hinges
import ae_fastening
import ae_fixings
import ae_structure
import ae_panels
import engineering_cabinet as cabinet
import engineering_changes as changes
import engineering_handedness as handedness
import engineering_handoff as engineering
import engineering_hole_import as hole_import
import engineering_hole_roles as hole_roles
import engineering_openings as openings
import engineering_order_model as order_model
from ae_inner_openings import add_face as with_inner_face
import engineering_hole_checks as hole_checks
import engineering_stock as stock
import engineering_takeoff as takeoff
import price_library
from workspace_common import encoded, need, string, uid


PATH = "/model-projects"
SCHEMA = """
CREATE TABLE IF NOT EXISTS engineering_model_projects(
    id TEXT PRIMARY KEY,
    company TEXT NOT NULL,
    member TEXT NOT NULL,
    sales_task TEXT REFERENCES engineering_tasks(id),
    name TEXT NOT NULL DEFAULT '',
    initial TEXT,
    draft TEXT,
    draft_base TEXT,
    draft_version INTEGER NOT NULL DEFAULT 0,
    saved_at TEXT NOT NULL DEFAULT '',
    created TEXT NOT NULL,
    UNIQUE(sales_task, member),
    CHECK((sales_task IS NOT NULL AND initial IS NULL) OR (sales_task IS NULL AND initial IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS engineering_projects_by_member ON engineering_model_projects(company,member);
CREATE TABLE IF NOT EXISTS engineering_removed_model_projects(
    id TEXT PRIMARY KEY,
    company TEXT NOT NULL,
    member TEXT NOT NULL
);
""" + hole_import.SCHEMA + cabinet.preview_schema(cabinet.WORKSPACE_PREVIEWS, "engineering_model_projects") + cabinet.preview_schema(
    cabinet.PLATE_REVIEWS, "engineering_model_projects"
) + takeoff.takeoff_schema(
    takeoff.WORKSPACE_TAKEOFFS, cabinet.WORKSPACE_PREVIEWS
)


def sales_project(db, task, member):
    return db.execute(
        "SELECT * FROM engineering_model_projects WHERE company=? AND member=? AND sales_task=?",
        (task["company"], member, task["id"]),
    ).fetchone()


def supported(task):
    specs = engineering.configuration_packet(task)["specs"]
    return specs.get("kind") == "cabinet" and str(specs.get("model", "")).strip().upper() in cabinet.MODELS


def find(db, company, member, reference, *, create_sales=False):
    row = db.execute("SELECT * FROM engineering_model_projects WHERE id=? AND sales_task IS NULL", (reference,)).fetchone()
    if row is not None:
        need((row["company"], row["member"]) == (company, member), "未找到可打开的工程。", 404)
        return row, None
    principal = getattr(db, 'principal', None)
    task = engineering.find(db, company, reference, team=principal.team if principal else None)
    need(task["assignee"] == member and supported(task), "未找到可打开的工程。", 404)
    row = sales_project(db, task, member)
    if row is None and create_sales:
        db.execute(
            "INSERT INTO engineering_model_projects(id,company,member,sales_task,created) VALUES(?,?,?,?,?)",
            (str(uuid.uuid4()), company, member, task["id"], engineering.timestamp()),
        )
        row = sales_project(db, task, member)
    return row, task


def project_reference(db, row, task, status=""):
    if task is None:
        initial = json.loads(row["initial"])
        model = json.loads(row["draft"])["model"] if row["draft"] else initial["model"]
        if not row["draft"]:
            active = active_model(db, row, None)
            if active is not None:
                kind = json.loads(active["payload"])["parameters"]["configuration"]["kind"]
                model = "AE-101" if kind == "single" else "AE-202"
        return {"id": row["id"], "source": "local", "name": row["name"], "detail": model, "status": status}
    packet = engineering.configuration_packet(task)
    detail = " · ".join(filter(None, (
        packet["quoteCode"], "明细 " + str(packet["lineNumber"]).zfill(2),
        packet["original"]["revisionLabel"], packet["customer"],
    )))
    return {"id": task["id"], "source": "sales", "name": packet["name"], "detail": detail, "status": status}


def directory(db, company, member, exchange):
    rows = db.execute(
        "SELECT * FROM engineering_model_projects WHERE company=? AND member=? ORDER BY created DESC",
        (company, member),
    ).fetchall()
    saved = {row["sales_task"]: row for row in rows if row["sales_task"]}
    principal = getattr(db, "principal", None)
    team = principal.team if principal else None
    tasks = db.execute(
        """SELECT t.* FROM engineering_tasks t WHERE t.company=? AND t.assignee=? AND t.state IN ('working','done')
           AND (? IS NULL OR EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=t.quote_id AND g.team=?))
           ORDER BY t.state DESC, t.updated DESC, t.id""", (company, member, team, team),
    ).fetchall()
    relevant = {row["id"] for row in rows} | {task["id"] for task in tasks}
    jobs = {}
    for item in db.execute(f"""SELECT task_id,token FROM {cabinet.WORKSPACE_PREVIEWS} WHERE state='queued'
                               UNION ALL SELECT task_id,token FROM {cabinet.PREVIEWS} WHERE state='queued'"""):
        if item["task_id"] in relevant:
            state = cabinet.worker_json(exchange / item["token"] / "status.json").get("state") if exchange else None
            jobs[item["task_id"]] = {"done": "三维待校验", "failed": "生成失败", "running": "生成中"}.get(state, "等待计算")
    for item in db.execute(f"""SELECT task_id,sheet_token,coating_token FROM {takeoff.WORKSPACE_TAKEOFFS} WHERE state='queued'
                               UNION ALL SELECT task_id,sheet_token,coating_token FROM {takeoff.TAKEOFFS} WHERE state='queued'"""):
        if item["task_id"] in relevant and item["task_id"] not in jobs:
            states = [cabinet.worker_json(exchange / item[field] / "status.json").get("state") if exchange else None
                      for field in ("sheet_token", "coating_token")]
            jobs[item["task_id"]] = "取量待校验" if all(state in ("done", "failed") for state in states) else "取量中"
    for item in db.execute("SELECT task_id FROM engineering_drawing_jobs WHERE state='queued'"):
        if item["task_id"] in relevant and item["task_id"] not in jobs:
            jobs[item["task_id"]] = "出图中"
    sales = []
    for task in tasks:
        if not supported(task):
            continue
        row = saved.get(task["id"])
        progress = jobs.get(task["id"]) or (row and jobs.get(row["id"]))
        if progress:
            status = progress
        elif changes.open_change(db, task):
            status = "待审批"
        else:
            status = "已暂存" if row and row["draft"] else "已核对" if task["state"] == "done" else "处理中"
        sales.append(project_reference(db, row, task, status))
    local = [project_reference(db, row, None, jobs.get(row["id"]) or ("已暂存" if row["draft"] else ""))
             for row in rows if row["sales_task"] is None]
    return {"sales": sales, "local": local}


def hinge(model, side, *, required=False):
    need(isinstance(model, str) and model in cabinet.MODELS, "请选择可用柜型。")
    if model == "AE-202":
        return ""
    need(isinstance(side, str) and (side in handedness.SIDES or (side == "" and not required)),
         "请选择左开门或右开门。")
    return side


def initial_draft(spec):
    return {
        "model": spec["model"], "doorHinge": spec["doorHinge"],
        "dimensions": {key: format(value, "g") for key, value in spec["dimensions"].items()},
        "sheetStock": spec["sheetStock"], "parts": [], "holes": [], "reason": "",
        **({"doorLock": spec["doorLock"]} if spec.get("doorLock") else {}),
        **stock.selection(spec),
        "hingeSettings": {"hingeTop":57.5, "hingeBottom":57.5, "sides":"installed"},
        "fixingSettings": ae_fixings.trial_settings(),
    }


def create(db, company, member, data):
    reference = uid(data.get("id"))
    name = string(data.get("name"), 80)
    need(name, "请填写工程名称。")
    model = data.get("model")
    side = hinge(model, data.get("doorHinge", ""), required=True)
    material = data.get("material")
    need(isinstance(material, str) and material in stock.GRADES, "请选择柜体材质。")
    thickness = stock.thickness(data.get("thickness"), "body")
    values = {"kind": "cabinet", "model": model, "doorHinge": side, "material": material,
              "thickness": thickness, **cabinet.dimensions(data.get("dimensions"))}
    existing = db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (reference,)).fetchone()
    if existing is not None:
        saved = json.loads(existing["initial"] or "{}")
        saved.pop("_mountPolicy", None)
        saved.pop("cabinetMaterial", None)
        need((existing["company"], existing["member"], existing["sales_task"], existing["name"], encoded(saved)) ==
             (company, member, None, name, encoded(values)), "此工程标识已被使用，请重新打开新建表单。", 409)
        return reference
    need(not db.execute(
        "SELECT 1 FROM engineering_tasks WHERE id=? UNION ALL SELECT 1 FROM engineering_removed_model_projects WHERE id=?",
        (reference, reference),
    ).fetchone(),
         "此工程标识已被使用，请重新打开新建表单。", 409)
    # Only newly created projects inherit the cabinet metal. Do not reinterpret
    # existing independent drawings whose doors used the original CAD template.
    values["cabinetMaterial"] = stock.GRADES[material]
    original = cabinet.cabinet_specs(None, values)
    policy = editions.current(db, company)
    if policy:
        values["_mountPolicy"] = policy
    at = engineering.timestamp()
    db.execute(
        """INSERT INTO engineering_model_projects
           (id,company,member,name,initial,draft,draft_base,draft_version,saved_at,created)
           VALUES(?,?,?,?,?,?,?,1,?,?)""",
        (reference, company, member, name, encoded(values), encoded(initial_draft(original)), encoded(basis(None, None)), at, at),
    )
    return reference


def delete_local(db, company, member, reference):
    scope = (reference, company, member)
    project = db.execute(
        "SELECT initial FROM engineering_model_projects WHERE id=? AND company=? AND member=? AND sales_task IS NULL", scope,
    ).fetchone()
    if not project:
        need(db.execute(
            "SELECT 1 FROM engineering_removed_model_projects WHERE id=? AND company=? AND member=?", scope,
        ).fetchone(), "未找到可删除的本地工程。", 404)
        return
    need("_orderSelection" not in json.loads(project["initial"]), "订单工程随技术任务保留，不能单独删除。", 409)
    db.execute("DELETE FROM engineering_drawing_jobs WHERE workspace=1 AND task_id=?", (reference,))
    db.execute(f"DELETE FROM {takeoff.WORKSPACE_TAKEOFFS} WHERE task_id=?", (reference,))
    db.execute(f"DELETE FROM {cabinet.WORKSPACE_PREVIEWS} WHERE task_id=?", (reference,))
    db.execute(f"DELETE FROM {cabinet.PLATE_REVIEWS} WHERE task_id=?", (reference,))
    db.execute("DELETE FROM engineering_model_projects WHERE id=?", (reference,))
    # Reserve only the ID and its owner so a delayed create cannot resurrect the project.
    db.execute("INSERT INTO engineering_removed_model_projects(id,company,member) VALUES(?,?,?)", scope)


def basis(task, active):
    return {"taskVersion": task["version"] if task is not None else None,
            "revision": active["revision"] if active is not None else None}


def active_model(db, row, task):
    if task is not None:
        return changes.baseline(db, task, changes.versions(db, task))
    return next((item for item in cabinet.previews(db, row["id"], workspace=True) if item["state"] == "ready"), None)


def check_base(value):
    need(isinstance(value, dict) and set(value) == {"taskVersion", "revision"}
         and all(part is None or (type(part) is int and 0 < part < 1000000000) for part in value.values()),
         "草稿的来源修订无效。")
    return value


def clean_hole_group(group, holes):
    imported = {hole["id"] for hole in holes if "sourceId" in hole}
    need(isinstance(group, list) and len(group) <= len(imported)
         and all(isinstance(ident, str) and ident in imported for ident in group)
         and len(set(group)) == len(group), "最近导入的孔组无效。")
    return {"lastHoleGroup": group} if group else {}


def clean_hole_undo(removal, holes):
    if removal is None:
        return {}
    need(isinstance(removal, dict), "撤销删除记录格式无效。")
    deleted = openings.normalize(removal.get("holes"), keep_source=True, limit=hole_checks.DRAFT_LIMIT)
    restored = [*holes, *deleted]
    need(deleted and len(restored) <= hole_checks.DRAFT_LIMIT and len({hole["face"] for hole in deleted}) == 1
         and len({hole["id"] for hole in restored}) == len(restored), "撤销删除记录与当前孔位不匹配。")
    return {"lastHoleRemoval": {"holes": deleted, **clean_hole_group(removal.get("lastHoleGroup", []), restored)}}


def clean_draft(value):
    if value is None:
        return None
    need(isinstance(value, dict), "草稿格式无效。")
    model = value.get("model")
    side = hinge(model, value.get("doorHinge", ""))
    dimensions = value.get("dimensions")
    need(isinstance(dimensions, dict) and all(
        isinstance(dimensions.get(axis), str) and len(dimensions[axis]) <= 48 for axis in cabinet.DIMENSIONS),
        "草稿尺寸格式无效。")
    sheets = value.get("sheetStock")
    need(isinstance(sheets, dict) and set(sheets) <= stock.STOCK_KEYS
         and all(isinstance(choice, dict) and choice.get("category") in tuple(stock.CATEGORIES)
                 and type(choice.get("thickness")) in (int, float) and -10000 <= choice["thickness"] <= 10000
                 for choice in sheets.values()), "草稿用料格式无效。")
    parts = value.get("parts")
    need(isinstance(parts, list) and len(parts) <= 300, "草稿选配格式无效。")
    for part in parts:
        need(isinstance(part, dict) and isinstance(part.get("id"), str) and price_library.ITEM_KEY.fullmatch(part["id"])
             and part.get("kind") in price_library.MODEL_KINDS
             and all(isinstance(part.get(key), str) for key in ("name", "code", "specification", "unit"))
             and type(part.get("perUnit")) in (int, float) and 0 < part["perUnit"] <= 10000,
             "草稿选配明细无效。")
        material_catalog.fittings.overrides(part.get("fitOverrides"))
        ae_fixings.ae_outfit.cabinet_install(part, model)
    holes = openings.normalize(value.get("holes", []), keep_source=True, limit=hole_checks.DRAFT_LIMIT)
    options = choices.options(value.get("assemblyOptions"))
    return {"model": model, "doorHinge": side, "dimensions": {key: dimensions[key] for key in cabinet.DIMENSIONS},
            "sheetStock": sheets, "parts": parts, "holes": holes,
            **hole_checks.settings(value.get("holeReview"), holes),
            **hole_checks.assembly_review(value.get("fitReview")),
            **({"assemblyOptions": options} if options else {}),
            **({"mountUpdates": editions.updates(value["mountUpdates"])} if value.get("mountUpdates") else {}),
            **({"fixingSettings": ae_fastening.retained(ae_fixings.options(value["fixingSettings"]), parts)} if value.get("fixingSettings") is not None else {}),
            **({"hingeSettings": ae_hinges.options(value["hingeSettings"])} if value.get("hingeSettings") is not None else {}),
            **({"lockRules": ae_lockcuts.options(value["lockRules"])} if value.get("lockRules") else {}),
            **({"positionPins": cabinet.position_pins(value["positionPins"])} if "positionPins" in value else {}),
            **clean_hole_group(value.get("lastHoleGroup", []), holes),
            **clean_hole_undo(value.get("lastHoleRemoval"), holes), "reason": string(value.get("reason"), 1600)}


def draft_state(row, current):
    if row is None:
        return {"version": 0, "value": None, "base": current, "stale": False, "savedAt": ""}
    base = json.loads(row["draft_base"]) if row["draft"] else current
    value = json.loads(row["draft"]) if row["draft"] else None
    if value is not None:
        value.pop("_mountRules",None)
        value.pop("_aeLimits", None)
    return {"version": row["draft_version"], "value": value,
            "base": base, "stale": bool(row["draft"] and base != current), "savedAt": row["saved_at"]}


def sync_draft_lifting(db, row, value):
    if value and value.get("model") in ("AE-101", "AE-202"):
        # An incomplete numeric input can be autosaved. Recalculate only on a valid depth.
        try:
            depth = float(value["dimensions"]["depth"])
        except (ValueError, TypeError, KeyError):
            depth = 0
        if 1 <= depth <= 10000:
            value["parts"] = ae_fixings.ae_lifting.sync_parts(db, row["company"], value["parts"], depth)


def lock_baseline(db, row, task, active):
    if "draft" in row.keys() and row["draft"]:
        return json.loads(row["draft"])
    if active:
        return json.loads(active["payload"])
    if task is not None:
        return dict(cabinet.cabinet_specs(task), parts=assembly.source_parts(db, task))
    return {}


def save_draft(db, row, task, data):
    expected = data.get("version")
    need(type(expected) is int and expected >= 0 and "value" in data, "草稿保存请求无效。")
    value = clean_draft(data["value"])
    active = active_model(db, row, task)
    order = order_model.packet(row, active) if task is None and active and value is not None else {}
    if task is None and not order:
        sync_draft_lifting(db, row, value)
        if value is not None:
            value.update(stock.selection(json.loads(row["initial"]), value["sheetStock"]))
    elif value is not None:
        packet = order or engineering.configuration_packet(task)
        source = cabinet.preview_summary(active) if order else packet["specs"]
        if packet.get("salesAssembly"):
            sales_door_lock.apply_choice(value, source, value.get("fixingSettings"))
            previous = json.loads(row["draft"])["parts"] if row["draft"] else ()
            value["parts"] = sales_assembly.sync_parts(
                db, row["company"], value["parts"], packet["materialBom"], None, previous=previous,
                fixing=value.get("fixingSettings"))
            sync_draft_lifting(db, row, value)
        if source.get("mountMaterial") and "mount" in source["sheetStock"]:
            value["sheetStock"].setdefault("mount", source["sheetStock"]["mount"])
        value.update(stock.selection(source, value["sheetStock"]))
    draft_base = check_base(data.get("base")) if value is not None else None
    current = basis(task, active)
    stored = draft_state(row, current)
    if stored["value"] == value and (value is None or stored["base"] == draft_base):
        return stored
    need(expected == stored["version"], "草稿已在别处更新，请重新载入后继续。", 409)
    if value is not None:
        assembly.check_lock_selection(db, row["company"], value, lock_baseline(db, row, task, active))
        hole_import.check_sources(db, row["id"], value["holes"])
        hole_import.check_sources(db, row["id"], value.get("lastHoleRemoval", {}).get("holes", []))
        if draft_base == current:
            cabinet.check_linked_removals(db, active, hole_checks.active(value), workspace=task is None)
        # Never trust a revision supplied by the client. A prior draft or approved assembly takes priority.
        previous = json.loads(active["payload"]).get("assembly", []) if active else []
        saved = json.loads(row["draft"]) if row["draft"] else {}
        if task is None and value["model"] in ("AE-101", "AE-202"):
            import mount_adaptations
            mount_adaptations.pin_draft(db, row["company"], saved, value)
        prior = saved.get("_mountRules", [])
        pins = material_catalog.fittings.pin_rules(db,row["company"],value["parts"],previous,prior)
        if pins:
            value["_mountRules"] = pins
    # A late save may retain the edit under its original drawing. Generation separately checks the live basis.
    db.execute(
        """UPDATE engineering_model_projects SET draft=?,draft_base=?,draft_version=draft_version+1,saved_at=?
           WHERE id=?""",
        (encoded(value) if value is not None else None, encoded(draft_base) if draft_base else None,
         engineering.timestamp(), row["id"]),
    )
    updated = db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (row["id"],)).fetchone()
    return draft_state(updated, current)


def check_sent_draft(db, task, member, value):
    row = sales_project(db, task, member)
    need(row and row["draft"] and type(value) is int and value == row["draft_version"],
         "暂存草稿已更新，请重新打开后送审。", 409)
    active = active_model(db, row, task)
    current = basis(task, active)
    need(json.loads(row["draft_base"]) == current, "当前生效配置已改变，请核对后再送审。", 409)
    saved = json.loads(row["draft"])
    _, plate_review = validate_manual_plates(db, row, task, dict(saved, holes=hole_checks.active(saved)), active)
    return row, plate_review


def clear_draft(db, row):
    db.execute(
        """UPDATE engineering_model_projects SET draft=NULL,draft_base=NULL,draft_version=draft_version+1,saved_at=?
           WHERE id=? AND draft_version=? AND draft IS NOT NULL""",
        (engineering.timestamp(), row["id"], row["draft_version"]),
    )


def editable_sales(db, task):
    return (task["state"] == "working" and not changes.open_change(db, task))


def plate_reviews(db, row):
    return cabinet.previews(db, row["id"], plate_review=True) if row else []


def matching_plate_specs(preview, draft):
    if not preview:
        return False
    spec = cabinet.preview_summary(preview)
    core = (draft.get("fixingSettings") or {}).get("structure")
    layout = spec.get("structurePlan")
    if core and (not layout or any(layout["config"][k] != core[k] for k in ae_structure.DEFAULT)):
        return False
    if (core or {}).get("mounting") != (layout or {}).get("config",{}).get("mounting"):
        return False
    requested = (core or {}).get("panels", ae_panels.DEFAULT)
    saved = (layout or {}).get("config", {}).get("panels", ae_panels.DEFAULT)
    if core and requested["brace"] != saved["brace"]:
        return False
    if any(requested.get(k) != saved.get(k) for k in ("braceVariant", "braceDisabled")):
        return False
    if layout and any(spec["sheetStock"].get(k, {}).get("thickness") != draft["sheetStock"].get(k, {}).get("thickness")
                      for k in stock.STOCK_KEYS):
        return False
    return (spec["model"] == draft["model"] and spec["doorHinge"] == draft["doorHinge"]
            and spec["dimensions"] == cabinet.dimensions(draft["dimensions"]))


def start_plate_review(db, row, task, version, exchange):
    need(row and row["draft"] and type(version) is int and version == row["draft_version"],
         "工程草稿已更新，请重新载入后预览板面。", 409)
    need(task is None or editable_sales(db, task), "当前销售交接仅可回查孔位。", 409)
    active = active_model(db, row, task)
    need(json.loads(row["draft_base"]) == basis(task, active), "当前工程修订已变化，请重新核对。", 409)
    draft = json.loads(row["draft"])
    reviews = plate_reviews(db, row)
    latest = reviews[0] if reviews else None
    if matching_plate_specs(active, draft) or (latest and latest["state"] != "failed" and matching_plate_specs(latest, draft)):
        return
    original = cabinet.cabinet_specs(task) if task is not None else (cabinet.preview_summary(active) if active else cabinet.cabinet_specs(None,json.loads(row["initial"])))
    sheet = stock.requested(db, row["company"], draft["sheetStock"], original["sheetStock"])
    dims = cabinet.dimensions(draft["dimensions"])
    specs = {"kind": "cabinet", "model": draft["model"], **stock.proposal(sheet, original, independent=task is None),
             "doorHinge": hinge(draft["model"], draft["doorHinge"], required=True), **dims}
    proposal = cabinet.cabinet_specs(None, specs)
    payload = cabinet.prepared_model(row["id"], str(version), proposal, dims, [], [],
                                     latest["revision"] if latest else 0, verify_stock=True)
    config = draft.get("fixingSettings") or {}
    active_layout = cabinet.preview_summary(active).get("structurePlan") if active else None
    if "structure" in config or active_layout or not active or "lockPlan" in json.loads(active["payload"]):
        payload["parameters"].update(lockMachining=1, _blankDoor=True, lockHoleIds=[],
                                     openingGeometry=openings.MATERIAL_INTERSECTION)
        # A bare-board review must share the formed plate, without adding accessory holes.
        settings = ae_fixings.options(config or ae_fixings.DEFAULT)
        if "structure" not in settings and active_layout and original["model"] == draft["model"]:
            settings["structure"] = active_layout["config"]
        core = settings.get("structure", {})
        bare = {}
        if "panels" in core:
            panels = core["panels"]
            bare = dict(ae_panels.DEFAULT, brace=panels["brace"])
            if "braceVariant" in panels:
                bare.update(braceVariant=panels["braceVariant"], braceRevision=panels["braceRevision"])
            if panels.get("braceDisabled"):
                bare["braceDisabled"] = True
            settings["structure"]=dict(core,panels=bare)
        if any(k in core for k in ("controls","entry","fastening")):
            settings["structure"]={k:v for k,v in settings["structure"].items() if k not in ("controls","entry","fastening")}
        plate = dict(spec=dict(model=draft["model"], hinge=specs["doorHinge"], thickness=proposal["thickness"], **dims),
                     linkage={"settings":{}}, rows=[])
        if bare.get("braceVariant") and not bare.get("braceDisabled"):
            # Resolve the same registered pair and automatic lock-side datum as
            # the assembly. Only carry the lock identity, never its drillings.
            current = preview_assembly(db, row["company"], row["member"], row["sales_task"] or row["id"], draft)
            layout = current.get("structurePlan", {})
            for key in ("doorBraceRule", "lockBraceRule"):
                if key in layout:
                    plate[key] = layout[key]
            plate["rows"] = [r for r in current["rows"] if not r.get("depth") and r.get("code") in ae_panels.KNOWN]
        ae_structure.apply(payload, plate, settings, False)
    cabinet.queue_model(db, row["id"], payload, exchange, reviews, plate_review=True)


def validate_manual_plates(db, row, task, draft, active):
    holes = [hole for hole in draft["holes"] if "manualPlacement" in hole and hole["face"] != "inner"]
    inner = [h for h in draft["holes"] if h.get("manualPlacement") and h["face"] == "inner"]
    if inner:
        face = next(iter(with_inner_face({}, draft).get("faces", [])), None)
        need(face and all(h["manualPlacement"]["board"] == openings.manual_board(face, draft["model"],draft["doorHinge"])
                          for h in inner), "请核对内门板的手动孔位。", 409)
    temporary = not matching_plate_specs(active, draft)
    if not holes and not (temporary and any(h.get("sourceId") and h["face"] != "inner" for h in draft["holes"])):
        return None, None
    shown = active
    if temporary:
        shown = next((item for item in plate_reviews(db, row)
                      if item["state"] == "ready" and matching_plate_specs(item, draft)), None)
    need(shown and shown["state"] == "ready", "柜体规格已变化，请先预览新规格板面并核对手动孔位。", 409)
    mesh_data = cabinet.mesh_bytes(db, shown["task_id"], shown["revision"], workspace=task is None,
                                   plate_review=temporary)
    mesh = json.loads(mesh_data)
    faces = {face["id"]: face for face in mesh.get("faces", [])}
    check = [hole["id"] for hole in holes if hole["face"] not in faces or hole["manualPlacement"]["board"]
             != openings.manual_board(faces[hole["face"]], draft["model"], draft["doorHinge"])]
    need(not check, "请先核对新板面上的手动孔位 " + "、".join(check) + "。", 409)
    review = {"subject": shown["task_id"], "revision": shown["revision"]} if temporary else None
    return mesh_data, review


def hole_geometry_revision(db, row, task, data):
    if task is not None:
        need(editable_sales(db, task), "当前销售交接仅可回查孔位。", 409)
    active = active_model(db, row, task)
    revision = data.get("geometryRevision")
    use_draft = data.get("draftGeometry")
    need(type(revision) is int and type(use_draft) is bool, "板面来源无效。")
    shown = active
    if data.get("plateReview") is True:
        reviews = plate_reviews(db, row)
        need(reviews and reviews[0]["revision"] == revision and reviews[0]["state"] == "ready"
             and row["draft"] and json.loads(row["draft_base"]) == basis(task,active)
             and matching_plate_specs(reviews[0],json.loads(row["draft"])),
             "临时板面已更新，请重新核对本版板面。",409)
        return active, reviews[0], False
    if use_draft and task is not None:
        shown = next((preview for preview in cabinet.previews(db, row["id"], workspace=True)
                      if preview["revision"] == revision and preview["state"] == "ready"), None)
    need(shown and shown["state"] == "ready" and shown["revision"] == revision,
         "请先生成整柜三维，再按实际板面导入孔组。", 409)
    return active, shown, use_draft or task is None


def hole_import_geometry(db, row, task, data):
    active, shown, workspace = hole_geometry_revision(db, row, task, data)
    version = data.get("draftVersion")
    need(row["draft"] and type(version) is int and version == row["draft_version"]
         and json.loads(row["draft_base"]) == basis(task, active), "工程草稿已更新，请重新载入后再导入。", 409)
    draft = json.loads(row["draft"])
    need(matching_plate_specs(shown, draft),
         "柜体规格已变更，请先生成与当前规格一致的模型。", 409)
    mesh = json.loads(cabinet.mesh_bytes(db, shown["task_id"], shown["revision"], workspace=workspace, plate_review=data.get("plateReview") is True))
    return draft, with_inner_face(mesh, draft)


def hole_datum(db, row, task, data):
    action, face_id = data.get("action"), data.get("face")
    need(action in ("read", "lock", "unlock") and face_id in openings.FACES, "板面基准请求无效。")
    project = row["id"]
    previous = hole_import.fixed_datum(db, project, face_id)
    drawing = hole_import.source(db, project, data["sourceId"]) if "sourceId" in data else None
    if action == "read" and previous is None:
        return hole_import.datum_status(None, drawing, None)
    _, shown, workspace = hole_geometry_revision(db, row, task, data)
    mesh = json.loads(cabinet.mesh_bytes(db, shown["task_id"], shown["revision"], workspace=workspace, plate_review=data.get("plateReview") is True))
    mesh = with_inner_face(mesh, json.loads(row["draft"] or "{}"))
    face = next((face for face in mesh.get("faces", []) if face["id"] == face_id), None)
    need(face, "当前模型没有该加工面。", 409)
    return hole_import.update_datum(db, project, face_id, drawing, hole_import.surface_key(mesh, face), data, previous)


def start_hole_import(db, row, task, data, exchange):
    face = data.get("face")
    need(face in openings.FACES, "请选择可加工的板面。")
    _, mesh = hole_import_geometry(db, row, task, data)
    need(any(board.get("id") == face for board in mesh.get("faces", [])), "当前模型没有该加工面。", 409)
    if "sourceId" in data:
        return hole_import.bind_face(db, row["id"], face, data["sourceId"])
    return hole_import.start(db, row["id"], face, data, exchange)


def hole_import_roles(db, row, task, data):
    _, shown, workspace = hole_geometry_revision(db, row, task, data)
    mesh = json.loads(cabinet.mesh_bytes(db, shown["task_id"], shown["revision"], workspace=workspace, plate_review=data.get("plateReview") is True))
    mesh = with_inner_face(mesh, json.loads(row["draft"] or "{}"))
    return hole_roles.classify(hole_import.ready_geometry(db, row["id"], data.get("sourceId")), mesh.get("faces", []))


def apply_hole_batch(db, row, task, data):
    draft, mesh = hole_import_geometry(db, row, task, data)
    proposed = data.get("holes")
    need(isinstance(proposed, list) and proposed and len(draft["holes"]) + len(proposed) <= hole_checks.DRAFT_LIMIT,
         "请选择已暂存的孔组。每个工程草稿最多保存 500 个孔位。")
    need(all(isinstance(hole, dict) and "sourceId" in hole for hole in proposed), "孔组缺少对应的原图。")

    used = {int(hole["id"][1:]) for hole in draft["holes"]}
    number = max(used, default=0)
    numbered = []
    for hole in proposed:
        number = number % 9999 + 1
        while number in used:
            number = number % 9999 + 1
        used.add(number)
        numbered.append({**hole, "id": f"H{number}"})
    added = openings.normalize(numbered, keep_source=True, limit=hole_checks.DRAFT_LIMIT)
    openings.validate_faces(mesh, added)

    reverse_faces = {face["id"] for face in mesh.get("faces", [])
                     if draft["doorHinge"] == "right" and (face.get("uAxis") or [0])[0] < 0}
    sources = {}
    for raw, hole in zip(proposed, added):
        source = hole["sourceId"]
        if source not in sources:
            drawing = hole_import.ready_geometry(db, row["id"], source)
            roles = hole_roles.classify(drawing, mesh.get("faces", []))
            sources[source] = ({shape["id"]: shape for shape in drawing["holes"]}, set(roles["frames"]), set(roles["review"]))
        candidates, frames, review = sources[source]
        contour = raw.get("sourceContourId")
        need(type(contour) is int and contour in candidates, "孔组缺少可核对的原图轮廓。请重新选孔。")
        candidate = candidates[contour]
        need(contour not in frames and not candidate.get("reference"), "板框和参考线只能用于定位。请重新选孔。")
        needs_review = (contour in review or candidate.get("reviewReason")
                        or (candidate.get("crossLayerEdges") and candidate["type"] == "profile"))
        need(not needs_review or raw.get("confirmedOpening") is True, "请先确认该轮廓用作开口。")
        scale = raw.get("sourceScale")
        need(hole_roles.matches_source(candidate, hole, scale), "开口形状与原图轮廓不符。请重新核对。")
        openings.check_source_placement(candidate, hole, scale, reverse_u=hole["face"] in reverse_faces)

    # Source associations and the draft advance together in the caller's transaction.
    for face, source in dict.fromkeys((hole["face"], hole["sourceId"]) for hole in added):
        hole_import.bind_face(db, row["id"], face, source)
    value = {**draft, "holes": [*draft["holes"], *added],
             "lastHoleGroup": [hole["id"] for hole in added], "lastHoleRemoval": None}
    return save_draft(db, row, task, {"version": data["draftVersion"], "base": json.loads(row["draft_base"]), "value": value})


def draft_inputs(db, row, task, active, draft):
    baseline = json.loads(active["payload"]) if active else {}
    orig = cabinet.cabinet_specs(task) if task is not None else cabinet.cabinet_specs(None, json.loads(row["initial"]))
    if task is None and active:
        orig = cabinet.preview_summary(active)
    sheet = stock.requested(db, row["company"], draft["sheetStock"], orig["sheetStock"])
    dims = cabinet.dimensions(draft["dimensions"])
    packet = engineering.configuration_packet(task) if task is not None else order_model.packet(row, active, baseline)
    specs = {"kind": "cabinet", "model": draft["model"], **stock.proposal(sheet, orig, independent=not packet and task is None),
             "doorHinge": hinge(draft["model"], draft["doorHinge"], required=True), **dims}
    if task is not None or packet.get("orderModel"):
        sales_door_lock.apply_choice(specs, orig)
    proposal = cabinet.cabinet_specs(None, specs)
    source_parts = assembly.source_parts(db, task) if task is not None else []
    previous = baseline.get("assembly")
    parts = draft["parts"]
    if task is None and draft["model"] in ("AE-101", "AE-202"):
        parts = ae_fixings.ae_lifting.sync_parts(db, row["company"], parts, dims["depth"])
    selected = assembly.selections(db, row, source_parts, previous, parts, saved_draft=True)
    if packet.get("salesAssembly"):
        selected = sales_assembly.sync_parts(db, row["company"], selected, packet["materialBom"], dims["depth"])
    assembly.check_lock_selection(db, row["company"], dict(draft, parts=selected),
                                  lock_baseline(db, row, task, active))
    if task is None and draft["model"] in ("AE-101", "AE-202"):
        import mount_adaptations
        same = orig.get("model") == specs["model"] and orig.get("doorHinge") == specs["doorHinge"]
        saved = json.loads(row["draft"]) if row["draft"] else {}
        limits = mount_adaptations.saved_limits(saved, specs)
        mount_adaptations.check_draft(db, row["company"], specs, selected, draft, limits,
                                      (previous or []) if same else (), baseline if same else None)
    for part in selected:
        if ae_fixings.ae_outfit.cabinet_install(part, draft["model"]):
            need(task is None, "本柜试装仅用于独立工程，不能直接写入报价交接。")
    # Resolve archived rules from the server copy for both live preview and the final CAD job.
    if selected:
        prior = json.loads(row["draft"]).get("_mountRules", []) if "draft" in row.keys() and row["draft"] else []
        pins = material_catalog.fittings.pin_rules(db,row["company"],selected,previous or [],prior)
        versions = {(key,v):r for key,v,r in pins}
        for part in selected:
            if pinned := versions.get((part["id"],part["version"])):
                part["mountRevision"] = pinned
    return baseline, orig, dims, proposal, selected


def sales_revision(db, source, original, packet, proposal, parts, draft, overrides, policy):
    assembly.check_sales_options(draft.get("assemblyOptions"), draft.get("fixingSettings"), packet["materialBom"])
    return sales_assembly.engineering_revision(
        db, source["company"], proposal, original, packet["materialBom"], parts,
        fixing=draft.get("fixingSettings"), hinges=draft.get("hingeSettings"), locks=overrides, policy=policy,
        order_model=bool(packet.get("orderModel")))


def preview_assembly(db, company, member, reference, data):
    """Resolve unsaved edits against the same project and stock as generation, without a CAD job."""
    row, task = find(db, company, member, reference)
    need(isinstance(data, dict), "请先选择工程规格。")
    draft = clean_draft({k: data.get(k) for k in ("model", "dimensions", "doorHinge", "sheetStock", "parts", "assemblyOptions", "fixingSettings")})
    overrides = ae_lockcuts.options(data.get("lockRules"))
    draft["holes"] = openings.normalize(data.get("holes", []), limit=hole_checks.DRAFT_LIMIT)
    draft.update(hole_checks.settings(data.get("holeReview"), draft["holes"]))
    draft.update(hole_checks.assembly_review(data.get("fitReview")))
    manual = hole_checks.active(draft)
    active = active_model(db, row, task)
    _, _, _, proposal, parts = draft_inputs(db, row if row is not None else task, task, active, draft)
    material_catalog.validate_parts(db, company, proposal, [p for p in parts if not p.get("cabinetMount")],
                                    independent=task is None)
    original = {}
    packet = engineering.configuration_packet(task) if task is not None else order_model.packet(row, active)
    if packet.get("orderModel"):
        original = packet["orderModel"]
    elif packet.get("materialBom"):
        original = json.loads(changes.line_record(db, task)["fields"])
    policy = editions.project(db, company, editions.active_sheet(row, task, active, packet), data.get("mountUpdates"))
    if packet.get("salesAssembly"):
        draft["hingeSettings"] = ae_hinges.options(data.get("hingeSettings"))
        sheet, _ = sales_revision(db, task or row, original, packet, proposal, parts, draft, overrides, policy)
    else:
        fields = quote_bom.engineering_fields(proposal, original)
        need(not data.get("assemblyOptions") or task is None or original.get("materialBom"), "原交接没有物料清单，无法更改标配。")
        sheet = quote_bom.engineering_revision(db, company, reference, fields, original, parts, member, None,
                                               mount_policy=policy, assembly_options=data.get("assemblyOptions"),
                                               lock_rules=overrides, hinge_settings=ae_hinges.options(data.get("hingeSettings")),
                                               fixing_settings=ae_fixings.options(data.get("fixingSettings")))
    if task is not None and not original:
        sheet = ae_lockcuts.selected_only(sheet, parts)
        sheet.pop("hingePlan", None)
        ae_fixings.attach(sheet, data.get("fixingSettings"), structure=False)
        sheet.pop("structurePlan", None)
    with hole_checks.checking(proposal, draft, preview=True) as audit:
        if sheet.get("structurePlan") and (original or task is None):
            config = ({"structure":sheet["structurePlan"]["config"]} if packet.get("salesAssembly")
                      else ae_fixings.options(data.get("fixingSettings")) or {"structure":sheet["structurePlan"]["config"]})
            sheet = dict(sheet, rows=[dict(r) for r in sheet["rows"]])
            ae_structure.attach(sheet, config, manual, proposal["sheetStock"])
        if sheet.get("fixingPlan"):
            sheet = dict(sheet, fixingPlan=ae_fixings.plan(sheet, manual, sheet["fixingPlan"]["settings"], proposal["sheetStock"]))
        if sheet.get("hingePlan"):
            sheet = dict(sheet, hingePlan=ae_hinges.review(sheet["hingePlan"], sheet["spec"], draft["sheetStock"],
                                                          ae_hinges.options(data.get("hingeSettings")), sheet.get("structurePlan")))
        sheet = dict(sheet,lockPlan=ae_lockcuts.plan(sheet,parts,overrides,manual))
        ae_panels.attach(sheet,manual,parts)
        if sheet.get("fixingPlan",{}).get("innerDoor"):
            ae_fastening.attach(sheet, manual, parts)
        from fitting_models import review
        review(sheet,parts,audit=audit)
    answer = quote_bom.for_technical(sheet)
    if (task is None or original.get("materialBom")) and draft["model"] in ("AE-101", "AE-202"):
        # Only root slots actually supplied by this cabinet's stock calculation.
        # Keep commercial data and the catalogue admission decision separate.
        answer["stockChoices"] = [
            {k: r[k] for k in ("id", "code", "name", "unit", "perUnit", "modelVersion") if k in r}
            for r in sheet.get("baseline", ())
            if not r["depth"] and r.get("standard") and r["source"] != "关联"
            and not any(r.get(k) for k in ("lockFollower", "innerFollower", "companions", "rod"))
        ]
    if task is None or original:
        offers = editions.offers(db, company, sheet)
        if offers:
            answer["mountOffers"] = offers
        past = editions.previous(db, company, sheet)
        if past:
            answer["mountPrevious"] = past
    if audit.gaps:
        answer["fitFindings"] = list(audit.gaps.values())
    if audit.rows:
        answer["holeFindings"] = list(audit.rows.values())
    for part in parts:
        if part.get("cabinetMount"):
            answer["reviewPlate"] = ae_fixings.ae_outfit.review_plate(sheet, part["id"])
            answer["trialIssues"] = ae_fixings.ae_outfit.installation_check(answer, part["id"])
    return answer


def generate(db, row, task, version, exchange, standard_parts, *, confirmation=None):
    need(type(version) is int and version > 0, "请选择已保存的工程草稿。")
    if task is not None:
        need(editable_sales(db, task), "当前销售交接仅可查看三维。", 409)
    items = cabinet.previews(db, row["id"], workspace=True)
    newest = items[0] if items else None
    if newest and newest["state"] != "failed" and json.loads(newest["payload"]).get("draftVersion") == version:
        return
    need(row["draft"] and row["draft_version"] == version, "草稿已更新，请重新载入后生成。", 409)
    active = active_model(db, row, task)
    base = basis(task, active)
    need(json.loads(row["draft_base"]) == base, "当前工程基线已更新，请核对后再生成。", 409)

    draft = json.loads(row["draft"])
    baseline, orig, dims, proposal, selected = draft_inputs(db, row, task, active, draft)
    parts = assembly.placement(task if task is not None else row, proposal, dims, selected, local=task is None, db=db,
                               boxes=(draft.get("fixingSettings") or {}).get("structure", {}).get("fastening", {}).get("boxes", ()))
    material_catalog.validate_parts(db, row["company"], proposal, [p for p in parts if not p.get("cabinetMount")],
                                    independent=task is None)
    holes = hole_checks.active(draft)
    need(len(holes) <= hole_checks.CAD_LIMIT, "本次加工超过 300 孔，请停用部分孔位后继续。")
    cabinet.check_linked_removals(db, active, holes, workspace=task is None)
    if any("manualPlacement" not in hole and hole["face"] != "inner" for hole in holes):
        need((orig["model"], orig["doorHinge"]) == (proposal["model"], proposal["doorHinge"]),
             "变更柜型或门向时，请先核对并清除旧板面孔位。")
    base_mesh, _ = validate_manual_plates(db, row, task, dict(draft, holes=holes), active)
    if task is not None:
        engineering.download(db, task, engineering.summary(task)["originalFileId"])
    payload = cabinet.prepared_model(row["id"], str(version), proposal, dims, parts, holes,
                                     newest["revision"] if newest else 0, verify_stock=True)
    draft_fields = {"kind": "cabinet", "model": draft["model"], **dims}
    packet = engineering.configuration_packet(task) if task is not None else order_model.packet(row, active)
    if draft.get("assemblyOptions") and not packet.get("salesAssembly"):
        need(task is None or packet.get("materialBom"), "原交接没有物料清单，无法更改标配。")
        payload["assemblyOptions"] = draft["assemblyOptions"]
        identifiers = {v for a in draft["assemblyOptions"].get("actions", []) for k, v in a.items() if k in ("id", "target")}
        if identifiers:
            catalog = quote_bom.rules.inventory(db, row["company"])
            payload["choiceNames"] = {k: catalog[k]["name"] for k in sorted(identifiers) if k in catalog}
    overrides = draft.get("lockRules")
    if draft.get("mountUpdates"):
        payload["mountUpdates"] = draft["mountUpdates"]
    if packet.get("salesAssembly"):
        original = packet.get("orderModel") or json.loads(changes.line_record(db, task)["fields"])
        policy = editions.project(db, row["company"], editions.active_sheet(row, task, active, packet), draft.get("mountUpdates"))
        sheet, draft_fields = sales_revision(db, task or row, original, packet, proposal, parts, draft, overrides, policy)
        if packet.get("orderModel"):
            payload["_orderSelection"] = order_model.frozen_selection(draft_fields, revised=True)
        sales_door_lock.apply_choice(payload, draft_fields)
        payload["materialBom"] = quote_bom.for_technical(sheet)
    elif packet.get("materialBom"):
        original = json.loads(changes.line_record(db, task)["fields"])
        draft_fields = quote_bom.engineering_fields(proposal, original)
        sheet = quote_bom.engineering_revision(db, row["company"], task["line_id"], draft_fields,
                                               original, parts, row["member"], engineering.timestamp(), lock_rules=overrides,
                                               mount_policy=editions.project(db, row["company"], editions.active_sheet(row, task, active, original), draft.get("mountUpdates")),
                                               assembly_options=draft.get("assemblyOptions"),
                                               hinge_settings=draft.get("hingeSettings"),
                                               fixing_settings=draft.get("fixingSettings"))
        payload["materialBom"] = quote_bom.for_technical(sheet)
        draft_fields["materialBom"] = sheet
    elif task is None:
        fields = quote_bom.engineering_fields(proposal)
        sheet = quote_bom.engineering_revision(db, row["company"], row["id"], fields, {}, parts, row["member"],
                                               None, lock_rules=overrides, hinge_settings=draft.get("hingeSettings"),
                                               mount_policy=editions.project(db, row["company"], editions.active_sheet(row, task, active, {}), draft.get("mountUpdates")),
                                               assembly_options=draft.get("assemblyOptions"),
                                               fixing_settings=draft.get("fixingSettings"))
        if draft.get("assemblyOptions"):
            need(not sheet["warnings"], "请核对工程物料 BOM。" + " ".join(sheet["warnings"][:3]))
    else:
        sheet = ae_lockcuts.explicit(db, row["company"], payload)
    from mount_surfaces import guard_machining
    guard_machining(sheet)
    with hole_checks.checking(proposal, draft, model=True) as audit:
        ae_lockcuts.apply(payload, sheet, overrides,
                          managed=packet.get("salesAssembly") or "lockPlan" in sheet or "lockPlan" in baseline)
        ae_hinges.apply(payload, sheet, draft.get("hingeSettings"))
        ae_fixings.apply(payload, sheet, None if packet.get("salesAssembly") else draft.get("fixingSettings"))
        from fitting_models import review
        review(sheet,payload["assembly"],audit=audit)
        audit.archive(payload, draft)
    if task is None and sheet.get("spec", {}).get("model") in ("AE-101", "AE-202"):
        payload["materialBom"] = quote_bom.for_technical(sheet)
    if task is None and "fixingPlan" in sheet:
        payload["fixingRows"] = [r for r in quote_bom.for_technical(sheet)["rows"]
                                 if not r["depth"] and ae_fixings.kind(r)]
    if task is None and not packet.get("salesAssembly") and ("hingePlan" in sheet or "fixingPlan" in sheet):
        draft_fields["materialBom"] = sheet
    payload["positionPins"] = draft.get("positionPins", [])
    standard = standard_parts(draft_fields)
    if packet.get("salesAssembly"):
        standard = engineering.parts(draft_fields, standard)["standard"]
    payload.update(draftVersion=version, standardParts=standard)
    if task is None and active:
        need(newest["state"] != "queued", "当前模型正在生成，请等待完成。", 409)
        revision = active["revision"]
        differences = changes.differences(orig, proposal, baseline, payload, round_hole_measurements=True)
        review = [revision, payload]
        if not differences:
            import ae_sheet_bridge
            import engineering_drawings
            prior = engineering_drawings.prior_assembly_job(db, row, active, baseline)
            if prior is None:
                need(confirmation is None, "变更内容已更新，请返回编辑后重新核对。", 409)
                clear_draft(db, row)
                return {"state": "unchanged", "revision": revision}
            # A drawing-only revision must not substitute today's stock, BOM, holes or mounting rules.
            payload = json.loads(active["payload"])
            payload.update(draftVersion=version, source_version=str(version))
            payload["parameters"]["revision"] = f"V{newest['revision'] + 1:02}"
            review = [revision, payload, row["draft"], active["token"], prior["token"],
                      prior["model_hash"], prior["manifest"], ae_sheet_bridge.STYLE]
            if prior["upgrade"] == "projection":
                differences = [dict(label="二维投影与工艺核对", before="九张工程图合订本",
                                    after="补全门板下铰链管、技术要求和图签，统一待核并核对三维投影，沿用原装配和孔位")]
                review.extend([ae_sheet_bridge.PROJECTION_EDITION, prior["field_source"]])
            elif prior["upgrade"] == "parts":
                differences = [dict(label="零件图与整套打印", before="四张工程图合订本",
                                    after="补齐底板、围板、安装板、门板、弯角件五张 A3 零件图，沿用原装配和孔位")]
                review.extend([list(ae_sheet_bridge.BOOK_PARTS), prior["field_source"]])
            elif prior["upgrade"] == "position":
                differences = [dict(label="装配定位图版式", before="AZ-02、AZ-03 · 正视投影和整柜坐标表",
                                    after="门板装配与定位、箱体装配与定位改用 A3 横向自适应排版，沿用原装配和孔位")]
                review.extend([ae_sheet_bridge.POSITION_EDITION, prior["field_source"]])
            elif prior["upgrade"] == "adaptive":
                differences = [dict(label="工程图版式", before="四张工程图固定比例和位置",
                                    after="总装图、箱体焊接图、门板焊接图和顶板零件图改用 A3 横向自适应排版，沿用原装配和孔位")]
                review.extend([ae_sheet_bridge.FIELD_EDITION, prior["field_source"]])
            elif prior["upgrade"] == "field":
                differences = [dict(label="整柜装配图版式", before="AZ-01 · 装配明细同页",
                                    after="双主视图、六组详图、13 项明细和技术要求同页 · 沿用原装配和孔位")]
                review.extend([ae_sheet_bridge.FIELD_EDITION, prior["field_source"]])
            elif prior["upgrade"] == "installation":
                differences = [dict(label="整柜装配图版式", before="AZ-01 · 明细另查",
                                    after="A3 同页列出序号、名称、规格和数量 · 沿用原装配和孔位")]
                review.append(ae_sheet_bridge.INSTALLATION_EDITION)
            else:
                differences = [dict(label="总装图版式", before="A3 初版",
                                    after=f"A3 第 {ae_sheet_bridge.ASSEMBLY_EDITION} 版 · 沿用原装配和孔位")]
            if prior["upgrade"] not in ("adaptive", "position", "parts", "projection"):
                differences[0]["after"] += "，四张工程图同步自适应排版"
        # Bind approval to the exact normalized model input and archived baseline.
        token = sha256(encoded(review).encode()).hexdigest()
        if confirmation is None:
            return {"state": "confirm", "revision": revision, "differences": differences, "confirmation": token}
        need(confirmation == token, "变更内容已更新，请返回编辑后重新核对。", 409)
    if base_mesh is None and holes and active:
        base_mesh = cabinet.mesh_bytes(db, active["task_id"], active["revision"], workspace=task is None)
    cabinet.queue_model(db, row["id"], payload, exchange, items, workspace=True, base_mesh=base_mesh)


def revision_view(row, status, message, root):
    result = cabinet.preview_summary(row, status, message, mesh_root=root)
    result["draftVersion"] = json.loads(row["payload"]).get("draftVersion")
    return result


def local_bom(db, company, member, reference, revision):
    """Use the archived technical BOM. Older revisions retain their original preview behavior."""
    row, task = find(db, company, member, reference)
    need(task is None and type(revision) is int, "请选择本地工程的已生成版本。")
    source = next((v for v in cabinet.previews(db, row["id"], workspace=True)
                   if v["state"] == "ready" and v["revision"] == revision), None)
    need(source, "此工程版本尚未生成或已更新。", 409)
    spec = cabinet.preview_summary(source)
    need("body" in spec["sheetStock"], "该工程版本没有柜体用料记录，无法预览。")
    fields = quote_bom.engineering_fields(spec)
    payload = json.loads(source["payload"])
    if payload.get("materialBom"):
        return {**payload["materialBom"], "holeFindings": payload.get("holeFindings", []),
                "fitFindings": payload.get("fitFindings", [])}
    parts = payload.get("assembly", [])
    sheet = quote_bom.engineering_revision(db, company, row["id"], fields, {}, parts, member, None,
                                           assembly_options=payload.get("assemblyOptions"), hinge_settings=payload.get("hingeSettings"),
                                           lock_rules=payload.get("lockRules"),fixing_settings=payload.get("fixingSettings"))
    # Never present a recalculated template hole as a manufactured opening on an older revision.
    sheet["lockPlan"] = payload.get("lockPlan", [])
    ae_fixings.read_archive(sheet, payload)
    if "hingePlan" in payload:
        sheet["hingePlan"] = payload["hingePlan"]
    else:
        sheet.pop("hingePlan", None)
    return {**quote_bom.for_technical(sheet), "holeFindings": payload.get("holeFindings", []),
            "fitFindings": payload.get("fitFindings", [])}


def view(db, row, task, member, exchange, viewer_available, standard_parts, *, cad_root=None):
    reference = project_reference(db, row, task)
    root = f"{engineering.BASE}{PATH}/{reference['id']}/previews"
    worker = cabinet.worker_state(exchange)
    items = cabinet.previews(db, row["id"], workspace=True) if row is not None else []
    status, message = cabinet.synchronize(db, items[0] if items else None, exchange, worker,
                                         workspace=True, cad_root=cad_root)
    if items and items[0]["state"] == "queued":
        items = cabinet.previews(db, row["id"], workspace=True)
    previews = [revision_view(item, status if index == 0 else None, message if index == 0 else "", root)
                for index, item in enumerate(items)]
    job = previews[0] if previews else None
    if task is not None:
        result = changes.verification_view(db, task, member, exchange, viewer_available, standard_parts, cad_root=cad_root)
        current = {"taskVersion": result["task"]["version"], "revision": result["activeRevision"]}
        result["workingDraft"] = draft_state(row, current)
    else:
        active = next((item for item in previews if item["state"] == "ready"), None)
        if active and row["draft"] and active["draftVersion"] == row["draft_version"]:
            with db:
                clear_draft(db, row)
            row = db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (row["id"],)).fetchone()
            need(row, "未找到可打开的工程。", 404)
        result = {
            "task": None, "source": active or cabinet.cabinet_specs(None, json.loads(row["initial"])),
            "sourceParts": [], "previews": [item for item in previews if item["state"] == "ready"], "drawingVersions": [],
            "activeRevision": active["revision"] if active else None, "editable": True,
            "worker": worker, "viewerAvailable": viewer_available,
            "workingDraft": draft_state(row, {"taskVersion": None, "revision": active["revision"] if active else None}),
        }
        # Recompute the open draft in memory. Its stored version and prior archives are untouched.
        sync_draft_lifting(db, row, result["workingDraft"]["value"])
    reviews = plate_reviews(db, row)
    review = None
    if reviews:
        status, message = cabinet.synchronize(db, reviews[0], exchange, worker, plate_review=True, cad_root=cad_root)
        newest = plate_reviews(db, row)[0] if reviews[0]["state"] == "queued" else reviews[0]
        review = cabinet.preview_summary(newest, status, message, mesh_root=root.removesuffix("/previews") + "/plate-review")
    # Attach update hints only to the active response. Frozen payloads remain byte-for-byte intact.
    for preview in result.get("previews", []):
        if preview.get("revision") == result.get("activeRevision") and preview.get("materialBom"):
            offers = editions.offers(db, row["company"] if row else task["company"], preview["materialBom"])
            if offers:
                preview["materialBom"] = dict(preview["materialBom"], mountOffers=offers)
    return {**result, "project": reference, "workingPreview": job, "plateReview": review}
