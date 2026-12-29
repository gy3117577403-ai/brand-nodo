"""Exercise internal trial seats against normal staff, sales and engineering checks."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from selection_fixture import fixture, wb
import order_work_fixture as orders
import quote_technical_costing as costing
import staff_business
import trial_roles


class TrialRoles(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="flow-roles-")))
        self.real_personnel = root / "other-personnel"
        self.enterContext(patch.dict(os.environ, NODO_PERSONNEL_DIR=str(self.real_personnel)))
        self.path = root / "flow-trial" / "trial.sqlite3"
        wb.init(self.path)
        trial_roles.ensure(self.path, wb.COMPANY, "测试员")
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        self.db.staff_database = self.path

    def seat(self, seat):
        actor, employee, policy = trial_roles.resolve(self.path, self.db, wb.COMPANY, seat)
        self.assertEqual(employee, staff_business.binding(self.db, actor))
        self.db.principal, self.db.owner, self.db.staff_policy = actor, actor.id, policy
        return actor

    def test_isolated_reentry_no_password_no_sessions(self):
        trial_roles.ensure(self.path, wb.COMPANY, "测试员")
        self.assertEqual(len(orders.work.roster(self.db)), 4)
        self.assertFalse(self.real_personnel.exists())
        for key, label in trial_roles.SEATS.items():
            actor = self.seat(key)
            self.assertEqual((actor.id, actor.name), ("trial-" + key, "测试员·" + label))
            self.assertEqual(actor.can_review_quotes, key == "supervisor")
            self.assertNotEqual(actor.role, "admin")
            with self.assertRaises(wb.Problem) as denied:
                wb.accounts.authenticate(self.db, actor.username, "")
            self.assertEqual(denied.exception.status, 401)
            with self.assertRaises(sqlite3.IntegrityError), self.db:
                wb.accounts.new_session(self.db, actor)
        with self.assertRaises(sqlite3.IntegrityError), self.db:
            wb.accounts.change_password(self.db, actor, "unused", temporary=False, actor=actor.id)
        self.assertFalse(self.db.execute("SELECT 1 FROM office_sessions").fetchone())

    def test_first_use_concurrency_respects_existing_personnel(self):
        fresh = self.path.parent.parent / "new" / "flow-trial" / "trial.sqlite3"
        wb.init(fresh)
        operator = "测" * 80
        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(lambda _: trial_roles.ensure(fresh, wb.COMPANY, operator), range(3)))
        with closing(wb.connect(fresh)) as db:
            actor, _, _ = trial_roles.resolve(fresh, db, wb.COMPANY, "engineer")
            self.assertEqual(len(orders.work.roster(db)), 4)
            self.assertLessEqual(len(actor.name), 80)
            self.assertTrue(actor.name.endswith("·技术工程师"))
        occupied = self.path.parent.parent / "occupied" / "flow-trial" / "trial.sqlite3"
        wb.init(occupied)
        target = wb.staff_directory.store_path(occupied)
        existing = target.with_suffix(".management.sqlite3")
        existing.write_bytes(b"untouched")
        with self.assertRaises(wb.Problem):
            trial_roles.ensure(occupied, wb.COMPANY, "测试员")
        self.assertEqual(existing.read_bytes(), b"untouched")
        self.assertFalse(target.exists())
        with closing(wb.connect(occupied)) as db:
            self.assertFalse(db.execute("SELECT 1 FROM office_accounts").fetchone())

    def test_reject_foreign_connection_and_populated_ledger(self):
        other = self.path.parent.parent / "office.sqlite3"
        wb.init(other)
        for path in (other, self.path.with_name("office.sqlite3"), other.with_name("trial.sqlite3")):
            self.assertEqual(wb.staff_directory.store_path(path).parent, self.real_personnel)
        with self.assertRaises(wb.Problem):
            trial_roles.ensure(other, wb.COMPANY, "测试员")
        with closing(wb.connect(other)) as db:
            with self.assertRaises(wb.Problem):
                trial_roles.resolve(self.path, db, wb.COMPANY, "sales")
            self.assertFalse(db.execute("SELECT 1 FROM office_accounts").fetchone())
        foreign = other.parent / "second" / "flow-trial" / "trial.sqlite3"
        wb.init(foreign)
        with closing(wb.connect(foreign)) as db:
            with db:
                db.execute("INSERT INTO office_accounts VALUES('x','x','x','sales','x',0,1,0,X'',X'')")
            with self.assertRaises(wb.Problem):
                trial_roles.ensure(foreign, wb.COMPANY, "测试员")
            self.assertEqual([r[0] for r in db.execute("SELECT id FROM office_accounts")], ["x"])
            self.assertFalse(wb.staff_directory.store_path(foreign).exists())

    def test_reject_mismatched_identity_and_revoked_seat(self):
        for seat in ("admin", "drawing", "", None, []):
            with self.assertRaises(wb.Problem):
                self.seat(seat)
        with self.assertRaises(wb.Problem):
            trial_roles.ensure(self.path, wb.COMPANY, "另一人")
        with self.assertRaises(wb.Problem):
            trial_roles.resolve(self.path, self.db, "other", "lead")
        with self.db:
            self.db.execute("DELETE FROM office_staff_workspaces WHERE role_key='drawing'")
        trial_roles.ensure(self.path, wb.COMPANY, "测试员")
        with self.assertRaises(wb.Problem):
            self.seat("engineer")

    def test_supervisor_reviews_quote_and_direct_report_credit_only(self):
        seller = self.seat("sales")
        with self.db:
            doc, _ = wb.contracts.create_direct(self.db, wb.COMPANY, seller.id, seller.name, dict(
                customer="流程测试客户", amountCents=25000, lines=[
                    dict(name="测试机柜", unit="台", quantity=1, unitPriceCents=25000)]))
            data = dict(id=doc["id"], amountCents=25000, validUntil="2099-01-01", note="测试账期")
            wb.contracts.change_preorder(self.db, wb.COMPANY, seller, dict(data, action="requestCredit", revision=0))
        review = dict(data, action="approveCredit", revision=1)
        for key in ("sales", "engineer", "lead"):
            actor = self.seat(key)
            with self.assertRaises(wb.Problem):
                staff_business.review_quote(actor, wb.COMPANY, seller.id)
            with self.assertRaises(wb.Problem), self.db:
                wb.contracts.change_preorder(self.db, wb.COMPANY, actor, review)
        head = self.seat("supervisor")
        self.assertEqual(self.db.staff_policy.credit_reports, {seller.id: seller.name})
        with self.assertRaises(wb.Problem):
            staff_business.review_quote(head, wb.COMPANY, head.id)
        staff_business.review_quote(head, wb.COMPANY, seller.id)
        with self.db:
            wb.contracts.change_preorder(self.db, wb.COMPANY, head, review)
        seller = self.seat("sales")
        view, = wb.contracts.list_documents(self.db, wb.COMPANY, seller.id, actor=seller)
        self.assertTrue(view["preorderView"]["creditUsable"])

    def test_sales_costing_uses_assigned_engineer(self):
        engineer = self.seat("engineer")
        seller = self.seat("sales")
        header, files = fixture()
        header["ownerId"] = seller.id
        with self.db:
            doc = wb.register(self.db, header, files)
            choices = costing.sales_designers(self.db, wb.COMPANY, seller, doc["id"])
            self.assertEqual(set(choices), {engineer.id})
            row = costing.create(self.db, wb.COMPANY, seller, doc)
        lead = self.seat("lead")
        assign = dict(action="assign", revision=row["revision"])
        with self.assertRaises(wb.Problem), self.db:
            costing.update(self.db, row, lead, dict(assign, person=lead.id))
        view = costing.detail(self.db, row, lead)
        with self.db:
            row = costing.update(self.db, row, lead, dict(assign, person=engineer.id))
        results = {item["id"]: {"0": "1.2"} for product in view["products"] for item in product["entries"]}
        finish = dict(action="complete", revision=row["revision"], results=results)
        with self.assertRaises(wb.Problem), self.db:
            costing.update(self.db, row, lead, finish)
        with self.db:
            row = costing.update(self.db, row, self.seat("engineer"), finish)
        self.assertEqual(row["state"], "done")

    def test_order_handoff_dispatch_take_and_drawing_review(self):
        # Import the existing fictional order with only our four seats, no preview overrides.
        seller = orders.work.roster(self.db)["trial-sales"]
        with patch.object(orders, "seed_accounts", return_value={"001": seller}), self.db:
            orders.seed(self.db)
            self.db.execute("UPDATE office_quote_teams SET team=?", (seller.team,))

        def act(seat, action, **fields):
            actor = self.seat(seat)
            case = orders.work.load(self.db, wb.COMPANY, actor, orders.NUMBER)
            with self.db:
                orders.work.act(self.db, wb.COMPANY, actor, dict(id=orders.NUMBER, action=action,
                                nonce=str(uuid4()), actor=actor.id, version=case.version, **fields))

        act("sales", "edit", fields={"due": orders.work.today()})
        act("sales", "submit")
        with self.assertRaises(wb.Problem):
            act("sales", "approve")
        act("supervisor", "approve")
        case = orders.work.load(self.db, wb.COMPANY, self.seat("sales"), orders.NUMBER)
        task = case.data["tasks"][0]["id"]
        act("lead", "acceptTechnical", ref=task)
        with self.assertRaises(wb.Problem):
            act("lead", "assignTechnical", ref=task, person="trial-lead")
        act("lead", "assignTechnical", ref=task, person="trial-engineer")
        act("engineer", "take", ref=task)
        act("engineer", "finish", ref=task, note="测试资料已核对")
        with self.assertRaises(wb.Problem):
            act("engineer", "approveDrawings", customerConfirmed="yes")
        act("lead", "approveDrawings", customerConfirmed="yes")
        case = orders.work.load(self.db, wb.COMPANY, self.seat("sales"), orders.NUMBER)
        self.assertEqual(case.data["technicalApproval"]["state"], "approved")


if __name__ == "__main__":
    unittest.main()
