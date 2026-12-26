"""Materialize the knowledge-only update on a copy of the verified 9082 installation."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
META = json.loads((HERE / "manifest.json").read_bytes())
PATCHED = {"server/workbench.py", "server/price_library.py", "server/price_changes.py",
           "sales-workbench/project-workbench.html"}
ASSETS = {"sales-workbench/arc-segmented-control/dist/knowledge." + ext for ext in ("css", "js")}
DATA = "arc-segmented-control/src/price-experience-data.json"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def prepare(source, destination):
    if set(META["files"]) != PATCHED | ASSETS | {DATA}:
        raise ValueError("Unexpected knowledge release paths")
    destination.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as tmp:
        staging = Path(tmp)
        for name, (before, after) in META["files"].items():
            if name in PATCHED:
                data = (source / name).read_bytes()
                if digest(data) != before:
                    raise ValueError("Different installed version: " + name)
                current = staging / name
                current.parent.mkdir(exist_ok=True, parents=True)
                current.write_bytes(data)
                patch = (HERE / (current.name + ".patch")).read_bytes().replace(b"\r\n", b"\n")
                subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--no-index", "--whitespace=error", "-C2", "-"],
                               input=patch, cwd=staging, check=True)
                data = current.read_bytes().replace(b"\r\n", b"\n")
            else:
                data = (ROOT / name).read_bytes().replace(b"\r\n", b"\n")
            if digest(data) != after:
                raise ValueError("Different build: " + name)
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)


if __name__ == "__main__":
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
