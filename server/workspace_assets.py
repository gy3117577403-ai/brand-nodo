"""Content-addressed workspace files. Each SQLite ledger owns a private sibling tree.

Legacy BLOBs remain readable. References use SQLite TEXT, so a user-supplied
binary file that looks like a reference can never select another file. Only
the maintenance command enables a ledger, after its old readers have drained.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import tempfile

GROUPS = ("drawings", "models", "originals")
FIELDS = {
    "files": ("content", "originals"),
    "order_files": ("content", "drawings"),
    "draft_drawings": ("content", "originals"),
    "engineering_hole_sources": ("content", "drawings"),
    "engineering_drawing_files": ("content", "drawings"),
    "engineering_project_previews": ("mesh", "models"),
    "engineering_cabinet_previews": ("mesh", "models"),
    "engineering_plate_reviews": ("mesh", "models"),
}
PREFIX = "nodo-file:1:"
REF = re.compile(PREFIX + r"(0|[1-9][0-9]{0,14}):(drawings|models|originals):([a-f0-9]{64})")


def home(path):
    path = Path(path)
    return path.with_name(path.name + ".assets")


def category(table, filename=""):
    if table in ("engineering_drawing_files", "order_files") and filename.lower().endswith((".step", ".stp", ".glb", ".gltf", ".stl")):
        return "models"
    return FIELDS[table][1]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def sync_dir(path):
    if os.name == "posix":
        fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def private(path):
    if not path.exists():
        path.mkdir(mode=0o700, exist_ok=True)
        sync_dir(path.parent)
    if not path.is_dir() or path.resolve(strict=True) != path:
        raise OSError("文件库目录无效。")


def parse(value):
    match = REF.fullmatch(value) if isinstance(value, str) else None
    if not match:
        raise OSError("文件库索引无效。")
    size, group, key = match.groups()
    return int(size), group, key


def location(root, ref):
    _, group, key = parse(ref)
    return root / group / key[:2] / key


def checked(path, key, size):
    if path.resolve(strict=True) != path or not stat.S_ISREG(path.lstat().st_mode):
        raise OSError("文件库路径无效。")
    if path.stat().st_size != size:
        raise OSError("文件长度校验失败。")
    data = path.read_bytes()
    if len(data) != size or digest(data) != key:
        raise OSError("文件内容校验失败。")
    return data


def install(path, data, key):
    """Publish a complete file without ever replacing an existing object."""
    if path.exists():
        checked(path, key, len(data))
        return False
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        tmp = Path(stream.name)
        try:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            stream.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        try:
            os.link(tmp, path)
        except FileExistsError:
            checked(path, key, len(data))
            return False
        sync_dir(path.parent)
        return True
    finally:
        tmp.unlink(missing_ok=True)


def fetch(root, ref):
    size, _, key = parse(ref)
    return checked(location(root, ref), key, size)


def persist(root, group, data):
    if group not in GROUPS or not isinstance(data, bytes):
        raise ValueError("无效的文件类型。")
    key = digest(data)
    ref = f"{PREFIX}{len(data)}:{group}:{key}"
    path = location(root, ref)
    private(root / group)
    private(path.parent)
    install(path, data, key)
    return ref


def enabled(db):
    return bool(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_file_store'").fetchone())


def database(db):
    name = db.execute("PRAGMA database_list").fetchone()[2]
    if not name:
        raise ValueError("请使用独立的业务库文件。")
    return Path(name).resolve(strict=True)


def save(db, table, data, filename=""):
    if data is None or not enabled(db):
        return data
    root = home(database(db))
    if not root.is_dir() or root.resolve() != root:
        raise OSError("文件库尚未挂载，已停止写入。")
    return persist(root, category(table, filename), data)


def bind(db):
    """Resolve only binary fields returned by existing, permission-scoped queries."""
    db.row_factory = sqlite3.Row
    name = db.execute("PRAGMA database_list").fetchone()[2]
    root = home(Path(name).resolve()) if name else None

    def rows(cursor, values):
        updated = None
        for i, value in enumerate(values):
            if (isinstance(value, str) and value.startswith(PREFIX)
                    and cursor.description[i][0] in ("content", "mesh")):
                if updated is None:
                    updated = list(values)
                updated[i] = fetch(root, value)
        return sqlite3.Row(cursor, values if updated is None else tuple(updated))

    def pdf(value):
        if isinstance(value, str):
            value = fetch(root, value)
        return isinstance(value, bytes) and b"%PDF-" in value[:1024]

    db.row_factory = rows
    db.create_function("workspace_pdf", 1, pdf)


def fields(db):
    names = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    for table, (col, _) in FIELDS.items():
        if table in names:
            yield table, col


def references(db):
    """Use raw connections for maintenance. Never traverse arbitrary user paths."""
    for table, col in fields(db):
        extra = "filename" if table == "engineering_drawing_files" else "''"
        for value, name in db.execute(f"SELECT {col} AS ref,{extra} FROM {table} WHERE typeof({col})='text'"):
            if table == "order_files":
                parse(value)
            elif parse(value)[1] != category(table, name):
                raise OSError("文件分类与索引不符。")
            yield value


def order_groups(db):
    """Only migrate order originals and technical documents. Other files stay inline."""
    rows = db.execute("SELECT company,number,document FROM order_work")
    groups = {}
    for company, number, data in rows:
        for item in json.loads(data).get("files", []):
            if item.get("sourceLine"):
                groups[company, number, item["id"]] = "originals"
            elif item.get("category") in ("技术资料", "整改资料"):
                groups[company, number, item["id"]] = category("order_files", item["name"])
    return groups


def migrate(db, *, inline=False):
    """Caller owns a transaction. Keep ids, metadata, row order and references intact."""
    root = home(database(db))
    if not db.in_transaction:
        raise RuntimeError("迁移必须在写入事务内执行。")
    if not inline:
        private(root)
        for group in GROUPS:
            private(root / group)
    for ref in set(references(db)):
        fetch(root, ref)
    result = {}
    for table, col in fields(db):
        extra = "filename" if table == "engineering_drawing_files" else "''"
        kind = "text" if inline else "blob"
        groups = order_groups(db) if table == "order_files" and not inline else None
        count = 0
        # Keyset batches avoid keeping complete drawing sets in memory.
        last = None
        while True:
            ids = db.execute(f"SELECT rowid FROM {table} WHERE typeof({col})=? "
                             "AND (? IS NULL OR rowid>?) ORDER BY rowid LIMIT 256", (kind, last, last)).fetchall()
            if not ids:
                break
            for (last,) in ids:
                value, name = db.execute(f"SELECT {col} AS raw,{extra} FROM {table} WHERE rowid=?", (last,)).fetchone()
                if inline:
                    target = fetch(root, value)
                else:
                    group = category(table, name)
                    if groups is not None:
                        identity = db.execute("SELECT company,number,id FROM order_files WHERE rowid=?", (last,)).fetchone()
                        group = groups.get(tuple(identity))
                        if not group:
                            continue
                    target = persist(root, group, value)
                    if fetch(root, target) != value:
                        raise OSError("迁移文件回读不一致。")
                db.execute(f"UPDATE {table} SET {col}=? WHERE rowid=?", (target, last))
                count += 1
        result[table] = count
    if inline:
        db.execute("DROP TABLE IF EXISTS workspace_file_store")
    else:
        db.execute("CREATE TABLE IF NOT EXISTS workspace_file_store (version INTEGER PRIMARY KEY CHECK (version=1))")
        db.execute("INSERT OR IGNORE INTO workspace_file_store VALUES(1)")
    return result
