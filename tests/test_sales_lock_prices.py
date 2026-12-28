"""Net cabinet lock replacement using isolated AE installations and catalogue prices."""
import json
from unittest.mock import patch

from test_sales_assembly import SalesSelectionFixture, QUOTE, KEYS, Problem, wb
from test_sales_door_lock import seed_locks


class LockPriceTests(SalesSelectionFixture):
    stainless = True

    def setUp(self):
        super().setUp()
        with self.db:
            seed_locks(self.db, wb.COMPANY)
        self.fields.update(cabinetMaterial="cold_rolled", mountMaterial="galvanized")
        self.large = dict(self.fields, doorLock="MS821")
        self.bare = dict(self.fields, doorLock="none")
        rates = [dict(series="AE", material="SECC", width=1000, height=800, depth=300, unitPrice=1000, serial=1)]
        face = patch.object(wb.quick_quote, "face_rows", return_value=rates)
        face.start()
        self.addCleanup(face.stop)

    def edit_price(self, number, *, sale=None, reference="2.00", basis="参考价"):
        key = "auxiliary-rate-" + str(number)
        row = self.db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?", (wb.COMPANY, key)).fetchone()
        meta = json.loads(row["metadata"])
        meta.pop("salesPrice", None)
        if sale:
            meta["salesPrice"] = sale
        self.db.execute("UPDATE price_catalog SET metadata=?,price=?,basis=? WHERE company=? AND id=?",
                        (json.dumps(meta), reference, basis, wb.COMPANY, key))

    def test_quantity_and_discount_apply_once_to_net_installation(self):
        for fields, delta in ((self.fields, 0), (self.large, 14), (self.bare, -20),
                              (dict(self.fields, doorLock="MS813-pair"), 0)):
            with self.subTest(choice=fields.get("doorLock")):
                result = wb.calculate_sales_price(self.db, QUOTE, dict(lines=[self.payload(fields, factor=.8)]))
                audit = result["priceAudit"][KEYS[0]]
                self.assertEqual(audit["cabinetCents"], (1000 + delta) * 100)
                self.assertEqual(audit.get("doorLockDeltaCents", 0), delta * 100)
                self.assertEqual(wb.quick_quote.component_unit_cents(audit, {}), (1000 + delta) * 80)
                self.assertEqual(result["total"], round((1000 + delta) * .8 * 2, 2))
                self.assertEqual((result["accessories"], audit["attachments"]), ([], []))

    def test_reference_is_per_part_only_when_sales_price_is_missing(self):
        self.edit_price(9202, sale="10", reference="100")
        self.edit_price(9203, reference="25")
        self.edit_price(9204, sale="4", reference="12")
        self.edit_price(9205, reference="3")
        expected = 25 + 4 + 3 - 10 * 2
        self.assertEqual(self.preview(self.large)["doorLock"]["deltaCents"], expected * 100)
        self.assertEqual(self.price(self.large)["total"], 2 * (1000 + expected))
        self.assertEqual(self.price(self.bare)["total"], 1960)
        self.edit_price(9205, reference="3", basis="业务价")
        self.assertIsNone(self.preview(self.large)["doorLock"]["deltaCents"])
        result = self.price(self.large)
        audit = result["priceAudit"][KEYS[0]]
        self.assertTrue(audit["pending"])
        missing, = [row for row in audit["priceDetails"] if row["source"] == "pending"]
        self.assertEqual((missing["key"], missing["amountCents"]), ("outer:MS821:auxiliary-rate-9205", None))
        self.assertEqual(result["total"], 2 * (1000 + expected - 3))
        filled = dict(self.large, temporaryPrices={missing["key"]: 300})
        details = wb.quick_quote.price_details(self.db, wb.COMPANY, filled)
        self.assertEqual(sum(p["amountCents"] for p in details), expected * 100)
        self.assertEqual(self.price(self.fields)["total"], 2000)

    def test_ignore_client_amount_freeze_price_and_restore_stock(self):
        forged = dict(self.large, salesAssembly={"doorLock": {"value": "MS821", "deltaCents": -99999}},
                      doorLockDeltaCents=-99999)
        self.assertEqual(self.price(forged)["total"], 2028)
        frozen = self.confirm(forged)["selection"]["lines"][0]["fields"]
        self.assertEqual(frozen["salesAssembly"]["doorLock"]["deltaCents"], 1400)
        self.assertIn("MS821", frozen["quoteRemark"])
        self.edit_price(9203, sale="60")
        self.assertEqual(self.price(forged)["total"], 2028)
        self.assertEqual(self.price(self.fields)["total"], 2028, "legacy projections omit the manual lock")
        restored = self.confirm(dict(self.fields, doorLock="stock"))
        self.assertEqual(restored["result"]["total"], 2000)
        self.assertNotIn("doorLock", self.line()["fields"])
        self.assertNotIn("MS821", self.line()["fields"]["quoteRemark"])

    def test_adjusted_price_is_invalidated_only_for_changed_line(self):
        doc = self.confirm(self.large)["selection"]
        line = doc["lines"][0]
        header = json.loads(wb.record(self.db, QUOTE)["header"])
        other = {"unitPriceCents": 999}
        header["draftQuoteOutput"] = dict(revision=2, seriesDiscountFactors={"AE": .9}, edits={
            line["key"]: dict(note="客户指定颜色", unitPriceCents=77700, componentPrices={"cabinet": 77700}),
            "other": other,
        })
        self.db.execute("UPDATE quotes SET header=? WHERE id=?", (json.dumps(header), QUOTE))
        req = dict(lines=[self.payload({}, configuration=self.bare, factor=1)], pricing=dict(revision=2))
        result = wb.confirm_sales_calculation(self.db, QUOTE, req)
        output = result["selection"]["draftQuoteOutput"]
        self.assertEqual(output["edits"], {line["key"]: {"note": "客户指定颜色"}, "other": other})
        self.assertEqual(output["revision"], 3)
        self.assertEqual(result["result"]["total"], 1764)
        self.assertIn("不装锁", self.line()["fields"]["quoteRemark"])
        with self.assertRaises(Problem):
            wb.require_reviewed_configuration(line["fields"], self.line()["fields"])
