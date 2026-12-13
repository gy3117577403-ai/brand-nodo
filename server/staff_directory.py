"""Read-only employee directory. No account creation, assignments or uploads."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3

from workspace_common import need

PATH = "/api/workspace/staff-directory"
VERSION = 1


def workspace_key(database):
    path = os.path.normcase(str(Path(database).resolve()))
    return hashlib.sha256(path.encode("utf-8")).hexdigest()


def store_path(database):
    # A local, private file per workspace, separate from both the repository and the business DB.
    root = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local" / "share"))
    return root / "brand-nodo" / "personnel" / (workspace_key(database) + ".sqlite3")


def digest(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False,
                                     separators=(",", ":")).encode("utf-8")).hexdigest()


def snapshot(path, database):
    """Read back every stored field in source order. Never open an absent file for writing."""
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        batch = db.execute("SELECT * FROM import_batch WHERE id=1").fetchone()
        need(batch and batch["version"] == VERSION and batch["workspace_key"] == workspace_key(database),
             "该人员库与当前工作区不匹配。", 409)
        units = [dict(row) for row in db.execute(
            "SELECT code,parent,name,kind FROM departments ORDER BY ordinal")]
        people = [dict(row) for row in db.execute(
            "SELECT source,name,department,title,review,active,employee_no FROM employees ORDER BY ordinal")]
        result = dict(units=units, people=people, asOf=batch["as_of"])
        need(digest(result) == batch["checksum"], "员工档案校验失败，请联系管理员核对原始批次。", 409)
        return result


def present(data):
    # Use page-local indexes. External identifiers stay in the private store.
    ids = {u["code"]: i for i, u in enumerate(data["units"])}
    return dict(asOf=data["asOf"], units=[
        dict(name=u["name"], parent=ids.get(u["parent"]), kind=u["kind"]) for u in data["units"]
    ], people=[
        dict(name=p["name"], title=p["title"], department=ids[p["department"]], review=p["review"],
             number=p["employee_no"], active=bool(p["active"])) for p in data["people"]
    ])


def available(handler):
    return (handler.office_origin == f"http://127.0.0.1:{handler.server.server_port}"
            and handler.principal is not None and handler.role == "admin"
            and not handler.principal.temporary
            and store_path(handler.server.db_path).is_file())


def serve(handler):
    import accounts
    need(available(handler), "当前账号无权访问员工目录。", 403)
    need(handler.command in {"GET", "HEAD"}, "员工目录只支持查看。", 405)
    need(handler.headers.get("X-NODO-Request") == "staff-directory", "请从工作台打开员工目录。", 403)
    token = accounts.read_token(handler.headers.get("Cookie"))
    need(accounts.is_password_session(token),
         "请退出当前会话并使用管理员账号和密码重新登录。", 403)
    if handler.command == "HEAD":
        return handler.reply(204)
    database = handler.server.db_path
    result = present(snapshot(store_path(database), database))
    handler.reply(200, json.dumps(result, ensure_ascii=False).encode("utf-8"),
                  extra={"Cross-Origin-Resource-Policy": "same-origin"})
