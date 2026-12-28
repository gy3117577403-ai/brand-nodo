"""Shared AE measuring jobs. Persist verified geometry, never an order, a price or a material choice."""
from concurrent.futures import Future
from contextlib import closing, contextmanager
from contextvars import ContextVar
from copy import deepcopy
from dataclasses import dataclass, field
from functools import lru_cache
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
from statistics import median
from time import monotonic, time
from secrets import token_hex
from weakref import WeakValueDictionary


_scope = ContextVar("sales_measure_scope", default=(None, None))
_LABELS = {"flat": "读取板件展开面积", "solid": "读取零件净体积"}
_MAX_RECORDS = 4096
_MAX_PENDING = 16
_tickets = WeakValueDictionary()


@contextmanager
def track(path):
    """Keep the HTTP request's timing reporter and database local to its own context."""
    cache = None if not path or str(path) == ":memory:" else Path(str(path) + ".sales-measures").absolute()
    stats = {}
    token = _scope.set((cache, stats))
    try:
        yield stats
    finally:
        _scope.reset(token)


def _digest(value):
    return sha256(json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


@lru_cache(maxsize=2)
def _adapters(kind):
    # Server program files are immutable for this process. Keep cache hits across
    # releases which change only prices, quoting rules or the UI.
    names = ["cad_runtime", "engineering_draw_cad", "engineering_opening_cad",
             "engineering_hinge_cad", "engineering_structure_cad", "sales_material_flat"]
    if kind == "solid":
        names.append("sales_labor_cad")
    return [sha256(Path(__file__).with_name(n + ".py").read_text(encoding="utf8").encode()).hexdigest()
            for n in names]


@lru_cache(maxsize=512)
def _content(path, modified, changed, size):
    # An installed template can be copied to another release with a new mtime.
    # File attributes invalidate this local memo, never the persisted measure.
    return sha256(Path(path).read_bytes()).hexdigest()


def _stamp(root, kind):
    if not root:
        return ""
    # geometry.py loads the sibling top-panel from the resolved engine, including linked installs.
    engine = (Path(root) / ".nodo-draw/engineering/ae-cabinet").resolve()
    # The installed CAD engine can change without restarting the workbench.
    # Unchanged sources and DXF templates require only metadata checks.
    files = []
    for folder, ext in (("src", ".py"), ("rules", ".json"), ("converted", ".dxf"), ("", ".json"),
                        ("../top-panel", ".py"), ("../top-panel", ".json")):
        try:
            with os.scandir(engine / folder) as items:
                for item in items:
                    if not item.name.endswith(ext) or kind == "solid" and item.name == "flats.py":
                        continue
                    info = item.stat()
                    version = _content(item.path, info.st_mtime_ns, info.st_ctime_ns, info.st_size)
                    files.append((folder, item.name, version))
        except FileNotFoundError:
            continue
        except OSError as exc:
            raise ValueError("读取技术工作台模型版本失败，请重试。") from exc
    return _digest([_adapters(kind), sorted(files)])


def engine_stamp(root):
    """For ledgers depending on both flat and solid measurements."""
    return _digest([_stamp(root, "flat"), _adapters("solid")])


def geometry(parameters):
    # The engine's ordinary material labels don't change the geometry. An explicit
    # bend process can pin a material key and must always run its own validation.
    return {k: v for k, v in parameters.items() if k != "materials" or parameters.get("process")}


def _read(path, key, kind):
    if not path or not path.is_file():
        return None, None
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=.25)) as db:
            row = db.execute("SELECT payload, checksum FROM measures WHERE id=?", (key,)).fetchone()
            if row and sha256((key + row[0]).encode()).hexdigest() == row[1]:
                rows = json.loads(row[0])
                if isinstance(rows, list) and rows and all(isinstance(item, dict) for item in rows):
                    return rows, None
            times = [r[0] for r in db.execute(
                "SELECT duration FROM measures WHERE kind=? ORDER BY saved DESC LIMIT 9", (kind,))]
            return None, median(times) if len(times) >= 2 else None
    except (OSError, sqlite3.Error, TypeError, ValueError):
        # A damaged or incomplete cache is never authority for a quote.
        return None, None


