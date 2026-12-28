"""Sales and engineering consume the same released tree, including its non-sale processes."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_ae_supplies, match_part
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

    def test_persistent_match_cache_is_scoped_and_separate_from_current_prices(self):
        self.release(0)
        path = Path(self.db.execute("PRAGMA database_list").fetchone()[2])
        # A different quote deliberately reuses the same local line keys.
        other = str(uuid4())
        header, files = fixture()
        wb.register(self.db, dict(header, id=other), files)

        def read(count, *, quote=QUOTE, line=KEYS[0], **changes):
            data = dict(revision=self.line["revision"], fields=sample(**changes))
            value = wb.preview_assembly(self.db, quote, line, data, cache_path=path)
            self.assertTrue(value["ready"], value["message"])
            self.assertEqual(spy.call_count, count, (quote, line, changes))
            return value

        key = "auxiliary-rate-6"
        with patch.object(sales_assembly.Assembly, "choices", autospec=True, side_effect=sales_assembly.Assembly.choices) as spy:
            first = read(1)
            eye = next(p for p in first["options"] if p["id"] == key)
            self.assertTrue(Path(str(path) + ".sales-estimates").is_file())
            read(1)
            read(2, line=KEYS[1])
            read(3, quote=other)
            read(3)
            changed = read(3, finish="平光", color="RAL7035", quantity="3")
            self.assertEqual(changed["processes"][0]["total"], round(first["processes"][0]["perUnit"] * 3, 6))
            self.db.execute("UPDATE price_catalog SET price='19.25',revision=revision+1 WHERE company=? AND id=?",
                            (wb.COMPANY, key))
            updated = read(3)
            self.assertNotEqual(updated["matchVersion"], first["matchVersion"])
            current = next(p for p in updated["options"] if p["id"] == key)
            self.assertEqual(current["revision"], eye["revision"] + 1)
            read(4, depth="500")
            read(4)
            self.nodes["lock"]["replaceable"] = False
            self.release(1, publish=False)
            read(4)
            self.release(2)
            self.assertEqual(read(5)["configuration"]["revision"], 3)
            match_part(self.db, wb.COMPANY, key, "AE-101:left", matched=False)
            self.assertNotIn(key, {p["id"] for p in read(6)["options"]})

    def test_batch_reuses_cabinet_and_blocks_duplicate_sales(self):
        self.release(0)
        eye = next(item for item in self.preview()["options"] if item["code"] == "30315000020")
        loose = {"auxiliary": [dict(id=eye["id"], revision=eye["revision"], perUnit=1)]}
        args = self.db, wb.COMPANY, QUOTE, dict(self.line, fields=sample())
        group, = sales_assembly.independent_picks(*args, [loose])
        self.assertEqual(sales_assembly.parts(group)[0]["perUnit"], 1)
        with self.assertRaises(Problem) as duplicate:
            sales_assembly.independent_picks(*args, [loose, loose])
        self.assertIn("已独立报价", duplicate.exception.message)

    def test_preview_conflicts_use_actual_release_and_mount_plane(self):
        fixing = sales_assembly.ae_fixings
        rows = [dict(id=kind, code=code, modelCode=code, modelVersion=1)
                for kind, code in fixing.ae_outfit.CODES.items() if kind in ("weld", "slope")]
        rows.append(dict(id="ring", code=fixing.RING, modelCode="AE-PUR-" + fixing.RING, modelVersion=1))
        rows.extend(dict(id=key, code=key, modelVersion=1) for key in ("a", "b", "c", "d"))
        rows[-1]["mountEdition"] = dict(profile=dict(links=[dict(id="a", mode="exclude", version=1),
                                                           dict(id="b", mode="exclude", version=2)]))
        bounds = {key: [(False, side, 0, 0, 10, 15)]
                  for key, side in (("a", "inside"), ("b", "inside"), ("c", "outside"))}
        conflicts = sales_assembly.option_conflicts(rows, rectangles=bounds)
        self.assertEqual(conflicts, dict(ring=["slope", "weld"], weld=["ring", "slope"], slope=["ring", "weld"],
                                         a=["b", "d"], b=["a"], d=["a"]))

    def test_recover_nested_picks_across_catalogue_groups(self):
        def fit(chosen):
            allowed = {"parent": 1, "bad": 1}
            for pick in chosen:
                if pick["id"] == "bad":
                    raise Problem(409, "装配位置重叠")
                if pick["id"] not in allowed:
                    raise Problem(409, "请先选主件")
                allowed.update({"parent": {"child": 1}, "child": {"leaf": 1}}.get(pick["id"], {}))
            return {"configuration": {"options": allowed}}

        picks = [dict(id=key) for key in ("leaf", "bad", "child", "parent")]
        _, valid, invalid = sales_assembly.recover_selection(picks, fit([]), fit, set())
        self.assertEqual([item["id"] for item in valid], ["parent", "child", "leaf"])
        self.assertEqual(invalid, [dict(id="bad", reason="装配位置重叠")])

    def test_inner_positions_follow_panel_and_release_without_duplicate_stock(self):
        positions = [item for item in self.catalog if item["kind"] == "inner"]
        names = ["lock", "hinges", "brace", "strip", "lift"]
        self.assertCountEqual([p["id"] for p in positions], ["inner:" + name for name in names])
        for name in names:
            node = self.nodes["inner-" + name]
            self.assertEqual((node["parent"], node["mode"], node["itemId"]), ("inner", "optional", "inner:" + name))
        double = library.read(self.db, wb.COMPANY, {"target": ["AE-202"]}, True)
        self.assertFalse(any(p["kind"] == "inner" for p in double["items"]))
        library.mount_stud_rule.register_inner(self.db, wb.COMPANY, "test", wb.now())
        leaf = self.nodes["inner"]["itemId"]
        spec = dict(model="AE-101", width=1000, height=1800, depth=600, thickness=1.5, doors=1,
                    door="single", hinge="left", material="stainless")

        def resolve(selected, **override):
            inventory = library.standards.inventory(self.db, wb.COMPANY)
            info = library.material_catalog.catalog(self.db, wb.COMPANY)
            binding = library.active(self.db, wb.COMPANY, info, inventory, spec)
            # The cabinet fixture only grants approvals for a subset of the real catalogue.
            return library.resolve_tree(inventory, spec, selected, {}, dict(binding, allowed={leaf}, **override), True)

        self.assertNotIn("innerOptions", resolve([])["configuration"])
        self.assertNotIn("innerOptions", resolve([leaf], innerPanel=None)["configuration"])
        mounted = resolve([leaf])
        self.assertFalse(mounted["warnings"])
        self.assertEqual(mounted["configuration"]["innerOptions"], names)
        self.assertEqual([p["inner"] for p in mounted["configuration"]["processes"]], [False, True])
        self.assertTrue(set(library.INNER_OPTIONS).isdisjoint(mounted["configuration"]["parentItemIds"]))
        self.assertTrue(set(library.INNER_OPTIONS).isdisjoint(mounted["configuration"]["optionIds"]))
        with self.assertRaises(Problem):
            resolve([leaf, "inner:lock"])
        self.nodes["inner-lift"]["enabled"] = False
        self.release(0)
        self.assertEqual(resolve([leaf])["configuration"]["innerOptions"], names[:-1])
        for name in names:
            del self.nodes["inner-" + name]
        self.release(1)
        old = resolve([leaf])
        self.assertNotIn("innerOptions", old["configuration"])
        self.assertEqual(old["total"], mounted["total"])
        self.assertEqual([p["id"] for p in old["items"]], [p["id"] for p in mounted["items"]])

    def test_inner_positions_cannot_be_duplicated_or_rebound_to_outer_door(self):
        spec = dict(width=1000, height=1800, depth=600, thickness=1.5, doors=1, door="single", hinge="left",
                    material="stainless", doorWidth=994, doorHeight=1794, selected=["inner", "inner-strip", "inner-lock"])
        trial = library.preview(self.db, wb.COMPANY, dict(target="AE-101", spec=spec, nodes=list(self.nodes.values())))
        self.assertEqual(trial["errors"], [])
        self.assertFalse(any("内门安装条" in text for text in trial["warnings"]))
        self.assertEqual([p["reason"] for p in trial["rows"] if p["itemId"] == "inner:brace"], ["随安装条联动"])
        self.assertEqual(sum(row["id"] in ("lock", "inner-lock") for row in trial["rows"]), 2)
        self.nodes["copy"] = dict(self.nodes["inner-lock"], id="copy")
        with self.assertRaises(Problem):
            self.release(0)
        del self.nodes["copy"]
        self.nodes["inner-lock"]["parent"] = "outside"
        with self.assertRaises(Problem):
            self.release(0)
        self.nodes["inner-lock"].update(parent="inner", mode="standard")
        with self.assertRaises(Problem):
            self.release(0)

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
