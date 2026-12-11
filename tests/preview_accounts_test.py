"""Account switch permissions and per-browser credential grants."""

from pathlib import Path
from tempfile import TemporaryDirectory
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import accounts
import preview_accounts
import price_library
import workbench
from workspace_common import Problem


class PreviewAccountsTest(unittest.TestCase):
    def setUp(self):
        self.folder = TemporaryDirectory(prefix="nodo-preview-accounts-")
        self.addCleanup(self.folder.cleanup)
        database = Path(self.folder.name) / "preview.sqlite3"
        workbench.init(database)
        self.db = workbench.connect(database)
        self.addCleanup(self.db.close)
        with self.db:
            for number, role in (("001", "sales"), ("002", "engineering"), ("000", "sales")):
                accounts.create(self.db, number, number, role, "office", False, "local-check", "fixture")
            self.db.execute("UPDATE office_accounts SET temporary=0")
            admin = accounts.find(self.db, "000")
            accounts.grant_administrator(self.db, admin["id"], "fixture")

    def login(self, number):
        return accounts.new_session(self.db, accounts.authenticate(self.db, number, "local-check"))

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
