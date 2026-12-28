import json
import os
import tempfile
import unittest
import uuid
from decimal import Decimal
from pathlib import Path
from unittest.mock import patch

from selection_fixture import fixture, KEYS, QUOTE, wb


def versions(doc):
    return [{"key": line["key"], "revision": line["revision"]} for line in doc["lines"]]


class QuoteProductTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "products.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        with self.db:
            self.doc = wb.register(self.db, *fixture())

    def change(self, action, key=None, **extra):
        payload = {"lines": versions(self.doc), "action": action, **extra}
        if key is not None:
            payload["key"] = key
        with self.db:
            self.doc = wb.change_product(self.db, QUOTE, payload)
        return self.doc["lines"]

    def test_rename_other_product(self):
        first, second = self.doc["lines"][:2]
        lines = self.change("rename", KEYS[1], name="控制箱 02")
        self.assertEqual(lines[0], first)
        self.assertEqual(lines[1]["name"], "控制箱 02")
        self.assertEqual(lines[1]["revision"], second["revision"] + 1)
        self.assertEqual(lines[1]["fields"], second["fields"])
        with self.assertRaises(wb.Problem):
            self.change("rename", KEYS[1], name=" ")

    def test_copy_current_selection_drawings_and_reorder(self):
        original = self.doc["lines"][0]
        fid = original["files"][0]["id"]
        fields = {**original["fields"], "series": "JA", "model": "JA_SINGLE", "width": "810",
                  "quantity": "3", "extras": [{"name": "把手", "perUnit": 2}],
                  "evidence": {"width": {"file": fid, "page": 1, "x": 0.2, "y": 0.4}}}
        copied = self.change("copy", KEYS[0], fields=fields)[1]
        new_id = copied["key"]
        self.assertNotIn(new_id, KEYS)
        self.assertEqual(copied["name"], original["name"])
        self.assertEqual(copied["fields"]["width"], "810")
        self.assertEqual(copied["fields"]["extras"], fields["extras"])
        self.assertNotEqual(copied["files"][0]["id"], fid)
        self.assertEqual(copied["fields"]["evidence"]["width"]["file"], copied["files"][0]["id"])
        self.assertEqual(copied["status"], "draft")
        stale = versions(self.doc)
        moved = self.change("move", new_id, index=3)
        self.assertEqual([line["number"] for line in moved], [1, 2, 3, 4])
        self.assertEqual([line["key"] for line in moved], [*KEYS, new_id])
        with self.assertRaises(wb.Problem):
            self.change("delete", KEYS[0], lines=stale)
        self.change("delete", new_id)
        reopened = wb.documents(self.db, QUOTE)
        self.assertEqual([line["key"] for line in reopened["lines"]], list(KEYS))
        self.assertEqual(reopened["lines"][0], original)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM files WHERE line_id=?", (new_id,)).fetchone()[0], 0)

    def test_copy_many_in_quote_order_with_separate_edits_drawings_and_evidence(self):
        self.generate()
        original = self.doc["lines"]
        items = []
        for index, line in enumerate(original[:2]):
            point = dict(file=line["files"][0]["id"], page=1, x=0.25, y=0.75)
            fields = dict(line["fields"], width=str(810 + index), evidence={"width": point})
            items.append(dict(key=line["key"], fields=fields))
        lines = self.change("copyMany", items=items[::-1])
        self.assertNotIn("draftQuoteGenerated", self.doc)
        self.assertEqual([row["number"] for row in lines], [1, 2, 3, 4, 5])
        self.assertEqual([row["key"] for row in lines[::2]], KEYS)
        for index, (source, copy) in enumerate(zip(lines[::2], lines[1::2])):
            self.assertEqual(source["fields"], original[index]["fields"])
            self.assertEqual((copy["name"], copy["status"], copy["revision"]), (source["name"], "draft", 0))
            self.assertEqual(copy["fields"]["width"], str(810 + index))
            fid = copy["files"][0]["id"]
            self.assertNotEqual(fid, source["files"][0]["id"])
            self.assertEqual(copy["fields"]["evidence"]["width"]["file"], fid)
            self.assertEqual(items[index]["fields"]["evidence"]["width"]["file"], source["files"][0]["id"])
        copies = [{"key": line["key"]} for line in lines[1::2]]
        self.assertEqual(self.change("deleteMany", items=copies), original)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM files").fetchone()[0], 2)

    def test_batch_rejects_invalid_selection_and_rolls_back_late_failure(self):
        first, second = ({"key": key} for key in KEYS[:2])
        for action, items in (("copyMany", []), ("copyMany", [first, first]), ("deleteMany", None),
                              ("deleteMany", [first, {"key": str(uuid.uuid4())}]),
                              ("deleteMany", [first, dict(second, fields={})])):
            with self.subTest(action=action, items=items), self.assertRaises(wb.Problem):
                self.change(action, items=items)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            with self.assertRaises(wb.Problem):
                wb.change_product(self.db, QUOTE, dict(action="copyMany", lines=versions(self.doc),
                                  items=[first, dict(second, fields={"frontDoor": "invalid"})]))
            self.assertEqual(wb.documents(self.db, QUOTE)["lines"], self.doc["lines"])
        stale = versions(self.doc)
        self.change("rename", KEYS[2], name="第三项已变更")
        for action in ("copyMany", "deleteMany"):
            with self.assertRaises(wb.Problem) as error:
                self.change(action, items=[first, second], lines=stale)
            self.assertEqual(error.exception.status, 409)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], self.doc["lines"])

    def test_batch_delete_checks_remaining_accessories_and_can_leave_empty_quote(self):
        with self.db:
            for key, kind in zip(KEYS, ["cabinet", "cabinet", "accessory"]):
                self.db.execute("UPDATE lines SET fields=json_set(fields,'$.kind',?) WHERE id=?", (kind, key))
            self.db.execute("UPDATE lines SET fields=json_set(fields,'$.accessorySource',?) WHERE id=?",
                            (KEYS[0], KEYS[2]))
        items = [{"key": key} for key in KEYS]
        with self.assertRaisesRegex(wb.Problem, "独立附件"):
            self.change("deleteMany", items=items[:1])
        with self.assertRaisesRegex(wb.Problem, "已独立报价"):
            self.change("copyMany", items=items[::2])
        with self.db:
            self.db.execute("UPDATE lines SET fields=json_remove(fields,'$.accessorySource') WHERE id=?", (KEYS[2],))
        with self.assertRaisesRegex(wb.Problem, "至少一个柜体"):
            self.change("deleteMany", items=items[:2])
        with self.db:
            self.db.execute("UPDATE lines SET fields=json_set(fields,'$.accessorySource',?) WHERE id=?",
                            (KEYS[0], KEYS[2]))
        self.assertEqual(self.change("deleteMany", items=items), [])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM files").fetchone()[0], 0)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], [])

    def test_batch_delete_preserves_unselected_prices_and_updates_revisions_once(self):
        self.generate()
        output = dict(revision=3, edits={key: {"note": key} for key in KEYS},
                      productDiscountFactors=dict.fromkeys(KEYS, 0.8), productFreightCents=dict.fromkeys(KEYS, 500))
        freight = dict(version=7, unitCents=dict.fromkeys(KEYS, 900), projectCents=999)
        with self.db:
            self.db.execute("UPDATE quotes SET header=json_set(header,'$.draftQuoteOutput',json(?),"
                            "'$.costFreightSetting',json(?)) WHERE id=?", (json.dumps(output), json.dumps(freight), QUOTE))
        lines = self.change("deleteMany", items=[dict(key=key) for key in KEYS[::2]])
        self.assertEqual([(line["key"], line["number"]) for line in lines], [(KEYS[1], 1)])
        self.assertNotIn("draftQuoteGenerated", self.doc)
        self.assertEqual(self.doc["costFreightSetting"], dict(version=8, unitCents={KEYS[1]: 900}, projectCents=999))
        saved = self.doc["draftQuoteOutput"]
        self.assertEqual(saved["revision"], 4)
        for field in ("edits", "productDiscountFactors", "productFreightCents"):
            self.assertEqual(saved[field], {KEYS[1]: output[field][KEYS[1]]})

    def test_batch_delete_protects_handoff_and_approved_lines_in_a_new_draft(self):
        with self.db:
            packet = json.dumps({"original": self.doc["lines"][1]["files"][0]})
            self.db.execute("INSERT INTO engineering_tasks(id,company,quote_id,line_id,input_revision,state,packet,updated)"
                            " VALUES(?,?,?,?,0,'pending',?,?)", (str(uuid.uuid4()), wb.COMPANY, QUOTE, KEYS[1], packet, wb.now()))
            self.db.execute("INSERT INTO quote_versions VALUES(?,?,?,1,?,?,?,?)",
                            (str(uuid.uuid4()), wb.COMPANY, QUOTE, json.dumps({"lines": [{"lineId": KEYS[2]}]}),
                             wb.now(), "test", "test"))
            self.db.execute("UPDATE quotes SET header=json_set(header,'$.draftVersion','V2') WHERE id=?", (QUOTE,))
        before = wb.documents(self.db, QUOTE)
        for key, message in [(KEYS[1], "技术交接"), (KEYS[2], "已批准")]:
            with self.assertRaisesRegex(wb.Problem, message):
                self.change("deleteMany", items=[dict(key=KEYS[0]), dict(key=key)])
        self.assertEqual(wb.documents(self.db, QUOTE), before)

    def test_legacy_copy_label_is_removed_for_draft_display(self):
        name = self.doc["lines"][0]["name"]
        legacy = name + "（副本）（副本）"
        self.db.execute("UPDATE lines SET seed=json_set(seed, '$.name', ?) WHERE id=?", (legacy, KEYS[0]))
        self.doc = wb.documents(self.db, QUOTE)
        self.assertEqual(self.doc["lines"][0]["name"], name)
        self.assertEqual(self.change("copy", KEYS[0])[1]["name"], name)
        self.assertEqual(self.db.execute("SELECT json_extract(seed, '$.name') FROM lines WHERE id=?", (KEYS[0],)).fetchone()[0], legacy)

    def test_ja_je_door_values_survive_copy(self):
        stock = self.doc["lines"][0]["fields"]
        for series in ("AE", "JA", "JE"):
            for door in ("LEFT_SINGLE", "RIGHT_SINGLE", "DOUBLE"):
                with self.subTest(series=series, door=door):
                    shape = "DOUBLE" if door == "DOUBLE" else "SINGLE"
                    fields = {**stock, "series": series, "kind": "cabinet", "model": f"{series}_{shape}", "frontDoor": door, "rearDoor": ""}
                    created = self.change("copy", KEYS[0], fields=fields)[1]
                    self.assertEqual(created["fields"]["frontDoor"], door)
                    self.assertEqual(created["fields"]["model"], fields["model"])
                    self.change("delete", created["key"])

    def test_delete_last_and_add_again(self):
        for key in KEYS:
            self.change("delete", key)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], [])
        with self.db:
            result = wb.append_product(self.db, QUOTE, {"key": str(uuid.uuid4()), "name": "新产品", "unit": "台", "quantity": "1"})
        self.assertEqual([row["number"] for row in result["lines"]], [1])

    def test_clear_draft_keeps_quote_and_resets_pricing_in_one_operation(self):
        with self.db:
            self.doc = wb.save_quote_pricing(self.db, QUOTE, {
                "revision": 0, "seriesDiscountFactors": {},
                "productFreightCents": {KEYS[0]: 10000},
            })
            stale = wb.draft_deletion(self.db, QUOTE)["token"]
            self.doc = wb.save_quote_pricing(self.db, QUOTE, {
                "revision": 1, "productFreightCents": {KEYS[1]: 6000},
            })
        with self.assertRaises(wb.Problem) as error, self.db:
            wb.clear_draft_contents(self.db, QUOTE, {"token": stale})
        self.assertEqual(error.exception.status, 409)
        self.assertEqual(len(wb.documents(self.db, QUOTE)["lines"]), 3)

        with self.db:
            token = wb.draft_deletion(self.db, QUOTE)["token"]
            cleared = wb.clear_draft_contents(self.db, QUOTE, {"token": token})
        self.assertEqual((cleared["id"], cleared["code"], cleared["customer"], cleared["subject"]),
                         (QUOTE, self.doc["code"], self.doc["customer"], self.doc["subject"]))
        self.assertEqual(cleared["lines"], [])
        self.assertEqual(cleared["draftQuoteOutput"], {"revision": 3, "edits": {}})
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM files WHERE quote_id=?", (QUOTE,)).fetchone()[0], 0)
        self.assertIsNone(wb.deleted_draft_token(self.db, QUOTE))
        with self.db:
            added = wb.append_product(self.db, QUOTE, {
                "key": str(uuid.uuid4()), "name": "重新添加的柜体", "unit": "台", "quantity": "1",
            })
        self.assertEqual(len(added["lines"]), 1)
        self.assertEqual(added["lines"][0]["number"], 1)

    def test_invalid_actions_and_other_owner(self):
        for action, key, details in [("move", KEYS[0], {"index": 3}), ("delete", str(uuid.uuid4()), {}),
                                     ("drop", KEYS[1], {}), ("copy", KEYS[2], {"lines": []})]:
            with self.assertRaises(wb.Problem):
                self.change(action, key, **details)
        other = wb.connect(self.path, owner="other", team_read=True)
        self.addCleanup(other.close)
        with self.assertRaises(wb.Problem) as error:
            wb.change_product(other, QUOTE, {"action": "delete", "key": KEYS[0], "lines": versions(self.doc)})
        self.assertEqual(error.exception.status, 403)
        for action in ("copyMany", "deleteMany"):
            with self.assertRaises(wb.Problem) as error:
                wb.change_product(other, QUOTE, dict(action=action, items=[dict(key=k) for k in KEYS], lines=versions(self.doc)))
            self.assertEqual(error.exception.status, 403)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], self.doc["lines"])

    def test_catalog_and_ae_face_prices(self):
        with patch.dict(os.environ, {"NODO_PRODUCT_CATALOG_URL": ""}):
            codes = {row["product_code"] for row in wb.quote_calculation.product_catalog()["items"]}
        self.assertTrue({"JA_SINGLE", "JE_DOUBLE", "JE_SINGLE"} <= codes)
        records = json.loads(wb.quick_quote.FACE_PRICES.read_text("utf8"), parse_float=Decimal)["rows"]
        records = [row for row in records if row["series"] in wb.quick_quote.AE_FACE_SERIES]
        self.assertTrue(records)
        for row in records:
            materials = row["material"].split("/")
            if "SECC" in materials:
                materials.append("冷轧板")
            for material in materials:
                for series in ("AE", "JA", "JE"):
                    with self.subTest(series=series, source=row["series"], serial=row["serial"], material=material):
                        fields = {key: str(row[key]) for key in ("width", "depth", "height")}
                        fields.update(series=series, material=material, quantity="2")
                        result = wb.quick_quote.calculate_sales(self.db, wb.COMPANY, [
                            (self.doc["lines"][0], {"fields": fields, "factor": 0.5})])
                        unit = wb.quick_quote.money(Decimal(row["unitPrice"]))
                        self.assertEqual(result["lines"][0]["unitPrice"], float(unit))
                        self.assertEqual(result["lines"][0]["material"], material)
                        self.assertEqual(result["lines"][0]["type"], "AE")
                        self.assertEqual(result["total"], float(2 * wb.quick_quote.money(unit / 2)))

    def test_ae_steel_names_and_mounting_plate(self):
        line = self.doc["lines"][0]
        fields = dict(series="AE", width="600", height="800", depth="300", quantity="1")
        def price(material):
            return wb.quick_quote.calculate_sales(self.db, wb.COMPANY, [
                (line, {"fields": dict(fields, material=material), "factor": 1})])["lines"][0]
        for material in ("冷轧板", "冷轧钢板", "SPCC", "普钢"):
            self.assertEqual(price(material)["unitPrice"], price("SECC")["unitPrice"])
            self.assertEqual(price(material)["material"], material)
        for material in ("镀锌板", "SGCC"):
            with self.assertRaisesRegex(wb.Problem, "安装板"):
                price(material)

    def test_sales_attachment_uses_catalog_sale_only(self):
        picks = {}
        for kind in ("accessory", "auxiliary"):
            key = kind + "-7878"
            meta = dict(name="样件", code=key, specification="样件一", unit="件", category="其他附件",
                        version=1, measure="piece", selectable=True, salesPrice="12.3400")
            self.db.execute("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision,archived) "
                            "VALUES (?,?,?,?,?,?,?,1,0)", (wb.COMPANY, key, kind, json.dumps(meta), "3", "参考价", ""))
            picks[kind] = [dict(id=key, revision=1, perUnit=2, salesPrice="1")]
        line = self.doc["lines"][0]
        fields = dict(series="AE", material="SECC", width="600", height="800", depth="300", quantity="2")
        def calc(**extra):
            return wb.quick_quote.calculate_sales(self.db, wb.COMPANY, [
                (line, {"fields": dict(fields, **extra), "factor": 1})])
        amount = calc()["total"]
        result = calc(accessories=picks["accessory"], purchased=picks["auxiliary"])
        self.assertAlmostEqual(result["total"], amount + 8 * 12.34)
        self.assertEqual([p["price"] for p in result["accessories"]], [12.34, 12.34])
        saved = wb.price_library.quote_picks(self.db, wb.COMPANY, picks, {})
        for kind, group in saved.items():
            group[0]["perUnit"] = 1
            args = dict(kind="accessory", model="样件一", unit="件", catalogParts={kind: group}, accessoryFacePrice="2")
            self.assertEqual(calc(**args)["total"], 24.68)
            self.db.execute("UPDATE price_catalog SET basis='业务价',metadata=json_remove(metadata,'$.salesPrice') "
                            "WHERE company=? AND id=?", (wb.COMPANY, group[0]["id"]))
            self.assertTrue(calc(**args)["priceAudit"][line["key"]]["pending"])
            audit = calc(accessories=picks["accessory"], purchased=picks["auxiliary"])["priceAudit"][line["key"]]
            self.assertTrue(audit["pending"])
            row, = [row for row in audit["priceDetails"] if row["key"] == group[0]["id"]]
            self.assertIsNone(row["amountCents"])

    def test_ae_pool_matches_nearest_size_across_original_series(self):
        for series, width, height, depth, reference, expected in (
            ("JA", "600", "801", "210", "600 × 800 × 210", 76714),
            ("JE", "200", "301", "155", "200 × 300 × 155", 25312),
        ):
            with self.subTest(series=series):
                fields = {"series": series, "width": width, "height": height, "depth": depth,
                          "material": "SECC", "quantity": "1"}
                line = self.doc["lines"][0]
                result = wb.quick_quote.calculate_sales(self.db, wb.COMPANY, [
                    (line, {"fields": fields, "factor": 1})])
                self.assertIn("AE · SECC", result["discounted"][0]["specification"])
                self.assertIn(reference, result["discounted"][0]["specification"])
                self.assertEqual(result["priceAudit"][line["key"]]["cabinetCents"], expected)

    def generate(self):
        rows = []
        for line in self.doc["lines"]:
            series = "JE" if line["number"] == 2 else "JA"
            fields = {**line["fields"], "series": series, "kind": "cabinet", "model": series + "_SINGLE",
                      "quantity": "2", "width": "300", "depth": "300", "height": "300", "material": "SECC"}
            rows.append({"key": line["key"], "revision": line["revision"], "configuration": fields, "factor": 0.5})
        with self.db:
            self.doc = wb.mark_quote_generated(self.db, QUOTE, {"lines": rows, "signature": "JA-JE", "outputRevision": 0})
        return rows

    def test_returned_sheet_edits_preserve_history_and_validate_source(self):
        rows = self.generate()
        refs = versions(self.doc)
        with self.db:
            saved = wb.save_quote_output(self.db, QUOTE, {"revision": 0, "orderNature": "EXTERNAL",
                "projectFreightCents": 10001, "freightLines": refs, "edits": []})
            wb.submit_sales_review(self.db, QUOTE, {"outputRevision": saved["revision"],
                "lines": [{**row, **ref} for row, ref in zip(rows, refs)]})
            wb.record_review_return(self.db, QUOTE, "V1", "核对单价", "主管")
        prior = wb.previous_review_quote_sheet(self.db, QUOTE)
        source = prior["reviewSource"]
        with self.db:
            opened = wb.generate_revision_quote_sheet(self.db, QUOTE, source)
        self.assertNotIn("generationId", opened)
        self.assertEqual(opened["sheet"]["amountCents"], prior["amountCents"])
        edit = {**source["lines"][0], "unitPriceCents": 32000, "note": "核定价"}
        with self.assertRaises(wb.Problem), self.db:
            wb.generate_revision_quote_sheet(self.db, QUOTE, {**source, "edits": [{**edit, "unitPriceCents": -1}]})
        with self.db:
            result = wb.generate_revision_quote_sheet(self.db, QUOTE, {**source, "edits": [edit]})
        sheet = result["sheet"]
        self.assertEqual(sheet["amountCents"], prior["amountCents"] - prior["lines"][0]["amountCents"] + 64000)
        self.assertEqual(sheet["lines"][0]["note"], "核定价")
        for key in ("freightCents", "productFreightCents", "productDiscountFactors"):
            self.assertEqual(sheet[key], prior[key])
        self.assertEqual(wb.previous_review_quote_sheet(self.db, QUOTE)["lines"], prior["lines"])
        self.assertEqual(result["document"]["review"]["totalCents"], sheet["amountCents"])
        with self.assertRaises(wb.Problem), self.db:
            wb.generate_revision_quote_sheet(self.db, QUOTE, {**source, "edits": [edit]})
        with self.db:
            submitted = wb.resubmit_quote_review(self.db, QUOTE, {**sheet["reviewSource"],
                "generationId": result["generationId"]})
        self.assertEqual(submitted["review"]["status"], "approval")
        with self.assertRaises(wb.Problem), self.db:
            wb.generate_revision_quote_sheet(self.db, QUOTE, sheet["reviewSource"])

    def test_output_product_discount_and_project_freight_are_saved_together(self):
        rows = self.generate()
        refs = versions(self.doc)
        change = {"revision": 0, "orderNature": "EXTERNAL", "projectFreightCents": 10001,
                  "freightLines": refs, "edits": [{**refs[0], "unitPriceCents": 12345, "discountFactor": 0.9}]}
        with self.assertRaises(wb.Problem), self.db:
            wb.save_quote_output(self.db, QUOTE, {**change, "freightLines": refs[:-1]})
        with self.db:
            saved = wb.save_quote_output(self.db, QUOTE, change)
        self.assertEqual(saved["productFreightCents"], dict(zip(KEYS, (3334, 3334, 3333))))
        self.assertEqual(saved["productDiscountFactors"], {KEYS[0]: 0.9})
        with self.assertRaises(wb.Problem), self.db:
            wb.save_quote_output(self.db, QUOTE, change)
        with self.db:
            wb.submit_sales_review(self.db, QUOTE, {
                "outputRevision": saved["revision"], "lines": [{**row, **v} for row, v in zip(rows, refs)]})
            wb.record_review_return(self.db, QUOTE, "V1", "核对运费", "主管")
        prior = wb.previous_review_quote_sheet(self.db, QUOTE)
        self.assertEqual(prior["priceAudit"][KEYS[0]]["factor"], 0.9)
        self.assertEqual(prior["priceAudit"][KEYS[1]]["factor"], 0.5)
        source = prior["reviewSource"]
        with self.db:
            wb.save_quote_output(self.db, QUOTE, {"revision": source["outputRevision"], "reviewSource": source,
                "edits": [], "freightLines": source["lines"], "projectFreightCents": 0})
        self.assertEqual(wb.previous_review_quote_sheet(self.db, QUOTE)["amountCents"], prior["amountCents"])
        self.assertEqual(wb.documents(self.db, QUOTE)["review"]["totalCents"], prior["amountCents"] - 10001)

    def test_reopen_generate_submit_and_lock(self):
        rows = self.generate()
        reopened = wb.documents(self.db, QUOTE)
        self.assertEqual(versions(reopened), reopened["draftQuoteGenerated"]["lines"])
        self.assertTrue(all(line["status"] == "confirmed" for line in reopened["lines"]))
        self.assertEqual([line["fields"]["series"] for line in reopened["lines"]], ["JA", "JE", "JA"])
        with self.db:
            saved = wb.save_quote_output(self.db, QUOTE, {
                "versionId": None, "revision": 0, "orderNature": "EXTERNAL",
                "edits": [{**versions(reopened)[0], "note": "出货前核对尺寸"}],
            })
        current = wb.documents(self.db, QUOTE)
        self.assertEqual(current["draftQuoteGenerated"]["outputRevision"], saved["revision"])
        with self.db:
            self.doc = wb.submit_sales_review(self.db, QUOTE, {
                "generatedAt": reopened["draftQuoteGenerated"]["at"], "outputRevision": saved["revision"],
                "lines": [{**row, **v} for row, v in zip(rows, versions(reopened))]})
        self.assertEqual(self.doc["review"]["status"], "approval")
        self.assertEqual(self.doc["lines"][0]["fields"]["quoteRemark"], "出货前核对尺寸")
        for action in ("copy", "delete", "move", "copyMany", "deleteMany"):
            with self.assertRaisesRegex(wb.Problem, "正在审核"):
                self.change(action, KEYS[0], index=2, items=[dict(key=k) for k in KEYS])
        with self.assertRaises(wb.Problem) as error, self.db:
            wb.clear_draft_contents(self.db, QUOTE, {"token": "already-submitted"})
        self.assertEqual(error.exception.status, 409)

    def test_confirm_calculation_saves_all_products_without_generating_a_sheet(self):
        lines = self.confirmation_inputs()
        before = versions(self.doc)
        with self.db:
            answer = wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines})
        doc = answer["selection"]
        self.assertTrue(all(line["status"] == "confirmed" for line in doc["lines"]))
        self.assertNotEqual(versions(doc), before)
        self.assertNotIn("draftQuoteGenerated", doc)
        self.assertNotIn("review", doc)
        self.assertEqual(len(answer["result"]["lines"]), 3)
        self.assertEqual(answer["result"]["discounted"][0]["name"], "柜体")
        for entry, line in zip(lines, doc["lines"]):
            entry["revision"] = line["revision"]
            entry["configuration"] = line["fields"]
        with self.db:
            repeated = wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines})
        self.assertEqual(versions(repeated["selection"]), versions(doc))

    def test_partial_pricing_keeps_drafts_and_requires_full_sheet(self):
        lines = self.confirmation_inputs()
        pending = versions(self.doc)[:2]
        payload = {"lines": lines[2:], "pendingLines": pending}
        with self.db:
            result = wb.confirm_sales_calculation(self.db, QUOTE, payload)
        saved = result["selection"]
        self.assertEqual(saved["lines"][:2], self.doc["lines"][:2])
        self.assertEqual(saved["lines"][2]["status"], "confirmed")
        self.assertEqual([row["id"] for row in result["result"]["lines"]], [KEYS[2]])
        lines[2]["revision"] = saved["lines"][2]["revision"]
        payload["pricing"] = {"revision": 0, "lineDiscountFactors": {KEYS[2]: 0.8}}
        with self.db:
            adjusted = wb.confirm_sales_calculation(self.db, QUOTE, payload)
        self.assertEqual(adjusted["selection"]["lines"][:2], self.doc["lines"][:2])
        self.assertEqual(adjusted["selection"]["draftQuoteOutput"]["productDiscountFactors"][KEYS[2]], 0.8)
        with self.assertRaises(wb.Problem):
            wb.mark_quote_generated(self.db, QUOTE, {**payload, "signature": "partial", "outputRevision": 1})
        with self.assertRaises(wb.Problem):
            wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines[:2], "pendingLines": versions(saved)[2:]})
        with self.assertRaises(wb.Problem):
            wb.confirm_sales_calculation(self.db, QUOTE, {**payload, "pendingLines": [*pending[:1], dict(pending[1], revision=999)]})
        lines[2]["revision"] = adjusted["selection"]["lines"][2]["revision"]
        with self.db:
            complete = wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines})
        self.assertEqual(len(complete["result"]["lines"]), 3)

    def test_confirm_calculation_does_not_save_with_incomplete_product(self):
        lines = self.confirmation_inputs()
        lines[1]["configuration"]["series"] = ""
        with self.assertRaises(wb.Problem), self.db:
            wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines})
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"], self.doc["lines"])

    def confirmation_inputs(self, series=None):
        return [{"key": line["key"], "revision": line["revision"], "factor": 0.5,
                 "configuration": {**line["fields"], "series": code, "kind": "cabinet", "model": code + "_SINGLE",
                                   "frontDoor": "LEFT_SINGLE", "unit": "台", "quantity": "1",
                                   "width": "300", "depth": "300", "height": "300", "thickness": "1.5",
                                   "material": "SUS304" if code == "JE" else "SECC", "finish": "橘纹"}}
                for line, code in zip(self.doc["lines"], series or ["JA"] * len(self.doc["lines"]), strict=True)]

    def test_cold_rolled_sales_confirmation_preserves_material_and_discount(self):
        lines = self.confirmation_inputs(["AE", "AE", "AE"])
        for item, material in zip(lines, ("冷轧板", "SECC", "镀锌板")):
            item["configuration"].update(material=material, width="600", height="800", depth="250")
        payload = {"lines": lines, "pricing": {"revision": 0, "seriesDiscountFactors": {"AE": 0.8}}}
        with self.assertRaises(wb.Problem) as error, self.db:
            wb.confirm_sales_calculation(self.db, QUOTE, payload)
        self.assertEqual(error.exception.status, 422)
        self.assertIn("暂无 镀锌板 材质的柜体面价", error.exception.message)
        self.assertEqual(versions(wb.documents(self.db, QUOTE)), versions(self.doc))

        lines[2]["configuration"].update(material="冷轧板", height="801")
        with self.db:
            result = wb.confirm_sales_calculation(self.db, QUOTE, payload)["result"]
        saved = wb.documents(self.db, QUOTE)["lines"]
        self.assertEqual([row["fields"]["material"] for row in saved], ["冷轧板", "SECC", "冷轧板"])
        self.assertTrue(all(row["status"] == "confirmed" for row in saved))
        self.assertEqual(result["priceAudit"][KEYS[0]], result["priceAudit"][KEYS[1]])
        self.assertEqual(result["priceAudit"][KEYS[0]]["cabinetCents"], 74699)
        self.assertEqual(result["lines"][0]["amount"], 597.59)
        self.assertIn("冷轧板", result["discounted"][0]["specification"])
        self.assertIn("600 × 800 × 250", result["discounted"][2]["specification"])

    def test_project_freight_reallocates_without_changing_the_total(self):
        inputs = self.confirmation_inputs()
        for item, quantity in zip(inputs, ("2", "3", "5")):
            item["configuration"]["quantity"] = quantity
        with self.db:
            self.doc = wb.confirm_sales_calculation(self.db, QUOTE, {
                "lines": inputs, "pricing": {"revision": 0, "projectFreightCents": 10000}})["selection"]
        self.assertEqual(self.doc["draftQuoteOutput"]["productFreightCents"], dict(zip(KEYS, (2000, 3000, 5000))))
        inputs = self.confirmation_inputs()
        with self.db:
            self.doc = wb.confirm_sales_calculation(self.db, QUOTE, {"lines": inputs})["selection"]
        shares = self.doc["draftQuoteOutput"]["productFreightCents"]
        self.assertEqual(shares, dict(zip(KEYS, (3334, 3333, 3333))))
        self.change("delete", KEYS[0])
        saved = wb.documents(self.db, QUOTE)["draftQuoteOutput"]
        self.assertEqual(saved["productFreightCents"], {KEYS[1]: 5000, KEYS[2]: 5000})
        self.assertEqual(wb.quote_flow.draft_freight_total(saved), 10000)
        with self.db:
            cleared = wb.save_quote_pricing(self.db, QUOTE, {"revision": saved["revision"], "projectFreightCents": 0})
        self.assertEqual(cleared["draftQuoteOutput"]["productFreightCents"], {})

    def test_project_freight_replaces_old_charges_and_is_counted_once_on_approval(self):
        inputs = self.confirmation_inputs()
        with self.db:
            wb.save_quote_freight(self.db, QUOTE, {"revision": 0, "freightCents": 2000})
            wb.save_quote_pricing(self.db, QUOTE, {"revision": 1, "productFreightCents": {KEYS[0]: 1000}})
            self.doc = wb.confirm_sales_calculation(self.db, QUOTE, {
                "lines": inputs, "pricing": {"revision": 2, "projectFreightCents": 3000}})["selection"]
        for invalid in (-1, True, 0.25, 100_000_000_001):
            with self.assertRaises(wb.Problem), self.db:
                wb.save_quote_pricing(self.db, QUOTE, {"revision": 3, "projectFreightCents": invalid})
        with self.db:
            self.doc = wb.mark_quote_generated(self.db, QUOTE, {"lines": self.confirmation_inputs(),
                "signature": "project-freight", "outputRevision": 3})
            self.doc = wb.submit_sales_review(self.db, QUOTE, {
                "generatedAt": self.doc["draftQuoteGenerated"]["at"], "outputRevision": 3,
                "lines": [{**item, **revision} for item, revision in zip(inputs, versions(self.doc))]})
            snapshot = json.loads(wb.latest_review(self.db, QUOTE)["submitted_snapshot"])
            wb.save_official_quote(self.db, wb.record(self.db, QUOTE), snapshot, 1, wb.now())
        flow = wb.quote_flow
        approval, = flow.versions(self.db, wb.COMPANY, wb.OWNER)
        version = flow.get_version(self.db, wb.COMPANY, wb.OWNER, approval["id"])
        self.assertEqual(version["amountCents"], sum(line["amountCents"] for line in version["lines"]) + 3000)
        self.assertEqual(snapshot["freightCents"], 3000)
        self.assertEqual(version["priceAudit"], snapshot["priceAudit"])
        self.assertNotIn("priceAudit", approval)
        self.assertEqual(snapshot["productFreightCents"], dict.fromkeys(KEYS, 1000))

    def test_accessories_do_not_inflate_product_count(self):
        items = [{"key": key, "fields": {"kind": kind, "quantity": qty}}
                 for key, kind, qty in [("a", "cabinet", "2"), ("b", "cabinet", "3"), ("c", "accessory", "15")]]
        self.assertEqual(wb.quote_flow.allocate_project_freight(1000, items), {"a": 400, "b": 600})
        self.assertEqual(wb.quote_flow.allocate_project_freight(125, items[2:]), {"c": 125})

    def test_toolbar_confirmation_saves_series_and_freight_in_the_calculation_transaction(self):
        lines = self.confirmation_inputs(["JA", "JE", "JA"])
        pricing = {"revision": 0, "seriesDiscountFactors": {"JA": 0.45, "JE": 0},
                   "productFreightCents": {KEYS[0]: 3800, KEYS[1]: 5800}}
        invalid = {**pricing, "seriesDiscountFactors": {"JA": 1.1}}
        with self.assertRaises(wb.Problem), self.db:
            wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines, "pricing": invalid})
        original = wb.documents(self.db, QUOTE)
        self.assertEqual(versions(original), versions(self.doc))
        self.assertNotIn("draftQuoteOutput", original)

        with self.db:
            response = wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines, "pricing": pricing})
        saved = response["selection"]["draftQuoteOutput"]
        self.assertEqual(saved["revision"], 1)
        self.assertEqual(saved["seriesDiscountFactors"], pricing["seriesDiscountFactors"])
        self.assertEqual(saved["productFreightCents"], pricing["productFreightCents"])
        self.assertEqual([response["result"]["priceAudit"][key]["factor"] for key in KEYS], [0.45, 0, 0.45])
        self.assertTrue(all(line["status"] == "confirmed" for line in response["selection"]["lines"]))

    def test_single_line_rate_does_not_reprice_other_cabinets(self):
        with self.db:
            self.doc = wb.confirm_sales_calculation(self.db, QUOTE, {
                "lines": self.confirmation_inputs(), "pricing": {
                    "revision": 0, "projectFreightCents": 10001, "seriesDiscountFactors": {"AE": 0.9}
                }
            })["selection"]
            before = wb.quote_log_state(self.db, QUOTE)
            result = wb.confirm_sales_calculation(self.db, QUOTE, {
                "lines": self.confirmation_inputs(), "pricing": {
                    "revision": 1, "lineDiscountFactors": {KEYS[1]: 0.65, KEYS[2]: 0}
                }
            })
            wb.record_quote_change(self.db, QUOTE, before, "confirm-calculation")
        audit = result["result"]["priceAudit"]
        self.assertEqual([audit[key]["factor"] for key in KEYS], [0.9, 0.65, 0])
        snapshot = wb.review_snapshot(result["selection"])
        self.assertEqual(snapshot["productDiscountFactors"], dict(zip(KEYS, (0.9, 0.65, 0))))
        self.assertEqual(sum(snapshot["productFreightCents"].values()), 10001)
        events = wb.quote_ledger.history(self.db, wb.COMPANY, False, QUOTE, 0)["items"]
        self.assertTrue(any(e["action"].endswith("折扣系数") and e["before"] == "0.9"
                            and e["after"] == "0.65" for e in events))
        for invalid in ({KEYS[0]: 1.1}, {KEYS[0]: True}, {"unrelated": 0.6}):
            with self.assertRaises(wb.Problem), self.db:
                wb.save_quote_pricing(self.db, QUOTE, {"revision": 2, "lineDiscountFactors": invalid})

    def test_unified_ae_discount_applies_to_new_and_legacy_cabinets(self):
        series = ["JA", "JE", "AE"]
        lines = self.confirmation_inputs(series)
        lines[2]["configuration"]["frontDoor"] = "RIGHT_SINGLE"
        with self.db:
            old = wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines, "pricing": {
                "revision": 0, "seriesDiscountFactors": {"JA": 0.65, "JE": 0.75},
            }})
        self.doc = old["selection"]
        self.assertEqual([old["result"]["priceAudit"][key]["factor"] for key in KEYS], [0.65, 0.75, 0.5])
        lines = self.confirmation_inputs(series)
        lines[2]["configuration"]["frontDoor"] = "RIGHT_SINGLE"
        with self.db:
            merged = wb.confirm_sales_calculation(self.db, QUOTE, {"lines": lines, "pricing": {
                "revision": 1, "seriesDiscountFactors": {"AE": 0.6},
            }})
        self.assertEqual([merged["result"]["priceAudit"][key]["factor"] for key in KEYS], [0.6, 0.6, 0.6])
        snapshot = wb.review_snapshot(merged["selection"])
        self.assertEqual(snapshot["productDiscountFactors"], dict.fromkeys(KEYS, 0.6))
        fields = merged["selection"]["lines"][2]["fields"]
        self.assertEqual((fields["series"], fields["model"], fields["frontDoor"]), ("AE", "AE_SINGLE", "RIGHT_SINGLE"))
        self.assertIn("右单门", fields["quoteRemark"])

    def test_series_discounts_share_factors_without_sharing_freight(self):
        series = ["JA", "JA", "JE"]
        with self.db:
            self.doc = wb.confirm_sales_calculation(self.db, QUOTE, {
                "lines": self.confirmation_inputs(series)})["selection"]
            wb.save_quote_freight(self.db, QUOTE, {"revision": 0, "freightCents": 10000})
        with self.assertRaises(wb.Problem), self.db:
            wb.save_quote_pricing(self.db, QUOTE, {"revision": 1, "productFreightCents": {KEYS[0]: 9999},
                                                   "replaceLegacyFreight": "true", "seriesDiscountFactors": {"JA": 0.65}})
        with self.db:
            self.doc = wb.save_quote_pricing(self.db, QUOTE, {"revision": 1,
                "productFreightCents": {KEYS[0]: 10000, KEYS[1]: 2500}, "replaceLegacyFreight": True,
                "seriesDiscountFactors": {"JA": 0.65}})
        with self.db:
            self.doc = wb.save_quote_pricing(self.db, QUOTE, {"revision": 2, "seriesDiscountFactors": {"JE": 0}})
        options = self.doc["draftQuoteOutput"]
        self.assertEqual(options["seriesDiscountFactors"], {"JA": 0.65, "JE": 0})
        self.assertNotIn("freightCents", options)
        self.assertEqual(wb.quote_flow.draft_freight_total(options), 12500)
        lines = self.confirmation_inputs(series)
        lines[1]["factor"] = 0.9
        calculated_discounts = {KEYS[0]: 0.65, KEYS[1]: 0.65, KEYS[2]: 0}
        self.assertEqual({line["key"]: item["factor"] for line, item in wb.calculation_rows(self.doc, lines)},
                         calculated_discounts)
        for invalid in ({"JA": 1.01}, {"JA": True}, {"JK": 0.5}):
            with self.assertRaises(wb.Problem), self.db:
                wb.save_quote_pricing(self.db, QUOTE, {"revision": 3, "seriesDiscountFactors": invalid})
        with self.db:
            self.doc = wb.mark_quote_generated(self.db, QUOTE, {"lines": lines, "signature": "product-freight",
                                                                "outputRevision": 3})
            self.doc = wb.submit_sales_review(self.db, QUOTE, {
                "generatedAt": self.doc["draftQuoteGenerated"]["at"], "outputRevision": 3,
                "lines": [{**item, **revision} for item, revision in zip(lines, versions(self.doc))]})
            snapshot = wb.review_snapshot(self.doc)
            wb.save_official_quote(self.db, wb.record(self.db, QUOTE), snapshot, 1, wb.now())
        flow = wb.quote_flow
        approval, = flow.versions(self.db, wb.COMPANY, wb.OWNER)
        version = flow.get_version(self.db, wb.COMPANY, wb.OWNER, approval["id"])
        self.assertEqual(version["productFreightCents"], {KEYS[0]: 10000, KEYS[1]: 2500})
        self.assertEqual(version["freightCents"], 12500)
        self.assertEqual(version["productDiscountFactors"], calculated_discounts)
        with self.db:
            flow.register_dispatch(self.db, wb.COMPANY, wb.OWNER, version["id"],
                {"occurredAt": flow.current_time(), "channel": "email", "recipient": "客户联系人"})
            flow.add_followup(self.db, wb.COMPANY, wb.OWNER, version["id"], {
                "id": str(uuid.uuid4()), "lineId": None, "outcome": "won", "note": "确认", "nextAt": None})
            flow.convert_to_sales_order(self.db, wb.COMPANY, wb.OWNER, version["id"], {
                "id": "SO-ONE-PRODUCT", "confirmedOn": flow.current_time(), "due": "2027-01-15", "quantities": {KEYS[1]: 1}})
        order, = flow.sales_orders(self.db, wb.COMPANY, wb.OWNER)
        self.assertEqual(order["due"], "2027-01-15")
        self.assertEqual(order["freightCents"], 2500)
        line, = order["lines"]
        self.assertEqual(round(order["amount"] * 100), round(line["amount"] * 100) + 2500)

    def test_new_series_discount_reprices_only_that_series_in_previously_edited_quote(self):
        series = ["JA", "JE", "JA"]
        with self.db:
            self.doc = wb.confirm_sales_calculation(self.db, QUOTE, {
                "lines": self.confirmation_inputs(series)})["selection"]
            wb.save_quote_output(self.db, QUOTE, {
                "versionId": None, "revision": 0, "orderNature": "EXTERNAL",
                "edits": [
                    {**versions(self.doc)[0], "unitPriceCents": 49900, "note": "保留备注",
                     "componentPrices": {"cabinet": 50000}},
                    {**versions(self.doc)[1], "unitPriceCents": 39900},
                    {**versions(self.doc)[2], "unitPriceCents": 29900, "note": "另一个备注"},
                ],
            })
            self.doc = wb.save_quote_pricing(self.db, QUOTE, {"revision": 1,
                "productFreightCents": {KEYS[0]: 5000, KEYS[1]: 2000},
                "seriesDiscountFactors": {"JA": 0.6}})
        edits = self.doc["draftQuoteOutput"]["edits"]
        self.assertEqual(edits[KEYS[0]], {"unitPriceCents": 30000, "note": "保留备注",
                                         "componentPrices": {"cabinet": 50000}})
        self.assertEqual(edits[KEYS[1]], {"unitPriceCents": 39900})
        self.assertEqual(edits[KEYS[2]], {"note": "另一个备注"})
        lines = self.confirmation_inputs(series)
        expected = wb.quick_quote.calculate_sales(self.db, wb.COMPANY,
            list(wb.prepared_sales_lines(self.db, self.doc, lines)))
        expected_prices = [30000, 39900, wb.sales_result_unit_cents(expected["lines"][2])]
        with self.db:
            self.doc = wb.mark_quote_generated(self.db, QUOTE, {
                "lines": lines, "signature": "product-edits", "outputRevision": 2})
            self.doc = wb.submit_sales_review(self.db, QUOTE, {
                "generatedAt": self.doc["draftQuoteGenerated"]["at"], "outputRevision": 2,
                "lines": [{**item, **revision} for item, revision in zip(lines, versions(self.doc), strict=True)]})
            wb.save_official_quote(self.db, wb.record(self.db, QUOTE), wb.review_snapshot(self.doc), 1, wb.now())
        flow = wb.quote_flow
        approval, = flow.versions(self.db, wb.COMPANY, wb.OWNER)
        version = flow.get_version(self.db, wb.COMPANY, wb.OWNER, approval["id"])
        self.assertEqual([line["unitPriceCents"] for line in version["lines"]], expected_prices)
        self.assertEqual(version["amountCents"], sum(line["amountCents"] for line in version["lines"]) + 7000)

    def test_freight_is_saved_once_and_carried_to_approved_quote_contract_and_order(self):
        self.generate()
        with self.db:
            self.doc = wb.save_quote_freight(self.db, QUOTE, {"revision": 0, "freightCents": 12345})
        self.assertNotIn("draftQuoteGenerated", self.doc)
        self.assertEqual(self.doc["draftQuoteOutput"]["freightCents"], 12345)
        with self.assertRaises(wb.Problem), self.db:
            wb.save_quote_freight(self.db, QUOTE, {"revision": 0, "freightCents": 1})
        with self.assertRaises(wb.Problem), self.db:
            wb.save_quote_freight(self.db, QUOTE, {"revision": 1, "freightCents": -1})
        with self.db:
            settings = wb.save_quote_output(self.db, QUOTE, {
                "versionId": None, "revision": 1, "orderNature": "EXTERNAL", "edits": []})
        self.assertEqual(settings["freightCents"], 12345)
        inputs = self.confirmation_inputs()
        with self.db:
            self.doc = wb.mark_quote_generated(self.db, QUOTE, {"lines": inputs, "signature": "with-freight", "outputRevision": 2})
            self.doc = wb.submit_sales_review(self.db, QUOTE, {
                "generatedAt": self.doc["draftQuoteGenerated"]["at"], "outputRevision": 2,
                "lines": [{**item, **revision} for item, revision in zip(inputs, versions(self.doc))]})
        review_total = self.doc["review"]["totalCents"]
        self.assertEqual(review_total, wb.quote_flow.review_total(self.doc["lines"]) + 12345)
        ledger_review = wb.quote_ledger.detail(self.db, wb.COMPANY, False, QUOTE)
        self.assertEqual(ledger_review["amountCents"], review_total)
        self.assertEqual(ledger_review["freightCents"], 12345)
        flow = wb.quote_flow
        with self.db:
            wb.save_official_quote(self.db, wb.record(self.db, QUOTE), wb.review_snapshot(self.doc), 1, wb.now())
        version, = flow.versions(self.db, wb.COMPANY, wb.OWNER)
        self.assertEqual(version["freightCents"], 12345)
        self.assertEqual(version["amountCents"], self.doc["review"]["totalCents"])
        with self.db:
            flow.register_dispatch(self.db, wb.COMPANY, wb.OWNER, version["id"],
                {"occurredAt": flow.current_time(), "channel": "email", "recipient": "项目联系人"})
            flow.add_followup(self.db, wb.COMPANY, wb.OWNER, version["id"], {
                "id": str(uuid.uuid4()), "lineId": None, "outcome": "won", "note": "确认本版", "nextAt": None})
            quote_with_contract = flow.generate_contract(self.db, wb.COMPANY, wb.OWNER, version["id"], {})
            order_fields = {
                "id": "SO-FREIGHT", "confirmedOn": flow.current_time(), "due": "2027-01-16",
                "quantities": {line["key"]: 1 for line in self.doc["lines"]}}
            with self.assertRaises(wb.Problem) as error:
                flow.convert_to_sales_order(self.db, wb.COMPANY, wb.OWNER, version["id"], order_fields)
            self.assertEqual(error.exception.status, 409)
            flow.convert_to_sales_order(self.db, wb.COMPANY, wb.OWNER, version["id"], order_fields,
                                       contract_id=quote_with_contract["contractId"])
        contract, = wb.contracts.list_documents(self.db, wb.COMPANY, wb.OWNER)
        order, = flow.sales_orders(self.db, wb.COMPANY, wb.OWNER)
        self.assertEqual(contract["freightCents"], 12345)
        self.assertEqual(order["due"], "2027-01-16")
        self.assertEqual(order["freightCents"], 12345)
        self.assertEqual(len(order["lines"]), len(self.doc["lines"]))
        self.assertEqual(round(order["amount"] * 100), sum(round(x["amount"] * 100) for x in order["lines"]) + 12345)

    def test_structural_changes_invalidate_sheet(self):
        for action in ("move", "copy", "delete"):
            self.generate()
            self.change(action, KEYS[0], index=2)
            self.assertNotIn("draftQuoteGenerated", self.doc)
