"""Exercise sales assembly and pricing against an isolated technical catalogue."""
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import BOX, UNMATCHED, match_part, review_part, seed_assembly
import mount_stud_rule
from workspace_common import Problem


class SalesSelectionFixture(unittest.TestCase):
    stainless = False
    pending_review = False

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "quote.sqlite3"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        with self.db:
            seed_assembly(self.db, wb.COMPANY, stainless=self.stainless, pending_review=self.pending_review)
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


class SalesAssemblyTests(SalesSelectionFixture):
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
            review_part(self.db, wb.COMPANY, depth=400)
            match_part(self.db, wb.COMPANY)
        self.assertFalse(self.preview(self.fields)["options"])
        # One matched part needs a parent. A different matching box can be
        # offered even if its independent review is still a draft.
        with self.db:
            key = "accessory-rate-9110"
            self.db.execute("""INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision)
                SELECT company,?,kind,json_set(metadata,'$.code','JN-ATT-010','$.modelCode','JN-ATT-010',
                       '$.asset','fixture-a3','$.specification','通用'),price,basis,note,revision
                FROM price_catalog WHERE company=? AND id=?""", (key, wb.COMPANY, BOX))
            self.db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)",
                            (wb.COMPANY, key, json.dumps(["AE-202"])))
            review_part(self.db, wb.COMPANY, key)
            match_part(self.db, wb.COMPANY, key)
            review_part(self.db, wb.COMPANY, key, state="draft")
        mixed = self.preview(self.fields)
        self.assertEqual([p["id"] for p in mixed["options"]], [key])
        self.assertFalse(mixed["message"])
        with self.assertRaises(Problem):
            self.save(self.configured)
        deep = dict(self.configured, depth="400")
        self.assertTrue(next(p for p in self.preview(deep)["options"] if p["id"] == BOX)["fixed"])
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
        row, = self.price(self.configured)["priceAudit"][KEYS[0]]["priceDetails"]
        self.assertEqual((row["source"], row["unitCents"]), ("catalog", 1250))
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_remove(metadata,'$.salesPrice') WHERE id=?", (BOX,))
        row, = self.price(self.configured)["priceAudit"][KEYS[0]]["priceDetails"]
        self.assertEqual((row["source"], row["unitCents"]), ("pending", None))
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.version',2) WHERE id=?", (BOX,))
        self.assertFalse(self.preview(self.fields)["options"])
        with self.assertRaises(Problem):
            self.save(self.configured)

    def test_dedicated_model_needs_current_match_exact_version_and_fixed_count(self):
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
            match_part(self.db, wb.COMPANY, key)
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
        row, = self.price(fields)["priceAudit"][KEYS[0]]["priceDetails"]
        self.assertEqual((row["source"], row["unitCents"]), ("pending", None))

    def test_independent_catalogue_price_and_costing_use_separate_rows(self):
        cabinet = self.save(self.fields)
        independent = dict(kind="accessory", model="普钢配置",
                           catalogParts=dict(accessory=[self.pick]))
        doc = wb.append_product(self.db, QUOTE, dict(
            key=str(uuid.uuid4()), quantity="2", unit="件", name="测试单发", selectionFields=independent,
            cabinetSource=dict(key=KEYS[0], revision=cabinet["revision"])))
        lines = [dict(key=r["key"], revision=r["revision"], factor=1, configuration=r["fields"])
                 for r in doc["lines"]]
        priced = wb.confirm_sales_calculation(self.db, QUOTE, dict(lines=lines))["result"]["lines"][1]
        self.assertEqual((priced["type"], priced["amount"]), ("独立附件", 25))
        self.assertEqual(doc["lines"][1]["fields"]["accessorySource"], KEYS[0])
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


