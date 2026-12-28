import base64
import copy
import json
import io
import tempfile
import threading
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile

from quote_flow_fixture import manifest, quotation, wb
from selection_fixture import drawing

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
        self.assertEqual(contract["status"], "待提交审核")
        self.assertEqual(contract["template"], "company")
        self.assertEqual(contract["review"], {"state": "draft", "revision": 0})
        self.assertFalse(wb.contracts.review_allows_signing(self.db, wb.COMPANY, contract["id"]))
        self.assert_problem(404, flow.generate_contract, self.db, wb.COMPANY, "other-sales", self.v1["id"], {})
        self.assert_problem(409, flow.generate_contract, self.db, *self.scope, self.v2["id"], {})

    def test_customer_template_is_required_and_scoped_to_the_contract(self):
        self.record_dispatch()
        with self.db:
            flow.add_followup(self.db, *self.scope, self.v1["id"],
                              self.note(lineId=None, outcome="won", note="客户确认本版"))
        self.assert_problem(422, flow.generate_contract, self.db, *self.scope, self.v1["id"], {"template": "customer"})

        pdf = b"%PDF-1.4\n%%EOF"
        body = {"template": "customer", "customerTemplate": {
            "name": "客户模板.pdf", "content": base64.b64encode(pdf).decode("ascii")
        }}
        with self.db:
            generated = flow.generate_contract(self.db, *self.scope, self.v1["id"], body)
            repeated = flow.generate_contract(self.db, *self.scope, self.v1["id"], {"template": "company"})
        contract_id = generated["contractId"]
        self.assertEqual(repeated["contractId"], contract_id)
        contract, = wb.contracts.list_documents(self.db, *self.scope)
        self.assertEqual(contract["template"], "customer")
        self.assertEqual(contract["customerTemplate"], {"name": "客户模板.pdf", "size": len(pdf)})
        self.assertEqual(
            wb.contracts.download_customer_template(self.db, wb.COMPANY, contract_id, wb.OWNER),
            ("客户模板.pdf", "application/pdf", pdf),
        )
        self.assert_problem(404, wb.contracts.download_customer_template,
                            self.db, wb.COMPANY, contract_id, "other-sales")

    def test_customer_template_from_archive_is_copied_only_from_the_quote_customer(self):
        actor = SimpleNamespace(id=wb.OWNER, name="销售管理员", role="admin", team="sales", temporary=False)
        desk = wb.customer_desk.Desk(self.db, wb.COMPANY, actor, wb.OWNER, actor.role)
        self.record_dispatch()
        with self.db:
            customer = desk.save("", {"id": str(uuid.uuid4()), "name": "鸣谷装配"})
            other = desk.save("", {"id": str(uuid.uuid4()), "name": "岱南电控"})
            header = json.loads(flow.version_rows(self.db, *self.scope, self.v1["id"])["header"])
            header["customerId"] = customer["id"]
            self.db.execute("UPDATE quotes SET header=? WHERE id=?", (json.dumps(header), self.doc["id"]))
            flow.add_followup(self.db, *self.scope, self.v1["id"],
                              self.note(lineId=None, outcome="won", note="客户确认本版"))
            payload = {"name": "采购合同.pdf", "content": base64.b64encode(b"%PDF-1.4 customer").decode()}
            chosen = wb.customer_templates.save(desk, customer["id"], payload)
            foreign = wb.customer_templates.save(desk, other["id"], payload)

            with self.assertRaises(wb.Problem) as error:
                flow.generate_contract(self.db, *self.scope, self.v1["id"],
                                       {"template": "customer", "customerTemplateId": foreign["id"]}, desk=desk)
            self.assertEqual(error.exception.status, 404)
            saved = flow.generate_contract(self.db, *self.scope, self.v1["id"],
                                           {"template": "customer", "customerTemplateId": chosen["id"]}, desk=desk)
            wb.customer_templates.save(desk, customer["id"], dict(
                payload, content=base64.b64encode(b"%PDF-1.4 changed").decode()))
        self.assertEqual(wb.contracts.download_customer_template(self.db, wb.COMPANY, saved["contractId"], wb.OWNER),
                         ("采购合同.pdf", "application/pdf", b"%PDF-1.4 customer"))

    def test_legacy_ae_versions_use_the_frozen_configuration(self):
        with self.db:
            for version, series in ((self.v1, "JA"), (self.v2, "AE")):
                row = flow.version_rows(self.db, *self.scope, version["id"])
                snapshot = json.loads(row["snapshot"])
                snapshot["selection"] = [
                    {"key": line["lineId"], "fields": {"series": series, "kind": "cabinet"}}
                    for line in snapshot["lines"]
                ]
                self.db.execute("UPDATE quote_versions SET snapshot=? WHERE id=?",
                                (json.dumps(snapshot), version["id"]))
        current, history = flow.versions(self.db, *self.scope)
        self.assertNotIn("legacyAEQuote", current)
        self.assertTrue(history["legacyAEQuote"])
        detail = flow.get_version(self.db, *self.scope, history["id"])
        self.assertEqual(detail["selection"][0]["fields"]["series"], "JA")
        self.assertEqual(detail["amountCents"], self.v1["amountCents"])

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

    def test_quote_hold_is_shared_across_versions_and_can_be_resumed(self):
        self.record_dispatch()
        self.record_dispatch(self.v2)
        with self.db:
            confirmed = flow.add_followup(self.db, *self.scope, self.v1["id"],
                self.note(lineId=None, outcome="won", note="已确认报价"))
            request = self.note(lineId=None, outcome="hold", reason="无预算", note="项目暂缓",
                                previousId=confirmed["nextFollowup"]["id"], nextAt=None)
            held = flow.add_followup(self.db, *self.scope, self.v1["id"], request)
            self.assertEqual(flow.add_followup(self.db, *self.scope, self.v1["id"], request), held)
            self.assertEqual(held["customerHold"]["note"], "无预算 · 项目暂缓")
            self.assertEqual(held["versionOutcome"], "won")
            self.assertEqual(flow.get_version(self.db, *self.scope, self.v2["id"])["customerHold"], held["customerHold"])
            self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, self.v1["id"], {})
            self.assert_problem(409, flow.generate_contract, self.db, *self.scope, self.v1["id"], {})
            resumed = flow.add_followup(self.db, *self.scope, self.v2["id"],
                self.note(lineId=None, outcome="resume", note="恢复跟进", nextAt=None))
            self.assertIsNone(resumed["customerHold"])
            self.assertEqual(resumed["customerRecovery"]["note"], "恢复跟进")
            self.assertIsNone(flow.get_version(self.db, *self.scope, self.v1["id"])["customerHold"])
            self.assertEqual(flow.get_version(self.db, *self.scope, self.v1["id"])["customerRecovery"],
                             resumed["customerRecovery"])

    def test_lost_quote_can_reopen_and_requires_new_confirmation(self):
        self.record_dispatch()
        self.record_dispatch(self.v2)
        with self.db:
            lost = flow.add_followup(self.db, *self.scope, self.v1["id"],
                                     self.note(lineId=None, outcome="lost", reason="无预算"))
            self.assertEqual(lost["customerOutcome"], "lost")
            self.assertEqual(flow.get_version(self.db, *self.scope, self.v2["id"])["customerOutcome"], "lost")
            request = self.note(lineId=None, outcome="reopen", note="客户重新启动项目", nextAt=None)
            reopened = flow.add_followup(self.db, *self.scope, self.v2["id"], request)
            self.assertIsNone(reopened["customerOutcome"])
            self.assertIsNone(reopened["customerOutcomeNote"])
            self.assertEqual(reopened["customerRecovery"]["note"], "客户重新启动项目")
            self.assertIsNone(flow.get_version(self.db, *self.scope, self.v1["id"])["versionOutcome"])
            self.assertEqual(flow.add_followup(self.db, *self.scope, self.v2["id"], request), reopened)
            self.assert_problem(409, flow.add_followup, self.db, *self.scope, self.v2["id"],
                                {**request, "id": str(uuid.uuid4())})
            self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, self.v1["id"], {})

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
            self.assert_problem(422, wb.submit_sales_review, self.db, doc["id"], {**data, "orderNature": "OTHER"})
            submitted = wb.submit_sales_review(self.db, doc["id"], {**data, "orderNature": "INTERNAL"})
        self.assertEqual(submitted["draftQuoteOutput"]["orderNature"], "INTERNAL")
        self.assertEqual(submitted["review"]["status"], "approval")
        self.assertIn({"id": doc["id"], "round": 1, "status": "approval"}, wb.own_quote_review_states(self.db))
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
        self.assertIn({"id": doc["id"], "round": 2, "status": "revision"}, wb.own_quote_review_states(self.db))
        with self.db:
            revised = wb.save_line(self.db, doc["id"], line["key"], {
                "status": "confirmed", "revision": revised["lines"][0]["revision"], "fields": configuration,
                "unitPriceCents": 210_000,
            })
            previous = wb.previous_review_quote_sheet(self.db, doc["id"])
            self.assertEqual(previous["round"], 1)
            self.assertEqual(previous["lines"][0]["unitPriceCents"], submitted["lines"][0]["unitPriceCents"])
            source = wb.revision_sheet_source(revised, 2)
            with self.assertRaisesRegex(wb.Problem, "重新生成"):
                wb.resubmit_quote_review(self.db, doc["id"], source)
            generated = wb.generate_revision_quote_sheet(self.db, doc["id"], source)
            self.assertEqual(generated["sheet"]["amountCents"], 420_000)
            self.assertEqual(wb.documents(self.db, doc["id"])["review"]["status"], "revision")
            revised = wb.save_line(self.db, doc["id"], line["key"], {
                "status": "confirmed", "revision": revised["lines"][0]["revision"], "fields": configuration,
                "unitPriceCents": 215_000,
            })
            source = wb.revision_sheet_source(revised, 2)
            with self.assertRaisesRegex(wb.Problem, "重新生成"):
                wb.resubmit_quote_review(self.db, doc["id"], {**source, "generationId": generated["generationId"]})
            generated = wb.generate_revision_quote_sheet(self.db, doc["id"], source)
            self.assertEqual(generated["sheet"]["amountCents"], 430_000)
            revised = wb.resubmit_quote_review(self.db, doc["id"], {
                **source, "generationId": generated["generationId"], "orderNature": "EXTERNAL",
            })
            self.assertEqual(revised["draftQuoteOutput"]["orderNature"], "EXTERNAL")
            retry = {**source, "generationId": generated["generationId"]}
            for nature, status in (("OTHER", 422), ("INTERNAL", 409)):
                self.assert_problem(status, wb.resubmit_quote_review, self.db, doc["id"],
                                    {**retry, "orderNature": nature})
            same = wb.resubmit_quote_review(self.db, doc["id"], {**retry, "orderNature": "EXTERNAL"})
            self.assertEqual(same["draftQuoteOutput"]["orderNature"], "EXTERNAL")
            self.assertEqual(wb.previous_review_quote_sheet(self.db, doc["id"]), previous)
        self.assertEqual(revised["review"]["status"], "approval")
        self.assertIn({"id": doc["id"], "round": 2, "status": "approval"}, wb.own_quote_review_states(self.db))
        with urlopen(decision(2, "approve"), timeout=3) as response:
            self.assertEqual(json.load(response), {"status": "approved"})
        approved = next(row for row in flow.versions(self.db, *self.scope) if row["quoteId"] == doc["id"])
        self.assertEqual(approved["version"], "V1")
        self.assertEqual(approved["amountCents"], 430_000)
        outputs = json.loads(wb.record(self.db, doc["id"])["header"])["versionQuoteOutputs"]
        self.assertEqual(outputs[approved["id"]]["orderNature"], "EXTERNAL")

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
            before = dict(id="SO-PRESERVE", confirmedOn=flow.current_time(), due="2027-01-01",
                          quantities={self.v1["firstLine"]["lineId"]: 1})
            after = dict(id="SO-NEW", confirmedOn=flow.current_time(), due="2027-01-01",
                         quantities={self.v2["firstLine"]["lineId"]: 1})
            flow.convert_to_sales_order(self.db, *self.scope, self.v1["id"], before)
            old = flow.sales_orders(self.db, *self.scope)
            self.db.execute("UPDATE customers SET data=json_set(data,'$.paused',1) WHERE id=?", (customer["id"],))
            self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, self.v2["id"], after)
            self.assertEqual(flow.convert_to_sales_order(self.db, *self.scope, self.v1["id"], before), {"id":before["id"]})
            self.assertEqual(flow.sales_orders(self.db, *self.scope), old)

    def test_existing_order_can_be_linked_to_a_later_contract(self):
        for version in (self.v1, self.v2):
            version_id = version["id"]
            reference = "SO-TEST-" + version["version"]
            line_id = version["firstLine"]["lineId"]
            confirmed = {"id": reference, "confirmedOn": flow.current_time(), "due": "2027-01-01",
                         "quantities": {line_id: 1}}
            self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, version_id, confirmed)

            with self.db:
                flow.add_followup(self.db, *self.scope, version_id, self.note(
                    outcome="won", lineId=None, actualDispatch=self.dispatch,
                ))
                for invalid in ("", "2027-02-30"):
                    self.assert_problem(422, flow.convert_to_sales_order, self.db, *self.scope, version_id,
                                        {**confirmed, "due": invalid})
                self.assert_problem(422, flow.convert_to_sales_order, self.db, *self.scope, version_id,
                                    {**confirmed, "quantities": {line_id: 100}})
                self.assert_problem(404, flow.convert_to_sales_order, self.db, wb.COMPANY, "another-sales", version_id, confirmed)
                for _ in range(2):
                    self.assertEqual(flow.convert_to_sales_order(self.db, *self.scope, version_id, confirmed), {"id": reference})
                self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, version_id,
                                    {**confirmed, "id": reference + "-duplicate"})
                contract = flow.generate_contract(self.db, *self.scope, version_id, {})

            document = next(item for item in wb.contracts.list_documents(self.db, *self.scope)
                            if item["id"] == contract["contractId"])
            order = next(item for item in flow.sales_orders(self.db, wb.COMPANY, wb.OWNER) if item["id"] == reference)
            self.assertEqual(document["amount"], version["amountCents"] / 100)
            self.assertEqual(document["relatedOrder"]["id"], reference)
            self.assertFalse(order.get("contractNumber"))
            self.assertEqual(order["due"], confirmed["due"])
            self.assertFalse(wb.contracts.review_allows_signing(self.db, wb.COMPANY, contract["contractId"]))
            self.assertEqual(order["sourceQuote"]["versionId"], version_id)
            self.assertEqual(order["lines"][0]["quantity"], 1)
            self.assertEqual(order["amount"], version["firstLine"]["unitPriceCents"] / 100)
            owner = SimpleNamespace(id=wb.OWNER, name="销售")
            lead = SimpleNamespace(id="lead", name="销售主管")
            with self.db:
                wb.contracts.review_document(self.db, wb.COMPANY, owner,
                                             {"id": document["id"], "action": "submit", "revision": 0})
                with patch.object(wb.contracts, "contract_reviewer", return_value=True):
                    wb.contracts.review_document(self.db, wb.COMPANY, lead,
                                                 {"id": document["id"], "action": "approve", "revision": 1})
            linked = next(item for item in flow.sales_orders(self.db, *self.scope) if item["id"] == reference)
            self.assertEqual(linked["contractNumber"], document["id"])
            self.assertEqual(linked["lines"], order["lines"])

    def test_signed_paid_quote_contract_can_continue_with_pending_owner(self):
        company = wb.COMPANY
        version = self.v1["id"]
        owner = SimpleNamespace(id=wb.OWNER, name="商务")
        with self.db:
            customer = wb.customers.save(self.db, *self.scope, {"id": str(uuid.uuid4()), "name": self.doc["customer"]})
            self.db.execute("UPDATE quotes SET header=json_set(header,'$.customerId',?) WHERE id=?",
                            (customer["id"], self.doc["id"]))
            flow.add_followup(self.db, *self.scope, version, self.note(
                outcome="won", lineId=None, actualDispatch=self.dispatch))
            cid = flow.generate_contract(self.db, *self.scope, version, {})["contractId"]
            wb.contracts.review_document(self.db, company, owner, dict(id=cid, action="submit", revision=0))
            args = self.db, company, owner
            change = wb.contracts.change_preorder
            change(*args, dict(id=cid, action="recordPayment", revision=0, amountCents=self.v1["amountCents"],
                               receivedOn="2025-04-18", reference="R-QUOTE"))
            generate = dict(id=cid, action="generateOrder", revision=1, due="2099-01-01")
            self.assert_problem(409, change, *args, generate)
            change(*args, dict(id=cid, action="attachSignature", revision=1, signedOn="2025-04-18",
                               file={"name": "双方签章.pdf", "content": base64.b64encode(drawing()).decode()}))
            generate["revision"] = 2
            self.db.execute("UPDATE customers SET data=json_set(data,'$.pendingOwner',1) WHERE id=?", (customer["id"],))
            self.assert_problem(409, wb.customers.check_business, self.db, company, {"customerId": customer["id"]})
            for flag in ("paused", "poolTeam", "trashed"):
                self.db.execute("UPDATE customers SET data=json_set(data,?,1) WHERE id=?", ("$." + flag, customer["id"]))
                self.assert_problem(409, change, *args, generate)
                self.db.execute("UPDATE customers SET data=json_remove(data,?) WHERE id=?", ("$." + flag, customer["id"]))
            original = wb.customers.get(self.db, company, customer["id"])
            order = change(*args, generate)
            self.assertEqual(wb.customers.get(self.db, company, customer["id"]), original)
            self.assertEqual(flow.sales_orders(self.db, *self.scope)[0]["id"], order["orderId"])
            self.assertEqual(self.db.execute("SELECT json_extract(snapshot,'$.review.state') FROM contract_documents WHERE id=?",
                                             (cid,)).fetchone()[0], "pending")

    def test_quote_contract_requires_signature_and_credit_before_manual_conversion(self):
        version = self.v1["id"]
        owner = SimpleNamespace(id=wb.OWNER, name="商务")
        lead = SimpleNamespace(id="lead", name="主管")
        company = wb.COMPANY
        contracts = wb.contracts
        with self.db:
            wb.save_quote_output(self.db, self.doc["id"], {
                "versionId": version, "revision": 0, "orderNature": "INTERNAL", "edits": [],
            })
            flow.add_followup(self.db, *self.scope, version, self.note(
                outcome="won", lineId=None, actualDispatch=self.dispatch,
            ))
            contract = flow.generate_contract(self.db, *self.scope, version, {})["contractId"]
            self.assert_problem(409, flow.convert_to_sales_order, self.db, *self.scope, version, {"due": "2099-01-01"})
            contracts.review_document(self.db, company, owner, {"id": contract, "action": "submit", "revision": 0})
            with patch.object(contracts, "contract_reviewer", return_value=True):
                contracts.review_document(self.db, company, lead, {"id": contract, "action": "approve", "revision": 1})
                contracts.change_preorder(self.db, company, owner, {"id": contract, "action": "attachSignature", "revision": 0,
                    "signedOn": "2025-04-18", "file": {"name": "双方签章.pdf", "content": base64.b64encode(drawing()).decode()}})
                contracts.change_preorder(self.db, company, lead, {"id": contract, "action": "checkSignature", "revision": 1})
            self.assert_problem(409, contracts.change_preorder, self.db, company, owner,
                                {"id": contract, "action": "generateOrder", "revision": 2, "due": "2099-01-01"})
            amount = self.v1["amountCents"]
            with patch.object(contracts, "credit_authority", return_value=True):
                contracts.change_preorder(self.db, company, owner, {"id": contract, "action": "requestCredit", "revision": 2,
                    "amountCents": amount, "validUntil": "2099-01-01", "note": "按合同账期付款"})
            approval = {"id": contract, "action": "approveCredit", "revision": 3, "amountCents": amount, "validUntil": "2099-01-01"}
            self.assert_problem(403, contracts.change_preorder, self.db, company, owner, approval)
            with patch.object(contracts, "credit_authority", return_value=True):
                contracts.change_preorder(self.db, company, lead, approval)
            self.assertIsNone(flow.sales_orders(self.db, *self.scope))
            order = contracts.change_preorder(self.db, company, owner,
                {"id": contract, "action": "generateOrder", "revision": 4, "due": "2099-01-01"})
            created, = flow.sales_orders(self.db, *self.scope)
            self.assertEqual((created["id"], created["contractNumber"]), (order["orderId"], contract))
            self.assertEqual(created["type"], "内部")

    def test_order_first_contract_copies_the_actual_order_and_links_after_approval(self):
        self.record_dispatch()
        version_id = self.v1["id"]
        with self.db:
            flow.add_followup(self.db, *self.scope, version_id,
                              self.note(lineId=None, outcome="won", note="确认实际订货"))
            flow.convert_to_sales_order(self.db, *self.scope, version_id, {
                "id": "PO-BEFORE-CONTRACT", "confirmedOn": flow.current_time(), "due": "2027-01-01",
                "quantities": {self.v1["firstLine"]["lineId"]: 1},
            })
            self.assert_problem(404, flow.from_sales_order, self.db, wb.COMPANY, "other-sales", "PO-BEFORE-CONTRACT")
            contract_id = flow.from_sales_order(self.db, *self.scope, "PO-BEFORE-CONTRACT")
            self.assertEqual(flow.from_sales_order(self.db, *self.scope, "PO-BEFORE-CONTRACT"), contract_id)
            contract, = wb.contracts.list_documents(self.db, *self.scope)
            self.assertEqual(contract["sourceOrderId"], "PO-BEFORE-CONTRACT")
            self.assertEqual(contract["lines"][0]["quantity"], 1)
            self.assertEqual(contract["amount"], self.v1["firstLine"]["unitPriceCents"] / 100)
            self.assertEqual(contract["relatedOrder"], {"id": "PO-BEFORE-CONTRACT", "due": "2027-01-01", "confirmed": False, "amountMismatch": False})
            order, = flow.sales_orders(self.db, *self.scope)
            self.assertFalse(order.get("contractNumber"))
            owner = SimpleNamespace(id=wb.OWNER, name="销售")
            lead = SimpleNamespace(id="lead", name="销售主管")
            wb.contracts.review_document(self.db, wb.COMPANY, owner,
                                         {"id": contract_id, "action": "submit", "revision": 0})
            with patch.object(wb.contracts, "contract_reviewer", return_value=True):
                wb.contracts.review_document(self.db, wb.COMPANY, lead,
                                             {"id": contract_id, "action": "approve", "revision": 1})
            order, = flow.sales_orders(self.db, *self.scope)
            self.assertEqual(order["contractNumber"], contract_id)
            self.assertEqual(order["due"], "2027-01-01")
            self.assertEqual(flow.from_sales_order(self.db, *self.scope, "PO-BEFORE-CONTRACT"), contract_id)

    def test_order_contract_upload_keeps_original_and_scope(self):
        ids = ["PO-GROUP-A", "PO-GROUP-B"]
        with self.db:
            for index, version in enumerate((self.v1, self.v2)):
                flow.add_followup(self.db, *self.scope, version["id"],
                                  self.note(outcome="won", lineId=None, actualDispatch=self.dispatch))
                flow.convert_to_sales_order(self.db, *self.scope, version["id"], {
                    "id": ids[index], "confirmedOn": flow.current_time(), "due": f"2027-01-0{index + 1}",
                    "quantities": {version["firstLine"]["lineId"]: index + 1},
                })
            file = {"name": "客户合同.pdf", "content": base64.b64encode(b"%PDF-1.4\nsample\n%%EOF").decode()}
            pdf = wb.contracts.contract_pdf_upload(file)
            self.assert_problem(422, wb.contracts.contract_pdf_upload, dict(file, content="JVBERi0="))
            def upload(original):
                return flow.from_sales_order(self.db, *self.scope, ids[0], ids, customer_pdf=original)
            contract_id = upload(pdf)
            self.assertEqual(upload(pdf), contract_id)
            self.assert_problem(409, upload, (pdf[0], pdf[1], b"changed"))
            record, = wb.contracts.list_documents(self.db, *self.scope)
            self.assertEqual(record["template"], "customer")
            self.assertEqual(record["customerTemplate"]["name"], pdf[0])
            self.assertEqual([group["id"] for group in record["orderGroups"]], ids)
            self.assertEqual(wb.contracts.download_customer_template(self.db, wb.COMPANY, contract_id, wb.OWNER), pdf)
            self.assert_problem(404, wb.contracts.download_customer_template, self.db, wb.COMPANY, contract_id, "other")

    def test_grouped_contract_checks_every_order_before_linking_and_exports_both(self):
        ids = ["PO-GROUP-A", "PO-GROUP-B"]
        customer = self.v1["customer"]
        owner = SimpleNamespace(id=wb.OWNER, name="销售")
        lead = SimpleNamespace(id="lead", name="销售主管")
        with self.db:
            for index, version in enumerate((self.v1, self.v2)):
                flow.add_followup(self.db, *self.scope, version["id"],
                                  self.note(outcome="won", lineId=None, actualDispatch=self.dispatch))
                flow.convert_to_sales_order(self.db, *self.scope, version["id"], {
                    "id": ids[index], "confirmedOn": flow.current_time(), "due": f"2027-01-0{index + 1}",
                    "quantities": {version["firstLine"]["lineId"]: index + 1},
                })
            self.db.execute("""UPDATE quote_sales_orders
                SET snapshot=json_set(snapshot,'$.stage','closed','$.freightCents',1250,
                                      '$.amount',json_extract(snapshot,'$.amount')+12.50)
                WHERE id=?""", (ids[1],))
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [{
                "id": "PO-ELSE", "versionId": self.v1["id"], "confirmedOn": flow.current_time(),
                "amountCents": 100, "lines": [{"name": "样品", "quantity": 1, "unit": "台",
                                               "unitPriceCents": 100, "amountCents": 100}],
            }]})
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.customer','另一签约主体') WHERE id='PO-ELSE'")
            choices = wb.contracts.contract_order_choices(self.db, *self.scope, ids[0])
            self.assertEqual(choices["customer"], customer)
            self.assertEqual([row["id"] for row in choices["orders"]], ids)
            self.assertEqual([row["customer"] for row in choices["orders"]], [customer, customer])
            self.assertEqual([row["progress"] for row in choices["orders"]], ["未发货", "已发货"])
            self.assert_problem(409, flow.from_sales_order, self.db, *self.scope, ids[0], ids + ["PO-ELSE"])
            contract_id = flow.from_sales_order(self.db, *self.scope, ids[0], ids)
            self.assertEqual(flow.from_sales_order(self.db, *self.scope, ids[1], ids), contract_id)
            self.assertEqual(flow.version_view(self.db, flow.version_rows(
                self.db, *self.scope, self.v2["id"]))["contractId"], contract_id)
            self.assert_problem(409, flow.from_sales_order, self.db, *self.scope, ids[1], [ids[1], "PO-ELSE"])
            document, = wb.contracts.list_documents(self.db, *self.scope)
            self.assertEqual([row["id"] for row in document["relatedOrders"]], ids)
            self.assertEqual([g["lines"][0]["quantity"] for g in document["orderGroups"]], [1, 2])
            self.assertEqual(document["freightCents"], 1250)
            self.assertEqual(document["amountCents"],
                             self.v1["firstLine"]["unitPriceCents"] + 2 * self.v2["firstLine"]["unitPriceCents"] + 1250)
            with ZipFile(io.BytesIO(wb.contract_sheet.render(document))) as export:
                sheet = export.read("word/document.xml").decode("utf-8")
            self.assertIn("PO-GROUP-A    交货日期 2027-01-01", sheet)
            self.assertIn("PO-GROUP-B    交货日期 2027-01-02", sheet)
            def review(actor, action, revision, **data):
                return wb.contracts.review_document(self.db, wb.COMPANY, actor,
                                                    {"id": contract_id, "action": action, "revision": revision, **data})
            review(owner, "submit", 0)
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.due','2027-02-01') WHERE id=?",
                            (ids[1],))
            with patch.object(wb.contracts, "contract_reviewer", return_value=True):
                with self.assertRaisesRegex(wb.Problem, ids[1]):
                    review(lead, "approve", 1)
                self.assertTrue(all(not order.get("contractNumber") for order in flow.sales_orders(self.db, *self.scope)))
                review(lead, "return", 1, note="请同步交期")
                flow.from_sales_order(self.db, *self.scope, None, ids, contract_id=contract_id, revision=2)
                review(owner, "submit", 3)
                review(lead, "approve", 4)
            linked = {order["id"]: order for order in flow.sales_orders(self.db, *self.scope)}
            self.assertEqual([linked[key]["contractNumber"] for key in ids], [contract_id, contract_id])
            self.assertEqual(linked[ids[1]]["stage"], "closed")
            self.assertFalse(linked["PO-ELSE"].get("contractNumber"))

    def test_order_numbers_are_sequential_across_concurrent_conversions_and_retries(self):
        with self.db:
            for version in (self.v1, self.v2):
                flow.add_followup(self.db, *self.scope, version["id"], self.note(
                    outcome="won", lineId=None, actualDispatch=self.dispatch,
                ))

        def convert(version):
            request = {
                "confirmedOn": flow.current_time(), "due": "2027-01-01",
                "quantities": {version["firstLine"]["lineId"]: 1},
            }
            db = wb.connect(self.path)
            try:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    return flow.convert_to_sales_order(db, *self.scope, version["id"], request)["id"]
            finally:
                db.close()

        with ThreadPoolExecutor(max_workers=3) as executor:
            first, second, retry = list(executor.map(convert, (self.v1, self.v2, self.v1)))
        self.assertEqual(first, retry)
        self.assertEqual({first, second}, {"PO-00001", "PO-00002"})

    def test_sales_order_type_uses_the_linked_quote_output_version(self):
        self.record_dispatch()
        self.record_dispatch(self.v2)
        legacy = {"id": "SO-OLD", "versionId": self.v1["id"], "confirmedOn": flow.current_time(), "type": "钣金"}
        with self.db:
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [legacy]})
            wb.save_quote_output(self.db, self.doc["id"], {
                "versionId": self.v1["id"], "revision": 0, "orderNature": "INTERNAL", "edits": [],
            })
            wb.save_quote_output(self.db, self.doc["id"], {
                "versionId": self.v2["id"], "revision": 0, "orderNature": "EXTERNAL", "edits": [],
            })
            flow.add_followup(self.db, *self.scope, self.v2["id"],
                              self.note(lineId=None, outcome="won", note="客户确认 V2"))
            converted = flow.convert_to_sales_order(self.db, *self.scope, self.v2["id"], {
                "confirmedOn": flow.current_time(), "due": "2099-01-01",
                "quantities": {self.doc["lines"][0]["key"]: 1},
            })
            flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion": 1, "orders": [{
                "id": converted["id"], "versionId": self.v2["id"], "confirmedOn": flow.current_time(),
            }]})
        orders = {order["id"]: order for order in flow.sales_orders(self.db, *self.scope)}
        self.assertEqual(orders[legacy["id"]]["type"], "内部")
        self.assertEqual(orders[converted["id"]]["type"], "外部")
        stored = self.db.execute("SELECT snapshot FROM quote_sales_orders WHERE company=? AND id=?",
                                 (wb.COMPANY, converted["id"])).fetchone()[0]
        self.assertEqual(json.loads(stored)["type"], "外部")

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
                {"label": "交货日期", "before": "2026-12-05", "after": "2026-12-08"}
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
