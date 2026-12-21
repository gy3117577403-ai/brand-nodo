import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

from engineering_handoff_fixture import wb
import cad_runtime


class CadRuntimeTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.python = self.root / "CAD bundle" / "python.exe"
        self.python.parent.mkdir()
        self.enterContext(patch.dict(os.environ, NODO_CAD_PYTHON=str(self.python)))
        self.addCleanup(cad_runtime._probe.cache_clear)

    def test_pinned_runtime_never_resolves_through_uv(self):
        self.python.touch()
        with patch("shutil.which", return_value=None), patch("subprocess.run") as run:
            run.return_value.returncode = 0
            self.assertTrue(cad_runtime.available())
            self.assertEqual(cad_runtime.command(), [str(self.python)])
            self.assertEqual(cad_runtime.problem(), "")
            self.assertEqual(run.call_count, 1)
            self.assertEqual(run.call_args.args[0][:3], [str(self.python), "-I", "-B"])
            self.python.unlink()
            self.assertEqual(cad_runtime.problem(), cad_runtime.NO_PYTHON)

    def test_bad_runtime_does_not_queue_a_revision_even_with_a_heartbeat(self):
        self.python.touch()
        (self.root / "worker.json").write_text(json.dumps({"time": time.time()}), encoding="utf-8")
        self.assertEqual(wb.engineering_cabinet.worker_state(self.root), "online")
        with patch("subprocess.run", return_value=subprocess.CompletedProcess([], 11)):
            with self.assertRaises(wb.Problem) as error:
                wb.engineering_cabinet.queue_model(None, "test", {}, self.root, [], workspace=True)
            self.assertEqual(error.exception.status, 503)
            self.assertIn("cadgen 0.7.26", str(error.exception))
            self.assertFalse(cad_runtime.available())

    def test_incomplete_or_hung_runtime_has_its_own_diagnostic(self):
        self.python.touch()
        with patch("subprocess.run", return_value=subprocess.CompletedProcess([], 12)):
            self.assertEqual(cad_runtime.problem(), cad_runtime.INCOMPLETE)
        cad_runtime._probe.cache_clear()
        with patch("subprocess.run", side_effect=subprocess.TimeoutExpired("python", 45)):
            self.assertEqual(cad_runtime.problem(), cad_runtime.TIMEOUT)

    def test_unconfigured_deployments_keep_offline_worker(self):
        os.environ.pop("NODO_CAD_PYTHON")
        with patch("shutil.which", return_value="uv"):
            self.assertEqual(cad_runtime.command()[:4], ["uv", "tool", "run", "--offline"])
            self.assertIn("cadgen==0.7.26", cad_runtime.command())

    def test_failed_cabinet_without_holes_retains_safe_specific_reason(self):
        cabinet = wb.engineering_cabinet
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE engineering_project_previews(task_id,revision,token,state,message,mesh)")
        for revision, (status, expected) in enumerate((
            ({"state": "failed", "error": "实体开孔计算未能启动。"}, cad_runtime.MISSING),
            ({"state": "failed", "failure": "cancelled"}, cabinet.jobs.CANCELLED),
            ({"state": "done", "issues": ["private"]}, "装配校验未通过"),
            ({"state": "failed", "error": "private"}, "整柜模型计算失败"),
        ), 1):
            token = str(revision)
            folder = cabinet.opening_jobs.job_folder(self.root, token)
            folder.mkdir(parents=True)
            (folder / "status.json").write_text(json.dumps(status), encoding="utf-8")
            (folder / "engine.log").write_text("private: cadgen was not found in the cache", encoding="utf-8")
            db.execute("INSERT INTO engineering_project_previews VALUES ('test',?,?,'queued','',NULL)",
                       (revision, token))
            preview = dict(task_id="test", token=token, revision=revision, state="queued",
                           payload=json.dumps({"parameters": {"openingGeometry": "material-intersection", "holes": []}}))
            cabinet.synchronize(db, preview, self.root, "offline", workspace=True)
            state, message, mesh = db.execute(
                "SELECT state,message,mesh FROM engineering_project_previews WHERE revision=?", (revision,)
            ).fetchone()
            self.assertEqual((state, mesh), ("failed", None))
            self.assertIn(expected, message)
            self.assertNotIn("private", message)
