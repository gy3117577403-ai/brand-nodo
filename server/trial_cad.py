"""Run the installed model worker against the trial queue only, under the web service."""
import atexit
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import threading

_LOCK = threading.Lock()


def _stop(child):
    if child.poll() is None:
        child.terminate()
        try:
            child.wait(5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


def ensure(service):
    if not service.cad_exchange or not service.cad_drawing_root:
        return
    with _LOCK:
        process = getattr(service, "trial_worker", None)
        if process and process.poll() is None:
            return
        worker = Path(service.cad_drawing_root) / "scripts/draw/worker.py"
        queue = service.cad_exchange
        if (not worker.is_file() or queue != service.db_path.parent / "exchange"
                or queue.parent.name != "flow-trial" or queue.resolve() != queue or not queue.is_dir()):
            raise OSError("测试出图环境不可用。")
        interpreter = os.environ.get("NODO_CAD_PYTHON") or sys.executable
        service.trial_worker = subprocess.Popen(
            [interpreter, "-I", "-B", "-X", "utf8", str(Path(__file__).resolve()), str(worker), str(queue)],
            cwd=queue, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        atexit.register(_stop, service.trial_worker)


def serve(worker_path, queue):
    if (queue != Path.cwd() or queue.resolve() != queue or queue.name != "exchange"
            or queue.parent.name != "flow-trial" or not (queue.parent / "trial.sqlite3").is_file()):
        raise ValueError("测试出图目录无效。")
    spec = importlib.util.spec_from_file_location("trial_worker", worker_path)
    worker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(worker)
    # The Windows worker places its process lock in ROOT, the Linux worker in EXCHANGE.
    # Both keep ENGINE and the installed catalogue resources relative to the original script.
    worker.ROOT, worker.EXCHANGE = queue.parent, queue
    if os.environ.get("NODO_CAD_PYTHON"):
        worker.PORTABLE = True
    worker.serve()


if __name__ == "__main__":
    serve(Path(sys.argv[1]), Path(sys.argv[2]))
