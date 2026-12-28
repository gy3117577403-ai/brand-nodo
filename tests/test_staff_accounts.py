"""NODO 4.4 account preparation against a fictional isolated workspace."""
import json
import unittest

import test_staff_access as scenarios
import test_staff_management as setup
from workspace_common import Problem


class Preparation(unittest.TestCase):
    setUp = setup.Management.setUp
    read = setup.Management.read
    send = setup.Management.send
    people = setup.Management.people
    start_server = setup.Management.start_server
    plan = setup.Management.plan
    move = setup.Management.move
    ready = scenarios.Access.ready
    confirm = scenarios.Access.confirm
    profile = scenarios.Access.profile

    def row(self, n, response=None):
        return (response or self.data)["accountChecks"][self.ids[n]]

    def approve(self, n, roles=None):
        self.ready(n, roles)
        self.confirm(n)

    def item(self, n, **updates):
        a = self.row(n)
        return {**dict(id=self.ids[n], entry=a["entry"], stamp=a["stamp"]), **updates}

    def stage(self, *ns, mode="batch", reason=""):
        return self.send("accountDraft", dict(mode=mode, items=[self.item(n) for n in ns]), reason)

    def check(self, ns, **extra):
        return self.read(dict(revision=self.data["revision"], action="accountCheck",
                              data=dict(ids=[self.ids[n] for n in ns], **extra)))

    def simulate(self, n, case="mine", **extra):
        return self.read(dict(revision=self.data["revision"], action="accountPreview",
                              data=dict(id=self.ids[n], case=case, **extra)))

    def test_account_edit_never_changes_roles_or_creates_logins(self):
        self.approve(3)
        pid = self.ids[3]
        previous = self.data["people"][3]
        self.send("accountEdit", dict(ids=[pid], patch=dict(contact="分机 807")))
        self.assertEqual(self.data["people"][3], {**previous, "contact": "分机 807"})
        self.assertTrue(self.profile(3)["approved"])
        self.assertFalse(self.data["personalAccounts"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_accounts").fetchone()[0], 3)

    def test_account_edit_and_role_assignment_reject_mixed_fields(self):
        pid = self.ids[3]
        for action, data in [
            ("accountEdit", dict(ids=[pid], patch=dict(name="改动", roles=["admin"]))),
            ("accountEdit", dict(ids=[pid], patch=dict(enabled=True))),
            ("accountEdit", dict(ids=[pid], patch=dict(password=""))),
            ("assignRoles", dict(ids=[pid], roles=["sales"], name="改动")),
            ("assignRoles", dict(ids=[pid], roles=["unknown"])),
            ("assignRoles", dict(ids=[pid])),
            ("assignRoles", dict(ids=[], roles=["sales"])),
        ]:
            with self.subTest(action=action, fields=list(data)), self.assertRaises(Problem):
                self.send(action, data)
        self.assertEqual(self.read()["revision"], 0)

    def test_permission_edit_invalidates_approval_and_preparation_only(self):
        self.approve(3)
        self.stage(3)
        pid = self.ids[3]
        previous = self.data["people"][3]
        self.send("assignRoles", dict(ids=[pid], roles=["sales"]))
        self.assertEqual(self.data["people"][3], {**previous, "roles": ["sales"]})
        self.assertEqual(self.profile(3)["status"], "需重审")
        self.assertTrue(self.row(3)["hasDraft"])
        self.assertFalse(self.row(3)["prepared"])
        self.assertFalse(self.data["personalAccounts"])
        self.assertEqual(self.data["history"][0]["title"], "分配业务角色")

    def test_account_creation_batch_and_conflict(self):
        pid = self.send("accountEdit", dict(ids=[], create=True, patch=dict(
            name="何雪松", department=self.data["units"][0]["id"], number="EMP-078")))
        self.assertFalse(self.data["people"][-1]["roles"])
        self.send("assignRoles", dict(ids=[pid, self.ids[3]], roles=["sales"]))
        self.send("accountEdit", dict(ids=[pid, self.ids[3]], patch=dict(team="office")))
        for p in (self.data["people"][-1], self.data["people"][3]):
            self.assertEqual(p["roles"], ["sales"])
            self.assertEqual(p["team"], "office")
        with self.assertRaises(Problem):
            self.send("accountEdit", dict(ids=[self.ids[3]], patch=dict(number="emp-078")))
        with self.assertRaises(Problem) as err:
            self.read(dict(revision=1, action="assignRoles", data=dict(ids=[pid], roles=[])))
        self.assertEqual(err.exception.status, 409)
        self.assertEqual(self.read()["revision"], 3)
        self.assertFalse(self.data["personalAccounts"])

    def test_readonly_reports_no_login_or_workspace(self):
        original = self.database.read_bytes()
        result = self.check([3, 2, 1])
        self.assertEqual([x["id"] for x in result["items"]], [self.ids[i] for i in [3, 2, 1]])
        self.assertTrue(all(not item["ready"] for item in result["items"]))
        self.assertFalse(self.data["personalAccounts"])
        self.assertIn("缺正式工号", self.row(3)["issues"])
        self.assertEqual(self.row(3)["status"], "资料待完善")
        draft = self.simulate(3)
        self.assertTrue(draft["suggested"] and not draft["confirmed"])
        self.assertEqual(draft["entry"], "技术工作台")
        self.assertNotIn("password", json.dumps(draft))
        self.assertEqual(original, self.database.read_bytes())
        self.assertFalse(setup.org.store_path(self.database).exists())

    def test_input_shape_and_stale_check(self):
        for fn in (lambda: self.check([]), lambda: self.check([3, 3]), lambda: self.check([2], issue=True),
                   lambda: self.simulate(3, "invalid"), lambda: self.simulate(2, roles=["admin"])):
            with self.assertRaises(Problem):
                fn()
        self.approve(3)
        for action, value in (("accountCheck", dict(ids=[self.ids[3]])),
                              ("accountPreview", dict(id=self.ids[3], case="mine")),
                              ("accountDraft", dict(mode="single", items=[self.item(3)]))):
            with self.assertRaises(Problem) as err:
                self.read(dict(revision=0, action=action, data=value))
            self.assertEqual(err.exception.status, 409)
        self.assertFalse(self.row(3, self.read())["hasDraft"])

    def test_login_conflicts_and_format_preserve_number(self):
        self.ready(3)
        for number, label in (("001", "工号已被现有账号占用"), ("Ａ123", "工号不符合登录格式"),
                              (".123", "工号不符合登录格式")):
            self.people([3], number=number)
            self.confirm(3)
            self.assertEqual(self.row(3)["loginIssue"], label)
            self.assertFalse(self.row(3)["ready"])
            self.assertEqual(self.data["people"][3]["number"], number)
            with self.assertRaises(Problem):
                self.stage(3)
        self.assertFalse(self.row(3, self.read())["hasDraft"])

    def test_collision_rechecked_including_stopped_accounts(self):
        self.approve(3)
        with self.db:
            self.db.execute("UPDATE office_accounts SET username='f-3',active=0 WHERE username='002'")
        self.assertFalse(self.check([3])["items"][0]["ready"])
        with self.assertRaises(Problem):
            self.stage(3)
        self.assertFalse(self.row(3, self.read())["hasDraft"])

    def link(self, n, role="sales", *, workspace=True):
        person = self.data["people"][n]
        with self.db:
            account = self.db.execute("SELECT id FROM office_accounts WHERE username='001'").fetchone()[0]
            self.db.execute("UPDATE office_accounts SET username=?, name=?, temporary=1 WHERE id=?",
                            (person["number"], person["name"], account))
            self.db.execute("INSERT INTO office_staff_bindings VALUES(?,?)", (account, self.ids[n]))
            if workspace:
                self.db.execute("INSERT INTO office_staff_workspaces VALUES(?,?,?)", (account, self.ids[n], role))
        return account

    def test_enrolled_status_is_current_and_cannot_prepare_twice(self):
        self.approve(3, ["sales"])
        self.stage(3, mode="single", reason="已核对岗位")
        account = self.link(3)
        for active, temporary, expected in [(1, 1, "待首次改密"), (1, 0, "已启用"), (0, 0, "已停用")]:
            with self.db:
                self.db.execute("UPDATE office_accounts SET active=?, temporary=? WHERE id=?",
                                (active, temporary, account))
            current = self.read()
            self.assertEqual(current["personalAccounts"], {self.ids[3]: {"status": expected}})
            self.assertNotIn(account, json.dumps(current))
            row = self.row(3, current)
            self.assertEqual(row["status"], expected)
            self.assertEqual(row["loginIssue"], "")
            self.assertFalse(row["ready"] or row["bulk"] or row["hasDraft"] or row["prepared"])
            self.assertEqual(self.check([3])["items"][0]["status"], expected)
            with self.assertRaises(Problem):
                self.stage(3, mode="single", reason="重复准备")

    def test_enrolment_requires_exact_binding_and_current_role(self):
        self.approve(3, ["supervisor"])
        account = self.link(3, "supervisor")
        self.assertEqual(self.row(3, self.read())["status"], "需重审")
        with self.db:
            self.db.execute("INSERT INTO office_quote_reviewers VALUES(?)", (account,))
        self.assertEqual(self.row(3, self.read())["status"], "待首次改密")
        self.people([3], number="F-3-B")
        current = self.row(3)
        self.assertEqual(current["status"], "需重审")
        self.assertEqual(current["loginIssue"], "工号与关联账号不一致")
        self.people([3], number="F-3")
        self.confirm(3)
        self.send("assignRoles", dict(ids=[self.ids[3]], roles=["sales"]))
        self.confirm(3)
        self.assertEqual(self.row(3)["status"], "需重审")

    def test_legacy_binding_is_not_a_workspace_grant(self):
        self.approve(3, ["sales"])
        self.link(3, workspace=False)
        with self.db:
            self.db.execute("DROP TABLE office_staff_workspaces")
        row = self.row(3, self.read())
        self.assertEqual(row["status"], "需重审")
        self.assertIn("请核实工作台绑定", row["issues"])
        self.assertFalse(row["ready"] or row["loginIssue"])

    def test_primary_only_has_a_login_for_multiple_appointments(self):
        self.send("identity", dict(id=self.ids[1], primary=self.ids[1]), "核实同一人兼任")
        self.people([9], review="已复核")
        self.approve(1, ["sales"])
        self.link(1)
        current = self.read()
        self.assertEqual(current["personalAccounts"], {self.ids[1]: {"status": "待首次改密"}})
        self.assertEqual(self.row(9, current)["status"], "暂不办理")
        self.confirm(1, mode="revoke")
        self.assertEqual(self.row(1)["status"], "需重审")
        self.assertIn("权限已撤回", self.row(1)["issues"])

    def test_single_identity_for_concurrent_appointments(self):
        self.send("identity", dict(id=self.ids[1], primary=self.ids[1]), "已确认兼任")
        self.people([9], review="已复核")
        self.approve(1, ["design"])
        self.assertTrue(self.row(1)["concurrent"] and self.row(1)["individual"])
        self.assertEqual(self.row(9)["status"], "暂不办理")
        self.assertFalse(self.row(9)["roles"])
        with self.assertRaises(Problem):
            self.simulate(9)
        with self.assertRaises(Problem):
            self.stage(1)
        self.stage(1, mode="single", reason="兼任已确认")
        self.assertTrue(self.row(1)["prepared"])
        self.assertFalse(self.row(9)["hasDraft"])

    def test_batch_atomic_audit_and_undo(self):
        self.approve(3)
        self.approve(5, ["factory"])
        self.assertEqual(self.row(5)["entry"], "订单履约")
        self.assertTrue(self.row(3)["bulk"])
        original = self.database.read_bytes()
        before = self.data["people"]
        with self.assertRaises(Problem):
            self.stage(3, 2)
        self.assertFalse(self.row(3, self.read())["hasDraft"])
        self.stage(3, 5)
        self.assertEqual(self.data["people"], before)
        self.assertEqual(self.data["history"][0]["kind"], "account")
        self.assertEqual(len(self.data["history"][0]["changes"]), 2)
        self.assertTrue(all(self.row(i, self.read())["prepared"] for i in [3, 5]))
        self.assertFalse(self.data["personalAccounts"])
        with self.assertRaises(Problem):
            self.stage(3)
        self.send("undo", {})
        self.assertFalse(any(self.row(i)["hasDraft"] for i in [3, 5]))
        self.assertEqual(original, self.database.read_bytes())

    def test_individual_decision_has_no_ambient_grant(self):
        self.ready(3, ["supervisor"])
        self.assertEqual(self.row(3)["status"], "权限待确认")
        with self.assertRaises(Problem):
            self.stage(3, mode="single", reason="不能替代授权")
        self.confirm(3)
        self.assertIn("审批", self.row(3)["controls"])
        self.assertIn("回款", self.row(3)["sensitive"])
        with self.assertRaises(Problem):
            self.stage(3, reason="不得批量")
        with self.assertRaises(Problem):
            self.stage(3, mode="single")
        self.stage(3, mode="single", reason="主管已逐项核对")
        self.assertEqual(self.data["history"][0]["reason"], "主管已逐项核对")
        self.assertTrue(self.simulate(3)["prepared"])
        self.assertFalse(self.data["personalAccounts"])

    def test_cross_desk_default_follows_primary_and_stays_in_scope(self):
        self.approve(3, ["sales", "design"])
        self.assertEqual(self.row(3)["entry"], "技术工作台")
        self.assertEqual(set(self.row(3)["entries"]), {"销售工作台", "技术工作台"})
        for changes in (dict(entry="核算收件"), dict(stamp="wrong"), dict(enabled=True),
                        dict(accountId="000"), dict(roles=["admin"])):
            with self.assertRaises(Problem):
                self.send("accountDraft", dict(mode="single", items=[self.item(3, **changes)]), "逐人确认")
        self.send("accountDraft", dict(mode="single", items=[self.item(3, entry="销售工作台")]), "确认入口")
        self.assertEqual(self.row(3)["entry"], "销售工作台")
        self.assertEqual(self.simulate(3)["entry"], "销售工作台")
        self.assertFalse(self.data["personalAccounts"])

    def test_withdrawal_and_invalidation_are_audited(self):
        self.approve(3)
        self.stage(3)
        withdrawal = dict(mode="withdraw", items=[dict(id=self.ids[3])])
        with self.assertRaises(Problem):
            self.send("accountDraft", withdrawal)
        self.send("accountDraft", withdrawal, "更换安排")
        self.assertFalse(self.row(3)["hasDraft"])
        self.assertTrue(self.profile(3)["approved"])
        self.stage(3)
        self.confirm(3, mode="revoke")
        self.assertFalse(self.row(3)["prepared"])
        self.assertIn(self.ids[3], self.data["history"][0]["expiredDrafts"])
        self.confirm(3)
        self.assertTrue(self.row(3)["ready"] and not self.row(3)["prepared"])
        self.stage(3)
        self.people([3], status="离职")
        self.assertFalse(self.row(3)["prepared"])
        self.assertEqual(self.row(3)["status"], "暂不办理")
        with self.assertRaises(Problem):
            self.simulate(3)
        self.people([3], status="在职")
        self.assertFalse(self.row(3)["ready"])

    def test_role_change_and_number_change_recheck(self):
        self.approve(3)
        self.stage(3)
        self.people([3], contact="分机 5")
        self.assertTrue(self.row(3)["prepared"])
        self.people([3], number="B-201")
        self.assertFalse(self.row(3)["prepared"])
        self.confirm(3)
        self.stage(3)
        self.send("role", dict(self.data["roles"]["design"], id="design", scope="本部门"))
        self.assertIn(self.ids[3], self.data["history"][0]["expiredDrafts"])
        self.assertFalse(self.row(3)["prepared"] or self.row(3)["ready"])

    def test_scenario_and_action_specific_projection(self):
        self.approve(3, ["supervisor", "sales"])
        before = self.read()
        def menu(case):
            return {x["menu"]: x for x in self.simulate(3, case)["menus"]}
        self.assertIn("审批", menu("mine")["订单管理"]["actions"])
        self.assertNotIn("审批", menu("self")["订单管理"]["actions"])
        self.assertNotIn("登记回款", menu("peer")["回款与开票"]["actions"])
        self.assertFalse(menu("other"))
        self.assertEqual(before, self.read())

    def test_tasks_limited_to_own_current_rehearsal(self):
        self.approve(3, ["buy"])
        self.assertEqual(self.row(3)["entry"], "采购跟进")
        plan = self.plan("采购跟进", {"采购经办": [self.ids[3]], "跟进交期": [self.ids[3]]})
        self.move(plan, "start")
        before = self.database.read_bytes()
        r = self.simulate(3)
        self.assertEqual(r["tasks"], [dict(flow="采购跟进", step="采购经办", due="")])
        self.assertFalse(self.simulate(3, "peer")["tasks"])
        self.assertNotIn("协作预排", json.dumps(r, ensure_ascii=False))
        self.assertEqual(before, self.database.read_bytes())

    def test_password_admin_only_no_provision(self):
        server, origin = self.start_server()
        server.preview_account_switch = True
        server.preview_direct_accounts = {"000", "001", "002"}
        body = dict(revision=0, action="accountCheck", data={"ids": [self.ids[3]]})
        for user in ["001", "000"]:
            client = setup.Client(origin)
            client.request("/login", form=dict(username=user, password="local-check"))
            def post(value):
                return client.request(setup.staff.MANAGE, origin=origin, data=value, route="staff-directory")[0]
            self.assertEqual(post(body), 200 if user == "000" else 403)
            if user == "001":
                for action in ("accountEdit", "assignRoles"):
                    self.assertEqual(post(dict(body, action=action)), 403)
                self.assertEqual(client.request(setup.preview.preview_accounts.PATH, form={"number":"000"})[0], 200)
                self.assertEqual(post(body), 403)
                for action in ("accountEdit", "assignRoles"):
                    self.assertEqual(post(dict(body, action=action)), 403)
            else:
                self.assertEqual(post(dict(body, action="activateAccount")), 403)
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_accounts").fetchone()[0], 3)
        self.assertEqual(self.read()["revision"], 0)


if __name__ == "__main__":
    unittest.main()
