"""The library owns versions, never quote state or historical material prices."""
import sqlite3
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import standard_library as library
from workspace_common import Problem


class StandardLibraryTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript(library.SCHEMA)
        items = {key: dict(id=key, name=key, code=code, unit="件", priced=True, measure="piece")
                 for key, code in (("big", "30104000002"), ("small", "30102000002"), ("rod", "30199000155"))}
        catalog = patch.object(library, "_catalog", return_value=([], "BOX", items))
        catalog.start()
        self.addCleanup(catalog.stop)
        qty = dict(type="fixed", value=1)
        self.lock = dict(name="门锁", id="lock", mode="standard", enabled=True, replaceable=True,
                         parent="", itemId="big", rules=[], qty=qty)
        self.body = dict(target="BOX", nodes=[self.lock], spec=dict(height=1800), revision=0, publish=False)

    def save(self, **changes):
        return library.save(self.db, "N", dict(self.body, **changes), "tester", "2026-01-01")

    def test_draft_published_history_and_tenant_isolation(self):
        draft = self.save()
        self.assertEqual((1, 0), (draft["revision"], draft["published"]))
        with self.assertRaises(Problem):
            self.save(publish=True)
        self.lock["name"] = "柜门锁"
        self.assertEqual(2, self.save(publish=True, revision=1)["published"])
        historical = library.read(self.db, "N", {"revision": ["1"]}, False)
        self.assertEqual("门锁", historical["nodes"][0]["name"])
        self.assertEqual(2, historical["revision"])
        self.assertEqual([], library.read(self.db, "Other", {}, False)["history"])
        restored = self.save(revision=2, nodes=historical["nodes"])
        self.assertEqual((3, 2), (restored["revision"], restored["published"]))

    def test_incomplete_draft_allowed_but_publish_rechecks(self):
        self.lock["itemId"] = "archived"
        self.save()
        with self.assertRaises(Problem):
            self.save(revision=1, publish=True)
        with self.assertRaises(Problem):
            self.save(revision=1, publish=True, nodes=[])
        self.lock["parent"] = self.lock["id"]
        with self.assertRaises(Problem):
            self.save(revision=1)
        self.assertEqual(1, self.db.execute("SELECT COUNT(*) FROM cabinet_configurations").fetchone()[0])

    def test_published_model_then_series_then_default_ignoring_drafts(self):
        import json
        def put(target, revision, live):
            self.db.execute("INSERT INTO cabinet_configurations VALUES(?,?,?,?,?,?,?)",
                            ("N", target, revision, "admin", "2026-12-28", live, json.dumps([self.lock])))
        def version(company="N"):
            return library.version(self.db, company, "AE-101")
        self.assertEqual(version(), ("AE-101", 0))
        put("AE", 1, 1)
        put("AE", 2, 0)
        with patch.object(library, "_catalog", return_value=([], "AE-101", {})):
            self.assertEqual(library.read(self.db, "N", {}, False)["nodes"], [self.lock])
        put("AE-101", 1, 0)
        self.assertEqual(version(), ("AE", 1))
        put("AE-101", 2, 1)
        put("AE", 3, 1)
        self.assertEqual(version(), ("AE-101", 2))
        self.assertEqual(version("other"), ("AE-101", 0))

    def test_rod_follows_selected_lock_not_a_second_height_threshold(self):
        def branch(key, op, limit):
            return dict(groups=[[dict(field="height", op=op, value=limit)]], itemId=key, qty=self.lock["qty"])
        self.lock.update(itemId="", mode="conditional", rules=[branch("big", ">", 1900), branch("small", "<=", 1900)])
        trigger = dict(field="parentCode", op="=", value="30104000002")
        self.body["nodes"].append(dict(self.lock, id="rod", parent="lock", name="锁杆", rules=[
            dict(groups=[[trigger]], itemId="rod", qty=self.lock["qty"])]))
        for height, expected in [(1800, ["small"]), (1950, ["big", "rod"])]:
            self.body["spec"]["height"] = height
            result = library.preview(self.db, "N", self.body)
            self.assertFalse(result["errors"])
            self.assertEqual(expected, [r["itemId"] for r in result["rows"]])
        trigger["value"] = "deleted"
        with self.assertRaises(Problem):
            self.save(publish=True)
