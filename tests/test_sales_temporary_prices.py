"""Line-local temporary prices through the real AE selection and approval workflow."""
import json
import uuid

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import BOX, UNMATCHED
from test_sales_independent import IndependentAssemblyFixture
from workspace_common import Problem


class TemporarySalesPrices(IndependentAssemblyFixture):
    def setUp(self):
        super().setUp()
        with self.db:
            self.db.execute(
                "UPDATE price_catalog SET price=NULL,basis='参考价',metadata=json_remove(metadata,'$.salesPrice') "
                "WHERE company=? AND id=?", (wb.COMPANY, BOX))
        self.cabinet = dict(self.fields, catalogParts={"accessory": [dict(self.pick, perUnit=2)]})

    def catalogue(self):
        return dict(self.db.execute("SELECT * FROM price_catalog WHERE company=? AND id=?", (wb.COMPANY, BOX)).fetchone())

    def rows(self, changes=None, qid=QUOTE):
        return [dict(key=row["key"], revision=row["revision"], factor=0.8,
                     configuration=(changes or {}).get(row["key"], row["fields"]))
                for row in wb.sales_response(wb.documents(self.db, qid))["lines"]]

    def calculate(self, changes=None, qid=QUOTE):
        with self.db:
            response = wb.confirm_sales_calculation(self.db, qid, dict(lines=self.rows(changes, qid)))
        return response["result"]

    def reload_price(self):
        rows = self.rows()
        for row in rows:
            fields = row.pop("configuration")
            self.assertNotIn("salesPriceSnapshot", fields)
            # A read-only preview must use the server snapshot, even if a browser sends a different one.
            row["fields"] = dict(fields, temporaryPrices={BOX: 1}, salesPriceSnapshot={BOX: 1})
        return wb.calculate_sales_price(self.db, QUOTE, dict(lines=rows))

    def detail(self, result, key=KEYS[0]):
        matches = [d for d in result["priceAudit"][key]["priceDetails"] if d["key"] == BOX]
        self.assertEqual(len(matches), 1)
        return matches[0]

    def approve(self, result):
        def request():
            doc = wb.documents(self.db, QUOTE)
            return dict(lines=self.rows(), outputRevision=doc.get("draftQuoteOutput", {}).get("revision", 0))

        with self.db:
            generated = wb.mark_quote_generated(self.db, QUOTE, dict(request(), signature="temporary-sales"))
        with self.db:
            review = wb.submit_sales_review(self.db, QUOTE, dict(
                request(), generatedAt=generated["draftQuoteGenerated"]["at"]))
        self.assertEqual(review["review"]["status"], "approval")
        submitted = json.loads(wb.latest_review(self.db, QUOTE)["submitted_snapshot"])
        self.assertEqual(submitted["priceAudit"], result["priceAudit"])
        with self.assertRaises(Problem) as error:
            self.calculate({KEYS[0]: dict(self.line()["fields"], temporaryPrices={BOX: 1})})
        self.assertEqual(error.exception.status, 409)
        with self.db:
            wb.decide_supervisor_review(self.db, QUOTE, [wb.OWNER], dict(round=1, decision="approve"))
        version = self.db.execute("SELECT id FROM quote_versions WHERE quote_id=?", (QUOTE,)).fetchone()
        official = wb.quote_flow.get_version(self.db, wb.COMPANY, wb.OWNER, version["id"])
        self.assertEqual(official["priceAudit"], submitted["priceAudit"])
        self.assertEqual(official["amountCents"], round(result["total"] * 100))
        return official

    def test_ae_pending_temporary_change_reload_clear_and_approve(self):
        original = self.catalogue()
        pending = self.calculate({KEYS[0]: self.cabinet})
        self.assertEqual(self.detail(pending)["source"], "pending")
        self.assertIsNone(self.detail(pending)["amountCents"])
        self.assertTrue(pending["priceAudit"][KEYS[0]]["pending"])
        self.assertEqual(self.line()["status"], "confirmed")
        baseline = round(pending["total"] * 100)
        for cents in (1250, 1310):
            updated = self.calculate({KEYS[0]: dict(self.line()["fields"], temporaryPrices={BOX: cents})})
            row = self.detail(updated)
            self.assertEqual((row["source"], row["perUnit"], row["unitCents"], row["amountCents"]),
                             ("temporary", 2, cents, 2 * cents))
            # A file holder is not eligible for the cabinet discount. Two per cabinet, two cabinets.
            self.assertEqual(round(updated["total"] * 100), baseline + 4 * cents)
        saved = self.line()["fields"]
        self.assertEqual(saved["temporaryPrices"], {BOX: 1310})
        self.assertEqual(self.detail(self.reload_price()), row)
        self.assertEqual(self.detail(self.calculate()), row)
        self.assertEqual(self.line()["fields"]["temporaryPriceHistory"], saved["temporaryPriceHistory"])

        header, files = fixture()
        other = str(uuid.uuid4())
        header.update(id=other, code="S00049", lines=header["lines"][:1])
        with self.db:
            wb.register(self.db, header, {"p": files["p"]})
        self.assertEqual(self.detail(self.calculate({KEYS[0]: self.cabinet}, other))["source"], "pending")
        self.assertFalse(wb.documents(self.db, other)["lines"][0]["fields"].get("temporaryPrices"))
        cleared = self.calculate({KEYS[0]: dict(saved, temporaryPrices={})})
        self.assertEqual(self.detail(cleared)["source"], "pending")
        self.assertTrue(cleared["priceAudit"][KEYS[0]]["pending"])
        self.assertEqual(cleared["total"], pending["total"])
        self.assertEqual(self.detail(self.reload_price())["source"], "pending")
        fields = self.line()["fields"]
        self.assertFalse(fields.get("temporaryPrices"))
        history = fields["temporaryPriceHistory"]
        self.assertEqual([(h["key"], h["fromCents"], h["toCents"]) for h in history],
                         [(BOX, None, 1250), (BOX, 1250, 1310), (BOX, 1310, None)])
        self.assertTrue(all(h["actor"] and h["at"] and h["name"] == row["name"] for h in history))
        version = self.approve(cleared)
        self.assertEqual(version["selection"][0]["fields"]["temporaryPriceHistory"], history)
        self.assertEqual(self.catalogue(), original)

    def test_independent_discount_quantity_and_frozen_version(self):
        # An eligible category exercises rounding the discounted price per piece before multiplying.
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.category','内门附件') "
                            "WHERE company=? AND id=?", (wb.COMPANY, BOX))
        original = self.catalogue()
        cabinet, item = self.add(self.request(draft=self.fields))
        key = item["key"]
        pending = self.calculate()
        self.assertEqual(self.detail(pending, key)["source"], "pending")
        self.assertEqual(pending["lines"][1]["amount"], 0)
        priced = self.calculate({key: dict(item["fields"], temporaryPrices={BOX: 1283})})
        audit = priced["priceAudit"][key]
        self.assertEqual(self.detail(priced, key)["source"], "temporary")
        self.assertTrue(audit["discountable"])
        self.assertEqual((audit["cabinetCents"], audit["cabinetDiscountedCents"]), (1283, 1026))
        self.assertEqual(priced["lines"][1]["amount"], 30.78)
        self.assertEqual(priced["priceAudit"][cabinet["key"]], pending["priceAudit"][cabinet["key"]])
        self.assertFalse(self.line()["fields"].get("temporaryPrices"))
        approved = self.approve(priced)
        self.assertEqual(self.catalogue(), original)
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.salesPrice','560.00'),"
                            "revision=revision+1 WHERE company=? AND id=?", (wb.COMPANY, BOX))
        reread = wb.quote_flow.get_version(self.db, wb.COMPANY, wb.OWNER, approved["id"])
        self.assertEqual(reread, approved)

    def test_unbound_independent_item_can_be_left_blank_until_priced(self):
        key = str(uuid.uuid4())
        manual = dict(kind="accessory", quantity="3", unit="件", model="限位块", accessoryFacePrice="")
        # Existing, unbound independent lines predate the current cabinet matching workflow.
        with self.db:
            seed = wb.line_seed(dict(name="非标配件", quantity="3", unit="件"), 2)
            wb.insert_draft_line(self.db, QUOTE, key, seed, manual)
        result = self.calculate({KEYS[0]: self.fields, key: manual})
        detail, = result["priceAudit"][key]["priceDetails"]
        self.assertEqual((detail["source"], detail["amountCents"]), ("pending", None))
        priced = self.calculate({key: dict(manual, temporaryPrices={detail["key"]: 841})})
        self.assertEqual(priced["lines"][1]["amount"], 25.23)
        self.assertEqual(self.reload_price()["lines"][1]["amount"], 25.23)
        changed = self.calculate({key: dict(manual, model="新规格")})
        self.assertTrue(changed["priceAudit"][key]["pending"])
        with self.assertRaises(Problem):
            self.calculate({key: dict(manual, accessoryFacePrice="-5")})

    def test_bound_catalogue_item_with_only_a_new_sales_price(self):
        _, separate = self.add(self.request(draft=self.fields))
        key = separate["key"]
        picked, = separate["fields"]["catalogParts"]["accessory"]
        self.assertNotIn("assemblyScope", picked)
        self.assertIsNone(picked["price"])
        pending = self.calculate()
        self.assertEqual(self.detail(pending, key)["source"], "pending")
        with self.db:
            self.db.execute(
                "UPDATE price_catalog SET metadata=json_set(metadata,'$.salesPrice','11.50','$.selectable',json('false')),"
                "revision=revision+1 WHERE company=? AND id=?", (wb.COMPANY, BOX))
        # An existing, matched independent item remains valid even when unavailable for new picks.
        self.assertEqual(self.detail(self.reload_price(), key)["source"], "pending")
        rows = self.rows()
        for row in rows:
            row["fields"] = row.pop("configuration")
        preview = wb.calculate_sales_price(self.db, QUOTE, dict(lines=rows, refreshSalesPrices=True))
        self.assertEqual(self.detail(preview, key)["unitCents"], 1150)
        self.assertEqual(self.detail(self.reload_price(), key)["source"], "pending")
        refreshed = self.calculate()
        detail = self.detail(refreshed, key)
        self.assertEqual((detail["source"], detail["unitCents"]), ("catalog", 1150))
        self.assertIsNone(self.catalogue()["price"])
        self.assertEqual(refreshed["lines"][1]["amount"], 34.5)
        self.approve(refreshed)

    def test_restore_to_catalog_and_freeze_at_confirmation(self):
        def publish(price):
            with self.db:
                self.db.execute(
                    "UPDATE price_catalog SET metadata=json_set(metadata,'$.salesPrice',?),price=?,"
                    "basis='业务价',revision=revision+1 WHERE company=? AND id=?",
                    (price, price, wb.COMPANY, BOX))

        self.calculate({KEYS[0]: dict(self.cabinet, temporaryPrices={BOX: 1700},
                                     temporaryPriceHistory=[dict(actor="forged")])})
        saved = self.line()["fields"]
        history, = saved["temporaryPriceHistory"]
        self.assertNotEqual(history["actor"], "forged")
        publish("20.50")
        self.assertEqual(self.detail(self.reload_price())["unitCents"], 1700)
        restored = self.calculate({KEYS[0]: dict(saved, temporaryPrices={})})
        entry = self.detail(restored)
        self.assertEqual((entry["source"], entry["unitCents"]), ("catalog", 2050))
        self.assertFalse(restored["priceAudit"][KEYS[0]]["pending"])
        # A new library release must not silently change a generated or reviewed amount.
        publish("27.80")
        self.assertEqual(self.detail(self.reload_price()), entry)
        self.approve(restored)

    def test_forged_prices_rejected_without_mutation(self):
        self.calculate({KEYS[0]: self.cabinet})
        before = self.line()
        original = self.catalogue()
        for invalid in ({UNMATCHED: 1}, {BOX: -1}, {BOX: 3.5}, {BOX: True}, {BOX: "1250"}, {BOX: 100_000_000_001}):
            with self.subTest(invalid=invalid):
                with self.assertRaises(Problem):
                    self.calculate({KEYS[0]: dict(before["fields"], temporaryPrices=invalid)})
                self.assertEqual(self.line(), before)
        stale = self.rows({KEYS[0]: dict(before["fields"], temporaryPrices={BOX: 2500})})
        free = self.calculate({KEYS[0]: dict(before["fields"], temporaryPrices={BOX: 0})})
        self.assertEqual(self.detail(free)["source"], "temporary")
        self.assertEqual(self.detail(free)["unitCents"], 0)
        with self.assertRaises(Problem) as error, self.db:
            wb.confirm_sales_calculation(self.db, QUOTE, dict(lines=stale))
        self.assertEqual(error.exception.status, 409)
        source, copy = self.actions("copy", KEYS[0])["lines"]
        self.assertEqual(source["fields"]["temporaryPrices"], {BOX: 0})
        self.assertFalse(copy["fields"].get("temporaryPrices"))
        self.assertFalse(copy["fields"].get("temporaryPriceHistory"))
        self.assertEqual(self.catalogue(), original)
