"""Matched AE options use the confirmed sales price once, including placement-only models."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import BOX, UNMATCHED, seed_assembly
import mount_directory
import mount_stud_rule
import sales_assembly
from workspace_common import Problem


COMPANY = wb.COMPANY
LINE = KEYS[0]
LIFT = "auxiliary-model-9110"


class SalesAssemblyPriceTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "prices.db"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        with self.db:
            seed_assembly(self.db, COMPANY, stainless=True)
            header, files = fixture()
            header["lines"] = header["lines"][:1]
            wb.register(self.db, header, {"p": files["p"]})
        self.fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE", frontDoor="DOUBLE", doorHinge="",
                           width="1000", height="800", depth="300", thickness="1.5", quantity="2", unit="台",
                           material="SECC", mountMaterial="galvanized", finish="平光")
        # The mounting plate does not establish an enclosure price. Seed the prior
        # engineering stock so that a client-supplied material is never assumed trusted.
        body = dict(category="cold_rolled", grade="SECC", thickness=1.5)
        stock = dict(kind="cabinet", material="SECC", sheetStock=dict(body=body))
        with self.db:
            self.db.execute("UPDATE lines SET fields=? WHERE quote_id=? AND id=?", (wb.encoded(stock), QUOTE, LINE))

    def line(self):
        return wb.documents(self.db, QUOTE)["lines"][0]

    def request(self, **values):
        return dict(key=LINE, revision=self.line()["revision"], factor=1, **values)

    def price(self, fields):
        groups = fields.get("catalogParts", {})
        payload = dict(fields, accessories=groups.get("accessory", []), purchased=groups.get("auxiliary", []))
        return wb.calculate_sales_price(self.db, QUOTE, dict(lines=[self.request(fields=payload)]))

    def confirm(self, fields):
        with self.db:
            return wb.confirm_sales_calculation(self.db, QUOTE, dict(lines=[self.request(configuration=fields)]))["result"]

    def test_confirmed_box_reprice_and_resave_keep_frozen_rows(self):
        base = self.price(self.fields)
        pick = dict(id=BOX, revision=1, perUnit=2, price="999", salesPrice="999", assemblyScope="fake")
        fields = dict(self.fields, catalogParts=dict(accessory=[pick]), salesAssembly=dict(scope="fake", standard=[]))
        result = self.confirm(fields)
        self.assertAlmostEqual(result["total"] - base["total"], 50)
        self.assertEqual([p["id"] for p in result["priceAudit"][LINE]["attachments"]], [BOX])
        saved = self.line()["fields"]
        self.assertEqual(saved["salesAssembly"]["scope"], "AE-202")
        self.assertEqual(saved["catalogParts"]["accessory"][0]["price"], "12.50")
        self.assertEqual(saved["mountMaterial"], "galvanized")
        self.assertNotIn("materialBom", saved)
        with self.db:
            wb.price_library.update_price(self.db, COMPANY, BOX, dict(
                revision=1, price="37.50", basis="业务价", note="测试", details=dict(salesPrice="55.00")))
            wb.save_line(self.db, QUOTE, LINE, self.request(fields=saved, status="confirmed"))
        self.assertEqual(self.line()["fields"]["salesAssembly"], saved["salesAssembly"])
        self.assertEqual(self.line()["fields"]["catalogParts"], saved["catalogParts"])
        self.assertEqual(self.price(saved), result)

    def test_matched_cost_is_never_promoted_and_submitted_rate_is_preserved(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_remove(metadata,'$.salesPrice') WHERE id=?", (BOX,))
        configured = dict(self.fields, catalogParts={"accessory": [dict(id=BOX, revision=1, perUnit=2)]})
        pending = self.confirm(configured)["priceAudit"][LINE]
        self.assertTrue(pending["pending"])
        self.assertIsNone(pending["priceDetails"][0]["amountCents"])
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.salesPrice','22') WHERE id=?", (BOX,))
        line = self.line()
        def reprice(status):
            checked = [(dict(line, status=status), dict(fields=line["fields"], factor=1))]
            return wb.quick_quote.calculate_sales(self.db, COMPANY, checked, refresh=True)["priceAudit"][LINE]
        self.assertEqual(reprice("submitted"), pending)
        self.assertEqual(reprice("confirmed")["priceDetails"][0]["amountCents"], 4400)

    def test_standard_hinge_and_forged_match_rejected_for_both_sales_clients(self):
        for plate in (True, False):
            fields = dict(self.fields)
            if not plate:
                fields.pop("mountMaterial")
            standard = sales_assembly.Assembly(self.db, COMPANY, fields).base["rows"]
            hinge = next(part for part in standard if "铰链" in part["name"])
            self.assertEqual((hinge["perUnit"], hinge["quantity"]), (6, 12))
            for kind, key in (("auxiliary", hinge["id"]), ("accessory", UNMATCHED)):
                with self.subTest(plate=plate, key=key):
                    pick = dict(id=key, revision=1, perUnit=6, assemblyScope="AE-202", price="1", basis="业务价")
                    supplied = dict(fields, catalogParts={kind: [pick]}, salesAssembly=dict(scope="AE-202", standard=[]))
                    reason = "标配已包含" if key == hinge["id"] else "未适配"
                    with self.assertRaisesRegex(Problem, reason):
                        self.price(supplied)
                    with self.assertRaisesRegex(Problem, reason):
                        self.confirm(supplied)
                    with patch.object(wb.quote_calculation, "calculate") as calculator:
                        with self.assertRaisesRegex(Problem, reason):
                            wb.calculate_quote(self.db, QUOTE, dict(coefficients={}, lines=[self.request(fields=supplied)]))
                        calculator.assert_not_called()
                    with self.assertRaisesRegex(Problem, reason), self.db:
                        wb.insert_draft_line(self.db, QUOTE, KEYS[1], dict(number=2), supplied)
        self.assertEqual(self.line()["revision"], 0)

    def test_dedicated_lift_needs_real_match_and_exact_count_and_is_billed_once(self):
        rule = mount_stud_rule.AE_PROFILE["liftRule"]
        item = dict(name=rule["name"], code=rule["code"], modelCode=rule["code"], version=rule["modelVersion"],
                    mesh=True, asset="ae-ts015-v2", unit="件", measure="piece", category="柜内安装",
                    selectable=False, specification="通用", salesPrice="20.00")
        with self.db:
            self.db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                            "VALUES(?,?,'auxiliary',?,'12.50','业务价','',1)", (COMPANY, LIFT, json.dumps(item)))
            self.db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (COMPANY, LIFT, '["AE-202"]'))
            mount_stud_rule.register_door_lift(self.db, COMPANY, "test", wb.now())
        pick = dict(id=LIFT, revision=1, perUnit=2, assemblyScope="AE-202")
        fields = dict(self.fields, catalogParts=dict(auxiliary=[pick]))
        with self.assertRaises(Problem):
            self.price(fields)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            book = mount_directory.directory(self.db, COMPANY)
            mount_directory.update(self.db, COMPANY, dict(task="match", kind="material", id=LIFT, scope="AE-202",
                                   revision=book["revision"], matchToken=book["adaptations"][LIFT]["matchToken"]),
                                   "test", wb.now())
        with self.assertRaises(Problem):
            wb.price_library.quote_picks(self.db, COMPANY, fields["catalogParts"], {})
        with self.assertRaises(Problem):
            self.price(dict(fields, catalogParts=dict(auxiliary=[dict(pick, perUnit=1)])))
        with self.assertRaises(Problem):
            self.price(dict(fields, model="AE_SINGLE", frontDoor="RIGHT_SINGLE"))
        base = self.price(self.fields)
        result = self.confirm(fields)
        # The 12.50 purchase price is not a selling rate. Two per cabinet, two cabinets.
        self.assertAlmostEqual(result["total"] - base["total"], 80)
        self.assertEqual([p["price"] for p in result["accessories"]], [20])
        saved = self.line()["fields"]
        sheet = sales_assembly.handoff(self.db, COMPANY, saved)
        self.assertEqual([(r["perUnit"], r["quantity"]) for r in sheet["rows"] if r["id"] == LIFT], [(2, 4)])
        with self.db:
            wb.mark_quote_generated(self.db, QUOTE, dict(lines=[self.request(configuration=saved)],
                                    outputRevision=0, signature="test"))

    def test_unchanged_pre_matching_line_keeps_its_original_selection(self):
        old = dict(self.fields)
        old.pop("mountMaterial")
        raw = dict(accessory=[dict(id=UNMATCHED, revision=1, perUnit=2)])
        old["catalogParts"] = wb.price_library.quote_picks(self.db, COMPANY, raw, {}, cabinet=old, confirm=True)
        with self.db:
            self.db.execute("UPDATE lines SET fields=?,status='confirmed' WHERE quote_id=? AND id=?",
                            (wb.encoded(old), QUOTE, LINE))
        result = self.confirm(old)
        self.assertAlmostEqual(result["total"] - result["discounted"][0]["amount"], 8)
        self.assertNotIn("salesAssembly", self.line()["fields"])
        self.assertEqual(self.line()["fields"]["catalogParts"], old["catalogParts"])


if __name__ == "__main__":
    unittest.main()
