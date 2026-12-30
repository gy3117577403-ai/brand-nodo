"""Real SQLite files, raw legacy rows, content-addressed storage and recovery."""
from contextlib import closing
import gzip
import json
from types import SimpleNamespace
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
import engineering_orders
import workspace_assets as assets
import workspace_backup as backup


class WorkspaceStorage(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.state = self.root / "state"
        self.pool = self.root / "backups"
        self.path = self.state / "workbench.sqlite3"
        wb.init(self.path)
        header, files = fixture()
        header["lines"] = header["lines"][:1]
        self.pdf = files["p"]
        with closing(wb.connect(self.path)) as db, db:
            wb.register(db, header, {"p": self.pdf})
            db.execute("INSERT INTO engineering_drawing_jobs VALUES(1,'job',1,'test','model','ready',NULL,NULL,'')")
            db.executemany("INSERT INTO engineering_drawing_files VALUES('test',?,?,?)",
                           [("project.pdf", "draw.pdf", b"%PDF-test"), ("step.step", "cabinet.STEP", b"STEP"),
                            ("spare.pdf", "copy.pdf", b"%PDF-test")])
            db.execute("INSERT INTO draft_drawings VALUES('draft','q','C','U','{}',?)", (self.pdf,))

    def activate(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            return assets.migrate(db)

    def test_drill_compaction_and_downgrade(self):
        backup.backup(self.pool, self.state, "legacy")
        before = backup.signature(self.path)
        stats = backup.maintain(self.pool, "legacy", self.state, vacuum=True)
        self.assertEqual(stats["workbench.sqlite3"]["rows"]["engineering_drawing_files"], 3)
        self.assertEqual(before, backup.signature(self.path))
        with closing(sqlite3.connect(self.path)) as db:
            refs = list(assets.references(db))
            self.assertEqual(5, len(refs))
            self.assertEqual({"models", "originals", "drawings"}, {assets.parse(s)[1] for s in refs})
            self.assertEqual(3, len(set(refs)))
            for ref in refs:
                self.assertTrue(assets.location(assets.home(self.path), ref).is_file())
        with closing(wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("SELECT content FROM files").fetchone()[0], self.pdf)
            self.assertEqual(db.execute("SELECT workspace_pdf(content) FROM files").fetchone()[0], 1)
            self.assertEqual({v["asset"]: v["size"] for v in engineering_orders.files(db, {"token": "test"})},
                             {"project.pdf": 9, "spare.pdf": 9, "step.step": 4})
            self.assertEqual(dict(db.execute("SELECT asset,content FROM engineering_drawing_files"))["step.step"], b"STEP")
            self.assertEqual(wb.documents(db, QUOTE)["lines"][0]["key"], KEYS[0])
        backup.backup(self.pool, self.state, "external")
        backup.maintain(self.pool, "external", self.state, inline=True)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertFalse(assets.enabled(db))
            self.assertEqual(db.execute("SELECT content FROM files").fetchone()[0], self.pdf)
        self.assertEqual(before, backup.signature(self.path))

    def test_ten_versions_are_independent(self):
        self.activate()
        trial = self.state / backup.LEDGERS[1]
        wb.init(trial)
        with closing(sqlite3.connect(trial)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            assets.migrate(db)
            db.execute("INSERT INTO draft_drawings VALUES('t','a','b','c','{}',?)",
                       (assets.save(db, "draft_drawings", self.pdf),))
        backup.backup(self.pool, self.state, "first")
        self.assertEqual(0, backup.backup(self.pool, self.state, "duplicate")["newBytes"])
        for i in range(11):
            with closing(wb.connect(self.path)) as db, db:
                db.execute("UPDATE engineering_drawing_files SET content=? WHERE asset='step.step'",
                           (assets.save(db, "engineering_drawing_files", str(i).encode(), "cab.step"),))
            backup.backup(self.pool, self.state, "version-" + str(i))
        self.assertEqual(len(backup.index(self.pool)), 10)
        self.assertEqual(backup.keys(backup.index(self.pool)),
                         {p.name for p in (self.pool / "blocks").glob("*/*")})
        with self.assertRaises(ValueError):
            backup.restore(self.pool, "version-0", self.root / "expired")
        for i in (1, 10):
            folder = self.root / str(i)
            backup.restore(self.pool, "version-" + str(i), folder)
            with closing(wb.connect(folder / self.path.name)) as db:
                self.assertEqual(db.execute("SELECT content FROM engineering_drawing_files WHERE asset='step.step'")
                                 .fetchone()[0], str(i).encode())
            with closing(wb.connect(folder / backup.LEDGERS[1])) as db:
                self.assertEqual(db.execute("SELECT content FROM draft_drawings").fetchone()[0], self.pdf)
                self.assertEqual(0, db.execute("SELECT COUNT(*) FROM files").fetchone()[0])
        with self.assertRaises(OSError):
            backup.restore(self.pool, "version-1", self.state)

    def test_corruption_blocks_restore_and_compaction(self):
        self.activate()
        backup.backup(self.pool, self.state, "checkpoint")
        point = backup.index(self.pool)[0]["files"][self.path.name]
        ref = point["objects"][0]
        path = backup.block(self.pool, assets.parse(ref)[2])
        path.write_bytes(b"!" * path.stat().st_size)
        with patch.object(backup, "compact") as compact:
            with self.assertRaises(OSError):
                backup.maintain(self.pool, "checkpoint", self.state, vacuum=True)
            compact.assert_not_called()
        self.assertTrue(assets.fetch(assets.home(self.path), ref))
        with self.assertRaises(OSError):
            backup.backup(self.pool, self.state, "next")
        self.assertEqual([p["version"] for p in backup.index(self.pool)], ["checkpoint"])

    def test_no_lost_updates_or_mixed_areas(self):
        backup.backup(self.pool, self.state, "v1")
        with closing(wb.connect(self.path)) as db, db:
            db.execute("UPDATE draft_drawings SET content=x'01'")
        with self.assertRaises(OSError):
            backup.maintain(self.pool, "v1", self.state, vacuum=True)
        with closing(sqlite3.connect(self.path)) as db:
            self.assertFalse(assets.enabled(db))
            self.assertEqual(db.execute("SELECT content FROM draft_drawings").fetchone()[0], b"\x01")
        self.activate()
        with closing(wb.connect(self.path)) as db, db:
            payload = gzip.compress(b"mesh")
            ref = assets.save(db, "engineering_plate_reviews", payload)
            self.assertEqual(assets.fetch(assets.home(self.path), ref), payload)
            self.assertEqual(db.execute("SELECT ? AS mesh", (ref.encode(),)).fetchone()[0], ref.encode())
            self.assertEqual(db.execute("SELECT ? AS mesh", (ref,)).fetchone()[0], payload)
            with self.assertRaises(OSError):
                db.execute("SELECT ? AS mesh", ("nodo-file:1:2:models:../../file",)).fetchone()
            assets.location(assets.home(self.path), ref).unlink()
            with self.assertRaises(OSError):
                db.execute("SELECT ? AS mesh", (ref,)).fetchone()

    def test_failed_asset_install_rolls_back_references(self):
        with patch.object(assets, "install", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.activate()
        with closing(sqlite3.connect(self.path)) as db:
            self.assertFalse(assets.enabled(db))
            self.assertEqual(db.execute("SELECT content FROM files").fetchone()[0], self.pdf)

    def test_release_watch_and_refresh(self):
        self.activate()
        journal = self.root / "journal.json"
        active = self.root / ("f" * 40)
        active.mkdir()
        (active / "REVISION").write_text(active.name)
        def set_version(name):
            journal.write_text(json.dumps(dict(revision=name, history=[dict(commit=name, version="V01")])))
        set_version(active.name)
        self.assertEqual(backup.capture_release(self.pool, self.state, journal, active)["version"], "V01")
        self.assertTrue(backup.capture_release(self.pool, self.state, journal, active)["skipped"])
        with closing(wb.connect(self.path)) as db, db:
            db.execute("DELETE FROM draft_drawings")
        backup.backup(self.pool, self.state, "V01", refresh=True)
        self.assertEqual(len(backup.index(self.pool)), 1)
        backup.restore(self.pool, "V01", self.root / "out")
        self.assertEqual(backup.signature(self.root / "out" / self.path.name), backup.signature(self.path))
        set_version("0" * 40)
        with self.assertRaises(OSError):
            backup.capture_release(self.pool, self.state, journal, active)

    def test_shared_pdf_rights_and_typed_upload(self):
        self.activate()
        caller = SimpleNamespace(principal=True, role="sales", owner="another-owner")
        with closing(wb.connect(self.path)) as db, db:
            fid = db.execute("SELECT id FROM files").fetchone()[0]
            for data, allowed in ((b"%PDF-original", True), (b"not a pdf", False), (b"%PDF-replacement", True)):
                ref = assets.save(db, "files", data)
                db.execute("UPDATE files SET content=?,meta=json_set(meta,'$.name','shared.pdf') WHERE id=?", (ref, fid))
                item = wb.Handler.selection_file(caller, db, fid)
                self.assertEqual(item is not None, allowed)
                if allowed:
                    self.assertEqual(item["content"], data)
            db.execute("UPDATE files SET meta=json_set(meta,'$.supersededBy','another')")
            self.assertIsNone(wb.Handler.selection_file(caller, db, fid))
            caller.role = "admin"
            self.assertEqual(wb.Handler.selection_file(caller, db, fid)["content"], data)
            caller.role = "engineering"
            self.assertIsNone(wb.Handler.selection_file(caller, db, fid))
