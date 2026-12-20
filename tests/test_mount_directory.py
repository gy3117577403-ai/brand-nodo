"""Assembly directory labels must be independent of price records and review validity."""
import unittest

import test_ae_outfit as kit
import mount_directory as directory
import mount_reviews as reviews
from workspace_common import Problem

COMPANY = kit.lib.COMPANY
LEFT = "AE-101:left"
RIGHT = "AE-101:right"


class DirectoryTests(unittest.TestCase):
    def setUp(self):
        source = kit.OutfitTests()
        self.addCleanup(source.doCleanups)
        source.setUp()
        self.db = source.source.db
        self.db.executescript(reviews.SCHEMA)

    def current(self):
        return directory.directory(self.db, COMPANY)

    def edit(self, task, key="", kind="groups", **fields):
        body = dict(id=key, kind=kind, task=task, revision=self.current()["revision"])
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return directory.update(self.db, COMPANY, {**body, **fields}, "test", "2026-01-01")

    def test_read_only_and_evidence(self):
        changes = self.db.total_changes
        data = self.current()
        self.assertEqual(data["links"]["groups"]["weld"], "roof")
        self.assertEqual(data["links"]["places"]["weld@" + LEFT], "top")
        stamp = reviews.index(self.db, COMPANY)["weld"][LEFT]["stamp"]
        row = dict(id="weld", scope=LEFT, stamp=stamp, dims=dict(width=600, height=800, depth=250))
        facts = directory.features(self.db, COMPANY, dict(cases=[row]))
        self.assertTrue(facts["weld@" + LEFT]["holes"])
        with self.assertRaises(Problem):
            directory.features(self.db, COMPANY, dict(cases=[dict(row, stamp="old")]))
        self.assertEqual(changes, self.db.total_changes)
        self.assertIsNone(self.db.execute("SELECT 1 FROM sqlite_master WHERE name='mount_review_directory'").fetchone())

    def test_management_preserves_prices_review_stamps_and_assignments(self):
        prices = self.db.execute("SELECT * FROM price_catalog ORDER BY id").fetchall()
        before = reviews.index(self.db, COMPANY)
        original = reviews.catalog.assignments(self.db, COMPANY)
        added = self.edit("add", name="上部总成")
        key = next(r["id"] for r in added["groups"] if r["name"] == "上部总成")
        self.edit("up", key)
        self.edit("down", key)
        self.edit("edit", key, name="防护件")
        assigned = self.edit("assign", key, keys=["weld", "base"])
        self.assertEqual(assigned["links"]["groups"]["weld"], key)
        with self.assertRaises(Problem):
            self.edit("delete", key)
        self.edit("toggle", key)
        self.assertEqual(self.current()["links"]["groups"]["base"], key)
        with self.assertRaises(Problem):
            self.edit("assign", key, keys=["weld"])
        self.edit("toggle", key)
        self.edit("merge", key, to="roof")
        self.assertEqual(self.current()["links"]["groups"]["base"], "roof")
        self.edit("reset", "roof", keys=["base"])
        self.assertEqual(self.current()["links"]["groups"]["base"], "base")
        self.assertEqual(prices, self.db.execute("SELECT * FROM price_catalog ORDER BY id").fetchall())
        self.assertEqual(before, reviews.index(self.db, COMPANY))
        self.assertEqual(original, reviews.catalog.assignments(self.db, COMPANY))

    def test_position_is_scoped_to_cabinet_and_hand(self):
        added = self.edit("add", kind="places", name="前上方", targets=["AE-101"], color="rose")
        key = next(r["id"] for r in added["places"] if r["name"] == "前上方")
        updated = self.edit("assign", key, "places", keys=["weld@" + RIGHT])
        self.assertEqual(updated["links"]["places"]["weld@" + LEFT], "top")
        self.assertEqual(updated["links"]["places"]["weld@" + RIGHT], key)
        with self.assertRaises(Problem):
            self.edit("edit", key, "places", name="前上方", targets=["AE-202"], color="sky")
        self.assertEqual(updated, self.current())
        self.edit("merge", key, "places", to="back")
        self.assertEqual(self.current()["links"]["places"]["weld@" + RIGHT], "back")
        self.assertEqual(self.current()["links"]["places"]["weld@" + LEFT], "top")

    def test_panel_links_and_previous_assignments(self):
        from json import dumps
        old = directory.defaults()
        del old["placeVersion"]
        old["places"] = [dict(id=k, name=n, color=c, targets=[], active=True)
                         for k, n, c in directory.LEGACY_PLACES]
        old["overrides"]["places"] = {"weld@" + RIGHT: "frame", "weld@" + LEFT: "seam"}
        with self.db:
            self.db.execute(directory.SCHEMA)
            self.db.execute("INSERT INTO mount_review_directory VALUES(?,?,?,?)",
                            (COMPANY, dumps(old), "test", "2026-01-01"))
        before = reviews.index(self.db, COMPANY)
        changes = self.db.total_changes
        data = self.current()
        self.assertEqual(self.db.total_changes, changes)
        self.assertFalse({"柜顶", "柜底", "柜内", "侧板", "门板内侧", "顶板外侧"} &
                         {r["name"] for r in data["places"]})
        self.assertEqual(data["links"]["boards"]["weld@" + RIGHT], ["right"])
        self.assertEqual(data["links"]["boards"]["weld@" + LEFT], ["top", "bottom"])
        self.assertEqual(directory.supports("frame", "AE-202"), ["left", "right"])
        with self.assertRaises(Problem):
            self.edit("delete", "bottom", "places")
        data = self.edit("reset", "top", "places", keys=["weld@" + LEFT])
        self.assertEqual(data["links"]["boards"]["weld@" + LEFT], ["top"])
        self.assertEqual(data["links"]["boards"]["weld@" + RIGHT], ["right"])
        self.assertEqual(reviews.index(self.db, COMPANY), before)

    def test_stale_invalid_and_empty_group(self):
        initial = self.current()
        added = self.edit("add", name="预留")
        key = next(r["id"] for r in added["groups"] if r["name"] == "预留")
        for fun in (lambda: self.edit("edit", key, revision=initial["revision"], name="失效"),
                    lambda: self.edit("add", name="预留"), lambda: self.edit("assign", key, keys=["weld","unknown"]),
                    lambda: self.edit("delete", "other"), lambda: self.edit("merge", "unset", "places", to="top"),
                    lambda: self.edit("add", kind="places", name="上方", color="invalid", targets=[])):
            with self.assertRaises(Problem):
                fun()
            self.assertEqual(added, self.current())
        self.edit("delete", key)
        self.assertEqual(initial["groups"], self.current()["groups"])

    def test_user_defined_mount_surface(self):
        rule = {"datum": {"surface": "top"}, "rules": {"AE-101": {"side": "inside"}}}
        self.assertEqual(directory.rule_place(rule, LEFT), "top")
        rule["datum"]["surface"] = "mount"
        self.assertEqual(directory.rule_place(rule, RIGHT), "mount")
