"""Unassigned trials, cabinet-specific placement and atomic rule activation. No live projects."""
import json
import unittest
import uuid

import engineering_projects as projects
import material_catalog as catalog
import test_mount_reviews as fx
from test_mount_reviews import COMPANY, LEFT, RIGHT, reviews
from workspace_common import Problem


ROOF = "accessory-model-801"
DOUBLE = "AE-202"
POSE = {"0": [0, 3, 0, 0, 0, 2]}


class RoofTrialTests(unittest.TestCase):
    def setUp(self):
        self.sample = fx.ReviewTests()
        self.addCleanup(self.sample.doCleanups)
        self.sample.setUp()
        self.db = db = self.sample.db
        # The project editor requires a real catalog key format.
        with db:
            db.execute("DELETE FROM material_assignments WHERE item='weld'")
            db.execute("UPDATE price_catalog SET id=? WHERE id='weld'", (ROOF,))
            db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (COMPANY, ROOF, '["AE-101"]'))

    def request(self):
        data = dict(id=ROOF, scope=DOUBLE, managementVersion=1, tryScope=True)
        sample = reviews.prepare(self.db, COMPANY, data)
        self.assertFalse(sample["assigned"])
        entry = sample["entry"]
        return dict(data, stamp=entry["stamp"], revision=entry["revision"], state="confirmed", note="",
                    dims=dict(width=1000, height=800, depth=300), moves=POSE)

    def inspect(self, data):
        return reviews.trial(self.db, COMPANY, dict(data, previewMoves=data["moves"], publishPreview=True))

    def targets(self):
        return catalog.assignments(self.db, COMPANY)[ROOF]["targets"]

    def test_resume_and_publish_without_overwriting_either_single_door(self):
        self.sample.save(dict(self.sample.request(ROOF, LEFT), moves={"0": [0, 0, 0, 0, 0, 2]}))
        self.sample.save(dict(self.sample.request(ROOF, RIGHT), state="draft", note="right"))
        original = reviews.index(self.db, COMPANY)[ROOF]
        before = self.db.total_changes
        req = self.request()
        preview = self.inspect(req)
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(preview["trialIssues"], [])
        self.assertEqual(preview["reviewPlate"]["conflicts"], [])
        part = preview["fixingPlan"]["outfit"]["parts"][0]
        self.assertEqual([part[k] for k in ("width", "depth", "pitchX", "pitchY")], [1010, 320, 959, 170])
        self.assertEqual([p["y"] for p in part["points"]], [248, 248, 78, 78])
        self.assertEqual({p["source"] for p in part["points"]}, {"off"})
        self.assertFalse(preview["fixingPlan"]["holes"])
        self.sample.save(dict(req, state="draft"))
        self.assertEqual(self.targets(), ["AE-101"])
        self.assertEqual(reviews.index(self.db, COMPANY)[ROOF], original)
        saved = reviews.prepare(self.db, COMPANY, req)["entry"]["history"][0]
        self.assertEqual((saved["moves"], saved["dims"]), (POSE, req["dims"]))
        with self.assertRaises(Problem):
            self.sample.save(dict(req, trialCheck=preview["trialCheck"]))
        req = self.request()
        check = self.inspect(req)["trialCheck"]
        result = self.sample.save(dict(req, trialCheck=check))
        self.assertIn("scopeBatch", result)
        both = reviews.index(self.db, COMPANY)[ROOF]
        self.assertEqual({k: both[k] for k in (LEFT, RIGHT)}, original)
        self.assertEqual(both[DOUBLE]["active"]["moves"], POSE)
        self.assertEqual(self.targets(), ["AE-101", DOUBLE])
        ordinary = dict(self.sample.request(ROOF, DOUBLE), dims=req["dims"])
        self.sample.save(dict(ordinary, moves={}))
        reset = reviews.index(self.db, COMPANY)[ROOF][DOUBLE]
        self.assertEqual(reset["active"]["moves"], {})
        self.assertEqual(reset["history"][1]["edition"], result["edition"])

    def test_bad_pose_stale_preview_and_late_failure_leave_scope_unchanged(self):
        data = self.request()
        bad = dict(data, moves={"0": [18, 0, 0, 0, 0, 2]})
        sample = self.inspect(bad)
        self.assertEqual(sample["reviewPlate"]["conflicts"], [0, 2])
        self.assertTrue(sample["trialIssues"])
        with self.assertRaises(Problem):
            self.sample.save(dict(bad, trialCheck=sample["trialCheck"]))
        check = self.inspect(data)["trialCheck"]
        for changes in (dict(moves={}), dict(dims=dict(data["dims"], width=900)),
                        dict(managementVersion=9), dict(note="x"*601), dict(tryScope=False)):
            with self.subTest(changes=list(changes)), self.assertRaises(Problem):
                self.sample.save(dict(data, trialCheck=check, **changes))
            self.assertEqual(self.targets(), ["AE-101"])
            self.assertEqual(self.request()["revision"], 0)
        for key in ("slope", "base", "auxiliary-rate-16"):
            with self.subTest(key=key), self.assertRaises(Problem):
                reviews.prepare(self.db, COMPANY, dict(data, id=key))

    def test_local_project_uses_existing_holes_and_never_publishes(self):
        db = self.db
        code = projects.create(db, COMPANY, "zhou", dict(id=str(uuid.uuid4()), name="Sample", model=DOUBLE,
            doorHinge="", material="SECC", thickness="1.5", dimensions=dict(width="1000", height="800", depth="300")))
        row = db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (code,)).fetchone()
        draft = json.loads(row["draft"])
        part = dict(id=ROOF, kind="accessory", version=1, code="FJ.FYD.400.250", name="roof", specification="test",
                    unit="件", perUnit=1, cabinetMount=dict(model=DOUBLE, moves=POSE))
        draft["parts"] = [part]

        def preview(value):
            return projects.preview_assembly(db, COMPANY, "zhou", code, value)

        sheet = preview(draft)
        self.assertEqual(sheet["reviewPlate"]["conflicts"], [])
        pt = sheet["fixingPlan"]["outfit"]["parts"][0]["points"][0]
        self.assertEqual(pt["y"], 248)
        hole = dict(id="H8001", type="circle", face="top", u=pt["u"]-2, v=pt["v"], diameter=8)
        conflict = preview(dict(draft, holes=[hole]))
        self.assertEqual(sheet["trialIssues"], [])
        self.assertIn("H8001", " ".join(conflict["trialIssues"]))
        self.assertTrue(any(h["point"] == "H8001" for h in conflict["holeFindings"]))
        for change in (dict(cabinetMount=None), dict(cabinetMount=dict(model="AE-101", moves=POSE)),
                       dict(perUnit=2), dict(version=2), dict(code="FJD1")):
            with self.subTest(change=change), self.assertRaises(Problem):
                preview(dict(draft, parts=[dict(part, **change)]))
        stored = projects.save_draft(db, row, None, dict(version=row["draft_version"],
                                      base=json.loads(row["draft_base"]), value=draft))
        self.assertEqual(stored["value"]["parts"][0]["cabinetMount"], part["cabinetMount"])
        self.assertEqual(preview(stored["value"])["fixingPlan"]["outfit"]["parts"][0]["points"][0], pt)
        self.assertEqual(self.targets(), ["AE-101"])
        self.assertEqual(self.request()["revision"], 0)
