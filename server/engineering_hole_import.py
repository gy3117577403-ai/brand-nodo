"""Read drawing geometry and retain its authorized engineering plate associations."""

import base64
import binascii
import hashlib
import json
import re
import subprocess
import uuid
from pathlib import Path

import engineering_cabinet as cabinet
from engineering_takeoff import output_folder, read_output
from workspace_common import encoded, need, string


MAX_FILE = 5 * 1024 * 1024
MAX_CONTENT = ((MAX_FILE + 2) // 3) * 4
MAX_REQUEST = MAX_CONTENT + 4096
MAX_OUTPUT = 12 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS engineering_hole_sources(
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES engineering_model_projects(id) ON DELETE CASCADE,
    face TEXT NOT NULL,
    name TEXT NOT NULL,
    format TEXT NOT NULL,
    digest TEXT NOT NULL,
    content BLOB NOT NULL,
    result TEXT
);
CREATE INDEX IF NOT EXISTS engineering_hole_sources_by_project
    ON engineering_hole_sources(project_id,face,digest);
CREATE TABLE IF NOT EXISTS engineering_hole_source_faces(
    source_id TEXT NOT NULL REFERENCES engineering_hole_sources(id) ON DELETE CASCADE,
    face TEXT NOT NULL,
    PRIMARY KEY(source_id,face)
);
"""
PREVIEWS = {
    "dxf": ("source-preview.svg", "image/svg+xml"),
    "dwg": ("source-preview.svg", "image/svg+xml"),
    "png": ("source-preview.png", "image/png"),
    "jpg": ("source-preview.png", "image/png"),
}


def source(db, project, reference):
    need(isinstance(reference, str) and re.fullmatch(r"[0-9a-f]{32}", reference), "孔组原图不存在。", 404)
    row = db.execute(
        """SELECT id, face, name, format, result FROM engineering_hole_sources
           WHERE id=? AND project_id=?""", (reference, project),
    ).fetchone()
    need(row, "孔组原图不存在。", 404)
    return row


def check_sources(db, project, holes):
    verified = set()
    for hole in holes:
        reference = hole.get("sourceId")
        key = (reference, hole["face"])
        if not reference or key in verified:
            continue
        row = source(db, project, reference)
        bound = row["face"] == hole["face"] or db.execute(
            "SELECT 1 FROM engineering_hole_source_faces WHERE source_id=? AND face=?", key,
        ).fetchone()
        need(bound and row["result"], "孔组原图与当前板面不匹配。", 409)
        verified.add(key)


def bind_face(db, project, face, reference):
    row = source(db, project, reference)
    need(row["result"], "请等待原图识别完成后再应用孔组。", 409)
    if row["face"] != face:
        db.execute("INSERT OR IGNORE INTO engineering_hole_source_faces VALUES(?,?)", (row["id"], face))
    return row["id"]


def start(db, project, face, data, exchange):
    name = string(data.get("name"), 180)
    suffix = name.rsplit(".", 1)[-1].lower()
    kind = "jpg" if suffix == "jpeg" else suffix
    need(re.fullmatch(r'[^\x00-\x1f/\\]+\.[a-zA-Z0-9]+', name) and kind in PREVIEWS,
         "请选择 DXF、DWG、PNG 或 JPG 文件。")
    content = data.get("content")
    need(isinstance(content, str) and 0 < len(content) <= MAX_CONTENT,
         "孔组图纸须为 5 MB 以内的文件。", 413)
    try:
        original = base64.b64decode(content, validate=True)
    except (ValueError, binascii.Error):
        need(False, "图纸文件传输无效，请重新选择。")
    need(0 < len(original) <= MAX_FILE, "孔组图纸须为 5 MB 以内的文件。", 413)
    digest = hashlib.sha256(original).hexdigest()
    prior = db.execute(
        """SELECT id, face, name, format, result FROM engineering_hole_sources
           WHERE project_id=? AND face=? AND digest=? AND format=? ORDER BY rowid DESC LIMIT 1""",
        (project, face, digest, kind),
    ).fetchone()
    if prior and status(db, exchange, prior)["state"] != "failed":
        return prior["id"]
    need(cabinet.worker_state(exchange) == "online", "CAD 计算进程未连接，请在连接后重新导入。", 503)
    reference = uuid.uuid4().hex
    db.execute(
        """INSERT INTO engineering_hole_sources(id,project_id,face,name,format,digest,content)
           VALUES(?,?,?,?,?,?,?)""", (reference, project, face, name, kind, digest, original),
    )
    cabinet.queue_file(exchange / reference, encoded({
        "operation": "hole_dxf", "source_format": kind, "content": content, "contour_version": 4,
    }))
    return reference


def append_cross_layer_contours(path, kind, root, geometry):
    if not (root / "scripts/draw/dxf_holes.py").is_file():
        return False
    try:
        source = (path / ("converted/source.dxf" if kind == "dwg" else "source.dxf")).resolve(strict=True)
        if not source.is_relative_to(path) or not source.is_file() or not 0 < source.stat().st_size <= 32 * 1024 * 1024:
            return False
        command = ["uv", "tool", "run", "--offline", "--no-config", "--managed-python", "--python", "3.13",
                   "--from", "cadgen==0.7.26", "python", "-I", "-B",
                   str(Path(__file__).with_name("engineering_hole_cad.py")), str(root), str(source)]
        output = subprocess.run(command, capture_output=True, check=True, timeout=12,
                                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        recovered = json.loads(output.stdout)
        if not isinstance(recovered, list) or len(output.stdout) > MAX_OUTPUT:
            return False
    except (OSError, ValueError, subprocess.SubprocessError):
        return False

    number = max((hole["id"] for hole in geometry["holes"]), default=-1) + 1
    geometry["holes"].extend({**hole, "id": index} for index, hole in enumerate(recovered, number))
    geometry["crossLayerChecked"] = True
    return True


def status(db, exchange, row, root=None):
    result = {"id": row["id"], "name": row["name"]}
    folder = exchange / row["id"] if exchange else None
    worker = cabinet.worker_json(folder / "status.json") if folder else {}
    available = worker.get("state") == "done"
    if row["result"] or available:
        try:
            if row["result"]:
                geometry = json.loads(row["result"])
            else:
                path = output_folder(folder, worker)
                geometry = json.loads(read_output(path, "hole-dxf.json", MAX_OUTPUT))
                if not isinstance(geometry, dict) or not isinstance(geometry.get("holes"), list):
                    raise ValueError("Invalid drawing result")
                name, _ = PREVIEWS[row["format"]]
                geometry["hasPreview"] = name in worker.get("files", {}).values() and (path / name).is_file()
            enriched = False
            if available and root and row["format"] in ("dwg", "dxf") and not geometry.get("crossLayerChecked"):
                try:
                    enriched = append_cross_layer_contours(output_folder(folder, worker), row["format"], root, geometry)
                except (OSError, ValueError):
                    pass
            if not row["result"] or enriched:
                db.execute("UPDATE engineering_hole_sources SET result=? WHERE id=?", (encoded(geometry), row["id"]))
        except (OSError, ValueError, AttributeError):
            return {**result, "state": "failed", "message": "图纸识别结果无法读取，请重新导入。"}
        return {**result, "state": "ready", "geometry": geometry, "preview": available and geometry["hasPreview"]}
    if worker.get("state") == "failed":
        message = failure_message(worker.get("error", ""), row["format"])
        return {**result, "state": "failed", "message": message}
    if cabinet.worker_state(exchange) != "online":
        return {**result, "state": "failed", "message": "CAD 计算进程暂未连通，请稍后重试。"}
    stages = {"转换 DWG", "识别孔位轮廓"}
    stage = worker.get("stage")
    return {**result, "state": "pending", "message": stage if stage in stages else "等待识别图纸"}


def failure_message(error, kind):
    if kind == "dwg" and "缺少 ODA" in error:
        return "当前环境缺少 DWG 转换器，请在 CAD 中另存为 DXF 后导入。"
    if kind == "dwg" and "DWG 转换" in error:
        return "DWG 转换未完成，请核对原图或另存为 DXF 后再导入。"
    return "图纸识别失败，请核对文件格式，或单独导出所需的板面区域。"


def preview(exchange, row):
    need(exchange, "图纸预览已不可用，可下载原图。", 404)
    folder = exchange / row["id"]
    worker = cabinet.worker_json(folder / "status.json")
    need(worker.get("state") == "done", "图纸预览已不可用，可下载原图。", 404)
    name, mime = PREVIEWS[row["format"]]
    try:
        return read_output(output_folder(folder, worker), name, MAX_OUTPUT), mime
    except (OSError, ValueError):
        need(False, "图纸预览已不可用，可下载原图。", 404)
