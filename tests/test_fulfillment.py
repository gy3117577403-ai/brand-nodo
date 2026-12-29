"""nodo · isolated production, deliveries and commercial records."""
import base64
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
    assign_factory_in_fixture = core.OrderWorkTest.assign_factory_in_fixture
    dispatch_technical = core.OrderWorkTest.dispatch_technical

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

    def technical(self, partial=True, approve_drawings=True):
        if partial:
            self.act(self.seller, "edit", fields={"batchesAllowed": "是"})
        self.act(self.seller, "edit", fields={"due": self.shift(10)})
        self.act(self.seller, "submit")
        self.act(self.reviewer, "approve")
        task = self.case().data["tasks"][0]["id"]
        self.dispatch_technical(task)
        self.act(self.engineer, "take", ref=task)
        self.act(self.engineer, "finish", ref=task, note="技术完成")
        if approve_drawings:
            self.act(self.tech_lead, "approveDrawings", note="图纸核对通过")

    def roles(self):
        return dict(factory=self.engineer.id, inspector=self.reviewer.id, dispatcher=self.seller.id,
                    start=self.today, end=self.shift(1), materialReadyOn=self.today)

    def batch(self):
        return dict(due=self.shift(2), address="一号库", contact="库管", qty0="2", qty1="4")

    def factory(self):
        self.act(self.reviewer, "delegate", **self.roles())
        self.deny(self.engineer, "receiveProduction")
        self.act(self.engineer, "receiveProduction", materialVerified="yes")
        for step in flow.STEPS:
            if step == "喷涂":
                self.act(self.engineer, "recordCoatingDispatch")
            self.act(self.engineer, "step", step=step)

    def ready(self, partial=True):
        self.technical(partial)
        self.factory()
        self.act(self.reviewer, "inspect", result="通过", note="合格")
        self.act(self.reviewer, "stock", stockedOn=self.today)
        self.act(self.seller, "plan", **self.batch())

    def dispatch(self, **fields):
        self.act(self.seller, "ship", **dict(dict(ref="PC-01", sent=self.today,
                 boxes="1", carrier="专车", waybill="TEST-"+str(len(self.case().data.get("shipments", []))+1),
                 qty0="2", qty1="4"), **fields))
        return self.case().data["shipments"][-1]["id"]

    def test_shipment_document_details_are_saved_and_invalid_loading_time_is_rejected(self):
        self.ready()
        fields = dict(supplier="测试供方", shippingContent="配电柜及附件", dispatchAddress="发货一号库",
                      dispatchContact="仓库值班台", shippingRequirements="请保持直立", loadingAt=self.today + "T09:15")
        self.deny(self.seller, "ship", ref="PC-01", sent=self.today, boxes="1", carrier="专车",
                  waybill="WB-001", qty0="2", qty1="4", loadingAt=self.today + "T25:15")
        self.assertFalse(self.case().data.get("shipments"))
        slip = self.dispatch(**fields)
        document = next(item for item in self.render()["delivery"]["shipments"] if item["id"] == slip)
        self.assertEqual({name: document[name] for name in fields}, fields)
        self.assertEqual((document["address"], document["contact"]), ("一号库", "库管"))

    def test_record_coating_dispatch_is_separate_from_completion(self):
        self.technical()
        self.act(self.reviewer, "delegate", **self.roles())
        self.act(self.engineer, "receiveProduction", materialVerified="yes")
        self.deny(self.engineer, "recordCoatingDispatch")
        for step in flow.STEPS[:2]:
            self.act(self.engineer, "step", step=step)
        self.deny(self.seller, "recordCoatingDispatch")
        self.act(self.engineer, "recordCoatingDispatch", note="已送喷涂")
        recorded = self.render()["work"]["production"]
        self.assertTrue(recorded["coatingDispatchedAt"])
        self.assertEqual([step["label"] for step in recorded["steps"]], list(flow.STEPS[:2]))
        self.deny(self.engineer, "recordCoatingDispatch")
        for step in flow.STEPS[2:]:
            self.act(self.engineer, "step", step=step)
        self.assertEqual(self.render()["work"]["production"]["coatingDispatchedAt"], recorded["coatingDispatchedAt"])
        self.act(self.reviewer, "inspect", result="退回返工", step="喷涂", note="补喷")
        self.assertNotIn("coatingDispatchedAt", self.render()["work"]["production"])
        self.assertTrue(any(event["title"] == "登记喷涂送出" for event in self.case().data["events"]))

    def test_production_quantities_are_recorded_for_the_confirmed_child_only(self):
        self.db.preview_fulfillment["planner"] = {self.engineer.username}
        self.act(self.seller, "confirmDelivery", due=self.shift(5), qty0="1", qty1="2")
        self.act(self.seller, "confirmDelivery", due=self.shift(7), qty1="1")
        self.act(self.seller, "submit")
        self.act(self.reviewer, "approve")
        for task in self.case().data["tasks"]:
            self.dispatch_technical(task["id"])
            self.act(self.engineer, "take", ref=task["id"])
            self.act(self.engineer, "finish", ref=task["id"], note="确认图纸")
        self.act(self.tech_lead, "approveDrawings")
        schedule = {"start": self.today, "end": self.shift(1), "materialReadyOn": self.today}
        self.deny(self.engineer, "scheduleProduction", **schedule, productionQty0_0="2")
        self.deny(self.engineer, "scheduleProduction", **schedule, productionQty2_1="1")
        self.act(self.engineer, "scheduleProduction", **schedule, productionQty0_0="1",
                 productionQty0_1="1", productionQty1_1="0")
        order = self.render()
        self.assertEqual(order["productionQuantities"], [1, 1])
        first, second, pending = order["deliveryCommitments"]["rows"]
        self.assertEqual(first["productionParts"], {"0": 1000000, "1": 1000000})
        self.assertEqual(second["productionParts"], {})
        self.assertFalse(pending["due"])
        self.act(self.seller, "confirmDelivery", due=self.shift(8), qty0="1")
        rows = {row["id"]: row for row in self.render()["deliveryCommitments"]["rows"]}
        later = next(row for row in rows.values() if row["due"] == self.shift(8))
        self.assertEqual(later["productionParts"], {})

    def test_department_queues_follow_completion_without_upstream_assignment(self):
        self.db.preview_fulfillment.update(planner={self.engineer.username}, factory={self.engineer.username},
                                           inspector={self.reviewer.username}, dispatcher={self.seller.username})
        def tasks(actor):
            return [order for order in flow.assigned(self.db, core.wb.COMPANY, actor)["orders"]
                    if order["work"]["ops"]]
        self.assertEqual(tasks(self.engineer), [])
        self.technical(approve_drawings=False)
        self.assertEqual(tasks(self.engineer), [])
        self.assertEqual(tasks(self.tech_lead)[0]["work"]["ops"], ["approveDrawings", "returnDrawings"])
        self.assertEqual(self.render()["currentNode"], "待技术主管审核图纸")
        self.deny(self.engineer, "approveDrawings")
        self.deny(self.tech_lead, "returnDrawings", note="")
        self.act(self.tech_lead, "returnDrawings", note="补充加工尺寸")
        self.assertEqual(tasks(self.tech_lead), [])
        task = self.case().data["tasks"][0]["id"]
        self.act(self.engineer, "finish", ref=task, note="更新加工尺寸")
        self.act(self.tech_lead, "approveDrawings", note="确认生产用图")
        self.assertEqual(tasks(self.engineer)[0]["work"]["ops"], ["scheduleProduction", "recordMaterials"])
        self.assertEqual(tasks(self.outside), [])
        self.assertEqual(tasks(self.reviewer), [])
        self.assertEqual(self.render()["currentNode"], "待安排生产计划")
        self.deny(self.reviewer, "scheduleProduction", start=self.today, end=self.shift(1))
        self.act(self.engineer, "scheduleProduction", start=self.today, end=self.shift(1), materialReadyOn=self.today)
        self.assertEqual(tasks(self.engineer)[0]["work"]["ops"], ["receiveProduction"])
        self.deny(self.engineer, "receiveProduction")
        self.act(self.engineer, "receiveProduction", materialVerified="yes")
        self.deny(self.engineer, "step", step="下料")
        for step in flow.STEPS:
            self.act(self.engineer, "step", step=step)
        self.assertEqual(tasks(self.engineer), [])
        self.assertEqual(tasks(self.reviewer)[0]["currentNode"], "待接收质检")
        self.assertEqual(tasks(self.seller), [])

        self.act(self.reviewer, "inspect", result="退回返工", step="装配", note="重装检验")
        self.assertEqual(tasks(self.engineer)[0]["work"]["ops"], ["step"])
        self.assertEqual(tasks(self.reviewer), [])
        self.act(self.engineer, "step", step="装配")
        self.act(self.reviewer, "inspect", result="通过", note="复检通过")
        self.assertEqual(self.render()["currentNode"], "待入库")
        self.act(self.reviewer, "stock", stockedOn=self.today)
        self.assertEqual(tasks(self.reviewer), [])
        self.assertEqual(tasks(self.seller)[0]["work"]["ops"], ["plan"])
        self.assertEqual(self.render()["currentNode"], "待发货")
        self.act(self.seller, "plan", **self.batch())
        self.dispatch(qty0="1", qty1="2")
        self.assertIn("ship", tasks(self.seller)[0]["work"]["ops"])
        self.assertNotIn("invoice", self.render()["work"]["ops"])
        self.dispatch(qty0="1", qty1="2")
        self.assertEqual(tasks(self.seller)[0]["work"]["ops"], ["recordArrival"])
        slip = self.case().data["shipments"][-1]["id"]
        self.act(self.seller, "recordArrival", ref=slip, arrivalStatus="已到货", arrivedOn=self.today)
        self.assertEqual(self.case().data["shipments"][-1]["arrivedOn"], self.today)
        self.assertIn("invoice", self.render()["work"]["ops"])
        self.act(self.seller, "invoice", date=self.today, number="AUTO-001", money="10900")
        self.assertNotIn("invoice", self.render()["work"]["ops"])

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
        self.deny(self.seller, "receiveQuality")
        self.act(self.reviewer, "receiveQuality")
        self.assertEqual(self.render()["currentNode"], "质检中")
        self.deny(self.reviewer, "receiveQuality")
        self.act(self.reviewer, "inspect", result="退回返工", step="焊接", note="补焊")
        self.assertEqual(self.render()["currentNode"], "焊接中")
        visible = flow.assigned(self.db, core.wb.COMPANY, self.engineer)["orders"][0]["work"]["production"]
        self.assertIn("补焊", visible["reworkNote"])
        self.assertNotIn("inspections", visible)
        self.deny(self.engineer, "step", step="装配")
        self.deny(self.seller, "ship")
        self.act(self.engineer, "step", step="焊接")
        self.deny(self.engineer, "step", step="装配")
        self.act(self.engineer, "step", step="喷涂")
        self.act(self.engineer, "step", step="装配")
        self.assertEqual(self.render()["currentNode"], "待接收质检")
        self.act(self.reviewer, "inspect", result="通过", note="复检通过")
        self.act(self.reviewer, "stock", stockedOn=self.today)
        ready = self.render()
        self.assertEqual((ready["stage"], ready["currentNode"], ready["currentOwner"]),
                         ("delivery", "待发货", self.seller.id))
        self.assertCountEqual(ready["delivery"]["filters"], ["plan", "ship"])
        self.assertIn("plan", ready["work"]["ops"])
        self.assertNotIn("reworkNote", ready["work"]["production"])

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
        self.assertIn("计划发货日期", order["work"]["events"][0]["changes"][0])
        self.assertEqual(len(order["work"]["risks"]), 2)

    def test_no_split_requires_full_quantities(self):
        self.ready(False)
        with self.assertRaises(core.wb.Problem):
            self.dispatch(qty1="3")
        self.dispatch()
        self.deny(self.seller, "ship")

    def test_dispatch_closes_order_without_receipt(self):
        self.ready()
        slip = self.dispatch()
        record = self.render()
        self.assertEqual(record["stage"], "closed")
        self.assertEqual(record["delivery"]["status"], "全部发货")
        self.assertFalse(record["work"]["risks"])
        self.assertEqual(record["delivery"]["filters"], [])
        self.assertNotIn("ship", record["work"]["ops"])
        self.assertIn("invoice", record["work"]["ops"])
        self.deny(self.seller, "receipt", ref=slip, line="0", kind="签收", qty="1")
        self.deny(self.reviewer, "replace", ref=slip, note="补发")
        self.deny(self.seller, "change", key="due", value=self.shift(20), note="更改")

    def test_delivery_filters_and_reminders_are_independent(self):
        self.ready()
        self.assertEqual(self.render()["delivery"]["filters"], ["ship"])
        self.dispatch(qty0="1", qty1="2")
        self.assertCountEqual(self.render()["delivery"]["filters"], ["ship", "partial"])
        order = self.render()
        self.assertFalse(order["delivery"]["complete"])
        self.assertFalse(any("签收" in row["label"] for row in order["work"]["todos"]))

    def test_partial_shipment_and_expiration(self):
        self.ready()
        self.dispatch(qty1="2")
        self.deny(self.seller, "plan", **dict(self.batch(), ref="PC-01", qty1="1", note="调整"))
        with patch("order_work.today", return_value=self.shift(3)):
            self.assertEqual({r["kind"] for r in self.render()["work"]["risks"]}, {"交付逾期"})
        self.dispatch(qty0="", qty1="2")
        self.assertTrue(self.render()["delivery"]["complete"])

    def test_installments_and_reversal(self):
        for i in (2, 1):
            self.act(self.seller, "installment", due=self.shift(-i), money="3000", title="第%d期" % (3-i))
        self.deny(self.seller, "installment", due=self.today, money="4900.01", title="超额")
        payment = self.payload(self.seller, "payment", money="3100.11", number="HK-1", date=self.today)
        self.send(self.seller, payment)
        self.send(self.seller, payment)
        order = self.render()
        finance = order["finance"]
        self.assertEqual(finance["paid"], 310011)
        self.assertEqual(finance["collectionStatus"], "部分收款")
        self.assertEqual(finance["overdueStatus"], "已逾期")
        first, second = finance["payments"]
        self.assertEqual((first["collectionStatus"], first["overdueStatus"], first["overdueDays"]), ("已收齐", "未逾期", 0))
        self.assertEqual((second["collectionStatus"], second["overdueStatus"], second["overdueDays"]), ("部分收款", "已逾期", 1))
        self.assertEqual(first["receiptNumbers"], ["HK-1"])
        self.assertEqual(second["receiptNumbers"], ["HK-1"])
        self.assertEqual(first["paidOn"], self.today)
        self.assertEqual(second["latestReceiptOn"], self.today)
        self.assertEqual(second["paidOn"], "")
        self.assertEqual(second["unpaid"], 289989)
        self.assertEqual(len(order["work"]["risks"]), 1)
        ref = order["work"]["entries"][0]["id"]
        self.deny(self.seller, "reverse", ref=ref, note="登记错误")
        self.deny(self.reviewer, "reverse", ref=ref)
        self.act(self.reviewer, "reverse", ref=ref, note="登记错误")
        reversed_finance = self.render()["finance"]
        self.assertEqual(reversed_finance["paid"], 0)
        self.assertEqual(reversed_finance["collectionStatus"], "未收款")
        self.assertEqual(reversed_finance["payments"][0]["receiptNumbers"], [])
        self.assertEqual(reversed_finance["payments"][0]["paidOn"], "")
        self.deny(self.reviewer, "reverse", ref=ref, note="重复")
        self.assertEqual(self.case().data["entries"][0]["reversal"]["cents"], -310011)

    def test_invoice_requires_all_products_shipped_and_full_balance(self):
        self.deny(self.seller, "invoice", money="10900", date=self.today, number="X")
        self.ready()
        self.assertNotIn("invoice", self.render()["work"]["ops"])
        self.dispatch(qty0="1", qty1="2")
        self.deny(self.seller, "invoice", money="10900", date=self.today, number="X")
        self.dispatch(qty0="1", qty1="2")
        for actor in (self.outside, self.admin, self.engineer):
            self.deny(actor, "invoice", money="10900", date=self.today, number="X")
        for value in ("0", "-1", "12.345", "10", "10900.01", "NaN"):
            self.deny(self.seller, "invoice", money=value, date=self.today, number="X")
        self.act(self.seller, "invoice", money="10900", date=self.today, number="X")
        self.deny(self.seller, "invoice", money="10900", date=self.today, number="x")
        self.assertEqual(self.render()["finance"]["invoiceStatus"], "已开票")
        self.assertEqual(self.render()["finance"]["paid"], 0)
        self.assertNotIn("invoice", self.render()["work"]["ops"])

    def test_invoice_selection_accepts_one_or_multiple_and_rolls_back_invalid_allocations(self):
        company = core.wb.COMPANY
        with self.db:
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.stage','closed') WHERE id=?",
                            (self.number,))
            for number, customer in (("PO-BATCH-A", self.case().values["customer"]), ("PO-ANOTHER", "另一客户")):
                self.db.execute("""INSERT INTO quote_sales_orders(company,id,version_id,confirmed_at,snapshot)
                    SELECT company,?,version_id,confirmed_at,json_set(snapshot,'$.customer',?)
                    FROM quote_sales_orders WHERE company=? AND id=?""", (number, customer, company, self.number))

        def case(number):
            return core.work.load(self.db, company, self.seller, number)

        def allocation(number, money):
            return {"id": number, "money": money, "version": case(number).version}

        def batch(*items, actor=None):
            return self.payload(actor or self.seller, "invoiceBatch", orders=list(items),
                                number="KP-共同", date=self.today)

        prior = case("PO-BATCH-A")
        prior.data["entries"] = [dict(id="KP-legacy", kind="invoice", number="KP-旧", date=self.today,
                                      by=self.reviewer.name, actor=self.reviewer.id, cents=200_000)]
        with self.db:
            core.work.save_case(prior)
        for invalid, status in (
            (batch(), 422),
            (batch(allocation(self.number, "5000")), 422),
            (batch(allocation(self.number, "10900"), allocation("PO-BATCH-A", "8900.01")), 422),
            (batch(allocation(self.number, "10900"), allocation("PO-BATCH-A", "5000")), 422),
            (batch(allocation(self.number, "10900"), allocation("PO-ANOTHER", "10900")), 409),
            (batch(allocation(self.number, "10900"), allocation(self.number, "10900")), 422),
            (batch(allocation(self.number, "10900"), {**allocation("PO-BATCH-A", "8900"), "version": "stale"}), 409),
            (batch(allocation(self.number, "10900"), allocation("PO-BATCH-A", "8900"), actor=self.outside), 404),
        ):
            with self.assertRaises(core.wb.Problem) as failure:
                self.send(self.outside if invalid["actor"] == self.outside.id else self.seller, invalid)
            self.assertEqual(failure.exception.status, status)
            self.assertEqual(flow.financial(case(self.number))["billed"], 0)
            self.assertEqual(flow.financial(case("PO-BATCH-A"))["billed"], 200_000)

        body = batch(allocation(self.number, "10900"), allocation("PO-BATCH-A", "8900"))
        self.send(self.seller, body)
        self.send(self.seller, body)
        first, = case(self.number).data["entries"]
        old, second = case("PO-BATCH-A").data["entries"]
        self.assertEqual((first["number"], second["number"]), ("KP-共同", "KP-共同"))
        self.assertEqual(first["batchId"], second["batchId"])
        self.assertEqual(flow.financial(case(self.number))["invoiceStatus"], "已开票")
        self.assertEqual(flow.financial(case("PO-BATCH-A"))["billed"], 1_090_000)
        self.assertEqual(flow.financial(case("PO-BATCH-A"))["invoiceStatus"], "已开票")
        self.assertNotIn("batchId", old)

        single = batch(allocation("PO-ANOTHER", "10900"))
        self.send(self.seller, single)
        self.send(self.seller, single)
        invoice, = case("PO-ANOTHER").data["entries"]
        self.assertEqual(invoice["number"], "KP-共同")
        self.assertNotIn("batchId", invoice)
        self.assertEqual(flow.financial(case("PO-ANOTHER"))["invoiceStatus"], "已开票")

    def test_reschedule_overdue_orders_directly_and_atomically(self):
        self.ready()
        self.dispatch(qty0="1", qty1="1")
        original_due = self.shift(-5)
        company = core.wb.COMPANY
        with self.db:
            self.db.execute("UPDATE order_work SET document=json_set(document,'$.fields.due',?) WHERE number=?",
                            (original_due, self.number))
            for number, due, stage in (
                ("PO-DUE-REVIEW", original_due, "sales"),
                ("PO-DUE-TODAY", self.today, "sales"),
                ("PO-DUE-COMPLETE", original_due, "sales"),
                ("PO-DUE-ARCHIVED", original_due, "closed"),
            ):
                self.db.execute("""INSERT INTO quote_sales_orders(company,id,version_id,confirmed_at,snapshot)
                    SELECT company,?,version_id,confirmed_at,json_set(snapshot,'$.due',?,'$.stage',?)
                    FROM quote_sales_orders WHERE company=? AND id=?""", (number, due, stage, company, self.number))
            self.db.execute("INSERT INTO order_work VALUES(?,?,?)",
                            (company, "PO-DUE-COMPLETE", json.dumps({"delivered": True})))

        def case(number):
            return core.work.load(self.db, company, self.seller, number)

        def entry(number):
            return {"id": number, "version": case(number).version}

        self.act(self.seller, "submit", id="PO-DUE-REVIEW", version=case("PO-DUE-REVIEW").version)
        first, second = entry(self.number), entry("PO-DUE-REVIEW")
        self.assertTrue(self.render()["work"]["canRescheduleDue"])
        self.assertEqual(len(self.render()["delivery"]["shipments"]), 1)

        for actor, orders, due, status in (
            (self.seller, [second, first], self.today, 409),
            (self.seller, [first, entry("PO-DUE-COMPLETE")], self.shift(12), 409),
            (self.seller, [first, entry("PO-DUE-ARCHIVED")], self.shift(12), 409),
            (self.seller, [first, {**second, "version": "stale"}], self.shift(12), 409),
            (self.seller, [first, first], self.shift(12), 422),
            (self.seller, [first, second], self.shift(-1), 422),
            (self.outside, [first, second], self.shift(12), 404),
            (self.engineer, [first, second], self.shift(12), 403),
        ):
            with self.subTest(orders=orders, due=due, actor=actor.id):
                with self.assertRaises(core.wb.Problem) as rejected:
                    self.act(actor, "rescheduleDue", orders=orders, due=due, note="客户确认延期")
                self.assertEqual(rejected.exception.status, status)
                self.assertEqual(case(self.number).values["due"], original_due)
                self.assertEqual(case("PO-DUE-REVIEW").values["due"], original_due)

        new_due = self.shift(12)
        body = self.payload(self.seller, "rescheduleDue", orders=[first, second], due=new_due, note="客户确认延期")
        self.send(self.seller, body)
        self.send(self.seller, body)
        for number in (self.number, "PO-DUE-REVIEW"):
            updated = case(number)
            self.assertEqual(updated.values["due"], new_due)
            events = [event for event in updated.data["events"] if event["title"] == "修改交货日期"]
            event, = events
            self.assertEqual(event["changes"], [["交货日期", original_due, new_due]])
            self.assertEqual((event["actor"], event["note"]), (self.seller.id, "客户确认延期"))
            self.assertFalse(updated.data.get("change"))
        rendered = self.render()
        self.assertFalse(rendered["work"]["overduePromise"])
        self.assertTrue(rendered["work"]["production"])
        self.assertEqual(rendered["delivery"]["batches"][0]["due"], self.shift(2))
        self.assertEqual(len(rendered["delivery"]["shipments"]), 1)
        reviewed = case("PO-DUE-REVIEW")
        self.assertEqual(reviewed.phase, "review")
        self.act(self.reviewer, "approve", id=reviewed.id, version=reviewed.version)

        for days in (30, 15):
            self.act(self.seller, "rescheduleDue", orders=[entry("PO-DUE-TODAY")], due=self.shift(days), note="客户确认")
            self.assertEqual(case("PO-DUE-TODAY").values["due"], self.shift(days))

    def test_reschedule_after_production_deadline_before_promise(self):
        self.technical()
        self.act(self.reviewer, "delegate", **dict(self.roles(), start=self.shift(-4), end=self.shift(-2), materialReadyOn=self.shift(-4)))
        order = self.render()
        self.assertFalse(order["work"]["overduePromise"])
        self.assertTrue(order["work"]["canRescheduleDue"])
        self.assertEqual([reason["kind"] for reason in order["work"]["dueOverdueReasons"]], ["生产延期"])
        due = self.shift(15)
        self.act(self.seller, "rescheduleDue", orders=[{"id": self.number, "version": self.case().version}],
                 due=due, note="生产环节延期")
        after = self.render()
        self.assertEqual(after["due"], due)
        self.assertEqual(after["work"]["production"]["end"], order["work"]["production"]["end"])
        self.assertTrue(any(risk["kind"] == "生产延期" for risk in after["work"]["risks"]))

    def test_reschedule_after_technical_deadline_before_promise(self):
        self.act(self.seller, "edit", fields={"due": self.shift(10), "deadline": self.shift(1)})
        self.act(self.seller, "submit")
        self.act(self.reviewer, "approve")
        as_of, due = self.shift(2), self.shift(12)
        with patch("order_work.today", return_value=as_of):
            order = self.render()
            self.assertFalse(order["work"]["overduePromise"])
            self.assertTrue(order["work"]["canRescheduleDue"])
            self.assertEqual([reason["kind"] for reason in order["work"]["dueOverdueReasons"]], ["技术延期"])
            self.act(self.seller, "rescheduleDue", orders=[{"id": self.number, "version": self.case().version}],
                     due=due, note="技术环节延期")
        self.assertEqual(self.render()["due"], due)

    def test_reschedule_keeps_partially_shipped_batch_and_its_warning(self):
        self.ready()
        self.dispatch(qty0="1", qty1="1")
        previous = self.shift(5)
        batch_due = self.shift(-2)
        with self.db:
            self.db.execute("""UPDATE order_work
                SET document=json_set(document,'$.fields.due',?,'$.plans[0].due',?) WHERE number=?""",
                            (previous, batch_due, self.number))
        before = self.render()
        self.assertFalse(before["work"]["overduePromise"])
        self.assertTrue(before["work"]["canRescheduleDue"])
        self.assertEqual([reason["kind"] for reason in before["work"]["dueOverdueReasons"]], ["发货批次逾期"])
        self.assertIn(("PC-01", batch_due), [
            (risk["ref"], risk["due"]) for risk in before["work"]["risks"] if risk["kind"] == "交付逾期"
        ])
        self.act(self.seller, "rescheduleDue", orders=[{"id": self.number, "version": self.case().version}],
                 due=self.shift(12), note="客户确认新的交货日期")
        after = self.render()
        self.assertEqual(after["due"], self.shift(12))
        self.assertFalse(after["work"]["overduePromise"])
        self.assertTrue(after["work"]["canRescheduleDue"])
        self.assertEqual(after["work"]["dueOverdueReasons"], [])
        self.assertEqual(after["delivery"]["batches"], before["delivery"]["batches"])
        self.assertEqual(after["delivery"]["shipments"], before["delivery"]["shipments"])
        self.assertEqual([(risk["ref"], risk["due"]) for risk in after["work"]["risks"] if risk["kind"] == "交付逾期"],
                         [("PC-01", batch_due)])
        self.dispatch(qty0="1", qty1="3")
        self.assertFalse(any(risk["kind"] == "交付逾期" for risk in self.render()["work"]["risks"]))

    def test_contract_and_cases(self):
        self.act(self.seller, "signContract", date=self.today, note="合同盖章")
        self.deny(self.seller, "signContract", date=self.today, note="重复确认")
        self.act(self.seller, "complaint", title="门板", note="外观", due=self.today, severity="高")
        opened = self.case().data["cases"][0]
        ref = opened["id"]
        self.assertTrue(opened["openedAt"])
        self.deny(self.seller, "caseStep", ref=ref, move="客户确认关闭", note="跳过步骤")
        common = dict(ref=ref, note="客户记录")
        verification = dict(verifyDepartment="技术", verifyPerson=self.engineer.id)
        self.act(self.seller, "caseStep", move="受理", **common)
        self.deny(self.seller, "caseStep", move="提交验证", **common)
        self.deny(self.seller, "caseStep", move="提交验证", **common,
                  verifyDepartment="技术", verifyPerson=self.outside.id)
        self.act(self.seller, "caseStep", move="提交验证", **common, **verification)
        def queue(actor):
            return flow.verification_inbox(self.db, core.wb.COMPANY, actor)

        self.assertEqual(queue(self.seller)["tasks"], [])
        self.assertEqual(queue(self.outside)["tasks"], [])
        [assigned] = queue(self.engineer)["tasks"]
        self.assertEqual(assigned["id"], ref)
        self.assertEqual(assigned["openedAt"], opened["openedAt"])
        self.assertEqual(assigned["verification"]["person"], self.engineer.id)
        for field in ("customer", "address", "finance", "file"):
            self.assertNotIn(field, assigned)
        self.deny(self.seller, "verifyComplaint", result="pass", **common)
        self.deny(self.outside, "verifyComplaint", result="pass", **common)
        self.deny(self.seller, "caseStep", move="客户确认关闭", **common)
        managed = queue(self.seller)["managedVersion"]
        self.act(self.engineer, "verifyComplaint", result="return", **common)
        returned = self.render()["work"]["cases"][0]
        self.assertEqual(returned["status"], "处理中")
        self.assertEqual(returned["owner"], self.seller.id)
        self.assertNotIn("verification", returned)
        self.assertEqual(queue(self.engineer)["tasks"], [])
        self.assertNotEqual(queue(self.seller)["managedVersion"], managed)
        self.act(self.seller, "caseStep", move="提交验证", **common, **verification)
        stale = self.payload(self.engineer, "verifyComplaint", result="pass", **common)
        self.act(self.seller, "caseStep", move="调整验证责任", **common,
                 responsibleDepartment="销售", verifyDepartment="销售", verifyPerson=self.reviewer.id)
        self.assertEqual(queue(self.engineer)["tasks"], [])
        self.assertEqual(queue(self.reviewer)["tasks"][0]["id"], ref)
        with self.assertRaises(core.wb.Problem):
            self.send(self.engineer, stale)
        self.deny(self.reviewer, "verifyComplaint", result="pass", **common)
        self.assertEqual(queue(self.seller)["notices"], [])
        confirmation = dict(confirmedBy="客户收货人", confirmedOn=self.today, confirmedVia="邮件")
        self.deny(self.seller, "verifyComplaint", result="pass", **common, **confirmation)
        self.deny(self.reviewer, "verifyComplaint", result="pass", **common,
                  **dict(confirmation, confirmedOn=self.shift(1)))
        body = self.payload(self.reviewer, "verifyComplaint", result="pass", **common, **confirmation)
        self.send(self.reviewer, body)
        self.send(self.reviewer, body)
        completed = self.render()["work"]["cases"][0]
        self.assertEqual(completed["status"], "已关闭")
        self.assertEqual(completed["verificationResult"]["by"], self.reviewer.id)
        self.assertEqual(sum(x["label"] == "客户确认，客诉结案" for x in completed["timeline"]), 1)
        self.assertEqual(completed["verificationResult"]["customer"]["contact"], "客户收货人")
        self.assertEqual(set(completed["closeCopy"]["departments"]), {"销售", "技术"})
        self.assertEqual(len(queue(self.seller)["notices"]), 1)
        self.assertEqual(queue(self.engineer)["notices"], queue(self.seller)["notices"])
        self.assertEqual(queue(self.outside)["notices"], [])
        self.assertEqual(queue(self.admin)["notices"], [])
        self.assertEqual(queue(self.reviewer)["tasks"], [])
        self.assertFalse(self.render()["work"]["risks"])

    def test_first_shipment_allows_invoice_approval_before_delivery_is_complete(self):
        self.deny(self.seller, "submitInvoiceApproval")
        self.ready()
        self.assertFalse(self.render()["delivery"]["hasShipped"])
        self.deny(self.seller, "submitInvoiceApproval")
        self.dispatch(qty0="1", qty1="2")
        shipped = self.render()
        self.assertTrue(shipped["delivery"]["hasShipped"])
        self.assertFalse(shipped["delivery"]["complete"])
        self.assertIn("submitInvoiceApproval", shipped["work"]["settlementActions"])
        self.assertNotIn("invoice", shipped["work"]["ops"])
        self.act(self.seller, "submitInvoiceApproval", note="请开票")
        pending = self.render()
        self.assertEqual(pending["work"]["invoiceApproval"]["state"], "pending")
        self.assertEqual(pending["finance"]["invoicedAmount"], 0)
        self.deny(self.seller, "approveInvoice")
        self.deny(self.outside, "approveInvoice")
        self.deny(self.seller, "invoice", money="10900", date=self.today, number="KP-PENDING")
        self.deny(self.reviewer, "returnInvoice")
        self.act(self.reviewer, "returnInvoice", note="补充发票说明")
        self.assertEqual(self.render()["work"]["invoiceApproval"]["state"], "returned")
        self.act(self.seller, "submitInvoiceApproval", note="已补充")
        self.act(self.reviewer, "approveInvoice")
        self.assertEqual(self.render()["work"]["invoiceApproval"]["state"], "approved")
        self.assertEqual(self.render()["finance"]["invoicedAmount"], 0)
        self.act(self.seller, "invoice", money="10900", date=self.today, number="KP-FINAL")
        self.assertIsNone(self.render()["work"]["invoiceApproval"])
        self.assertEqual(self.render()["finance"]["invoiceStatus"], "已开票")
        self.assertFalse(self.render()["delivery"]["complete"])
        self.dispatch(qty0="1", qty1="2")
        self.assertTrue(self.render()["delivery"]["complete"])

    def test_reconciliation_requires_permission_and_reopens_if_receipts_change(self):
        self.act(self.seller, "installment", money="200", due=self.shift(-1), title="第一期")
        self.act(self.seller, "payment", money="50", date=self.today, number="HK-01")
        plan = self.render()["finance"]["payments"][0]
        self.assertEqual(plan["reconciliationStatus"], "未核对")
        self.deny(self.engineer, "reconcilePaymentPlan", ref=plan["id"])
        self.act(self.seller, "reconcilePaymentPlan", ref=plan["id"])
        checked = self.render()["finance"]["payments"][0]
        self.assertEqual((checked["reconciliationStatus"], checked["collectionStatus"], checked["overdueStatus"]),
                         ("已核对", "部分收款", "已逾期"))
        self.act(self.seller, "payment", money="150", date=self.today, number="HK-02")
        checked = self.render()["finance"]["payments"][0]
        self.assertEqual((checked["reconciliationStatus"], checked["collectionStatus"]), ("待复核", "已收齐"))

    def test_archived_order_allows_invoice_registration_without_reopening(self):
        self.act(self.seller, "payment", money="10", date=self.today, number="HK-01")
        payment = self.case().data["entries"][0]["id"]
        order_id = self.case().id
        with self.db:
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.stage','closed') WHERE id=?",
                            (order_id,))
        self.deny(self.seller, "payment", money="10", date=self.today, number="HK-02")
        self.act(self.seller, "invoice", money="10900", date=self.today, number="KP-01")
        self.assertEqual(self.render()["finance"]["invoiceStatus"], "已开票")
        self.assertNotIn("invoice", self.render()["work"]["ops"])
        self.deny(self.reviewer, "reverse", ref=payment, note="归档")
        self.act(self.reviewer, "reverse", ref=self.case().data["entries"][1]["id"], note="票号核对")
        self.assertEqual(self.render()["stage"], "closed")
        self.assertEqual(self.render()["finance"]["invoiceStatus"], "待开票")

    def test_archived_order_shares_complaint_and_rectification_work(self):
        self.ready()
        self.dispatch()
        self.act(self.reviewer, "invoice", money="10900", number="KP-01", date=self.today)
        order = self.case()
        with self.db:
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.stage','closed') WHERE id=?",
                            (order.id,))
        self.act(self.seller, "complaint", title="发货标签", note="客户反馈", due=self.today, severity="中", channel="邮件")
        complaint_id = self.case().data["cases"][0]["id"]
        self.act(self.seller, "caseStep", ref=complaint_id, move="受理", note="开始核查")
        self.act(self.seller, "caseStep", ref=complaint_id, move="保存处理记录",
                 rootCause="引用旧版标签", responsibleDepartment="技术", measures="更新标签并复核")
        self.act(self.seller, "caseEvidence", ref=complaint_id, filename="邮件.pdf",
                 content=base64.b64encode(b"%PDF-case").decode())
        self.deny(self.seller, "issue", source="部门工作差错", deadline=self.shift(1), note="换标签",
                  issue="修正标签", complaintId="KS-INVALID")
        self.act(self.seller, "issue", source="部门工作差错", deadline=self.shift(1), note="换标签",
                 issue="修正标签", complaintId=complaint_id, person=self.engineer.id)
        task = self.case().data["tasks"][-1]
        self.assertEqual(task["complaintId"], complaint_id)
        self.assertTrue(any(item["task"]["id"] == task["id"] for item in core.work.factory_inbox(
            self.db, core.wb.COMPANY, self.engineer)["items"]))
        self.act(self.engineer, "take", ref=task["id"])
        self.act(self.engineer, "finish", ref=task["id"], note="标签已修改")
        self.act(self.seller, "verify", ref=task["id"], note="整改已确认")
        self.act(self.seller, "caseStep", ref=complaint_id, move="提交验证", note="请验证标签",
                 verifyDepartment="技术", verifyPerson=self.engineer.id)
        task, = flow.verification_inbox(self.db, core.wb.COMPANY, self.engineer)["tasks"]
        self.assertEqual(task["materials"][0]["name"], "邮件.pdf")
        self.assertEqual(task["rootCause"], "引用旧版标签")
        self.assertEqual(task["responsibleDepartment"], "技术")
        self.assertEqual(task["measures"], "更新标签并复核")
        self.assertEqual(task["channel"], "邮件")
        self.assertNotIn("timeline", task)
        file_id = task["materials"][0]["id"]
        self.assertEqual(core.work.download(self.db, core.wb.COMPANY, self.engineer, file_id)[0], "邮件.pdf")
        with self.assertRaises(core.wb.Problem):
            core.work.download(self.db, core.wb.COMPANY, self.outside, file_id)
        self.act(self.engineer, "verifyComplaint", ref=complaint_id, result="pass", note="实物已核对",
                 confirmedBy="客户收货人", confirmedOn=self.today, confirmedVia="电话")
        order = self.case()
        self.assertEqual(order.source["stage"], "closed")
        self.assertEqual(order.data["cases"][0]["rootCause"], "引用旧版标签")
        self.assertEqual(order.data["cases"][0]["status"], "已关闭")
        self.assertEqual(order.data["cases"][0]["closeCopy"]["departments"], ["销售", "技术", "生产", "质检", "发货", "财务"])
        for actor in (self.seller, self.reviewer, self.engineer):
            self.assertEqual(len(flow.case_notices(self.db, core.wb.COMPANY, actor)), 1)
        self.assertEqual(flow.case_notices(self.db, core.wb.COMPANY, self.outside), [])
        self.assertFalse(flow.verification_inbox(self.db, core.wb.COMPANY, self.engineer)["tasks"])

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
        self.technical()
        roles = dict(self.roles(), inspector=self.engineer.id, dispatcher=self.engineer.id)
        self.act(self.reviewer, "delegate", **roles)
        self.act(self.engineer, "receiveProduction", materialVerified="yes")
        for step in flow.STEPS:
            self.act(self.engineer, "step", step=step)
        proof = dict(filename="检验.pdf", content=base64.b64encode(b"%PDF-evidence").decode())
        self.act(self.engineer, "inspect", result="通过", note="已核实", **proof)
        self.act(self.engineer, "stock", stockedOn=self.today)
        self.act(self.seller, "plan", **self.batch())
        params = dict(ref="PC-01",sent=self.today,boxes="3",qty0="1",qty1="2",carrier="专车",waybill="WB-002")
        self.deny(self.engineer, "ship", **params, filename="现场.png",content="aW52YWxpZA==")
        self.assertFalse(self.case().data.get("shipments"))
        self.act(self.engineer, "ship", **params, **dict(proof,filename="发货.pdf"))
        view = flow.assigned(self.db, core.wb.COMPANY, self.engineer)["orders"][0]
        self.assertNotIn("receipts", view["delivery"]["shipments"][0])
        self.assertNotIn("inspections", view["work"]["production"])
        shipment = self.render()["delivery"]["shipments"][0]
        self.assertEqual(core.work.download(self.db, core.wb.COMPANY, self.seller, shipment["file"])[0], "发货.pdf")

    def test_overdue_work_and_backdating(self):
        self.technical()
        self.act(self.reviewer, "delegate", **dict(self.roles(), start=self.shift(-3), end=self.shift(-2), materialReadyOn=self.shift(-3)))
        self.assertIn("生产延期", [x["kind"] for x in self.render()["work"]["risks"]])
        self.act(self.engineer, "receiveProduction", materialVerified="yes")
        self.deny(self.engineer, "step", step="下料折弯")
        self.act(self.engineer, "step", step="下料折弯", note="待料")
        self.deny(self.seller, "invoice", date=self.shift(1), number="K1", money="1.01")

    def test_same_measure_units_and_six_decimals(self):
        source = {**self.source,"lines":[dict(self.source["lines"][0], quantity=0.123456),
                                         dict(self.source["lines"][1], unit="台", quantity=0.2)]}
        with self.db:
            core.wb.quote_flow.import_sales_orders(self.db,core.wb.COMPANY,{"schemaVersion":1,"orders":[source]})
        self.technical()
        self.factory()
        self.act(self.reviewer, "inspect", result="通过", note="合格")
        self.act(self.reviewer, "stock", stockedOn=self.today)
        self.deny(self.seller, "plan", **dict(self.batch(),qty0="0.1234561",qty1="0.2"))
        self.act(self.seller, "plan", **dict(self.batch(),qty0="0.123456",qty1="0.2"))
        self.dispatch(qty0="0.123456",qty1="0.2")
        self.assertEqual(self.render()["delivery"]["shipped"],0.323456)
        self.assertTrue(self.render()["delivery"]["complete"])


if __name__ == "__main__":
    unittest.main()
