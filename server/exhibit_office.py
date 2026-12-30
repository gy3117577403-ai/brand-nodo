"""NODO side of the display-only handoff. No business tables are written."""
from __future__ import annotations

import gzip
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import sqlite3
import time
from contextlib import closing
import urllib.parse

from ae_showroom.schema import gallery, sanitize

class ShareProblem(Exception):
    pass


_proof_key = secrets.token_bytes(32)


def proof(actor, qid, lid, rev, signature):
    raw = json.dumps([actor, qid, lid, rev, signature], separators=(",", ":")).encode()
    return hmac.new(_proof_key, raw, hashlib.sha256).hexdigest()


def settings(db_path):
    # Only the operator may provision this file. Never accept an origin from a
    # browser or fall through to the office URL when no viewer has been deployed.
    cfg = Path(os.environ.get("NODO_EXHIBIT_CONFIG", str(Path(db_path).parent / "exhibit-service.json")))
    if not cfg.is_file():
        return None
    if cfg.is_symlink() or (os.name == "posix" and cfg.stat().st_mode & 0o007):
        raise ShareProblem("展厅连接配置权限有误，请联系管理员。")
    conf = json.loads(cfg.read_bytes())
    origin = conf["origin"].rstrip("/")
    host = urllib.parse.urlsplit(origin)
    local = conf.get("network") == "office"
    if not (host.hostname and not host.username and not host.password and not host.path
            and not host.query and not host.fragment and origin.isascii() and len(origin) <= 190
            and re.fullmatch(r"[a-f0-9]{64}", conf["secret"])):
        raise ShareProblem("展厅连接信息尚未配置完整。")
    if local:
        ip = ipaddress.ip_address(host.hostname)
        if not (ip.version == 4 and ip.is_private and not ip.is_loopback and host.scheme == "http"
                and host.port and host.port != 9082):
            raise ShareProblem("办公网展厅须使用隔离的专用入口。")
    elif host.scheme != "https":
        raise ShareProblem("公网展厅需要 HTTPS。")
    return origin, host, conf["secret"], local


def send(host, secret, local, message):
    raw = json.dumps(message, separators=(",", ":"), allow_nan=False).encode()
    if len(raw) > 48_000_000:
        raise ShareProblem("展厅资料过大，请分组分享。")
    body = gzip.compress(raw, 3)
    if len(body) > 25_000_000:
        raise ShareProblem("模型超出移动端展示范围，请使用视频分享。")
    conn = (http.client.HTTPConnection("127.0.0.1", host.port, timeout=12) if local else
            http.client.HTTPSConnection(host.hostname, host.port, timeout=18, context=ssl.create_default_context()))
    try:
        conn.request("POST", "/exhibit/manage", body, {
            "Authorization": "Bearer " + secret, "Content-Type": "application/octet-stream",
            "Accept": "application/json", "Cache-Control": "no-store",
        })
        response = conn.getresponse()
        if response.status == 409:
            raise ShareProblem("该分享已失效或模型已更新，请刷新列表。")
        if response.status == 429:
            raise ShareProblem("有效分享已达上限，请先撤销不再使用的链接。")
        if response.status != 200:
            raise ShareProblem("展厅暂不可用，请稍后刷新记录。")
        return json.loads(response.read(262145))
    except (http.client.HTTPException, OSError, ValueError) as exc:
        raise ShareProblem("未能确认展厅状态，请刷新记录后再操作。") from exc
    finally:
        conn.close()


def frame():
    # Same static files as the detached viewer. The script in this opaque
    # sandbox gets only the in-memory display mesh. It has no network access.
    root = Path(__file__).resolve().parent / "ae_showroom"
    page = (root / "index.html").read_text("utf-8")
    css = (root / "hall.css").read_text("utf-8")
    js = (root / "viewer.js").read_text("utf-8").replace("</script", "<\\/script")
    csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; form-action 'none'; base-uri 'none'"
    page = page.replace('<link rel="stylesheet" href="/exhibit/hall.css">',
                        f'<meta http-equiv="Content-Security-Policy" content="{csp}"><style>{css}</style>')
    return page.replace('<script defer src="/exhibit/viewer.js"></script>', '').replace(
        '</body>', f'<script>{js}</script></body>')


