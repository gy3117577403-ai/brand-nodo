"""nodo · private personnel directory imports and read access with synthetic records."""
from copy import deepcopy
from io import BytesIO
import json
import os
from pathlib import Path
import sqlite3
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request

from staff_directory_fixture import importer, inputs
import preview_accounts_test as preview
from test_office_access import Client
from workspace_common import Problem

staff = importer.directory


class ImportChecks(unittest.TestCase):
    def test_reconcile_by_department_and_name(self):
        chart, sheet, counts = inputs()
        payload = importer.prepare(chart, list(reversed(sheet)), counts)
        self.assertEqual(importer.stats(payload), dict(people=48, organizations=12, occupied=8,
                         duplicateGroups=1, missingJobs=4, missingNumbers=48, pending=47, unreviewed=1))
        self.assertEqual(len({p["source"] for p in payload["people"]}), 48)
        self.assertEqual([p["name"] for p in payload["people"]], [r[1] for r in reversed(sheet)])
        self.assertFalse(any("source" in p for p in staff.present(payload)["people"]))

    def test_cached_checks_are_recomputed(self):
        try:
            import openpyxl  # noqa: F401
            import xlsxwriter
        except ImportError:
            self.skipTest("Workbook checks require openpyxl and xlsxwriter")
        chart, rows, counts = inputs()

        def load(mode):
            content = BytesIO()
            with xlsxwriter.Workbook(content, {"in_memory": True}) as book:
                for title, header, body in (("员工名单", importer.HEADER, rows),
                                            ("部门汇总", importer.SUMMARY, counts)):
                    sheet = book.add_worksheet(title)
                    sheet.write_row(4, 0, header)
                    for i, row in enumerate(body, 5):
                        sheet.write_row(i, 0, row)
                    if title == "员工名单":
                        sheet.write_formula(9, 5, '=IF(C10="","岗位为空","")', None,
                                            "" if mode == "stale" else "岗位为空")
                        if mode == "formula":
                            sheet.write_formula(5, 1, '="invalid"', None, rows[0][1])
                    else:
                        sheet.write_formula(len(body) + 4, 1, f"=SUM(B6:B{len(body)+4})",
                                            None, 42 if mode == "total" else len(rows))
            with patch.object(Path, "read_bytes", return_value=content.getvalue()):
                return importer.prepare(chart, *importer.workbook_rows(Path("sample.xlsx")))

        self.assertEqual(load("valid"), importer.prepare(chart, rows, counts))
        for mode in ("stale", "formula", "total"):
            with self.subTest(mode=mode), self.assertRaises(Problem):
                load(mode)

    def test_conflicting_inputs_rejected(self):
        for issue in ("code", "job", "summary", "missing", "employee_no", "department", "demo", "active", "two_roles"):
            with self.subTest(issue=issue), self.assertRaises(Problem):
                chart, sheet, counts = inputs()
                first, second = chart["people"][:2]
                if issue == "code":
                    first["code"] = second["code"]
                if issue == "job":
                    first["assignments"][0]["title"] = "已改岗"
                if issue == "summary":
                    counts[-1] = ("合计", 47, 4, 47, 1)
                if issue == "missing":
                    chart["people"].pop()
                if issue == "employee_no":
                    sheet[0] = (*sheet[0][:3], "089", *sheet[0][4:])
                if issue == "department":
                    first["assignments"][0]["unitId"] = 9
                if issue in ("demo","active"):
                    first[issue] = issue == "demo"
                if issue == "two_roles":
                    first["assignments"].append(second["assignments"][0])
                importer.prepare(chart,sheet,counts)

    def test_hierarchy_not_collapsed_or_cyclic(self):
        chart, sheet, counts = inputs()
        groups = [d for d in importer.prepare(chart,sheet,counts)["units"] if d["name"] == "装配组"]
        self.assertEqual(len(groups), 2)
        self.assertNotEqual(groups[0]["parent"], groups[1]["parent"])
        for parent in (4, None, 389):
            chart["units"][3]["parentId"]=parent
            with self.assertRaises(Problem):
                importer.prepare(chart,sheet,counts)

    def test_ambiguous_rows_fail_closed(self):
        chart, sheet, counts = inputs()
        sheet[-1]=sheet[0]
        with self.assertRaises(Problem):
            importer.prepare(chart,sheet,counts)


