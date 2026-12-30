"""nodo · isolated order lifecycle and role boundaries."""
import base64
import json
import tempfile
import unittest
import uuid
from pathlib import Path

from order_work_fixture import NUMBER, seed, wb, work


class OrderWorkTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = self.path = Path(folder.name) / "order.sqlite3"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        with self.db:
            people, self.source = seed(self.db)
        self.seller, self.reviewer = people["001"], people["grid-supervisor"]
        self.engineer, self.outside, self.admin = people["002"], people["grid-external"], people["000"]
        self.tech_lead = people["grid-tech-lead"]
        self.db.preview_fulfillment = {"technicalDispatcher": {self.tech_lead.username},
                                       "technicalReviewer": {self.tech_lead.username}}
        self.number = NUMBER

    def case(self, actor=None):
        return work.load(self.db, wb.COMPANY, actor or self.seller, self.number)

    def payload(self, actor, action, **fields):
        return {"id": self.number, "actor": actor.id, "action": action, "version": self.case().version,
                "nonce": str(uuid.uuid4()), **fields}

    def send(self, actor, body):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return work.act(self.db, wb.COMPANY, actor, body)

    def act(self, actor, action, **fields):
        return self.send(actor, self.payload(actor, action, **fields))

    def deny(self, actor, action, **fields):
        with self.assertRaises(wb.Problem):
            self.act(actor, action, **fields)

    def confirm(self):
        self.act(self.seller, "edit", fields={"due":"2027-01-01"})
        self.act(self.seller, "submit")

    def approve(self):
        self.confirm()
        self.act(self.reviewer, "approve")

    def dispatch_technical(self, task=None):
        task = task or self.case().data["tasks"][0]["id"]
        self.act(self.tech_lead, "acceptTechnical", ref=task)
        self.act(self.tech_lead, "assignTechnical", ref=task, person=self.engineer.id)

    def upload(self, category, name, content):
        self.act(self.seller, "upload", category=category, filename=name, content=base64.b64encode(content).decode())
        return self.case().data["files"][-1]["id"]

    def test_quote_conversion_submits_once_in_same_transaction(self):
        self.db.principal = self.seller
        self.db.owner = self.seller.id
        flow = wb.quote_flow
        version = self.case().version_id
        line = json.loads(self.case().approved)["lines"][0]["lineId"]
        with self.db:
            self.db.execute("DELETE FROM quote_sales_orders WHERE id=?", (self.number,))
            flow.add_followup(self.db, wb.COMPANY, self.seller.id, version,
                              {"id": str(uuid.uuid4()), "lineId": None, "outcome": "won", "note": "客户确认"})
            data = {"confirmedOn": flow.current_time(), "due": work.today(), "quantities": {line: 1}}
            for _ in range(2):
                result = flow.convert_to_sales_order(self.db, wb.COMPANY, self.seller.id, version, data)
        self.number = result["id"]
        self.assertEqual((self.case().phase, self.case().data["round"]), ("review", 1))
        self.assertNotIn("submit", work.sales_actions(self.case()))
        self.act(self.reviewer, "approve")
        self.assertEqual(self.case().data["tasks"][0]["state"], "awaitingSupervisor")

    def test_converted_order_auto_review_then_technical_inbox(self):
        with self.db:
            self.db.execute("""UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.trackingVersion',2,
                             '$.due',?) WHERE company=? AND id=?""", (work.today(), wb.COMPANY, self.number))
            for _ in range(2):
                work.submit_converted(self.db, wb.COMPANY, self.number)
        case = self.case()
        self.assertEqual((case.phase, case.data["round"], case.data["submittedBy"]), ("review", 1, self.seller.id))
        self.assertNotIn("submit", work.sales_actions(case))
        self.assertTrue(any(t["approval"] for t in work.sales_todos(self.case(self.reviewer))))
        self.assertFalse(work.inbox(self.db, wb.COMPANY, self.tech_lead)["items"])
        self.deny(self.seller, "approve")
        self.act(self.reviewer, "reject", note="请核实交期")
        self.assertFalse(self.case().data.get("tasks"))
        self.act(self.seller, "submit")
        self.act(self.reviewer, "approve")
        self.deny(self.reviewer, "approve")
        tasks = work.inbox(self.db, wb.COMPANY, self.tech_lead)["items"]
        self.assertEqual([t["task"]["state"] for t in tasks], ["awaitingSupervisor"])

    def test_order_history_follows_visible_source_before_conversion(self):
        self.db.principal = self.seller
        self.db.owner = self.seller.id
        version = self.case().version_id
        with self.db:
            self.db.execute("UPDATE quote_sales_orders SET confirmed_at='2026-01-02T00:00:00Z' WHERE id=?", (self.number,))
            self.db.execute("""INSERT INTO office_audit(at,actor,action,subject)
                               VALUES(1,?,'报价跟进',?),(2,?,'生成合同','unrelated')""",
                            (self.seller.id, version, self.seller.id))
            for day in ('01', '03'):
                self.db.execute("""INSERT INTO quote_ledger_events(quote_id,actor,action,before_value,after_value,recorded_at)
                    SELECT quote_id,?,'修改报价','原值','新值',? FROM quote_versions WHERE id=?""",
                    (self.seller.id, f'2026-01-{day}T00:00:00Z', version))
        def events():
            return wb.quote_flow.sales_orders(self.db, wb.COMPANY)[0]["work"].get("sourceEvents", [])
        history = events()
        self.assertEqual([e["title"] for e in history], ["报价 · 修改报价", "报价 · 报价跟进"])
        self.assertEqual(history[0]["changes"][0][1:], ["原值", "新值"])
        self.assertNotIn("sourceEvents", self.case().data)
        self.db.principal = self.outside
        self.db.owner = self.outside.id
        self.assertEqual(events(), [])

    def test_source_owner_does_not_invent_processing_history(self):
        case = self.case()
        record = dict(case.source)
        case.describe(record)
        self.assertFalse(record.get("currentOwner"))
        self.assertFalse(record.get("activity"))
        self.act(self.reviewer, "assign", person=self.seller.id)
        self.case().describe(record)
        self.assertEqual(record["currentOwner"], self.seller.id)
        self.assertNotEqual(record["activity"][0]["startedAt"], self.source["confirmedOn"])

    def test_production_release_requires_signed_contract_and_funding_confirmation(self):
        with self.db:
            self.db.execute("""UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.trackingVersion',2,'$.origin','direct-contract')
                               WHERE company=? AND id=?""", (wb.COMPANY, self.number))
        self.approve()
        self.assertFalse(self.case().data.get("tasks"))
        self.deny(self.seller, "confirmProductionOrder", funding="授信已批准", note="授信审批单")
        self.act(self.seller, "signContract", date=work.today(), note="双方签章件")
        self.act(self.seller, "recordProductionBlocker", note="授信待批")
        self.assertEqual(work.production_order_state(self.case())["blocker"], "授信待批")
        self.deny(self.seller, "confirmProductionOrder", funding="预付款待付", note="付款未到账")
        self.act(self.seller, "confirmProductionOrder", funding="授信已批准", note="授信审批单")
        case = self.case()
        self.assertEqual(work.production_order_state(case)["contractNumber"], self.source["contractNumber"])
        self.assertEqual(case.data["tasks"][0]["state"], "awaitingSupervisor")
        self.assertEqual([entry["stage"] for entry in case.data["stageHistory"]], ["下单", "设计"])
        self.assertTrue(case.data["stageHistory"][0]["exitedAt"])

    def test_quote_order_runs_through_design_and_scheduling_without_contract(self):
        with self.db:
            self.db.execute("""UPDATE quote_sales_orders
                               SET snapshot=json_remove(json_set(snapshot,'$.trackingVersion',2),'$.contractNumber')
                               WHERE company=? AND id=?""", (wb.COMPANY, self.number))
        self.approve()
        self.act(self.seller, "confirmProductionOrder", funding="授信已批准", note="授信审批单")
        self.dispatch_technical()
        task = self.case().data["tasks"][0]["id"]
        self.act(self.engineer, "take", ref=task)
        self.act(self.engineer, "finish", ref=task, note="技术资料确认")
        self.act(self.tech_lead, "approveDrawings", customerConfirmed="yes")
        self.db.preview_fulfillment["planner"] = {self.engineer.username}
        self.act(self.engineer, "scheduleProduction", start=work.today(), end=work.today(), materialReadyOn=work.today())
        case = self.case()
        self.assertIsNone(case.values.get("contractNumber"))
        self.assertEqual(case.data["production"]["state"], "waiting")

    def test_current_node_tracks_the_production_order_release(self):
        with self.db:
            self.db.execute("""UPDATE quote_sales_orders
                               SET snapshot=json_set(snapshot,'$.trackingVersion',2)
                               WHERE company=? AND id=?""", (wb.COMPANY, self.number))
        self.approve()
        case = self.case()
        pending = dict(case.source)
        case.describe(pending)
        self.assertEqual((pending["stage"], pending["currentNode"], pending["currentOwner"]),
                         ("sales", "待确认技术交接", self.seller.id))
        self.assertEqual(pending["work"]["productionOrder"]["status"], "未下单")
        self.assertFalse(case.data.get("tasks"))

        self.act(self.seller, "confirmProductionOrder", funding="授信已批准", note="授信审批单")
        case = self.case()
        released = dict(case.source)
        case.describe(released)
        self.assertEqual((released["stage"], released["currentNode"]), ("technical", "待技术主管接收"))
        self.assertEqual(released["work"]["productionOrder"]["status"], "已下单")
        self.assertEqual(len(case.data["tasks"]), 1)

    def test_edit_due_and_conflicts(self):
        body = self.payload(self.seller, "edit", fields={"contact":"陈工", "due":""})
        self.send(self.seller, body)
        self.send(self.seller, body)
        self.assertEqual(len(self.case().data["events"]), 1)
        self.deny(self.seller, "edit", fields={"amount":2})
        self.deny(self.seller, "submit")
        self.deny(self.seller, "edit", fields={"due":"2027-02-30"})
        self.deny(self.seller, "edit", version=body["version"], fields={"phone":"123"})
        self.deny(self.seller, "comment", nonce=body["nonce"], note="重复")
        self.act(self.seller, "edit", fields={"due":"2027-01-01"})
        self.deny(self.seller, "edit", fields={"due":"2027-02-01"})
        self.deny(self.seller, "due", due="2027-01-02")

    def test_review_return_and_no_self_approval(self):
        self.confirm()
        for actor in (self.admin, self.seller, self.outside, self.engineer):
            self.deny(actor, "approve")
        self.deny(self.reviewer, "reject")
        self.deny(self.seller, "handoff", lines=["0"])
        self.act(self.reviewer, "reject", line="0", note="包装")
        self.act(self.seller, "edit", fields={"packaging":"防潮"})
        self.act(self.seller, "submit")
        self.assertEqual(self.case().data["differences"], [["包装及运输", "", "防潮"]])
        self.act(self.reviewer, "approve")
        self.deny(self.reviewer, "approve")
        self.deny(self.seller, "edit", fields={"packaging":"改装"})

    def test_contract_reuse_does_not_skip_order_review(self):
        self.approve()
        self.number = "PO-2612-049"
        with self.db:
            wb.quote_flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion":1, "orders":[
                {**self.source, "id":self.number, "review":{"approved":True}}]})
        self.assertEqual(self.case().phase, "draft")
        self.confirm()
        self.assertEqual(self.case().phase, "review")
        self.act(self.reviewer, "approve")
        self.number = "PO-2612-050"
        with self.db:
            wb.quote_flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion":1, "orders":[
                {**self.source, "id":self.number, "amountCents":500000, "review":{"approved":True}}]})
        self.confirm()
        self.assertEqual(self.case().phase, "review")

    def test_order_review_is_independent_of_contract_backfill(self):
        self.act(self.seller, "edit", fields={"due": "2027-01-01"})
        self.assertEqual(work.current_node(self.case())[0], "待提交订单审核")
        self.act(self.seller, "submit")
        self.assertEqual(work.current_node(self.case())[0], "待主管审核")
        with self.db:
            self.db.execute(
                "UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.contractNumber',?) WHERE company=? AND id=?",
                ("HT-LATE-REPLACEMENT", wb.COMPANY, self.number),
            )
        self.upload("合同资料", "后补合同.pdf", b"%PDF-1.4\n%%EOF")
        self.act(self.reviewer, "approve")
        self.assertEqual(self.case().phase, "working")
        self.assertEqual(self.case().values["contractNumber"], "HT-LATE-REPLACEMENT")

    def test_change_decision_and_source_preservation(self):
        self.approve()
        self.act(self.seller, "change", key="due", value="2027-02-01", note="客户要求")
        self.deny(self.seller, "acceptChange")
        self.assertEqual(self.case().values["due"], "2027-01-01")
        self.act(self.reviewer, "acceptChange")
        self.assertEqual(self.case().values["due"], "2027-02-01")
        self.act(self.seller, "change", key="quantity", value="8", line="0", note="增补")
        self.act(self.reviewer, "acceptChange")
        self.assertEqual(self.case().lines[0]["quantity"], 2)
        self.assertEqual(len(self.case().data["externalChanges"]), 1)
        with self.db:
            wb.quote_flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion":1, "orders":[self.source]})
        self.assertEqual(self.case().values["due"], "2027-02-01")
        with self.assertRaises(wb.Problem), self.db:
            wb.quote_flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion":1, "orders":[
                {**self.source,"lines":self.source["lines"][:1]}]})

    def test_handoff_reads_only_approved_technical_configuration_and_own_drawing(self):
        from standard_library import KITS, RODS
        case = self.case()
        approved = json.loads(case.approved)
        first, second = approved["lines"]
        rods = [dict(code=code, name=code, unit="件", perUnit=1, linked=True) for code in KITS[RODS][1]]
        leaf = dict(id="inner", name="内门板", perUnit=1, unit="件", price="99")
        assembly = dict(standard=rods, processes=[dict(name="PU 发泡条", perUnit=3.2, unit="米", inner=True)],
                        innerEquipment=dict(parentItemId="inner", rows=[dict(name="内门锁", perUnit=1, unit="件")]))
        fields = dict(model="AE_SINGLE", width="1000", height="1800", depth="600", material="不锈钢板",
                      catalogParts=dict(accessory=[leaf]), salesAssembly=assembly, temporaryPrices={"inner": 9999},
                      phone="PRIVATE", contractNumber="PRIVATE", notes="PRIVATE", structure={"price": 99})
        # The order label may have changed. Never pair a selection or a drawing by list position.
        approved["selection"] = [dict(key=second["lineId"], fields=dict(material="冷轧板")),
                                 dict(key=first["lineId"], fields=fields)]
        with self.db:
            self.db.execute("UPDATE quote_versions SET snapshot=? WHERE id=?", (json.dumps(approved), case.version_id))
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.lines[0].sourceQuoteLineId',?,"
                            "'$.lines[1].sourceQuoteLineId',?) WHERE id=?", (first["lineId"], second["lineId"], self.number))
        self.approve()
        order, = work.inbox(self.db, wb.COMPANY, self.tech_lead)["items"]
        self.assertEqual((order["salesperson"], order["quoteVersion"]), (self.seller.name, "V2"))
        self.assertTrue(order["quoteCode"])
        cabinet, plate = order["lines"]
        self.assertEqual((cabinet["config"]["width"], plate["config"]["material"]), ("1000", "冷轧板"))
        self.assertEqual([p["name"] for p in cabinet["parts"]], ["配套锁杆", "内门板", "PU 发泡条", "内门锁"])
        self.assertEqual(cabinet["parts"][0]["unit"], "套")
        self.assertEqual(cabinet["parts"][-1]["parent"], "内门板")
        name, _, _ = work.download(self.db, wb.COMPANY, self.tech_lead, cabinet["fileId"])
        self.assertEqual(name, first["drawing"])
        for hidden in ("PRIVATE", "temporaryPrices", "price", "contractNumber", "phone"):
            self.assertNotIn(hidden, json.dumps(order))
        self.dispatch_technical()
        view, = work.inbox(self.db, wb.COMPANY, self.engineer)["items"]
        self.assertEqual(view["lines"], order["lines"])

    def test_handoff_changes_are_limited_to_task_and_technical_fields(self):
        case = self.case()
        def change(key, index, result="变更已生效"):
            return dict(key=key, line=index, changes=[[key, "原值", "新值"]], note="内部说明",
                        result=result, external=index is not None, at="2026-12-29T11:31:00+08:00")
        case.data["changeHistory"] = [
            change("amount", None), change("technicalNotes", None), change("quantity", 1),
            change("drawing", 0, "变更已核准 · 待业务系统执行"), change("due", None, "变更退回"),
        ]
        changes = work.technical_changes(case, {"lines": [0]})
        self.assertEqual([(v["label"], v["pending"]) for v in changes],
                         [("technicalNotes", False), ("drawing", True)])
        self.assertNotIn("内部说明", str(changes))

    def drawing_handoff(self):
        first = json.loads(self.case().approved)["lines"][0]
        with self.db:
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,"
                            "'$.lines[0].sourceQuoteLineId',?) WHERE id=?", (first["lineId"], self.number))
        self.approve()
        row, = work.inbox(self.db, wb.COMPANY, self.tech_lead)["items"]
        return row["task"]["id"], row["lines"][0]["fileId"]

    def test_drawing_threads_follow_only_the_approved_file_and_survive_close(self):
        import drawing_threads

        original = json.loads(self.case().approved)["lines"][0]["fileId"]
        content, = self.db.execute("SELECT content FROM files WHERE id=?", (original,)).fetchone()

        def notes(actor, file, payload=None):
            args = dict(drawingNotes=[file], scope=["quote" if file == original else "order"])
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                return drawing_threads.serve(self.db, wb.COMPANY, actor, args, payload)

        first = notes(self.seller, original)
        body = dict(document=first["document"], nonce=str(uuid.uuid4()), op="create", text="请核对门锁。",
                    color="#256ece", box=[.03, .4, .5, .81], page=1, name="伪造姓名")
        for wrong in (dict(page=-1), dict(box=[0, .5, 2, 1]), dict(color="invalid"), dict(text=" ")):
            with self.assertRaises(wb.Problem):
                notes(self.seller, original, {**body, **wrong})
        with self.assertRaises(wb.Problem):
            notes(self.outside, original)
        created = notes(self.seller, original, body)
        self.assertEqual(created, notes(self.seller, original, body))
        item, = created["items"]
        self.assertEqual(item["name"], self.seller.name)
        task, attached = self.drawing_handoff()
        self.assertNotEqual(attached, original)
        self.assertEqual(notes(self.tech_lead, attached)["items"], [item])
        with self.assertRaises(wb.Problem):
            notes(self.engineer, attached)
        self.dispatch_technical(task)
        pinned = notes(self.engineer, attached)
        reply = dict(op="reply", document=pinned["document"], id=item["id"], text="按原图核对。", nonce=str(uuid.uuid4()))
        with self.assertRaises(wb.Problem):
            notes(self.engineer, attached, {**reply, "op": "remove", "version": 1})
        notes(self.engineer, attached, reply)
        notes(self.engineer, attached, reply)
        seen, = notes(self.seller, original)["items"]
        self.assertEqual([r["name"] for r in seen["replies"]], [self.engineer.name])
        with self.assertRaises(wb.Problem):
            notes(self.seller, attached, {**reply, "op": "remove", "version": 1})
        with self.db:
            self.db.execute("UPDATE quote_sales_orders SET snapshot=json_set(snapshot,'$.stage','closed') WHERE id=?", (self.number,))
            self.db.execute("UPDATE order_work SET document=json_set(document,'$.tasks[0].state','done') WHERE number=?", (self.number,))
        archive = work.inbox(self.db, wb.COMPANY, self.engineer)["supervising"][0]
        self.assertTrue(archive["superviseOnly"])
        self.assertTrue(archive["archived"])
        for actor in (self.engineer, self.tech_lead, self.seller):
            self.assertFalse(notes(actor, attached)["writable"])
            self.assertEqual(notes(actor, attached)["items"], [seen])
            self.assertEqual(work.download(self.db, wb.COMPANY, actor, attached)[1], content)
        with self.assertRaises(wb.Problem):
            notes(self.outside, attached)
        with self.assertRaises(wb.Problem):
            notes(self.engineer, attached, {**reply, "nonce": str(uuid.uuid4())})
        self.assertEqual(self.db.execute("SELECT content FROM files WHERE id=?", (original,)).fetchone()[0], content)

    def test_drawing_thread_keys_do_not_mix_orders_or_uploads_on_redispatch(self):
        import drawing_threads
        from types import SimpleNamespace

        original = json.loads(self.case().approved)["lines"][0]["fileId"]
        _, attached = self.drawing_handoff()
        c = self.case()
        other = SimpleNamespace(db=self.db, company=c.company, id=c.id + "-2")
        again, upload, separate = [str(uuid.uuid4()) for _ in range(3)]
        with self.db:
            drawing_threads.handoff(c, original, again)
            drawing_threads.handoff(c, str(uuid.uuid4()), upload)
            drawing_threads.handoff(other, original, separate)
        self.assertEqual(drawing_threads.pinned_copy(c, again), attached)
        self.assertEqual(drawing_threads.pinned_copy(c, upload), upload)
        self.assertEqual(drawing_threads.pinned_copy(other, separate), separate)
        self.assertEqual(drawing_threads.scope(self.db, c.company, self.seller, "quote", original),
                         ("q:" + original, False))

    def test_order_question_reply_review_and_history(self):
        from io import BytesIO
        from PIL import Image
        ref, file_id = self.drawing_handoff()
        source = self.case().source
        region = dict(fileId=file_id, page=1, rotation=90, x=.1, y=.2, w=.2, h=.1)
        for bad in (dict(x=-1), dict(w=.95), dict(page=0), dict(rotation=10), dict(fileId=str(uuid.uuid4()))):
            self.deny(self.tech_lead, "question", ref=ref, line=0, note="框选", region={**region, **bad})
        self.deny(self.tech_lead, "question", ref=ref, line=1, note="串图", region=region)
        self.deny(self.tech_lead, "question", ref=ref, line=0, note="无原图", screenshot="AA==")
        self.deny(self.tech_lead, "question", ref=ref, line=0, note="损坏", screenshot="AA==", region=region)
        self.assertFalse(self.case().data["tasks"][0].get("questions"))
        buffer = BytesIO()
        Image.new("RGB", (24, 12), "white").save(buffer, "PNG")
        image = base64.b64encode(buffer.getvalue()).decode()
        request = self.payload(self.tech_lead, "question", ref=ref, line=0, kind="config", note="请确认外门锁",
                               current="MS821", expected="MS830", pause=True, region=region, screenshot=image)
        self.send(self.tech_lead, request)
        self.send(self.tech_lead, request)
        row, = work.sales_tasks(self.case())
        card, = row["questions"]
        self.assertEqual((row["state"], card["region"], card["status"]), ("awaitingSupervisor", region, "sales"))
        self.assertTrue(card["canAnswer"] and card["seq"])
        self.assertNotIn(image, str(card))
        key = dict(ref=ref, question=card["id"])
        self.deny(self.reviewer, "answerQuestion", **key, note="越权")
        self.deny(self.tech_lead, "resolveQuestion", **key)
        self.deny(self.seller, "answerQuestion", **key, note="")
        self.act(self.seller, "answerQuestion", **key, note="确认中")
        self.deny(self.seller, "answerQuestion", **key, note="重复")
        item, = work.inbox(self.db, wb.COMPANY, self.tech_lead)["items"]
        reply, = item["task"]["questions"]
        self.assertTrue(reply["canReview"])
        self.assertEqual((reply["status"], reply["answer"]), ("review", "确认中"))
        self.act(self.tech_lead, "reopenQuestion", **key, note="请提供确认记录")
        self.act(self.seller, "answerQuestion", **key, note="维持原配置")
        self.act(self.tech_lead, "resolveQuestion", **key)
        record, = self.case().data["tasks"]
        final, = record["questions"]
        self.assertEqual([e["event"] for e in final["history"]],
                         ["question", "answerQuestion", "reopenQuestion", "answerQuestion", "resolveQuestion"])
        self.assertEqual((record["state"], final["status"], final["seq"]), ("awaitingSupervisor", "resolved", card["seq"]))
        self.assertEqual(self.case().source, source)

    def test_assigned_handoff_supervision_and_paused_product(self):
        ref, file_id = self.drawing_handoff()
        self.dispatch_technical(ref)
        self.act(self.engineer, "take", ref=ref)
        self.act(self.engineer, "question", ref=ref, line=0, note="门锁", pause=True)
        self.act(self.engineer, "question", ref=ref, line=1, note="安装板")
        self.deny(self.engineer, "finish", ref=ref, note="未核对")
        self.deny(self.tech_lead, "question", ref=ref, line=1, note="不能代办")
        box = work.inbox(self.db, wb.COMPANY, self.tech_lead)
        self.assertFalse(box["items"])
        view, = box["supervising"]
        self.assertTrue(view["superviseOnly"] and view["task"]["superviseOnly"])
        self.assertEqual(view["lines"][0]["fileId"], file_id)
        self.assertTrue(work.download(self.db, wb.COMPANY, self.tech_lead, file_id))
        first, second = view["task"]["questions"]
        key = dict(ref=ref, question=first["id"])
        self.act(self.seller, "answerQuestion", **key, note="已核对")
        self.deny(self.tech_lead, "resolveQuestion", **key)
        self.db.preview_fulfillment = {}
        self.assertFalse(work.inbox(self.db, wb.COMPANY, self.tech_lead)["supervising"])
        with self.assertRaises(wb.Problem):
            work.download(self.db, wb.COMPANY, self.tech_lead, file_id)
        self.act(self.engineer, "resolveQuestion", **key)
        self.act(self.seller, "answerQuestion", ref=ref, question=second["id"], note="按图")
        self.act(self.engineer, "resolveQuestion", ref=ref, question=second["id"])
        self.act(self.engineer, "finish", ref=ref, note="完成")
        self.assertEqual(self.case().phase, "technicalReview")

    def test_assigned_sales_can_read_only_the_pinned_technical_original(self):
        _, file_id = self.drawing_handoff()
        unrelated = self.upload("客户资料", "附件.txt", b"other")
        for person in (self.seller, self.reviewer):
            policy = work.Policy(person.id, wb.COMPANY, "业务", person.team,
                                 {"sales": work.OFFICE_ROLES["sales"]})
            policy.units = {person.id: ("业务", "")}
            self.db.staff_policy = policy
            if person == self.seller:
                self.assertTrue(work.download(self.db, wb.COMPANY, person, file_id))
            else:
                with self.assertRaises(wb.Problem):
                    work.download(self.db, wb.COMPANY, person, file_id)
            with self.assertRaises(wb.Problem):
                work.download(self.db, wb.COMPANY, person, unrelated)

    def test_handoff_and_technical_visibility(self):
        self.confirm()
        self.assertEqual(work.inbox(self.db, wb.COMPANY, self.engineer)["items"], [])
        approval = self.payload(self.reviewer, "approve")
        self.send(self.reviewer, approval)
        self.send(self.reviewer, approval)
        case = self.case()
        record, = case.data["tasks"]
        task = record["id"]
        self.assertEqual(record["lines"], [0, 1])
        self.assertEqual(record["person"], "")
        self.assertEqual(work.current_node(case), ("待技术主管接收", ""))
        self.assertEqual(work.inbox(self.db, wb.COMPANY, self.engineer)["items"], [])
        supervisor_queue = work.inbox(self.db, wb.COMPANY, self.tech_lead)
        self.assertTrue(supervisor_queue["supervisor"])
        self.assertEqual([item["task"]["id"] for item in supervisor_queue["items"]], [task])
        self.assertFalse(work.sales_todos(case))
        self.deny(self.engineer, "take", ref=task)
        self.deny(self.reviewer, "acceptTechnical", ref=task)
        self.deny(self.tech_lead, "assignTechnical", ref=task, person=self.engineer.id)
        self.act(self.tech_lead, "acceptTechnical", ref=task)
        self.assertEqual(work.current_node(self.case()), ("待技术主管分配", self.tech_lead.id))
        self.assertEqual(work.inbox(self.db, wb.COMPANY, self.engineer)["items"], [])
        self.deny(self.tech_lead, "assignTechnical", ref=task, person=self.outside.id)
        self.deny(self.tech_lead, "assignTechnical", ref=task, person=self.engineer.id, drawingDeadline="2027-02-30T15:30")
        self.act(self.tech_lead, "assignTechnical", ref=task, person=self.engineer.id, drawingDeadline="2027-01-01T15:30")
        self.assertEqual(work.current_node(self.case()), ("待技术人员接收", self.engineer.id))
        for actor in (self.tech_lead, self.engineer):
            row, = work.technical_report(self.db, wb.COMPANY, actor)["items"]
            self.assertEqual(row["deadline"], "2027-01-01T15:30")
        self.assertEqual(work.technical_report(self.db, wb.COMPANY, self.engineer)["supervisor"], False)
        with self.assertRaises(wb.Problem):
            work.technical_report(self.db, wb.COMPANY, self.reviewer)
        self.assertEqual(work.inbox(self.db, wb.COMPANY, self.tech_lead)["items"], [])
        self.assertNotIn("handoff", work.sales_actions(case))
        self.deny(self.seller, "handoff", lines=["0"], deadline="2027-01-02", note="重复")
        view = work.inbox(self.db, wb.COMPANY, self.engineer)
        self.assertEqual([item["task"]["id"] for item in view["items"]], [task])
        for name in ("amount","unitPrice","contractNumber","comments","changeLog"):
            self.assertNotIn(name, json.dumps(view))
        self.deny(self.engineer, "finish", ref=task, note="未接收")
        self.act(self.engineer, "take", ref=task)
        self.act(self.engineer, "return", ref=task, note="补件")
        self.act(self.seller, "supplement", ref=task, note="补齐")
        self.act(self.engineer, "finish", ref=task, note="核对")
        self.assertEqual(work.available_lines(self.case()), [])
        self.assertEqual(self.case().phase, "technicalReview")
        self.assertIsNone(self.case().data.get("production"))

    def test_bound_design_role_can_pick_up_assigned_work(self):
        self.approve()
        self.dispatch_technical()
        roles = work.OFFICE_ROLES
        policy = work.Policy(self.engineer.id, wb.COMPANY, "技术", self.engineer.team,
                             {"design": roles["design"]}, crew="设计组")
        policy.units = {self.engineer.id: ("技术", "设计组")}
        self.db.staff_policy = policy
        self.addCleanup(delattr, self.db, "staff_policy")

        item, = work.inbox(self.db, wb.COMPANY, self.engineer)["items"]
        task = item["task"]["id"]
        self.deny(self.engineer, "finish", ref=task, note="尚未接收")
        self.act(self.engineer, "take", ref=task)
        self.act(self.engineer, "finish", ref=task, note="图纸核对完毕")

    def test_only_explicit_maintenance_routes_previously_approved_order_once(self):
        self.approve()
        case = self.case()
        case.data.update(phase="approved", tasks=[])
        with self.db:
            work.save_case(case)
        original = self.case().data
        wb.init(self.path)
        wb.init(self.path)
        self.assertEqual(self.case().data, original)
        wb.init(self.path, route_orders=True)
        case = self.case()
        task, = case.data["tasks"]
        self.assertTrue(task["automatic"])
        self.assertEqual(task["lines"], [0, 1])
        self.assertEqual(work.current_node(case)[0], "待技术主管接收")
        with self.db:
            work.route_previously_approved(self.db, wb.COMPANY)
        self.assertEqual(self.case().data["tasks"], [task])

    def assign_factory_in_fixture(self, actor):
        data = self.case().data
        data.setdefault("operators", {})["factory"] = actor.id
        with self.db:
            self.db.execute("""INSERT INTO order_work VALUES(?,?,?) ON CONFLICT(company,number)
                               DO UPDATE SET document=excluded.document""", (wb.COMPANY, self.number, json.dumps(data)))

    def test_rectification_rework_and_reviewer_substitution(self):
        self.act(self.seller,"issue",issue="整改",source="部门工作差错",note="更正",deadline="2027-01-02")
        record = self.case().data["tasks"][0]
        task = record["id"]
        self.assertEqual(record["department"], "工厂")
        self.assertEqual(work.inbox(self.db, wb.COMPANY, self.engineer)["items"], [])
        self.deny(self.engineer, "take", ref=task)
        self.assign_factory_in_fixture(self.engineer)
        self.assertEqual(work.factory_inbox(self.db, wb.COMPANY, self.engineer)["items"][0]["task"]["id"], task)
        self.assertEqual(work.factory_inbox(self.db, wb.COMPANY, self.outside)["items"], [])
        self.act(self.engineer,"take",ref=task)
        self.act(self.engineer,"finish",ref=task,note="初次")
        self.deny(self.admin,"verify",ref=task,note="无权")
        self.act(self.seller,"rework",ref=task,note="再核")
        self.act(self.engineer,"finish",ref=task,note="复核")
        self.act(self.reviewer,"verify",ref=task,note="已确认")
        self.assertEqual(self.case().data["tasks"][0]["state"], "done")
        self.assertEqual(self.case().phase, "draft")

    def test_files_scoped_versions_and_task_pinning(self):
        original = self.upload("技术资料", "原图.pdf", b"%PDF-1.4")
        private = self.upload("合同资料", "合同.txt", b"private")
        self.approve()
        self.dispatch_technical()
        updated = self.upload("技术资料", "原图.pdf", b"%PDF-1.5")
        self.assertFalse(self.case().data["files"][0]["current"])
        self.assertEqual(work.download(self.db,wb.COMPANY,self.engineer,original)[1], b"%PDF-1.4")
        for actor, file in ((self.engineer,private),(self.engineer,updated),(self.outside,original)):
            with self.assertRaises(wb.Problem):
                work.download(self.db, wb.COMPANY, actor, file)
        self.deny(self.seller,"upload",category="客户资料",filename="a.html",content="YQ==")

    def test_only_exact_approved_drawings_travel_with_their_line(self):
        original = json.loads(self.db.execute("SELECT snapshot FROM quote_versions WHERE id=?",
                                               (self.source["versionId"],)).fetchone()[0])["lines"][0]
        row = self.source["lines"][0]
        row.update(name=original["name"], specification=original["specification"])
        with self.db:
            wb.quote_flow.import_sales_orders(self.db, wb.COMPANY, {"schemaVersion":1, "orders":[self.source]})
        self.approve()
        self.assertIn(0,work.source_drawings(self.case()))
        self.dispatch_technical()
        task, = work.inbox(self.db, wb.COMPANY, self.engineer)["items"]
        attachment, = task["work"]["files"]
        self.assertEqual(attachment["revision"],"B1")
        self.assertEqual(attachment["name"],original["drawing"])
        self.assertEqual(work.download(self.db, wb.COMPANY, self.engineer, attachment["id"])[0],original["drawing"])

    def test_comments_and_mentions(self):
        self.deny(self.seller,"comment",note="外组",mention=self.outside.id)
        self.act(self.seller,"comment",note="明细",mention=self.reviewer.id,line="1")
        message = work.unread(self.case(self.reviewer))[0]
        self.act(self.reviewer,"comment",ref=message["id"],note="确认")
        self.assertTrue(work.unread(self.case()))
        self.act(self.reviewer,"mark")
        self.assertFalse(work.unread(self.case(self.reviewer)))

    def test_assignee_and_read_only_admin(self):
        self.deny(self.seller,"assign",person=self.outside.id)
        self.deny(self.reviewer,"assign",person=self.outside.id)
        self.deny(self.outside,"edit",fields={"name":"越权"})
        self.deny(self.admin,"edit",fields={"name":"越权"})
        self.act(self.reviewer,"assign",person=self.reviewer.id)
        self.assertEqual(self.case().assignee,self.reviewer.id)
        self.assertEqual(self.case().owner,self.seller.id)


if __name__ == "__main__":
    unittest.main()
