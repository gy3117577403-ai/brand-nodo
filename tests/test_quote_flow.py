import copy
import json
import tempfile
import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from quote_flow_fixture import manifest, quotation, wb

flow = wb.quote_flow


class QuoteFlowTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "quote.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        self.scope = (wb.COMPANY, wb.OWNER)
        with self.db:
            self.doc = quotation(self.db)
            self.approval = manifest(self.doc)
            flow.import_approved_versions(self.db, *self.scope, self.approval)
        self.v2, self.v1 = flow.versions(self.db, *self.scope)
        self.dispatch = {
            "occurredAt": (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat(),
            "channel": "email", "recipient": "客户项目联系人",
        }

    def assert_problem(self, status, fn, *args):
        with self.assertRaises(wb.Problem) as raised:
            fn(*args)
        self.assertEqual(raised.exception.status, status)

    def record_dispatch(self, version=None):
        with self.db:
            return flow.register_dispatch(self.db, *self.scope, (version or self.v1)["id"], self.dispatch)

    def note(self, **overrides):
        return {
            "id": str(uuid.uuid4()), "previousId": None, "lineId": self.doc["lines"][0]["key"],
            "outcome": "drawing_change", "note": "铭牌位置改到右门上沿", "nextAt": "2026-12-08T14:30:00+08:00",
            **overrides,
        }

    def test_contract_is_generated_from_the_confirmed_version(self):
        self.record_dispatch()
        self.assert_problem(409, flow.generate_contract, self.db, *self.scope, self.v1["id"], {})
        with self.db:
            flow.add_followup(self.db, *self.scope, self.v1["id"],
                              self.note(lineId=None, outcome="won", note="客户确认本版"))
            version = flow.generate_contract(self.db, *self.scope, self.v1["id"], {})
            repeated = flow.generate_contract(self.db, *self.scope, self.v1["id"], {})
        self.assertEqual((version["contractId"], version["versionOutcome"]),
                         (repeated["contractId"], "won"))
        self.assertIsNotNone(version["contractId"])
        contract, = wb.contracts.list_documents(self.db, *self.scope)
        self.assertEqual(contract["sourceQuote"]["versionId"], self.v1["id"])
        self.assertEqual(contract["amount"], self.v1["amountCents"] / 100)
        self.assert_problem(404, flow.generate_contract, self.db, wb.COMPANY, "other-sales", self.v1["id"], {})
        self.assert_problem(409, flow.generate_contract, self.db, *self.scope, self.v2["id"], {})

    def test_approval_snapshot_is_immutable_and_scoped(self):
        self.assertEqual(self.v1["amountCents"], 1_040_000)
        self.assertEqual(self.v2["amountCents"], 1_090_000)
        self.assertEqual(self.v1["firstLine"]["revision"], "A0")
        self.assertEqual(self.v2["firstLine"]["revision"], "B1")
        self.assertEqual(flow.versions(self.db, "other-company", wb.OWNER), [])
        self.assertEqual(flow.versions(self.db, wb.COMPANY, "other-sales"), [])
        self.assert_problem(404, flow.get_version, self.db, wb.COMPANY, "other-sales", self.v1["id"])
        with self.db:
            flow.import_approved_versions(self.db, *self.scope, self.approval)
        self.assertEqual(flow.versions(self.db, *self.scope), [self.v2, self.v1])
        changed = copy.deepcopy(self.approval)
        changed["versions"][0]["lines"][0]["unitPriceCents"] = 1
        self.assert_problem(409, flow.import_approved_versions, self.db, *self.scope, changed)

    def test_dispatch_requires_an_approved_version_and_real_metadata(self):
        self.assert_problem(404, flow.register_dispatch, self.db, *self.scope, self.doc["id"], self.dispatch)
        self.assert_problem(404, flow.register_dispatch, self.db, wb.COMPANY, "other-sales", self.v1["id"], self.dispatch)
        for invalid in (
            {"occurredAt": "2020-10-02T12:00:00+08:00"},
            {"occurredAt": "2099-10-02T12:00:00+08:00"},
            {"occurredAt": "2026-12-06T12:00:00"},
            {"channel": "unknown"},
            {"recipient": "  "},
        ):
            self.assert_problem(422, flow.register_dispatch, self.db, *self.scope, self.v1["id"], {**self.dispatch, **invalid})
        self.assertIsNone(flow.get_version(self.db, *self.scope, self.v1["id"])["dispatch"])

    def test_dispatch_concurrent_retries_have_one_receipt(self):
        def send():
            db = wb.connect(self.path)
            try:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    return flow.register_dispatch(db, *self.scope, self.v1["id"], self.dispatch)["dispatch"]
            finally:
                db.close()

        with ThreadPoolExecutor(max_workers=2) as executor:
            first, second = list(executor.map(lambda _: send(), range(2)))
        self.assertEqual(first, second)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM quote_dispatches").fetchone()[0], 1)
        self.assert_problem(409, flow.register_dispatch, self.db, *self.scope, self.v1["id"],
                            {**self.dispatch, "recipient": "另一个人"})
        self.assertIsNone(flow.get_version(self.db, *self.scope, self.v2["id"])["dispatch"])

    def test_customer_records_and_schedule_remain_with_their_version(self):
        data = self.note()
        self.assert_problem(409, flow.add_followup, self.db, *self.scope, self.v1["id"], data)
        self.record_dispatch()
        for invalid in ({"lineId": str(uuid.uuid4())}, {"note": " "}, {"nextAt": True}):
            self.assert_problem(422, flow.add_followup, self.db, *self.scope, self.v1["id"], {**data, **invalid})
        with self.db:
            first = flow.add_followup(self.db, *self.scope, self.v1["id"], data)
            again = flow.add_followup(self.db, *self.scope, self.v1["id"], data)
        self.assertEqual(first, again)
        self.assertEqual(first["nextFollowup"]["nextAt"], "2026-12-08T06:30:00.000+00:00")
        self.record_dispatch(self.v2)
        with self.db:
            second = flow.add_followup(self.db, *self.scope, self.v2["id"], self.note(
                outcome="received", note="客户已收到 B1", nextAt=None))
        self.assertEqual(second["nextFollowup"]["note"], "客户已收到 B1")
        self.assertEqual(flow.get_version(self.db, *self.scope, self.v1["id"]), first)

    def test_stale_schedule_edit_does_not_replace_newer_feedback(self):
        self.record_dispatch()
        first = self.note()
        with self.db:
            flow.add_followup(self.db, *self.scope, self.v1["id"], first)
        self.assert_problem(409, flow.add_followup, self.db, *self.scope, self.v1["id"], self.note())
        with self.db:
            newest = flow.add_followup(self.db, *self.scope, self.v1["id"], self.note(
                previousId=first["id"], nextAt=None, note="已完成本次联系"))
        self.assertIsNone(newest["nextFollowup"]["nextAt"])
        self.assertEqual(len(newest["followups"]), 2)

    def test_http_checks_role_and_same_origin(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        origin = f"http://127.0.0.1:{server.server_port}"
        server.db_path, server.origins, server.role = self.path, {origin}, "costing"
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(worker.join)
        self.addCleanup(server.shutdown)
        url = origin + flow.BASE + "/" + self.v1["id"]
        with self.assertRaises(HTTPError) as denied:
            urlopen(url)
        self.assertEqual(denied.exception.code, 403)
        server.role = "sales"
        body = json.dumps(self.dispatch).encode()
        with self.assertRaises(HTTPError) as wrong_origin:
            urlopen(Request(url + "/dispatch", body, {"X-NODO-Request": "quote-flow", "Origin": "http://127.0.0.1:2"}))
        self.assertEqual(wrong_origin.exception.code, 403)
        with urlopen(Request(url + "/dispatch", body, {"X-NODO-Request": "quote-flow", "Origin": origin})) as response:
            detail = json.load(response)
        with urlopen(url) as response:
            self.assertEqual(json.load(response), detail)
        self.assertEqual(detail["dispatch"]["recipient"], self.dispatch["recipient"])

    def test_sales_submission_requires_a_separate_approver(self):
        from selection_fixture import fixture

        header, files = fixture()
        header.update(id=str(uuid.uuid4()), code="S00052")
        header["lines"] = header["lines"][:1]
        with self.db:
            doc = wb.register(self.db, header, {"p": files["p"]})
        line = doc["lines"][0]
        configuration = {
            **line["fields"], "kind": "cabinet", "series": "JA", "model": "JA_SINGLE",
            "width": "600", "height": "800", "depth": "250", "material": "SECC",
            "thickness": "1.5", "finish": "平光", "frontDoor": "SINGLE", "rearDoor": "PANEL",
        }
        data = {
            "outputRevision": 0,
            "lines": [{"key": line["key"], "revision": line["revision"], "factor": .8, "configuration": configuration}],
        }
        face_prices = self.path.with_name("face-prices.json")
        face_prices.write_text(json.dumps({"rows": [{
            "series": "JA", "material": "SECC", "width": 600, "height": 800, "depth": 250,
            "unitPrice": 2500, "serial": 1,
        }]}), encoding="utf-8")
        with self.db, patch.object(wb.quick_quote, "FACE_PRICES", face_prices):
            submitted = wb.submit_sales_review(self.db, doc["id"], data)
        self.assertEqual(submitted["review"]["status"], "approval")
        self.assertEqual(submitted["review"]["totalCents"], 400_000)
        self.assertEqual(len(flow.versions(self.db, *self.scope)), 2)
        self.assert_problem(409, wb.save_line, self.db, doc["id"], line["key"], {
            "status": "draft", "revision": submitted["lines"][0]["revision"], "fields": configuration,
        })

        server = ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        origin = f"http://127.0.0.1:{server.server_port}"
        server.db_path, server.origins, server.role = self.path, {origin}, "sales"
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(server.server_close)
        self.addCleanup(worker.join)
        self.addCleanup(server.shutdown)
        review = origin + wb.WORKSPACE + "/reviews/" + doc["id"]
        headers = {"Content-Type": "application/json", "X-NODO-Request": "sales-workspace", "Origin": origin}

        def decision(round_, action):
            return Request(review, json.dumps({"round": round_, "decision": action, "reason": "复核折扣"}).encode(), headers)

        with self.assertRaises(HTTPError) as denied:
            urlopen(decision(1, "approve"), timeout=3)
        self.assertEqual(denied.exception.code, 403)
        denied.exception.close()

        server.role = "admin"
        with urlopen(decision(1, "return"), timeout=3) as response:
            self.assertEqual(json.load(response), {"status": "revision"})
        revised = wb.documents(self.db, doc["id"])
        self.assertEqual(revised["review"]["round"], 2)
        self.assertEqual(revised["review"]["reason"], "复核折扣")
        with self.db:
            revised = wb.save_line(self.db, doc["id"], line["key"], {
                "status": "confirmed", "revision": revised["lines"][0]["revision"], "fields": configuration,
                "unitPriceCents": 210_000,
            })
            revised = wb.resubmit_quote_review(self.db, doc["id"], {
                "round": 2, "lines": [{"key": line["key"], "revision": revised["lines"][0]["revision"]}],
            })
        self.assertEqual(revised["review"]["status"], "approval")
        with urlopen(decision(2, "approve"), timeout=3) as response:
            self.assertEqual(json.load(response), {"status": "approved"})
        approved = next(row for row in flow.versions(self.db, *self.scope) if row["quoteId"] == doc["id"])
        self.assertEqual(approved["version"], "V1")
        self.assertEqual(approved["amountCents"], 420_000)

    def test_list_metadata_uses_the_matching_version_and_real_submission(self):
        with self.db:
            customer_id = str(uuid.uuid4())
            wb.customers.save(self.db, *self.scope, {
                "id": customer_id, "name": "榕影机柜工坊", "alias": "设备一组", "status": "合作中",
            })
            self.db.execute(
                "UPDATE quotes SET header=json_set(header, '$.customerId', ?) WHERE id=?",
                (customer_id, self.doc["id"]),
            )
            original = wb.documents(self.db, self.doc["id"])
            self.assertEqual(original["customerAlias"], "设备一组")
            self.assertEqual(original["cabinetQuantity"], 2)
            submitted = self.v1["approvedAt"]
            snapshot = json.dumps(wb.review_snapshot(original), ensure_ascii=False)
            self.db.execute(
                """INSERT INTO quote_review_rounds(quote_id,round,version,reason,reviewer,returned_at,
                       previous_snapshot,submitted_at,submitted_snapshot) VALUES(?,?,?,?,?,?,?,?,?)""",
                (self.doc["id"], 1, "V1", "", "销售主管", submitted, snapshot, submitted, snapshot),
            )
            self.db.execute(
                "UPDATE lines SET fields=json_set(fields, '$.kind', 'sheet') WHERE quote_id=?",
                (self.doc["id"],),
            )

        first = flow.get_version(self.db, *self.scope, self.v1["id"])
        self.assertEqual(first["customerAlias"], "设备一组")
        self.assertEqual(first["cabinetQuantity"], 2)
        self.assertEqual(first["submittedAt"], submitted)
        second = flow.get_version(self.db, *self.scope, self.v2["id"])
        self.assertIsNone(second["cabinetQuantity"])
        self.assertIsNone(second["submittedAt"])


    def test_customer_pause_keeps_old_orders_but_prevents_new_conversion(self):
        customer = wb.customers.save(self.db, wb.COMPANY, wb.OWNER,
                                     {"id": str(uuid.uuid4()), "name": self.doc["customer"]})
        actor = wb.customers.get(self.db, wb.COMPANY, customer["id"])
        self.assertEqual(actor["ownerId"], wb.OWNER)
        with self.db:
            for version in (self.v1, self.v2):
                flow.add_followup(self.db, *self.scope, version["id"], self.note(
                    outcome="won", lineId=None, actualDispatch=self.dispatch,
                ))
            before = dict(id="SO-PRESERVE", confirmedOn=flow.current_time(),
                          quantities={self.v1["firstLine"]["lineId"]: 1})
            after = dict(id="SO-NEW", confirmedOn=flow.current_time(),
                         quantities={self.v2["firstLine"]["lineId"]: 1})
            flow.convert_to_sales_order(self.db, *self.scope, self.v1["id"], before)
            old = flow.sales_orders(self.db, *self.scope)
            self.db.execute("UPDATE customers SET data=json_set(data,'$.paused',1) WHERE id=?", (customer["id"],))
            self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, self.v2["id"], after)
            self.assertEqual(flow.convert_to_sales_order(self.db, *self.scope, self.v1["id"], before), {"id":before["id"]})
            self.assertEqual(flow.sales_orders(self.db, *self.scope), old)

    def test_contract_and_conversion_can_run_in_either_order(self):
        for version, contract_first in ((self.v1, True), (self.v2, False)):
            version_id = version["id"]
            reference = "SO-TEST-" + version["version"]
            line_id = version["firstLine"]["lineId"]
            confirmed = {"id": reference, "confirmedOn": flow.current_time(), "quantities": {line_id: 1}}
            self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, version_id, confirmed)

            with self.db:
                flow.add_followup(self.db, *self.scope, version_id, self.note(
                    outcome="won", lineId=None, actualDispatch=self.dispatch,
                ))
                self.assert_problem(422, flow.convert_to_sales_order, self.db, *self.scope, version_id,
                                    {**confirmed, "quantities": {line_id: 100}})
                self.assert_problem(404, flow.convert_to_sales_order, self.db, wb.COMPANY, "another-sales", version_id, confirmed)
                contract = flow.generate_contract(self.db, *self.scope, version_id, {}) if contract_first else None
                for _ in range(2):
                    self.assertEqual(flow.convert_to_sales_order(self.db, *self.scope, version_id, confirmed), {"id": reference})
                self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, version_id,
                                    {**confirmed, "id": reference + "-duplicate"})
                if contract is None:
                    contract = flow.generate_contract(self.db, *self.scope, version_id, {})

            order = next(item for item in flow.sales_orders(self.db, wb.COMPANY, wb.OWNER) if item["id"] == reference)
            self.assertEqual(order["contractNumber"], contract["contractId"])
            self.assertEqual(order["sourceQuote"]["versionId"], version_id)
            self.assertEqual(order["lines"][0]["quantity"], 1)
            self.assertEqual(order["amount"], version["firstLine"]["unitPriceCents"] / 100)

    def test_sales_orders_keep_the_approved_version_and_owner(self):
        self.assertIsNone(flow.sales_orders(self.db, *self.scope))
        order = {
            "id": "SO-0048", "versionId": self.v1["id"],
            "confirmedOn": datetime.now(timezone.utc).isoformat(), "stage": "technical",
            "lines": [{"name": "双门控制柜", "quantity": 2, "unit": "台"}],
        }
        payload = {"schemaVersion": 1, "orders": [order]}
        self.assert_problem(422, flow.import_sales_orders, self.db, wb.COMPANY, payload)
        self.record_dispatch()
        with self.db:
            flow.import_sales_orders(self.db, wb.COMPANY, payload)
        records = flow.sales_orders(self.db, *self.scope)
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["sourceQuote"]["versionId"], self.v1["id"])
        self.assertEqual(records[0]["lines"][0]["quantity"], 2)
        self.assertEqual(flow.sales_orders(self.db, wb.COMPANY, "other"), [])

    def test_sales_order_details_keep_previous_fields_and_approved_snapshot(self):
        self.record_dispatch()
        confirmed = datetime.now(timezone.utc).isoformat()
        base = {"id": "SO-DETAIL", "versionId": self.v1["id"], "confirmedOn": confirmed, "stage": "technical"}
        details = {
            "contract": {"amountCents": 123_400, "deliveryTerms": "随货交接", "signedOn": "2026-12-01"},
            "handoff": {"technicalOwner": "工程岗", "needsDrawing": False, "drawings": ["AE-202.pdf"]},
            "procurement": {"stockConfirmed": False},
            "activity": [{"label": "技术交接", "startedAt": confirmed}],
            "changeLog": [{"at": confirmed, "owner": "销售一", "action": "更新交期", "changes": [
                {"label": "承诺交期", "before": "2026-12-05", "after": "2026-12-08"}
            ]}],
            "comments": [{"at": confirmed, "owner": "销售一", "text": "待确认交付地点"}],
        }
        with self.db:
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [{**base, **details}]})
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [
                {**base, "handoff": {"drawingStatus": "资料齐全"}}
            ]})
        record, = flow.sales_orders(self.db, *self.scope)
        self.assertEqual(record["contract"]["amount"], 1234)
        self.assertEqual(record["contract"]["deliveryTerms"], "随货交接")
        self.assertEqual(record["handoff"], {"technicalOwner": "工程岗", "needsDrawing": False,
                                            "drawings": ["AE-202.pdf"], "drawingStatus": "资料齐全"})
        self.assertFalse(record["procurement"]["stockConfirmed"])
        self.assertEqual(record["activity"][0]["label"], "技术交接")
        self.assertEqual(record["changeLog"][0]["changes"][0]["after"], "2026-12-08")
        self.assertEqual(record["comments"][0]["text"], "待确认交付地点")
        self.assertEqual(record["sourceQuote"]["versionId"], self.v1["id"])
        retained = next(version for version in flow.versions(self.db, *self.scope) if version["id"] == self.v1["id"])
        self.assertEqual(retained["amountCents"], self.v1["amountCents"])
        self.assertEqual(flow.sales_orders(self.db, wb.COMPANY, "other"), [])
        self.assert_problem(422, flow.import_sales_orders, self.db, wb.COMPANY, {
            "schemaVersion": 1, "orders": [{**base, "contract": {"signedOn": "2026-11-31"}}]
        })
        rectification = {"orderId": base["id"], "requestId": str(uuid.uuid4()), "issue": "修订图纸",
                         "action": "核对门板安装基准", "source": "客户新要求",
                         "department": "技术", "visibleToTechnical": True}
        self.assert_problem(404, flow.issue_rectification, self.db, wb.COMPANY, "other-sales", (), rectification)
        with self.db:
            issued = flow.issue_rectification(self.db, *self.scope, (), rectification)
            repeated = flow.issue_rectification(self.db, *self.scope, (), rectification)
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [base]})
        self.assertEqual(issued, repeated)
        self.assertEqual(flow.sales_orders(self.db, *self.scope)[0]["issuedRectifications"], [issued])
