"""Quote-level guards and per-line settings. The solid evaluator is tested separately."""
from contextlib import closing
import json
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from test_office_access import Client, PASSWORD
from test_sales_material import sample


def request(**changes):
    return {"revision": 0, "version": 0, "method": "JA", "discount": 1, "fields": sample(), **changes}


class LaborSettingTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "labor.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        with self.db:
            wb.register(self.db, *fixture())
        evaluator = patch("sales_labor.preview", return_value={"complete": True, "subtotal": 200})
        self.evaluate = evaluator.start()
        self.addCleanup(evaluator.stop)

    def price(self, line=0, *, save=True, **changes):
        return wb.labor_cost(self.db, QUOTE, KEYS[line], request(**changes), cad_root=None, save=save)

    def lines(self):
        return wb.documents(self.db, QUOTE)["lines"]

    def test_preview_confirmation_and_selection_are_independent(self):
        first, second, _ = self.lines()
        self.assertNotIn("laborSetting", first)
        count = self.db.total_changes
        self.price(save=False, method="JE", grade="SUS316", discount=0.95)
        self.assertEqual(self.evaluate.call_args.args[-4:], ("SUS316", None, "JE", 0.95))
        self.assertEqual(self.db.total_changes, count)
        a = self.price()["setting"]
        b = self.price(1, method="JE", discount=0.85)["setting"]
        self.assertEqual(self.lines()[:2], [dict(first, laborSetting=a), dict(second, laborSetting=b)])
        self.assertEqual(a, dict(method="JA", version=1, discount=1))
        self.assertEqual(b, dict(method="JE", version=1, discount=0.85))
        self.db.commit()
        with closing(wb.connect(self.path)) as other:
            self.assertEqual(wb.documents(other, QUOTE)["lines"], self.lines())
        count = self.db.total_changes
        self.assertEqual(self.price(version=1)["setting"], a)
        self.assertEqual(self.db.total_changes, count)
        self.evaluate.return_value = {"complete": True, "subtotal": 0}
        changed = self.price(version=1, method="JE", discount=0)
        self.assertEqual(changed["setting"], dict(method="JE", version=2, discount=0))
        self.assertEqual(changed["result"]["subtotal"], 0)
        wb.save_line(self.db, QUOTE, KEYS[0], dict(fields=sample(width="900"), revision=0, status="draft"))
        one, two, _ = self.lines()
        self.assertEqual(one["laborSetting"], changed["setting"])
        self.assertEqual(two["laborSetting"], b)
        self.assertEqual(one["fields"]["width"], "900")
        self.assertEqual(self.price(revision=1, fields=None, version=2, method="JE", discount=0)["setting"],
                         changed["setting"])
        audit = self.db.execute("SELECT after_value FROM quote_ledger_events WHERE action LIKE '调整人工成本%'")
        self.assertEqual([row[0] for row in audit], ["JA × 1", "JE × 0.85", "JE × 0"])

    def test_invalid_inputs_conflicts_and_cad_failures_write_nothing(self):
        count = self.db.total_changes
        for changes in (dict(method="AE"), dict(method=None), dict(discount=""), dict(discount=-1),
                        dict(discount=True), dict(discount=None), dict(discount=float("nan")),
                        dict(discount=float("inf")), dict(grade="unknown"), dict(version=False),
                        dict(revision=False), dict(revision=1), dict(fields=None), dict(subtotal=2),
                        dict(fields=sample(series="JS", model="JS_SINGLE"))):
            with self.subTest(changes=changes), self.assertRaises(wb.Problem):
                self.price(**changes)
        self.evaluate.assert_not_called()
        for result in ({"pending": True}, {"complete": False, "subtotal": 2}, {"complete": True, "subtotal": None}):
            self.evaluate.return_value = result
            with self.assertRaises(wb.Problem):
                self.price()
        self.assertEqual(count, self.db.total_changes)
        self.evaluate.return_value = {"complete": True, "subtotal": 10}
        self.price()
        for save in (False, True):
            with self.assertRaisesRegex(wb.Problem, "刷新") as stale:
                self.price(method="JE", save=save)
            self.assertEqual(stale.exception.status, 409)
        self.assertEqual(self.lines()[0]["laborSetting"]["method"], "JA")

    def test_admin_can_verify_an_unassigned_customer_without_claiming_it(self):
        db = self.db
        key = "aba8f418-a26f-4819-aa33-75702757cecf"
        customer = json.dumps(dict(name="试算客户", pendingOwner=True))
        db.execute("INSERT INTO customers VALUES(?,?,1,'','test',1,?)", (key, wb.COMPANY, customer))
        db.execute("UPDATE quotes SET header=json_set(header,'$.customerId',?) WHERE id=?", (key, QUOTE))
        db.principal = SimpleNamespace(id=db.owner, role="admin")
        self.price()
        self.assertEqual(tuple(db.execute("SELECT owner,data FROM customers WHERE id=?", (key,)).fetchone()),
                         ("", customer))
        db.execute("UPDATE customers SET owner='other',data=? WHERE id=?", (json.dumps(dict(name="试算客户")), key))
        db.principal = SimpleNamespace(id=db.owner, role="sales")
        with self.assertRaises(wb.Problem) as denied:
            self.price(version=1, method="JE")
        self.assertEqual(denied.exception.status, 403)

    def test_frozen_lines_and_approved_quotes(self):
        self.db.execute("UPDATE lines SET status='submitted' WHERE id=?", (KEYS[0],))
        self.db.execute("INSERT INTO costing VALUES ('record',?,?,0,'{}','today')", (QUOTE, KEYS[1]))
        for i in (0, 1):
            with self.assertRaises(wb.Problem) as locked:
                self.price(i, fields=None)
            self.assertEqual(locked.exception.status, 409)
        self.db.execute("INSERT INTO quote_versions VALUES ('v1',?,?,1,'{}','today','a','r')", (wb.COMPANY, QUOTE))
        with self.assertRaises(wb.Problem) as approved:
            self.price(2)
        self.assertEqual(approved.exception.status, 409)
        self.evaluate.assert_not_called()

    def test_new_return_revision_can_change_its_rule_but_not_a_historical_receipt(self):
        settings = self.price()["setting"]
        receipt = json.dumps({"line": self.lines()[0]})
        self.db.execute("INSERT INTO costing VALUES ('record',?,?,0,?,'today')", (QUOTE, KEYS[0], receipt))
        self.db.execute("UPDATE lines SET status='submitted' WHERE id=?", (KEYS[0],))
        wb.record_review_return(self.db, QUOTE, "V1", "核对宽度", "审批员")
        with self.assertRaises(wb.Problem):
            self.price(version=1, fields=None, method="JE")
        wb.save_line(self.db, QUOTE, KEYS[0], dict(fields=sample(width="900"), revision=0, status="draft",
                                                   unitPriceCents=1000))
        self.assertEqual(self.lines()[0]["laborSetting"], settings)
        current = self.price(version=1, revision=1, fields=None, method="JE")
        self.assertEqual(current["setting"]["method"], "JE")
        self.assertEqual(self.db.execute("SELECT snapshot FROM costing").fetchone()[0], receipt)
        self.db.execute("UPDATE quote_review_rounds SET submitted_at='today' WHERE quote_id=?", (QUOTE,))
        with self.assertRaisesRegex(wb.Problem, "审核"):
            self.price(version=2, revision=1, fields=None)

    def test_selection_routes_require_the_right_account_and_http_verb(self):
        roles = dict(owner="sales", colleague="sales", manager="sales", costing="costing")
        with self.db as db:
            for user, role in roles.items():
                wb.accounts.create(db, user, user, role, "office", False, PASSWORD, "test")
            wb.accounts.grant_administrator(db, wb.accounts.find(db, "manager")["id"], "test")
            db.execute("UPDATE office_accounts SET temporary=0")
            db.execute("UPDATE quotes SET owner=? WHERE id=?", (wb.accounts.find(db, "owner")["id"], QUOTE))
        server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        self.addCleanup(server.server_close)
        origin = server.office_origin = f"http://127.0.0.1:{server.server_port}"
        server.role, server.origins, server.db_path = "sales", {origin}, self.path
        server.login_attempts, server.auth_slots = wb.accounts.LoginAttempts(), wb.BoundedSemaphore(4)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        path = f"/api/selection/quotes/{QUOTE}"
        endpoint = path + f"/lines/{KEYS[0]}/labor-"
        for user, expected in (("colleague", 404), ("costing", 403), ("manager", 403), ("owner", 200)):
            client = Client(origin)
            self.assertEqual(client.request("/login", form=dict(username=user, password=PASSWORD))[0], 303)
            status, _, body = client.request(endpoint+"setting", data=request(), method="PUT", route="selection")
            self.assertEqual(status, expected, body)
        saved = json.loads(body)["setting"]
        status, _, data = client.request(path)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data)["lines"][0]["laborSetting"], saved)
        for target, verb, expected in (("setting", "POST", 404), ("preview", "PUT", 404), ("preview", "POST", 200)):
            status, _, body = client.request(endpoint+target, data=request(version=1, method="JE"),
                                             method=verb, route="selection")
            self.assertEqual(status, expected, body)
        self.assertEqual(json.loads(client.request(path)[2])["lines"][0]["laborSetting"], saved)
