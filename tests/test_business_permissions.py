"""Fictional employee identities and live HTTP quote grants, all in a disposable workspace."""
import json
import os
import unittest
import uuid
from contextlib import closing
from unittest.mock import patch

import test_staff_management as setup
import test_staff_access as access_tests
from test_office_access import Client
from workspace_common import Problem

wb = setup.wb
BASE = wb.quote_ledger.BASE


class BusinessGroups(unittest.TestCase):
    read = setup.Management.read
    send = setup.Management.send
    people = setup.Management.people
    start_server = setup.Management.start_server
    profile = access_tests.Access.profile
    confirm = access_tests.Access.confirm

    def setUp(self):
        personnel = patch.dict(os.environ)
        personnel.start()
        self.addCleanup(personnel.stop)
        os.environ.pop("NODO_PERSONNEL_DIR", None)
        setup.Management.setUp(self)
        self.actors = {}
        with self.db:
            for number, role in (("003", "sales"), ("004", "costing"), ("005", "sales")):
                wb.accounts.create(self.db, number, "测试成员"+number, role,
                                   "other" if number == "005" else "office", False, "local-check", "fixture")
            self.db.execute("UPDATE office_accounts SET temporary=0")
            self.db.execute("INSERT INTO office_quote_reviewers SELECT id FROM office_accounts WHERE username='003'")
        for n, number, role in [(3,"001","sales"),(5,"003","supervisor"),(6,"004","costing"),(7,"005","sales")]:
            actor = wb.accounts.account(wb.accounts.find(self.db, number))
            self.actors[n] = actor
            self.people([n], manager=self.ids[0], team=actor.team, roles=[role], number=number, review="已复核")
            with self.db:
                self.db.execute("INSERT INTO office_staff_bindings VALUES(?,?)", (actor.id, self.ids[n]))
            self.confirm(n)
        self.customer = str(uuid.uuid4())
        with self.db:
            wb.customers.save(self.db, wb.COMPANY, self.actors[3].id,
                              dict(id=self.customer, name="云杉设备工坊", alias="云杉", status="合作中"), private=True)
        prices = self.database.with_name("synthetic-prices.json")
        prices.write_text(json.dumps({"rows":[dict(series="JA", material="SECC", width=600, height=800,
                                                    depth=250, unitPrice=2500, serial=1)]}), encoding="utf-8")
        price_patch = patch.object(wb.quick_quote, "FACE_PRICES", prices)
        price_patch.start()
        self.addCleanup(price_patch.stop)
        self.server, self.origin = self.start_server()
        self.clients = {}
        self.payload = dict(customer=self.customer, subject="一号车间配电项目",
                            lines=[dict(name="控制柜", series="JA", width=600, height=800, depth=250,
                                        material="SECC", quantity=2)])

    def spec(self, n=3, **changes):
        targets = dict(people=[self.ids[n]], units=[], roles=[], jobs=[], teams=[])
        result = dict(name="销售制单", actions=["view","create","edit","revise","submit","export","dispatch","print"],
                      scope="author", targets=targets, children=False, mode="all", conditions=[],
                      view=["customer","owner","subject","code","due","stage","state","amountCents","lines",
                            "reviewer","costing","recipient","opinion","unitPrices"],
                      edit=["customer","subject","lines","due","costing","reviewer","recipient","unitPrices"], export=["code","customer"])
        return {**result, **changes}

    def change(self, mode, key="", **extra):
        return self.send("businessGroup", dict(module="quotes", id=key, mode=mode, **extra), "隔离核对")

    def publish(self, spec, key=""):
        key = self.change("save", key, spec=spec)
        audience = self.data["business"]["groups"][key]["audience"]
        return self.change("publish", key, audience=audience)

    def setup_groups(self):
        self.publish(self.spec(5, name="主管审批", scope="team", actions=["view","review"], edit=["opinion"], export=[]))
        self.publish(self.spec(6, name="指定核算", scope="assigned", actions=["view","cost"], edit=["costCents","costNote"],
                               view=["code","subject","customer","lines","costCents","costNote","stage"], export=[]))
        return self.publish(self.spec())

    def call(self, n, suffix="", data=None, status=200):
        if n not in self.clients:
            client = self.clients[n] = Client(self.origin)
            self.assertEqual(client.request("/login", form=dict(username=self.actors[n].username, password="local-check"))[0],303)
        code, _, body = self.clients[n].request(BASE+suffix, data=data, route="sales-workspace")
        self.assertEqual(code, status, body[:250])
        return json.loads(body)

    def act(self, n, key, action, values, status=200, rev=None):
        rev = rev or self.call(n, "/"+key)["revision"]
        return self.call(n, "/"+key, dict(action=action,id=key,revision=rev,values=values), status)

    def test_submit_review_and_redaction(self):
        self.setup_groups()
        options = self.call(3)["choices"]
        self.assertIn(self.actors[6].id, options["costing"])
        qid = self.call(3, "/create", dict(self.payload, costing=self.actors[6].id, reviewer=self.actors[5].id))["id"]
        self.assertNotIn("submit", self.call(3,"/"+qid)["rights"])
        self.assertNotIn("amountCents", self.call(6,"/"+qid)["values"])
        self.act(6, qid, "cost", dict(costCents=350000, costNote="内部核算"))
        self.assertEqual(self.call(6)["records"], [])
        self.call(6, "/"+qid, status=404)
        self.assertEqual(self.call(3,"/"+qid)["values"]["stage"], "待送审")
        self.assertNotIn("costCents", self.call(3,"/"+qid)["values"])
        self.assertEqual(self.call(3,"/"+qid+"?mode=calculate")["amountCents"], 500000)
        self.act(3, qid, "submit", dict(amountCents=1), 409)
        self.assertNotIn("review", self.call(5,"/"+qid)["rights"])
        self.act(3, qid, "submit", dict(amountCents=500000))
        self.act(3, qid, "review", dict(decision="approve"), 403)
        self.assertEqual(self.call(5,"/"+qid)["values"]["amountCents"], 500000)
        self.act(5, qid, "review", dict(decision="approve"))
        self.assertEqual(self.call(3,"/"+qid)["values"]["stage"], "待发出")
        self.act(3, qid, "edit", dict(subject="不可修改"), 403)
        self.act(3, qid, "dispatch", dict(occurredAt=wb.now(), channel="email", recipient="客户采购部"))
        self.assertEqual(self.call(3,"/"+qid)["values"]["stage"], "已发出")

    def test_return_revise_and_resubmit(self):
        self.setup_groups()
        qid = self.call(3,"/create",dict(self.payload,reviewer=self.actors[5].id))["id"]
        self.act(3,qid,"submit",dict(amountCents=500000))
        self.act(5,qid,"review",dict(decision="return",opinion="请核对折扣"))
        self.assertEqual(self.call(3,"/"+qid)["values"]["unitPrices"],[250000])
        self.call(3, "/"+qid+"?mode=calculate", status=409)
        self.act(3,qid,"revise",dict(unitPrices=[245000],costCents=0),422)
        self.act(3,qid,"revise",dict(unitPrices=[245000]))
        self.assertEqual(self.call(3, "/"+qid+"?mode=calculate")["amountCents"], 490000)
        self.act(3,qid,"submit",dict(amountCents=490000))
        self.assertEqual(self.call(5,"/"+qid)["values"]["amountCents"],490000)
        self.act(5,qid,"review",dict(decision="approve"))
        self.act(3,qid,"revise",dict(unitPrices=[230000]),403)
        self.assertEqual(self.call(3,"/"+qid)["values"]["unitPrices"],[245000])

    def test_draft_publish_limit_and_revoke(self):
        self.call(3,status=403)
        draft = self.change("save", spec=self.spec(scope=""))
        self.call(3,status=403)
        with self.assertRaises(Problem):
            self.change("publish",draft)
        self.publish(self.spec(),draft)
        self.assertEqual(self.call(3)["customers"][0]["name"],"云杉设备工坊")
        qid = self.call(3,"/create",self.payload)["id"]
        detail = self.call(3,"/"+qid)
        self.act(3,qid,"edit",dict(subject="修改成功"))
        self.act(3,qid,"edit",dict(subject="过期"),409,detail["revision"])
        self.act(3,qid,"edit",dict(costCents=100),422)
        self.assertEqual(self.call(3,"/"+qid)["values"]["subject"],"修改成功")
        self.assertEqual(set(self.call(3,"/"+qid+"?mode=export")["values"]),{"customer","code"})
        self.change("save",draft,spec=self.spec(actions=["view"],edit=[],export=[],view=["code"]))
        self.assertIn("subject",self.call(3,"/"+qid)["values"])
        self.change("publish",draft,audience=self.data["business"]["groups"][draft]["audience"])
        self.assertEqual(set(self.call(3,"/"+qid)["values"]),{"code"})
        self.call(3,"/"+qid+"?mode=export",status=403)
        self.confirm(3,"revoke")
        self.call(3,status=403)
        self.confirm(3)
        self.call(3,status=403)

    def test_no_splicing_and_real_record_diagnostic(self):
        self.publish(self.spec())
        self.publish(self.spec(5,scope="team",actions=["view"],edit=[],export=[],view=["subject","code"]))
        self.publish(self.spec(5,scope="author",actions=["view","export"],edit=[],export=["customer"]))
        self.publish(self.spec(7,scope="company",actions=["view"],edit=[],export=[]))
        qid = self.call(3,"/create",self.payload)["id"]
        self.assertEqual(set(self.call(5,"/"+qid)["values"]),{"subject","code"})
        self.call(5,"/"+qid+"?mode=export",status=403)
        self.call(5,"/"+qid+"?mode=print",status=403)
        self.call(5,"/"+qid+"?mode=download",status=403)
        self.call(7,"/"+qid,status=404)
        self.assertFalse(self.call(7)["records"])
        self.assertEqual(self.clients[5].request("/api/workspace/supervisor")[0],403)
        result = self.read(dict(action="groupCheck",revision=self.data["revision"],
                                data=dict(id=self.ids[5],module="quotes",record=qid)))
        self.assertEqual(result["items"][0]["fields"],["code","subject"])
        self.assertNotIn("云杉",json.dumps(result,ensure_ascii=False))
        self.assertEqual(self.clients[3].request("/api/selection/quotes")[0],403)

    def test_recipient_types_filters_and_stop(self):
        for key, ref in [("teams","office"), ("jobs",self.data["people"][3]["job"]), ("roles","sales"),
                         ("units",self.data["units"][0]["id"])]:
            spec = self.spec(children=True, conditions=[dict(key="stage",op="ne",value="sent")])
            spec["targets"].update(people=[], **{key:[ref]})
            group = self.publish(spec)
            self.assertTrue(self.call(3)["create"])
            self.change("disable", group)
            self.call(3,status=403)
        for invalid in [dict(scope=""),dict(edit=["code"]),dict(conditions=[dict(key="gone",op="eq",value="other")]),
                        dict(targets=dict(people=[],jobs=[],units=[],roles=[],teams=[]))]:
            with self.assertRaises(Problem):
                self.publish(self.spec(**invalid))

    def test_templates_approved_targets_and_assignment_only_review(self):
        templates = self.data["business"]["modules"]["quotes"]["templates"]
        for key, member in (("author", 3), ("costing", 6), ("review", 5), ("browse", 7)):
            self.publish(self.spec(member, **{"edit": [], "export": [], **templates[key]}))
        qid = self.call(3, "/create", self.payload)["id"]
        self.call(5, "/"+qid, status=404)
        self.act(3, qid, "submit", dict(amountCents=500000))
        self.assertIn("review", self.call(5, "/"+qid)["rights"])
        self.assertNotIn("export", self.call(5, "/"+qid)["rights"])
        with self.assertRaises(Problem) as wrong:
            with closing(wb.connect(self.database, principal=self.actors[6])) as db:
                self.assertEqual(wb.supervisor_queue(db, (self.actors[3].id,), {qid}), [])
                wb.supervisor_review(db, qid, (self.actors[3].id,))
        self.assertEqual(wrong.exception.status, 403)
        self.act(5, qid, "review", dict(decision="approve"))
        self.call(5, "/"+qid, status=404)
        self.assertEqual(self.call(3, "/"+qid)["values"]["stage"], "待发出")

    def test_several_reviewers_only_selected_one_can_handle(self):
        with self.db:
            wb.accounts.create(self.db, "006", "第二审批人", "sales", "office", False, "local-check", "fixture")
            self.db.execute("UPDATE office_accounts SET temporary=0 WHERE username='006'")
            self.db.execute("INSERT INTO office_quote_reviewers SELECT id FROM office_accounts WHERE username='006'")
            second = self.actors[8] = wb.accounts.account(wb.accounts.find(self.db, "006"))
            self.db.execute("INSERT INTO office_staff_bindings VALUES(?,?)", (second.id, self.ids[8]))
        self.people([8], manager=self.ids[0], team=second.team, roles=["supervisor"], number="006", review="已复核")
        self.confirm(8)
        self.setup_groups()
        self.publish(self.spec(8, name="第二审批人", scope="team", actions=["view","review"], edit=["opinion"], export=[]))
        qid = self.call(3, "/create", dict(self.payload, costing=self.actors[6].id))["id"]
        self.act(6, qid, "cost", dict(costCents=350000))
        self.assertEqual(self.call(3, "/"+qid)["rights"]["edit"], ["reviewer"])
        self.act(3, qid, "edit", dict(subject="锁定后不能再改"), 422)
        self.act(3, qid, "submit", dict(amountCents=500000), 409)
        self.act(3, qid, "edit", dict(reviewer=second.id))
        self.act(3, qid, "submit", dict(amountCents=500000))
        self.act(5, qid, "review", dict(decision="approve"), 403)
        self.act(8, qid, "review", dict(decision="approve"))

    def test_current_attachment_only_and_download_permission(self):
        group = self.publish(self.spec())
        qid = self.call(3, "/create", self.payload)["id"]
        active, old = str(uuid.uuid4()), str(uuid.uuid4())
        line = self.db.execute("SELECT id FROM lines WHERE quote_id=?", (qid,)).fetchone()[0]
        with self.db:
            for key, meta in ((active, dict(name="现行图纸.pdf")), (old, dict(name="旧版.pdf", supersededBy=active))):
                self.db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (key, qid, line, json.dumps(meta), b"fixture-only"))
        path = "/"+qid+"?mode=download&file="
        self.call(3, path+active, status=403)
        self.assertNotIn("files", self.call(3, "/"+qid)["values"])
        spec = self.spec()
        spec["view"].append("files")
        self.publish(spec, group)
        self.assertEqual(self.call(3, "/"+qid)["values"]["files"], [dict(name="现行图纸.pdf")])
        self.call(3, path+active, status=403)
        spec["actions"].append("download")
        self.publish(spec, group)
        self.assertEqual(self.call(3, "/"+qid)["values"]["files"][0]["id"], active)
        self.call(3, path+old, status=404)
        status, _, body = self.clients[3].request(BASE+path+active)
        self.assertEqual((status, body), (200, b"fixture-only"))

    def test_recycle_restore_and_archive_obey_ledger_and_role(self):
        spec = self.spec()
        spec["actions"].extend(["trash", "restore", "archive", "unarchive"])
        group = self.publish(spec)
        qid = self.call(3, "/create", self.payload)["id"]
        self.act(3, qid, "trash", {}, 403)
        role = dict(self.data["roles"]["sales"], id="sales")
        role["rights"]["销售报价"].append("删除")
        self.send("role", role)
        self.call(3, status=403)
        self.confirm(3)
        self.call(3, status=403)
        self.publish(spec, group)
        self.act(3, qid, "trash", {})
        self.assertEqual(set(self.call(3, "/"+qid)["rights"]), {"view", "restore"})
        self.act(3, qid, "restore", {})
        self.assertEqual(self.call(3, "/"+qid)["values"]["state"], "日常报价")
        self.publish(self.spec(5, name="主管审批", scope="team", actions=["view","review"], edit=["opinion"], export=[]))
        self.act(3, qid, "submit", dict(amountCents=500000))
        self.act(5, qid, "review", dict(decision="approve"))
        self.act(3, qid, "archive", {}, 403)
        self.act(3, qid, "dispatch", dict(occurredAt=wb.now(), channel="email", recipient="客户采购部"))
        with closing(wb.connect(self.database, principal=self.actors[3])) as db, db:
            version = db.execute("SELECT id FROM quote_versions WHERE quote_id=?", (qid,)).fetchone()[0]
            wb.quote_flow.add_followup(db, wb.COMPANY, db.owner, version, dict(
                id=str(uuid.uuid4()), lineId=None, outcome="lost", note="客户终止比选", previousId=None, nextAt=None))
        self.act(3, qid, "archive", {})
        self.assertEqual(self.call(3, "/"+qid)["values"]["state"], "已归档")
        self.act(3, qid, "unarchive", {})
        self.assertEqual(self.call(3, "/"+qid)["values"]["amountCents"], 500000)

    def test_conditions_republication_and_expiry(self):
        from datetime import date, timedelta
        import staff_access
        today = staff_access.today()
        self.publish(self.spec())
        qid = self.call(3, "/create", self.payload)["id"]
        second = self.call(3, "/create", dict(self.payload, subject="二号车间"))["id"]
        spec = self.spec(5, scope="project", ref=qid, actions=["view"], view=["code"], edit=[], export=[],
                         until=today, mode="any", conditions=[dict(key="stage", op="eq", value="approval"),
                                                             dict(key="mine", op="eq", value="other")])
        group = self.publish(spec)
        self.assertEqual(len(self.call(5)["records"]), 1)
        self.call(5, "/"+second, status=404)
        with patch.object(staff_access, "today", return_value=(date.fromisoformat(today)+timedelta(days=1)).isoformat()):
            self.call(5, status=403)
        self.publish(dict(spec, mode="all"), group)
        self.call(5, "/"+qid, status=404)
        with self.assertRaises(Problem) as stale:
            self.change("publish", group, audience="stale")
        self.assertEqual(stale.exception.status, 409)
        self.confirm(5, "revoke")
        result = self.read(dict(action="groupCheck", revision=self.data["revision"],
                                data=dict(id=self.ids[5], module="quotes", record=qid)))
        self.assertEqual(result["items"], [])
        self.assertIn("岗位权限", result["note"])
        self.confirm(5)
        self.call(5, status=403)
        self.publish(spec, group)
        self.assertEqual(len(self.call(5)["records"]), 1)


if __name__ == "__main__":
    unittest.main()
