"""Synthetic organization, permission proposal and workflow tests. No real files."""
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.request import Request

from staff_directory_fixture import inputs, importer, seed, wb
import preview_accounts_test as preview
from test_office_access import Client
from workspace_common import Problem
import organization as org
import staff_planning as planning

staff = importer.directory


class Management(unittest.TestCase):
    start_server = preview.PreviewAccountsTest.start_server

    def setUp(self):
        preview.PreviewAccountsTest.setUp(self)
        env = patch.dict(os.environ, LOCALAPPDATA=self.folder.name)
        env.start()
        self.addCleanup(env.stop)
        self.base = importer.prepare(*inputs())
        importer.run(self.database, self.base, staff.digest(self.base))
        self.data = self.read()
        self.ids = [p["id"] for p in self.data["people"]]

    def read(self, command=None):
        return org.session(self.database, self.base, wb.COMPANY, "管理员", command)

    def send(self, action, payload, reason=""):
        self.data = self.read(dict(revision=self.data["revision"], action=action, data=payload, reason=reason))
        return self.data["history"][0]["ids"][0]

    def people(self, which, **patch):
        return self.send("person", dict(ids=[self.ids[i] for i in which], patch=patch))

    def plan(self, flow, slots, key="", team="office", ref="", reason=""):
        return self.send("plan", dict(id=key, flow=flow, label="协作预排", team=team, ref=ref, slots=slots), reason)

    def move(self, key, move, reason=""):
        return self.send("move", dict(id=key, move=move), reason)

    def test_baseline_immutable_and_undo(self):
        path = staff.store_path(self.database)
        original = path.read_bytes()
        self.assertFalse(org.store_path(self.database).exists())
        self.assertEqual(len(self.data["roles"]), 12)
        self.assertNotIn("sample-", json.dumps(self.data))
        self.people([0, 1], review="已复核", team="office", roles=["sales", "design"])
        self.assertEqual(self.read()["people"][1]["group"], "office")
        self.assertEqual(self.data["history"][0]["title"], "批量修改")
        self.send("undo", {})
        self.assertEqual(self.read()["people"][1]["review"], "待复核")
        self.assertFalse(self.data["canUndo"])
        with self.assertRaises(Problem):
            self.send("undo", {})
        self.assertEqual(path.read_bytes(), original)

    def test_conflict_and_atomic_errors(self):
        self.people([0], number="A.100")
        with self.assertRaises(Problem) as exc:
            self.read(dict(revision=0, action="undo", data={}))
        self.assertEqual(exc.exception.status, 409)
        with self.assertRaises(Problem):
            self.people([1], number="a.100")
        for bad in [dict(review="已复核"), dict(roles=["invented"]), dict(name="覆盖"),
                    dict(account=True), dict(status="on"), dict(team="other")]:
            with self.subTest(bad=bad), self.assertRaises(Problem):
                self.people([1, 4], **bad)
        self.assertEqual(self.read()["revision"], 1)
        self.assertEqual(self.read()["people"][1]["review"], "待复核")
        self.assertIsNone(self.read()["people"][1]["number"])

    def test_asymmetric_manager_and_unique_ids(self):
        self.people([1], manager=self.ids[2])
        with self.assertRaises(Problem):
            self.people([2], manager=self.ids[1])
        with self.assertRaises(Problem):
            self.people([2], status="离职")
        changed = self.send("person", dict(ids=[], create=True, patch={
            "name": self.data["people"][1]["name"], "department": self.data["units"][2]["id"]}))
        self.assertNotIn(changed, self.ids)
        self.assertEqual(len(self.data["people"]), 49)
        self.assertEqual(self.data["people"][-1]["review"], "待复核")

    def test_units_inheritance_and_no_unintentional_role_grant(self):
        units = self.data["units"]
        def unit(n, **kw):
            obj = dict(units[n])
            obj["parent"] = units[obj["parent"]]["id"] if obj["parent"] is not None else ""
            return self.send("unit", {**obj, **kw})
        with self.assertRaises(Problem):
            unit(1, parent=units[4]["id"])
        with self.assertRaises(Problem):
            unit(2, active=False)
        unit(1, team="office")
        self.assertEqual(self.data["people"][3]["group"], "office")
        self.assertFalse(self.data["people"][3]["roles"])
        with self.assertRaises(Problem):
            unit(0, active=False)
        self.send("unit", dict(id="", name="外联组", kind="team", active=True, parent=units[1]["id"], team=""))
        self.assertEqual(len(self.data["units"]), 13)

    def test_job_catalog_and_secondary_positions(self):
        job = self.send("job", dict(id="", name="核算专员", active=True))
        self.people([4], job=job, review="已复核")
        with self.assertRaises(Problem):
            self.people([4], extra=[job])
        with self.assertRaises(Problem):
            self.send("job", dict(id=job, name="核算专员", active=False))
        self.people([1], extra=[job])
        self.send("job", dict(id=job, name="成本专员", active=True))
        self.assertEqual(self.read()["people"][4]["title"], "成本专员")

    def test_role_templates_and_privilege_boundary(self):
        for role in self.data["roles"].values():
            planning.validate_role(role)
        item = dict(self.data["roles"]["sales"], id="", name="只读资料岗", scope="本部门",
                    rights={"客户管理": []}, sensitive=[])
        key = self.send("role", item)
        self.people([1], roles=[key])
        for bad in [dict(active=False), dict(scope="global"), dict(rights={"客户管理": ["审批"]}),
                    dict(sensitive=["全部"]), dict(admin=True)]:
            with self.subTest(bad=bad), self.assertRaises(Problem):
                self.send("role", {**item, "id": key, **bad})
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_administrators").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_accounts").fetchone()[0], 3)

    def test_eligibility_scope_and_revocation(self):
        slots = {"技术分配": [self.ids[0]]}
        for patch in [{}, {"team": "office", "review": "已复核", "roles": ["sales"]},
                      {"team": "", "roles": ["techLead"]}]:
            if patch:
                self.people([0], **patch)
            with self.assertRaises(Problem):
                self.plan("技术交接", slots)
        self.people([0], team="office")
        key = self.plan("技术交接", slots)
        with self.assertRaises(Problem):
            self.move(key, "start")
        self.people([0], status="停用")
        self.assertTrue(self.read()["plans"][key]["issues"])
        self.move(key, "cancel", "调整安排")
        with self.assertRaises(Problem):
            self.move(key, "start")

    def test_full_simulated_order_immutable_source(self):
        initial = self.database.read_bytes()
        self.people([0, 1], roles=list(self.data["roles"]), review="已复核", team="office")
        steps = planning.FLOWS["订单全流程"][1]
        slots = {s["label"]: [self.ids[0]] for s in steps}
        with self.assertRaises(Problem):
            self.plan("订单全流程", slots)
        for stage in ("订单评审", "技术审核"):
            slots[stage] = [self.ids[1]]
        slots["生产执行"].append(self.ids[1])
        key = self.plan("订单全流程", slots)
        self.move(key, "start")
        self.move(key, "next")
        with self.assertRaises(Problem):
            self.move(key, "back")
        self.move(key, "back", "资料不全")
        self.assertEqual(self.data["plans"][key]["index"], 0)
        self.move(key, "next")
        with self.assertRaises(Problem):
            self.plan("订单全流程", {**slots, "销售制单": [self.ids[1]]}, key, reason="变更")
        for _ in steps[1:]:
            self.move(key, "next")
        self.assertEqual(self.data["plans"][key]["status"], "已完成")
        self.assertEqual(self.database.read_bytes(), initial)
        self.assertEqual(self.db.execute("SELECT count(*) FROM order_work").fetchone()[0], 0)

    def test_grouped_order_reference_and_reassignment(self):
        other = Path(self.folder.name) / "other.sqlite3"
        wb.init(other)
        db = wb.connect(other)
        with db:
            seed(db)
        db.close()
        self.database = other
        self.data = self.read()
        self.ids = [p["id"] for p in self.data["people"]]
        ref = self.data["catalog"]["sources"]["order"][0]["id"]
        self.people([0, 1], roles=["ship"], review="已复核", team="office")
        slots = {"发货": [self.ids[0]]}
        for team, source in [("external", ref), ("office", "unknown")]:
            with self.assertRaises(Problem):
                self.plan("生产与交付", slots, team=team, ref=source)
        key = self.plan("生产与交付", slots, ref=ref)
        self.people([0], team="external")
        self.assertTrue(self.data["plans"][key]["issues"])
        self.plan("生产与交付", {"发货": [self.ids[1]]}, key, ref=ref, reason="人员调动")
        self.assertFalse(self.data["plans"][key]["issues"])

    def test_only_authenticated_local_admin_can_write(self):
        server, origin = self.start_server()
        server.preview_account_switch = True
        server.preview_direct_accounts = {"000", "001", "002"}
        def post(client, site=origin, route="staff-directory"):
            return client.request(staff.MANAGE, origin=site, route=route, data=dict(
                revision=0, action="person", data={"ids": self.ids[:1], "patch": {"review": "已复核"}}))[0]
        self.assertEqual(post(Client(origin)), 401)
        for name in ("001", "002", "000"):
            client = Client(origin)
            client.request("/login", form=dict(username=name, password="local-check"))
            if name != "000":
                self.assertEqual(post(client), 403)
                client.request("/api/workspace/preview-accounts", form=dict(number="000"))
                self.assertEqual(post(client), 403)
        self.assertEqual(post(client, "http://example.invalid"), 403)
        self.assertEqual(post(client, route="other"), 403)
        def marker():
            headers = {"X-NODO-Request": "staff-directory"}
            with client.opener.open(Request(origin+staff.MANAGE, headers=headers), timeout=5) as response:
                self.assertEqual(response.headers["Cache-Control"], "no-store")
                value = json.load(response)["editor"]
            with client.opener.open(Request(origin+staff.MANAGE, method="HEAD", headers=headers), timeout=5) as response:
                self.assertEqual(response.headers["X-NODO-Editor"], value)
            return value
        original = marker()
        client.request("/logout", form={})
        client.request("/login", form=dict(username="000", password="local-check"))
        self.assertNotEqual(original, marker())
        self.assertEqual(post(client), 200)
        self.assertEqual(post(client), 409)
        self.assertEqual(self.read()["people"][0]["review"], "已复核")
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_accounts").fetchone()[0], 3)


if __name__ == "__main__":
    unittest.main()
