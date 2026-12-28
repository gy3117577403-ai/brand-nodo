"""Only verified CAD measurements are transferable between quotes and server instances."""
from collections import OrderedDict
from contextlib import closing
from pathlib import Path
from shutil import copytree
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch

from test_sales_labor_cad import archived
from test_sales_material_flat import specimen
import sales_labor_cad as solids
import sales_material as material
import sales_measure_cache as cache


class MeasurementTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.database = self.root / "office.sqlite3"
        self.src = self.root / ".nodo-draw/engineering/ae-cabinet/src"
        self.src.mkdir(parents=True)
        for name in ("flats", "geometry", "modular", "reference_models"):
            (self.src / (name + ".py")).touch()
        self.restart()

    def test_linked_engine_tracks_top_panel_at_the_resolved_location(self):
        engine = self.src.parent
        real = self.root / "runtime/ae-cabinet"
        panel = real.parent / "top-panel/core.py"
        panel.parent.mkdir(parents=True)
        real.mkdir()
        panel.write_text("first")
        resolve = Path.resolve
        with patch.object(Path, "resolve", lambda p: real if p == engine else resolve(p)):
            before = cache._stamp(self.root, "solid")
            panel.write_text("second")
            self.assertNotEqual(before, cache._stamp(self.root, "solid"))

    def restart(self):
        self.dev = material.Developments()
        self.addCleanup(self.dev.pool.shutdown)

    def flat(self, **params):
        with cache.track(str(self.database)) as stats:
            result = self.dev.get(specimen(**params), self.root)
        return result, stats

    def wait(self):
        return next(reversed(self.dev.jobs.values())).result(timeout=5)

    def test_ten_products_keep_one_worker_one_clock_and_save_without_poll(self):
        started, release = Event(), Event()
        self.addCleanup(release.set)

        def develop(spec, _):
            started.set()
            self.assertTrue(release.wait(5))
            return [dict(length=spec["height"])]

        with patch.object(material.flat, "measure", side_effect=develop) as run:
            self.assertIsNone(self.flat()[0])
            self.assertTrue(started.wait(5))
            _, first = self.flat()
            self.assertEqual(first["state"], "running")
            for height in range(1801, 1810):
                result, info = self.flat(height=height)
                self.assertIsNone(result)
                self.assertEqual(info["state"], "queued")
            _, same = self.flat(material="SUS316", quantity=8, finish="flat", doorLock="MS813")
            self.assertEqual(first["ticket"], same["ticket"])
            clocks = cache.progress([first["ticket"], info["ticket"], "unknown"])
            self.assertEqual({r["state"] for r in clocks.values()}, {"queued", "running"})
            self.assertGreaterEqual(same["elapsed"], first["elapsed"])
            self.assertEqual(len(self.dev.jobs), 10)
            self.assertEqual(run.call_count, 1)
            release.set()
            for job in self.dev.jobs.values():
                job.result(timeout=5)
            self.assertFalse(cache.progress(clocks))
            self.restart()
            for height in range(1800, 1810):
                result, info = self.flat(height=height, material="SUS316", quantity=2)
                self.assertEqual(result, [{"length": height}])
                self.assertTrue(info["cached"] and info["persisted"])
                self.assertEqual(info["state"], "ready")
            self.assertEqual(run.call_count, 10)
            self.assertFalse(self.database.exists())

    def test_overflow_keeps_its_wait_time_and_is_admitted_after_a_slot_frees(self):
        release = Event()
        self.addCleanup(release.set)

        def develop(spec, _):
            self.assertTrue(release.wait(5))
            return [dict(length=spec["height"])]

        with patch.object(cache, "_MAX_PENDING", 1), patch.object(material.flat, "measure", side_effect=develop):
            self.flat()
            self.flat(height=1802)
            active, waiting = self.dev.jobs.values()
            self.assertIsNone(waiting.future)
            with patch.object(cache, "monotonic", return_value=waiting.queued + 7):
                _, status = self.flat(height=1802)
                self.assertEqual((status["state"], status["elapsed"]), ("queued", 7))
            release.set()
            active.result(timeout=5)
            self.flat(height=1802)
            self.assertEqual(waiting.result(timeout=5), [{"length": 1802}])

    def test_identical_republished_models_keep_their_measurements(self):
        with patch.object(material.flat, "measure", return_value=[{"length": 123}]) as run:
            self.flat()
            self.wait()
            stamp = cache.engine_stamp(self.root)
            self.restart()
            destination = self.root / "next-release"
            copytree(self.src, destination / self.src.relative_to(self.root))
            self.root = destination
            self.assertEqual(cache.engine_stamp(self.root), stamp)
            result, status = self.flat()
            self.assertEqual(result, [{"length": 123}])
            self.assertTrue(status["cached"])
            run.assert_called_once()

    def test_gauge_engine_and_corruption_invalidate_only_matching_blanks(self):
        with patch.object(material.flat, "measure", return_value=[{"length": 123}]) as run:
            self.flat()
            self.wait()
            self.flat(thickness=1.8)
            self.wait()
            self.assertEqual(run.call_count, 2)
            with closing(sqlite3.connect(str(self.database) + ".sales-measures")) as db, db:
                db.execute("UPDATE measures SET payload='[{}]'")
            self.restart()
            self.flat()
            self.wait()
            self.assertEqual(run.call_count, 3)
            stamp = cache.engine_stamp(self.root)
            (self.src / "flats.py").write_text("# v2")
            self.assertNotEqual(cache.engine_stamp(self.root), stamp)
            self.flat()
            self.wait()
            self.assertEqual(run.call_count, 4)

    def test_changed_engine_during_measurement_never_saves_an_obsolete_result(self):
        started, release = Event(), Event()
        self.addCleanup(release.set)

        def compute(*args):
            started.set()
            self.assertTrue(release.wait(5))
            return [dict(length=123)]

        with patch.object(material.flat, "measure", side_effect=compute):
            self.flat()
            self.assertTrue(started.wait(5))
            (self.src / "geometry.py").write_text("# updated")
            release.set()
            with self.assertRaisesRegex(ValueError, "模型已更新"):
                self.wait()
            self.assertFalse(Path(str(self.database) + ".sales-measures").exists())
            self.flat()
            self.wait()
            self.assertTrue(self.flat()[1]["persisted"])

    def test_solid_rebinds_material_and_preserves_valid_drilling_dependency(self):
        params = archived()[0]["parameters"]
        params["materials"]["body"]["grade"] = "SUS304"
        with patch.object(solids, "_jobs", OrderedDict()) as jobs, \
                patch.object(solids, "_prepare", return_value=params), \
                patch.object(solids, "_run", return_value=[dict(key="wrap", volume=1234)]) as run:
            with cache.track(self.database):
                solids.get({}, None, self.root)
            next(iter(jobs.values())).result(timeout=5)
            jobs.clear()
            params["materials"]["body"]["grade"] = "SUS316"
            with cache.track(self.database) as info:
                result = solids.get({}, None, self.root)
            self.assertEqual(result[0]["board"]["grade"], "SUS316")
            self.assertTrue(info["cached"])
            self.assertEqual(run.call_count, 1)
            params["holes"] = [dict(id="H1", face="top")]
            with cache.track(self.database):
                solids.get({}, None, self.root)
            next(iter(jobs.values())).result(timeout=5)
            self.assertEqual(run.call_count, 2)
