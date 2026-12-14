"""nodo · focused checks for the local developer launcher, without office data."""

from contextlib import closing
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-tools"))
import dev_server as dev
from dev_server import wb


class DeveloperWorkspace(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        env = patch.dict(os.environ, LOCALAPPDATA=str(self.root), NODO_PERSONNEL_DIR=str(self.root / "outside"))
        env.start()
        self.addCleanup(env.stop)
        self.folder = dev.state_dir()

    def test_first_run_then_edit_and_reopen(self):
        database, note, fresh = dev.initialize(self.folder)
        self.assertTrue(fresh)
        self.assertTrue(database.is_relative_to(self.root / "NODO-Dev"))
        self.assertTrue(wb.staff_directory.store_path(database).is_relative_to(self.folder))
        self.assertFalse((self.root / "outside").exists())
        roster = wb.staff_directory.snapshot(wb.staff_directory.store_path(database), database)
        self.assertEqual(len(roster["people"]), 48)
        credentials = note.read_text("utf-8-sig")
        logins = {line.split("\t")[1]: line.split("\t")[2] for line in credentials.splitlines() if "\tdev-" in line}
        self.assertEqual(set(logins), dev.dev_samples.DIRECT)
        self.assertEqual(len(set(logins.values())), 6)
        with closing(wb.connect(database)) as db, db:
            admin = wb.accounts.authenticate(db, "dev-admin", logins["dev-admin"])
            self.assertEqual(admin.role, "admin")
            for table, total in [("quotes", 7), ("customers", 12), ("quote_sales_orders", 4), ("message_posts", 10)]:
                self.assertEqual(db.execute("SELECT count(*) FROM "+table).fetchone()[0], total)
            self.assertFalse(db.execute("PRAGMA foreign_key_check").fetchall())
            db.execute("UPDATE office_accounts SET name='容砚' WHERE username='dev-sales'")
        self.assertEqual(dev.initialize(self.folder), (database, note, False))
        self.assertEqual(note.read_text("utf-8-sig"), credentials)
        with closing(wb.connect(database)) as db:
            self.assertEqual(wb.accounts.find(db, "dev-sales")["name"], "容砚")
            self.assertEqual(db.execute("SELECT count(*) FROM customers").fetchone()[0], 12)

    def test_refuse_an_unrecognized_database(self):
        self.folder.mkdir(parents=True)
        database = self.folder / "workspace.sqlite3"
        with closing(sqlite3.connect(database)) as db:
            db.execute("CREATE TABLE unrelated (id INTEGER)")
        original = database.read_bytes()
        with self.assertRaises(sqlite3.OperationalError):
            dev.initialize(self.folder)
        self.assertEqual(database.read_bytes(), original)
        self.assertFalse((self.folder / "accounts.txt").exists())

    def test_separate_folders_and_no_partial_seed(self):
        with patch.object(dev, "ROOT", self.root / "another checkout"):
            self.assertNotEqual(self.folder, dev.state_dir())
        with patch.object(dev.dev_samples, "seed", side_effect=OSError("interrupted")):
            with self.assertRaises(OSError):
                dev.initialize(self.folder)
        self.assertFalse(self.folder.exists())

    def test_loopback_port_conflict_stops_before_seed(self):
        with dev.LocalOffice(("127.0.0.1", 0), wb.Handler) as listener:
            with self.assertRaises(SystemExit):
                dev.serve(listener.server_port, False)
        self.assertFalse(self.folder.exists())


if __name__ == "__main__":
    unittest.main()
