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
from urllib.parse import quote, urlsplit

import customers
from workspace_common import Problem, encoded, need, string, uid

ROOT = Path(__file__).resolve().parents[1]
BASE = "/api/selection"
CUSTOMERS = "/api/customers"
COMPANY, OWNER = "nodo", "lin"
MAX_BODY = 128 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS quotes(id TEXT PRIMARY KEY, company TEXT NOT NULL, owner TEXT NOT NULL, code TEXT NOT NULL, header TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lines(quote_id TEXT NOT NULL REFERENCES quotes(id), id TEXT NOT NULL, ordinal INTEGER NOT NULL, seed TEXT NOT NULL, fields TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, reason TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(quote_id,id));
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, line_id TEXT NOT NULL, meta TEXT NOT NULL, content BLOB NOT NULL, FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id));
CREATE TABLE IF NOT EXISTS costing(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL, line_id TEXT NOT NULL, revision INTEGER NOT NULL, snapshot TEXT NOT NULL, received TEXT NOT NULL, UNIQUE(quote_id,line_id), FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id));
"""
STATIC = {
    "/project-workbench.html",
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
        db.executescript(SCHEMA + customers.SCHEMA)
    finally:
        db.close()


def record(db, qid):
    row = db.execute(
        "SELECT * FROM quotes WHERE id=? AND company=? AND owner=?", (qid, COMPANY, OWNER)
    ).fetchone()
    need(row, "未找到此工作区的报价。", 404)
    return row


def documents(db, qid):
    record(db, qid)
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
    return {**json.loads(record(db, qid)["header"]), "lines": lines}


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
        need(
            isinstance(point, dict)
            and point.get("file") in files
            and type(point.get("page")) is int
            and point["page"] > 0,
            "原图依据不属于当前明细。",
        )
        need(
            all(type(point.get(k)) in (float, int) and 0 <= point[k] <= 1 for k in ("x", "y")),
            "原图定位无效。",
        )
    fields["evidence"] = ev
    if confirm:
        need(fields["kind"] in ("cabinet", "sheet", "other"), "请选择选型类别。")
        need(positive(fields["quantity"]) and fields["unit"], "请核对数量和单位。")
        if fields["kind"] == "cabinet":
            need(
                fields["model"]
                and all(positive(fields[k]) for k in ("width", "depth", "height", "thickness")),
                "请核对柜型、宽、深、柜体高和板厚。",
            )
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
    items = header.get("files")
    need(isinstance(items, list) and 0 < len(items) <= 100, "请选择原件。")
    revision = string(header.get("revisionLabel"), 80)
    for item in items:
        name = string(item.get("name"), 450)
        content = parts.pop(item.get("part"), None)
        need(name and content, "文件内容为空。")
        fid = str(uuid.uuid4())
        meta = {
            "id": fid,
            "name": name,
            "size": len(content),
            "revisionLabel": revision,
            "sha256": hashlib.sha256(content).hexdigest(),
        }
        db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (fid, qid, lid, encoded(meta), content))
    need(not parts, "存在未关联的原件。")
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
                "line": line,
                "receipt": rid,
                "received": at,
                "receiver": "核算岗",
                "standardParts": standard_parts(line["fields"]),
                "ruleVersion": AE_POLICY["version"],
            }
        )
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

    def run(self):
        host = "127.0.0.1:" + str(self.server.server_port)
        need(self.headers.get("Host") == host, "访问地址无效。", 403)
        origin = self.headers.get("Origin")
        need(not origin or origin in self.server.origins, "来源未获授权。", 403)
        path = urlsplit(self.path).path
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
        if self.command in ("GET", "HEAD") and not path.startswith(BASE + "/") and not customer_api:
            if path in ("/", "/costing"):
                path = (
                    "/costing-inbox.html"
                    if path == "/costing" or self.server.role == "costing"
                    else "/project-workbench.html"
                )
            need(path in STATIC, "页面不存在。", 404)
            file = ROOT / path[1:]
            return self.reply(200, file.read_bytes(), MIMES[file.suffix])
        db = connect(self.server.db_path)
        try:
            if customer_api:
                need(self.server.role == "sales", "当前岗位无权访问客户档案。", 403)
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
                    (ident, COMPANY, OWNER if self.server.role == "sales" else ""),
                ).fetchone()
                need(row, "原件不存在或不可读取。", 404)
                return self.reply(
                    200,
                    row["content"],
                    "application/octet-stream",
                    {
                        "Content-Disposition": "attachment; filename*=UTF-8''"
                        + quote(json.loads(row["meta"])["name"], safe="")
                    },
                )
            else:
                need(self.server.role == "sales", "核算收件端只读。", 403)
                prefix = BASE + "/quotes"
                need(path == prefix or path.startswith(prefix + "/"), "接口不存在。", 404)
                rest = path[len(prefix) :].strip("/").split("/") if path != prefix else []
                if self.command == "GET":
                    need(len(rest) <= 1, "地址无效。", 404)
                    result = (
                        documents(db, uid(rest[0]))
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
                        mime = self.headers.get("Content-Type", "")
                        need(mime.startswith("multipart/form-data;"), "请随报价提交原图。", 400)
                        msg = BytesParser(policy=default).parsebytes(
                            ("Content-Type: " + mime + "\r\nMIME-Version: 1.0\r\n\r\n").encode() + body
                        )
                        parts = {
                            part.get_param("name", header="content-disposition"): part.get_payload(
                                decode=True
                            )
                            for part in msg.iter_parts()
                        }
                        header = json.loads(parts.pop("quote"))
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
    parser.add_argument("--role", choices=("sales", "costing"), default="sales")
    parser.add_argument("--allow-origin", action="append", default=[])
    args = parser.parse_args()
    init(args.database)
    service = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    service.role = args.role
    service.db_path = args.database
    service.origins = {"http://127.0.0.1:" + str(service.server_port), *args.allow_origin}
    service.serve_forever()


if __name__ == "__main__":
    main()
