"""Canopy datum regressions. No catalog writes or CAD rebuild."""
import unittest
from copy import deepcopy

import mount_roof_kit as kit
import roof_drawing as drawing
from workspace_common import Problem


class RoofKitTests(unittest.TestCase):
    def setUp(self):
        self.part = dict(width=410, depth=270, pitchX=359, pitchY=120, holeDiameter=7)
        self.rules = kit.defaults()

    def test_measured_slot_is_mirrored_without_relocating_holes(self):
        for role in ("left", "right"):
            self.rules[role].update(offset=4.75, slotWidth=12.5, slotLength=10.5)
        for turn in (0, 2):
            shape = kit.resolve(self.part, self.rules, turn)
            self.assertEqual(shape["issues"], [])
            centers = []
            for plate in shape["plates"]:
                axis = plate["left"] + plate["slotX"]
                centers.append(axis if turn == 0 else self.part["width"] - axis)
                self.assertEqual(plate["edge"], 2.75)
                self.assertEqual(plate["first"], 51)
            self.assertEqual(centers, [25.5, 384.5])
            self.assertEqual(centers[1]-centers[0], self.part["pitchX"])

    def test_local_only_edits_must_reconcile_both_slots(self):
        original = deepcopy(self.rules["right"])
        self.rules["left"].update(firstMode="front", first=58, bearing="top")
        a,b = kit.resolve(self.part, self.rules, 2)["plates"]
        self.assertEqual(a["error"], [0,7,7])
        self.assertEqual(b["error"], [0,0,0])
        self.rules["left"].update(along="front",end=17)
        same = kit.resolve(self.part,self.rules,2)
        self.assertFalse(same["issues"])
        self.assertEqual(same["plates"][0]["localFirst"],44)
        self.assertEqual(self.rules["right"],original)
        self.rules["left"].update(across="edge",edge=7.5,offset=4.75)
        self.assertEqual(kit.resolve(self.part,self.rules)["plates"][0]["error"][0],4.75)

    def test_resize_history_and_invalid_geometry(self):
        past = dict(roofKit=dict(rules=deepcopy(self.rules),parentRelease=2))
        next_release = {}
        kit.inherit(next_release,past)
        rules = next_release["roofKit"]["rules"]
        rules["left"].update(lengthMode="fixed",length=222)
        resized = kit.resolve(dict(self.part,depth=370,pitchY=220),rules)
        self.assertTrue(resized["issues"])
        self.assertEqual(resized["plates"][1]["length"],322)
        self.assertEqual(past["roofKit"]["rules"],kit.defaults())
        self.assertNotIn("parentRelease",next_release["roofKit"])
        rules["left"]["width"] = float("nan")
        with self.assertRaises(Problem):
            kit.validate(rules)


class DrawingRoofTests(unittest.TestCase):
    def setUp(self):
        self.rules = drawing.defaults()
        self.part = dict(width=410, depth=270, height=50, low=25, pitchX=359, pitchY=120, holeDiameter=7)

    def test_assembly_and_detail_datums(self):
        for turn in (0, 2):
            shape = drawing.resolve(self.part, self.rules, turn)
            self.assertTrue(shape["drawingMatch"])
            self.assertEqual(shape["xs"], [25.5,384.5])
            self.assertEqual(shape["ys"], [66,186])
            for plate in shape["plates"]:
                self.assertEqual(plate["left"]+plate["slotX"],plate["axis"])
                self.assertEqual((plate["lowEnd"],plate["highEnd"],plate["first"],plate["last"]),(8,40,58,44))
        self.rules["right"]["first"] = 51
        altered = drawing.resolve(self.part, self.rules)
        self.assertFalse(altered["drawingMatch"])
        self.assertTrue(altered["issues"])

    def test_resize_requires_explicit_choices(self):
        resized = dict(self.part,width=710,depth=370,pitchX=659,pitchY=220)
        self.assertEqual(len(drawing.resolve(resized,self.rules)["pending"]),7)
        self.rules["lid"]["riseMode"] = "slope"
        for side in ("left","right"):
            self.rules[side].update(across="wall",lengthMode="trim",pitchMode="ends")
        shape = drawing.resolve(resized, drawing.validate(self.rules),2)
        self.assertFalse(shape["issues"] or shape["pending"])
        self.assertIsNone(shape["drawingMatch"])
        self.assertEqual(shape["xs"],[25.5,684.5])
        self.assertEqual(shape["ys"],[66,286])
        self.assertEqual(shape["plates"][1]["length"],322)
