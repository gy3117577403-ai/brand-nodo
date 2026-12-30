"""Generate and retain cabinet previews for a single engineering handoff."""

import gzip
import json
import math
import os
import re
import time
import uuid

import ae_lockcuts
import ae_controls
import ae_hinges
import ae_structure
import cad_runtime
import engineering_assembly as assembly
import material_catalog
import sales_assembly
import engineering_handedness as handedness
import engineering_handoff as engineering
import engineering_jobs as jobs
import engineering_opening_jobs as opening_jobs
import engineering_openings as openings
import engineering_stock as stock
import workspace_assets
from workspace_common import Problem, encoded, need

PREVIEWS = "engineering_cabinet_previews"
WORKSPACE_PREVIEWS = "engineering_project_previews"
PLATE_REVIEWS = "engineering_plate_reviews"


def preview_schema(table, parent):
    return f"""
CREATE TABLE IF NOT EXISTS {table}(
    task_id TEXT NOT NULL REFERENCES {parent}(id),
    revision INTEGER NOT NULL,
    token TEXT NOT NULL UNIQUE,
    payload TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('queued','ready','failed')),
    message TEXT NOT NULL DEFAULT '',
    mesh BLOB,
    created TEXT NOT NULL,
    PRIMARY KEY(task_id,revision)
);
"""


SCHEMA = preview_schema(PREVIEWS, "engineering_tasks")
DIMENSIONS = ("width", "depth", "height")
MODELS = {"AE-101": "single", "AE-202": "double"}
MAX_MESH_BYTES = 32 * 1024 * 1024


def number(value, label, low, high):
    try:
        amount = float(value)
    except (TypeError, ValueError, OverflowError):
        amount = math.nan
    need(type(value) in (int, float, str) and low <= amount <= high,
         f"{label}须在 {low:g} 至 {high:g} mm 之间。")
    return amount


def cabinet_specs(task, specs=None):
    specs = engineering.configuration_packet(task)["specs"] if specs is None else specs
    model = str(specs.get("model", "")).strip().upper()
    need(specs.get("kind") == "cabinet" and model in MODELS,
         "当前工程核对支持 AE-101 单开门和 AE-202 双开门。", 409)
    material = str(specs.get("material") or "").strip().upper()
    sheets = dict(specs.get("sheetStock") or {})
    mount = specs.get("mountMaterial")
    pending = bool(mount and not specs.get("cabinetMaterial") and not material and "body" not in sheets)
    if pending:
        # CAD still needs a wrap gauge. Its drawing stock is a preview default,
        # never a confirmed enclosure material or a face-price input.
        sheets["body"] = {"category": stock.DEFAULT_CATEGORIES["body"],
                          "thickness": stock.thickness(specs.get("thickness"), "body")}
    elif "body" not in sheets:
        category = stock.GRADES.get(material) or next(
            (key for key, label in stock.CATEGORIES.items() if label == material), None,
        )
        need(category, "当前明细的柜体材质需要在报价中确认。", 409)
        sheets["body"] = {
            "category": category, "grade": material if material in stock.GRADES else "",
            "thickness": stock.thickness(specs.get("thickness"), "body"),
        }
    result = {
        "dimensions": dimensions(specs),
        "model": model, "doorHinge": specs.get("doorHinge", "") if model == "AE-101" else "",
        **({"doorLock": specs["doorLock"]} if specs.get("doorLock") else {}),
        "material": "" if pending else sheets["body"].get("grade") or stock.CATEGORIES[sheets["body"]["category"]],
        **stock.selection(specs, sheets),
        "thickness": sheets["body"]["thickness"], "sheetStock": sheets,
    }
    materials, gauges = stock.model_parameters(result)
    result["boards"] = stock.rows(materials, gauges, sheets, double=model == "AE-202")
    return result


def dimensions(values):
    need(isinstance(values, dict), "请填写柜体尺寸。")
    return {key: number(values.get(key), label, 1, 10000)
            for key, label in zip(DIMENSIONS, ("柜宽", "柜深", "柜高"))}


def worker_json(path):
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def worker_state(exchange):
    if exchange is None:
        return "unconfigured"
    heartbeat = worker_json(exchange / "worker.json").get("time")
    return "online" if type(heartbeat) in (float, int) and abs(time.time() - heartbeat) < 25 else "offline"


