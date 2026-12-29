import unittest

import ae_fixings
import ae_wall
import engineering_drawings
from material_fittings import AE_PROFILE
from workspace_common import Problem


RULE = AE_PROFILE["wallRule"]


class WallTrial(unittest.TestCase):
    def test_four_corners(self):
        for model, hand in (("AE-101", "left"), ("AE-101", "right"), ("AE-202", "both")):
            w, d = (1000, 300) if model == "AE-202" else (600, 250)
            for part, gap in zip(RULE["variants"], (15, 40, 10), strict=True):
                with self.subTest(model=model, hand=hand, code=part["code"]):
                    code = part["code"]
                    row = dict(id=code, code=code, modelCode=code, modelVersion=1, perUnit=4, depth=0)
                    spec = dict(model=model, hinge=hand, width=w, height=800, depth=d, thickness=1.5,
                                material="steel", baseHeight=0)
                    sheet = dict(spec=spec, linkage=dict(settings={}), rows=[row], wallRule=RULE)
                    plan = ae_fixings.plan(sheet)
                    self.assertFalse(plan["issues"] or plan["holes"])
                    self.assertEqual({(s["x"], s["z"]) for s in plan["stations"]},
                                     {(x,z) for x in (20,w-20) for z in (20,780)})
                    for s in plan["stations"]:
                        self.assertEqual((s["source"],s["diameter"],s["wallSeat"]["gap"]), ("native",8.5,gap))
                    payload = dict(fixingPlan=plan)
                    self.assertTrue(ae_wall.hold(payload))
                    self.assertFalse(engineering_drawings.generation_block(payload, True))
                    row["perUnit"] = 1
                    with self.assertRaises(Problem):
                        ae_fixings.plan(sheet)

    def test_mutual_exclusion_and_overhang(self):
        with self.assertRaises(Problem):
            ae_wall.select([dict(code=v["code"],perUnit=4) for v in RULE["variants"][:2]], RULE)
        for part in RULE["variants"]:
            self.assertTrue(ae_wall.roof_issue(part, dict(front=0, depth=270), 250))
            self.assertEqual(bool(ae_wall.roof_issue(part, dict(front=-30.1, depth=280.1), 250)), bool(part["lip"]))
        self.assertIsNone(ae_wall.hold({}))
