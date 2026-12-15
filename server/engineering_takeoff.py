"""Archive sheet and coating measurements against one immutable CAD revision."""

import gzip
import hashlib
import json
import math
import os
import re
import uuid
from xml.etree import ElementTree

import ae_lockcuts
import engineering_cabinet as cabinet
import engineering_changes as changes
import engineering_handedness as handedness
import engineering_handoff as engineering
import engineering_opening_jobs as opening_jobs
import engineering_openings as openings
from workspace_common import Problem, encoded, need


TAKEOFFS = "engineering_cabinet_takeoffs"
WORKSPACE_TAKEOFFS = "engineering_project_takeoffs"


def takeoff_schema(table, previews):
    return f"""
CREATE TABLE IF NOT EXISTS {table}(
    task_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    model_token TEXT NOT NULL,
    mesh_sha256 TEXT NOT NULL,
    sheet_token TEXT NOT NULL,
    coating_token TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('queued','ready','failed')),
    message TEXT NOT NULL,
    created TEXT NOT NULL,
    summary TEXT,
    flats BLOB,
    PRIMARY KEY(task_id,revision),
    FOREIGN KEY(task_id,revision) REFERENCES {previews}(task_id,revision)
);
"""


SCHEMA = takeoff_schema(TAKEOFFS, cabinet.PREVIEWS)
PLATES = ("wrap", "top", "bottom", "door", "door_right", "mount", "brace")
SIDES = ("outer", "inner", "other")
OPERATIONS = (("sheet_token", "sheet_usage", "板料展开"), ("coating_token", "coating_geometry", "喷涂取量"))
MAX_RESULT_BYTES = 8 * 1024 * 1024
MAX_FLAT_BYTES = 2 * 1024 * 1024
SVG = "{http://www.w3.org/2000/svg}"


def lookup(db, task_id, revision, *, workspace=False):
    table = WORKSPACE_TAKEOFFS if workspace else TAKEOFFS
    return db.execute(
        f"SELECT * FROM {table} WHERE task_id=? AND revision=?", (task_id, revision),
    ).fetchone()


def require_model(db, task, revision, *, workspace=False):
    table = cabinet.WORKSPACE_PREVIEWS if workspace else cabinet.PREVIEWS
    model = db.execute(
        f"SELECT state FROM {table} WHERE task_id=? AND revision=?", (task["id"], revision),
    ).fetchone()
    need(model and model["state"] == "ready", "该修订的整柜三维尚未归档。", 404)


def is_current(db, task, revision, *, workspace=False):
    if workspace:
        current = next((row for row in cabinet.previews(db, task["id"], workspace=True) if row["state"] == "ready"), None)
        return bool(current and current["revision"] == revision)
    if task["state"] != "working":
        return False
    current = changes.baseline(db, task, changes.versions(db, task))
    return bool(current and current["revision"] == revision)


def start(db, task, revision, exchange, *, workspace=False):
    require_model(db, task, revision, workspace=workspace)
    previous = lookup(db, task["id"], revision, workspace=workspace)
    if previous and previous["state"] in ("queued", "ready"):
        return
    need(is_current(db, task, revision, workspace=workspace), "请在当前工程修订生成取量。", 409)
    need(cabinet.worker_state(exchange) == "online", "CAD 计算进程未连接，请在连接后重试。", 503)
    preview = next(row for row in cabinet.previews(db, task["id"], workspace=workspace) if row["revision"] == revision)
    ae_lockcuts.ensure_resolved(json.loads(preview["payload"]))
    origin = cabinet.mesh_bytes(db, task["id"], revision, workspace=workspace)
    table = WORKSPACE_TAKEOFFS if workspace else TAKEOFFS
    db.execute(
        f"""INSERT INTO {table}
            (task_id,revision,model_token,mesh_sha256,sheet_token,coating_token,state,message,created)
           VALUES(?,?,?,?,?,?,'queued','',?)
           ON CONFLICT(task_id,revision) DO UPDATE SET
             model_token=excluded.model_token, mesh_sha256=excluded.mesh_sha256,
             sheet_token=excluded.sheet_token, coating_token=excluded.coating_token,
             state='queued', message='', created=excluded.created, summary=NULL, flats=NULL
           WHERE {table}.state='failed'""",
        (task["id"], revision, uuid.uuid4().hex, hashlib.sha256(origin).hexdigest(),
         uuid.uuid4().hex, uuid.uuid4().hex, engineering.timestamp()),
    )


