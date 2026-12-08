import json
import tempfile
import threading
import unittest
import uuid
from contextlib import closing
from http.cookiejar import CookieJar
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, Request, build_opener

from selection_fixture import QUOTE, fixture, wb


PASSWORD = "temporary-office-pass"
NEW_PASSWORD = "replacement-office-pass"
BASE = "/api/selection"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Client:
    def __init__(self, origin):
        self.origin = origin
        self.cookies = CookieJar()
        self.opener = build_opener(HTTPCookieProcessor(self.cookies), NoRedirect())

    def request(self, path, *, form=None, data=None, route=None, method=None, origin=None):
        headers = {}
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
                ("sales-a", "sales", "office"), ("sales-b", "sales", "office"),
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
        self.assertEqual(engineer.request("/api/price-library?kind=sheet")[0], 403)
        customer_id = str(uuid.uuid4())
        customer = {"id": customer_id, "name": "虚构联调客户"}
        self.json(sales, "/api/customers", data=customer, route="customers")
        self.assertEqual(self.json(peer, "/api/customers"), [])
        self.assertEqual(peer.request("/api/customers/" + customer_id)[0], 404)
        self.assertEqual(peer.request("/api/customers", data=customer, route="customers")[0], 404)
        with closing(wb.connect(self.path)) as db, db:
            principal = wb.accounts.account(wb.accounts.find(db, "sales-a"))
            header, uploads = fixture()
            header.update(ownerId=principal.id, customerId=customer_id)
            doc = wb.register(db, header, uploads, principal)
        quote_path = BASE + "/quotes/" + QUOTE
        line = doc["lines"][0]
        original = line["files"][0]["id"]
        file_path = BASE + "/files/" + original
        self.assertEqual(sales.request(file_path)[0], 200)
        self.assertEqual(peer.request(quote_path)[0], 404)
        self.assertEqual(peer.request(file_path)[0], 404)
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


if __name__ == "__main__":
    unittest.main()
