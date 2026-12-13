"""nodo · isolated production, deliveries and commercial records."""
import json
import unittest
from datetime import date, timedelta
from unittest.mock import patch

import test_order_work as core
import fulfillment as flow


class FulfillmentTest(unittest.TestCase):
    setUp = core.OrderWorkTest.setUp
    case = core.OrderWorkTest.case
    act = core.OrderWorkTest.act
    payload = core.OrderWorkTest.payload
    send = core.OrderWorkTest.send
    deny = core.OrderWorkTest.deny

    @property
    def today(self):
        return core.work.today()

    def shift(self, days):
        return (date.fromisoformat(self.today) + timedelta(days=days)).isoformat()

    def render(self):
        c = self.case()
        order = dict(c.source)
        c.describe(order)
        return order

    def technical(self, partial=True):
        if partial:
            self.act(self.seller, "edit", fields={"batchesAllowed": "是"})
        self.act(self.seller, "due", due=self.shift(10))
        self.act(self.seller, "submit")
        self.act(self.reviewer, "approve")
        self.act(self.seller, "handoff", deadline=self.shift(2), note="核对", lines=["0", "1"])
        task = self.case().data["tasks"][0]["id"]
        self.act(self.engineer, "take", ref=task)
        self.act(self.engineer, "finish", ref=task, note="技术完成")

    def roles(self):
        return dict(factory=self.engineer.id, inspector=self.reviewer.id, dispatcher=self.seller.id,
                    start=self.today, end=self.shift(1))

    def batch(self):
        return dict(due=self.shift(2), address="一号库", contact="库管", qty0="2", qty1="4")

    def factory(self):
        self.act(self.reviewer, "delegate", **self.roles())
        self.act(self.engineer, "receiveProduction")
        for step in flow.STEPS:
            self.act(self.engineer, "step", step=step)

    def ready(self, partial=True):
        self.technical(partial)
        self.factory()
        self.act(self.reviewer, "inspect", result="通过", note="合格")
        self.act(self.seller, "plan", **self.batch())

    def dispatch(self, **fields):
        self.act(self.seller, "ship", **dict(dict(ref="PC-01", sent=self.today, expected=self.shift(2),
                 boxes="1", carrier="专车", qty0="2", qty1="4"), **fields))
        return self.case().data["shipments"][-1]["id"]

    def sign(self, ref, line, qty, kind="签收"):
        self.act(self.seller, "receipt", ref=ref, line=line, kind=kind, person="库管", date=self.today,
                 note="已核对", qty=qty)

    def test_authorized_operators_only(self):
        self.deny(self.reviewer, "delegate", **self.roles())
        self.technical()
        for actor in (self.seller, self.outside, self.admin, self.engineer):
            self.deny(actor, "delegate", **self.roles())
        self.deny(self.reviewer, "delegate", **dict(self.roles(), dispatcher=self.outside.id))
        self.act(self.reviewer, "delegate", **self.roles())
        self.deny(self.seller, "receiveProduction")
        self.deny(self.engineer, "step", step="下料")
        def assigned(a):
            return flow.assigned(self.db, core.wb.COMPANY, a)["orders"]
        self.assertEqual(assigned(self.outside), [])
        data = assigned(self.engineer)[0]
        self.assertEqual(data["work"]["ops"], ["receiveProduction"])
        for k in ("unitPrice", "address", "amount", "contractNumber", "finance"):
            self.assertNotIn(k, json.dumps(data))
        self.act(self.reviewer, "delegate", **dict(self.roles(), factory=self.seller.id, note="轮岗"))
        self.deny(self.engineer, "receiveProduction")
        self.assertEqual(assigned(self.engineer), [])

    def test_quality_rework(self):
        self.technical()
        self.factory()
        self.assertEqual(self.render()["stage"], "quality")
        self.deny(self.seller, "inspect", result="通过", note="合格")
        self.act(self.reviewer, "inspect", result="退回返工", step="焊接", note="补焊")
        self.assertEqual(self.render()["currentNode"], "焊接中")
        visible = flow.assigned(self.db, core.wb.COMPANY, self.engineer)["orders"][0]["work"]["production"]
        self.assertIn("补焊", visible["reworkNote"])
        self.assertNotIn("inspections", visible)
        self.deny(self.engineer, "step", step="装配")
        self.deny(self.seller, "ship")
        self.act(self.engineer, "step", step="焊接")
        self.act(self.engineer, "step", step="装配")
        self.act(self.reviewer, "inspect", result="通过", note="复检通过")
        self.assertEqual(self.render()["stage"], "delivery")
        self.assertNotIn("reworkNote", self.render()["work"]["production"])

    def test_batch_limits_and_history(self):
        self.technical()
        b = self.batch()
        self.deny(self.seller, "plan", **dict(b, qty1="5"))
        self.deny(self.seller, "plan", **dict(b, due=self.shift(15)))
        self.act(self.seller, "plan", **dict(b, qty1="2"))
        self.act(self.seller, "plan", **dict(b, qty0="", qty1="2", address="二号库"))
        self.deny(self.seller, "plan", **b)
        self.act(self.seller, "plan", **dict(b, qty1="2", ref="PC-01", due=self.shift(1), note="提前"))
        order = self.render()
        self.assertEqual(len(order["delivery"]["batches"]), 2)
        self.assertIsNone(order["delivery"].get("shipped"))
        self.assertIn("计划交期", order["work"]["events"][0]["changes"][0])
        self.assertEqual(len(order["work"]["risks"]), 2)

    def test_no_split_requires_full_quantities(self):
        self.ready(False)
        with self.assertRaises(core.wb.Problem):
            self.dispatch(qty1="3")
        self.dispatch()
        self.deny(self.seller, "ship")

    def test_partial_damage_replacement_exact_closure(self):
        self.ready()
        slip = self.dispatch()
        self.sign(slip, "0", "1")
        self.sign(slip, "0", "1", "运输损坏")
        self.sign(slip, "1", "4")
        with self.assertRaises(core.wb.Problem):
            self.sign(slip, "0", "1")
        record = self.render()
        self.assertEqual(record["stage"], "delivery")
        self.assertEqual(record["delivery"]["status"], "待核实交付异常")
        self.assertNotIn("ship", record["work"]["ops"])
        exception = record["delivery"]["shipments"][0]["receipts"][1]["id"]
        self.deny(self.seller, "replace", ref=exception, note="申请补发")
        self.act(self.reviewer, "replace", ref=exception, note="核实补发")
        self.deny(self.reviewer, "replace", ref=exception, note="再次补发")
        with self.assertRaises(core.wb.Problem):
            self.dispatch(qty0="2", qty1="")
        extra = self.dispatch(qty0="1", qty1="")
        self.assertEqual(self.render()["delivery"]["status"], "待签收")
        self.sign(extra, "0", "1")
        self.assertEqual(self.render()["stage"], "closed")
        self.assertFalse(self.render()["work"]["risks"])
        self.assertEqual(self.render()["delivery"]["filters"], [])
        self.deny(self.seller, "change", key="due", value=self.shift(20), note="更改")

    def test_delivery_filters_and_reminders_are_independent(self):
        self.ready()
        self.assertEqual(self.render()["delivery"]["filters"], ["ship"])
        slip = self.dispatch(qty0="1", qty1="2")
        self.assertCountEqual(self.render()["delivery"]["filters"], ["ship", "partial", "receipt"])
        self.sign(slip, "0", "1", "拒收")
        self.sign(slip, "1", "1", "运输损坏")
        order = self.render()
        self.assertCountEqual(order["delivery"]["filters"], ["ship", "partial", "receipt", "exception"])
        tasks = [r for r in order["work"]["todos"] if r["label"] == "交付异常"]
        self.assertEqual(len(set(t["uid"] for t in tasks)), 2)
        self.assertTrue(all(t["at"] and t["key"] == "execution." + slip for t in tasks))

    def test_partial_shipment_and_expiration(self):
        self.ready()
        slip = self.dispatch(qty1="2")
        self.deny(self.seller, "plan", **dict(self.batch(), ref="PC-01", qty1="1", note="调整"))
        with patch("order_work.today", return_value=self.shift(3)):
            self.assertEqual({r["kind"] for r in self.render()["work"]["risks"]}, {"签收超期", "交付逾期"})
        self.sign(slip, "1", "2")
        self.assertEqual(self.render()["delivery"]["shipments"][0]["remaining"]["1"], 0)

    def test_installments_and_reversal(self):
        for i in (2, 1):
            self.act(self.seller, "installment", due=self.shift(-i), money="3000", title="第%d期" % (3-i))
        self.deny(self.seller, "installment", due=self.today, money="4900.01", title="超额")
        payment = self.payload(self.seller, "payment", money="3100.11", number="HK-1", date=self.today)
        self.send(self.seller, payment)
        self.send(self.seller, payment)
        order = self.render()
        self.assertEqual(order["finance"]["paid"], 310011)
        self.assertEqual(order["finance"]["payments"][1]["unpaid"], 289989)
        self.assertEqual(len(order["work"]["risks"]), 1)
        ref = order["work"]["entries"][0]["id"]
        self.deny(self.seller, "reverse", ref=ref, note="登记错误")
        self.deny(self.reviewer, "reverse", ref=ref)
        self.act(self.reviewer, "reverse", ref=ref, note="登记错误")
        self.assertEqual(self.render()["finance"]["paid"], 0)
        self.deny(self.reviewer, "reverse", ref=ref, note="重复")
        self.assertEqual(self.case().data["entries"][0]["reversal"]["cents"], -310011)

    def test_invoice_independent_and_limited(self):
        for actor in (self.outside, self.admin, self.engineer):
            self.deny(actor, "invoice", money="10", date=self.today, number="X")
        for value in ("0", "-1", "12.345", "10900.01", "NaN"):
            self.deny(self.seller, "invoice", money=value, date=self.today, number="X")
        self.act(self.seller, "invoice", money="10", date=self.today, number="X")
        self.deny(self.seller, "invoice", money="10", date=self.today, number="x")
        self.act(self.seller, "invoice", money="10890", date=self.today, number="Y")
        self.assertEqual(self.render()["finance"]["invoiceStatus"], "已开票")
        self.assertEqual(self.render()["finance"]["paid"], 0)

    def test_contract_and_cases(self):
        self.act(self.seller, "signContract", date=self.today, note="合同盖章")
        self.deny(self.seller, "signContract", date=self.today, note="重复确认")
        self.act(self.seller, "complaint", title="门板", note="外观", due=self.today, severity="高")
        ref = self.case().data["cases"][0]["id"]
        self.deny(self.seller, "caseStep", ref=ref, move="客户确认关闭", note="跳过步骤")
        for move in ("受理", "提交验证", "退回处理", "提交验证", "客户确认关闭"):
            self.act(self.seller, "caseStep", ref=ref, move=move, note="客户记录")
        self.assertEqual(self.render()["work"]["cases"][0]["status"], "已关闭")
        self.assertFalse(self.render()["work"]["risks"])


    def test_source_signature_and_import_conflict(self):
        with self.db:
            core.wb.quote_flow.import_sales_orders(self.db, core.wb.COMPANY, {"schemaVersion":1, "orders":[
                {**self.source, "contract":{"signedOn":self.today}}]})
        self.assertEqual(self.render()["work"]["signature"]["date"], self.today)
        self.deny(self.seller, "signContract", date=self.today, note="重复")
        self.act(self.seller, "payment", number="P1", date=self.today, money="1.01")
        for value in ({"amountCents":50000}, {"cancelled":True}):
            with self.assertRaises(core.wb.Problem), self.db:
                core.wb.quote_flow.import_sales_orders(self.db, core.wb.COMPANY, {"schemaVersion":1, "orders":[
                    {**self.source, **value}]})
        self.assertEqual(self.render()["finance"]["paid"],101)

    def test_stale_writes_never_overallocate(self):
        self.technical()
        old = self.payload(self.seller, "plan", **self.batch())
        self.act(self.reviewer, "plan", **self.batch())
        with self.assertRaises(core.wb.Problem) as stale:
            self.send(self.seller, old)
        self.assertEqual(stale.exception.status, 409)
        self.assertEqual(len(self.render()["delivery"]["batches"]), 1)
        self.act(self.seller, "change", key="due", value=self.shift(1), note="提前")
        self.deny(self.reviewer, "acceptChange")
        self.assertEqual(self.case().values["due"],self.shift(10))

    def test_attachment_atomicity_and_restricted_projection(self):
        import base64
        self.technical()
        roles = dict(self.roles(), inspector=self.engineer.id, dispatcher=self.engineer.id)
        self.act(self.reviewer, "delegate", **roles)
        self.act(self.engineer, "receiveProduction")
        for step in flow.STEPS:
            self.act(self.engineer, "step", step=step)
        proof = dict(filename="检验.pdf", content=base64.b64encode(b"%PDF-evidence").decode())
        self.act(self.engineer, "inspect", result="通过", note="已核实", **proof)
        self.act(self.seller, "plan", **self.batch())
        params = dict(ref="PC-01",sent=self.today,expected=self.today,boxes="3",qty0="2",qty1="4",carrier="专车")
        self.deny(self.engineer, "ship", **params, filename="现场.png",content="aW52YWxpZA==")
        self.assertFalse(self.case().data.get("shipments"))
        self.act(self.engineer, "ship", **params, **dict(proof,filename="发货.pdf"))
        shipid = self.case().data["shipments"][0]["id"]
        self.act(self.seller, "receipt", ref=shipid, line="0", qty="1", person="库管", kind="签收",
                 date=self.today, **dict(proof,filename="回执.pdf"))
        view = flow.assigned(self.db, core.wb.COMPANY, self.engineer)["orders"][0]
        self.assertNotIn("receipts", view["delivery"]["shipments"][0])
        self.assertNotIn("inspections", view["work"]["production"])
        receipts = self.render()["delivery"]["shipments"][0]["receipts"]
        with self.assertRaises(core.wb.Problem):
            core.work.download(self.db, core.wb.COMPANY, self.engineer, receipts[0]["file"])
        self.assertEqual(core.work.download(self.db, core.wb.COMPANY, self.seller, receipts[0]["file"])[0], "回执.pdf")

    def test_overdue_work_and_backdating(self):
        self.technical()
        self.act(self.reviewer, "delegate", **dict(self.roles(), start=self.shift(-3), end=self.shift(-2)))
        self.assertIn("生产延期", [x["kind"] for x in self.render()["work"]["risks"]])
        self.act(self.engineer, "receiveProduction")
        self.deny(self.engineer, "step", step="下料")
        self.act(self.engineer, "step", step="下料", note="待料")
        self.deny(self.seller, "invoice", date=self.shift(1), number="K1", money="1.01")

    def test_same_measure_units_and_six_decimals(self):
        source = {**self.source,"lines":[dict(self.source["lines"][0], quantity=0.123456),
                                         dict(self.source["lines"][1], unit="台", quantity=0.2)]}
        with self.db:
            core.wb.quote_flow.import_sales_orders(self.db,core.wb.COMPANY,{"schemaVersion":1,"orders":[source]})
        self.technical()
        self.factory()
        self.act(self.reviewer, "inspect", result="通过", note="合格")
        self.deny(self.seller, "plan", **dict(self.batch(),qty0="0.1234561",qty1="0.2"))
        self.act(self.seller, "plan", **dict(self.batch(),qty0="0.123456",qty1="0.2"))
        ref = self.dispatch(qty0="0.123456",qty1="0.2")
        self.sign(ref,"0","0.123456")
        self.assertEqual(self.render()["delivery"]["shipped"],0.323456)
        self.assertEqual(self.render()["delivery"]["received"],0.123456)


if __name__ == "__main__":
    unittest.main()
