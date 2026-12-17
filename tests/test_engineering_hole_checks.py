"""Exercise the approvals independently of the CAD worker and existing workspaces."""
from copy import deepcopy
import unittest

import engineering_hole_checks as checks
import engineering_openings as openings
from workspace_common import Problem


class TestHoleReview(unittest.TestCase):
    def setUp(self):
        self.cabinet = dict(model="AE-101", doorHinge="left", dimensions=dict(width=600, height=800, depth=300), thickness=1.5)
        self.hole = dict(id="H71", type="circle", diameter=8, face="back", u=59, v=27.5)
        self.draft = dict(holes=[self.hole])

    def configure(self, mode="smart", accepted=(), disabled=()):
        self.draft.update(checks.settings(dict(mode=mode, disabled=list(disabled), accepted=list(accepted)),
                                          self.draft["holes"]))

    def stud(self, x=50, code="stud"):
        return checks.allow(self.hole, code, "靠近螺柱", [6, 1.5], gap=5, limit=6, at=(x, 27.5))

    def test_assembly_decision_cannot_silence_other_instances_or_holes(self):
        box = dict(option=dict(id="A4", index=0, version=1), face="door", bounds=[100, 12, 370, 242])

        def check():
            return checks.fit_gap(box, "靠近折边或密封带", [595, 794, 26])

        with checks.checking(self.cabinet, self.draft, preview=True) as preview:
            self.assertTrue(check())
            key, = preview.gaps
        self.assertFalse(check())
        with self.assertRaises(Problem):
            checks.assembly_review({key: "auto"})
        with self.assertRaises(Problem):
            checks.assembly_review({"*": "ignore"})
        self.draft.update(checks.assembly_review({key: "ignore"}))
        with checks.checking(self.cabinet, self.draft) as audit:
            self.assertTrue(check())
            self.assertFalse(self.stud())
            payload = {'parameters': {'holes': []}}
            audit.archive(payload, self.draft)
            self.assertEqual(payload["fitReview"], {key: "ignore"})
            self.assertEqual(payload["fitFindings"][0]["target"], "A4/0")
            box["option"]["index"] = 1
            self.assertFalse(check())
            box["option"]["index"] = 0
            box["bounds"][1] += 1
            self.assertFalse(check())
        with checks.checking(self.cabinet, self.draft) as changed:
            self.assertFalse(check())
            changed.archive(payload, self.draft)
            self.assertEqual(payload["fitReview"], {})

    def test_explicit_and_scoped(self):
        self.assertFalse(self.stud())
        with checks.checking(self.cabinet, self.draft, preview=True) as audit:
            self.assertTrue(self.stud())
            key, = audit.rows
            self.assertFalse(audit.rows[key]["ignored"])
        self.assertFalse(self.stud())
        self.configure("free")
        with checks.checking(self.cabinet, self.draft):
            self.assertFalse(self.stud())
        self.configure(accepted=[key])
        with checks.checking(self.cabinet, self.draft):
            self.assertTrue(self.stud(50.0))
            self.assertFalse(self.stud(51))
            self.assertFalse(self.stud(code="earth"))
            self.assertFalse(checks.allow(dict(id="K1"), "lock", "配件孔", {}))
        for change in [dict(doorHinge="right"), dict(thickness=2), dict(dimensions=dict(width=625, height=800, depth=300))]:
            with checks.checking({**self.cabinet, **change}, self.draft):
                self.assertFalse(self.stud())
        for field in ["u", "v", "diameter"]:
            self.hole[field] += .01
            with checks.checking(self.cabinet, self.draft):
                self.assertFalse(self.stud())
            self.hole[field] -= .01

    def test_policy_does_not_relax_invalid_geometry(self):
        self.configure("free")
        for bad in [dict(diameter=-1), dict(face="elsewhere"), dict(v=float("nan"))]:
            with self.assertRaises(Problem):
                openings.normalize([{**self.hole, **bad}])
        for cfg in [dict(mode="skip"), dict(accepted=["H71"]), dict(disabled=["K000"]), dict(reason=True)]:
            with self.assertRaises(Problem):
                checks.settings(cfg, self.draft["holes"])

    def test_archived_inactive_geometry(self):
        src = dict(self.hole, id="H72", sourceId="drawingref", sourceContourId=9, v=200)
        self.draft["holes"].append(src)
        self.configure(disabled=["H72", "H777"], accepted=["0"*64])
        prior = deepcopy(self.draft)
        payload = dict(parameters=dict(holes=checks.active(self.draft)))
        with checks.checking(self.cabinet, self.draft) as audit:
            audit.archive(payload, self.draft)
        self.assertEqual(payload["suspendedHoles"], [src])
        self.assertEqual(payload["parameters"]["holes"], [self.hole])
        self.assertEqual(payload["holeReview"], dict(accepted=[], disabled=["H72"], mode="smart"))
        self.assertEqual(self.draft, prior)
        self.configure()
        self.assertEqual(len(checks.active(self.draft)), 2)

    def test_review_mode_requires_acknowledgement(self):
        self.draft["holes"].append(dict(self.hole, id="H72", u=68))
        self.configure("release")
        payload = dict(parameters=dict(holes=self.draft["holes"]))
        with checks.checking(self.cabinet, self.draft) as audit:
            key, = audit.rows
            self.assertEqual(audit.rows[key]["gap"], 1)
            with self.assertRaises(Problem):
                audit.archive(payload, self.draft)
        self.configure("release", accepted=[key])
        with checks.checking(self.cabinet, self.draft) as audit:
            audit.archive(payload, self.draft)
            self.assertEqual(payload["holeReview"]["accepted"], [key])
        self.hole["diameter"] = 9
        with checks.checking(self.cabinet, self.draft) as audit:
            self.assertNotIn(key, audit.rows)
            with self.assertRaises(Problem):
                audit.archive(payload, self.draft)
        self.configure("smart")
        with checks.checking(self.cabinet, self.draft) as audit:
            audit.archive(payload, self.draft)
        self.draft["holes"][1]["face"] = "door"
        with checks.checking(self.cabinet, self.draft) as audit:
            self.assertEqual(audit.rows, {})

    def test_draft_and_cad_have_separate_limits(self):
        rows=[dict(self.hole, id=f"H{i+1}", u=20*i) for i in range(500)]
        self.draft["holes"] = openings.normalize(rows, limit=checks.DRAFT_LIMIT)
        with self.assertRaises(Problem):
            openings.normalize(rows[:301])
        with checks.checking(self.cabinet, self.draft) as audit:
            with self.assertRaises(Problem):
                audit.archive(dict(parameters=dict(holes=rows)), self.draft)
        self.configure(disabled=[h["id"] for h in rows[300:]])
        with checks.checking(self.cabinet, self.draft) as audit:
            payload = dict(parameters=dict(holes=checks.active(self.draft)))
            audit.archive(payload, self.draft)
            self.assertEqual(len(payload["suspendedHoles"]), 200)
