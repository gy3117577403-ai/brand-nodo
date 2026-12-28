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
        self.catalog = tree["items"]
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

    def test_one_rule_and_two_drawings_per_kit(self):
        kits = {r["id"]: r for r in self.catalog if r["kind"] == "kit"}
        self.assertEqual(set(kits), {library.RODS, library.POSTS})
        members = {p["id"] for kit in kits.values() for p in kit["parts"]}
        self.assertEqual(len(members), 4)
        self.assertFalse(members.intersection(r["id"] for r in self.catalog))
        self.assertFalse(self.db.execute("SELECT 1 FROM price_catalog WHERE id='auxiliary-model-17'").fetchone())
        spec = dict(width=1000, height=1800, depth=600, thickness=1.5, doors=1, door="single",
                    hinge="left", material="steel", doorWidth=994, doorHeight=1794, selected=["inner"])
        trial = library.preview(self.db, wb.COMPANY, dict(target="AE-101", spec=spec, nodes=list(self.nodes.values())))
        self.assertEqual(trial["errors"], [])
        self.assertCountEqual([(r["name"], r["quantity"], r["unit"]) for r in trial["rows"] if r["itemId"] in kits],
                              [("配套锁杆", 1, "套"), ("内门立柱", 1, "套")])
        self.release(0)
        inventory = library.standards.inventory(self.db, wb.COMPANY)
        info = library.material_catalog.catalog(self.db, wb.COMPANY)
        library.catalog_rules(self.db, wb.COMPANY, info, inventory, {})
        for item in kits.values():
            for p in item["parts"]:
                rules = inventory[p["id"]]["standard"]["rules"]
                self.assertEqual([r.get("kitBranch") for r in rules if r["target"] == "AE-101"],
                                 [item["id"].split(":")[-1]])
        # Exercise the stock expansion separately from the fixture's limited mount approvals.
        leaf = self.nodes["inner"]["itemId"]
        spec["model"] = "AE-101"
        binding = library.active(self.db, wb.COMPANY, info, inventory, spec)
        result = library.resolve_tree(inventory, spec, [leaf], {}, dict(binding, allowed={leaf}), True)
        self.assertEqual(result["warnings"], [])
        self.assertCountEqual([r["id"] for r in result["items"] if r["id"] in members], members)
        parents = result["configuration"]["parentItemIds"]
        for part in kits[library.POSTS]["parts"]:
            self.assertEqual(parents[part["id"]], leaf)
        lock = next(r["id"] for r in result["items"] if r["code"] == library.standards.AE_LARGE_LOCK)
        for part in kits[library.RODS]["parts"]:
            self.assertEqual(parents[part["id"]], lock)
        self.assertFalse(kits.keys() & {r["id"] for r in result["items"]})
        broken = library.resolve_tree(inventory, spec, [], {"removed": {kits[library.RODS]["parts"][0]["id"]}},
                                      binding, True)
        self.assertTrue(broken["warnings"])
        self.assertIsNone(broken["total"])

    def test_reject_individual_kit_members_and_duplicate_kit(self):
        posts = next(r for r in self.catalog if r["id"] == library.POSTS)
        self.nodes["copy"] = dict(self.nodes["posts"], id="copy")
        with self.assertRaises(Problem):
            self.release(0)
        self.nodes["copy"]["itemId"] = posts["parts"][0]["id"]
        with self.assertRaises(Problem):
            self.release(0)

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

    def test_optional_branch_is_bound_to_installed_hardware_and_not_a_loose_sale(self):
        self.nodes["ring"]["parent"] = "hinges"
        self.release(0)
        current = self.preview(quantity="2")
        eye, = [p for p in current["options"] if p["code"] == "30315000020"]
        self.assertFalse(eye["standalone"])
        self.assertIn(eye["parentItemId"], {r["id"] for r in current["standard"]})
        loose = {"auxiliary": [dict(id=eye["id"], revision=eye["revision"], perUnit=1)]}
        with self.assertRaises(Problem):
            sales_assembly.independent_pick(self.db, wb.COMPANY, QUOTE, dict(self.line, fields=sample()), loose)
        loose["auxiliary"][0]["perUnit"] = 4
        doc = wb.save_line(self.db, QUOTE, KEYS[0], dict(revision=self.line["revision"],
                           fields=sample(quantity="2", catalogParts=loose), status="confirmed"))
        fields = doc["lines"][0]["fields"]
        self.assertEqual([r["id"] for r in sales_assembly.parts(fields["catalogParts"])], [eye["id"]])
        snapshot = fields["salesAssembly"]
        self.assertEqual(snapshot["optionParents"], {eye["id"]: eye["parentItemId"]})
        plate, = [p for p in snapshot["standard"] if p.get("parentItemId") == eye["id"]]
        self.assertEqual((plate["perUnit"], plate["total"]), (4, 8))
        mounted = sales_assembly.handoff(self.db, wb.COMPANY, fields)
        self.assertCountEqual([(p["id"], p["quantity"]) for p in mounted["rows"]
                               if p["id"] in (eye["id"], plate["id"])], [(eye["id"], 8), (plate["id"], 8)])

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
