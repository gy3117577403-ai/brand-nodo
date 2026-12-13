"""Fictional identity review, matching and server-side policy tests (nodo)."""
import unittest

import test_staff_management as setup
from workspace_common import Problem
from staff_access import Policy, Resource
from staff_matching import alternatives
import staff_planning as planning


class Access(unittest.TestCase):
    start_server = setup.Management.start_server
    setUp = setup.Management.setUp
    send = setup.Management.send
    read = setup.Management.read
    people = setup.Management.people
    plan = setup.Management.plan
    move = setup.Management.move

    def row(self, n):
        return self.data["people"][n]

    def profile(self, n):
        return self.data["profiles"][self.ids[n]]

    def adopt(self, ns, reason=""):
        return self.send("adopt", dict(ids=[self.ids[n] for n in ns],
                         proposals={self.ids[n]: self.profile(n)["match"]["add"] for n in ns}), reason)

    def confirm(self, n, mode="confirm", reason="归属已核对"):
        return self.send("authorize", dict(id=self.ids[n], mode=mode, stamp=self.profile(n)["stamp"]), reason)

    def verify(self, n, case="mine"):
        return self.read(dict(action="verify", data=dict(id=self.ids[n], case=case),
                              revision=self.data["revision"]))

    def ready(self, n=3, roles=None):
        self.people([n], team="office", manager=self.ids[0], number="F-" + str(n),
                    roles=roles or ["design"], review="已复核")

    def test_readonly_checks_and_no_credentials(self):
        self.assertEqual(sum(bool(a["special"]) for a in self.data["profiles"].values()), 7)
        before = self.database.read_bytes()
        result = self.verify(3)
        self.assertTrue(result["suggested"] and result["draft"])
        self.assertFalse(result["active"])
        self.assertFalse(setup.org.store_path(self.database).exists())
        with self.assertRaises(Problem):
            self.confirm(3)
        self.assertEqual(self.database.read_bytes(), before)
        self.assertEqual(self.read()["revision"], 0)

    def test_missing_review_cannot_be_bypassed_in_bulk(self):
        with self.assertRaises(Problem):
            self.people([13, 3], review="已复核")
        with self.assertRaises(Problem):
            self.people([13], review="待复核")
        self.send("person", dict(ids=[self.ids[13]], patch={"review": "已复核"}), "主管已核实")
        self.assertFalse(self.profile(13)["special"])

    def test_explicit_distinct_identity(self):
        data = {"id": self.ids[1], "primary": "distinct"}
        with self.assertRaises(Problem):
            self.send("identity", data, "确认")
        self.people([1], number="A1")
        with self.assertRaises(Problem):
            self.people([9], number="ａ１")
        self.people([9], number="A2")
        self.send("identity", data, "不同工号")
        self.assertFalse(self.profile(1)["special"])
        with self.assertRaises(Problem):
            self.people([9], number="")
        self.send("identity", {**data, "primary": ""}, "重新核实")
        self.assertTrue(self.profile(9)["special"])

    def test_secondary_identity_is_not_a_second_principal(self):
        self.send("identity", {"id": self.ids[1], "primary": self.ids[1]}, "核实兼任")
        self.assertTrue(self.profile(9)["secondary"])
        self.assertEqual(len(self.profile(1)["match"]["reasons"]), 2)
        for patch in (dict(roles=["admin"]), dict(number="B1")):
            with self.assertRaises(Problem):
                self.people([9], **patch)
        with self.assertRaises(Problem):
            self.people([3], manager=self.ids[9])
        self.send("undo", {})
        self.assertFalse(self.profile(9)["secondary"])

    def test_explicit_no_manager_and_duty_change(self):
        with self.assertRaises(Problem):
            self.people([3], head=True)
        self.send("person", dict(ids=[self.ids[3]], patch=dict(head=True)), "经核实无上级")
        self.assertNotIn("缺直属主管", self.profile(3)["issues"])
        self.ready()
        self.assertFalse(self.row(3)["head"])
        self.confirm(3)
        self.people([3], extra=[self.row(2)["job"]])
        self.assertEqual(self.row(3)["review"], "待复核")
        self.assertEqual(self.profile(3)["status"], "需重审")

    def test_rules_scoped_to_exact_department_and_job(self):
        key = dict(job=self.row(5)["job"], department=self.data["units"][8]["id"])
        self.send("rule", {**key, "role": "design"}, "职责调整")
        self.assertEqual(self.profile(5)["match"]["add"], ["design"])
        self.assertEqual(self.profile(7)["match"]["add"], ["operator"])
        self.assertFalse(self.row(5)["roles"])
        self.send("rule", {**key, "role": ""}, "人工选择")
        self.assertFalse(self.profile(5)["match"]["add"])
        self.send("rule", {**key, "role": "auto"}, "恢复默认")
        self.assertEqual(self.profile(5)["match"]["add"], ["operator"])

    def test_additive_matching_batch_and_undo(self):
        for role in alternatives().values():
            planning.validate_role(role)
        self.assertTrue(self.profile(2)["match"]["bulk"])
        self.assertTrue(self.profile(3)["match"]["bulk"])
        with self.assertRaises(Problem):
            self.adopt([2, 4])
        self.assertFalse(self.read()["people"][2]["roles"])
        self.adopt([2, 3])
        self.assertEqual(self.row(2)["roles"], ["assistant"])
        self.assertEqual(self.row(3)["roles"], ["design"])
        self.assertEqual(self.row(3)["review"], "待复核")
        self.assertFalse(self.profile(3)["approved"])
        self.send("undo", {})
        self.assertNotIn("assistant", self.data["roles"])
        self.people([3], roles=["sales"])
        with self.assertRaises(Problem):
            self.adopt([3])
        self.adopt([3], "兼任")
        self.assertEqual(self.row(3)["roles"], ["sales", "design"])

    def test_no_role_escalation_or_batch_sensitive_grant(self):
        with self.assertRaises(Problem):
            self.send("adopt", {"ids": [self.ids[3]], "proposals": {self.ids[3]: ["admin"]}})
        self.assertFalse(self.profile(1)["match"]["bulk"])
        self.assertTrue(self.profile(1)["match"]["blocks"])
        key = dict(job=self.row(3)["job"], department=self.data["units"][4]["id"])
        self.send("rule", {**key, "role": "supervisor"}, "核实管理范围")
        self.assertFalse(self.profile(3)["match"]["bulk"])
        with self.assertRaises(Problem):
            self.adopt([3, 12], "禁止批量")
        self.ready(roles=["admin", "sales"])
        with self.assertRaises(Problem):
            self.confirm(3)

    def test_confirm_revoke_blocks_running_plan_and_reapproval(self):
        self.ready(roles=["design", "techLead"])
        self.ready(5, ["techLead"])
        self.confirm(3)
        self.assertTrue(self.verify(3)["active"])
        key = self.plan("技术交接", {"技术分配": [self.ids[3]], "图纸设计": [self.ids[3]], "技术审核": [self.ids[5]]})
        self.move(key, "start")
        self.assertEqual(self.verify(3)["tasks"][0]["step"], "技术分配")
        self.assertFalse(self.verify(5)["tasks"])
        self.confirm(3, "revoke")
        self.assertFalse(self.verify(3)["active"])
        self.assertTrue(self.data["plans"][key]["issues"])
        with self.assertRaises(Problem):
            self.move(key, "next")
        self.confirm(3)
        self.move(key, "next")
        self.assertEqual(self.verify(3)["tasks"][0]["step"], "图纸设计")

    def test_inherited_team_and_template_changes_require_new_review(self):
        self.ready()
        self.confirm(3)
        self.people([3], team="")
        self.assertFalse(self.verify(3)["active"])
        self.people([3], team="office")
        self.assertFalse(self.verify(3)["active"])
        self.confirm(3)
        role = dict(self.data["roles"]["design"], id="design")
        self.send("role", {**role, "sensitive": ["利润"]})
        self.assertEqual(self.data["history"][0]["affected"], [self.ids[3]])
        self.send("role", role)
        self.assertFalse(self.verify(3)["active"])
        self.confirm(3)
        self.people([3], status="离职")
        self.assertFalse(self.verify(3)["active"])

    def test_approval_separation_and_no_access_on_stale_revision(self):
        self.ready(roles=["supervisor", "sales"])
        self.confirm(3)
        menu = lambda case: {r["menu"]: r for r in self.verify(3, case)["active"]}
        self.assertIn("审批", menu("team")["订单管理"]["actions"])
        self.assertNotIn("审批", menu("self")["订单管理"]["actions"])
        self.assertNotIn("登记回款", menu("peer")["回款与开票"]["actions"])
        self.assertFalse(menu("department"))
        self.assertFalse(menu("other"))
        with self.assertRaises(Problem):
            self.read(dict(action="verify", revision=0, data=dict(id=self.ids[3], case="mine")))
        with self.assertRaises(Problem):
            self.read(dict(action="verify", revision=2, data=dict(id=self.ids[3], case="mine", roles=["admin"])))

    def test_restricted_http_action(self):
        _, origin = self.start_server()
        data = {"action": "verify", "revision": 0, "data": {"id": self.ids[3], "case": "mine"}}
        for user, expected in [("001", 403), ("002", 403), ("000", 200)]:
            c = setup.Client(origin)
            c.request("/login", form=dict(username=user, password="local-check"))
            self.assertEqual(c.request(setup.staff.MANAGE, origin=origin, data=data,
                                       route="staff-directory")[0], expected)
        self.assertFalse(setup.org.store_path(self.database).exists())
        self.assertEqual(self.db.execute("SELECT count(*) FROM office_accounts").fetchone()[0], 3)


