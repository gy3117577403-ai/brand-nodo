"""nodo · private avatars, scope limits and authenticated record-level authorization."""
import base64
from datetime import date, timedelta
from io import BytesIO
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch
import uuid

from PIL import Image

import test_staff_management as setup
import test_staff_access as steps
import test_order_work as operations
from order_work_fixture import NUMBER, prepare_production, work, wb
import accounts
import account_profile
import staff_access as access
import staff_business
import staff_planning
import portraits
from workspace_common import Problem


def jpeg(size=256):
    img = Image.new("RGB", (size, size), "#397785")
    f = BytesIO()
    img.save(f, "JPEG", exif=b"Exif\0\0private-coordinates")
    return "data:image/jpeg;base64," + base64.b64encode(f.getvalue()).decode()


class Staff(unittest.TestCase):
    setUp = setup.Management.setUp
    start_server = setup.Management.start_server
    read = setup.Management.read
    send = setup.Management.send
    people = setup.Management.people
    ready = steps.Access.ready
    confirm = steps.Access.confirm
    profile = steps.Access.profile
    verify = steps.Access.verify

    def edit(self, photo):
        return self.send("accountEdit", {"ids": [self.ids[3]], "patch": {}, "portrait": photo})

    def photo(self):
        return self.read(dict(revision=self.data["revision"], action="portraitRead", data=dict(id=self.ids[3])))

    def test_avatar_independent_of_authorization_and_preparation(self):
        self.ready()
        self.confirm(3)
        pid = self.ids[3]
        row = self.data["accountChecks"][pid]
        self.send("accountDraft", dict(mode="batch", items=[dict(id=pid, entry=row["entry"], stamp=row["stamp"])]))
        self.edit(jpeg())
        self.assertTrue(self.data["accountChecks"][pid]["prepared"])
        self.assertTrue(self.profile(3)["approved"])
        self.assertNotIn("data:image", json.dumps(self.data["history"]))
        self.assertFalse(self.data["personalAccounts"])
        for source, size in ((self.data["thumbnails"][pid], 64), (self.photo()["photo"], 256)):
            binary = base64.b64decode(source.split(",")[1])
            self.assertNotIn(b"private-coordinates", binary)
            with Image.open(BytesIO(binary)) as img:
                self.assertEqual(img.size, (size, size))
                self.assertFalse(img.getexif())
        self.edit("")
        self.assertFalse(self.photo()["photo"])
        self.send("undo", {})
        self.assertTrue(self.photo()["photo"])

    def test_atomic_rejection_and_bulk_block(self):
        for data in ("data:image/jpeg;base64,IA==", "data:image/svg+xml,<svg/>", jpeg(384), None, 3):
            with self.assertRaises(Problem):
                self.send("accountEdit", dict(ids=[self.ids[3]], patch={"name":"未保存"}, portrait=data))
        with self.assertRaises(Problem):
            self.send("accountEdit", dict(ids=self.ids[:2], patch={}, portrait=jpeg()))
        self.assertEqual(self.read()["revision"], 0)
        self.assertEqual(self.data["people"], self.read()["people"])

    def test_avatar_separate_from_compatibility_summary(self):
        self.edit(jpeg())
        with self.assertRaises(Problem):
            self.read(dict(revision=0, action="portraitRead", data=dict(id=self.ids[3])))
        summary = setup.org.session(self.database, self.base, wb.COMPANY, "管理员", summary=True)
        self.assertNotIn("thumbnails", summary)
        self.assertNotIn("data:image", json.dumps(summary))
        self.assertFalse(account_profile.thumbnails(self.db, accounts.account(accounts.find(self.db, "000"))))

    def test_password_session_settings_and_revoke_others(self):
        _, origin = self.start_server()
        a, b = setup.Client(origin), setup.Client(origin)
        for client in (a, b):
            self.assertEqual(client.request("/login", form=dict(username="001", password="local-check"))[0], 303)
        actor = accounts.account(accounts.find(self.db, "001"))
        def post(**body):
            return a.request(account_profile.PATH, data={"id": actor.id, **body}, route="account-profile")
        self.assertEqual(post(action="portrait", version=0, photo=jpeg(), roles=["admin"])[0], 422)
        self.assertEqual(post(action="portrait", version=0, photo=jpeg(), id="other")[0], 409)
        code, _, body = post(action="portrait", version=0, photo=jpeg())
        self.assertEqual(code, 200)
        self.assertEqual(len(json.loads(body)["sessions"]), 2)
        self.assertNotIn("digest", body.decode())
        self.assertFalse(account_profile.thumbnails(self.db, type("Actor", (), {"team":"other"})()))
        self.assertEqual(post(action="portrait", version=0, photo="")[0], 409)
        self.assertEqual(post(action="portrait", version=1, photo="")[0], 200)
        self.assertEqual(len(json.loads(post(action="endOthers")[2])["sessions"]), 1)
        self.assertEqual(b.request("/api/workspace/order-work")[0], 401)
        self.assertEqual(a.request("/")[0], 200)

    def test_switched_identity_cannot_change_portrait(self):
        server, origin = self.start_server()
        server.preview_account_switch = True
        server.preview_direct_accounts = {"000", "001"}
        client = setup.Client(origin)
        client.request("/login", form=dict(username="000", password="local-check"))
        self.assertEqual(client.request("/api/workspace/preview-accounts", form={"number":"001"})[0], 200)
        payload = dict(id=accounts.find(self.db, "001")["id"], version=0, action="portrait", photo=jpeg())
        self.assertEqual(client.request(account_profile.PATH, data=payload, route="account-profile")[0], 403)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM office_portraits").fetchone()[0], 0)

    def test_team_task_and_expiration_are_independent(self):
        self.ready(3, ["design", "sales"])
        self.confirm(3)
        limit = {"design": dict(taskOnly=True, until=access.today())}
        self.send("assignRoles", dict(ids=[self.ids[3]], roles=["design","sales"], limits=limit))
        self.assertFalse(self.profile(3)["approved"])
        self.confirm(3)
        menu = lambda case: {i["menu"] for i in self.verify(3, case)["active"]}
        self.assertIn("技术交接", menu("mine"))
        self.assertNotIn("技术交接", menu("unassigned"))
        next_day = (date.fromisoformat(access.today())+timedelta(days=1)).isoformat()
        with patch.object(access, "today", return_value=next_day):
            self.assertIn("订单管理", menu("mine"))
            self.assertNotIn("技术交接", menu("mine"))
        self.send("assignRoles", dict(ids=[self.ids[3]], roles=["sales"]))
        self.assertFalse(self.data["roleLimits"][self.ids[3]])

    def test_invalid_scope_limit_or_batch_cannot_elevate(self):
        self.ready()
        pid = self.ids[3]
        for v in [dict(until="2001-01-01"), dict(until="bad"), dict(project="unknown"),
                  dict(taskOnly="false"), dict(scope="全公司")]:
            with self.assertRaises(Problem):
                self.send("assignRoles", dict(ids=[pid], roles=["design"], limits={"design":v}))
        with self.assertRaises(Problem):
            self.send("assignRoles", dict(ids=self.ids[:2], roles=["sales"], limits={}))
        with self.assertRaises(Problem):
            self.send("role", dict(self.data["roles"]["design"], id="design", scopes={"组织管理":"全公司"}))

    def test_crew_does_not_expand_to_department_or_handling_team(self):
        self.ready(5, ["factoryLead"])
        self.send("role", dict(self.data["roles"]["factoryLead"],id="factoryLead",scopes={"生产管理":"本班组"}))
        self.confirm(5)
        menu = lambda case: {i["menu"] for i in self.verify(5, case)["active"]}
        self.assertIn("生产管理", menu("crew"))
        self.assertNotIn("生产管理", menu("outsideCrew"))
        self.assertIn("质量管理", menu("outsideCrew"))
        self.assertNotIn("生产管理", menu("team"))

    def test_scoped_project_and_field_filter(self):
        template = dict(staff_planning.templates()["sales"], scope="指定项目", sensitive=["客户联系方式","成本"])
        policy = access.Policy("p","co","unit","office",{"staff":template},
                               limits={"staff":dict(project="project",until=access.today())})
        order = access.Resource("o","unit","office",("p",),"o","co",project="project")
        self.assertTrue(policy.grants("订单管理","编辑", order))
        from dataclasses import replace
        for other in [replace(order,project="elsewhere"),replace(order,team="ext"),replace(order,company="ext")]:
            self.assertFalse(policy.grants("订单管理","编辑",other))
        self.assertEqual(policy.project("客户管理","",order,{"客户联系方式":"分机","成本":1},("成本",)),{"客户联系方式":"分机"})
        self.assertFalse(access.Policy("p","co","unit","office",{"staff":template}).grants("订单管理","编辑",order))


