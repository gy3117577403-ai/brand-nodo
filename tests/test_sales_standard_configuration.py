"""Sales and engineering consume the same released tree, including its non-sale processes."""
from pathlib import Path
import tempfile
import unittest

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_ae_supplies
from test_sales_material import sample
import sales_assembly
import standard_library as library
from workspace_common import Problem


class ConfiguredSales(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        path = Path(folder.name) / "sales.sqlite3"
        wb.init(path)
        cls.db = wb.connect(path)
        cls.addClassCleanup(cls.db.close)
        book = Path(__file__).resolve().parents[1] / "data/price-library/catalog.sql"
        cls.db.executescript(book.read_text(encoding="utf8"))
        with cls.db as db:
            db.execute("BEGIN")
            match_ae_supplies(db, wb.COMPANY)
            wb.register(db, *fixture())

    def setUp(self):
        self.db.execute("BEGIN")
        self.addCleanup(self.db.rollback)
        self.line = wb.documents(self.db, QUOTE)["lines"][0]
        tree = library.read(self.db, wb.COMPANY, {"target": ["AE-101"]}, True)
        self.nodes = {n["id"]: n for n in tree["nodes"]}

    def release(self, revision, *, publish=True):
        spec = dict(width=1000, height=1800, depth=600, thickness=1.5, doors=1, door="single",
                    hinge="left", material="stainless", doorWidth=994, doorHeight=1794)
        body = dict(target="AE-101", spec=spec, nodes=list(self.nodes.values()), revision=revision, publish=publish)
        return library.save(self.db, wb.COMPANY, body, "test", wb.now())

    def preview(self, **changes):
        result = wb.preview_assembly(self.db, QUOTE, KEYS[0], dict(revision=self.line["revision"], fields=sample(**changes)))
        self.assertTrue(result["ready"], result["message"])
        return result

    def test_price_catalog_and_sales_hide_the_same_disabled_branch_after_publish(self):
        def ring_rules():
            info = library.material_catalog.catalog(self.db, wb.COMPANY)
            inventory = library.standards.inventory(self.db, wb.COMPANY)
            links = library.standards.catalog_relations(info, inventory)
            library.catalog_rules(self.db, wb.COMPANY, info, inventory, links)
            rules = inventory["auxiliary-rate-6"]["standard"]["rules"]
            return [r["mode"] for r in rules if r["target"] == "AE-101"]
        self.assertEqual(ring_rules(), ["optional"])
        self.nodes["top"]["enabled"] = False
        self.release(0, publish=False)
        self.assertEqual(ring_rules(), ["optional"])
        self.release(1)
        self.assertEqual(ring_rules(), [])
        self.assertFalse(any(p["code"] == "30315000020" for p in self.preview()["options"]))

    def test_published_tree_drives_picker_but_draft_and_forged_quantities_do_not(self):
        self.release(0)
        self.nodes["ring"]["enabled"] = False
        self.release(1, publish=False)
        result = self.preview(quantity="2")
        self.assertEqual(result["configuration"], {"target": "AE-101", "revision": 1})
        eye, = [p for p in result["options"] if p["code"] == "30315000020"]
        self.assertEqual((eye["perUnit"], eye["fixed"]), (4, True))
        process, = result["processes"]
        self.assertEqual((process["perUnit"], process["total"]), (5.45441, 10.90882))
        self.assertNotIn("price", process)
        picks = {"auxiliary": [dict(id=eye["id"], revision=eye["revision"], perUnit=4)]}
        mounted = self.preview(catalogParts=picks)
        self.assertFalse(mounted["invalid"])
        child, = [r for r in mounted["standard"] if r["code"] == "FJ.AE.DHJQB.50"]
        self.assertEqual((child["perUnit"], child["parentItemId"]), (4, eye["id"]))
        self.assertNotIn(eye["id"], {r["id"] for r in mounted["standard"]})
        picks["auxiliary"][0]["perUnit"] = 1
        self.assertTrue(self.preview(catalogParts=picks)["invalid"])
        self.release(2)
        removed = self.preview(catalogParts=picks)
        self.assertFalse(any(p["id"] == eye["id"] for p in removed["options"]))
        self.assertTrue(removed["invalid"])
        with self.assertRaises(Problem):
            sales_assembly.independent_pick(self.db, wb.COMPANY, QUOTE, dict(self.line, fields=sample()), picks)

    def test_unchanged_confirmation_replays_its_release_without_repricing_or_exposing_prices(self):
        self.release(0)
        saved = wb.save_line(self.db, QUOTE, KEYS[0], dict(key=KEYS[0], revision=self.line["revision"],
                             fields=sample(salesAssembly={"configuration": {"revision": 9}}), status="confirmed"))
        self.line = saved["lines"][0]
        snapshot = self.line["fields"]["salesAssembly"]
        self.assertEqual(snapshot["configuration"]["revision"], 1)
        self.nodes["lock"]["replaceable"] = False
        self.release(1)
        updated = self.preview()
        self.assertEqual(updated["configuration"]["revision"], 2)
        self.assertEqual([x["value"] for x in updated["doorLock"]["options"]], ["stock"])
        sheet = sales_assembly.handoff(self.db, wb.COMPANY, self.line["fields"])
        self.assertEqual(sheet["configuration"]["revision"], 1)
        process, = sheet["configuration"]["processes"]
        self.assertEqual(process["perUnit"], 5.45441)
        self.assertFalse(set(process) & wb.material_bom.PRIVATE)
        self.assertEqual({r["id"] for r in sheet["rows"]}, {r["id"] for r in snapshot["standard"]})

    def test_newly_linked_plate_is_handed_off_once_without_becoming_a_second_sale(self):
        self.release(0)
        fields = wb.selection_fields(self.db, QUOTE, self.line, sample(), bind=False)
        assembly = sales_assembly.Assembly(self.db, wb.COMPANY, fields)
        key = "auxiliary-rate-6"
        sheet = assembly.check([dict(assembly.options[key], perUnit=4)])
        included = wb.quote_bom.standard(sheet)
        picks = sales_assembly.parts(wb.quote_bom.picks(sheet))
        self.assertEqual([item["id"] for item in picks], [key])
        self.assertEqual([p["perUnit"] for p in included if p["code"] == "FJ.AE.DHJQB.50"], [4])
        self.assertCountEqual([r["id"] for r in sheet["rows"]], [r["id"] for r in included + picks])