class RoleBoundary(unittest.TestCase):
    def test_no_cross_role_amplification_or_unmapped_fields(self):
        sales = planning.templates()["sales"]
        team = dict(sales, scope="本办理组", sensitive=[], rights={"订单管理": ["导出"]})
        policy = Policy("p", "company", "unit", "office", {"individual": sales, "team": team})
        other = Resource("peer", "unit", "office", (), "peer", "company")
        data = {"单号": "X", "回款": 10, "销售价格": 80, "未知字段": 200}
        self.assertEqual(policy.project("订单管理", "导出", other, data, ("单号", "回款")), {"单号": "X"})
        with self.assertRaises(Problem):
            policy.authorize("订单管理", "编辑", other)
        own = Resource("p", "unit", "office", ("p",), "peer", "company")
        self.assertEqual(policy.project("订单管理", "导出", own, data), {})
        self.assertEqual(policy.project("订单管理", "编辑", own, data), {"回款": 10, "销售价格": 80})
        ops = next(row["operations"] for row in policy.surface(own) if row["menu"] == "订单管理")
        self.assertEqual(next(row for row in ops if row["op"] == "导出"),
                         {"op": "导出", "roles": ["team"], "sensitive": []})
        self.assertEqual(next(row for row in ops if row["op"] == "编辑")["sensitive"], ["销售价格", "回款"])
        self.assertFalse(policy.surface(Resource("p", "unit", "office", ("p",), "peer", "another")))
        self.assertFalse(policy.grants("未实现", "新增", own))

    def test_group_department_and_assignee_independent(self):
        roles = planning.templates()
        policy = Policy("p", "co", "unit", "office", {"lead": roles["techLead"]})
        self.assertFalse(policy.grants("技术交接", "审核", Resource("x", "unit", "office", (), "p", "co")))
        self.assertFalse(policy.grants("技术交接", "分配", Resource("x", "unit", "external", (), "x", "co")))
        self.assertFalse(policy.grants("技术交接", "分配", Resource("x", "other", "office", (), "x", "co")))
        self.assertTrue(policy.grants("技术交接", "分配", Resource("x", "unit", "office", (), "x", "co")))
        self.assertFalse(policy.grants("技术交接", "设计", Resource("x", "unit", "office", (), "x", "co")))


if __name__ == "__main__":
    unittest.main()
