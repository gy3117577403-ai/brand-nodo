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

    def test_switch_and_order_groups_with_view_and_revoke(self):
        wide = self.setup_groups()
        qid = self.call(3, "/create", self.payload)["id"]
        narrow = self.publish(self.spec(name="只看编号", actions=["view"], view=["code"], edit=[], export=[]))
        order = self.data["business"]["settings"]["quotes"]["order"]
        self.change("order", order=[narrow, *[k for k in order if k != narrow]])
        view = dict(name="编号概览", groups=[narrow], columns=["code", "customer"], sort="customer")
        vid = self.change("viewSave", view=view)
        self.assertEqual(self.call(3)["group"], "all")
        self.assertEqual(self.call(3, "?group="+wide)["views"], {})
        self.change("merge", merged=False)
        restricted = self.call(3)
        self.assertEqual(restricted["group"], narrow)
        self.assertEqual(restricted["views"][vid]["columns"], ["code"])
        self.assertEqual(restricted["views"][vid]["sort"], "")
        self.assertEqual(list(restricted["records"][0]["values"]), ["code"])
        self.call(3, "?group=all", status=403)
        self.call(3, "/create?group="+narrow, self.payload, 403)
        self.call(3, "/"+qid+"?mode=export&group="+narrow, status=403)
        self.assertIn("customer", self.call(3, "/"+qid+"?group="+wide)["values"])
        self.change("delete", narrow)
        self.call(3, "?group="+narrow, status=403)
        self.assertEqual(self.call(3)["views"], {})
        self.assertEqual(self.read()["business"]["settings"]["quotes"]["views"][vid]["groups"], [])
        self.send("undo", {})
        self.assertEqual(self.call(3)["group"], narrow)
        self.change("viewDelete", vid)
        self.assertEqual(self.call(3)["views"], {})

    def test_bulk_reenable_only_reviewed_published_groups(self):
        author = self.setup_groups()
        self.change("save", author, spec=self.spec(name="待发布的修订"))
        draft = self.change("save", spec=self.spec(name="草稿"))
        self.change("disableAll")
        self.call(3, status=403)
        audiences = {k: g["publishedAudience"] for k,g in self.data["business"]["groups"].items()
                     if g["publishedAudience"]}
        with self.assertRaises(Problem):
            self.change("enableAll", audiences={**audiences, author: "old"})
        self.call(3, status=403)
        self.change("enableAll", audiences=audiences)
        self.assertEqual(self.call(3)["groups"], {author: "销售制单"})
        self.assertFalse(self.data["business"]["groups"][draft]["enabled"])
        self.assertEqual(self.data["business"]["groups"][author]["draft"]["name"], "待发布的修订")

    def test_admin_management_existing_ledger_and_atomic_edits(self):
        self.setup_groups()
        other = self.call(3, "/create", self.payload)["id"]
        self.call(3, "/manage", status=403)
        client = Client(self.origin)
        self.assertEqual(client.request("/login", form=dict(username="000",password="local-check"))[0], 303)

        def manage(query="", data=None, status=200):
            code, _, body = client.request(BASE+"/manage"+query, data=data, route="sales-workspace")
            self.assertEqual(code, status, body[:260])
            return json.loads(body)

        options = manage("?options=1")
        self.assertIn(self.customer, [p["id"] for p in options["customers"]])
        self.assertIn(self.actors[6].id, options["assignments"]["costing"])
        payload = dict(subject="数据管理新建", customer=self.customer, projectType="钣金", requirement="使用原档案",
                       lines=[dict(name="配电箱", quantity="3", unit="套")])
        draft = dict(action="create", id=str(uuid.uuid4()), values=payload)
        manage(data={**draft, "values":dict(payload,costing=self.actors[7].id)}, status=409)
        row = manage(data=draft)
        manage(data=draft, status=409)
        self.assertEqual(row["customerAlias"], "云杉")
        self.assertEqual(row["lines"][0]["name"], "配电箱")
        self.assertEqual(manage("?id="+row["id"])["requirement"], "使用原档案")
        self.assertFalse(manage("?id="+other)["editable"])
        listed = manage()["records"]
        self.assertEqual(len(listed), 2)
        self.assertEqual(next(r for r in listed if r["id"] == row["id"])["lines"], row["lines"])
        self.assertNotIn("lines", next(r for r in listed if r["id"] == other))
        item = dict(id=row["id"], revision=row["revision"])
        update = dict(action="edit", items=[item], values=dict(subject="修订",due="2027-02-01"))
        manage(data={**update, "items":[item, dict(id=other)]}, status=403)
        self.assertEqual(manage("?id="+row["id"])["subject"], payload["subject"])
        manage(data={**update, "values":dict(amountCents=1)}, status=422)
        self.assertEqual(manage(data=update)["saved"], 1)
        manage(data=update, status=409)
        self.assertEqual(manage("?id="+row["id"])["subject"], "修订")
        self.assertEqual(json.loads(client.request(BASE+"/"+row["id"])[2])["subject"], "修订")
        self.assertIn("修改报价", client.request(BASE+"/history?scope=all")[2].decode())

    def test_management_import_updates_preserve_existing_lines(self):
        self.setup_groups()
        self.call(3, "/create", self.payload)
        client = Client(self.origin)
        self.assertEqual(client.request("/login", form=dict(username="000", password="local-check"))[0], 303)

        def manage(body):
            status, _, raw = client.request(BASE + "/manage", data=body, route="sales-workspace")
            self.assertEqual(status, 200, raw[:160])
            return json.loads(raw)

        target = manage(dict(action="create", id=str(uuid.uuid4()), values=dict(
            customer=self.customer, subject="原草稿", requirement="原说明",
            lines=[dict(name="保留原明细", quantity="2", unit="套")])))
        rows = [dict(line=2, code=target["code"], subject="修改草稿", requirement="", product="不能替换"),
                dict(line=3, code="S89997", customer="云杉设备工坊", subject="新增草稿", due="2027-03-28",
                     product="开关柜", quantity="1", unit="台"),
                dict(line=4, code=target["code"], subject="重复编号"),
                dict(line=5, code="S00001", subject="不能改别人的数据")]
        request = dict(action="importChanges", batch=str(uuid.uuid4()), mode="upsert", rows=rows)
        self.assertEqual(manage(dict(request, mode="update"))["items"][1]["status"], "skipped")
        other = dict(rows[0], customer="不同客户")
        self.assertEqual(manage(dict(request, rows=[other]))["items"][0]["status"], "skipped")
        checks = manage(request)["items"]
        self.assertEqual([i["status"] for i in checks], ["ready","ready","skipped","skipped"])
        self.assertEqual(checks[0]["before"], {"subject":"原草稿"})
        send = [dict(r, token=c.get("token"), skip=c["status"]!="ready") for r,c in zip(rows,checks)]
        changed = [dict(send[0], subject="预览后变化"),dict(send[1], due="2027-04-02")]
        self.assertTrue(all(i["status"]=="skipped" for i in manage(dict(request, apply=True, rows=changed))["items"]))
        saved = manage(dict(request, apply=True, rows=send))["items"]
        self.assertEqual([i["status"] for i in saved], ["applied","applied","skipped","skipped"])
        self.assertTrue(all(i["status"]=="skipped" for i in manage(dict(request, apply=True, rows=send))["items"]))
        records = json.loads(client.request(BASE+"/manage", route="sales-workspace")[2])["records"]
        self.assertEqual(len(records), 3)
        updated = next(r for r in records if r["id"] == target["id"])
        self.assertEqual((updated["subject"],updated["requirement"]), ("修改草稿","原说明"))
        self.assertEqual(updated["lines"][0]["name"], "保留原明细")
        self.assertEqual(next(r["due"] for r in records if r["code"]=="S89997"), "2027-03-28")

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

    def second_reviewer(self):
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
        return second

    def test_several_reviewers_only_selected_one_can_handle(self):
        second = self.second_reviewer()
        qid = self.call(3, "/create", dict(self.payload, costing=self.actors[6].id))["id"]
        self.act(6, qid, "cost", dict(costCents=350000))
        self.assertEqual(self.call(3, "/"+qid)["rights"]["edit"], ["reviewer"])
        self.act(3, qid, "edit", dict(subject="锁定后不能再改"), 422)
        self.act(3, qid, "submit", dict(amountCents=500000), 409)
        self.act(3, qid, "edit", dict(reviewer=second.id))
        self.act(3, qid, "submit", dict(amountCents=500000))
        self.act(5, qid, "review", dict(decision="approve"), 403)
        self.act(8, qid, "review", dict(decision="approve"))

    def manager(self, data=None, suffix="", status=200, binary=False):
        if "manager" not in self.clients:
            client = self.clients["manager"] = Client(self.origin)
            self.assertEqual(client.request("/login",form=dict(username="000",password="local-check"))[0], 303)
        code, _, body = self.clients["manager"].request(BASE+"/manage"+suffix, data=data, route="sales-workspace")
        self.assertEqual(code, status, body[:300])
        return body if binary else json.loads(body)

    def test_office_print_templates(self):
        import base64
        import io
        import zipfile
        from openpyxl import Workbook, load_workbook
        from docx import Document
        self.setup_groups()
        for i in range(2):
            self.call(3,"/create",dict(self.payload,subject="=1+1" if i else "一号车间"))
        items = [dict(id=r["id"],revision=r["revision"]) for r in self.manager()["records"]]
        def source(book):
            buffer=io.BytesIO()
            book.save(buffer)
            return base64.b64encode(buffer.getvalue()).decode()
        book=Workbook()
        sheet=book.active
        sheet["A1"]="${项目名称#subject}"
        sheet["B2"]="${报价编号#code|QR:96}"
        sheet["B3"]="${code|BAR:220}"
        sheet["C1"]="${lines}"
        payload=dict(action="saveOffice",name="测试Excel",kind="xlsx",batch="merge",naming="custom",
                     custom="${报价编号}_${项目名称}",source=source(book))
        self.assertFalse(self.manager(dict(payload,action="previewOffice",items=items),"?upload=1")["filename"].endswith("zip"))
        self.assertEqual(self.manager(suffix="?office=1")["templates"],[])
        saved=self.manager(payload,"?upload=1")
        self.manager(dict(payload,template=saved["id"],version=0),"?upload=1",409)
        request=dict(action="renderOffice",template=saved["id"],version=1,items=items)
        out=load_workbook(io.BytesIO(self.manager(request,binary=True)))
        self.assertEqual(len(out.sheetnames),2)
        self.assertEqual(out.active["A1"].value,"=1+1")
        self.assertEqual(out.active["A1"].data_type,"s")
        self.assertEqual(len(out.worksheets[1]._images),2)
        self.assertEqual(out.worksheets[1]["C1"].value,None)
        self.manager(dict(request,action="removeOffice"))
        self.manager(request,status=409)
        sheet["C1"]="=1+1"
        self.manager(dict(payload,source=source(book)),"?upload=1",422)
        doc=Document()
        p=doc.add_paragraph("项目 ${项目")
        p.add_run("名称} / ${创建时间}")
        doc.add_paragraph("${报价编号#code|QR:90}")
        doc.add_table(rows=1,cols=1).cell(0,0).text="${customer}"
        word=dict(payload,name="测试Word",kind="docx",source=source(doc))
        saved=self.manager(word,"?upload=1")
        request.update(template=saved["id"])
        result=Document(io.BytesIO(self.manager(request,binary=True)))
        self.assertEqual(len(result.inline_shapes),2)
        self.assertEqual(result.tables[1].cell(0,0).text,"云杉设备工坊")
        self.assertIn("项目 =1+1 / ",result.paragraphs[0].text)
        self.assertIn('w:type="page"',result._element.xml)
        self.manager(dict(word,batch="split",template=saved["id"],version=1),"?upload=1")
        with zipfile.ZipFile(io.BytesIO(self.manager(dict(request,version=2),binary=True))) as z:
            self.assertEqual(len(z.namelist()),2)
            self.assertTrue(all(n.endswith(".docx") for n in z.namelist()))

    def quote_graph(self, multi="all"):
        reviewer,second=self.actors[5].id,self.actors[8].id
        nodes=[dict(id="start",type="start",name="送审",method="manual"),
               dict(id="board",type="review",name="联合审核",mode=multi,targets=[reviewer,second],method="manual"),
               dict(id="single",type="review",name="复核",targets=[second],back="previous"),
               dict(id="copy",type="cc",name="抄送",targets=["owner"]),
               dict(id="end",type="end",name="批准")]
        def edge(key,a,b,**kw):
            return {"id":key,"from":a,"to":b,"name":key,**kw}
        edges=[edge("regular","start","board"),edge("high","start","single",conditions=[
            dict(field="amount",op="ge",value="8000")]),edge("again","board","single"),edge("yes","board","copy"),
            edge("cc","copy","end"),edge("pass","single","end")]
        return dict(name="试用审批",nodes=nodes,edges=edges)

    def test_graph_role_resolution_hold_and_return_to_legacy(self):
        self.second_reviewer()
        graph = self.quote_graph()
        graph["nodes"][1].update(targets=["roles:supervisor", self.actors[5].id], back="sales")
        graph["edges"][0]["conditions"]=[dict(field="stage",op="ne",value="待审批")]
        self.manager(dict(action="graph",command="publish",graph=graph,revision=0))
        q = self.call(3,"/create",dict(self.payload, reviewer=self.actors[5].id))["id"]
        choices = self.call(3,"/"+q+"?mode=calculate")
        self.assertEqual([v["id"] for v in choices["branches"]], ["regular"])
        self.act(3,q,"submit",dict(amountCents=500000,branch="regular",graphVersion=4))
        self.assertEqual(self.call(5, "/"+q)["approval"]["total"], 2)
        for command in ("stop", "resume"):
            row = self.manager(suffix="?id="+q)
            result = self.manager(dict(action="flow",command=command,apply=True,reason="流程核对",
                                       items=[dict(id=q,revision=row["revision"])]))
            self.assertEqual(result["items"][0]["status"], "applied")
            self.assertEqual("review" in self.call(8,"/"+q)["rights"], command=="resume")
        self.act(5,q,"review",dict(decision="approve"))
        self.act(8,q,"review",dict(decision="return", opinion="调整价格"))
        self.assertEqual(self.call(3,"/"+q)["values"]["opinion"],"调整价格")
        self.assertNotIn("review",self.call(5,"/"+q)["rights"])
        self.manager(dict(action="graph",command="activate",revision=1,version=3))
        self.act(3,q,"revise",dict(unitPrices=[245000]))
        self.act(3,q,"submit",dict(amountCents=490000))
        self.assertNotIn("approval",self.manager(suffix="?id="+q))
        self.act(5,q,"review",dict(decision="approve"))
        self.assertEqual(self.call(3,"/"+q)["values"]["stage"],"待发出")

    def test_graph_original_and_invalid_recipient_rollback(self):
        second=self.second_reviewer()
        graph=self.quote_graph()
        graph["nodes"][1].update(mode="single",targets=["original"])
        self.manager(dict(action="graph",command="publish",graph=graph,revision=0))
        self.assertNotIn("reviewer",self.call(3)["automatic"])
        q=self.call(3,"/create",self.payload)["id"]
        payload=dict(graphVersion=4,branch="regular",amountCents=500000)
        self.act(3,q,"submit",payload,409)
        self.assertIsNone(self.db.execute("SELECT 1 FROM quote_graph_cases WHERE quote_id=?",(q,)).fetchone())
        self.act(3,q,"edit",dict(reviewer=self.actors[5].id))
        self.act(3,q,"submit",payload)
        with self.db:
            self.db.execute("UPDATE office_accounts SET active=0 WHERE id=?",(second.id,))
        self.act(5,q,"review",dict(decision="approve",branch="again"),409)
        self.assertIn("review",self.call(5,"/"+q)["rights"])
        self.act(5,q,"review",dict(decision="approve",branch="yes"))
        self.assertEqual(self.call(3,"/"+q)["values"]["stage"],"待发出")

    def test_quote_history_isolated_and_idempotent(self):
        import quote_history_import as history
        from workspace_common import Problem
        self.setup_groups()
        sample=dict(source="source-1",code="BJ260101001",subject="历史项目",stage="进行中",amount=None,lines=[],track=[])
        with self.db:
            self.assertEqual(history.ingest(self.db,wb.COMPANY,[sample]),1)
            self.assertEqual(history.ingest(self.db,wb.COMPANY,[sample]),0)
        with self.assertRaises(Problem), self.db:
            history.ingest(self.db,wb.COMPANY,[dict(sample,source="source-2",code="BJ260101002"),dict(sample,amount=500)])
        rows=self.manager(suffix="?historyRows=1")["records"]
        self.assertEqual(len(rows),1)
        self.assertNotIn("source",rows[0])
        self.assertFalse(rows[0]["editable"])
        self.assertIsNone(rows[0]["amount"])
        self.assertFalse(self.manager()["records"])
        self.assertFalse(self.call(3)["records"])
        self.call(3,"/manage?historyRows=1",status=403)
        self.assertFalse(history.list_rows(self.db,"unrelated")["records"])

    def test_history_materials_read_only_and_scoped(self):
        import quote_history_import as history
        self.setup_groups()
        row = dict(source="remote",code="BJ260101010",stage="进行中",current="项目跟踪",subject="历史样例")
        other = dict(row,source="other",code="BJ260101009")
        payload = dict(source=row["source"],code=row["code"],as_of="2026-01-02 10:00:00",
                       flow=[dict(node="流程结束"),dict(node="报价备案",action="抄送",copies=["测试甲"])],
                       logs=[dict(action="创建")],comments=[],changes=dict(stage="流转完成",current=None),
                       files=[dict(name="资料.zip",field=k,content=k.encode()) for k in ("source1","costFile")])
        with self.db:
            history.ingest(self.db,wb.COMPANY,[row,other])
        def counts():
            return {table:self.db.execute("SELECT COUNT(*) FROM "+table).fetchone()[0] for table in
                    ("quotes","quote_ledger_events","quote_cc","quote_runs","quote_graph_cases",
                     "quote_graph_signers","quote_comments","files")}
        before = counts()
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self.assertEqual(history.supplement(self.db,wb.COMPANY,**payload),1)
            self.assertEqual(history.supplement(self.db,wb.COMPANY,**payload),0)
        for patch in [dict(code=other["code"]),dict(changes={"id":"false"}),dict(comments=[dict(text="覆盖")])]:
            with self.assertRaises(Problem), self.db:
                self.db.execute("BEGIN IMMEDIATE")
                history.supplement(self.db,wb.COMPANY,**dict(payload,**patch))
        item, untouched = self.manager(suffix="?historyRows=1")["records"]
        info = item["historyData"]
        self.assertNotIn("historyData",untouched)
        self.assertEqual(info["previous"],dict(stage="进行中",current="项目跟踪"))
        self.assertEqual(item["stage"],"流转完成")
        self.assertEqual(item["source1"],"资料.zip")
        self.assertEqual(info["flow"],payload["flow"])
        self.assertEqual(info["logs"],payload["logs"])
        self.assertEqual(info["comments"],[])
        self.assertEqual(len(info["attachments"]),2)
        for f in info["attachments"]:
            self.assertNotIn("content",f)
            suffix = "?historyRows="+item["id"]+"&file="+f["id"]
            self.assertEqual(self.manager(suffix=suffix,binary=True),f["field"].encode())
            self.call(3,"/manage"+suffix,status=403)
            self.manager(suffix=suffix.replace(item["id"],untouched["id"]),status=404)
            with self.assertRaises(Problem):
                history.attachment(self.db,"other-company",item["id"],f["id"])
        self.assertEqual(counts(),before)
        self.assertEqual(json.loads(self.db.execute("SELECT body FROM quote_history_import WHERE id=?",
                                                   (item["id"],)).fetchone()[0])["stage"],"进行中")

    def test_graph_all_manual_versions_and_return(self):
        self.second_reviewer()
        graph=self.quote_graph()
        settings=self.manager(suffix="?graph=1")
        self.assertEqual(settings["active"],3)
        draft=dict(action="graph",command="draft",revision=0,graph=graph)
        self.manager(draft)
        self.manager(draft,status=409)
        self.assertEqual(self.manager(suffix="?graph=1")["draft"]["nodes"][1]["mode"],"all")
        self.manager(dict(draft,command="publish",revision=1))
        q=self.call(3,"/create",self.payload)["id"]
        opts=self.call(3,"/"+q+"?mode=calculate")
        self.assertEqual([x["id"] for x in opts["branches"]],["regular"])
        self.assertEqual(opts["graphVersion"],4)
        payload=dict(amountCents=500000,graphVersion=4,branch="regular")
        self.act(3,q,"submit",dict(payload,branch="high"),409)
        self.act(3,q,"submit",dict(payload,graphVersion=3),409)
        self.act(3,q,"submit",payload)
        self.assertIn("review",self.call(8,"/"+q)["rights"])
        self.manager(dict(action="graph",command="activate",version=3,revision=2))
        self.assertEqual(self.call(5,"/"+q)["approval"]["version"],4)
        vote=dict(decision="approve")
        self.act(5,q,"review",dict(vote,branch="yes"),409)
        old=self.call(5,"/"+q)["revision"]
        self.assertEqual(self.act(5,q,"review",vote)["step"],"waiting")
        self.act(5,q,"review",vote,status=403,rev=old)
        self.act(8,q,"review",vote,status=409,rev=old)
        self.act(8,q,"review",vote,status=409)
        self.act(8,q,"review",dict(vote,branch="again"))
        self.assertEqual(self.call(8,"/"+q)["approval"]["name"],"复核")
        self.act(8,q,"review",dict(decision="return",opinion="退回联合审核"))
        self.assertEqual(self.call(5,"/"+q)["approval"]["remaining"],2)
        self.act(8,q,"review",vote)
        self.act(5,q,"review",dict(vote,branch="yes"))
        self.assertEqual(self.call(3,"/"+q)["values"]["stage"],"待发出")
        self.assertEqual(self.call(3)["records"][0]["copies"]["total"],1)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM quote_versions WHERE quote_id=?",(q,)).fetchone()[0],1)
        self.assertGreater(len(self.manager(suffix="?id="+q)["approval"]["trail"]),6)

    def test_graph_any_and_validation(self):
        self.second_reviewer()
        graph=self.quote_graph("any")
        request=dict(action="graph",command="publish",revision=0,graph=graph)
        for bad in [graph["edges"][:-1],graph["edges"]+[{"from":"start","to":"end","id":"skip"}],
                    graph["edges"][:-1]+[{"from":"single","to":"board","id":"cycle"}]]:
            self.manager(dict(request,graph=dict(graph,edges=bad)),status=422)
        graph["nodes"][0]["method"]="condition"
        graph["edges"][:2]=graph["edges"][:2][::-1]
        self.manager(request)
        q=self.call(3,"/create",self.payload)["id"]
        self.act(3,q,"submit",dict(amountCents=500000,graphVersion=4))
        self.assertEqual(self.call(5,"/"+q)["approval"]["mode"],"或签")
        self.act(8,q,"review",dict(decision="approve",branch="yes"))
        self.act(5,q,"review",dict(decision="approve",branch="again"),403)
        self.assertEqual(self.call(3,"/"+q)["values"]["stage"],"待发出")
        self.call(3,"/manage?graph=1",status=403)

    def test_conditional_cc_and_followup(self):
        other = self.second_reviewer()
        self.assertIn(other.id, self.manager(suffix="?rules=1")["people"])
        rules = [
            dict(name="分派核算", event="create", op="costing", targets=[self.actors[6].id]),
            dict(name="指定初审", event="submit", op="reviewer", targets=[self.actors[5].id],
                 conditions=[dict(field="amount", op="ge", value="5000")]),
            dict(name="其他送审", event="submit", op="reviewer", targets=[other.id]),
            dict(name="指定复审", event="approve", op="second", targets=[other.id], mode="any",
                 conditions=[dict(field="amount", op="gt", value="5000"), dict(field="subject",op="contains",value="配电")]),
            dict(name="抄送", event="submit", op="cc", targets=["owner","reviewer",self.actors[7].id]),
            dict(name="同步", event="submit", op="upsert", targets=["owner"], dest="follow",
                 title="subject", summary="stage", days=3)]
        rules.append(dict(rules[-1], event="approve"))
        rules.append(dict(name="退回初审",event="sendBack",op="backReview",
                          conditions=[dict(field="opinion",op="contains",value="复核")]))
        self.manager(dict(action="saveRules",version=0,rules=rules))
        self.manager(dict(action="saveRules",version=0,rules=[]),status=409)
        qid = self.call(3,"/create",self.payload)["id"]
        probe = self.manager(dict(action="previewRules",rules=rules,event="submit",id=qid,amount="5000"))
        self.assertEqual(probe["items"][1]["result"], "已命中靠前分支")
        self.act(6,qid,"cost",dict(costCents=300000))
        self.act(3,qid,"submit",dict(amountCents=1),409)
        self.assertEqual(self.manager(suffix="?outputs=1")["items"], [])
        self.act(3,qid,"submit",dict(amountCents=500000))
        self.assertEqual(self.call(5)["records"][0]["copies"]["unread"],1)
        self.call(5,"/"+qid+"?mode=inbox",dict(action="readCopies",id=qid))
        self.assertEqual(self.call(5)["records"][0]["copies"]["unread"],0)
        task = self.call(3)["records"][0]["tasks"][0]
        self.act(8,qid,"review",dict(decision="approve"),403)
        self.assertEqual(self.act(5,qid,"review",dict(decision="approve"))["step"],"second")
        self.assertEqual(self.call(3,"/"+qid)["values"]["stage"],"待审批")
        self.act(5,qid,"review",dict(decision="approve"),403)
        self.assertEqual(self.call(8,"/"+qid)["approvalStep"],"复审")
        self.assertEqual(self.act(8,qid,"review",dict(decision="return",opinion="请复核项目"))["step"],"backReview")
        self.assertEqual(self.call(5,"/"+qid)["values"]["opinion"],"请复核项目")
        self.assertEqual(self.act(5,qid,"review",dict(decision="approve"))["step"],"second")
        self.act(8,qid,"review",dict(decision="approve"))
        out = self.manager(suffix="?outputs=1")
        self.assertEqual(len(out["items"]),1)
        self.assertEqual(out["items"][0]["summary"], "待发出")
        self.assertEqual(next(r["result"] for r in out["logs"] if r["operation"]=="自动抄送"),
                         "送达 2 人，跳过无权或重复 1 人")
        done = dict(action="task",id=qid,task=task["id"],version=task["version"])
        self.call(3,"/"+qid+"?mode=inbox",done,409)
        done["version"] = out["items"][0]["version"]
        self.call(5,"/"+qid+"?mode=inbox",done,404)
        self.call(3,"/"+qid+"?mode=inbox",done)
        self.assertTrue(self.manager(suffix="?outputs=1")["items"][0]["completed"])

    def test_organization_copies_and_cross_table_modes(self):
        self.setup_groups()
        author=wb.staff_business.verified_state(self.database)["people"][self.ids[3]]
        rules=[
            dict(name="发起人所在岗位",event="create",op="cc",targets=["jobs:"+author["job"],"owner"]),
            dict(name="按角色抄送主管",event="create",op="cc",targets=["roles:supervisor"]),
            dict(name="成员去重",event="create",op="cc",targets=["units:"+author["department"]]),
            dict(name="进度同步",event="create",op="update",targets=["owner"],dest="register",
                 title="code",summary="subject",days=7)]
        rules.append(dict(rules[-1],op="append",event="edit"))
        self.manager(dict(action="saveRules",version=0,rules=rules))
        qid=self.call(3,"/create",self.payload)["id"]
        self.assertEqual(self.call(3)["records"][0]["copies"]["total"],1)
        self.assertEqual(self.call(5)["records"][0]["copies"]["total"],1)
        self.assertEqual(self.manager(suffix="?outputs=1")["items"],[])
        self.assertTrue(any(r["rule"]=="按角色抄送主管" and r["recipients"]
                            for r in self.manager(suffix="?outputs=1")["logs"]))
        for title in ("第一次调整","第二次调整"):
            self.act(3,qid,"edit",dict(subject=title))
        output=self.manager(suffix="?outputs=1")
        self.assertEqual({r["summary"] for r in output["items"]},{"第一次调整","第二次调整"})
        self.manager(dict(action="saveRules",version=1,rules=[
            dict(name="无审批资格",op="reviewer",event="submit",targets=[self.actors[6].id])]),status=422)
        self.call(3,"/manage?rules=1",status=403)

    def test_return_cost_and_parent(self):
        group = self.setup_groups()
        self.manager(dict(action="saveRules",version=0,rules=[
            dict(name="重新核算",event="reject",op="recheck",targets=[self.actors[6].id],
                 conditions=[dict(field="opinion",op="one",value="核算问题，核价错误")])]))
        root, key = [self.call(3,"/create",dict(self.payload,subject=name))["id"] for name in ("总单","分单")]
        link = dict(action="setParent",id=key,parent=root,previous="")
        self.manager(link)
        self.manager(dict(link,id=root,parent=key),status=422)
        self.manager(dict(link,parent=""),status=409)
        self.assertNotIn("parentId", self.call(3)["records"][0])
        self.change("viewSave",view=dict(name="按上级报价",groups=[group],columns=["code","subject"],
                                         style=dict(desktop="tree",treeSource="parent")))
        self.assertEqual(self.call(3)["records"][0]["parentId"],root)
        self.act(3,key,"submit",dict(amountCents=500000))
        self.act(5,key,"review",dict(decision="return",opinion="核价错误"))
        self.assertIn("cost",self.call(6,"/"+key)["rights"])
        self.assertNotIn("submit",self.call(3,"/"+key)["rights"])
        self.act(6,key,"cost",dict(costCents=280000))
        self.assertIn("revise",self.call(3,"/"+key)["rights"])
        self.manager(dict(link,parent="",previous=root))
        self.assertNotIn("parentId", self.call(3)["records"][0])

    def test_management_transfer_stop_and_reactivate(self):
        second = self.second_reviewer()
        qid = self.call(3, "/create", dict(self.payload, reviewer=self.actors[5].id))["id"]
        self.act(3, qid, "submit", dict(amountCents=500000))
        client = Client(self.origin)
        self.assertEqual(client.request("/login", form=dict(username="000",password="local-check"))[0], 303)
        def flow(command, apply=True, **extra):
            rev = self.call(3, "/"+qid)["revision"]
            payload = dict(action="flow",command=command,apply=apply,reason="隔离验证",
                           items=[dict(id=qid,revision=rev)],**extra)
            code, _, body = client.request(BASE+"/manage", data=payload, route="sales-workspace")
            self.assertEqual(code, 200, body[:120])
            return json.loads(body)["items"][0]
        preview = flow("transfer", False)
        self.assertIn(second.id, preview["choices"])
        self.assertNotIn(self.actors[7].id, preview["choices"])
        self.assertEqual(flow("transfer", **{"from": preview["owner"], "to":self.actors[7].id})["status"], "skipped")
        self.assertEqual(flow("transfer", **{"from": preview["owner"], "to":second.id})["status"], "applied")
        self.act(5, qid, "review", dict(decision="approve"), 403)
        self.assertEqual(flow("stop")["status"], "applied")
        self.assertEqual(self.call(3, "/"+qid)["values"]["stage"], "已结束")
        self.act(8, qid, "review", dict(decision="approve"), 403)
        self.assertEqual(flow("resume")["status"], "applied")
        self.act(8, qid, "review", dict(decision="approve"))
        self.assertEqual(flow("stop")["status"], "skipped")

    def test_group_print_and_edit_tools_never_expand_rights(self):
        wide = self.setup_groups()
        narrow = self.publish(self.spec(actions=["view","print"], name="仅打印编号", view=["code"], edit=[], export=[]))
        qid = self.call(3, "/create", self.payload)["id"]
        template = self.change("toolSave",tool=dict(name="核对单",kind="print",groups=[narrow],fields=["code","customer"]))
        button = self.change("toolSave",tool=dict(name="调整期限",kind="button",groups=[wide],fields=["due"]))
        url = "/"+qid+"?mode=print&tool="+template
        self.assertEqual(list(self.call(3,url)["values"]),["code"])
        self.call(3,url+"&group="+wide,status=403)
        detail = self.call(3,"/"+qid)
        self.assertEqual(detail["tools"][button]["fields"],["due"])
        req = dict(action="edit",id=qid,revision=detail["revision"],values=dict(subject="不能改"))
        self.call(3,"/"+qid+"?tool="+button,req,422)
        req["values"]=dict(due="2027-01-02")
        self.call(3,"/"+qid+"?tool="+button,req)
        self.change("bind",wide,kind="button",selected=[])
        self.call(3,"/"+qid+"?tool="+button,req,403)
        self.change("toolDelete",template)
        self.call(3,url,status=403)

    def test_scoped_system_template_and_member_flow_rights(self):
        second = self.second_reviewer()
        narrow = self.publish(self.spec(3,name="仅编号打印",actions=["view","print"],view=["code"],edit=[],export=[]))
        wide = next(k for k,g in self.data["business"]["groups"].items() if g["published"]["name"]=="销售制单")
        template = self.change("toolSave", tool=dict(name="简版", kind="print", fields=["subject"], groups=[wide]))
        qid = self.call(3, "/create", dict(self.payload, reviewer=self.actors[5].id))["id"]
        self.change("bind", wide, kind="print", selected=[template], systemPrint=False)
        base = "/"+qid+"?mode=print"
        self.call(3, base+"&group="+wide, status=403)
        self.assertEqual(set(self.call(3,base)["values"]), {"code"})
        self.assertEqual(set(self.call(3,base+"&tool="+template)["values"]), {"subject"})
        self.change("bind", narrow, kind="print", selected=[], systemPrint=False)
        self.assertFalse(self.call(3,"/"+qid)["systemPrint"])
        self.call(3, base, status=403)
        self.change("bind", narrow, kind="print", selected=[], systemPrint=True)
        self.assertEqual(set(self.call(3,base)["values"]), {"code"})
        self.act(3,qid,"submit",dict(amountCents=500000))
        self.call(5,"/"+qid+"?mode=transfer", status=403)
        group = self.publish(self.spec(5, name="流程管理",scope="team",actions=["view","transfer","stop","resume"],
                                       view=["code","stage","reviewer","costing"], edit=[],export=[]))
        url = "/"+qid+"?mode=transfer&group="+group
        preview = self.call(5,url)
        self.assertIn(second.id, preview["choices"])
        self.act(5,qid,"transfer",{"from":preview["owner"],"to":second.id,"reason":"转交核验"})
        self.act(5,qid,"stop",dict(reason="结束核验"))
        self.act(8,qid,"review",dict(decision="approve"),403)
        self.act(5,qid,"resume",dict(reason="激活核验"))
        self.act(8,qid,"review",dict(decision="approve"))

    def test_display_types_follow_field_rights(self):
        group = self.setup_groups()
        self.call(3, "/create", self.payload)
        view = dict(name="项目进度",groups=[group],columns=["code","subject","createdAt","due"],
                    style=dict(desktop="gantt",start="createdAt",end="due",label="subject",mobile="card",span="2"))
        key = self.change("viewSave", view=view)
        self.assertNotIn(key,self.call(3)["views"])
        self.publish(self.spec(view=self.spec()["view"]+["createdAt"]),group)
        self.assertEqual(self.call(3)["views"][key]["style"]["desktop"],"gantt")
        self.change("viewSave", key, view=dict(view,group="subject",style=dict(desktop="board")))
        self.assertEqual(self.call(3)["views"][key]["style"]["desktop"],"board")

    def test_button_positions_presets_condition_and_atomic_add(self):
        group = self.setup_groups()
        keys = [self.call(3, "/create", dict(self.payload, subject=n))["id"] for n in ("甲", "乙")]
        spec = dict(name="批量复用", kind="button", action="create", position="batch", groups=[group],
                    fields=["subject", "customer", "lines", "due"], mode="all", tone="primary",
                    conditions=[dict(key="stage", op="eq", value="selection")], preset=dict(due="2027-03-09"))
        tool = self.change("toolSave", tool=spec)
        blocked = self.change("toolSave", tool=dict(spec, name="限待核算", conditions=[dict(key="stage", op="eq", value="costing")]))
        records = self.call(3)["records"]
        self.assertEqual({k for r in records for k in r["buttons"]}, {tool})
        self.assertEqual(records[0]["buttons"][tool]["position"], "batch")
        items = [dict(id=r["id"], revision=r["revision"]) for r in records]
        url = "/create?tool="+tool
        self.call(3, "/create?tool="+blocked, dict(items=items), 403)
        self.call(3, url, dict(items=[items[0],dict(items[1],revision="过期")]), 409)
        self.assertEqual(len(self.call(3)["records"]), 2)
        saved = self.call(3, url, dict(items=items))["ids"]
        self.assertEqual(len(saved), 2)
        for qid in saved:
            self.assertNotIn(qid, keys)
            values = self.call(3,"/"+qid)["values"]
            self.assertEqual(values["due"], "2027-03-09")
            self.assertEqual(values["lines"][0]["name"], "控制柜")
        self.change("bind", group, kind="button", selected=[])
        self.call(3, url, dict(items=items), 403)

    def test_recycle_bin_retire_only_checked_unused_draft(self):
        self.setup_groups()
        other = self.call(3, "/create", self.payload)["id"]
        client = Client(self.origin)
        self.assertEqual(client.request("/login", form=dict(username="000", password="local-check"))[0], 303)

        def request(data=None, path="/manage", expected=200):
            status, _, body = client.request(BASE+path, data=data, route="sales-workspace")
            self.assertEqual(status, expected, body[:200])
            return json.loads(body)

        def change(action, qid):
            data = dict(scope="all", action=action, items=[dict(id=qid)])
            items = request(data, "/changes")["items"]
            self.assertEqual(request(dict(data, items=items, apply=True), "/changes")["items"][0]["status"], "applied")

        def check(qid):
            r = request(path="/manage?id="+qid)
            data = dict(action="purge", items=[dict(id=qid, revision=r["revision"])])
            return request(data)["items"][0]

        creation = dict(action="create", id=str(uuid.uuid4()), values=dict(
            customer=self.customer, subject="已回收报价", lines=[dict(name="箱体", quantity="1", unit="台")]))
        result = request(creation)
        qid = result["id"]
        self.assertEqual(check(other)["status"], "skipped")
        self.assertEqual(check(qid)["status"], "skipped")
        change("trash", qid)
        before = check(qid)
        self.assertEqual(before["status"], "ready", before)
        apply = dict(action="purge", items=[dict(id=qid, revision=before["revision"])], apply=True)
        request(apply, expected=422)
        apply["confirmation"] = "彻底删除"
        change("restore", qid)
        change("trash", qid)
        request(apply, expected=409)
        apply["items"][0]["revision"] = check(qid)["revision"]
        self.assertEqual(request(apply)["items"][0]["status"], "applied")
        request(path="/manage?id="+qid, expected=404)
        self.assertTrue(self.db.execute("SELECT 1 FROM office_audit WHERE subject=? AND action='彻底删除报价草稿'", (qid,)).fetchone())
        request(creation, expected=410)
        new = request(dict(creation, id=str(uuid.uuid4())))
        self.assertGreater(int(new["code"][1:]), int(result["code"][1:]))

    def test_attachment_import_match_ownership_and_spreadsheet_identity(self):
        import base64
        self.setup_groups()
        self.call(3, "/create", self.payload)
        client = Client(self.origin)
        self.assertEqual(client.request("/login", form=dict(username="000", password="local-check"))[0], 303)

        def manage(data, query=""):
            status, _, payload = client.request(BASE + "/manage"+query, data=data, route="sales-workspace")
            self.assertEqual(status, 200, payload[:160])
            return json.loads(payload)

        record = manage(dict(action="create", id=str(uuid.uuid4()), values=dict(
            customer=self.customer, subject="资料导入", lines=[dict(name="箱体", quantity="1", unit="套")])))
        qid = record["id"]
        batch = dict(action="importChanges", batch=str(uuid.uuid4()),mode="update")
        changed = dict(line=2, data_id=qid, subject="按标识更新")
        self.assertEqual(manage(dict(batch,rows=[dict(changed,code="S00001")]))["items"][0]["status"], "skipped")
        self.assertEqual(manage(dict(batch,rows=[changed]))["items"][0]["status"], "ready")
        listed = json.loads(client.request(BASE+"/manage", route="sales-workspace")[2])["records"]
        items = [dict(id=r["id"], revision=r["revision"]) for r in listed]
        files = [dict(name=name,size=4) for name in (record["code"]+".pdf","S00001.pdf","../foo.pdf","unknown.dxf","test.exe")]
        task = dict(action="importAttachments", items=items,field="source2",match="code",files=files)
        results = manage(task)["items"]
        self.assertEqual([r["status"] for r in results], ["ready"]+["skipped"]*4)
        matching = results[0]
        data = dict(files[0],token=matching["token"],line=next(iter(matching["choices"])),
                    content=base64.b64encode(b"demo").decode())
        upload = dict(task, files=[data],apply=True)
        self.assertEqual(manage(upload,"?upload=1")["items"][0]["status"], "applied")
        self.assertEqual(manage(upload,"?upload=1")["items"][0]["status"], "skipped")
        saved = json.loads(client.request(BASE+"/manage?id="+qid, route="sales-workspace")[2])
        self.assertEqual(saved["source2"],files[0]["name"])
        self.assertEqual(saved["source1"],"")
        self.assertEqual(self.db.execute("SELECT count(*) FROM files WHERE quote_id=?",(qid,)).fetchone()[0], 1)

    def test_discussion_only_for_active_authorized_members(self):
        author = self.setup_groups()
        qid = self.call(3, "/create", self.payload)["id"]
        endpoint = "/"+qid+"?mode=comments"
        self.call(3, endpoint, status=403)
        spec = self.spec()
        self.publish(dict(spec, actions=spec["actions"]+["comment"]), author)
        admin = Client(self.origin)
        self.assertEqual(admin.request("/login", form=dict(username="000", password="local-check"))[0], 303)

        def manage(data=None, expected=200):
            code, _, body = admin.request(BASE+"/manage"+("?comments="+qid if not data else ""),
                                           data=data, route="sales-workspace")
            self.assertEqual(code, expected, body[:300])
            return json.loads(body)

        self.assertEqual(list(manage()["choices"]), [self.actors[3].id])
        payload = dict(id=qid, action="comment", body="<未核实的评论>", commentId=str(uuid.uuid4()),
                       mentions=[self.actors[3].id], file=dict(name="说明.pdf", size=3, content="YWJj"))
        manage(dict(payload, mentions=[self.actors[5].id]), 403)
        self.assertEqual(len(manage(payload)["items"]), 1)
        self.assertEqual(len(manage(payload)["items"]), 1)
        self.assertEqual(self.call(3)["records"][0]["mentions"], 1)
        self.assertTrue(self.call(3, endpoint)["items"][0]["unread"])
        self.call(3, endpoint+"&file="+payload["commentId"], status=403)
        self.call(3, endpoint, dict(id=qid, action="readComments", ids=[payload["commentId"]]))
        self.assertEqual(self.call(3)["records"][0]["mentions"], 0)
        self.call(3, endpoint, dict(id=qid, action="comment", commentId=str(uuid.uuid4()), body="收到"))
        self.assertEqual(manage()["items"][0]["body"], "收到")
        self.publish(spec, author)
        self.call(3, endpoint, status=403)
        self.assertEqual(manage()["choices"], {})
        self.assertNotIn("mentions", self.call(3)["records"][0])

    def test_project_fields_hierarchy_cover_and_withdrawal(self):
        spec = self.spec()
        spec["view"] += ["progress", "projectType", "requirement", "files"]
        spec["edit"] += ["progress", "projectType", "requirement"]
        key = self.publish(spec)
        qid = self.call(3, "/create", dict(self.payload, progress="0", requirement="看图", projectType="成套"))["id"]
        self.assertEqual(self.call(3)["records"][0]["values"]["progress"], 0)
        self.act(3, qid, "edit", dict(progress=101), status=422)
        self.act(3, qid, "edit", dict(progress=67))
        self.assertEqual(self.call(3, "/"+qid)["values"]["progress"], 67)
        view = dict(name="分层查看", groups=[key], columns=["code","subject","progress"],
                    style=dict(desktop="tree", levels=["subject","progress"], expanded=True))
        saved = self.change("viewSave", view=view)
        self.assertEqual(self.call(3)["views"][saved]["style"]["levels"], ["subject","progress"])
        path = "/"+qid+"?mode=cover&source=source2"
        line = self.db.execute("SELECT id FROM lines WHERE quote_id=?", (qid,)).fetchone()[0]
        content = bytes.fromhex("89504e470d0a1a0a0000000d")
        with self.db:
            for meta, value in [(dict(name="旧版.png",supersededBy="new"),content),
                                (dict(name="错误.png"),b"not-a-valid-image"),(dict(name="本版.png",sourceField="source2"),content)]:
                self.db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (str(uuid.uuid4()),qid,line,json.dumps(meta),value))
        self.call(3, path, status=403)
        self.assertNotIn("covers", self.call(3)["records"][0])
        spec["actions"].append("download")
        self.publish(spec, key)
        self.assertEqual(self.call(3)["records"][0]["covers"], ["source2"])
        self.assertEqual(self.clients[3].request(BASE+path)[2], content)
        self.call(3, path.replace("source2","source1"),status=404)
        self.publish(self.spec(), key)
        self.call(3, path, status=403)
        self.assertNotIn(saved, self.call(3)["views"])
        self.assertNotIn("progress", self.call(3)["records"][0]["values"])

    def test_draft_lines_stay_with_the_same_quote(self):
        self.setup_groups()
        client = Client(self.origin)
        self.assertEqual(client.request("/login", form=dict(username="000", password="local-check"))[0], 303)

        def manage(query="", data=None, expected=200):
            status, _, body = client.request(BASE+"/manage"+query, data=data, route="sales-workspace")
            self.assertEqual(status, expected, body[:250])
            return json.loads(body)

        qid = str(uuid.uuid4())
        item = dict(name="初始",quantity="2",unit="台")
        manage(data=dict(action="create",id=qid,values=dict(customer=self.customer,subject="修改明细",lines=[item])))
        detail = manage("?id="+qid)
        self.assertTrue(detail["draftLines"][0]["editable"])
        first = detail["draftLines"][0]["id"]
        payload = dict(action="edit",items=[dict(id=qid,revision=detail["revision"])],values=dict(subject="新项目"),
                       changes=[dict(item, id=first, name="配电箱",quantity="4"),dict(item,name="控制柜")])
        manage(data=dict(payload,changes=[payload["changes"][0],dict(item,quantity="-1")]),expected=422)
        self.assertEqual(manage("?id="+qid)["revision"],detail["revision"])
        manage(data=payload)
        manage(data=payload,expected=409)
        updated = manage("?id="+qid)
        self.assertEqual([(l["name"],l["quantity"]) for l in updated["lines"]],[("配电箱","4"),("控制柜","2")])
        self.assertEqual(updated["draftLines"][0]["id"],first)

    def test_import_preflight_and_task_guards(self):
        admin = Client(self.origin)
        self.assertEqual(admin.request("/login", form=dict(username="000", password="local-check"))[0], 303)

        def batch(data):
            return admin.request(BASE+"/manage?batch=1", data=data, route="sales-workspace")

        self.assertEqual(batch(dict(action="workbook", sheet=0, content="YWJj"))[0], 422)
        oversized = dict(action="queueImport", mode="create", batch=str(uuid.uuid4()),
                         apply=True, costing=self.actors[3].id, rows=[{}]*301)
        status, _, body = batch(oversized)
        self.assertEqual(status, 422, body[:300])
        self.assertIn("300", body.decode())
        self.assertEqual(batch(dict(oversized, rows=[{}], apply=False))[0], 422)
        status, _, body = admin.request(BASE+"/manage?jobs=1", route="sales-workspace")
        self.assertEqual(status, 200, body[:300])
        self.assertEqual(json.loads(body)["items"], [])
        route = BASE+"/manage?jobs=1&job="+oversized["batch"]
        self.assertEqual(admin.request(route, route="sales-workspace")[0], 404)

    def test_import_blank_cover_does_not_block_another_sheet(self):
        import base64
        import io
        try:
            import openpyxl
        except ImportError:
            self.skipTest("Workbook dependency unavailable")
        import quote_import_jobs as jobs
        buf = io.BytesIO()
        with closing(openpyxl.Workbook()) as book:
            book.active.title = "封面"
            book.create_sheet("汇总").append(["=1+1"])
            sheet = book.create_sheet("报价")
            sheet.append(["项目名称", "项目进度"])
            sheet.append(["测试项目", 0])
            book.save(buf)
        payload = dict(action="workbook", content=base64.b64encode(buf.getvalue()).decode())
        for index in (0, 1):
            page = jobs.workbook(dict(payload, sheet=index))
            self.assertTrue(page["sheetError"])
            self.assertEqual(page["rows"], [])
            self.assertEqual(page["sheets"], ["封面", "汇总", "报价"])
        page = jobs.workbook(dict(payload, sheet=2))
        self.assertEqual(page["rows"], [dict(line=2, cells=["测试项目", "0"])])
        with self.assertRaises(Problem):
            jobs.workbook(dict(payload, sheet=3))

    def test_multiple_group_and_summary_fields_are_scoped(self):
        import business_permissions as bp
        group = self.setup_groups()
        self.call(3, "/create", self.payload)
        cols = ["code", "customer", "amountCents", "costCents", "progress"]
        view = dict(name="分组统计", columns=cols, groups=[group], group="customer",
                    style=dict(groupRules=[dict(key="customer", order="default"), dict(key="progress", order="desc")],
                               summaries=[dict(key="code", metric="filled"), dict(key="costCents", metric="sum"),
                                          dict(key="amountCents", metric="avg")]))
        key = self.change("viewSave", view=view)
        style = self.call(3)["views"][key]["style"]
        self.assertEqual(style["groupRules"], [dict(key="customer", order="default")])
        self.assertEqual(style["summaries"], [dict(key="code", metric="filled"), dict(key="amountCents", metric="avg")])
        for bad in (dict(summaries=[dict(key="code", metric="sum")]),
                    dict(groupRules=[dict(key="stage", order="asc")]),
                    dict(summaries=[dict(key="progress", metric="avg")]*2)):
            with self.assertRaises(Problem):
                bp.check_style(bad, cols, "")
        old = bp.check_style(dict(summary="amountCents", metric="max"), cols, "")
        self.assertEqual(old["summary"], "amountCents")
        self.assertNotIn("summaries", old)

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
