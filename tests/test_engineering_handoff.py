import hashlib
import json
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from threading import Barrier

from engineering_handoff_fixture import CONCLUSION, DETAIL, KEYS, ORIGINAL, QUOTE, REQUIREMENT, RETURN_NOTE, SUPPLEMENT_NOTE, drawing, quotation, wb
from workspace_common import Problem

engineering = wb.engineering


class EngineeringHandoffTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "handoff.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        with self.db:
            quotation(self.db)
        self.line_id = KEYS[0]

    def doc(self):
        return wb.documents(self.db, QUOTE)

    def test_historical_part_labels_preserve_names_notes_and_files(self):
        labels = ["附件 · A4 资料盒", "辅料 · 密封条", "外购件 · 铰链", "图纸附件 · A4.pdf"]
        history = json.dumps([dict(label=label, before="1", after="2") for label in labels])
        row = dict(id="example", state="applied", author="zhou", reason="见附件", decision_by="",
                   decision_note="", created="", decided="", candidate_revision=2, differences=history)
        change = engineering.change_summary(row)
        self.assertEqual([entry["label"] for entry in change["differences"]],
                         ["自制件 · A4 资料盒", "采购件 · 密封条", "采购件 · 铰链", "图纸附件 · A4.pdf"])
        self.assertEqual(change["reason"], "见附件")
        self.assertEqual(row["differences"], history)

    def line(self):
        return self.doc()["lines"][0]

    def send(self, file=None):
        doc = self.doc()
        line = doc["lines"][0]
        with self.db:
            engineering.send(self.db, wb.COMPANY, doc, line, {
                "revision": line["revision"], "fileId": file or line["files"][-1]["id"],
                "note": REQUIREMENT, "due": "2026-12-09",
            }, wb.standard_parts(line["fields"]))
        return self.row()["id"]

    def row(self):
        return engineering.latest(self.db, QUOTE, self.line_id)

    def act(self, action, member="zhou", **data):
        row = self.row()
        with self.db:
            engineering.act(self.db, row, action, member, {"version": row["version"], **data})

    def supplement(self, name, content):
        row = self.row()
        with self.db:
            engineering.supplement(self.db, row, {"version": row["version"], "note": SUPPLEMENT_NOTE}, [(name, content)])

    def costing(self):
        line = self.line()
        with self.db:
            return wb.submit(self.db, QUOTE, {"lines": [{"key": self.line_id, "revision": line["revision"]}]})

    def test_own_engineering_review_poll_tracks_exact_open_change(self):
        tid = self.send()
        self.act("claim")
        task = self.row()
        def poll():
            return wb.own_engineering_review_states(self.db, None)

        self.assertEqual(poll(), [])
        for attempt in ("first", "retry"):
            with self.db:
                self.db.execute(
                    """INSERT INTO engineering_configuration_changes
                       (id,task_id,company,base_version,base_input_revision,author,reason,differences,proposal,state,created)
                       VALUES(?,?,?,?,?,'zhou','调整顶板','[]','{}','pending','now')""",
                    (attempt, tid, wb.COMPANY, task["version"], task["input_revision"]))
            line = self.line()
            self.assertEqual(poll(), [dict(id=QUOTE, line=self.line_id, task=tid, inputRevision=line["revision"],
                                           change=line["engineering"]["change"]["id"], state="pending")])
            self.assertEqual(wb.own_engineering_review_states(self.db, "other"), [])
            with closing(wb.connect(self.path, owner="another", team_read=True)) as other:
                self.assertEqual(wb.own_engineering_review_states(other, None), [])
            with self.db:
                self.db.execute("UPDATE engineering_configuration_changes SET state='rejected' WHERE id=?", (attempt,))
            self.assertEqual(poll(), [])

    def test_b1_handoff_to_costing_retains_scope_and_history(self):
        task_id = self.send()
        self.assertEqual(self.send(), task_id)
        with self.assertRaisesRegex(Problem, "技术核对结论"):
            self.costing()
        self.act("claim")
        with self.assertRaisesRegex(Problem, "当前技术经办人"):
            self.act("complete", "xu", note=CONCLUSION)
        with self.assertRaisesRegex(Problem, "具体缺项"):
            self.act("return", reason="details", note=" ")
        self.act("return", reason="details", note=RETURN_NOTE)
        with self.assertRaisesRegex(Problem, "已归档原图"):
            self.supplement("与旧图同内容的孔位图.pdf", drawing("A0"))
        self.assertEqual(self.row()["state"], "supplement")
        self.supplement(DETAIL, drawing("B1", mounting_supplement=True))
        self.assertTrue(self.line()["engineering"]["resubmitted"])
        self.assertEqual(self.line()["revisionLabel"], "B1")
        self.act("claim")
        self.act("complete", note=CONCLUSION)
        with self.db:
            self.assertTrue(wb.route_reviewed_line_to_costing(self.db, self.row()))
            self.assertFalse(wb.route_reviewed_line_to_costing(self.db, self.row()))
        delivered = wb.documents(self.db, QUOTE)
        self.assertEqual(delivered["lines"][0]["status"], "submitted")
        self.assertIsNotNone(delivered["lines"][0]["receipt"])
        self.assertEqual(delivered["lines"][1]["status"], "draft")
        self.assertIsNone(delivered["lines"][1]["receipt"])
        receipt = json.loads(self.db.execute("SELECT snapshot FROM costing").fetchone()[0])
        self.assertEqual(receipt["technicalReview"], {
            "id": task_id, "drawingRevision": "B1", "assignee": "周临", "conclusion": CONCLUSION,
        })
        self.assertEqual([file["name"] for file in receipt["line"]["files"]], [ORIGINAL, DETAIL])
        self.assertEqual(engineering.view(self.db, self.row())["original"]["sha256"],
                         hashlib.sha256(drawing("B1")).hexdigest())
        self.assertEqual([entry[0] for entry in self.db.execute("SELECT action FROM engineering_events ORDER BY version")],
                         ["销售交接", "技术接单", "技术退回", "销售补件重提", "技术接单", "完成核对"])

    def test_same_name_wrong_original_cannot_replace_b1(self):
        original_id = self.line()["files"][-1]["id"]
        self.send()
        self.act("return", reason="original", note="主原图需要重交。")
        with self.assertRaisesRegex(Problem, "图版内容不一致"):
            self.supplement(ORIGINAL, drawing("A0"))
        self.assertEqual(self.line()["engineering"]["state"], "supplement")
        self.supplement(ORIGINAL, drawing("B1"))
        restored = self.line()["engineering"]["originalFileId"]
        self.assertNotEqual(restored, original_id)
        file, bytes_ = engineering.download(self.db, self.row(), restored)
        self.assertEqual((file["name"], bytes_), (ORIGINAL, drawing("B1")))
        self.act("claim")

    def test_new_original_starts_a_new_review_and_keeps_b1(self):
        old_id = self.send()
        self.act("claim")
        self.act("return", reason="revision", note="客户已换图，请发新版主图。")
        with self.assertRaisesRegex(Problem, "新版主原图"):
            self.supplement(DETAIL, drawing("B1", mounting_supplement=True))
        line = self.line()
        manifest = {"revision": line["revision"], "revisionLabel": "B2",
                    "files": [{"name": "AE-202-B2.pdf", "part": "pdf"}]}
        with self.assertRaisesRegex(Problem, "内容相同"):
            with self.db:
                wb.add_originals(self.db, QUOTE, self.line_id, manifest, {"pdf": drawing("B1")})
        with self.db:
            doc = wb.add_originals(self.db, QUOTE, self.line_id, manifest, {"pdf": drawing("B2")})
            fresh = doc["lines"][0]
            wb.save_line(self.db, QUOTE, self.line_id, {
                "revision": fresh["revision"], "fields": fresh["fields"], "status": "confirmed",
            })
        with self.assertRaisesRegex(Problem, "技术核对结论"):
            self.costing()
        new_id = self.send()
        self.assertNotEqual(new_id, old_id)
        self.assertEqual(self.line()["engineering"]["drawingRevision"], "B2")
        self.assertEqual(self.line()["engineeringHistory"][0]["drawingRevision"], "B1")
        with self.assertRaisesRegex(Problem, "已变化"):
            self.act("claim", version=3)

    def test_two_engineers_cannot_claim_the_same_version(self):
        task_id = self.send()
        simultaneous = Barrier(2)

        def take(member):
            db = wb.connect(self.path)
            try:
                simultaneous.wait(timeout=5)
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    row = engineering.find(db, wb.COMPANY, task_id)
                    engineering.act(db, row, "claim", member, {"version": 1})
                return member
            except Problem as error:
                return error.status
            finally:
                db.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = pool.map(take, ("zhou", "xu"))
        self.assertIn(409, (first, second))
        winner = second if first == 409 else first
        self.assertIn(winner, ("zhou", "xu"))
        self.assertEqual(self.row()["assignee"], winner)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM engineering_events WHERE action='技术接单'").fetchone()[0], 1)

    def test_return_point_is_bound_to_the_claimed_line_and_drawing(self):
        self.send()
        original = {"file": self.line()["engineering"]["originalFileId"], "page": 2, "x": 0.46, "y": 0.58}
        with self.assertRaisesRegex(Problem, "接单后"):
            self.act("return", note=RETURN_NOTE, reason="details", point=original)
        self.act("return", note=RETURN_NOTE, reason="details")
        self.supplement(DETAIL, drawing("B1", mounting_supplement=True))
        self.act("claim")
        supplement = next(file for file in self.line()["files"] if file["name"] == DETAIL)
        other_line_file = self.doc()["lines"][1]["files"][0]["id"]
        point = {"file": supplement["id"], "page": 1, "x": 0.46, "y": 0.58}
        with self.assertRaisesRegex(Problem, "本人正在处理"):
            self.act("return", "xu", note=RETURN_NOTE, reason="details", point=point)
        with self.assertRaisesRegex(Problem, "当前明细"):
            self.act("return", note=RETURN_NOTE, reason="details", point={**point, "file": other_line_file})
        with self.assertRaisesRegex(Problem, "定位无效"):
            self.act("return", note=RETURN_NOTE, reason="details", point={**point, "x": 1.2})
        self.assertEqual(self.row()["state"], "working")
        self.act("return", note=RETURN_NOTE, reason="details", point={**point, "irrelevant": "ignored"})
        self.assertEqual(engineering.view(self.db, self.row())["returnPoint"], point)
        self.assertEqual(self.line()["engineering"]["returnPoint"], point)
        self.assertEqual(self.line()["engineering"]["state"], "supplement")
        self.assertIsNone(self.doc()["lines"][1].get("engineering"))

    def test_existing_database_keeps_working_records_without_a_point(self):
        self.send()
        self.act("claim")
        with self.db:
            self.db.execute("ALTER TABLE engineering_tasks DROP COLUMN return_point")
        wb.init(self.path)
        self.assertEqual(self.line()["engineering"]["state"], "working")
        self.assertIsNone(self.line()["engineering"]["returnPoint"])

    def test_scope_of_drawings_and_unchanged_sibling(self):
        line = self.line()
        with self.assertRaisesRegex(Problem, "主原图"):
            self.send(line["files"][0]["id"])
        task_id = self.send()
        self.assertEqual(engineering.queue(self.db, "other-company", "zhou")["tasks"], [])
        with self.assertRaisesRegex(Problem, "未找到"):
            engineering.find(self.db, wb.COMPANY, task_id, owner="another-salesperson")
        with self.assertRaisesRegex(Problem, "未授权"):
            engineering.download(self.db, self.row(), self.doc()["lines"][1]["files"][0]["id"])
        with self.assertRaisesRegex(Problem, "未授权"):
            engineering.download(self.db, self.row(), line["files"][0]["id"])
        self.assertIsNone(self.doc()["lines"][1].get("engineering"))
        self.assertNotIn("price", engineering.view(self.db, self.row()))

    def test_specs_cannot_change_while_assigned_and_edit_invalidates_result(self):
        self.send()
        self.act("claim")
        line = self.line()
        edit = {"revision": line["revision"], "status": "confirmed", "fields": {**line["fields"], "width": "1100"}}
        with self.assertRaisesRegex(Problem, "正在办理"):
            with self.db:
                wb.save_line(self.db, QUOTE, self.line_id, edit)
        self.act("complete", note=CONCLUSION)
        with self.db:
            wb.save_line(self.db, QUOTE, self.line_id, edit)
        self.assertEqual(self.line()["engineering"]["state"], "superseded")
        with self.assertRaisesRegex(Problem, "技术核对结论"):
            self.costing()
