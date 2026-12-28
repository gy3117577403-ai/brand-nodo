"""Office login and workplace access with synthetic employees and a disposable database."""
import json
import re
import secrets
import unittest

import test_staff_provision as enrollment
from test_office_access import Client
from test_staff_management import wb
import accounts
import staff_business
from workspace_common import Problem


class StaffWorkspace(unittest.TestCase):
    def setUp(self):
        fx = self.fx = enrollment.Provision()
        self.addCleanup(fx.doCleanups)
        fx.setUp()
        fx.issue(fx.entries)
        self.server, self.origin = enrollment.setup.Management.start_server(fx)
        self.server.price_assets = self.server.price_viewer = self.server.price_covers = None

    def sign_in(self, slot):
        client = Client(self.origin)
        row = self.fx.entries[slot]
        status, headers, _ = client.request("/login", form=dict(username=row["username"], password=row["password"]))
        self.assertEqual((status, headers["Location"]), (303, "/account/password"))
        self.assertEqual(client.request("/")[1]["Location"], "/account/password")
        self.assertEqual(client.request("/api/workspace/order-work")[0], 403)
        new = secrets.token_urlsafe(18)
        status, headers, _ = client.request("/account/password", form=dict(
            password=row["password"], new_password=new, confirmation=new))
        self.assertEqual((status, headers["Location"]), (303, "/"))
        with self.assertRaises(Problem):
            accounts.authenticate(self.fx.db, row["username"], row["password"])
        return client

    def test_four_real_sessions_and_revocation(self):
        clients = []
        for n, (role, reviewer, supervisor) in enumerate([
            ("sales", True, False), ("sales", False, False),
            ("engineering", False, True), ("engineering", False, False),
        ]):
            with self.subTest(role=role, slot=n):
                client = self.sign_in(n)
                clients.append(client)
                status, _, body = client.request("/")
                self.assertEqual(status, 200)
                info = json.loads(re.search(rb'id="nodo-account">([^<]+)</script>', body)[1])
                self.assertEqual((info["role"], info["canReviewQuotes"], info["technicalSupervisor"]),
                                 (role, reviewer, supervisor))
                self.assertFalse(info.get("staffDirectory"))
                self.assertFalse(info["previewAccountSwitch"])
                self.assertEqual(client.request("/api/workspace/staff-directory")[0], 403)
                self.assertEqual(client.request("/api/workspace/supervisor?queue=approval")[0], 200 if reviewer else 403)
                self.assertEqual(client.request("/api/workspace/order-work")[0], 200 if role == "engineering" else 403)
                self.assertEqual(client.request("/api/workspace/order-work?assigned=1")[0], 200)
                self.assertEqual(client.request("/api/quote-technical-costing")[0], 200 if role == "sales" else 403)
                self.assertEqual(client.request("/api/price-library/cabinet-faces")[0], 200 if role == "sales" else 403)
                self.assertEqual(client.request("/api/workspace/preview-accounts")[0], 404)
        self.fx.confirm(1, "revoke")
        for path in ("/", "/api/workspace/supervisor", "/api/workspace/order-work"):
            self.assertEqual(clients[0].request(path)[0], 403)
        self.assertEqual(clients[1].request("/")[0], 200)
        self.fx.db.staff_database = self.fx.database
        people = staff_business.workspace_people(self.fx.db, wb.order_work.roster(self.fx.db))
        visible = {user.username for user in people.values()}
        self.assertNotIn(self.fx.entries[0]["username"], visible)
        self.assertIn(self.fx.entries[1]["username"], visible)

    def test_changed_grant_is_not_a_fallback_to_an_unbound_account(self):
        client = self.sign_in(1)
        actor = accounts.find(self.fx.db, self.fx.entries[1]["username"])["id"]
        with self.fx.db:
            self.fx.db.execute("INSERT INTO office_quote_reviewers VALUES(?)", (actor,))
        self.assertEqual(client.request("/api/workspace/supervisor")[0], 403)
        with self.fx.db:
            self.fx.db.execute("DELETE FROM office_quote_reviewers WHERE account_id=?", (actor,))
            self.fx.db.execute("DELETE FROM office_staff_workspaces WHERE account_id=?", (actor,))
        self.assertEqual(client.request("/")[0], 403)
        self.assertEqual(client.request("/api/workspace/order-work?assigned=1")[0], 200)


if __name__ == "__main__":
    unittest.main()
