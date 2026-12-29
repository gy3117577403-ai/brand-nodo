"""HTTP boundaries for an explicitly granted trial on disposable loopback-only ledgers."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from http.client import HTTPConnection
import json
from pathlib import Path
import re
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import HTTPCookieProcessor, HTTPHandler, ProxyHandler, build_opener
from uuid import uuid4

from selection_fixture import fixture, wb
from test_office_access import Client as OfficeClient, NoRedirect, PASSWORD
import trial_roles
import trial_workspace as trial


PAGE = "/project-workbench.html"
SALES = "/flow-trial/sales"
SUPERVISOR = "/flow-trial/supervisor"
CUSTOMERS = "/api/customers"
QUOTES = "/api/selection/quotes"
FILES = "/api/selection/files/"


class LoopbackConnection(HTTPConnection):
    # A rejected request can close before Windows has transmitted a separate body.
    # Send these small in-memory requests in one write, without retrying any POST.
    def request(self, *args, **kwargs):
        self.parts = []
        super().request(*args, **kwargs)
        super().send(b"".join(self.parts))

    def send(self, data):
        self.parts.append(data)


class LoopbackHandler(HTTPHandler):
    def http_open(self, request):
        return self.do_open(LoopbackConnection, request)


class Client(OfficeClient):
    def __init__(self, origin):
        super().__init__(origin)
        self.opener = build_opener(ProxyHandler({}), LoopbackHandler(), HTTPCookieProcessor(self.cookies), NoRedirect())


def seed_quote(path, account, marker):
    header, files = fixture()
    header.update(id=str(uuid4()), ownerId=account.id, subject=marker)
    header["lines"] = header["lines"][:1]
    header["lines"][0]["key"] = str(uuid4())
    with closing(wb.connect(path, principal=account)) as db, db:
        return wb.register(db, header, {"p": files["p"] + b"\n% " + marker.encode()})


class TrialAccess(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory(prefix="trial-http-")
        cls.addClassCleanup(folder.cleanup)
        cls.path = Path(folder.name) / "office.sqlite3"
        wb.init(cls.path)
        with closing(wb.connect(cls.path)) as db, db:
            for name in ("operator", "other-admin", "ordinary"):
                wb.accounts.create(db, name, "测试操作人", "sales", "office", False, PASSWORD, "test")
                if name != "ordinary":
                    wb.accounts.grant_administrator(db, wb.accounts.find(db, name)["id"], "test")
            db.execute("UPDATE office_accounts SET temporary=0")
            cls.actor = wb.accounts.account(wb.accounts.find(db, "operator"))
            cls.other = wb.accounts.account(wb.accounts.find(db, "other-admin"))
        cls.live_quote = seed_quote(cls.path, cls.actor, "source-only")
        cls.ledger = trial.provision(cls.path, cls.actor, wb.COMPANY, wb.init)
        cls.grant = cls.path.parent / trial.GRANT
        cls.grant.write_bytes((trial.fingerprint(cls.actor) + "\n").encode("ascii"))
        with closing(wb.connect(cls.ledger)) as db:
            sales, _, _ = trial_roles.resolve(cls.ledger, db, wb.COMPANY, "sales")
        cls.trial_quote = seed_quote(cls.ledger, sales, "trial-only")
        cls.trial_file = FILES + cls.trial_quote["lines"][0]["files"][0]["id"]
        cls.live_file = FILES + cls.live_quote["lines"][0]["files"][0]["id"]
        service = cls.service = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        service.daemon_threads = False
        cls.origin = service.office_origin = f"http://127.0.0.1:{service.server_port}"
        service.origins = {cls.origin}
        service.db_path, service.role = cls.path, "sales"
        service.login_attempts = wb.accounts.LoginAttempts()
        service.auth_slots = wb.BoundedSemaphore(4)
        service.cad_exchange = service.cad_drawing_root = None
        service.price_assets = service.price_covers = service.price_viewer = None
        thread = threading.Thread(target=service.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(service.server_close)
        cls.addClassCleanup(service.shutdown)

    def login(self, username="operator"):
        client = Client(self.origin)
        code, headers, _ = client.request("/login", form=dict(username=username, password=PASSWORD))
        self.assertEqual(code, 303)
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        return client

    def identity(self, client, path=PAGE, **kwargs):
        status, headers, body = client.request(path, **kwargs)
        self.assertEqual(status, 200, body[:180])
        tag = re.search(rb'<script type="application/json" id="nodo-account">([^<]+)</script>', body)
        self.assertIsNotNone(tag)
        data = json.loads(tag[1])
        if path.startswith(trial.PREFIX):
            self.assertIn("connect-src " + self.origin + data["flowTrial"]["prefix"] + "/",
                          headers["Content-Security-Policy"])
            self.assertNotIn(wb.accounts.ACCESS_COOKIE, headers.get("Set-Cookie", ""))
        return data

    def denied(self, client, path, **kwargs):
        status, headers, body = client.request(path, **kwargs)
        self.assertIn(status, (401, 403, 404, 303), (path, status, body[:120]))
        if status == 303:
            self.assertIn(headers["Location"], ("/login", "/account/password"))
        for secret in (b"trial-only", b"source-only", b"trial-supervisor", b"SQLite format", b"%PDF"):
            self.assertNotIn(secret, body)

    def test_concurrent_tabs_share_password_session_but_not_workspaces(self):
        client = self.login()
        token = next(c.value for c in client.cookies if c.name == wb.accounts.ACCESS_COOKIE)
        headers = {"Cookie": wb.accounts.ACCESS_COOKIE + "=" + token}
        barrier = threading.Barrier(5)

        def tab(seat):
            browser = Client(self.origin)
            prefix = trial.PREFIX + seat if seat else ""
            barrier.wait(timeout=10)
            page = self.identity(browser, prefix + PAGE, headers=headers)
            if not seat:
                self.assertTrue(page["flowTrialAvailable"])
                self.assertNotIn("flowTrial", page)
                self.assertEqual((page["id"], page["role"]), (self.actor.id, "admin"))
            else:
                self.assertEqual(page["flowTrial"], dict(seat=seat, seats=trial_roles.SEATS,
                                                         prefix=prefix, operator=self.actor.name))
                self.assertEqual(page["id"], "trial-" + seat)
                self.assertEqual(page["role"], "sales" if seat in {"sales", "supervisor"} else "engineering")
                self.assertEqual(page["canReviewQuotes"], seat == "supervisor")
                self.assertEqual(page.get("technicalSupervisor", False), seat == "lead")
                self.assertFalse(page.get("flowTrialAvailable"))
                self.assertFalse(page["previewAccountSwitch"])
                self.assertFalse(page.get("staffDirectory"))
            code, _, data = browser.request(prefix + QUOTES, headers=headers)
            if seat in {"lead", "engineer"}:
                self.assertEqual(code, 403)
            else:
                self.assertEqual(code, 200)
                self.assertNotIn(b"source-only" if seat else b"trial-only", data)
            return page["draftSpace"]

        with ThreadPoolExecutor(max_workers=5) as pool:
            spaces = list(pool.map(tab, ["", *trial_roles.SEATS]))
        self.assertNotIn(spaces[0], spaces[1:])
        self.assertEqual(self.service.db_path, self.path)
        self.assertEqual(self.identity(client)["id"], self.actor.id)

    def test_parallel_writes_to_same_customer_key_stay_in_separate_ledgers(self):
        client = self.login()
        token = next(c.value for c in client.cookies if c.name == wb.accounts.ACCESS_COOKIE)
        customer_id = str(uuid4())
        barrier = threading.Barrier(2)

        def save(prefix, name):
            browser = Client(self.origin)
            headers = {"Cookie": wb.accounts.ACCESS_COOKIE + "=" + token, "Referer": self.origin + prefix + PAGE}
            barrier.wait(timeout=10)
            code, _, body = browser.request(prefix + CUSTOMERS, headers=headers, route="customers",
                                             data=dict(id=customer_id, name=name))
            self.assertEqual(code, 200, body[:120])
            self.assertEqual(json.loads(body)["name"], name)

        with ThreadPoolExecutor(max_workers=2) as pool:
            live = pool.submit(save, "", "普通账套模拟客户")
            scoped = pool.submit(save, SALES, "试验账套模拟客户")
            live.result()
            scoped.result()
        # New customers entered by an administrator wait for assignment.
        for path, owner, name in ((self.path, "", "普通账套模拟客户"),
                                  (self.ledger, "trial-sales", "试验账套模拟客户")):
            with closing(wb.connect(path)) as db:
                row = db.execute("SELECT owner,data FROM customers WHERE id=?", (customer_id,)).fetchone()
                recorded = json.loads(row["data"])
                self.assertEqual((row["owner"], recorded["name"]), (owner, name))
                self.assertEqual(bool(recorded.get("pendingOwner")), not owner)

    def test_only_named_password_session_can_open_pages_api_and_files(self):
        client = self.login()
        ordinary = self.identity(client, PAGE + "?seat=supervisor&flowTrial=true")
        self.assertTrue(ordinary["flowTrialAvailable"])
        self.assertNotIn("flowTrial", ordinary)
        self.assertEqual(ordinary["id"], self.actor.id)
        scoped = self.identity(client, SALES + PAGE + "?seat=supervisor&role=admin")
        self.assertEqual(scoped["flowTrial"]["seat"], "sales")
        self.assertFalse(scoped["canReviewQuotes"])
        for user in ("other-admin", "ordinary"):
            other = self.login(user)
            self.assertFalse(self.identity(other).get("flowTrialAvailable"))
            for path in (SALES + PAGE, SALES + QUOTES, SALES + self.trial_file):
                self.denied(other, path + "?role=admin&seat=sales")
            self.denied(other, SALES + QUOTES, headers={"X-NODO-Draft-Actor": self.actor.id})
            self.denied(other, SALES + self.trial_file, method="HEAD")
        self.denied(Client(self.origin), SALES + PAGE)
        self.denied(Client(self.origin), SALES + self.trial_file)
        with closing(wb.connect(self.path)) as db, db:
            token = wb.accounts.new_session(db, self.actor, password_verified=False)
        headers = {"Cookie": wb.accounts.ACCESS_COOKIE + "=" + token}
        self.denied(Client(self.origin), SALES + self.trial_file, headers=headers)
        self.assertFalse(self.identity(Client(self.origin), headers=headers).get("flowTrialAvailable"))
        for path in ("/flow-trial/admin" + PAGE, SALES + "/account/password", SALES + "/api/workspace/staff-directory",
                     SALES + "/api/workspace/preview-accounts", SALES + "/trial.sqlite3", "/flow-trial/trial.sqlite3",
                     SALES + "/trial-personnel.sqlite3", "/" + trial.GRANT):
            self.denied(client, path)
        self.denied(client, SALES + "/logout", form={})
        self.assertEqual(self.identity(client)["id"], self.actor.id)

    def test_return_to_office_without_changing_active_login(self):
        client = self.login()
        ref = {"Referer": self.origin + SALES + PAGE}
        for url in ("/login", "/account/password", "/logout"):
            status, _, _ = client.request(url, form={"username": "ordinary", "password": PASSWORD}, headers=ref)
            self.assertEqual(status, 403, url)
        ordinary_page = self.identity(client, "/", headers=ref)
        self.assertEqual(ordinary_page["id"], self.actor.id)
        self.assertNotIn("flowTrial", ordinary_page)
        self.assertTrue(ordinary_page["flowTrialAvailable"])

    def test_expiration_disablement_and_grant_revocation_apply_to_cached_service(self):
        client = self.login()
        self.assertEqual(client.request(SALES + self.trial_file)[0], 200)
        original = self.grant.read_bytes()
        try:
            self.grant.unlink()
            self.assertFalse(self.identity(client).get("flowTrialAvailable"))
            self.denied(client, SALES + self.trial_file)
            self.grant.write_bytes((trial.fingerprint(self.other) + "\n").encode("ascii"))
            candidate = self.login("other-admin")
            self.assertFalse(self.identity(candidate).get("flowTrialAvailable"))
            self.denied(candidate, SALES + self.trial_file)
        finally:
            self.grant.write_bytes(original)
        with closing(wb.connect(self.path)) as db:
            try:
                with db:
                    db.execute("DELETE FROM office_administrators WHERE account_id=?", (self.actor.id,))
                self.denied(client, SALES + self.trial_file)
                self.assertFalse(self.identity(client).get("flowTrialAvailable"))
            finally:
                with db:
                    db.execute("INSERT INTO office_administrators VALUES(?)", (self.actor.id,))
        for field, value, restore in (("active", 0, 1), ("temporary", 1, 0), ("name", "已更名", self.actor.name)):
            with closing(wb.connect(self.path)) as db:
                try:
                    with db:
                        db.execute(f"UPDATE office_accounts SET {field}=? WHERE id=?", (value, self.actor.id))
                    self.denied(client, SALES + self.trial_file)
                finally:
                    with db:
                        db.execute(f"UPDATE office_accounts SET {field}=? WHERE id=?", (restore, self.actor.id))
        token = next(c.value for c in client.cookies if c.name == wb.accounts.ACCESS_COOKIE)
        with closing(wb.connect(self.path)) as db, db:
            db.execute("UPDATE office_sessions SET expires=0 WHERE digest=?", (wb.accounts.token_digest(token),))
        self.denied(client, SALES + self.trial_file)
        self.denied(client, SALES + QUOTES, data={}, route="selection")

    def test_business_files_never_cross_ledgers(self):
        client = self.login()
        for prefix, own, foreign, marker in (("", self.live_file, self.trial_file, b"source-only"),
                                              (SALES, self.trial_file, self.live_file, b"trial-only")):
            status, _, body = client.request(prefix + own)
            self.assertEqual(status, 200, body[:120])
            self.assertIn(marker, body)
            self.denied(client, prefix + foreign)
        self.denied(client, "/flow-trial/engineer" + self.trial_file)
        self.denied(client, self.live_file, headers={"Referer": self.origin + SALES + PAGE})

    def test_origin_referer_and_actor_cannot_cross_scopes(self):
        client = self.login()
        customer = dict(id=str(uuid4()), name="临时流程客户")
        ref = {"Referer": self.origin + SALES + PAGE}
        write = dict(data=customer, route="customers")
        for origin in ("", "https://invalid.example"):
            self.denied(client, SALES + CUSTOMERS, origin=origin, headers=ref, **write)
        self.denied(client, CUSTOMERS, headers=ref, **write)
        self.denied(client, SUPERVISOR + CUSTOMERS, headers=ref, **write)
        self.denied(client, SALES + CUSTOMERS, headers={"Referer": self.origin + PAGE}, **write)
        self.denied(client, SALES + CUSTOMERS, headers={**ref, "X-NODO-Draft-Actor": self.actor.id}, **write)
        self.denied(client, CUSTOMERS, headers={"X-NODO-Draft-Actor": "trial-sales"}, **write)
        self.denied(client, SALES + "/api/workspace/staff-directory/manage", headers=ref, **write)
        code, _, result = client.request(SALES + CUSTOMERS, headers={**ref, "X-NODO-Draft-Actor": "trial-sales"},
                                         **write)
        self.assertEqual(code, 200, result[:120])
        self.assertEqual(json.loads(result)["id"], customer["id"])
        self.denied(client, CUSTOMERS + "/" + customer["id"])
        with closing(wb.connect(self.path)) as db:
            self.assertFalse(db.execute("SELECT 1 FROM customers WHERE id=?", (customer["id"],)).fetchone())
        with closing(wb.connect(self.ledger)) as db:
            self.assertTrue(db.execute("SELECT 1 FROM customers WHERE id=?", (customer["id"],)).fetchone())
            self.assertTrue(db.execute("""SELECT 1 FROM trial_history WHERE operator=? AND seat='sales'
                                       AND route=? AND method='POST' AND status=200""",
                                       (self.actor.id, CUSTOMERS)).fetchone())

    def test_customer_first_quote_uses_the_trial_sequence_even_before_registration(self):
        client = self.login()
        customer, quote = str(uuid4()), str(uuid4())
        payload = dict(requestId=quote, customerId=customer, revision=0, create=True,
                       fields=dict(name="测试区新客户"), contactId=None, confirmed=False,
                       draft={"inquiryType": "常规", "source": "", "due": ""})
        path = SALES + CUSTOMERS + "/quote"
        for _ in range(2):
            code, _, body = client.request(path, data=payload, route="customers",
                                           headers={"Referer": self.origin + SALES + PAGE})
            self.assertEqual(code, 200, body[:300])
            receipt = json.loads(body)
            self.assertRegex(receipt["code"], r"^TEST-S[0-9]+$")
            self.assertEqual(receipt["selection"]["id"], quote)
        with closing(wb.connect(self.path)) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM quotes WHERE id=?", (quote,)).fetchone())
            self.assertIsNone(db.execute("SELECT 1 FROM customers WHERE id=?", (customer,)).fetchone())

    def test_message_sync_revalidates_the_operator_without_a_seat_login(self):
        client = self.login()
        path = "/api/workspace/messages"
        actors = {"trial-" + key for key in trial.trial_roles.SEATS}
        for seat in trial.trial_roles.SEATS:
            prefix = "/flow-trial/" + seat
            params = dict(op="sync", actor="trial-" + seat, data={})
            code, _, body = client.request(prefix + path, data=params, route="messages",
                                           headers={"Referer": self.origin + prefix + PAGE})
            self.assertEqual(code, 200, body[:200])
            payload = json.loads(body)
            self.assertTrue({p["id"] for p in payload["people"]} <= actors)
            self.assertTrue(payload["people"])
        with closing(wb.connect(self.ledger)) as db:
            self.assertFalse(db.execute("SELECT 1 FROM office_sessions").fetchone())
        with patch.object(wb.messages.Changes, "listen", side_effect=lambda *_: self.grant.write_text("")):
            try:
                self.denied(client, SALES + path, data=dict(op="sync", actor="trial-sales", data={}), route="messages")
            finally:
                self.grant.write_bytes((trial.fingerprint(self.actor) + "\n").encode("ascii"))

    def test_trial_sample_files_and_batch_import_boundaries(self):
        client = self.login()
        for name in ["drawing", "signature"]:
            path = "/api/workspace/trial-documents/" + name
            status, _, data = client.request(SALES + path)
            self.assertEqual(status, 200)
            self.assertTrue(data.startswith(b"%PDF-"))
            self.assertIn(b"TEST ONLY", data)
            self.denied(client, path)
            self.denied(self.login("other-admin"), SALES + path)
        self.denied(client, SUPERVISOR + "/api/quote-flow/orders", data={}, route="quote-flow")
        self.denied(client, SALES + "/api/workspace/quote-ledger/import", data={}, route="sales-workspace")

    def test_real_quote_submission_and_review_in_trial_only(self):
        client = self.login()
        quote = self.trial_quote
        line = quote["lines"][0]
        fields = {**line["fields"], "kind": "cabinet", "series": "JA", "model": "JA_SINGLE",
                  "width": "600", "height": "800", "depth": "250",
                  "frontDoor": "SINGLE", "rearDoor": "PANEL", "finish": "喷粉"}
        prices = self.path.parent / "synthetic-prices.json"
        prices.write_text(json.dumps({"rows": [dict(series="JA", material="SECC", width=600, height=800,
                                                     depth=250, unitPrice=2500, serial=1)]}), encoding="utf-8")

        def post(prefix, path, data, route="selection"):
            code, _, body = client.request(prefix + path, data=data, route=route,
                                           headers={"Referer": self.origin + prefix + PAGE})
            self.assertEqual(code, 200, body[:260])
            return json.loads(body)

        path = QUOTES + "/" + quote["id"]
        key = dict(key=line["key"], revision=line["revision"])
        with patch.object(wb.quick_quote, "FACE_PRICES", prices):
            total = post(SALES, path + "/calculate-sales", dict(lines=[dict(key, factor=1, fields=fields)]))
            self.assertEqual(total["total"], 5000)
            prepared = post(SALES, path + "/quote-generated", dict(signature="生成报价单", outputRevision=0, lines=[key]))
            post(SALES, path + "/submit-review", dict(outputRevision=0, generatedAt=prepared["draftQuoteGenerated"]["at"],
                                                     lines=[dict(key, factor=1, configuration=fields)]))
        review = "/api/workspace/reviews/" + quote["id"]
        decision = {"round": 1, "decision": "approve"}
        for prefix in (SALES, "/flow-trial/lead", "/flow-trial/engineer", ""):
            self.denied(client, prefix + review, data=decision, route="sales-workspace")
        self.denied(client, SUPERVISOR + review, headers={"Referer": self.origin + SALES + PAGE},
                    data=decision, route="sales-workspace")
        post(SUPERVISOR, review, decision, route="sales-workspace")
        state = json.loads(client.request(SALES + QUOTES + "?review=status")[2])
        self.assertEqual(state["reviews"], [dict(id=quote["id"], round=1, status="approved")])
        self.assertFalse(json.loads(client.request(QUOTES + "?review=status")[2])["reviews"])


if __name__ == "__main__":
    unittest.main()
