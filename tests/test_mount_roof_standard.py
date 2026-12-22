"""Only synthetic stock, with pinned drawing resolution replaced by fixture references."""
from copy import deepcopy
from unittest import TestCase
from unittest.mock import patch

import ae_outfit
import mount_parameters
import mount_reviews
import mount_roof_standard as standard
import roof_drawing
import test_mount_reviews as fx
from workspace_common import Problem


class RoofStandardTests(TestCase):
    def setUp(self):
        fixture = fx.ReviewTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        self.db = fixture.db
        refs = [dict(id="weld", version=1, digest="fixture")]
        stub = patch("mount_roof_kit.reference", return_value=(refs, sorted(roof_drawing.SHEETS)))
        self.reference = stub.start()
        self.addCleanup(stub.stop)
        self.req = dict(id="weld", scope=fx.LEFT, operation="roofStandard")
        book = self.read()
        self.rule = dict(self.req, revision=book["revision"], fingerprint=book["fingerprint"], values=book["values"])

    def read(self):
        return mount_reviews.trial(self.db, fx.COMPANY, dict(self.req, action="read"), (None, None))

    def save(self, **kwargs):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return mount_reviews.save(self.db, fx.COMPANY, dict(self.rule, action="save", **kwargs),
                                      "Engineer", "2026-12-21T01:02:03+00:00", (None, None))

    def test_mirrored_and_double_slots_follow_width_and_depth_without_drilling(self):
        original = deepcopy(mount_parameters.DEFAULT)
        before = self.db.total_changes
        for scope in standard.SCOPES:
            for depth in (250, 300, 350):
                w = 1000 if scope == "AE-202" else 400 if depth == 250 else 600
                request = dict(self.rule, scope=scope, action="trial", dims=dict(width=w, height=800, depth=depth))
                with self.subTest(scope=scope, depth=depth):
                    sheet = mount_reviews.trial(self.db, fx.COMPANY, request, (None, None))
                    self.assertEqual(sheet["trialIssues"], [])
                    self.assertEqual(sheet["reviewPlate"]["conflicts"], [])
                    outfit = sheet["fixingPlan"]["outfit"]
                    self.assertFalse(outfit["approved"])
                    self.assertEqual(outfit["kits"], [dict(name="M6 不锈钢螺栓及防水密封垫圈", perUnit=4)])
                    part, = outfit["parts"]
                    self.assertEqual(part["roofSeat"], dict(drop=15.5, side=2, rear=18.5, front=9.5))
                    self.assertEqual(outfit["totalHeight"], 834.5)
                    self.assertEqual((part["width"], part["depth"], part["height"], part["low"], part["left"], part["front"]),
                                     (w+10, depth+20, 50, 25, -5, 0))
                    self.assertEqual((part["pitchX"], part["pitchY"]), (w-41, depth-105))
                    self.assertEqual(len(part["points"]), 4)
                    self.assertEqual({(p["x"], p["y"], p["diameter"], p["source"]) for p in part["points"]},
                                     {(x, y, 7, "off") for x in (20.5, w-20.5) for y in (71.5, depth-33.5)})
                    self.assertFalse(sheet["fixingPlan"]["holes"])
                    structure = part["structure"]
                    self.assertEqual(structure["pending"], [])
                    if (w, depth) == (400, 250):
                        self.assertIs(structure["drawingMatch"], False)
                    self.assertEqual(len(structure["plates"]), 2)
                    for q in structure["plates"]:
                        self.assertEqual(q["height"]-q["gauge"]-part["roofSeat"]["drop"], 0)
                        self.assertEqual((q["length"], q["first"], q["last"], q["lowEnd"], q["highEnd"]),
                                         (depth-28, 45.5, 31.5, 8, 40))
                        self.assertEqual((q["width"], q["height"], q["gauge"], q["slotWidth"], q["slotLength"]),
                                         (36, 17, 1.5, 12.5, 10.5))
        self.assertEqual(before, self.db.total_changes)
        self.assertEqual(mount_parameters.DEFAULT, original)
        self.assertEqual(ae_outfit.shape("weld", 400, 250, 0)[4], 120)

    def test_changing_the_datum_preserves_the_original_and_the_hole_pattern(self):
        old = dict(self.rule["values"], seat="edge")
        self.save(values=old)
        # Recreate a pre-datum snapshot in the synthetic database only.
        with self.db:
            self.db.execute("UPDATE material_mount_trials SET detail=json_remove(detail, "
                            "'$.values.seat','$.edition.roofKit.seat') WHERE revision=1")
        snapshot = self.db.execute("SELECT detail FROM material_mount_trials WHERE revision=1").fetchone()[0]
        self.assertEqual(self.read()["values"], old)
        self.assertEqual(self.save(revision=1), {"revision": 2})
        self.assertEqual([r["values"]["seat"] for r in self.read()["history"]], ["plate", "edge"])
        for scope, dims in standard.SCOPES.items():
            def preview(v):
                req = dict(self.rule, scope=scope, values=v, revision=2, action="trial", dims=dims)
                return mount_reviews.trial(self.db, fx.COMPANY, req, (None, None))["fixingPlan"]["outfit"]
            original, current = preview(old), preview(self.rule["values"])
            self.assertEqual(original["totalHeight"]-current["totalHeight"], 15.5)
            self.assertNotIn("roofSeat", original["parts"][0])
            self.assertEqual(original["parts"][0]["points"], current["parts"][0]["points"])
            self.assertEqual(original["parts"][0]["structure"], current["parts"][0]["structure"])
            self.assertEqual(preview(dict(self.rule["values"], gauge=2))["parts"][0]["roofSeat"]["drop"], 15)
        self.assertEqual(self.db.execute("SELECT detail FROM material_mount_trials WHERE revision=1").fetchone()[0], snapshot)

    def test_skirt_clearance_and_invalid_vertical_datum(self):
        for change in (dict(side=2.5), dict(rear=1), dict(seat="other")):
            with self.subTest(change=change), self.assertRaises(Problem):
                self.save(values=dict(self.rule["values"], **change))
        self.assertEqual(self.read()["revision"], 0)

    def test_saved_revision_only_changes_the_trial_library(self):
        original = mount_reviews.index(self.db, fx.COMPANY)
        self.assertEqual(self.save(), {"revision": 1})
        with self.assertRaises(Problem):
            self.save()
        self.rule.update(revision=1)
        with self.assertRaises(Problem):
            self.save(values=dict(self.rule["values"], datum=9))
        with self.assertRaises(Problem):
            self.save(moves={"0": [10, 0, 0, 0, 0, 2]})
        self.assertEqual(self.save(values=dict(self.rule["values"], datum=54)), {"revision": 2})
        self.assertEqual([r["values"]["datum"] for r in self.read()["history"]], [54, 53.5])
        self.assertEqual(mount_reviews.index(self.db, fx.COMPANY), original)
        self.reference.return_value = ([], sorted(roof_drawing.SHEETS))
        with self.assertRaises(Problem):
            self.read()
