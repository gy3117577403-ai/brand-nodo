import base64
from datetime import date, timedelta
import json
import unittest
from uuid import uuid4

import test_order_work as core
from customer_desk import Desk
import customers
import fulfillment


class ConfirmedFieldTests(unittest.TestCase):
    setUp = core.OrderWorkTest.setUp
    company = core.wb.COMPANY

    def new_customer(self):
        return customers.save(self.db, self.company, self.seller.id,
                              {"id": str(uuid4()), "name": "字段测试客户", "contacts": [], "addresses": []})

    def payload(self, action, **fields):
        return {"action": action, "actor": self.seller.id, "nonce": str(uuid4()), "customerOnly": True, **fields}

    def test_standalone_complaint_attachment_and_workflow(self):
        customer = self.new_customer()
        data = self.payload("complaint", customerId=customer["id"], title="资料核对",
                            note="客户反馈缺少资料", severity="中", due=core.work.today(),
                            filename="反馈.txt", content=base64.b64encode(b"test data").decode())
        def send(payload, actor=self.seller):
            with self.db:
                return core.work.act(self.db, self.company, actor, payload)

        saved = send(data)["id"]
        self.assertTrue(send(data)["saved"])
        def record():
            return fulfillment.verification_inbox(self.db, self.company, self.seller)["customerCases"][0]
        complaint = record()
        self.assertEqual(complaint["id"], saved)
        self.assertEqual(complaint["orderId"], "")
        self.assertEqual(complaint["customerId"], customer["id"])
        self.assertEqual(core.work.download(self.db, self.company, self.seller, complaint["file"])[1], b"test data")
        send(self.payload("caseStep", id=saved, ref=saved, version=complaint["version"], move="受理", note="已受理"))
        complaint = record()
        send(self.payload("caseStep", id=saved, ref=saved, version=complaint["version"], move="提交验证",
                          rootCause="资料漏传", responsibleDepartment="销售", measures="重新发送", verifyPerson=self.seller.id))
        complaint = record()
        self.assertEqual(complaint["status"], "待验证")
        send(self.payload("verifyComplaint", id=saved, ref=saved, version=complaint["version"], result="pass",
                          note="客户电话确认", confirmedBy="客户经办人", confirmedVia="电话", confirmedOn=core.work.today()))
        self.assertEqual(record()["status"], "已关闭")

    def test_loss_requires_no_recent_maintenance_and_human_confirmation(self):
        customer = self.new_customer()
        as_of = date.fromisoformat(core.work.today())
        old = (as_of - timedelta(days=90)).isoformat()
        self.db.execute("DELETE FROM customer_changes WHERE company=? AND customer_id=?", (self.company, customer["id"]))
        self.db.execute("UPDATE quote_sales_orders SET confirmed_at=? WHERE company=? AND id=?",
                        (old, self.company, self.number))
        self.db.execute("""UPDATE quotes SET header=json_set(header,'$.customerId',?) WHERE id=(
            SELECT v.quote_id FROM quote_sales_orders o JOIN quote_versions v ON v.id=o.version_id
            WHERE o.company=? AND o.id=?)""", (customer["id"], self.company, self.number))
        desk = Desk(self.db, self.company, self.seller, self.seller.id, "sales")
        def state():
            item = desk.view(desk.row(customer["id"]), True)
            return item["retention"]
        self.assertEqual(state()["state"], "review")
        self.assertEqual(state()["losses"], [])
        self.db.execute("INSERT INTO customer_changes VALUES(?,?,?,?,?)", (
            self.company, customer["id"], 100, as_of.isoformat(), json.dumps(["维护资料"])))
        self.assertEqual(state()["state"], "current")
        self.db.execute("DELETE FROM customer_changes WHERE company=? AND customer_id=?", (self.company, customer["id"]))
        desk.change(customer["id"], {"action":"confirmLoss", "revision":customer["revision"], "lastOrderOn":old, "reason":"客户已终止合作"})
        self.assertEqual(state()["state"], "lost")
        self.assertEqual(state()["losses"], [as_of.isoformat()])


if __name__ == "__main__":
    unittest.main()