def source_paths(exchange, job):
    token = job["model_token"]
    folder = exchange / token
    return folder, folder / ("run-" + token) / "mesh.json"


def publish(path, data):
    scratch = path.with_name("." + uuid.uuid4().hex + ".tmp")
    scratch.write_bytes(data)
    os.replace(scratch, path)


def native_source(db, job, *, workspace):
    origin = cabinet.mesh_bytes(db, job["task_id"], job["revision"], workspace=workspace)
    if hashlib.sha256(origin).hexdigest() != job["mesh_sha256"]:
        raise ValueError("取量来源模型与归档不符")
    model = json.loads(origin)
    mirrored = model.get("doorHinge") == "right"
    if mirrored:
        # The archived right cabinet is a rigid reflection of this template.
        # The worker checks native bounds and volumes before measuring faces.
        handedness.mirror(model, "door_right", "door")
        model["doorHinge"] = "left"
        origin = encoded(model).encode()
    return model, origin, mirrored


def operation_folder(exchange, token, material):
    return opening_jobs.job_folder(exchange, token) if material else exchange / token


def queue_operations(db, exchange, job, material, cad_root, *, workspace):
    folder, model_path = source_paths(exchange, job)
    # Publish one completed model input for both existing CAD operations.
    if not (folder / "status.json").is_file() or not model_path.is_file():
        _, origin, _ = native_source(db, job, workspace=workspace)
        model_path.parent.mkdir(parents=True, exist_ok=True)
        publish(model_path, origin)
        publish(folder / "status.json", encoded({
            "state": "done", "run": model_path.parent.name, "files": {"mesh": "mesh.json"},
        }).encode())
    for field, operation, _ in OPERATIONS:
        folder = operation_folder(exchange, job[field], material)
        request = encoded({"operation": operation, "model_token": job["model_token"]})
        if material:
            opening_jobs.launch(folder, opening_jobs.legacy_root(exchange, cad_root), exchange, request)
        else:
            cabinet.queue_file(folder, request)


def output_folder(root, status):
    run = status.get("run")
    if not isinstance(run, str) or not re.fullmatch(r"run-[0-9a-f]{32}", run):
        raise ValueError("取量产物目录无效")
    folder = (root / run).resolve(strict=True)
    if not folder.is_relative_to(root.resolve()) or not folder.is_dir():
        raise ValueError("取量产物目录无效")
    return folder


def read_output(folder, name, limit=MAX_RESULT_BYTES):
    path = (folder / name).resolve(strict=True)
    if not path.is_relative_to(folder) or not path.is_file() or not 0 < path.stat().st_size <= limit:
        raise ValueError("取量产物超出归档范围")
    return path.read_bytes()


def near(left, right):
    return type(left) in (int, float) and 0 <= left <= 1e12 and math.isclose(left, right, rel_tol=1e-7, abs_tol=1e-8)


def group_parts(model):
    single = model["parameters"]["configuration"].get("kind") == "single"
    groups = {key: {} for key in PLATES if key != "door_right" or not single}
    for part in model["parts"]:
        identity = part["id"]
        key = "brace" if identity.startswith("brace_") else identity
        if key in groups:
            groups[key][identity] = part
    if not all(groups.values()):
        raise ValueError("归档三维缺少取量板件")
    return groups


