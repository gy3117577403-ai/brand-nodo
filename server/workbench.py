"""Local NODO selection and costing handoff. Run with Python 3.10+ (stdlib only)."""

import argparse
import hashlib
import json
import math
import os
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

import customers
import engineering_cabinet
import engineering_changes
import engineering_handoff as engineering
import engineering_hole_import as hole_import
import engineering_models
import engineering_projects
import engineering_stock
import engineering_takeoff
import engineering_drawings
import price_library
import quote_flow
from workspace_common import Problem, drawing_point, encoded, need, string, uid

ROOT = Path(__file__).resolve().parents[1]
BASE = "/api/selection"
CUSTOMERS = "/api/customers"
WORKBENCH_PAGE = "/project-workbench.html"
WORKSPACE_ROLE_META = b'<meta name="nodo-workspace-role" content="preview">'
COMPANY, OWNER = "nodo", "lin"
MAX_BODY = 128 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS quotes(id TEXT PRIMARY KEY, company TEXT NOT NULL, owner TEXT NOT NULL, code TEXT NOT NULL, header TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lines(quote_id TEXT NOT NULL REFERENCES quotes(id), id TEXT NOT NULL, ordinal INTEGER NOT NULL, seed TEXT NOT NULL, fields TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, reason TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(quote_id,id));
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, line_id TEXT NOT NULL, meta TEXT NOT NULL, content BLOB NOT NULL, FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id));
CREATE TABLE IF NOT EXISTS costing(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, line_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT NOT NULL, received TEXT NOT NULL, UNIQUE(quote_id,line_id), FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id));
"""
STATIC = {
    WORKBENCH_PAGE,
    "/costing-inbox.html",
    "/workbench-theme.css",
    "/workbench-home.js",
    "/workbench-sales.js",
    "/workbench-sales.css",
    "/workbench-queue.js",
    "/workbench-queue.css",
    "/arc-segmented-control/dist/project-scope.js",
    "/arc-segmented-control/dist/project-scope.css",
    "/assets/brand/space-grotesk-nodo-700.woff2",
}
MIMES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".woff2": "font/woff2",
}
MODES = {"draft", "missing", "confirmed"}
FIELD_NAMES = (
    "kind",
    "model",
    "width",
    "depth",
    "height",
    "quantity",
    "unit",
    "material",
    "thickness",
    "finish",
    "color",
    "requirements",
    "drawingNo",
    "baseHeight",
    "structure",
    "doorHinge",
)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def positive(value):
    try:
        number = float(value)
        return math.isfinite(number) and number > 0
    except (TypeError, ValueError, OverflowError):
        return False


def connect(path):
    db = sqlite3.connect(path, timeout=12)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def init(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = connect(path)
    try:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA + customers.SCHEMA + price_library.SCHEMA + quote_flow.SCHEMA
                         + engineering.SCHEMA + engineering_cabinet.SCHEMA + engineering_takeoff.SCHEMA
                         + engineering_projects.SCHEMA + engineering_drawings.SCHEMA)
        with db:
            db.execute("BEGIN IMMEDIATE")
            price_library.ensure_schema(db)
            engineering.ensure_schema(db)
            engineering_drawings.ensure_schema(db)
    finally:
        db.close()


def record(db, qid):
    row = db.execute(
        "SELECT * FROM quotes WHERE id=? AND company=? AND owner=?", (qid, COMPANY, OWNER)
    ).fetchone()
    need(row, "未找到此工作区的报价。", 404)
    return row


def documents(db, qid):
    header = json.loads(record(db, qid)["header"])
    handoffs = engineering.quote_statuses(db, qid)
    files = {}
    for row in db.execute("SELECT line_id,meta FROM files WHERE quote_id=? ORDER BY rowid", (qid,)):
        files.setdefault(row["line_id"], []).append(json.loads(row["meta"]))
    lines = []
    for row in db.execute(
        "SELECT l.*,c.id AS receipt FROM lines l LEFT JOIN costing c ON c.quote_id=l.quote_id AND c.line_id=l.id WHERE l.quote_id=? ORDER BY ordinal",
        (qid,),
    ):
        lines.append(
            {
                **json.loads(row["seed"]),
                "key": row["id"],
                "fields": json.loads(row["fields"]),
                "status": row["status"],
                "revision": row["revision"],
                "reason": row["reason"],
                "updated": row["updated"],
                "receipt": row["receipt"],
                "files": files.get(row["id"], []),
            }
        )
        history = handoffs.get(row["id"], [])
        if history:
            lines[-1]["engineering"] = history[0]
            lines[-1]["engineeringHistory"] = history[1:]
    return {**header, "lines": lines}


def initial_fields(seed):
    fields = {k: "" for k in FIELD_NAMES}
    fields.update(
        {k: seed.get(k, "") for k in ("quantity", "unit", "material", "thickness", "requirements")}
    )
    fields.update({"kind": "", "extras": [], "evidence": {}})
    return fields


def register(db, header, parts):
    qid = uid(header.get("id"))
    need(
        header.get("kind") == "quote"
        and header.get("companyId") == COMPANY
        and header.get("ownerId") == OWNER,
        "只能办理当前销售工作区的报价。",
        403,
    )
    if db.execute("SELECT 1 FROM quotes WHERE id=?", (qid,)).fetchone():
        return documents(db, qid)
    rows = header.get("lines")
    need(isinstance(rows, list) and 0 < len(rows) <= 1000, "报价需要有效的需求明细。")
    keys, numbers = set(), set()
    for row in rows:
        need(isinstance(row, dict), "需求明细格式无效。")
        key, number = uid(row.get("key")), row.get("number")
        need(
            key not in keys and type(number) is int and number > 0 and number not in numbers,
            "需求明细重复或行号无效。",
        )
        keys.add(key)
        numbers.add(number)
    info = {
        k: string(header.get(k), 500)
        for k in ("code", "customer", "subject", "due", "source", "owner", "company", "createdAt")
    }
    if "customerId" in header:
        need(header["customerId"], "请从客户档案选择报价客户。")
        info.update(customers.quotation_party(db, COMPANY, header["customerId"], header.get("contactId")))
    need(re.fullmatch(r"S[0-9]{1,15}", info["code"]) and info["customer"] not in ("", "客户待补录"), "需要有效的报价单号与客户。")
    info["originInquiryId"] = string(header.get("originInquiryId"), 100)
    project = header.get("project")
    info["project"] = (
        {k: string(project.get(k), 500) for k in ("id", "name", "customer")}
        if isinstance(project, dict)
        else None
    )
    given_code = info["code"]
    if db.execute("SELECT 1 FROM quotes WHERE company=? AND code=?", (COMPANY, given_code)).fetchone():
        highest = db.execute(
            "SELECT MAX(CAST(substr(code,2) AS INTEGER)) FROM quotes WHERE company=?", (COMPANY,)
        ).fetchone()[0]
        info["code"] = "S" + str(max(int(given_code[1:]), highest or 0) + 1).zfill(5)
    info.update({"id": qid, "companyId": COMPANY, "ownerId": OWNER})
    db.execute(
        "INSERT INTO quotes VALUES(?,?,?,?,?)", (qid, COMPANY, OWNER, info["code"], encoded(info))
    )
    for row in rows:
        key = uid(row["key"])
        seed = {
            k: string(row.get(k))
            for k in (
                "name",
                "quantity",
                "unit",
                "material",
                "thickness",
                "requirements",
                "revisionLabel",
            )
        }
        seed["number"] = row["number"]
        if row.get("originLineKey"):
            seed["originLineKey"] = uid(row["originLineKey"])
        need(
            seed["name"] and positive(seed["quantity"]) and seed["unit"],
            "原需求名称、数量和单位不完整。",
        )
        db.execute(
            "INSERT INTO lines VALUES(?,?,?,?,?,?,?,?,?)",
            (
                qid,
                key,
                row["number"],
                encoded(seed),
                encoded(initial_fields(seed)),
                "draft",
                0,
                "",
                now(),
            ),
        )
        for item in row.get("files", []):
            name = string(item.get("name"), 450)
            part = parts.pop(item.get("part"), None)
            need(name and part is not None, "原图传输不完整，请重试。")
            fid = str(uuid.uuid4())
            meta = {
                "id": fid,
                "name": name,
                "size": len(part),
                "revisionLabel": seed["revisionLabel"],
                "sha256": hashlib.sha256(part).hexdigest(),
            }
            db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (fid, qid, key, encoded(meta), part))
    need(not parts, "收到未关联到明细的文件。")
    return documents(db, qid)


def checked_fields(data, files, confirm):
    need(isinstance(data, dict), "选型字段无效。")
    fields = {k: string(data.get(k)) for k in FIELD_NAMES}
    extras = data.get("extras", [])
    need(isinstance(extras, list) and len(extras) <= 300, "附件清单无效。")
    cleaned = []
    for part in extras:
        need(isinstance(part, dict), "附件内容无效。")
        name = string(part.get("name"), 200)
        qty = part.get("perUnit")
        need(type(qty) in (int, float) and positive(qty), "请填写有效的每件用量。")
        if confirm:
            need(name, "请补全或移除空白选配件。")
        cleaned.append({"name": name, "perUnit": qty})
    fields["extras"] = cleaned
    ev = data.get("evidence", {})
    need(isinstance(ev, dict) and set(ev) <= set(FIELD_NAMES), "原图依据字段无效。")
    for point in ev.values():
        drawing_point(point, files)
    fields["evidence"] = ev
    if fields["kind"] != "cabinet" or fields["model"].strip().upper() != "AE-101":
        fields["doorHinge"] = ""
    else:
        need(fields["doorHinge"] in ("", "left", "right"), "请选择有效的单开门方向。")
    if confirm:
        need(fields["kind"] in ("cabinet", "sheet", "other"), "请选择选型类别。")
        need(positive(fields["quantity"]) and fields["unit"], "请核对数量和单位。")
        if fields["kind"] == "cabinet":
            need(
                fields["model"]
                and all(positive(fields[k]) for k in ("width", "depth", "height", "thickness")),
                "请核对柜型、宽、深、柜体高和板厚。",
            )
            if fields["model"].strip().upper() == "AE-101":
                need(fields["doorHinge"], "请确认单开门的铰链方向。")
            need(fields["material"] and fields["finish"], "请核对柜体材质和表面处理。")
            need(
                fields["unit"] == "台" and float(fields["quantity"]).is_integer(),
                "柜体数量按台填写正整数。",
            )
        elif fields["kind"] == "sheet":
            need(
                fields["material"] and positive(fields["thickness"]) and fields["requirements"],
                "请核对材质、板厚和工艺要求。",
            )
        else:
            need(fields["model"] or fields["requirements"], "请填写产品型号或需求说明。")
    return fields


def save_line(db, qid, lid, data):
    doc = documents(db, qid)
    line = next((line for line in doc["lines"] if line["key"] == lid), None)
    need(line, "此报价没有这项明细。", 404)
    need(line["status"] != "submitted", "这项明细已交核算，交接记录只读。", 409)
    need(
        type(data.get("revision")) is int and data["revision"] == line["revision"],
        "此明细已更新，请重新载入再核对。",
        409,
    )
    status = data.get("status")
    need(status in MODES, "选型状态无效。")
    reason = string(data.get("reason"))
    if status == "missing":
        need(reason, "请填写待补资料。")
    fields = checked_fields(data.get("fields"), {x["id"] for x in line["files"]}, status == "confirmed")
    fields["catalogParts"] = price_library.quote_picks(
        db, COMPANY, data["fields"].get("catalogParts"), line["fields"].get("catalogParts", {})
    )
    if fields["kind"] == "cabinet":
        fields["sheetStock"] = engineering_stock.requested(
            db, COMPANY, data["fields"].get("sheetStock"), line["fields"].get("sheetStock"),
        )
        body = fields["sheetStock"].get("body")
        if body:
            fields["material"] = body.get("grade") or engineering_stock.CATEGORIES[body["category"]]
            fields["thickness"] = format(body["thickness"], "g")
    engineering.before_selection_change(db, qid, lid, doc["owner"])
    db.execute(
        "UPDATE lines SET fields=?,status=?,revision=revision+1,reason=?,updated=? WHERE quote_id=? AND id=?",
        (encoded(fields), status, reason if status == "missing" else "", now(), qid, lid),
    )
    return documents(db, qid)


AE_POLICY = json.loads((ROOT / "arc-segmented-control/src/ae-standard.json").read_text(encoding="utf-8"))


def standard_parts(fields):
    door = AE_POLICY["doors"].get(fields.get("model"))
    if fields.get("kind") != "cabinet" or not door or not positive(fields.get("height")):
        return []
    height = float(fields["height"])
    return [
        {"code": part["code"], "name": part["name"], "perUnit": part[door]}
        for part in AE_POLICY["parts"]
        if door in part
        and height > part.get("above", 0)
        and height <= part.get("maxHeight", float("inf"))
    ]


def uploaded_files(header, parts, limit):
    items = header.get("files")
    need(isinstance(items, list) and 0 < len(items) <= limit, "请选择原件。")
    uploads = []
    for item in items:
        name = string(item.get("name"), 450)
        content = parts.pop(item.get("part"), None)
        need(name and content, "文件内容为空。")
        uploads.append((name, content))
    need(not parts, "存在未关联的原件。")
    return uploads


def add_originals(db, qid, lid, header, parts):
    doc = documents(db, qid)
    line = next((item for item in doc["lines"] if item["key"] == lid), None)
    need(line, "明细不存在。", 404)
    need(
        line["status"] != "submitted"
        and type(header.get("revision")) is int
        and line["revision"] == header["revision"],
        "此明细已更新或已提交，请重新载入。",
        409,
    )
    uploads = uploaded_files(header, parts, 100)
    revision = string(header.get("revisionLabel"), 80)
    engineering.before_new_originals(db, doc, line, revision, uploads)
    for name, content in uploads:
        fid = str(uuid.uuid4())
        meta = {
            "id": fid,
            "name": name,
            "size": len(content),
            "revisionLabel": revision,
            "sha256": hashlib.sha256(content).hexdigest(),
        }
        db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (fid, qid, lid, encoded(meta), content))
    seed = json.loads(
        db.execute("SELECT seed FROM lines WHERE quote_id=? AND id=?", (qid, lid)).fetchone()[0]
    )
    if revision:
        seed["revisionLabel"] = revision
    state = "missing" if line["status"] == "missing" else "draft"
    fields = line["fields"].copy()
    if revision and revision != line["revisionLabel"]:
        fields["evidence"] = {}
    db.execute(
        "UPDATE lines SET seed=?,fields=?,status=?,revision=revision+1,updated=? WHERE quote_id=? AND id=?",
        (encoded(seed), encoded(fields), state, now(), qid, lid),
    )
    return documents(db, qid)


def submit(db, qid, data):
    doc = documents(db, qid)
    selected = data.get("lines")
    need(isinstance(selected, list) and 0 < len(selected) <= len(doc["lines"]), "请选择已确认的明细。")
    by_key = {line["key"]: line for line in doc["lines"]}
    seen = set()
    for item in selected:
        need(isinstance(item, dict), "提交范围无效。")
        key = uid(item.get("key"))
        line = by_key.get(key)
        need(line and key not in seen, "明细不属于本单或重复。")
        seen.add(key)
        version = item.get("revision")
        need(type(version) is int and line["revision"] == version, "选型版本已变化，请重新核对。", 409)
        if line["status"] == "submitted":
            continue
        need(line["status"] == "confirmed", "只有已确认的明细可提交核算。", 409)
        checked_fields(line["fields"], {x["id"] for x in line["files"]}, True)
        review, transferred_files = engineering.costing_review(db, qid, line)
        rid = str(uuid.uuid4())
        at = now()
        snapshot = {
            k: doc[k]
            for k in (
                "id",
                "code",
                "customer",
                "customerId",
                "contactId",
                "subject",
                "owner",
                "company",
                "originInquiryId",
                "project",
                "source",
                "due",
            )
            if k in doc
        }
        snapshot.update(
            {
                "line": {
                    **{key: value for key, value in line.items() if key not in ("engineering", "engineeringHistory")},
                    "files": transferred_files,
                },
                "receipt": rid,
                "received": at,
                "receiver": "核算岗",
                "standardParts": standard_parts(line["fields"]),
                "ruleVersion": AE_POLICY["version"],
            }
        )
        if review:
            snapshot["technicalReview"] = review
        db.execute(
            "INSERT INTO costing VALUES(?,?,?,?,?,?)", (rid, qid, key, version, encoded(snapshot), at)
        )
        db.execute(
            "UPDATE lines SET status='submitted',updated=? WHERE quote_id=? AND id=?", (at, qid, key)
        )
    return documents(db, qid)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body=b"", mime="application/json; charset=utf-8", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def serve_quote_flow(self, path, origin):
        quote_flow.require_role(self.server.role)
        suffix = path[len(quote_flow.BASE):]
        parts = suffix[1:].split("/") if suffix else []
        db = connect(self.server.db_path)
        try:
            if self.command == "GET":
                need(len(parts) <= 1, "报价版本接口不存在。", 404)
                with db:
                    db.execute("BEGIN")
                    result = (quote_flow.get_version(db, COMPANY, OWNER, parts[0]) if parts
                              else quote_flow.versions(db, COMPANY, OWNER))
            else:
                need(self.command == "POST" and len(parts) == 2 and parts[1] in {"dispatch", "followups"},
                     "报价版本接口不存在。", 404)
                need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "quote-flow",
                     "请求来源无效。", 403)
                length = int(self.headers.get("Content-Length", 0))
                need(0 < length <= 64 * 1024, "报价记录内容过大。", 413)
                data = json.loads(self.rfile.read(length))
                need(isinstance(data, dict), "请求格式无效。", 400)
                apply = quote_flow.register_dispatch if parts[1] == "dispatch" else quote_flow.add_followup
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    result = apply(db, COMPANY, OWNER, parts[0], data)
            self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def multipart(self, body):
        mime = self.headers.get("Content-Type", "")
        need(mime.startswith("multipart/form-data;"), "请通过表单提交文件。", 400)
        message = BytesParser(policy=default).parsebytes(
            ("Content-Type: " + mime + "\r\nMIME-Version: 1.0\r\n\r\n").encode() + body
        )
        parts = {
            part.get_param("name", header="content-disposition"): part.get_payload(decode=True)
            for part in message.iter_parts()
        }
        header = json.loads(parts.pop("quote"))
        need(isinstance(header, dict), "请求格式无效。", 400)
        return header, parts

    def reply_file(self, name, content):
        return self.reply(200, content, "application/octet-stream", {
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(name, safe=""),
        })

    def serve_cabinet_takeoff(self, db, task_id, steps, origin, member, exchange):
        need(len(steps) in (4, 5) and re.fullmatch(r"[1-9][0-9]{0,8}", steps[2]), "工程修订无效。", 404)
        revision = int(steps[2])
        if self.command == "POST":
            need(len(steps) == 4, "工程取量地址无效。", 404)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 <= length <= 64, "取量请求过大。", 413)
            self.rfile.read(length)
            with db:
                db.execute("BEGIN IMMEDIATE")
                task = engineering.find(db, COMPANY, task_id)
                need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
                engineering_takeoff.start(db, task, revision, exchange)
        else:
            need(self.command in ("GET", "HEAD"), "工程取量地址无效。", 404)
            task = engineering.find(db, COMPANY, task_id)
            need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
            if len(steps) == 5:
                content = engineering_takeoff.flat_image(db, task_id, revision, steps[4])
                return self.reply(200, content, "image/svg+xml; charset=utf-8", {
                    "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                })
        result = engineering_takeoff.view(db, task, revision, exchange, cad_root=getattr(self.server, "cad_drawing_root", None))
        return self.reply(200, encoded(result).encode())

    def serve_drawings(self, db, reference, revision, asset, member, exchange, *, workspace):
        read = self.command in ("GET", "HEAD")
        root = engineering_drawings.legacy_root(exchange, getattr(self.server, "cad_drawing_root", None))
        with db:
            if not read:
                db.execute("BEGIN IMMEDIATE")
            if workspace:
                row, task = engineering_projects.find(db, COMPANY, member, reference)
                need(row and task is None, "请从生效工程修订查看出图。", 404)
                subject = row["id"]
                versions = engineering_cabinet.previews(db, subject, workspace=True)
                active = next((item for item in versions if item["state"] == "ready"), None)
                project = row["name"]
                editable = True
                url = f"{engineering.BASE}{engineering_projects.PATH}/{reference}/previews/{revision}/drawings"
            else:
                task = engineering.find(db, COMPANY, reference)
                need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
                versions = engineering_changes.versions(db, task)
                need(any(version["revision"] == revision for version in versions), "未找到该工程修订。", 404)
                subject = task["id"]
                active = engineering_changes.baseline(db, task, versions)
                packet = engineering.configuration_packet(task)
                line = str(packet["lineNumber"]).zfill(2)
                project = f"{packet['quoteCode']}_明细{line}_{packet['original']['revisionLabel']}_{packet['name']}"
                editable = (task["state"] in {"working", "done"} and not engineering_changes.open_change(db, task))
                url = f"{engineering.BASE}/{reference}/cabinet/{revision}/drawings"
            allowed = bool(editable and active and active["revision"] == revision)
            selected = next((item for item in versions if item["revision"] == revision and item["state"] == "ready"), None)
            need(selected, "本版三维尚未归档。", 404)
            payload = json.loads(selected["payload"])
            if not workspace:
                quantity = packet["specs"].get("quantity")
                if positive(quantity):
                    value = float(quantity)
                    payload["quantity"] = int(value) if value.is_integer() else value
            if not read:
                engineering_drawings.start(db, subject, revision, workspace, exchange, root, payload, allowed)

        if asset:
            name, body = engineering_drawings.artifact(db, subject, revision, workspace, payload, root, exchange, asset)
            if asset.endswith(".svg"):
                return self.reply(200, body, "image/svg+xml; charset=utf-8", {
                    "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
                })
            return self.reply_file(engineering_drawings.download_name(project, revision, asset, name), body)

        result = engineering_drawings.public_drawings(db, subject, revision, workspace, exchange, root, payload, allowed, url)
        result["versions"] = engineering_drawings.archive_versions(
            db, subject, workspace, versions, active, exchange, root, result,
        )
        return self.reply(200, encoded(result).encode())

    def serve_cabinet(self, db, steps, origin, role, member):
        need(role == "engineering", "当前岗位无权查看柜体工程。", 403)
        task_id = uid(steps[0])
        exchange = getattr(self.server, "cad_exchange", None)
        if len(steps) >= 4 and steps[3] == "drawings":
            need(len(steps) in (4, 5) and re.fullmatch(r"[1-9][0-9]{0,8}", steps[2]), "工程修订无效。", 404)
            if self.command == "POST":
                need(len(steps) == 4 and origin in self.server.origins
                     and self.headers.get("X-NODO-Request") == "engineering", "请求来源无效。", 403)
                length = int(self.headers.get("Content-Length", 0))
                need(0 <= length <= 64, "出图请求过大。", 413)
                self.rfile.read(length)
            else:
                need(self.command in ("GET", "HEAD"), "出图地址无效。", 404)
            return self.serve_drawings(db, task_id, int(steps[2]), steps[4] if len(steps) == 5 else None,
                                       member, exchange, workspace=False)
        if len(steps) >= 4 and steps[3] == "takeoff":
            task = engineering.find(db, COMPANY, task_id)
            need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
            entry = next((item for item in engineering_changes.versions(db, task)
                          if str(item["revision"]) == steps[2]), None)
            need(entry, "未找到该工程修订。", 404)
            return self.serve_cabinet_takeoff(db, task_id, steps, origin, member, exchange)
        viewer = getattr(self.server, "price_viewer", None)
        viewer_available = bool(viewer and viewer.is_file())
        if self.command == "POST":
            need(len(steps) == 2, "柜体工程地址无效。", 404)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            need(0 < length <= 16 * 1024, "提交的柜体规格过大。", 413)
            data = json.loads(self.rfile.read(length))
            need(isinstance(data, dict), "请提交柜体规格。", 400)
            with db:
                db.execute("BEGIN IMMEDIATE")
                task = engineering.find(db, COMPANY, task_id)
                need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
                need(data.get("action") == "initialize", "配置调整请提交销售审批。", 409)
                engineering_changes.initialize(db, task, exchange)
        else:
            need(self.command in ("GET", "HEAD"), "柜体工程地址无效。", 404)
            task = engineering.find(db, COMPANY, task_id)
            need(task["assignee"] == member, "柜体工程仅对技术经办人开放。", 404)
            if len(steps) == 4 and steps[3] == "mesh":
                need(re.fullmatch(r"[1-9][0-9]{0,8}", steps[2]), "工程修订无效。", 404)
                need(any(item["revision"] == int(steps[2]) for item in engineering_changes.versions(db, task)),
                     "此修订尚未发布。", 404)
                return self.reply(200, engineering_cabinet.mesh_bytes(db, task_id, int(steps[2])))
            need(len(steps) == 2, "柜体工程地址无效。", 404)
        result = engineering_changes.verification_view(db, task, member, exchange, viewer_available, standard_parts,
                                                       cad_root=getattr(self.server, "cad_drawing_root", None))
        return self.reply(200, encoded(result).encode())

    def serve_configuration_change(self, db, steps, origin, role, member):
        submitting = len(steps) == 2
        need(self.command == "POST" and len(steps) in (2, 3), "变更审批地址无效。", 404)
        need(role == "engineering" if submitting else role in {"sales", "admin"},
             "当前岗位无权办理此工程变更。", 403)
        need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
             "请求来源无效。", 403)
        length = int(self.headers.get("Content-Length", 0))
        need(0 < length <= 128 * 1024, "变更申请内容过大。", 413)
        data = json.loads(self.rfile.read(length))
        need(isinstance(data, dict), "变更申请格式无效。")
        exchange = getattr(self.server, "cad_exchange", None)
        with db:
            db.execute("BEGIN IMMEDIATE")
            task = engineering.find(db, COMPANY, uid(steps[0]), owner=None if submitting else OWNER)
            if submitting:
                draft, plate_review = (engineering_projects.check_sent_draft(db, task, member, data["draftVersion"])
                                       if "draftVersion" in data else (None, None))
                proposal = data
                if draft:
                    proposal = {**json.loads(draft["draft"]), "version": task["version"],
                                "baseRevision": json.loads(draft["draft_base"])["revision"]}
                engineering_changes.submit(db, task, member, proposal, standard_parts,
                                           from_draft=bool(draft), plate_review=plate_review)
                if draft:
                    engineering_projects.clear_draft(db, draft)
            else:
                engineering_changes.decide(db, task, uid(steps[2]), OWNER, data, exchange)
        if submitting:
            viewer = getattr(self.server, "price_viewer", None)
            result = engineering_changes.verification_view(
                db, task, member, exchange, bool(viewer and viewer.is_file()), standard_parts,
                cad_root=getattr(self.server, "cad_drawing_root", None),
            )
        else:
            engineering_changes.refresh(db, task, exchange, standard_parts,
                                        cad_root=getattr(self.server, "cad_drawing_root", None))
            result = documents(db, task["quote_id"])
        return self.reply(200, encoded(result).encode())

    def serve_model_projects(self, db, steps, origin, role, member):
        need(role == "engineering", "当前岗位无权查看工程项目。", 403)
        read = self.command in ("GET", "HEAD")
        exchange = getattr(self.server, "cad_exchange", None)
        if len(steps) == 1 and read:
            return self.reply(200, encoded(engineering_projects.directory(db, COMPANY, member, exchange)).encode())

        reference = uid(steps[1]) if len(steps) > 1 else None
        path = steps[2:]
        if read and not (path and path[0] in {"previews", "hole-imports", "plate-review"}):
            need(reference and not path, "工程项目地址无效。", 404)
        data = None
        if not read:
            need(self.command == "POST", "工程项目地址无效。", 404)
            need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                 "请求来源无效。", 403)
            length = int(self.headers.get("Content-Length", 0))
            limit = {
                ("hole-imports",): hole_import.MAX_REQUEST,
                ("hole-imports", "apply"): 4 * 1024 * 1024,
                ("hole-imports", "datum"): 4096,
                ("hole-imports", "roles"): 4096,
                ("draft",): 4 * 1024 * 1024,
            }.get(tuple(path), 1024 * 1024)
            need(0 < length <= limit, "工程资料过大。", 413)
            data = json.loads(self.rfile.read(length))
            need(isinstance(data, dict), "工程资料格式无效。", 400)

        if path and path[0] == "previews":
            return self.serve_project_preview(db, reference, path, read, member, exchange)
        if path and path[0] == "hole-imports":
            return self.serve_hole_import(db, reference, path[1:], read, member, exchange, data)
        if read and path and path[0] == "plate-review":
            need(len(path) == 3 and path[2] == "mesh" and re.fullmatch(r"[1-9][0-9]{0,8}", path[1]),
                 "板面预览地址无效。", 404)
            row, _ = engineering_projects.find(db, COMPANY, member, reference)
            need(row, "此工程尚无板面预览。", 404)
            return self.reply(200, engineering_cabinet.mesh_bytes(db, row["id"], int(path[1]), plate_review=True))
        if path == ["delete"]:
            with db:
                db.execute("BEGIN IMMEDIATE")
                engineering_projects.delete_local(db, COMPANY, member, reference)
            return self.reply(200, b'{"deleted":true}')
        save_decision = None
        if not read:
            with db:
                db.execute("BEGIN IMMEDIATE")
                if reference is None:
                    reference = engineering_projects.create(db, COMPANY, member, data)
                else:
                    need(path in (["draft"], ["generate"], ["plate-review"]), "工程项目地址无效。", 404)
                    row, task = engineering_projects.find(db, COMPANY, member, reference, create_sales=True)
                    if path == ["draft"]:
                        saved = engineering_projects.save_draft(db, row, task, data)
                    elif path == ["plate-review"]:
                        engineering_projects.start_plate_review(db, row, task, data.get("version"), exchange)
                    else:
                        save_decision = engineering_projects.generate(
                            db, row, task, data.get("version"), exchange, standard_parts,
                            confirmation=data.get("confirmation"),
                        )
            if path == ["draft"]:
                return self.reply(200, encoded(saved).encode())
        row, task = engineering_projects.find(db, COMPANY, member, reference)
        viewer = getattr(self.server, "price_viewer", None)
        result = engineering_projects.view(db, row, task, member, exchange, bool(viewer and viewer.is_file()),
                                           standard_parts, cad_root=getattr(self.server, "cad_drawing_root", None))
        if save_decision is not None:
            result["saveDecision"] = save_decision
        return self.reply(200, encoded(result).encode())

    def serve_hole_import(self, db, reference, path, read, member, exchange, data):
        row, task = engineering_projects.find(db, COMPANY, member, reference)
        if not read and path == ["datum"]:
            if data.get("action") == "read":
                result = engineering_projects.hole_datum(db, row, task, data) if row else {"state": "empty", "version": None}
            else:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    row, task = engineering_projects.find(db, COMPANY, member, reference)
                    need(row, "请先导入工程原图。", 409)
                    result = engineering_projects.hole_datum(db, row, task, data)
            return self.reply(200, encoded(result).encode())
        need(row, "此工程尚无孔组。", 404)
        if not read and path == ["roles"]:
            result = engineering_projects.hole_import_roles(db, row, task, data)
            return self.reply(200, encoded(result).encode())
        if not read:
            need(not path or path == ["apply"], "孔组地址无效。", 404)
            with db:
                db.execute("BEGIN IMMEDIATE")
                row, task = engineering_projects.find(db, COMPANY, member, reference)
                need(row, "此工程尚无可用草稿。", 404)
                if path:
                    result = engineering_projects.apply_hole_batch(db, row, task, data)
                else:
                    result = {"id": engineering_projects.start_hole_import(db, row, task, data, exchange)}
            return self.reply(200 if path else 202, encoded(result).encode())
        need(len(path) == 1 or (len(path) == 2 and path[1] in {"preview", "original"}), "孔组地址无效。", 404)
        source = hole_import.source(db, row["id"], path[0])
        if len(path) == 1:
            with db:
                root = engineering_drawings.legacy_root(exchange, getattr(self.server, "cad_drawing_root", None))
                result = hole_import.status(db, exchange, source, root)
            return self.reply(200, encoded(result).encode())
        if path[1] == "original":
            content = db.execute("SELECT content FROM engineering_hole_sources WHERE id=?", (source["id"],)).fetchone()
            need(content, "孔组原图不存在。", 404)
            return self.reply_file(source["name"], content["content"])
        body, mime = hole_import.preview(exchange, source)
        return self.reply(200, body, mime, {
            "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        })

    def serve_project_preview(self, db, reference, path, read, member, exchange):
        need(len(path) in (3, 4) and re.fullmatch(r"[1-9][0-9]{0,8}", path[1]), "工程修订无效。", 404)
        revision = int(path[1])
        if path[2] == "drawings":
            need(read or len(path) == 3, "出图地址无效。", 404)
            return self.serve_drawings(db, reference, revision, path[3] if len(path) == 4 else None,
                                       member, exchange, workspace=True)
        row, task = engineering_projects.find(db, COMPANY, member, reference)
        need(row, "该工程还没有归档三维。", 404)
        if read and path[2:] == ["mesh"]:
            return self.reply(200, engineering_cabinet.mesh_bytes(db, row["id"], revision, workspace=True))
        need(path[2] == "takeoff" and (read or len(path) == 3), "工程取量地址无效。", 404)
        editable = task is None or engineering_projects.editable_sales(db, task)
        if not read:
            with db:
                db.execute("BEGIN IMMEDIATE")
                row, task = engineering_projects.find(db, COMPANY, member, reference)
                need(task is None or engineering_projects.editable_sales(db, task), "当前工程只能查看取量。", 409)
                engineering_takeoff.start(db, row, revision, exchange, workspace=True)
        elif len(path) == 4:
            engineering_takeoff.require_model(db, row, revision, workspace=True)
            content = engineering_takeoff.flat_image(db, row["id"], revision, path[3], workspace=True)
            return self.reply(200, content, "image/svg+xml; charset=utf-8", {
                "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
            })
        root = f"{engineering.BASE}{engineering_projects.PATH}/{reference}/previews/{revision}/takeoff"
        result = engineering_takeoff.view(db, row, revision, exchange, workspace=True, root=root, editable=editable,
                                         cad_root=getattr(self.server, "cad_drawing_root", None))
        return self.reply(200, encoded(result).encode())

    def serve_engineering(self, route, origin):
        role = self.server.role
        member = getattr(self.server, "engineering_user", "zhou")
        tail = route.path.removeprefix(engineering.BASE).strip("/")
        steps = tail.split("/") if tail else []
        db = connect(self.server.db_path)
        try:
            if steps and steps[0] == engineering_projects.PATH.lstrip("/"):
                return self.serve_model_projects(db, steps, origin, role, member)
            if len(steps) >= 2 and steps[1] == "cabinet":
                return self.serve_cabinet(db, steps, origin, role, member)
            if len(steps) >= 2 and steps[1] == "changes":
                return self.serve_configuration_change(db, steps, origin, role, member)
            if self.command in ("GET", "HEAD"):
                need(role == "engineering", "当前岗位无权查看技术任务队列。", 403)
                if not steps:
                    result = engineering.queue(db, COMPANY, member)
                    result["recentResources"] = price_library.recent_views(db, COMPANY, member)
                elif steps[0] == "models":
                    need(len(steps) <= 2, "模型资料地址无效。", 404)
                    db.execute("BEGIN")
                    if len(steps) == 1:
                        result = engineering_models.directory(db, COMPANY, member)
                    else:
                        versions = parse_qs(route.query, keep_blank_values=True).get("version", [])
                        need(len(versions) == 1, "请指定要查看的模型版次。")
                        result = engineering_models.detail(
                            db, COMPANY, member, steps[1], versions[0],
                            root=self.server.price_assets, covers=self.server.price_covers,
                        )
                else:
                    need(len(steps) == 3 and steps[1] == "files", "技术交接地址无效。", 404)
                    task = engineering.find(db, COMPANY, uid(steps[0]))
                    file, content = engineering.download(db, task, uid(steps[2]))
                    return self.reply_file(file["name"], content)
            else:
                need(self.command == "POST", "技术交接接口不存在。", 404)
                action = steps[1] if len(steps) == 2 else ""
                saving_files = action == "supplement"
                if not steps or saving_files:
                    need(role in {"sales", "admin"}, "只有销售可发起交接或补件。", 403)
                else:
                    need(role == "engineering", "当前岗位无权办理技术任务。", 403)
                    need(action in {"claim", "return", "complete"}, "技术交接接口不存在。", 404)
                need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "engineering",
                     "请求来源无效。", 403)
                limit = MAX_BODY if saving_files else 64 * 1024
                length = int(self.headers.get("Content-Length", 0))
                need(0 < length <= limit, "提交的交接资料过大。", 413)
                body = self.rfile.read(length)
                if saving_files:
                    data, parts = self.multipart(body)
                    uploads = uploaded_files(data, parts, 20)
                else:
                    data = json.loads(body)
                    need(isinstance(data, dict), "请求格式无效。", 400)
                db.execute("BEGIN IMMEDIATE")
                if not steps:
                    doc = documents(db, uid(data.get("quoteId")))
                    lid = uid(data.get("lineId"))
                    line = next((line for line in doc["lines"] if line["key"] == lid), None)
                    need(line, "此报价没有这项明细。", 404)
                    engineering.send(db, COMPANY, doc, line, data, standard_parts(line["fields"]))
                    result = documents(db, doc["id"])
                elif saving_files:
                    task = engineering.find(db, COMPANY, uid(steps[0]), owner=OWNER)
                    engineering.supplement(db, task, data, uploads)
                    result = documents(db, task["quote_id"])
                else:
                    task = engineering.find(db, COMPANY, uid(steps[0]))
                    need(action == "claim" or not engineering_changes.open_change(db, task),
                         "请先处理当前的配置变更，再办理技术核对。", 409)
                    if action == "complete":
                        proposal = engineering.latest_change(db, task["id"])
                        need(not proposal or proposal["state"] != "failed",
                             "请修正生成失败的配置变更并重新送审，再完成核对。", 409)
                        draft = engineering_projects.sales_project(db, task, member)
                        need(not draft or not draft["draft"], "请先处理已暂存的工程变更，再完成核对。", 409)
                    engineering.act(db, task, action, member, data)
                    result = engineering.view(db, engineering.find(db, COMPANY, task["id"]), member)
                db.commit()
            return self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def serve_price_library(self, route, origin):
        base, path = price_library.BASE, route.path
        role = self.server.role
        read = self.command in {"GET", "HEAD"}
        if read and path == base + "/viewer.js":
            need(role in price_library.VIEWER_ROLES | {"sales"}, "当前岗位无权预览三维。", 403)
            bundle = self.server.price_viewer
            need(bundle and bundle.is_file(), "三维查看器暂未连接。", 404)
            return self.reply(200, bundle.read_bytes(), "text/javascript; charset=utf-8")
        query = parse_qs(route.query)
        qid, lid = query.get("quote", [None])[0], query.get("line", [None])[0]
        scoped = bool(qid or lid)
        db = connect(self.server.db_path)
        try:
            if scoped:
                need(read and qid and lid and role in {"sales", "admin"}, "报价选料访问无效。", 403)
                qid, lid = uid(qid), uid(lid)
                record(db, qid)
                need(db.execute("SELECT 1 FROM lines WHERE quote_id=? AND id=?", (qid, lid)).fetchone(),
                     "找不到此报价明细。", 404)
            root, covers = self.server.price_assets, self.server.price_covers
            history = re.fullmatch(re.escape(base) + r"/([^/]+)/history", path)
            if read and path == base:
                result = price_library.directory(db, COMPANY, query.get("kind", ["accessory"])[0],
                                                 role, root, covers, qid, lid)
            elif read and history:
                need(not scoped, "报价选料不能读取其他报价明细。", 403)
                result = price_library.quote_history(db, COMPANY, OWNER, history[1], role)
            elif read:
                match = re.fullmatch(re.escape(base) + r"/asset/([^/]+)/(thumbnail|mesh)", path)
                need(match is not None, "价格资源不存在。", 404)
                key, resource = match.groups()
                row = price_library.find(db, COMPANY, key)
                meta = json.loads(row["metadata"])
                need(meta["selectable"] if scoped else role in price_library.LIBRARY_ROLES, "无权读取此型号。", 403)
                if resource == "mesh":
                    need(scoped or role in price_library.VIEWER_ROLES, "当前岗位无权预览三维。", 403)
                need(meta[resource], "此版本暂无预览文件。", 404)
                selected_root = covers if resource == "thumbnail" and query.get("scale") == ["2"] else root
                file = price_library.asset_path(selected_root, meta["asset"], resource)
                need(file, "预览文件暂不可用。", 404)
                return self.reply(200, file.read_bytes(), "image/png" if resource == "thumbnail" else
                                  "application/json; charset=utf-8")
            else:
                match = re.fullmatch(re.escape(base) + r"/([^/]+)", path)
                archive = re.fullmatch(re.escape(base) + r"/([^/]+)/archive", path)
                opened = re.fullmatch(re.escape(base) + r"/([^/]+)/view", path)
                creating = self.command == "POST" and path == base
                updating = self.command == "PUT" and match
                archiving = self.command == "POST" and archive
                recording = self.command == "POST" and opened
                need(creating or updating or archiving or recording, "价格接口不存在。", 404)
                if recording:
                    need(role == "engineering", "当前岗位无权记录技术资料。", 403)
                else:
                    need(role in price_library.EDITOR_ROLES, "当前岗位无权维护价格档案。", 403)
                need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "prices",
                     "请求来源无效。", 403)
                length = int(self.headers.get("Content-Length", 0))
                need(0 < length <= 16 * 1024, "价格档案格式无效。", 413)
                data = json.loads(self.rfile.read(length))
                need(isinstance(data, dict), "价格档案格式无效。")
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    if recording:
                        result = price_library.record_view(
                            db, COMPANY, self.server.engineering_user, opened[1], data, now(),
                        )
                    elif archiving:
                        result = price_library.archive_price(db, COMPANY, archive[1], data)
                    else:
                        row = (price_library.create_price(db, COMPANY, data) if creating else
                               price_library.update_price(db, COMPANY, match[1], data))
                        result = price_library.public_record(row, root=root, covers=covers,
                                                             view=role in price_library.VIEWER_ROLES, editable=True)
            return self.reply(201 if self.command == "POST" and path == base else 200, encoded(result).encode())
        finally:
            db.close()

    def run(self):
        host = "127.0.0.1:" + str(self.server.server_port)
        need(self.headers.get("Host") == host, "访问地址无效。", 403)
        origin = self.headers.get("Origin")
        need(not origin or origin in self.server.origins, "来源未获授权。", 403)
        route = urlsplit(self.path)
        path = route.path
        if path == "/favicon.ico" and self.command in ("GET", "HEAD"):
            return self.reply(204)
        if self.command == "OPTIONS":
            return self.reply(
                204,
                extra={
                    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
                    "Access-Control-Allow-Headers": "Content-Type,X-NODO-Request",
                },
            )
        if path == price_library.BASE or path.startswith(price_library.BASE + "/"):
            return self.serve_price_library(route, origin)
        if path == quote_flow.BASE or path.startswith(quote_flow.BASE + "/"):
            return self.serve_quote_flow(path, origin)
        if path == engineering.BASE or path.startswith(engineering.BASE + "/"):
            return self.serve_engineering(route, origin)
        if self.command in ("GET", "HEAD") and path.startswith(BASE + "/pdf-assets/"):
            match = re.fullmatch(
                re.escape(BASE)
                + r"/pdf-assets/(cmaps|standard_fonts|iccs|wasm|build)/([A-Za-z0-9_.-]+)",
                path,
            )
            need(match and not match[2].startswith("."), "阅图资源不存在。", 404)
            if match[1] == "build":
                need(match[2] in {"pdf.min.mjs", "pdf.worker.min.mjs"}, "阅图资源不存在。", 404)
            asset = ROOT / "arc-segmented-control/node_modules/pdfjs-dist" / match[1] / match[2]
            need(asset.is_file(), "阅图资源未安装，请先安装锁定的前端依赖。", 404)
            mime = {
                ".wasm": "application/wasm",
                ".js": "text/javascript",
                ".mjs": "text/javascript",
            }.get(asset.suffix, "application/octet-stream")
            return self.reply(200, asset.read_bytes(), mime)
        customer_api = path == CUSTOMERS or path.startswith(CUSTOMERS + "/")
        if self.server.role == "engineering":
            need(
                not path.startswith(BASE + "/") and path not in {"/costing", "/costing-inbox.html"},
                "当前岗位无权访问报价选型或核算收件。", 403,
            )
        if self.command in ("GET", "HEAD") and not path.startswith(BASE + "/") and not customer_api:
            if path in ("/", "/costing"):
                path = (
                    "/costing-inbox.html"
                    if path == "/costing" or self.server.role == "costing"
                    else WORKBENCH_PAGE
                )
            need(path in STATIC, "页面不存在。", 404)
            file = ROOT / path[1:]
            body = file.read_bytes()
            if path == WORKBENCH_PAGE:
                role_meta = f'<meta name="nodo-workspace-role" content="{self.server.role}">'.encode("ascii")
                body = body.replace(WORKSPACE_ROLE_META, role_meta, 1)
            return self.reply(200, body, MIMES[file.suffix])
        db = connect(self.server.db_path)
        try:
            if customer_api:
                need(self.server.role in {"sales", "admin"}, "当前岗位无权访问客户档案。", 403)
                key = path[len(CUSTOMERS):].lstrip("/")
                if self.command == "GET":
                    result = customers.get(db, COMPANY, key) if key else customers.directory(db, COMPANY)
                else:
                    updating = self.command == "PUT" and bool(key)
                    need(updating or (self.command == "POST" and not key), "客户接口不存在。", 404)
                    need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "customers", "请求来源无效。", 403)
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= 512 * 1024, "客户资料过大。", 413)
                    data = json.loads(self.rfile.read(length))
                    need(isinstance(data, dict) and (not key or key == data.get("id")), "客户标识无效。", 400)
                    db.execute("BEGIN IMMEDIATE")
                    result = customers.save(db, COMPANY, OWNER, data, updating=updating)
                    db.commit()
            elif path == BASE + "/inbox" and self.command == "GET":
                result = [
                    json.loads(row[0])
                    for row in db.execute(
                        "SELECT c.snapshot FROM costing c JOIN quotes q ON q.id=c.quote_id WHERE q.company=? ORDER BY received DESC,c.rowid DESC",
                        (COMPANY,),
                    )
                ]
            elif path.startswith(BASE + "/files/") and self.command == "GET":
                ident = uid(path.rsplit("/", 1)[1])
                row = db.execute(
                    "SELECT f.meta,f.content FROM files f JOIN quotes q ON q.id=f.quote_id WHERE f.id=? AND q.company=? AND (q.owner=? OR EXISTS(SELECT 1 FROM costing c WHERE c.quote_id=f.quote_id AND c.line_id=f.line_id))",
                    (ident, COMPANY, OWNER if self.server.role in {"sales", "admin"} else ""),
                ).fetchone()
                need(row, "原件不存在或不可读取。", 404)
                return self.reply_file(json.loads(row["meta"])["name"], row["content"])
            else:
                need(self.server.role in {"sales", "admin"}, "核算收件端只读。", 403)
                prefix = BASE + "/quotes"
                need(path == prefix or path.startswith(prefix + "/"), "接口不存在。", 404)
                rest = path[len(prefix) :].strip("/").split("/") if path != prefix else []
                if self.command == "GET":
                    need(len(rest) <= 1, "地址无效。", 404)
                    quote_id = uid(rest[0]) if rest else None
                    applying = db.execute(
                        """SELECT t.id FROM engineering_configuration_changes c
                           JOIN engineering_tasks t ON t.id=c.task_id JOIN quotes q ON q.id=t.quote_id
                           WHERE c.state='applying' AND c.company=? AND t.company=? AND q.company=? AND q.owner=?
                             AND (? IS NULL OR q.id=?)""",
                        (COMPANY, COMPANY, COMPANY, OWNER, quote_id, quote_id),
                    ).fetchall()
                    for row in applying:
                        task = engineering.find(db, COMPANY, row["id"], owner=OWNER)
                        engineering_changes.refresh(db, task, getattr(self.server, "cad_exchange", None), standard_parts,
                                                    cad_root=getattr(self.server, "cad_drawing_root", None))
                    result = (
                        documents(db, quote_id)
                        if rest
                        else [
                            documents(db, row[0])
                            for row in db.execute(
                                "SELECT id FROM quotes WHERE company=? AND owner=? ORDER BY rowid DESC",
                                (COMPANY, OWNER),
                            )
                        ]
                    )
                else:
                    need(
                        origin in self.server.origins
                        and self.headers.get("X-NODO-Request") == "selection",
                        "请求来源无效。",
                        403,
                    )
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= MAX_BODY, "本次原图和表单合计须小于 128 MiB。", 413)
                    body = self.rfile.read(length)
                    if self.command == "POST" and (
                        not rest or (len(rest) == 4 and rest[1] == "lines" and rest[3] == "files")
                    ):
                        header, parts = self.multipart(body)
                        db.execute("BEGIN IMMEDIATE")
                        result = (
                            register(db, header, parts)
                            if not rest
                            else add_originals(db, uid(rest[0]), uid(rest[2]), header, parts)
                        )
                    else:
                        data = json.loads(body)
                        need(isinstance(data, dict), "请求格式无效。", 400)
                        db.execute("BEGIN IMMEDIATE")
                        if len(rest) == 2 and rest[1] == "submit" and self.command == "POST":
                            result = submit(db, uid(rest[0]), data)
                        elif len(rest) == 3 and rest[1] == "lines" and self.command == "PUT":
                            result = save_line(db, uid(rest[0]), uid(rest[2]), data)
                        else:
                            raise Problem(404, "接口不存在。")
                    db.commit()
            self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def dispatch(self):
        try:
            self.run()
        except Problem as e:
            self.reply(e.status, encoded({"error": e.message}).encode())
        except (ValueError, TypeError, KeyError, AttributeError):
            self.reply(400, encoded({"error": "数据格式无效，请重新核对。"}).encode())
        except (sqlite3.Error, OSError) as e:
            if isinstance(e, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
                return
            self.reply(503, encoded({"error": "工作区暂时无法读写，请重试。"}).encode())

    do_OPTIONS = do_GET = do_HEAD = do_POST = do_PUT = dispatch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=53252)
    parser.add_argument(
        "--database",
        type=Path,
        default=Path(os.getenv("LOCALAPPDATA", Path.home()))
        / "brand-nodo"
        / "selection"
        / "workbench.sqlite3",
    )
    parser.add_argument("--role", choices=("sales", "costing", "engineering", "admin"), default="sales")
    parser.add_argument("--engineering-user", choices=tuple(engineering.MEMBERS), default="zhou",
                        help="本机技术岗预览身份，只用于售前接单验收")
    parser.add_argument("--allow-origin", action="append", default=[])
    parser.add_argument("--price-catalog", type=Path, help="导入当前公司已授权的本机价格目录")
    parser.add_argument("--price-assets", type=Path, help="旧模型 catalog 目录，含 meshes 和 thumbnails")
    parser.add_argument("--price-viewer", type=Path, help="已授权的旧版 viewport.min.js")
    parser.add_argument("--cad-exchange", type=Path, help="本机已授权的旧版 CAD 任务交换目录")
    parser.add_argument("--cad-drawing-root", type=Path, help="旧版 NODO 出图资源所在的本机项目目录")
    parser.add_argument("--price-covers", type=Path, help="可选的高清封面目录，含 thumbnails")
    parser.add_argument("--approved-quotes", type=Path, help="由工作区运维提供，关联原报价的已批准版本清单")
    args = parser.parse_args()
    init(args.database)
    if args.approved_quotes:
        db = connect(args.database)
        try:
            with db:
                db.execute("BEGIN IMMEDIATE")
                quote_flow.import_approved_versions(
                    db, COMPANY, OWNER, json.loads(args.approved_quotes.read_text(encoding="utf-8-sig"))
                )
        finally:
            db.close()
    if args.price_catalog:
        db = connect(args.database)
        try:
            price_library.import_snapshot(db, COMPANY, args.price_catalog)
        finally:
            db.close()
    service = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    service.role = args.role
    service.engineering_user = args.engineering_user
    service.db_path = args.database
    service.origins = {"http://127.0.0.1:" + str(service.server_port), *args.allow_origin}
    service.price_assets = args.price_assets
    service.price_viewer = args.price_viewer
    service.cad_exchange = args.cad_exchange.resolve() if args.cad_exchange else None
    service.cad_drawing_root = args.cad_drawing_root.resolve() if args.cad_drawing_root else None
    service.price_covers = args.price_covers
    service.serve_forever()


if __name__ == "__main__":
    main()
