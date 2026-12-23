"""AE cabinet hinge datums, selection and engineering release checks."""
import copy
import unittest

import test_ae_linkage as fx
import ae_hinges as hinges
import ae_lockcuts
import mount_stud_rule as rules
from workspace_common import Problem


class HingeTests(unittest.TestCase):
    def setUp(self):
        self.library = fx.LinkageTests()
        self.addCleanup(self.library.doCleanups)
        self.library.setUp()
        self.sheet = self.library.sheet

    def test_height_rule_keeps_previous_trial_and_registers_once(self):
        db = self.library.db
        current = hinges.ae_linkage.PROFILE["hingeJointRule"]
        old = copy.deepcopy(current)
        old["revision"] = 1
        old["tiers"][1]["maxHeight"] = old["tiers"][2]["above"] = 1000
        with db:
            db.execute("BEGIN IMMEDIATE")
            rules._register_structure(db, fx.COMPANY, "first", "t1", old, rules.hinge_joint_registered)
            self.assertEqual(rules.hinge_joint_registered(db, fx.COMPANY), old)
            for _ in range(2):
                self.assertEqual(rules.register_hinge_joint(db, fx.COMPANY, "second", "t2"), current)
            versions = db.execute("SELECT revision, actor FROM material_mount_structure "
                                  "WHERE company=? AND family=? ORDER BY revision", (fx.COMPANY, current["family"]))
            self.assertEqual([tuple(r) for r in versions], [(1, "first"), (2, "second")])

    def test_joint_follows_stations_without_forging_weld_approval(self):
        rule = hinges.ae_linkage.PROFILE["hingeJointRule"]
        for h, n in ((599, 2), (600, 3), (1000, 3), (1001, 3), (1200, 3), (1201, 4)):
            sheet = self.sheet(spec=dict(fx.SPEC, height=h))
            layout = hinges.plan(sheet, joint_rule=rule)
            self.assertEqual(layout["count"], n)
            self.assertEqual(layout["joint"]["length"], 25)
            self.assertFalse(layout["joint"]["manual"])
            sheet["hingePlan"] = layout
            for length, gap in ((25, .5), (21.2, 2.4)):
                payload = dict(parameters={})
                settings = dict(hingeTop=57.5, hingeBottom=57.5, tubeLength=length, sides="installed")
                hinges.apply(payload, sheet, settings)
                job = payload["parameters"]["hingeMachining"]
                self.assertEqual(payload["hingeSettings"], settings)
                self.assertEqual(payload["hingePlan"]["joint"]["endGap"], gap)
                self.assertEqual(job["levels"], layout["levels"])
                self.assertEqual(job["tubeCount"], n if length==25 else 0)
                self.assertEqual(bool(job.get("trialSeat")), length==25)
                self.assertNotIn("seated", job)
        with self.assertRaises(Problem):
            hinges.options(dict(hingeTop=57.5, hingeBottom=57.5, tubeLength=26))

    def test_trial_axis_does_not_move_bores_or_reuse_prior_weld_approval(self):
        sheet = self.sheet(spec=dict(fx.SPEC, height=800))
        layout = sheet["hingePlan"]
        self.assertEqual(layout["axis"], dict(revision=2, edge=9.05, front=7.90, previewLimit=90, pending=True))
        self.assertEqual(layout["levels"], [57.5, 400, 742.5])
        self.assertEqual((hinges.FRAME_X, hinges.PITCH), (10.5, 17.5))
        payload = dict(parameters={})
        hinges.apply(payload, sheet)
        self.assertEqual(payload["parameters"]["hingeMachining"]["axis"], layout["axis"])
        self.assertIn("试装待核", hinges.describe(layout))
        trial = self.with_tubes(1)
        historical = copy.deepcopy(trial["hingePlan"])
        historical.pop("axis")
        before = hinges.review(historical, trial["spec"], {})
        latest = hinges.review(trial["hingePlan"], trial["spec"], {}, dict(confirmed=before["check"]))
        self.assertFalse(latest["confirmed"])
        self.assertNotIn("axis", before)
        with self.assertRaisesRegex(ValueError, "转轴"):
            hinges.verify_mesh(dict(parts=[], hinge=[9.1, 8.5, 0]), dict(payload["parameters"],
                               configuration={"kind": "single"}))

    def test_new_side_policy_middle_and_legacy(self):
        sheet = self.sheet(spec=dict(fx.SPEC, height=800))
        old = hinges.plan(sheet)
        self.assertNotIn("sides", old)
        self.assertEqual(old["version"], 1)
        option = dict(hingeTop=57.5, hingeBottom=57.5, sides="installed", middle=[365])
        layout = hinges.plan(sheet, option)
        self.assertEqual((layout["version"], layout["sides"]), (2, "installed"))
        self.assertEqual(layout["levels"], [57.5, 365, 742.5])
        for side in ("both", "none"):
            self.assertEqual(hinges.plan(sheet, dict(option, sides=side))["levels"], layout["levels"])
        self.assertIn("60 mm", hinges.plan(sheet, dict(option, middle=[100]))["issue"])
        with self.assertRaises(Problem):
            hinges.plan(sheet, dict(option, sides="unknown"))

    def test_sales_trial_preserves_spacing_and_survives_edit_before_first_model(self):
        fields = dict(fx.SPEC, kind="cabinet", material="SECC", quantity=1, unit="台", doorHinge="right",
                      height=1100)
        line = dict(fields={}, key=self.library.key, name="AE-101")
        with self.library.db:
            self.library.db.execute("BEGIN")
            sheet = fx.quotes.compute(self.library.db, fx.COMPANY, "test", line, fields,
                                      {"steps": [fx.step(hingeTop=75, hingeBottom=65)]})
        snapshot = copy.deepcopy(sheet)
        fields["materialBom"] = sheet
        draft = fx.quotes.engineering_revision(self.library.db, fx.COMPANY, self.library.key,
                                              fields, fields, [], "a", None)
        for doc in (sheet, draft):
            plan = doc["hingePlan"]
            self.assertEqual((plan["version"], plan["sides"], plan["top"], plan["bottom"]),
                             (2, "installed", 75, 65))
            self.assertEqual(doc["lockPlan"][0]["holes"], [])
            self.assertFalse(doc["fixingPlan"]["settings"]["ring"]["drill"])
            self.assertEqual(doc["fixingPlan"]["holes"], [])
        self.assertEqual(sheet, snapshot)

    def test_unselected_mounting_kits_keep_trial_settings_for_later_additions(self):
        fields = dict(fx.SPEC, kind="cabinet", material="SECC", quantity=1, unit="台", doorHinge="left")
        line = dict(fields={}, key=self.library.key, name="AE-101")
        with self.library.db:
            self.library.db.execute("BEGIN")
            sheet = fx.quotes.compute(self.library.db, fx.COMPANY, "test", line, fields, {})
        self.assertNotIn("fixingPlan", sheet)
        settings = sheet["linkage"]["settings"]["fixing"]
        self.assertFalse(settings["wall"]["drill"])
        self.assertFalse(settings["ring"]["drill"])
        self.assertFalse(settings["outfit"]["base"]["drill"])

    def test_each_leaf_at_thresholds_and_old_sales_selection(self):
        for model, multiplier in ((fx.SPEC, 1), (fx.DOUBLE, 2)):
            for height, per_door in ((599, 2), (600, 3), (1000, 3), (1001, 3), (1200, 3), (1201, 4)):
                spec = dict(model, height=height)
                with self.subTest(height=height, model=spec["model"]):
                    sheet = self.sheet(spec=spec, units=3)
                    row = fx.by_code(sheet, hinges.HINGE)
                    plan = sheet["hingePlan"]
                    self.assertEqual(row["quantity"], per_door*multiplier*3)
                    self.assertEqual(plan["count"], row["perUnit"])
                    self.assertEqual(len(plan["levels"]), per_door)
                    self.assertEqual((plan["levels"][0], plan["levels"][-1]), (57.5, height-57.5))
                    sales = fx.wb.standard_parts(dict(spec, kind="cabinet"))
                    self.assertEqual([r["perUnit"] for r in sales if r["code"] == hinges.HINGE], [plan["count"]])

    def test_user_quantity_and_changed_spacing_keep_original_prices(self):
        key = fx.by_code(self.sheet(), hinges.HINGE)["id"]
        qty = dict(type="quantity", id=key, qty=4, reason="保留原配")
        original = self.sheet(qty)
        sheet = self.sheet(qty, fx.step(hingeTop=80, hingeBottom=65), save=True)
        self.assertEqual(sheet["hingePlan"]["levels"], [65, 1020])
        self.assertEqual(sheet["total"], original["total"])
        self.assertEqual(fx.by_code(sheet, hinges.HINGE)["quantity"], 4)
        self.assertEqual(fx.by_code(sheet, hinges.HINGE)["price"], fx.by_code(original, hinges.HINGE)["price"])
        self.assertEqual(self.sheet(dict(qty, type="remove"))["hingePlan"]["levels"], [])
        asymmetric = self.sheet(dict(qty, qty=5))
        self.assertIn("对称", asymmetric["hingePlan"]["issue"])
        with self.assertRaises(Problem):
            hinges.apply({"parameters": {}}, asymmetric)

    def test_position_only_edits_use_frozen_rows_and_recalculate_centres(self):
        # An older or explicitly configured 1100 mm double door may still have four sets per leaf.
        key = fx.by_code(self.sheet(), hinges.HINGE)["id"]
        original = self.sheet(dict(type="quantity", id=key, qty=8, reason="保留原配"), save=True)
        snapshot = copy.deepcopy(original)
        fields = dict(fx.DOUBLE, material="SECC", kind="cabinet", quantity=1, unit="台", materialBom=original)
        adjusted = fx.quotes.engineering_revision(self.library.db, fx.COMPANY, self.library.key, fields,
                                                 fields, [], "a", None,
                                                 hinge_settings=dict(hingeTop=80, hingeBottom=65))
        self.assertEqual(adjusted["hingePlan"]["levels"], [65, 383.333333, 701.666667, 1020])
        self.assertEqual(adjusted["total"], original["total"])
        self.assertEqual(adjusted["rows"], original["rows"])
        self.assertEqual(snapshot, original)
        self.assertNotIn("price", fx.by_code(fx.quotes.for_technical(adjusted), hinges.HINGE))

    def with_tubes(self, qty):
        sheet = self.sheet()
        item = dict(fx.by_code(sheet, hinges.HINGE), code=hinges.TUBE, id="tube",
                    modelCode="AE-PUR-"+hinges.TUBE, perUnit=qty, quantity=qty)
        sheet["rows"].append(item)
        sheet["hingePlan"] = hinges.plan(sheet)
        return sheet

    def test_only_technical_confirmation_allows_seated_tubes_no_door_slots(self):
        sheet = self.with_tubes(2)
        stock = dict(door=dict(thickness=2))
        pending = dict(parameters={}, sheetStock=stock, materialBom=sheet)
        hinges.apply(pending, sheet, initial=True)
        self.assertNotIn("hingeMachining", pending["parameters"])
        with self.assertRaises(Problem):
            ae_lockcuts.ensure_resolved(pending)
        with self.assertRaises(Problem):
            hinges.apply(dict(parameters={}), sheet)
        accepted = dict(pending["hingeSettings"], confirmed=pending["hingePlan"]["check"])
        approved = dict(parameters={"holes": []}, sheetStock=stock, materialBom=sheet)
        hinges.apply(approved, sheet, accepted)
        ae_lockcuts.ensure_resolved(approved)
        tooling = approved["parameters"]["hingeMachining"]
        self.assertEqual(approved["parameters"]["holes"], [])
        self.assertTrue(tooling["seated"])
        self.assertEqual(tooling["tubeCount"], 2)
        self.assertTrue(approved["materialBom"]["hingePlan"]["confirmed"])
        self.assertNotIn("confirmed", sheet["hingePlan"])
        for changed, override, material in [
            (sheet, dict(accepted, hingeTop=65), stock),
            (sheet, accepted, {"door": {"thickness": 1.5}}),
            (self.with_tubes(1), accepted, stock),
            (dict(sheet, spec=dict(sheet["spec"], height=1101)), accepted, stock)
        ]:
            with self.assertRaises(Problem):
                hinges.apply(dict(parameters={}, sheetStock=material), changed, override)

    def test_no_implicit_purchase_and_guard_against_impossible_spacing(self):
        sheet = self.sheet()
        request = dict(parameters={})
        hinges.apply(request, sheet)
        self.assertEqual(request["parameters"]["hingeMachining"]["tubeCount"], 0)
        self.assertNotIn("seated", request["parameters"]["hingeMachining"])
        with self.assertRaises(Problem):
            hinges.apply(dict(parameters={}), self.with_tubes(9))
        with self.assertRaises(Problem):
            hinges.apply(dict(parameters={}), sheet, dict(hingeBottom=500, hingeTop=500))
        with self.assertRaises(Problem):
            hinges.options(dict(hingeBottom=29, hingeTop=55))
        unlinked = dict(parameters={})
        hinges.apply(unlinked, {})
        self.assertEqual(unlinked, {"parameters": {}})

    def test_mesh_rejects_wrong_tube_or_missing_back_of_bore(self):
        data = dict(width=600, configuration=dict(kind="single"), hingeMachining=dict(levels=[65, 700], tubeCount=1))
        tubes = [dict(id="hinge_"+str(i), group="door", bounds=[[0,0,z-r],[0,0,z+r]])
                 for i,(z,r) in enumerate([(65,12.5),(700,10.6)])]
        rims = [[x+dx,y,h+d+dz] for h in (65,700) for x in (10.5,589.5) for y in (20,21.5)
                for d in (-8.75,8.75) for dx,dz in [(2.5,0),(-2.5,0),(0,2.5),(0,-2.5)]]
        model = dict(parts=tubes+[dict(id="wrap", thickness=1.5, vertices=rims)])
        hinges.verify_mesh(model, data)
        with self.assertRaises(ValueError):
            hinges.verify_mesh(model, dict(data, hingeMachining=dict(levels=[65,700],tubeCount=0)))
        rims.pop()
        with self.assertRaises(ValueError):
            hinges.verify_mesh(model, data)