def preview_table(workspace, plate_review):
    return PLATE_REVIEWS if plate_review else WORKSPACE_PREVIEWS if workspace else PREVIEWS


def previews(db, task_id, *, workspace=False, plate_review=False):
    table = preview_table(workspace, plate_review)
    return db.execute(
        f"""SELECT task_id,revision,token,payload,state,message,created
            FROM {table} WHERE task_id=? ORDER BY revision DESC""", (task_id,)
    ).fetchall()


def queue_file(folder, payload):
    folder.mkdir(exist_ok=True)
    request = folder / "request.json"
    if request.is_file():
        return
    temporary = folder / (uuid.uuid4().hex + ".tmp")
    temporary.write_text(payload, encoding="utf-8")
    os.replace(temporary, request)


def read_mesh(folder, status, payload):
    run = status.get("run", "")
    if (not isinstance(run, str) or not re.fullmatch(r"run-[0-9a-f]{32}", run)
            or status.get("files") != {"mesh": "mesh.json"}):
        raise ValueError("模型产物清单无效")
    target = (folder / run / "mesh.json").resolve(strict=True)
    if not target.is_relative_to(folder.resolve()) or not 0 < target.stat().st_size <= MAX_MESH_BYTES:
        raise ValueError("模型产物超出归档范围")
    raw = target.read_bytes()
    model = json.loads(raw)
    request = json.loads(payload)
    params = request["parameters"]
    expected = {key: params[key] for key in DIMENSIONS}
    if (not isinstance(model, dict) or model.get("dimensions") != expected
            or not isinstance(model.get("parts"), list) or not model["parts"]
            or not all(isinstance(part, dict) and part.get("vertices") and part.get("triangles")
                       for part in model["parts"])):
        raise ValueError("模型与工程规格不符")
    ae_hinges.verify_mesh(model, params)
    ae_structure.verify_mesh(model, params)
    ae_controls.verify_stay_header(model, request)
    assembly.verify_assembly_mesh(model["parts"], params.get("accessories", ()))
    openings.verify_cut_mesh(model, params.get("holes", ()),
                             material_intersection=openings.uses_material_intersection(params))
    actual = {h["id"]: h.get("cutStatus") for p in model["parts"] for h in p.get("holes", ())}
    if any(actual.get(key) != "through" for key in params.get("lockHoleIds", ())):
        raise ValueError("锁孔未完整贯穿，无法归档。")
    if any(actual.get(key) != "through" for key in params.get("fixingHoleIds", ())):
        raise ValueError("安装孔未完整贯穿，无法归档。")
    if request.get("verifyStock"):
        stock.verify_mesh(model, params)
    side = request.get("doorHinge", "")
    if side:
        handedness.orient(model, side)
        raw = encoded(model).encode()
    return gzip.compress(raw, compresslevel=4, mtime=0)


def synchronize(db, preview, exchange, worker, *, workspace=False, plate_review=False, cad_root=None):
    if not preview or preview["state"] != "queued" or exchange is None:
        return {}, ""
    parameters = json.loads(preview["payload"])["parameters"]
    material = openings.uses_material_intersection(parameters)
    folder = opening_jobs.job_folder(exchange, preview["token"]) if material else exchange / preview["token"]
    if material and not workspace and not plate_review and worker == "online" and not folder.exists():
        from cabinet_reuse import promote
        promote(db, preview, folder, opening_jobs.legacy_root(exchange, cad_root), read_mesh)
    status = worker_json(folder / "status.json")
    state = status.get("state")
    if state in ("done", "failed"):
        with jobs.claim_model(folder) as acquired:
            if not acquired:
                return {"state": "running", "stage": "核验并保存三维模型", "progress": 98}, ""
            mesh = None
            message = cad_runtime.failure(status, folder) if state == "failed" else ""
            if not message:
                if parameters.get("holes"):
                    message = openings.failure_message(status)
                elif status.get("issues"):
                    message = "装配校验未通过，请检查所选零件的安装位置和配合关系。"
                else:
                    message = "整柜模型计算失败，请检查建模任务记录。"
            if status.get("failure") == "cancelled":
                message = jobs.CANCELLED
            if state == "done" and not status.get("issues"):
                try:
                    mesh = read_mesh(folder, status, preview["payload"])
                    message = ""
                except ae_controls.StayInterference as exc:
                    message = str(exc)
                except (OSError, ValueError):
                    message = "计算产物不完整或规格不符，请重新生成。"
            with db:
                table = preview_table(workspace, plate_review)
                db.execute(
                    f"""UPDATE {table} SET state=?,message=?,mesh=?
                        WHERE task_id=? AND revision=? AND token=? AND state='queued'""",
                    ("ready" if mesh else "failed", message, workspace_assets.save(db, table, mesh),
                     preview["task_id"], preview["revision"], preview["token"]),
                )
            return {}, ""
    if worker == "online":
        try:
            if material:
                opening_jobs.launch(folder, opening_jobs.legacy_root(exchange, cad_root), exchange, preview["payload"])
            else:
                queue_file(folder, preview["payload"])
            jobs.observe(db, folder, "model", preview["task_id"], preview["revision"],
                         preview_table(workspace, plate_review), exchange, parameters,
                         lambda conn: synchronize(conn, preview, exchange, "offline", workspace=workspace,
                                                  plate_review=plate_review, cad_root=cad_root),
                         workspace=workspace)
        except OSError:
            return status, "计算目录暂不可写，等待连接恢复。"
        except ValueError as error:
            return status, str(error)
    label, percent = jobs.progress(folder, "model", status)
    return {**status, "stage": label, "progress": percent}, ""


