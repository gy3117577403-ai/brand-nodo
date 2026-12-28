"""Verified office staff, synthetic personnel and disposable quotation/order data."""
import base64
import os
import secrets
import unittest
from unittest.mock import patch
from uuid import uuid4

import test_order_work as orders
import test_staff_access as staff
from order_work_fixture import wb, work
from selection_fixture import fixture
from staff_directory_fixture import importer, inputs
import fulfillment
import quote_technical_costing as costing
import staff_business
import staff_provision


class StaffTechnical(unittest.TestCase):
    case = orders.OrderWorkTest.case
    payload = orders.OrderWorkTest.payload
    send = orders.OrderWorkTest.send
    read = staff.Access.read
    profile = staff.Access.profile

    def setUp(self):
        orders.OrderWorkTest.setUp(self)
        self.database = self.db.staff_database = self.path
        self.db.preview_fulfillment = {}
        env = patch.dict(os.environ, NODO_PERSONNEL_DIR=str(self.path.parent / "personnel"))
        env.start()
        self.addCleanup(env.stop)
        self.legacy = self.engineer
        self.base = importer.prepare(*inputs())
        self.base["people"][3]["title"] = "技术经理"
        self.base["people"][12]["title"] = "CAD制图"
        importer.run(self.database, self.base, importer.directory.digest(self.base))
        self.data = self.read()
        self.ids = [p["id"] for p in self.data["people"]]
        self.tech_lead, self.engineer, self.other, self.external = self.enrol(
            (3, "designLead"), (12, "drawing"), (5, "drawing"), (21, "designLead"))

    def enrol(self, *profiles):
        entries = []
        for n, role in profiles:
            pid = self.ids[n]
            if role not in self.data["roles"]:
                self.change("adopt", ids=[pid], proposals={pid: [role]})
            name, login = self.data["people"][n]["name"], f"staff-{n}"
            team = "external" if n == 21 else "office"
            self.change("person", ids=[pid], patch=dict(manager=self.ids[0], number=login, roles=[role],
                        review="已复核", team=team))
            self.authorize(n)
            entries.append(dict(employee=pid, username=login, name=name, team=team, role=role,
                                password=secrets.token_urlsafe()))
        staff_provision.provision(self.database, wb.COMPANY, "operator:fixture", entries)
        with self.db:
            for entry in entries:
                actor = wb.accounts.authenticate(self.db, entry["username"], entry["password"])
                wb.accounts.change_password(self.db, actor, secrets.token_urlsafe(), temporary=False, actor=actor.id)
        people = {a.username: a for a in work.roster(self.db).values()}
        return [people[e["username"]] for e in entries]

    def change(self, action, **data):
        self.data = self.read(dict(revision=self.data["revision"], action=action, data=data, reason="测试核对"))

    def authorize(self, n, mode="confirm"):
        self.change("authorize", id=self.ids[n], mode=mode, stamp=self.profile(n)["stamp"])

    def as_user(self, actor):
        pid = staff_business.binding(self.db, actor)
        self.db.staff_policy = staff_business.workspace_policy(self.database, self.db, actor, pid, wb.COMPANY)
        return self.db, wb.COMPANY, actor

    def act(self, actor, action, **data):
        self.as_user(actor)
        self.send(actor, self.payload(actor, action, **data))

    def handoff(self):
        self.act(self.seller, "edit", fields={"due": work.today()})
        self.act(self.seller, "submit")
        self.act(self.reviewer, "approve")
        task = self.case().data["tasks"][0]["id"]
        self.act(self.tech_lead, "acceptTechnical", ref=task)
        return task

    def test_handoff_questions_and_supplement_resume_the_exact_stage(self):
        old = self.seller
        self.seller, = self.enrol((10, "sales"))
        with self.db:
            self.db.execute("UPDATE quotes SET owner=? WHERE owner=?", (self.seller.id, old.id))
        self.act(self.seller, "edit", fields={"due": work.today()})
        self.act(self.seller, "submit")
        self.act(self.reviewer, "approve")
        task = self.case().data["tasks"][0]["id"]
        for actor, line in ((self.other, 0), (self.external, 0), (self.engineer, 0), (self.tech_lead, 99)):
            with self.assertRaises(wb.Problem):
                self.act(actor, "question", ref=task, line=line, note="越权")
        self.act(self.tech_lead, "question", ref=task, line=0, note="请确认门型")
        for state in ("awaitingSupervisor", "awaitingAssignment"):
            with self.assertRaises(wb.Problem):
                self.act(self.tech_lead, "return", ref=task, note="缺少产品")
            self.act(self.tech_lead, "return", ref=task, line=1, note="请补图")
            self.as_user(self.seller)
            row, = work.sales_tasks(self.case())
            self.assertEqual((row["state"], row["returnLine"], row["questions"][0]["note"]),
                             ("returned", 1, "请确认门型"))
            self.assertEqual(work.sales_todos(self.case())[0]["note"], "请补图")
            self.act(self.seller, "upload", category="技术资料", filename="资料.pdf",
                     content=base64.b64encode(b"%PDF-1.7 " + state.encode()).decode())
            file = self.case().data["files"][-1]["id"]
            self.act(self.seller, "supplement", ref=task, note="已补", files=[file])
            item, = work.inbox(*self.as_user(self.tech_lead))["items"]
            self.assertEqual(item["task"]["state"], state)
            self.assertIn(file, item["task"]["files"])
            if state == "awaitingSupervisor":
                self.act(self.tech_lead, "acceptTechnical", ref=task)
        self.act(self.tech_lead, "assignTechnical", ref=task, person=self.engineer.id)
        self.act(self.engineer, "question", ref=task, line=1, note="核对安装板")
        row, = work.sales_tasks(self.case())
        self.assertEqual((row["state"], len(row["questions"])), ("waiting", 2))
        self.act(self.engineer, "take", ref=task)
        self.act(self.engineer, "finish", ref=task, note="完成")
        review, = work.inbox(*self.as_user(self.tech_lead))["items"]
        self.assertTrue(review["task"]["reviewOnly"])
        self.assertFalse(work.inbox(*self.as_user(self.other))["items"])
        with self.assertRaises(wb.Problem):
            self.act(self.tech_lead, "question", ref=task, line=0, note="只读")

    def test_dispatch_and_drawing_review(self):
        self.assertTrue(work.inbox(*self.as_user(self.tech_lead))["supervisor"])
        self.assertTrue(work.technical_report(*self.as_user(self.tech_lead))["supervisor"])
        self.assertFalse(work.inbox(*self.as_user(self.engineer))["supervisor"])
        task = self.handoff()
        self.assertEqual(work.inbox(*self.as_user(self.external))["items"], [])
        self.assertEqual(work.inbox(*self.as_user(self.engineer))["items"], [])
        view = work.inbox(*self.as_user(self.tech_lead))
        self.assertEqual([d["id"] for d in view["designers"]], [self.engineer.id])
        for user in (self.other, self.legacy, self.external, self.tech_lead):
            with self.assertRaises(wb.Problem):
                self.act(self.tech_lead, "assignTechnical", ref=task, person=user.id)
        self.act(self.tech_lead, "assignTechnical", ref=task, person=self.engineer.id)
        self.assertEqual(len(work.technical_report(*self.as_user(self.tech_lead))["items"]), 1)
        self.assertFalse(work.technical_report(*self.as_user(self.other))["items"])
        with self.assertRaises(wb.Problem):
            self.act(self.other, "take", ref=task)
        self.act(self.engineer, "take", ref=task)
        self.act(self.engineer, "upload", ref=task, category="技术资料", filename="part.pdf",
                 content=base64.b64encode(b"%PDF-1.7").decode())
        self.act(self.engineer, "finish", ref=task, note="已核对")
        self.assertEqual(fulfillment.assigned(*self.as_user(self.external))["orders"], [])
        review, = fulfillment.assigned(*self.as_user(self.tech_lead))["orders"]
        self.assertIn("approveDrawings", review["work"]["ops"])
        self.assertIn("part.pdf", [f["name"] for f in review["work"]["technicalFiles"]])
        self.act(self.tech_lead, "returnDrawings", note="复核")
        self.act(self.engineer, "finish", ref=task, note="已更新")
        with self.assertRaises(wb.Problem):
            self.act(self.engineer, "approveDrawings", customerConfirmed="yes")
        self.as_user(self.tech_lead)
        case = self.case(self.tech_lead)
        for designer in (self.tech_lead, self.other, self.legacy):
            case.data["tasks"][0]["person"] = designer.id
            self.assertNotIn("approveDrawings", fulfillment.actions(case))
        self.act(self.tech_lead, "approveDrawings", customerConfirmed="yes")
        self.assertEqual(self.case().data["technicalApproval"]["state"], "approved")

    def test_costing_assignment_and_revocation(self):
        self.seller, = self.enrol((2, "sales"))
        header, files = fixture()
        header.update(id=str(uuid4()), code="S00182", ownerId=self.seller.id)
        for line in header["lines"]:
            line["key"] = str(uuid4())
        self.db.owner = self.seller.id
        with self.db:
            doc = wb.register(self.db, header, files)
            recipients = costing.sales_designers(*self.as_user(self.seller), doc["id"])
            self.assertIn(self.engineer.id, recipients)
            self.assertNotIn(self.legacy.id, recipients)
            self.assertNotIn(self.tech_lead.id, recipients)
            row = costing.create(*self.as_user(self.seller), doc)
        self.assertFalse(costing.queue(*self.as_user(self.external)))
        self.assertFalse(costing.queue(*self.as_user(self.engineer)))
        self.as_user(self.tech_lead)
        view = costing.detail(self.db, row, self.tech_lead)
        self.assertEqual([d["id"] for d in view["designers"]], [self.engineer.id])
        assign = dict(action="assign", revision=row["revision"])
        for user in (self.other, self.legacy, self.external, self.tech_lead):
            with self.assertRaises(wb.Problem):
                costing.update(self.db, row, self.tech_lead, dict(assign, person=user.id))
        self.authorize(12, "revoke")
        with self.assertRaises(wb.Problem):
            costing.update(self.db, row, self.tech_lead, dict(assign, person=self.engineer.id))
        self.authorize(12)
        with self.db:
            row = costing.update(self.db, row, self.tech_lead, dict(assign, person=self.engineer.id))
        self.assertFalse(costing.queue(*self.as_user(self.other)))
        results = {item["id"]: {"0": "1.2"} for product in view["products"] for item in product["entries"]}
        finish = dict(action="complete", revision=row["revision"], results=results)
        with self.assertRaises(wb.Problem):
            costing.update(self.db, row, self.other, finish)
        self.assertTrue(costing.queue(*self.as_user(self.engineer))[0]["canEdit"])
        with self.db:
            row = costing.update(self.db, row, self.engineer, finish)
        self.assertEqual(row["state"], "done")
        self.assertEqual(costing.saved_results(row), results)


if __name__ == "__main__":
    unittest.main()
