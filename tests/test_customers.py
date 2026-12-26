import json
import tempfile
import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

from selection_fixture import fixture, wb


def key():
    return str(uuid.uuid4())


class CustomerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "customer.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.payload = {"id":key(), "name":"岫棠部件组", "region":"苍岫",
                        "contacts":[{"id":key(),"name":"技术部","isDefault":True},
                                    {"id":key(),"name":"采购部","isDefault":False}]}
        self.customer = self.write(self.payload)

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def write(self, data, company="nodo", updating=False):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return wb.customers.save(self.db, company, "lin", data, updating=updating)

    def test_same_name_retry_and_company_scope(self):
        self.assertEqual(self.write(self.payload)["code"], "KH-00001")
        with self.assertRaises(wb.Problem) as conflict:
            self.write(dict(self.payload, id=key(), region="松浦"))
        self.assertEqual(conflict.exception.status, 409)
        other = self.write(dict(self.payload, id=key(), allowSameName=True))
        self.assertEqual(other["code"], "KH-00002")
        foreign = self.write(dict(self.payload, id=key()), company="other")
        self.assertEqual(foreign["code"], "KH-00001")
        with self.assertRaises(wb.Problem):
            wb.customers.get(self.db, "nodo", foreign["id"])
        self.assertEqual(len(wb.customers.directory(self.db, "nodo")), 2)

    def test_edit_revision_validate_contacts_and_addresses(self):
        saved = self.write(dict(self.customer, alias="岫棠"), updating=True)
        self.assertEqual(saved["revision"], 2)
        with self.assertRaises(wb.Problem):
            self.write(dict(self.customer, alias="旧版"), updating=True)
        rows = [dict(c, isDefault=True) for c in self.payload["contacts"]]
        with self.assertRaises(wb.Problem):
            self.write(dict(saved, contacts=rows), updating=True)
        a = {"kind":"delivery","address":"一号收货区","id":key(),"isDefault":True}
        with self.assertRaises(wb.Problem):
            self.write(dict(saved, addresses=[a,dict(a,id=key())]), updating=True)
        with self.assertRaises(wb.Problem):
            self.write(dict(saved, contacts=[dict(rows[0],name="")]), updating=True)

    def test_quotation_identity_snapshot_and_legacy(self):
        header, files = fixture()
        header.update(customer="忽略浏览器传来的名称", customerId=self.customer["id"], contactId=self.customer["contacts"][1]["id"])
        with self.assertRaises(wb.Problem):
            with self.db:
                wb.register(self.db, dict(header, contactId=key()), files.copy())
        with self.db:
            quote = wb.register(self.db, header, files)
        self.assertEqual(quote["customer"], self.customer["name"])
        self.assertEqual(quote["customerSnapshot"]["contact"]["name"], "采购部")
        self.write(dict(self.customer, name="岫棠部件二组"), updating=True)
        self.assertEqual(wb.documents(self.db, quote["id"])["customer"], self.customer["name"])
        self.assertTrue(wb.customers.get(self.db, "nodo", self.customer["id"])["contacts"][0]["isDefault"])
        header, files = fixture()
        header.update(id=key(), customer=self.customer["name"])
        with self.db:
            legacy = wb.register(self.db, header, files)
        self.assertNotIn("customerId", legacy)
        with self.assertRaises(wb.Problem):
            wb.register(self.db, dict(header, id=key(), customer="客户待补录"), {})

    def test_customer_followup_date_round_trip_and_legacy_records(self):
        self.assertNotIn("nextFollowupOn", self.customer)
        saved = self.write(dict(self.customer, nextFollowupOn="2028-02-29"), updating=True)
        for value in ("2026-02-29", "20280229", "2028-02-29T09:00"):
            with self.subTest(value=value), self.assertRaises(wb.Problem):
                self.write(dict(saved, nextFollowupOn=value), updating=True)
        saved_without_date = {k: v for k, v in saved.items() if k != "nextFollowupOn"}
        edited = self.write(dict(saved_without_date, alias="岫棠"), updating=True)
        self.assertEqual(edited["nextFollowupOn"], "2028-02-29")
        cleared = self.write(dict(edited, nextFollowupOn=""), updating=True)
        self.assertEqual(cleared["nextFollowupOn"], "")
        self.assertEqual(cleared["contacts"], self.customer["contacts"])

    def test_simultaneous_retry_and_conflicting_name(self):
        def write(data):
            db = wb.connect(self.path)
            try:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    return wb.customers.save(db, "nodo", "lin", data)["code"]
            finally:
                db.close()
        payload = {"id":key(),"name":"砚岫工装组"}
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(list(pool.map(write,[payload,payload])), ["KH-00002","KH-00002"])
        self.assertEqual(len(wb.customers.directory(self.db,"nodo")), 2)

    def test_costing_endpoint_denied(self):
        server = wb.ThreadingHTTPServer(("127.0.0.1",0), wb.Handler)
        server.role, server.db_path, server.origins = "costing", self.path, set()
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            with self.assertRaises(HTTPError) as denied:
                urlopen(f"http://127.0.0.1:{server.server_port}/api/customers")
            self.assertEqual(denied.exception.code,403)
            self.assertIn("无权",json.load(denied.exception)["error"])
        finally:
            server.shutdown()
            server.server_close()
            worker.join()
