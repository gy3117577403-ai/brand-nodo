"""Synthetic catalogue only. No application database, CAD model or customer quote is needed."""
import json
import sqlite3
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import material_face_prices as faces
import price_library as prices
from workspace_common import Problem, encoded


ITEM = "accessory-rate-1"
DIMS = {"宽度": 600, "深度": 300}


class MaterialFacesTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(prices.SCHEMA)
        self.record = dict(name="测试顶板", code="TEST", specification="尺寸随柜体", unit="件", material="碳钢",
                           version=1, measure="piece", category="自制件", modelStatus="", asset=None,
                           selectable=True, mesh=False, thumbnail=False, salesPrice="25.1000")
        self.rule = dict(id=50, name="测试顶板", series="AE", unit="件", dimensions=list(DIMS), defaults={},
                         steps=[dict(tokens=["材质密度", "宽度", "*"], label="重量", unit="kg")],
                         references=[dict(sale="22", row=10, dims=DIMS, model="样例", unit="件")])
        self.binding = dict(identity=[self.record[k] for k in faces.IDENTITY],
                            selection=dict(rule=50, material="SECC", cabinet=DIMS))
        self.payload = dict(rules=[self.rule], bindings={ITEM: self.binding},
                            materials=[dict(code="SECC", density=7.8, spray=12, price=3)])
        for company in ("one", "two"):
            prices.create_price(self.db, company, dict(kind="sheet", price="3", basis="业务价", note="测试材质",
                                details=dict(category="冷轧板", code="SECC", density=7.8)))
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,'8.0000','业务价','样例',1,0)",
                            (company, ITEM, "accessory", encoded(self.record)))
            self.db.execute("INSERT INTO material_cost_library VALUES(?,?)", (company, encoded(self.payload)))
        self.db.commit()
        self.entry = dict(id=ITEM, revision=1, rule=50, material="SECC", dims=DIMS, unit="件",
                          sale="33.5", faceRevision=0, ruleVersion=self.item()["costRuleVersion"])

    def directory(self, role="sales", office=True, **kwargs):
        return prices.directory(self.db, "one", "accessory", role, None, None, office=office, **kwargs)

    def item(self):
        return self.directory()["items"][0]

    def publish_fixture(self):
        self.db.execute("UPDATE material_cost_library SET payload=? WHERE company='one'", (encoded(self.payload),))
        self.db.execute("UPDATE price_catalog SET metadata=? WHERE company='one' AND id=?", (encoded(self.record), ITEM))

    def test_empty_company_sheet_catalogue_never_uses_the_formula_example_or_other_company(self):
        self.db.execute("DELETE FROM price_catalog WHERE company='one' AND kind='sheet'")
        material, = self.directory()["costLibrary"]["materials"]
        self.assertIn("缺少", material["rateIssue"])
        self.assertTrue({"density", "price"}.isdisjoint(material))
        self.assertEqual(material["spray"], 12)

    def save(self, *entries):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return faces.apply(self.db, "one", {"rows": list(entries) or [self.entry]}, "editor", True)

    def test_access_and_selection_do_not_expose_prices_or_bindings(self):
        self.save()
        for role, office, maintain, read, write in (
                ("sales", True, False, True, True), ("sales", False, False, False, False),
                ("engineering", True, True, False, False), ("engineering", False, False, False, False),
                ("costing", True, False, True, False), ("costing", True, True, True, True),
                ("costing", False, False, True, True), ("admin", True, False, True, True)):
            with self.subTest(role=role, office=office, maintain=maintain):
                self.assertEqual(faces.can_read(role, office), read)
                self.assertEqual(faces.can_write(role, office, maintain), write)
                if read:
                    result = self.directory(role, office, maintain=maintain)
                    self.assertEqual(result["canMaintainFaces"], write)
                    self.assertNotIn("bindings", result["costLibrary"])
                    self.assertEqual(result["costLibrary"]["referenceMaterial"], "SECC")
                    self.assertEqual(result["items"][0]["facePrices"][0]["sale"], "33.5000")
        for call in (lambda: faces.history(self.db, "one", ITEM, False),
                     lambda: faces.apply(self.db, "one", {"rows": [self.entry]}, "editor", False)):
            with self.assertRaises(Problem) as denied:
                call()
            self.assertEqual(denied.exception.status, 403)
        # A stray computed field in imported metadata must never bypass the management-only read.
        self.record.update(facePrices=[{"sale": "9"}], costRule={"rule": 50}, faceVariants=[1])
        self.publish_fixture()
        technical = self.directory("engineering")
        self.assertIsNone(technical["items"][0]["price"])
        self.assertNotIn("salesPrice", technical["items"][0])
        for catalog in (technical, self.directory(picking={}), self.directory(assembly=True),
                        self.directory("admin", quote="q", line="l")):
            self.assertTrue(set(faces.MANAGEMENT_FIELDS).isdisjoint(catalog))
            self.assertTrue(set(faces.MANAGEMENT_FIELDS).isdisjoint(catalog["items"][0]))
        local = self.directory("engineering", False)
        self.assertIn("costLibrary", local)
        self.assertNotIn("facePrices", local["items"][0])

    def test_multiple_specs_update_and_history_leave_catalogue_and_quotes_unchanged(self):
        before = dict(prices.find(self.db, "one", ITEM))
        other = dict(self.entry, dims={"深度": 300, "宽度": 800.5}, sale="72")
        self.assertEqual(self.save(self.entry, other), {"count": 2})
        self.save(dict(self.entry, dims={"深度": 300.0, "宽度": 600.0}, sale="35.2", faceRevision=1))
        item = self.item()
        self.assertEqual({r["dims"]["宽度"]: r["sale"] for r in item["facePrices"]},
                         {600: "35.2000", 800.5: "72.0000"})
        history = faces.history(self.db, "one", ITEM, True)
        self.assertEqual([(x["revision"], x["sale"]) for x in history],
                         [(2, "35.2000"), (1, "72.0000"), (1, "33.5000")])
        self.assertEqual(history[0]["identity"], self.binding["identity"])
        self.assertEqual(history[0]["actor"], "editor")
        self.assertEqual(history[0]["itemRevision"], 1)
        self.assertFalse(faces.history(self.db, "two", ITEM, True))
        self.assertEqual(dict(prices.find(self.db, "one", ITEM)), before)
        self.assertEqual(self.directory()["costLibrary"]["rules"][0]["references"], self.rule["references"])
        self.assertFalse(self.db.execute("SELECT * FROM material_price_changes").fetchall())
        picked = prices.quote_picks(self.db, "one", {"accessory": [dict(id=ITEM, revision=1, perUnit=1)]}, {})
        self.assertEqual(picked["accessory"][0]["price"], before["price"])
        self.assertNotIn("facePrices", picked["accessory"][0])

    def test_validation_and_conflicts_are_atomic_even_before_caller_rollback(self):
        with self.assertRaises(Problem):
            faces.apply(self.db, "one", dict(rows=[self.entry]), "editor", True)
        self.save()
        update = dict(self.entry, sale="55", faceRevision=1)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            new_size = dict(self.entry, dims={"宽度": 700, "深度": 300})
            for change in (dict(dims={"宽度": 1}), dict(dims={"宽度": True, "深度": 300}),
                           dict(dims=dict(DIMS, 高度=4)), dict(dims=dict(DIMS, 宽度=0)),
                           dict(dims=dict(DIMS, 宽度=600.1251)), dict(material="SUS304"), dict(unit="副"),
                           dict(revision=0), dict(ruleVersion="stale"), dict(rule=51), dict(sale="0"), dict(sale=""),
                           dict(sale="0.00001"), dict(faceRevision=0), dict(faceRevision=True)):
                with self.subTest(change=change), self.assertRaises(Problem):
                    second = dict(update, **change)
                    faces.apply(self.db, "one", dict(rows=[new_size, second]), "editor", True)
                self.assertEqual(len(faces.history(self.db, "one", ITEM, True)), 1)
            with self.assertRaisesRegex(Problem, "重复规格"):
                duplicate = dict(update, dims={"深度": 300.0, "宽度": 600.0})
                faces.apply(self.db, "one", dict(rows=[update, duplicate]), "editor", True)
            with self.assertRaises(Problem) as stale:
                faces.apply(self.db, "one", dict(rows=[self.entry]), "editor", True)
            self.assertEqual(stale.exception.status, 409)

    def test_revision_identity_and_formula_changes_cannot_reuse_prior_spec_prices(self):
        self.save()
        self.rule["steps"][0]["tokens"].extend([100, "/"])
        self.publish_fixture()
        self.db.commit()
        self.assertNotEqual(self.item()["costRuleVersion"], self.entry["ruleVersion"])
        self.assertEqual(self.item()["facePrices"], [])
        with self.assertRaises(Problem):
            self.save(self.entry)
        self.record["material"] = "不锈钢"
        self.publish_fixture()
        self.db.commit()
        item = self.item()
        self.assertNotIn("costRule", item)
        self.assertNotIn("facePrices", item)
        self.assertIn("不一致", item["facePriceIssue"])
        with self.assertRaises(Problem):
            self.save(self.entry)
        self.assertEqual(len(faces.history(self.db, "one", ITEM, True)), 1)

    def test_unit_material_example_and_unbound_ae_door_remain_pending(self):
        for issue in ("单位", "材质", "示例"):
            self.rule["unit"] = "根" if issue == "单位" else "件"
            self.binding["selection"] = dict(rule=50)
            if issue != "材质":
                self.binding["selection"]["material"] = "SECC"
            self.rule["defaults"] = DIMS if issue == "示例" else {}
            self.publish_fixture()
            self.db.commit()
            self.assertIn(issue, self.item()["facePriceIssue"])
            self.assertNotIn("costRuleVersion", self.item())
            with self.assertRaises(Problem):
                self.save(self.entry)
        self.record["name"] = "内门板"
        self.rule["name"] = "内门"
        self.payload["bindings"].clear()
        self.publish_fixture()
        self.assertNotIn("facePriceIssue", self.item())
        self.db.execute("INSERT INTO material_assignments VALUES ('one',?,NULL,?,1)", (ITEM, encoded(["AE-101"])))
        self.assertIn("尚未绑定", self.item()["facePriceIssue"])
        self.assertNotIn("costRule", self.item())
        self.payload["materials"].insert(0, dict(code="SUS304"))
        self.publish_fixture()
        self.assertNotIn("referenceMaterial", self.directory()["costLibrary"])

    def test_unit_change_cannot_inherit_price_for_a_different_unit(self):
        with self.assertRaisesRegex(Problem, "切换单位请重新录价"):
            with self.db:
                prices.update_price(self.db, "one", ITEM, dict(revision=1, note="切换单位", basis="业务价",
                    details=dict(pricing="metre", confirmUnit=True)))
        row = self.item()
        self.assertEqual((row["unit"], row["price"], row["salesPrice"]), ("件", "8.0000", "25.1000"))

    def test_regular_price_editor_does_not_erase_omitted_specification_or_price(self):
        self.save()
        with self.db:
            prices.update_price(self.db, "one", ITEM, dict(revision=1, note="只改面价", basis="业务价",
                                                            details=dict(salesPrice="98.15")))
        row = self.item()
        self.assertEqual((row["price"], row["salesPrice"], row["specification"]),
                         ("8.0000", "98.1500", self.record["specification"]))
        self.assertEqual(row["facePrices"][0]["sale"], "33.5000")
        with self.assertRaises(Problem):
            self.save(dict(self.entry, dims={"宽度": 810, "深度": 300}))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            prices.price_changes.apply(self.db, "one", dict(rows=[
                dict(id=ITEM, price="12", revision=2, note="只改成本")]), "editor", prices.MODEL_KINDS)
        self.assertEqual(self.item()["salesPrice"], "98.1500")
        self.assertEqual(self.item()["facePrices"][0]["sale"], "33.5000")

    def test_old_cost_only_history_does_not_erase_sale_but_explicit_null_can_be_restored(self):
        with self.db:
            prices.update_price(self.db, "one", ITEM, dict(revision=1, note="调价", price="9", basis="业务价"))
            self.db.execute("UPDATE material_price_changes SET before_value=json_remove(before_value,'$.salesPrice')")
        def restore(revision):
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                change = dict(id=ITEM, revision=revision, restore=2)
                prices.price_changes.apply(self.db, "one", dict(rows=[change]), "editor", prices.MODEL_KINDS)
        restore(2)
        self.assertEqual(self.item()["salesPrice"], self.record["salesPrice"])
        with self.db:
            self.db.execute("UPDATE material_price_changes SET before_value=json_set(before_value,'$.salesPrice',NULL)")
        restore(3)
        self.assertNotIn("salesPrice", self.item())

    def test_fixed_size_original_preserved_and_missing_cabinet_dimensions_require_review(self):
        self.binding["selection"].pop("cabinet")
        self.publish_fixture()
        self.assertIn("尺寸", self.item()["facePriceIssue"])
        self.rule["dimensions"] = []
        self.rule["steps"][0]["tokens"] = ["材质密度", 2, "*"]
        self.publish_fixture()
        self.db.commit()
        fixed = dict(self.entry, ruleVersion=self.item()["costRuleVersion"], dims={})
        self.save(fixed)
        self.assertEqual(self.item()["facePrices"][0]["dims"], {})
        self.rule["references"].clear()
        self.payload["materials"][0]["price"] += 2
        self.publish_fixture()
        self.assertEqual(self.item()["facePrices"][0]["sale"], "33.5000")
        self.assertEqual(self.item()["salesPrice"], self.record["salesPrice"])