class Bound(unittest.TestCase):
    """The only binding here is in a disposable database of synthetic identities."""
    start_server = setup.Management.start_server
    read = setup.Management.read
    send = setup.Management.send
    people = setup.Management.people
    confirm = steps.Access.confirm
    profile = steps.Access.profile
    payload = operations.OrderWorkTest.payload
    case = operations.OrderWorkTest.case
    act = operations.OrderWorkTest.act
    send_order = operations.OrderWorkTest.send

    def setUp(self):
        operations.OrderWorkTest.setUp(self)
        self.database = Path(self.db.execute("PRAGMA database_list").fetchone()[2])
        env = patch.dict(os.environ, LOCALAPPDATA=str(self.database.parent))
        env.start()
        self.addCleanup(env.stop)
        self.base = setup.importer.prepare(*setup.inputs())
        setup.importer.run(self.database,self.base,setup.staff.digest(self.base))
        self.data = self.read()
        self.ids = [p["id"] for p in self.data["people"]]
        self.people([5], roles=["factory"], manager=self.ids[0], team="office", number="002", review="已复核")
        self.send("assignRoles", dict(ids=[self.ids[5]], roles=["factory"],
                  limits={"factory":dict(project=NUMBER,until=access.today())}))
        self.confirm(5)
        with self.db:
            people = {p.username:p for p in work.roster(self.db).values()}
            prepare_production(self.db, people)
        self.send_order(self.reviewer, self.payload(self.reviewer,"delegate",factory=self.engineer.id,
                        inspector=self.reviewer.id, dispatcher=self.seller.id, start=work.today(), end=work.today(),
                        materialReadyOn=work.today()))
        with self.db:
            accounts.change_password(self.db,self.engineer,"local-check",temporary=False,actor=self.engineer.id)
        _, origin = self.start_server()
        self.client = setup.Client(origin)
        self.client.request("/login",form={"username":"002","password":"local-check"})

    def bind(self):
        with self.db:
            self.db.execute("INSERT INTO office_staff_bindings VALUES(?,?)",(self.engineer.id,self.ids[5]))

    def test_trusted_record_check_cannot_be_spoofed(self):
        def report(**extra):
            return self.read(dict(revision=self.data["revision"], action="businessCheck",
                data=dict(id=self.ids[5],kind="order",ref=NUMBER,**extra)))
        self.assertFalse(report()["items"][0]["visible"])
        with self.assertRaises(Problem):
            report(team="office",assigned=[self.ids[5]])
        self.bind()
        result = report()
        self.assertEqual(result["items"][0]["actions"], ["生产"])
        self.assertNotIn("amount",json.dumps(result))
        self.assertNotIn("customer",json.dumps(result))

    def test_crew_in_actual_and_preview_use_the_same_bound_operator(self):
        self.bind()
        self.send("role", dict(self.data["roles"]["factory"], id="factory", scopes={"生产管理":"本班组"}))
        self.confirm(5)
        def report():
            return self.read(dict(revision=self.data["revision"], action="businessCheck",
                data=dict(id=self.ids[5], kind="order", ref=NUMBER)))
        self.assertEqual(report()["items"][0]["actions"], ["生产"])
        path = "/api/workspace/order-work?assigned=1"
        code, _, body = self.client.request(path)
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body)["orders"][0]["work"]["ops"], ["receiveProduction"])
        self.people([5], number="003")
        self.assertFalse(report()["linked"])
        self.assertFalse(report()["items"][0]["visible"])
        self.assertEqual(self.client.request(path)[0], 403)

    def test_live_binding_assignment_revocation_and_blocked_routes(self):
        self.bind()
        path = "/api/workspace/order-work"
        def get():
            return self.client.request(path+"?assigned=1")
        code, _, body = get()
        self.assertEqual(code,200)
        self.assertEqual(json.loads(body)["orders"][0]["work"]["ops"],["receiveProduction"])
        self.assertNotIn("amount",body.decode())
        self.assertEqual(self.client.request("/api/workspace/staff-directory")[0],403)
        self.assertEqual(self.client.request("/api/workspace/preview-accounts")[0],403)
        def post(action, **fields):
            return self.client.request(path, data=self.payload(self.engineer,action,**fields), route="sales-workspace")[0]
        self.assertEqual(post("inspect"),403)
        self.assertEqual(post("receiveProduction", materialVerified="yes"),200)
        self.confirm(5,"revoke")
        self.assertEqual(get()[0],403)
        self.assertEqual(post("step"),403)


if __name__ == "__main__":
    unittest.main()