def manage(db_path, actor, qid, lid, data, revision, lookup=None):
    action = data.get("action")
    if action == "preview":
        return {"html": frame()}
    cfg = settings(db_path)
    if not cfg:
        if action == "list":
            return {"network": "offline", "links": []}
        raise ShareProblem("客户展厅尚未接入，未生成外发链接。")
    origin, host, secret, local = cfg
    def digest(namespace, *values):
        return hmac.new(bytes.fromhex(secret), json.dumps([namespace, *values]).encode(), hashlib.sha256).hexdigest()
    scope = digest("scope", actor, qid, lid)
    msg = {"action": action, "scope": scope}
    # A package has an opaque edition for comparison, never a quote or line ID at the relay.
    checks = data.get("checks")
    edition = None
    if isinstance(checks, list) and 1 <= len(checks) <= 10 and lookup:
        verified, seen = [], set()
        for row in checks:
            if type(row) is not dict:
                break
            line, rev = row.get("line"), row.get("revision")
            sig, ticket = row.get("signature"), row.get("proof")
            if (type(line) is not str or len(line) > 80 or line in seen or type(rev) is not int
                    or type(sig) is not str or not 1 <= len(sig) <= 256 or type(ticket) is not str
                    or not ticket.isascii() or lookup(line) != rev
                    or not hmac.compare_digest(proof(actor, qid, line, rev, sig), ticket)):
                break
            seen.add(line)
            verified.append((line, rev, sig))
        if len(verified) == len(checks):
            edition = digest("edition", scope, verified)
    multi = "gallery" in data or "assets" in data
    if action == "create" and multi:
        if not edition or data.get("approved") is not True:
            raise ShareProblem("选型已变化或尚未确认展示范围，请刷新预览后核对。")
        try:
            info, assets = gallery(data["gallery"], data["assets"], clean=True)
            if len(info["products"]) != len(checks):
                raise ValueError()
            for entry, check in zip(info["products"], checks):
                if any(row["slot"] == entry["slot"] and proof_row["signature"] != check["signature"]
                       for row, proof_row in zip(info["products"], checks)):
                    raise ValueError()
            msg.update(gallery=info, assets=assets, edition=edition)
        except (ValueError, TypeError, KeyError, OverflowError) as exc:
            raise ShareProblem("请核对产品、展示图片和名片，移除价格或内部编号。") from exc
    if action == "create" and not multi:
        if data.get("revision") != revision:
            raise ShareProblem("产品已更新，请刷新预览后再分享。")
        signature, ticket = data.get("signature"), data.get("proof")
        if (not isinstance(signature, str) or not isinstance(ticket, str) or not ticket.isascii()
                or not hmac.compare_digest(proof(actor, qid, lid, revision, signature), ticket)):
            raise ShareProblem("预览凭据已更新，请刷新页面后重新分享。")
        try:
            msg["model"] = sanitize(data.get("model"))
        except (ValueError, TypeError, KeyError, OverflowError) as exc:
            raise ShareProblem("展示数据格式有误，请重新打开三维预览。") from exc
    if action == "create":
        if type(data.get("days")) is not int or data["days"] not in (1, 7, 30):
            raise ShareProblem("请选择分享期限。")
        pin = data.get("pin", "")
        if not isinstance(pin, str) or (pin and not re.fullmatch("[0-9]{6}", pin)):
            raise ShareProblem("请填写 6 位数字访问码。")
        uid = secrets.token_hex(16)
        grant = digest("view", scope, uid)[:48]
        msg.update(id=uid, days=data["days"], pin=pin,
                   grant=hashlib.sha256(grant.encode("ascii")).hexdigest())
    elif action in ("revoke", "extend"):
        if not isinstance(data.get("id"), str) or not re.fullmatch("[a-f0-9]{32}", data["id"]):
            raise ShareProblem("分享记录不存在。")
        msg.update(id=data["id"])
    elif action != "list":
        raise ShareProblem("未知的展厅操作。")
    result = send(host, secret, local, msg)
    # Relay never learns internal user, quote or line identifiers. Only the
    # authenticated management route can construct links from the returned ids.
    links = []
    for r in result["links"]:
        if not re.fullmatch("[a-f0-9]{32}", r["id"]):
            raise ShareProblem("无法核对分享记录。")
        url = origin + "/exhibit/#" + digest("view", scope, r["id"])[:48]
        links.append({**{k: r[k] for k in ("id", "created", "until", "protected", "state", "size", "door")},
                      "count": r.get("count", 1),
                      "same": r["edition"] == edition if r.get("edition") and edition else None,
                      "stats": r.get("stats", {"opens": 0, "views": []}),
                      "url": url if r["state"] == "live" else ""})
    return {"network": "office" if local else "public", "links": links, "selected": msg.get("id")}


