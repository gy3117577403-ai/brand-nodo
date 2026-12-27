"""Build the eight program changes for the recorded price library installation."""
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PATCH = {"server/workbench.py", "server/price_library.py"}
MODULES = {"server/" + name + ".py" for name in
           ("catalog_corrections", "model_conflicts", "fitting_models", "fitting_import")}
ASSETS = {"arc-segmented-control/dist/knowledge." + ext for ext in ("css", "js")}


def prepare(source, destination):
    source = source.resolve(strict=True)
    destination = destination.resolve()
    if destination.exists() or destination.is_relative_to(source):
        raise ValueError("Choose an unused directory outside the installed copy")
    meta = json.loads((HERE / "manifest.json").read_bytes())
    if set(meta["files"]) != PATCH | ASSETS | MODULES:
        raise ValueError("Unexpected release file list")
    if (source / "REVISION").read_text(encoding="ascii").strip() != meta["base"]:
        raise ValueError("The installed copy is on a different revision")
    with tempfile.TemporaryDirectory() as temp:
        stage = Path(temp)
        for name, (before, _) in meta["files"].items():
            current = source / name
            data = current.read_bytes() if current.exists() else None
            if (sha256(data).hexdigest() if data is not None else None) != before:
                raise ValueError("Incompatible installation: " + name)
            target = stage / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name in PATCH:
                target.write_bytes(data)
                patch = HERE / (name.replace("/", "--") + ".patch")
                subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--no-index",
                                "--unidiff-zero", "--whitespace=error", "-"], cwd=stage,
                               input=patch.read_bytes().replace(b"\r\n", b"\n"), check=True)
            else:
                entry = "sales-workbench/" + name if name in ASSETS else name
                target.write_bytes((ROOT / entry).read_bytes().replace(b"\r\n", b"\n"))
        for name, (_, expected) in meta["files"].items():
            if sha256((stage / name).read_bytes()).hexdigest() != expected:
                raise ValueError("Unexpected output: " + name)
        destination.mkdir(parents=True, exist_ok=False)
        for name in meta["files"]:
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((stage / name).read_bytes())


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("python prepare.py <installed-program-copy> <new-output-directory>")
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
