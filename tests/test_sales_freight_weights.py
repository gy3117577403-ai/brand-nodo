"""Freight uses the current, verified assembly once. No live quotes or CAD workers."""
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import uuid

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_ae_supplies, match_part
from test_sales_material import COMPANY, ROOT, sample, cut
import sales_cost_dependencies
import sales_freight
import sales_material
import sales_supplies


CABINET, OPTIONAL = KEYS[:2]
LOOSE = str(uuid.uuid5(uuid.UUID(QUOTE), "freight-standalone"))
BOX = "accessory-rate-2"
RING = "auxiliary-rate-6"


class FreightWeights(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        path = Path(directory.name) / "seed.sqlite3"
        wb.init(path)
        cls.seed = wb.connect(path)
        cls.addClassCleanup(cls.seed.close)
        cls.seed.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        with cls.seed as db:
            db.execute("BEGIN")
            match_ae_supplies(db, COMPANY)
            match_part(db, COMPANY, key=BOX, scope="AE-101:left")
            pick = dict(id=BOX, revision=wb.price_library.find(db, COMPANY, BOX)["revision"], perUnit=1)
            selected = {"accessory": [pick]}
            wb.register(db, *fixture())
            ring = dict(id=RING, revision=wb.price_library.find(db, COMPANY, RING)["revision"], perUnit=4)
            cabinet = sample(catalogParts={"auxiliary": [ring]})
            for key, fields in [(CABINET, cabinet), (OPTIONAL, sample(quantity="2", catalogParts=selected))]:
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
        self.db.sales_assets = path.parent
        mock = patch.object(sales_material._developments, "get", return_value=[cut(), cut("mount", thickness=2.5)])
        self.flat = mock.start()
        self.addCleanup(mock.stop)

    def read(self, key=CABINET, **data):
        request = dict(revision=0, origin=dict(key=CABINET, revision=1)) if key == LOOSE else dict(revision=1)
        return wb.preview_material_cost(self.db, QUOTE, key, dict(request, **data), cad_root=None)

    def setup_weight(self, key, mode, weight=None):
        rev = wb.price_library.find(self.db, COMPANY, key)["revision"]
        wb.price_library.update_price(self.db, COMPANY, key, dict(
            revision=rev, freight=dict(freightMode=mode, freightUnitKg=weight)))

    def test_only_actual_lock_group_and_installed_quantities(self):
        count = self.db.total_changes
        base = self.read()["freight"]
        self.assertEqual(base["rate"], 1)
        self.assertEqual(sorted(row["quantity"] for row in base["rows"]), [1, 1, 1, 4, 4, 4])
        self.assertTrue(all(row["status"] == "pending" and row["weight"] is None for row in base["rows"]))
        standard = self.read(OPTIONAL)["freight"]["rows"]
        self.assertNotIn(RING, {row["id"] for row in standard})
        for mode, size in [("none", 3), ("MS813", 4)]:
            rows = self.read(fields=sample(doorLock=mode))["freight"]["rows"]
            self.assertEqual(len(rows), size)
            self.assertFalse(any(r["code"] in ("30104000002", "30199000155", "30199000156") for r in rows))
        self.assertEqual(count, self.db.total_changes)

    def test_weight_and_rate_change_no_cad_no_sale_and_missing_price_is_independent(self):
        before = wb.documents(self.db, QUOTE)
        original = self.read()
        deps = sales_cost_dependencies.dependencies(self.db, COMPANY, QUOTE, before)[CABINET]
        self.setup_weight(RING, "include", 0.2575)
        changed = sales_cost_dependencies.dependencies(self.db, COMPANY, QUOTE, before)[CABINET]
        self.assertEqual({key for key in deps if deps[key] != changed[key]}, {"supplies"})
        self.db.execute("UPDATE price_catalog SET price=NULL WHERE id=?", (RING,))
        self.db.execute("UPDATE price_catalog SET price=NULL WHERE kind='sheet'")
        updated = self.read()
        self.assertTrue(all(r["weight"] and r["amount"] is None for r in updated["plates"]))
        ring, = [r for r in updated["freight"]["rows"] if r["id"] == RING]
        self.assertEqual((ring["status"], ring["unitKg"], ring["weight"]), ("include", .2575, 1.03))
        wb.price_library.update_price(self.db, COMPANY, wb.price_library.FREIGHT_ID,
                                      dict(revision=0, price="2.05"))
        current = self.read()
        self.assertEqual(current["freight"]["rate"], 2.05)
        self.assertEqual(current["freight"]["rows"], updated["freight"]["rows"])
        self.assertEqual([r["weight"] for r in original["plates"]], [r["weight"] for r in current["plates"]])
        self.assertEqual(self.flat.call_count, 1)
        self.assertEqual(before, wb.documents(self.db, QUOTE))

    def test_selected_and_independent_units_and_saved_cache(self):
        prior = wb.documents(self.db, QUOTE)
        self.setup_weight(BOX, "include", .35)
        for key, label, qty in [(OPTIONAL, "随柜选配", 2), (LOOSE, "独立附件", 3)]:
            result = self.read(key)
            row, = [r for r in result["freight"]["rows"] if r["id"] == BOX]
            self.assertEqual((row["weight"], row["group"], result["quantity"]), (.35, label, qty))
            saved = wb.cost_stamps(self.db, QUOTE, {}, cad_root=None)["lines"][key]["material"]
            self.assertEqual(saved["freight"], result["freight"])
        self.assertFalse(any(r["id"] == BOX for r in self.read()["freight"]["rows"]))
        self.setup_weight(BOX, "exempt")
        row, = self.read(LOOSE)["freight"]["rows"]
        self.assertEqual((row["status"], row["weight"]), ("exempt", 0))
        self.setup_weight(BOX, "pending")
        row, = self.read(LOOSE)["freight"]["rows"]
        self.assertEqual((row["status"], row["weight"]), ("pending", None))
        self.assertEqual(wb.documents(self.db, QUOTE), prior)

    def test_freight_edit_keeps_original_picks_but_does_not_validate_a_different_model(self):
        before = wb.documents(self.db, QUOTE)
        line = next(r for r in before["lines"] if r["key"] == OPTIONAL)
        def preview():
            return wb.preview_assembly(self.db, QUOTE, OPTIONAL, dict(revision=1, fields=line["fields"]))

        self.setup_weight(BOX, "include", .7)
        self.assertEqual(preview()["invalid"], [])
        self.assertEqual(self.read(LOOSE)["freight"]["rows"][0]["weight"], .7)
        self.assertEqual(wb.documents(self.db, QUOTE), before)
        self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.version',2) WHERE id=?", (BOX,))
        self.assertEqual(preview()["invalid"][0]["id"], BOX)
        self.assertRaises(wb.Problem, self.read, CABINET)
        self.assertEqual(wb.documents(self.db, QUOTE), before)

    def test_technical_catalogue_step_and_explicit_overrides(self):
        path = self.db.sales_assets / "meshes" / "jn-att-011-v1.json"
        path.parent.mkdir()
        self.assertIsNone(self.read(LOOSE)["freight"]["rows"][0]["weight"])
        path.write_text(json.dumps(dict(parts=[dict(valid=True, volume=100000)])), encoding="utf8")
        self.assertEqual(self.read(LOOSE)["freight"]["rows"][0]["weight"], .785)
        box, = [r for r in self.read(OPTIONAL)["freight"]["rows"] if r["id"] == BOX]
        self.assertEqual(box["unitKg"], .785)
        self.assertIn("STEP", box["source"])
        self.setup_weight(BOX, "pending")
        self.assertIsNone(self.read(LOOSE)["freight"]["rows"][0]["weight"])
        self.setup_weight(BOX, "include", .4)
        self.assertEqual(self.read(LOOSE)["freight"]["rows"][0]["weight"], .4)
        self.setup_weight(BOX, "auto")
        path.write_text(json.dumps(dict(parts=[dict(valid=False, volume=100000)])), encoding="utf8")
        self.assertIsNone(self.read(LOOSE)["freight"]["rows"][0]["weight"])
        self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.specification','A3') WHERE id=?", (BOX,))
        self.assertIn("不符", self.read(LOOSE)["freight"]["rows"][0]["issue"])

    def test_distinct_installations_and_repeated_sku_are_not_the_same_thing(self):
        item = dict(id="lock", name="门锁", code="L", unit="件", freightMode="include", freightUnitKg=.35)
        part = dict(id="lock", name="门锁", code="L", unit="件", perUnit=1)
        rows = [part, part, dict(part, path="a/lock", perUnit=2), dict(part, path="b/lock", charged=False),
                dict(part, path="c/lock", mode="children"), dict(part, path="mount", name="安装板")]
        kit = dict(part, key="kit:inner:0", quantity=1)
        freight = sales_freight.calculate(self.db, COMPANY, dict(spec={}, rows=rows), [dict(id="a")],
                                         {"lock": item}, supplies=dict(rows=[dict(kit, key="bom:lock"), kit, kit]))
        self.assertEqual([r["weight"] for r in freight["rows"]], [.35, .7, .35])
        self.assertEqual([r["group"] for r in freight["rows"]], ["标配附件", "随柜选配", "配套附件"])

    def test_metre_basis_never_multiplies_a_single_weight_by_metres(self):
        item = dict(id="rod", name="锁杆", unit="根", measure="metre", freightMode="include", freightUnitKg=.5)
        part = dict(item, perUnit=2, rod=dict(length=400))
        sheet = dict(spec={}, rows=[part, dict(part, path="other/rod", rod=None, perUnit=1.5)])
        rows = sales_freight.calculate(self.db, COMPANY, sheet, [], {"rod": item})["rows"]
        self.assertEqual((rows[0]["quantity"], rows[0]["weight"]), (2, 1))
        self.assertIsNone(rows[1]["weight"])
        self.assertIn("件数", rows[1]["issue"])

    def test_only_verified_engineering_bill_for_the_same_company_revision_path_and_model(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE engineering_tasks(company,id,quote_id);
            CREATE TABLE engineering_drawing_jobs(task_id,workspace,revision,state,model_hash,token);
            CREATE TABLE engineering_drawing_files(token,asset,content);
            CREATE TABLE price_catalog(company,id,kind,archived,price);
            INSERT INTO engineering_tasks VALUES('company','task','quote');
            INSERT INTO engineering_drawing_jobs VALUES('task',0,2,'ready','hash','token');
        """)
        row = dict(key="item/a", item="a", code="X", per=2, unitKg=.14, model=1, asset="a-v1", massSource="CAD 净体积")
        body = dict(hash="hash", revision="V02", bomRevision=4, qty=3, rows=[row])
        db.execute("INSERT INTO engineering_drawing_files VALUES('token','revision.json',?)", (json.dumps(body),))
        item = dict(id="a", name="连接件", code="X", version=1, asset="a-v1")
        sheet = dict(units=3, revision=4, spec={}, rows=[dict(id="a", name="连接件", code="X", perUnit=2,
                                                         modelVersion=1, modelAsset="a-v1")])

        def weight(company="company", revision=2):
            result = sales_freight.calculate(db, company, sheet, [], {"a": item}, task="task", revision=revision)
            return result["rows"][0]["weight"]

        self.assertEqual(weight(), .28)
        stamps = sales_cost_dependencies._delivery_stamps(
            db, {"engineering_drawing_jobs"}, "company", "quote", {"key": ("task", 1, 2, [(2, "model", None)])})
        self.assertEqual(stamps, {"key": ["token"]})
        self.assertIsNone(weight(company="foreign"))
        self.assertIsNone(weight(revision=1))
        sheet["revision"] = 3
        self.assertIsNone(weight())
        sheet["revision"] = 4
        for edit in [dict(item="b"), dict(asset="b-v1"), dict(model=2), dict(massSource="估算"), dict(per=1)]:
            changed = dict(body, rows=[dict(row, **edit)])
            db.execute("UPDATE engineering_drawing_files SET content=?", (json.dumps(changed),))
            self.assertIsNone(weight())
