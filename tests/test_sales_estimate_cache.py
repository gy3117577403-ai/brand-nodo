"""Exercise the sales preview and refresh entry points. Only CAD measurements are simulated."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_ae_supplies
from test_sales_labor import plate
from test_sales_material import COMPANY, ROOT, cut, sample
import sales_coating
import sales_estimate_cache
import sales_labor_cad
import sales_material


class SalesEstimateCacheTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        path = Path(tmp.name) / "seed.sqlite3"
        wb.init(path)
        cls.seed = wb.connect(path)
        cls.addClassCleanup(cls.seed.close)
        cls.seed.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        with cls.seed as db:
            db.execute("BEGIN")
            match_ae_supplies(db, COMPANY)
            wb.register(db, *fixture())
            for key, finish in zip(KEYS, ("橘纹", "平光", "不喷塑")):
                wb.save_line(db, QUOTE, key, dict(revision=0, fields=sample(finish=finish), status="confirmed"))

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "quote.sqlite3"
        self.db = self.connect()
        self.seed.backup(self.db)
        self.cuts = [cut(), cut("mount", thickness=2.5)]
        self.solids = [plate("wrap", "stainless"), plate("mount", "galvanized")]
        flat = patch.object(sales_material._developments, "get", return_value=self.cuts)
        solid = patch.object(sales_labor_cad, "get", return_value=self.solids)
        self.flat, self.solid = flat.start(), solid.start()
        self.addCleanup(flat.stop)
        self.addCleanup(solid.stop)

    def connect(self, **kwargs):
        db = wb.connect(self.path, **kwargs)
        db.estimate_path = self.path
        self.addCleanup(db.close)
        return db

    def material(self, index=0, **data):
        return wb.preview_material_cost(self.db, QUOTE, KEYS[index], {"revision": 1, **data}, cad_root=None)

    def labor(self, index=0, save=False, **data):
        request = {"revision": 1, "version": 0, **data}
        return wb.labor_cost(self.db, QUOTE, KEYS[index], request, cad_root=None, save=save)

    def stamps(self, **data):
        return wb.cost_stamps(self.db, QUOTE, data, cad_root=None)["lines"]

    def price(self, key, amount):
        self.assertEqual(1, self.db.execute(
            "UPDATE price_catalog SET price=?,revision=revision+1 WHERE company=? AND id=?",
            (str(amount), COMPANY, key)).rowcount)

    def test_three_products_loaded_once_and_restored_after_reopening_with_no_business_writes(self):
        self.db.execute("PRAGMA query_only=ON")
        self.assertTrue(all("material" not in row and "labor" not in row for row in self.stamps().values()))
        results = {}
        for i in (0, 1, 2, 0, 2, 1):
            material = self.material(i)
            self.assertEqual(material["coating"]["subtotal"], (20.8, 24, 0)[i])
            self.assertEqual(self.labor(i, measureOnly=True), {"measured": True})
            results[KEYS[i]] = material
        self.assertEqual((self.flat.call_count, self.solid.call_count), (3, 3))
        self.assertEqual(self.db.total_changes, 0)
        self.db.close()
        self.db = self.connect()
        self.db.execute("PRAGMA query_only=ON")
        with patch.object(sales_material, "cabinet_context", side_effect=AssertionError("assembly read twice")):
            hydrated = self.stamps()
            for i, key in enumerate(KEYS):
                self.assertEqual(hydrated[key]["material"], results[key])
                self.assertEqual(hydrated[key]["labor"], {"measured": True})
                self.assertEqual(self.material(i), results[key])
            known = {key: value["stamp"] for key, value in hydrated.items()}
            with patch.object(sales_estimate_cache.Book, "load", side_effect=AssertionError("known details read")):
                current = self.stamps(known=known)
            self.assertTrue(all("material" not in row and "labor" not in row for row in current.values()))
        self.assertEqual((self.flat.call_count, self.solid.call_count), (3, 3))
        self.assertEqual(self.db.total_changes, 0)

    def test_pending_measurements_reuse_partial_components_and_are_not_final_results(self):
        self.flat.side_effect = [None, self.cuts]
        self.solid.side_effect = [None, self.solids]
        with patch.object(sales_material, "_components", wraps=sales_material._components) as components:
            partial = self.material()
            self.assertTrue(partial["pending"])
            self.assertEqual(self.material(partsOnly=True), partial["partial"])
            self.assertEqual(self.labor(measureOnly=True), {"pending": True})
            pending = self.stamps()[KEYS[0]]
            self.assertNotIn("material", pending)
            self.assertNotIn("labor", pending)
            full = self.material()
            self.assertEqual(full["supplies"], partial["partial"]["supplies"])
            self.assertEqual(self.labor(measureOnly=True), {"measured": True})
            self.assertEqual(components.call_count, 1)
        self.assertEqual(self.stamps()[KEYS[0]]["material"], full)

    def test_finish_and_mount_prices_recalculate_only_coating(self):
        original = self.material()
        second = self.material(1)
        before = self.stamps()
        with patch.object(sales_material, "_components", side_effect=AssertionError("parts repriced")), \
                patch.object(sales_material, "_plate", side_effect=AssertionError("plates repriced")):
            wb.save_coating_setting(self.db, QUOTE, KEYS[0], dict(revision=1, version=0, mode="平光"))
            changed = self.stamps()
            self.assertNotIn("material", changed[KEYS[0]])
            self.assertEqual(changed[KEYS[1]], before[KEYS[1]])
            mounted = self.material()
            self.assertEqual(mounted["coating"]["subtotal"], 44.8)
            self.assertEqual(mounted["coating"]["version"], 1)
            self.price("coating-2", 25)
            self.assertEqual(self.stamps()[KEYS[1]]["material"], second)
            repriced = self.material()
            self.assertEqual(repriced["coating"]["subtotal"], 44)
            self.assertEqual(repriced["plates"], original["plates"])
            self.assertEqual(repriced["supplies"], original["supplies"])
        self.assertEqual(self.flat.call_count, 2)

    def test_price_and_grade_invalidation_keep_the_measured_area_and_solid(self):
        first = self.material()
        ja = self.labor(method="JA", save=True)["result"]
        with patch.object(sales_coating, "calculate", side_effect=AssertionError("coating repriced")):
            self.price("auxiliary-rate-8", 25)
            with patch.object(sales_material, "_plate", side_effect=AssertionError("plates repriced")):
                lock = self.material()
            # Lifting rings are optional purchases, not part of the standard supply subtotal.
            self.assertNotIn("30315000020", {r["code"] for r in lock["supplies"]["rows"]})
            self.assertEqual(lock["supplies"]["subtotal"], 56.6)
            self.assertEqual(lock["plates"], first["plates"])
            self.price("sheet-3", 25)
            stamps = self.stamps()[KEYS[0]]
            self.assertNotIn("material", stamps)
            self.assertEqual(stamps["labor"], ja)
            sheet = self.material()
            self.assertEqual(sheet["plateSubtotal"], 653.71)
            self.assertEqual(sheet["coating"], first["coating"])
            alternate = self.material(grade="SUS316")
            self.assertNotEqual(alternate["plateSubtotal"], sheet["plateSubtotal"])
            self.assertEqual(self.stamps(grades={KEYS[0]: "SUS316"})[KEYS[0]]["material"], alternate)
            self.assertEqual(self.stamps()[KEYS[0]]["material"], sheet)
            self.assertNotEqual(self.labor(grade="SUS316", method="JA", version=1)["netWeight"], ja["netWeight"])
        self.assertEqual((self.flat.call_count, self.solid.call_count), (1, 1))

    def test_labor_choice_and_discount_never_remeasure_or_confirm_an_unselected_method(self):
        original = self.material()
        self.labor(measureOnly=True)
        self.assertNotIn("laborSetting", wb.documents(self.db, QUOTE)["lines"][0])
        ja = self.labor(method="JA", save=True)["result"]
        trial = self.labor(method="JE", version=1, discount=.9)
        self.assertNotEqual(ja["subtotal"], trial["subtotal"])
        self.assertEqual(self.stamps()[KEYS[0]]["labor"], ja)
        self.labor(method="JE", version=1, discount=.9, save=True)
        stamps = self.stamps()[KEYS[0]]
        self.assertEqual(stamps["labor"], trial)
        self.assertEqual(stamps["material"], original)
        self.assertEqual((self.flat.call_count, self.solid.call_count), (1, 1))

    def test_cross_series_kit_reprice_and_conflict_without_rebuilding_or_following_unrelated_jp(self):
        def add(key, name):
            meta = dict(name=name, code="JP-STUD", unit="根", specification="M8×32", measure="piece",
                        category="安装与固定", selectable=False, version=None, modelCode="", mesh=False)
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,0)",
                            (COMPANY, key, "auxiliary", json.dumps(meta), "0.35", "业务价", "", 1))
            self.db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (COMPANY, key, '["JP"]'))

        original = self.material()
        self.labor(measureOnly=True)
        before = self.stamps()[KEYS[0]]
        add("unrelated", "无关件")
        self.price("unrelated", 5)
        self.assertEqual(self.stamps()[KEYS[0]], before)
        add("stud", "安装板种焊螺柱")
        pending = self.stamps()[KEYS[0]]
        self.assertNotIn("material", pending)
        self.assertEqual(pending["labor"], {"measured": True})
        first = self.material()
        self.assertAlmostEqual(first["supplies"]["subtotal"], original["supplies"]["subtotal"] + 6 * .35)
        self.assertEqual(self.stamps()[KEYS[0]]["material"], first)
        self.price("stud", .6)
        self.assertNotIn("material", self.stamps()[KEYS[0]])
        current = self.material()
        self.assertAlmostEqual(current["supplies"]["subtotal"], original["supplies"]["subtotal"] + 6 * .6)
        add("duplicate", "安装板种焊螺柱")
        self.assertNotIn("material", self.stamps()[KEYS[0]])
        conflict = self.material()
        self.assertEqual(conflict["supplies"]["subtotal"], original["supplies"]["subtotal"])
        self.assertTrue(any("多个匹配" in r.get("issue", "") for r in conflict["supplies"]["rows"]))
        self.assertEqual((self.flat.call_count, self.solid.call_count), (1, 1))

    def test_unsaved_quantity_and_finish_keep_geometry_but_new_dimensions_do_not(self):
        original = self.material()
        labor = self.labor(method="JA")
        fields = sample(quantity="3", finish="平光")
        result = self.material(fields=fields)
        self.assertEqual(result["coating"]["total"], 72)
        self.assertEqual(result["supplies"]["quantity"], 3)
        self.assertEqual(self.stamps(drafts={KEYS[0]: fields})[KEYS[0]]["material"], result)
        self.assertAlmostEqual(self.labor(fields=fields, method="JA")["total"], 3 * labor["subtotal"])
        self.assertEqual(self.stamps()[KEYS[0]]["material"], original)
        self.assertEqual((self.flat.call_count, self.solid.call_count), (1, 1))
        fields = sample(width="950")
        self.material(fields=fields)
        self.labor(fields=fields, measureOnly=True)
        self.assertEqual((self.flat.call_count, self.solid.call_count), (2, 2))
        self.assertEqual(self.db.total_changes, 0)

    def test_quantity_only_after_real_lock_change_keeps_per_cabinet_cost(self):
        for rev, qty in ((1, "1"), (2, "2")):
            wb.save_line(self.db, QUOTE, KEYS[0],
                         dict(fields=sample(quantity=qty, doorLock="MS813"), revision=rev, status="confirmed"))
            value = self.material(revision=rev + 1)
            self.assertEqual(value["supplies"]["subtotal"], 43)
            self.assertEqual(value["supplies"]["quantity"], int(qty))
            self.assertAlmostEqual(value["coating"]["total"], int(qty) * 20.8)
        self.assertEqual(self.flat.call_count, 1)

    def test_submitted_or_receipted_line_cannot_restore_draft_labor(self):
        for i in range(2):
            self.labor(i, method="JA", save=True)
        before = self.stamps()
        self.db.execute("UPDATE lines SET status='submitted' WHERE id=?", (KEYS[0],))
        self.db.execute("INSERT INTO costing VALUES ('receipt',?,?,1,'{}','today')", (QUOTE, KEYS[1]))
        after = self.stamps(known={k: v["stamp"] for k, v in before.items()})
        for i, key in enumerate(KEYS[:2]):
            self.assertNotEqual(before[key]["stamp"], after[key]["stamp"])
            self.assertNotIn("labor", after[key])
            self.assertNotIn("labor", self.stamps()[key])
            with self.assertRaises(wb.Problem) as locked:
                self.labor(i, method="JA", version=1)
            self.assertEqual(locked.exception.status, 409)

    def test_access_and_history_are_checked_before_cache_read(self):
        self.material()
        original = self.db
        with patch.object(sales_estimate_cache.Store, "read", side_effect=AssertionError("unauthorized read")):
            self.db = self.connect(principal=SimpleNamespace(id="other", role="sales"))
            for operation in (self.stamps, self.material):
                with self.assertRaises(wb.Problem) as denied:
                    operation()
                self.assertEqual(denied.exception.status, 404)
            self.db = self.connect(principal=SimpleNamespace(id=original.owner, role="costing"))
            with self.assertRaises(wb.Problem) as denied:
                self.stamps()
            self.assertEqual(denied.exception.status, 403)
            self.db = original
            self.db.execute("INSERT INTO quote_versions VALUES ('v1',?,?,1,'{}','today','a','r')", (COMPANY, QUOTE))
            before = self.db.total_changes
            for operation in (self.stamps, self.material):
                with self.assertRaises(wb.Problem) as locked:
                    operation()
                self.assertEqual(locked.exception.status, 409)
            self.assertEqual(before, self.db.total_changes)

    def test_damaged_derived_values_are_rebuilt_without_touching_the_quote(self):
        value = self.material()
        path = sales_estimate_cache.Store(self.path, None).file
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("UPDATE estimates SET data=x'00'")
        self.assertNotIn("material", self.stamps()[KEYS[0]])
        self.assertEqual(self.material(), value)
        self.assertEqual(self.flat.call_count, 2)
        self.assertEqual(self.stamps()[KEYS[0]]["material"], value)
        self.assertEqual(self.db.total_changes, 0)


if __name__ == "__main__":
    unittest.main()
