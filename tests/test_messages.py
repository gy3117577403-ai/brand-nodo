"""nodo · isolated, cross-role messaging tests; never uses employee data."""
import base64
import io
import json
import secrets
from pathlib import Path
import threading
import unittest
import uuid
from urllib.request import Request
from urllib.error import HTTPError

from PIL import Image

import test_order_work as orders
import preview_accounts_test as preview
from test_office_access import Client
from order_work_fixture import NUMBER, prepare_production, wb, work
import messages as msg
from workspace_common import Problem


def textfile(text="B2", name="图纸变更.txt"):
    return dict(name=name, data=base64.b64encode(text.encode()).decode())


class Chat(unittest.TestCase):
    setUp = orders.OrderWorkTest.setUp
    act = orders.OrderWorkTest.act
    send = orders.OrderWorkTest.send
    payload = orders.OrderWorkTest.payload
    case = orders.OrderWorkTest.case
    confirm = orders.OrderWorkTest.confirm
    approve = orders.OrderWorkTest.approve
    dispatch_technical = orders.OrderWorkTest.dispatch_technical
    start_server = preview.PreviewAccountsTest.start_server

    def box(self, who=None, company=wb.COMPANY):
        return msg.Inbox(self.db, company, who or self.seller)

    def group(self, who=None):
        return self.box(who).start(dict(kind="group",title="项目协作",members=[self.engineer.id,self.reviewer.id]))["room"]

    def write(self, rid, who=None, text="确认版本", **params):
        return self.box(who).send(dict(room=rid,text=text,nonce=str(uuid.uuid4()),**params))["seq"]

    def restrict(self, call, *args, **kwargs):
        with self.assertRaises(Problem) as failure:
            call(*args, **kwargs)
        self.assertIn(failure.exception.status,(403,404,409,422))

    def test_roster_and_private_channels(self):
        box = self.box()
        self.assertEqual(set(box.people), {self.seller.id, self.reviewer.id, self.engineer.id,
                                           self.admin.id, self.tech_lead.id})
        self.assertNotIn(self.outside.id,box.people)
        self.restrict(box.start,dict(kind="direct",members=[self.outside.id]))
        self.restrict(box.start,dict(kind="group",title="一组",members=[self.outside.id]))
        self.restrict(box.start,dict(kind="direct",members=[self.seller.id]))
        self.restrict(box.start,dict(kind="direct",members=[self.admin.id,self.engineer.id]))
        r = box.start(dict(kind="direct",members=[self.engineer.id]))["room"]
        self.assertNotIn(r,[v["id"] for v in self.box(self.engineer).rooms()])
        self.assertEqual(r,self.box(self.engineer).start(dict(kind="direct",members=[self.seller.id]))["room"])
        self.assertIn(r,[v["id"] for v in self.box(self.engineer).rooms()])
        self.write(r)
        for who in (self.admin,self.reviewer,self.outside):
            self.restrict(self.box(who).history,dict(room=r))
            self.assertFalse(self.box(who).search(dict(query="版本"))["items"])
        self.restrict(self.box(company="different").room,r)

    def test_company_announcement_and_replies(self):
        for who in (self.seller,self.outside,self.engineer):
            self.restrict(self.write,msg.BULLETIN,who)
        self.write(msg.BULLETIN,self.admin)
        self.write(msg.BULLETIN,self.reviewer)
        outside = self.box(self.outside)
        notice = next(outside.rooms())
        self.assertEqual((notice["unread"], notice["post"],notice["members"]),(2,False,[]))
        self.assertEqual(len(outside.history(dict(room=msg.BULLETIN))["items"]),2)
        self.restrict(self.write,msg.BULLETIN,self.admin,"提醒",mentions=[self.outside.id])

    def test_unavailable_accounts_are_not_recipients(self):
        rid = self.group()
        self.db.execute("UPDATE office_accounts SET active=0 WHERE id=?", (self.engineer.id,))
        self.db.execute("UPDATE office_accounts SET temporary=1 WHERE id=?", (self.reviewer.id,))
        box = self.box()
        self.assertEqual(set(box.people), {self.seller.id,self.admin.id,self.tech_lead.id})
        self.assertEqual(box.room(rid)["members"], [self.seller.id])
        self.restrict(self.box, self.engineer)
        self.restrict(self.write, rid, mentions=[self.reviewer.id])
        self.restrict(box.start, dict(kind="direct",members=[self.engineer.id]))

    def test_quote_routes_and_archive(self):
        rid=self.discussion("quote",self.reviewer)
        card=self.box().room(rid)["card"]
        self.assertIn("rid="+card["ref"],card["href"])
        href=self.box(self.reviewer).room(rid)["card"]["href"]
        self.assertEqual(href, "/project-workbench.html?view=dashboard&quoteDetail="+card["ref"])
        self.db.execute("INSERT INTO quote_ledger_states VALUES(?,?,?,?)", (card["ref"],"archived",1,"today"))
        archived = self.box().room(rid)["card"]
        self.assertEqual(archived["status"], "已归档")
        self.assertEqual(archived["href"], href)
        self.db.execute("DELETE FROM office_quote_reviewers WHERE account_id=?", (self.reviewer.id,))
        actor=work.roster(self.db)[self.reviewer.id]
        self.restrict(self.box(actor).room,rid)
        self.restrict(self.write,msg.BULLETIN,actor)

    def test_members_revision_leave_and_demotions(self):
        rid=self.group()
        original=self.box().room(rid)
        change=dict(room=rid,members=[self.seller.id,self.reviewer.id],title="订单一组",revision=original["revision"])
        self.restrict(self.box(self.engineer).change,change)
        self.restrict(self.box().change,dict(change,members=[self.seller.id,self.outside.id]))
        self.box().change(change)
        self.restrict(self.box().change,change)
        self.restrict(self.box(self.engineer).room,rid)
        self.restrict(self.write,rid,self.engineer)
        self.box().change(dict(room=rid,leave=True,revision=2))
        self.assertTrue(self.box(self.reviewer).room(rid)["manage"])
        self.restrict(self.box().room,rid)

    def test_team_change_revokes_index_and_history(self):
        rid=self.group()
        self.db.execute("UPDATE office_accounts SET team='elsewhere' WHERE id=?",(self.engineer.id,))
        self.restrict(self.box,self.engineer)
        actor=work.roster(self.db)[self.engineer.id]
        self.restrict(self.box(actor).room,rid)
        self.assertNotIn(self.engineer.id,self.box().room(rid)["members"])

    def test_idempotent_send_and_invalid_inputs(self):
        r=self.group()
        post=dict(room=r,text="待确认",nonce=str(uuid.uuid4()))
        box=self.box()
        self.assertEqual(box.send(post),box.send(post))
        self.restrict(box.send,dict(post,text="另一次发送"))
        self.restrict(self.write,r,text=" ")
        self.restrict(self.write,r,text="x"*4001)
        self.restrict(self.write,r,mentions=[self.admin.id])
        self.restrict(self.write,r,mentions=[self.engineer.id,self.engineer.id])
        other=self.write(msg.BULLETIN,self.admin)
        self.restrict(self.write,r,parent=other)
        self.restrict(box.setting,dict(room=r,read=other))
        self.assertEqual(len(box.history(dict(room=r))["items"]),1)

    def test_unread_mentions_replies_and_per_person_settings(self):
        r=self.group()
        reader=self.box(self.engineer)
        reader.setting(dict(room=r,muted=True,pinned=True))
        x=self.write(r)
        self.write(r,mentions=[self.engineer.id])
        mine=self.write(r,self.engineer)
        y=self.write(r,parent=mine)
        def summary(box):
            return next(v for v in box.rooms() if v["id"]==r)
        first=summary(reader)
        self.assertEqual((first["unread"],first["important"],first["pinned"],first["muted"]),(3,2,True,True))
        self.assertFalse(summary(self.box())["pinned"])
        self.assertEqual(reader.history(dict(room=r))["items"][-1]["reply"]["seq"],mine)
        reader.setting(dict(room=r,read=y))
        reader.setting(dict(room=r,read=x))
        self.assertEqual(summary(reader)["unread"],0)
        self.assertEqual(summary(self.box(self.reviewer))["unread"],4)

    def test_search_paging_and_position(self):
        rid=self.group()
        ids=[self.write(rid,text="MAT-X-"+str(i)) for i in range(112)]
        first=self.box().history(dict(room=rid))
        self.assertEqual([v["seq"] for v in first["items"]],ids[-msg.PAGE:])
        older=self.box().history(dict(room=rid,before=first["items"][0]["seq"]))
        self.assertEqual(older["items"][-1]["seq"],ids[-msg.PAGE-1])
        matches=self.box().search(dict(query="mat-x"))
        self.assertTrue(matches["more"])
        self.assertLess(self.box().search(dict(query="mat-x",before=matches["items"][-1]["seq"]))["items"][0]["seq"],
                        matches["items"][-1]["seq"])
        old=self.box().history(dict(room=rid,around=ids[5]))
        self.assertTrue(old["newer"])
        self.assertEqual(old["items"][5]["seq"],ids[5])
        self.assertEqual(self.box().history(dict(room=rid,after=ids[109]))["items"][0]["seq"],ids[110])

    def test_file_security_and_thumbnails(self):
        rid=self.group()
        for invalid in ([textfile(name="../a.txt")],[textfile(name="a.jpg")],[textfile(name="a.exe")],
                        [textfile(name="a.svg")],[textfile("")],[textfile()]*5,[dict(name="a.txt",data="bad")]):
            self.restrict(self.write,rid,files=invalid)
        buffer=io.BytesIO()
        Image.new("RGB",(1024,300),"blue").save(buffer,"PNG")
        photo=dict(name="工序.png",data=base64.b64encode(buffer.getvalue()).decode())
        self.write(rid,text="",files=[textfile(),photo])
        items=self.box(self.engineer).search(dict(query="变更",files=True))["items"]
        file, pic=items[0]["files"]
        self.assertFalse(file["picture"])
        self.assertTrue(pic["picture"])
        self.assertEqual(self.box(self.engineer).download(file["id"],False)[1],b"B2")
        self.assertLessEqual(Image.open(io.BytesIO(self.box().download(pic["id"],True)[1])).width,720)
        self.restrict(self.box(self.outside).download,file["id"],False)
        self.restrict(self.box(self.admin).download,pic["id"],True)
        self.box(self.engineer).change(dict(room=rid,revision=1,leave=True))
        self.restrict(self.box(self.engineer).download,pic["id"],True)

    def dispatched(self):
        with self.db:
            prepare_production(self.db,{p.username:p for p in work.roster(self.db).values()})
        self.act(self.reviewer,"delegate",factory=self.engineer.id,inspector=self.reviewer.id,
                 dispatcher=self.seller.id,start=work.today(),end=work.today(),materialReadyOn=work.today())

    def discussion(self,kind,who):
        card=next(c for c in self.box().cards() if c["kind"]==kind)
        topic={k:card[k] for k in ("kind","ref","task")}
        return self.box().start(dict(kind="project",members=[who.id],topic=topic))["room"]

    def test_quote_and_order_require_source_access(self):
        self.assertEqual([c["kind"] for c in self.box().cards()],["order","quote"])
        self.assertFalse(list(self.box(self.engineer).cards()))
        for kind in ("order","quote"):
            self.restrict(self.discussion,kind,self.engineer)
            r=self.discussion(kind,self.reviewer)
            self.assertEqual(self.discussion(kind,self.reviewer),r)
            self.restrict(self.box(self.admin).room,r)
            self.restrict(self.box().change,dict(room=r,revision=1,members=[self.engineer.id,self.seller.id]))
            self.assertNotIn("amount",json.dumps(self.box().room(r)))
        self.db.execute("INSERT INTO quote_ledger_states VALUES(?,?,?,?)",
                        (self.box().room(r)["card"]["ref"],"trash",1,"today"))
        self.restrict(self.box().room,r)

    def test_official_order_room_is_opt_in_unique_and_follows_assignment(self):
        self.approve()
        args = dict(ref=self.number)
        lead = self.box(self.tech_lead)
        self.assertTrue(any(c.get("autoOrder") for c in lead.cards()))
        self.assertFalse(any((r["card"] or {}).get("orderRoom") for r in lead.rooms()))
        self.restrict(self.box(self.engineer).orderRoom, args)
        self.restrict(self.box(self.reviewer).orderRoom, args)
        self.restrict(lead.orderRoom, dict(args, members=[self.outside.id]))
        self.assertEqual(self.db.execute("SELECT count(*) FROM message_rooms WHERE source='order'").fetchone()[0], 0)
        with self.db:
            private = self.discussion("order", self.reviewer)
            rid = lead.orderRoom(args)["room"]
            self.assertNotEqual(private, rid)
            self.assertEqual(self.box().orderRoom(args)["room"], rid)
            self.restrict(lead.room, private)
            self.assertEqual(set(lead.room(rid)["members"]), {self.seller.id,self.tech_lead.id})
            self.restrict(lead.change,dict(room=rid,revision=1,leave=True))
            self.restrict(self.box().change,dict(room=rid,revision=1,members=[self.admin.id]))
        task = self.case().data["tasks"][0]["id"]
        self.act(self.tech_lead,"acceptTechnical",ref=task)
        self.act(self.tech_lead,"return",ref=task,line=0,note="请补技术文件")
        self.assertFalse(self.box(self.tech_lead).room(rid)["card"]["lines"][0]["ask"])
        self.act(self.seller,"supplement",ref=task,note="已补充")
        self.act(self.tech_lead,"assignTechnical",ref=task,person=self.engineer.id)
        room = self.box(self.engineer).room(rid)
        self.assertTrue(room["card"]["lines"][0]["ask"])
        self.assertFalse(self.box(self.tech_lead).room(rid)["card"]["lines"][0]["ask"])
        self.assertEqual(set(room["members"]), {self.seller.id,self.tech_lead.id,self.engineer.id})
        self.assertFalse({"amount","contact","cost","address","phone"}.intersection(room["card"]))
        self.restrict(self.box(self.outside).room, rid)
        self.restrict(self.box(self.admin).room, rid)

    def test_question_card_tracks_business_status_separately_from_unread(self):
        self.approve()
        task = self.case().data["tasks"][0]["id"]
        data = self.payload(self.tech_lead, "question", ref=task, line=0, kind="config",
                            note="请确认外门锁", current="MS821", expected="MS830")
        self.send(self.tech_lead, data)
        self.send(self.tech_lead, data)
        room, = [r for r in self.box().rooms() if (r["card"] or {}).get("orderRoom")]
        rid = room["id"]
        q, = room["card"]["questions"]
        self.assertTrue(q["canAnswer"])
        self.assertEqual((room["important"], room["unread"]), (1,1))
        post, = self.box().history(dict(room=rid))["items"]
        self.assertEqual(post["seq"], q["seq"])
        self.assertEqual(post["context"], dict(task=task,line=0,question=q["id"],event="question"))
        self.assertIn("MS821 → MS830", post["text"])
        with self.db:
            self.box().setting(dict(room=rid,read=post["seq"]))
            self.restrict(self.write,rid,context=post["context"])
            self.write(rid,text="先核对客户原图",parent=post["seq"])
        self.assertTrue(self.box().room(rid)["card"]["questions"][0]["canAnswer"])
        self.act(self.seller,"answerQuestion",ref=task,question=q["id"],note="以图纸为准")
        lead = self.box(self.tech_lead)
        self.assertTrue(lead.room(rid)["card"]["questions"][0]["canReview"])
        self.act(self.tech_lead,"resolveQuestion",ref=task,question=q["id"],note="确认")
        final = self.box()
        self.assertEqual(final.room(rid)["card"]["questions"][0]["status"], "resolved")
        self.assertEqual([m["context"].get("event") for m in final.history(dict(room=rid))["items"]],
                         ["question", None, "answerQuestion", "resolveQuestion"])
        self.assertEqual(self.case().data["tasks"][0]["state"], "awaitingSupervisor")

    def test_order_message_to_question_reuses_photos_and_rejects_cross_room_or_duplicate(self):
        self.approve()
        self.dispatch_technical()
        task = self.case().data["tasks"][0]["id"]
        self.act(self.engineer, "take", ref=task)
        original = self.case().source
        buf = io.BytesIO()
        Image.new("RGB",(30,20),"red").save(buf,"PNG")
        photo = dict(name="门锁.png", data=base64.b64encode(buf.getvalue()).decode())
        with self.db:
            rid = self.box().orderRoom(dict(ref=self.number))["room"]
            private = self.box().start(dict(kind="direct",members=[self.engineer.id]))["room"]
            outside = self.write(private,files=[photo])
            source = self.write(rid,text="请核对门锁",context=dict(task=task,line=0),files=[photo,textfile()])
        values = dict(ref=task,line=0,kind="config",current="MS821",expected="MS830",
                      note="图纸与选型不符",sourcePost=source)
        for changes in (dict(sourcePost=outside),dict(sourcePost=0),dict(sourcePost=True),dict(line=1),
                        dict(files=[textfile()]),dict(files=[dict(photo,data="AA==")]),dict(files=[photo]*5)):
            self.restrict(self.act,self.engineer,"question",**{**values,**changes})
        self.restrict(self.act,self.tech_lead,"question",**values)
        self.restrict(self.act,self.seller,"question",**values)
        self.assertFalse(self.case().data["tasks"][0].get("questions"))
        self.assertEqual(len(self.box().history(dict(room=rid))["items"]),1)
        request = self.payload(self.engineer,"question",files=[dict(photo,name="标注.png")],**values)
        self.send(self.engineer,request)
        self.send(self.engineer,request)
        self.restrict(self.act,self.engineer,"question",**values)
        box = self.box()
        previous, post = box.history(dict(room=rid))["items"]
        self.restrict(self.act,self.engineer,"question",**dict(values,sourcePost=post["seq"]))
        q, = box.room(rid)["card"]["questions"]
        self.assertEqual((q["sourcePost"],q["seq"],post["reply"]["seq"]),(source,post["seq"],source))
        self.assertEqual(post["files"],q["files"])
        self.assertEqual(post["files"][0],previous["files"][0])
        self.assertEqual([f["name"] for f in q["files"]],["门锁.png","标注.png"])
        self.assertNotIn(photo["data"],str(self.case().data))
        for f in q["files"]:
            self.assertEqual(box.download(f["id"],False)[1],buf.getvalue())
            self.restrict(self.box(self.reviewer).download,f["id"],True)
        self.assertTrue(q["canAnswer"])
        self.assertEqual(self.case().source,original)
        self.act(self.seller,"answerQuestion",ref=task,question=q["id"],note="核对后以图纸为准")
        self.act(self.engineer,"resolveQuestion",ref=task,question=q["id"])
        self.assertEqual(self.box().room(rid)["card"]["questions"][0]["status"],"resolved")
        self.assertEqual(self.case().data["tasks"][0]["state"],"active")

    def test_shares_use_only_live_topic_and_product_access(self):
        task, _ = orders.OrderWorkTest.drawing_handoff(self)
        with self.db:
            rid = self.box().orderRoom(dict(ref=self.number))["room"]
            quote = self.discussion("quote",self.reviewer)
            self.write(quote,share="quote",text="")
            self.restrict(self.write,quote,share="order")
            self.restrict(self.write,self.group(),share="order")
            context = dict(task=task,line=0)
            self.write(rid,share="order",text="")
            self.write(rid,share="product",text="",context=context)
            self.write(rid,share="drawing",text="",context=context)
            self.restrict(self.write,rid,share="quote")
            self.restrict(self.write,rid,share="product")
            self.restrict(self.write,rid,share="drawing",context=dict(task=task,line=1))
            self.restrict(self.write,rid,share="product",context=dict(task=task,line=9))
            self.restrict(self.write,rid,share={"kind":"order","href":"untrusted"})
        self.assertEqual(self.box(self.reviewer).history(dict(room=quote))["items"][0]["share"],"quote")
        visible = self.box(self.tech_lead)
        self.assertEqual([p["share"] for p in visible.history(dict(room=rid))["items"]],
                         ["order","product","drawing"])
        matched, = visible.search(dict(room=rid,query="原图"))["items"]
        self.assertEqual((matched["share"],matched["context"]),("drawing",context))
        self.assertNotIn("href",matched)
        self.assertNotIn("fileId",matched)
        self.restrict(self.box(self.outside).history,dict(room=rid))
        with self.db:
            self.db.execute("DELETE FROM office_quote_reviewers WHERE account_id=?",(self.reviewer.id,))
        actor = work.roster(self.db)[self.reviewer.id]
        self.restrict(self.box(actor).history,dict(room=quote))

    def test_split_handoff_scopes_posts_previews_files_and_search_after_transfer(self):
        self.approve()
        self.dispatch_technical()
        with self.db:
            case = self.case()
            first, = case.data["tasks"]
            second = dict(first, id="TH-OTHER",lines=[1],person="",state="awaitingAssignment")
            first["lines"] = [0]
            case.data["tasks"].append(second)
            work.save_case(case)
            rid = self.box().orderRoom(dict(ref=self.number))["room"]
            one, two = dict(task=first["id"],line=0), dict(task=second["id"],line=1)
            visible = self.write(rid,text="第一项",context=one)
            hidden = self.write(rid,text="第二项",context=two,mentions=[self.engineer.id],files=[textfile()])
            self.write(rid,parent=hidden,text="回复第二项")
            self.restrict(self.write,rid,parent=hidden,context=one)
            sales = self.box()
            filtered = sales.history(dict(room=rid,context=two))["items"]
            self.assertEqual(len(filtered),2)
            fid = filtered[0]["files"][0]["id"]
            eng = self.box(self.engineer)
            summary, = [r for r in eng.rooms() if r["id"] == rid]
            self.assertEqual((summary["last"],summary["unread"],summary["important"]),(visible,1,0))
            self.assertEqual([l["line"] for l in summary["card"]["lines"]], [0])
            self.assertEqual(len(eng.history(dict(room=rid))["items"]),1)
            self.assertFalse(eng.search(dict(query="第二项"))["items"])
            self.restrict(eng.history,dict(room=rid,context=two))
            self.restrict(eng.history,dict(room=rid,around=hidden))
            self.restrict(eng.send,dict(room=rid,text="回复",parent=hidden))
            self.restrict(eng.download,fid,False)
            first.update(person="",state="awaitingAssignment")
            work.save_case(case)
            self.restrict(self.box(self.engineer).room,rid)
            self.assertEqual(len(self.box(self.tech_lead).history(dict(room=rid))["items"]),3)

    def test_operator_uses_own_queue_without_sales_access(self):
        self.dispatched()
        rid = self.discussion("exception",self.engineer)
        self.assertIn("view=dashboard",self.box(self.engineer).room(rid)["card"]["href"])
        self.db.execute("UPDATE office_accounts SET role='sales' WHERE id=?", (self.engineer.id,))
        other = work.roster(self.db)[self.engineer.id]
        self.assertFalse(self.case(other).sales)
        href = self.box(other).room(rid)["card"]["href"]
        self.assertIn("view=order-delivery",href)
        self.assertIn("workItem="+NUMBER,href)
        self.assertNotIn("project=",href)
        self.assertFalse(any(c["kind"]=="quote" for c in self.box(other).cards()))

    def test_handoff_and_production_new_assignment_revokes_files(self):
        self.dispatched()
        before=self.case().version
        for kind in ("order","handoff","exception"):
            rid=self.discussion(kind,self.engineer)
            info=self.box(self.engineer).room(rid)
            self.assertEqual(info["card"]["kind"],kind)
            self.assertIn("workItem",info["card"]["href"])
            self.assertTrue({"amount","contact","cost","comments","customer"}.isdisjoint(info["card"]))
            self.write(rid,files=[textfile()])
        self.assertEqual(before,self.case().version)
        file=self.box().history(dict(room=rid))["items"][0]["files"][0]
        self.db.commit()
        self.act(self.reviewer,"delegate",factory=self.reviewer.id,inspector=self.reviewer.id,
                 dispatcher=self.seller.id,start=work.today(),end=work.today(),materialReadyOn=work.today(),note="改派")
        self.restrict(self.box(self.engineer).room,rid)
        self.restrict(self.box(self.engineer).download,file["id"],False)
        self.assertFalse(self.box(self.engineer).search(dict(room="",query="变更",files=True))["items"]==[])
        self.assertNotIn(rid,[m["room"] for m in self.box(self.engineer).search(dict(query="变更"))["items"]])

    def http(self):
        password=secrets.token_urlsafe()
        self.database=Path(self.db.execute("PRAGMA database_list").fetchone()[2])
        with self.db:
            for p in (self.seller,self.engineer):
                wb.accounts.change_password(self.db,p,password,temporary=False,actor=p.id)
        _, origin=self.start_server()
        self.origin=origin
        users=[]
        for p in (self.seller,self.engineer):
            client=Client(origin)
            self.assertEqual(client.request("/login",form={"username":p.username,"password":password})[0],303)
            users.append(client)
        return users

    def request(self,client,who,op,**data):
        code, _, body=client.request(msg.PATH,data=dict(actor=who.id,op=op,data=data),route="messages")
        self.assertEqual(code,200,body)
        return json.loads(body)

    def test_http_authentication_and_switch_guard(self):
        sale,tech=self.http()
        d=dict(actor=self.seller.id,op="sync")
        self.assertEqual(Client(self.origin).request(msg.PATH,data=d,route="messages")[0],401)
        self.assertEqual(sale.request(msg.PATH,data=d,route="other")[0],403)
        self.assertEqual(sale.request(msg.PATH,data=d,route="messages",origin="http://example.invalid")[0],403)
        self.assertEqual(tech.request(msg.PATH,data=d,route="messages")[0],409)
        self.assertEqual(sale.request(msg.PATH,data={**d,"role":"admin"},route="messages")[0],422)
        r=self.request(sale,self.seller,"start",kind="direct",members=[self.engineer.id])["room"]
        self.request(sale,self.seller,"send",room=r,files=[textfile()],nonce=str(uuid.uuid4()))
        key=self.request(tech,self.engineer,"history",room=r)["items"][0]["files"][0]["id"]
        req=Request(self.origin+msg.PATH+"?file="+key,headers={"X-NODO-Request":"messages","X-NODO-Actor":self.engineer.id})
        with tech.opener.open(req) as response:
            self.assertEqual(response.read(),b"B2")
            self.assertIn("attachment",response.headers.get("Content-Disposition"))
            self.assertEqual(response.headers.get("Cache-Control"),"no-store")
        self.assertEqual(tech.request(msg.PATH+"?file="+key)[0],403)

    def test_http_long_poll_delivers_and_no_echo_duplicates(self):
        sale,tech=self.http()
        rid=self.request(sale,self.seller,"start",kind="direct",members=[self.engineer.id])["room"]
        initial=self.request(tech,self.engineer,"sync")
        reply=[]
        t=threading.Thread(target=lambda: reply.append(self.request(tech,self.engineer,"sync",since=initial["since"])))
        t.start()
        payload=dict(room=rid,text="已经复核",nonce=str(uuid.uuid4()))
        posted=self.request(sale,self.seller,"send",**payload)
        t.join(timeout=3)
        self.assertTrue(reply)
        self.assertNotEqual(initial["since"],reply[0]["since"])
        active=next(r for r in reply[0]["rooms"] if r["id"]==rid)
        self.assertEqual(active["unread"],1)
        self.assertEqual(posted,self.request(sale,self.seller,"send",**payload))
        self.assertEqual(len(self.request(tech,self.engineer,"history",room=rid)["items"]),1)


if __name__=="__main__":
    unittest.main()
