"""Editable, versioned production sheets based only on one archived cabinet revision."""

import hashlib
import json

import engineering_cabinet as cabinet
import engineering_changes as changes
import engineering_drawings as drawings
import engineering_handoff as engineering
import engineering_projects as projects
import engineering_takeoff as takeoff
import production_edits as edits
import production_geometry as geometry
import production_sources as sources
from workspace_common import encoded, need

LOCAL = "engineering_project_production"
TASK = "engineering_cabinet_production"
MAX_REQUEST = 4 * 1024 * 1024


def schema(table, previews):
    return f"""
CREATE TABLE IF NOT EXISTS {table}(
    task_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    version INTEGER NOT NULL,
    record TEXT NOT NULL,
    editor TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY(task_id,revision,version),
    FOREIGN KEY(task_id,revision) REFERENCES {previews}(task_id,revision) ON DELETE CASCADE
);
"""


SCHEMA = schema(LOCAL, cabinet.WORKSPACE_PREVIEWS) + schema(TASK, cabinet.PREVIEWS)


def access(db, company, member, team, reference, revision, workspace):
    specs, author = {}, ""
    if workspace:
        row, task = projects.find(db, company, member, reference)
        need(row and task is None, "请从生效工程修订查看生产清单。", 404)
        subject = row["id"]
        versions = cabinet.previews(db, subject, workspace=True)
        active = next((item for item in versions if item["state"] == "ready"), None)
        editable = True
    else:
        task = engineering.find(db, company, reference, team=team)
        need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
        subject = task["id"]
        versions = changes.versions(db, task)
        active = changes.baseline(db, task, versions)
        # Only the effective handoff can supply these values. Never give an older model a later order.
        if active and active["revision"] == revision and task["state"] in ("working", "done"):
            specs = engineering.configuration_packet(task).get("specs") or {}
            if task["state"] == "done":
                author = engineering.member_name(db, task["assignee"])
        editable = projects.editable_sales(db, task)
    selected = next((item for item in versions if item["revision"] == revision and item["state"] == "ready"), None)
    need(selected, "本版三维尚未归档。", 404)
    return selected, specs, author, bool(editable and active and active["revision"] == revision)


def optional_archive(raw, expected):
    try:
        value = json.loads(raw) if raw else None
    except (ValueError, UnicodeError):
        return None
    return value if isinstance(value, expected) else None


def drawing_sources(db, selected, workspace, payload, digest, issues):
    job = drawings.lookup(db, selected["task_id"], selected["revision"], workspace)
    if not job or job["state"] != "ready" or job["model_hash"] != digest:
        issues.append("缺少匹配的本版工程图，未套用其他修订的图号和展开尺寸。")
        return None, [], {}
    files = dict(db.execute(
        """SELECT asset,content FROM engineering_drawing_files
           WHERE token=? AND (asset='revision.json' OR asset GLOB 'd[0-9]*.dxf')""", (job["token"],)))
    manifest = optional_archive(job["manifest"], list)
    if not manifest or not all(isinstance(page, dict) and isinstance(page.get("key"), str) for page in manifest):
        issues.append("本版工程图目录不完整，请核对图号和下料尺寸。")
        manifest = []
    bill = payload.get("materialBom") or {}
    params = payload["parameters"]
    delivery = optional_archive(files.pop("revision.json", None), dict) or {}
    rows = delivery.get("rows")
    if not (delivery.get("hash") == digest and delivery.get("revision") == params["revision"]
            and bill and delivery.get("bomRevision") == bill.get("revision")
            and delivery.get("size") == [params[k] for k in ("width", "height", "depth")]
            and delivery.get("cabinet") == (bill.get("spec") or {}).get("model")
            and isinstance(rows, list) and rows and all(isinstance(row, dict)
                and all(isinstance(row.get(k), str) for k in ("key", "name", "kind")) for row in rows)):
        issues.append("工程明细与本版模型或 BOM 未匹配，已按归档模型及选料生成，配套件待核。")
        delivery = None
    return delivery, manifest, files