def sheet_result(data, groups, model):
    if data["sheet_profile"]["template"] != model["parameters"]["configuration"]["templateId"]:
        raise ValueError("展开模板与三维不符")
    density = data["density"]
    rows = data["rows"]
    if type(density) not in (int, float) or not 0 < density < 30 or len(rows) != len(groups):
        raise ValueError("板料取量口径无效")
    result = {}
    for row in rows:
        key = row["key"]
        expected = groups.get(key)
        area, weight, quantity = row["area"], row["weight"], row["quantity"]
        method = row["area_source"]["method"]
        if (not expected or key in result or type(quantity) is not int or len(expected) != quantity
                or {item["id"] for item in row["instances"]} != set(expected)
                or len(row["instances"]) != quantity
                or any((part["code"], part["thickness"]) != (row["code"], row["thickness"])
                       for part in expected.values())
                or type(area) not in (int, float) or not 0 < area < 1000
                or not near(weight, area * row["thickness"] * density * quantity)
                or method not in ("original", "derived", "pending")
                or row["needs_review"] is not (method != "original")):
            raise ValueError("展开取量与归档板件不符")
        result[key] = {name: row[name] for name in ("key", "name", "code", "material", "thickness", "quantity", "area", "weight")}
        result[key].update(areaSource=method, needsReview=method != "original")
        if openings.uses_material_intersection(model["parameters"]):
            cuts = [cut["cutArea"] for part in expected.values() for cut in part.get("holes", ())
                    if openings.HOLE_ID.fullmatch(cut["id"])]
            if cuts:
                if not near(row.get("cutArea"), sum(cuts)) or not openings.finite(row.get("netArea")) or row["netArea"] <= 0:
                    raise ValueError("展开净料与归档实体切除量不符")
                result[key].update(cutArea=row["cutArea"], netArea=row["netArea"])
    values = list(result.values())
    pieces = sum(row["quantity"] for row in values)
    area = sum(row["area"] * row["quantity"] for row in values)
    weight = sum(row["weight"] for row in values)
    if data["pieces"] != pieces or not near(data["area"], area) or not near(data["weight"], weight):
        raise ValueError("板料汇总与逐件取量不符")
    return {"rows": values, "pieces": pieces, "area": area, "weight": weight, "density": density,
            "reviewCount": sum(row["needsReview"] for row in values)}


def coating_result(data, groups, model):
    if data["dimensions"] != model["dimensions"] or not re.fullmatch(r"[0-9a-f]{64}", data["signature"]):
        raise ValueError("喷涂取量与三维不符")
    entries = {part["id"]: part for part in data["parts"]}
    expected_ids = {identity for group in groups.values() for identity in group}
    if set(entries) != expected_ids or len(data["parts"]) != len(entries):
        raise ValueError("喷涂取量缺少对应板件")
    rows = []
    for key, group in groups.items():
        areas = dict.fromkeys(SIDES, 0.0)
        count = 0
        for identity, part in group.items():
            source = entries[identity]
            faces = source["faces"]
            if part["code"] != source["code"] or not faces or len({face["id"] for face in faces}) != len(faces):
                raise ValueError("喷涂取量的板件或面编号无效")
            count += len(faces)
            for face in faces:
                side, area = face["side"], face["area_mm2"]
                if side not in SIDES or type(area) not in (float, int) or not 0 < area < 1e10:
                    raise ValueError("喷涂实体面面积无效")
                areas[side] += area
        rows.append({"key": key, "faces": count, **{side: value / 1e6 for side, value in areas.items()},
                     "area": sum(areas.values()) / 1e6})
    return {"rows": rows, "area": sum(row["area"] for row in rows)}


def flat_preview(content, *, mirrored):
    drawing = ElementTree.fromstring(content)
    if drawing.tag != SVG + "svg":
        raise ValueError("展开图格式无效")
    if not mirrored:
        return content.decode("utf-8")
    x, y, width, height = map(float, drawing.get("viewBox", "").split())
    offset = 2 * x + width
    if not all(map(math.isfinite, (x, y, width, height, offset))) or min(width, height) <= 0:
        raise ValueError("展开图缺少有效的镜向基准")
    # Mirror all vector artwork, including inner cutouts and bend lines,
    # around the center of the exported flat's horizontal drawing extent.
    panel = ElementTree.Element(SVG + "g", {"transform": f"matrix(-1 0 0 1 {offset:.12g} 0)"})
    panel.extend(drawing)
    drawing[:] = [panel]
    return ElementTree.tostring(drawing, encoding="unicode")


def collect(db, exchange, job, statuses, *, workspace):
    _, path = source_paths(exchange, job)
    model, origin, mirrored = native_source(db, job, workspace=workspace)
    if path.read_bytes() != origin:
        raise ValueError("取量输入与归档修订不符")
    groups = group_parts(model)
    sheet_status, coating_status = statuses
    sheet_files = {"usage": "usage.json", **{key: key + ".svg" for key in groups}}
    if sheet_status.get("files") != sheet_files or coating_status.get("files") != {"mesh": "mesh.json", "coating": "coating.json"}:
        raise ValueError("取量产物清单不完整")
    material = openings.uses_material_intersection(model["parameters"])
    sheet = output_folder(operation_folder(exchange, job["sheet_token"], material), sheet_status)
    paint = output_folder(operation_folder(exchange, job["coating_token"], material), coating_status)
    data = {"sheet": sheet_result(json.loads(read_output(sheet, "usage.json")), groups, model),
            "coating": coating_result(json.loads(read_output(paint, "coating.json")), groups, model)}
    if mirrored:
        data["sheet"]["mirrored"] = True
    flats = {key: flat_preview(read_output(sheet, sheet_files[key], MAX_FLAT_BYTES), mirrored=mirrored)
             for key in groups}
    return data, gzip.compress(encoded(flats).encode(), mtime=0)


