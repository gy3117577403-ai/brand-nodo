"""Isolated read-only showroom. Run as a dedicated account with no access to NODO.
Only this directory, a private config, and an empty state directory are needed.
Reverse-proxy the fixed paths under /exhibit/ via TLS for a public deployment.
"""
from contextlib import closing
import gzip
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

if __package__:
    from .schema import require, sanitize
else:
    from schema import require, sanitize

ROOT = Path(__file__).resolve().parent
STATIC = {"/exhibit/": ("index.html", "text/html"), "/exhibit/hall.css": ("hall.css", "text/css"),
          "/exhibit/viewer.js": ("viewer.js", "text/javascript")}
DAY = 86400
LIMIT = threading.BoundedSemaphore(16)


class Deny(Exception):
    def __init__(self, status):
        self.status = status


def initialize(db):
    db.executescript("""
      CREATE TABLE IF NOT EXISTS assets (hash TEXT PRIMARY KEY, content BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS grants (
        id TEXT PRIMARY KEY, scope TEXT NOT NULL, digest TEXT NOT NULL UNIQUE,
        created INTEGER NOT NULL, until INTEGER NOT NULL, code TEXT NOT NULL, info TEXT NOT NULL,
        asset TEXT, revoked INTEGER, fails INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS grants_scope ON grants(scope,created);
      CREATE INDEX IF NOT EXISTS grants_asset ON grants(asset);
      CREATE INDEX IF NOT EXISTS grants_until ON grants(until);
    """)


def clean(db, now):
    db.execute("UPDATE grants SET asset=NULL WHERE asset IS NOT NULL AND until<=?", (now,))
    db.execute("DELETE FROM assets WHERE NOT EXISTS (SELECT 1 FROM grants WHERE grants.asset=assets.hash)")
    db.execute("DELETE FROM grants WHERE COALESCE(revoked,until)<?", (now - 30 * DAY,))


def code_hash(secret, ident, pin):
    return hmac.new(secret, (ident + "/" + pin).encode("ascii"), hashlib.sha256).hexdigest() if pin else ""


def manage(db, data, secret):
    now = int(time.time())
    scope, action, uid = data["scope"], data["action"], data.get("id")
    require(re.fullmatch("[0-9a-f]{64}", scope))
    if action != "list":
        require(re.fullmatch("[0-9a-f]{32}", uid))
    if action == "create":
        require(data["days"] in (1, 7, 30) and re.fullmatch("[0-9a-f]{64}", data["grant"]))
        require(re.fullmatch("(?:[0-9]{6})?", data["pin"]))
        model = sanitize(data["model"])
        stamp = json.dumps({k: model[k] for k in ("size", "door")})
        binary = json.dumps(model, separators=(",", ":"), sort_keys=True).encode()
        asset = hashlib.sha256(binary).hexdigest()
        code = code_hash(secret, uid, data["pin"])
    with db:
        db.execute("BEGIN IMMEDIATE")
        clean(db, now)
        if action == "create":
            count = db.execute("SELECT COUNT(*) FROM grants WHERE scope=? AND asset IS NOT NULL", (scope,)).fetchone()[0]
            if count >= 30:
                raise Deny(429)
            if not db.execute("SELECT 1 FROM assets WHERE hash=?", (asset,)).fetchone():
                db.execute("INSERT INTO assets VALUES(?,?)", (asset, gzip.compress(binary, 6)))
            db.execute("""INSERT INTO grants(id,scope,digest,created,until,code,info,asset)
                          VALUES(?,?,?,?,?,?,?,?)""", (uid, scope, data["grant"], now, now + DAY * data["days"],
                                                        code, stamp, asset))
        elif action in ("extend", "revoke"):
            if action == "extend":
                query = "UPDATE grants SET until=min(until+604800,?+2592000) "
            else:
                query = "UPDATE grants SET revoked=?,asset=NULL "
            if not db.execute(query + "WHERE scope=? AND id=? AND asset IS NOT NULL AND revoked IS NULL AND until>?",
                              (now, scope, uid, now)).rowcount:
                raise Deny(409)
            clean(db, now)
        else:
            require(action == "list")
        rows = db.execute("""SELECT id,created,until,code,info,revoked FROM grants WHERE scope=?
                            ORDER BY (asset IS NOT NULL) DESC,created DESC,rowid DESC LIMIT 50""", (scope,))
        return {"links": [dict(id=uid, created=created, until=end, protected=bool(code),
                         state="revoked" if revoked else "expired" if end <= now else "live", **json.loads(info))
                          for uid, created, end, code, info, revoked in rows]}


