"""Cabinet applicability and per-door review records in an isolated catalog."""
import unittest

import material_catalog as catalog
import test_mount_reviews as fixtures
from test_mount_reviews import COMPANY, LEFT, RIGHT, reviews
from workspace_common import Problem


class MountScopeTests(unittest.TestCase):
    def setUp(self):
        self.sample = fixtures.ReviewTests()
        self.addCleanup(self.sample.doCleanups)
        self.sample.setUp()
        self.db = self.sample.db

    def assign(self, key, *targets):
        request = dict(action="scope", ids=[key], mode="replace", targets=list(targets))
        plan = catalog.plan(self.db, COMPANY, request, False)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            catalog.apply(self.db, COMPANY, dict(request, check=plan["check"]),
                          False, "Tester", "2026-01-02T00:00:00Z")

    def test_change_scope_preserves_each_door_and_rejects_removed_case(self):
        key = "auxiliary-rate-10"
        self.assign(key, "AE-101")
        self.sample.save(dict(self.sample.request(key, LEFT), note="left"))
        self.sample.save(dict(self.sample.request(key, RIGHT), state="draft",
                              moves={"0": [0, 0, 1, 0, 0, 0]}, note="right"))
        single = reviews.index(self.db, COMPANY)[key]
        self.assertEqual(set(single), {LEFT, RIGHT})
        self.assertEqual(single[LEFT]["history"][0]["state"], "confirmed")
        self.assertEqual(single[RIGHT]["history"][0]["state"], "draft")

        self.assign(key, "AE-101", "AE-202")
        both = reviews.index(self.db, COMPANY)[key]
        self.assertEqual(both["AE-202"]["history"], [])
        self.assertEqual({k: both[k] for k in single}, single)
        self.sample.save(dict(self.sample.request(key, "AE-202"), note="double",
                              dims=dict(width=1000, height=1100, depth=300)))
        original = reviews.index(self.db, COMPANY)[key]
        stale = self.sample.request(key, "AE-202")
        self.assign(key, "AE-101")
        self.assertEqual(reviews.index(self.db, COMPANY)[key], single)
        with self.assertRaises(Problem) as error:
            self.sample.save(stale)
        self.assertEqual(error.exception.args[0], 409)
        self.assign(key, "AE-101", "AE-202")
        self.assertEqual(reviews.index(self.db, COMPANY)[key], original)

    def test_series_does_not_enable_double_door_roof_or_lifting_ring(self):
        key = "weld"
        self.sample.save(dict(self.sample.request(key, LEFT), moves={"0": [0, 4, 0, 0, 0, 2]}))
        before = reviews.index(self.db, COMPANY)[key]
        self.assertIn("active", before[LEFT])
        self.assertNotIn("active", before[RIGHT])
        for item in (key, "auxiliary-rate-16"):
            self.assign(item, "AE-101")
            self.assign(item, "AE")
            self.assertEqual(set(reviews.index(self.db, COMPANY)[item]), {LEFT, RIGHT})
        self.assertEqual(reviews.index(self.db, COMPANY)[key], before)
