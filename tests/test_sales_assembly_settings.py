"""Sales handoff settings, with real AE defaults and no business records or CAD jobs."""
from copy import deepcopy
import unittest

import ae_controls as controls
import ae_fixings
import ae_outfit
import ae_panels
import ae_sales
from workspace_common import Problem


SPEC = dict(model="AE-202", hinge="both", width=1000, depth=500, height=1800)
WINDOWS = controls.AE_PROFILE["baseWindowRule"]
ROLES = dict(lift=controls.LIFT["code"], stay=controls.STAY["code"],
             lamp=controls.CATALOG["lamp"], sensor=controls.CATALOG["sensor"],
             strip=controls.AE_PROFILE["doorStripRule"]["code"])
CODES = dict(ROLES, **ae_outfit.CODES, wall=ae_fixings.WALL[0])


def sale(choices, spec=SPEC):
    items, rows = {}, []
    for key, (n, side) in choices.items():
        item = items[key] = dict(assemblyChoice=side, assemblyCount=n)
        if key in ROLES:
            item["assemblyRole"] = key
        rows.append(dict(id=key, name=key, code=CODES[key], depth=0, perUnit=n, unit="件"))
    fixing = ae_sales.settings(rows, items, spec, ae_fixings.trial_settings(), WINDOWS)
    sheet = dict(spec=spec, rows=rows, baseWindowRule=WINDOWS,
                 linkage=dict(settings=dict(fixing=deepcopy(fixing))))
    if "structure" in fixing:
        sheet["structurePlan"] = dict(config=fixing["structure"])
    if any(k in choices for k in ("wall", "base")):
        sheet["fixingPlan"] = dict(settings=deepcopy(fixing))
    return sheet, items


def resolve(choices, prior=None, fixing=None, spec=SPEC):
    sheet, items = sale(choices, spec)
    untouched = deepcopy((sheet, prior, fixing, items))
    result = ae_sales.engineering_settings(sheet, prior, fixing, items, spec)
    assert (sheet, prior, fixing, items) == untouched
    return result


