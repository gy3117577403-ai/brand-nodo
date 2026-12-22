"""Unassigned trials, cabinet-specific placement and atomic rule activation. No live projects."""
import json
import unittest
import uuid
from unittest.mock import patch

import engineering_projects as projects
import material_catalog as catalog
import mount_roof_standard as standard
import roof_drawing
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

    def test_project_roof_r2_pins_the_drawing_for_both_hands_and_double(self):
        db = self.db
        refs = [dict(id=ROOF, version=1, digest="fixture")]
        data = dict(id=ROOF, scope=LEFT, operation="roofStandard")
        def save(values):
            with patch("mount_roof_kit.reference", return_value=(refs, sorted(roof_drawing.SHEETS))):
                book = reviews.trial(db, COMPANY, dict(data, action="read"), (None, None))
                with db:
                    request = dict(data, revision=book["revision"], fingerprint=book["fingerprint"],
                                   values=values, action="save")
                    db.execute("BEGIN IMMEDIATE")
                    reviews.save(db, COMPANY, request, "Engineer", "2026-12-21T01:00:00+00:00", (None, None))
        save(dict(standard.DEFAULTS, seat="edge"))
        with self.assertRaises(Problem):
            standard.project_edition(db, COMPANY, ROOF, LEFT, 2)
        save(standard.DEFAULTS)
        # A newer, different rule must never replace the version named on a draft.
        save(dict(standard.DEFAULTS, datum=54))
        for model, hand, width in (("AE-101", "left", 600), ("AE-101", "right", 600), (DOUBLE, "", 1000)):
            with self.subTest(model=model, hand=hand):
                uid = projects.create(db, COMPANY, "zhou", dict(id=str(uuid.uuid4()), name="R2 "+model+hand,
                    model=model, doorHinge=hand, material="SECC", thickness="1.5",
                    dimensions=dict(width=str(width), height="800", depth="250")))
                row = db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (uid,)).fetchone()
                draft = json.loads(row["draft"])
                part = dict(id=ROOF, kind="accessory", version=1, code="FJ.FYD.400.250", name="roof",
                            specification="test", unit="件", perUnit=1, cabinetMount=dict(model=model, roofRevision=2))
                draft["parts"] = [part]
                stored = projects.save_draft(db, row, None, dict(version=row["draft_version"],
                                             base=json.loads(row["draft_base"]), value=draft))
                self.assertEqual(stored["value"]["parts"][0]["cabinetMount"], part["cabinetMount"])
                def preview(value):
                    return projects.preview_assembly(db, COMPANY, "zhou", uid, value)
                sheet = preview(stored["value"])
                self.assertEqual(sheet["trialIssues"], [])
                outfit = sheet["fixingPlan"]["outfit"]
                p, = outfit["parts"]
                self.assertEqual((p["roofRevision"], p["width"], p["depth"], p["height"]), (2, width+10, 270, 50))
                self.assertEqual((p["pitchX"], p["pitchY"], p["roofSeat"]["drop"]), (width-41, 145, 15.5))
                self.assertEqual(outfit["totalHeight"], 834.5)
                self.assertEqual([q["length"] for q in p["structure"]["plates"]], [222, 222])
                self.assertEqual({(a["x"], a["y"], a["source"]) for a in p["points"]},
                    {(x, y, "off") for x in (20.5, width-20.5) for y in (71.5, 216.5)})
                self.assertFalse(outfit["pending"] or outfit["approved"] or sheet["fixingPlan"]["holes"])
                delta = sheet["fixingPlan"]["settings"]
                delta["outfit"].update(weldRear=0, weld=dict(across=5, along=-20, drill=True, diameter=8))
                self.assertEqual(preview(dict(draft, fixingSettings=delta))["fixingPlan"]["outfit"]["parts"], [p])
                for bad in (dict(roofRevision=1), dict(roofRevision=3), dict(roofRevision=2, moves=POSE)):
                    with self.assertRaises(Problem):
                        preview(dict(draft, parts=[dict(part, cabinetMount=dict(model=model, **bad))]))
                removed = preview(dict(draft, parts=[]))
                self.assertNotIn(ROOF, [r["id"] for r in removed["rows"]])
                self.assertFalse(removed.get("fixingPlan", {}).get("outfit", {}).get("parts"))
        self.assertEqual(self.targets(), ["AE-101"])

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
