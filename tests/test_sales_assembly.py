"""Exercise sales assembly and pricing against an isolated technical catalogue."""
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid

from selection_fixture import KEYS, QUOTE, fixture, wb
import mount_directory
import mount_reviews
import mount_stud_rule
from workspace_common import Problem

BOX = "accessory-rate-9101"
UNMATCHED = "accessory-rate-9102"


def seed_assembly(db, company):
    """Add fictional parts, a scoped technical verdict and its actual match binding."""
    def add(key, name, code, targets, price="2.00", **extra):
        metadata = dict(name=name, code=code, specification="普钢配置", unit="件", measure="piece",
                        category="柜内安装", selectable=True, version=1, **extra)
        db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                   "VALUES(?,?,?,?,?,'业务价','',1)",
                   (company, key, key.split("-")[0], json.dumps(metadata), price))
        db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)",
                   (company, key, json.dumps(targets)))

    for i, part in enumerate(wb.AE_POLICY["parts"], 9200):
        add(f"auxiliary-rate-{i}", part["name"], part["code"], ["AE"])
    add(BOX, "试装资料盒", "JN-ATT-011", ["AE-202"], "12.50",
        modelCode="JN-ATT-011", asset="fixture-a4", mesh=True)
    add(UNMATCHED, "未匹配附件", "FIXTURE-UNMATCHED", ["AE"])
    match_box(db, company, 1)


def match_box(db, company, revision):
    scope = "AE-202"
    case = mount_reviews.index(db, company)[BOX][scope]
    db.execute("INSERT INTO material_mount_reviews VALUES(?,?,?,?,?,?,?,?)",
               (company, BOX, scope, revision, case["stamp"], "test", wb.now(), json.dumps({"state": "confirmed"})))
    book = mount_directory.directory(db, company)
    mount_directory.update(db, company, dict(task="match", kind="material", id=BOX, scope=scope,
                           revision=book["revision"], matchToken=book["adaptations"][BOX]["matchToken"]),
                           "test", wb.now())


class SalesAssemblyTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "quote.sqlite3"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        with self.db:
            seed_assembly(self.db, wb.COMPANY)
            header, files = fixture()
            header["lines"] = header["lines"][:1]
            wb.register(self.db, header, {"p": files["p"]})
        self.fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE", frontDoor="DOUBLE",
                           width="1000", height="800", depth="300", thickness="1.5",
                           quantity="2", unit="台", material="SECC", finish="平光")
        self.pick = dict(id=BOX, revision=1, perUnit=1)
        self.configured = dict(self.fields, catalogParts=dict(accessory=[self.pick]))

    def line(self):
        return wb.documents(self.db, QUOTE)["lines"][0]

    def payload(self, fields, **extra):
        return dict(key=KEYS[0], revision=self.line()["revision"], fields=fields, **extra)

    def preview(self, fields):
        return wb.preview_assembly(self.db, QUOTE, KEYS[0], self.payload(fields))

    def save(self, fields, status="confirmed"):
        return wb.save_line(self.db, QUOTE, KEYS[0], self.payload(fields, status=status))["lines"][0]

    def price(self, fields):
        raw = fields.get("catalogParts", {})
        submitted = dict(fields, accessories=raw.get("accessory", []), purchased=raw.get("auxiliary", []))
        return wb.calculate_sales_price(self.db, QUOTE, dict(lines=[self.payload(submitted, factor=1)]))

    def confirm(self, fields):
        lines = [self.payload({}, configuration=fields, factor=1)]
        return wb.confirm_sales_calculation(self.db, QUOTE, dict(lines=lines))

    def standard_rule(self, key, rule):
        with self.db:
            if not self.db.in_transaction:
                self.db.execute("BEGIN IMMEDIATE")
            wb.material_standards.save(self.db, wb.COMPANY, dict(
                id=key, revision=0, managementVersion=1, priceVersion=1, rules=[rule]), "test", wb.now())

    def test_read_only_preview_scoped_standards_and_sales_permissions(self):
        before = self.db.total_changes
        self.db.principal = SimpleNamespace(role="sales", id=self.db.owner)
        preview = self.preview(self.fields)
        self.assertEqual(self.db.total_changes, before)
        self.assertTrue(preview["ready"])
        self.assertEqual([p["id"] for p in preview["options"]], [BOX])
        choice = preview["options"][0]
        self.assertIsNone(choice["price"])
        self.assertFalse(choice["basis"])
        self.assertNotIn("price", preview["standard"][0])
        self.assertEqual([(p["perUnit"], p["total"]) for p in preview["standard"] if "铰链" in p["name"]], [(6, 12)])
        self.assertEqual(self.preview(self.configured)["options"], preview["options"])
        self.assertTrue(all(p["id"] != BOX for p in preview["standard"]))
        with self.assertRaises(Problem) as error:
            wb.preview_assembly(self.db, QUOTE, KEYS[0], dict(fields=self.fields, revision=99))
        self.assertEqual(error.exception.status, 409)
        self.db.principal = None
        self.assertEqual(self.preview(self.fields)["options"][0]["price"], "12.50")

    def test_engineering_approval_can_exclude_a_matched_item(self):
        self.assertIn(BOX, {p["id"] for p in self.preview(self.fields)["options"]})
        with patch.object(wb.material_standards, "unapproved_lock", lambda item: item.get("id") == BOX, create=True):
            preview = self.preview(self.configured)
            self.assertEqual(preview["options"], [])
            self.assertEqual([p["id"] for p in preview["invalid"]], [BOX])
            with self.assertRaises(Problem):
                self.save(self.configured)

    def test_single_hinge_height_and_linked_hardware(self):
        for door, scope in (("LEFT_SINGLE", "AE-101:left"), ("RIGHT_SINGLE", "AE-101:right")):
            fields = dict(self.configured, model="AE_SINGLE", frontDoor=door)
            result = self.preview(fields)
            self.assertEqual([p["id"] for p in result["invalid"]], [BOX])
            self.assertFalse(result["options"])
            self.assertEqual([r["perUnit"] for r in result["standard"] if "铰链" in r["name"]], [3])
            with self.assertRaises(Problem):
                self.save(fields)
            high = dict(fields, height="1500", catalogParts={})
            frozen = self.save(high)["fields"]["salesAssembly"]
            self.assertEqual(frozen["scope"], scope)
            self.assertTrue(any(p["linked"] and "锁杆" in p["name"] for p in frozen["standard"]))

    def test_invalid_dimensions_material_door_and_copy_overlap(self):
        for change in (dict(width="500"), dict(height="260"), dict(depth="75"), dict(thickness=""),
                       dict(material="未知"), dict(model="AE_SINGLE", frontDoor="SINGLE"), dict(frontDoor=""),
                       dict(quantity="1.1"), dict(baseHeight="-1"), dict(series="JA", model="JA_DOUBLE")):
            with self.subTest(change=change):
                fields = dict(self.configured, **change)
                self.assertFalse(self.preview(fields)["options"])
                with self.assertRaises(Problem):
                    self.save(fields, "draft")
                with self.assertRaises(Problem):
                    self.price(fields)
        two = dict(self.fields, catalogParts=dict(accessory=[dict(self.pick, perUnit=2)]))
        self.assertFalse(self.preview(two)["invalid"])
        for quantity in (3, 0, 1.5):
            bad = dict(self.fields, catalogParts=dict(accessory=[dict(self.pick, perUnit=quantity)]))
            with self.assertRaises(Problem):
                self.save(bad)

    def test_no_duplicate_bill_no_price_only_additions_or_forged_overrides(self):
        standard = self.preview(self.fields)["standard"][0]
        for raw in (dict(auxiliary=[dict(self.pick, id=standard["id"])]),
                    dict(accessory=[dict(self.pick, id=UNMATCHED, assemblyScope="AE-202")]),
                    dict(accessory=[self.pick, self.pick]), dict(accessory=[dict(self.pick, revision=5)])):
            fields = dict(self.fields, catalogParts=raw, salesAssembly={"scope": "AE-202", "standard": []})
            with self.assertRaises(Problem):
                self.save(fields, "draft")
            with self.assertRaises(Problem):
                self.price(fields)
            with self.assertRaises(Problem):
                self.confirm(fields)
            with self.assertRaises(Problem):
                wb.insert_draft_line(self.db, QUOTE, "test", dict(number=2), fields)
        with self.assertRaises(Problem):
            self.save(dict(self.fields, extras=[dict(name="绕过适配", perUnit=1)]))
        self.assertEqual(self.line()["revision"], 0)

    def test_quick_price_only_charges_selected_additions_and_freezes_server_rows(self):
        base = self.price(self.fields)
        self.assertFalse(base["accessories"])
        forged = dict(self.fields, salesAssembly=dict(source="fake", standard=[]),
                      catalogParts=dict(accessory=[dict(self.pick, price="9999", basis="业务价", version=5)]))
        price = self.price(forged)
        self.assertAlmostEqual(price["total"] - base["total"], 25)
        self.assertEqual(len(price["accessories"]), 1)
        draft = self.save(forged, "draft")
        self.assertNotIn("salesAssembly", draft["fields"])
        self.assertNotIn("materialBom", draft["fields"])
        self.assertEqual(draft["fields"]["catalogParts"]["accessory"][0]["price"], "12.50")
        confirmed = self.confirm(forged)
        self.assertEqual(confirmed["result"], price)
        line = self.line()
        snapshot = line["fields"]["salesAssembly"]
        self.assertEqual(snapshot["scope"], "AE-202")
        self.assertNotEqual(snapshot["source"], "fake")
        self.assertTrue(snapshot["catalogRevision"] and snapshot["confirmedAt"])
        self.assertEqual(snapshot["standard"], wb.standard_parts(line["fields"]))
        self.assertEqual(len(snapshot["standard"]), 3)
        self.assertFalse(line["fields"].get("bomEnabled"))
        self.assertEqual(self.db.execute("SELECT count(*) FROM material_bom_versions").fetchone()[0], 0)
        self.confirm(forged)
        self.assertEqual(self.line()["revision"], line["revision"])
        self.assertEqual(self.line()["fields"]["salesAssembly"], snapshot)

    def test_technical_standard_change_does_not_thaw_confirmation_or_allow_new_duplicate(self):
        frozen = self.save(self.fields)["fields"]["salesAssembly"]
        self.standard_rule(BOX, dict(target="AE-202", mode="conditional", variant="steel",
                                    groups=[[dict(field="thickness", op=">=", value=1.5)]],
                                    qty=dict(type="fixed", value=1)))
        preview = self.preview(self.fields)
        self.assertFalse(preview["options"])
        self.assertEqual([r["ruleVersion"] for r in preview["standard"] if r["id"] == BOX], [1])
        # The new rule only applies at the specified thickness. Its changed technical stamp
        # also invalidates the old manual installation until a new confirmation.
        thinner = self.preview(dict(self.fields, thickness="1"))
        self.assertNotIn(BOX, [r["id"] for r in thinner["standard"] + thinner["options"]])
        self.assertFalse(self.preview(dict(self.fields, material="SUS304"))["options"])
        with self.assertRaises(Problem):
            self.price(self.configured)
        self.confirm(self.fields)
        self.assertEqual(self.line()["fields"]["salesAssembly"], frozen)
        changed = self.save(dict(self.fields, quantity="3"))
        self.assertEqual([p["total"] for p in changed["fields"]["salesAssembly"]["standard"] if p["id"] == BOX], [3])

    def test_only_active_match_is_eligible_and_no_stale_draft_survives(self):
        draft = self.save(self.configured, "draft")
        with self.db:
            self.db.execute("DELETE FROM material_ae_matches WHERE company=? AND item=?", (wb.COMPANY, BOX))
        result = self.preview(draft["fields"])
        self.assertFalse(result["options"])
        self.assertEqual(result["invalid"][0]["id"], BOX)
        with self.assertRaises(Problem):
            self.confirm(draft["fields"])
        with self.assertRaises(Problem):
            self.price(draft["fields"])
        self.save(dict(self.fields, catalogParts=dict(accessory=[])))
        self.assertFalse(self.line()["fields"]["catalogParts"]["accessory"])

    def test_conditional_children_follow_addition_and_are_not_billed(self):
        self.standard_rule(UNMATCHED, dict(target="AE-202", mode="conditional",
                                           groups=[[dict(field="has", value=BOX)]],
                                           qty=dict(type="follow", source=BOX, value=3)))
        preview = self.preview(self.configured)
        follower = next(p for p in preview["standard"] if p["id"] == UNMATCHED)
        self.assertEqual((follower["linked"], follower["perUnit"], follower["total"]), (True, 3, 6))
        self.assertNotIn(UNMATCHED, [p["id"] for p in preview["options"]])
        self.assertNotIn(UNMATCHED, [p["id"] for p in self.preview(self.fields)["standard"]])
        result = self.confirm(self.configured)["result"]
        self.assertEqual([p["id"] for p in result["priceAudit"][KEYS[0]]["attachments"]], [BOX])

    def test_optional_follower_requires_parent_and_cannot_override_derived_count(self):
        self.standard_rule(UNMATCHED, dict(target="AE-202", mode="conditional",
                                           groups=[[dict(field="depth", op=">=", value=350)]],
                                           qty=dict(type="fixed", value=1)))
        self.standard_rule(BOX, dict(target="AE-202", mode="optional",
                                    qty=dict(type="follow", source=UNMATCHED, value=1)))
        with self.db:
            match_box(self.db, wb.COMPANY, 2)
        self.assertFalse(self.preview(self.fields)["options"])
        with self.assertRaises(Problem):
            self.save(self.configured)
        deep = dict(self.configured, depth="400")
        self.assertTrue(self.preview(deep)["options"][0]["fixed"])
        with self.assertRaises(Problem):
            self.save(dict(deep, catalogParts=dict(accessory=[dict(self.pick, perUnit=2)])))
        self.save(deep)

    def test_generate_and_submit_review_preserve_the_confirmed_standard(self):
        def request():
            return dict(lines=[self.payload({}, configuration=self.configured, factor=1)],
                        signature="test-sales", outputRevision=0)

        generated = wb.mark_quote_generated(self.db, QUOTE, request())
        snapshot = self.line()["fields"]["salesAssembly"]
        payload = dict(request(), generatedAt=generated["draftQuoteGenerated"]["at"])
        reviewed = wb.submit_sales_review(self.db, QUOTE, payload)
        self.assertEqual(reviewed["review"]["status"], "approval")
        self.assertEqual(reviewed["lines"][0]["fields"]["salesAssembly"], snapshot)
        with self.assertRaises(Problem) as error:
            self.preview(self.fields)
        self.assertEqual(error.exception.status, 409)

    def test_missing_price_does_not_decide_matching_and_new_model_requires_new_approval(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET price=NULL,basis='参考价' WHERE id=?", (BOX,))
        self.assertEqual([p["id"] for p in self.preview(self.fields)["options"]], [BOX])
        with self.assertRaises(Problem) as error:
            self.price(self.configured)
        self.assertIn("业务价", error.exception.message)
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.version',2) WHERE id=?", (BOX,))
        self.assertFalse(self.preview(self.fields)["options"])
        with self.assertRaises(Problem):
            self.save(self.configured)

    def test_technical_only_model_needs_signed_scope_exact_version_and_fixed_count(self):
        key = "auxiliary-model-9110"
        rule = mount_stud_rule.AE_PROFILE["liftRule"]
        item = dict(name=rule["name"], code=rule["code"], modelCode=rule["code"], version=rule["modelVersion"],
                    mesh=True, asset="ae-ts015-v2", unit="件", measure="piece", category="柜内安装",
                    selectable=False, specification="通用")
        with self.db:
            self.db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                            "VALUES(?,?,'auxiliary',?,NULL,'参考价','',1)", (wb.COMPANY, key, json.dumps(item)))
            self.db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (wb.COMPANY, key, '["AE-202"]'))
            mount_stud_rule.register_door_lift(self.db, wb.COMPANY, "test", wb.now())
        raw = dict(auxiliary=[dict(id=key, revision=1, perUnit=2)])
        fields = dict(self.fields, catalogParts=raw)
        with self.assertRaises(Problem):
            self.save(fields)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            book = mount_directory.directory(self.db, wb.COMPANY)
            mount_directory.update(self.db, wb.COMPANY, dict(task="match", kind="material", id=key, scope="AE-202",
                                   revision=book["revision"], matchToken=book["adaptations"][key]["matchToken"]),
                                   "test", wb.now())
        with self.assertRaises(Problem):
            wb.price_library.quote_picks(self.db, wb.COMPANY, raw, {})
        offered = next(p for p in self.preview(fields)["options"] if p["id"] == key)
        self.assertEqual((offered["fixed"], offered["perUnit"]), (True, 2))
        other = dict(fields, model="AE_SINGLE", frontDoor="RIGHT_SINGLE")
        self.assertEqual([p["id"] for p in self.preview(other)["invalid"]], [key])
        with self.assertRaises(Problem):
            self.save(other)
        with self.assertRaises(Problem):
            self.save(dict(self.fields, catalogParts=dict(auxiliary=[dict(id=key, revision=1, perUnit=1)])))
        self.save(fields)
        with self.assertRaises(Problem) as error:
            self.price(fields)
        self.assertIn("业务价", error.exception.message)

    def test_independent_catalogue_price_and_costing_use_separate_rows(self):
        cabinet = self.save(self.configured)
        independent = dict(kind="accessory", model="普钢配置",
                           catalogParts=dict(accessory=[dict(self.pick, id=UNMATCHED)]))
        doc = wb.append_product(self.db, QUOTE, dict(
            key=str(uuid.uuid4()), quantity="2", unit="件", name="测试单发", selectionFields=independent,
            cabinetSource=dict(key=KEYS[0], revision=cabinet["revision"])))
        lines = [dict(key=r["key"], revision=r["revision"], factor=1, configuration=r["fields"])
                 for r in doc["lines"]]
        priced = wb.confirm_sales_calculation(self.db, QUOTE, dict(lines=lines))["result"]["lines"][1]
        self.assertEqual((priced["type"], priced["amount"]), ("独立附件", 4))
        wb.submit(self.db, QUOTE, dict(lines=[dict(key=KEYS[0], revision=self.line()["revision"])]))
        record = self.db.execute("SELECT snapshot FROM costing WHERE quote_id=?", (QUOTE,)).fetchone()
        packet = json.loads(record["snapshot"])
        frozen = cabinet["fields"]["salesAssembly"]
        self.assertEqual(packet["standardParts"], frozen["standard"])
        self.assertEqual(packet["ruleVersion"], frozen["source"])
        self.assertNotIn(BOX, [row["id"] for row in packet["standardParts"]])
        with self.assertRaises(Problem) as error:
            self.preview(self.fields)
        self.assertEqual(error.exception.status, 409)

    def test_mismatched_owner_and_incomplete_technical_library(self):
        payload = self.payload(self.fields)
        owner = self.db.owner
        self.db.owner = "another-user"
        with self.assertRaises(Problem) as error:
            wb.preview_assembly(self.db, QUOTE, KEYS[0], payload)
        self.assertEqual(error.exception.status, 404)
        self.db.owner = owner
        with self.db:
            self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='auxiliary-rate-9200'")
        incomplete = self.preview(self.configured)
        self.assertFalse(incomplete["ready"])
        self.assertFalse(incomplete["options"])
        with self.assertRaises(Problem):
            self.save(self.configured)
        # A cabinet without any paid extras keeps the original sales pricing path.
        self.assertFalse(self.confirm(self.fields)["result"]["accessories"])
        self.assertNotIn("salesAssembly", self.line()["fields"])

    def test_keep_original_unmatched_sales_snapshot_but_no_increase_or_copy(self):
        legacy = dict(self.fields, series="JA", model="JA_DOUBLE")
        picked = dict(accessory=[dict(self.pick, id=UNMATCHED)])
        legacy["catalogParts"] = wb.price_library.quote_picks(self.db, wb.COMPANY, picked, {})
        with self.db:
            self.db.execute("UPDATE lines SET fields=?,status='confirmed' WHERE id=?", (wb.encoded(legacy), KEYS[0]))
            self.db.execute("UPDATE price_catalog SET price='7.00',revision=2 WHERE id=?", (UNMATCHED,))
        old = self.price(legacy)
        self.assertEqual(old["accessories"][0]["price"], 2)
        projected = {k: v for k, v in legacy.items() if k not in ("kind", "frontDoor", "unit", "thickness")}
        self.assertEqual(self.price(projected), old)
        self.assertEqual(self.confirm(legacy)["result"], old)
        self.assertNotIn("salesAssembly", self.line()["fields"])
        with self.assertRaises(Problem):
            self.save(dict(legacy, width="1100"))
        with self.assertRaises(Problem):
            self.price(dict(legacy, catalogParts=dict(accessory=[dict(self.pick, id=UNMATCHED, perUnit=2)])))
        with self.assertRaises(Problem):
            wb.copy_product(self.db, QUOTE, self.line(), {})
        removed = self.save(dict(legacy, catalogParts=dict(accessory=[])))
        self.assertFalse(removed["fields"]["catalogParts"]["accessory"])


if __name__ == "__main__":
    unittest.main()
