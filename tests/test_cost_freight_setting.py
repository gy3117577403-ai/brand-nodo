"""Internal transport estimates must never become customer-facing freight."""
import json
import tempfile
import threading
import unittest
from pathlib import Path

from selection_fixture import KEYS, QUOTE, fixture, wb
from test_office_access import Client, PASSWORD
from test_quote_product_actions import versions


class CostFreightSettings(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "quotes.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        with self.db:
            wb.register(self.db, *fixture())

    def save(self, mode, version, line=0, **extra):
        payload = dict(mode=mode, lineId=KEYS[line], revision=0, version=version)
        with self.db:
            return wb.save_cost_freight_setting(self.db, QUOTE, {**payload, **extra})["setting"]

    def test_persist_zero_override_restore_and_keep_customer_quote_unchanged(self):
        with self.db:
            doc = wb.save_quote_pricing(self.db, QUOTE, dict(revision=0, projectFreightCents=98000))
        snapshot = wb.review_snapshot(doc)
        self.assertNotIn("costFreightSetting", doc)
        before = self.db.total_changes
        self.assertEqual(self.save("auto", 0), dict(version=0, unitCents={}))
        self.assertEqual(self.db.total_changes, before)
        self.save("unit", 0, cents=0)
        self.save("unit", 1, line=1, cents=15175)
        project = self.save("project", 2, cents=60000)
        self.assertEqual(project, dict(version=3, unitCents={KEYS[0]: 0, KEYS[1]: 15175}, projectCents=60000))
        other = wb.connect(self.path)
        self.addCleanup(other.close)
        reread = wb.documents(other, QUOTE)
        self.assertEqual(reread.pop("costFreightSetting"), project)
        self.assertEqual(doc, reread)
        self.assertEqual(wb.review_snapshot(wb.documents(other, QUOTE)), snapshot)
        self.assertEqual(self.save("project", 3, cents=60000), project)
        self.assertEqual(self.save("project", 3, cents=0)["projectCents"], 0)
        self.assertEqual(self.save("auto", 4), dict(version=5, unitCents={KEYS[1]: 15175}))
        self.save("project", 5, cents=999)
        restored = self.save("unit", 6, cents=8000)
        self.assertEqual(restored, dict(version=7, unitCents={KEYS[0]: 8000, KEYS[1]: 15175}))
        with self.db:
            edited = wb.save_quote_pricing(self.db, QUOTE, dict(revision=1, projectFreightCents=0))
        self.assertEqual(edited["costFreightSetting"], restored)
        entries = self.db.execute("SELECT COUNT(*) FROM quote_ledger_events WHERE action LIKE '调整成本运费%'")
        self.assertEqual(entries.fetchone()[0], 7)

    def test_reject_invalid_or_stale_settings(self):
        self.save("project", 0, cents=50000)
        before = self.db.total_changes
        for mode in ("unit", "project"):
            for amount in (False, None, 0.5, -1, 100_000_000_001, "1", []):
                with self.subTest(mode=mode, amount=amount), self.assertRaises(wb.Problem):
                    self.save(mode, 1, cents=amount)
        for args in (dict(mode="unit"), dict(mode="project"), dict(mode="auto", cents=0),
                     dict(mode=[]), dict(version=True), dict(version=0), dict(revision=False),
                     dict(revision=1), dict(lineId="bad"), dict(projectFreightCents=100)):
            with self.subTest(args=args), self.assertRaises(wb.Problem):
                self.save(**{"mode": "auto", "version": 1, **args})
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(wb.documents(self.db, QUOTE)["costFreightSetting"]["projectCents"], 50000)

    def test_deletion_and_clear_do_not_reuse_old_charges(self):
        self.save("unit", 0, cents=15175)
        self.save("project", 1, cents=60000)
        with self.db:
            doc = wb.documents(self.db, QUOTE)
            deleted = wb.change_product(self.db, QUOTE, dict(action="delete", key=KEYS[0], lines=versions(doc)))
            self.assertEqual(deleted["costFreightSetting"], dict(version=3, unitCents={}, projectCents=60000))
            token = wb.draft_deletion(self.db, QUOTE)["token"]
            cleared = wb.clear_draft_contents(self.db, QUOTE, dict(token=token))
            self.assertEqual(cleared["costFreightSetting"], dict(version=4, unitCents={}))

    def test_lock_submitted_and_issued_quotes(self):
        self.save("unit", 0, cents=15175)
        with self.db:
            self.db.execute("UPDATE lines SET status='submitted' WHERE id=?", (KEYS[1],))
        with self.assertRaisesRegex(wb.Problem, "核算"):
            self.save("project", 1, cents=60000)
        with self.assertRaisesRegex(wb.Problem, "核算"):
            self.save("unit", 1, line=1, cents=0)
        self.save("auto", 1)
        with self.db:
            self.db.execute("INSERT INTO quote_versions VALUES ('v1',?,?,1,'{}','today','a','r')", (wb.COMPANY, QUOTE))
        self.assertNotIn("costFreightSetting", wb.documents(self.db, QUOTE))
        with self.assertRaisesRegex(wb.Problem, "正式报价"):
            self.save("unit", 2, cents=0)

    def test_sales_owner_only_http(self):
        with self.db:
            users = (("owner", "sales"), ("other", "sales"), ("accounting", "costing"), ("manager", "sales"))
            for user, role in users:
                wb.accounts.create(self.db, user, user, role, "office", False, PASSWORD, "test")
            wb.accounts.grant_administrator(self.db, wb.accounts.find(self.db, "manager")["id"], "test")
            self.db.execute("UPDATE office_accounts SET temporary=0")
            owner = wb.accounts.find(self.db, "owner")["id"]
            self.db.execute("UPDATE quotes SET owner=? WHERE id=?", (owner, QUOTE))
        server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        self.addCleanup(server.server_close)
        origin = server.office_origin = f"http://127.0.0.1:{server.server_port}"
        server.role, server.origins, server.db_path = "sales", {origin}, self.path
        server.login_attempts, server.auth_slots = wb.accounts.LoginAttempts(), wb.BoundedSemaphore(4)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        quote = f"/api/selection/quotes/{QUOTE}"
        endpoint = quote + "/cost-freight-setting"
        payload = dict(mode="unit", lineId=KEYS[0], revision=0, version=0, cents=15175)
        for user, expected in (("other", 404), ("accounting", 403), ("manager", 403), ("owner", 200)):
            client = Client(origin)
            self.assertEqual(client.request("/login", form=dict(username=user, password=PASSWORD))[0], 303)
            status, _, body = client.request(endpoint, data=payload, method="PUT", route="selection")
            self.assertEqual(status, expected, body)
        self.assertEqual(client.request(endpoint, data=payload, method="POST", route="selection")[0], 404)
        self.assertEqual(client.request(endpoint, data=payload, method="PUT", route="selection")[0], 409)
        self.assertEqual(json.loads(body)["setting"], dict(version=1, unitCents={KEYS[0]: 15175}))
        self.assertEqual(json.loads(client.request(quote)[2])["costFreightSetting"], json.loads(body)["setting"])