class SalesMountMaterialTests(SalesSelectionFixture):
    stainless = True
    choices = {"cold_rolled": ("冷轧板", 9200), "galvanized": ("镀锌板", 9200), "stainless": ("不锈钢板", 9300)}
    pending = "箱体材质待定，暂不能计算柜体面价。安装板暂不单独计价。"

    def test_all_plate_materials_keep_body_unknown_and_match_the_correct_parts(self):
        for category, (name, first) in self.choices.items():
            with self.subTest(category=category):
                request = dict(self.configured, mountMaterial=category, material="")
                preview = self.preview(request)
                self.assertTrue(preview["ready"])
                self.assertFalse(preview["invalid"])
                self.assertEqual([p["id"] for p in preview["options"]], [BOX])
                standard = {r["id"]: (r["perUnit"], r["total"]) for r in preview["standard"]}
                self.assertEqual(standard, {f"auxiliary-rate-{first}": (6, 12), "auxiliary-rate-9201": (2, 4),
                                            f"auxiliary-rate-{first+2}": (2, 4)})
                saved = self.save(request)["fields"]
                self.assertEqual(saved["mountMaterial"], category)
                self.assertEqual(saved["sheetStock"], {"mount": {"category": category, "thickness": 2.5}})
                self.assertEqual((saved["material"], saved["thickness"]), ("", "1.5"))
                self.assertEqual(saved["salesAssembly"]["standard"], preview["standard"])
                self.assertEqual([p["id"] for p in saved["catalogParts"]["accessory"]], [BOX])
                self.assertIn("安装板材质为" + name, saved["quoteRemark"])
                self.assertNotIn("materialBom", saved)

    def test_missing_body_prevents_only_pricing_even_with_forged_price_basis(self):
        fields = dict(self.configured, material="SUS316", mountMaterial="galvanized",
                      sheetStock={"body": {"grade": "SUS316", "category": "stainless", "thickness": 2}})
        saved = self.save(fields)
        self.assertEqual(saved["fields"]["material"], "")
        self.assertNotIn("body", saved["fields"]["sheetStock"])
        for action in (self.price, self.confirm):
            with self.assertRaises(Problem) as error:
                action(fields)
            self.assertIn(self.pending, error.exception.message)
        # Omitting the new field cannot downgrade this line to the old pricing contract.
        for model in ("AE_DOUBLE", " AE_DOUBLE ", "ae_double"):
            with self.assertRaises(Problem):
                self.price(dict(self.configured, model=model, series=" AE "))
        revisions = [dict(key=KEYS[0], revision=saved["revision"])]
        with self.assertRaises(Problem):
            wb.mark_quote_generated(self.db, QUOTE, dict(lines=revisions, signature="fake", outputRevision=0))
        with patch.object(wb.quote_calculation, "calculate") as external, self.assertRaises(Problem):
            wb.calculate_quote(self.db, QUOTE, dict(lines=[self.payload(fields, factor=1)], coefficients={}))
        external.assert_not_called()
        wb.submit(self.db, QUOTE, dict(lines=revisions))
        packet = json.loads(self.db.execute("SELECT snapshot FROM costing WHERE quote_id=?", (QUOTE,)).fetchone()[0])
        self.assertEqual(packet["line"]["fields"]["mountMaterial"], "galvanized")
        self.assertEqual(packet["standardParts"], saved["fields"]["salesAssembly"]["standard"])

    def test_confirmed_body_price_does_not_change_and_only_additions_are_charged(self):
        original = self.save(self.fields)["fields"]
        self.assertNotIn("mountMaterial", original)
        base = self.price(original)["total"]
        for category in self.choices:
            with self.subTest(category=category):
                request = dict(self.configured, material="SUS316", mountMaterial=category)
                estimate = self.price(request)
                confirmed = self.confirm(request)
                self.assertEqual(confirmed["result"], estimate)
                self.assertAlmostEqual(estimate["total"] - base, 25)
                self.assertEqual(len(estimate["accessories"]), 1)
                fields = self.line()["fields"]
                self.assertEqual(fields["material"], "SECC")
                self.assertEqual(fields["mountMaterial"], category)
                duplicate = dict(self.pick, id=fields["salesAssembly"]["standard"][0]["id"])
                with self.assertRaises(Problem):
                    self.price(dict(request, catalogParts={"auxiliary": [duplicate]}))

    def test_only_unpriced_legacy_drafts_convert_on_the_first_explicit_plate_save(self):
        aliases = {"冷轧板": "cold_rolled", "SPCC": "cold_rolled", "SECC": "cold_rolled",
                   "镀锌板": "galvanized", "SGCC": "galvanized", "不锈钢板": "stainless",
                   "SUS304": "stainless", "SUS316": "stainless"}
        for old, category in aliases.items():
            legacy = dict(self.fields, material=old)
            previous = dict(self.line(), fields=legacy, status="draft")
            request = dict(legacy, material="", mountMaterial=category)
            fields = wb.selection_fields(self.db, QUOTE, previous, request)
            self.assertEqual((fields["material"], fields["mountMaterial"]), ("", category))
            priced = wb.selection_fields(self.db, QUOTE, dict(previous, unitPriceCents=12000), request)
            self.assertEqual(priced["material"], old)
        prior = self.save(self.fields, "draft")["fields"]
        self.assertNotIn("mountMaterial", prior)
        saved = self.save(dict(prior, mountMaterial="cold_rolled", material=""))["fields"]
        self.assertEqual(saved["material"], "")
        with self.assertRaises(Problem):
            self.price(saved)

    def test_plate_merge_preserves_engineering_stock_and_review_lock(self):
        stock = {"body": dict(grade="SUS304", category="stainless", thickness=1.8),
                 "door": dict(category="cold_rolled", thickness=2),
                 "mount": dict(grade="SGCC", category="galvanized", thickness=3)}
        original = self.save(dict(self.fields, sheetStock=stock))["fields"]
        request = dict(self.fields, material="", mountMaterial="cold_rolled", sheetStock={})
        updated = self.save(request)["fields"]
        self.assertEqual(updated["sheetStock"], dict(stock, mount=dict(category="cold_rolled", thickness=3)))
        self.assertEqual((updated["material"], updated["thickness"]), ("SUS304", "1.8"))
        with self.assertRaises(Problem):
            wb.require_reviewed_configuration(original, updated)
        with self.assertRaises(Problem):
            wb.require_reviewed_configuration(updated, dict(updated, mountMaterial="galvanized"))
        wb.require_reviewed_configuration(updated, updated)

    def test_draft_plate_before_door_and_invalid_choices(self):
        empty = dict(self.fields, model="", frontDoor="", material="", mountMaterial="")
        self.assertEqual(self.save(empty, "draft")["fields"]["mountMaterial"], "")
        mount = self.save(dict(empty, mountMaterial="galvanized"), "draft")["fields"]
        self.assertEqual(mount["sheetStock"]["mount"]["category"], "galvanized")
        with self.assertRaises(Problem):
            self.save(mount)
        for bad in (None, "steel", "SGCC", [], ""):
            with self.assertRaises(Problem):
                self.save(dict(self.fields, material="", mountMaterial=bad))
        custom = self.save(dict(self.fields, mountMaterial="stainless", quoteRemarkManual=True, quoteRemark="手工备注"))
        self.assertEqual(custom["fields"]["quoteRemark"], "手工备注")

    def test_incomplete_plate_assembly_is_a_draft_only(self):
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='auxiliary-rate-9300'")
        legacy = dict(self.fields, material="SUS304")
        self.assertFalse(self.preview(legacy)["ready"])
        self.assertFalse(self.confirm(legacy)["result"]["accessories"])
        self.assertNotIn("salesAssembly", self.line()["fields"])
        requested = dict(self.fields, material="", mountMaterial="stainless")
        preview = self.preview(requested)
        self.assertFalse(preview["ready"])
        self.assertIn("请先点「保存选型」保留草稿，再联系技术核对。", preview["message"])
        draft = self.save(requested, "draft")
        self.assertEqual(draft["status"], "draft")
        with self.assertRaises(Problem) as error:
            self.save(requested)
        self.assertEqual(error.exception.message, preview["message"])
        self.assertNotIn("salesAssembly", self.line()["fields"])