def preview_summary(row, status=None, message="", *, mesh_root=None):
    payload = json.loads(row["payload"])
    params = payload["parameters"]
    model = "AE-101" if params["configuration"]["kind"] == "single" else "AE-202"
    sheets = payload.get("sheetStock", {})
    mesh_root = mesh_root or f"{engineering.BASE}/{row['task_id']}/cabinet"
    result = {
        "revision": row["revision"],
        "dimensions": {key: params[key] for key in DIMENSIONS},
        "state": row["state"],
        "message": row["message"] or message,
        "created": row["created"],
        "model": model, "doorHinge": payload.get("doorHinge", ""), "sheetStock": sheets,
        **stock.selection(payload),
        "boards": ae_structure.boards(stock.rows(params.get("materials", {}), params.get("thickness", {}),
                                                  sheets, double=model == "AE-202"),payload.get("structurePlan")),
        "parts": assembly.public_parts(payload["assembly"]) if "assembly" in payload else None,
        "standardParts": payload.get("standardParts"),
        **({"materialBom": payload["materialBom"]} if payload.get("materialBom") else {}),
        "holes": openings.with_sources(payload),
        **{k: payload[k] for k in ("doorLock", "fitReview", "fitFindings", "holeReview", "holeFindings", "suspendedHoles", "positionPins", "hingePlan", "hingeSettings", "structurePlan", "fixingPlan", "fixingSettings", "assemblyOptions") if k in payload},
        **({k: payload[k] for k in ("lockRules", "lockPlan")} if "lockPlan" in payload
           else {"templateHoles": ae_lockcuts.template_holes(params)}),
        "meshUrl": f"{mesh_root}/{row['revision']}/mesh" if row["state"] == "ready" else None,
    }
    if row["state"] == "failed" and row["message"] == jobs.CANCELLED:
        result["cancelled"] = True
    if row["state"] == "queued" and status and "token" in row.keys():
        result.update(jobId=jobs.public_id(row["token"]), progress=status.get("progress", 0), stage=status.get("stage"))
    if row["state"] == "queued" and status and status.get("state") == "running":
        result["state"] = "running"
    return result


def view(db, task, member, exchange, viewer_available, *, cad_root=None):
    original = cabinet_specs(task)
    worker = worker_state(exchange)
    items = previews(db, task["id"])
    status, message = synchronize(db, items[0] if items else None, exchange, worker, cad_root=cad_root)
    items = previews(db, task["id"])
    versions = db.execute(
        """SELECT t.id,t.packet,t.state FROM engineering_tasks t
           WHERE t.company=? AND t.quote_id=? AND t.line_id=? AND t.assignee=?
             AND (t.id=? OR EXISTS(SELECT 1 FROM engineering_cabinet_previews p WHERE p.task_id=t.id))
           ORDER BY t.input_revision DESC""",
        (task["company"], task["quote_id"], task["line_id"], member, task["id"]),
    )
    return {
        "task": engineering.view(db, task, member),
        "source": original,
        "sourceParts": assembly.public_parts(assembly.placement(
            task, original, original["dimensions"], assembly.source_parts(db, task), db=db, strict=False,
        )),
        "worker": worker,
        "viewerAvailable": viewer_available,
        "editable": task["state"] == "working",
        "previews": [preview_summary(row, status if index == 0 else None, message if index == 0 else "")
                     for index, row in enumerate(items)],
        "drawingVersions": [
            {"id": row["id"], "label": json.loads(row["packet"])["original"]["revisionLabel"],
             "historical": row["state"] == "superseded"}
            for row in versions
        ],
    }


