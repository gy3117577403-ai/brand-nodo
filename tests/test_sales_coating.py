"""Read actual AE developments and current finish prices on an isolated draft."""
from contextlib import closing
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from selection_fixture import KEYS, QUOTE, fixture, wb
from sales_engineering_fixture import match_ae_supplies
from test_office_access import Client, PASSWORD
from test_sales_material import COMPANY, ROOT, cut, sample
import sales_material


class CoatingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        path = Path(directory.name) / "sales.sqlite3"
        wb.init(path)
        cls.db = wb.connect(path)
        cls.addClassCleanup(cls.db.close)
        cls.db.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        with cls.db as db:
            db.execute("BEGIN")
            match_ae_supplies(db, COMPANY)
            wb.register(db, *fixture())
            wb.save_line(db, QUOTE, KEYS[0], dict(fields=sample(), revision=0, status="confirmed"))

    def setUp(self):
        self.db.execute("BEGIN")
        self.addCleanup(self.db.rollback)
        self.cuts = [cut(), cut("brace", length=1740, width=34, quantity=2), cut("mount", thickness=2.5)]

    def preview(self, finish=None, *, quantity="1", parts_only=False):
        data = dict(revision=1, partsOnly=parts_only)
        if finish is not None:
            data["fields"] = sample(finish=finish, quantity=quantity)
        before = self.db.total_changes
        with patch.object(sales_material._developments, "get", return_value=self.cuts) as measure:
            result = wb.preview_material_cost(self.db, QUOTE, KEYS[0], data, cad_root=None)
            self.assertEqual(measure.call_count, 0 if parts_only else 1)
        self.assertEqual(self.db.total_changes, before)
        return result

    def setting(self, mode, version=0, *, line=0, **args):
        data = {"mode": mode, "revision": 1 if line == 0 else 0, "version": version, **args}
        return wb.save_coating_setting(self.db, QUOTE, KEYS[line], data)["setting"]

    def test_reprice_same_installed_cabinet_no_accessories_or_loss(self):
        saved = self.preview()
        plain = self.preview("平光")
        self.assertEqual(saved["supplies"], plain["supplies"])
        self.assertEqual(saved["subtotal"], plain["subtotal"])
        ledger = plain["coating"]
        self.assertEqual(ledger["source"], plain["source"])
        self.assertEqual([r["amount"] for r in ledger["rows"]], [24, 3.55, 0])
        self.assertEqual((ledger["area"], ledger["subtotal"], ledger["complete"], ledger["trial"]),
                         (0.91832, 27.55, True, True))
        self.assertEqual(saved["coating"]["subtotal"], 23.88)
        self.assertFalse(ledger["rows"][-1]["active"])
        self.assertEqual(self.preview("平光", quantity="3")["coating"]["total"], 82.65)
        self.assertNotIn("coating", self.preview(parts_only=True))

    def test_finish_choices_and_line_version_independent_of_configuration(self):
        original = wb.documents(self.db, QUOTE)["lines"][0]
        before = self.db.total_changes
        self.assertEqual(self.setting("off"), dict(version=0, mode="off"))
        self.assertEqual(self.db.total_changes, before)
        self.assertEqual(self.setting("follow"), dict(version=1, mode="follow"))
        for finish, expected in (("平光", 51.55), ("橘纹", 44.68), ("无", 0)):
            self.assertEqual(self.preview(finish)["coating"]["subtotal"], expected)
        self.setting("橘纹", 1)
        plate = self.preview("无")["coating"]
        self.assertEqual((plate["area"], plate["subtotal"], plate["complete"]), (0.8, 20.8, True))
        self.assertEqual(self.preview("平光")["coating"]["subtotal"], 48.35)
        self.setting("平光", line=1, fields=sample())
        self.assertEqual(self.setting("off", 2), dict(version=3, mode="off"))
        first, second, _ = wb.documents(self.db, QUOTE)["lines"]
        self.assertEqual(first, dict(original, coatingSetting=dict(version=3, mode="off")))
        self.assertEqual(second["coatingSetting"], dict(version=1, mode="平光"))
        events = self.db.execute("SELECT after_value FROM quote_ledger_events WHERE action LIKE '调整安装板喷涂%'")
        self.assertEqual([e[0] for e in events], ["随柜体", "橘纹", "平光", "不喷塑"])
        for finish in ("无", "不喷塑", "不喷涂"):
            none = self.preview(finish)["coating"]
            self.assertEqual((none["trial"], none["total"], none["area"]), (False, 0, 0))

    def test_current_official_rate_and_missing_or_ineligible_prices(self):
        db = self.db
        db.execute("""INSERT INTO price_catalog SELECT company,'other',kind,metadata,'16.1','业务价',note,7,0
                      FROM price_catalog WHERE id='coating-1'""")
        result = self.preview("平光")["coating"]
        self.assertEqual((result["trial"], result["subtotal"]), (False, 14.78))
        self.assertIn("V7", result["rows"][0]["source"])
        db.execute("UPDATE price_catalog SET price='20', revision=8 WHERE id='other'")
        self.assertEqual(self.preview("平光")["coating"]["subtotal"], 18.37)
        db.execute("UPDATE price_catalog SET archived=1 WHERE id='other'")
        self.assertEqual(self.preview("平光")["coating"]["subtotal"], 27.55)
        db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.effectiveFrom','2099-01-01') WHERE id='coating-1'")
        for finish in ("平光", "未维护", ""):
            missing = self.preview(finish)["coating"]
            self.assertFalse(missing["complete"])
            self.assertIsNone(missing["subtotal"])
            self.assertIn("issue", missing["rows"][0])
        self.setting("平光")
        partial = self.preview("橘纹")["coating"]
        self.assertEqual((partial["subtotal"], partial["complete"], partial["total"]), (23.88, False, None))
        self.assertIn("单价", partial["rows"][-1]["issue"])
        self.cuts[1].update(length=None, width=None, review="展开待确认")
        self.assertEqual(self.preview("橘纹")["coating"]["subtotal"], 20.8)

    def test_setting_does_not_accept_prices_stale_versions_or_historical_lines(self):
        db = self.db
        before = db.total_changes
        for args in (dict(mode="bad"), dict(mode=[]), dict(revision=False), dict(version=True), dict(revision=0),
                     dict(version=1), dict(subtotal=1), dict(fields=sample(series="JS", model="JS_SINGLE"))):
            with self.assertRaises(wb.Problem):
                self.setting(**{"mode": "平光", **args})
        self.assertEqual(db.total_changes, before)
        self.setting("平光")
        with self.assertRaisesRegex(wb.Problem, "刷新"):
            self.setting("off")
        db.execute("UPDATE lines SET status='submitted' WHERE id=?", (KEYS[0],))
        with self.assertRaisesRegex(wb.Problem, "核算"):
            self.setting("off", 1)
        db.execute("INSERT INTO quote_versions VALUES ('v1',?,?,1,'{}','today','a','r')", (COMPANY, QUOTE))
        with self.assertRaisesRegex(wb.Problem, "正式报价"):
            self.setting("off", 1)
        seed = json.loads(db.execute("SELECT seed FROM lines WHERE id=?", (KEYS[0],)).fetchone()[0])
        self.assertEqual(seed["coatingSetting"], dict(version=1, mode="平光"))

    @unittest.skipUnless(os.environ.get("NODO_TEST_CAD_ROOT"), "requires the AE development engine")
    def test_real_1000_1800_600_stainless_developments(self):
        line = wb.documents(self.db, QUOTE)["lines"][0]
        selection = sales_material.cabinet_context(self.db, COMPANY, QUOTE, line, line["fields"])
        self.cuts = sales_material.flat.measure(selection.spec, Path(os.environ["NODO_TEST_CAD_ROOT"]))
        for finish, expected in (("平光", 215.93), ("橘纹", 187.13), ("无", 0)):
            result = self.preview(finish)["coating"]
            self.assertEqual(result["total"], expected)
            self.assertAlmostEqual(result["area"], 7.197314986602 if expected else 0)
        self.setting("follow")
        self.assertEqual(self.preview("平光")["coating"]["total"], 267.15)
        self.assertEqual(self.preview("橘纹")["coating"]["total"], 231.52)


