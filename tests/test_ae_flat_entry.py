"""DDGB trial uses the drawing datum, a single cut, and welded (not drilled) anchors."""
from copy import deepcopy
import unittest

import ae_entry
import ae_fixings
import ae_flat_entry as flat
import ae_lockcuts
import ae_structure
import mount_stud_rule as registry
import test_ae_linkage as fx
from test_ae_panels import job
from workspace_common import Problem


def config():
    pick = dict(standard="FJ.AE.DDGB.140.60", revision=1, plates=[], sync=True, cut=False)
    return dict(ae_fixings.DEFAULT, structure=dict(ae_structure.DEFAULT, entry=pick))


class FlatEntry(unittest.TestCase):
    def setUp(self):
        self.lib = fx.LinkageTests()
        self.addCleanup(self.lib.doCleanups)
        self.lib.setUp()
        db = self.lib.db
        with db:
            db.execute("BEGIN IMMEDIATE")
            self.assertIsNone(registry.flat_entry_registered(db, fx.COMPANY))
            registry.register_entry(db, fx.COMPANY, "test", "t")
            registry.register_flat_entry(db, fx.COMPANY, "test", "t")
            self.assertEqual(registry.register_flat_entry(db, fx.COMPANY, "test", "t"), flat.STANDARD)
            self.assertIsNone(registry.flat_entry_registered(db, "other"))

    def sheet(self, width=600, depth=250, right=False, double=False):
        spec = dict(fx.DOUBLE if double else fx.SPEC, width=width, depth=depth, height=800)
        if not double:
            spec["hinge"] = "right" if right else "left"
        return self.lib.sheet(dict(fx.step(fixing=config()), id=spec["model"]), spec=spec, price=False)

    def test_cad_datum_and_bill(self):
        for w, d, right, dual in ((600, 250, False, False), (600, 250, True, False),
                                  (600, 180, False, False), (999, 250, False, True),
                                  (1000, 300, False, True), (1200, 350, False, True)):
            with self.subTest(w=w, d=d, right=right):
                sheet = self.sheet(w, d, right, dual)
                e = sheet["structurePlan"]["entry"]
                self.assertFalse(e["issues"] or e["holes"] or e["marks"] or e["config"]["cut"])
                centers = [w/4, 3*w/4] if w >= 1000 else [w/2]
                self.assertEqual([q["x"] for q in e["plates"]], centers)
                self.assertEqual([k["perUnit"] for k in e["kits"]], [len(centers), len(centers)*5])
                for p in e["plates"]:
                    self.assertEqual((p["v"], p["width"], p["depth"]), (32, 140, 60))
                    self.assertAlmostEqual(p["openingY"]-p["y"], 4)
                    self.assertEqual([v["v"] for v in p["points"]], [18, 18, 48, 48, 56])
                    self.assertEqual([v["x"]-p["x"] for v in p["points"]], [-60, 60, -60, 60, 0])
                    for pt in p["points"]:
                        self.assertEqual(pt["u"], (w-pt["x"] if right else pt["x"])-1.5)
                payload = job()
                payload["parameters"].update(width=w, depth=d)
                payload["materialBom"] = {}
                ae_fixings.apply(payload, sheet, config())
                m = payload["parameters"]["structureMachining"]
                self.assertEqual(m["flatEntry"]["opening"], [100, 40])
                self.assertEqual(m["flatEntry"]["centers"], [[x, round(d-29.6, 4)] for x in centers])
                self.assertFalse({"bottomMarks", "formedEntry"} & m.keys())
                self.assertEqual(e, payload["materialBom"]["structurePlan"]["entry"])
                with self.assertRaisesRegex(Problem, "螺柱方向、密封件待核"):
                    ae_lockcuts.ensure_resolved(payload)

    def test_follow_real_frame_and_block_overlap(self):
        for right in (False, True):
            sheet = self.sheet(right=right)
            core = sheet["structurePlan"]
            base = dict(kind="base", item="frame", front=20, width=599, depth=230, height=100, points=[])
            fixture = {"outfit": {"parts": [base]}}
            for delta in (0, 6):
                base["depth"] = 230+delta
                e = ae_entry.plan(sheet, core, [], fixture)
                self.assertFalse(e["issues"])
                p = e["plates"][0]
                self.assertEqual((p["y"], p["openingY"]), (160+delta, 164+delta))
                self.assertEqual(e["frameWindow"]["rear"]-p["y"]-30, 10)
                for pt, old in zip(p["points"], core["entry"]["plates"][0]["points"]):
                    self.assertAlmostEqual(pt["v"]-old["v"], 56.4-delta)
            base["depth"] = 230
            base["members"] = {"front": "one", "one": {"flange": 50}, "two": {"flange": 54}}
            self.assertEqual(ae_entry.plan(sheet, core, [], fixture)["plates"][0]["y"], 156)
            sheet["rows"].append(dict(id="frame", mountEdition={"moves": {"0": [0, -5, 0, 0, 0, 2]}}))
            self.assertEqual(ae_entry.plan(sheet, core, [], fixture)["plates"][0]["y"], 155)
            base["front"], base["depth"] = 90, 130
            self.assertTrue(ae_entry.plan(sheet, core, [], fixture)["issues"])
            manual = [dict(face="bottom", id="H10", type="circle", u=300, v=18, diameter=5)]
            self.assertTrue(ae_entry.plan(sheet, core, manual, None)["issues"])
            self.assertEqual(ae_entry.plan(sheet, core, [], None)["plates"][0]["v"], 32)

    def test_double_frame_space_only(self):
        sheet = self.sheet(1000, 300, double=True)
        base = dict(kind="base", front=20, width=999, depth=280, height=100, points=[])
        e = ae_entry.plan(sheet, sheet["structurePlan"], [], {"outfit": {"parts": [base]}})
        self.assertEqual(e["issues"], ["双开门带底座仅校核空间，暂不装配。"])
        for p in e["plates"]:
            self.assertEqual((p["y"], p["openingY"]), (210, 214))
            self.assertEqual(e["frameWindow"]["rear"]-p["y"]-30, 10)
            self.assertEqual(p["y"]-30-e["frameWindow"]["front"], 110)
            self.assertFalse(p["issue"])

    def test_stale_and_tampered(self):
        cfg = config()["structure"]["entry"]
        for values in (dict(plates=[{}]), dict(cut=True), dict(revision=2), dict(approved="yes")):
            with self.assertRaises(Problem):
                ae_entry.options(dict(cfg, **values))
        sheet = deepcopy(self.sheet())
        del sheet["flatEntryRule"]
        with self.assertRaises(Problem):
            ae_entry.plan(sheet, sheet["structurePlan"], [], None)
        with self.assertRaises(ValueError):
            flat.verify_floor({"vertices": [[0, 0, 0]]}, dict(opening=[100, 40], steel=1.5, centers=[[300, 220.4]]))
