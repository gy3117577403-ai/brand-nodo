import json
import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from selection_fixture import fixture, QUOTE, KEYS, wb


class SelectionTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "selection.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        header, files = fixture()
        self.pdf = files["p"]
        with self.db:
            self.doc = wb.register(self.db, header, files)

    def tearDown(self):
        self.db.close()
        self.folder.cleanup()

    def test_customer_remarks_follow_ja_je_configuration_and_manual_override(self):
        line = self.doc["lines"][0]

        def save(**changes):
            nonlocal line
            proposed = {**line["fields"], **changes}
            result = wb.save_line(self.db, QUOTE, line["key"], {
                "revision": line["revision"], "status": "draft", "fields": proposed,
            })
            line = result["lines"][0]
            return line["fields"]["quoteRemark"]

        remark = save(kind="cabinet", model="JA_SINGLE", series="JA", material="SECC",
                      finish="橘纹", color="RAL7035", thickness="2.0", quantity="3",
                      frontDoor="SINGLE", rearDoor="PANEL", extras=[{"name": "内门", "perUnit": 1}])
        self.assertIn("仿威图JA箱，碳钢板，喷塑RAL7035浅灰橘纹，柜体2mm，门板2mm", remark)
        self.assertIn("前单开门，后背板", remark)
        self.assertIn("配内门1件", remark)
        changed = {**line["fields"], "model": "JE_DOUBLE", "series": "JE", "frontDoor": "DOUBLE", "extras": []}
        preview = wb.preview_remark(self.db, QUOTE, line["key"], {"revision": line["revision"], "fields": changed})
        self.assertEqual(remark, wb.documents(self.db, QUOTE)["lines"][0]["fields"]["quoteRemark"])
        self.assertEqual(preview["remark"], save(**changed))
        self.assertIn("仿威图JE柜", preview["remark"])
        self.assertNotIn("内门", preview["remark"])
        self.assertEqual(save(series="JM", model="JM"), "")
        self.assertEqual(save(quoteRemarkManual=True, quoteRemark="按确认图交付"), "按确认图交付")
        self.assertEqual(save(series="JA", model="JA_SINGLE"), "按确认图交付")
        self.assertEqual(save(quoteRemark=""), "")
        self.assertEqual(save(thickness="2.5"), "")
        self.assertTrue(line["fields"]["quoteRemarkManual"])

    def test_sales_calculation_works_without_cost_fields_or_coefficients(self):
        fields = {"series": "JA", "width": "380", "height": "300", "depth": "210",
                  "material": "SECC", "quantity": "3"}
        rows = [{"key": line["key"], "revision": line["revision"], "fields": fields, "factor": 0.5}
                for line in self.doc["lines"]]
        face_prices = self.path.with_name("face-prices-test.json")
        face_prices.write_text(json.dumps({"rows": [{
            "series": "JA", "serial": 1, "width": 380, "height": 300, "depth": 210, "unitPrice": 480, "material": "SECC",
        }]}), encoding="utf-8")
        with patch.object(wb.quick_quote, "FACE_PRICES", face_prices):
            result = wb.calculate_sales_price(self.db, QUOTE, {"lines": rows})

        self.assertEqual([row["amount"] for row in result["lines"]], [720.0] * len(rows))
        self.assertEqual(result["total"], 2160.0)
        self.assertNotIn("costSummary", result)
        self.assertEqual(wb.documents(self.db, QUOTE), self.doc)

    def test_delete_unused_draft_checks_revision_and_prevents_recreation(self):
        check = wb.draft_deletion(self.db, QUOTE)
        self.put(0, status="draft")
        with self.assertRaises(wb.Problem) as stale, self.db:
            wb.delete_draft(self.db, QUOTE, check)
        self.assertEqual(stale.exception.status, 409)

        current = wb.draft_deletion(self.db, QUOTE)
        with self.db:
            self.assertEqual(wb.delete_draft(self.db, QUOTE, current), {"id": QUOTE})
            self.assertEqual(wb.delete_draft(self.db, QUOTE, current), {"id": QUOTE})
        for table in ("quotes", "lines", "files"):
            self.assertEqual(self.db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)
        with self.assertRaises(wb.Problem) as deleted, self.db:
            wb.register(self.db, *fixture())
        self.assertEqual(deleted.exception.status, 410)

    def test_delete_draft_with_any_costing_handoff_is_blocked(self):
        check = wb.draft_deletion(self.db, QUOTE)
        self.put(0)
        self.send((0, 1))
        with self.assertRaises(wb.Problem) as submitted, self.db:
            wb.delete_draft(self.db, QUOTE, check)
        self.assertEqual(submitted.exception.status, 409)
        self.assertEqual(len(wb.documents(self.db, QUOTE)["lines"]), len(self.doc["lines"]))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM costing").fetchone()[0], 1)

    def test_delete_browser_draft_checks_and_clears_unassigned_drawings(self):
        qid = str(uuid.uuid4())
        check = wb.draft_deletion(self.db, qid)
        with self.db:
            wb.save_draft_drawing(self.db, qid, {"name": "测试图纸.pdf"}, {"file": self.pdf})
        with self.assertRaises(wb.Problem) as stale, self.db:
            wb.delete_draft(self.db, qid, check)
        self.assertEqual(stale.exception.status, 409)
        with self.db:
            wb.delete_draft(self.db, qid, wb.draft_deletion(self.db, qid))
        self.assertEqual(wb.list_draft_drawings(self.db, qid), [])
        with self.assertRaises(wb.Problem) as deleted, self.db:
            wb.save_draft_drawing(self.db, qid, {"name": "测试图纸.pdf"}, {"file": self.pdf})
        self.assertEqual(deleted.exception.status, 410)

    def put(self, index, status="confirmed", revision=0, reason="", **overrides):
        l = self.doc["lines"][index]
        fields = {**l["fields"], "kind": "sheet", **overrides}
        with self.db:
            return wb.save_line(
                self.db,
                QUOTE,
                l["key"],
                {"status": status, "revision": revision, "fields": fields, "reason": reason},
            )

    def send(self, *pairs):
        with self.db:
            return wb.submit(
                self.db, QUOTE, {"lines": [{"key": KEYS[i], "revision": v} for i, v in pairs]}
            )

    def test_returned_quote_resubmits_the_original_with_a_locked_snapshot(self):
        for index in range(len(KEYS)):
            self.put(index)
        costing = self.send(*[(index, 1) for index in range(len(KEYS))])
        with self.db:
            for line in costing["lines"]:
                self.db.execute("UPDATE lines SET fields=? WHERE quote_id=? AND id=?",
                                (wb.encoded({**line["fields"], "reviewUnitPriceCents": 10000}), QUOTE, line["key"]))
            returned = wb.record_review_return(self.db, QUOTE, "V1", "请修正板厚。", "销售主管")

        def payload(doc):
            return {"round": doc["review"]["round"], "lines": [
                {"key": line["key"], "revision": line["revision"]} for line in doc["lines"]
            ]}

        self.assertEqual(returned["review"]["status"], "revision")
        self.assertFalse(returned["review"]["ready"])
        self.assertEqual(returned["review"]["reason"], "请修正板厚。")
        with self.assertRaises(wb.Problem), self.db:
            wb.resubmit_quote_review(self.db, QUOTE, payload(returned))
        with self.assertRaises(wb.Problem):
            wb.draft_deletion(self.db, QUOTE)

        line = returned["lines"][0]
        change = {"revision": line["revision"], "status": "confirmed", "unitPriceCents": 12500,
                  "fields": {**line["fields"], "thickness": "3"}}
        with self.db:
            edited = wb.save_line(self.db, QUOTE, line["key"], change)
        self.assertTrue(edited["review"]["ready"])
        with self.assertRaises(wb.Problem) as stale, self.db:
            wb.resubmit_quote_review(self.db, QUOTE, payload(returned))
        self.assertEqual(stale.exception.status, 409)

        with self.db:
            pending = wb.resubmit_quote_review(self.db, QUOTE, payload(edited))
            self.assertEqual(wb.resubmit_quote_review(self.db, QUOTE, payload(edited)), pending)
        self.assertEqual(pending["review"]["status"], "approval")
        self.assertEqual(pending["id"], returned["id"])
        self.assertEqual(pending["code"], returned["code"])
        self.assertEqual(pending["review"]["totalCents"], 145000)
        self.assertEqual(pending["lines"][0]["receipt"], line["receipt"])
        saved = wb.latest_review(self.db, QUOTE)
        self.assertEqual(json.loads(saved["previous_snapshot"])["lines"][0]["unitPriceCents"], 10000)
        self.assertEqual(json.loads(saved["submitted_snapshot"])["lines"][0]["unitPriceCents"], 12500)
        with self.assertRaises(wb.Problem) as locked, self.db:
            wb.save_line(self.db, QUOTE, line["key"], {**change, "revision": edited["lines"][0]["revision"]})
        self.assertEqual(locked.exception.status, 409)
        with self.assertRaises(wb.Problem), self.db:
            wb.append_product(self.db, QUOTE, {"key": str(uuid.uuid4()), "name": "多余行", "quantity": "1", "unit": "件"})

    def test_draft_drawings_require_explicit_product_assignment(self):
        header, parts = fixture()
        qid = str(uuid.uuid4())
        header["id"] = qid
        with self.db:
            selected = wb.save_draft_drawing(self.db, qid, {"name": "外壳.pdf"}, {"file": self.pdf})["uploaded"]
            pending = wb.save_draft_drawing(self.db, qid, {"name": "底板.pdf"}, {"file": self.pdf})["uploaded"]
            header["drawingAssignments"] = [{"drawingId": selected, "lineKey": KEYS[1]}]
            doc = wb.register(self.db, header, parts)

        self.assertEqual([file["id"] for file in doc["draftDrawings"]], [pending])
        self.assertEqual(
            [line["key"] for line in doc["lines"] if selected in {file["id"] for file in line["files"]}],
            [KEYS[1]],
        )
        with self.db:
            doc = wb.add_originals(
                self.db, qid, KEYS[2], {"revision": 0, "files": [], "draftDrawingIds": [pending]}, {}
            )
        self.assertEqual(doc["draftDrawings"], [])
        self.assertIn(pending, {file["id"] for file in doc["lines"][2]["files"]})
        self.assertNotIn(pending, {file["id"] for file in doc["lines"][0]["files"]})

    def test_append_product_keeps_existing_lines_and_is_idempotent(self):
        product = {"key": str(uuid.uuid4()), "name": "新增安装板", "quantity": "2", "unit": "件"}
        with self.db:
            updated = wb.append_product(self.db, QUOTE, product)
            repeated = wb.append_product(self.db, QUOTE, product)
        self.assertEqual(updated["lines"][:-1], self.doc["lines"])
        self.assertEqual(updated["lines"][-1]["number"], len(self.doc["lines"]) + 1)
        self.assertEqual(updated["lines"][-1]["key"], product["key"])
        self.assertEqual(updated, repeated)

    def test_replacing_staged_drawing_keeps_history_and_explicit_assignment(self):
        qid = str(uuid.uuid4())
        header, original_parts = fixture()
        header["id"] = qid
        with self.db:
            old = wb.save_draft_drawing(self.db, qid, {"name": "客户旧图.pdf"}, {"file": self.pdf})["uploaded"]
            other = wb.save_draft_drawing(self.db, qid, {"name": "备份.pdf"}, {"file": self.pdf})["uploaded"]
            wb.register(self.db, header, original_parts)
            updated = wb.save_draft_drawing(
                self.db, qid, {"name": "客户新图.pdf", "revisionLabel": "B1"}, {"file": self.pdf}, replace_id=old
            )
        new = updated["uploaded"]
        self.assertEqual([item["id"] for item in updated["files"]], [other, new])
        self.assertEqual([(item["id"], item["supersededBy"]) for item in updated["previousDrawings"]], [(old, new)])
        for reject in (
            lambda: wb.save_draft_drawing(self.db, qid, {"name": "重复.pdf"}, {"file": self.pdf}, replace_id=old),
            lambda: wb.add_originals(self.db, qid, KEYS[2], {"revision": 0, "files": [], "draftDrawingIds": [old]}, {}),
        ):
            with self.assertRaises(wb.Problem) as conflict, self.db:
                reject()
            self.assertEqual(conflict.exception.status, 409)
        with self.db:
            doc = wb.add_originals(self.db, qid, KEYS[2], {"revision": 0, "files": [], "draftDrawingIds": [new]}, {})
        self.assertEqual([drawing["id"] for drawing in doc["draftDrawings"]], [other])
        self.assertEqual(doc["previousDraftDrawings"][0]["id"], old)
        self.assertEqual(doc["lines"][2]["files"][-1]["revisionLabel"], "B1")
        self.assertEqual(self.db.execute("SELECT content FROM draft_drawings WHERE id=?", (old,)).fetchone()[0], self.pdf)

    def test_partial_and_retry(self):
        self.put(
            0, kind="cabinet", model="AE-202", width="1000", depth="300", height="801", finish="喷粉"
        )
        self.put(1, "missing", reason="待客户补充孔距")
        doc = self.send((0, 1))
        self.assertEqual([l["status"] for l in doc["lines"]], ["submitted", "missing", "draft"])
        self.assertEqual(self.send((0, 1))["lines"][0]["receipt"], doc["lines"][0]["receipt"])
        snapshot = wb.json.loads(self.db.execute("SELECT snapshot FROM costing").fetchone()[0])
        self.assertTrue(any(part["name"] == "MS821 大锁" for part in snapshot["standardParts"]))
        self.assertEqual(snapshot["line"]["files"][0]["revisionLabel"], "B2")
        self.assertEqual(
            self.db.execute(
                "SELECT content FROM files WHERE id=?", (snapshot["line"]["files"][0]["id"],)
            ).fetchone()[0],
            self.pdf,
        )
        with self.assertRaises(wb.Problem):
            self.put(0, "draft", revision=1)

    def test_cabinet_can_be_confirmed_without_model_and_keeps_color(self):
        doc = self.put(0, kind="cabinet", model="", width="1000", depth="300", height="801",
                       finish="橘纹", color="客户专色 G-11", frontDoor="SINGLE", rearDoor="PANEL")
        fields = doc["lines"][0]["fields"]
        self.assertEqual((fields["model"], fields["finish"], fields["color"]), ("", "橘纹", "客户专色 G-11"))
        self.assertEqual(self.send((0, 1))["lines"][0]["status"], "submitted")
        snapshot = wb.json.loads(self.db.execute("SELECT snapshot FROM costing").fetchone()[0])
        self.assertEqual(snapshot["standardParts"], [])
        self.assertEqual((snapshot["line"]["fields"]["frontDoor"], snapshot["line"]["fields"]["rearDoor"]), ("SINGLE", "PANEL"))
        self.assertEqual(wb.standard_parts(dict(fields, model="AE-202")), [])
        self.assertEqual(wb.standard_parts(dict(fields, model="AE-101", rearDoor="DOUBLE")), [])

    def test_atomicity_and_stale_edit(self):
        self.put(0)
        with self.assertRaises(wb.Problem):
            self.send((0, 1), (1, 0))
        self.assertEqual(self.db.execute("SELECT count(*) FROM costing").fetchone()[0], 0)
        with self.assertRaises(wb.Problem):
            self.put(0, revision=0)
        self.put(0, "draft", revision=1)
        with self.assertRaises(wb.Problem):
            self.send((0, 1))

    def test_rules_by_product_and_evidence(self):
        for invalid in [
            dict(kind="cabinet", model="AE-202"),
            dict(kind="sheet", thickness="0"),
            dict(kind="other", model="", requirements=""),
            dict(
                evidence={
                    "width": {
                        "file": self.doc["lines"][1]["files"][0]["id"],
                        "page": 1,
                        "x": 0.2,
                        "y": 0.5,
                    }
                }
            ),
        ]:
            with self.assertRaises(wb.Problem):
                self.put(0, **invalid)
        self.put(2, kind="other", model="支架")
        with self.assertRaises(wb.Problem):
            self.put(1, "missing", reason="")

    def test_original_supplement(self):
        fid = self.doc["lines"][0]["files"][0]["id"]
        self.put(0, evidence={"width": {"file": fid, "page": 2, "x": 0.3, "y": 0.4}})
        payload = {"revision": 1, "revisionLabel": "C3", "files": [{"part": "x", "name": "补图.pdf"}]}
        with self.db:
            doc = wb.add_originals(self.db, QUOTE, KEYS[0], payload, {"x": self.pdf})
        self.assertEqual(doc["lines"][0]["status"], "draft")
        self.assertEqual([f["revisionLabel"] for f in doc["lines"][0]["files"]], ["B2", "C3"])
        self.assertFalse(doc["lines"][0]["fields"]["evidence"])
        with self.assertRaises(wb.Problem), self.db:
            wb.add_originals(self.db, QUOTE, KEYS[0], payload, {"x": self.pdf})

    def test_replace_original_preserves_the_previous_file_and_unrelated_evidence(self):
        old_id = self.doc["lines"][0]["files"][0]["id"]
        other_line_files = self.doc["lines"][1]["files"]
        extra = {"revision": 0, "revisionLabel": "B2", "files": [{"part": "extra", "name": "另一张原图.pdf"}]}
        with self.db:
            doc = wb.add_originals(self.db, QUOTE, KEYS[0], extra, {"extra": self.pdf})
        other_id = doc["lines"][0]["files"][-1]["id"]
        point = {"page": 1, "x": 0.3, "y": 0.4}
        self.put(0, revision=1, evidence={"width": {**point, "file": old_id}, "depth": {**point, "file": other_id}})

        request = {"revision": 2, "revisionLabel": "C1", "files": [{"part": "file", "name": "新版.pdf"}]}
        with self.db:
            doc = wb.add_originals(self.db, QUOTE, KEYS[0], request, {"file": self.pdf}, replace_id=old_id)
        current, unrelated = doc["lines"][:2]
        new_id = current["files"][-1]["id"]
        self.assertEqual([file["id"] for file in current["files"]], [other_id, new_id])
        self.assertEqual(current["previousDrawings"][0]["id"], old_id)
        self.assertEqual(current["previousDrawings"][0]["supersededBy"], new_id)
        self.assertEqual(current["fields"]["evidence"], {"depth": {**point, "file": other_id}})
        self.assertEqual(unrelated["files"], other_line_files)
        self.assertEqual(self.db.execute("SELECT content FROM files WHERE id=?", (old_id,)).fetchone()[0], self.pdf)
        self.assertEqual((current["status"], current["revisionLabel"]), ("draft", "C1"))

        with self.assertRaises(wb.Problem) as stale, self.db:
            wb.add_originals(self.db, QUOTE, KEYS[0], request, {"file": self.pdf}, replace_id=old_id)
        self.assertEqual(stale.exception.status, 409)
        with self.assertRaises(wb.Problem) as replaced, self.db:
            wb.add_originals(self.db, QUOTE, KEYS[0], {**request, "revision": 3}, {"file": self.pdf}, replace_id=old_id)
        self.assertEqual(replaced.exception.status, 409)

    def test_cabinet_thresholds(self):
        def parts(model, height):
            return {
                p["code"]: p["perUnit"]
                for p in wb.standard_parts({"kind": "cabinet", "model": model, "height": height})
            }

        self.assertIn("30102000002", parts("AE-202", 800))
        self.assertNotIn("30104000002", parts("AE-202", 800))
        self.assertIn("30199000155", parts("AE-202", 801))
        self.assertIn("30199000156", parts("AE-202", 801))
        self.assertEqual(parts("AE-202", 801)["30209000001"], 6)
        self.assertEqual(parts("AE-101", 801)["30209000001"], 3)
        self.assertNotIn("30315000020", parts("AE-101", 1000))
        self.assertEqual(parts("AE-101", 1001)["30315000020"], 2)
        self.assertFalse(parts("其他", 900))

    def test_master_ids_and_workspace(self):
        header, files = fixture()
        with self.db:
            same = wb.register(self.db, header, files)
        self.assertEqual(same["lines"][0]["files"][0]["id"], self.doc["lines"][0]["files"][0]["id"])
        header["id"] = str(uuid.uuid4())
        header["project"] = {"id": "P-2", "name": "客户项目"}
        header["originInquiryId"] = "XJ-00001"
        header["lines"][0]["originLineKey"] = KEYS[1]
        with self.db:
            second = wb.register(self.db, header, files)
        self.assertNotEqual(second["code"], self.doc["code"])
        self.assertEqual(second["project"]["id"], "P-2")
        self.assertEqual(second["lines"][0]["originLineKey"], KEYS[1])
        for change in [{"kind": "inquiry"}, {"companyId": "other"}, {"ownerId": "other"}]:
            with self.assertRaises(wb.Problem), self.db:
                wb.register(self.db, {**header, **change}, {})
        with self.assertRaises(wb.Problem), self.db:
            wb.save_line(self.db, QUOTE, str(uuid.uuid4()), {})

    def test_two_concurrent_deliveries(self):
        self.put(0)

        def deliver(_):
            db = wb.connect(self.path)
            try:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    return wb.submit(db, QUOTE, {"lines": [{"key": KEYS[0], "revision": 1}]})["lines"][
                        0
                    ]["receipt"]
            finally:
                db.close()

        with ThreadPoolExecutor(2) as pool:
            ids = list(pool.map(deliver, range(2)))
        self.assertEqual(ids[0], ids[1])
        self.assertEqual(self.db.execute("SELECT count(*) FROM costing").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