class DirectoryTests(unittest.TestCase):
    start_server = preview.PreviewAccountsTest.start_server

    def setUp(self):
        preview.PreviewAccountsTest.setUp(self)
        local = patch.dict(os.environ, LOCALAPPDATA=self.folder.name)
        local.start()
        self.addCleanup(local.stop)
        self.path = staff.store_path(self.database)
        self.data = importer.prepare(*inputs())
        self.stamp = staff.digest(self.data)

    def install(self):
        return importer.run(self.database,self.data,self.stamp)

    def test_readonly_dry_run_replay_and_conflict(self):
        before = self.database.read_bytes()
        report = importer.run(self.database, self.data)
        self.assertEqual(report["status"],"ready")
        self.assertFalse(self.path.exists())
        with self.assertRaises(Problem):
            importer.run(self.database,self.data,"outdated")
        self.assertFalse(self.path.exists())
        self.assertEqual(self.install()["status"],"imported")
        self.assertEqual(staff.snapshot(self.path,self.database),self.data)
        saved = self.path.read_bytes()
        self.assertEqual(self.install()["status"],"unchanged")
        changed = deepcopy(self.data)
        changed["people"][0]["title"] = "岗位变更"
        with self.assertRaises(Problem):
            importer.run(self.database,changed,staff.digest(changed))
        self.assertEqual(self.path.read_bytes(),saved)
        self.assertEqual(before,self.database.read_bytes())
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_accounts").fetchone()[0],3)

    def test_partial_import_never_published(self):
        with patch.object(importer.os,"link",side_effect=OSError("publish")):
            with self.assertRaises(OSError):
                self.install()
        self.assertFalse(self.path.exists())

    def test_wrong_workspace_or_damaged_file(self):
        self.install()
        with self.assertRaises(Problem):
            staff.snapshot(self.path,Path(self.folder.name)/"other.sqlite3")
        db=sqlite3.connect(self.path)
        with db:
            db.execute("UPDATE employees SET review='变更' WHERE ordinal=1")
        db.close()
        with self.assertRaises(Problem):
            staff.snapshot(self.path,self.database)

    def request(self, client, method="GET"):
        req = Request(client.origin+staff.PATH,headers={"X-NODO-Request":"staff-directory"},method=method)
        try:
            result=client.opener.open(req,timeout=5)
        except HTTPError as exc:
            result=exc
        with result:
            return result.code,result.headers,result.read()

    def login(self, origin, user):
        client=Client(origin)
        self.assertEqual(client.request("/login",form={"username":user,"password":"local-check"})[0],303)
        return client

    def test_access_scope_and_cache(self):
        server, origin = self.start_server()
        self.assertEqual(self.request(Client(origin))[0],401)
        admin=self.login(origin,"000")
        self.assertEqual(self.request(admin)[0],403)
        self.install()
        with self.db:
            self.db.execute("INSERT INTO office_quote_reviewers VALUES(?)",(preview.accounts.find(self.db,"001")["id"],))
        for user in ("001","002"):
            client=self.login(origin,user)
            self.assertEqual(self.request(client)[0],403)
        self.assertEqual(admin.request(staff.PATH)[0],403)
        status,headers,raw=self.request(admin)
        self.assertEqual(status,200)
        self.assertEqual(headers["Cache-Control"],"no-store")
        self.assertEqual(len(json.loads(raw)["people"]),48)
        self.assertNotIn(b"sample-",raw)
        self.assertEqual(self.request(admin,"HEAD")[0],204)
        self.assertEqual(admin.request(staff.PATH,form={})[0],405)
        server.office_origin="https://office.invalid"
        self.assertEqual(self.request(admin)[0],403)

    def test_private_office_config(self):
        for host, prefix, client in (("10.1.2.4", "0.0.0.0/0", "10.1.2.3"),
                                     ("10.1.2.4", "10.1.2.0/24", "10.1.3.3"),
                                     ("10.1.3.4", "10.1.2.0/24", "10.1.2.3"),
                                     ("127.0.0.1", "127.0.0.0/8", "127.0.0.1"),
                                     ("office.invalid", "10.1.2.0/24", "10.1.2.3")):
            with self.subTest(host=host, prefix=prefix), self.assertRaises(ValueError):
                staff.OfficeNetwork("http://" + host, prefix, client)
        private = Path(self.folder.name) / "separate"
        with patch.dict(os.environ, NODO_PERSONNEL_DIR=str(private)):
            self.assertEqual(staff.store_path(self.database), private / self.path.name)

    def test_office_admin_setup_and_proxy(self):
        self.install()
        server, origin = self.start_server()
        host, ip = "10.1.2.4:8000", "10.1.2.3"
        address = "http://" + host
        server.origins = {address}
        server.office_origin = address
        server.office_network = staff.OfficeNetwork(address, "10.1.2.0/24", ip)
        with self.db:
            self.db.execute("UPDATE office_accounts SET temporary=1 WHERE username='000'")

        def forward(client, source=ip, name=host, proto="http"):
            client.opener.addheaders = [("X-Forwarded-For", source), ("X-Forwarded-Host", name),
                                        ("X-Forwarded-Proto", proto)]
        def login(client, username="000", password="local-check"):
            return client.request("/login", form=dict(username=username, password=password), origin=address)

        admin = Client(origin)
        self.assertEqual(login(admin)[0], 401)
        forward(admin, "10.1.2.22")
        self.assertEqual(login(admin)[0], 401)
        forward(admin)
        self.assertEqual(login(admin)[1]["Location"], "/account/password")
        self.assertEqual(self.request(admin)[0], 403)
        forward(admin, "10.1.2.22")
        self.assertEqual(admin.request("/account/password")[0], 403)
        forward(admin)
        form = dict(password="local-check", new_password="updated-check", confirmation="updated-check")
        self.assertEqual(admin.request("/account/password", form=form, origin=address)[0], 303)
        self.assertEqual(self.request(admin)[0], 200)
        for source, name, proto in (("10.1.2.3, 10.1.2.5", host, "http"), (ip, host, "https"),
                                    (ip, "other.invalid", "http"), ("10.1.3.2", host, "http")):
            forward(admin, source, name, proto)
            self.assertEqual(self.request(admin)[0], 403)
            self.assertEqual(admin.request("/project-workbench.html")[0], 403)
        forward(admin, "10.1.2.22")
        self.assertEqual(self.request(admin)[0], 200)
        self.assertEqual(admin.request("/logout", form={}, origin=address)[0], 303)
        self.assertEqual(login(admin)[0], 401)
        self.assertEqual(login(admin, password="updated-check")[0], 303)
        page = admin.request("/project-workbench.html?view=staff")[2]
        self.assertTrue(json.loads(page.split(b'id="nodo-account">', 1)[1].split(b'</script>', 1)[0])["staffDirectory"])
        sales = Client(origin)
        self.assertEqual(login(sales, "001")[0], 303)
        forward(sales)
        self.assertEqual(self.request(sales)[0], 403)

    def test_designated_admin_can_change_initial_password_across_office(self):
        self.install()
        server, origin = self.start_server()
        host = "10.1.2.4:8000"
        address = "http://" + host
        server.origins = {address}
        server.office_origin = address
        server.office_network = staff.OfficeNetwork(address, "10.1.2.0/24", "10.1.2.3")
        with self.db:
            self.db.execute("UPDATE office_accounts SET temporary=1 WHERE username IN ('000','001')")
            selected = preview.accounts.find(self.db, "000")["id"]
            other = preview.accounts.find(self.db, "001")["id"]
            preview.accounts.grant_administrator(self.db, other, "test")

        def source(client, ip):
            client.opener.addheaders = [("X-Forwarded-For", ip), ("X-Forwarded-Host", host),
                                        ("X-Forwarded-Proto", "http")]

        def login(client, username="000", password="local-check"):
            return client.request("/login", form=dict(username=username, password=password), origin=address)

        with patch.dict(os.environ, NODO_LAN_SETUP_ACCOUNT_ID=selected):
            first = Client(origin)
            source(first, "10.1.3.22")
            self.assertEqual(login(first)[0], 401)
            source(first, "10.1.2.22")
            self.assertEqual(login(first, "001")[0], 401)
            self.assertEqual(login(first, password="wrong")[0], 401)
            self.assertEqual(login(first)[1]["Location"], "/account/password")
            self.assertEqual(first.request("/account/password")[0], 200)
            self.assertEqual(self.request(first)[0], 403)
            form = dict(password="local-check", new_password="new-office", confirmation="new-office")
            source(first, "10.1.3.22")
            self.assertEqual(first.request("/account/password", form=form, origin=address)[0], 403)
            source(first, "10.1.2.22")
            self.assertEqual(first.request("/account/password", form=form, origin=address)[0], 303)
            second = Client(origin)
            source(second, "10.1.2.89")
            self.assertEqual(login(second, password="new-office")[1]["Location"], "/")
            self.assertEqual(self.request(second)[0], 200)
            source(second, "10.1.3.22")
            self.assertEqual(self.request(second)[0], 403)

    def test_existing_sessions_require_verified_admin_login(self):
        self.install()
        server, origin = self.start_server()
        with self.db:
            admin = preview.accounts.account(preview.accounts.find(self.db,"000"))
            old = preview.accounts.new_session(self.db, admin)
        def read(path, token):
            req = Request(origin+path, headers={
                "Cookie": preview.accounts.ACCESS_COOKIE+"="+token, "X-NODO-Request":"staff-directory"})
            try:
                result=Client(origin).opener.open(req,timeout=5)
            except HTTPError as exc:
                result=exc
            with result:
                return result.code
        self.assertEqual(read("/project-workbench.html",old),200)
        self.assertEqual(read(staff.PATH,old),403)
        self.assertEqual(read(staff.PATH,preview.accounts.LOGIN_PREFIX+old),401)
        self.assertEqual(self.request(self.login(origin,"000"))[0],200)

    def test_direct_switch_does_not_grant_employee_access(self):
        self.install()
        server,origin=self.start_server()
        server.preview_account_switch=True
        server.preview_direct_accounts={"000","001","002"}
        client=self.login(origin,"001")
        code,_,_=client.request(preview.preview_accounts.PATH,form={"number":"000"})
        self.assertEqual(code,200)
        self.assertEqual(self.request(client)[0],403)
        self.assertEqual(self.request(client,"HEAD")[0],403)
        page=client.request("/project-workbench.html?view=staff")[2]
        self.assertFalse(json.loads(page.split(b'id="nodo-account">',1)[1].split(b'</script>',1)[0])["staffDirectory"])
        admin=self.login(origin,"000")
        self.assertEqual(self.request(admin)[0],200)
        page=admin.request("/project-workbench.html?view=staff")[2]
        self.assertNotIn(self.data["people"][0]["name"].encode(),page)
        self.assertTrue(json.loads(page.split(b'id="nodo-account">',1)[1].split(b'</script>',1)[0])["staffDirectory"])
        self.assertEqual(admin.request("/logout",form={})[0],303)
        self.assertEqual(self.request(admin)[0],401)


if __name__=="__main__":
    unittest.main()
