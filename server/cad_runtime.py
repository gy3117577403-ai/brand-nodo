"""One CAD interpreter for model generation, drawings and geometry imports."""

from functools import lru_cache
import os
from pathlib import Path
import shutil
import subprocess
import sys


VERSION = "0.7.26"
NO_PYTHON = "找不到独立 CAD 运行环境，请恢复运行包并重启服务。"
BAD_PYTHON = "CAD 需要 Python 3.13，请核对独立运行包。"
MISSING = f"CAD 依赖 cadgen {VERSION} 缺失或版本不符，请恢复 CAD 运行包。"
INCOMPLETE = "CAD 运行包依赖不完整或核心模块无法加载，请修复运行环境。"
TIMEOUT = "CAD 运行环境自检超时，请检查计算服务。"
STARTUP = "CAD 建模引擎未能启动，请检查运行环境和计算服务。"


def command():
    # The interpreter is a deployment setting, never an input from a drawing or job.
    python = os.environ.get("NODO_CAD_PYTHON")
    if python:
        return [python]
    return [shutil.which("uv") or "uv", "tool", "run", "--offline", "--no-config", "--managed-python",
            "--python", "3.13", "--from", f"cadgen=={VERSION}", "python"]


def _verify():
    from importlib import metadata

    if sys.version_info[:2] != (3, 13):
        return 10
    try:
        if metadata.version("cadgen") != VERSION:
            return 11
    except metadata.PackageNotFoundError:
        return 11
    # The portable bundle ships its lock file alongside the Python directory.
    lock = Path(sys.executable).parent.parent / "requirements-lock.txt"
    if lock.is_file():
        for line in lock.read_text(encoding="utf-8-sig").splitlines():
            if line.strip() and not line.startswith("#"):
                name, version = line.strip().split("==")
                if metadata.version(name) != version:
                    return 12
    # Exercise the actual native modules in the CAD process, never in the web server.
    from cadgen import build123d
    import ezdxf
    from OCP.gp import gp_Pnt

    if not (build123d and ezdxf and gp_Pnt().X() == 0):
        return 12
    return 0


@lru_cache(maxsize=2)
def _probe(python, modified):
    try:
        result = subprocess.run(
            [python, "-I", "-B", "-X", "utf8", str(Path(__file__).resolve())],
            env={**os.environ, "CADGEN_DAEMON": "0", "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1"},
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, timeout=45,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except subprocess.TimeoutExpired:
        return TIMEOUT
    except OSError:
        return NO_PYTHON
    return {0: "", 10: BAD_PYTHON, 11: MISSING}.get(result.returncode, INCOMPLETE)


def problem():
    """Probe a pinned installation once at startup and again after replacement."""
    configured = os.environ.get("NODO_CAD_PYTHON")
    if not configured:
        return ""
    path = Path(configured)
    if not path.is_absolute():
        return NO_PYTHON
    try:
        if not path.is_file():
            return NO_PYTHON
        return _probe(configured, path.stat().st_mtime_ns)
    except OSError:
        return NO_PYTHON


def available():
    return not problem() if os.environ.get("NODO_CAD_PYTHON") else bool(shutil.which("uv"))


def failure(status, folder):
    """Classify known runtime failures without returning paths, logs or untrusted text."""
    error = status.get("error", "")
    if error in (NO_PYTHON, BAD_PYTHON, MISSING, INCOMPLETE, TIMEOUT, STARTUP, "实体开孔计算超时。"):
        return error
    if isinstance(error, str) and "No module named" in error:
        return MISSING if "'cadgen'" in error else INCOMPLETE
    if status.get("failure") == "startup" or error == "实体开孔计算未能启动。":
        try:
            with (folder / "engine.log").open("rb") as log:
                if b"cadgen was not found in the cache" in log.read(4096):
                    return MISSING
        except OSError:
            pass
        return problem() or STARTUP
    return ""


if __name__ == "__main__":
    sys.exit(_verify())
