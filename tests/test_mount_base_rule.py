"""No CAD regeneration, network, or business-data writes."""
import unittest

import ae_outfit
import mount_base_rule as rule
import mount_choices
import mount_window_cover as cover
from workspace_common import Problem


def dimensions(values, width=500, depth=250, height=100, local=False):
    return rule.resolve(rule.validate(values), width, depth, ae_outfit.shape("base", width, depth, height),
                        ae_outfit.mm, local_height=local)


class BaseRuleTests(unittest.TestCase):
    def test_standard_pitch_tracks_end_insets_and_preserves_explicit_sample(self):
        r = rule.defaults()
        self.assertEqual(dimensions(r), (499, 230, 100, 378, 160, .5, 20))
        r["pitchY"] = dict(mode="fixed", value=156.6)
        r["sample"] = True
        self.assertEqual(dimensions(r)[3:5], (378, 160))
        self.assertEqual(dimensions(r, 600, 300)[3:5], (478, 156.6))
        self.assertEqual(dimensions(rule.defaults(), 600, 300)[3:5], (478, 210))
        self.assertEqual(dimensions(r, height=110)[4], 156.6)
        self.assertIsNone(rule.compare({}, dict(width=600, depth=300)))

    def test_project_depth_drives_both_weldments_bottom_and_fasteners(self):
        groups = {k: [] for k in ae_outfit.CODES}
        groups["base"] = [dict(id="frame", perUnit=1, mountEdition=dict(plinth=dict(rule.defaults(), members=rule.members())))]
        groups["cover"] = [dict(id="cap", perUnit=1)]
        spec = dict(height=800, depth=300, thickness=1.5)
        def preview(length, anchor="back", previous=None):
            options = ae_outfit.options(dict(ae_outfit.DEFAULT, approved=previous or "",
                baseDepth=dict(depth=length, anchor=anchor),
                windows=[dict(side="left", width=150, height=50, u=120, v=50)]))
            return ae_outfit.arrange(groups, spec, dict(outfit=options), {}, 1.5, [], [], iter("abcd"),
                wall_offset=0, window_rule=ae_outfit.AE_PROFILE["baseWindowRule"],
                fastener_rule=ae_outfit.AE_PROFILE["outfitFastenerRule"])
        for model, hand, w in [("AE-101","left",600), ("AE-101","right",600), ("AE-202","",1000)]:
            spec.update(model=model, hinge=hand, width=w)
            for length, anchor, front in [(240,"back",60), (290,"back",10), (240,"center",30), (240,"front",0)]:
                with self.subTest(hand=hand, anchor=anchor, length=length):
                    plan, cuts, issues = preview(length, anchor)
                    self.assertEqual((cuts, issues), ([], []))
                    base, cap = plan["parts"]
                    self.assertEqual((base["depth"], base["front"], base["pitchY"]), (length, front, length-70))
                    self.assertEqual((cap["frame"]["depth"], cap["frame"]["front"]), (length, front))
                    self.assertEqual(cap["seat"]["pitch"], [160,60])
                    centres = [[x,y] for y in (front+35,front+length-35) for x in (61,w-61)]
                    self.assertEqual(base["hardware"]["local"], centres)
                    self.assertEqual(base["hardware"]["seatGap"], 0)
                    self.assertEqual(plan["kits"][0]["perUnit"], 4)
                    _, cuts, _ = preview(length, anchor, plan["token"])
                    self.assertEqual([[c["u"],c["v"]] for c in cuts],
                                     [[(w-x if hand=="right" else x)-1.5,round(298.4-y,2)] for x,y in centres])
                    self.assertTrue(all(c["diameter"]==9 for c in cuts))
                    self.assertEqual(preview(length-5, anchor, plan["token"])[1], [])
            self.assertIn("超出焊件板面", " ".join(preview(190)[2]))
            invalid, cuts, issues = preview(301)
            self.assertIn("超过柜深", " ".join(issues))
            self.assertFalse(cuts or invalid["parts"][0]["points"])
        for bad in (dict(depth=180, anchor="back"), dict(depth=True, anchor="back"), dict(depth=240, anchor="other")):
            with self.assertRaises(Problem):
                ae_outfit.options(dict(ae_outfit.DEFAULT, baseDepth=bad))

    def test_direct_height_keeps_holes_depth_and_mounting_plane(self):
        groups = {k: [] for k in ae_outfit.CODES}
        groups["base"] = [dict(id="frame", perUnit=1, mountEdition=dict(plinth=dict(rule.defaults(), members=rule.members())))]
        spec = dict(height=800, width=500, depth=250, thickness=1.5, model="AE-101", hinge="left")
        def fit(height, **changes):
            cfg = ae_outfit.options(dict(ae_outfit.DEFAULT, height=height, windows=[]) | changes)
            return ae_outfit.arrange(groups, spec, dict(outfit=cfg), {}, 1.5, [], [], iter("abcd"),
                wall_offset=0, window_rule=ae_outfit.AE_PROFILE["baseWindowRule"],
                fastener_rule=ae_outfit.AE_PROFILE["outfitFastenerRule"])
        points = fit(100)[0]["parts"][0]["points"]
        for height in (50, 75, 100, 140.5, 180, 2100):
            with self.subTest(height=height):
                plan, _, issues = fit(height, heightOverride=True)
                self.assertFalse(issues)
                frame, = plan["parts"]
                self.assertEqual((frame["width"], frame["height"], frame["depth"]), (499, height, 230))
                self.assertEqual((frame["points"], frame["baseDrop"]), (points, .6))
                self.assertEqual((plan["totalHeight"], plan["kits"][0]["perUnit"]), (800.6+height, 4))
        self.assertIn("碰到底边", " ".join(fit(10)[2]))
        spec["baseHeight"] = 160
        self.assertEqual(fit(100)[0]["parts"][0]["height"], 160)
        self.assertEqual(fit(100, heightOverride=True)[0]["parts"][0]["height"], 100)
        groups["cover"] = [dict(id="cap", perUnit=1)]
        plan, _, issues = fit(160, heightOverride=True, baseDepth=dict(anchor="back", depth=210),
            windows=[dict(side="left", u=105, v=80, width=150, height=50)])
        self.assertFalse(issues)
        frame, cap = plan["parts"]
        self.assertEqual((frame["height"], frame["depth"], cap["seat"]["centre"]), (160, 210, [105,80]))

    def test_height_preference_is_independent_of_existing_depth_defaults(self):
        for key in ("standard", "back:240", "standard@75", "center:240@155.5"):
            self.assertEqual(mount_choices.validate(dict(kind="plinth"),key), key)
        self.assertEqual(ae_outfit.base_size_choice("standard"), dict(height=100))
        self.assertEqual(ae_outfit.base_size_choice("back:240@150"),
                         dict(height=150,baseDepth=dict(anchor="back",depth=240)))
        for key in ("standard@0", "front:250@-1", "standard@NaN"):
            with self.assertRaises(Problem):
                mount_choices.validate(dict(kind="plinth"),key)

    def test_insets_depend_on_resolved_frame_and_height_respects_bom(self):
        r = dict(rule.defaults(), x="right", y="center", width=dict(mode="deduct", value=20),
                 depth=dict(mode="fixed", value=240), height=dict(mode="fixed", value=115),
                 pitchX=dict(mode="inset", value=62), pitchY=dict(mode="inset", value=35))
        self.assertEqual(dimensions(r, 620, 320), (600, 240, 115, 476, 170, 20, 40))
        self.assertEqual(dimensions(r, 620, 320, 130, True)[2], 130)

    def test_weldment_rules_leave_parent_holes_untouched(self):
        pair = rule.members()
        pair["front"] = "two"
        pair["two"]["flange"] = 48
        r = dict(rule.defaults(), members=pair)
        self.assertEqual(dimensions(r), dimensions(rule.defaults()))
        self.assertEqual(dimensions(r, 600, 300), dimensions(rule.defaults(), 600, 300))
        self.assertFalse(rule.member_clearance(pair, 499, 230, 100, 156.6))
        with self.assertRaises(Problem):
            rule.validate(dict(r, members=dict(pair, front="unknown")))
        with self.assertRaises(Problem):
            rule.validate(dict(r, members=dict(pair, one=dict(pair["one"], flange=True))))
        pair["two"]["flange"] = 40
        self.assertIn("焊件 2", rule.member_clearance(pair, 499, 230, 100, 156.6))
        pair["two"].update(flange=50, windowWidth=160, windowHeight=60)
        self.assertIn("固定孔", rule.member_clearance(pair, 499, 230, 100, 156.6))

    def test_only_check_cover_when_ordered(self):
        pair = rule.members()
        pair["one"].update(windowWidth=186, windowHeight=40)
        profile = dict(rule.defaults(), members=pair)
        spec = dict(model="AE-101", hinge="left", width=600, depth=300, height=800, thickness=1.5)
        groups = {k: [] for k in ae_outfit.CODES}
        groups["base"].append(dict(id="unit", perUnit=1, mountEdition=dict(plinth=profile)))
        def preview():
            return ae_outfit.arrange(groups, spec, {}, {}, 1.5, [], [], iter(()), wall_offset=0)
        result, _, issues = preview()
        self.assertEqual([p["kind"] for p in result["parts"]], ["base"])
        self.assertFalse(issues)
        groups["cover"].append(dict(id="cover", perUnit=4))
        _, _, issues = preview()
        self.assertEqual(set(issues), {"前盖板无法覆盖检修窗", "右盖板无法覆盖检修窗"})

    def test_cover_rules_require_real_dimensions_and_distinct_windows(self):
        for invalid in ({"mode": "window", "thickness": 1.5}, dict(cover.DEFAULT, thickness=True),
                        dict(mode="window", x=-1, y=11, thickness=1.5), dict(cover.DEFAULT, x=1)):
            with self.assertRaises(Problem):
                cover.validate(invalid)
        for seats in (["front", "front"], ["unknown"]):
            with self.assertRaises(Problem):
                cover.prepare(None, None, None, None, dict(seats=seats), None)
        pair = rule.members()
        pair["one"]["windowWidth"] = 154
        base = dict(width=599, depth=280, height=100, members=pair)
        dynamic = cover.validate(dict(mode="window", x=12, y=11, thickness=1.5))
        def fit(side, profile):
            return cover.seating(base, side, profile, 0, ae_outfit.mm)
        self.assertEqual(fit("front", cover.DEFAULT)[:3], (180, 80, 1.5))
        self.assertEqual(fit("right", dynamic)[:3], (178, 72, 1.5))
        self.assertEqual(fit("left", dynamic)[:3], (174, 72, 1.5))
        self.assertIn("固定孔超出盖板", fit("left", dict(dynamic, x=6))[4])
        self.assertIn("超出焊件板面", fit("left", dict(cover.DEFAULT, width=280))[4])
        pair["front"] = "two"
        self.assertEqual(fit("left", dynamic)[3]["member"], "one")

    def test_cover_on_legacy_moved_base_has_parent_frame(self):
        spec = dict(model="AE-101", hinge="left", width=600, depth=300, height=800, thickness=1.5)
        groups = {k: [] for k in ae_outfit.CODES}
        groups["base"].append(dict(id="unit", modelVersion=1, perUnit=1,
                                   mountEdition=dict(moves={"0": [1, 0, 0, 0, 0, 2]})))
        groups["cover"].append(dict(id="cap", perUnit=1))
        plan, _, _ = ae_outfit.arrange(groups, spec, {}, {}, 1.5, [], [], iter(()), wall_offset=0)
        panel = plan["parts"][-1]
        self.assertEqual(panel["parent"], "unit")
        self.assertEqual(panel["seat"]["facing"], "back")
        self.assertEqual(panel["frame"], dict(width=599, depth=280, left=.5, front=20))
        self.assertIn("后盖板", ae_outfit.describe(plan))

    def test_cover_project_choice_can_override_library_even_on_original_front(self):
        groups = {k: [] for k in ae_outfit.CODES}
        groups["base"].append(dict(id="frame", modelVersion=1, perUnit=1))
        seat = dict(kind="window", parent="frame", side="right", version=1)
        groups["cover"].append(dict(id="lid", perUnit=1, mountEdition=dict(placement=seat)))
        spec = dict(model="AE-101", hinge="left", width=600, depth=300, height=800, thickness=1.5)
        def selected(**flags):
            setup = ae_outfit.options(dict(ae_outfit.DEFAULT, **flags))
            plan, _, _ = ae_outfit.arrange(groups, spec, {"outfit": setup}, {}, 1.5, [], [], iter(()), wall_offset=0)
            return plan["parts"][-1]["side"]
        self.assertEqual(selected(), "right")
        self.assertEqual(selected(windowOrder=True), ae_outfit.DEFAULT["sides"][0])
        with self.assertRaises(Problem):
            selected(windowOrder="yes")

    def test_opening_clearance_follows_the_weldment_and_base_turn(self):
        pair = rule.members()
        pair["one"]["flange"] = 60
        edition = dict(plinth=dict(rule.defaults(), members=pair))
        groups = {k: [] for k in ae_outfit.CODES}
        groups["base"].append(dict(id="unit", perUnit=1, mountEdition=edition))
        spec = dict(model="AE-101", hinge="left", width=600, depth=300, height=800, thickness=1.5)
        holes = [dict(face="bottom", type="circle", diameter=4, id=k, u=298.5, v=298.4-y)
                 for k, y in (("front", 75), ("back", 245))]
        for turn, side in ((0, "front"), (2, "back")):
            edition["moves"] = {"0": [0, 0, 0, 0, 0, turn]}
            result, _, _ = ae_outfit.arrange(groups, spec, {}, {}, 1.5, holes, [], iter(()), wall_offset=0)
            self.assertEqual(result["parts"][0]["blocked"], [side])

    def test_bad_values_and_mitred_flange(self):
        with self.assertRaises(Problem):
            rule.validate(dict(rule.defaults(), width=dict(mode="fixed", value=float("nan"))))
        with self.assertRaises(Problem):
            rule.validate(dict(rule.defaults(), sample=1))
        self.assertTrue(rule.envelope(499, 230, 100, 399, 150))
        self.assertFalse(rule.envelope(499, 230, 100, 378, 160))