def build(db, selected, workspace, specs):
    subject, revision = selected["task_id"], selected["revision"]
    payload = json.loads(selected["payload"])
    raw = cabinet.mesh_bytes(db, subject, revision, workspace=workspace)
    digest = hashlib.sha256(raw).hexdigest()
    mesh = json.loads(raw)
    issues = []
    params = payload["parameters"]
    label = f"V{revision:02}"
    shape = (params.get("configuration") or {}).get("kind")
    archived = mesh.get("parameters") or {}
    mesh_shape = (archived.get("configuration") or {}).get("kind")
    hinge = payload.get("doorHinge") or mesh.get("doorHinge")
    need(params.get("revision") == label and archived.get("revision", label) == label
         and (not shape or not mesh_shape or shape == mesh_shape)
         and (shape != "single" or not mesh.get("doorHinge") or hinge == mesh["doorHinge"])
         and all(mesh["dimensions"].get(k) == params[k] for k in cabinet.DIMENSIONS),
         "归档三维与本版修订、柜型、门向或尺寸不符，无法生成清单。", 409)
    bill = payload.get("materialBom") or {}
    spec = bill.get("spec") or {}
    model_kind = cabinet.MODELS.get(spec.get("model"))
    if (not bill or any(spec.get(k) != params[k] for k in cabinet.DIMENSIONS)
            or (shape and model_kind != shape) or (spec.get("door") and model_kind != spec["door"])
            or (model_kind == "single" and hinge and spec.get("hinge") and hinge != spec["hinge"])):
        issues.append("本版 BOM 缺失或柜型、门向、尺寸不符，未引用其物料，请核对选配。")
        payload.pop("materialBom", None)
        bill = {}
    elif not shape or (model_kind == "single" and not (hinge and spec.get("hinge"))):
        issues.append("归档柜型或门向信息不全，请核对选配。")
    delivery, manifest, files = drawing_sources(db, selected, workspace, payload, digest, issues)
    job = takeoff.lookup(db, subject, revision, workspace=workspace)
    measures = None
    if job and job["state"] == "ready" and job["mesh_sha256"] == digest:
        measures = optional_archive(job["summary"], dict)
    if not measures:
        if job and job["state"] == "ready":
            issues.append("取量资料缺失或与本版三维不符，未引用归档取量。")
        measures = {"coating": {"rows": geometry.mesh_areas(mesh), "estimated": True}}
    counts = (specs.get("quantity"), (delivery or {}).get("qty"), bill.get("units"), payload.get("quantity"))
    try:
        value = float(next(n for n in counts if n is not None))
        if not value.is_integer() or not 1 <= value <= 999999:
            raise ValueError
        units = int(value)
    except (StopIteration, TypeError, ValueError, OverflowError):
        issues.append("生产台数缺失或无效，暂按 1 台生成，请核对。")
        units = 1
    if delivery and delivery.get("qty") != units:
        issues.append("同版工程明细台数与生产台数不同，按每台用量重新计算。")
    payload["quantity"] = units
    sizes = geometry.cut_sizes(manifest, files, mesh)
    base = sources.generate(payload, mesh, delivery, manifest, sizes, measures, specs)
    for form in base["book"].values():
        form.update(revision=revision, units=units)
        need(len(edits.index(form)) == len(form["rows"]), "存在重复的来源行，请先核对本版工程明细。", 409)
        for row in form["rows"]:
            row["qty"] = edits.quantity(row.get("per"), units, 0)
    base.update(units=units, issues=list(dict.fromkeys(issues + base["issues"])))
    # A source tag covers the model, the immutable BOM and the actual projection, not UI edits.
    stamp = json.dumps([workspace, subject, revision, digest, bill, base], sort_keys=True, ensure_ascii=False)
    base["source"] = hashlib.sha256(stamp.encode()).hexdigest()
    return base


def handle(db, company, member, team, reference, revision, workspace, data):
    """Read or append one snapshot. No pricing, catalogue resolution or CAD jobs are started."""
    table = LOCAL if workspace else TASK
    action = data.get("action") if data is not None else "read"
    if data is not None:
        need(action in ("save", "preview", "regenerate"), "清单操作无效。", 400)
        allowed = {"action", "version", "source"}
        if action == "save" and "kind" in data:
            allowed.update(("kind", "rows", "order", "units"))
        need(set(data) == allowed and type(data["version"]) is int, "清单请求格式无效。", 400)
    with db:
        db.execute("BEGIN")
        selected, specs, author, editable = access(db, company, member, team, reference, revision, workspace)
        subject = selected["task_id"]
        previous = db.execute(
            f"SELECT * FROM {table} WHERE task_id=? AND revision=? ORDER BY version DESC LIMIT 1",
            (subject, revision)).fetchone()
        version = previous["version"] if previous else 0
        if data is not None:
            need(editable, "只能修改当前可编辑的工程修订。", 409)
            need(data["version"] == version, "清单已由其他窗口更新，请重新载入后核对。", 409)
        # Scope and heavy geometry are checked in a read snapshot. No writer waits for mesh processing.
        current = build(db, selected, workspace, specs)
        record = json.loads(previous["record"]) if previous else {"base": current, "edits": {}}
        differences = []
        if action in ("preview", "regenerate"):
            record, differences = edits.regenerate(record, current)
        if data is not None and action != "preview":
            need(data["source"] == record["base"]["source"] == current["source"],
                 "本版生成依据已变化，请重新载入并重新生成清单。", 409)
        if action == "save" and "kind" in data:
            edits.edit(record, data)
        view = edits.render(record)
        updated = previous["saved_at"] if previous else ""
        editor = previous["editor"] if previous else ""
        stamp = evidence(db, selected, workspace)
    if action in ("save", "regenerate"):
        with db:
            db.execute("BEGIN IMMEDIATE")
            latest, new_specs, _, allowed = access(db, company, member, team, reference, revision, workspace)
            need(allowed and new_specs == specs and stamp == evidence(db, latest, workspace),
                 "工程或同版归档已更新，请重新载入核对。", 409)
            last = db.execute(f"SELECT MAX(version) FROM {table} WHERE task_id=? AND revision=?",
                              (subject, revision)).fetchone()[0]
            need(version == (last or 0), "清单已由其他窗口更新，请重新载入后核对。", 409)
            version += 1
            editor = member
            updated = engineering.timestamp()
            db.execute(f"INSERT INTO {table}(task_id,revision,version,record,editor,saved_at) VALUES(?,?,?,?,?,?)",
                       (subject, revision, version, encoded(record), editor, updated))
    for form in view["book"].values():
        form["author"] = author
    source = record["base"]["source"]
    return dict(view, version=version, source=source, updatedAt=updated, editable=editable,
                editor=engineering.member_name(db, editor), stale=source != current["source"], differences=differences)


def evidence(db, selected, workspace):
    """Completed archives are immutable within a job token."""
    task_id, revision = selected["task_id"], selected["revision"]
    job = drawings.lookup(db, task_id, revision, workspace)
    measured = db.execute(
        f"SELECT model_token,state,created FROM {takeoff.WORKSPACE_TAKEOFFS if workspace else takeoff.TAKEOFFS} "
        "WHERE task_id=? AND revision=?", (task_id, revision)).fetchone()
    return (selected["token"], selected["payload"], (job["token"], job["state"]) if job else None,
            tuple(measured) if measured else None)
