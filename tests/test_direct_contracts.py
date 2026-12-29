"""Direct contracts use isolated office sessions and an empty, temporary workspace."""
import base64
import json
from types import SimpleNamespace
import unittest
from uuid import uuid4
from contextlib import closing
from io import BytesIO
from zipfile import ZipFile
from unittest.mock import patch

import test_office_access as office
from selection_fixture import drawing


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

    def preorder(self, client, contract, action, revision, expected=200, **fields):
        status, _, result = client.request("/api/contracts/preorder", route="sales-workspace",
                                           data=dict(id=contract, action=action, revision=revision, **fields))
        self.assertEqual(status, expected, result.decode())
        return json.loads(result)

    def test_direct_order_without_documents_and_retry(self):
        endpoint = "/api/quote-flow/orders/direct"
        seller = self.login("sales-a")
        data = dict(requestId=str(uuid4()), customer="直接下单测试客户", type="外部", due="",
                    notes="交期等客户确认", lines=[dict(name="板件", unit="件", quantity=2, unitPriceCents=8000,
                                                        specification="300 × 350", note="注明方向")])

        def create(client, payload, expected):
            status, _, body = client.request(endpoint, route="sales-workspace", data=payload)
            self.assertEqual(status, expected, body.decode())
            return json.loads(body)

        create(self.login("eng-a"), data, 403)
        create(seller, dict(data, type="钣金"), 422)
        order = create(seller, data, 201)["id"]
        self.assertEqual(create(seller, data, 200)["id"], order)
        create(seller, dict(data, notes="请求内容改动"), 409)
        code, _, body = seller.request("/api/quote-flow/orders")
        self.assertEqual(code, 200, body.decode())
        saved, = [row for row in json.loads(body)["orders"] if row["id"] == order]
        self.assertEqual((saved["origin"], saved["type"], saved["due"], saved["amount"], saved["sourceQuote"]),
                         ("direct-order", "外部", "", 160, {}))
        self.assertFalse(saved.get("contractNumber"))
        self.assertEqual(saved["lines"][0]["note"], "注明方向")

    def test_direct_contract_uses_product_name_and_template_terms(self):
        seller = self.login("sales-a")
        data = dict(customer="合同模板测试客户", amountCents=20000, orderDue="2027-01-15",
                    clauseTerms={"quality": "双方确认的图纸", "payment": "验收完成后结算"},
                    lines=[dict(name="机柜", unit="台", quantity=1, unitPriceCents=20000, note="带安装板")])
        contract = self.create(seller, data)["contract"]
        loaded = self.visible(seller)[contract["id"]]
        self.assertEqual((loaded["project"], loaded["clauseTerms"], loaded["lines"][0]["note"]),
                         ("机柜", data["clauseTerms"], "带安装板"))
        self.assertEqual(loaded["signedOn"], "")

    def test_selection_customer_contract_and_signed_copy_are_separate(self):
        seller = self.login("sales-a")
        pdf = ("客户合同.pdf", "application/pdf", b"%PDF-1.4\n%%EOF")
        with closing(office.wb.connect(self.path)) as db, db:
            owner = db.execute("SELECT id FROM office_accounts WHERE username='sales-a'").fetchone()[0]
            item, created = office.wb.contracts.create_direct(
                db, office.wb.COMPANY, owner, "sales-a",
                dict(customer="客户", amountCents=36000, lines=[
                    dict(name="机柜", unit="台", quantity=1, unitPriceCents=36000)]),
                selection_id=str(uuid4()), order_type="外部", customer_pdf=pdf)
        self.assertTrue(created)
        contract = item["id"]
        self.assertEqual(item["template"], "customer")
        self.assertEqual(item["customerTemplate"], {"name": pdf[0], "size": len(pdf[2])})
        for action in ("setPrepayment", "recordPayment"):
            error = self.preorder(seller, contract, action, 0, 422, amountCents=100000)
            self.assertIn("360.00", error["error"])
        signed = drawing()
        self.preorder(seller, contract, "attachSignature", 0, signedOn="2025-04-18",
                      file={"name": "签章.pdf", "content": base64.b64encode(signed).decode()})
        loaded = self.visible(seller)[contract]
        self.assertEqual(loaded["preorderView"]["signature"]["name"], "签章.pdf")
        self.assertFalse(loaded["preorderView"]["authorized"])
        for kind, expected in (("customer-template", pdf[2]), ("signature-file", signed)):
            uri = "/api/contracts/" + kind + "?id=" + contract
            self.assertEqual(seller.request(uri)[2], expected)
            self.assertNotEqual(self.login("eng-a").request(uri)[0], 200)

    def test_company_template_downloads_original_for_sales(self):
        endpoint = "/api/contracts/company-template"
        self.assertEqual(office.Client(self.origin).request(endpoint)[0], 401)
        self.assertEqual(self.login("eng-a").request(endpoint)[0], 403)
        code, headers, body = self.login("sales-a").request(endpoint)
        self.assertEqual(code, 200)
        self.assertEqual(headers["Content-Type"], office.wb.contract_sheet.MIME)
        self.assertTrue(headers["Content-Disposition"].startswith("attachment;"))
        self.assertEqual(body, office.wb.contract_sheet.TEMPLATE.read_bytes())

    def test_direct_without_quote(self):
        seller = self.login("sales-a")
        request = str(uuid4())
        def reserve(client, expected=200):
            code, _, result = client.request("/api/contracts/direct-number", route="sales-workspace", data={"requestId":request})
            self.assertEqual(code, expected, result.decode())
            return json.loads(result)
        contract = reserve(seller)["number"]
        self.assertRegex(contract, r"^HT-\d{8}-[0-9A-F]{8}$")
        self.assertEqual(reserve(seller)["number"], contract)
        reserve(self.login("eng-a"), 403)
        data = dict(requestId=request, customer="客户甲", project="柜体", amountCents=22002,
                    terms="验收后交付",
                    lines=[dict(name="柜体", unit="台", quantity=2, unitPriceCents=11001)])
        self.create(self.login("sales-b"), data, 409)
        self.create(seller, dict(data, id="HT-MANUAL"), 422)
        item = self.create(seller, data)["contract"]
        self.assertEqual(item["id"], contract)
        self.assertEqual(item["origin"], "direct")
        self.assertEqual(item["ownerName"], "sales-a")
        self.assertNotIn("sourceQuote", item)
        self.assertEqual(item["amount"], 220.02)
        self.assertEqual(item["lines"][0]["amountCents"], 22002)
        self.assertEqual(self.create(seller, data, 200)["contract"]["id"], contract)
        self.create(seller, dict(data, project="替换项目"), 409)
        visible = self.visible(seller)[contract]
        self.assertEqual({key: visible[key] for key in item}, item)
        self.assertFalse(visible["canReview"] or visible["canSubmit"] or visible["preorderView"]["canGenerate"])
        self.assertNotIn(contract, self.visible(self.login("sales-b")))
        with closing(office.wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM quote_sales_orders WHERE direct_contract=?", (contract,)).fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM quotes").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT count(*) FROM office_audit WHERE action='提交直签合同审核' AND subject=?", (contract,)).fetchone()[0], 1)
            db.execute("INSERT INTO office_quote_reviewers SELECT id FROM office_accounts WHERE username='sales-b'")
        lead = self.login("sales-b")
        outside = self.login("sales-z")
        self.assertTrue(self.visible(lead)[contract]["canReview"])
        self.assertNotIn(contract, self.visible(outside))

        def review(client, action, revision, expected=200, **details):
            status, _, body = client.request("/api/contracts/review", route="sales-workspace",
                data=dict(id=contract, action=action, revision=revision, **details))
            self.assertEqual(status, expected, body.decode())
            return json.loads(body)

        def dispatch(client, revision, expected=200):
            return client.request("/api/contracts/dispatch", route="sales-workspace",
                data=dict(id=contract, channel="wechat", recipient="客户项目经理", revision=revision))

        code, _, draft = seller.request("/api/contracts/export?id=" + contract)
        self.assertEqual(code, 200)
        with ZipFile(BytesIO(draft)) as file:
            xml = file.read("word/document.xml").decode()
            for value in ("机柜购销合同（草稿）", "客户甲", "柜体", contract, "220.02", "贰佰贰拾元零贰分"):
                self.assertIn(value, xml)
        self.assertEqual(outside.request("/api/contracts/export?id=" + contract)[0], 404)
        self.assertEqual(dispatch(seller, 1)[0], 409)

        review(seller, "approve", 1, 403)
        review(outside, "approve", 1, 403)
        review(lead, "return", 1, 422)
        review(lead, "return", 1, note="补充条款")
        self.assertFalse(self.visible(lead)[contract]["canReview"])
        self.assertTrue(self.visible(seller)[contract]["canSubmit"])
        review(outside, "editTerms", 2, 403, terms="其他销售不能修改")
        review(seller, "editTerms", 2, terms="按约定日期发货")
        self.assertTrue(self.visible(seller)[contract]["canSubmit"])
        self.assertFalse(self.visible(lead)[contract]["canReview"])
        review(seller, "submit", 2, 409)
        review(seller, "submit", 3)
        self.assertTrue(self.visible(lead)[contract]["canReview"])
        review(seller, "editTerms", 4, 409, terms="待审核期间锁定")
        review(lead, "approve", 1, 409)
        review(lead, "approve", 4)
        self.assertFalse(self.visible(lead)[contract]["canReview"])
        self.assertEqual(self.visible(seller)[contract]["status"], "已审核")
        self.assertEqual(self.visible(seller)[contract]["terms"], "按约定日期发货")
        self.assertEqual(dispatch(lead, 5)[0], 403)
        self.assertEqual(dispatch(seller, 4)[0], 409)
        self.assertEqual(dispatch(seller, 5)[0], 200)
        self.assertEqual(dispatch(seller, 5)[0], 200)
        self.assertEqual(self.visible(seller)[contract]["dispatch"]["recipient"], "客户项目经理")
        signature = {"name": "双方签章.pdf", "content": base64.b64encode(drawing()).decode()}
        self.preorder(seller, contract, "attachSignature", 0, signedOn="2025-04-18", file=signature)
        self.preorder(seller, contract, "checkSignature", 1, 403)
        self.preorder(lead, contract, "checkSignature", 1)
        self.assertEqual(self.visible(seller)[contract]["signedOn"], "2025-04-18")
        self.assertEqual(outside.request("/api/contracts/signature-file?id=" + contract)[0], 404)
        self.assertEqual(seller.request("/api/contracts/signature-file?id=" + contract)[2], drawing())
        with closing(office.wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM office_audit WHERE action='登记合同发送' AND subject=?", (contract,)).fetchone()[0], 1)
            self.assertEqual(db.execute("SELECT count(*) FROM office_audit WHERE action='核验合同签章件' AND subject=?", (contract,)).fetchone()[0], 1)
        code, _, approved = seller.request("/api/contracts/export?id=" + contract)
        self.assertEqual(code, 200)
        with ZipFile(BytesIO(approved)) as file:
            xml = file.read("word/document.xml").decode()
            self.assertIn("机柜购销合同", xml)
            self.assertNotIn("（草稿）", xml)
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
        work = self.visible(seller)[direct["id"]]["preorderView"]
        self.assertEqual(work["node"], "待审核")
        self.assertFalse(work["canGenerate"])
        lines = [{"name": "柜体", "unit": "台", "quantity": 2, "unitPriceCents": 32500}]
        self.preorder(seller, direct["id"], "enterOrderLines", 0, 422, lines=[{**lines[0], "quantity": 1}])
        self.preorder(seller, direct["id"], "enterOrderLines", 0, lines=lines)
        self.assertEqual(self.visible(seller)[direct["id"]]["preorderView"]["node"], "待提交审核")


class ContractOrderLifecycle(unittest.TestCase):
    setUpClass = classmethod(office.OfficeAccessTests.setUpClass.__func__)
    tearDownClass = classmethod(office.OfficeAccessTests.tearDownClass.__func__)
    login = office.OfficeAccessTests.login
    create = DirectContracts.create
    visible = DirectContracts.visible
    preorder = DirectContracts.preorder

    def test_only_owner_resolves_legacy_receipts_without_double_counting(self):
        seller = self.login("sales-a")
        other = self.login("sales-b")
        contract = self.create(seller, dict(customer="收款测试", project="柜体", amountCents=20000))["contract"]["id"]
        fields = dict(amountCents=12000, receivedOn="2025-04-18", reference="LEGACY-01")
        self.preorder(seller, contract, "requestPayment", 0, 409, **fields)
        with closing(office.wb.connect(self.path)) as db, db:
            doc = json.loads(db.execute("SELECT snapshot FROM contract_documents WHERE id=?", (contract,)).fetchone()[0])
            doc["preorder"] = {"revision": 3, "requiredCents": 20000, "payments": [
                dict(id=key, state="pending", amountCents=12000, receivedOn="2025-04-18")
                for key in ("old", "duplicate")]}
            db.execute("UPDATE contract_documents SET snapshot=? WHERE id=?", (json.dumps(doc), contract))
        view = self.visible(seller)[contract]["preorderView"]
        self.assertTrue(view["canConfirmPayments"])
        self.assertEqual(view["fundingStatus"], "待负责人确认收款")
        self.assertEqual(view["receivedCents"], 0)
        with patch.object(office.wb.contracts, "preorder_money_permission", return_value=True):
            for action in ("confirmPayment", "returnPayment"):
                self.preorder(other, contract, action, 3, 403, paymentId="old", **fields)
        self.preorder(seller, contract, "confirmPayment", 3, paymentId="old", **fields)
        self.preorder(seller, contract, "confirmPayment", 4, 409, paymentId="old", **fields)
        self.preorder(seller, contract, "returnPayment", 4, paymentId="duplicate", note="重复登记")
        view = self.visible(seller)[contract]["preorderView"]
        self.assertEqual(view["fundingStatus"], "待负责人登记收款")
        self.assertEqual(view["receivedCents"], 12000)
        self.assertFalse(view["funded"])
        self.preorder(seller, contract, "recordPayment", 5, amountCents=8000, receivedOn="2025-04-18", reference="LEGACY-02")
        view = self.visible(seller)[contract]["preorderView"]
        self.assertEqual(view["fundingStatus"], "已通过")
        self.assertEqual(view["receivedCents"], 20000)
        self.assertTrue(view["funded"])
        self.assertFalse(view["canGenerate"])

    def test_bad_pdf_cannot_replace_a_signature_or_release_legacy_order(self):
        owner = self.login("sales-a")
        contract = self.create(owner, dict(customer="签章校验", amountCents=20000, orderDue="2099-01-01",
            lines=[dict(name="柜体", unit="台", quantity=1, unitPriceCents=20000)]))["contract"]["id"]

        def upload(raw, expected):
            self.preorder(owner, contract, "attachSignature", 1, expected, signedOn="2025-04-18",
                          file={"name": "签章.pdf", "content": base64.b64encode(raw).decode()})

        self.preorder(owner, contract, "recordPayment", 0, amountCents=20000,
                      receivedOn="2025-04-18", reference="PDF-01")
        for bad in (drawing()[:9], b"%PDF-1.4\
%%EOF", drawing()[:-100] + b"%%EOF"):
            upload(bad, 422)
        self.preorder(owner, contract, "generateOrder", 1, 409)
        upload(drawing(), 200)
        self.preorder(owner, contract, "attachSignature", 2, 422, signedOn="2025-04-18",
                      file={"name": "坏文件.pdf", "content": "JVBERi0xLjQK"})
        self.assertEqual(owner.request("/api/contracts/signature-file?id=" + contract)[2], drawing())
        with closing(office.wb.connect(self.path)) as db, db:
            db.execute("UPDATE contract_signature_files SET content=? WHERE contract_id=?", (drawing()[:9], contract))
            db.execute("""UPDATE contract_documents SET snapshot=json_remove(snapshot,
                          '$.preorder.signature.validatedBytes') WHERE id=?""", (contract,))
        self.assertFalse(self.visible(owner)[contract]["preorderView"]["signatureCurrent"])
        self.preorder(owner, contract, "generateOrder", 2, 409)

    def test_owner_can_resign_returned_order_without_reopening_payments(self):
        owner = self.login("sales-a")
        with closing(office.wb.connect(self.path)) as db, db:
            db.execute("INSERT OR IGNORE INTO office_quote_reviewers SELECT id FROM office_accounts WHERE username='sales-b'")
        lead = self.login("sales-b")
        contract = self.create(owner, dict(customer="已转单补签", amountCents=20000, orderDue="2099-01-01",
            lines=[dict(name="柜体", unit="台", quantity=1, unitPriceCents=20000)]))["contract"]["id"]

        def review(actor, action, revision, expected=200, **details):
            code, _, body = actor.request("/api/contracts/review", route="sales-workspace",
                data=dict(id=contract, action=action, revision=revision, **details))
            self.assertEqual(code, expected, body.decode())

        def sign(actor, revision, expected, pdf):
            self.preorder(actor, contract, "attachSignature", revision, expected, signedOn="2025-04-18",
                          file={"name": "双方签章.pdf", "content": base64.b64encode(pdf).decode()})

        sign(owner, 0, 200, drawing())
        self.preorder(owner, contract, "recordPayment", 1, amountCents=20000,
                      receivedOn="2025-04-18", reference="RESIGN-01")
        order = self.preorder(owner, contract, "generateOrder", 2)["orderId"]
        review(lead, "return", 1, note="请修改条款")
        review(owner, "editTerms", 2, terms="补充交付约定")
        review(owner, "submit", 3)
        view = self.visible(owner)[contract]["preorderView"]
        self.assertTrue(view["needsResign"] and view["canAttachSignature"])
        self.assertFalse(view["canConfirmPayments"] or view["canGenerate"])
        review(lead, "approve", 4, 409)
        sign(lead, 3, 403, drawing())
        self.preorder(owner, contract, "recordPayment", 3, 409, amountCents=1,
                      receivedOn="2025-04-18", reference="RESIGN-02")
        sign(owner, 3, 422, drawing()[:9])
        updated = drawing("C3")
        sign(owner, 3, 200, updated)
        self.assertEqual(owner.request("/api/contracts/signature-file?id=" + contract)[2], updated)
        view = self.visible(owner)[contract]["preorderView"]
        self.assertTrue(view["signatureCurrent"])
        self.assertFalse(view["needsResign"] or view["canAttachSignature"])
        self.assertEqual(view["receivedCents"], 20000)
        review(lead, "approve", 4)
        self.preorder(lead, contract, "checkSignature", 4)
        self.assertEqual(self.preorder(owner, contract, "generateOrder", 2)["orderId"], order)
        self.assertEqual(self.visible(owner)[contract]["orderIds"], [order])
        with closing(office.wb.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM contract_signature_files WHERE contract_id=?",
                                        (contract,)).fetchone()[0], 2)

    def test_missing_signature_file_blocks_paid_contract_order(self):
        seller = self.login("sales-a")
        contract = self.create(seller, dict(customer="签章测试", amountCents=20000, orderDue="2099-01-01",
            lines=[dict(name="柜体", unit="台", quantity=1, unitPriceCents=20000)]))["contract"]["id"]
        self.preorder(seller, contract, "attachSignature", 0, signedOn="2025-04-18",
                      file={"name": "签章.pdf", "content": base64.b64encode(drawing()).decode()})
        self.preorder(seller, contract, "recordPayment", 1, amountCents=20000,
                      receivedOn="2025-04-18", reference="SIGNED-01")
        self.assertTrue(self.visible(seller)[contract]["preorderView"]["canGenerate"])
        with closing(office.wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("DELETE FROM contract_signature_files WHERE contract_id=?", (contract,)).rowcount, 1)
        view = self.visible(seller)[contract]["preorderView"]
        self.assertTrue(view["funded"])
        self.assertFalse(view["signatureCurrent"])
        self.assertFalse(view["canGenerate"])
        self.preorder(seller, contract, "generateOrder", 2, 409)

    def test_signed_paid_contract_does_not_wait_for_or_grant_review(self):
        seller = self.login("sales-a")
        other = self.login("sales-b")
        item = self.create(seller, dict(customer="原合同客户", amountCents=20000, orderDue="2099-01-01",
            lines=[dict(name="柜体", unit="台", quantity=1, unitPriceCents=20000)]))["contract"]
        contract = item["id"]
        signature = dict(signedOn="2025-04-18", file={"name": "签章.pdf", "content": base64.b64encode(drawing()).decode()})
        self.preorder(seller, contract, "attachSignature", 0, **signature)
        self.preorder(seller, contract, "setPrepayment", 1, amountCents=12000)
        self.preorder(seller, contract, "recordPayment", 2, amountCents=11999, receivedOn="2025-04-18", reference="R-1")
        self.assertFalse(self.visible(seller)[contract]["preorderView"]["signatureCurrent"])
        self.preorder(seller, contract, "attachSignature", 3, **signature)
        self.preorder(seller, contract, "generateOrder", 4, 409)
        self.preorder(seller, contract, "recordPayment", 4, amountCents=1, receivedOn="2025-04-18", reference="R-2")
        current = self.visible(seller)[contract]
        self.assertEqual(current["review"]["state"], "draft")
        self.assertTrue(current["preorderView"]["canGenerate"])
        self.assertFalse(current["preorderView"]["authorized"])
        self.preorder(other, contract, "generateOrder", 5, 403)
        order = self.preorder(seller, contract, "generateOrder", 5)["orderId"]
        self.assertEqual(self.preorder(seller, contract, "generateOrder", 5)["orderId"], order)
        self.assertEqual(self.visible(seller)[contract]["review"]["state"], "draft")

    def test_signature_and_payment_release_hold_but_require_manual_order(self):
        seller = self.login("sales-a")
        with closing(office.wb.connect(self.path)) as db, db:
            db.execute("INSERT OR IGNORE INTO office_quote_reviewers SELECT id FROM office_accounts WHERE username='sales-b'")
        lead = self.login("sales-b")
        data = dict(customer="直签客户", project="柜体配套", amountCents=95000,
                    orderDue="2027-02-15", lines=[dict(name="柜体", unit="台", quantity=2, unitPriceCents=47500)])
        item = self.create(seller, data)["contract"]
        contract = item["id"]
        self.assertNotIn("sourceOrderId", item)
        self.assertEqual(self.create(seller, {**data, "lines": []}, 422)["error"],
                         "填写交货日期时，请至少填写一项合同明细。")
        def action(client, step, revision, expected, **details):
            status, _, body = client.request("/api/contracts/review", route="sales-workspace",
                data=dict(id=contract, action=step, revision=revision, **details))
            self.assertEqual(status, expected, body.decode())
            return json.loads(body)
        self.preorder(seller, contract, "generateOrder", 0, 409)
        file = {"name": "双方签章.pdf", "content": base64.b64encode(drawing()).decode()}
        self.preorder(seller, contract, "attachSignature", 0, signedOn="2025-04-18", file=file)
        self.preorder(seller, contract, "holdOrder", 1, note="等待客户通知", nextOn="2099-01-01")
        self.assertEqual(self.visible(seller)[contract]["preorderView"]["node"], "暂缓下单")
        action(lead, "approve", 1, 200)
        self.preorder(lead, contract, "checkSignature", 2)
        self.preorder(seller, contract, "setPrepayment", 3, amountCents=45000)
        action(seller, "submit", 3, 200)
        action(lead, "approve", 4, 200)
        self.assertFalse(self.visible(seller)[contract]["preorderView"]["authorized"])
        self.preorder(seller, contract, "attachSignature", 4, signedOn="2025-04-18", file=file)
        self.preorder(lead, contract, "checkSignature", 5)
        fields = dict(amountCents=45000, receivedOn="2025-04-18", reference="BANK-FIXTURE-01")
        with patch.object(office.wb.contracts, "preorder_money_permission", return_value=True):
            self.assertFalse(self.visible(lead)[contract]["preorderView"]["canConfirmPayments"])
            self.preorder(lead, contract, "recordPayment", 6, 403, **fields)
        self.preorder(seller, contract, "recordPayment", 6, **fields)
        self.preorder(seller, contract, "recordPayment", 6, 409, **fields)
        self.preorder(seller, contract, "recordPayment", 7, 409, **{**fields, "reference": " bank-fixture-01 "})
        self.preorder(seller, contract, "recordPayment", 7, 422, **{**fields, "amountCents": 50001})
        self.preorder(seller, contract, "recordPayment", 7, 422, **{**fields, "receivedOn": "2099-01-01"})
        ready = self.visible(seller)[contract]["preorderView"]
        self.assertEqual(ready["receivedCents"], 45000)
        self.assertEqual([p["state"] for p in ready["payments"]], ["confirmed"])
        self.assertTrue(ready["canGenerate"])
        self.assertIsNone(ready["hold"])
        self.assertFalse(ready["canHold"])
        with closing(office.wb.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM quote_sales_orders WHERE direct_contract=?", (contract,)).fetchone()[0], 0)
        self.preorder(seller, contract, "holdOrder", 7, 409, note="等通知", nextOn="2099-01-01")
        order = self.preorder(seller, contract, "generateOrder", 7)["orderId"]
        self.assertEqual(self.preorder(seller, contract, "generateOrder", 7)["orderId"], order)
        self.assertRegex(order, r"^PO-\d{5}$")

        code, _, body = seller.request("/api/quote-flow/orders")
        self.assertEqual(code,200)
        document, = [item for item in json.loads(body)["orders"] if item["id"] == order]
        self.assertEqual((document["contractNumber"], document["due"], document["amount"]),
                         (contract, "2027-02-15", 950))
        self.assertEqual(document["sourceQuote"], {})
        self.assertEqual(document["origin"], "direct-contract")
        self.assertEqual(document["lines"][0]["quantity"], 2)
        self.assertEqual(document["work"]["phase"], "review")
        self.assertEqual(document["work"]["round"], 1)
        self.assertNotIn("submit", document["work"]["actions"])
        self.assertNotIn("approve", document["work"]["actions"])
        self.assertEqual(self.visible(seller)[contract]["relatedOrder"]["id"], order)
        action(seller, "complete", 5, 409)
        with closing(office.wb.connect(self.path)) as db, db:
            self.assertEqual(db.execute("SELECT count(*) FROM quote_sales_orders WHERE direct_contract=?", (contract,)).fetchone()[0],1)
            self.assertEqual(db.execute("SELECT count(*) FROM quote_sales_orders WHERE direct_contract=? AND version_id IS NULL", (contract,)).fetchone()[0],1)
            self.assertEqual(db.execute("SELECT json_extract(snapshot,'$.contractNumber') FROM quote_sales_orders WHERE id=?",
                                        (order,)).fetchone()[0], contract)
            db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.stage','closed') WHERE id=?", (order,))
        self.assertTrue(self.visible(seller)[contract]["canComplete"])
        action(seller,"complete",5,200)
        archived = self.visible(seller)[contract]
        self.assertEqual(archived["status"],"已完成")
        self.assertEqual(archived["orderIds"],[order])
        self.assertTrue(archived["completedAt"])

if __name__ == "__main__":
    unittest.main()
