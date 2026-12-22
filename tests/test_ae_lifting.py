"""Engineering-only M12 trials, separate from the legacy price configuration."""
import unittest

import ae_fixings
import ae_lifting
from material_fittings import AE_PROFILE
from workspace_common import Problem
import engineering_drawings


RULE = AE_PROFILE["liftingRule"]


def sample(model="AE-101", hand="left", height=1000):
    rows = [dict(id=code, modelCode=("AE-PUR-" if code == RULE["code"] else "") + code,
                 modelVersion=1, code=code, depth=0, perUnit=2)
            for code in (RULE["code"], RULE["plate"])]
    spec = dict(model=model, height=height, hinge=hand, thickness=1.5, material="steel", baseHeight=0,
                width=600 if model == "AE-101" else 1000, depth=250 if model == "AE-101" else 300)
    return dict(spec=spec, rows=rows, linkage=dict(settings={}), liftingRule=RULE)


class LiftingTrial(unittest.TestCase):
    def test_pair_and_drilling(self):
        for model, hand in (("AE-101", "left"), ("AE-101", "right"), ("AE-202", "both")):
            with self.subTest(model=model, hand=hand):
                sheet = sample(model, hand)
                layout = ae_fixings.plan(sheet)
                self.assertEqual(layout["issues"], [])
                self.assertEqual(len(layout["holes"]), 2)
                self.assertEqual([p["x"] for p in layout["stations"]], [50, sheet["spec"]["width"]-50])
                for point, hole in zip(layout["stations"], layout["holes"]):
                    self.assertEqual((point["y"], point["z"]), ((sheet["spec"]["depth"]+20)/2, 1000))
                    self.assertEqual((point["u"], point["v"], 13.5), (hole["u"], hole["v"], hole["diameter"]))
                self.assertEqual(ae_fixings.plan(sheet, layout["holes"])["holes"], [])
                with self.assertRaises(Problem):
                    engineering_drawings.start(None, None, 1, True, None, None, dict(fixingPlan=layout), True)

    def test_conflict_and_limits(self):
        for height in (999, 1000, 1200, 1201):
            plan = ae_fixings.plan(sample(height=height))
            self.assertEqual(bool(plan["issues"]), height not in (1000, 1200))
        sheet = sample()
        first = ae_fixings.plan(sheet)["holes"][0]
        plan = ae_fixings.plan(sheet, [dict(first, u=first["u"]+1)])
        self.assertTrue(plan["issues"])
        self.assertFalse(plan["holes"])
        for qty in (1, 3):
            sheet = sample()
            sheet["rows"][0]["perUnit"] = qty
            self.assertTrue(ae_fixings.plan(sheet)["issues"])
        for roof in ("weld", "slope"):
            sheet = sample()
            sheet["rows"].append(dict(code=AE_PROFILE["outfitCodes"][roof], depth=0))
            plan = ae_fixings.plan(sheet)
            self.assertIn("互斥", " ".join(plan["issues"]))
            self.assertEqual(plan["holes"], [])

    def test_missing_reinforcement(self):
        sheet = sample()
        sheet["rows"].pop()
        plan = ae_fixings.plan(sheet)
        self.assertTrue(plan["issues"])
        self.assertFalse(plan["holes"])
        self.assertIsNone(ae_lifting.hold({}))
