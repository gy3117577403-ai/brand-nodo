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

    def record_dispatch(self, version=None):
        with self.db:
            return flow.register_dispatch(self.db, *self.scope, (version or self.v1)["id"], self.dispatch)

    def note(self, **overrides):
        return {
            "id": str(uuid.uuid4()), "previousId": None, "lineId": self.doc["lines"][0]["key"],
            "outcome": "drawing_change", "note": "铭牌位置改到右门上沿", "nextAt": "2026-12-08T14:30:00+08:00",
            **overrides,
        }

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
