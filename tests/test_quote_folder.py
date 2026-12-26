"""Folder imports are atomic per drawing, scoped to the editable quote and idempotent."""
import sqlite3
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import test_quote_numbering as fixture
from customer_stage2_fixture import wb


class QuoteFolderTests(unittest.TestCase):
    connect = fixture.QuoteNumberTests.connect
    create = fixture.QuoteNumberTests.create
    request = fixture.QuoteNumberTests.request
    desk = fixture.QuoteNumberTests.desk

    def setUp(self):
        fixture.QuoteNumberTests.setUp(self)
        self.qid = self.create(self.request())["selection"]["id"]

    def upload(self, path="1.pdf", content=b"%PDF-1.7", *, db=None, **options):
        db = db or self.db
        with db:
            db.execute("BEGIN IMMEDIATE")
            header = dict(name=path.split("/")[-1], relativePath=path, **options)
            return wb.import_quote_drawing(db, self.qid, header, {"file": content})

    def lines(self):
        return wb.documents(self.db, self.qid)["lines"]

    def test_ten_products_named_by_file_with_immutable_originals(self):
        names = [f"产品{i}. A.PDF" for i in range(10)]
        results = [self.upload(name, b"%PDF-" + bytes([i])) for i, name in enumerate(names)]
        self.assertEqual(len(self.lines()), 10)
        for i, (row, result) in enumerate(zip(self.lines(), results)):
            self.assertEqual((row["key"], row["name"], row["quantity"], row["unit"], row["status"], row["revision"]),
                             (result["key"], f"产品{i}.A", "1", "件", "draft", 0))
            self.assertEqual(len(row["files"]), 1)
            self.assertEqual((row["files"][0]["name"], row["files"][0]["id"]), (names[i], result["fileId"]))
            self.assertEqual(self.upload(names[i], b"%PDF-" + bytes([i]))["status"], "duplicate")
        self.assertEqual(len(self.lines()), 10)
        self.assertEqual(wb.documents(self.db, self.qid)["code"], "S00001")

    def test_concurrent_retries_never_duplicate_products(self):
        def retry(_):
            with closing(self.connect()) as db:
                return self.upload(db=db)
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(retry, range(8)))
        self.assertEqual(sum(r["status"] == "added" for r in results), 1)
        self.assertEqual(len({(r["key"], r["fileId"]) for r in results}), 1)
        self.assertEqual(len(self.lines()), 1)

    def test_replace_needs_consent_and_current_revision_and_keeps_history(self):
        path = "甲/产品（副本）.pdf"
        first = self.upload(path)
        other = self.upload("乙/产品（副本）.pdf")
        self.assertEqual(self.lines()[0]["name"], "产品（副本）")
        data = b"%PDF-2.0"
        self.assertEqual(self.upload(path, data)["status"], "conflict")
        with self.assertRaises(wb.Problem):
            self.upload(path, data, replaceId=other["fileId"], revision=0)
        with self.db:
            wb.change_product(self.db, self.qid, dict(action="rename", key=first["key"], name="自定义",
                              lines=[dict(key=row["key"], revision=row["revision"]) for row in self.lines()]))
        with self.assertRaises(wb.Problem):
            self.upload(path, data, replaceId=first["fileId"], revision=0)
        updated = self.upload(path, data, replaceId=first["fileId"], revision=1)
        self.assertEqual(updated["status"], "replaced")
        self.assertEqual(self.upload(path, data)["status"], "duplicate")
        a, b = self.lines()
        self.assertEqual((a["name"], a["key"], a["status"]), ("自定义", first["key"], "draft"))
        self.assertEqual(a["previousDrawings"][0]["id"], first["fileId"])
        self.assertEqual(a["files"][0]["id"], updated["fileId"])
        self.assertEqual(b["files"][0]["id"], other["fileId"])

    def test_invalid_or_rolled_back_uploads_do_not_leave_empty_products(self):
        for path, data in [("a.pdf", b"bad"), ("x.exe", b"%PDF-x"), (".pdf", b"%PDF-x"),
                           ("../a.pdf", b"%PDF-x"), ("/a.pdf", b"%PDF-x"), ("a.pdf", b"")]:
            with self.assertRaises(wb.Problem):
                self.upload(path, data)
        with self.db:
            self.db.execute("CREATE TEMP TRIGGER fail BEFORE INSERT ON files BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.upload()
        self.assertFalse(self.lines())
        self.assertFalse(self.db.execute("SELECT 1 FROM files").fetchone())
        self.assertFalse(wb.documents(self.db, self.qid)["subject"])

    def test_owner_and_review_locks(self):
        with closing(self.connect("crm-other")) as other, self.assertRaises(wb.Problem):
            self.upload(db=other)
        self.upload()
        with self.db:
            self.db.execute("UPDATE lines SET status='submitted' WHERE quote_id=?", (self.qid,))
        with self.assertRaises(wb.Problem):
            self.upload("b.pdf")
        with self.db:
            self.db.execute("INSERT INTO quote_review_rounds VALUES(?,1,'1','','','now','{}','now',NULL)", (self.qid,))
        with self.assertRaises(wb.Problem):
            self.upload("b.pdf")
        self.assertEqual(self.db.execute("SELECT count(*) FROM lines WHERE quote_id=?", (self.qid,)).fetchone()[0], 1)

    def test_registered_empty_draft_can_still_accept_staged_image(self):
        with self.db:
            result = wb.save_draft_drawing(self.db, self.qid, {"name": "test.png"}, {"file": b"\x89PNG\r\n\x1a\n"})
        self.assertEqual(len(result["files"]), 1)
        self.assertFalse(self.lines())
        self.upload()
        with self.assertRaises(wb.Problem), self.db:
            wb.save_draft_drawing(self.db, self.qid, {"name": "test.png"}, {"file": b"\x89PNG\r\n\x1a\n"})

    def test_deleted_draft_is_not_recreated(self):
        with self.db:
            wb.delete_draft(self.db, self.qid, wb.draft_deletion(self.db, self.qid))
        with self.assertRaises(wb.Problem):
            self.upload()
