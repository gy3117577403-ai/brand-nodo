"""Engineering-only M12 trials, separate from the legacy price configuration."""
import unittest

import ae_fixings
import ae_lifting
import engineering_openings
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

    def test_toggling_wall_and_rings_keeps_manual_holes(self):
        for depth, count in ((499, 2), (500, 4)):
            with self.subTest(depth=depth):
                self._toggle_wall_and_rings(depth, count)

    def _toggle_wall_and_rings(self, depth, count):
        sheet = sample(height=800)
        sheet["spec"]["depth"] = depth
        sheet["liftingRule"] = ae_lifting.resolve(RULE, depth)
        self.assertEqual(sheet["liftingRule"]["quantity"], count)
        for row in sheet["rows"]:
            row["perUnit"] = count
        sheet["wallRule"] = AE_PROFILE["wallRule"]
        code = sheet["wallRule"]["variants"][0]["code"]
        wall = [dict(id=code, modelCode=code, modelVersion=1, code=code, depth=0, perUnit=4)]
        rings = sheet["rows"]
        # Reuse one hand-drilled lifting hole and keep an unrelated back-panel hole.
        cuts = ae_fixings.plan(sheet)["holes"]
        self.assertEqual(len(cuts), count)
        manual = [cuts[0],
                  dict(id="H40", type="circle", face="back", diameter=10, u=280, v=370, anchor="left", anchorV="bottom")]
        payload = dict(parameters=dict(holes=manual))
        for rows in (rings, rings + wall, wall, wall + rings, rings, []):
            sheet["rows"] = rows
            holes = engineering_openings.with_sources(payload)
            plan = ae_fixings.attach(sheet, manual=holes, structure=False)
            payload = dict(parameters=dict(holes=holes))
            ae_fixings.apply(payload, sheet)
            self.assertEqual(engineering_openings.with_sources(payload), manual)
            generated = cuts[1:] if rings[0] in rows else []
            self.assertEqual(payload["parameters"].get("fixingHoleIds", []), [h["id"] for h in generated])
            self.assertEqual(payload["parameters"]["holes"], manual + generated)
            sources = [p["source"] for p in plan["stations"]] if plan else []
            self.assertEqual(sources, (["native"] * 4 if wall[0] in rows else []) +
                             (["manual"] + ["new"] * (count - 1) if rings[0] in rows else []))
        self.assertNotIn("fixingPlan", sheet)

    def test_conflict_and_limits(self):
        for height in (999, 1000, 1200, 1201):
            sheet = sample(height=height)
            self.assertEqual(ae_fixings.plan(sheet)["issues"], [])
            sheet["liftingRule"] = dict(RULE, revision=1, minHeight=1000, maxHeight=1200)
            self.assertEqual(bool(ae_fixings.plan(sheet)["issues"]), height not in (1000, 1200))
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
