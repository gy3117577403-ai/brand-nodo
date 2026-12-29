"""A private order lifecycle on a separate ledger. No permission is stored in the browser.

Provisioning is an operator action, never an HTTP action. The web process will only mount
an existing ledger whose owner matches both the deployment grant and the current login.
"""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import shutil
import sqlite3
import threading
from types import SimpleNamespace
from urllib.parse import urlsplit

import accounts
import mount_adaptations
import trial_cad
import trial_roles
from workspace_common import encoded, need

PREFIX = "/flow-trial/"
DATABASE = "flow-trial/trial.sqlite3"
GRANT = "flow-trial.access"
_LOCK = threading.Lock()

# Versioned definitions only. Deliberately exclude personnel, approval histories, model
# projects, customers, prices negotiated on orders and all business files.
_CATALOG = (
    "price_catalog", "material_cost_library", "material_first_categories", "price_kit_masters",
    "material_assignments", "material_ae_admissions", "material_cabinets", "material_filters",
    "material_directory_entries", "material_fitting_rules", "material_standard_versions",
    "material_mount_reviews", "material_mount_trials", "material_mount_structure", "material_ae_matches",
    "material_face_prices", "cabinet_configurations",
)
_BUSINESS = (
    "products", "selection", "customers", "contracts", "engineering", "opportunities", "quote-flow",
    "quote-color-options", "quote-technical-costing", "price-library",
)
_WORKSPACE = (
    "draft-recovery", "messages", "order-work", "quote-ledger", "supervisor",
    "order-rectifications", "reviews", "versions", "build", "trial-documents",
)


def fingerprint(actor):
    # An account recreated under an old employee number must not gain this workspace.
    return hashlib.sha256(encoded([actor.id, actor.username, actor.name, actor.team]).encode()).hexdigest()


def _regular(path):
    return path.is_file() and path.resolve() == path and path.stat().st_nlink == 1


def _ledger(source):
    return Path(source).resolve().parent / DATABASE


def eligible(server, actor, token):
    if (not actor or actor.temporary or actor.role != "admin" or not accounts.is_password_session(token)
            or not getattr(server, "office_origin", None) or getattr(server, "preview_account_switch", False)):
        return False
    try:
        source = Path(server.db_path).resolve()
        grant, path = source.parent / GRANT, _ledger(source)
        identity = fingerprint(actor)
        if (source == path or not _regular(grant) or grant.stat().st_size != 65
                or grant.read_bytes() != (identity + "\n").encode("ascii") or not _regular(path)):
            return False
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
            row = db.execute("SELECT identity FROM trial_owner WHERE singleton=1").fetchone()
            return bool(row and row[0] == identity)
    except (OSError, sqlite3.Error):
        return False


def copy_catalog(source, dest, company):
    """Read the company catalogue in one snapshot, without attaching the source for writing."""
    with closing(sqlite3.connect(Path(source).resolve(strict=True).as_uri() + "?mode=ro", uri=True)) as reader:
        reader.execute("PRAGMA query_only=ON")
        reader.execute("PRAGMA trusted_schema=OFF")
        reader.execute("BEGIN")
        dest.execute(mount_adaptations.MATCH_SCHEMA)
        # This table is normally created on the first explicit structure registration.
        # Reading a catalogue must never register or re-approve a rule in the source.
        dest.execute("""CREATE TABLE IF NOT EXISTS material_mount_structure(
        company TEXT NOT NULL, family TEXT NOT NULL, revision INTEGER NOT NULL, fingerprint TEXT NOT NULL,
        actor TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL, PRIMARY KEY(company,family,revision))""")
        for table in _CATALOG:
            columns = [c[1] for c in dest.execute(f"PRAGMA table_info({table})")]
            need("company" in columns, "基础资料表不完整。", 409)
            if not reader.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                need(table in {"price_kit_masters", "material_mount_structure", "material_ae_matches", "cabinet_configurations"},
                     "请先更新工作台基础资料。", 409)
                continue
            fields = ",".join("'catalog'" if col == "actor" else f'[{col}]' for col in columns)
            rows = reader.execute(f"SELECT {fields} FROM {table} WHERE company=?", (company,))
            dest.executemany(f"INSERT INTO {table} VALUES({','.join('?' for _ in columns)})", rows)