class CoatingRouteTests(unittest.TestCase):
    def test_only_owner_can_put_and_reread_mount_mode(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        path = Path(directory.name) / "office.sqlite3"
        wb.init(path)
        with closing(wb.connect(path)) as db, db:
            wb.register(db, *fixture())
            for user, role in (("owner", "sales"), ("other", "sales"), ("accounting", "costing")):
                wb.accounts.create(db, user, user, role, "office", False, PASSWORD, "test")
            db.execute("UPDATE office_accounts SET temporary=0")
            db.execute("UPDATE quotes SET owner=? WHERE id=?", (wb.accounts.find(db, "owner")["id"], QUOTE))
        server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        self.addCleanup(server.server_close)
        origin = server.office_origin = f"http://127.0.0.1:{server.server_port}"
        server.role, server.origins, server.db_path = "sales", {origin}, path
        server.login_attempts, server.auth_slots = wb.accounts.LoginAttempts(), wb.BoundedSemaphore(4)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        quote = f"/api/selection/quotes/{QUOTE}"
        endpoint = f"{quote}/lines/{KEYS[0]}/coating-setting"
        payload = dict(mode="follow", revision=0, version=0, fields=sample())
        for user, expected in (("other", 404), ("accounting", 403), ("owner", 200)):
            client = Client(origin)
            self.assertEqual(client.request("/login", form=dict(username=user, password=PASSWORD))[0], 303)
            status, _, body = client.request(endpoint, data=payload, method="PUT", route="selection")
            self.assertEqual(status, expected, body)
        self.assertEqual(client.request(endpoint, data=payload, method="POST", route="selection")[0], 404)
        self.assertEqual(client.request(endpoint, data=payload, method="PUT", route="selection")[0], 409)
        first = json.loads(client.request(quote)[2])["lines"][0]
        self.assertEqual(first["coatingSetting"], dict(mode="follow", version=1))
        self.assertEqual(first["revision"], 0)
