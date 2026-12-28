"""Real staff approvals and disposable accounts only. No operator credentials."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
import secrets
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import test_staff_access as steps
import test_staff_management as setup
import accounts
import staff_business
from staff_provision import canonical_role, provision
from workspace_common import Problem


class Provision(unittest.TestCase):
    read = setup.Management.read
    send = setup.Management.send
    people = setup.Management.people
    profile = steps.Access.profile
    confirm = steps.Access.confirm
    adopt = steps.Access.adopt

    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory(prefix="staff-provision-"))
        self.enterContext(patch.dict(os.environ, NODO_PERSONNEL_DIR=folder))
        setup.Management.setUp(self)
        self.operator = accounts.find(self.db, "000")["id"]
        self.password = secrets.token_urlsafe()
        self.entries = []
        self.send("identity", dict(id=self.ids[1], primary=self.ids[1]), "兼任")
        self.people([9], review="已复核")
        for n, key, manager in ((1, "supervisor", 0), (2, "sales", 1),
                                (3, "designLead", 0), (12, "drawing", 3)):
            username = f"TEST-{n}"
            values = dict(review="已复核", team="office", number=username, manager=self.ids[manager])
            if key in ("designLead", "drawing"):
                job = "技术主管" if key == "designLead" else "CAD制图"
                values["job"] = self.send("job", dict(id="", name=job, active=True))
                self.people([n], **values)
                self.adopt([n], "核对岗位")
            else:
                self.people([n], **values, roles=[key])
            self.confirm(n)
            self.entries.append(dict(employee=self.ids[n], name=self.data["people"][n]["name"],
                                     username=username, team="office", role=key, password=self.password))

    def issue(self, entries, **opts):
        return provision(self.database, setup.wb.COMPANY, self.operator, entries, **opts)

    def counts(self):
        return tuple(self.db.execute("SELECT count(*) FROM " + table).fetchone()[0] for table in
                     ("office_accounts", "office_staff_bindings", "office_staff_workspaces",
                      "office_quote_reviewers", "office_audit"))

    def test_primary_only_all_four_roles_and_independent_activation(self):
        before = self.counts()
        result = self.issue(self.entries, dry_run=True)
        self.assertEqual(result, dict(checked=4, created=0, reviewers=1))
        self.assertEqual(before, self.counts())
        result = self.issue(self.entries)
        self.assertEqual(result, dict(checked=4, created=4, reviewers=1))
        self.assertEqual(tuple(a-b for a, b in zip(self.counts(), before)), (4, 4, 4, 1, 9))
        audits = self.db.execute("SELECT * FROM office_audit WHERE actor=?", (self.operator,)).fetchall()
        self.assertNotIn(self.password, json.dumps([list(row) for row in audits]))
        self.assertEqual(self.db.execute("SELECT count(DISTINCT salt) FROM office_accounts WHERE temporary=1")
                         .fetchone()[0], 4)
        for item in self.entries:
            person = accounts.authenticate(self.db, item["username"], self.password)
            self.assertTrue(person.temporary)
            self.assertEqual(person.role, "sales" if item["role"] in ("sales", "supervisor") else "engineering")
            self.assertEqual(person.can_review_quotes, item["role"] == "supervisor")
            self.assertEqual(staff_business.binding(self.db, person), item["employee"])
            grant = self.db.execute("SELECT employee_id,role_key FROM office_staff_workspaces WHERE account_id=?",
                                    (person.id,)).fetchone()
            self.assertEqual(tuple(grant), (item["employee"], item["role"]))
        with self.db:
            accounts.change_password(self.db, person, secrets.token_urlsafe(), temporary=False, actor=person.id)
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_accounts WHERE temporary=1").fetchone()[0], 3)
        self.assertEqual(staff_business.verified_links(self.db, staff_business.verified_state(self.database))[0],
                         {person.id: self.ids[12]})

    def test_rejects_untrusted_inputs_and_revoked_authority(self):
        before = self.counts()
        one = self.entries[0]
        for delta in (dict(employee=self.ids[9]), dict(employee=self.ids[0]), dict(role="admin"),
                      dict(name="同组他人"), dict(team="elsewhere"), dict(username="other"), dict(role="sales"),
                      dict(password=""), dict(temporary=False)):
            with self.assertRaises(Problem):
                self.issue([{**one, **delta}])
        for rows in ([], [one] * 2, self.entries + [one]):
            with self.assertRaises(Problem):
                self.issue(rows)
        with self.assertRaises(Problem):
            provision(self.database, setup.wb.COMPANY, accounts.find(self.db, "001")["id"], [one])
        self.confirm(12, "revoke")
        with self.assertRaises(Problem):
            self.issue(self.entries)
        self.assertEqual(self.counts(), before)

    def test_only_standard_permissions(self):
        role = self.data["roles"]["sales"]
        self.assertTrue(canonical_role("sales", dict(role, name="显示名", sensitive=role["sensitive"][::-1])))
        for change in (dict(scope="全公司"), dict(rights={}), dict(scopes={"销售报价": "本部门"}),
                       dict(sensitive=[]), dict(active=False), dict(desk="技术工作台")):
            self.assertFalse(canonical_role("sales", {**role, **change}))
        self.send("assignRoles", dict(ids=[self.ids[1]], roles=["supervisor"],
                                     limits={"supervisor": {"taskOnly": True}}))
        self.confirm(1)
        with self.assertRaises(Problem):
            self.issue(self.entries[:1])
        self.send("role", dict(role, id="sales", scope="全公司"))
        self.confirm(2)
        with self.assertRaises(Problem):
            self.issue(self.entries[1:2])

    def test_stopped_login_and_existing_secondary_binding_are_reserved(self):
        with self.db:
            accounts.create(self.db, self.entries[1]["username"].lower(), "停用账号", "sales", "office",
                            False, self.password, self.operator)
            self.db.execute("UPDATE office_accounts SET active=0 WHERE username=?", (self.entries[1]["username"],))
            self.db.execute("INSERT INTO office_staff_bindings SELECT id,? FROM office_accounts WHERE username='001'",
                            (self.ids[9],))
        before = self.counts()
        for item in self.entries[:2]:
            with self.assertRaises(Problem) as rejected:
                provision(self.database, setup.wb.COMPANY, "operator:fixture", [item], dry_run=True)
            self.assertEqual(rejected.exception.status, 409)
        self.assertEqual(self.counts(), before)

    def test_database_failure_on_last_profile_rolls_back_accounts_links_and_audit(self):
        before = self.counts()
        self.db.execute("""CREATE TRIGGER stop_last BEFORE INSERT ON office_staff_workspaces
                           WHEN NEW.role_key='drawing' BEGIN SELECT raise(ABORT,'simulated'); END""")
        with self.assertRaises(sqlite3.IntegrityError):
            self.issue(self.entries)
        self.assertEqual(self.counts(), before)

    def test_competing_operators_cannot_issue_twice(self):
        def run():
            try:
                return self.issue(self.entries[:1])["created"]
            except Problem as exc:
                return exc.status
        with ThreadPoolExecutor(2) as pool:
            results = [pool.submit(run) for _ in range(2)]
        self.assertEqual(sorted(f.result() for f in results), [1, 409])
        self.assertEqual(self.counts()[1:4], (1, 1, 1))


if __name__ == "__main__":
    unittest.main()