def position_pins(value):
    need(isinstance(value, list) and len(value) <= 600 and
         all(isinstance(key, str) and 1 <= len(key) <= 180 and key.isprintable() for key in value),
         "请核对锁定位置的配件。")
    return sorted(set(value))


def prepare_preview(db, task, data, original, prior, previous_payload, *, verify_stock=False, keep_sources=False):
    requested = dimensions(data.get("dimensions"))
    source = assembly.source_parts(db, task)
    selected = assembly.selections(db, task, source, previous_payload.get("assembly"), data.get("parts"))
    packet = engineering.configuration_packet(task)
    if packet.get("salesAssembly"):
        selected = sales_assembly.sync_parts(db, task["company"], selected, packet["materialBom"], requested["depth"])
    assembly.check_lock_selection(db, task["company"], dict(original, parts=selected),
                                  previous_payload or dict(original, parts=source))
    parts = assembly.placement(task, original, requested, selected, db=db)
    material_catalog.validate_parts(db, task["company"], original, parts)
    previous_holes = openings.with_sources(previous_payload)
    holes = previous_holes if "holes" not in data else openings.normalize(data["holes"], keep_source=keep_sources)
    return prepared_model(task["id"], str(task["input_revision"]), original, requested, parts, holes, prior,
                          verify_stock=verify_stock)


def check_linked_removals(db, archived, holes, *, workspace=False):
    if not archived or archived["state"] != "ready":
        return
    previous = openings.normalize(openings.with_sources(json.loads(archived["payload"])))
    incoming = {hole["id"]: hole for hole in openings.normalize(holes, limit=500)}
    manual = json.loads(archived["payload"]).get("manualHolePlacements", {})
    changed = {hole["id"] for hole in previous if hole["id"] not in incoming
               or hole["id"] in manual and incoming[hole["id"]] != hole}
    if changed:
        mesh = json.loads(mesh_bytes(db, archived["task_id"], archived["revision"], workspace=workspace))
        locked = sorted(changed & openings.linked_holes(mesh))
        need(not locked, "孔位 " + "、".join(locked) + " 已关联装配，请在装配中调整。", 409)


def prepared_model(project_id, input_version, original, requested, parts, holes, prior, *, verify_stock):
    kind = MODELS[original["model"]]
    side = original["doorHinge"] if kind == "single" else ""
    need(kind != "single" or side in handedness.SIDES, "请确认单开门的铰链方向。", 409)
    material, gauges = stock.model_parameters(original)
    sources = {hole["id"]: hole["sourceId"] for hole in holes if "sourceId" in hole}
    contours = {hole["id"]: hole["sourceContourId"] for hole in holes if "sourceContourId" in hole}
    datums = {hole["id"]: hole["sourceDatum"] for hole in holes if "sourceDatum" in hole}
    manual = {hole["id"]: hole["manualPlacement"] for hole in holes if "manualPlacement" in hole}
    return {
        "operation": "preview", "quantity": 1,
        "source": "brand-nodo/" + project_id, "source_version": input_version,
        "assembly": parts, "doorHinge": side, "sheetStock": original["sheetStock"], "verifyStock": verify_stock,
        **({"doorLock": original["doorLock"]} if original.get("doorLock") else {}),
        **stock.selection(original),
        **({"holeSources": sources} if sources else {}),
        **({"holeSourceContours": contours} if contours else {}),
        **({"holeSourceDatums": datums} if datums else {}),
        **({"manualHolePlacements": manual} if manual else {}),
        "parameters": {
            **requested, "revision": f"V{prior + 1:02}",
            "configuration": {"kind": kind, "version": 2, "seam": 5, "templateId": f"AE-{kind.upper()}-02"},
            "holes": openings.normalize(holes), "accessories": assembly.cad_accessories(parts),
            **({"openingGeometry": openings.MATERIAL_INTERSECTION} if holes else {}),
            "materials": material, "thickness": gauges,
        },
    }


