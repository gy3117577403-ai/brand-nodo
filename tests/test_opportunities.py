from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import tempfile
import unittest
import uuid
from pathlib import Path

from quote_flow_fixture import manifest, quotation, wb
from selection_fixture import fixture


class OpportunitiesTest(unittest.TestCase):
    def test_public_tender_becomes_linked_bid_on_quote_registration(self):
        from contextlib import closing

        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "tender.sqlite3"
            wb.init(path)
            company, owner = wb.COMPANY, wb.OWNER
            seller = SimpleNamespace(id=owner, name="测试销售", team="office", can_review_quotes=False)
            header, parts = fixture()
            data = {"action": "create", "customer": header["customer"], "project": "公开招标测试",
                    "kind": "设备采购", "stage": "intent", "sourceType": "publicTender",
                    "tenderUrl": "https://example.com/announcement", "tenderDeadline": "2027-01-04T14:00"}
            repo = wb.opportunities
            with closing(wb.connect(path)) as db:
                with self.assertRaises(wb.Problem), db:
                    repo.save(db, company, seller, {**data, "tenderUrl": "javascript:invalid"})
                with db:
                    opportunity_id = repo.save(db, company, seller, data)["id"]

                def record():
                    return repo.list_records(db, company, seller)["records"][0]

                self.assertEqual(record()["publicTender"]["opening"], "")
                self.assertNotIn("inquiryType", record())
                self.assertEqual(record()["quotes"], [])

                request = {**header, "originOpportunityId": opportunity_id, "subject": data["project"]}
                with self.assertRaises(wb.Problem), db:
                    wb.register(db, {**request, "inquiryType": "常规"}, {})
                self.assertEqual(record()["quotes"], [])
                self.assertEqual(db.execute("SELECT COUNT(*) FROM quotes").fetchone()[0], 0)

                bid = {"deadline": data["tenderDeadline"], "opening": "2027-01-04T15:00"}
                with db:
                    doc = wb.register(db, {**request, "inquiryType": "投标", "bid": bid}, parts)
                    retried = wb.register(db, request, {})
                self.assertEqual(doc["id"], retried["id"])
                self.assertEqual(doc["inquiryType"], "投标")
                self.assertEqual(doc["bid"]["deadline"], data["tenderDeadline"])
                self.assertEqual([quote["id"] for quote in record()["quotes"]], [doc["id"]])
                self.assertEqual(record()["history"][-1]["label"], "确认参投并关联询单")
                self.assertEqual(record()["quotes"][0]["pendingBidDeadline"], bid["deadline"])
                self.assertEqual(record()["quotes"][0]["pendingBidOpening"], bid["opening"])
                with db:
                    submitted = wb.save_bid_tracking(db, doc["id"], {
                        "previous": doc["bid"], "bid": {"submitted": "2027-01-04T13:59"},
                    })
                self.assertIsNone(record()["quotes"][0]["pendingBidDeadline"])
                self.assertEqual(record()["quotes"][0]["pendingBidOpening"], bid["opening"])
                with db:
                    wb.save_bid_tracking(db, doc["id"], {
                        "previous": submitted["bid"], "bid": {"result": "中标"},
                    })
                self.assertIsNone(record()["quotes"][0]["pendingBidOpening"])

    def test_opportunity_is_won_after_recording_contract_signature(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "opportunities.sqlite3"
            wb.init(path)
            self.check_quote_lifecycle(path)

    def check_quote_lifecycle(self, path):
        from contextlib import closing

        company, owner = wb.COMPANY, wb.OWNER
        flow = wb.quote_flow
        opportunities = wb.opportunities
        seller = SimpleNamespace(id=owner, name="测试销售", team="office", can_review_quotes=False)
        other = SimpleNamespace(id="other-sales", name="另一个销售", team="office", can_review_quotes=False)
        now = datetime.now(timezone.utc)
        with closing(wb.connect(path)) as db, db:
            quote = quotation(db)
            flow.import_approved_versions(db, company, owner, manifest(quote))
            version = flow.versions(db, company, owner)[-1]
            fields = {"action": "create", "customer": quote["customer"], "project": quote["subject"],
                      "kind": "采购意向", "stage": "intent", "nextOn": now.date().isoformat(),
                      "estimate": "45.25"}
            opportunity_id = opportunities.save(db, company, seller, fields)["id"]

            def record():
                return opportunities.list_records(db, company, seller)["records"][0]

            self.assertEqual(record()["amountCents"], 4525)
            with self.assertRaises(wb.Problem) as duplicate:
                opportunities.save(db, company, other, fields)
            self.assertEqual(duplicate.exception.status, 409)
            self.assertEqual(opportunities.list_records(db, company, other)["records"], [])
            opportunities.save(db, company, seller, {"action": "link", "id": opportunity_id,
                                                       "revision": 0, "quoteId": quote["id"]})
            self.assertEqual(record()["stage"], "intent")
            dispatch = {"occurredAt": (now - timedelta(minutes=10)).isoformat(),
                        "channel": "email", "recipient": "客户项目联系人"}
            flow.register_dispatch(db, company, owner, version["id"], dispatch)
            self.assertEqual(record()["stage"], "quoted")
            self.assertEqual(record()["amountCents"], version["amountCents"])
            flow.add_followup(db, company, owner, version["id"],
                              {"id": str(uuid.uuid4()), "lineId": None, "outcome": "won", "note": "客户确认"})
            self.assertEqual(record()["stage"], "confirmed")
            order = flow.convert_to_sales_order(db, company, owner, version["id"],
                                                {"confirmedOn": now.isoformat(), "due": (now + timedelta(days=15)).date().isoformat(),
                                                 "quantities": {quote["lines"][0]["key"]: 1}})
            self.assertEqual(record()["stage"], "confirmed")
            self.assertEqual(record()["quotes"][0]["orderId"], order["id"])
            flow.generate_contract(db, company, owner, version["id"], {})
            self.assertEqual(record()["stage"], "confirmed")
            contract_id = "HT-" + version["id"].upper()
            db.execute("""UPDATE contract_documents SET snapshot=json_set(snapshot,'$.review.state','approved')
                          WHERE company=? AND id=?""", (company, contract_id))
            self.assertEqual(record()["stage"], "confirmed")
            wb.contracts.review_document(db, company, seller, {
                "id": contract_id, "action": "sign", "revision": 0,
                "signedOn": now.date().isoformat(), "note": "双方签章件",
            })
            self.assertEqual(record()["stage"], "won")
            with self.assertRaises(wb.Problem) as existing_customer:
                opportunities.save(db, company, seller, {**fields, "project": "另一项目"})
            self.assertEqual(existing_customer.exception.status, 409)
