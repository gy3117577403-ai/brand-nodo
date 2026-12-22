"""Exercise archive-only writes through the admin HTTP route. All names and files are synthetic."""
import hashlib
import threading
import time
import unittest

import test_business_permissions as fixtures
import quote_history_import as history
import quote_history_sync as sync
from workspace_common import Problem

COMPANY = fixtures.wb.COMPANY
START = "2026-01-01 12:00:00"
END = "2026-01-02 14:30:00"


def seed(case, reader):
    def quote(n):
        return dict(source="ext"+str(n), code="BJ260101"+str(n).zfill(3), customer="演示单位",
                    subject="测试配电柜 "+str(n), submitted=START, author="成员甲", updated=START,
                    stage="进行中", current="成本核算", assignee="成员乙", lines=[], track=[])
    rows = [quote(i) for i in range(1,21)]
    with case.db:
        history.ingest(case.db, COMPANY, rows)
        for row in rows:
            history.supplement(case.db, COMPANY, source=row["source"], code=row["code"], as_of=START,
                               flow=[dict(node="成本核算", names=["成员乙"], start=START, action="", text="当前负责人"),
                                     submission()], logs=[creation()], comments=[],changes={},
                               files=[dict(name="图纸.pdf",field="source1",content=b"original")])
    targets = sync.scope(case.db, COMPANY)
    case.server.history_sync = sync.HistorySync(case.database, COMPANY, targets, reader)
    return targets


def submission():
    return dict(node="报价备案",names=["成员甲"],at=START,action="提交",copies=[],text="报价备案",start=START,duration="1秒")


def creation():
    return dict(action="创建",names=["成员甲"],at=START,changes=[],text="创建")


def incoming(item, folder):
    def file(i, content):
        name = str(i)+".bin"
        (folder/name).write_bytes(content)
        return dict(field="source1",name="图纸.pdf",slot=name,size=len(content),sha256=hashlib.sha256(content).hexdigest())
    return dict(item, asOf=END, status=dict(stage="进行中",current="报价批准",assignee="成员丙",updated=END),
                filesChecked=True,files=[file(0,b"original"),file(1,b"revision")],
                flow=[dict(node="报价批准", names=["成员丙"], action="", start=END,text="当前负责人"),
                      dict(node="成本核算", names=["系统机器人"], action="抄送",start=END,at=END,copies=["成员甲"],
                           copyTime=END, text="抄送", duration="1秒"), submission()],
                logs=[dict(action="修改",names=["成员乙"],at=END,count="有1处更改",text="核算意见",
                           changes=[dict(key="核算意见",old="",value="核算完成")]),creation()],
                commentsChecked=True,comments=[dict(actor="成员丙",at=END,text="请核对 <说明>")])


def outcome(i, item, folder):
    return dict(index=i, code=item["code"],kind="row",row=incoming(item, folder))


def discovery_item(n):
    return dict(source=f"{n:024x}", code=f"BJ260102{n:03d}")


def first_read(index, item, folder, submitted=START):
    row = incoming(dict(item, submitted=submitted, customer="新客户", subject="报价测试"), folder)
    fields = dict.fromkeys(history.EXPECTED, "")
    fields.update({"客户全称":row["customer"], "项目名称":row["subject"], "提交时间":submitted,
                   "报价编号":item["code"], "更新时间":END, "流程状态":"进行中", "提交人":"成员甲",
                   "成本（元）":"1,234.50", "报价批准人员指定":"甲", "辅助/报价批准人员指定":"乙"})
    row.update(title="新客户报价测试", fields=fields, lines=[[""]*7+["1","台","12.25","12.25",""]], track=[])
    return dict(index=index, code=item["code"], kind="row", row=row)


