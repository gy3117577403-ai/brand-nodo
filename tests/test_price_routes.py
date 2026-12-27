"""Exercise the real HTTP price routes with disposable accounts, one quote and a local SQLite file."""
import json
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path

from selection_fixture import fixture, wb
from test_material_catalog import A, BASE, seed
from test_office_access import Client, PASSWORD


FACES = BASE + "/face-prices"
HISTORY = FACES + "?id=" + A
CABINETS = BASE + "/cabinet-faces"


class PriceRouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.path = Path(temp.name) / "prices.sqlite3"
        seed(cls.path)
        accounts = dict(sales="sales", admin="sales", technical="engineering", viewer="costing", editor="costing")
        with closing(wb.connect(cls.path)) as db, db:
            for username, role in accounts.items():
                wb.accounts.create(db, username, username, role, "team", username == "editor", PASSWORD, "test")
            wb.accounts.grant_administrator(db, wb.accounts.find(db, "admin")["id"], "test")
            db.execute("UPDATE office_accounts SET temporary=0")
            sales = wb.accounts.account(wb.accounts.find(db, "sales"))
            db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.salesPrice','72.0000') WHERE id=?", (A,))
            original = json.loads(wb.price_library.find(db, wb.COMPANY, A)["metadata"])
            rule = dict(id=99, name=original["name"], unit="件", dimensions=["宽度"], references=[],
                        defaults={}, steps=[dict(label="加工", tokens=["宽度", 100, "/"], unit="元")])
            binding = dict(identity=[original.get(k) for k in ("code", "name", "specification", "unit", "material")],
                           selection=dict(rule=99, cabinet={"宽度": 600}))
            payload = dict(bindings={A: binding}, rules=[rule], materials=[])
            db.execute("INSERT INTO material_cost_library VALUES (?,?)", (wb.COMPANY, json.dumps(payload)))
        with closing(wb.connect(cls.path, principal=sales)) as db, db:
            header, parts = fixture()
            doc = wb.register(db, dict(header, ownerId=sales.id), parts)
            cls.picker = BASE + "?kind=accessory&quote=" + header["id"] + "&line=" + doc["lines"][0]["key"]
        server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        cls.addClassCleanup(server.server_close)
        cls.origin = server.office_origin = "http://127.0.0.1:" + str(server.server_port)
        server.role, server.origins, server.db_path = "sales", {cls.origin}, cls.path
        server.login_attempts, server.auth_slots = wb.accounts.LoginAttempts(), wb.BoundedSemaphore(4)
        server.price_assets = server.price_covers = server.price_viewer = None
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(server.shutdown)
        cls.clients = {name: Client(cls.origin) for name in accounts}
        for name, client in cls.clients.items():
            status, _, _ = client.request("/login", form=dict(username=name, password=PASSWORD))
            if status != 303:
                raise AssertionError(f"Test login failed for {name}: {status}")

    def read(self, who, path, expected=200, **options):
        options.setdefault("route", "prices")
        status, _, body = self.clients[who].request(path, **options)
        self.assertEqual(status, expected, body.decode(errors="replace")[:200] if status != expected else "")
        if expected == 200:
            return json.loads(body)

    def test_readonly_cabinet_library_access_and_picker_exclusion(self):
        for role in ("sales", "admin"):
            self.assertEqual(len(self.read(role, CABINETS)["rows"]), 204)
            self.read(role, CABINETS, 405, data={"rows": []})
            self.read(role, CABINETS + "?picking=1", 405)
        for role in ("technical", "viewer", "editor"):
            self.read(role, CABINETS, 403)
        for path in (FACES, HISTORY + "&id=" + A, HISTORY + "&picking=1", HISTORY + "&assembly=1",
                     HISTORY + "&quote=q&line=l"):
            self.read("sales", path, 403)
            context = path if "?" in path else path + "?picking=1"
            self.read("sales", context, 403, data={"rows": []})
        self.read("sales", FACES, 405, data={}, method="PUT")
        self.read("sales", FACES, 403, data={}, route="selection")
        self.read("sales", FACES, 403, data={}, origin="http://invalid.local")
        self.assertIn(Client(self.origin).request(HISTORY)[0], (401, 403))
        self.assertIn(Client(self.origin).request(CABINETS)[0], (401, 403))

    def test_price_permissions_atomic_revisions_and_frozen_quote(self):
        def protected_rows():
            with closing(wb.connect(self.path)) as db:
                return [list(map(tuple, db.execute("SELECT * FROM " + name + " ORDER BY rowid")))
                        for name in ("price_catalog", "material_cost_library", "material_price_changes",
                                     "quotes", "lines", "quote_versions", "material_bom_versions")]
        before = protected_rows()
        for role in ("sales", "admin", "viewer", "editor"):
            catalog = self.read(role, BASE + "?kind=accessory")
            self.assertEqual(catalog["canMaintainFaces"], role != "viewer")
            self.assertFalse(self.read(role, HISTORY)["rows"])
        item = next(r for r in catalog["items"] if r["id"] == A)
        one = dict(id=A, revision=item["revision"], rule=99, ruleVersion=item["costRuleVersion"], unit="件",
                   material="", dims={"宽度": 600}, sale="60", faceRevision=0)
        two = dict(one, dims={"宽度": 750}, sale="75")
        for role in ("technical", "viewer"):
            self.read(role, FACES, 403, data=dict(rows=[one]))
        self.read("technical", HISTORY, 403)
        self.assertEqual(self.read("sales", FACES, data=dict(rows=[one, two])), {"count": 2})
        self.read("admin", FACES, 409, data=dict(rows=[dict(one, faceRevision=1, sale="61"), two]))
        self.assertEqual(len(self.read("sales", HISTORY)["rows"]), 2)
        self.read("admin", FACES, data=dict(rows=[dict(one, faceRevision=1, sale="62")]))
        self.read("editor", FACES, data=dict(rows=[dict(two, faceRevision=1, sale="79")]))
        history = self.read("viewer", HISTORY)["rows"]
        self.assertEqual([(r["actor"], r["sale"], r["revision"]) for r in history],
                         [("editor", "79.0000", 2), ("admin", "62.0000", 2),
                          ("sales", "75.0000", 1), ("sales", "60.0000", 1)])
        for role, path in (("sales", self.picker), ("sales", BASE + "?picking=1"), ("technical", BASE)):
            result = self.read(role, path)
            self.assertNotIn("costLibrary", result)
            self.assertNotIn("canMaintainFaces", result)
            self.assertTrue(any(row["id"] == A for row in result["items"]))
            for row in result["items"]:
                self.assertFalse({"facePrices", "costRule", "costRuleVersion", "salesPrice"}.intersection(row))
                if path == self.picker or role == "technical":
                    self.assertIsNone(row["price"])
        self.assertEqual(protected_rows(), before)
        with closing(wb.connect(self.path)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM office_audit WHERE action='维护规格面价'").fetchone()[0], 3)