# Private presentation drafts and immutable demonstration snapshots live with the
# account's recovery records. Nothing here invokes the remote sharing transport.
def attach_studio_counts(db_path, actor, documents):
    path = Path(db_path).with_suffix(".recovery.sqlite3")
    if not path.is_file():
        return
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=.25)) as cx:
            todo = {(q, l): {"count": n, "time": t} for q, l, n, t in cx.execute(
                "SELECT quote, line, pending, stamp FROM exhibit_desks WHERE owner=? AND pending>0", (actor,))}
    except sqlite3.Error:
        # No presentation has been saved yet, or recovery storage is busy.
        return
    for doc in documents:
        for line in doc.get("lines", ()):
            count = todo.get((doc["id"], line["key"]))
            if count:
                line["studioTodo"] = count


def _desk_body(data):
    value = data.get("desk")
    try:
        raw = json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        if len(raw.encode()) > 2_000_000 or set(value) != {
                "plans", "active", "compare", "cover", "pins", "views", "site", "origin", "sequence"}:
            raise ValueError()
        plans, pins = value["plans"], value["pins"]
        if not (isinstance(plans, list) and 1 <= len(plans) <= 64 and isinstance(pins, list)
                and len(pins) <= 250 and isinstance(value["views"], list) and len(value["views"]) <= 20):
            raise ValueError()
        ids = set()
        for plan in plans:
            if set(plan) != {"id", "name", "spec", "paint"} or not isinstance(plan["spec"], dict):
                raise ValueError()
            if not re.fullmatch("[a-z0-9-]{1,60}", plan["id"]) or plan["id"] in ids:
                raise ValueError()
            ids.add(plan["id"])
            if set(plan["spec"]) - {"width", "height", "depth", "thickness", "door", "metal", "finish",
                                    "lock", "inner", "picks", "mount", "baseHeight"}:
                raise ValueError()
        if value["active"] not in ids:
            raise ValueError()
        if any(pin["plan"] not in ids or not isinstance(pin["text"], str)
               or not 1 <= len(pin["text"]) <= 500 or pin["state"] not in ("open", "working", "done")
               or not isinstance(pin["replies"], list) or len(pin["replies"]) > 100 for pin in pins):
            raise ValueError()
        if re.search(r'"(?:price|priceDetails|temporaryPrices|materialBom|salesAssembly|shareProof|customer|drawingNo|meshes|fields|unitPriceCents|cost)"\s*:', raw, re.I):
            raise ValueError()
        return raw, sum(p["state"] != "done" for p in pins)
    except (ValueError, TypeError, KeyError, AttributeError):
        raise ShareProblem("演示草稿格式不正确或容量已满，原记录已保留。") from None


def _read_studio(cx, scope, action, data):
    if action == "studio-history":
        version = data.get("version")
        if type(version) is not int:
            raise ShareProblem("请选择已保存版本。")
        row = cx.execute("""SELECT m.mesh FROM exhibit_editions v JOIN exhibit_previews m
            USING(owner,quote,line,digest) WHERE owner=? AND quote=? AND line=? AND edition=?""",
            (*scope, version)).fetchone()
        if not row:
            raise ShareProblem("未找到该版本。")
        return {"mesh": json.loads(gzip.decompress(row[0]))}
    item = cx.execute("SELECT seq, body FROM exhibit_desks WHERE owner=? AND quote=? AND line=?", scope).fetchone()
    versions = [dict(version=i, time=t, reason=r, plan=json.loads(plan), revision=rev, cover=json.loads(cover))
                for i, t, r, plan, rev, cover in cx.execute("""SELECT edition,stamp,reason,plan,revision,cover
                FROM exhibit_editions WHERE owner=? AND quote=? AND line=? ORDER BY edition DESC""", scope)]
    return {"seq": item[0] if item else 0, "desk": json.loads(item[1]) if item else None, "versions": versions}


