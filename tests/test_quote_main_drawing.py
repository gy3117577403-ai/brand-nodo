"""The drawing reviewed by engineering must follow the quote through approval and ordering."""

import json
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, drawing, fixture, wb


class QuoteMainDrawingTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "quote.sqlite3"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        header, files = fixture()
        header["lines"] = header["lines"][:1]
        wb.register(self.db, header, {"p": files["p"]})
        doc = wb.add_originals(self.db, QUOTE, KEYS[0], {
            "revision": 0, "revisionLabel": "R2",
            "files": [{"name": "layout.pdf", "part": "layout"}, {"name": "main.pdf", "part": "main"}],
        }, {"layout": drawing("R2-layout"), "main": drawing("R2")})
        line = doc["lines"][0]
        self.old, self.layout, self.main = line["files"]
        self.doc = wb.save_line(self.db, QUOTE, KEYS[0], {
            "status": "confirmed", "revision": line["revision"],
            "fields": dict(line["fields"], kind="cabinet", model="AE_DOUBLE", frontDoor="DOUBLE", series="AE",
                           width="1000", height="801", depth="300", finish="喷粉"),
        })

    def task(self):
        return wb.engineering.latest(self.db, QUOTE, KEYS[0])

    def act(self, action, **data):
        task = self.task()
        wb.engineering.act(self.db, task, action, "zhou", dict(version=task["version"], **data))

    def submit(self, supplement=None):
        line = self.doc["lines"][0]
        wb.engineering.send(self.db, wb.COMPANY, self.doc, line, {
            "revision": line["revision"], "fileId": self.main["id"], "note": "核对主图",
        }, wb.standard_parts(line["fields"]))
        if supplement:
            self.act("return", reason=supplement, note="请补交图纸")
            task = self.task()
            content = drawing("R2", mounting_supplement=supplement == "details")
            wb.engineering.supplement(self.db, task, dict(version=task["version"], note="已补交"), [("detail.pdf", content)])
        self.act("claim")
        self.act("complete", note="已核对")
        self.assertTrue(wb.route_reviewed_line_to_costing(self.db, self.task()))
        with patch.object(wb.quick_quote, "FACE_PRICES") as prices:
            prices.read_text.return_value = json.dumps({"rows": [
                dict(series="AE", material="SECC", serial=1, width=1000, height=801, depth=300, unitPrice=1000.0)
            ]})
            wb.submit_sales_review(self.db, QUOTE, {
                "outputRevision": 0, "lines": [dict(key=KEYS[0], revision=line["revision"], factor=1)],
            })
        return json.loads(wb.latest_review(self.db, QUOTE)["submitted_snapshot"])

    def approve(self, round_number=1):
        wb.decide_supervisor_review(self.db, QUOTE, [wb.OWNER], dict(round=round_number, decision="approve"))
        row = self.db.execute("SELECT id,snapshot FROM quote_versions WHERE quote_id=?", (QUOTE,)).fetchone()
        return row["id"], json.loads(row["snapshot"])

    def test_approved_quote_is_frozen_when_material_price_and_density_change(self):
        data = dict(kind="sheet", price="4.20", basis="业务价", note="报价基准",
                    details=dict(category="冷轧板", code="SECC", density=7.85))
        sheet = wb.price_library.create_price(self.db, wb.COMPANY, data)
        self.submit()
        version, approved = self.approve()
        def snapshots():
            return [tuple(r) for r in self.db.execute(
                "SELECT v.snapshot,l.revision,l.fields FROM quote_versions v JOIN lines l "
                "ON l.quote_id=v.quote_id WHERE v.id=?", (version,))]
        before = snapshots()
        self.assertEqual(json.loads(before[0][0]), approved)
        wb.price_library.update_price(self.db, wb.COMPANY, sheet["id"],
            dict(data, revision=sheet["revision"], price="8", details=dict(data["details"], density=7.9)))
        with self.assertRaises(wb.Problem) as blocked:
            wb.preview_material_cost(self.db, QUOTE, KEYS[0], dict(revision=before[0][1]), cad_root=None)
        self.assertEqual(blocked.exception.status, 409)
        self.assertEqual(snapshots(), before)

    def test_confirmed_main_survives_costing_review_approval_and_order(self):
        snapshot = self.submit("details")
        receipt = self.db.execute("SELECT snapshot FROM costing WHERE quote_id=?", (QUOTE,)).fetchone()
        self.assertEqual(json.loads(receipt[0])["line"]["files"][0]["id"], self.main["id"])
        self.assertEqual(snapshot["lines"][0]["originalFileId"], self.main["id"])
        # Approval must keep the submitted choice even if the mutable task changes.
        self.db.execute("UPDATE engineering_tasks SET state='superseded' WHERE id=?", (self.task()["id"],))
        version, approved = self.approve()
        line = approved["lines"][0]
        self.assertEqual((line["fileId"], line["drawing"], line["revision"]), (self.main["id"], "main.pdf", "R2"))
        self.assertEqual(approved["selection"][0]["files"], snapshot["lines"][0]["files"])
        self.assertEqual(len(approved["selection"][0]["files"]), 4)
        self.assertEqual(line["amountCents"], 200000)

        self.assert_order_revision(version, "R2")

    def assert_order_revision(self, version, expected):
        flow = wb.quote_flow
        scope = self.db, wb.COMPANY, wb.OWNER, version
        flow.register_dispatch(*scope, dict(occurredAt=flow.current_time(), channel="other", recipient="测试"))
        flow.add_followup(*scope, dict(id=str(uuid.uuid4()), outcome="won", note="测试确认"))
        order = flow.convert_to_sales_order(*scope, dict(confirmedOn=flow.current_time(), due="2030-01-01",
                                                        quantities={KEYS[0]: 1}))
        saved = self.db.execute("SELECT snapshot FROM quote_sales_orders WHERE id=?", (order["id"],)).fetchone()
        self.assertEqual(json.loads(saved[0])["lines"][0]["drawingVersion"], expected)

    def return_quote(self):
        self.submit()
        wb.decide_supervisor_review(self.db, QUOTE, [wb.OWNER], dict(round=1, decision="return", reason="请复核"))
        return wb.documents(self.db, QUOTE)["lines"][0]

    def handoff_r3(self):
        prior = self.return_quote()
        doc = wb.add_originals(self.db, QUOTE, KEYS[0], {
            "revision": prior["revision"], "revisionLabel": "R3",
            "files": [{"name": "layout-R3.pdf", "part": "layout"}, {"name": "main-R3.pdf", "part": "main"}],
        }, {"layout": drawing("R3-layout"), "main": drawing("R3")})
        changed = doc["lines"][0]
        doc = wb.save_line(self.db, QUOTE, KEYS[0], {
            "status": "confirmed", "revision": changed["revision"], "fields": changed["fields"],
            "unitPriceCents": prior["unitPriceCents"],
        })
        line = doc["lines"][0]
        main = next(f for f in line["files"] if f["name"] == "main-R3.pdf")
        wb.engineering.send(self.db, wb.COMPANY, doc, line, {
            "revision": line["revision"], "fileId": main["id"], "note": "核对新版主图",
        }, wb.standard_parts(line["fields"]))
        return prior["receipt"], main

    def resubmit(self):
        doc = wb.documents(self.db, QUOTE)
        source = wb.revision_sheet_source(doc, 2)
        generated = wb.generate_revision_quote_sheet(self.db, QUOTE, source)
        wb.resubmit_quote_review(self.db, QUOTE, {
            "round": 2, "lines": source["lines"], "generationId": generated["generationId"],
        })

    def test_returned_price_only_edit_keeps_reviewed_second_drawing(self):
        line = self.return_quote()
        wb.save_line(self.db, QUOTE, KEYS[0], {
            "status": "confirmed", "revision": line["revision"], "fields": line["fields"],
            "unitPriceCents": 98760,
        })
        self.resubmit()
        approved = self.approve(2)[1]["lines"][0]
        self.assertEqual((approved["fileId"], approved["revision"], approved["unitPriceCents"]),
                         (self.main["id"], "R2", 98760))

    def test_pre_upgrade_return_keeps_the_verified_primary_after_price_edit(self):
        snapshot = self.submit("details")
        del snapshot["lines"][0]["originalFileId"]
        self.db.execute("UPDATE quote_review_rounds SET submitted_snapshot=? WHERE quote_id=?",
                        (json.dumps(snapshot), QUOTE))
        wb.decide_supervisor_review(self.db, QUOTE, [wb.OWNER], dict(round=1, decision="return", reason="请改价"))
        line = wb.documents(self.db, QUOTE)["lines"][0]
        wb.save_line(self.db, QUOTE, KEYS[0], {
            "status": "confirmed", "revision": line["revision"], "fields": line["fields"],
            "unitPriceCents": 97500,
        })
        self.resubmit()
        frozen = json.loads(wb.latest_review(self.db, QUOTE)["submitted_snapshot"])["lines"][0]
        self.assertEqual(frozen["originalFileId"], self.main["id"])
        self.assertEqual(self.approve(2)[1]["lines"][0]["fileId"], self.main["id"])

    def test_price_edit_after_a_new_technical_receipt_uses_that_revision_only(self):
        _, main = self.handoff_r3()
        self.act("claim")
        self.act("complete", note="已核 R3")
        self.assertTrue(wb.route_reviewed_line_to_costing(self.db, self.task()))
        line = wb.documents(self.db, QUOTE)["lines"][0]
        wb.save_line(self.db, QUOTE, KEYS[0], {
            "status": "confirmed", "revision": line["revision"], "fields": line["fields"],
            "unitPriceCents": 88800,
        })
        self.db.execute("SAVEPOINT changed")
        try:
            self.db.execute("UPDATE lines SET fields=json_set(fields, '$.quantity', '8') WHERE quote_id=?", (QUOTE,))
            with self.assertRaises(wb.Problem):
                self.resubmit()
        finally:
            self.db.execute("ROLLBACK TO changed")
            self.db.execute("RELEASE changed")
        self.resubmit()
        version, approved = self.approve(2)
        row = approved["lines"][0]
        self.assertEqual((row["fileId"], row["revision"], row["unitPriceCents"]), (main["id"], "R3", 88800))
        self.assert_order_revision(version, "R3")

    def discount_ae(self):
        revision = wb.documents(self.db, QUOTE)["draftQuoteOutput"]["revision"]
        with patch.object(wb.quick_quote, "FACE_PRICES") as prices:
            prices.read_text.return_value = json.dumps({"rows": [
                dict(series="AE", material="SECC", serial=1, width=1000, height=801, depth=300, unitPrice=1000.0)
            ]})
            wb.save_quote_pricing(self.db, QUOTE, {
                "revision": revision, "seriesDiscountFactors": {"AE": 0.9},
            })

    def test_returned_series_discount_preserves_reviewed_primary(self):
        self.return_quote()
        self.discount_ae()
        self.resubmit()
        approved = self.approve(2)[1]["lines"][0]
        self.assertEqual((approved["fileId"], approved["revision"], approved["unitPriceCents"]),
                         (self.main["id"], "R2", 90000))

    def test_reviewed_quantity_cannot_be_replaced_in_a_price_request(self):
        self.return_quote()
        doc = wb.documents(self.db, QUOTE)
        line = doc["lines"][0]
        row = dict(key=KEYS[0], revision=line["revision"], factor=1,
                   configuration=dict(line["fields"], quantity="9"))
        with self.assertRaises(wb.Problem) as caught:
            list(wb.prepared_sales_lines(self.db, doc, [row]))
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0]["fields"], line["fields"])

    def test_series_discount_while_r3_pending_keeps_handoff_and_costing_current(self):
        old_id, main = self.handoff_r3()
        self.assertEqual(self.task()["state"], "pending")
        self.discount_ae()
        self.act("claim")
        self.act("complete", note="已核对新版主图")
        self.assertTrue(wb.route_reviewed_line_to_costing(self.db, self.task()))
        line = wb.documents(self.db, QUOTE)["lines"][0]
        self.assertTrue(line["receipt"])
        self.assertNotEqual(line["receipt"], old_id)
        record = self.db.execute("SELECT snapshot FROM costing WHERE id=?", (line["receipt"],)).fetchone()
        self.assertEqual(json.loads(record[0])["line"]["files"][0]["id"], main["id"])
        self.resubmit()
        approved = self.approve(2)[1]["lines"][0]
        self.assertEqual((approved["fileId"], approved["revision"], approved["unitPriceCents"]),
                         (main["id"], "R3", 90000))

    def test_late_handoff_and_drawing_upload_cannot_change_a_locked_quote(self):
        line = self.return_quote()
        edited = wb.save_line(self.db, QUOTE, KEYS[0], {
            "status": "confirmed", "revision": line["revision"], "fields": line["fields"],
            "unitPriceCents": 98000,
        })
        # Another window keeps the same line revision while the quote advances.
        revision = edited["lines"][0]["revision"]
        self.resubmit()
        for phase in ("approval", "approved"):
            if phase == "approved":
                approved = self.approve(2)[1]["lines"][0]
                self.assertEqual(approved["fileId"], self.main["id"])
            self.db.commit()
            with self.subTest(phase=phase):
                doc = wb.documents(self.db, QUOTE)
                current = doc["lines"][0]
                self.assertEqual(current["revision"], revision)
                try:
                    with self.assertRaises(wb.Problem):
                        wb.engineering.send(self.db, wb.COMPANY, doc, current, {
                            "revision": revision, "fileId": self.layout["id"], "note": "旧窗口发送另一张图",
                        }, wb.standard_parts(current["fields"]))
                finally:
                    self.db.rollback()
        with self.assertRaises(wb.Problem):
            wb.add_originals(self.db, QUOTE, KEYS[0], {
                "revision": revision, "revisionLabel": "R3", "files": [{"name": "late.pdf", "part": "p"}],
            }, {"p": drawing("R3")})
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0]["revisionLabel"], "R2")

    def test_returned_new_drawing_cannot_be_resubmitted_during_technical_review(self):
        self.handoff_r3()
        for state in ("pending", "working"):
            if state == "working":
                self.act("claim")
            self.db.commit()
            with self.subTest(state=state):
                try:
                    self.assertEqual(self.task()["state"], state)
                    with self.assertRaises(wb.Problem):
                        self.resubmit()
                    self.assertIsNone(wb.latest_review(self.db, QUOTE)["submitted_at"])
                    self.assertIsNone(wb.documents(self.db, QUOTE)["lines"][0]["receipt"])
                finally:
                    self.db.rollback()

    def test_new_review_keeps_both_costing_receipts_and_uses_r3_for_the_order(self):
        old_id, main = self.handoff_r3()
        self.act("claim")
        self.act("complete", note="新版已核对")
        self.assertTrue(wb.route_reviewed_line_to_costing(self.db, self.task()))
        doc = wb.documents(self.db, QUOTE)
        self.assertEqual(len(doc["lines"]), 1)
        new_id = doc["lines"][0]["receipt"]
        self.assertNotEqual(old_id, new_id)
        receipts = {row["id"]: json.loads(row["snapshot"]) for row in self.db.execute(
            "SELECT id,snapshot FROM costing_receipts WHERE quote_id=? AND line_id=?", (QUOTE, KEYS[0]))}
        self.assertEqual(set(receipts), {old_id, new_id})
        self.assertEqual(receipts[old_id]["line"]["files"][0]["id"], self.main["id"])
        self.assertEqual(receipts[new_id]["line"]["files"][0]["id"], main["id"])
        current = self.db.execute("SELECT id,snapshot FROM costing WHERE quote_id=? AND line_id=?", (QUOTE, KEYS[0])).fetchone()
        self.assertEqual((current["id"], json.loads(current["snapshot"])), (new_id, receipts[new_id]))
        self.resubmit()
        version, approved = self.approve(2)
        row = approved["lines"][0]
        self.assertEqual((row["fileId"], row["drawing"], row["revision"]), (main["id"], "main-R3.pdf", "R3"))
        self.assert_order_revision(version, "R3")

    def test_verified_restoration_keeps_the_technical_primary_id(self):
        snapshot = self.submit("original")
        restored = snapshot["lines"][0]["files"][-1]
        self.assertNotEqual(restored["id"], self.main["id"])
        self.assertEqual(restored["sha256"], self.main["sha256"])
        self.assertEqual(self.approve()[1]["lines"][0]["fileId"], restored["id"])

    def test_old_review_uses_frozen_costing_choice(self):
        snapshot = self.submit("details")
        del snapshot["lines"][0]["originalFileId"]
        self.db.execute("UPDATE quote_review_rounds SET submitted_snapshot=? WHERE quote_id=?",
                        (json.dumps(snapshot), QUOTE))
        self.assertEqual(self.approve()[1]["lines"][0]["fileId"], self.main["id"])

    def test_old_return_needs_a_real_edit(self):
        snapshot = self.submit()
        del snapshot["lines"][0]["originalFileId"]
        self.db.execute("UPDATE quote_review_rounds SET submitted_snapshot=? WHERE quote_id=?",
                        (json.dumps(snapshot), QUOTE))
        wb.decide_supervisor_review(self.db, QUOTE, [wb.OWNER], dict(round=1, decision="return", reason="请检查"))
        self.assertFalse(wb.documents(self.db, QUOTE)["review"]["changed"])
        self.db.execute("UPDATE lines SET fields=json_set(fields, '$.quoteRemark', '已修改') WHERE quote_id=?", (QUOTE,))
        self.assertTrue(wb.documents(self.db, QUOTE)["review"]["changed"])

    def test_unreviewed_stale_and_missing_references_never_select_another_revision(self):
        line = self.doc["lines"][0]
        review = dict(state="done", inputRevision=line["revision"], drawingRevision="r2", originalFileId=self.main["id"])
        for change in (dict(state="superseded"), dict(inputRevision=0), dict(drawingRevision="B2"),
                       dict(originalFileId=self.old["id"]), dict(originalFileId=str(uuid.uuid4()))):
            with self.subTest(change=change):
                line["engineering"] = dict(review, **change)
                self.assertEqual(wb.review_snapshot(self.doc)["lines"][0]["originalFileId"], self.layout["id"])
        line["engineering"] = review
        self.assertEqual(wb.review_snapshot(self.doc)["lines"][0]["originalFileId"], self.main["id"])
        supplement = dict(self.layout, engineeringSupplement="other")
        for files in ([], [self.old], [supplement], [dict(self.main, supersededBy="new")]):
            line["files"] = files
            self.assertIsNone(wb.review_snapshot(self.doc)["lines"][0]["originalFileId"])

    def test_legacy_without_receipt_uses_only_the_current_revision(self):
        line = self.doc["lines"][0]
        line["unitPriceCents"] = 12000
        snapshot = wb.review_snapshot(self.doc)
        del snapshot["lines"][0]["originalFileId"]
        wb.save_official_quote(self.db, wb.record(self.db, QUOTE), snapshot, 1, wb.now())
        stored = self.db.execute("SELECT snapshot FROM quote_versions WHERE quote_id=?", (QUOTE,)).fetchone()
        self.assertEqual(json.loads(stored[0])["lines"][0]["fileId"], self.layout["id"])

    def test_approval_without_a_current_original_keeps_attachments_but_no_primary(self):
        snapshot = self.submit("details")
        line = snapshot["lines"][0]
        line["files"] = [self.old, line["files"][-1]]
        line["originalFileId"] = line["files"][-1]["id"]
        wb.save_official_quote(self.db, wb.record(self.db, QUOTE), snapshot, 1, wb.now())
        stored = self.db.execute("SELECT snapshot FROM quote_versions WHERE quote_id=?", (QUOTE,)).fetchone()
        approved = json.loads(stored[0])
        main = approved["lines"][0]
        self.assertEqual((main["fileId"], main["drawing"], main["revision"]), (None, "", ""))
        self.assertEqual(approved["selection"][0]["files"], line["files"])

    def test_supervisor_scope_and_file_ownership_still_apply(self):
        snapshot = self.submit()
        with self.assertRaises(wb.Problem) as denied:
            wb.decide_supervisor_review(self.db, QUOTE, ["other"], dict(round=1, decision="approve"))
        self.assertEqual(denied.exception.status, 404)
        row = snapshot["lines"][0]
        header, files = fixture()
        header.update(id=str(uuid.uuid4()), code="S10249", lines=header["lines"][:1])
        header["lines"][0].update(key=str(uuid.uuid4()), revisionLabel="R2")
        other = wb.register(self.db, header, {"p": files["p"]})
        foreign = other["lines"][0]["files"][0]
        row["files"].append(foreign)
        row["originalFileId"] = foreign["id"]
        with self.assertRaisesRegex(wb.Problem, "图纸与原报价明细不匹配"):
            wb.save_official_quote(self.db, wb.record(self.db, QUOTE), snapshot, 1, wb.now())
        self.assertFalse(self.db.execute("SELECT 1 FROM quote_versions WHERE quote_id=?", (QUOTE,)).fetchone())
