"""Per-account recovery copies. Never call a quote, customer or approval action."""
import json
import re
import sqlite3
import time

from workspace_common import need, encoded
from contextlib import closing

PATH = "/api/workspace/draft-recovery"


def store(filename, owner, kind, document, edit, need):
    # A separate file keeps recovery writes out of the business database.
    with closing(sqlite3.connect(filename, timeout=4)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS recovery(
            owner TEXT NOT NULL, kind TEXT NOT NULL, document TEXT NOT NULL, writer TEXT NOT NULL,
            seq INTEGER NOT NULL, modified INTEGER NOT NULL, body TEXT,
            PRIMARY KEY(owner,kind,document,writer))""")
        scope = (owner, kind, document)
        if edit is not None:
            need(isinstance(edit, dict), "草稿格式无效。", 400)
            writer, seq, value = edit.get("writer"), edit.get("seq"), edit.get("value")
            need(isinstance(writer, str) and re.fullmatch(r"[a-f0-9-]{36}", writer)
                 and type(seq) is int and 0 < seq < 2**53 and "value" in edit
                 and (value is None or isinstance(value, dict)), "草稿标识无效。", 400)
            body = None if value is None else json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("""SELECT seq,body FROM recovery WHERE owner=? AND kind=?
                                   AND document=? AND writer=?""", (*scope, writer)).fetchone()
            if previous and previous[0] >= seq:
                need(previous == (seq, body), "本页备份版本已变化，原备份已保留。", 409)
                return {"seq": seq}
            # Keep a tombstone so a late network response cannot resurrect a cleared edit.
            db.execute("INSERT OR REPLACE INTO recovery VALUES(?,?,?,?,?,?,?)",
                       (*scope, writer, seq, int(time.time()*1000), body))
            return {"seq": seq}
        rows = db.execute("""SELECT writer,seq,modified,body FROM recovery WHERE owner=?
                          AND kind=? AND document=? ORDER BY modified DESC""", scope)
        return {"copies": [dict(writer=w, seq=s, time=t, value=json.loads(b) if b else None)
                           for w, s, t, b in rows]}


def space(handler):
    import hashlib
    return "office-" + hashlib.sha256(str(handler.server.db_path.resolve()).encode()).hexdigest()[:16]


def serve(handler, *, preview=False):
    need(handler.principal and not handler.principal.temporary
            and handler.headers.get("X-NODO-Draft-Actor") == str(handler.owner),
            "登录身份已变化，原草稿已保留。", 403)
    scope = handler.server.db_path.parent.name if preview else space(handler)
    filename = (handler.server.db_path.with_name("preview-drafts.sqlite3") if preview
                else handler.server.db_path.with_suffix(".recovery.sqlite3"))
    need(handler.command == "POST" and handler.headers.get_content_type() == "application/json",
            "请求方式无效。", 405)
    size = int(handler.headers.get("Content-Length", 0))
    need(0 < size <= 4*1024*1024, "草稿过大，已停止同步。", 413)
    data = json.loads(handler.rfile.read(size))
    need(isinstance(data, dict) and data.get("space") == scope
            and data.get("role") == handler.role and data.get("actor", str(handler.owner)) == str(handler.owner), "工作区变化，草稿保留在原账号。", 403)
    kind, document = data.get("kind"), data.get("document")
    if kind == "health":
        result = {"ok": True}
    else:
        need(handler.role in ("admin", "sales") and kind in ("selection", "intake")
                and isinstance(document, str) and 0 < len(document) <= 300, "无权访问此草稿。", 403)
        result = store(filename,
                       str(handler.owner)+"/"+handler.role, kind, document, data.get("edit"), need)
    handler.reply(200, encoded(result).encode())
    return True