def read(db, data, secret):
    token, pin, check = data["key"], data.get("pin", ""), data.get("check", False)
    require(re.fullmatch("[a-f0-9]{48}", token) and re.fullmatch("(?:[0-9]{6})?", pin) and type(check) is bool)
    digest = hashlib.sha256(token.encode("ascii")).hexdigest()
    now = int(time.time())
    with db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("""SELECT id,asset,until,code,fails,blocked FROM grants
                            WHERE digest=? AND revoked IS NULL AND until>? AND asset IS NOT NULL""",
                         (digest, now)).fetchone()
        if not row:
            raise Deny(404)
        uid, asset, end, code, fails, blocked = row
        if blocked > now:
            raise Deny(429)
        if code and not hmac.compare_digest(code_hash(secret, uid, pin), code):
            if pin:
                db.execute("UPDATE grants SET fails=?,blocked=? WHERE id=?",
                           ((fails+1) % 5, now+300 if fails>=4 else 0, uid))
                db.commit()
            raise Deny(401)
        if fails or blocked:
            db.execute("UPDATE grants SET fails=0,blocked=0 WHERE id=?", (uid,))
        blob = None if check else db.execute("SELECT content FROM assets WHERE hash=?", (asset,)).fetchone()[0]
    raw = b'{"ttl":' + str(end-now).encode("ascii")
    if blob:
        raw += b',"model":' + gzip.decompress(blob)
    return raw + b'}'


class Viewer(BaseHTTPRequestHandler):
    server_version = "Exhibit"
    sys_version = ""

    def log_message(self, *args):
        pass

    def send(self, status, data=b"{}", mime="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "private, no-store, max-age=0")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Robots-Tag", "noindex, nofollow, noarchive")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; "
                         "style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; "
                         "base-uri 'none'; form-action 'none'")
        if len(data)>1024 and "gzip" in self.headers.get("Accept-Encoding", ""):
            data = gzip.compress(data, 3)
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def do_GET(self):
        if self.path not in STATIC:
            return self.send(404)
        name, mime = STATIC[self.path]
        self.send(200, (ROOT/name).read_bytes(), mime)

    do_HEAD = do_GET

    def do_POST(self):
        if not LIMIT.acquire(False):
            return self.send(429)
        try:
            self.handle_post()
        except Deny as exc:
            self.send(exc.status)
        except (TypeError, KeyError, ValueError, OverflowError, RecursionError, EOFError, gzip.BadGzipFile):
            self.send(400)
        except (sqlite3.Error, OSError):
            self.send(503)
        finally:
            LIMIT.release()

    def handle_post(self):
        admin = self.path == "/exhibit/manage"
        if not admin and self.path != "/exhibit/open":
            raise Deny(404)
        if admin:
            if self.server.office and self.client_address[0] != "127.0.0.1":
                raise Deny(404)
            supplied = self.headers.get("Authorization", "")
            if not supplied.isascii() or not hmac.compare_digest(supplied, self.server.bearer):
                raise Deny(404)
        else:
            if self.headers.get("Origin") != self.server.origin or self.headers.get_content_type() != "application/json":
                raise Deny(403)
        length = int(self.headers.get("Content-Length", "0"))
        require(0 < length <= (5000000 if admin else 256))
        payload = self.rfile.read(length)
        if admin:
            with gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
                payload = stream.read(12000001)
                require(len(payload)<=12000000)
        data = json.loads(payload)
        require(type(data) is dict)
        with closing(sqlite3.connect(self.server.store)) as db:
            if admin:
                value = json.dumps(manage(db, data, self.server.pepper), separators=(",", ":")).encode()
            else:
                value = read(db, data, self.server.pepper)
        self.send(200, value)


class Service(ThreadingHTTPServer):
    def get_request(self):
        client, addr = super().get_request()
        client.settimeout(15)
        return client, addr

    def service_actions(self):
        if time.monotonic() >= self.cleanup:
            self.cleanup = time.monotonic()+600
            try:
                with closing(sqlite3.connect(self.store, timeout=.25)) as db, db:
                    clean(db, int(time.time()))
            except sqlite3.OperationalError:
                # Reads check expiration independently of this storage sweep.
                self.cleanup = time.monotonic()+30


def serve(config, store):
    os.umask(0o077)
    info = json.loads(Path(config).read_bytes())
    origin = info["origin"].rstrip("/")
    host = urlsplit(origin)
    office = info.get("network") == "office"
    require(re.fullmatch("[0-9a-f]{64}", info["secret"]))
    require(host.scheme == ("http" if office else "https") and host.hostname and not host.path)
    with closing(sqlite3.connect(store)) as db, db:
        initialize(db)
    with Service((info.get("bind","127.0.0.1"),int(info["port"])),Viewer) as service:
        service.office, service.origin, service.store = office, origin, store
        service.bearer = "Bearer " + info["secret"]
        service.pepper = bytes.fromhex(info["secret"])
        service.cleanup = 0
        service.serve_forever()


if __name__ == "__main__":
    serve(sys.argv[1], sys.argv[2])
