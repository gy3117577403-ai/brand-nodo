"""AE sales/engineering contract. No price or model database required."""
import unittest

import ae_controls
import ae_fixings
import ae_sales
import quote_bom


class SalesAssemblyTests(unittest.TestCase):
    def test_only_saved_rules_backfill_old_packets(self):
        rules = {k: {"revision": n} for n, k in enumerate(quote_bom.CAD_RULES, 1)}
        old = {"structurePlan": dict(rules, privateTag="no"), "studRule": {"revision": 99}}
        filled = quote_bom.with_frozen_rules(old)
        self.assertEqual(filled["studRule"], {"revision": 99})
        self.assertEqual(filled["lockBraceRule"], rules["lockBraceRule"])
        self.assertNotIn("privateTag", filled)
        self.assertNotIn("earthRule", old)

    def test_control_devices_have_one_owner_per_cabinet(self):
        for model, hinge, n in (("AE-101", "left", 1), ("AE-101", "right", 1), ("AE-202", "both", 2)):
            with self.subTest(model=model, hinge=hinge):
                spec = dict(model=model, depth=250, width=1000, hinge=hinge)
                items = {"lamp": dict(assemblyRole="lamp", assemblyCount=1),
                         "sensor": dict(assemblyRole="sensor", assemblyCount=n)}
                rows = [dict(id=k, depth=0, code=ae_controls.CATALOG[k], name=k, perUnit=v["assemblyCount"])
                        for k, v in items.items()]
                cfg = ae_sales.settings(rows, items, spec, ae_fixings.trial_settings(), None)
                config = cfg["structure"]["controls"]
                self.assertTrue(config["light"]["enabled"])
                self.assertEqual(len(config["leaves"]), n)
                self.assertTrue(all(v["sensor"] and v["fit"] == "jp" for v in config["leaves"]))
                self.assertEqual(list(quote_bom.manual_roots({"rows": rows})), [])
                kits = [dict(name=k, code=ae_controls.CATALOG[k], perUnit=v["assemblyCount"])
                        for k,v in items.items()]
                sheet = dict(rows=rows, structurePlan=dict(controls=dict(kits=kits)), warnings=[])
                ae_sales.bind(sheet, items)
                self.assertFalse(sheet["warnings"])
                self.assertEqual([r["assemblyKit"] for r in rows], ["lamp","sensor"])
                kits[0]["perUnit"] = 2
                ae_sales.bind(sheet, items)
                self.assertEqual(len(sheet["warnings"]), 1)

    def test_cover_creates_one_opening_and_removal_restores_solid_base(self):
        spec = dict(model="AE-202", depth=500, width=1000)
        items = {"base": {}, "cover": {"assemblyChoice": "left"}}
        rows = [dict(id=k, depth=0, code=ae_sales.ae_outfit.CODES[k], perUnit=1) for k in items]
        rule = dict(sides=["front","back","left","right"], width=120, height=40)
        def cuts(count):
            return ae_sales.settings(rows[:count], items, spec, ae_fixings.trial_settings(), rule)["outfit"]["windows"]
        self.assertEqual(cuts(2), [dict(side="left", u=240, v=50, width=120, height=40)])
        self.assertEqual(cuts(1), [])
