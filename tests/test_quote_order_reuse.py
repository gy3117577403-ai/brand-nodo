"""Order-backed quotation intake using isolated offices, no production customers or prices."""
from contextlib import closing
import hashlib
import json
from pathlib import Path
import secrets
import tempfile
import unittest
import uuid

from customer_stage2_fixture import seed, wb


def key():
    return str(uuid.uuid4())


class OrderReuseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "history.sqlite3"
        wb.init(self.path)
        with closing(wb.connect(self.path)) as db, db:
            self.customer, self.actors = seed(db, secrets.token_urlsafe(24))
        self.db = db = self.connect("crm-lead")
        self.addCleanup(db.close)
        self.qid = key()
        self.lines = [key(), key()]
        with db:
            db.execute("BEGIN IMMEDIATE")
            wb.save_customer_quote(self.desk(db), self.request(requestId=self.qid))
            for index, lid in enumerate(self.lines):
                body = b"%PDF-1.5 cabinet " + str(index).encode()
                fid = key()
                meta = dict(name=f"AX-{index}.pdf", id=fid, size=len(body), revisionLabel="A",
                            sha256=hashlib.sha256(body).hexdigest())
                wb.append_product(db, self.qid, dict(key=lid, name=f"控制柜{index}", quantity="5", unit="台",
                                  revisionLabel="A"), drawing=(meta, body))
            doc = wb.documents(db, self.qid)
            for index, line in enumerate(doc["lines"]):
                line["fields"].update(kind="cabinet", series="AE", model="AE_DOUBLE", width="1000", height="1800",
                                      depth="600", material="SUS304", thickness="1.5", finish="平光", frontDoor="DOUBLE",
                                      drawingNo=f"T-100{index}", salesPriceSnapshot={"old": 1}, reviewUnitPriceCents=100,
                                      temporaryPrices={"old": 2}, temporaryPriceHistory=[{"key": "old"}],
                                      evidence={"width": dict(file=line["files"][0]["id"], page=1, x=0.3, y=0.4)})
                line["unitPriceCents"] = 403000
            wb.save_official_quote(db, wb.record(db, self.qid), wb.review_snapshot(doc), 1, wb.now())
            version = db.execute("SELECT id FROM quote_versions").fetchone()[0]
            wb.quote_flow.register_dispatch(db, wb.COMPANY, db.owner, version,
                                             dict(occurredAt=wb.now(), channel="email", recipient="测试收件人"))
            order = dict(id="PO-REUSE", versionId=version, confirmedOn=wb.now(), stage="closed", lines=[
                dict(name=f"控制柜{i}", quantity=i+2, unit="台", sourceQuoteLineId=lid, unitPriceCents=93201+i)
                for i, lid in enumerate(self.lines)])
            wb.quote_flow.import_sales_orders(db, wb.COMPANY, dict(schemaVersion=1, orders=[order]))
        self.order, = self.search()["orders"]

    def connect(self, account):
        return wb.connect(self.path, principal=self.actors[account])

    def desk(self, db):
        return wb.customer_desk.Desk(db, wb.COMPANY, db.principal, db.owner, db.principal.role, self.path)

    def request(self, **kwargs):
        return dict(dict(requestId=key(), customerId=self.customer["id"], revision=1, draft={"inquiryType": "常规"}),
                    **kwargs)

    def search(self, query="", db=None, **params):
        return wb.quote_order_reuse.search(self.desk(db or self.db), dict(q=[query], **params))

    def history(self, *keys, order=None):
        order = order or self.order
        return dict(orderId=order["id"], token=order["token"], lineKeys=list(keys))

    def create(self, payload, db=None):
        db = db or self.db
        with db:
            db.execute("BEGIN IMMEDIATE")
            return wb.save_customer_quote(self.desk(db), payload)["selection"]

    def originals(self):
        return [tuple(row) for query in ("SELECT * FROM quote_sales_orders", "SELECT * FROM quote_versions",
            "SELECT * FROM quotes WHERE id=?", "SELECT * FROM lines WHERE quote_id=?", "SELECT * FROM files WHERE quote_id=?")
            for row in self.db.execute(query, (self.qid,) if "?" in query else ())]

    def test_search_partial_fork_uses_order_quantity_price_and_separate_original(self):
        before = self.originals()
        for query in ("po-reuse", self.customer["name"], "控制柜1", "t-1001", "AX- 1.PDF"):
            self.assertEqual(self.search(query)["orders"], [self.order])
        self.assertFalse(self.search("不存在")["orders"])
        self.assertFalse(self.search(customerId=[key()])["orders"])
        self.assertFalse(self.search(customerName=["另一家客户"])["orders"])
        self.assertEqual(self.search(customerName=[self.customer["name"]])["orders"], [self.order])
        self.assertEqual(self.order["lines"][0]["specification"], "1000 × 1800 × 600 mm")
        payload = self.request(history=self.history("2"))
        doc = self.create(payload)
        self.assertEqual((doc["code"], doc["hasOfficialVersion"]), ("S00002", False))
        line, = doc["lines"]
        self.assertNotIn(line["key"], self.lines)
        self.assertEqual(line["sourceOrder"], dict(id="PO-REUSE", lineKey="2", unitPriceCents=93202))
        self.assertEqual((line["fields"]["quantity"], line["fields"]["cabinetMaterial"]), ("3", "stainless"))
        self.assertEqual((line["name"], line["status"], line["number"]), ("控制柜1", "draft", 1))
        self.assertTrue(set(wb.quote_temporary_prices.PRIVATE_FIELDS).isdisjoint(line["fields"]))
        self.assertFalse({"draftQuoteOutput", "review", "copiedVersionId", "orderReuseDigest"} & doc.keys())
        self.assertFalse({"receipt", "unitPriceCents", "engineering"} & {k for k, v in line.items() if v is not None})
        file, = line["files"]
        self.assertEqual(line["fields"]["evidence"]["width"]["file"], file["id"])
        self.assertEqual(self.db.execute("SELECT content FROM files WHERE id=? AND quote_id=? AND line_id=?",
                         (file["id"], doc["id"], line["key"])).fetchone()[0], b"%PDF-1.5 cabinet 1")
        with self.db:
            wb.save_line(self.db, doc["id"], line["key"], dict(fields=dict(line["fields"], height="1810"),
                                                            revision=0, status="draft"))
        again = self.create(payload)
        self.assertEqual(again["lines"][0]["fields"]["height"], "1810")
        self.assertEqual(again["lines"][0]["sourceOrder"], line["sourceOrder"])
        self.assertEqual(before, self.originals())

    def test_full_reuse_rejects_tampering_stale_order_and_duplicate_submit(self):
        for invalid in (self.history(), self.history("1", "1"), self.history("3"),
                        dict(self.history("1"), unitPriceCents=1), dict(self.history("1"), token="old")):
            with self.assertRaises(wb.Problem):
                self.create(self.request(history=invalid))
        payload = self.request(history=self.history("2", "1"))
        doc = self.create(payload)
        self.assertEqual([line["name"] for line in doc["lines"]], ["控制柜0", "控制柜1"])
        self.assertEqual([line["fields"]["quantity"] for line in doc["lines"]], ["2", "3"])
        self.assertEqual(self.create(payload)["code"], "S00002")
        with self.assertRaises(wb.Problem):
            self.create(dict(payload, history=self.history("1")))
        with self.db:
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.lines[0].quantity',1)")
        with self.assertRaises(wb.Problem):
            self.create(self.request(history=self.history("1")))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM quotes").fetchone()[0], 2)

    def test_authority_and_cancelled_or_inactive_records_rechecked_on_post(self):
        with closing(self.connect("crm-admin")) as admin:
            self.assertEqual(self.search(db=admin)["orders"], [self.order])
        with closing(self.connect("crm-agent")) as other:
            self.assertFalse(self.search(db=other)["orders"])
            with self.assertRaises(wb.Problem):
                self.create(self.request(history=self.history("1")), other)
        with self.assertRaises(wb.Problem):
            self.create(self.request(history=self.history("1"), customerId=key()))
        with self.db:
            self.db.execute("UPDATE customers SET data=json_set(data,'$.paused',1) WHERE id=?", (self.customer["id"],))
        self.assertFalse(self.search()["orders"])
        with self.assertRaises(wb.Problem):
            self.create(self.request(history=self.history("2")))
        with self.db:
            self.db.execute("UPDATE customers SET data=json_remove(data,'$.paused') WHERE id=?", (self.customer["id"],))
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.cancelled',1)")
        self.assertFalse(self.search()["orders"])
        with self.assertRaises(wb.Problem):
            self.create(self.request(history=self.history("2")))

    def test_lost_file_rolls_back_products_customer_link_and_sequence(self):
        with self.db:
            self.db.execute("DELETE FROM files WHERE line_id=?", (self.lines[1],))
        with self.assertRaises(wb.Problem):
            self.create(self.request(history=self.history("1", "2")))
        for table, count in (("quotes", 1), ("quote_customer_links", 1), ("lines", 2), ("files", 1)):
            self.assertEqual(self.db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], count)
        self.assertEqual(self.create(self.request(history=self.history("1")))["code"], "S00002")

    def test_net_order_quantity_precedes_quoted_amount_and_zero_stays_cancelled(self):
        with self.db:
            self.db.execute("""UPDATE quote_sales_orders SET snapshot=json_set(
                json_remove(snapshot,'$.lines[1].quantity'),
                '$.lines[0].quantity',0,'$.lines[0].originalQuantity',12,
                '$.lines[1].originalQuantity',9,'$.lines[1].cancelledQuantity',2)""")
        order, = self.search()["orders"]
        item, = order["lines"]
        self.assertEqual((item["key"], item["quantity"]), ("2", 7))
        line, = self.create(self.request(history=self.history("2", order=order)))["lines"]
        self.assertEqual(line["fields"]["quantity"], "7")

    def test_direct_unconfigured_order_has_no_invented_quote_configuration(self):
        with self.db:
            number, _ = wb.quote_flow.create_direct_order(self.db, wb.COMPANY, self.db.owner, self.db.principal.team,
                dict(requestId=key(), customerId=self.customer["id"], customer=self.customer["name"], type="外部",
                     lines=[dict(name="非标板", specification="长条", quantity=4, unit="片", unitPriceCents=626)]))
        order, = self.search(number)["orders"]
        self.assertFalse(order["lines"][0]["hasSelection"])
        line, = self.create(self.request(history=self.history("1", order=order)))["lines"]
        self.assertEqual((line["name"], line["fields"]["quantity"], line["fields"]["kind"]), ("非标板", "4", ""))
        self.assertEqual(line["fields"]["requirements"], "长条")
        self.assertFalse(line["files"])
        self.assertEqual(line["sourceOrder"]["unitPriceCents"], 626)

    def test_direct_selection_matches_split_freight_rows_without_crossing_products(self):
        qid, lid = key(), key()
        with self.db:
            wb.start_direct_selection(self.db, qid, dict(customerId=self.customer["id"], kind="order", orderType="外部"))
            self.db.execute("""INSERT INTO lines SELECT ?,?,1,seed,fields,'confirmed',1,'',?
                FROM lines WHERE id=?""", (qid, lid, wb.now(), self.lines[0]))
            self.db.execute("""UPDATE lines SET fields=json_set(fields,'$.kind','cabinet','$.series','AE',
                '$.model','AE_SINGLE','$.width','1000') WHERE id=?""", (lid,))
            number, _ = wb.quote_flow.create_direct_order(self.db, wb.COMPANY, self.db.owner, self.db.principal.team,
                dict(requestId=qid, customerId=self.customer["id"], customer=self.customer["name"], type="外部",
                     lines=[dict(name="控制柜0", quantity=qty, unit="台", unitPriceCents=price)
                            for qty, price in [(3, 50000), (2, 50001)]]), selection_id=qid)
            self.db.execute("UPDATE quotes SET header=json_set(header,'$.directFlow.documentId',?) WHERE id=?",
                            (number, qid))
        order, = self.search(number)["orders"]
        self.assertTrue(all(row["hasSelection"] for row in order["lines"]))
        line, = self.create(self.request(history=self.history("2", order=order)))["lines"]
        self.assertEqual((line["fields"]["quantity"], line["fields"]["width"]), ("2", "1000"))
        self.assertEqual(line["sourceOrder"]["unitPriceCents"], 50001)
