"""Credit decisions use current verified reporting lines, even for a pending request."""
import os
import unittest
from unittest.mock import patch

import test_order_work as orders
import test_staff_technical_live as staff
from order_work_fixture import wb
from staff_directory_fixture import importer, inputs
import staff_business


class ContractCreditSupervisor(unittest.TestCase):
    read = staff.StaffTechnical.read
    profile = staff.StaffTechnical.profile
    change = staff.StaffTechnical.change
    authorize = staff.StaffTechnical.authorize
    enrol = staff.StaffTechnical.enrol

    def setUp(self):
        orders.OrderWorkTest.setUp(self)
        self.database = self.db.staff_database = self.path
        self.enterContext(patch.dict(os.environ, NODO_PERSONNEL_DIR=str(self.path.parent / "people")))
        self.base = importer.prepare(*inputs())
        importer.run(self.database, self.base, importer.directory.digest(self.base))
        self.data = self.read()
        self.ids = [p["id"] for p in self.data["people"]]
        self.rep, self.lead, self.peer, self.external = self.enrol(
            (2, "sales"), (10, "supervisor"), (19, "supervisor"), (21, "supervisor"))
        self.set_manager(10)
        self.as_actor(self.rep)
        with self.db:
            document, _ = wb.contracts.create_direct(self.db, wb.COMPANY, self.rep.id, self.rep.name, dict(
                customer="授信测试客户", amountCents=25000, lines=[
                    dict(name="测试机柜", unit="台", quantity=1, unitPriceCents=25000)]))
        self.contract = document["id"]

    def set_manager(self, n):
        self.change("person", ids=[self.ids[2]], patch=dict(manager=self.ids[n]))
        self.authorize(2)

    def as_actor(self, actor):
        pid = staff_business.binding(self.db, actor)
        self.db.principal = actor
        self.db.staff_policy = (staff_business.read_policy(self.database, self.db, actor, pid, wb.COMPANY)
                                if pid else None)

    def view(self, actor):
        self.as_actor(actor)
        rows = wb.contracts.list_documents(
            self.db, wb.COMPANY, None if actor.can_review_quotes else actor.id,
            team=actor.team if actor.can_review_quotes else None, actor=actor)
        return next((row["preorderView"] for row in rows if row["id"] == self.contract), None)

    def act(self, actor, action, revision):
        self.as_actor(actor)
        with self.db:
            wb.contracts.change_preorder(self.db, wb.COMPANY, actor, dict(
                id=self.contract, action=action, revision=revision, amountCents=25000,
                validUntil="2099-01-01", note="请补充账期" if action == "returnCredit" else "按合同账期付款"))

    def denied(self, actor, revision):
        view = self.view(actor)
        self.assertFalse(view and view["canReviewCredit"])
        for action in ("approveCredit", "returnCredit"):
            with self.assertRaises(wb.Problem) as failure:
                self.act(actor, action, revision)
            self.assertEqual(failure.exception.status, 403)
        self.assertEqual(self.view(self.rep)["revision"], revision)

    def test_direct_sales_supervisor_follows_current_manager(self):
        self.assertTrue(self.view(self.rep)["canRequestCredit"])
        self.act(self.rep, "requestCredit", 0)
        self.assertFalse(self.view(self.rep)["canRequestCredit"])
        with self.assertRaises(wb.Problem) as duplicate:
            self.act(self.rep, "requestCredit", 1)
        self.assertEqual(duplicate.exception.status, 409)
        self.assertTrue(self.view(self.lead)["canReviewCredit"])
        self.assertIn(self.rep.id, self.db.staff_policy.credit_reports)
        self.assertEqual(self.lead.team, self.peer.team)
        self.assertNotEqual(self.lead.team, self.external.team)
        for actor in (self.rep, self.admin, self.peer, self.external, self.reviewer):
            with self.subTest(actor=actor.username):
                self.denied(actor, 1)

        self.act(self.lead, "returnCredit", 1)
        returned = self.view(self.rep)["credit"]
        self.assertEqual((returned["state"], returned["reviewNote"]), ("returned", "请补充账期"))
        self.act(self.rep, "requestCredit", 2)
        self.assertTrue(self.view(self.lead)["canReviewCredit"])
        self.set_manager(21)
        self.denied(self.external, 3)  # Even a direct reporting line must not cross teams.
        self.set_manager(19)
        self.denied(self.lead, 3)
        self.assertTrue(self.view(self.peer)["canReviewCredit"])
        self.act(self.peer, "approveCredit", 3)
        view = self.view(self.rep)
        self.assertTrue(view["creditUsable"])
        self.assertFalse(view["canRequestCredit"])
        self.assertFalse(self.view(self.peer)["canReviewCredit"])
        self.assertEqual((view["credit"]["approvedCents"], view["credit"]["reviewedBy"]), (25000, self.peer.name))
        self.assertFalse(view["canGenerate"])  # Ordinary contract review and signature checks still apply.
