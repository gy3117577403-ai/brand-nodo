"""Local account switching and per-browser credential grants."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import accounts
import preview_accounts
import price_library
import workbench
from workspace_common import Problem
from test_office_access import Client


class PreviewAccountsTest(unittest.TestCase):
    def setUp(self):
        self.folder = TemporaryDirectory(prefix="nodo-preview-accounts-")
        self.addCleanup(self.folder.cleanup)
        self.database = Path(self.folder.name) / "preview.sqlite3"
        workbench.init(self.database)
        self.db = workbench.connect(self.database)
        self.addCleanup(self.db.close)
        with self.db:
            for number, role in (("001", "sales"), ("002", "engineering"), ("000", "sales")):
                accounts.create(self.db, number, number, role, "office", False, "local-check", "fixture")
            self.db.execute("UPDATE office_accounts SET temporary=0")
            admin = accounts.find(self.db, "000")
            accounts.grant_administrator(self.db, admin["id"], "fixture")

    def login(self, number):
        return accounts.new_session(self.db, accounts.authenticate(self.db, number, "local-check"))

    def test_direct_switch_rotates_sessions_without_granting_password_verification(self):
        allowed = {"000", "001", "002"}
        with self.db:
            token = self.login("001")
            self.db.execute("UPDATE office_sessions SET expires=expires-120")
            deadline = preview_accounts.session_expiry(self.db, token)
            for number, role in (("000", "admin"), ("002", "engineering"), ("001", "sales")):
                old = token
                target, token = preview_accounts.switch(self.db, old, number, "", direct_accounts=allowed)
                self.assertIsNone(accounts.session_account(self.db, old))
                self.assertEqual(accounts.session_account(self.db, token).id, target.id)
                self.assertEqual(target.role, role)
                self.assertEqual(preview_accounts.session_expiry(self.db, token), deadline)
            self.assertIsNone(preview_accounts.group_id(self.db, token))
            self.assertEqual(self.db.execute("SELECT count(*) FROM office_preview_account_grants").fetchone()[0], 0)
            with self.assertRaises(Problem):
                preview_accounts.switch(self.db, token, "000", "")

    def test_direct_switch_requires_an_active_session_and_two_listed_accounts(self):
        allowed = {"001", "002"}
        with self.db:
            sales = self.login("001")
            admin = self.login("000")
            for token, number in ((None, "002"), (sales, "000"), (admin, "001"), (sales, "001")):
                with self.assertRaises(Problem):
                    preview_accounts.switch(self.db, token, number, "", direct_accounts=allowed)
            for active, temporary in ((0, 0), (1, 1)):
                self.db.execute("UPDATE office_accounts SET active=?, temporary=? WHERE username='002'",
                                (active, temporary))
                with self.assertRaises(Problem):
                    preview_accounts.switch(self.db, sales, "002", "", direct_accounts=allowed)
                current = accounts.session_account(self.db, sales)
                rows = preview_accounts.options(self.db, current, sales, direct_accounts=allowed)
                self.assertEqual([row["number"] for row in rows], ["001"])

    def test_direct_mode_is_a_server_setting_for_the_local_preview_only(self):
        server = workbench.ThreadingHTTPServer(("127.0.0.1", 0), workbench.Handler)
        self.addCleanup(server.server_close)
        origin = f"http://127.0.0.1:{server.server_port}"
        server.origins = {origin}
        server.office_origin = origin
        server.db_path = self.database
        server.login_attempts = accounts.LoginAttempts()
        server.auth_slots = threading.BoundedSemaphore(1)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        client = Client(origin)
        path = preview_accounts.PATH
        form = {"number": "000"}
        self.assertEqual(client.request(path, form=form)[0], 401)
        self.assertEqual(client.request("/login", form={"username": "001", "password": "local-check"})[0], 303)
        self.assertEqual(client.request(path)[0], 404)
        server.preview_account_switch = True
        self.assertEqual(client.request(path, form={**form, "direct": "true"})[0], 403)
        server.preview_direct_accounts = {"000", "001"}
        server.office_origin = "https://office.example"
        self.assertEqual(client.request(path)[0], 404)
        server.office_origin = origin
        rows = json.loads(client.request(path)[2])["accounts"]
        self.assertEqual([row["number"] for row in rows], ["000", "001"])
        self.assertTrue(all(row["direct"] and "verified" not in row for row in rows))
        self.assertEqual(client.request(path, form=form, origin="https://office.example")[0], 403)
        self.assertEqual(client.request(path, form={"number": "002"})[0], 403)
        status, _, body = client.request(path, form=form)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["role"], "admin")
        self.assertEqual(client.request("/logout", form={})[0], 303)
        self.assertEqual(client.request(path, form={"number": "001"})[0], 401)

    def test_requires_password_and_limits_fast_switch_to_the_current_browser(self):
        with self.db:
            sales = self.login("001")
            other_browser = self.login("001")
            with self.assertRaises(Problem):
                preview_accounts.switch(self.db, sales, "000", "")
            administrator, admin_session = preview_accounts.switch(self.db, sales, "000", "local-check")
            self.assertEqual(administrator.role, "admin")
            self.assertIsNone(accounts.session_account(self.db, sales))

            with self.assertRaises(Problem):
                preview_accounts.switch(self.db, other_browser, "000", "")
            sales_account, back = preview_accounts.switch(self.db, admin_session, "001", "")
            self.assertEqual(sales_account.role, "sales")
            choices = preview_accounts.options(self.db, sales_account, back)
            self.assertEqual({item["number"] for item in choices if item["verified"]}, {"001", "000"})

    def test_revoking_a_password_revokes_the_saved_switch_grant(self):
        with self.db:
            sales = self.login("001")
            engineer, technical = preview_accounts.switch(self.db, sales, "002", "local-check")
            _, back = preview_accounts.switch(self.db, technical, "001", "")
            accounts.change_password(self.db, engineer, "reset-check", temporary=False, actor="fixture")
            with self.assertRaises(Problem):
                preview_accounts.switch(self.db, back, "002", "")
            restored, _ = preview_accounts.switch(self.db, back, "002", "reset-check")
            self.assertEqual(restored.role, "engineering")

    def test_administrator_can_maintain_all_price_groups(self):
        self.assertEqual(price_library.maintenance_kinds("admin", office=True, maintain=False), price_library.KINDS)
        self.assertEqual(price_library.maintenance_kinds("engineering", office=True, maintain=False), ())


if __name__ == "__main__":
    unittest.main()
