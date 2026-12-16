"""Offline AE trials. Only open a user-supplied development backup, never a live workbench."""
import json
from pathlib import Path
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "server"))
import material_bom as bom
import material_standards as standards

DIMENSIONS = [(500, 1000, 550, 200), (600, 1000, 600, 250), (600, 1000, 800, 300),
              (800, 1200, 1000, 350), (800, 1200, 1200, 400)]


def sizes():
    for key, hinge in (("L", "left"), ("R", "right"), ("D", "both")):
        for i, (single, dual, h, d) in enumerate(DIMENSIONS, 1):
            pair = key == "D"
            yield key + str(i), dict(model="AE-202" if pair else "AE-101",
                width=dual if pair else single, height=h, depth=d, thickness=1.5,
                baseHeight=0, material="steel", hinge=hinge, door="double" if pair else "single")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")


def open_backup(folder):
    path = folder / "workspace.sqlite3"
    db = sqlite3.connect(path.resolve(strict=True).as_uri()+"?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA query_only=1")
    if not db.execute("SELECT workspace_key FROM nodo_dev_workspace").fetchone():
        raise ValueError("Expected a development backup")
    return db


def compose(db, spec, steps):
    return bom.compose(db, "nodo", "trial", "ae-dry-run", 1,
                       dict(spec=spec, units=1, steps=steps), None, True)
