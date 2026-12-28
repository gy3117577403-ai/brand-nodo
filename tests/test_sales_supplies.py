"""Exercise the real AE sales resolver and an isolated copy of the catalogue."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_ae_supplies
from test_sales_material import sample
import quote_bom
import sales_assembly
import sales_material
import sales_supplies as supplies

COMPANY = wb.COMPANY
ROOT = Path(__file__).resolve().parents[1]


class SupplyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        database = Path(folder.name) / "supply.sqlite3"
        wb.init(database)
        cls.db = wb.connect(database)
        cls.addClassCleanup(cls.db.close)
        cls.db.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        with cls.db as db:
            db.execute("BEGIN")
            match_ae_supplies(db, COMPANY)
            header, files = fixture()
            wb.register(db, header, files)
            cls.line = wb.documents(db, QUOTE)["lines"][0]
            cls.fields = wb.selection_fields(db, QUOTE, cls.line, sample(), bind=False)
            cls.original = sales_assembly.Assembly(db, COMPANY, cls.fields).check([])

    def setUp(self):
        self.db.execute("BEGIN")
        self.addCleanup(self.db.rollback)
        self.sheet = deepcopy(self.original)

    def read(self, fields=None, line=None):
        changes = self.db.total_changes
        req = dict(revision=(line or self.line)["revision"], partsOnly=True, fields=fields)
        data = wb.preview_material_cost(self.db, QUOTE, KEYS[0], req, cad_root=None)
        self.assertEqual(self.db.total_changes, changes)
        return data

    def ledger(self, *, selected=(), company=COMPANY, qty=1):
        return supplies.calculate(self.db, company, self.fields, self.sheet, selected, qty)

    def insert(self, key, name, spec, rate, unit, *, kind="auxiliary", **extra):
        meta = dict(name=name, code=key, unit=unit, specification=spec, measure="metre" if unit == "米" else "piece",
                    supplySource="测试", **extra)
        self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,0)",
                        (COMPANY, key, kind, json.dumps(meta), rate, "业务价", "", 4))
        return meta

    def test_exact_installation_cad_independent_and_ignores_client_rates(self):
        with patch.object(sales_material._developments, "get", side_effect=AssertionError("CAD called")):
            data = self.read(sample(salesAssembly={"standard": []}, supplies={"subtotal": 0}, quantity="2"))
        bill = data["supplies"]
        self.assertEqual((bill["subtotal"], bill["total"], bill["quantity"], bill["trial"], bill["complete"]),
                         (54.60, None, 2, True, False))
        rows = {r["name"]: r for r in bill["rows"]}
        self.assertEqual(len(rows), 7)
        self.assertEqual({r["name"]: r["amount"] for r in rows.values() if r["amount"] is not None},
                         {"AE 箱铰链配件": 20, "MS821 大锁": 23,
                          "配套锁杆（155）": 5.8, "配套锁杆（156）": 5.8})
        self.assertEqual({r["name"]: r["quantity"] for r in rows.values() if r.get("issue")},
                         {"安装板种焊螺柱": 6, "接地种焊螺柱": 2, "PU 发泡密封条": 1})
        self.assertEqual(rows["PU 发泡密封条"]["metres"], 5.45441)
        self.assertIn("铰链插销", rows["AE 箱铰链配件"]["companions"])
        self.assertNotIn("安装板", rows)
        self.assertIsNone(data["subtotal"])

    def test_current_lock_set_and_per_cabinet_quantity_replace_the_stock_set(self):
        for mode, keys, amount in [("MS813", {7: 1}, 43), ("MS813-pair", {7: 2}, 66), ("none", {}, 20),
                                   ("MS821", {8: 1, 10: 1, 11: 1}, 54.6), ("stock", {8: 1, 10: 1, 11: 1}, 54.6)]:
            with self.subTest(mode=mode):
                data = self.read(sample(doorLock=mode, quantity="2"))["supplies"]
                lock = {r["id"]: r["quantity"] for r in data["rows"] if r["group"] == "门锁组件"}
                self.assertEqual(lock, {f"auxiliary-rate-{k}": v for k, v in keys.items()})
                self.assertEqual((data["subtotal"], data["quantity"]), (amount, 2))

    def test_lifting_kit_is_optional_and_only_the_selected_depth_tier_is_charged(self):
        ring, plate = "30315000020", "FJ.AE.DHJQB.50"
        for depth, count in (("499", 2), ("500", 4), ("600", 4)):
            with self.subTest(depth=depth):
                fields = dict(self.fields, depth=depth)
                empty = sales_assembly.preview(self.db, COMPANY, fields, {}, {})
                self.assertTrue(empty["ready"], empty["message"])
                self.assertFalse({r["code"] for r in empty["standard"]} & {ring, plate})
                eye, = [p for p in empty["options"] if p["code"] == ring]
                self.assertEqual((eye["specification"], eye["perUnit"], eye["fixed"]),
                                 ("不锈钢配置", count, True))
                self.assertNotIn(plate, {r["code"] for r in empty["options"]})
                selected = {"auxiliary": [dict(id=eye["id"], revision=eye["revision"], perUnit=count)]}
                bill = self.read(sample(depth=depth, catalogParts=selected))
                self.assertNotIn(ring, {r["code"] for r in bill["supplies"]["rows"]})
                purchase, = bill["purchases"]["rows"]
                self.assertEqual((purchase["code"], purchase["quantity"], purchase["amount"]),
                                 (ring, count, count * 5.5))
                follower, = [r for r in bill["parts"] if r["code"] == plate]
                self.assertEqual((follower["quantity"], follower["amount"]), (count, None))

    def test_saved_lock_reprices_without_rewriting_the_frozen_sales_difference(self):
        saved = wb.save_line(self.db, QUOTE, KEYS[0], dict(key=KEYS[0], revision=self.line["revision"],
                             fields=sample(doorLock="MS813"), status="confirmed"))["lines"][0]
        self.assertEqual(self.read(line=saved)["supplies"]["subtotal"], 43)
        self.db.execute("""UPDATE price_catalog SET price='17.1234', basis='业务价', revision=revision+1,
                        metadata=json_set(metadata,'$.salesPrice','900.00') WHERE id='auxiliary-rate-7'""")
        updated = self.read(line=saved)["supplies"]
        lock, = [r for r in updated["rows"] if r.get("id") == "auxiliary-rate-7"]
        self.assertEqual((updated["subtotal"], lock["reference"], lock["priceRevision"]), (37.12, False, 2))
        self.db.execute("UPDATE price_catalog SET price=NULL WHERE id='auxiliary-rate-7'")
        missing = self.read(line=saved)["supplies"]
        self.assertEqual(missing["subtotal"], 20)
        self.assertIsNone(next(r for r in missing["rows"] if r.get("id") == "auxiliary-rate-7")["amount"])
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0], saved)

    def test_real_length_and_new_matching_stud_rates_without_visual_hole_counts(self):
        self.insert("stud", "安装板种焊螺柱", "M8×32", "0.35", "根")
        self.insert("earth", "接地种焊螺柱", "M6×14", "0.25", "根")
        self.insert("poly", "PU 发泡密封条", "R6", "2", "米")
        self.insert("other", "PU 发泡密封条", "R5", "199", "米")
        data = self.ledger(qty=2)
        self.assertEqual(data["subtotal"], 68.11)
        foam, = [r for r in data["rows"] if r["name"] == "PU 发泡密封条"]
        self.assertEqual((foam["lengthMm"], foam["amount"], foam["reference"]), (5454.41, 10.91, False))
        self.assertIn("÷ 1000", foam["formula"])
        self.insert("collision", "PU 发泡密封条", "R6", "83", "米")
        data = self.ledger()
        self.assertEqual(data["subtotal"], 57.2)
        self.assertIn("多个", next(r for r in data["rows"] if r["name"] == "PU 发泡密封条")["issue"])

    def test_configured_seals_are_charged_per_door_once_and_follow_live_metre_rate(self):
        rule = self.sheet["foamRule"]
        outer = dict(id="outside", name=rule["name"], code=rule["code"], perUnit=5.45441, unit="米")
        inner = dict(outer, id="inside", perUnit=5.23641, inner=True, parentItemId="leaf")
        self.sheet["configuration"] = dict(target="AE-101", revision=7, processes=[outer, inner])
        # The very same inner seal is represented in the installation plan.
        kit = dict(kind="foam", name="内门 PU 发泡密封条", code="R6", unit="圈", perUnit=1, length=5236.41)
        self.sheet["fixingPlan"] = dict(innerDoor=dict(kits=[kit]))

        def seals():
            bill = self.ledger(qty=2, selected=[{"id": "leaf"}])
            return [row for row in bill["rows"] if "发泡" in row["name"]]

        self.assertIsNone(supplies.foam_rate(self.db, COMPANY, rule))
        self.assertEqual([row["amount"] for row in seals()], [None, None])
        self.insert("poly", rule["name"], rule["code"], "2", "米")
        self.assertEqual(supplies.foam_rate(self.db, COMPANY, rule), "2")
        self.assertEqual([(r["metres"], r["amount"]) for r in seals()], [(5.45441, 10.91), (5.23641, 10.47)])
        self.db.execute("UPDATE price_catalog SET price='3',revision=revision+1 WHERE id='poly'")
        self.assertEqual([r["amount"] for r in seals()], [16.36, 15.71])
        self.sheet["linkage"]["foam"]["issue"] = "门板不足以容纳发泡路径"
        pending, valid = seals()
        self.assertIsNone(pending["amount"])
        self.assertIn("发泡轨迹", pending["issue"])
        self.assertEqual(valid["amount"], 15.71)
        del self.sheet["linkage"]["foam"]["issue"]
        self.assertIsNone(supplies.foam_rate(self.db, "another", rule))
        self.insert("collision", rule["name"], rule["code"], "80", "米")
        self.assertIsNone(supplies.foam_rate(self.db, COMPANY, rule))
        self.assertTrue(all("多个" in r["issue"] for r in seals()))
        self.sheet["configuration"].update(processes=[])
        self.assertEqual(seals(), [])

    def test_length_rule_multiplies_internal_count_once_even_for_a_pair_of_cabinets(self):
        item = self.insert("seal", "密封条", "R1", "4.125", "米")
        pick = dict(item, id="seal", perUnit=3.4, rule=dict(qty=dict(type="length", value=2, axis="height", offset=-100)))
        self.sheet = dict(rows=[pick], spec=self.sheet["spec"])
        result = self.ledger(qty=2)
        row, = result["rows"]
        self.assertEqual((row["quantity"], row["lengthMm"], row["metres"], row["amount"]), (2, 1700, 3.4, 14.03))
        self.assertEqual((result["complete"], result["total"], result["trial"]), (True, 28.06, False))
        pick["perUnit"] = 1.25  # A technical override is already in metres.
        self.assertEqual(self.ledger()["subtotal"], 5.16)
        pick.update(perUnit=1, rod=dict(length=915.5))
        self.assertEqual(self.ledger()["subtotal"], 3.78)
        for rod in [dict(length=0), dict(issue="冲突", length=200), dict(length=None)]:
            pick["rod"] = rod
            self.assertIsNone(self.ledger()["subtotal"])
        pick.pop("rod")
        pick["rule"]["qty"].pop("axis")
        self.assertIn("长度规则", self.ledger()["rows"][0]["issue"])

    def test_optional_parent_and_same_path_do_not_double_count_children_or_installation_plate(self):
        parts = {r["id"]: r for r in self.sheet["rows"]}
        root = dict(parts["auxiliary-rate-8"], mode="children")
        child = dict(parts["auxiliary-rate-10"], depth=1, path=root["id"] + "/rod")
        other = dict(parts["auxiliary-rate-11"], charged=False)
        self.sheet["rows"] = [root, child, deepcopy(child), other,
                              dict(id="mount", code="JN-ATT-002", name="原安装板", perUnit=1),
                              dict(id="ae-plate", code="AE03", name="标准板", perUnit=1),
                              dict(id="accessory-rate-82030100", name="安装板", perUnit=1)]
        self.sheet.pop("structurePlan")
        self.sheet.pop("foamRule")
        self.sheet["configuration"]["processes"] = []  # No door process in this isolated subassembly.
        self.assertEqual(self.ledger()["subtotal"], 5.8)
        self.assertEqual(self.ledger(selected=[root])["rows"], [])
        self.assertIsNone(self.ledger(company="another")["subtotal"])

    def test_inner_lock_and_measured_rod_are_distinct_from_outer_installation(self):
        original = next(r for r in self.sheet["rows"] if r["id"] == "auxiliary-rate-8")
        inner = {k: original[k] for k in ("code", "modelCode", "modelVersion", "modelAsset", "unit")}
        inner.update(kind="lock", name="内门 MS821 大锁", perUnit=1)
        rod = dict(name="内门上锁杆", kind="upper", perUnit=1, length=800, unit="根", code="30199000155")
        self.sheet["structurePlan"]["inner"] = dict(kits=[inner, rod])
        self.assertEqual(self.ledger()["subtotal"], 83.4)
        self.db.execute("""UPDATE price_catalog SET price='6',
                        metadata=json_set(metadata,'$.unit','米','$.measure','metre') WHERE id='auxiliary-rate-10'""")
        data = self.ledger()
        kit, = [r for r in data["rows"] if r["name"] == "内门上锁杆"]
        self.assertEqual((kit["metres"], kit["amount"]), (0.8, 4.8))
        prior = next(r for r in data["rows"] if r["name"] == "配套锁杆（155）")
        self.assertIsNone(prior["amount"])  # Do not re-use a changed unit on the archived outer BOM.

    def test_bound_spray_only_once_no_labour_material_or_finished_price(self):
        key = "accessory-rate-2"  # Real bound A4, referenced here as a standard instead of an option.
        m = json.loads(wb.price_library.find(self.db, COMPANY, key)["metadata"])
        pick = dict(id=key, code=m["code"], name=m["name"], specification=m["specification"], perUnit=2,
                    unit=m["unit"], measure=m["measure"], modelVersion=m["version"])
        self.sheet = dict(spec=self.sheet["spec"], rows=[pick])
        self.db.execute("UPDATE price_catalog SET price='888' WHERE id=?", (key,))
        data = self.ledger(qty=3)
        row, = data["rows"]
        self.assertEqual((row["baseAmount"], row["sprayAmount"], row["unitPrice"]), (0, 4.46, 2.23))
        self.assertEqual((data["subtotal"], data["total"]), (4.46, 13.38))
        self.assertIn("喷塑面积", row["sprayFormula"])
        self.assertFalse(self.ledger(selected=[pick])["rows"])

    def test_kit_follows_its_current_ownership_and_does_not_reprice_optional_hosts(self):
        key = "accessory-rate-2"
        m = json.loads(wb.price_library.find(self.db, COMPANY, key)["metadata"])
        kit = dict(code=m["code"], name=m["name"], unit=m["unit"], perUnit=2, owner="host")
        self.sheet = dict(spec=self.sheet["spec"], rows=[], fixingPlan=dict(outfit=dict(kits=[kit])))
        self.assertEqual(self.ledger(selected=[{"id": "host"}])["rows"], [])
        def material():
            extras = supplies.companion_parts(self.ledger())
            return sales_material.parts.calculate(self.db, COMPANY, self.fields, companions=extras)
        self.db.execute("UPDATE price_catalog SET kind='auxiliary',price='5.55' WHERE id=?", (key,))
        self.assertEqual(self.ledger()["subtotal"], 11.10)
        self.assertFalse(material())
        self.db.execute("UPDATE price_catalog SET kind='accessory' WHERE id=?", (key,))
        self.assertEqual(self.ledger()["subtotal"], 4.46)
        part, = material()
        self.assertEqual((part["id"], part["quantity"], part["amount"]), (key, 2, 13.58))
        # Two independent installations, with the same catalogue ID, count once each.
        saved = {"standard": [{"id": key, "perUnit": 1}]}
        made, = sales_material.parts.calculate(self.db, COMPANY, dict(self.fields, salesAssembly=saved),
                                               companions=supplies.companion_parts(self.ledger()))
        self.assertEqual((made["quantity"], made["amount"]), (3, 20.37))
        self.assertEqual(saved["standard"][0]["perUnit"], 1)

    def test_inconsistent_foam_path_or_changed_catalogue_identity_is_pending(self):
        self.sheet.pop("configuration")  # Archived before trees existed, so the original switch is authoritative.
        self.sheet["linkage"]["foam"] = dict(issue="门板不足以容纳发泡路径")
        self.db.execute("""UPDATE price_catalog SET metadata=json_set(metadata,'$.specification','新规格')
                        WHERE id='auxiliary-rate-8'""")
        data = self.ledger()
        self.assertEqual(data["subtotal"], 31.6)
        self.assertIsNone(next(r for r in data["rows"] if r["name"] == "MS821 大锁")["amount"])
        foam = next(r for r in data["rows"] if r["name"] == "PU 发泡密封条")
        self.assertIsNone(foam["amount"])
        self.assertIn("发泡", foam["issue"])
        self.sheet["linkage"]["settings"]["foam"] = False
        self.assertFalse(any(r["name"] == "PU 发泡密封条" for r in self.ledger()["rows"]))

    def test_verified_archive_beats_live_defaults_and_conflicting_archive_is_never_substituted(self):
        saved = wb.save_line(self.db, QUOTE, KEYS[0], dict(key=KEYS[0], revision=self.line["revision"],
                             fields=sample(), status="confirmed"))["lines"][0]
        sheet = quote_bom.for_technical(self.sheet)
        sheet["structurePlan"]["kits"][0]["perUnit"] = 8
        def effective(*args, source, include_mesh=False):
            self.assertFalse(include_mesh)
            source.update(assembly=sheet, revision=3)
            return {"revision": "V03"}
        with patch.object(sales_material.flat, "archive", side_effect=effective), patch.object(
                sales_assembly, "Assembly", side_effect=AssertionError("reconstructed live installation")):
            data = self.read(line=saved)["supplies"]
            self.assertIn("V03", data["source"])
            self.assertEqual(next(r for r in data["rows"] if r["name"] == "安装板种焊螺柱")["quantity"], 8)
            sheet["spec"]["width"] = 999
            self.assertIn("supplyIssue", self.read(line=saved))
            sheet["spec"]["width"] = 1000
            seal, = sheet["configuration"]["processes"]
            length = seal["perUnit"]
            seal["perUnit"] = 1
            self.assertIn("supplyIssue", self.read(line=saved))
            seal["perUnit"] = length
            sheet["rows"][0].update(perUnit=8, quantity=8)
            self.assertNotIn("supplies", self.read(line=saved))
            sheet.clear()
            self.assertIn("supplyIssue", self.read(line=saved))


if __name__ == "__main__":
    unittest.main()
