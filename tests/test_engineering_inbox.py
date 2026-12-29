"""Order-room approvals use the actual sales, engineering and message services in one isolated DB."""
import base64
import io
import unittest

from PIL import Image

import test_order_engineering as fixture
from order_work_fixture import wb, work
import engineering_orders as orders
import engineering_inbox
from messages import Inbox
from workspace_common import Problem


class ChangeInbox(unittest.TestCase):
    def setUp(self):
        app = self.app = fixture.OrderEngineeringTests()
        self.addCleanup(app.doCleanups)
        app.setUp()
        app.draft["sheetStock"]["body"]["thickness"] = 1.75
        app.save()
        self.flow = app.flow
        self.db = app.db
        self.pid = app.pid
        self.task = app.task["id"]
        self.version = app.row()["draft_version"]

    def thread(self,actor):
        inbox = Inbox(self.db,wb.COMPANY,actor)
        return next(r for r in inbox.rooms() if (r.get("card") or {}).get("orderRoom"))

    def submit(self,**values):
        self.app.act("change",version=self.version,reason="核对板厚",**values)
        change = orders.change(self.db,self.pid)
        return dict(ref=self.task,projectId=self.pid,draftVersion=self.version,changeId=change["id"],
                    stage="sales",decision="approve")

    def test_card_and_approval_follow_live_assignment_and_one_round(self):
        f = self.flow
        f.act(f.engineer,"question",ref=self.task,line=0,note="确认板厚")
        q, = f.case().data["tasks"][0]["questions"]
        with self.assertRaises(Problem):
            self.submit(sourcePost=9999)
        with self.assertRaises(Problem):
            self.submit(attachment=dict(name="file.txt",data="YWJj"))
        self.assertFalse(orders.change(self.db,self.pid))
        buffer = io.BytesIO()
        Image.new("RGB",(20,14),"blue").save(buffer,"PNG")
        screenshot = dict(name="原图.png",data=base64.b64encode(buffer.getvalue()).decode())
        request = self.submit(question=q["id"],attachment=screenshot)
        seller = self.thread(f.seller)
        item, = seller["card"]["changes"]
        self.assertEqual((item["id"],item["sourcePost"]),(request["changeId"],q["seq"]))
        self.assertTrue(item["canDecide"] and not item["canModel"])
        self.assertIn("1.75 mm",item["summary"])
        box = Inbox(self.db,wb.COMPANY,f.seller)
        self.assertEqual(box.download(item["files"][0]["id"],False)[1],buffer.getvalue())
        self.assertNotIn(screenshot["data"],str(f.case().data))
        self.assertEqual(box.history(dict(room=seller["id"]))["items"][-1]["context"]["change"],item["id"])
        f.deny(f.reviewer,"decideEngineering",**request)
        f.deny(f.seller,"decideEngineering",**dict(request,stage="supervisor"))
        with self.assertRaises(Problem):
            self.app.act("withdraw",changeId="stale")
        self.app.act("withdraw",changeId=request["changeId"])
        second = self.submit()
        f.deny(f.seller,"decideEngineering",**{k:v for k,v in second.items() if k!="changeId"})
        f.deny(f.seller,"decideEngineering",**request)
        f.deny(f.seller,"decideEngineering",**dict(second,decision="return"))
        f.act(f.seller,"decideEngineering",**dict(second,decision="return",note="请补图"))
        cards = self.thread(f.engineer)["card"]["changes"]
        self.assertTrue(cards[0]["withdrawn"] and not cards[0]["canDecide"])
        self.assertEqual(cards[1]["note"],"请补图")
        self.assertEqual(f.case().data["tasks"][0]["state"],"active")

    def test_commercial_change_requires_independent_second_approval(self):
        f = self.flow
        source = f.case().source
        with self.assertRaises(Problem):
            self.submit(impacts=["invalid"])
        first = self.submit(impacts=["price","agreement"])
        f.deny(f.reviewer,"decideEngineering",**first)
        f.act(f.seller,"decideEngineering",**first,impacts=["due"])
        change = orders.change(self.db,self.pid)
        self.assertEqual((change["state"],change["stage"]),("pending","supervisor"))
        self.assertEqual(change["impacts"],["price","agreement","due"])
        self.assertFalse(self.thread(f.seller)["card"]["changes"][0]["canDecide"])
        self.assertTrue(self.thread(f.reviewer)["card"]["changes"][0]["canDecide"])
        self.assertIn("decideEngineering",work.sales_actions(f.case(f.reviewer)))
        self.assertNotIn("decideEngineering",work.sales_actions(f.case(f.seller)))
        second = dict(first,stage="supervisor")
        f.deny(f.reviewer,"decideEngineering",**dict(second,changeId=None))
        f.deny(f.seller,"decideEngineering",**second)
        f.deny(f.outside,"decideEngineering",**second)
        f.deny(f.reviewer,"decideEngineering",**first)
        f.deny(f.reviewer,"decideEngineering",**dict(second,draftVersion=self.version+1))
        f.act(f.reviewer,"decideEngineering",**second)
        f.deny(f.reviewer,"decideEngineering",**second)
        self.assertEqual(orders.change(self.db,self.pid)["state"],"approved")
        self.assertEqual(f.case().source,source)
        self.assertEqual(self.thread(f.seller)["card"]["changes"][0]["state"],"approved")
        room = dict(room=self.thread(f.seller)["id"])
        self.assertEqual(Inbox(self.db,wb.COMPANY,f.seller).applying(room)["ids"],[first["changeId"]])
        with self.assertRaises(Problem):
            Inbox(self.db,wb.COMPANY,f.outside).applying(room)
        with self.db:
            self.db.execute("UPDATE order_engineering SET pending=0,error='建模失败' WHERE project=?",(self.pid,))
        self.assertEqual(Inbox(self.db,wb.COMPANY,f.seller).applying(room)["ids"],[])
        self.assertTrue(self.thread(f.engineer)["card"]["changes"][0]["failed"])
        with self.assertRaises(StopIteration):
            self.thread(f.reviewer)

    def test_bound_employee_review_requires_current_reporting_line(self):
        f = self.flow
        first = self.submit(impacts=["price"])
        f.act(f.seller,"decideEngineering",**first)
        case = f.case(f.reviewer)
        task, = case.data["tasks"]
        request = orders.change(self.db,self.pid)
        with self.db:
            self.db.execute("INSERT INTO office_staff_bindings VALUES(?,?)",(f.seller.id,"fixture-employee"))
        self.assertFalse(engineering_inbox.can_decide(case,task,request))
        self.db.staff_policy = case.policy
        case.policy.credit_reports = {f.outside.id:f.outside.name}
        self.assertFalse(engineering_inbox.can_decide(case,task,request))
        case.policy.credit_reports = {f.seller.id:f.seller.name}
        self.assertTrue(engineering_inbox.can_decide(case,task,request))
