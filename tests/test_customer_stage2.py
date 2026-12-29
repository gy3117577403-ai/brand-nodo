"""Customer workflow invariants. All records and workbooks are synthetic."""
import base64
import hashlib
import io
import json
from pathlib import Path
import secrets
import tempfile
import unittest
import uuid
from unittest.mock import patch

from customer_stage2_fixture import seed, wb
import customer_import
import customer_recycle as recycle
import customer_templates


def new_key():
    return str(uuid.uuid4())


class CustomerDeskTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        cls.path = Path(tmp.name) / "customers.sqlite3"
        wb.init(cls.path)
        cls.db = wb.connect(cls.path)
        cls.addClassCleanup(cls.db.close)
        with cls.db:
            cls.first, cls.actors = seed(cls.db, secrets.token_urlsafe(24))

    def setUp(self):
        self.db.execute("BEGIN IMMEDIATE")
        self.addCleanup(self.db.rollback)
        self.admin, self.lead, self.agent, self.other = (self.desk(role) for role in ("admin", "lead", "agent", "other"))
        self.key = self.first["id"]

    def desk(self, user):
        actor = self.actors["crm-"+user]
        return wb.customer_desk.Desk(self.db, wb.COMPANY, actor, actor.id, actor.role, self.path)

    def denied(self, status, func, *args):
        with self.assertRaises(wb.Problem) as failure:
            func(*args)
        self.assertEqual(failure.exception.status, status)

    def release(self):
        self.admin.change(self.key, dict(action="release", team="north", revision=1))

    def test_contract_templates_are_versioned_and_follow_archive_access(self):
        payload = {"name": "客户自用合同.pdf", "content": base64.b64encode(b"%PDF-1.4 first").decode()}
        original = customer_templates.save(self.lead, self.key, payload)
        repeated = customer_templates.save(self.lead, self.key, payload)
        revised = customer_templates.save(self.lead, self.key, dict(
            payload, content=base64.b64encode(b"%PDF-1.4 revised").decode()))
        self.assertEqual(original, repeated)
        self.assertNotEqual(original["id"], revised["id"])
        self.assertEqual(customer_templates.listing(self.admin, self.key), [revised, original])
        self.assertEqual(customer_templates.download(self.lead, self.key, original["id"]),
                         (payload["name"], "application/pdf", b"%PDF-1.4 first"))
        self.denied(422, customer_templates.save, self.lead, self.key, dict(payload, name="伪装.xlsx"))
        self.denied(404, customer_templates.download, self.other, self.key, original["id"])
        self.admin.change(self.key, dict(action="pause", revision=1))
        self.denied(403, customer_templates.save, self.admin, self.key, payload)
        self.assertEqual(customer_templates.listing(self.admin, self.key), [revised, original])
        self.admin.change(self.key, dict(action="resume", revision=2))
        self.admin.change(self.key, dict(action="release", revision=3, team="north"))
        self.denied(403, customer_templates.listing, self.admin, self.key)
        self.denied(403, customer_templates.download, self.agent, self.key, original["id"])

    def test_masked_pool_until_other_supervisor_approves(self):
        self.release()
        for actor in (self.admin, self.agent, self.lead):
            item = actor.view(actor.row(self.key), True)
            self.assertEqual(item, next(r for r in actor.directory() if r["id"] == self.key))
            self.assertEqual(item["contacts"], [])
            self.assertEqual(item["addresses"], [])
            for field in ("business", "changes", "sourceCode", "assistants", "claim"):
                self.assertNotIn(field, item)
            self.assertNotIn("000-6880", json.dumps(item))
        self.denied(404, self.other.row, self.key)
        self.denied(409, self.agent.save, self.key, self.first)
        self.agent.change(self.key, dict(action="request", revision=2))
        self.denied(403, self.agent.change, self.key, dict(action="approve", revision=3))
        self.denied(403, self.admin.change, self.key, dict(action="approve", revision=3))
        self.denied(409, self.admin.change, self.key, dict(action="pause", revision=3))
        self.denied(409, self.lead.change, self.key, dict(action="approve", revision=2))
        receipt = self.lead.change(self.key, dict(action="approve", revision=3))
        self.assertNotIn("contacts", receipt)
        self.denied(404, self.lead.row, self.key)
        after = self.agent.view(self.agent.row(self.key), True)
        self.assertEqual((after["ownerId"], after["contacts"]), (self.agent.me, self.first["contacts"]))
        self.assertEqual([r["revision"] for r in after["changes"]], [4, 3, 2, 1])

    def test_withdraw_return_and_expired_applicant(self):
        self.release()
        self.agent.change(self.key, dict(action="request", revision=2))
        self.denied(403, self.lead.change, self.key, dict(action="withdraw", revision=3))
        self.agent.change(self.key, dict(action="withdraw", revision=3))
        self.agent.change(self.key, dict(action="request", revision=4))
        self.db.execute("UPDATE office_accounts SET active=0 WHERE id=?", (self.agent.me,))
        supervisor = self.desk("lead")
        self.denied(409, supervisor.change, self.key, dict(action="approve", revision=5))
        supervisor.change(self.key, dict(action="reject", revision=5))
        self.assertFalse(supervisor.view(supervisor.row(self.key))["requested"])

    def test_no_implicit_rights_or_cross_team_assignment(self):
        self.denied(403, wb.customer_desk.Desk, self.db, wb.COMPANY, None, "", "engineering")
        self.denied(404, self.agent.row, self.key)
        self.denied(422, self.lead.change, self.key, dict(action="assign", target=self.other.me, revision=1))
        self.denied(403, self.admin.save, self.key, dict(self.first, assistants=[self.other.me]))
        record = self.lead.save(self.key, dict(self.first, assistants=[self.agent.me, self.agent.me],
                                               coordinator=self.agent.me, ownerId=self.other.me, paused=True))
        self.assertEqual(record["assistants"], [self.agent.me])
        self.assertEqual(record["ownerId"], self.lead.me)
        self.assertFalse(record.get("paused"))
        self.denied(404, self.agent.row, self.key)
        self.denied(409, self.lead.save, self.key, self.first)
        self.admin.change(self.key, dict(action="assign", revision=2, target=self.other.me))
        moved = self.other.view(self.other.row(self.key))
        self.assertEqual((moved["assistants"], moved["coordinator"]), ([], ""))
        self.denied(404, self.lead.row, self.key)
        self.assertTrue(all(not p["number"] and not p["department"] for p in self.admin.options()["people"]))

    def test_pause_blocks_writes_and_new_business_not_existing_snapshot(self):
        contact = dict(self.first["contacts"][0], notes="仅内部", sourceId="091")
        self.lead.save(self.key, dict(self.first, contacts=[contact]))
        values = (self.db, wb.COMPANY, self.key, contact["id"])
        existing = wb.customers.quotation_party(*values)
        self.assertNotIn("notes", existing["customerSnapshot"]["contact"])
        self.assertNotIn("sourceId", existing["customerSnapshot"]["contact"])
        self.lead.change(self.key, dict(action="pause", revision=2))
        self.denied(409, wb.customers.quotation_party, *values)
        for header in ({"customerId": self.key}, {"customer": "  "+self.first["name"]+" "}):
            self.denied(409, wb.customers.check_business, self.db, wb.COMPANY, header)
        self.denied(409, self.lead.save, self.key, dict(self.first, revision=3))
        self.denied(409, self.admin.change, self.key, dict(action="release", team="north", revision=3))
        self.assertFalse(self.lead.view(self.lead.row(self.key))["canEdit"])
        self.lead.change(self.key, dict(action="resume", revision=3))
        self.assertEqual(wb.customers.quotation_party(*values), existing)

    def test_source_ids_contacts_and_partial_update(self):
        self.denied(409, self.admin.save, "", dict(id=new_key(), name="归岚组", sourceCode="c-00002"))
        contact = self.first["contacts"][0]
        invalid = (dict(contacts=[dict(contact, paused=True)]),
                   dict(addresses=[dict(self.first["addresses"][0], contactIds=[new_key()])]),
                   dict(contacts=[dict(contact, email="broken")]), dict(business={"taxRate": "130"}),
                   dict(contacts=[dict(contact, sourceId="003"), dict(contact, id=new_key(), isDefault=False, sourceId="003")]))
        for change in invalid:
            self.denied(422, self.lead.save, self.key, dict(self.first, **change))
        updated = self.admin.save(self.key, dict(id=self.key, revision=1, sourceCode="000002"))
        self.assertEqual(updated["sourceCode"], "000002")
        for key in ("contacts", "addresses", "status", "priority", "business"):
            self.assertEqual(updated[key], self.first[key])

    def test_preflight_rules_and_private_issues(self):
        def row(i, **updates):
            entry = dict.fromkeys(["业务员"+str(k) for k in range(2,7)], "")
            entry.update(编码="000"+str(i), 名称="归岚核对"+str(i), 业务员="", 暂停使用="0")
            entry.update(updates)
            return (i+1, entry)
        clients = [row(1, 暂停使用="1"), row(2, 业务员2="协办"), row(3), row(4, 业务员="甲"),
                   row(5, 业务员="乙"), row(6, 业务员="丙")]
        contacts = [(2, dict(客户="归岚核对1", 姓名="*", ID="A", CSID="S", 手机="000001111"))]
        previous = self.db.total_changes
        result = wb.customer_preflight.analyze(self.db, wb.COMPANY, clients, contacts, {"甲": 1, "乙": 2})
        self.assertEqual(self.db.total_changes, previous)
        self.assertEqual(result["totals"], dict(paused=1, pool=1, pending=3, matched=1, addresses=0))
        self.assertEqual(result["locations"]["业务员同名"]["rows"], [6])
        for value in ("归岚核对", "000001111", "丙"):
            self.assertNotIn(value, json.dumps(result, ensure_ascii=False))

    def test_preflight_limit_does_not_hide_row_numbers(self):
        contacts = [(n, dict(客户="云岭", 姓名="*", ID=str(n), CSID="Q")) for n in range(2, 250)]
        clients = [(2, dict(名称="云岭", 编码="01", 暂停使用="0", 业务员=""))]
        report = wb.customer_preflight.analyze(self.db, wb.COMPANY, clients, contacts)
        self.assertEqual(report["totals"]["pending"], 1)
        self.assertEqual(len(report["issues"]), 200)
        self.assertEqual(report["locations"]["姓名缺失或仅含符号"]["rows"][-1], 249)

    def test_reject_invalid_and_masked_workbooks(self):
        check = wb.customer_preflight.inspect
        for blob in (b"PK\x03\x04broken", b"CSV", b""):
            self.denied(422, check, self.db, wb.COMPANY, blob)
        self.denied(422, wb.customer_preflight.table, "Customer", iter([["编码", "编码"]]))
        self.denied(422, wb.customer_preflight.table, "联系人", iter([["姓名"]]))
        try:
            from openpyxl import Workbook
        except ImportError:
            self.skipTest("Optional XLSX reader not installed")
        data = io.BytesIO()
        book = Workbook()
        book.active.title = "客户预检"
        book.save(data)
        self.denied(422, check, self.db, wb.COMPANY, data.getvalue())

    def sample(self):
        blob = b"fixture"
        digest = hashlib.sha256(blob).hexdigest()
        clients = [(2, dict(编码="00112", 名称="云岫白檀一组", 暂停使用="0", 业务员="旧销售", 业务员2="旧协办",
                            地址="西门", 邮编="000010", 主联系人="辰遥", 信用期限="0", 信用期限单位="月", 增值税税率="13")),
                   (3, dict(编码="00113", 名称="云岫白檀二组", 暂停使用="1", 业务员=""))]
        people = [(2, dict(客户="云岫白檀一组", 姓名="辰遥", ID="007", CSID="S1", 发货地址="东门")),
                  (3, dict(客户="云岫白檀一组", 姓名="*", ID="008", CSID="S1", 发货地址="东门", **{"E-Mail":"?"}))]
        parsed = patch.object(wb.customer_preflight, "read", return_value=((clients, people), False))
        parsed.start()
        self.addCleanup(parsed.stop)
        return self.db, wb.COMPANY, blob, digest, dict(customers=2, contacts=2, addresses=2, paused=1)

    def test_import_preserves_lineage_and_requires_explicit_assignment(self):
        args = self.sample()
        self.assertEqual(customer_import.write(*args), args[-1])
        rows = [c for c in self.admin.directory() if c.get("imported")]
        self.assertEqual(len(rows), 2)
        paused, live = rows
        self.assertTrue(paused["paused"])
        self.assertEqual((live["sourceCode"],live["ownerId"],live["status"]), ("00112", "", ""))
        self.assertNotIn("originalStaff", live)
        key = live["id"]
        detail = self.admin.view(self.admin.row(key), True)
        self.assertEqual(detail["originalStaff"]["owner"], "旧销售")
        self.assertEqual(detail["business"]["creditTerm"], "0月")
        self.assertTrue(detail["contacts"][0]["isDefault"])
        unknown = detail["contacts"][1]
        self.assertEqual((unknown["name"], unknown["email"], unknown["paused"]), ("", "", True))
        self.assertEqual(detail["addresses"][0]["postalCode"], "000010")
        self.assertEqual(detail["addresses"][1]["contactIds"], [p["id"] for p in detail["contacts"]])
        for desk in (self.agent, self.other):
            self.assertEqual(desk.view(desk.row(key), True), detail | {"canManage":False, "canAssignPending":False, "canOrderPending":False})
        for h in ({"customerId": key}, {"customer": live["name"]}):
            self.denied(409, wb.customers.check_business, self.db, wb.COMPANY, h)
        self.denied(409, self.admin.save, key, dict(detail, sourceCode="009"))
        self.admin.save(key, dict(detail, alias="白檀"))
        self.admin.change(key, dict(action="assign", target=self.agent.me, revision=2))
        assigned = self.agent.view(self.agent.row(key), True)
        self.assertNotIn("originalStaff", assigned)
        self.assertNotIn("pendingOwner", assigned)
        self.assertEqual(wb.customers.quotation_party(self.db, wb.COMPANY, key, None)["customerId"], key)
        self.denied(409, customer_import.withdraw, self.db, wb.COMPANY, args[3])

    def test_import_checksums_count_duplicates_and_batch_withdrawal(self):
        args = self.sample()
        before = len(self.admin.directory())
        self.denied(409, customer_import.write, *args[:3], "0"*64, args[4])
        self.denied(409, customer_import.write, *args[:4], dict(args[4], contacts=0))
        self.assertEqual(before, len(self.admin.directory()))
        customer_import.write(*args)
        self.denied(409, customer_import.write, *args)
        self.assertEqual(customer_import.withdraw(self.db, wb.COMPANY, args[3]), dict(withdrawn=2))
        self.assertEqual(before, len(self.admin.directory()))
        self.assertEqual(len(recycle.listing(self.admin)), 2)
        self.denied(409, customer_import.write, *args)

    def test_recycle_auth_revision_scope_and_restore(self):
        item = dict(id=self.key, revision=1)
        trash = dict(action="trash", items=[item])
        for actor in (self.lead, self.agent, self.other):
            self.denied(403, recycle.listing, actor)
            self.denied(403, recycle.apply, actor, trash)
            self.denied(403, recycle.apply, actor, dict(trash,action="restore"))
        self.denied(409, recycle.apply, self.admin, dict(trash,items=[dict(item,revision=9)]))
        self.denied(422, recycle.apply, self.admin, dict(trash,items=[item,item]))
        other = wb.customer_desk.Desk(self.db, "company-b", self.admin.actor, self.admin.me, "admin")
        self.denied(404, recycle.apply, other, trash)
        self.assertEqual(recycle.apply(self.admin, trash)["count"], 1)
        self.assertEqual(recycle.listing(other), [])
        removed, = recycle.listing(self.admin)
        self.assertNotIn("contacts", removed)
        self.assertEqual(removed["revision"], 2)
        self.denied(404, self.admin.row, self.key)
        self.denied(404, self.lead.save, self.key, self.first)
        self.denied(404, wb.customers.get, self.db, wb.COMPANY, self.key)
        self.assertNotIn(self.key, [x["id"] for x in wb.customers.directory(self.db, wb.COMPANY)])
        self.denied(409, wb.customers.check_business, self.db, wb.COMPANY, {"customer":self.first["name"]})
        self.denied(409, self.admin.save, "", dict(id=new_key(),name="岫竹",sourceCode=self.first["sourceCode"]))
        self.denied(409, recycle.apply, self.admin, trash)
        recycle.apply(self.admin, dict(action="restore", items=[removed]))
        current = self.lead.view(self.lead.row(self.key), True)
        for field in ("code", "name", "ownerId", "contacts", "addresses"):
            self.assertEqual(current[field], self.first[field])
        self.assertEqual(current["revision"], 3)
        self.assertEqual(recycle.listing(self.admin), [])

    def test_linked_batch_preserves_versions_and_quotes(self):
        added = self.admin.save("",dict(id=new_key(), name="云岫另组"))
        payload = dict(action="preview",items=[added, self.first])
        self.assertEqual(recycle.apply(self.admin,payload)["affected"], [])
        qid = new_key()
        header=json.dumps(dict(customerId=self.key))
        self.db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)", (qid,wb.COMPANY,self.lead.me,"Q-01",header))
        self.assertEqual(recycle.apply(self.admin,payload)["affected"][0]["id"], self.key)
        snapshot=json.dumps({"doc":{"customerId":self.key}})
        self.db.execute("INSERT INTO quote_versions VALUES(?,?,?,?,?,?,?,?)",
                        (new_key(),wb.COMPANY,qid,1,snapshot,"time","user","ref"))
        recycle.apply(self.admin, dict(payload,action="trash"))
        self.assertEqual(len(recycle.listing(self.admin)), 2)
        self.assertEqual(self.db.execute("SELECT header FROM quotes WHERE id=?",(qid,)).fetchone()[0],header)
        self.assertEqual(self.db.execute("SELECT snapshot FROM quote_versions WHERE quote_id=?",(qid,)).fetchone()[0],snapshot)
        self.denied(409,wb.customers.check_business,self.db,wb.COMPANY,{"customerId":self.key})
        recycle.apply(self.admin,dict(action="restore",items=recycle.listing(self.admin)))
        self.assertEqual(self.lead.row(self.key)["owner"], self.lead.me)

    def test_unfiled_trash_by_source_and_large_batch(self):
        qid=new_key()
        self.db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)",
                        (qid,wb.COMPANY,self.lead.me,"S00079",json.dumps(dict(customer="123"))))
        legacy=dict(unfiled=True,name="123",sources=[qid],revision=0)
        self.denied(409,recycle.apply,self.admin,dict(action="trash",items=[dict(legacy,name="other")]))
        items=[self.admin.save("",dict(id=new_key(),name=f"岫云归档组{i}")) for i in range(40)]
        self.assertEqual(recycle.apply(self.admin,dict(action="trash",items=items+[legacy]))["count"],41)
        self.assertEqual(recycle.hidden_sources(self.lead),[qid])
        self.assertEqual(recycle.hidden_sources(self.other),[])
        self.assertEqual(self.db.execute("SELECT code FROM quotes WHERE id=?",(qid,)).fetchone()[0],"S00079")
        self.denied(409,recycle.apply,self.admin,dict(action="trash",items=[legacy]))
        recycle.apply(self.admin,dict(action="restore",items=recycle.listing(self.admin)))
        self.assertEqual(recycle.hidden_sources(self.admin),[])

    def test_quote_link_new_retry_duplicate_and_ownership(self):
        payload=dict(requestId=new_key(),customerId=new_key(),code="S00048",create=True,
                     fields=dict(name="上海岚桥组 A",ownerId=self.admin.me,priority=True))
        result=wb.quote_customers.sync(self.agent,payload)
        c=result["customer"]
        self.assertEqual((c["ownerId"],c["priority"]),(self.agent.me,False))
        self.assertTrue(result["party"]["customerCreatedForQuote"])
        self.assertTrue(wb.quote_customers.created_for_quote(self.db, wb.COMPANY, payload["requestId"], "S00049"))
        existing = wb.quote_customers.sync(self.agent, dict(requestId=new_key(), customerId=c["id"],
                                                           revision=c["revision"], code="S00048"))
        self.assertFalse(existing["party"]["customerCreatedForQuote"])
        self.assertEqual(wb.quote_customers.sync(self.agent,payload),result)
        self.assertEqual(wb.quote_customers.suggestions(self.agent)["recent"],[c["id"]])
        self.denied(403,wb.quote_customers.sync,self.other,payload)
        self.denied(409,wb.quote_customers.sync,self.other,dict(payload,requestId=new_key(),customerId=new_key(),
                    fields={"name":"上海 岚桥组ａ"}))
        recycle.apply(self.admin,dict(action="trash",items=[c]))
        self.assertEqual(wb.quote_customers.suggestions(self.agent),dict(recent=[],removed=[]))
        removed, = wb.quote_customers.suggestions(self.admin)["removed"]
        self.assertEqual(removed, {k: c[k] for k in ("id", "name", "code")} | {"revision": c["revision"]+1})
        self.denied(404,wb.quote_customers.sync,self.agent,payload)
        self.denied(403,wb.customer_desk.Desk,self.db,wb.COMPANY,None,self.agent.me,"technical")

    def test_contact_only_and_draft_deletion_leave_master_intact(self):
        qid=new_key()
        request=dict(requestId=qid,code="S00065",customerId=self.key,revision=1,
                     contactId=self.first["contacts"][0]["id"],fields=self.first)
        linked=wb.quote_customers.sync(self.lead,request)
        self.assertEqual(linked["customer"]["revision"],1)
        self.assertEqual(linked["party"]["contactId"],request["contactId"])
        operator=self.db.owner
        self.db.owner=self.lead.me
        try:
            token=wb.draft_deletion(self.db,qid)["token"]
            wb.delete_draft(self.db,qid,dict(token=token))
            self.assertEqual(wb.deleted_draft_token(self.db,qid),token)
            self.assertEqual(self.lead.row(self.key)["revision"],1)
        finally:
            self.db.owner=operator

    def test_pending_quote_edit_claim_and_freeze(self):
        customer_import.write(*self.sample())
        c=next(c for c in self.agent.directory() if c.get("pendingOwner") and not c.get("paused"))
        payload=dict(requestId=new_key(),code="S00198",customerId=c["id"],revision=c["revision"],
                     contactId=c["contacts"][0]["id"],fields=dict(alias="岚桥",taxId="0009"))
        sync=wb.quote_customers.sync
        self.denied(409,sync,self.agent,payload)
        result=sync(self.agent,dict(payload,confirmed=True))
        self.assertEqual(result["customer"]["ownerId"],self.agent.me)
        self.assertNotIn("pendingOwner",result["customer"])
        self.assertEqual(result["customer"]["revision"],3)
        self.assertEqual(result["party"]["customerSnapshot"]["contact"]["id"],payload["contactId"])
        self.assertNotIn("taxId",result["party"]["customerSnapshot"])
        self.assertEqual(sync(self.agent,dict(payload,confirmed=True)),result)
        self.denied(409,sync,self.agent,dict(payload,fields=dict(alias="过期编辑"),confirmed=True))
        detail=self.agent.view(self.agent.row(c["id"]),True)
        self.assertIn("S00198",str(detail["changes"]))
        self.assertIn("自动归属",str(detail["changes"]))
        self.assertEqual((detail["alias"],detail["taxId"]),("岚桥","0009"))
        wb.quote_customers.guard_submission(self.db,wb.COMPANY,result["party"])
        qid=payload["requestId"]
        self.db.execute("INSERT INTO quotes VALUES(?,?,?,?,?)",(qid,wb.COMPANY,self.agent.me,"S00198",
                        json.dumps(dict(result["party"],draftQuoteGenerated=True))))
        sync(self.agent,dict(payload,revision=3,confirmed=True,fields=dict(name="岚桥联合协作组")))
        current=json.loads(self.db.execute("SELECT header FROM quotes WHERE id=?",(qid,)).fetchone()[0])
        self.assertEqual(current["customer"],"岚桥联合协作组")
        self.assertNotIn("draftQuoteGenerated",current)
        self.db.execute("INSERT INTO quote_versions VALUES(?,?,?,?,?,?,?,?)",
                        (new_key(),wb.COMPANY,qid,1,json.dumps(current),"time","user","ref"))
        self.denied(409,sync,self.agent,dict(payload,confirmed=True,revision=4))

    def test_pending_quote_and_assignment_permissions(self):
        from dataclasses import replace
        special, mirror = new_key(), new_key()
        for field, key in (("UNASSIGNED_QUOTE_ACCOUNT", special), ("LOCAL_ADMIN_MIRROR", mirror)):
            override = patch.object(wb.customers, field, hashlib.sha256(key.encode()).hexdigest())
            override.start()
            self.addCleanup(override.stop)
        sales = self.agent.actor
        for actor in (self.admin.actor, self.lead.actor, replace(sales, id=special),
                      replace(sales, id=mirror, username="dev-sales")):
            with self.subTest(actor=actor.id):
                desk = wb.customer_desk.Desk(self.db, wb.COMPANY, actor, actor.id, actor.role)
                key = new_key()
                self.admin.save("", {"id": key, "name": "核验客户" + key})
                self.assertTrue(desk.view(desk.row(key))["canAssignPending"])
                self.assertFalse(self.agent.view(self.agent.row(key))["canAssignPending"])
                request = dict(requestId=new_key(), customerId=key, revision=1, code="S00219")
                # The fixture only creates real accounts for its four roles.
                if actor in (self.admin.actor, self.lead.actor):
                    result = wb.quote_customers.sync(desk, request)
                    self.assertTrue(result["customer"]["pendingOwner"])
                    self.assertEqual(result["customer"]["ownerId"], "")
                doc = {"customerId": key}
                with patch.object(self.db, "principal", actor), patch.object(self.db, "owner", actor.id):
                    wb.quote_customers.guard_submission(self.db, wb.COMPANY, doc, check_owner=True)
                    allowed = actor != self.lead.actor
                    self.assertEqual(desk.view(desk.row(key))["canOrderPending"], allowed)
                    if allowed:
                        wb.customers.check_business(self.db, wb.COMPANY, doc)
                        self.assertEqual(self.admin.row(key)["owner"], "")
                    else:
                        self.denied(409, wb.customers.check_business, self.db, wb.COMPANY, doc)
                with patch.object(self.db, "principal", sales), patch.object(self.db, "owner", sales.id):
                    self.denied(409, wb.quote_customers.guard_submission, self.db, wb.COMPANY, doc)
                assignment = dict(action="assign", revision=1, target=sales.id)
                self.denied(403, self.agent.change, key, assignment)
                if not desk.admin:
                    self.denied(403, desk.change, key, dict(action="pause", revision=1))
                    self.denied(422, desk.change, key, dict(assignment, target=self.other.me))
                desk.change(key, assignment)
                self.assertEqual(self.admin.row(key)["owner"], sales.id)
                self.assertNotIn("pendingOwner", self.admin.view(self.admin.row(key)))
        self.assertFalse(wb.customers.may_quote_unassigned(replace(sales, name="同名销售")))
        self.assertFalse(wb.customers.may_quote_unassigned(replace(sales, name="管理员")))
        self.assertFalse(wb.customers.may_quote_unassigned(replace(sales, id=mirror)))
        self.assertFalse(wb.customers.may_quote_unassigned(replace(sales, username="dev-sales")))
        self.assertFalse(wb.customers.may_quote_unassigned(replace(self.lead.actor, temporary=True)))

    def test_admin_draft_stays_unassigned_failed_claim_and_first_sales_draft(self):
        sync = wb.quote_customers.sync
        key = new_key()
        created = sync(self.admin, dict(requestId=new_key(), customerId=key, code="S00210",
                                        create=True, fields=dict(name="西岭待分配组")))
        self.assertTrue(created["customer"]["pendingOwner"])
        self.assertEqual(created["customer"]["ownerId"], "")
        request = dict(requestId=new_key(), customerId=key, revision=1, code="S00211")
        self.db.execute("SAVEPOINT failed_claim")
        with patch.object(wb.accounts, "audit", side_effect=RuntimeError("audit failed")):
            with self.assertRaises(RuntimeError):
                sync(self.agent, request)
        self.db.execute("ROLLBACK TO failed_claim")
        self.assertEqual(self.admin.row(key)["owner"], "")
        self.assertEqual(wb.quote_customers.suggestions(self.agent)["recent"], [])
        claimed = sync(self.agent, request)
        self.assertEqual(sync(self.agent, request), claimed)
        self.assertEqual(wb.quote_customers.draft_receipt(self.agent, request["requestId"])["customerId"], key)
        self.assertIsNone(wb.quote_customers.draft_receipt(self.other, request["requestId"])["customerId"])
        self.assertEqual(claimed["customer"]["revision"], 2)
        self.denied(404, sync, self.other, dict(request, requestId=new_key()))
        self.assertEqual(self.admin.row(key)["owner"], self.agent.me)

    def test_quote_grants_are_revocable_and_do_not_open_the_crm(self):
        q = wb.quote_customers
        request = dict(requestId=new_key(), customerId=self.key, revision=2, code="S00221")
        grant = dict(action="grantQuote", target=self.agent.me, revision=1)
        self.denied(404, self.other.change, self.key, grant)
        self.denied(404, q.sync, self.agent, request)
        self.denied(422, self.lead.change, self.key, dict(grant, target=self.lead.me))
        self.lead.change(self.key, grant)
        self.denied(404, self.agent.row, self.key)
        self.denied(404, self.agent.change, self.key, dict(grant, revision=2, target=self.other.me))
        ref, = q.suggestions(self.agent)["granted"]
        self.assertEqual(set(ref), {"id", "name", "revision", "code"})
        self.denied(403, q.sync, self.agent, dict(request, fields={"alias":"越权编辑"}))
        self.denied(403, q.sync, self.agent, dict(request, contactId=self.first["contacts"][0]["id"]))
        linked = q.sync(self.agent, request)
        self.assertEqual(linked["customer"], ref)
        self.assertIsNone(linked["party"]["customerSnapshot"]["contact"])
        self.assertEqual(linked["party"]["customerSnapshot"]["addresses"], [])
        self.assertEqual(q.suggestions(self.agent)["recent"], [self.key])
        self.assertEqual(self.lead.row(self.key)["owner"], self.lead.me)
        self.addCleanup(setattr, self.db, "owner", self.db.owner)
        self.addCleanup(setattr, self.db, "principal", self.db.principal)
        self.db.owner, self.db.principal = self.agent.me, self.agent.actor
        q.guard_submission(self.db, wb.COMPANY, linked["party"])
        from selection_fixture import fixture
        header, files = fixture()
        header.update(linked["party"], id=request["requestId"], ownerId=self.agent.me, code=request["code"])
        doc = wb.register(self.db, header, files)
        self.assertEqual(doc["customerId"], self.key)
        self.assertEqual(doc["customerSnapshot"], linked["party"]["customerSnapshot"])
        q.guard_submission(self.db, wb.COMPANY, doc, check_owner=True)
        self.admin.change(self.key, dict(grant, action="revokeQuote", revision=2))
        self.denied(403, wb.mark_quote_generated, self.db, doc["id"], {})
        self.denied(403, wb.confirm_sales_calculation, self.db, doc["id"], {})
        self.denied(403, wb.submit, self.db, doc["id"], {})
        self.denied(403, q.guard_submission, self.db, wb.COMPANY, linked["party"])
        self.denied(403, q.guard_submission, self.db, wb.COMPANY, dict(customer=ref["name"]))
        self.denied(404, q.sync, self.agent, request)
        self.assertEqual(q.suggestions(self.agent), dict(recent=[], removed=[]))
        self.assertEqual(self.lead.row(self.key)["owner"], self.lead.me)

    def test_admin_cross_team_grant_expires_on_transfer(self):
        self.admin.change(self.key, dict(action="grantQuote", target=self.other.me, revision=1))
        self.assertTrue(self.other.quote_row(self.key)[1])
        self.admin.change(self.key, dict(action="assign", target=self.agent.me, revision=2))
        self.denied(404, self.other.quote_row, self.key)
        self.assertEqual(self.agent.view(self.agent.row(self.key))["quoteGrants"], [])

    def test_open_claim_and_archived_customer(self):
        self.release()
        self.agent.change(self.key, dict(action="request", revision=2))
        items=[dict(id=self.key,revision=3)]
        self.assertTrue(recycle.apply(self.admin,dict(action="preview",items=items))["affected"][0]["claim"])
        recycle.apply(self.admin, dict(action="trash",items=items))
        recycle.apply(self.admin,dict(action="restore",items=recycle.listing(self.admin)))
        self.assertFalse(self.admin.view(self.admin.row(self.key))["requested"])
        paused = next(x for x in self.admin.directory() if x.get("paused"))
        recycle.apply(self.admin,dict(action="trash",items=[paused]))
        recycle.apply(self.admin,dict(action="restore",items=recycle.listing(self.admin)))
        self.assertTrue(self.admin.view(self.admin.row(paused["id"]))["paused"])