class HistorySyncTests(unittest.TestCase):
    def test_new_quote_retry_and_restart(self):
        runs = []
        def reader(items,folder):
            runs.append(len(items))
            new = [discovery_item(i) for i in (1,2) if not any(x["source"]==discovery_item(i)["source"] for x in items)]
            yield dict(kind="scanning")
            yield dict(kind="discovered", items=new)
            for j,item in enumerate(new):
                event = first_read(len(items)+j, item, folder, START if item==discovery_item(1) else END)
                if len(runs)==1 and item==discovery_item(1):
                    event["row"]["files"][1]["sha256"]="invalid"
                yield event
            for i,item in enumerate(items):
                event=outcome(i,item,folder)
                if len(runs)>=3 and item["source"]==discovery_item(2)["source"]:
                    event["row"]["comments"].insert(0,dict(text="新单后续评论",actor="成员甲",at=END))
                yield event
        targets=seed(self.case,reader)
        def click():
            self.manager(dict(action="syncHistory"))
            return self.wait()
        first=click()
        self.assertEqual((first["status"],first["total"],first["imported"],first["counts"]["changed"]),
                         ("partial",22,1,20))
        self.assertEqual(self.db.execute("SELECT count(*) FROM quote_history_import").fetchone()[0],21)
        self.assertEqual(self.db.execute("SELECT count(*) FROM quote_history_files").fetchone()[0],42)
        self.case.server.history_sync=sync.HistorySync(self.case.database,COMPANY,targets,reader)
        second=click()
        self.assertEqual((second["imported"],second["counts"]["changed"],second["status"]),(1,0,"done"))
        third=click()
        self.assertEqual((third["imported"],third["counts"]["comments"],third["counts"]["changed"]),(0,1,1))
        final=click()
        self.assertEqual(runs,[20,21,22,22])
        self.assertEqual((sum(final["counts"].values()),final["imported"]),(0,0))
        data=self.manager(suffix="?historyRows=1")["records"]
        self.assertEqual(len(data),22)
        row=next(r for r in data if r["code"]==discovery_item(2)["code"])
        self.assertEqual((row["approvalOwner"],row["confirmer"],row["cost"],row["lines"][0][9]),("甲","乙",1234.5,12.25))
        self.assertEqual(len(row["historyData"]["comments"]),2)
        self.assertEqual(len(row["historyData"]["attachments"]),2)
        for name in ("quotes","quote_cc","quote_runs","quote_graph_cases","quote_graph_signers","quote_ledger_events","quote_comments"):
            self.assertEqual(self.db.execute("SELECT count(*) FROM "+name).fetchone()[0],0)

    def test_conflict_early_submission_and_incomplete_scan(self):
        def reader(items,folder):
            added=[discovery_item(i) for i in (1,2,3,4)]
            added[0]["code"]=items[0]["code"]
            yield dict(kind="discovered",items=added)
            for i,new in enumerate(added):
                event=first_read(len(items)+i,new,folder)
                if i==1:
                    event["row"]["submitted"]=event["row"]["fields"]["提交时间"]="2025-12-01 10:00:00"
                if i==2:
                    event["row"]["source"]="a"*24
                if i==3:
                    del event["row"]["fields"]["成本（元）"]
                yield event
            for i,item in enumerate(items):
                yield outcome(i,item,folder)
        seed(self.case,reader)
        self.manager(dict(action="syncHistory"))
        result=self.wait()
        self.assertEqual((result["imported"],len(result["failed"])),(0,4))
        self.assertEqual(len(sync.scope(self.db,COMPANY)),20)
        def failed_scan(items,folder):
            yield dict(kind="discovered",items=[],incomplete=True)
            for i,item in enumerate(items):
                yield outcome(i,item,folder)
        self.case.server.history_sync.reader=failed_scan
        self.manager(dict(action="syncHistory"))
        result=self.wait()
        self.assertEqual((result["status"],result["discoveryError"]),("partial",sync.MESSAGES["discovery"]))

    def setUp(self):
        self.case = fixtures.BusinessGroups()
        self.addCleanup(self.case.doCleanups)
        self.case.setUp()
        self.case.setup_groups()
        self.manager = self.case.manager
        self.db = self.case.db

    def wait(self):
        until = time.monotonic()+12
        while time.monotonic()<until:
            status = self.manager(suffix="?historySync=1")
            if status["status"] not in ("running","login"):
                return status
            time.sleep(.05)
        self.fail("sync job timed out")

    def test_incremental_versions_and_concurrent_clicks(self):
        begun, resume = threading.Event(), threading.Event()
        attempts = []
        def reader(items, folder):
            attempts.append(1)
            begun.set()
            resume.wait(3)
            for i, item in enumerate(items):
                event = outcome(i,item,folder)
                if i == 0:
                    event["row"]["comments"] *= 2
                yield event
        targets = seed(self.case,reader)
        base = self.db.execute("SELECT history_id,snapshot FROM quote_history_materials").fetchall()
        job = dict(action="syncHistory")
        self.case.call(3,"/manage",job,status=403)
        self.case.call(3,"/manage?historySync=1",status=403)
        self.manager(dict(job,ids=[]),status=422)
        self.manager(dict(job,url="https://example.invalid"),status=422)
        self.manager(job)
        self.assertTrue(begun.wait(2))
        self.assertEqual(self.manager(job)["status"],"running")
        resume.set()
        result = self.wait()
        self.assertEqual(result["counts"],dict(changed=20,comments=21,logs=20,flow=20,attachments=20))
        self.assertEqual(len(attempts),1)
        self.manager(job)
        self.assertEqual(sum(self.wait()["counts"].values()),0)
        newest = self.manager(suffix="?historyRows=1")["records"][0]
        key = newest["id"]
        self.assertEqual(key, targets[0][0])
        previous = self.manager(suffix="?historyRows="+key+"&revision=0")["records"][0]
        self.assertEqual([previous["current"],newest["current"]],["成本核算","报价批准"])
        self.assertEqual(len(newest["historyData"]["versions"]),2)
        self.assertEqual(len(previous["historyData"]["comments"]),0)
        self.assertEqual(len(newest["historyData"]["comments"]),2)
        self.assertEqual(len(newest["historyData"]["flow"]),3)
        self.assertEqual(len(previous["historyData"]["attachments"]),1)
        for f,expect in zip(newest["historyData"]["attachments"],[b"revision",b"original"]):
            self.assertEqual(self.manager(suffix="?historyRows="+key+"&file="+f["id"],binary=True),expect)
        self.manager(suffix="?historyRows="+key+"&revision=2",status=404)
        self.assertEqual([tuple(r) for r in base],[tuple(r) for r in
                         self.db.execute("SELECT history_id,snapshot FROM quote_history_materials")])
        for table in ("quotes","quote_cc","quote_runs","quote_graph_cases","quote_graph_signers","quote_ledger_events","quote_comments","files"):
            self.assertEqual(self.db.execute("SELECT COUNT(*) FROM "+table).fetchone()[0],0,table)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM quote_history_files").fetchone()[0],40)

    def test_partial_failures_rollback_retry_and_session_loss(self):
        calls=[]
        def reader(items,folder):
            calls.append(1)
            for i, item in enumerate(items):
                event = outcome(i,item,folder)
                row = event["row"]
                if len(calls)==1:
                    if i==0:
                        row["files"].append(dict(row["files"][0],sha256="bad"))
                    elif i==1:
                        row["customer"]="不相关企业"
                    elif i==2:
                        row["commentsChecked"]=False
                    elif i==3:
                        row["logs"][0]["changes"]=[]
                yield event
        seed(self.case,reader)
        job = dict(action="syncHistory")
        self.manager(job)
        status=self.wait()
        self.assertEqual((status["status"],len(status["failed"]),status["counts"]["changed"]),("partial",4,16))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM quote_history_files").fetchone()[0],36)
        self.manager(job)
        self.assertEqual(self.wait()["counts"]["changed"],4)
        def expire(items,folder):
            with fixtures.wb.connect(self.case.database) as other:
                other.execute("UPDATE office_sessions SET expires=0")
            yield outcome(0,items[0],folder)
        service=self.case.server.history_sync
        service.reader=expire
        self.manager(job)
        for _ in range(100):
            if service.status()["status"]=="failed":break
            time.sleep(.03)
        self.assertEqual(service.status()["message"],sync.MESSAGES["expired"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM quote_history_revisions").fetchone()[0],20)
        with self.assertRaises(Problem):
            sync.HistorySync(self.case.database, COMPANY, (), reader)

    def test_missing_old_flow_or_log_is_not_a_new_event(self):
        for kind, event in [("flow", submission()), ("logs", creation())]:
            with self.assertRaises(Problem):
                sync.additions(kind,[dict(event,names=["名字变化"])],[event],END,START)
            with self.assertRaises(Problem):
                sync.additions(kind,[],[event],END,START)
            self.assertEqual(sync.additions(kind,[dict(event)],[event],END,START),[])

    def test_relative_timestamp_replay(self):
        old=dict(actor="成员甲",text="说明",at="2分钟前",observed="2026-01-02 14:32:05")
        new=dict(old,at=END)
        self.assertFalse(sync.additions("comments",[new],[old],END,START))
        self.assertEqual(len(sync.additions("comments",[dict(new,at=START),new],[old],END,START)),1)
