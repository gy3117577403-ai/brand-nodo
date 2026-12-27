"""Fixed brace drawings share the V1 pair. All cases use a disposable catalog."""
import unittest

import test_ae_linkage as fixtures
import test_ae_lockcuts as examples
import test_ae_panels as panels
import test_ae_controls as controls
import ae_delivery
import ae_panels
import engineering_drawings
import mount_stud_rule as rules
from workspace_common import Problem


C = "FJ.WJJ.940(SUS304)"
Z = "FJ.WJJ.940(SUS)"


class BraceVariantTests(unittest.TestCase):
    def setUp(self):
        lib = self.lib = fixtures.LinkageTests()
        self.addCleanup(lib.doCleanups)
        lib.setUp()
        with lib.db:
            lib.db.execute("BEGIN IMMEDIATE")
            examples.enable_models(lib.db)
            for register in (rules.register_door_brace, rules.register_lock_brace, rules.register_door_strip):
                register(lib.db, fixtures.COMPANY, "test", "2026")

    def sheet(self, code, hand="left", kind="MS821", height=1000, end=30, seam=None, disabled=False, **spec_changes):
        dual = hand == "both"
        spec = dict(fixtures.DOUBLE if dual else fixtures.SPEC, height=height,
                    width=1000 if dual else 600, hinge=hand, **spec_changes)
        choice = panels.choose(kind, count=2 if kind=="MS813" else 1, followAssembly=True, cut=False)
        choice["id"] = spec["model"]
        panel = choice["settings"]["fixing"]["structure"]["panels"]
        panel.update(brace={"inset":31, "end":end}, strips={"revision":1, "rows":[[-7]] * (2 if dual else 1)})
        if seam is not None:
            panel["brace"]["seam"] = seam
        if code:
            panel.update(braceRevision=1, braceVariant=code, braceDisabled=disabled)
        return self.lib.sheet(choice, spec=spec)

    def test_drawing_owns_existing_pair_and_strip_datums(self):
        for hand in ("left", "right", "both"):
            stock = self.sheet(None, hand)
            for code, count, first, bore, seat in ((C, 35, 45, 6, 17), (Z, 37, 20, 6.5, 15)):
                with self.subTest(code=code, hand=hand):
                    sheet = self.sheet(code, hand)
                    panel = panels.work(sheet)
                    self.assertFalse(panel["issues"])
                    self.assertEqual(sheet["lockPlan"], stock["lockPlan"])
                    b = panel["brace"]
                    self.assertEqual(b["perUnit"], 4 if hand=="both" else 2)
                    self.assertEqual((b["variant"], b["length"], b["count"], b["first"], b["endBore"]),
                                     (code, 940, count, first, bore))
                    self.assertEqual((b["inset"], b["seam"]), (31, 66))
                    strips = panel["strips"]
                    self.assertEqual(strips["seat"], seat)
                    self.assertEqual(strips["perUnit"], b["perUnit"]//2)
                    for point in strips["points"]:
                        self.assertEqual(point["z"]+3, b["end"]+first+(point["row"]-1)*25)
                    self.assertIn(code, ae_panels.describe(panel))
            self.assertNotIn("variant", panels.work(stock)["brace"])

    def test_lock_collision_tracks_asymmetric_foot(self):
        for hand in ("left", "right", "both"):
            self.assertFalse(self.sheet(C, hand, "MS813")["warnings"])
            conflict = self.sheet(Z, hand, "MS813")
            self.assertTrue(all("68 mm" in g["issue"] for g in conflict["lockPlan"]))
            self.assertIn("MS813", panels.work(conflict)["issues"][0])
            moved = self.sheet(Z, hand, "MS813", seam=74)
            self.assertFalse(moved["warnings"])
            self.assertTrue(all(g["edge"] == 55 for g in moved["lockPlan"]))
            self.assertTrue(self.sheet(Z, hand, "MS821", seam=55)["warnings"])

    def test_revision_fit_suspension_and_restore(self):
        for invalid in (dict(braceVariant=C), dict(braceRevision=1,braceVariant="940"),
                        dict(braceRevision=True,braceVariant=Z), dict(braceRevision=2,braceVariant=C)):
            with self.assertRaises(Problem):
                ae_panels.options(dict(ae_panels.DEFAULT, **invalid))
        conflict = self.sheet(C, height=800)
        self.assertIn("940", panels.work(conflict)["issues"][0])
        with self.assertRaisesRegex(Problem, "940"):
            ae_panels.apply(panels.job(), conflict, conflict["structurePlan"], False)
        saved = self.sheet(C, height=800, disabled=True)
        panel = panels.work(saved)
        self.assertFalse(panel["issues"])
        self.assertEqual(panel["config"]["braceVariant"], C)
        self.assertEqual(panel["brace"]["perUnit"], 0)
        self.assertNotIn("strips", panel)
        self.assertNotIn("profile", panel["brace"])
        self.assertFalse(panels.work(self.sheet(C, height=1200, end=130))["issues"])
        key = self.sheet(C)
        del key["structurePlan"]["doorBraceRule"], key["doorBraceRule"]
        with self.assertRaisesRegex(Problem, "未匹配弯角件"):
            ae_panels.plan(key,key["structurePlan"])

    def test_z_foot_covers_additional_hole_and_stay_is_trial_only(self):
        for code, hit in ((C, False), (Z, True)):
            sheet = self.sheet(code)
            core = sheet["structurePlan"]
            hole = dict(id="H1", face="door", type="circle", u=48, v=420, diameter=3)
            result = ae_panels.plan(sheet, core, [hole])
            self.assertEqual(any("H1" in issue for issue in result["issues"]), hit)
            sheet["stayRule"] = controls.ctl.STAY
            sheet["hingePlan"] = {"axis":{"edge":9.05,"front":7.9,"previewLimit":90}}
            core["config"]["controls"] = controls.config(
                single=True, sensor=False, lift=False, light={"enabled":False}, stopR1=True,
                pinStop=True, low=False, **controls.ctl.stay_coordinates(controls.ctl.STAY))["structure"]["controls"]
            result = controls.ctl.plan(sheet, core, [], [], [])
            self.assertEqual(any("相差 2 mm" in t for t in result["notes"]), hit)
            self.assertFalse(any("沿高度错开" in t for t in result["notes"]))
            core["panels"]["brace"]["end"] = 130
            result = controls.ctl.plan(sheet, core, [], [], [])
            self.assertTrue(any("沿高度错开" in t for t in result["notes"]))

    def test_revision_stock_bill_and_drawing_hold(self):
        for code, gauge, grade, kg in ((C,2,"SUS304",None),(Z,1.5,None,.38)):
            sheet = self.sheet(code)
            core = sheet["structurePlan"]
            payload = dict(parameters=dict(holes=[], structureMachining={}, revision="V02"),
                           sheetStock={"brace":{"thickness":1.25, "category":"cold_rolled"}})
            ae_panels.apply(payload, sheet, core, False)
            p = payload["parameters"]
            self.assertEqual(p["structureMachining"]["brace"]["variant"], code)
            self.assertEqual(p["structureMachining"]["brace"]["profile"]["code"], code)
            self.assertEqual(p["thickness"]["parts"]["brace"], gauge)
            material = p["materials"]["parts"]["brace"]
            self.assertEqual((material["category"],material.get("grade")), ("stainless", grade))
            self.assertEqual(payload["sheetStock"]["brace"]["thickness"], 1.25)
            with self.assertRaisesRegex(Problem, "暂停加工"):
                engineering_drawings.start(None, None, 2, True, None, None, payload, True)
            payload["materialBom"] = dict(spec=sheet["spec"], units=3, rows=[], revision=2,
                                           structurePlan={"panels":core["panels"]})
            parts = [dict(id="brace_"+hand, code=code, name="弯角件", group="door",
                          bounds=[[0,0,30],[12,15,970]], volume=10000, thickness=gauge, material=material)
                     for hand in ("left","right")]
            bill = ae_delivery.build_bill(payload, {"parts":parts}, {"placements":[], "issues":[]})
            row, = bill["rows"]
            self.assertEqual((row["code"],row["per"],row["total"],row["unit"]), (code,2,6,"根"))
            self.assertEqual((row.get("unitKg"), row.get("cabinetKg")), (kg, .76 if kg else None))
            parts[1]["code"] = "FJ.WJJ.940"
            with self.assertRaisesRegex(ValueError, "弯角件图号"):
                ae_delivery.build_bill(payload, {"parts":parts}, {"placements":[], "issues":[]})

    def test_pending_side_cuts_do_not_discard_the_fixed_rail_or_emit_unapproved_holes(self):
        for code in (C, Z):
            sheet = self.sheet(code, hand="both", depth=300)
            core = sheet["structurePlan"]
            cfg = core["config"]["panels"]
            cfg["vents"] = panels.side_filters(height=1000)
            def preview():
                payload = dict(parameters=dict(holes=[], structureMachining={}))
                with panels.checks.checking(sheet["spec"], {"holes":[]}, model=True):
                    ae_panels.apply(payload, sheet, core, False)
                params = payload["parameters"]
                self.assertEqual(params["structureMachining"]["brace"]["variant"], code)
                self.assertEqual(params["structureMachining"]["strips"]["perUnit"], 2)
                return params["holes"]
            self.assertEqual(preview(), [])
            self.assertEqual(len(core["panels"]["pending"]), 2)
            cfg["approved"] = core["panels"]["check"]
            self.assertEqual(len(preview()), 10)
            cfg["vents"] = []
            self.assertEqual(preview(), [])
