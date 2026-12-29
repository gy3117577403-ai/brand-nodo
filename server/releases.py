"""Authenticated release feed and independent per-account read receipts."""
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import threading
import time

from workspace_common import encoded, need
import release_registry as registry

PATH = "/api/workspace/releases"
_scan_lock = threading.Lock()
_scan = {}


def scan(root):
    with _scan_lock:
        stamp = time.monotonic()
        if root not in _scan or stamp - _scan[root][0] >= 15:
            _scan[root] = (stamp, registry.inventory(root))
        return _scan[root][1]


def feed(state, seen, manager, root):
    out = []
    for item in state["history"]:
        row = {k: v for k, v in item.items() if manager or k not in (
            "files", "commit", "source", "operator", "dataCommit", "dataKey", "dataDigest")}
        row.pop("requests", None)  # Exposed only to authorized participants in the request feed.
        row["publisher"] = state.get("displayNames", {}).get(item["id"], row["publisher"])
        if not manager:
            row["publisher"] = "发布服务" if row["publisher"] == "root" else row["publisher"]
        row["read"] = row["id"] in seen
        out.append(row)
    result = dict(items=out)
    if manager:
        actual = scan(root)
        plans = []
        for report in state["plans"].values():
            plan = report["plan"]
            plans.append(dict(title=plan["title"], author=plan["author"], detail=plan["detail"],
                              source=plan["source"], commit=plan["commit"], files=sorted(plan["files"]),
                              time=report["time"], operator=report["operator"],
                              **registry.plan_status(state, plan, actual)))
        drift = registry.changed(state["manifest"], actual)
        ref = root / "REVISION"
        result["management"] = dict(plans=sorted(plans, key=lambda p: p["time"], reverse=True),
                                    failures=state["failures"][:50], drift=drift,
                                    mismatch=not ref.exists() or ref.read_text().strip() != state["revision"],
                                    revision=state["revision"])
    return result


def receipts(path, actor, ids, known):
    need(isinstance(ids, list) and all(isinstance(i, str) and i in known for i in ids), "更新记录已变化，请刷新。")
    if not ids and not path.exists():
        return set()
    with closing(sqlite3.connect(path, timeout=5)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS seen(actor TEXT, item TEXT, PRIMARY KEY(actor,item))")
        db.executemany("INSERT OR IGNORE INTO seen VALUES(?,?)", [(actor, i) for i in ids])
        return {r[0] for r in db.execute("SELECT item FROM seen WHERE actor=?", (actor,))}


def serve(handler, root):
    actor = handler.principal
    need(handler.office_origin and actor and not actor.temporary, "请登录后查看更新。", 403)
    if handler.headers.get("X-NODO-Request") == "requests":
        import request_center
        return request_center.serve(handler)
    need(handler.command == "POST" and handler.headers.get("Origin") == handler.office_origin
         and handler.headers.get("X-NODO-Request") == "releases", "请从工作台打开更新中心。", 403)
    length = int(handler.headers.get("Content-Length", 0))
    need(handler.headers.get_content_type() == "application/json" and 0 < length <= 512000, "请求无效。")
    body = json.loads(handler.rfile.read(length))
    need(isinstance(body, dict) and body.get("actor") == actor.id, "账号已切换，请刷新。", 409)
    db = str(handler.server.db_path)
    path = Path(os.getenv("NODO_RELEASE_JOURNAL", db + ".releases.json"))
    manager = actor.role == "admin" or actor.id in os.getenv("NODO_RELEASE_DEVELOPERS", "").split(",")
    if path.is_file():
        state = registry.read(path)
        seen = receipts(Path(db + ".release-reads"), actor.id, body.get("seen", []),
                        {item["id"] for item in state["history"]})
        data = feed(state, seen, manager, root)
    else:
        data = dict(items=[], unconfigured=True)
    return handler.reply(200, encoded(data).encode())
