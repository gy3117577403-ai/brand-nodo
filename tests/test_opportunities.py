from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import tempfile
import unittest
import uuid
from pathlib import Path

from quote_flow_fixture import manifest, quotation, wb


class OpportunitiesTest(unittest.TestCase):
    def test_opportunity_follows_its_linked_quote_until_conversion(self):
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
            self.assertEqual(record()["stage"], "won")
            self.assertEqual(record()["quotes"][0]["orderId"], order["id"])
            with self.assertRaises(wb.Problem) as existing_customer:
                opportunities.save(db, company, seller, {**fields, "project": "另一项目"})
            self.assertEqual(existing_customer.exception.status, 409)