def _copy_files(source, target, suffixes):
    if not source.exists():
        return
    need(source.resolve() == source and source.is_dir(), "基础资源目录无效。", 409)
    for file in source.rglob("*"):
        if file.is_file() and file.suffix.lower() in suffixes:
            need(file.resolve() == file, "基础资源不允许指向其他目录。", 409)
            copy = target / file.relative_to(source)
            copy.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            shutil.copyfile(file, copy)


def provision(source, actor, company, init, exchange=None):
    """Prepare once. The operator installs the private grant only after verification."""
    source = Path(source).resolve(strict=True)
    path = _ledger(source)
    need(actor.role == "admin" and not actor.temporary and source != path and not path.parent.exists(),
         "请核对授权账号和独立测试目录，已有测试资料不会覆盖。", 409)
    path.parent.mkdir(mode=0o700)
    init(path)
    trial_roles.ensure(path, company, actor.name)
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE trial_owner(singleton INTEGER PRIMARY KEY CHECK(singleton=1), identity TEXT NOT NULL)")
        db.execute("INSERT INTO trial_owner VALUES(1,?)", (fingerprint(actor),))
        db.execute("""CREATE TABLE trial_history(
            at INTEGER NOT NULL, operator TEXT NOT NULL, seat TEXT NOT NULL,
            method TEXT NOT NULL, route TEXT NOT NULL, status INTEGER NOT NULL)""")
        copy_catalog(source, db, company)
    for suffix, extensions in ((".models", {".json", ".step", ".stp", ".png"}),
                               (".ae-library", {".dwg", ".svg", ".json"})):
        _copy_files(Path(str(source) + suffix), Path(str(path) + suffix), extensions)
    face = source.with_suffix(".face-prices.json")
    if _regular(face):
        shutil.copyfile(face, path.with_suffix(".face-prices.json"))
    queue = path.parent / "exchange"
    queue.mkdir(mode=0o700)
    if exchange:
        exchange = Path(exchange).resolve(strict=True)
        _copy_files(exchange / "reference", queue / "reference", {".dwg", ".svg", ".json"})
        _copy_files(exchange / "catalog/sources", queue / "catalog/sources", {".step", ".stp"})
    return path


def _service(host, identity, init, start):
    # Never change the shared HTTP server, even briefly. Its other requests and background
    # coordinators can be active at the same time as a trial approval.
    path = _ledger(host.db_path)
    with _LOCK:
        cached = getattr(host, "trial_service", None)
        if cached is not None:
            need(cached.identity == identity and cached.db_path == path, "测试授权已变更。", 403)
            return cached
        queue = path.parent / "exchange"
        need(queue.resolve() == queue and queue.is_dir(), "独立出图目录不可用。", 503)
        init(path)
        scoped = SimpleNamespace(
            identity=identity, db_path=path, office_origin=host.office_origin, server_port=host.server_port,
            origins=host.origins, office_network=None, preview_account_switch=False,
            cad_exchange=queue if getattr(host, "cad_exchange", None) else None,
            cad_drawing_root=getattr(host, "cad_drawing_root", None),
            price_assets=getattr(host, "price_assets", None), price_covers=getattr(host, "price_covers", None),
            price_viewer=getattr(host, "price_viewer", None))
        start(scoped)
        host.trial_service = scoped
        return scoped


def _allowed(path, static, reading):
    if reading and (path in {"/", "/project-workbench.html"} or path in static and not path.endswith(".html")):
        return True
    if not path.startswith("/api/"):
        return False
    kind, _, tail = path[5:].partition("/")
    return kind in _BUSINESS or (kind == "workspace" and tail.partition("/")[0] in _WORKSPACE)


