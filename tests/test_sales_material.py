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

    def move(self, key, kind):
        payload = dict(action="move", ids=[key], kind=kind)
        plan = wb.material_catalog.plan(self.db, COMPANY, payload, True)
        return wb.material_catalog.apply(self.db, COMPANY, dict(payload, check=plan["check"]), True, "test", wb.now())

    def test_catalogue_move_reprices_saved_standard_only_in_material_preview(self):
        saved = wb.save_line(self.db, QUOTE, KEYS[0], dict(key=KEYS[0], revision=self.revision,
                             fields=sample(), status="confirmed"))["lines"][0]
        standard = saved["fields"]["salesAssembly"]["standard"]
        hinge = next(p for p in standard if p["name"] == "AE 箱铰链配件")
        key = hinge["id"]
        self.assertEqual((hinge["kind"], hinge["perUnit"]), ("auxiliary", 4))

        def read():
            count = self.db.total_changes
            result = self.preview(revision=saved["revision"], fields=None)
            self.assertEqual(count, self.db.total_changes)
            self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0], saved)
            return result

        before = read()
        self.move(key, "accessory")
        pending = read()
        row, = [r for r in pending["parts"] if r["id"] == key]
        self.assertEqual((row["quantity"], row["amount"]), (4, None))
        self.assertIn("未绑定", row["issue"])
        self.assertEqual(pending["subtotal"], before["subtotal"])

        # Isolated fixture only. Base the binding on the exact catalogue record.
        meta = json.loads(wb.price_library.find(self.db, COMPANY, key)["metadata"])
        library = json.loads(self.db.execute("SELECT payload FROM material_cost_library WHERE company=?",
                                            (COMPANY,)).fetchone()[0])
        rule = dict(id=90001, dimensions=[], unit=meta["unit"], steps=[
            dict(label="材料成本", unit="元", tokens=[2.25]), dict(label="人工成本", unit="元", tokens=[42])])
        library["rules"].append(rule)
        library["bindings"][key] = dict(identity=[meta.get(k) for k in cost.parts.faces.IDENTITY],
                                         selection=dict(rule=rule["id"]))
        for amount in (2.25, 3.5, 0):
            rule["steps"][0]["tokens"] = [amount]
            self.db.execute("UPDATE material_cost_library SET payload=? WHERE company=?", (json.dumps(library), COMPANY))
            checked = read()
            self.assertEqual(checked["partSubtotal"], amount * 4)
            self.assertAlmostEqual(checked["subtotal"], before["subtotal"] + amount * 4)
            self.assertEqual(len(checked["parts"]), len(before["parts"]) + 1)
        self.move(key, "auxiliary")
        self.assertEqual(read(), before)

    def test_move_keeps_ae_fit_but_cannot_grant_restore_or_extend_a_match(self):
        key = "accessory-rate-2"
        scope = "AE-101:left"
        def scopes():
            return wb.sales_assembly.ae_sales.catalogue(self.db, COMPANY)["adaptations"][key]["scopes"]
        self.assertEqual(scopes(), [])
        change = self.move(key, "auxiliary")
        self.assertEqual(scopes(), [])
        match_part(self.db, COMPANY, key=key, scope=scope)
        payload = dict(action="restore", batch=change["id"])
        plan = wb.material_catalog.plan(self.db, COMPANY, payload, True)
        wb.material_catalog.apply(self.db, COMPANY, dict(payload, check=plan["check"]), True, "test", wb.now())
        self.assertEqual(scopes(), [scope])
        self.move(key, "auxiliary")
        self.assertEqual(scopes(), [scope])
        match_part(self.db, COMPANY, key=key, scope=scope, matched=False)
        self.move(key, "accessory")
        self.assertEqual(scopes(), [])

    def test_moved_choice_updates_both_open_and_confirmed_cabinets_without_reselection(self):
        key = "accessory-rate-2"
        self.db.execute("UPDATE price_catalog SET basis='业务价' WHERE company=? AND id=?", (COMPANY, key))
        match_part(self.db, COMPANY, key=key, scope="AE-101:left")
        self.move(key, "auxiliary")
        revision = wb.price_library.find(self.db, COMPANY, key)["revision"]
        pick = dict(id=key, revision=revision, perUnit=1)
        fields = sample(quantity="2", catalogParts={"auxiliary": [pick]})
        before = self.preview(fields=fields)
        self.assertNotIn(key, [r["id"] for r in before["parts"]])
        self.move(key, "accessory")
        self.assertEqual(self.preview(fields=fields)["partSubtotal"], 6.79)
        with self.assertRaises(Problem):
            self.preview(fields=sample(catalogParts={"auxiliary": [dict(pick, revision=revision+1)]}))
        with self.assertRaises(Problem):
            self.preview(fields=sample(catalogParts={"auxiliary": [pick], "accessory": [pick]}))
        self.move(key, "auxiliary")
        saved = wb.save_line(self.db, QUOTE, KEYS[0], dict(key=KEYS[0], revision=self.revision,
                             fields=fields, status="confirmed"))["lines"][0]
        self.assertEqual(saved["fields"]["catalogParts"]["auxiliary"][0]["id"], key)
        self.move(key, "accessory")
        current = self.preview(revision=saved["revision"], fields=None)
        self.assertEqual(current["partSubtotal"], 6.79)
        self.assertAlmostEqual(current["total"], before["total"] + 13.58)
        self.measure.reset_mock()
        only = self.preview(revision=saved["revision"], fields=None, partsOnly=True)
        self.measure.assert_not_called()
        self.assertEqual(only["parts"], current["parts"])
        self.assertEqual((only["subtotal"], only["total"], only["plates"]), (6.79, 13.58, []))
        self.assertTrue(only["partsOnly"])
        self.assertFalse(only["complete"])
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0], saved)
        match_part(self.db, COMPANY, key=key, scope="AE-101:left", matched=False)
        with self.assertRaises(Problem):
            self.preview(revision=saved["revision"], fields=None)

    def test_migrated_standalone_keeps_source_and_uses_live_rule_without_changing_the_quote(self):
        key = "accessory-rate-2"
        self.move(key, "auxiliary")
        loose = dict(kind="accessory", quantity="3", unit="件", accessorySource=KEYS[0],
                     catalogParts={"auxiliary": [dict(id=key, perUnit=1)]})
        self.db.execute("UPDATE lines SET fields=? WHERE id=?", (json.dumps(sample()), KEYS[0]))
        self.db.execute("UPDATE lines SET fields=? WHERE id=?", (json.dumps(loose), KEYS[1]))
        def read():
            return wb.preview_material_cost(self.db, QUOTE, KEYS[1],
                dict(revision=0, origin=dict(key=KEYS[0], revision=self.revision)), cad_root=None)
        bought = read()
        self.assertEqual((bought["parts"], bought["subtotal"], bought["total"]), ([], None, None))
        self.move(key, "accessory")
        made = read()
        self.assertEqual((made["parts"][0]["ruleId"], made["subtotal"], made["total"]), (19, 6.79, 20.37))
        self.assertEqual(made["plates"], [])
        self.move(key, "auxiliary")
        self.assertEqual(read(), bought)
        self.assertEqual(json.loads(self.db.execute("SELECT fields FROM lines WHERE id=?", (KEYS[1],)).fetchone()[0]), loose)
        self.measure.assert_not_called()

    def test_current_line_before_save_is_read_only_even_when_other_products_are_incomplete(self):
        count = self.db.total_changes
        picks = {"auxiliary": [dict(id="auxiliary-rate-6", revision=1, perUnit=4)]}
        a = self.preview(fields=sample(salesAssembly={"standard": []}, catalogParts=picks, unitPrice=1, quantity="2"))
        self.assertEqual((a["grade"], a["quantity"], a["unit"]), ("SUS304", 2, "台"))
        self.assertEqual([p["amount"] for p in a["plates"]], [182.71, 85.72])
        self.assertAlmostEqual(a["plates"][0]["weight"], 1000 * 800 * 1.5 * 7.93 * 1.2 / 1e6)
        self.assertEqual((a["subtotal"], a["total"], a["complete"], a["trial"]), (268.43, 536.86, False, True))
        self.assertEqual(len(a["parts"]), 1)
        missing, = a["parts"]
        self.assertEqual((missing["name"], missing["quantity"], missing["amount"]), ("吊环加强板", 4, None))
        self.assertIsNone(a["partSubtotal"])
        self.assertIn("未绑定", missing["issue"])
        self.assertEqual(count, self.db.total_changes)
        self.assertEqual(self.line, wb.documents(self.db, QUOTE)["lines"][0])

    def test_change_grade_does_not_change_the_mount_or_explicit_engineering_choice(self):
        a = self.preview(grade="SUS316")
        self.assertEqual([p["unitPrice"] for p in a["plates"]], [32.4, 4.55])
        self.assertEqual([p["density"] for p in a["plates"]], [7.98, 7.85])
        self.assertEqual(a["plates"][1]["grade"], "镀锌板")
        self.assertIn("SGCC", a["plates"][1]["priceSource"])
        self.assertFalse(a["plates"][1]["reference"])
        fixed = dict(category="stainless", grade="SUS304", materialSource="独立板件")
        board = cost._plate(self.db, COMPANY, fixed, cut(), "SUS316")
        self.assertEqual((board["grade"], board["assumed"], board["unitPrice"]), ("SUS304", False, 16))
        historical = cost._plate(self.db, COMPANY, dict(fixed, grade="AISI 304"), cut(), "SUS316")
        self.assertEqual(historical["unitPrice"], 16)
        low_carbon = cost._plate(self.db, COMPANY, dict(fixed, grade="SUS304L"), cut(), "SUS316")
        self.assertIsNone(low_carbon["amount"])

    def test_same_grade_conflicts_are_not_resolved_by_gauge_and_future_rates_are_excluded(self):
        # Provide a lower-priority reference record alongside the two conflicting rates.
        self.db.execute("UPDATE price_catalog SET basis='参考价' WHERE kind='sheet' AND json_extract(metadata,'$.code')='SUS304'")
        board = dict(category="stainless", grade="SUS304", thickness=1.5)
        for code, thickness, price in [("SUS316", "1.5", "50"), ("SUS304", "2.0", "14"),
                                       ("SUS304", "1.5", "18")]:
            self.db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                            "VALUES(?,?,'sheet',?,?,'业务价','',1)", (COMPANY, "sheet-" + price, json.dumps(
                                dict(category="不锈钢板", code=code, unit="kg", specification=thickness+" mm")), price))
        rate, issue = cost._rate(self.db, COMPANY, board)
        self.assertIsNone(rate)
        self.assertIn("不一致", issue)
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='sheet-18'")
        rate, _ = cost._rate(self.db, COMPANY, board)
        self.assertEqual((rate["unitPrice"], rate["reference"]), (14, False))
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='sheet-14'")
        self.assertEqual(cost._rate(self.db, COMPANY, board)[0]["unitPrice"], 16)
        self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.effectiveFrom','2999-01-01') "
                        "WHERE kind='sheet' AND basis='参考价'")
        self.assertIsNone(cost._rate(self.db, COMPANY, board)[0])

    def test_galvanized_uses_the_same_grade_at_all_thicknesses_never_the_carbon_price(self):
        plate = self.preview(fields=sample(cabinetMaterial="galvanized"))
        wrap, mount = plate["plates"]
        self.assertEqual((wrap["unitPrice"], mount["unitPrice"]), (4.55, 4.55))
        self.assertEqual(plate["subtotal"], 137.15)
        self.assertTrue(plate["complete"])
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='sheet-3'")
        self.assertIsNone(self.preview(fields=sample(cabinetMaterial="galvanized"))["subtotal"])
        self.db.execute("UPDATE price_catalog SET price=NULL WHERE kind='sheet'")
        unavailable = self.preview()
        self.assertIsNone(unavailable["subtotal"])
        self.assertIsNone(unavailable["total"])

    def test_plate_and_bound_part_share_live_price_density_and_revision(self):
        # Only the disposable fixture binds the A4 material expression to each grade.
        payload = json.loads(self.db.execute("SELECT payload FROM material_cost_library WHERE company=?",
                                            (COMPANY,)).fetchone()[0])
        key = "accessory-rate-2"
        for grade, rho, price in [("SUS304", 7.93, 16), ("SUS316", 7.98, 32.4)]:
            payload["bindings"][key]["selection"]["material"] = grade
            self.db.execute("UPDATE material_cost_library SET payload=? WHERE company=?", (json.dumps(payload), COMPANY))
            def pair():
                cabinet = cost._plate(self.db, COMPANY, dict(category="stainless", grade=grade,
                                      materialSource="技术选材"), cut("door", thickness=2), "SUS304")
                made, = cost.parts.calculate(self.db, COMPANY, dict(catalogParts={
                    "accessory": [dict(id=key, perUnit=1)]}))
                for prop in ("unitPrice", "density", "priceSource", "priceRevision"):
                    self.assertEqual(cabinet[prop], made[prop])
                return cabinet, made
            old, part = pair()
            self.assertEqual((part["density"], part["unitPrice"]), (rho, price))
            item = self.db.execute("SELECT id,revision FROM price_catalog WHERE company=? AND kind='sheet' "
                                   "AND json_extract(metadata,'$.code')=?", (COMPANY, grade)).fetchone()
            density = 7.94 if grade == "SUS304" else 7.98
            wb.price_library.update_price(self.db, COMPANY, item["id"], dict(
                price=str(price + 1), basis="业务价", note="试验", revision=item["revision"],
                details=dict(category="不锈钢板", code=grade, density=density)))
            now, changed = pair()
            self.assertEqual((changed["density"], changed["unitPrice"]), (density, price + 1))
            self.assertGreater(now["amount"], old["amount"])
            self.assertGreater(changed["amount"], part["amount"])
            self.assertEqual(changed["priceRevision"], item["revision"] + 1)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0], self.line)

    def test_saved_snapshot_validated_and_no_grade_override_persisted(self):
        fields = sample()
        saved = wb.save_line(self.db, QUOTE, KEYS[0], dict(key=KEYS[0], revision=self.revision,
                             fields=fields, status="confirmed"))["lines"][0]
        count = self.db.total_changes
        a = self.preview(revision=saved["revision"], fields=None, grade="SUS316")
        self.assertEqual(a["grade"], "SUS316")
        self.assertEqual(count, self.db.total_changes)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0], saved)

    def test_admin_preview_and_quote_keep_customer_unassigned(self):
        key = "af1aea93-ac56-450d-997d-c5fce43e3a1d"
        db = self.db
        self.addCleanup(setattr, db, "principal", db.principal)
        db.execute("INSERT INTO customers VALUES(?,?,1,'','fixture',1,?)",
                   (key, COMPANY, json.dumps(dict(name="试算客户", pendingOwner=True))))
        db.execute("UPDATE quotes SET header=json_set(header,'$.customerId',?) WHERE id=?", (key, QUOTE))
        db.principal = SimpleNamespace(id=db.owner, role="admin", temporary=False)
        count = db.total_changes
        self.assertEqual(self.preview()["grade"], "SUS304")
        self.assertEqual(count, db.total_changes)
        wb.quote_customers.guard_submission(db, COMPANY, wb.documents(db, QUOTE))
        self.assertEqual(count, db.total_changes)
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
