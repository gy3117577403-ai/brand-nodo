"""CAD scheduling and timing. Production records remain in their original tables."""

from collections import deque
from contextlib import closing, contextmanager
import hashlib
import json
import logging
import os
from pathlib import Path
import sqlite3
import workspace_assets
from statistics import median
import threading
import time
import uuid

from workspace_common import need

CANCELLED = "已取消排队，可再次生成。"
_lock = threading.RLock()
_slots = {"drawing": threading.BoundedSemaphore(2), "model": threading.BoundedSemaphore(2)}
_waiting = {}
_archive = threading.Lock()
_busy = set()
_throttled = set()
_background = threading.local()
_watch = set()
_writing_models = set()
_history = {}
_log = logging.getLogger(__name__)


def read(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save(path, data):
    temp = path.with_suffix("." + uuid.uuid4().hex)
    temp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    for delay in (.01, .03, .1, .2):
        try:
            os.replace(temp, path)
            return
        except PermissionError:
            time.sleep(delay)
    os.replace(temp, path)


def public_id(token):
    return hashlib.sha256(token.encode()).hexdigest()[:32]


def archiving(folder):
    with _lock:
        return folder in _watch and not getattr(_background, "active", False)


@contextmanager
def claim_model(folder):
    # A synchronous read can be the first to see a completed model, before
    # the observer wakes up. Only its actual writer should cause a 98% wait.
    with _lock:
        acquired = folder not in _writing_models
        if acquired:
            _writing_models.add(folder)
    try:
        yield acquired
    finally:
        if acquired:
            with _lock:
                _writing_models.discard(folder)


def queued(folder):
    with _lock:
        return folder in _waiting


def cancel(folder):
    with _lock:
        need(folder in _waiting, "任务已开始，请等待本次完成。", 409)
        save(folder / "status.json", {"state": "failed", "failure": "cancelled", "error": "已取消排队"})
        del _waiting[folder]


def available_memory():
    # The CAD kernel needs both physical pages and commit headroom. A full Windows
    # pagefile can otherwise make even a small Python allocation fail mid-DWG.
    try:
        if os.name == "nt":
            import ctypes

            class Status(ctypes.Structure):
                _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32),
                            ("values", ctypes.c_uint64 * 7)]

            state = Status()
            state.length = ctypes.sizeof(state)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(state)):
                return min(state.values[1], state.values[3])
        else:
            return os.sysconf("SC_AVPHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (AttributeError, ValueError, OSError):
        pass
    return None


def acquire(folder):
    while True:
        with _lock:
            if folder not in _waiting:
                _throttled.discard(folder)
                return False
            available = available_memory()
            if available is None or not _busy or available >= (3 + 2 * len(_busy)) * 1024**3:
                _busy.add(folder)
                _throttled.discard(folder)
                del _waiting[folder]
                return True
            _throttled.add(folder)
        time.sleep(1)


def schedule(folder, kind, run):
    """Limit heavy CAD work independently from HTTP threads. Never kill a running kernel."""
    with _lock:
        _waiting[folder] = kind

    def worker():
        with _slots[kind]:
            if not acquire(folder):
                return
            try:
                (folder / "started").touch()
                run()
            except Exception:
                _log.exception("CAD runner stopped unexpectedly")
                if not (folder / "status.json").is_file():
                    save(folder / "status.json", {"state": "failed", "failure": "startup"})
            finally:
                with _lock:
                    _busy.discard(folder)

    threading.Thread(target=worker, daemon=True, name="nodo-" + kind).start()


def elapsed(folder):
    for name in ("started", "launched", "request.json"):
        try:
            return max(0, time.time() - (folder / name).stat().st_mtime)
        except OSError:
            pass
    return 0


def progress(folder, kind, status=None):
    status = status if status is not None else read(folder / "status.json")
    if status.get("state") == "done":
        return "核验文件并归档" if kind == "drawing" else "核验模型并保存", 98
    if not status and not (folder / "started").exists():
        with _lock:
            if folder in _throttled:
                return "正在等待可用内存", 0
            lane = [path for path, bucket in _waiting.items() if bucket == _waiting.get(folder)]
            return (f"排队中 · 前方 {lane.index(folder)} 项" if folder in lane else "等待计算"), 0
    phase = read(folder / "progress.json")
    if phase:
        return phase.get("stage", "准备计算"), min(97, int(phase.get("progress", 0)))
    if kind == "drawing":
        output = folder / "output"
        phase = read(output / "progress.json")
        label = phase.get("stage", "加载 CAD 与工程模板")
        for raw, text in (("door_right", "右门板"), ("door_left", "左门板"), ("brace_right", "右加强件"),
                          ("brace_left", "左加强件"), ("door", "门板"), ("wrap", "围板"), ("mount", "安装板")):
            label = label.replace(raw, text)
        label = label.replace("附件", "配件").replace("；", " · ")
        percent = phase.get("progress", 0)
        if 77 <= percent < 94:
            total = len(list((output / "drawing").glob("*.dxf")))
            if total:
                for directory, suffix, title, start, weight in (
                    ("preview", "svg", "校验并生成预览", 68, 6), ("roundtrip", "dxf", "回读 DWG", 65, 3),
                    (".changed-dwg", "dwg", "转换 DWG", 62, 3)):
                    count = min(total, len(list((output / directory).glob("*." + suffix))))
                    if count:
                        return f"{title} · {count} / {total}", start + int(weight * count / total)
        if percent >= 100:
            return "整理校验结果和加工图", 80
        return label, max(2, int(percent * .8))
    return status.get("stage", "加载三维计算引擎"), max(3, min(96, int(status.get("progress", 1))))


def observe(db, folder, kind, subject, revision, table, exchange, params, finish, workspace=False):
    """Settle while the browser is closed. Only a token still pending in this DB can commit."""
    with _lock:
        if folder in _watch:
            return
        db_path = db.execute("PRAGMA database_list").fetchone()[2]
        if not db_path or not folder.exists():
            return
        _watch.add(folder)
    token = folder.name
    start = time.time()
    bucket = kind + "-" + params["configuration"]["kind"] + ("-cut" if params.get("holes") else "")
    journal = exchange / "brand-nodo-jobs"
    record = dict(kind=kind, token=token, subject=subject, revision=revision, workspace=bool(workspace),
                  table=table, folder=str(folder.relative_to(exchange)), bucket=bucket, created=start)
    path = journal / (token + ".json")

    def monitor():
        _background.active = True
        try:
            journal.mkdir(exist_ok=True)
            old = read(path)
            if old.get("token") == token:
                record["created"] = old["created"]
            save(path, record)
            while True:
                status = read(folder / "status.json")
                done = status.get("state") in {"failed", "done"}
                if not done and (queued(folder) or elapsed(folder) < 3680):
                    time.sleep(.45)
                    continue
                with closing(sqlite3.connect(Path(db_path).as_uri() + "?mode=rw", uri=True, timeout=12)) as conn:
                    workspace_assets.bind(conn)
                    conn.execute("PRAGMA foreign_keys=ON")
                    def current():
                        return conn.execute(f"SELECT state FROM {table} WHERE token=?", (token,)).fetchone()
                    row = current()
                    if row and row[0] == "queued":
                        # A large drawing package can hold SQLite's single writer.
                        # Never contend with another package or retry a stale token.
                        for attempt in range(4):
                            try:
                                with _archive:
                                    row = current()
                                    if row and row[0] == "queued":
                                        finish(conn)
                                row = current()
                                break
                            except sqlite3.OperationalError as error:
                                conn.rollback()
                                if attempt == 3 or "locked" not in str(error):
                                    raise
                                time.sleep(.3 * (attempt + 1))
                if not row or row[0] == "queued":
                    return
                now = time.time()
                duration = elapsed(folder)
                record.update(finished=now, duration=round(duration, 2))
                if row[0] == "ready" and duration > 0:
                    record["ok"] = True
                    with _lock:
                        _history.setdefault((exchange, bucket), deque(maxlen=16)).append(duration)
                save(path, record)
                return
        except Exception:
            _log.exception("CAD observer stopped, regular status requests can still archive")
        finally:
            with _lock:
                _watch.discard(folder)

    threading.Thread(target=monitor, daemon=True, name="nodo-archive").start()


def entries(exchange):
    if not exchange:
        return []
    folder = exchange / "brand-nodo-jobs"
    if not folder.exists():
        return []
    cutoff = time.time() - 86400
    recent = sorted((p for p in folder.glob("*.json") if p.stat().st_mtime >= cutoff),
                    key=lambda p: p.stat().st_mtime, reverse=True)
    return [item for path in recent if (item := read(path)) and item.get("token") == path.stem]


def list_jobs(db, company, member, exchange, cancel_id=None):
    import engineering_cabinet as cabinet
    import engineering_projects as projects
    data = entries(exchange)
    result = []
    tables = {cabinet.WORKSPACE_PREVIEWS: "草稿三维", cabinet.PLATE_REVIEWS: "板面复核",
              cabinet.PREVIEWS: "工程三维", "engineering_drawing_jobs": "工程出图"}
    names = {}
    if data:
        directory = projects.directory(db, company, member, exchange)
        names = {p["id"]: p for p in directory["local"] + directory["sales"]}
    for item in data:
        table, token, key = item["table"], item["token"], item["subject"]
        if table not in tables:
            continue
        if table in (cabinet.WORKSPACE_PREVIEWS, cabinet.PLATE_REVIEWS):
            owner = db.execute("""SELECT sales_task FROM engineering_model_projects
                                WHERE id=? AND company=? AND member=?""", (key, company, member)).fetchone()
            if not owner:
                continue
            key = owner[0] or key
        if key not in names:
            continue
        row = db.execute(f"SELECT state,message FROM {table} WHERE task_id=? AND token=? AND revision=?",
                         (item["subject"], token, item["revision"])).fetchone()
        if not row:
            continue
        folder = (exchange / item["folder"]).resolve()
        if not folder.is_relative_to(exchange.resolve()) or folder.name != token:
            continue
        identity = public_id(token)
        if cancel_id:
            if identity == cancel_id:
                cancel(folder)
                return []
            continue
        state, message = row["state"], row["message"]
        if state != "queued" and len(result) >= 24:
            continue
        kind = item["kind"]
        status = read(folder / "status.json")
        label, value = progress(folder, kind, status)
        removable = queued(folder)
        if status.get("failure") == "cancelled":
            state, label, value = "cancelled", "已取消排队", 0
        elif state == "queued":
            state = "running" if value else "queued"
        elif state == "ready":
            label, value = "可查看", 100
        else:
            label = message or "生成失败，请回到工程核对"
        bucket = item["bucket"]
        with _lock:
            samples = list(_history.get((exchange, bucket), []))
        if not samples:
            samples = [v["duration"] for v in data if v.get("ok") and v["bucket"] == bucket][:16]
        total = (item.get("finished") or time.time()) - item["created"]
        seconds = elapsed(folder)
        eta = round(median(samples) - seconds) if samples and state == "running" else None
        result.append(dict(id=identity, project=key, name=names[key]["name"], revision=item["revision"],
                           type=kind, activity=tables[table], stage=label, percent=value, state=state,
                           elapsed=max(0, int(total)),
                           remaining=max(0, eta) if eta is not None else None, cancellable=removable,
                           started=int(item["created"] * 1000), local=names[key]["source"] == "local"))
    need(not cancel_id, "找不到可取消的任务。", 404)
    return sorted(result, key=lambda r: (r["state"] in ("queued", "running"), r["started"]), reverse=True)


def candidates(db, company, member, exchange):
    import engineering_projects as projects
    import engineering_drawings as drawings
    from workspace_common import Problem
    directory = projects.directory(db, company, member, exchange)
    output = []
    for section in ("sales", "local"):
        for item in directory[section]:
            try:
                row, task = projects.find(db, company, member, item["id"])
                if task and projects.changes.open_change(db, task):
                    continue
                if row is not None and row["draft"]:
                    continue
                current = projects.active_model(db, row, task)
                if not current or current["state"] != "ready":
                    continue
                revision = current["revision"]
                source = item["id"]
                existing = drawings.lookup(db, source, revision, task is None)
                if existing and existing["state"] != "failed":
                    continue
                url = (f"/model-projects/{source}/previews" if task is None else f"/{source}/cabinet")
                output.append(dict(name=item["name"], description=item["detail"], revision=revision,
                                   url="/api/engineering" + url + f"/{revision}/drawings"))
            except Problem:
                continue
    return output