def studio(db_path, actor, qid, lid, data, revision):
    scope = (actor, qid, lid)
    action = data["action"]
    path = Path(db_path).with_suffix(".recovery.sqlite3")
    write = action in ("studio-save", "studio-freeze")
    empty = {"seq": 0, "desk": None, "versions": []}
    if data.get("revision") != revision:
        raise ShareProblem("产品已更新，请重新打开，原方案仍保留。")
    if not write and not path.is_file():
        if action == "studio-history":
            raise ShareProblem("未找到该版本。")
        return empty
    try:
        if write:
            raw, pending = _desk_body(data)
            seq = data.get("seq")
            if type(seq) is not int or not 0 <= seq < 2**52:
                raise ShareProblem("请重新载入方案。")
            frozen = action == "studio-freeze"
            if frozen:
                reason = data.get("reason")
                if not isinstance(reason, str) or not 0 < len(reason.strip()) <= 140:
                    raise ShareProblem("请简要填写本次修改说明。")
                mesh = sanitize(data.get("mesh"))
                plan = next(p for p in data["desk"]["plans"] if p["id"] == data["desk"]["active"])
                if [float(plan["spec"][k]) for k in ("width", "height", "depth")] != mesh["size"]:
                    raise ShareProblem("模型与当前选择的尺寸不一致。")
                packed = json.dumps(mesh, separators=(",", ":")).encode()
                digest = hashlib.sha256(packed).hexdigest()
                blob = gzip.compress(packed, compresslevel=3)
        with closing(sqlite3.connect(path, timeout=4)) as cx, cx:
            if not write:
                cx.execute("BEGIN")
                if not cx.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='exhibit_desks'").fetchone():
                    if action == "studio-history":
                        raise ShareProblem("未找到该版本。")
                    return empty
                return _read_studio(cx, scope, action, data)
            cx.execute("BEGIN IMMEDIATE")
            cx.execute("""CREATE TABLE IF NOT EXISTS exhibit_desks(
                owner TEXT, quote TEXT, line TEXT, seq INTEGER, body TEXT, pending INTEGER, stamp INTEGER,
                PRIMARY KEY(owner,quote,line))""")
            cx.execute("""CREATE TABLE IF NOT EXISTS exhibit_editions(
                owner TEXT, quote TEXT, line TEXT, edition INTEGER, stamp INTEGER, revision INTEGER,
                reason TEXT, plan TEXT, cover TEXT, digest TEXT, PRIMARY KEY(owner,quote,line,edition))""")
            cx.execute("""CREATE TABLE IF NOT EXISTS exhibit_previews(
                owner TEXT, quote TEXT, line TEXT, digest TEXT, mesh BLOB, PRIMARY KEY(owner,quote,line,digest))""")
            row = cx.execute("SELECT seq FROM exhibit_desks WHERE owner=? AND quote=? AND line=?", scope).fetchone()
            if seq != (row[0] if row else 0):
                raise ShareProblem("另一页面已保存更新，请重新打开方案。")
            stamp = int(time.time()*1000)
            cx.execute("INSERT OR REPLACE INTO exhibit_desks VALUES(?,?,?,?,?,?,?)",
                       (*scope, seq+1, raw, pending, stamp))
            if frozen:
                n = cx.execute("SELECT coalesce(max(edition),0)+1 FROM exhibit_editions WHERE owner=? AND quote=? AND line=?",
                               scope).fetchone()[0]
                cx.execute("INSERT OR IGNORE INTO exhibit_previews VALUES(?,?,?,?,?)", (*scope, digest, blob))
                cover = data["desk"]["cover"]
                cx.execute("INSERT INTO exhibit_editions VALUES(?,?,?,?,?,?,?,?,?,?)",
                           (*scope, n, stamp, revision, reason.strip(), json.dumps(plan), json.dumps(cover), digest))
                return {"seq": seq+1, "version": n, "time": stamp}
            return {"seq": seq+1}
    except sqlite3.Error as exc:
        raise ShareProblem("演示存储暂不可用，未覆盖原记录。") from exc
    except (ValueError, TypeError, KeyError, OverflowError) as exc:
        raise ShareProblem("展示模型无效，未写入版本。") from exc
