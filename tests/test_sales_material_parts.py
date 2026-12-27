"""Use the shipped cost rules in isolated memory. No business database or CAD state."""
import json
import sqlite3
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import price_library
import sales_material_parts as parts


A3 = "accessory-rate-1"
A4 = "accessory-rate-2"
CABLE = "accessory-model-25"
GLASS = "accessory-rate-82471280"


class MaterialPartsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = sqlite3.connect(":memory:")
        cls.addClassCleanup(cls.db.close)
        cls.db.executescript(price_library.SCHEMA)
        cls.db.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf-8"))

    def setUp(self):
        self.addCleanup(self.db.rollback)
        self.library = json.loads(self.db.execute("SELECT payload FROM material_cost_library").fetchone()[0])

    def save(self):
        self.db.execute("UPDATE material_cost_library SET payload=?", (json.dumps(self.library),))

    def rule(self, number):
        return next(r for r in self.library["rules"] if r["id"] == number)

    def row(self, key, count=1, **fields):
        selection = dict(id=key, perUnit=count)
        return parts.calculate(self.db, "nodo", dict(fields, catalogParts={"accessory": [selection]}))[0]

    def missing(self, row, message):
        self.assertIsNone(row["amount"])
        self.assertFalse(row["reference"])
        self.assertIn(message, row["issue"])

    def test_current_catalogue_overrides_old_group_but_never_identity_quantity_or_company(self):
        pick = dict(id=A4, perUnit=2, name="A4 资料盒", price=9000)
        old = dict(catalogParts={"auxiliary": [pick]})
        row, = parts.calculate(self.db, "nodo", old)
        self.assertEqual((row["ruleId"], row["quantity"], row["amount"]), (19, 2, 13.58))
        self.assertEqual(parts.calculate(self.db, "other", old), [])
        linked = dict(pick, linked=True, kind="auxiliary", total=10)
        mixed = dict(old, salesAssembly=dict(standard=[linked]))
        self.assertEqual(parts.calculate(self.db, "nodo", mixed), [row])
        for changed in (dict(code="different"), dict(version=9876), dict(modelVersion=9876)):
            mismatch = dict(catalogParts={"auxiliary": [dict(pick, **changed)]})
            self.missing(parts.calculate(self.db, "nodo", mismatch)[0], "不符")
        self.db.execute("UPDATE price_catalog SET kind='auxiliary' WHERE id=?", (A4,))
        self.assertEqual(parts.calculate(self.db, "nodo", dict(catalogParts={"accessory": [pick]})), [])
        self.assertEqual(parts.calculate(self.db, "nodo", mixed), [])

    def test_each_id_once_per_cabinet_ignores_purchase_and_client_prices(self):
        standard = dict(id=A4, kind="accessory", perUnit=2, total=8, unit="件", name="A4 资料盒")
        purchased = dict(id="auxiliary-1", kind="auxiliary", perUnit=10)
        fields = dict(quantity=4, salesAssembly=dict(standard=[standard, purchased]),
                      catalogParts=dict(accessory=[dict(standard, price=9000, costRule={"rule": 10})],
                                        auxiliary=[purchased]), costLibrary={"rules": []})
        row, = parts.calculate(self.db, "nodo", fields)
        self.assertEqual((row["id"], row["quantity"], row["ruleId"]), (A4, 2, 19))
        self.assertEqual((row["weight"], row["amount"]), (3.23282625, 13.58))
        self.assertEqual((row["density"], row["unitPrice"]), (7.85, 4.2))
        self.assertEqual(row["weightFormula"],
                         "密度 7.85 g/cm³，每件 323 × 425 × 1.5 × 7.85 × 0.000001 = 1.616413125 kg")
        self.assertTrue(row["reference"])
        self.assertNotIn("issue", row)
        self.assertIn("13.58 元", row["formula"])
        self.assertEqual(parts.calculate(self.db, "nodo", dict(catalogParts={"auxiliary": [purchased]})), [])
        self.missing(parts.calculate(self.db, "other", fields)[0], "档案")

    def test_cable_each_piece_is_one_rod_actual_width_no_labour(self):
        for key in (CABLE, "accessory-rate-82100410"):
            row = self.row(key, 2, width="300", quantity=12)
            self.assertEqual((row["weight"], row["amount"]), (0.22547712, 0.94))
            self.assertIn("柜宽 300 mm", row["formula"])
            self.assertIn("有效长 300 − 113 = 187 mm", row["weightFormula"])
            self.assertIn("每" + row["unit"] + " 187 × 38.4 × 2 × 7.85 × 0.000001 × 1 = 0.11273856 kg",
                          row["weightFormula"])
            if key == CABLE:
                self.assertIn("1 件 = 1 根", row["formula"])
        self.missing(self.row(CABLE, width=113), "尺寸")
        self.missing(self.row(CABLE), "宽度")
        self.missing(self.row(CABLE, count=0.5, width=600), "用量")
        self.rule(10)["steps"][0]["tokens"] = [2]
        self.save()
        self.missing(self.row(CABLE, width=600), "每件用量")

    def test_actual_cabinet_over_example_and_binding_over_cabinet(self):
        self.missing(self.row(A3, kind="accessory", quantity="8"), "宽度")
        self.rule(18)["steps"][0]["expression"] = "旧示例，请勿引用"
        self.save()
        a3 = self.row(A3, width="800")
        self.assertEqual(a3["amount"], 9.35)
        self.assertIn("(800 − 96) × 268.5", a3["weightFormula"])
        self.assertNotIn("旧示例", a3["weightFormula"])
        self.assertEqual(self.row("accessory-model-200766107", width=900, depth=800)["amount"], 20.22)
        stainless = self.row("accessory-model-6057304011", material="SECC", quantity="8")
        self.assertEqual((stainless["grade"], stainless["amount"]), ("SUS304", 26.13))
        base = "accessory-rate-82110420"
        fixed = self.row(base)
        self.assertIsNotNone(fixed["amount"])
        self.library["bindings"][base]["selection"].pop("cabinet")
        self.save()
        self.missing(self.row(base, width=600, depth=400), "底座高度")
        self.assertEqual(self.row(base, width=600, depth=400, baseHeight="100")["amount"], fixed["amount"])

    def test_glass_uses_its_own_area_not_metal_or_cabinet_dimensions(self):
        self.library["materials"] = []
        self.save()
        glass = self.row(GLASS, 2, width=900, height=1800)
        self.assertEqual((glass["grade"], glass["amount"], glass["weight"]), ("玻璃", 12.54, None))
        self.assertIn("55", glass["formula"])
        self.assertNotIn("weightFormula", glass)
        self.library["bindings"][GLASS]["selection"].pop("cabinet")
        self.save()
        self.missing(self.row(GLASS, width=900, height=1800), "玻璃门")

    def test_explicit_zero_does_not_pull_auxiliary_costs_or_require_their_dimensions(self):
        row = self.row("accessory-rate-82692330")
        self.assertEqual((row["amount"], row["weight"]), (0, 0))
        self.assertEqual(row["weightFormula"], "每根 0 kg")
        self.assertNotIn("issue", row)

    def test_binding_and_selected_identity_must_match_catalog(self):
        pick = dict(id=A4, name="旧款", perUnit=1)
        self.missing(parts.calculate(self.db, "nodo", {"catalogParts": {"accessory": [pick]}})[0], "不符")
        binding = self.library["bindings"][A4]
        binding["identity"][2] = "规格已改"
        self.save()
        self.missing(self.row(A4), "绑定不符")
        del self.library["bindings"][A4]
        self.save()
        self.missing(self.row(A4), "未绑定")
        self.missing(self.row("accessory-rate-82040000", width=600, height=800, material="SECC"), "费率")

    def test_missing_rates_are_not_replaced_by_other_materials_or_sales_price(self):
        rate = self.library["materials"][0]
        price = rate.pop("price")
        rate.pop("spray")
        self.save()
        self.missing(self.row(A4), "单价")
        rate["price"] = price * 2
        self.save()
        self.assertEqual(self.row(A4)["amount"], 13.58)
        self.library["materials"].append(rate)
        self.save()
        self.missing(self.row(A4), "唯一")

    def test_conflicting_unit_missing_ambiguous_or_invalid_material_rule(self):
        rule = self.rule(19)
        rule["unit"] = "根"
        self.save()
        self.missing(self.row(A4), "单位")
        rule["unit"] = "件"
        step = next(s for s in rule["steps"] if s["label"] == "材料成本")
        rule["steps"].remove(step)
        self.save()
        self.missing(self.row(A4), "公式")
        rule["steps"].append(step)
        for tokens in (["人工"], ["材料成本"], [1, 0, "/"], ["*"], [True], []):
            step["tokens"] = tokens
            self.save()
            self.missing(self.row(A4), "公式")
        self.library["rules"].append(rule)
        self.save()
        self.missing(self.row(A4), "重复")
        self.assertEqual(self.row(A3, width=800)["amount"], 9.35)


if __name__ == "__main__":
    unittest.main()
