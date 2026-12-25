"""Exercise the opt-in local role picker with a temporary DB and loopback port."""

import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-tools"))
import dev_server as dev
import preview_home as home
from dev_server import wb
from test_office_access import Client


class PreviewHomeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        database = Path(tmp.name) / "test" / "workspace.sqlite3"
        wb.init(database)
        cls.db = db = wb.connect(database)
        cls.addClassCleanup(db.close)
        with db:
            db.execute("CREATE TABLE nodo_dev_workspace(workspace_key TEXT PRIMARY KEY)")
            db.execute("INSERT INTO nodo_dev_workspace VALUES ('test')")
            for number in dev.dev_samples.DIRECT:
                role = {"dev-tech": "engineering", "dev-cost": "costing"}.get(number, "sales")
                team = "other" if number == "dev-other" else "office"
                wb.accounts.create(db, number, number, role, team, False, "fixture", "test")
            db.execute("UPDATE office_accounts SET temporary=0")
            wb.accounts.grant_administrator(db, wb.accounts.find(db, "dev-admin")["id"], "test")
            db.execute("INSERT INTO office_quote_reviewers VALUES(?)", (wb.accounts.find(db, "dev-lead")["id"],))

        cls.server = server = dev.LocalOffice(("127.0.0.1", 0), home.PreviewHomeHandler)
        cls.addClassCleanup(server.server_close)
        cls.origin = server.office_origin = f"http://127.0.0.1:{server.server_port}"
        server.origins = {cls.origin}
        server.db_path = database
        server.office_network = None
        server.preview_account_switch = True
        server.preview_direct_accounts = dev.dev_samples.DIRECT
        server.login_attempts = wb.accounts.LoginAttempts()
        server.auth_slots = threading.BoundedSemaphore(1)
        for setting in (patch.object(home, "ADDRESS", server.server_address),
                        patch.object(wb.accounts, "ACCESS_COOKIE", "nodo_dev_test")):
            setting.start()
            cls.addClassCleanup(setting.stop)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(server.shutdown)

    def test_recovery_scopes_writers_accounts_and_late_retries(self):
        client = Client(self.origin)
        client.request(home.PICK, form={"identity": "sales"})
        actor = str(wb.accounts.find(self.db, "dev-sales")["id"])

        def send(edit=None, identity=actor, document="quote:example", space="test"):
            payload = dict(role="sales", kind="selection", document=document, space=space, edit=edit)
            request = Request(self.origin + home.preview_drafts.PATH, data=json.dumps(payload).encode(),
                              headers={"Origin": self.origin, "Content-Type": "application/json",
                                       "X-NODO-Draft-Actor": identity})
            try:
                with client.opener.open(request, timeout=5) as result:
                    return json.loads(result.read())
            except HTTPError as error:
                error.close()
                return error.code

        a = dict(writer="12345678-1234-4234-8234-123456789abc", seq=1, value={"width": 600})
        b = dict(a, writer="22345678-1234-4234-8234-123456789abc", value={"width": 700})
        self.assertEqual(send(a, "unrelated"), 403)
        self.assertEqual(send(a, space="another"), 403)
        self.assertEqual(send(dict(a, seq=0)), 400)
        self.assertEqual(send(a), {"seq": 1})
        self.assertEqual(send(a), {"seq": 1})
        self.assertEqual(send(dict(a, value={})), 409)
        self.assertEqual(send(b), {"seq": 1})
        self.assertEqual({s["value"]["width"] for s in send()["copies"]}, {600, 700})
        self.assertFalse(send(document="quote:other")["copies"])
        self.assertEqual(send(dict(a, seq=2, value=None)), {"seq": 2})
        self.assertEqual(send(a), 409)
        self.assertEqual([s["value"] for s in send()["copies"] if s["value"]], [b["value"]])
        client.request("/logout", form={})
        client.request(home.PICK, form={"identity": "other"})
        self.assertEqual(send(), 403)
        peer = str(wb.accounts.find(self.db, "dev-other")["id"])
        self.assertFalse(send(identity=peer)["copies"])

    def test_only_local_administrator_can_read_the_fixed_ae_report(self):
        client = Client(self.origin)
        url = "/ae-trial.html"
        self.assertEqual(client.request(url)[1]["Location"], "/login")
        client.request(home.PICK, form={"identity":"sales"})
        self.assertEqual(client.request(url)[0], 403)
        client.request("/logout", form={})
        client.request(home.PICK, form={"identity":"admin"})
        self.assertEqual(client.request(url, form={"identity":"admin"})[0], 405)
        self.assertEqual(client.request(url)[0], 404)
        path = self.server.db_path.parent.parent / "test-ae-trial.json.gz"
        path.write_bytes(b"test")
        self.addCleanup(path.unlink)
        with patch("ae_trial.report.render", return_value=b"<script>report</script>") as render:
            status, headers, body = client.request(url)
            self.assertEqual(status, 200)
            nonce = headers["Content-Security-Policy"].split("'nonce-",1)[1].split("'",1)[0]
            self.assertIn(f'<script nonce="{nonce}">report</script>'.encode(),body)
            render.assert_called_once_with(b"test")
            self.assertIn("sandbox allow-scripts", headers["Content-Security-Policy"])
            self.assertEqual(headers["Cache-Control"],"no-store")
        client.request("/logout", form={})

    def test_delivery_report_is_admin_only_and_never_executes_case_data(self):
        client = Client(self.origin)
        url = "/ae-delivery.html"
        self.assertEqual(client.request(url)[1]["Location"], "/login")
        client.request(home.PICK, form={"identity": "engineering"})
        self.assertEqual(client.request(url)[0], 403)
        client.request("/logout", form={})
        client.request(home.PICK, form={"identity": "admin"})
        self.assertEqual(client.request(url)[0], 404)
        path = self.server.db_path.parent.parent / "test-ae-delivery.json.gz"
        path.write_bytes(b"</script><script>untrusted_test</script>")
        self.addCleanup(path.unlink)
        status, headers, body = client.request(url)
        self.assertEqual(status, 200)
        self.assertNotIn(b"untrusted_test", body)
        self.assertNotIn(b"__AE_PAYLOAD__", body)
        self.assertEqual(body.count(b"<script nonce="), 1)
        self.assertEqual(headers["Cache-Control"], "no-store")

    def test_layout_report_requires_preview_admin_and_its_own_data(self):
        client = Client(self.origin)
        url = "/ae-layout.html"
        self.assertEqual(client.request(url)[1]["Location"], "/login")
        client.request(home.PICK, form={"identity": "sales"})
        self.assertEqual(client.request(url)[0], 403)
        client.request("/logout", form={})
        client.request(home.PICK, form={"identity": "admin"})
        self.assertEqual(client.request(url)[0], 404)
        path = self.server.db_path.parent.parent / "test-ae-layout.json.gz"
        path.write_bytes(b"layout")
        self.addCleanup(path.unlink)
        with patch("ae_trial.report.render", return_value=b"<script>layout</script>") as render:
            status, headers, body = client.request(url)
            self.assertEqual(status, 200)
            self.assertIn(b"<script nonce=", body)
            self.assertEqual(headers["Cache-Control"], "no-store")
            render.assert_called_once_with(b"layout", layout=True)
        self.assertEqual(client.request(url, form={})[0], 405)
        client.request("/logout", form={})

    def test_ae_matrix_is_private_and_separate_from_the_older_report(self):
        client = Client(self.origin)
        url = "/ae-matrix.html"
        self.assertEqual(client.request(url)[1]["Location"], "/login")
        client.request(home.PICK, form={"identity": "sales"})
        self.assertEqual(client.request(url)[0], 403)
        client.request("/logout", form={})
        client.request(home.PICK, form={"identity": "admin"})
        self.assertEqual(client.request(url)[0], 404)
        path = self.server.db_path.parent.parent / "test-ae-matrix.json.gz"
        path.write_bytes(b"matrix")
        self.addCleanup(path.unlink)
        with patch("ae_trial.report.render", return_value=b"<script>matrix</script>") as render:
            status, headers, body = client.request(url)
            self.assertEqual(status, 200)
            self.assertIn(b"<script nonce=", body)
            self.assertEqual(headers["Cache-Control"], "no-store")
            render.assert_called_once_with(b"matrix", matrix=True)
        self.assertEqual(client.request(url, form={})[0], 405)
        client.request("/logout", form={})

    def test_six_choices_land_in_correct_workspaces_and_logout(self):
        client = Client(self.origin)
        self.assertEqual(client.request("/")[1]["Location"], "/login")
        status, headers, body = client.request("/login")
        self.assertEqual(status, 200)
        self.assertIn("form-action 'self'", headers["Content-Security-Policy"])
        self.assertNotIn(b"<input", body)
        self.assertNotIn(b"dev-", body)
        self.assertEqual(body.count(b'name="identity"'), 6)
        for key, number, role in (("sales", "dev-sales", "sales"), ("admin", "dev-admin", "admin"),
                                  ("engineering", "dev-tech", "engineering"), ("lead", "dev-lead", "sales"),
                                  ("costing", "dev-cost", "costing"), ("other", "dev-other", "sales")):
            with self.subTest(key=key):
                status, response, _ = client.request(home.PICK, form={"identity": key})
                self.assertEqual((status, response.get("Location")), (303, "/"))
                self.assertIn("HttpOnly; SameSite=Strict", response["Set-Cookie"])
                token = wb.accounts.read_token(response["Set-Cookie"])
                self.assertFalse(wb.accounts.is_password_session(token))
                current = wb.accounts.session_account(self.db, token)
                self.assertEqual((current.username, current.role), (number, role))
                self.assertEqual(current.can_review_quotes, key in {"admin", "lead"})
                self.assertEqual(current.team, "other" if key == "other" else "office")
                page = client.request("/")[2]
                account = json.loads(page.split(b'id="nodo-account">', 1)[1].split(b"</script>", 1)[0])
                self.assertEqual(account["role"], role)
                self.assertFalse(account.get("staffDirectory"))
                self.assertEqual(client.request("/logout", form={})[1]["Location"], "/login")
                self.assertIsNone(wb.accounts.session_account(self.db, token))
        self.assertIn(b'name="identity"', client.request("/login")[2])

    def test_recheck_stale_choices_and_reject_unknown_inputs(self):
        client = Client(self.origin)
        self.assertEqual(client.request(home.PICK)[0], 405)
        self.assertEqual(client.request(home.PICK, form={"identity": "new"})[0], 403)
        self.assertEqual(client.request(home.PICK, form={"identity": "admin", "role": "admin"})[0], 400)
        self.assertEqual(client.request(home.PICK, form={"identity": "admin"}, origin="https://other.invalid")[0], 403)
        try:
            with self.db:
                self.db.execute("UPDATE office_accounts SET active=0 WHERE username='dev-admin'")
                self.db.execute("UPDATE office_accounts SET temporary=1 WHERE username='dev-tech'")
                self.db.execute("INSERT INTO office_staff_bindings SELECT id,'employee' FROM office_accounts WHERE username='dev-sales'")
            for key in ("admin", "engineering", "sales"):
                status, headers, page = client.request(home.PICK, form={"identity": key})
                self.assertEqual(status, 403)
                self.assertNotIn("Set-Cookie", headers)
                self.assertNotIn(f'value="{key}"'.encode(), page)
        finally:
            with self.db:
                self.db.execute("UPDATE office_accounts SET active=1, temporary=0")
                self.db.execute("DELETE FROM office_staff_bindings WHERE employee_id='employee'")

    def test_mode_is_local_only_and_password_verification_stays_separate(self):
        client = Client(self.origin)
        for item, name, value in ((home, "ADDRESS", ("127.0.0.1", 0)), (self.server, "office_network", object()),
                                  (self.server, "preview_account_switch", False), (self.server, "preview_direct_accounts", ()),
                                  (wb.accounts, "ACCESS_COOKIE", "office")):
            with self.subTest(name=name), patch.object(item, name, value):
                self.assertIn(b'name="password"', client.request("/login")[2])
                self.assertEqual(client.request(home.PICK, form={"identity": "admin"})[0], 404)
        with patch.object(self.server, "preview_direct_accounts", {"dev-tech"}):
            self.assertEqual(client.request("/login")[2].count(b'name="identity"'), 1)
            self.assertEqual(client.request(home.PICK, form={"identity": "admin"})[0], 403)
        try:
            with self.db:
                self.db.execute("UPDATE nodo_dev_workspace SET workspace_key='other'")
            self.assertEqual(client.request(home.PICK, form={"identity": "admin"})[0], 403)
        finally:
            with self.db:
                self.db.execute("UPDATE nodo_dev_workspace SET workspace_key='test'")
        self.assertIn(b'name="password"', client.request("/login?verify=1")[2])
        status, headers, _ = client.request("/login", form={"username": "dev-admin", "password": "fixture"})
        self.assertEqual(status, 303)
        self.assertTrue(wb.accounts.is_password_session(wb.accounts.read_token(headers["Set-Cookie"])))

    def test_stale_picker_never_replaces_active_login_and_normal_switch_works(self):
        client = Client(self.origin)
        self.assertEqual(client.request(home.PICK, form={"identity": "sales"})[0], 303)
        result = client.request(home.PICK, form={"identity": "admin"})
        self.assertEqual(result[0], 303)
        self.assertNotIn("Set-Cookie", result[1])
        current = [row for row in json.loads(client.request(wb.preview_accounts.PATH)[2])["accounts"] if row["current"]]
        self.assertEqual([row["role"] for row in current], ["sales"])
        switch = client.request(wb.preview_accounts.PATH, form={"number": "dev-tech"})
        self.assertEqual(json.loads(switch[2])["role"], "engineering")


if __name__ == "__main__":
    unittest.main()