def reconcile(db, job, exchange, worker, *, workspace=False, cad_root=None):
    if exchange is None:
        return "queued", "CAD 计算目录尚未配置。"
    previews = cabinet.WORKSPACE_PREVIEWS if workspace else cabinet.PREVIEWS
    source = db.execute(f"SELECT payload FROM {previews} WHERE task_id=? AND revision=?",
                        (job["task_id"], job["revision"])).fetchone()
    material = source and openings.uses_material_intersection(json.loads(source["payload"])["parameters"])
    statuses = [cabinet.worker_json(operation_folder(exchange, job[field], material) / "status.json")
                for field, _, _ in OPERATIONS]
    states = [status.get("state") for status in statuses]
    if not all(state in ("done", "failed") for state in states):
        if worker == "online":
            try:
                queue_operations(db, exchange, job, material, cad_root, workspace=workspace)
            except OSError:
                return "queued", "计算目录暂不可写，等待连接恢复。"
            except (Problem, ValueError, KeyError, TypeError):
                states = ["failed", "failed"]
            else:
                return ("running" if any(states) else "queued"), ""
        else:
            return "queued", "CAD 计算进程离线，连接恢复后继续。"
    result, flats = None, None
    failed = "、".join(label for state, (_, _, label) in zip(states, OPERATIONS) if state == "failed")
    message = failed + "未完成，请检查 CAD 计算进程后重试。" if failed else ""
    if not failed:
        try:
            result, flats = collect(db, exchange, job, statuses, workspace=workspace)
        except (Problem, OSError, KeyError, TypeError, ValueError, ElementTree.ParseError):
            message = "取量产物不完整或与此三维修订不符，请重试。"
    with db:
        table = WORKSPACE_TAKEOFFS if workspace else TAKEOFFS
        db.execute(
            f"""UPDATE {table} SET state=?,message=?,summary=?,flats=?
               WHERE task_id=? AND revision=? AND state='queued' AND model_token=?""",
            ("ready" if result else "failed", message, encoded(result) if result else None, flats,
             job["task_id"], job["revision"], job["model_token"]),
        )
    return None, ""


def view(db, task, revision, exchange, *, workspace=False, root=None, editable=True, cad_root=None):
    require_model(db, task, revision, workspace=workspace)
    worker = cabinet.worker_state(exchange)
    job = lookup(db, task["id"], revision, workspace=workspace)
    state, message = None, ""
    if job and job["state"] == "queued":
        state, message = reconcile(db, job, exchange, worker, workspace=workspace, cad_root=cad_root)
        job = lookup(db, task["id"], revision, workspace=workspace)
    data = json.loads(job["summary"]) if job and job["state"] == "ready" else None
    if data:
        root = root or f"{engineering.BASE}/{task['id']}/cabinet/{revision}/takeoff"
        for row in data["sheet"]["rows"]:
            row["imageUrl"] = f"{root}/{row['key']}.svg"
    return {"revision": revision, "state": (state or job["state"]) if job else "idle", "worker": worker,
            "canGenerate": editable and is_current(db, task, revision, workspace=workspace),
            "message": (job["message"] or message) if job else "",
            "result": data}


def flat_image(db, task_id, revision, name, *, workspace=False):
    need(name.endswith(".svg") and name[:-4] in PLATES, "展开图不存在。", 404)
    job = lookup(db, task_id, revision, workspace=workspace)
    need(job and job["state"] == "ready" and job["flats"], "该修订的展开图尚未归档。", 404)
    try:
        flat = json.loads(gzip.decompress(job["flats"])).get(name[:-4])
        need(flat, "该修订没有此板件的展开图。", 404)
        return flat.encode()
    except (UnicodeError, OSError, ValueError, EOFError):
        raise Problem(500, "该修订的展开图归档无法读取。") from None
