"""Verified incremental workspace backups. No third party dependencies.

Only the backup pool is pruned. Live objects, deployment archives and manual
recovery points are never garbage collected by this module.
"""
import argparse
from contextlib import closing, contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import time

import workspace_assets as assets

LIMIT = 10
CHUNK = 65536
LEDGERS = ("workbench.sqlite3", "flow-trial/trial.sqlite3")
AUX = ("workbench.recovery.sqlite3", "workbench.sqlite3.requests",
       "workbench.sqlite3.release-reads", "workbench.sqlite3.sales-estimates",
       "workbench.sqlite3.sales-measures", "flow-trial/trial.recovery.sqlite3",
       "flow-trial/trial.sqlite3.requests", "flow-trial/trial.sqlite3.sales-estimates",
       "flow-trial/trial.sqlite3.sales-measures", "flow-trial/trial.sqlite3.release-reads",
       "flow-trial/trial-personnel.sqlite3", "flow-trial/trial-personnel.management.sqlite3")
KEY = re.compile("[a-f0-9]{64}")
LABEL = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}")


def require(ok, reason):
    if not ok:
        raise OSError(reason)


def raw(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


@contextmanager
def locked(pool):
    assets.private(pool)
    path = pool / ".lock"
    require(not path.is_symlink(), "Invalid backup lock")
    with path.open("a+b") as fp:
        if os.name == "nt":
            import msvcrt
            fp.seek(0)
            msvcrt.locking(fp.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(fp, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def index(pool):
    path = pool / "index.json"
    if not path.exists():
        require(not (pool / "blocks").exists() or not any((pool / "blocks").iterdir()),
                "Existing blocks without a backup index")
        return []
    require(path.resolve(strict=True) == path, "Invalid index path")
    obj = json.loads(path.read_bytes())
    points = obj["points"]
    require(obj["format"] == 1 and assets.digest(raw(points)) == obj["sha256"], "Damaged backup index")
    require(len(points) <= LIMIT and len({p["version"] for p in points}) == len(points), "Invalid backup count")
    for p in points:
        require(LABEL.fullmatch(p["version"]) and p["files"] and set(p["files"]) <= set(LEDGERS + AUX),
                "Invalid backup version or ledger")
        for name, item in p["files"].items():
            require(KEY.fullmatch(item["sha256"]) and item["blocks"]
                    and all(KEY.fullmatch(k) for k in item["blocks"]), "Invalid block reference")
            for ref in item["objects"]:
                assets.parse(ref)
    return points


def publish(pool, points):
    obj = {"format": 1, "points": points, "sha256": assets.digest(raw(points))}
    with tempfile.NamedTemporaryFile(dir=pool, delete=False) as fp:
        fp.write(raw(obj))
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(fp.name, pool / "index.json")
    assets.sync_dir(pool)


def database(path, mode):
    require(path.is_file() and path.resolve(strict=True) == path, "Missing or unsafe database path")
    conn = sqlite3.connect(path.as_uri() + "?" + mode, uri=True, timeout=3)
    conn.execute("PRAGMA trusted_schema=OFF")
    conn.execute("PRAGMA foreign_keys=ON")
    return closing(conn)


def validate(db):
    require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "SQLite integrity check failed")
    require(db.execute("PRAGMA foreign_key_check").fetchone() is None, "SQLite foreign key check failed")


def block(pool, key):
    require(KEY.fullmatch(key), "Invalid backup key")
    return pool / "blocks" / key[:2] / key


def keys(points):
    return {key for point in points for item in point["files"].values()
            for key in item["blocks"] + [assets.parse(ref)[2] for ref in item["objects"]]}


def save_block(pool, data, fresh, checked):
    key = assets.digest(data)
    if key not in checked:
        file = block(pool, key)
        assets.private(file.parent)
        if assets.install(file, data, key):
            fresh[key] = len(data)
        checked.add(key)
    return key


def snapshot(pool, path, tmp, fresh, checked, offline):
    if offline:
        require(not any(Path(str(path) + ext).exists() and Path(str(path) + ext).stat().st_size
                        for ext in ("-wal", "-journal")), "Offline database still has a journal")
        copy = path
    else:
        copy = tmp / "snapshot"
        with database(path, "mode=ro") as src, closing(sqlite3.connect(copy)) as dst:
            deadline = time.monotonic() + 300

            def progress(status, remaining, total):
                if time.monotonic() > deadline:
                    raise TimeoutError("Busy SQLite ledger. Retry later.")

            src.backup(dst, pages=256, progress=progress, sleep=.05)
    with database(copy, "mode=ro&immutable=1") as db:
        refs = sorted(set(assets.references(db)))
        external = assets.enabled(db)
    for ref in refs:
        data = assets.fetch(assets.home(path), ref)
        require(save_block(pool, data, fresh, checked) == assets.parse(ref)[2], "Backup object mismatch")
    blocks = []
    sha = hashlib.sha256()
    size = copy.stat().st_size
    with copy.open("rb") as f:
        while data := f.read(CHUNK):
            sha.update(data)
            blocks.append(save_block(pool, data, fresh, checked))
    if not offline:
        copy.unlink()
    return dict(sha256=sha.hexdigest(), size=size,
                blocks=blocks, objects=refs, external=external)


def unpack(pool, point, destination):
    """Always restore to a new private path. Never replace a running ledger."""
    require(destination.parent.resolve(strict=True) == destination.parent and not os.path.lexists(destination),
            "Restore requires a new destination")
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        tree = Path(folder) / "restore"
        assets.private(tree)
        for name, entry in point["files"].items():
            require(name in LEDGERS + AUX, "Unexpected database")
            path = tree / name
            assets.private(path.parent)
            size = entry["size"]
            sha = hashlib.sha256()
            with path.open("xb") as fp:
                for key in entry["blocks"]:
                    data = assets.checked(block(pool, key), key, min(size, CHUNK))
                    fp.write(data)
                    sha.update(data)
                    size -= len(data)
                fp.flush()
                os.fsync(fp.fileno())
            require(size == 0 and sha.hexdigest() == entry["sha256"], "Database restore mismatch")
            with database(path, "mode=ro&immutable=1") as db:
                validate(db)
                refs = sorted(set(assets.references(db)))
                require(assets.enabled(db) == entry["external"] and refs == entry["objects"], "Object index mismatch")
            if entry["external"] or refs:
                root = assets.home(path)
                assets.private(root)
                for group in assets.GROUPS:
                    assets.private(root / group)
                for ref in refs:
                    length, group, key = assets.parse(ref)
                    data = assets.checked(block(pool, key), key, length)
                    require(assets.persist(root, group, data) == ref and assets.fetch(root, ref) == data,
                            "Restored object mismatch")
            assets.sync_dir(path.parent)
        require(not os.path.lexists(destination), "Restore destination occupied")
        tree.rename(destination)
        assets.sync_dir(destination.parent)


def find(points, version):
    for point in points:
        if point["version"] == version:
            return point
    raise ValueError("Unknown backup version")


def restore(pool, version, destination):
    with locked(pool):
        unpack(pool, find(index(pool), version), destination)


def backup(pool, state, version, *, offline=False, ledgers=None, refresh=False, guard=None):
    """Capture each database consistently. Only new chunks enter the pool."""
    require(LABEL.fullmatch(version), "Invalid backup name")
    require(state.resolve(strict=True) == state and state.is_dir() and pool != state
            and not pool.is_relative_to(state) and not state.is_relative_to(pool), "Keep backups outside workspace")
    if ledgers is None:
        ledgers = [name for name in LEDGERS + AUX if (state / name).is_file()]
    require(LEDGERS[0] in ledgers and set(ledgers) <= set(LEDGERS + AUX), "Missing workspace database")
    with locked(pool):
        old = index(pool)
        replace = bool(refresh and old and old[-1]["version"] == version)
        require(replace or not any(p["version"] == version for p in old), "Version already captured")
        if replace:
            require(set(old[-1]["files"]) <= set(ledgers), "Refusing to lose a previously backed up ledger")
        if not (pool / "index.json").exists():
            publish(pool, [])
        assets.private(pool / "blocks")
        fresh, checked = {}, set()
        with tempfile.TemporaryDirectory(dir=pool) as folder:
            tmp = Path(folder)
            files = {name: snapshot(pool, state / name, tmp, fresh, checked, offline) for name in ledgers}
            point = dict(version=version, created=time.time_ns(), files=files)
            unpack(pool, point, tmp / "verify")
        keep = ((old[:-1] if replace else old) + [point])[-LIMIT:]
        # Refuse to discard a working fallback if a retained object is missing.
        if len(old) == LIMIT:
            for key in keys(keep) - checked:
                p = block(pool, key)
                assets.checked(p, key, p.stat().st_size)
        if guard is not None:
            guard()
        publish(pool, keep)
        require(index(pool) == keep, "Backup catalog did not persist")
        for key in keys(old) - keys(keep):
            p = block(pool, key)
            if p.exists():
                require(p.resolve(strict=True) == p and p.is_file(), "Unsafe expired block")
                p.unlink()
        return dict(version=version, databases=len(files), newBlocks=len(fresh), newBytes=sum(fresh.values()),
                    retained=len(keep), objects=sum(len(i["objects"]) for i in files.values()))


def fingerprint(db, path):
    """Hash logical records in table order, expanding references to actual bytes."""
    values = {}
    for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name!='workspace_file_store'"):
        name = '"' + t.replace('"', '""') + '"'
        cursor = db.execute("SELECT * FROM " + name + " NOT INDEXED")
        names = [c[0] for c in cursor.description]
        col = assets.FIELDS.get(t, (None,))[0]
        sha = hashlib.sha256(raw(names))
        count = 0
        for row in cursor:
            count += 1
            for k, v in zip(names, row):
                if k == col and isinstance(v, str):
                    v = assets.fetch(assets.home(path), v)
                if isinstance(v, bytes):
                    sha.update(b"B" + hashlib.sha256(v).digest())
                else:
                    sha.update(b"J" + raw(v) + b"\0")
        values[t] = [count, sha.hexdigest()]
    return values


def signature(path):
    with database(path, "mode=ro&immutable=1") as db:
        return fingerprint(db, path)


def prepare(path, expected, *, inline=False):
    """Keep writers out only across the final consistency check and index update."""
    with database(path, "mode=rw") as db, db:
        db.execute("PRAGMA busy_timeout=500")
        db.execute("BEGIN IMMEDIATE")
        require(fingerprint(db, path) == expected, "Business data changed. Capture a fresh backup first.")
        result = assets.migrate(db, inline=inline)
        require(fingerprint(db, path) == expected, "Migration changed business data")
        require(db.execute("PRAGMA foreign_key_check").fetchone() is None, "Migration failed foreign key check")
        return result


def compact(path, expected):
    """Use SQLite's transactional VACUUM. Never swap a live file or unlink a WAL."""
    with database(path, "mode=rw") as db:
        db.execute("PRAGMA busy_timeout=500")
        version = db.execute("PRAGMA data_version").fetchone()
        before = db.execute("PRAGMA page_count").fetchone()[0]
        require(fingerprint(db, path) == expected, "Ledger changed before compaction")
        if db.execute("PRAGMA freelist_count").fetchone()[0]:
            db.execute("VACUUM")
        validate(db)
        require(db.execute("PRAGMA data_version").fetchone() == version, "Concurrent activity. Re-check live data.")
        require(fingerprint(db, path) == expected, "Compaction check failed")
        checkpoint = db.execute("PRAGMA wal_checkpoint(PASSIVE)").fetchone()
        return dict(pagesBefore=before, pagesAfter=db.execute("PRAGMA page_count").fetchone()[0],
                    checkpoint=checkpoint)


def maintain(pool, version, state, *, inline=False, vacuum=False):
    """Rehearse against an independently restored copy before touching live ledgers."""
    with locked(pool):
        point = find(index(pool), version)
        names = [n for n in LEDGERS if (state / n).exists()]
        require(names and all(n in point["files"] for n in names), "Missing ledger in recovery point")
        reports = {}
        with tempfile.TemporaryDirectory(dir=pool) as folder:
            test = Path(folder) / "drill"
            unpack(pool, point, test)
            expected = {n: signature(test / n) for n in names}
            for n in names:
                prepare(test / n, expected[n], inline=inline)
                if vacuum:
                    compact(test / n, expected[n])
                with database(test / n, "mode=ro") as db:
                    validate(db)
                require(signature(test / n) == expected[n], "Recovery drill failed")
            for n in names:
                with database(state / n, "mode=ro") as db:
                    db.execute("BEGIN")
                    require(fingerprint(db, state / n) == expected[n], "Live data changed. Retry with fresh snapshot.")
            for n in names:
                path = state / n
                reports[n] = dict(rows=prepare(path, expected[n], inline=inline),
                                  tables=len(expected[n]), digest=assets.digest(raw(expected[n])))
                if vacuum:
                    reports[n].update(compact(path, expected[n]))
        return reports


def capture_release(pool, state, journal, active):
    """Capture a verified release once. Manual refresh is reserved for pre-switch backup."""
    def current():
        registry = json.loads(journal.read_bytes())
        top = registry["history"][0]
        revision = (active / "REVISION").read_text().strip()
        require(registry["revision"] == top["commit"] == revision == active.name,
                "Release switch in progress, keeping existing backups")
        return top["version"], revision

    version, revision = current()
    with locked(pool):
        points = index(pool)
        if points and points[-1]["version"] == version:
            return dict(version=version, retained=len(points), skipped=True)
    for name in LEDGERS:
        if (state / name).exists():
            with database(state / name, "mode=ro") as db:
                require(assets.enabled(db), "File migration pending")

    def unchanged():
        require(current() == (version, revision), "Release changed during backup")

    return backup(pool, state, version, guard=unchanged)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("backup", "restore", "migrate", "inline", "list"))
    parser.add_argument("pool", type=Path)
    parser.add_argument("version", nargs="?")
    parser.add_argument("directory", type=Path, nargs="?")
    parser.add_argument("--refresh", action="store_true", help="Refresh the newest release before a switch")
    parser.add_argument("--compact", action="store_true", help="Rehearse and compact after migration")
    args = parser.parse_args()
    pool = args.pool.absolute()
    if args.action == "list":
        print(json.dumps([p["version"] for p in index(pool)]))
        return
    if not args.version or not args.directory:
        parser.error("Provide a backup version and directory")
    directory = args.directory.absolute()
    if args.action == "backup":
        report = backup(pool, directory, args.version, refresh=args.refresh)
    elif args.action == "restore":
        restore(pool, args.version, directory)
        report = {"restored": args.version}
    else:
        report = maintain(pool, args.version, directory, inline=args.action == "inline", vacuum=args.compact)
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
