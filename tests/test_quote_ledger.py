import json
import tempfile
import threading
import unittest
import uuid
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from quote_flow_fixture import wb
from test_office_access import Client

BASE = "/api/workspace/quote-ledger"
PASSWORD = "local-ledger-password"
COMPANY = wb.COMPANY


class QuoteLedgerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.directory.cleanup)
        cls.db_path = Path(cls.directory.name) / "quotes.sqlite3"
        wb.init(cls.db_path)
        cls.members = {}
        with closing(wb.connect(cls.db_path)) as db, db:
            for name, team in (("sales-a", "office"), ("sales-manager", "office"), ("sales-b", "other")):
                wb.accounts.create(db, name, name, "sales", team, False, PASSWORD, "fixture")
                db.execute("UPDATE office_accounts SET temporary=0 WHERE username=?", (name,))
                found = wb.accounts.find(db, name)
                if name == "sales-manager":
                    db.execute("INSERT INTO office_quote_reviewers VALUES(?)", (found["id"],))
                cls.members[name] = wb.accounts.account(found)
        cls.service = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        cls.origin = f"http://127.0.0.1:{cls.service.server_port}"
        cls.service.role = "sales"
        cls.service.office_origin = cls.origin
        cls.service.origins = {cls.origin}
        cls.service.login_attempts = wb.accounts.LoginAttempts()
        cls.service.auth_slots = wb.BoundedSemaphore(4)
        cls.service.db_path = cls.db_path
        cls.service.price_assets = None
        cls.service.cad_exchange = None
        cls.thread = threading.Thread(target=cls.service.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.service.shutdown()
        cls.service.server_close()
        cls.thread.join()

    def login(self, name="sales-a"):
        client = Client(self.origin)
        status, _, _ = client.request("/login", form={"username": name, "password": PASSWORD})
        self.assertEqual(status, 303)
        return client

    def request(self, client, path, data=None, status=200):
        code, _, body = client.request(path, data=data, route="sales-workspace")
        self.assertEqual(code, status, body.decode(errors="replace"))
        return json.loads(body)

    def draft(self, code, user="sales-a"):
        member = self.members[user]
        key = str(uuid.uuid4())
        with closing(wb.connect(self.db_path, principal=member)) as db, db:
            return wb.register(db, {
                "id": key, "companyId": COMPANY, "ownerId": member.id, "kind": "quote", "code": code,
                "owner": member.name, "customer": "槐岑钣金工坊", "subject": "立式控制柜",
                "createdAt": wb.now(),
                "lines": [{"key": str(uuid.uuid4()), "number": 1, "name": "柜体",
                           "unit": "台", "quantity": "1", "files": [{"name": "柜体.pdf", "part": "drawing"}]}],
            }, {"drawing": b"%PDF-1.4\n% synthetic quotation fixture"})

    def test_batch_trash_blocks_stale_tokens_and_restores_the_attachment(self):
        sales = self.login()
        other = self.login("sales-b")
        a = self.draft("S19801")
        b = self.draft("S19802")
        foreign = self.draft("S19803", "sales-b")
        a_id, b_id = a["id"], b["id"]
        file_id = a["lines"][0]["files"][0]["id"]
        params = {"action": "trash", "items": [{"id": ident} for ident in (a_id, b_id, foreign["id"])]}
        checked = self.request(sales, BASE + "/changes", params)["items"]
        self.assertEqual([row["status"] for row in checked], ["ready", "ready", "skipped"])
        self.assertNotIn("code", checked[2])
        with closing(wb.connect(self.db_path, principal=self.members["sales-a"])) as db, db:
            db.execute("UPDATE lines SET revision=revision+1 WHERE quote_id=?", (b_id,))
        original = self.request(sales, BASE + "/changes", {**params, "apply": True, "items": checked[:2]})["items"]
        self.assertEqual([row["status"] for row in original], ["applied", "skipped"])
        self.assertEqual(sales.request("/api/selection/quotes/" + a_id)[0], 404)
        missing = sales.request("/api/selection/files/" + file_id)[0]
        self.assertEqual(missing, 404)
        self.assertEqual(self.request(other, BASE)["records"], [])
        self.request(other, BASE + "/" + a_id, status=404)
        restored = self.request(sales, BASE + "/changes", {"action": "restore", "items": [{"id": a_id}]})["items"]
        self.request(sales, BASE + "/changes", {"action": "restore", "items": restored, "apply": True})
        self.assertEqual(sales.request("/api/selection/files/" + file_id)[2], b"%PDF-1.4\n% synthetic quotation fixture")
        old = self.request(sales, BASE + "/changes", {**params, "items": checked[:1], "apply": True})["items"][0]
        self.assertEqual(old["status"], "skipped")
        actions = self.request(sales, BASE + "/history?quote=" + a_id)["items"]
        self.assertEqual({entry["action"] for entry in actions}, {"新建报价", "移入回收站", "恢复草稿"})

    def test_technical_request_between_preview_and_apply_blocks_removal(self):
        sales = self.login()
        target = self.draft("S90118")
        url = "/api/selection/quotes/" + target["id"]
        status, _, data = sales.request(url + "/deletion")
        self.assertEqual(status, 200)
        confirmation = {"token": json.loads(data)["token"]}
        params = {"action": "trash", "items": [{"id": target["id"]}]}
        checked = self.request(sales, BASE + "/changes", params)["items"]
        self.assertEqual(checked[0]["status"], "ready")
        with closing(wb.connect(self.db_path, principal=self.members["sales-a"])) as db, db:
            db.execute("""INSERT INTO quote_technical_costings
                          (company,id,quote_id,owner,team,state,snapshot,created_at)
                          VALUES(?,?,?,?,?,'pending','{}',?)""",
                       (COMPANY, str(uuid.uuid4()), target["id"], db.owner, "office", wb.now()))
        for request in (dict(params, apply=True, items=checked), params):
            row = self.request(sales, BASE + "/changes", request)["items"][0]
            self.assertEqual(row["status"], "skipped")
            self.assertIn("技术核算", row["reason"])
        for path, payload in (("/deletion", None), ("/deletion", confirmation), ("/clear-draft", confirmation)):
            status, _, data = sales.request(url + path, data=payload, route="selection")
            self.assertEqual(status, 409, data)
            self.assertIn("技术核算", data.decode())
        self.assertEqual(sales.request(url)[0], 200)
        self.assertEqual(sales.request("/api/selection/files/" + target["lines"][0]["files"][0]["id"])[0], 200)

    def test_undo_applies_only_to_the_same_removal(self):
        sales = self.login()
        quote = self.draft("S90117")
        target = {"id": quote["id"]}

        def change(action, item, apply=True):
            return self.request(sales, BASE + "/changes", {
                "action": action, "apply": apply, "items": [item]})["items"][0]

        def remove():
            receipt = change("trash", change("trash", target, False))
            self.assertEqual(receipt["status"], "applied")
            row = next(r for r in self.request(sales, BASE)["records"] if r["id"] == target["id"])
            self.assertEqual(row["restoreToken"], receipt["restoreToken"])
            return dict(target, token=receipt["restoreToken"])

        previous = remove()
        self.assertEqual(change("restore", previous)["status"], "applied")
        current = remove()
        self.assertEqual(change("restore", previous)["status"], "skipped")
        self.assertEqual(change("restore", current)["status"], "applied")

    def test_supervisor_scope_and_approved_version_after_archiving(self):
        lead = self.login("sales-manager")
        sales = self.login()
        foreign = self.draft("S19805", "sales-b")
        quote = self.draft("S19806")
        a_id = quote["id"]
        stamp = (datetime.now(timezone.utc) - timedelta(minutes=15)).isoformat(timespec='milliseconds')
        version_id = str(uuid.uuid4())
        snapshot = {
            "customer": quote["customer"], "subject": quote["subject"], "material": "SPCC", "process": "折弯",
            "validUntil": (datetime.now(timezone.utc) + timedelta(days=2)).date().isoformat(), "amountCents": 4500,
            "lines": [{"lineId": quote["lines"][0]["key"], "name": "柜体", "quantity": 1, "unit": "台",
                       "unitPriceCents": 4500, "specification": "600 × 800 × 250", "revision": "A1",
                       "drawing": "柜体.pdf", "fileId": quote["lines"][0]["files"][0]["id"]}],
        }
        with closing(wb.connect(self.db_path, principal=self.members["sales-a"])) as db, db:
            db.execute("INSERT INTO quote_versions VALUES(?,?,?,?,?,?,?,?)",
                       (version_id, COMPANY, a_id, 1, wb.encoded(snapshot), stamp, "实测主管", "SP-006"))
            wb.quote_flow.register_dispatch(db, COMPANY, db.owner, version_id,
                                            {"occurredAt": stamp, "channel": "email", "recipient": "客户经办人"})
            wb.quote_flow.add_followup(db, COMPANY, db.owner, version_id, {
                "id": str(uuid.uuid4()), "lineId": None, "outcome": "lost", "reason": "无预算", "note": "客户终止比选",
                "previousId": None, "nextAt": None,
            })
        self.request(sales, BASE + "?scope=all", status=403)
        self.request(lead, BASE + "/" + foreign["id"] + "?scope=all", status=404)
        detail = self.request(lead, BASE + "/" + a_id + "?scope=all")
        self.assertEqual(detail["approved"]["version"], "V1")
        check = self.request(lead, BASE + "/changes", {"action": "archive", "scope":"all", "items":[{"id":a_id}]})
        self.assertEqual(check["items"][0]["status"], "ready")
        self.request(lead, BASE + "/changes", {**check, "action":"archive", "scope":"all", "apply": True})
        archived = self.request(sales, BASE)["records"]
        self.assertEqual(next(item for item in archived if item["id"] == a_id)["state"], "archived")
        self.assertEqual(self.request(sales, BASE + "/" + a_id + "?version=" + version_id)["lines"][0]["name"], "柜体")
        self.assertEqual(sales.request("/api/quote-flow/versions/" + version_id)[0], 200)

    def test_import_revalidates_duplicates_and_retries_idempotently(self):
        sales = self.login()
        original = self.draft("S19808")
        member = self.members["sales-a"]
        with closing(wb.connect(self.db_path, principal=member)) as db, db:
            wb.customers.save(db, COMPANY, member.id, {
                "id": str(uuid.uuid4()), "name": "苇丘装备工坊", "alias": "苇丘", "status": "合作中",
            }, private=True)
        line = {"line": 2, "code": original["code"], "customer": "苇丘装备工坊",
                "subject": "配电柜询价", "product": "控制柜", "quantity": "1", "unit": "台"}
        rejected = {**line, "line": 3, "quantity": "两台"}
        rows = [line, rejected]
        params = {"batch": str(uuid.uuid4()), "rows": rows}
        check = self.request(sales, BASE + "/import", params)["items"]
        self.assertEqual([item["status"] for item in check], ["duplicate", "skipped"])
        line["newCode"] = True
        approved = self.request(sales, BASE + "/import", params)["items"][0]
        self.assertEqual(approved["status"], "ready")
        line["token"] = approved["token"]
        result = self.request(sales, BASE + "/import", {**params, "apply": True})["items"]
        again = self.request(sales, BASE + "/import", {**params, "apply": True})["items"]
        self.assertEqual(result[0]["code"], again[0]["code"])
        imported = [doc for doc in self.request(sales, "/api/selection/quotes") if doc["code"] == result[0]["code"]]
        self.assertEqual(len(imported), 1)
        self.assertEqual((imported[0]["subject"], imported[0]["customerAlias"], imported[0]["lines"][0]["status"]),
                         ("配电柜询价", "苇丘", "draft"))
