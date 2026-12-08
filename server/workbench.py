"""Local NODO selection and costing handoff. Run with Python 3.10+ (stdlib only)."""

import argparse
import hashlib
import json
import math
import os
import re
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime, timezone
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import parse_qs, quote, urlsplit

import accounts
import customers
import engineering_handoff as engineering
import engineering_models
import office_pages
import price_library
import quote_flow
from workspace_common import Problem, drawing_point, encoded, need, string, uid

ROOT = Path(__file__).resolve().parents[1]
BASE = "/api/selection"
CUSTOMERS = "/api/customers"
WORKBENCH_PAGE = "/project-workbench.html"
WORKSPACE_ROLE_META = b'<meta name="nodo-workspace-role" content="preview">'
WORKSPACE_ACCOUNT = b'<script type="application/json" id="nodo-account">null</script>'
LOGIN_ASSETS = {"/workbench-theme.css", "/assets/brand/space-grotesk-nodo-700.woff2", "/favicon.ico"}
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
        db.executescript(
            SCHEMA + accounts.SCHEMA + customers.SCHEMA + price_library.SCHEMA + quote_flow.SCHEMA + engineering.SCHEMA
        )
        with db:
            db.execute("BEGIN IMMEDIATE")
            price_library.ensure_schema(db)
            engineering.ensure_schema(db)
    finally:
        db.close()


def record(db, qid, principal=None):
    row = db.execute(
        "SELECT * FROM quotes WHERE id=? AND company=? AND owner=?",
        (qid, COMPANY, principal.id if principal else OWNER),
    ).fetchone()
    need(row, "未找到此工作区的报价。", 404)
    return row


def documents(db, qid, principal=None):
    header = json.loads(record(db, qid, principal)["header"])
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


def register(db, header, parts, principal=None):
    qid = uid(header.get("id"))
    owner = principal.id if principal else OWNER
    need(
        header.get("kind") == "quote"
        and header.get("companyId") == COMPANY
        and header.get("ownerId") == owner,
        "只能办理当前销售工作区的报价。",
        403,
    )
    if db.execute("SELECT 1 FROM quotes WHERE id=?", (qid,)).fetchone():
        return documents(db, qid, principal)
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
        info.update(customers.quotation_party(
            db, COMPANY, header["customerId"], header.get("contactId"),
            owner=principal.id if principal else None,
        ))
    if principal:
        info.update({"owner": principal.name, "company": "NODO"})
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
    info.update({"id": qid, "companyId": COMPANY, "ownerId": owner})
    db.execute(
        "INSERT INTO quotes VALUES(?,?,?,?,?)", (qid, COMPANY, owner, info["code"], encoded(info))
    )
    if principal:
        db.execute("INSERT INTO office_quote_teams VALUES(?,?)", (qid, principal.team))
        accounts.audit(db, principal.id, "新建报价", qid)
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
    return documents(db, qid, principal)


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


def save_line(db, qid, lid, data, principal=None):
    doc = documents(db, qid, principal)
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
    engineering.before_selection_change(db, qid, lid, doc["owner"])
    db.execute(
        "UPDATE lines SET fields=?,status=?,revision=revision+1,reason=?,updated=? WHERE quote_id=? AND id=?",
        (encoded(fields), status, reason if status == "missing" else "", now(), qid, lid),
    )
    return documents(db, qid, principal)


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


def add_originals(db, qid, lid, header, parts, principal=None):
    doc = documents(db, qid, principal)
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
    return documents(db, qid, principal)


def submit(db, qid, data, principal=None):
    doc = documents(db, qid, principal)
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
        if principal:
            accounts.audit(db, principal.id, "提交核算", rid)
        db.execute(
            "UPDATE lines SET status='submitted',updated=? WHERE quote_id=? AND id=?", (at, qid, key)
        )
    return documents(db, qid, principal)


def sales_response(documents):
    for doc in documents if isinstance(documents, list) else [documents]:
        lines = [doc["line"]] if "line" in doc else doc.get("lines", [])
        for line in lines:
            for group in line["fields"].get("catalogParts", {}).values():
                for item in group:
                    price_library.hide_prices(item)
    return documents


