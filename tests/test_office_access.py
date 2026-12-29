import base64
import hashlib
import json
import os
import tempfile
import threading
import unittest
import uuid
from contextlib import closing
from http.cookiejar import CookieJar
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, Request, build_opener

from selection_fixture import QUOTE, fixture, wb


PASSWORD = "temporary-office-pass"
NEW_PASSWORD = "replacement-office-pass"
BASE = "/api/selection"
PRICE_BASE = wb.price_library.BASE


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Client:
    def __init__(self, origin):
        self.origin = origin
        self.cookies = CookieJar()
        self.opener = build_opener(HTTPCookieProcessor(self.cookies), NoRedirect())

    def request(self, path, *, form=None, data=None, route=None, method=None, origin=None, headers=None):
        headers = dict(headers or {})
        payload = None
        if form is not None:
            payload = urlencode(form).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        if data is not None:
            payload = json.dumps(data).encode()
            headers.update({"Content-Type": "application/json", "X-NODO-Request": route})
        if payload is not None:
            headers["Origin"] = self.origin if origin is None else origin
        request = Request(self.origin + path, data=payload, headers=headers, method=method)
        try:
            result = self.opener.open(request, timeout=10)
        except HTTPError as error:
            result = error
        with result:
            return result.code, result.headers, result.read()


class OfficeAccessTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.path = Path(cls.temp.name) / "office.sqlite3"
        wb.init(cls.path)
        with closing(wb.connect(cls.path)) as db, db:
            for name, role, team in (
                ("sales-a", "sales", "office"), ("sales-b", "sales", "office"), ("sales-z", "sales", "other"),
                ("eng-a", "engineering", "office"), ("eng-b", "engineering", "office"),
                ("cost-a", "costing", "office"), ("cost-z", "costing", "other"),
                ("login-a", "sales", "office"),
            ):
                wb.accounts.create(db, name, name, role, team, False, PASSWORD, "test")
            db.execute("UPDATE office_accounts SET temporary=0 WHERE username!='login-a'")
        cls.service = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        cls.origin = "http://127.0.0.1:" + str(cls.service.server_port)
        cls.service.role = "sales"
        cls.service.office_origin = cls.origin
        cls.service.origins = {cls.origin}
        cls.service.login_attempts = wb.accounts.LoginAttempts()
        cls.service.auth_slots = wb.BoundedSemaphore(4)
        cls.service.db_path = cls.path
        cls.service.price_assets = cls.service.price_covers = None
        cls.service.price_viewer = None
        cls.thread = threading.Thread(target=cls.service.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.service.shutdown()
        cls.service.server_close()
        cls.thread.join()
        cls.temp.cleanup()

    def login(self, username):
        client = Client(self.origin)
        status, response, _ = client.request("/login", form={"username": username, "password": PASSWORD})
        self.assertEqual(status, 303)
        self.assertIn("HttpOnly", response["Set-Cookie"])
        return client

    def json(self, client, path, **kwargs):
        code, _, body = client.request(path, **kwargs)
        self.assertEqual(code, 200, body.decode(errors="replace"))
        return json.loads(body)

    def test_login_first_password_and_revocation(self):
        anonymous = Client(self.origin)
        self.assertEqual(anonymous.request("/")[1]["Location"], "/login")
        self.assertEqual(anonymous.request(BASE + "/quotes")[0], 401)
        self.assertEqual(anonymous.request("/login", form={"username": "login-a", "password": PASSWORD},
                                           origin="http://127.0.0.1:80")[0], 403)
        client = self.login("login-a")
        self.assertEqual(client.request("/")[1]["Location"], "/account/password")
        self.assertEqual(client.request(BASE + "/quotes")[0], 403)
        old_cookie = next(iter(client.cookies)).value
        code, _, _ = client.request("/account/password", form={
            "password": PASSWORD, "new_password": NEW_PASSWORD, "confirmation": NEW_PASSWORD,
        })
        self.assertEqual(code, 303)
        self.assertIn(b'"role":"sales"', client.request("/")[2])
        with closing(wb.connect(self.path)) as db:
            self.assertIsNone(wb.accounts.session_account(db, old_cookie))
        self.assertEqual(client.request("/logout", form={})[0], 303)
        self.assertEqual(client.request(BASE + "/quotes")[0], 401)
        self.assertEqual(client.request("/login", form={"username": "login-a", "password": NEW_PASSWORD})[0], 303)
        with closing(wb.connect(self.path)) as db, db:
            row = wb.accounts.find(db, "login-a")
            db.execute("UPDATE office_accounts SET active=0 WHERE id=?", (row["id"],))
            wb.accounts.revoke(db, row["id"])
        self.assertEqual(client.request(BASE + "/quotes")[0], 401)

    def test_password_entry_uses_user_selected_lengths(self):
        username = "eng-password"
        short_password = "271"
        long_password = "测试密语+ &%=office-" * 320
        with closing(wb.connect(self.path)) as db, db:
            wb.accounts.create(db, username, username, "engineering", "office", False, short_password, "test")

        client = Client(self.origin)
        self.assertNotIn(b'maxlength="128"', client.request("/login")[2])
        self.assertEqual(client.request("/login", form={"username": username, "password": ""})[0], 401)
        code, headers, _ = client.request("/login", form={"username": username, "password": short_password})
        self.assertEqual(code, 303)
        self.assertEqual(headers["Location"], "/account/password")

        code, _, body = client.request("/account/password")
        self.assertEqual(code, 200)
        self.assertNotIn(b"minlength=", body)
        self.assertNotIn(b"maxlength=", body)
        for invalid_password, confirmation in (("", ""), (long_password, short_password)):
            code, _, _ = client.request("/account/password", form={
                "password": short_password, "new_password": invalid_password, "confirmation": confirmation,
            })
            self.assertEqual(code, 422)
        code, _, _ = client.request("/account/password", form={
            "password": short_password, "new_password": long_password, "confirmation": long_password,
        })
        self.assertEqual(code, 303)
        self.assertEqual(client.request("/logout", form={})[0], 303)
        code, headers, _ = client.request("/login", form={"username": username, "password": long_password})
        self.assertEqual(code, 303)
        self.assertEqual(headers["Location"], "/")
        self.assertIn(b'"role":"engineering"', client.request("/")[2])

    def test_customer_and_quote_scope_with_complete_handoff(self):
        sales, peer = self.login("sales-a"), self.login("sales-b")
        engineer, eng_peer = self.login("eng-a"), self.login("eng-b")
        costing, other = self.login("cost-a"), self.login("cost-z")
        self.assertIn("核算收件".encode(), costing.request("/")[2])
        self.assertIn(b'"role":"engineering"', engineer.request("/")[2])
        self.assertEqual(costing.request("/api/customers")[0], 403)
        self.assertEqual(engineer.request(BASE + "/quotes")[0], 403)
        self.assertEqual(costing.request("/api/price-library", data={}, route="prices")[0], 403)
        self.assertFalse(self.json(costing, "/api/price-library")["canMaintain"])
        self.assertFalse(self.json(engineer, PRICE_BASE + "?kind=sheet")["canMaintain"])
        customer_id = str(uuid.uuid4())
        customer = {"id": customer_id, "name": "虚构联调客户"}
        self.json(sales, "/api/customers", data=customer, route="customers")
        self.assertEqual(self.json(peer, "/api/customers"), [])
        self.assertEqual(peer.request("/api/customers/" + customer_id)[0], 404)
        self.assertEqual(peer.request("/api/customers", data=customer, route="customers")[0], 404)
        with closing(wb.connect(self.path)) as db:
            principal = wb.accounts.account(wb.accounts.find(db, "sales-a"))
        with closing(wb.connect(self.path, principal=principal)) as db, db:
            header, uploads = fixture()
            header.update(ownerId=principal.id, customerId=customer_id)
            doc = wb.register(db, header, uploads)
        quote_path = BASE + "/quotes/" + QUOTE
        line = doc["lines"][0]
        original = line["files"][0]["id"]
        file_path = BASE + "/files/" + original
        self.assertEqual(sales.request(file_path)[0], 200)
        self.assertEqual(peer.request(quote_path)[0], 404)
        # A shared active PDF is readable without giving the peer access to the quote.
        self.assertEqual(peer.request(file_path)[0], 200)
        self.assertEqual(peer.request(file_path)[2], sales.request(file_path)[2])
        cad_path = BASE + "/files/" + doc["lines"][1]["files"][0]["id"]
        self.assertEqual(peer.request(cad_path)[0], 404)
        self.assertEqual(engineer.request(file_path)[0], 403)
        self.assertEqual(Client(self.origin).request(file_path)[0], 401)
        with closing(wb.connect(self.path)) as db, db:
            prior = str(uuid.uuid4())
            db.execute("""INSERT INTO files(id,quote_id,line_id,meta,content)
                        SELECT ?,quote_id,line_id,json_set(meta,'$.id',?,'$.supersededBy',id),content
                        FROM files WHERE id=?""", (prior, prior, original))
        self.assertEqual(peer.request(BASE + "/files/" + prior)[0], 404)
        self.assertEqual(sales.request(BASE + "/files/" + prior)[0], 200)
        self.assertEqual(costing.request(file_path)[0], 404)
        line = self.json(sales, quote_path + "/lines/" + line["key"], method="PUT", route="selection", data={
            "status": "confirmed", "revision": line["revision"],
            "fields": {"kind": "other", "model": "S-100", "quantity": "2", "unit": "台",
                       "requirements": "核对安装孔位。", "evidence": {}},
        })["lines"][0]
        task_info = self.json(sales, "/api/engineering", route="engineering", data={
            "quoteId": QUOTE, "lineId": line["key"], "revision": line["revision"],
            "fileId": original, "note": "核对图纸孔位", "due": "2027-01-02",
        })["lines"][0]["engineering"]
        task_path = "/api/engineering/" + task_info["id"]
        transferred_file = task_path + "/files/" + original
        self.assertEqual(engineer.request(transferred_file)[0], 200)
        claim = self.json(engineer, task_path + "/claim", route="engineering", data={"version": task_info["version"]})
        self.assertTrue(claim["assignedToMe"])
        peer_task = self.json(eng_peer, "/api/engineering")["tasks"][0]
        self.assertTrue(peer_task["restricted"])
        self.assertNotIn("original", peer_task)
        self.assertEqual(eng_peer.request(transferred_file)[0], 404)
        complete = {"version": claim["version"], "note": "图纸尺寸和孔位已核对。"}
        self.assertEqual(eng_peer.request(task_path + "/complete", route="engineering", data=complete)[0], 409)
        self.assertEqual(self.json(engineer, task_path + "/complete", route="engineering", data=complete)["state"], "done")
        current = self.json(sales, quote_path)["lines"][0]
        self.json(sales, quote_path + "/submit", route="selection",
                  data={"lines": [{"key": current["key"], "revision": current["revision"]}]})
        receipts = self.json(costing, BASE + "/inbox")
        self.assertEqual(receipts[0]["technicalReview"]["assignee"], "eng-a")
        self.assertEqual(costing.request(file_path)[0], 200)
        self.assertEqual(self.json(peer, BASE + "/inbox"), [])
        self.assertEqual(self.json(other, BASE + "/inbox"), [])
        self.assertEqual(other.request(file_path)[0], 404)


    def test_rate_libraries_are_read_only_for_engineering_and_maintained_by_sales(self):
        with closing(wb.connect(self.path)) as db, db:
            wb.accounts.create(db, "cost-prices", "核算资料员", "costing", "office", True, PASSWORD, "test")
            db.execute("UPDATE office_accounts SET temporary=0 WHERE username='cost-prices'")

        sales, engineer, costing = (self.login(name) for name in ("sales-a", "eng-a", "cost-prices"))
        rate_specs = {
            "sheet": {"category": "冷轧板", "code": "SPCC", "thicknessMm": "1.2"},
            "coating": {"code": "RAL7035", "name": "浅灰", "specification": "平光", "effectiveFrom": "2027-01-01"},
            "packaging": {"name": "纸护角", "unit": "套", "effectiveFrom": "2027-01-01"},
        }
        sales_page = sales.request("/project-workbench.html?view=prices")[2]
        self.assertIn(b'"role":"sales"', sales_page)

        for kind, details in rate_specs.items():
            with self.subTest(kind=kind):
                catalog = PRICE_BASE + "?kind=" + kind
                request = {"kind": kind, "price": "6.70", "basis": "参考价", "note": "样品询价", "details": details}
                self.assertEqual(engineer.request(PRICE_BASE, data=request, route="prices")[0], 403)
                self.assertEqual(costing.request(PRICE_BASE, data=request, route="prices")[0], 403)
                status, _, body = sales.request(PRICE_BASE, data=request, route="prices")
                self.assertEqual(status, 201, body)
                item = json.loads(body)
                self.assertTrue(item["editable"])
                self.assertTrue(self.json(sales, catalog)["canMaintain"])
                record = PRICE_BASE + "/" + item["id"]
                patch = {"revision": item["revision"], "price": "7.85", "basis": "参考价", "note": "样品第二次询价"}
                for client in (engineer, costing):
                    listing = self.json(client, catalog)
                    visible = next(row for row in listing["items"] if row["id"] == item["id"])
                    self.assertFalse(listing["canMaintain"])
                    self.assertFalse(visible["editable"])
                    self.assertEqual(visible["price"], item["price"])
                    self.assertEqual(client.request(record, data=patch, route="prices", method="PUT")[0], 403)
                    self.assertEqual(client.request(record + "/archive", data=patch, route="prices")[0], 403)
                updated = self.json(sales, record, data=patch, route="prices", method="PUT")
                self.assertEqual((updated["revision"], updated["price"]), (item["revision"] + 1, "7.8500"))
                visible = next(row for row in self.json(engineer, catalog)["items"] if row["id"] == item["id"])
                self.assertEqual(visible["price"], "7.8500")
                self.json(sales, record + "/archive", data={"revision": updated["revision"]}, route="prices")
                self.assertNotIn(item["id"], {row["id"] for row in self.json(engineer, catalog)["items"]})

    def test_sales_can_edit_existing_accessory_and_auxiliary_prices_with_models(self):
        assets = self.path.parent / "office-price-assets"
        (assets / "meshes").mkdir(parents=True)
        (assets / "thumbnails").mkdir()
        items = []
        for kind, name, code, unit, price in (
            ("accessory", "线槽安装座", "AT-9001", "件", "3.50"),
            ("auxiliary", "箱体密封条", "AU-9001", "米", None),
        ):
            asset = kind + "-9001-v1"
            (assets / "meshes" / (asset + ".json")).write_text("{}", encoding="utf-8")
            (assets / "thumbnails" / (asset + ".png")).write_bytes(b"preview")
            items.append({
                "id": kind + "-rate-9001", "kind": kind, "name": name, "code": code, "unit": unit,
                "price": price, "basis": "参考价", "selectable": True, "version": 1,
                "asset": asset, "thumbnail": True, "mesh": True, "modelStatus": "available",
            })
        source = self.path.with_name("office-price-models.json")
        source.write_text(json.dumps({"company": "nodo", "items": items}), encoding="utf-8")
        with closing(wb.connect(self.path)) as db, db:
            wb.price_library.import_snapshot(db, "nodo", source, assets=assets)
            wb.accounts.create(db, "cost-models", "核算资料员", "costing", "office", True, PASSWORD, "test")
            db.execute("UPDATE office_accounts SET temporary=0 WHERE username='cost-models'")

        sales, engineer, costing, maintainer = (self.login(name) for name in ("sales-a", "eng-a", "cost-a", "cost-models"))
        with patch.object(self.service, "price_assets", assets):
            for source_item in items:
                kind, key = source_item["kind"], source_item["id"]
                with self.subTest(kind=kind):
                    catalog = PRICE_BASE + "?kind=" + kind
                    path = PRICE_BASE + "/" + key
                    listing = self.json(sales, catalog)
                    self.assertTrue(listing["canMaintain"])
                    self.assertFalse(listing["canReadHistory"])
                    item = next(row for row in listing["items"] if row["id"] == key)
                    self.assertTrue(item["editable"])
                    self.assertEqual(item["price"], "3.5000" if kind == "accessory" else None)
                    self.assertEqual(sales.request(item["meshUrl"])[0], 200)
                    self.assertEqual(sales.request(item["imageUrl"])[0], 200)
                    self.assertEqual(sales.request(path + "/history")[0], 403)

                    technical = self.json(engineer, catalog)
                    model = next(row for row in technical["items"] if row["id"] == key)
                    self.assertFalse(technical["canMaintain"])
                    self.assertIsNone(model["price"])
                    self.assertEqual(engineer.request(model["meshUrl"])[0], 200)
                    self.assertEqual(costing.request(item["meshUrl"])[0], 403)
                    self.assertTrue(self.json(maintainer, catalog)["canMaintain"])

                    change = {"revision": item["revision"], "price": "5.2501", "basis": "业务价", "note": "供应价档",
                              "details": {"specification": "核对安装规格"}}
                    for read_only in (engineer, costing):
                        self.assertEqual(read_only.request(path, data=change, route="prices", method="PUT")[0], 403)
                    updated = self.json(sales, path, data=change, route="prices", method="PUT")
                    self.assertEqual((updated["revision"], updated["price"], updated["basis"], updated["note"]),
                                     (item["revision"] + 1, "5.2501", "业务价", "供应价档"))
                    self.assertEqual(updated["specification"], "核对安装规格")
                    for key in ("code", "unit", "version", "meshUrl", "imageUrl"):
                        self.assertEqual(updated[key], item[key])
                    self.assertEqual(sales.request(path, data=change, route="prices", method="PUT")[0], 409)
                    self.assertEqual(sales.request(path + "/archive", data={"revision": updated["revision"]},
                                                   route="prices")[0], 403)
                    self.assertEqual(sales.request(PRICE_BASE, data={**change, "kind": kind}, route="prices")[0], 422)
                    reopened = next(row for row in self.json(sales, catalog)["items"] if row["id"] == updated["id"])
                    self.assertEqual(reopened["price"], updated["price"])

    def test_quote_review_requires_explicit_same_team_authority(self):
        with closing(wb.connect(self.path)) as db, db:
            reviewers = {name: wb.accounts.account(wb.accounts.find(db, name)) for name in ("sales-a", "sales-b", "sales-z")}
            db.execute("INSERT INTO office_quote_reviewers VALUES(?)", (reviewers["sales-b"].id,))
        prices = self.path.with_name("review-face-prices.json")
        prices.write_text(json.dumps({"rows": [{
            "series": "JA", "material": "SECC", "width": 600, "height": 800, "depth": 250,
            "unitPrice": 2500, "serial": 1
        }]}), encoding="utf-8")

        def make_pending(account, number, *, technical_review=False):
            with closing(wb.connect(self.path, principal=account)) as db, db:
                header, files = fixture()
                header.update(id=str(uuid.uuid4()), code=f"S{number:05}", ownerId=account.id)
                header["lines"] = header["lines"][:1]
                quote = wb.register(db, header, {"p": files["p"]})
                line = quote["lines"][0]
                fields = {**line["fields"], "kind": "cabinet", "series": "JA", "model": "JA_SINGLE",
                          "width": "600", "height": "800", "depth": "250",
                          "frontDoor": "SINGLE", "rearDoor": "PANEL", "finish": "喷粉"}
                if technical_review:
                    fields.pop("catalogParts", None)
                    line = wb.save_line(db, quote["id"], line["key"], {
                        "status": "confirmed", "revision": line["revision"], "fields": fields,
                    })["lines"][0]
                    self.assertEqual(line["fields"]["catalogParts"], {})
                    fields = line["fields"]
                # Login and quote generation use separate connections.
                db.commit()
                client = self.login(next(name for name, entry in reviewers.items() if entry.id == account.id))
                if technical_review:
                    task = self.json(client, "/api/engineering", route="engineering", data={
                        "quoteId": quote["id"], "lineId": line["key"], "revision": line["revision"],
                        "fileId": line["files"][0]["id"], "note": "核对门板", "due": "2027-01-02",
                    })["lines"][0]["engineering"]
                    engineer = self.login("eng-a")
                    task_path = "/api/engineering/" + task["id"]
                    claim = self.json(engineer, task_path + "/claim", route="engineering", data={"version": task["version"]})
                    self.json(engineer, task_path + "/complete", route="engineering", data={
                        "version": claim["version"], "note": "已核对门板",
                    })
                with patch.object(wb.quick_quote, "FACE_PRICES", prices):
                    calculated = self.json(client, BASE + "/quotes/" + quote["id"] + "/calculate-sales",
                                           data={"lines": [{"key": line["key"], "revision": line["revision"],
                                                            "factor": 1, "fields": fields}]}, route="selection")
                self.assertEqual(calculated["total"], 5000)
                generation = {"signature": "生成报价单", "outputRevision": 0,
                              "lines": [{"key": line["key"], "revision": line["revision"]}]}
                generate = BASE + "/quotes/" + quote["id"] + "/quote-generated"
                stale = {**generation, "lines": [{**generation["lines"][0], "revision": line["revision"] + 1}]}
                self.assertEqual(client.request(generate, data=stale, route="selection")[0], 409)
                prepared = self.json(client, generate, data=generation, route="selection")
                timestamp = prepared["draftQuoteGenerated"]["at"]
                request = {"outputRevision": 0, "generatedAt": timestamp, "lines": [{
                    "key": line["key"], "revision": line["revision"], "factor": 1, "configuration": fields,
                }]}
                submit_review = BASE + "/quotes/" + quote["id"] + "/submit-review"
                with patch.object(wb.quick_quote, "FACE_PRICES", prices):
                    if technical_review:
                        changed = {**request, "lines": [{
                            **request["lines"][0], "configuration": {**fields, "width": "610"},
                        }]}
                        self.assertEqual(client.request(submit_review, data=changed, route="selection")[0], 409)
                    return self.json(client, submit_review, data=request, route="selection")["id"]

        seller_id = make_pending(reviewers["sales-a"], 73, technical_review=True)
        reviewer_id = make_pending(reviewers["sales-b"], 74)
        other_team_id = make_pending(reviewers["sales-z"], 75)
        seller, reviewer = self.login("sales-a"), self.login("sales-b")
        queue = "/api/workspace/supervisor"
        url = "/api/workspace/reviews/"
        decision = {"round": 1, "decision": "approve"}
        self.assertEqual(seller.request(queue)[0], 403)
        self.assertEqual(seller.request(queue + "?queue=approval")[0], 403)
        self.assertEqual(seller.request(url + seller_id, data=decision, route="sales-workspace")[0], 403)
        self.assertIn(b'"canReviewQuotes":true', reviewer.request("/")[2])
        own_reviews = BASE + "/quotes?review=status"
        self.assertEqual(self.json(seller, own_reviews), {"reviews": [{"id": seller_id, "round": 1, "status": "approval"}]})
        self.assertEqual(self.json(reviewer, own_reviews), {"reviews": [{"id": reviewer_id, "round": 1, "status": "approval"}]})
        visible = self.json(reviewer, queue)
        self.assertEqual({item["id"] for item in visible["reviews"]}, {seller_id})
        self.assertEqual({item["key"] for item in visible["quotes"]} & {seller_id, reviewer_id, other_team_id},
                         {seller_id, reviewer_id})
        self.assertEqual(self.json(reviewer, queue + "?queue=approval"), {"reviews": visible["reviews"]})
        self.assertEqual(reviewer.request(url + reviewer_id, data=decision, route="sales-workspace")[0], 404)
        self.assertEqual(reviewer.request(url + other_team_id, data=decision, route="sales-workspace")[0], 404)
        self.assertEqual(self.json(reviewer, url + seller_id, data=decision, route="sales-workspace"),
                         {"status": "approved"})
        self.assertEqual(self.json(seller, "/api/quote-flow/versions")[0]["quoteId"], seller_id)
        self.assertEqual(self.json(reviewer, queue + "?queue=approval"), {"reviews": []})
        self.assertEqual(self.json(seller, own_reviews), {"reviews": [{"id": seller_id, "round": 1, "status": "approved"}]})
        with closing(wb.connect(self.path)) as db, db:
            db.execute("DELETE FROM office_quote_reviewers WHERE account_id=?", (reviewers["sales-b"].id,))
        self.assertEqual(reviewer.request(queue)[0], 403)

        # Two accounts with the same role: only the designated ID may handle its own review
        # and record activity on the other salesperson's approved quotation.
        actor = reviewers["sales-b"]
        with closing(wb.connect(self.path)) as db, db:
            wb.accounts.grant_administrator(db, actor.id, "test")
            db.execute("UPDATE quote_versions SET snapshot=json_set(snapshot,'$.selection[0].fields.series','AE') "
                       "WHERE quote_id=?", (seller_id,))
        try:
            admin = self.login("sales-b")
            version = self.json(seller, "/api/quote-flow/versions")[0]
            path = "/api/quote-flow/versions/" + version["id"]
            sent = {"occurredAt": version["approvedAt"], "channel": "email", "recipient": "测试"}
            self.assertFalse(self.json(admin, path)["canFollowup"])
            self.assertEqual(admin.request(path + "/dispatch", data=sent, route="quote-flow")[0], 404)
            self.assertEqual(admin.request(url + reviewer_id, data=decision, route="sales-workspace")[0], 404)
            with patch.object(wb.customers, "LOCAL_ADMIN_MIRROR", hashlib.sha256(actor.id.encode()).hexdigest()):
                self.assertIn(reviewer_id, {x["id"] for x in self.json(admin, queue + "?queue=approval")["reviews"]})
                self.assertEqual(self.json(admin, url + reviewer_id)["ownerId"], actor.id)
                self.assertEqual(self.json(admin, url + reviewer_id, data=decision, route="sales-workspace"),
                                 {"status": "approved"})
                self.assertEqual(admin.request(url + reviewer_id, data=decision, route="sales-workspace")[0], 409)
                detail = self.json(admin, path)
                self.assertTrue(detail["canFollowup"])
                self.assertFalse(detail["isQuoteOwner"])
                receipt = self.json(admin, path + "/dispatch", data=sent, route="quote-flow")
                self.assertEqual(receipt["dispatch"]["ownerId"], actor.id)
                payload = dict(id=str(uuid.uuid4()), outcome="received", note="测试跟进")
                result = self.json(admin, path + "/followups", data=payload, route="quote-flow")
                self.assertEqual(result["nextFollowup"]["ownerId"], actor.id)
                self.assertEqual(result["ownerId"], reviewers["sales-a"].id)
                self.assertTrue(result["canFollowup"])
            self.assertEqual(admin.request(path + "/followups", data=payload, route="quote-flow")[0], 404)
        finally:
            with closing(wb.connect(self.path)) as db, db:
                db.execute("DELETE FROM office_administrators WHERE account_id=?", (actor.id,))

    def test_office_draft_recovery_is_separate_per_account_tab_and_revision(self):
        import re
        first, second, eng = (self.login(name) for name in ("sales-a", "sales-b", "eng-a"))

        def identity(client):
            status, _, page = client.request("/project-workbench.html")
            self.assertEqual(status, 200)
            return json.loads(re.search(rb'id="nodo-account">([^<]+)', page)[1])

        def send(client, account, edit=None, actor=None, kind="selection"):
            data = dict(role=account["role"], actor=account["id"], kind=kind,
                        space=account["draftSpace"], document="q:1", edit=edit)
            request = Request(self.origin + wb.workspace_drafts.PATH, data=json.dumps(data).encode(),
                              headers={"Origin": self.origin, "Content-Type": "application/json",
                                       "X-NODO-Draft-Actor": actor or str(account["id"])})
            try:
                response = client.opener.open(request, timeout=5)
            except HTTPError as exc:
                response = exc
            with response:
                return response.code, json.loads(response.read())

        a, b, engineer = map(identity, (first, second, eng))
        self.assertTrue(a["draftSpace"].startswith("office-"))
        x = dict(writer=str(uuid.uuid4()), seq=2, value={"n": 1})
        y = dict(writer=str(uuid.uuid4()), seq=1, value={"n": 2})
        self.assertEqual(send(first, a, x)[0], 200)
        self.assertEqual(send(first, a, y)[0], 200)
        self.assertEqual(send(first, a, dict(x, seq=1))[0], 409)
        self.assertEqual(send(second, a)[0], 403)
        self.assertEqual(send(second, b)[1]["copies"], [])
        self.assertEqual(send(eng, engineer, x)[0], 403)
        self.assertEqual(send(first, a, dict(x, seq=3, value=None))[0], 200)
        self.assertEqual(send(first, a, x)[0], 409)
        self.assertEqual([v["value"] for v in send(first, a)[1]["copies"] if v["value"]], [y["value"]])
        self.assertFalse(self.path.with_name("preview-drafts.sqlite3").exists())

    def test_workspace_build_is_authenticated_and_matches_both_pages(self):
        endpoint = "/api/workspace/build"
        self.assertEqual(Client(self.origin).request(endpoint)[0], 401)
        versions = set()
        actors = set()
        for username, role, view in (("sales-a", "sales", "dashboard"), ("eng-a", "engineering", "models")):
            client = self.login(username)
            code, headers, raw = client.request(endpoint)
            self.assertEqual(code, 200)
            self.assertEqual(headers["Cache-Control"], "no-store")
            stamp = json.loads(raw)
            self.assertEqual(stamp["role"], role)
            self.assertRegex(stamp["build"], r"^[a-f0-9]{24}$")
            versions.add(stamp["build"])
            actors.add(stamp["actor"])
            page = client.request("/project-workbench.html?view=" + view)[2].decode()
            self.assertIn('data-build="' + stamp["build"] + '"', page)
            self.assertIn('/workbench-update.js?nodo=' + stamp["build"], page)
            self.assertLess(page.index('/workbench-update.js?'), page.index('project-scope.js?'))
            self.assertIn('&amp;nodo=' + stamp["build"], page)
            self.assertEqual(client.request("/workbench-update.js?nodo=" + stamp["build"])[0], 200)
        self.assertEqual(len(versions), 1)
        self.assertEqual(len(actors), 2)

    def test_manual_package(self):
        update = wb.workspace_update
        self.assertEqual(Client(self.origin).request(update.PACKAGE)[0], 401)
        for name, role, other in (("sales-a", "sales", "engineering"), ("eng-a", "engineering", "sales")):
            client = self.login(name)
            stamp = self.json(client, update.PATH)["build"]
            prefix = f"{update.PACKAGE}?build={stamp}&workspace="
            self.assertEqual(client.request(prefix + other)[0], 403)
            self.assertEqual(client.request(prefix.replace(stamp, "wrong") + role)[0], 409)
            package = self.json(client, prefix + role)
            page = "/project-workbench.html?view=" + ("models" if role == "engineering" else "dashboard")
            _, headers, html = client.request(page)
            self.assertEqual(headers["Cache-Control"], "no-store")
            self.assertIn(b'data-preference=', html)
            self.assertEqual(package["build"], stamp)
            urls = {f["url"] for f in package["files"]}
            self.assertEqual(len(urls), len(package["files"]))
            for module in ("project-scope.js", "quote-excel.js"):
                self.assertTrue(any(module in u for u in urls))
            production = f"/arc-segmented-control/dist/production-forms.js?nodo={stamp}"
            self.assertEqual(production in urls, role == "engineering")
            self.assertNotIn(b"production-forms.js", html)  # Loaded on demand.
            for module in ("knowledge.js", "knowledge.css"):
                assets = [u.split("?")[0] for u in urls if u.split("?")[0].endswith("/" + module)]
                shared = "/arc-segmented-control/dist/" + module
                if role == "sales" or b'id="price-program"' in html:
                    self.assertEqual(len(assets), 1)
                    self.assertEqual(assets[0], "/sales-workbench" + shared)
                    self.assertIn(assets[0].encode(), html)
                else:
                    self.assertFalse(assets)
            for f in package["files"]:
                url = f["url"]
                self.assertTrue(url.split("?")[0].endswith((".js", ".css")))
                self.assertNotIn("/api/", url)
                if role == "engineering" and url.startswith("/sales-workbench/"):
                    self.assertIn(url.split("?")[0], {
                        "/sales-workbench/arc-segmented-control/dist/knowledge." + ext for ext in ("js", "css")
                    })
                status, headers, body = client.request(url)
                self.assertEqual(status, 200, url)
                self.assertIn("immutable", headers["Cache-Control"])
                self.assertEqual(headers["X-Nodo-Build"], stamp)
                self.assertEqual(len(body), f["size"])
                digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
                self.assertEqual(f["integrity"], "sha256-" + digest)
            self.assertEqual(client.request("/workbench-update.js?nodo=unknown")[0], 409)

    def test_current_quote_uses_live_followup_without_changing_manual_preference(self):
        update = wb.workspace_update
        client = self.login("sales-a")
        info = self.json(client, update.PATH)
        pinned = "3" * 24
        archive = self.path.parent / "ui"
        files = {wb.OFFICE_SALES_PAGE}
        with patch.dict(os.environ, {"NODO_UI_ARCHIVE": str(archive)}):
            update.snapshot(wb.ROOT, archive, pinned, files, True)
            page = "/project-workbench.html?role=sales&quote=S00059&version=V1&task=current"
            client.request(page)
            pref = update.preference(info["actor"], info["role"])
            next(c for c in client.cookies if c.name == pref).value = pinned
            self.assertIn(f'data-build="{info["build"]}"'.encode(), client.request(page)[2])
            self.assertIn(f'data-build="{pinned}"'.encode(), client.request(page + "&quoteHistory=1")[2])
            self.assertIn(f'data-build="{pinned}"'.encode(), client.request("/project-workbench.html")[2])

    def test_manual_history(self):
        update = wb.workspace_update
        client = self.login("eng-a")
        info = self.json(client, update.PATH)
        current = info["build"]
        pinned, auto = "1" * 24, "2" * 24
        archive = self.path.parent / "ui"
        files = wb.STATIC | wb.OFFICE_SALES_ASSETS | {wb.OFFICE_SALES_PAGE}
        with patch.dict(os.environ, {"NODO_UI_ARCHIVE": str(archive), "NODO_UI_AUTOMATIC_BASE": auto}):
            update.snapshot(wb.ROOT, archive, pinned, files, True, "V2026.12.26.01")
            update.snapshot(wb.ROOT, archive, auto, files, False)
            self.assertFalse((archive / auto / "project-workbench.html").exists())
            self.assertFalse((archive / pinned / "server").exists())
            self.assertEqual(self.json(client, update.PATH)["build"], auto)
            data = self.json(client, update.PATH + "?from=" + pinned, headers={"X-NODO-Update":"manual"})
            self.assertEqual(data["build"], current)
            self.assertEqual(data["installed"], "V2026.12.26.01")
            previous = archive / pinned / "workbench-update.js"
            previous.write_bytes(b"// earlier edition")
            self.assertEqual(client.request(f"/workbench-update.js?nodo={pinned}")[2], previous.read_bytes())
            page = "/project-workbench.html?view=models"
            client.request(page)
            pref = update.preference(info["actor"], info["role"])
            cookie = next(c for c in client.cookies if c.name == pref)
            cookie.value = pinned
            self.assertIn(f'data-build="{pinned}"'.encode(), client.request(page)[2])
            self.assertIn(f'data-build="{current}"'.encode(), self.login("eng-b").request(page)[2])
            cookie.value = auto
            self.assertIn(f'data-build="{current}"'.encode(), client.request(page)[2])

    def test_office_sales_and_engineering_use_separate_workbench_assets(self):
        sales, engineering = self.login("sales-a"), self.login("eng-a")
        sales_page = sales.request("/project-workbench.html?view=dashboard")
        engineering_page = engineering.request("/project-workbench.html?view=models")
        self.assertEqual((sales_page[0], engineering_page[0]), (200, 200))
        self.assertIn(b"/sales-workbench/workbench-sales.js?v=", sales_page[2])
        for page in (sales_page, engineering_page):
            self.assertIn(b'id="workspace-sidebar"', page[2])
            self.assertNotIn(b'id="workspace-topbar"', page[2])
        self.assertIn(b'"role":"sales"', sales_page[2])
        self.assertIn(b'"role":"engineering"', engineering_page[2])
        self.assertNotIn(b"/sales-workbench/workbench-sales.js", engineering_page[2])
        self.assertEqual(sales.request("/sales-workbench/workbench-sales.js")[0], 200)
        self.assertEqual(engineering.request("/sales-workbench/workbench-sales.js")[0], 404)
        self.assertEqual(engineering.request("/api/engineering")[0], 200)


if __name__ == "__main__":
    unittest.main()
