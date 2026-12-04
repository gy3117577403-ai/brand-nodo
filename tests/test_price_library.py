import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import price_library as prices
from workspace_common import Problem


class PriceCatalogTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript(prices.SCHEMA)
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        self.addCleanup(self.db.close)
        self.root = Path(workspace.name)
        (self.root / "meshes").mkdir()
        (self.root / "meshes/a-v1.json").write_text("{}", encoding="utf-8")
        self.path = self.root / "catalog.json"
        self.path.write_text(json.dumps({"company": "nodo", "items": [
            dict(id="accessory-rate-1", kind="accessory", name="资料盒", code="A", unit="件", measure="piece",
                 price="12.0200", basis="参考价", version=1, selectable=True, asset="a-v1", mesh=True),
            dict(id="auxiliary-rate-1", kind="auxiliary", name="密封条", code="B", unit="米", measure="metre",
                 price=None, basis="参考价", selectable=True),
            dict(id="auxiliary-model-3", kind="auxiliary", name="待核对型材", code="C", unit="件", measure="piece",
                 price=None, basis="参考价", selectable=False),
        ]}), encoding="utf-8")
        prices.import_snapshot(self.db, "nodo", self.path)

    def set_price(self, revision=1):
        prices.update_price(self.db, "nodo", "accessory-rate-1", {
            "revision": revision, "price": "19.875", "basis": "业务价", "note": "价档依据",
        })

    def selected(self, revision=1, qty=2):
        return {"accessory": [dict(id="accessory-rate-1", revision=revision, perUnit=qty, price="0.01")]}

    def test_scope_and_mesh_are_independent_of_edit_rights(self):
        directory = lambda role, **scope: prices.directory(
            self.db, "nodo", "accessory", role, self.root, None, **scope
        )["items"][0]
        self.assertTrue(directory("admin")["meshUrl"].endswith("/mesh"))
        self.assertIsNone(directory("costing")["meshUrl"])
        self.assertTrue(directory("costing")["editable"])
        self.assertFalse(directory("engineering")["editable"])
        with self.assertRaises(Problem) as failure:
            directory("sales")
        self.assertEqual(failure.exception.status, 403)
        scoped = directory("sales", quote="the-quote", line="the-line")
        self.assertIn("/mesh?quote=the-quote&line=the-line", scoped["meshUrl"])
        self.assertFalse(scoped["editable"])
        self.assertIsNone(prices.asset_path(self.root, "../a-v1", "mesh"))

    def test_catalog_is_company_scoped_and_seed_does_not_replace_edits(self):
        with self.assertRaises(Problem):
            prices.import_snapshot(self.db, "other", self.path)
        self.assertEqual(prices.directory(self.db, "other", "accessory", "admin", self.root, None)["items"], [])
        self.set_price()
        prices.import_snapshot(self.db, "nodo", self.path)
        row = prices.find(self.db, "nodo", "accessory-rate-1")
        self.assertEqual((row["price"], row["revision"]), ("19.8750", 2))
        with self.assertRaises(Problem) as error:
            self.set_price()
        self.assertEqual(error.exception.status, 409)

    def test_quote_price_is_server_resolved_and_preserved_on_quantity_edit(self):
        saved = prices.quote_picks(self.db, "nodo", self.selected(), {})
        self.assertEqual(saved["accessory"][0]["price"], "12.0200")
        self.set_price()
        previous = prices.quote_picks(self.db, "nodo", self.selected(qty=3), saved)
        self.assertEqual((previous["accessory"][0]["price"], previous["accessory"][0]["perUnit"]), ("12.0200", 3))
        current = prices.quote_picks(self.db, "nodo", self.selected(revision=2), saved)
        self.assertEqual(current["accessory"][0]["price"], "19.8750")
        with self.assertRaises(Problem) as error:
            prices.quote_picks(self.db, "nodo", self.selected(), {})
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(prices.quote_picks(self.db, "nodo", None, saved), saved)

    def test_material_groups_qty_and_unset_price(self):
        picked = {"auxiliary": [dict(id="auxiliary-rate-1", revision=1, perUnit=1.125)]}
        result = prices.quote_picks(self.db, "nodo", picked, {})
        self.assertEqual(result["auxiliary"][0]["perUnit"], 1.125)
        self.assertIsNone(result["auxiliary"][0]["price"])
        with self.assertRaises(Problem):
            prices.quote_picks(self.db, "nodo", self.selected(qty=1.25), {})
        with self.assertRaises(Problem):
            prices.quote_picks(self.db, "nodo", {"accessory": picked["auxiliary"]}, {})
        picked["auxiliary"][0]["id"] = "auxiliary-model-3"
        with self.assertRaises(Problem):
            prices.quote_picks(self.db, "nodo", picked, {})
