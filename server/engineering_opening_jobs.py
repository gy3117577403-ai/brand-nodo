"""Run material-intersection jobs without changing the shared CAD worker."""

import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys


def job_folder(exchange, token):
    return exchange / "brand-nodo-openings" / token


def legacy_root(exchange, override=None):
    return override or (exchange.parent.parent if exchange else None)


def launch(folder, root, exchange, request):
    import engineering_jobs as jobs
    uv = shutil.which("uv")
    if not root or not uv or not (root / "scripts/draw/worker.py").is_file():
        raise ValueError("实体开孔计算资源尚未配置。")
    folder.mkdir(exist_ok=True, parents=True)
    marker = folder / "launched"
    status = folder / "status.json"
    try:
        with marker.open("x", encoding="utf-8"):
            pass
    except FileExistsError:
        if not jobs.queued(folder) and jobs.elapsed(folder) > 3700:
            fail(folder, status, "实体开孔计算超时。")
        return

    def run():
        command = [uv, "tool", "run", "--offline", "--no-config", "--managed-python",
                   "--python", "3.13", "--from", "cadgen==0.7.26", "python", "-I", "-B",
                   __file__, "worker", str(root), str(exchange), str(folder)]
        try:
            (folder / "request.json").write_text(request, encoding="utf-8")
            with (folder / "engine.log").open("wb") as log:
                result = subprocess.run(command, cwd=folder, stdout=log, stderr=subprocess.STDOUT, timeout=3660,
                                        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if result.returncode == 0:
                return
        except subprocess.TimeoutExpired:
            fail(folder, status, "实体开孔计算超时。")
            return
        except OSError:
            pass
        fail(folder, status, "实体开孔计算未能启动。")

    jobs.schedule(folder, "model", run)


def fail(folder, status, message):
    if status.is_file() and json.loads(status.read_text(encoding="utf-8")).get("state") in {"done", "failed"}:
        return
    temporary = folder / "worker-failed.json"
    temporary.write_text(json.dumps({"state": "failed", "error": message}, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, status)


def main(mode, root, *args):
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from engineering_draw_cad import install_adapters, publish, runtime_paths

    engine = runtime_paths(Path(root))
    if mode == "worker":
        import worker

        exchange, folder = map(Path, args)
        worker.EXCHANGE = exchange
        worker.publish = publish
        worker.run_job(folder, [sys.executable, "-I", "-B", __file__, "cad", root])
    else:
        from engineering_opening_cad import ADAPTERS, sheet_usage

        script, *arguments = args
        adapters = [ADAPTERS]
        if "--preview" in arguments:
            from engineering_native import preview_adapter
            adapters.append(preview_adapter(Path(arguments[0]).parent, engine, publish))
        install_adapters(engine / "src", *adapters)
        if Path(script).name == "sheet_usage.py":
            sheet_usage(*map(Path, arguments))
        else:
            sys.argv = list(args)
            runpy.run_path(script, run_name="__main__")


if __name__ == "__main__":
    main(*sys.argv[1:])
