"""Independent technical review records. Synthetic catalog and empty project store."""
import json
import unittest

import test_ae_outfit as kit
import mount_reviews as reviews
from workspace_common import Problem

COMPANY = kit.lib.COMPANY
LEFT, RIGHT = "AE-101:left", "AE-101:right"


class ReviewTests(unittest.TestCase):
    def setUp(self):
        source = kit.OutfitTests()
        self.addCleanup(source.doCleanups)
        source.setUp()
        self.db = source.source.db
        self.db.executescript(reviews.SCHEMA)
        self.data = self.request("weld", LEFT)

    def request(self, key, scope):
        index = reviews.index(self.db, COMPANY)[key][scope]
        return dict(id=key, scope=scope, stamp=index["stamp"], revision=index["revision"],
                    dims=dict(width=600, height=800, depth=250), state="confirmed", note="", moves={})

    def save(self, data):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return reviews.save(self.db, COMPANY, data, "Tester", "2026-01-01T01:23:45+00:00")

    def test_versioned_review_never_rewrites_the_trial_or_commercial_data(self):
        def snapshot():
            return [line for line in self.db.iterdump() if "material_mount_reviews" not in line]
        before = snapshot()
        original = reviews.trial(self.db, COMPANY, self.data)
        self.assertTrue(all("price" not in row and "total" not in row for row in original["rows"]))
        moves = {"0": [0, 5, 0, 0, 0, 2]}
        self.save(dict(self.data, state="draft", moves=moves))
        self.save(dict(self.data, revision=1, moves=moves))
        index = reviews.index(self.db, COMPANY)["weld"]
        self.assertEqual(index[RIGHT]["history"], [])
        self.assertEqual([r["state"] for r in index[LEFT]["history"]], ["confirmed", "draft"])
        self.assertEqual(index[LEFT]["history"][0]["moves"], moves)
        self.assertEqual(original, reviews.trial(self.db, COMPANY, self.data))
        self.assertEqual(before, snapshot())

    def test_stale_reviewer_and_replaced_model(self):
        self.save(self.data)
        with self.assertRaises(Problem) as exc:
            self.save(dict(self.data, state="missing", note="核对坡向"))
        self.assertEqual(exc.exception.status, 409)
        with self.db:
            meta = json.loads(self.db.execute("SELECT metadata FROM price_catalog WHERE id='weld'").fetchone()[0])
            meta.update(version=2)
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id='weld'", (json.dumps(meta),))
        history = reviews.index(self.db, COMPANY)["weld"][LEFT]["history"]
        self.assertEqual(len(history), 1)
        self.assertFalse(history[0]["matches"])
        with self.assertRaises(Problem) as exc:
            self.save(dict(self.data, revision=1))
        self.assertEqual(exc.exception.status, 409)

    def test_invalid_pose_or_incomplete_report(self):
        for patch in [dict(state="issue"), dict(state="missing", note=" "), dict(dims={}),
                      dict(moves={"0": [0, 0, 0, 0, 0, 4]}), dict(moves={"0": [0, None, 0, 0, 0, 0]}),
                      dict(moves={"1": [0, 0, 0, 0, 0, 1]})]:
            with self.subTest(patch=patch), self.assertRaises(Problem):
                self.save(dict(self.data, **patch))
        self.assertEqual(reviews.index(self.db, COMPANY)["weld"][LEFT]["revision"], 0)

    def test_references_can_be_flagged_but_not_signed_off(self):
        with self.db:
            meta = dict(code="JN-ATT-033", name="example", category="test", specification="sample", selectable=False)
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                            (COMPANY, "ref", "accessory", json.dumps(meta), None, "参考价", "", 1, 0))
        data = self.request("ref", "reference")
        with self.assertRaises(Problem):
            self.save(data)
        self.assertEqual(self.save(dict(data, state="issue", note="待核对"))["revision"], 1)
