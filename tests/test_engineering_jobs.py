"""Timing, queue ownership and revision guards. No CAD installation required."""
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

import cabinet_reuse
import engineering_jobs as jobs
import engineering_native as native
from workspace_common import Problem


class Scheduling(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.path = self.root / "brand-nodo-drawings" / ("a" * 32)
        self.path.mkdir(parents=True)
        self.db = sqlite3.connect(self.root / "queue.db")
        self.db.row_factory = sqlite3.Row
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE engineering_drawing_jobs(task_id,revision,token,state,message)")
        self.db.execute("INSERT INTO engineering_drawing_jobs VALUES ('one',1,?,'queued','')", (self.path.name,))
        self.db.commit()

    def wait(self, condition):
        until = time.monotonic() + 6
        while time.monotonic() < until:
            if condition():
                return
            time.sleep(.025)
        self.fail("background operation did not finish")

    def test_cancel_pending_only(self):
        invoked = threading.Event()
        # Hold the drawing queue without consuming actual CAD resources.
        gate = threading.BoundedSemaphore(1)
        with patch.dict(jobs._slots, drawing=gate):
            with gate:
                jobs.schedule(self.path, "drawing", invoked.set)
                self.assertTrue(jobs.queued(self.path))
                jobs.cancel(self.path)
                with self.assertRaises(Problem):
                    jobs.cancel(self.path)
            self.assertFalse(invoked.wait(.12))
        self.assertEqual(jobs.read(self.path / "status.json")["failure"], "cancelled")

    def test_memory_pressure_does_not_launch_second_kernel(self):
        called = threading.Event()
        with patch.object(jobs, "available_memory", return_value=1024), patch.object(jobs, "_busy", {"active"}):
            jobs.schedule(self.path, "drawing", called.set)
            self.wait(lambda: self.path in jobs._throttled)
            self.assertIn("内存", jobs.progress(self.path, "drawing")[0])
            self.assertFalse(called.is_set())
            jobs.cancel(self.path)
        self.wait(lambda: self.path not in jobs._throttled)
        self.assertFalse(called.is_set())

    def test_drawing_ends_after_archive_not_at_worker_exit(self):
        work = self.path / "output"
        work.mkdir()
        jobs.save(work / "progress.json", dict(progress=100, stage="完成"))
        self.assertLess(jobs.progress(self.path, "drawing", {"state": "running"})[1], 100)
        jobs.save(self.path / "progress.json", dict(progress=95, stage="核对清单"))
        self.assertEqual(jobs.progress(self.path, "drawing", {"state": "running"}), ("核对清单", 95))
        self.assertEqual(jobs.progress(self.path, "drawing", {"state": "done"})[1], 98)

    def test_finish_retries_writer_and_checks_ownership(self):
        calls = []

        def finish(conn):
            calls.append(True)
            if len(calls) == 1:
                raise sqlite3.OperationalError("database is locked")
            with conn:
                conn.execute("UPDATE engineering_drawing_jobs SET state='ready' WHERE token=?", (self.path.name,))

        jobs.save(self.path / "status.json", {"state": "done"})
        jobs.observe(self.db, self.path, "drawing", "one", 1, "engineering_drawing_jobs",
                     self.root, {"configuration": {"kind": "single"}}, finish)
        self.wait(lambda: not jobs.archiving(self.path))
        self.assertEqual(len(calls), 2)
        with patch("engineering_projects.directory", return_value={"sales": [], "local": []}) as directory:
            self.assertEqual(jobs.list_jobs(self.db, "company", "other", self.root), [])
            with self.assertRaises(Problem):
                jobs.list_jobs(self.db, "company", "other", self.root, jobs.public_id(self.path.name))
            directory.return_value["sales"].append(dict(id="one", source="sales", name="AE"))
            task, = jobs.list_jobs(self.db, "company", "tech", self.root)
            self.assertEqual((task["state"], task["percent"], task["activity"]), ("ready", 100, "工程出图"))
            self.assertNotIn(self.path.name, json.dumps(task))
            self.db.execute("UPDATE engineering_drawing_jobs SET token='replacement'")
            self.assertEqual(jobs.list_jobs(self.db, "company", "tech", self.root), [])

    def test_model_claim_excludes_only_a_writer_for_the_same_token(self):
        with jobs.claim_model(self.path) as first:
            self.assertTrue(first)
            with jobs.claim_model(self.path) as duplicate:
                self.assertFalse(duplicate)
            with jobs.claim_model(self.path.parent / "other") as other:
                self.assertTrue(other)
        with jobs.claim_model(self.path) as next_attempt:
            self.assertTrue(next_attempt)

    def test_only_revision_metadata_can_change_at_promotion(self):
        compare = cabinet_reuse.comparable
        draft = {"source": "draft", "draftVersion": 2, "doorHinge": "left",
                 "parameters": {"revision": "V01", "stock": "steel", "holes": [{"u": 10}]}}
        params = {**draft["parameters"], "revision": "V02"}
        target = {"source_version": 2, "doorHinge": "left", "parameters": params}
        self.assertEqual(compare(draft), compare(target))
        self.assertNotEqual(compare(draft), compare({**target, "doorHinge": "right"}))
        for change in ({"stock": "stainless"}, {"holes": [{"u": 11}]}, {"lock": "MS821"}):
            self.assertNotEqual(compare(draft), compare({**target, "parameters": {**params, **change}}))

    def test_revision_guard(self):
        request = {"parameters": {"width": 600, "holes": [], "revision": "V01",
                                 "structureMachining": {"mount": 500}}, "doorHinge": "left"}
        self.assertIsNone(native.checked_base(self.path, request))
        rev = self.path.parent / "next"
        rev.mkdir()
        request.update(previousToken=self.path.name)
        request["parameters"].update(revision="V02", holes=[{"id": "H1", "face": "mount"}])
        self.assertEqual(native.checked_base(rev, request), self.path / "output")
        self.assertIsNone(native.checked_base(rev, {**request, "doorHinge": "right"}))
        self.assertIsNone(native.checked_base(rev, {**request, "previousToken": "../other"}))
        request["parameters"]["structureMachining"]["mount"] = 480
        self.assertIsNone(native.checked_base(rev, request))


if __name__ == "__main__":
    unittest.main()