def mount(handler, route, company, static, connect, init, start):
    """Authenticate in the real office first. Every scoped request, including files, is checked."""
    reading = handler.command in {"GET", "HEAD"}
    referrer = urlsplit(handler.headers.get("Referer", "")).path
    if not route.path.startswith(PREFIX):
        return route
    seat, slash, tail = route.path[len(PREFIX):].partition("/")
    prefix, path = PREFIX + seat, "/" + tail
    actor = handler.principal
    need(slash and seat in trial_roles.SEATS and _allowed(path, static, reading)
         and eligible(handler.server, actor, accounts.read_token(handler.headers.get("Cookie"))),
         "未开放此测试工作台。", 403)
    need(reading or path.rstrip("/") not in {"/api/quote-flow/orders", "/api/workspace/quote-ledger/import"},
         "测试区请新建模拟单据，不能批量导入正式订单或报价。", 403)
    need(reading or not referrer or referrer.startswith(prefix + "/"), "办理岗位已变化，请刷新。", 403)
    scoped = _service(handler.server, fingerprint(actor), init, start)
    with closing(connect(scoped.db_path)) as db:
        row = db.execute("SELECT identity FROM trial_owner WHERE singleton=1").fetchone()
        need(row and row[0] == scoped.identity, "测试账套无法核实。", 403)
        principal, employee, policy = trial_roles.resolve(scoped.db_path, db, company, seat)
    trial_cad.ensure(scoped)
    handler.trial_host = handler.server
    handler.server = scoped
    handler.principal, handler.bound_employee, handler.workspace_policy = principal, employee, policy
    handler.trial = dict(seat=seat, seats=trial_roles.SEATS, prefix=prefix, operator=actor.name)
    handler.trial_operator = actor.id
    handler.trial_route = path
    return route._replace(path=path)


def session_actor(handler, db, company, token):
    """Long-polling messages must recheck the operator after waiting, never issue a seat cookie."""
    host = handler.trial_host
    source = Path(host.db_path).resolve(strict=True)
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=3)) as login:
        login.row_factory = sqlite3.Row
        actor = accounts.session_account(login, token)
    if not eligible(host, actor, token) or actor.id != handler.trial_operator:
        return None
    if fingerprint(actor) != handler.server.identity or handler.server.db_path != _ledger(source):
        return None
    return trial_roles.resolve(handler.server.db_path, db, company, handler.trial["seat"])[0]


def log(handler, status):
    if handler.command in {"HEAD", "GET"} and handler.trial_route not in {"/", "/project-workbench.html"}:
        return
    with closing(sqlite3.connect(handler.server.db_path, timeout=4)) as db, db:
        db.execute("INSERT INTO trial_history VALUES(strftime('%s','now'),?,?,?,?,?)",
                   (handler.trial_operator, handler.trial["seat"], handler.command, handler.trial_route, status))


def order_id(db, company, version=None):
    """Allocate within the signed-contract transaction. Retries reuse the original order."""
    need(db.in_transaction and getattr(db, "number_prefix", "") == "TEST-", "测试单据上下文无效。", 409)
    if version:
        old = db.execute("""SELECT id FROM quote_sales_orders WHERE company=? AND version_id=?
                            AND json_extract(snapshot,'$.cancelled')=0""", (company, version)).fetchone()
        if old:
            return old[0]
    last = db.execute("""SELECT COALESCE(MAX(CAST(substr(id,9) AS INTEGER)),0)
                         FROM quote_sales_orders WHERE company=? AND id GLOB 'TEST-PO-[0-9]*'
                         AND substr(id,9) NOT GLOB '*[^0-9]*'""", (company,)).fetchone()[0]
    return f"TEST-PO-{last + 1:05d}"


def sample_pdf(signature=False):
    """Fictional files for upload and review, without a real signature or production drawing."""
    title = "SIMULATED SIGNATURES / TEST ONLY" if signature else "AE-101 / LEFT HINGE / TEST ONLY"
    body = (f"BT /F1 16 Tf 32 372 Td ({title}) Tj ET\n"
            "BT /F1 12 Tf 32 347 Td (400 x 570 x 250 mm / 1 cabinet) Tj ET\n")
    if signature:
        body += "BT /F1 12 Tf 32 224 Td (Trial buyer and seller / no legal effect) Tj ET"
    else:
        body += "64 38 200 285 re S 80 160 10 12 re S 298 38 125 285 re S"
    stream = body.encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 420] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"\nendstream",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, 1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode() + obj + b"\nendobj\n")
    start = len(out)
    out.extend(f"xref\n0 {len(objects)+1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        out.extend(f"{offset:010} 00000 n \n".encode())
    out.extend(f"trailer << /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode())
    return bytes(out)