class SalesCabinetMaterialTests(SalesSelectionFixture):
    stainless = True

    def selection(self, category):
        # A forged body grade, plate and door must never decide the stock or price.
        return dict(self.configured, cabinetMaterial=category, material="SUS316", mountMaterial="stainless",
                    sheetStock={"body": dict(category="stainless", grade="SUS316", thickness=2),
                                "door": dict(category="galvanized", thickness=3),
                                "mount": dict(category="stainless", thickness=3)})

    def test_choose_active_stainless_grade_and_keep_galvanized_mount(self):
        for grade in ("SUS304", "SUS316"):
            self.db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                            "VALUES(?,?,'sheet',?,'16','业务价','',1)",
                            (wb.COMPANY, grade, json.dumps(dict(code=grade, category="不锈钢板"))))
            fields = dict(self.selection("stainless"), material=grade, cabinetGrade=grade)
            priced = self.price(fields)
            self.assertEqual(priced["lines"][0]["material"], grade)
            saved = self.save(fields, "draft")["fields"]
            self.assertEqual(saved["material"], grade)
            self.assertEqual(saved["sheetStock"]["body"], dict(category="stainless", grade=grade, thickness=1.5))
            self.assertEqual(saved["sheetStock"]["mount"]["category"], "galvanized")
            self.assertEqual(self.save(saved, "draft")["fields"]["material"], grade)
        for grade in ("SGCC", "SUS201"):
            with self.assertRaises(Problem):
                self.save(dict(self.selection("stainless"), material=grade, cabinetGrade=grade))
        self.db.execute("UPDATE price_catalog SET archived=1 WHERE kind='sheet'")
        with self.assertRaises(Problem):
            self.save(dict(self.selection("stainless"), material="SUS304", cabinetGrade="SUS304"))

    def test_three_cabinets_share_default_plate_but_only_steel_shares_hardware(self):
        for category, name, first in (("cold_rolled", "冷轧板", 9200), ("galvanized", "镀锌板", 9200),
                                      ("stainless", "不锈钢板", 9300)):
            with self.subTest(category=category):
                fields = self.selection(category)
                preview = self.preview(fields)
                self.assertTrue(preview["ready"])
                self.assertEqual([p["id"] for p in preview["options"]], [BOX])
                self.assertFalse(preview["invalid"])
                self.assertEqual({r["id"]: (r["perUnit"], r["total"]) for r in preview["standard"]},
                                 {f"auxiliary-rate-{first}": (6, 12), "auxiliary-rate-9201": (2, 4),
                                  f"auxiliary-rate-{first + 2}": (2, 4)})
                saved = self.save(fields)["fields"]
                self.assertEqual((saved["cabinetMaterial"], saved["material"]), (category, name))
                self.assertEqual(saved["mountMaterial"], "galvanized")
                self.assertEqual(saved["sheetStock"], {
                    "body": {"category": category, "thickness": 1.5},
                    "mount": {"category": "galvanized", "thickness": 2.5}})
                self.assertEqual(saved["salesAssembly"]["standard"], preview["standard"])
                self.assertIn(name, saved["quoteRemark"])
                self.assertIn("安装板材质为镀锌板", saved["quoteRemark"])
                self.assertNotIn("SUS316", saved["quoteRemark"])
                self.assertNotIn("materialBom", saved)

    def test_price_uses_only_sales_tier_and_the_actual_quantity_of_one_addition(self):
        empty = self.line()
        for category, name, grade, count in (("cold_rolled", "冷轧板", "SECC", 1), ("stainless", "不锈钢板", "SUS304", 2)):
            with self.subTest(category=category):
                fields = self.selection(category)
                fields["catalogParts"] = {"accessory": [dict(self.pick, perUnit=count)]}
                expected = wb.quick_quote.calculate_sales(self.db, wb.COMPANY, [
                    (empty, dict(fields=dict(self.fields, material=grade), factor=1))])
                priced = self.price(fields)
                self.assertEqual(priced["lines"][0]["material"], name)
                self.assertEqual(len(priced["accessories"]), 1)
                self.assertAlmostEqual(priced["total"] - expected["total"], 2 * 12.5 * count)
                self.assertEqual(self.confirm(fields)["result"], priced)
                saved = self.line()["fields"]
                self.assertNotIn("grade", saved["sheetStock"]["body"])
                repeated = dict(self.pick, id=saved["salesAssembly"]["standard"][0]["id"])
                with self.assertRaises(Problem):
                    self.price(dict(fields, catalogParts={"auxiliary": [repeated]}))

    def test_edit_sales_gauge_after_save_and_change_material(self):
        first = self.save(self.selection("cold_rolled"), "draft")["fields"]
        after = self.save(dict(first, thickness="1.8"), "draft")["fields"]
        self.assertEqual((after["thickness"], after["sheetStock"]["body"]["thickness"]), ("1.8", 1.8))
        changed = self.save(dict(after, thickness="2", cabinetMaterial="stainless"), "draft")["fields"]
        self.assertEqual(changed["sheetStock"]["body"], {"category": "stainless", "thickness": 2.0})
        self.assertEqual(changed["sheetStock"]["mount"], {"category": "galvanized", "thickness": 2.5})

    def test_single_door_linked_parts_follow_the_cabinet_without_new_charges(self):
        draft = dict(self.fields, model="", frontDoor="", material="", cabinetMaterial="stainless")
        pending = self.save(draft, "draft")["fields"]
        self.assertEqual(pending["material"], "不锈钢板")
        self.assertEqual(pending["mountMaterial"], "galvanized")
        with self.assertRaises(Problem):
            self.save(pending)
        request = dict(pending, model="AE_SINGLE", frontDoor="RIGHT_SINGLE", height="1500")
        confirmed = self.confirm(request)["result"]
        self.assertFalse(confirmed["accessories"])
        self.assertFalse(confirmed["priceAudit"][KEYS[0]]["attachments"])
        snapshot = self.line()["fields"]["salesAssembly"]
        self.assertEqual(snapshot["scope"], "AE-101:right")
        self.assertTrue(any(row["linked"] and "锁杆" in row["name"] for row in snapshot["standard"]))

    def test_galvanized_can_be_confirmed_and_handed_off_without_an_invented_price(self):
        fields = self.selection("galvanized")
        saved = self.save(fields)
        self.assertEqual(saved["status"], "confirmed")
        for action, data in ((self.price, fields), (self.confirm, fields), (self.price, self.fields)):
            with self.assertRaises(Problem) as error:
                action(data)
            self.assertIn("暂无 镀锌板 材质的柜体面价", error.exception.message)
            self.assertNotIn("重新选择柜体材质", error.exception.message)
        for wrong in (dict(self.fields, kind="other"), dict(self.fields, series="JA", sheetStock={})):
            with self.assertRaisesRegex(Problem, "选型类别、系列和门型"):
                self.confirm(wrong)
        revisions = [dict(key=KEYS[0], revision=saved["revision"])]
        with self.assertRaises(Problem):
            wb.mark_quote_generated(self.db, QUOTE, dict(lines=revisions, signature="fake", outputRevision=0))
        with patch.object(wb.quote_calculation, "calculate") as external, self.assertRaises(Problem):
            wb.calculate_quote(self.db, QUOTE, dict(lines=[self.payload(fields, factor=1)], coefficients={}))
        external.assert_not_called()
        wb.submit(self.db, QUOTE, dict(lines=revisions))
        packet = json.loads(self.db.execute("SELECT snapshot FROM costing WHERE quote_id=?", (QUOTE,)).fetchone()[0])
        self.assertEqual(packet["line"]["fields"]["cabinetMaterial"], "galvanized")
        self.assertEqual(packet["standardParts"], saved["fields"]["salesAssembly"]["standard"])

    def test_generic_stainless_needs_one_common_row_and_never_picks_a_specific_alloy(self):
        rows = [dict(series="JE", material=grade, unitPrice=120) for grade in ("SECC", "SUS304", "SUS316")]
        rows += [dict(series="JE", material="SUS304/SUS316", unitPrice=None),
                 dict(series="JA", material="SGCC", unitPrice=0)]
        with self.assertRaises(Problem):
            wb.quick_quote.price_tier(rows, "不锈钢板")
        with self.assertRaises(Problem):
            wb.quick_quote.price_tier(rows, "镀锌板")
        pair = dict(series="JA", material="SUS304/SUS316", unitPrice=130)
        self.assertEqual(wb.quick_quote.price_tier(rows + [pair], "不锈钢板"), [pair])
        self.assertEqual(wb.quick_quote.price_tier(rows, "SUS304"), [rows[1]])

    def test_plate_only_draft_stays_unselected_until_explicit_cabinet_choice(self):
        old = self.save(dict(self.fields, material="", mountMaterial="stainless"), "draft")["fields"]
        empty = dict(old, cabinetMaterial="", material="SUS316")
        preview = self.preview(empty)
        self.assertFalse(preview["ready"])
        self.assertIn("柜体材质", preview["message"])
        draft = self.save(empty, "draft")["fields"]
        self.assertEqual(draft["material"], "")
        self.assertEqual(draft["sheetStock"], {"mount": {"category": "galvanized", "thickness": 2.5}})
        for invalid in ("", None, "SECC", [], "steel"):
            with self.assertRaises(Problem):
                self.save(dict(empty, cabinetMaterial=invalid))
        selected = self.save(dict(empty, cabinetMaterial="cold_rolled"))["fields"]
        self.assertEqual(selected["material"], "冷轧板")
        self.assertEqual(selected["mountMaterial"], "galvanized")

    def test_explicit_engineering_overrides_survive_enclosure_changes(self):
        stock = dict(body=dict(category="stainless", grade="SUS316", thickness=1.8),
                     door=dict(category="cold_rolled", thickness=2.2),
                     brace=dict(category="stainless", grade="SUS304", thickness=1.2),
                     mount=dict(category="cold_rolled", thickness=3))
        self.save(dict(self.fields, sheetStock=stock))
        same = self.save(self.selection("stainless"))["fields"]
        self.assertEqual(same["sheetStock"], stock)
        self.assertEqual((same["material"], same["thickness"], same["mountMaterial"]), ("SUS316", "1.8", "cold_rolled"))
        self.assertIn("门板材质为冷轧板", same["quoteRemark"])
        for category in ("cold_rolled", "galvanized"):
            changes = self.save(self.selection(category))["fields"]
            self.assertEqual(changes["sheetStock"], dict(stock, body=dict(category=category, thickness=1.8)))
            self.assertEqual(changes["mountMaterial"], "cold_rolled")
        with self.assertRaises(Problem):
            wb.require_reviewed_configuration(same, dict(same, cabinetMaterial="galvanized"))

    def test_old_confirmed_plate_line_and_price_untouched_until_new_selection(self):
        self.save(self.fields)
        previous = self.save(dict(self.fields, mountMaterial="stainless"))
        old = previous["fields"]
        self.assertNotIn("cabinetMaterial", old)
        price = self.price(old)
        self.preview(self.selection("cold_rolled"))
        self.assertEqual(self.line(), previous)
        self.assertEqual(self.price(old), price)
        changed = self.save(self.selection("cold_rolled"))["fields"]
        self.assertEqual((changed["material"], changed["mountMaterial"]), ("SECC", "galvanized"))
        self.assertEqual(changed["sheetStock"]["body"]["category"], "cold_rolled")


if __name__ == "__main__":
    unittest.main()
