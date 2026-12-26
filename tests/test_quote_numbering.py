"""Standalone databases with synthetic quotes. No office account or production data is used."""
import secrets
import sqlite3
import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

from customer_stage2_fixture import seed, wb


def key():
    return str(uuid.uuid4())


class QuoteNumberTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "quotes.sqlite3"
        wb.init(self.path)
        with closing(wb.connect(self.path)) as db, db:
            first, self.actors = seed(db, secrets.token_urlsafe(24))
            self.customer = first["id"]
        self.db = self.connect()
        self.addCleanup(self.db.close)

    def connect(self, handle="crm-lead"):
        return wb.connect(self.path, principal=self.actors[handle])

    def desk(self, db):
        return wb.customer_desk.Desk(db, wb.COMPANY, db.principal, db.owner, db.principal.role, self.path)

    def request(self, **data):
        return {"requestId": key(), "customerId": self.customer, "revision": 1,
                "draft": {"inquiryType": "常规"}, **data}

    def create(self, data, actor="crm-lead"):
        with closing(self.connect(actor)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            return wb.save_customer_quote(self.desk(db), data)

    def test_committed_empty_header_product_reload_immutable_and_trash(self):
        data = self.request(code="S99999", legacyKey=5,
                            draft={"code": "S99999", "source": "Excel 导入", "inquiryType": "常规"})
        qid = data["requestId"]
        result = self.create(data)
        self.assertEqual((result["selection"]["lines"], result["code"]), ([], "S00001"))
        receipt = wb.customer_quote_receipt(self.desk(self.db), qid)
        self.assertEqual((receipt["selection"]["id"], receipt["code"]), (qid, "S00001"))
        with closing(self.connect("crm-other")) as other:
            self.assertEqual(wb.customer_quote_receipt(self.desk(other), qid), {"customerId": None})
        self.assertEqual(self.create(data)["code"], "S00001")
        with self.db:
            doc = wb.append_product(self.db, qid, dict(key=key(), name="控制柜", unit="台", quantity="1"))
        self.assertEqual((doc["code"], doc["subject"]), ("S00001", "控制柜"))
        self.assertEqual(len(self.create(data)["selection"]["lines"]), 1)
        for sql in ("UPDATE quotes SET code='S00008'", "UPDATE quotes SET header=json_set(header,'$.code','S00008')"):
            with self.assertRaises(sqlite3.IntegrityError), self.db:
                self.db.execute(sql)
        with self.db:
            wb.delete_draft(self.db, qid, wb.draft_deletion(self.db, qid))
        with self.assertRaises(wb.Problem):
            self.create(data)
        self.assertIsNone(wb.quote_customers.draft_receipt(self.desk(self.db), qid)["customerId"])
        wb.init(self.path)
        self.assertEqual(self.create(self.request())["code"], "S00002")

    def test_concurrent_actors_and_retries_have_one_number_per_request(self):
        repeated = self.request()
        requests = [(repeated, "crm-lead")] * 4
        for i in range(8):
            requests.append((self.request(customerId=key(), create=True, revision=0,
                                          fields={"name": "合成客户" + str(i)}),
                             ("crm-lead", "crm-other")[i % 2]))
        with ThreadPoolExecutor(max_workers=6) as pool:
            receipts = list(pool.map(lambda pair: self.create(*pair), requests))
        self.assertEqual(len({r["code"] for r in receipts[:4]}), 1)
        self.assertEqual({r["code"] for r in receipts}, {f"S{n:05d}" for n in range(1, 10)})
        for table in ["quotes", "quote_customer_links"]:
            self.assertEqual(self.db.execute("SELECT count(*) FROM " + table).fetchone()[0], 9)
        self.assertTrue(all(r["party"]["customerCreatedForQuote"] for r in receipts[4:]))
        with self.assertRaises(wb.Problem):
            self.create(repeated, "crm-other")

    def test_failed_bid_rolls_back_customer_and_retry(self):
        item = self.request(customerId=key(), revision=0, fields={"name": "合成投标客户"}, create=True,
                            draft={"inquiryType": "投标"})
        with self.assertRaises(wb.Problem):
            self.create(item)
        self.assertFalse(self.db.execute("SELECT id FROM customers WHERE id=?", (item["customerId"],)).fetchone())
        self.assertFalse(self.db.execute("SELECT * FROM quote_customer_links").fetchone())
        self.assertFalse(self.db.execute("SELECT * FROM quotes").fetchone())
        item["draft"]["bid"] = {"deadline": "2027-06-11T10:00", "opening": "2027-06-11T11:00"}
        result = self.create(item)
        self.assertEqual(result["code"], "S00001")
        self.assertEqual(result["selection"]["inquiryType"], "投标")
        self.assertEqual(result["customer"]["ownerId"], self.db.owner)

    def test_only_verified_legacy_links_recover_and_never_replace_registered_quote(self):
        old = key()
        header = dict(id=old, code="S00048", companyId=wb.COMPANY, ownerId=self.db.owner,
                      customerId=self.customer, customer="历史报价", createdAt=wb.now())
        with self.db:
            self.db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)",
                            (old, wb.COMPANY, self.db.owner, header["code"], wb.encoded(header)))
        old_row = tuple(self.db.execute("SELECT * FROM quotes WHERE id=?", (old,)).fetchone())
        for prior, expected in (("S00048", "S00049"), ("S00046", "S00046"), ("S00046", "S00050")):
            data = self.request(recover=True, legacyKey=int(prior[1:]) - 43)
            with self.assertRaises(wb.Problem):
                self.create(data)
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                wb.quote_customers.sync(self.desk(self.db), dict(customerId=self.customer, revision=1,
                                                               requestId=data["requestId"], code=prior))
            with self.assertRaises(wb.Problem):
                self.create(data, "crm-other")
            with self.assertRaises(wb.Problem):
                self.create(dict(data, customerId=key()))
            for _ in range(2):
                recovered = self.create(data)
                self.assertEqual((recovered["code"], recovered["selection"]["id"]), (expected, data["requestId"]))
            self.assertEqual(tuple(self.db.execute("SELECT * FROM quotes WHERE id=?", (old,)).fetchone()), old_row)
        self.assertEqual(self.create(self.request())["code"], "S00051")
        with self.assertRaises(sqlite3.IntegrityError), self.db:
            self.db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)",
                            (key(), wb.COMPANY, self.db.owner, "S00048", wb.encoded(header)))

    def test_explicit_import_advances_sequence_and_regular_registration_ignores_client_number(self):
        self.create(self.request())
        header = dict(id=key(), companyId=wb.COMPANY, ownerId=self.db.owner, kind="quote",
                      customerId=self.customer, customer="合成客户", createdAt=wb.now(),
                      lines=[{"key": key(), "number": 1, "name": "柜体", "quantity": "1", "unit": "台"}])
        with self.db:
            imported = wb.register(self.db, dict(header, code="S10001"), {}, importing=True)
            regular = wb.register(self.db, dict(header, id=key(), code="S88888"), {})
        self.assertEqual((imported["code"], regular["code"]), ("S10001", "S10002"))
        self.assertEqual(self.create(self.request())["code"], "S10003")