def _save(path, key, kind, rows, duration):
    if not path:
        return False
    data = json.dumps(rows, allow_nan=False, separators=(",", ":"))
    checksum = sha256((key + data).encode()).hexdigest()
    try:
        with closing(sqlite3.connect(path, timeout=2)) as db, db:
            db.execute("""CREATE TABLE IF NOT EXISTS measures (
                id TEXT PRIMARY KEY, kind TEXT NOT NULL, saved REAL NOT NULL,
                duration REAL NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL)""")
            db.execute("CREATE INDEX IF NOT EXISTS recent ON measures(saved DESC)")
            db.execute("INSERT OR REPLACE INTO measures VALUES(?,?,?,?,?,?)",
                       (key, kind, time(), duration, data, checksum))
            db.execute("DELETE FROM measures WHERE id IN (SELECT id FROM measures ORDER BY saved DESC LIMIT -1 OFFSET ?)",
                       (_MAX_RECORDS,))
        return True
    except (OSError, sqlite3.Error):
        # The cache is disposable. A full disk must not discard a verified CAD response.
        return False


@contextmanager
def _worker_slot(path, kind):
    # The office rolling restart can have two servers at once. Both must share
    # the single CAD worker slot per operation. A process exit releases the lock.
    if path and os.name == "posix":
        import fcntl
        try:
            handle = open(str(path) + "." + kind + ".lock", "ab")
        except OSError:
            pass
        else:
            with handle:
                fcntl.flock(handle, fcntl.LOCK_EX)
                yield
                return
    yield


@dataclass
class _Job:
    estimate: float | None
    queued: float = field(default_factory=monotonic)
    started: float | None = None
    ended: float | None = None
    future: Future | None = None
    persisted: bool = False
    reused: bool = False
    ticket: str = field(default_factory=lambda: token_hex(16))
    stage: str = ""

    def timing(self):
        now = monotonic()
        result = dict(ticket=self.ticket, stage=self.stage, state="queued", cached=False,
                      elapsed=max(0, round((self.ended or now) - self.queued, 2)))
        if self.started is not None:
            result.update(state="running", running=round(now - self.started, 2))
            if self.estimate and self.estimate > now - self.started:
                result["remaining"] = round(self.estimate - (now - self.started), 2)
        return result

    def run(self, path, key, kind, execute, root, stamp):
        with _worker_slot(path, kind):
            # Verify again after draining the previous server. No database lock
            # or request connection is held while the native engine runs.
            rows, _ = _read(path, key, kind)
            if rows is not None:
                self.ended = monotonic()
                self.reused = self.persisted = True
                return rows
            self.started = monotonic()
            rows = execute()
            if not rows:
                raise ValueError("未取得有效板件，请重试。")
            if _stamp(root, kind) != stamp:
                raise ValueError("技术工作台模型已更新，请重新读取。")
            self.ended = monotonic()
            self.persisted = _save(path, key, kind, rows, self.ended - self.started)
            return rows

    def result(self, timeout=None):
        return self.future.result(timeout=timeout)


def progress(tickets):
    """Only opaque in-flight timers. A finished or expired ticket requires a fresh authorized result read."""
    active = {}
    for ticket in tickets:
        job = _tickets.get(ticket)
        if job and job.future and not job.future.done():
            active[ticket] = job.timing()
    return active


def lookup(kind, root, shape, execute, *, jobs, lock, pool, limit):
    """Nonblocking poll. Keep one future per exact geometry and persist on completion."""
    path, stats = _scope.get()
    stamp = _stamp(root, kind)
    key = _digest([kind, stamp, shape])
    entry = path, key
    with lock:
        job = jobs.get(entry)
        if stats is not None:
            stats.clear()
            stats.update(state="queued", stage=_LABELS[kind], elapsed=0, cached=False)
        if job is None or job.future is None:
            rows, estimate = _read(path, key, kind)
            if rows is not None:
                jobs.pop(entry, None)
                if stats is not None:
                    stats.update(state="ready", cached=True, persisted=True)
                return rows
            if job is None:
                if len(jobs) >= limit:
                    del jobs[next(k for k, item in jobs.items() if not item.future or item.future.done())]
                job = jobs[entry] = _Job(estimate)
            # Keep only the first timestamp for overflow. The next poll can
            # admit it without resetting the clock or retaining CAD parameters.
            if sum(item.future is not None and not item.future.done() for item in jobs.values()) >= _MAX_PENDING:
                if stats is not None:
                    stats["elapsed"] = round(monotonic() - job.queued, 2)
                return None
            job.future = pool.submit(job.run, path, key, kind, execute, root, stamp)
            job.stage = _LABELS[kind]
            _tickets[job.ticket] = job
        else:
            jobs.move_to_end(entry)
        if stats is not None:
            stats.update(job.timing())
        if not job.future.done():
            return None
        if job.future.exception():
            del jobs[entry]
        result = deepcopy(job.result())
        if stats is not None:
            stats.pop("remaining", None)
            stats.update(state="ready", cached=job.reused, persisted=job.persisted)
            if job.reused:
                stats["elapsed"] = 0
        job.reused = True
        return result
