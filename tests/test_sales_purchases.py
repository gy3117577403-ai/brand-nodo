"""Current purchase costs, independently of the frozen sales prices on a quote."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_ae_supplies, match_part
from test_sales_material import COMPANY, ROOT, sample, cut
import sales_material
import sales_supplies


BOX = "accessory-rate-2"
CABINET, OPTIONAL = KEYS[:2]
LOOSE = str(uuid.uuid5(uuid.UUID(QUOTE), "purchased-standalone"))


def move(db, kind):
    payload = dict(action="move", ids=[BOX], kind=kind)
    plan = wb.material_catalog.plan(db, COMPANY, payload, True)
    wb.material_catalog.apply(db, COMPANY, dict(payload, check=plan["check"]), True, "test", wb.now())


class PurchaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        path = Path(directory.name) / "purchases.sqlite3"
        wb.init(path)
        cls.seed = wb.connect(path)
        cls.addClassCleanup(cls.seed.close)
        cls.seed.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        with cls.seed as db:
            db.execute("BEGIN")
            match_ae_supplies(db, COMPANY)
            db.execute("UPDATE price_catalog SET basis='业务价' WHERE company=? AND id=?", (COMPANY, BOX))
            match_part(db, COMPANY, key=BOX, scope="AE-101:left")
            move(db, "auxiliary")
            pick = dict(id=BOX, revision=wb.price_library.find(db, COMPANY, BOX)["revision"], perUnit=1)
            selected = {"auxiliary": [pick]}
            wb.register(db, *fixture())
            for key, fields in [(CABINET, sample()), (OPTIONAL, sample(quantity="2", catalogParts=selected))]:
                wb.save_line(db, QUOTE, key, dict(fields=fields, revision=0, status="confirmed"))
            loose = dict(kind="accessory", model="A4 · 碳钢", catalogParts=selected)
            wb.append_product(db, QUOTE, dict(key=LOOSE, quantity="3", unit="件", name="单发资料盒",
                              selectionFields=loose, cabinetSource=dict(key=CABINET, revision=1)))

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / "quote.sqlite3"
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.seed.backup(self.db)
        self.db.execute("BEGIN")
        self.db.estimate_path = path
        mock = patch.object(sales_material._developments, "get", return_value=[cut(), cut("mount", thickness=2.5)])
        self.flat = mock.start()
        self.addCleanup(mock.stop)

    def read(self, key=OPTIONAL, **changes):
        request = dict(revision=1)
        if key == LOOSE:
            request = dict(revision=0, origin=dict(key=CABINET, revision=1))
        return wb.preview_material_cost(self.db, QUOTE, key, dict(request, **changes), cad_root=None)

    def stamps(self, **data):
        return wb.cost_stamps(self.db, QUOTE, data, cad_root=None)["lines"]

    def test_only_explicit_picks_charged_and_pending_supplies_stay_in_their_own_ledger(self):
        base = self.read(CABINET)
        empty = base["purchases"]
        self.assertEqual((empty["rows"], empty["subtotal"], empty["total"]), ([], None, None))
        self.assertEqual(len(empty["excluded"]), 5)
        self.assertTrue(all(row["group"] == "辅材已计" for row in empty["excluded"]))
        self.assertAlmostEqual(sum(row["amount"] for row in empty["excluded"]), 76.6)
        self.assertEqual(base["supplies"]["subtotal"], 76.6)
        purchase = self.read()["purchases"]
        self.assertEqual((purchase["subtotal"], purchase["total"]), (12.02, 24.04))
        self.assertEqual(purchase["excluded"], empty["excluded"])
        part, = purchase["rows"]
        self.assertEqual((part["id"], part["group"], part["quantity"]), (BOX, "随柜选配", 1))
        self.assertEqual(self.read(partsOnly=True)["purchases"], purchase)
        self.db.execute("UPDATE price_catalog SET price=NULL WHERE id='auxiliary-rate-8'")
        changed = self.read()["purchases"]
        lock, = [r for r in changed["excluded"] if r["id"] == "auxiliary-rate-8"]
        self.assertEqual((lock["amount"], lock["group"]), (None, "辅材待补"))
        self.assertEqual(changed["rows"], purchase["rows"])
        self.assertTrue(changed["complete"])

    def test_independent_rows_restore_by_parent_and_apply_order_quantity_once(self):
        value = self.read(LOOSE)
        ledger = value["purchases"]
        self.assertEqual((ledger["quantity"], ledger["subtotal"], ledger["total"]), (3, 12.02, 36.06))
        self.assertEqual(ledger["excluded"], [])
        self.assertEqual(ledger["rows"][0]["group"], "独立附件")
        self.assertEqual(value["parts"], [])
        stamp = self.stamps()[LOOSE]
        self.assertEqual(stamp["material"], value)
        self.assertEqual(stamp["originRevision"], 1)
        self.assertNotIn("labor", stamp)
        fields = next(l["fields"] for l in wb.documents(self.db, QUOTE)["lines"] if l["key"] == LOOSE)
        draft = dict(fields, quantity="7")
        cached = self.stamps(drafts={LOOSE: draft})[LOOSE]["material"]
        self.assertEqual(cached["purchases"]["total"], 84.14)
        self.assertEqual(self.read(LOOSE, fields=draft), cached)
        self.assertEqual(self.stamps()[LOOSE]["material"], value)
        for origin in (None, dict(key=OPTIONAL, revision=1), dict(key=CABINET, revision=2)):
            with self.assertRaises(wb.Problem) as conflict:
                self.read(LOOSE, origin=origin)
            self.assertEqual(conflict.exception.status, 409)
        self.assertEqual(self.db.total_changes, 0)
        self.flat.assert_not_called()

    def test_repricing_changes_cost_only_and_does_not_remeasure_or_touch_sales_records(self):
        before = wb.documents(self.db, QUOTE)
        self.read(LOOSE)
        self.read()
        original = self.stamps()
        self.db.execute("""UPDATE price_catalog SET price='25',basis='参考价',revision=revision+1,
                           metadata=json_set(metadata,'$.salesPrice','900') WHERE id=?""", (BOX,))
        changed = self.stamps(known={k: v["stamp"] for k, v in original.items()})
        for key, expected in ((LOOSE, 75), (OPTIONAL, 50)):
            self.assertNotIn("material", changed[key])
            self.assertNotEqual(changed[key]["stamp"], original[key]["stamp"])
            purchase = self.read(key)["purchases"]
            self.assertEqual((purchase["subtotal"], purchase["total"], purchase["trial"]), (25, expected, True))
            self.assertIn("参考价", purchase["rows"][0]["priceSource"])
        self.assertEqual(self.flat.call_count, 1)
        self.assertEqual(before, wb.documents(self.db, QUOTE))

    def test_reclassification_in_both_directions_preserves_frozen_lines(self):
        original = wb.documents(self.db, QUOTE)
        before = {key: self.read(key) for key in (OPTIONAL, LOOSE)}
        move(self.db, "accessory")
        for key in before:
            made = self.read(key)
            self.assertEqual((made["purchases"]["rows"], made["purchases"]["subtotal"]), ([], None))
            self.assertEqual(made["partSubtotal"], 6.79)
            self.assertEqual(self.stamps()[key]["material"], made)
        move(self.db, "auxiliary")
        for key in before:
            self.assertEqual(self.read(key), before[key])
        self.assertEqual(wb.documents(self.db, QUOTE), original)

    def test_future_missing_and_changed_specification_are_never_substituted(self):
        for edit, reason in (("price=NULL", "缺少单价"),
                             ("price='7',metadata=json_set(metadata,'$.effectiveFrom','2999-01-01')", "尚未生效"),
                             ("metadata=json_set(metadata,'$.effectiveFrom','','$.specification','A3')", "规格不符"),
                             ("archived=1", "停用")):
            with self.subTest(edit=edit):
                self.db.execute(f"UPDATE price_catalog SET {edit} WHERE id=?", (BOX,))
                purchase = self.read(LOOSE)["purchases"]
                self.assertFalse(purchase["complete"])
                self.assertIsNone(purchase["subtotal"])
                self.assertIsNone(purchase["total"])
                self.assertIn(reason, purchase["rows"][0]["issue"])

    def test_same_id_different_charged_installations_and_duplicate_path(self):
        catalog = sales_supplies.current_catalog(self.db, COMPANY)
        selected = [dict(id="a"), dict(id="b")]
        roots = [dict(row, mode="children") for row in selected]
        pick = dict(catalog[BOX], perUnit=1, depth=1, source="子件")
        rows = [*roots, dict(pick, path="standard/box"), dict(pick, path="a/box"),
                dict(pick, path="a/box"), dict(pick, path="b/box", perUnit=2),
                dict(pick, path="b/free", charged=False)]
        sheet = dict(rows=rows, spec={})
        supply = sales_supplies.calculate(self.db, COMPANY, {}, sheet, selected, 2, catalog=catalog)
        ledger = sales_supplies.purchases({}, sheet, selected, catalog, 2, supplies=supply)
        self.assertEqual([row["quantity"] for row in ledger["rows"]], [1, 2])
        self.assertEqual((ledger["subtotal"], ledger["total"]), (36.06, 72.12))
        self.assertEqual([row["amount"] for row in ledger["excluded"]], [12.02])

    def test_length_pricing_partial_totals_and_no_self_made_in_purchases(self):
        metre = dict(id="strip", kind="auxiliary", measure="metre", unit="米", revision=3, name="密封条",
                     specification="R1", price="4.125", basis="业务价")
        selected = [dict(metre, perUnit=3.4, rule=dict(qty=dict(type="length", axis="height", offset=-100, value=2))),
                    dict(metre, id="missing", perUnit=1, price=None),
                    dict(metre, id="made", perUnit=1, kind="accessory")]
        catalog = {p["id"]: p for p in selected}
        sheet = dict(rows=selected, spec=dict(height=1800))
        ledger = sales_supplies.purchases({}, sheet, selected, catalog, 2)
        part, missing = ledger["rows"]
        self.assertEqual((part["lengthMm"], part["quantity"], part["metres"], part["amount"]), (1700, 2, 3.4, 14.03))
        self.assertIn("每米", missing["issue"])
        self.assertEqual((ledger["subtotal"], ledger["total"], ledger["complete"]), (14.03, None, False))


if __name__ == "__main__":
    unittest.main()
