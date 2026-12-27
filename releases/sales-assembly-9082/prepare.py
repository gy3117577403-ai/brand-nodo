"""Reproduce the assembly handoff overlay without changing the installed program."""
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PATCH = {"server/price_library.py", "server/workbench.py", "arc-segmented-control/dist/project-scope.js"}
MODULES = {"server/" + name + ".py" for name in (
    "ae_fixings", "ae_sales", "engineering_assembly", "engineering_cabinet", "engineering_changes",
    "engineering_handoff", "engineering_projects", "material_directory", "sales_assembly",
)}


def prepare(source, destination):
    source = source.resolve(strict=True)
    destination = destination.resolve()
    if destination.exists() or destination.is_relative_to(source):
        raise ValueError("Choose an unused directory outside the installed copy")
    meta = json.loads((HERE / "manifest.json").read_bytes())
    if set(meta["files"]) != MODULES | PATCH:
        raise ValueError("Unexpected program list")
    if (source / "REVISION").read_text(encoding="ascii").strip() != meta["base"]:
        raise ValueError("The installation has moved. Recheck both workbenches first.")
    with TemporaryDirectory() as temp:
        stage = Path(temp)
        for name, (before, _) in meta["files"].items():
            original = (source / name).resolve(strict=True)
            if not original.is_relative_to(source) or sha256(original.read_bytes()).hexdigest() != before:
                raise ValueError("Incompatible input: " + name)
            target = stage / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name in PATCH:
                target.write_bytes(original.read_bytes())
                patch = HERE / (name.replace("/", "--") + ".patch")
                body = patch.read_bytes().replace(b"\r\n", b"\n")
                if b"GIT binary patch\n" in body:
                    body = body.rstrip(b"\n") + b"\n\n"
                subprocess.run(["git", "-c", "core.autocrlf=false", "apply", "--no-index",
                                "--binary", "--unidiff-zero", "--whitespace=error", "-"], cwd=stage,
                               input=body, check=True)
            else:
                target.write_bytes((ROOT / name).read_bytes().replace(b"\r\n", b"\n"))
        for name, (_, after) in meta["files"].items():
            if sha256((stage / name).read_bytes()).hexdigest() != after:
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