class Handler(BaseHTTPRequestHandler):
    principal = None
    timeout = 30

    @property
    def office_origin(self):
        return getattr(self.server, "office_origin", None)

    @property
    def role(self):
        return self.principal.role if self.principal else self.server.role

    @property
    def owner(self):
        return self.principal.id if self.principal else OWNER

    def log_message(self, *args):
        pass

    def reply(self, status, body=b"", mime="application/json; charset=utf-8", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        origin = self.headers.get("Origin")
        if self.office_origin:
            self.send_header("Referrer-Policy", "same-origin")
            self.send_header("X-Frame-Options", "DENY")
        elif origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def redirect(self, location, cookie=None):
        headers = {"Location": location}
        if cookie is not None:
            headers["Set-Cookie"] = cookie
        return self.reply(303, extra=headers)

    def sign_in_page(self, page, message="", status=200):
        return self.reply(status, office_pages.form(page, message), mime=MIMES[".html"], extra={
            "Content-Security-Policy": (
                "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
                "form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
            )
        })

    def form_data(self):
        need(self.headers.get_content_type() == "application/x-www-form-urlencoded", "表单格式无效。", 400)
        length = int(self.headers.get("Content-Length", 0))
        need(0 < length <= 4096, "表单内容过长。", 413)
        fields = parse_qs(self.rfile.read(length).decode("utf-8"), max_num_fields=5, keep_blank_values=True)
        need(all(len(value) == 1 for value in fields.values()), "表单格式无效。", 400)
        return {key: value[0] for key, value in fields.items()}

    def serve_office(self, path):
        reading = self.command in {"GET", "HEAD"}
        if reading and path in LOGIN_ASSETS:
            return False
        token = accounts.read_token(self.headers.get("Cookie"))
        secure = self.office_origin.startswith("https://")
        with closing(connect(self.server.db_path)) as db:
            self.principal = accounts.session_account(db, token)
            if path == "/login":
                if reading:
                    if not self.principal:
                        self.sign_in_page("login")
                    else:
                        self.redirect("/account/password" if self.principal.temporary else "/")
                else:
                    need(self.command == "POST", "登录地址无效。", 405)
                    form = self.form_data()
                    username, password = form.get("username", "").strip().lower(), form.get("password", "")
                    need(accounts.LOGIN_NAME.fullmatch(username) and 0 < len(password) <= 128,
                         "工号或密码不正确。", 401)
                    self.server.login_attempts.take(username)
                    need(self.server.auth_slots.acquire(blocking=False), "登录繁忙，请稍候重试。", 429)
                    try:
                        with db:
                            db.execute("BEGIN IMMEDIATE")
                            current = accounts.authenticate(db, username, password)
                            accounts.end_session(db, token)
                            new_token = accounts.new_session(db, current)
                    finally:
                        self.server.auth_slots.release()
                    self.server.login_attempts.clear(username)
                    self.redirect("/account/password" if current.temporary else "/",
                                  accounts.cookie_header(new_token, secure=secure))
                return True
            if path == "/logout" and self.command == "POST":
                with db:
                    accounts.end_session(db, token)
                self.redirect("/login", accounts.cookie_header(secure=secure))
                return True
            if not self.principal:
                if reading and not path.startswith("/api/"):
                    self.redirect("/login")
                    return True
                raise Problem(401, "请登录工作台。")
            if path == "/account/password":
                if reading:
                    self.sign_in_page("password", "请先修改初始密码。" if self.principal.temporary else "")
                else:
                    need(self.command == "POST", "改密地址无效。", 405)
                    form = self.form_data()
                    old, password = form.get("password", ""), form.get("new_password", "")
                    need(0 < len(old) <= 128 and 12 <= len(password) <= 128, "请填写当前密码和 12 至 128 字符的新密码。")
                    need(password == form.get("confirmation") and password != old, "请确认两次新密码一致，并使用不同的密码。")
                    with db:
                        db.execute("BEGIN IMMEDIATE")
                        current = accounts.session_account(db, token)
                        need(current, "登录已失效，请重新登录。", 401)
                        accounts.authenticate(db, current.username, old)
                        accounts.change_password(db, current, password, temporary=False, actor=current.id)
                        new_token = accounts.new_session(db, current)
                    self.redirect("/", accounts.cookie_header(new_token, secure=secure))
                return True
            if self.principal.temporary:
                if reading and not path.startswith("/api/"):
                    self.redirect("/account/password")
                    return True
                raise Problem(403, "请先修改初始密码。")
        return False

    def serve_quote_flow(self, path, origin):
        quote_flow.require_role(self.role)
        suffix = path[len(quote_flow.BASE):]
        parts = suffix[1:].split("/") if suffix else []
        db = connect(self.server.db_path)
        try:
            if self.command == "GET":
                need(len(parts) <= 1, "报价版本接口不存在。", 404)
                with db:
                    db.execute("BEGIN")
                    result = (quote_flow.get_version(db, COMPANY, self.owner, parts[0]) if parts
                              else quote_flow.versions(db, COMPANY, self.owner))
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
                    result = apply(db, COMPANY, self.owner, parts[0], data)
                    if self.principal:
                        accounts.audit(db, self.owner, "登记发出" if parts[1] == "dispatch" else "报价跟进", parts[0])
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

    def serve_engineering(self, route, origin):
        role = self.role
        member = self.owner if self.principal else getattr(self.server, "engineering_user", "zhou")
        team = self.principal.team if self.principal else None
        tail = route.path.removeprefix(engineering.BASE).strip("/")
        steps = tail.split("/") if tail else []
        db = connect(self.server.db_path)
        try:
            if self.command in ("GET", "HEAD"):
                need(role == "engineering", "当前岗位无权查看技术任务队列。", 403)
                if not steps:
                    result = engineering.queue(db, COMPANY, member, team=team)
                    result["recentResources"] = price_library.recent_views(db, COMPANY, member)
                elif steps[0] == "models":
                    need(len(steps) <= 2, "模型资料地址无效。", 404)
                    db.execute("BEGIN")
                    if len(steps) == 1:
                        result = engineering_models.directory(db, COMPANY, member, team=team)
                    else:
                        versions = parse_qs(route.query, keep_blank_values=True).get("version", [])
                        need(len(versions) == 1, "请指定要查看的模型版次。")
                        result = engineering_models.detail(
                            db, COMPANY, member, steps[1], versions[0],
                            root=self.server.price_assets, covers=self.server.price_covers, team=team,
                        )
                else:
                    need(len(steps) == 3 and steps[1] == "files", "技术交接地址无效。", 404)
                    task = engineering.find(db, COMPANY, uid(steps[0]), team=team)
                    if self.principal:
                        need(engineering.can_read_task(task, member), "此图纸仅对技术经办人开放。", 404)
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
                    doc = documents(db, uid(data.get("quoteId")), self.principal)
                    lid = uid(data.get("lineId"))
                    line = next((line for line in doc["lines"] if line["key"] == lid), None)
                    need(line, "此报价没有这项明细。", 404)
                    engineering.send(db, COMPANY, doc, line, data, standard_parts(line["fields"]))
                    result = documents(db, doc["id"], self.principal)
                    if self.principal:
                        accounts.audit(db, self.owner, "发起技术核对", doc["id"])
                elif saving_files:
                    task = engineering.find(db, COMPANY, uid(steps[0]), owner=self.owner)
                    engineering.supplement(db, task, data, uploads)
                    result = documents(db, task["quote_id"], self.principal)
                    if self.principal:
                        accounts.audit(db, self.owner, "补件重提", task["id"])
                else:
                    task = engineering.find(db, COMPANY, uid(steps[0]), team=team)
                    engineering.act(db, task, action, member, data)
                    result = engineering.view(db, engineering.find(db, COMPANY, task["id"]), member)
                    if self.principal:
                        label = {"claim": "技术接单", "return": "技术退回", "complete": "完成核对"}[action]
                        accounts.audit(db, self.owner, label, task["id"])
                db.commit()
            if self.principal and role == "sales":
                sales_response(result)
            return self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def serve_price_library(self, route, origin):
        base, path = price_library.BASE, route.path
        role = self.role
        office = bool(self.principal)
        maintain = office and self.principal.maintain_prices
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
                record(db, qid, self.principal)
                need(db.execute("SELECT 1 FROM lines WHERE quote_id=? AND id=?", (qid, lid)).fetchone(),
                     "找不到此报价明细。", 404)
            root, covers = self.server.price_assets, self.server.price_covers
            history = re.fullmatch(re.escape(base) + r"/([^/]+)/history", path)
            if read and path == base:
                result = price_library.directory(
                    db, COMPANY, query.get("kind", ["accessory"])[0], role, root, covers, qid, lid,
                    office=office, maintain=maintain,
                )
            elif read and history:
                need(not scoped, "报价选料不能读取其他报价明细。", 403)
                result = price_library.quote_history(
                    db, COMPANY, self.owner, history[1], role, team=self.principal.team if office else None,
                )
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
                    need(role in price_library.EDITOR_ROLES and (not office or maintain), "当前岗位无权维护价格档案。", 403)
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
                            db, COMPANY, self.owner if office else self.server.engineering_user, opened[1], data, now(),
                        )
                    elif archiving:
                        result = price_library.archive_price(db, COMPANY, archive[1], data)
                    else:
                        row = (price_library.create_price(db, COMPANY, data) if creating else
                               price_library.update_price(db, COMPANY, match[1], data))
                        result = price_library.public_record(row, root=root, covers=covers,
                                                             view=role in price_library.VIEWER_ROLES, editable=True)
                    if office and not recording:
                        accounts.audit(db, self.owner, "维护价格库", archive[1] if archiving else result["id"])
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
        if self.office_origin:
            need(self.command in {"GET", "HEAD"} or origin == self.office_origin, "请求来源无效。", 403)
            if self.serve_office(path):
                return
        if self.command == "OPTIONS":
            need(not self.office_origin, "当前入口只接受同源请求。", 405)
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
        if self.role == "engineering":
            need(
                not path.startswith(BASE + "/") and path not in {"/costing", "/costing-inbox.html"},
                "当前岗位无权访问报价选型或核算收件。", 403,
            )
        if self.command in ("GET", "HEAD") and not path.startswith(BASE + "/") and not customer_api:
            if self.principal:
                if path in {"/costing", "/costing-inbox.html"}:
                    need(self.role == "costing" or self.role == "sales" and parse_qs(route.query).get("receipt"),
                         "当前岗位无权访问核算收件。", 403)
                if path == WORKBENCH_PAGE:
                    need(self.role != "costing", "请从核算收件进入工作台。", 403)
            if path in ("/", "/costing"):
                path = (
                    "/costing-inbox.html"
                    if path == "/costing" or self.role == "costing"
                    else WORKBENCH_PAGE
                )
            need(path in STATIC, "页面不存在。", 404)
            file = ROOT / path[1:]
            body = file.read_bytes()
            if path == WORKBENCH_PAGE:
                role_meta = f'<meta name="nodo-workspace-role" content="{self.role}">'.encode("ascii")
                body = body.replace(WORKSPACE_ROLE_META, role_meta, 1)
            if self.principal and path in {WORKBENCH_PAGE, "/costing-inbox.html"}:
                identity = encoded({"id": self.owner, "name": self.principal.name, "role": self.role})
                identity = identity.replace("<", "\\u003c")
                tag = f'<script type="application/json" id="nodo-account">{identity}</script>'
                body = body.replace(WORKSPACE_ACCOUNT, tag.encode("utf-8"), 1)
            return self.reply(200, body, MIMES[file.suffix])
        db = connect(self.server.db_path)
        try:
            if customer_api:
                need(self.role in {"sales", "admin"}, "当前岗位无权访问客户档案。", 403)
                key = path[len(CUSTOMERS):].lstrip("/")
                if self.command == "GET":
                    owner = self.owner if self.principal else None
                    result = (customers.get(db, COMPANY, key, owner=owner) if key
                              else customers.directory(db, COMPANY, owner=owner))
                else:
                    updating = self.command == "PUT" and bool(key)
                    need(updating or (self.command == "POST" and not key), "客户接口不存在。", 404)
                    need(origin in self.server.origins and self.headers.get("X-NODO-Request") == "customers", "请求来源无效。", 403)
                    length = int(self.headers.get("Content-Length", 0))
                    need(0 < length <= 512 * 1024, "客户资料过大。", 413)
                    data = json.loads(self.rfile.read(length))
                    need(isinstance(data, dict) and (not key or key == data.get("id")), "客户标识无效。", 400)
                    db.execute("BEGIN IMMEDIATE")
                    result = customers.save(db, COMPANY, self.owner, data, updating=updating, private=bool(self.principal))
                    db.commit()
            elif path == BASE + "/inbox" and self.command == "GET":
                team = self.principal.team if self.principal and self.role == "costing" else None
                owner = self.owner if self.principal and self.role == "sales" else None
                result = [
                    json.loads(row[0])
                    for row in db.execute(
                        """SELECT c.snapshot FROM costing c JOIN quotes q ON q.id=c.quote_id
                           WHERE q.company=? AND (? IS NULL OR q.owner=?)
                             AND (? IS NULL OR EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=?))
                           ORDER BY received DESC,c.rowid DESC""",
                        (COMPANY, owner, owner, team, team),
                    )
                ]
            elif path.startswith(BASE + "/files/") and self.command == "GET":
                ident = uid(path.rsplit("/", 1)[1])
                row = self.selection_file(db, ident)
                need(row, "原件不存在或不可读取。", 404)
                return self.reply_file(json.loads(row["meta"])["name"], row["content"])
            else:
                need(self.role in {"sales", "admin"}, "核算收件端只读。", 403)
                prefix = BASE + "/quotes"
                need(path == prefix or path.startswith(prefix + "/"), "接口不存在。", 404)
                rest = path[len(prefix) :].strip("/").split("/") if path != prefix else []
                if self.command == "GET":
                    need(len(rest) <= 1, "地址无效。", 404)
                    result = (
                        documents(db, uid(rest[0]), self.principal)
                        if rest
                        else [
                            documents(db, row[0], self.principal)
                            for row in db.execute(
                                "SELECT id FROM quotes WHERE company=? AND owner=? ORDER BY rowid DESC",
                                (COMPANY, self.owner),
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
                            register(db, header, parts, self.principal)
                            if not rest
                            else add_originals(db, uid(rest[0]), uid(rest[2]), header, parts, self.principal)
                        )
                    else:
                        data = json.loads(body)
                        need(isinstance(data, dict), "请求格式无效。", 400)
                        db.execute("BEGIN IMMEDIATE")
                        if len(rest) == 2 and rest[1] == "submit" and self.command == "POST":
                            result = submit(db, uid(rest[0]), data, self.principal)
                        elif len(rest) == 3 and rest[1] == "lines" and self.command == "PUT":
                            result = save_line(db, uid(rest[0]), uid(rest[2]), data, self.principal)
                        else:
                            raise Problem(404, "接口不存在。")
                    db.commit()
            if self.principal and self.role == "sales" and not customer_api:
                sales_response(result)
            self.reply(200, encoded(result).encode())
        finally:
            db.close()

    def selection_file(self, db, ident):
        base = "SELECT f.meta,f.content FROM files f JOIN quotes q ON q.id=f.quote_id WHERE f.id=? AND q.company=?"
        params = (ident, COMPANY)
        if self.principal and self.role == "sales":
            return db.execute(base + " AND q.owner=?", (*params, self.owner)).fetchone()
        if self.principal:
            return db.execute(
                base + """ AND EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=?)
                   AND EXISTS(SELECT 1 FROM costing c, json_each(c.snapshot, '$.line.files') AS file
                   WHERE c.quote_id=f.quote_id AND c.line_id=f.line_id AND json_extract(file.value, '$.id')=f.id)""",
                (*params, self.principal.team),
            ).fetchone()
        return db.execute(
            base + """ AND (q.owner=? OR EXISTS(SELECT 1 FROM costing c
               WHERE c.quote_id=f.quote_id AND c.line_id=f.line_id))""",
            (*params, OWNER if self.role in {"sales", "admin"} else ""),
        ).fetchone()

    def dispatch(self):
        try:
            self.run()
        except Problem as e:
            if self.office_origin and self.command == "POST":
                auth_page = {"/login": "login", "/account/password": "password"}.get(urlsplit(self.path).path)
                if auth_page:
                    return self.sign_in_page(auth_page, e.message, e.status)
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
    parser.add_argument("--office-origin", help="办公网代理对浏览器提供的唯一来源，启用个人账号")
    parser.add_argument("--price-catalog", type=Path, help="导入当前公司已授权的本机价格目录")
    parser.add_argument("--price-assets", type=Path, help="旧模型 catalog 目录，含 meshes 和 thumbnails")
    parser.add_argument("--price-viewer", type=Path, help="已授权的旧版 viewport.min.js")
    parser.add_argument("--price-covers", type=Path, help="可选的高清封面目录，含 thumbnails")
    parser.add_argument("--approved-quotes", type=Path, help="由工作区运维提供，关联原报价的已批准版本清单")
    args = parser.parse_args()
    if args.office_origin:
        origin = urlsplit(args.office_origin)
        if (origin.scheme not in {"http", "https"} or not origin.hostname or origin.username is not None
                or origin.path or origin.query or origin.fragment):
            parser.error("--office-origin 需要完整来源地址，省略尾部斜杠。")
        if args.allow_origin or args.approved_quotes:
            parser.error("办公账号模式使用唯一来源。请用 account_admin.py 导入已批准版本。")
    init(args.database)
    if not args.office_origin:
        with closing(connect(args.database)) as db:
            if db.execute("SELECT 1 FROM office_accounts LIMIT 1").fetchone():
                parser.error("含办公账号的数据库须以 --office-origin 启动。")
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
    service.office_origin = args.office_origin
    service.origins = ({args.office_origin} if args.office_origin else
                       {"http://127.0.0.1:" + str(service.server_port), *args.allow_origin})
    if args.office_origin:
        service.login_attempts = accounts.LoginAttempts()
        service.auth_slots = BoundedSemaphore(4)
    service.price_assets = args.price_assets
    service.price_viewer = args.price_viewer
    service.price_covers = args.price_covers
    service.serve_forever()


if __name__ == "__main__":
    main()
