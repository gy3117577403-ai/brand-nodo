"""Material pricing at the sales quote boundary. No writeback, no commercial charges."""
from contextlib import closing
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_part
import mount_stud_rule
import sales_material as cost
from workspace_common import Problem


ROOT = Path(__file__).resolve().parents[1]
COMPANY = wb.COMPANY


def sample(**overrides):
    return {**dict(kind="cabinet", series="AE", model="AE_SINGLE", frontDoor="LEFT_SINGLE",
                   width="1000", height="1800", depth="600", thickness="1.5",
                   quantity="1", unit="台", cabinetMaterial="stainless", finish="橘纹"), **overrides}


def cut(key="wrap", length=1000, width=800, thickness=1.5, quantity=1, **values):
    return dict(key=key, name=key, length=length, width=width, quantity=quantity, thickness=thickness,
                source="CAD 展开", **values)


class SalesMaterialTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        path = Path(directory.name)/"test.sqlite3"
        wb.init(path)
        cls.db = wb.connect(path)
        cls.addClassCleanup(cls.db.close)
        cls.db.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        with cls.db:
            cls.db.execute("BEGIN")
            mount_stud_rule.register_lifting(cls.db, COMPANY, "test", wb.now())
            match_part(cls.db, COMPANY, key="auxiliary-rate-6", scope="AE-101:left")
            header, files = fixture()
            wb.register(cls.db, header, files)

    def setUp(self):
        self.addCleanup(self.db.rollback)
        self.db.execute("BEGIN")
        self.line = wb.documents(self.db, QUOTE)["lines"][0]
        self.revision = self.line["revision"]
        measure = patch.object(cost._developments, "get", return_value=[cut(), cut("mount", thickness=2.5)])
        self.measure = measure.start()
        self.addCleanup(measure.stop)

    def preview(self, **override):
        data = {"revision": self.revision, "fields": sample(), **override}
        return wb.preview_material_cost(self.db, QUOTE, KEYS[0], data, cad_root=None)

    def test_current_line_before_save_is_read_only_even_when_other_products_are_incomplete(self):
        count = self.db.total_changes
        a = self.preview(fields=sample(salesAssembly={"standard": []}, unitPrice=1, quantity="2"))
        self.assertEqual((a["grade"], a["quantity"], a["unit"]), ("SUS304", 2, "台"))
        self.assertEqual([p["amount"] for p in a["plates"]], [182.71, 94.2])
        self.assertAlmostEqual(a["plates"][0]["weight"], 1000 * 800 * 1.5 * 7.93 * 1.2 / 1e6)
        self.assertEqual((a["subtotal"], a["total"], a["complete"], a["trial"]), (276.91, 553.82, False, True))
        self.assertEqual(len(a["parts"]), 1)
        missing, = a["parts"]
        self.assertEqual((missing["name"], missing["quantity"], missing["amount"]), ("吊环加强板", 4, None))
        self.assertIsNone(a["partSubtotal"])
        self.assertIn("未绑定", missing["issue"])
        self.assertEqual(count, self.db.total_changes)
        self.assertEqual(self.line, wb.documents(self.db, QUOTE)["lines"][0])

    def test_change_grade_does_not_change_the_mount_or_explicit_engineering_choice(self):
        a = self.preview(grade="SUS316")
        self.assertEqual([p["unitPrice"] for p in a["plates"]], [32.4, 5])
        self.assertEqual([p["density"] for p in a["plates"]], [7.98, 7.85])
        self.assertEqual(a["plates"][1]["grade"], "镀锌板")
        self.assertIn("试算参考价", a["plates"][1]["priceSource"])
        fixed = dict(category="stainless", grade="SUS304", materialSource="独立板件")
        board = cost._plate(self.db, COMPANY, fixed, cut(), "SUS316")
        self.assertEqual((board["grade"], board["assumed"], board["unitPrice"]), ("SUS304", False, 16))
        historical = cost._plate(self.db, COMPANY, dict(fixed, grade="AISI 304"), cut(), "SUS316")
        self.assertEqual(historical["unitPrice"], 16)
        low_carbon = cost._plate(self.db, COMPANY, dict(fixed, grade="SUS304L"), cut(), "SUS316")
        self.assertIsNone(low_carbon["amount"])

    def test_priced_by_the_exact_material_and_gauge_and_valid_date(self):
        board = dict(category="stainless", grade="SUS304", thickness=1.5)
        for code, thickness, price in [("SUS316", "1.5", "50"), ("SUS304", "2.0", "14"),
                                       ("SUS304", "1.5", "18")]:
            self.db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                            "VALUES(?,?,'sheet',?,?,'业务价','',1)", (COMPANY, "sheet-" + price, json.dumps(
                                dict(category="不锈钢板", code=code, unit="kg", specification=thickness+" mm")), price))
        rate, issue = cost._rate(self.db, COMPANY, board)
        self.assertEqual((rate["unitPrice"], rate["reference"], issue), (18, False, ""))
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='sheet-18'")
        rate, _ = cost._rate(self.db, COMPANY, board)
        self.assertTrue(rate["reference"])
        self.assertEqual(rate["unitPrice"], 16)
        self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.effectiveFrom','2999-01-01') "
                        "WHERE kind='sheet' AND basis='参考价'")
        self.assertIsNone(cost._rate(self.db, COMPANY, board)[0])

    def test_galvanized_never_uses_carbon_price_or_another_thickness(self):
        plate = self.preview(fields=sample(cabinetMaterial="galvanized"))
        wrap, mount = plate["plates"]
        self.assertIsNone(wrap["amount"])
        self.assertIn("单价", wrap["issue"])
        self.assertEqual(plate["subtotal"], mount["amount"])
        self.assertFalse(plate["complete"])
        self.db.execute("UPDATE price_catalog SET price=NULL WHERE kind='sheet'")
        unavailable = self.preview()
        self.assertIsNone(unavailable["subtotal"])
        self.assertIsNone(unavailable["total"])

    def test_saved_snapshot_validated_and_no_grade_override_persisted(self):
        fields = sample()
        saved = wb.save_line(self.db, QUOTE, KEYS[0], dict(key=KEYS[0], revision=self.revision,
                             fields=fields, status="confirmed"))["lines"][0]
        count = self.db.total_changes
        a = self.preview(revision=saved["revision"], fields=None, grade="SUS316")
        self.assertEqual(a["grade"], "SUS316")
        self.assertEqual(count, self.db.total_changes)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0], saved)

    def test_admin_preview_does_not_assign_a_pending_customer_or_authorize_submission(self):
        key = "af1aea93-ac56-450d-997d-c5fce43e3a1d"
        db = self.db
        self.addCleanup(setattr, db, "principal", db.principal)
        db.execute("INSERT INTO customers VALUES(?,?,1,'','fixture',1,?)",
                   (key, COMPANY, json.dumps(dict(name="试算客户", pendingOwner=True))))
        db.execute("UPDATE quotes SET header=json_set(header,'$.customerId',?) WHERE id=?", (key, QUOTE))
        db.principal = SimpleNamespace(id=db.owner, role="admin")
        count = db.total_changes
        self.assertEqual(self.preview()["grade"], "SUS304")
        self.assertEqual(count, db.total_changes)
        with self.assertRaisesRegex(Problem, "分配客户负责人"):
            wb.quote_customers.guard_submission(db, COMPANY, wb.documents(db, QUOTE))
        for flag in ("paused", "poolTeam", "trashed"):
            with self.subTest(flag=flag):
                db.execute("UPDATE customers SET data=? WHERE id=?",
                           (json.dumps({"name": "试算客户", "pendingOwner": True, flag: True}), key))
                with self.assertRaises(Problem):
                    self.preview()
        db.principal = SimpleNamespace(id=db.owner, role="sales")
        db.execute("UPDATE customers SET data=?, owner='other' WHERE id=?", (json.dumps({"name": "试算客户"}), key))
        with self.assertRaises(Problem) as denied:
            self.preview()
        self.assertEqual(denied.exception.status, 403)
        db.execute("UPDATE customers SET data=? WHERE id=?",
                   (json.dumps({"name": "试算客户", "quoteGrants": {db.owner: {}}}), key))
        self.assertEqual(self.preview()["grade"], "SUS304")

    def test_reject_foreign_stale_off_scope_and_invalid_requests_before_cad(self):
        with closing(wb.connect(self.db.execute("PRAGMA database_list").fetchone()["file"], owner="outside")) as other:
            with self.assertRaises(Problem) as exc:
                wb.preview_material_cost(other, QUOTE, KEYS[0], {"revision": self.revision}, cad_root=None)
            self.assertEqual(exc.exception.status, 404)
        for request in (dict(revision=self.revision+1), dict(revision=False), dict(grade="SPCC"),
                        dict(fields=sample(width="-1")), dict(fields=sample(cabinetMaterial=""))):
            with self.subTest(request=request), self.assertRaises(Problem):
                self.preview(**request)
        self.measure.assert_not_called()

    def test_partial_plate_and_real_zero_stay_separate(self):
        self.measure.return_value = [cut(), cut("brace", length=None, width=None, review="待确认")]
        a = self.preview()
        self.assertEqual(a["plates"][1]["issue"], "待确认")
        self.assertEqual((a["subtotal"], a["total"]), (182.71, 182.71))
        self.assertEqual(cost._subtotal([dict(amount=0), dict(amount=None)]), 0)

    def test_pending_and_bad_engine_never_return_a_fake_estimate(self):
        self.measure.return_value = None
        self.assertEqual(self.preview(), {"pending": True})
        self.measure.side_effect = ValueError("展开资源未连接")
        with self.assertRaisesRegex(Problem, "展开资源未连接"):
            self.preview()

    def test_standalone_counts_each_item_once_and_applies_quantity_only_at_the_end(self):
        fields = dict(quantity="3", unit="件", catalogParts={"accessory": [{"id": "accessory-rate-2", "perUnit": 1}]})
        result = cost._standalone(self.db, COMPANY, fields, sample())
        self.assertEqual((result["subtotal"], result["total"], result["complete"]), (6.79, 20.37, True))
        self.assertTrue(result["trial"])
        self.assertEqual(result["plates"], [])

    def test_legacy_manual_rows_are_not_assumed_free_or_bound_by_name(self):
        manual, = cost.parts.calculate(self.db, COMPANY, dict(extras=[dict(name="A4 资料盒", perUnit=2)]))
        self.assertIsNone(manual["amount"])
        self.assertIn("未关联", manual["issue"])

    def test_independent_item_requires_stored_source_and_current_cabinet_revision(self):
        cabinet = sample()
        loose = dict(kind="accessory", quantity="2", unit="件",
                     catalogParts={"accessory": [{"id": "accessory-rate-1", "perUnit": 1}]})
        self.db.execute("UPDATE lines SET fields=? WHERE id=?", (json.dumps(cabinet), KEYS[0]))
        def read(origin=None):
            return wb.preview_material_cost(self.db, QUOTE, KEYS[1], dict(revision=0, origin=origin), cad_root=None)

        self.db.execute("UPDATE lines SET fields=? WHERE id=?", (json.dumps(loose), KEYS[1]))
        link = dict(key=KEYS[0], revision=self.revision)
        with self.assertRaisesRegex(Problem, "适配"):
            read(link)
        loose["accessorySource"] = KEYS[0]
        self.db.execute("UPDATE lines SET fields=? WHERE id=?", (json.dumps(loose), KEYS[1]))
        for origin in (None, dict(link, revision=self.revision+1), dict(link, key=KEYS[1])):
            with self.assertRaisesRegex(Problem, "配套柜体"):
                read(origin)
        latest = read(link)
        self.assertEqual(latest["quantity"], 2)
        self.assertIn("1000", latest["parts"][0]["formula"])
        self.db.execute("UPDATE lines SET fields=?,revision=revision+1 WHERE id=?", (json.dumps(sample(width="700")), KEYS[0]))
        with self.assertRaisesRegex(Problem, "已更新"):
            read(link)
        updated = read(dict(link, revision=self.revision+1))
        self.assertNotEqual(updated["subtotal"], latest["subtotal"])
        self.assertIn("700", updated["parts"][0]["formula"])
        self.measure.assert_not_called()


if __name__ == "__main__":
    unittest.main()
