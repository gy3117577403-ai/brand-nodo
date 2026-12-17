"""Promote a verified sales draft without computing the same solid twice.

A cache miss is harmless. The receiving revision still goes through read_mesh
and all drawing checks, including the archived model comparison.
"""
import gzip
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
from tempfile import TemporaryDirectory
import uuid

import engineering_native


def comparable(payload):
    # Only revision bookkeeping may vary. Handedness, material, machining,
    # hole sources and every assembly rule must match, not just dimensions.
    request = {k: v for k, v in payload.items() if k not in ("source", "source_version", "draftVersion")}
    request["parameters"] = {k: v for k, v in payload["parameters"].items() if k != "revision"}
    return request


def runtime_signature(root):
    # Mirror the pinned AE engine's dependency manifest. If its format changes,
    # an old preview will miss and the standard CAD pipeline runs normally.
    engine = root / ".nodo-draw/engineering/ae-cabinet"
    files = [engine / "build.py"]
    for origin, patterns in ((engine, ("*.json", "src/*.py", "rules/*.json", "source/*", "converted/*")),
                             (engine.parent / "top-panel", ("*.py", "*.json"))):
        for pattern in patterns:
            files.extend(origin.glob(pattern))
    oda = Path(os.getenv("AE_ODA_CONVERTER", r"C:\Program Files\ODA\ODAFileConverter 27.1.0\ODAFileConverter.exe"))

    def digest(file):
        return sha256(file.read_bytes()).hexdigest()

    source = {"cadgen": "0.7.26", "oda": digest(oda) if oda.is_file() else None,
              "files": {str(f.relative_to(engine.parent)): digest(f) for f in files if f.is_file()}}
    return sha256(json.dumps(source, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def promote(db, preview, folder, root, read_mesh):
    if not root or folder.exists() or preview["revision"] < 2:
        return False
    try:
        target = json.loads(preview["payload"])
        if target["parameters"].get("accessories") or target.get("operation") != "preview":
            return False
        row = db.execute("""SELECT j.token,j.payload,j.mesh FROM engineering_project_previews j
            JOIN engineering_model_projects m ON j.task_id=m.id
            JOIN engineering_tasks t ON m.sales_task=t.id AND m.company=t.company AND m.member=t.assignee
            WHERE m.sales_task=? AND j.state='ready' ORDER BY j.revision DESC LIMIT 1""",
            (preview["task_id"],)).fetchone()
        if not row or comparable(json.loads(row["payload"])) != comparable(target):
            return False
        if not re.fullmatch("[0-9a-f]{32}", row["token"]):
            return False
        source = folder.parent / row["token"]
        status = json.loads((source / "status.json").read_bytes())
        if status.get("state") != "done" or status.get("issues") or source.is_symlink():
            return False
        # Reject swapped raw geometry, including mirrored hands, against the DB archive.
        if gzip.decompress(read_mesh(source, status, row["payload"])) != gzip.decompress(row["mesh"]):
            return False
        run = source / status["run"]
        solids = run / "solids"
        if solids.is_symlink():
            return False
        manifest = json.loads((solids / "manifest.json").read_bytes())
        model = json.loads((run / "mesh.json").read_bytes())
        if (manifest["parameters"] != model["parameters"] or manifest["engine"] != runtime_signature(root)
                or manifest["adapter"] != engineering_native.cache_signature({"parameters": model["parameters"]})):
            return False
        model["parameters"]["revision"] = target["parameters"]["revision"]
        name = "run-" + uuid.uuid4().hex
        with TemporaryDirectory(dir=folder.parent) as tmp:
            staging = Path(tmp) / "promotion"
            output = staging / name
            (output / "solids").mkdir(parents=True)
            for key, part in manifest["parts"].items():
                if not re.fullmatch("[A-Za-z_0-9]+", key):
                    return False
                path = solids / (key + ".brep")
                if path.is_symlink() or sha256(path.read_bytes()).hexdigest() != part["sha"]:
                    return False
                shutil.copyfile(path, output / "solids" / path.name)
            manifest["parameters"] = model["parameters"]
            for path, data in ((output / "mesh.json", model), (output / "solids/manifest.json", manifest),
                               (staging / "status.json", {**status, "run": name, "promoted": True})):
                path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False), encoding="utf-8")
            (staging / "request.json").write_text(preview["payload"], encoding="utf-8")
            (staging / "launched").touch()
            staging.rename(folder)
        return True
    except (OSError, sqlite3.Error, KeyError, ValueError, TypeError, EOFError):
        return False
