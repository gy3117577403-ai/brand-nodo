"""Isolated material administration, picker and frozen quote checks."""
import json
import tempfile
import threading
import unittest
import uuid
from unittest.mock import patch
from contextlib import closing
from decimal import Decimal
from pathlib import Path

from selection_fixture import fixture, wb
from test_office_access import Client, PASSWORD
from workspace_common import Problem

A, B, C, D = "accessory-rate-1", "accessory-rate-2", "auxiliary-rate-3", "auxiliary-rate-4"
BASE = "/api/price-library"
API = BASE + "/materials/"
mat, prices = wb.material_catalog, wb.price_library


def seed(path):
    wb.init(path)
    with closing(wb.connect(path)) as db:
        catalog = path.parent / "parts.json"
        catalog.write_text(json.dumps({"company": wb.COMPANY, "items": [
            dict(id=key, kind=key.split("-")[0], code=code, name=name, price=price, measure="piece",
                 unit="件", basis="业务价", version=1, specification="测试规格", selectable=True, category=category)
            for key, code, name, price, category in [
                (A, "JN-ATT-010", "A3 资料盒", "16.8123", "柜内安装"),
                (B, "JN-ATT-011", "A4 资料盒", "9.00", "柜内安装"),
                (C, "MS813", "小方锁", "4", "锁具与门控"),
                (D, "D-4", "挂件", None, "挂装与移动"),
            ]
        ]}), encoding="utf-8")
        prices.import_snapshot(db, wb.COMPANY, catalog)


class MaterialTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / "materials.sqlite3"
        seed(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.company = wb.COMPANY

    def apply(self, **payload):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            plan = mat.plan(self.db, self.company, payload, True)
            return mat.apply(self.db, self.company, dict(payload, check=plan["check"]), True, "admin", wb.now())

    def test_combined_sales_ae_keeps_parts_from_both_former_series(self):
        info = mat.catalog(self.db, self.company)
        selection = mat.context(info, model="AE_SINGLE", series="AE")
        for series in ("AE", "JA", "JE"):
            self.assertTrue(mat.matches([series], selection))
        self.assertFalse(mat.matches(["JP"], selection))
        self.assertFalse(mat.matches(["JA"], mat.context(info, model="AE-101")))
        self.assertFalse(mat.matches(["JE"], mat.context(info, model="JA_SINGLE", series="JA")))
        for key, family in ((A, "JA"), (C, "JE"), (B, "JP")):
            self.apply(action="scope", ids=[key], mode="replace", targets=[family])
        fields = {"series": "AE", "model": "AE_SINGLE"}
        self.assertEqual(mat.incompatible(self.db, self.company, fields, [A, C, B]), [B])
        picks = prices.quote_picks(self.db, self.company,
            {"accessory": [{"id": A, "revision": 1, "perUnit": 1}],
             "auxiliary": [{"id": C, "revision": 1, "perUnit": 1}]},
            {}, cabinet=fields, confirm=True)
        self.assertEqual([picks["accessory"][0]["id"], picks["auxiliary"][0]["id"]], [A, C])

    def match(self, key, token, task="match", **fields):
        import mount_directory
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return mount_directory.update(self.db, self.company, dict(
                id=key, revision=mount_directory.directory(self.db, self.company)["revision"], matchToken=token, kind="material", task=task, **fields), "test", wb.now())

    @patch("mount_adaptations.ready", return_value=True)
    def test_ae_matching_independent_scopes(self, _ready):
        import mount_directory
        import mount_adaptations
        def state():
            return mount_directory.directory(self.db, self.company)["adaptations"][A]
        def save(scope, task="match"):
            self.match(A, state()["matchToken"], task, scope=scope)
        self.apply(action="scope", ids=[A], mode="replace", targets=["AE"])
        left, right, double = "AE-101:left", "AE-101:right", "AE-202"
        initial = state()["matchToken"]
        save(left)
        self.assertEqual(state()["scopes"], [left])
        with self.assertRaises(Problem):
            self.match(A, initial, scope=right)
        with self.assertRaises(Problem):
            save("AE-101")
        for hand in ("left", "right"):
            with self.subTest(hand=hand):
                def add():
                    mount_adaptations.check_new(self.db, self.company, dict(model="AE-101", doorHinge=hand),
                                                [dict(id=A, name=A, version=1)], [])
                if hand == "left":
                    add()
                else:
                    with self.assertRaises(Problem):
                        add()
        save("all")
        self.assertEqual(state()["scopes"], [left, right, double])
        save(right, "unmatch")
        self.assertEqual(state()["scopes"], [left, double])
        self.apply(action="scope", ids=[A], mode="replace", targets=["AE-101"])
        self.assertEqual(state()["scopes"], [left])
        with self.assertRaises(Problem):
            save(double)
        save(left, "unmatch")
        self.assertEqual(state()["scopes"], [])

    def test_ae_matching_requires_explicit_choice_after_cabinet_assignment(self):
        import mount_directory
        import mount_audit
        def state():
            return mount_directory.directory(self.db, self.company)["adaptations"][A]
        def assign(targets):
            return self.apply(action="scope", ids=[A], mode="replace", targets=targets)
        assign(["AE-101"])
        self.assertEqual(state()["admitted"], ["AE-101:left", "AE-101:right"])
        self.assertEqual(state()["scopes"], [])  # price-only fixture has no valid mesh
        with self.assertRaises(Problem):
            self.match(A, state()["matchToken"])
        with patch("mount_adaptations.ready", side_effect=lambda item, fit, scope, *args: scope.endswith(":right")):
            original = mat.assignments(self.db, self.company)
            self.assertEqual(state()["available"], ["AE-101:right"])
            self.assertEqual(state()["scopes"], [])
            token = state()["matchToken"]
            self.match(A, token)
            self.assertEqual(state()["scopes"], ["AE-101:right"])
            self.assertEqual(mat.assignments(self.db, self.company), original)
            self.match(A, state()["matchToken"], "unmatch")
            self.assertEqual(state()["scopes"], [])
            with self.assertRaises(Problem):
                self.match(A, token)
            self.match(A, state()["matchToken"])
            assign(["AE-202"])
            self.assertEqual(state()["scopes"], [])
        self.assertEqual(state()["admitted"], ["AE-202"])
        def audit():
            return mount_audit.report(self.db, self.company, dict(admittedOnly=True), None)
        self.assertEqual([(r["id"],r["scope"]) for r in audit()["rows"]], [(A, "AE-202")])
        removed = assign([])
        self.assertEqual(state()["admitted"], [])
        self.assertEqual(audit()["materials"], 0)
        self.apply(action="restore", batch=removed["id"])
        self.assertEqual(state()["admitted"], ["AE-202"])
        self.apply(action="scope", ids=[A], mode="all")
        self.assertEqual(state()["admitted"], [])
        with self.assertRaises(wb.Problem):
            self.apply(action="scope", ids=[A], mode="keep", aeRule=True)
        assign(["AE"])
        self.assertEqual(len(state()["admitted"]), 3)
        self.assertNotIn("aeRule", mat.assignments(self.db, self.company)[A])

    def test_move_across_libraries_with_frozen_selection_and_price_edits(self):
        db, company = self.db, self.company
        old = dict(prices.find(db, company, A))
        pick = dict(id=A, revision=1, perUnit=2)
        original = prices.quote_picks(db, company, {"accessory": [pick]}, {})
        with db:
            line = wb.register(db, *fixture())["lines"][0]
            db.execute("UPDATE lines SET fields=? WHERE id=?",
                       (json.dumps(dict(line["fields"], catalogParts=original)), line["key"]))
        fields = db.execute("SELECT fields FROM lines WHERE id=?", (line["key"],)).fetchone()[0]
        move = self.apply(action="move", kind="auxiliary", ids=[A, B])
        self.assertEqual(move["count"], 2)
        self.assertEqual(dict(prices.find(db, company, A)), dict(old, kind="auxiliary"))
        log = mat.history(db, company, A)["items"][0]
        self.assertEqual(log["changes"][0]["refs"]["quotes"], 1)
        self.assertEqual(prices.quote_history(db, company, db.owner, A, "admin")["items"][0]["price"], old["price"])
        self.assertEqual(prices.quote_picks(db, company, original, original, confirm=True), original)
        with self.assertRaises(Problem):
            prices.quote_picks(db, company, {"accessory": [pick]}, {})
        with self.assertRaises(Problem):
            prices.quote_picks(db, company, {"auxiliary": [pick]}, original)
        current = prices.quote_picks(db, company, {"auxiliary": [pick]}, {})
        self.assertEqual(current["auxiliary"], original["accessory"])
        with db:
            prices.update_price(db, company, A, dict(price="20", basis="业务价", revision=1, note="样例"))
        self.apply(action="restore", batch=move["id"])
        row = prices.find(db, company, A)
        self.assertEqual((row["kind"], row["revision"], row["price"]), ("accessory", 2, "20.0000"))
        self.assertEqual(db.execute("SELECT fields FROM lines WHERE id=?", (line["key"],)).fetchone()[0], fields)
        self.assertEqual(prices.quote_picks(db, company, original, original), original)
        self.apply(action="move", ids=[D], kind="accessory")
        self.assertIsNone(prices.find(db, company, D)["price"])

    def test_ae_scope_transition_and_incompatible_drafts(self):
        db, company = self.db, self.company
        def eligible(model):
            return {row["id"] for kind in prices.MODEL_KINDS for row in
                    prices.directory(db, company, kind, "sales", None, None, "q", "l", office=True,
                                     picking={"model": model})["items"]}
        self.assertEqual(eligible("AE-101"), {A, B, C, D})
        self.assertEqual(mat.assignments(db, company), {})
        self.apply(action="scope", ids=[A], mode="replace", targets=["AE-101", "JA"])
        self.apply(action="scope", ids=[B], mode="append", targets=["AE", "AE-101"])
        self.apply(action="scope", ids=[C], mode="all")
        self.assertEqual(eligible("AE-202"), {B, C, D})
        with db:
            mat.configure(db, company, dict(action="strict", series="AE", enable=True))
        self.assertEqual(eligible("AE-101"), {A, B, C})
        self.assertEqual(eligible("AE-202"), {B, C})
        self.assertEqual(eligible("JA_SINGLE"), {A, C, D})
        self.assertEqual(eligible("JE_DOUBLE"), {C, D})
        records = prices.directory(db, company, "accessory", "engineering", None, None, office=True, picking={"model": "AE-202"})
        self.assertFalse(records["canManage"])
        self.assertTrue(records["canInspect"])
        self.assertFalse(records["items"][0]["applicable"])
        self.assertIsNone(records["items"][0]["price"])
        raw = {"accessory": [dict(id=A, revision=1, perUnit=1)]}
        saved = prices.quote_picks(db, company, raw, {}, cabinet={"model": "AE-101"})
        wrong = {"model": "AE-202"}
        self.assertEqual(prices.quote_picks(db, company, raw, saved, cabinet=wrong), saved)
        for parts, prior in [(raw, {}), (raw, saved), (None, saved)]:
            with self.assertRaises(Problem):
                prices.quote_picks(db, company, parts, prior, cabinet=wrong, confirm=True)
        self.apply(action="scope", ids=[B], mode="remove", targets=["AE-101"])
        self.assertEqual(eligible("AE-101"), {A, C})
        self.assertEqual(eligible("AE-202"), {B, C})
        self.apply(action="scope", ids=[A, B], mode="append", targets=["AE"])
        self.apply(action="scope", ids=[A], mode="replace", targets=[])
        self.assertEqual(eligible("AE-101"), {B, C})
        with db:
            mat.configure(db, company, dict(action="strict", series="AE", enable=False))
        self.assertEqual(eligible("AE-101"), {A, B, C, D})

    def test_conflict_does_not_overwrite_later_edits_or_other_rows(self):
        db, company = self.db, self.company
        self.apply(action="scope", ids=[A, B], mode="append", targets=["AE"])
        payload = dict(action="move", ids=[A, B], kind="auxiliary")
        stale = mat.plan(db, company, payload, True)
        self.apply(action="category", ids=[B], category="门内安装")
        with self.assertRaises(Problem), db:
            db.execute("BEGIN IMMEDIATE")
            mat.apply(db, company, dict(payload, check=stale["check"]), True, "admin", wb.now())
        with self.assertRaises(Problem):
            self.apply(action="restore", batch=1)
        self.assertEqual(len(mat.history(db, company)["items"]), 2)
        self.assertEqual(mat.history(db, "other")["items"], [])
        self.assertEqual(prices.find(db, company, A)["kind"], "accessory")
        self.assertEqual(mat.assignments(db, company)[B]["category"], "门内安装")
        self.assertEqual(mat.assignments(db, company)[A]["targets"], ["AE"])

    def test_engineering_draft_survives_move_and_incompatible_generation_is_blocked(self):
        db, company = self.db, self.company
        project = wb.engineering_projects
        with db:
            key = project.create(db, company, "zhou", dict(id=str(uuid.uuid4()), name="样例箱", model="AE-202",
                dimensions=dict(width="1000", height="700", depth="300"), material="SECC", thickness="1.5"))
            def read_project():
                return db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (key,)).fetchone()
            row = read_project()
            draft = json.loads(row["draft"])
            draft["parts"] = [dict(id=C, name="小方锁", kind="auxiliary", code="MS813", unit="件",
                                   version=1, specification="测试规格", perUnit=1)]
            project.save_draft(db, row, None, dict(version=1, value=draft, base=json.loads(row["draft_base"])))
        move = self.apply(action="move", ids=[C], kind="accessory")
        self.assertEqual(mat.history(db, company)["items"][0]["changes"][0]["refs"]["drafts"], 1)
        self.apply(action="scope", ids=[C], mode="replace", targets=["AE-101"])
        row = read_project()
        self.assertEqual(json.loads(row["draft"])["parts"], draft["parts"])
        with patch.object(wb.engineering_cabinet, "queue_model") as queue:
            with self.assertRaises(Problem) as caught:
                project.generate(db, row, None, row["draft_version"], None, wb.standard_parts)
            self.assertEqual(caught.exception.status, 409)
            self.assertIn("小方锁", caught.exception.message)
            queue.assert_not_called()
            self.apply(action="scope", ids=[C], mode="append", targets=["AE-202"])
            with self.assertRaises(Problem):
                project.generate(db, row, None, row["draft_version"], None, wb.standard_parts)
            queue.assert_not_called()
            # The price-only fixture has no geometry. Supply only the missing
            # technical adapter, retaining the real scope and matching checks.
            with patch("mount_adaptations.ready", return_value=True):
                import mount_directory
                with self.assertRaises(Problem):
                    project.generate(db, row, None, row["draft_version"], None, wb.standard_parts)
                queue.assert_not_called()
                self.match(C, mount_directory.directory(db, company)["adaptations"][C]["matchToken"])
                project.generate(db, row, None, row["draft_version"], None, wb.standard_parts)
            queue.assert_called_once()
            part = queue.call_args.args[2]["assembly"][0]
            self.assertEqual((part["id"], part["kind"]), (C, "accessory"))
        self.assertEqual(move["count"], 1)

    def test_custom_catalog_and_sales_totals(self):
        db, company = self.db, self.company
        with db:
            # Business price alone is not an approved sale. Keep the two
            # prices different to verify that moving an item never swaps them.
            for key, sale in ((B, "8.00"), (C, "6.00")):
                prices.update_price(db, company, key, dict(revision=1, basis="业务价", note="测试销售价",
                                                         details=dict(salesPrice=sale)))
            mat.configure(db, company, dict(action="add", code="X", name="测试箱"))
            info = mat.configure(db, company, dict(action="add", code="X-2", parent="X", name="测试双开"))
        self.assertEqual(mat.context(info, "X-2", "JA")["series"], "X")
        self.assertNotIn("X", {g["code"] for g in mat.catalog(db, "other")["families"]})
        with self.assertRaises(Problem):
            mat.configure(db, company, dict(action="add", code="ae-101", name="重复编码"))
        fields = dict(series="JA", accessories=[dict(id=B, revision=2, perUnit=2)],
                      purchased=[dict(id=C, revision=2, perUnit=1)])
        def quote():
            return list(wb.quick_quote.attachment_groups(db, company, {"fields": {}}, fields, Decimal("1")))
        self.assertEqual({part["id"]: price for part, price, *_ in quote()}, {B: Decimal("8.00"), C: Decimal("6.00")})
        self.assertEqual(sum(row[-1] for row in quote()), Decimal("22.00"))
        self.apply(action="move", kind="auxiliary", ids=[B])
        fields["purchased"].extend(fields.pop("accessories"))
        self.assertEqual(sum(row[-1] for row in quote()), Decimal("22.00"))
        self.apply(action="scope", ids=[B], mode="replace", targets=["X"])
        with self.assertRaises(Problem):
            quote()


