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

    def test_approved_quote_and_other_owners_cannot_be_deleted(self):
        self.assert_problem(409, wb.draft_deletion, self.db, self.doc["id"])
        with self.db:
            self.db.execute("UPDATE quotes SET owner=? WHERE id=?", ("another-sales", self.doc["id"]))
        self.assert_problem(403, wb.draft_deletion, self.db, self.doc["id"])

    def record_dispatch(self, version=None):
        with self.db:
            return flow.register_dispatch(self.db, *self.scope, (version or self.v1)["id"], self.dispatch)

    def note(self, **overrides):
        return {
            "id": str(uuid.uuid4()), "previousId": None, "lineId": self.doc["lines"][0]["key"],
            "outcome": "drawing_change", "note": "铭牌位置改到右门上沿", "nextAt": "2026-12-08T14:30:00+08:00",
            **overrides,
        }

    def test_whole_quote_customer_decision_survives_new_versions_and_followups(self):
        self.record_dispatch(self.v1)
        with self.db:
            self.assert_problem(422, flow.add_followup, self.db, *self.scope, self.v1["id"], self.note(outcome="won"))
            decision = flow.add_followup(self.db, *self.scope, self.v1["id"], self.note(outcome="won", lineId=None))
            updated = flow.add_followup(self.db, *self.scope, self.v1["id"], self.note(previousId=decision["nextFollowup"]["id"]))
        self.assertEqual(updated["nextFollowup"]["outcome"], "drawing_change")
        self.assertEqual(updated["customerOutcome"], "won")
        self.assertEqual(flow.get_version(self.db, *self.scope, self.v2["id"])["customerOutcome"], "won")
        self.record_dispatch(self.v2)
        with self.db:
            flow.add_followup(self.db, *self.scope, self.v2["id"], self.note(outcome="lost", lineId=None))
        self.assertTrue(all(version["customerOutcome"] == "lost" for version in flow.versions(self.db, *self.scope)))

    def test_imported_orders_require_dispatch_and_are_owner_scoped(self):
        self.assertIsNone(flow.sales_orders(self.db, wb.COMPANY, wb.OWNER))
        item = {"id": "SO-0048", "versionId": self.v2["id"], "confirmedOn": flow.current_time(), "amountCents": 525000,
                "contractNumber": "HT-0048", "lines": [
                    {"name": "订货柜体", "quantity": 1, "unit": "台", "unitPriceCents": 525000, "amountCents": 525000}
                ]}
        with self.db:
            self.assert_problem(422, flow.import_sales_orders, self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [item]})
        self.record_dispatch(self.v2)
        with self.db:
            for _ in range(2):
                flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [item]})
        order, = flow.sales_orders(self.db, wb.COMPANY, wb.OWNER)
        self.assertEqual(order["sourceQuote"]["quoteId"], self.doc["id"])
        self.assertEqual(order["sourceQuote"]["versionId"], self.v2["id"])
        self.assertEqual(order["contractNumber"], "HT-0048")
        self.assertEqual(order["lines"], [{"name": "订货柜体", "quantity": 1, "unit": "台", "unitPrice": 5250, "amount": 5250}])
        self.assertEqual(flow.sales_orders(self.db, wb.COMPANY, "another-sales"), [])
        self.assertEqual(flow.sales_orders(self.db, wb.COMPANY), [order])
        with self.db:
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [{**item, "cancelled": True}]})
        self.assertEqual(flow.sales_orders(self.db, wb.COMPANY), [])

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

    def test_demo_versions_cannot_source_formal_orders(self):
        self.record_dispatch()
        with self.db:
            self.db.execute("UPDATE quotes SET header=json_set(header,'$.source','本地演示') WHERE id=?",
                            (self.doc["id"],))
        self.assertTrue(flow.get_version(self.db, *self.scope, self.v1["id"])["isExample"])
        self.assert_problem(409, flow.generate_contract, self.db, *self.scope, self.v1["id"], {})
        self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, self.v1["id"], {})
        self.assert_problem(422, flow.import_sales_orders, self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [
            {"id": "DEMO-SO", "versionId": self.v1["id"], "confirmedOn": flow.current_time()},
        ]})

    def test_rectifications_and_technical_report_are_scoped_and_preserved(self):
        self.record_dispatch()
        order = {"id": "SO-0048", "versionId": self.v1["id"], "confirmedOn": flow.current_time(),
                 "handoff": {"technicalOwner": "zhou"}, "stage": "production",
                 "technicalProcessing": {"startedAt": "2026-12-10T10:00:00+08:00",
                                         "completedAt": "2026-12-10T11:30:00+08:00"}}
        payload = {"orderId": order["id"], "requestId": str(uuid.uuid4()), "issue": "调整铭牌",
                   "action": "按已确认的图纸调整铭牌位置。", "department": "技术",
                   "source": "客户新要求", "visibleToTechnical": True}
        with self.db:
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [order]})
            self.assert_problem(404, flow.issue_rectification, self.db, wb.COMPANY, "other-sales", False, payload)
            receipt = flow.issue_rectification(self.db, wb.COMPANY, wb.OWNER, False, payload)
            self.assertEqual(flow.issue_rectification(self.db, wb.COMPANY, wb.OWNER, False, payload), receipt)
            self.assert_problem(409, flow.issue_rectification, self.db, wb.COMPANY, wb.OWNER, False,
                                {**payload, "action": "另一项整改"})
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [{**order, "rectifications": []}]})
        technical, = flow.technical_orders(self.db, wb.COMPANY, ("zhou",))
        self.assertEqual(technical["technicalReport"], {"status": "技术已完成", "minutes": 90})
        self.assertEqual(technical["rectifications"], [receipt])
        self.assertEqual(flow.technical_orders(self.db, wb.COMPANY, ("other-tech",)), [])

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

    def test_approved_remarks_follow_product_lines_and_are_frozen(self):
        version = copy.deepcopy(self.approval["versions"][-1])
        version["number"] = 3
        cabinet, plate = version["lines"]
        cabinet["note"] = "含安装板和紧固件\n按图交付"
        version["lines"] = [plate, cabinet]
        approval = {"schemaVersion": 1, "versions": [version]}
        with self.db:
            flow.import_approved_versions(self.db, *self.scope, approval)
        v3 = flow.versions(self.db, *self.scope)[0]
        lines = flow.get_version(self.db, *self.scope, v3["id"])["lines"]
        self.assertNotIn("note", lines[0])
        self.assertEqual(lines[1]["lineId"], cabinet["lineId"])
        self.assertEqual(lines[1]["note"], "含安装板和紧固件\n按图交付")

        cabinet["note"] = "改为其他附件"
        self.assert_problem(409, flow.import_approved_versions, self.db, *self.scope, approval)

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

    def test_technical_order_endpoint_scopes_list_by_assignment(self):
        self.record_dispatch()
        item = {"versionId": self.v1["id"], "confirmedOn": flow.current_time(), "amountCents": 500,
                "lines": [{"name": "箱体", "quantity": 2, "unitPriceCents": 250}]}
        event_time = "2026-12-08T11:30:00+08:00"
        personal = {"id": "SO-1", **item,
                    "handoff": {"technicalOwner": "zhou", "needsDrawing": False, "drawingDue": "2026-12-15",
                                "assignedAt": event_time, "contractFiles": ["合同扫描件.pdf"]},
                    "contract": {"amountCents": 500, "payment": "款到发货"},
                    "buyer": {"bank": "测试银行"},
                    "activity": [{"label": "财务登记", "completedAt": event_time, "note": "内部财务备注"},
                                 {"label": "设计任务分配", "startedAt": event_time, "visibleToTechnical": True}],
                    "changeLog": [{"owner": "lin", "action": "修改", "at": event_time,
                                   "changes": [{"label": "技术负责人", "after": "zhou"}], "visibleToTechnical": True}],
                    "comments": [{"owner": "lin", "at": event_time, "text": "仅销售可见"}]}
        supervisor = {"id": "SO-2", **item, "handoff": {"technicalOwner": "engineering-supervisor"}}
        other_team = {"id": "SO-3", **item, "handoff": {"technicalOwner": "other-team"}}
        unassigned = {"id": "SO-4", **item}
        cancelled = {"id": "SO-5", **item, "handoff": {"technicalOwner": "zhou"}, "cancelled": True}

        def import_orders(*orders):
            with self.db:
                flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": list(orders)})

        with ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler) as server:
            origin = f"http://127.0.0.1:{server.server_port}"
            server.db_path, server.origins, server.role = self.path, {origin}, "sales"
            server.workspace_tokens = {role: role + "-test-token" for role in wb.TECHNICAL_OWNERS}
            url = origin + wb.WORKSPACE + "/technical-orders"
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()

            def request(role, target=url, method="GET"):
                req = Request(target, method=method, headers={
                    "Cookie": "nodo_sales_workspace=" + server.workspace_tokens.get(role, "missing")
                })
                with urlopen(req) as response:
                    return json.load(response)["orders"]

            try:
                self.assertIsNone(request("engineering"))
                import_orders(personal, supervisor, other_team, unassigned, cancelled)
                import_orders({"id": "SO-1", **item})
                mine, = request("engineering")
                self.assertEqual((mine["id"], mine["owner"]), ("SO-1", "zhou"))
                self.assertEqual([order["id"] for order in request("engineering-supervisor")], ["SO-1", "SO-2"])
                self.assertEqual(mine["lines"], [{"name": "箱体", "quantity": 2}])
                self.assertNotIn("amount", mine)
                self.assertNotIn("contract", mine)
                self.assertNotIn("buyer", mine)
                self.assertNotIn("contractFiles", mine["handoff"])
                self.assertIs(mine["handoff"]["needsDrawing"], False)
                self.assertEqual(mine["handoff"]["drawingDue"], "2026-12-15")
                self.assertEqual(mine["handoff"]["assignedAt"], "2026-12-08T03:30:00.000+00:00")
                self.assertEqual([event["label"] for event in mine["activity"]], ["设计任务分配"])
                self.assertEqual(mine["changeLog"][0]["changes"][0]["after"], "zhou")
                self.assertEqual(mine["comments"], [])
                self.assertNotIn("versionId", mine["sourceQuote"])
                sales_order = next(order for order in flow.sales_orders(self.db, wb.COMPANY, wb.OWNER)
                                   if order["id"] == "SO-1")
                self.assertEqual(sales_order["contract"], {"amount": 5, "payment": "款到发货"})
                self.assertEqual(sales_order["handoff"]["contractFiles"], ["合同扫描件.pdf"])
                self.assertEqual(len(sales_order["activity"]), 2)
                self.assertEqual(sales_order["comments"][0]["text"], "仅销售可见")
                with self.assertRaises(wb.Problem):
                    import_orders({**personal, "activity": [{"label": "设计任务分配", "startedAt": "2026-12-09T12:00:00+08:00",
                                                             "completedAt": event_time}]})
                import_orders({"id": "SO-1", **item, "handoff": {"drawingDue": None}, "activity": []})
                mine, = request("engineering")
                self.assertNotIn("drawingDue", mine["handoff"])
                self.assertEqual(mine["activity"], [])
                self.assertEqual(mine["handoff"]["technicalOwner"], "zhou")
                for role, target, method, status in (
                    ("sales", url, "GET", 403),
                    ("engineering-supervisor", url, "POST", 405),
                    ("engineering", origin + flow.ORDERS, "GET", 403),
                ):
                    with self.subTest(role=role, target=target, method=method):
                        with self.assertRaises(HTTPError) as denied:
                            request(role, target, method)
                        self.assertEqual(denied.exception.code, status)
                import_orders({**personal, "handoff": {"technicalOwner": None}})
                self.assertEqual(request("engineering"), [])
            finally:
                server.shutdown()
                worker.join()
