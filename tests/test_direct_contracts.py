"""Direct contracts use isolated office sessions and an empty, temporary workspace."""
import base64
import json
from types import SimpleNamespace
from unittest.mock import patch
import unittest
from contextlib import closing
from io import BytesIO
from zipfile import ZipFile

import test_office_access as office


class DirectContracts(unittest.TestCase):
    setUpClass = classmethod(office.OfficeAccessTests.setUpClass.__func__)
    tearDownClass = classmethod(office.OfficeAccessTests.tearDownClass.__func__)
    login = office.OfficeAccessTests.login

    def create(self, client, data, status=201, **options):
        code, _, result = client.request("/api/contracts", data=data, route="sales-workspace", **options)
        self.assertEqual(code, status, result.decode())
        return json.loads(result)

    def visible(self, client):
        code, _, result = client.request("/api/contracts")
        self.assertEqual(code, 200)
        return {row["id"]: row for row in json.loads(result)["contracts"]}

    def test_direct_without_quote(self):
        seller = self.login("sales-a")
        data = dict(id="HT-001", customer="客户甲", project="柜体", amountCents=22002,
                    signedOn="2025-04-18", terms="验收后交付",
                    lines=[dict(name="柜体", unit="台", quantity=2, unitPriceCents=11001)])
        item = self.create(seller, data)["contract"]
        self.assertEqual(item["origin"], "direct")
        self.assertEqual(item["ownerName"], "sales-a")
        self.assertNotIn("sourceQuote", item)
        self.assertEqual(item["amount"], 220.02)
        self.assertEqual(item["lines"][0]["amountCents"], 22002)
        self.create(seller, dict(data, id="ht-001"), 409)
        self.assertEqual(self.visible(seller)["HT-001"], {**item, "canReview": False, "canSubmit": False})
        self.assertNotIn("HT-001", self.visible(self.login("sales-b")))
        with closing(office.wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM quote_sales_orders").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM quotes").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM office_audit WHERE action='提交直签合同审核' AND subject='HT-001'").fetchone()[0], 1)
            db.execute("INSERT INTO office_quote_reviewers SELECT id FROM office_accounts WHERE username='sales-b'")
        lead = self.login("sales-b")
        outside = self.login("sales-z")
        self.assertTrue(self.visible(lead)["HT-001"]["canReview"])
        self.assertNotIn("HT-001", self.visible(outside))

        def review(client, action, revision, expected=200, **details):
            status, _, body = client.request("/api/contracts/review", route="sales-workspace",
                data=dict(id="HT-001", action=action, revision=revision, **details))
            self.assertEqual(status, expected, body.decode())

        def dispatch(client, revision, expected=200):
            return client.request("/api/contracts/dispatch", route="sales-workspace",
                data=dict(id="HT-001", channel="wechat", recipient="客户项目经理", revision=revision))

        code, _, draft = seller.request("/api/contracts/export?id=HT-001")
        self.assertEqual(code, 200)
        with ZipFile(BytesIO(draft)) as file:
            xml = file.read("word/document.xml").decode()
            for value in ("设备销售合同（草稿）", "客户甲", "柜体", "HT-001", "220.02"):
                self.assertIn(value, xml)
        self.assertEqual(outside.request("/api/contracts/export?id=HT-001")[0], 404)
        self.assertEqual(dispatch(seller, 1)[0], 409)

        review(seller, "approve", 1, 403)
        review(outside, "approve", 1, 403)
        review(lead, "return", 1, 422)
        review(lead, "return", 1, note="补充条款")
        self.assertFalse(self.visible(lead)["HT-001"]["canReview"])
        self.assertTrue(self.visible(seller)["HT-001"]["canSubmit"])
        review(outside, "editTerms", 2, 403, terms="其他销售不能修改")
        review(seller, "editTerms", 2, terms="按约定日期发货")
        self.assertTrue(self.visible(seller)["HT-001"]["canSubmit"])
        self.assertFalse(self.visible(lead)["HT-001"]["canReview"])
        review(seller, "submit", 2, 409)
        review(seller, "submit", 3)
        self.assertTrue(self.visible(lead)["HT-001"]["canReview"])
        review(seller, "editTerms", 4, 409, terms="待审核期间锁定")
        review(lead, "approve", 1, 409)
        review(lead, "approve", 4)
        self.assertFalse(self.visible(lead)["HT-001"]["canReview"])
        self.assertEqual(self.visible(seller)["HT-001"]["status"], "已审核")
        self.assertEqual(self.visible(seller)["HT-001"]["terms"], "按约定日期发货")
        self.assertEqual(dispatch(lead, 5)[0], 403)
        self.assertEqual(dispatch(seller, 4)[0], 409)
        self.assertEqual(dispatch(seller, 5)[0], 200)
        self.assertEqual(dispatch(seller, 5)[0], 200)
        self.assertEqual(self.visible(seller)["HT-001"]["dispatch"]["recipient"], "客户项目经理")
        with closing(office.wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM office_audit WHERE action='登记合同发送' AND subject='HT-001'").fetchone()[0], 1)
        code, _, approved = seller.request("/api/contracts/export?id=HT-001")
        self.assertEqual(code, 200)
        with ZipFile(BytesIO(approved)) as file:
            xml = file.read("word/document.xml").decode()
            self.assertNotIn("设备销售合同（草稿）", xml)
            self.assertIn("按约定日期发货", xml)

    def test_validation_and_permissions(self):
        seller = self.login("sales-z")
        data = dict(customer="客户乙", project="外壳", amountCents=65000)
        for invalid in [dict(customer=" "), dict(project=""), dict(amountCents=0), dict(amountCents=True),
                        dict(lines=[dict(name="柜体", unit="台", quantity=2, unitPriceCents=11001)]),
                        dict(signedOn="2099-01-01"), dict(signedOn="2025-02-30"),
                        dict(owner="sales-a"), dict(sourceQuoteNumber="S00001"), dict(orderId="ABC")]:
            self.create(seller, {**data, **invalid}, 422)
        self.create(seller, data, 403, origin="http://other.invalid")
        self.create(self.login("eng-a"), data, 403)
        self.assertEqual(self.visible(seller), {})
        direct = self.create(seller, data)["contract"]
        self.assertTrue(direct["id"].startswith("HT-"))
        self.assertEqual(direct["status"], "待审核")
        self.assertEqual(direct["signedOn"], "")
        self.assertEqual(direct["amount"], 650)
        visible = self.visible(seller)[direct["id"]]
        preorder = visible.pop("preorderView")
        self.assertEqual(preorder["node"], "待审核")
        self.assertFalse(preorder["canGenerate"])
        self.assertEqual(visible, {**direct, "canReview": False, "canEditTerms": False, "canSubmit": False})


class ContractOrderLifecycle(unittest.TestCase):
    setUpClass = classmethod(office.OfficeAccessTests.setUpClass.__func__)
    tearDownClass = classmethod(office.OfficeAccessTests.tearDownClass.__func__)
    login = office.OfficeAccessTests.login
    create = DirectContracts.create
    visible = DirectContracts.visible

    def test_signature_and_funding_gate_one_order_and_contract_completion(self):
        seller = self.login("sales-a")
        with closing(office.wb.connect(self.path)) as db, db:
            db.execute("INSERT OR IGNORE INTO office_quote_reviewers SELECT id FROM office_accounts WHERE username='sales-b'")
        lead = self.login("sales-b")
        data = dict(customer="直签客户", project="柜体配套", amountCents=95000,
                    orderDue="2027-02-15", lines=[dict(name="柜体", unit="台", quantity=2, unitPriceCents=47500)])
        item = self.create(seller, data)["contract"]
        self.assertNotIn("sourceOrderId", item)
        contract = item["id"]
        self.assertTrue(contract.startswith("HT-"))
        self.assertEqual(self.create(seller, {**data, "id": "HT-MANUAL"}, 422)["error"], "直签合同编号由系统生成。")
        self.assertEqual(self.create(seller, {**data, "lines": []}, 422)["error"],
                         "填写交货日期时，请至少填写一项合同明细。")
        def action(client, step, revision, expected):
            status, _, body = client.request("/api/contracts/review", route="sales-workspace",
                data=dict(id=contract, action=step, revision=revision))
            self.assertEqual(status, expected, body.decode())
            return json.loads(body)
        def stage(client, step, revision, expected=200, **details):
            code, _, body = client.request("/api/contracts/preorder", route="sales-workspace",
                data=dict(id=contract, action=step, revision=revision, **details))
            self.assertEqual(code, expected, body.decode())
            return json.loads(body)

        approved = action(lead, "approve", 1, 200)["contract"]
        self.assertNotIn("sourceOrderId", approved)
        stage(seller, "generateOrder", 0, 409)
        stage(seller, "attachSignature", 0, signedOn="2025-02-15",
              file={"name":"fixture.pdf", "content":base64.b64encode(b"%PDF-1.7 fixture").decode()})
        stage(seller, "checkSignature", 1, 403)
        stage(lead, "checkSignature", 1)
        stage(seller, "generateOrder", 2, 409)
        credit = dict(amountCents=95000, validUntil="2099-02-15")
        stage(seller, "requestCredit", 2, note="合同授信测试", **credit)
        stage(lead, "approveCredit", 3, 403, **credit)
        # The fixture has no personnel directory. Grant this isolated reviewer only the credit action.
        def finance(handler, db):
            db.staff_policy = SimpleNamespace(units={}, grants=lambda area, op, resource:
                handler.principal.name == "sales-b" and area == "回款与开票" and op == "审批授信")
        with patch.object(office.wb.Handler, "set_contract_staff_policy", finance):
            stage(lead, "approveCredit", 3, **credit)
        order = stage(seller, "generateOrder", 4)["orderId"]
        self.assertEqual(stage(seller, "generateOrder", 4), dict(id=contract, orderId=order, reused=True))
        self.assertRegex(order, r"^PO-\d{5}$")
        action(lead,"approve",1,409)
        code, _, body = seller.request("/api/quote-flow/orders")
        self.assertEqual(code,200)
        document, = [item for item in json.loads(body)["orders"] if item["id"] == order]
        self.assertEqual((document["contractNumber"], document["due"], document["amount"]),
                         (contract, "2027-02-15", 950))
        self.assertEqual(document["sourceQuote"], {})
        self.assertEqual(document["origin"], "direct-contract")
        self.assertEqual(document["lines"][0]["quantity"], 2)
        self.assertEqual(document["work"]["phase"], "draft")
        self.assertEqual(self.visible(seller)[contract]["relatedOrder"]["id"], order)
        action(seller,"complete",2,409)
        with closing(office.wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM quote_sales_orders WHERE direct_contract=?", (contract,)).fetchone()[0],1)
            self.assertEqual(db.execute("SELECT count(*) FROM quote_sales_orders WHERE direct_contract=? AND version_id IS NULL", (contract,)).fetchone()[0],1)
            db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.stage','closed') WHERE id=?", (order,))
        self.assertTrue(self.visible(seller)[contract]["canComplete"])
        action(seller,"complete",2,200)
        archived = self.visible(seller)[contract]
        self.assertEqual(archived["status"],"已完成")
        self.assertEqual(archived["orderIds"],[order])
        self.assertTrue(archived["completedAt"])

if __name__ == "__main__":
    unittest.main()