def queue_preview(db, task, payload, exchange, items, *, base_revision=None, base_mesh=None):
    engineering.download(db, task, engineering.summary(task)["originalFileId"])
    return queue_model(db, task["id"], payload, exchange, items, base_revision=base_revision, base_mesh=base_mesh)


def queue_model(db, project_id, payload, exchange, items, *, workspace=False, plate_review=False, base_revision=None, base_mesh=None):
    latest = items[0] if items else None
    need(not latest or latest["state"] != "queued", "当前模型正在生成，请等待完成。", 409)
    problem = cad_runtime.problem()
    need(not problem, problem, 503)
    need(worker_state(exchange) == "online", "CAD 计算进程未连接，请在连接后重试。", 503)
    params = payload["parameters"]
    # The inner leaf is part of the accessory assembly, not the enclosure CAD blank.
    holes = [h for h in openings.with_sources(payload) if h["face"] != "inner"]
    if holes:
        if base_mesh is None:
            base = next((item for item in items if item["state"] == "ready"
                         and (base_revision is None or item["revision"] == base_revision)), None)
            need(base, "请先生成整柜三维，再按实际板面定位孔位。", 409)
            base_mesh = mesh_bytes(db, project_id, base["revision"], workspace=workspace)
        mesh = json.loads(base_mesh)
        openings.validate_faces(mesh, holes)
    revision = (latest["revision"] if latest else 0) + 1
    params["revision"] = f"V{revision:02}"
    table = preview_table(workspace, plate_review)
    db.execute(
        f"""INSERT INTO {table}(task_id,revision,token,payload,state,created)
            VALUES(?,?,?,?,'queued',?)""",
        (project_id, revision, uuid.uuid4().hex, encoded(payload), engineering.timestamp()),
    )
    return revision


def submit(db, task, data, exchange):
    need(task["state"] == "working", "此图版仅供回查。请从当前技术待办生成模型。", 409)
    items = previews(db, task["id"])
    latest = items[0] if items else None
    prior = latest["revision"] if latest else 0
    previous = json.loads(latest["payload"]) if latest else {}
    proposed = prepare_preview(db, task, data, cabinet_specs(task), prior, previous)
    params = proposed["parameters"]
    old = previous.get("parameters", {})
    keys = (*DIMENSIONS, "materials", "thickness", "holes", "configuration")
    if (latest and latest["state"] != "failed" and all(params[key] == old.get(key) for key in keys)
            and proposed["assembly"] == previous.get("assembly", [])
            and proposed["doorHinge"] == previous.get("doorHinge", "")):
        return
    need(type(data.get("revision")) is int and data["revision"] == prior,
         "工程配置已经更新，请重新载入后再生成。", 409)
    queue_preview(db, task, proposed, exchange, items)


def display_mesh(db, task_id, revision, root, *, workspace=False):
    # Viewer-only geometry does not enter hole extraction, material takeoff or drawing downloads.
    raw = mesh_bytes(db, task_id, revision, workspace=workspace)
    table = preview_table(workspace, False)
    row = db.execute(f"SELECT payload FROM {table} WHERE task_id=? AND revision=?", (task_id, revision)).fetchone()
    payload = json.loads(row["payload"])
    parts = payload.get("assembly", [])
    entry = payload.get("structurePlan",{}).get("entry",{})
    if not entry.get("standard") and not any(p.get("trialFit") for p in parts):
        return raw
    try:
        model = material_catalog.fittings.preview_mesh(json.loads(raw), parts, root, payload.get("lockPlan", []),
                                                       payload.get("structurePlan"))
        if entry.get("standard"):
            from ae_formed_entry import add_layers
            add_layers(model,entry)
        return encoded(model).encode()
    except (OSError, ValueError, TypeError, IndexError, KeyError) as exc:
        raise Problem(409, "未能匹配本版试装网格，请核对原物料模型。") from exc


def mesh_bytes(db, task_id, revision, *, workspace=False, plate_review=False):
    table = preview_table(workspace, plate_review)
    row = db.execute(
        f"""SELECT mesh FROM {table}
           WHERE task_id=? AND revision=? AND state='ready'""", (task_id, revision)
    ).fetchone()
    need(row and row["mesh"], "该工程版本的三维尚未归档。", 404)
    try:
        return gzip.decompress(row["mesh"])
    except (OSError, EOFError):
        raise Problem(500, "该工程版本的三维归档无法读取。") from None
