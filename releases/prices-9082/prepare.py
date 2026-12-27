"""Stage only the unified price-library files against the recorded 9082 build."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
META = json.loads((HERE / "manifest.json").read_bytes())
PATCH = {"project-workbench.html", "sales-workbench/project-workbench.html",
         "server/workbench.py", "server/price_library.py"}
ASSETS = {"arc-segmented-control/dist/" + name for name in
          ("knowledge.js", "knowledge.css", "KNOWLEDGE-LICENSES.md")}
MODULE = "server/material_face_prices.py"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def prepare(source, destination):
    source = source.resolve(strict=True)
    destination = destination.resolve()
    if destination.exists() or destination.is_relative_to(source):
        raise ValueError("Choose a new output directory outside the installation")
    if set(META["files"]) != PATCH | ASSETS | {MODULE}:
        raise ValueError("Unexpected release file list")
    with tempfile.TemporaryDirectory() as temp:
        stage = Path(temp)
        for name, (old, new) in META["files"].items():
            target = stage / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name in PATCH:
                data = (source / name).read_bytes()
                if digest(data) != old:
                    raise ValueError("Incompatible installation: " + name)
                target.write_bytes(data)
                patch = HERE / (name.replace("/", "--") + ".patch")
                subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--no-index",
                                "--unidiff-zero", "--whitespace=error", "-"], cwd=stage,
                               input=patch.read_bytes().replace(b"\r\n", b"\n"), check=True)
            else:
                if old is not None or (source / name).exists():
                    raise ValueError("Unexpected installed file: " + name)
                entry = "sales-workbench/" + name if name in ASSETS else name
                target.write_bytes((ROOT / entry).read_bytes().replace(b"\r\n", b"\n"))
        for name, (_, new) in META["files"].items():
            if digest((stage / name).read_bytes()) != new:
                raise ValueError("Unexpected output: " + name)
        destination.mkdir(parents=True, exist_ok=False)
        for name in META["files"]:
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((stage / name).read_bytes())


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("python prepare.py <installed-program-copy> <new-output-directory>")
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