class ManagementApiTests(unittest.TestCase):
    def test_management_permissions_independent_from_price_permissions(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "api.sqlite3"
            seed(path)
            with closing(wb.connect(path)) as db, db:
                for role in ["sales", "engineering", "admin", "costing"]:
                    wb.accounts.create(db, role, role, "sales" if role == "admin" else role,
                                       "team", role == "costing", PASSWORD, "test")
                wb.accounts.grant_administrator(db, wb.accounts.find(db, "admin")["id"], "test")
                db.execute("UPDATE office_accounts SET temporary=0")
            with wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler) as server:
                origin = server.office_origin = "http://127.0.0.1:" + str(server.server_port)
                server.role, server.origins, server.db_path = "sales", {origin}, path
                server.login_attempts, server.auth_slots = wb.accounts.LoginAttempts(), wb.BoundedSemaphore(4)
                server.price_assets = server.price_covers = server.price_viewer = None
                worker = threading.Thread(target=server.serve_forever, daemon=True)
                worker.start()
                try:
                    self.check_roles(origin)
                finally:
                    server.shutdown()
                    worker.join()

    def check_roles(self, origin):
        preferences = set()
        for role in ["sales", "costing", "engineering", "admin"]:
            with self.subTest(role=role):
                client = Client(origin)
                self.assertEqual(client.request("/login", form=dict(username=role, password=PASSWORD))[0], 303)
                def call(path, data=None, expected=200):
                    status, _, raw = client.request(path, data=data, route="prices")
                    self.assertEqual(status, expected, raw.decode(errors="replace"))
                    return json.loads(raw)
                catalog = call(BASE + "?kind=accessory")
                key = catalog["materialCatalog"]["preferenceKey"]
                self.assertRegex(key, r"^[a-f0-9]{24}$")
                self.assertNotIn(key, preferences)
                preferences.add(key)
                self.assertEqual(call(BASE + "?kind=auxiliary")["materialCatalog"]["preferenceKey"], key)
                self.assertNotIn("preferenceKey", call(BASE + "?kind=accessory&picking=1")["materialCatalog"])
                self.assertEqual(catalog["canManage"], role in mat.MANAGERS)
                self.assertEqual(catalog["canMaintain"], role != "engineering")
                standard = call(API + "simulate", dict(model="AE-101", width=600, height=800, depth=250,
                                                        baseHeight=0, material="steel", hinge="right", thickness=1.5))
                self.assertEqual("total" in standard, role != "engineering")
                bom = dict(document=str(wb.uuid.uuid4()), revision=0, units=10,
                           spec=dict(model="JA", door="single", width=600, height=800, depth=250,
                                     baseHeight=0, material="steel", hinge="left", thickness=1.5))
                self.assertFalse(call(API + "bom"))
                estimate = call(API + "bom", bom)
                self.assertEqual("total" in estimate, role != "engineering")
                stored = call(API + "bom-save", dict(bom, check=estimate["check"]))
                self.assertEqual(stored["revision"], 1)
                self.assertEqual(call(API + "bom?id=" + bom["document"] + "&revision=1"), stored)
                call(API + "bom-save", dict(bom, check=estimate["check"]), 409)
                if role == "engineering":
                    call(API + "rates", dict(rows=[]), 403)
                    call(API + "rates?id=" + A, expected=403)
                else:
                    call(API + "rates?id=" + A)
                payload = dict(action="move", ids=[A], kind="auxiliary" if role != "admin" else "accessory")
                if role not in mat.MANAGERS:
                    for action in ["preview", "apply", "configure", "fitting", "standards"]:
                        call(API + action, payload, 403)
                    call(API + "fitting?id=" + A, expected=403)
                    call(API + "history", expected=403)
                    call(API + "directory", expected=403)
                    continue
                directory = call(API + "directory")
                self.assertNotIn("price", directory["items"][0])
                addition = dict(action="directory", task="add", kind="category", name="范围测试" + role,
                                scope="both", revision=directory["revision"])
                plan = call(API + "preview", addition)
                self.assertEqual(call(API + "apply", dict(addition, check=plan["check"]))["directoryCount"], 1)
                self.assertTrue(any(e["name"] == addition["name"] for e in call(API + "directory")["entries"]))
                preview = call(API + "preview", payload)
                self.assertEqual("price" in preview["changes"][0], role == "admin")
                self.assertEqual(call(API + "apply", dict(payload, check=preview["check"]))["count"], 1)
                log = call(API + "history?id=" + A)["items"][0]
                self.assertNotIn("price", log["changes"][0])
                self.assertEqual(log["actor"], role)
                call(API + "configure", dict(action="strict", enable=role == "engineering", series="AE"))
                result = call(API + "check", dict(model="AE-101", ids=[A]))
                self.assertEqual(result["invalid"], [A] if role == "engineering" else [])
