"""Use the shipped cost rules in isolated memory. No business database or CAD state."""
import json
import sqlite3
import sys
import unittest
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import price_library
import sales_assembly
import sales_freight
import sales_material_parts as parts
import sales_supplies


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

    def supplies(self, key, *, pick=None, **fields):
        saved = self.db.execute("SELECT metadata FROM price_catalog WHERE id=?", (key,)).fetchone()
        item = json.loads(saved[0])
        selected = dict(id=key, perUnit=1, name=item["name"], version=item.get("version"))
        selected.update(pick or {})
        return parts.supply_components(selected, item, self.library, self.library["bindings"].get(key), fields)

    def missing(self, row, message):
        self.assertIsNone(row["amount"])
        self.assertFalse(row["reference"])
        self.assertIn(message, row["issue"])

    def test_formed_inner_posts_keep_catalogue_identity_and_require_actual_freight_mass(self):
        items = sales_supplies.current_catalog(self.db, "nodo")
        door = dict(complete=True, parts=[], postRule={"joint": {"postWidth": 50}})
        sheet = dict(spec=dict(model="AE-101", height=1800), fixingPlan=dict(innerDoor=door), rows=[])
        fields = dict(height="1800", salesAssembly=dict(standard=sheet["rows"]))
        for key, width, kind in (("accessory-model-106355407", 50, "post03"),
                                 ("accessory-model-264447082", 45, "post0301")):
            item = items[key]
            door["parts"].append(dict(item=key, code=item["code"], kind=kind, size=[width, 1740, 30]))
            sheet["rows"].append(dict(id=key, code=item["code"], name=item["name"], unit=item["unit"],
                                      perUnit=1, specification=f"{width} × 1740 × 30 mm", modelVersion=1,
                                      modelCode=item["code"], modelAsset=item["asset"], path=key, key="bom:"+key))
        for row in parts.calculate(self.db, "nodo", fields, sheet=sheet):
            self.missing(row, "未绑定")
        # Isolated synthetic binding verifies the company's cabinet-height formula is used once per ID.
        rule = dict(id=900, name="测试立柱", unit="件", dimensions=["高度"], steps=[
            dict(label="材料成本", unit="元", tokens=["高度", 60, "-", 100, "/"]),
            dict(label="辅材", unit="元", tokens=["高度", 60, "-", 1000, "/"])])
        self.library["rules"].append(rule)
        for pick in sheet["rows"]:
            item = items[pick["id"]]
            self.library["bindings"][pick["id"]] = dict(selection={"rule": 900},
                identity=[item.get(k) for k in parts.faces.IDENTITY])
        self.save()
        costs = parts.calculate(self.db, "nodo", fields, sheet=sheet)
        self.assertEqual([r["amount"] for r in costs], [17.4, 17.4])
        pick = sheet["rows"][0]
        item = items[pick["id"]]
        supply = sales_supplies._price(pick, item, sheet, fields, self.library, self.library["bindings"], "")
        self.assertEqual((supply["amount"], supply["specification"]), (1.74, "50 × 1740 × 30 mm"))
        freight = dict(item, freightMode="include", freightUnitKg=1)
        rate = sales_freight._row(self.db, pick, freight, "", sheet["spec"], None, sheet=sheet)
        self.assertIsNone(rate["weight"])
        mass = dict(item=pick["id"], code=pick["code"], per=1, asset=item["asset"], model=1,
                    unitKg=3.2, massSource="测试实测")
        rate = sales_freight._row(self.db, pick, freight, "", sheet["spec"], mass, sheet=sheet)
        self.assertEqual(rate["weight"], 3.2)
        pick["specification"] = "50 × 1770 × 30 mm"
        self.missing(parts.calculate(self.db, "nodo", fields, sheet=sheet)[0], "不符")
        self.assertEqual(item["specification"], "45 × 740 × 30 mm")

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

    def test_tree_costs_use_each_chargeable_path_once_after_reclassification(self):
        item = dict(id=A4, kind="auxiliary", perUnit=1)
        fields = dict(catalogParts={"auxiliary": [item]}, salesAssembly=dict(standard=[dict(item, perUnit=20)]))
        left = dict(item, path="left/" + A4, perUnit=2)
        sheet = dict(configuration=dict(target="AE-101", revision=2), rows=[
            left, dict(left), dict(item, path="right/" + A4), dict(item, path="host", mode="children"),
            dict(item, path="included/" + A4, charged=False)])
        part, = parts.calculate(self.db, "nodo", fields, sheet=sheet)
        self.assertEqual((part["quantity"], part["amount"]), (3, 20.37))
        self.db.execute("UPDATE price_catalog SET kind='auxiliary' WHERE id=?", (A4,))
        self.assertEqual(parts.calculate(self.db, "nodo", fields, sheet=sheet), [])

    def test_pre_tree_handoff_keeps_distinct_installations_and_parent_charges(self):
        item = sales_supplies.current_catalog(self.db, "nodo")[A4]
        child = {k: item[k] for k in ("id", "name", "code", "unit", "specification")}
        spec = dict(model="AE-101", hinge="left", width=1000, height=1800, depth=600)
        sheet = dict(spec=spec, units=2, rows=[])
        for parent, count, charged in (("covered", 1, False), ("left", 2, True), ("right", 1, True)):
            sheet["rows"].append(dict(id=parent, path=parent, depth=0, source="标配", kind="auxiliary",
                                      mode="children" if charged else "self", charged=True, perUnit=1, quantity=2))
            sheet["rows"].append(dict(child, path=parent+"/"+A4, depth=1, source="子件", kind="auxiliary",
                                      modelVersion=item["version"], charged=charged, perUnit=count, quantity=count*2))
        snapshot = dict(standard=sales_assembly.rows_for_display(sheet, set()))
        fields = dict(model="AE_SINGLE", salesAssembly=snapshot)
        self.assertTrue(sales_supplies.matches_archive(sheet, fields, [], spec, 2))
        before = json.dumps([sheet, fields])
        part, = parts.calculate(self.db, "nodo", fields, sheet=sheet)
        self.assertEqual((part["quantity"], part["amount"]), (3, 20.37))
        self.assertEqual(json.dumps([sheet, fields]), before)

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
        self.assertEqual(self.row(A4)["amount"], 6.79)
        rate["price"] = 999
        self.save()
        revision, = self.db.execute("SELECT revision FROM price_catalog "
                                    "WHERE kind='sheet' AND json_extract(metadata,'$.code')='SECC'").fetchone()
        self.db.execute("UPDATE price_catalog SET price=?, revision=revision+1 "
                        "WHERE kind='sheet' AND json_extract(metadata,'$.code')='SECC'", (price * 2,))
        changed = self.row(A4)
        self.assertEqual((changed["amount"], changed["priceRevision"]), (13.58, revision + 1))
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE kind='sheet'")
        self.missing(self.row(A4), "单价")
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

    def test_supplies_only_per_piece_ignoring_material_labour_sale_and_example(self):
        steps = {s["label"]: s for s in self.rule(19)["steps"]}
        for name in ("材料成本", "人工"):
            steps[name]["tokens"] = [9999]
        steps["喷塑面积"]["expression"] = "伪造示例"
        self.library["materials"][0].pop("price")
        self.library["materials"][0].pop("density")
        row = self.supplies(A4, pick=dict(perUnit=4, price=400, costRule={"rule": 4}),
                            quantity=8, material="SUS316", spray=1)
        self.assertEqual((row["ruleId"], row["baseUnit"], row["sprayUnit"]),
                         (19, Decimal("0.00"), Decimal("2.23")))
        self.assertIsInstance(row["baseUnit"], Decimal)
        self.assertIsInstance(row["sprayUnit"], Decimal)
        self.assertIn("323 × 265 × 0.000001", row["sprayFormula"])
        self.assertIn("0.085595 ㎡ × 26 元/㎡", row["sprayFormula"])
        self.assertNotIn("伪造示例", row["sprayFormula"])

    def test_supplies_keep_bound_dimensions_and_round_components_separately(self):
        door = self.supplies("accessory-rate-82451130", width="1000", height="1800")
        self.assertEqual((door["ruleId"], door["baseUnit"], door["sprayUnit"]),
                         (45, Decimal("11.20"), Decimal("1.15")))
        self.assertIn("(300 − 93) × (380 − 167)", door["sprayFormula"])
        other = self.supplies("accessory-rate-82511510")
        self.assertEqual((other["baseUnit"], other["sprayUnit"]), (Decimal("25.69"), Decimal("21.53")))
        with self.assertRaisesRegex(parts.Incomplete, "宽度"):
            self.supplies(A3)
        self.assertEqual(self.supplies(A3, width="800")["sprayUnit"], Decimal("4.91"))

    def test_reinforcement_supplies_require_actual_dimensions_but_not_zero_area_rate(self):
        key = "accessory-rate-82692330"
        self.library["materials"] = []
        row = self.supplies(key, height="1800", width="1000")
        self.assertEqual((row["baseUnit"], row["sprayUnit"]), (Decimal("11.17"), Decimal("0.00")))
        self.assertIn("(1800 − 170) ÷ 1000", row["formula"])
        self.assertIn("(1000 − 147) ÷ 1000", row["formula"])
        self.assertIn("喷塑面积 0", row["sprayFormula"])
        for width in ("", "?", 0, -1, 1.0001):
            with self.subTest(width=width), self.assertRaisesRegex(parts.Incomplete, "宽度"):
                self.supplies(key, height=1800, width=width)
        self.assertEqual(self.supplies(CABLE)["sprayUnit"], Decimal("0.00"))

    def test_only_positive_coating_area_needs_bound_spray_rate(self):
        rate = self.library["materials"][0]
        rate.pop("spray")
        with self.assertRaisesRegex(parts.Incomplete, "喷塑单价"):
            self.supplies(A4)
        for value in (-1, "26", False, None):
            rate["spray"] = value
            with self.assertRaisesRegex(parts.Incomplete, "喷塑单价"):
                self.supplies(A4)
        rate["spray"] = 0
        self.assertEqual(self.supplies(A4)["sprayUnit"], Decimal("0.00"))
        self.library["materials"].append(rate)
        with self.assertRaisesRegex(parts.Incomplete, "唯一"):
            self.supplies(A4)

    def test_supplies_ownership_binding_and_specification_cannot_be_guessed(self):
        for changed in (dict(modelVersion=9876), dict(code="wrong"), dict(unit="根")):
            with self.assertRaisesRegex(parts.Incomplete, "档案不符"):
                self.supplies(A4, pick=changed)
        with self.assertRaisesRegex(parts.Incomplete, "用量"):
            self.supplies(A4, pick=dict(perUnit=0.25))
        with self.assertRaisesRegex(parts.Incomplete, "未绑定"):
            self.supplies("accessory-model-120794733")
        self.rule(19)["unit"] = "米"
        with self.assertRaisesRegex(parts.Incomplete, "单位"):
            self.supplies(A4)
        self.library["bindings"][A4]["identity"][2] = "旧规格"
        with self.assertRaisesRegex(parts.Incomplete, "绑定不符"):
            self.supplies(A4)

    def test_missing_component_is_distinct_from_an_incomplete_expression(self):
        steps = self.rule(19)["steps"]
        steps[:] = [s for s in steps if s["label"] not in ("辅材", "喷塑成本")]
        with self.assertRaisesRegex(parts.Incomplete, "缺少喷塑成本"):
            self.supplies(A4)
        steps[:] = [s for s in steps if s["label"] != "喷塑面积"]
        row = self.supplies(A4)
        self.assertEqual((row["baseUnit"], row["sprayUnit"]), (Decimal("0.00"), Decimal("0.00")))
        steps.clear()
        with self.assertRaisesRegex(parts.Incomplete, "步骤"):
            self.supplies(A4)

    def test_supplies_reject_cross_component_references_and_malformed_input(self):
        steps = self.rule(19)["steps"]
        for name in ("辅材", "喷塑成本"):
            step = next(s for s in steps if s["label"] == name)
            original = step["tokens"]
            for tokens in (["材料成本"], ["人工"], ["合计"], ["辅材"], ["喷塑成本"],
                           [1, 0, "/"], ["*"], [True], [], [1, 2], [None]):
                step["tokens"] = tokens
                with self.subTest(name=name, tokens=tokens), self.assertRaisesRegex(parts.Incomplete, "公式"):
                    self.supplies(A4)
            step["tokens"] = original
            steps.append(step)
            with self.assertRaisesRegex(parts.Incomplete, "重复"):
                self.supplies(A4)
            steps.pop()
        area = next(s for s in steps if s["label"] == "喷塑面积")
        area["unit"] = "米"
        with self.assertRaisesRegex(parts.Incomplete, "单位"):
            self.supplies(A4)
        steps.remove(area)
        with self.assertRaisesRegex(parts.Incomplete, "喷塑面积"):
            self.supplies(A4)


if __name__ == "__main__":
    unittest.main()