class SalesPlacementSettingsTests(unittest.TestCase):
    def test_partial_settings_do_not_reset_door_cuts_or_bill_an_automatic_row(self):
        previous, _ = sale(dict(sensor=(1, "right")))
        previous["rows"][0]["standard"] = True
        core = previous["structurePlan"]["config"]
        core["panels"] = deepcopy(ae_panels.DEFAULT)
        core["panels"]["lock"]["cut"] = False
        core["panels"]["approved"] = "b" * 64
        cfg = ae_fixings.trial_settings()
        cfg["structure"] = dict(ae_sales.ae_structure.DEFAULT, lip=16)
        self.assertEqual(ae_sales.engineering_roles(previous, cfg), {})
        result = resolve(dict(sensor=(1, "right")), previous, cfg)
        self.assertEqual(result["structure"]["panels"], core["panels"])
        self.assertEqual(result["structure"]["lip"], 16)

    def test_a_duplicate_quoted_role_must_not_disappear_in_a_dictionary(self):
        previous, _ = sale(dict(lift=(1, "left")))
        previous["rows"].append(dict(previous["rows"][0], id="other"))
        with self.assertRaises(Problem) as error:
            ae_sales.engineering_roles(previous, None)
        self.assertEqual(error.exception.status, 409)

    def test_missing_sections_inherit_sales_choices_and_explicit_positions_win(self):
        choices = dict(lift=(1, "left"), sensor=(1, "right"), lamp=(1, "rail"),
                       stay=(2, "bottom:top"), strip=(2, 3), wall=(4, "horizontal"))
        previous, _ = sale(choices)
        previous["rows"].append(dict(previous["rows"][0], depth=1, id="follower"))
        for fixing in (None, ae_fixings.trial_settings()):
            retained = ae_sales.engineering_roles(previous, fixing)
            self.assertEqual(retained, dict(lift=1, sensor=1, lamp=1, stay=2, strip=2))
            cfg = resolve(choices, previous, fixing)
            self.assertEqual(cfg["wallDirection"], "horizontal")
            core = cfg["structure"]
            self.assertEqual(core["panels"]["strips"]["rows"], [[3], [3]])
            self.assertEqual(core["controls"]["light"]["mount"], "rail")
            right, left = core["controls"]["leaves"]
            self.assertTrue(right["sensor"] and left["lift"] and right["stopBottom"] and left["stopTop"])
            self.assertFalse(right["lift"] or left["sensor"] or right["stopTop"] or left["stopBottom"])
        cfg["wallDirection"] = "vertical"
        core["panels"]["strips"]["rows"] = [[5], [1]]
        core["panels"]["lock"]["cut"] = False
        core["controls"]["light"].update(mount="strip", offset=6)
        right.update(sensor=False)
        left.update(sensor=True, sense=174)
        self.assertEqual(resolve(choices, previous, cfg), cfg)

    def test_explicit_removal_keeps_other_seats_and_no_unrelated_approvals_change(self):
        choices = dict(lift=(2, "both"), lamp=(1, "rail"), sensor=(1, "left"), strip=(2, 0))
        previous, _ = sale(choices)
        cfg = resolve(choices)
        devices = cfg["structure"]["controls"]
        for leaf in devices["leaves"]:
            leaf.update(lift=False, liftR1=False)
        devices["light"]["enabled"] = False
        panels = cfg["structure"]["panels"]
        del panels["strips"]
        panels["lock"]["cut"] = False
        panels["approved"] = "x" * 64
        self.assertEqual(ae_sales.engineering_roles(previous, cfg), dict(sensor=1))
        result = resolve(dict(sensor=(1, "left")), previous, cfg)
        self.assertEqual(result, cfg)
        self.assertEqual(ae_sales.engineering_roles(previous, result), dict(sensor=1))

    def test_current_sale_drops_old_devices_even_if_an_old_draft_still_has_them(self):
        choices = dict(stay=(3, "both:top"), lift=(2, "both"), sensor=(2, "both"),
                       strip=(2, 2), lamp=(1, "weld"))
        previous, _ = sale(choices)
        cfg = resolve(choices)
        core = cfg["structure"]
        core["panels"]["lock"]["cut"] = False
        core["controls"]["approved"] = "a" * 64
        core["controls"]["leaves"][0]["sense"] = 173
        result = resolve(dict(sensor=(2, "both")), previous, cfg)
        self.assertEqual(ae_sales.engineering_roles(previous, result), dict(sensor=2))
        self.assertNotIn("approved", result["structure"]["controls"])
        self.assertEqual(result["structure"]["controls"]["leaves"][0]["sense"], 173)
        self.assertFalse(result["structure"]["panels"]["lock"]["cut"])
        self.assertNotIn("strips", result["structure"]["panels"])

    def test_partial_quantities_require_a_sales_decision(self):
        choices = dict(stay=(4, "both"), lift=(2, "both"), sensor=(2, "both"), strip=(2, 1))
        previous, _ = sale(choices)
        for key in choices:
            with self.subTest(key=key):
                cfg = resolve(choices)
                if key == "strip":
                    cfg["structure"]["panels"]["strips"]["rows"][0].clear()
                else:
                    first = cfg["structure"]["controls"]["leaves"][0]
                    first.update({"stay": dict(stopTop=False), "lift": dict(lift=False, liftR1=False),
                                  "sensor": dict(sensor=False)}[key])
                with self.assertRaises(Problem) as error:
                    ae_sales.engineering_roles(previous, ae_fixings.options(cfg))
                self.assertEqual(error.exception.status, 409)
                self.assertIn(key, error.exception.message)
                self.assertIn("每台", error.exception.message)

    def test_solid_base_then_more_and_fewer_covers_and_removal(self):
        single = dict(SPEC, model="AE-101", hinge="right", width=600, depth=250)
        for spec in (single, SPEC):
            with self.subTest(model=spec["model"]):
                plain = dict(base=(1, "standard"))
                covered = dict(plain, cover=(2, "left"))
                prior, _ = sale(plain, spec)
                cfg = resolve(plain, prior, ae_fixings.trial_settings(), spec)
                self.assertEqual(cfg["outfit"]["windows"], [])
                cfg = resolve(covered, prior, cfg, spec)
                self.assertEqual([x["side"] for x in cfg["outfit"]["windows"]], ["left", "front"])
                prior, _ = sale(covered, spec)
                cfg["outfit"]["approved"] = "a" * 64
                cfg["outfit"]["slope"]["along"] = 2
                self.assertEqual(resolve(plain, prior, cfg, spec)["outfit"]["windows"], [])
                empty = resolve({}, prior, cfg, spec)["outfit"]
                self.assertFalse(set(empty) & {"windows", "baseDepth", "heightOverride", "approved", "windowOrder"})
                self.assertFalse(empty["base"]["drill"])
                self.assertEqual(empty["slope"]["along"], 2)

    def test_resize_repositions_only_centred_axes_and_invalidates_old_approval(self):
        choices = dict(base=(1, "standard"), cover=(3, "left"))
        previous, _ = sale(choices)
        cfg = resolve(choices)
        left, front, back = cfg["outfit"]["windows"]
        front.update(v=61, height=42)
        back.update(u=317, width=125, automatic=True)
        cfg["outfit"]["height"] = 140
        cfg["outfit"]["heightOverride"] = True
        cfg["outfit"]["approved"] = "a" * 64
        cfg["outfit"]["base"].update(across=3, drill=False)
        panel = deepcopy(ae_panels.DEFAULT)
        panel["lock"]["cut"] = False
        panel["approved"] = "x" * 64
        cfg["structure"] = dict(ae_sales.ae_structure.DEFAULT, panels=panel)
        result = resolve(choices, previous, cfg, dict(SPEC, width=850, depth=420))
        self.assertEqual(result["outfit"]["windows"],
                         [dict(left, u=200, v=70), dict(front, u=424.5), dict(back, v=70)])
        self.assertNotIn("approved", result["outfit"])
        self.assertEqual(result["outfit"]["base"], cfg["outfit"]["base"])
        self.assertEqual(result["structure"]["panels"], panel)

    def test_explicit_base_depth_stays_fixed_and_custom_window_is_not_recentred(self):
        choices = dict(base=(1, "back:260@120"), cover=(1, "right"))
        previous, _ = sale(choices)
        cfg = resolve(choices, previous, ae_fixings.trial_settings(), dict(SPEC, depth=580))
        self.assertEqual(cfg["outfit"]["baseDepth"], dict(anchor="back", depth=260))
        self.assertEqual(cfg["outfit"]["windows"][0], dict(side="right", u=130, v=60, width=150, height=50))
        cfg["outfit"]["windows"][0]["u"] = 111
        cfg["outfit"]["approved"] = "c" * 64
        self.assertEqual(resolve(choices, previous, cfg), cfg)

    def test_legacy_base_without_registered_rule_keeps_native_cutouts(self):
        sheet, items = sale(dict(base=(1, "standard")))
        del sheet["baseWindowRule"]
        del sheet["fixingPlan"]["settings"]["outfit"]["windows"]
        del sheet["linkage"]["settings"]["fixing"]["outfit"]["windows"]
        cfg = ae_sales.engineering_settings(sheet, sheet, None, items, SPEC)
        self.assertNotIn("windows", cfg["outfit"])


if __name__ == "__main__":
    unittest.main()
