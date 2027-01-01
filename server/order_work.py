"""Order handling. Source snapshots remain immutable to the handling workflow."""
import base64
import binascii
import hashlib
import json
import re
import uuid
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import PurePath
from types import SimpleNamespace

import accounts
import engineering_orders
import engineering_inbox
import customer_complaints
import drawing_threads
import workspace_assets
from customers import normalized
import fulfillment
from staff_access import Policy, Resource
import staff_planning
import staff_business
from quote_flow import ORDER_HEADER, ORDER_JOINS, ORDER_OWNER, ORDER_TEAM, current_time, required_text
from workspace_common import Problem, encoded, need, string, uid

SCHEMA = customer_complaints.SCHEMA + engineering_orders.SCHEMA + drawing_threads.SCHEMA + """
CREATE TABLE IF NOT EXISTS order_work(
    company TEXT NOT NULL, number TEXT NOT NULL, document TEXT NOT NULL,
    PRIMARY KEY(company,number), FOREIGN KEY(company,number) REFERENCES quote_sales_orders(company,id)
);
CREATE TABLE IF NOT EXISTS order_receipts(
    company TEXT NOT NULL, actor TEXT NOT NULL, nonce TEXT NOT NULL, digest TEXT NOT NULL,
    PRIMARY KEY(company,actor,nonce)
);
CREATE TABLE IF NOT EXISTS order_files(
    company TEXT NOT NULL, number TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
    mime TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY(company,id),
    FOREIGN KEY(company,number) REFERENCES quote_sales_orders(company,id)
);
"""

SALES = ("sales", "admin")
SETTLEMENT_ACTIONS = frozenset(("submitInvoiceApproval", "approveInvoice", "returnInvoice", "reconcilePaymentPlan"))
OFFICE_ROLES = staff_planning.templates()
NODES = {"review": "待主管审核", "returned": "评审退回",
         "approved": "待技术交接", "working": "技术处理中", "technicalReview": "待技术主管审核图纸",
         "done": "技术处理完成"}
SOURCE = f"""SELECT o.id,o.snapshot,o.version_id,v.snapshot AS approved,{ORDER_OWNER} AS owner,
    {ORDER_HEADER} AS header,{ORDER_TEAM} AS team,w.document,q.code AS quote_code,v.number AS quote_number
    {ORDER_JOINS} LEFT JOIN order_work w ON w.company=o.company AND w.number=o.id
    WHERE o.company=?"""


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def roster(db):
    return {row["id"]: accounts.account(row) for row in db.execute(
        "SELECT " + accounts.ACCOUNT_FIELDS + " FROM office_accounts a WHERE active=1 AND temporary=0")}


def logged_in(db, actor):
    person = roster(db).get(actor.id)
    need(person and person == actor, "账号权限已更新，请刷新页面。", 403)


def today():
    return datetime.now(timezone(timedelta(hours=8))).date().isoformat()


class Order:
    def __init__(self, db, company, actor, row, people):
        self.db, self.company, self.actor = db, company, actor
        self.id, self.owner, self.team = row["id"], row["owner"], row["team"]
        self.version_id = row["version_id"]
        self.approved = row["approved"]
        self.quote_code, self.quote_number = row["quote_code"], row["quote_number"]
        self.customer_id = json.loads(row["header"]).get("customerId")
        self.source = json.loads(row["snapshot"])
        self.data = json.loads(row["document"]) if row["document"] else {}
        self.version = digest([self.version_id, self.source, self.data, self.owner, self.team])
        self.values = {**self.source, **self.data.get("fields", {})}
        for key in ("contact", "phone", "address"):
            self.values.setdefault(key, self.source.get("buyer", {}).get(key, ""))
        self.phase = self.data.get("phase", "draft")
        self.people = {p.id: p for p in people.values() if p.team == self.team or p.id == self.owner}
        assigned = (self.data.get("assignee") == actor.id and actor.team == self.team
                    and self.source.get("stage") != "closed")
        self.sales = actor.role == "admin" or actor.role == "sales" and (
            self.owner == actor.id or assigned or actor.review_quotes and self.team == actor.team)
        self.reviewer = actor.role in SALES and actor.review_quotes and actor.team == self.team
        self.assignee = self.data.get("assignee") or self.source.get("currentOwner") or self.owner
        self.editor = self.sales and (actor.id == self.owner or assigned or self.reviewer)
        # Existing account capabilities come from the authenticated order context.
        # Never bind an employee, import a proposal or trust roles in the POST body.
        roles = {
            **({"sales": OFFICE_ROLES["sales"]} if self.editor else {}),
            **({"supervisor": OFFICE_ROLES["supervisor"]} if self.reviewer else {}),
        }
        self.policy = Policy(actor.id, company, "", actor.team, roles)
        self.active = self.source.get("stage") not in (None, "closed") and not self.source["cancelled"]
        self.local = self.active and self.source["stage"] == "sales"
        self.lines = self.values.get("lines", [])
        self.now = current_time()

    def permits(self, menu, operation, author=""):
        scope = Resource(self.owner, "", self.team, (self.actor.id,) if self.editor else (), author, self.company)
        if not self.policy.grants(menu, operation, scope):
            return False
        bound = getattr(self.db, "staff_policy", None)
        return not bound or bool(bound.grants(menu, operation, staff_business.order_resource(self, menu, author)))

    def name(self, key):
        return self.people[key].name if key in self.people else key

    def directory(self, role):
        return [{"id": p.id, "name": p.name} for p in self.people.values()
                if p.role == role and p.team == self.team]

    def event(self, title, note="", *, changes=None, task=None, flow=True, system=False):
        item = {"at": self.now, "actor": "" if system else self.actor.id, "name": "系统" if system else self.actor.name,
                "title": title, "note": note, "flow": flow,
                "stage": "生产" if factory_issue(task) else "技术" if task else "销售"}
        if changes:
            item["changes"] = changes
        if task:
            item["task"] = task["id"]
            task["updated"] = self.now
        self.data.setdefault("events", []).insert(0, item)

    def describe(self, order):
        w = self.data
        order.update(w.get("fields", {}))
        for key in ("contact", "phone", "address"):
            if self.values.get(key):
                order[key] = self.values[key]
        if self.local:
            node, responsible = current_node(self)
            if node:
                order.update(currentNode=node, currentOwner=responsible)
                if w.get("nodeStarted") and (self.phase != "done" or w.get("change")):
                    order["activity"] = [{"label": node, "startedAt": w["nodeStarted"], "owner": responsible},
                                         *order.get("activity", [])]
                if self.phase in ("working", "technicalReview", "done"):
                    order["stage"] = "technical"
        if self.phase == "review":
            order.pop("review", None)
        elif w.get("reviewed"):
            order["review"] = {"approved": self.phase in ("approved", "working", "technicalReview", "done")}
        if w.get("events"):
            order["updated"] = w["events"][0]["at"]
        if self.owner in self.people:
            order["ownerName"] = self.name(self.owner)
        work = {**w, "phase": self.phase, "version": self.version, "actor": self.actor.id,
                "editor": self.editor, "reviewer": self.reviewer, "active": self.active,
                "local": self.local, "actions": sales_actions(self), "tasks": sales_tasks(self),
                "sales": self.directory("sales"), "engineering": self.directory("engineering"),
                "todos": sales_todos(self)}
        if self.source.get("trackingVersion") == 2 and (not w.get("autoReview") or w.get("productionOrder")):
            work["productionOrder"] = production_order_state(self)
        work["contacts"] = [{"id": p.id, "name": p.name} for p in self.people.values()
                            if p.role in SALES and (p.id == self.owner or w.get("assignee") == p.id
                            or p.review_quotes and p.team == self.team) and p.id != self.actor.id]
        if "issue" in work["actions"]:
            work["factoryPeople"] = factory_people(self)
        work["unread"] = [x["id"] for x in unread(self)]
        work.pop("submitted", None)
        work.pop("previous", None)
        fulfillment.describe(self, order, work)
        commitments = fulfillment.commitment_view(self)
        if commitments:
            order["deliveryCommitments"] = commitments
        if self.sales:
            finance = order.get("finance")
            work["settlementActions"] = settlement_actions(self, finance)
            work["invoiceApproval"] = current_invoice_approval(self, finance)
        as_of = today()
        work["overduePromise"] = overdue_promise(self, order["delivery"], as_of)
        work["dueOverdueReasons"] = due_overdue_reasons(self, order["delivery"], as_of, work["risks"])
        blocked = due_reschedule_block(self, order["delivery"])
        work["canRescheduleDue"] = blocked is None
        if blocked:
            work["rescheduleDueBlockedReason"] = blocked[1]
        order["work"] = work


def enrich(db, company, actor, orders):
    if actor.role not in SALES or not orders:
        return
    people = roster(db)
    by_id = {item["id"]: item for item in orders}
    for row in db.execute(SOURCE, (company,)):
        if row["id"] in by_id:
            Order(db, company, actor, row, people).describe(by_id[row["id"]])
    import quote_ledger
    quote_ledger.attach_order_history(db, company, actor, by_id)


def load(db, company, actor, number):
    row = db.execute(SOURCE + " AND o.id=?", (company, number)).fetchone()
    need(row, "找不到该订单。", 404)
    case = Order(db, company, actor, row, roster(db))
    need(not case.source["cancelled"] and (case.sales or fulfillment.member(case) or actor.role == "engineering"
         and case.team == actor.team), "找不到可访问的订单。", 404)
    return case


def act(db, company, actor, data):
    logged_in(db, actor)
    need(data.get("actor") == actor.id, "账号已切换，请刷新后继续。", 409)
    ref = (company, actor.id, uid(data.get("nonce")))
    action = required_text(data.get("action"), 40, "操作")
    prior = db.execute("SELECT digest FROM order_receipts WHERE company=? AND actor=? AND nonce=?", ref).fetchone()
    if prior:
        need(prior[0] == digest(data), "该操作已提交，请刷新。", 409)
        return {"saved": True}
    if data.get("customerOnly") is True:
        result = customer_complaints.act(db, company, actor, data, action)
        db.execute("INSERT INTO order_receipts VALUES(?,?,?,?)", (*ref, digest(data)))
        return result
    if action == "invoiceBatch":
        return invoice_batch(db, company, actor, data, ref)
    if action == "rescheduleDue":
        return reschedule_due(db, company, actor, data, ref)
    number = required_text(data.get("id"), 100, "订单编号")
    if action == "verifyComplaint":
        row = db.execute(SOURCE + f" AND o.id=? AND {ORDER_TEAM}=?", (company, number, actor.team)).fetchone()
        need(row, "找不到可验证的客诉。", 404)
        case = Order(db, company, actor, row, roster(db))
        record = next((item for item in case.data.get("cases", []) if item["id"] == data.get("ref")), None)
        need(record and fulfillment.is_verifier(case, record), "找不到可验证的客诉。", 404)
    factory_task = None
    if action in ("take", "return", "finish", "upload") and data.get("ref"):
        original = db.execute(SOURCE + f" AND o.id=? AND {ORDER_TEAM}=?", (company, number, actor.team)).fetchone()
        if original:
            operator_order = Order(db, company, actor, original, roster(db))
            factory_task = next((t for t in operator_order.data.get("tasks", [])
                                 if t["id"] == data["ref"] and factory_issue(t)), None)
            if factory_task:
                need(visible_factory_task(operator_order, factory_task), "找不到可办理的工厂整改单。", 404)
                case = operator_order
    if action != "verifyComplaint" and factory_task is None:
        case = load(db, company, actor, number)
    need(case.version == data.get("version"), "订单已有更新，请保留本次输入并刷新核对。", 409)
    if action != "verifyComplaint" and action not in SETTLEMENT_ACTIONS and factory_task is None:
        staff_business.check_write(case, action, data)
    if action == "verifyComplaint":
        fulfillment.verify_case(case, record, data, today())
    elif action in SETTLEMENT_ACTIONS:
        settle_order(case, action, data)
    elif action in fulfillment.PRODUCTION | fulfillment.DELIVERY | fulfillment.COMMERCIAL:
        fulfillment.act(case, action, data)
    elif action in ("acceptTechnical", "assignTechnical"):
        dispatch_technical(case, action, data)
    elif factory_task is not None:
        handle_engineer(case, action, data)
    elif actor.role == "engineering":
        task = next((t for t in case.data.get("tasks", []) if t["id"] == data.get("ref")), None)
        need(case.active or task and task["type"] == "issue" and visible_task(case, task), "订单已结束。", 409)
        handle_engineer(case, action, data)
    else:
        need(action in sales_actions(case), "当前账号或订单状态不允许此操作。", 403)
        handle_sales(case, action, data)
    if action in ("assign", "submit", "approve", "reject", "change", "acceptChange", "denyChange",
                  "acceptTechnical", "assignTechnical", "take", "finish", "return", "supplement", "edit"):
        task = next((t for t in case.data.get("tasks", []) if t["id"] == data.get("ref")), None)
        if not task or task["type"] == "handoff":
            if action != "edit" or not case.data.get("nodeStarted"):
                case.data["nodeStarted"] = case.now
            if action == "edit" and not case.data.get("assignee") and not case.source.get("currentOwner"):
                case.data["assignee"] = case.owner
    save_case(case)
    db.execute("INSERT INTO order_receipts VALUES(?,?,?,?)", (*ref, digest(data)))
    accounts.audit(db, actor.id, "订单办理 · " + action, number)
    return {"saved": True}


def save_case(case):
    record_tracking_stage(case)
    case.db.execute("""INSERT INTO order_work(company,number,document) VALUES(?,?,?)
        ON CONFLICT(company,number) DO UPDATE SET document=excluded.document""",
        (case.company, case.id, encoded(case.data)))


def record_tracking_stage(case):
    work = case.data
    production = work.get("production", {})
    if fulfillment.shipping_complete(case):
        amounts = fulfillment.financial(case)
        stage = "已开票" if amounts and amounts["billed"] >= amounts["total"] else "开票"
    elif fulfillment.stock_ready(case):
        stage = "发货" if production.get("stockedOn") else "发货（历史流程）"
    elif production.get("state") in ("working", "quality"):
        stage = "生产"
    elif production.get("state") == "qualified":
        stage = "入库"
    elif production.get("state") in ("planning", "waiting"):
        stage = "排产"
    elif work.get("phase", case.phase) in ("working", "technicalReview", "done"):
        stage = "设计"
    elif ((work.get("phase", case.phase) == "approved" and case.source.get("trackingVersion") == 2)
          or production_order_state(case).get("signedOn")):
        stage = "下单"
    else:
        return
    history = work.setdefault("stageHistory", [])
    if history and history[-1]["stage"] == stage:
        return
    if history:
        history[-1]["exitedAt"] = case.now
    history.append({"stage": stage, "enteredAt": case.now})


def current_invoice_approval(case, finance):
    approval = case.data.get("invoiceApproval")
    if not approval or not finance or finance["billed"] >= finance["total"]:
        return None
    if approval.get("balance") != finance["total"] - finance["billed"]:
        return None
    return approval


def settlement_actions(case, finance):
    if not case.editor or not case.sales or not finance or case.source["cancelled"]:
        return []
    actions = []
    approval = current_invoice_approval(case, finance)
    ready = case.source.get("stage") == "closed" or fulfillment.has_shipped(case)
    if ready and finance["billed"] < finance["total"]:
        if approval and approval["state"] == "pending":
            if case.permits("订单管理", "审批", approval["by"]):
                actions.extend(("approveInvoice", "returnInvoice"))
        elif not approval or approval["state"] == "returned":
            if case.permits("回款与开票", "登记开票"):
                actions.append("submitInvoiceApproval")
    if finance["payments"] and case.permits("回款与开票", "登记回款"):
        actions.append("reconcilePaymentPlan")
    return actions


def settle_order(case, action, data):
    finance = fulfillment.financial(case)
    need(action in settlement_actions(case, finance), "当前账号或结算状态不允许此操作。", 403)
    note = string(data.get("note"), 1500)
    if action == "reconcilePaymentPlan":
        period = fulfillment.find(case.data.get("periods", []), data.get("ref"), "应收计划")
        current = fulfillment.find(finance["payments"], period["id"], "应收计划")
        need(current["reconciliationStatus"] != "已核对", "本期应收已核对。", 409)
        period["reconciliation"] = {"received": current["received"], "receiptIds": current["receiptIds"],
                                    "actor": case.actor.id, "at": case.now}
        case.event("财务对账确认 · " + period["id"], note)
    elif action == "submitInvoiceApproval":
        case.data["invoiceApproval"] = {"state": "pending", "at": case.now, "by": case.actor.id,
                                        "note": note, "balance": finance["total"] - finance["billed"]}
        case.event("提交开票审批", note)
    else:
        approval = current_invoice_approval(case, finance)
        approved = action == "approveInvoice"
        need(approved or note, "请填写退回原因。")
        approval.update(state="approved" if approved else "returned", reviewedAt=case.now,
                        reviewer=case.actor.id, reviewNote=note)
        case.event("开票审批通过" if approved else "开票审批退回", note)


def needs_production_release(case):
    return case.source.get("trackingVersion") == 2 and not case.data.get("productionOrder")


def production_order_state(case):
    if case.data.get("productionOrder"):
        return {"status": "已下单", **case.data["productionOrder"]}
    signature = case.data.get("signature", {}).get("date") or case.values.get("contract", {}).get("signedOn")
    number = case.values.get("contractNumber")
    signed_at = case.data.get("signature", {}).get("at")
    if number and not signature:
        row = case.db.execute("SELECT snapshot FROM contract_documents WHERE company=? AND id=?",
                              (case.company, number)).fetchone()
        if row:
            document = json.loads(row["snapshot"])
            if document.get("review", {}).get("state") == "approved":
                signature = document.get("signedOn")
                signed_at = document.get("signing", {}).get("at")
    blocked = case.data.get("productionBlocker")
    requires_signature = case.source.get("origin") == "direct-contract"
    return {"status": "未下单", "signedOn": signature, "signedAt": signed_at, "contractNumber": number,
            "requiresSignature": requires_signature,
            "blocker": blocked or ("合同未签章或尚未关联" if requires_signature and not signature else "预付款或授信待确认")}


def confirm_production_order(case, data):
    state = production_order_state(case)
    need(state["status"] == "未下单", "该订单已确认技术交接，请刷新。", 409)
    if state["requiresSignature"]:
        need(state.get("signedOn") and state.get("contractNumber"), "请先关联已完成双方签章的合同。", 409)
    funding = string(data.get("funding"), 20)
    need(funding in ("预付款已到账", "授信已批准"), "请核实预付款或授信。")
    evidence = required_text(data.get("note"), 1500, "付款凭证或授信审批依据")
    if state.get("signedAt") and not case.data.get("stageHistory"):
        case.data["stageHistory"] = [{"stage": "下单", "enteredAt": state["signedAt"]}]
    case.data["productionOrder"] = {
        "contractNumber": state["contractNumber"], "signedOn": state["signedOn"],
        "funding": funding, "note": evidence, "at": case.now, "actor": case.actor.id, "by": case.actor.name,
    }
    case.event("销售确认技术交接", funding + " · " + evidence)
    route_to_technical(case)


def overdue_promise(case, delivery, as_of):
    due = case.values.get("due")
    return (case.active and bool(due) and due < as_of and not delivery["complete"]
            and any(item["sent"] < item["ordered"] for item in delivery["items"]))


def due_overdue_reasons(case, delivery, as_of, risks=None):
    if not case.active or delivery["complete"] or not any(part["sent"] < part["ordered"] for part in delivery["items"]):
        return []
    reasons = []
    if overdue_promise(case, delivery, as_of):
        reasons.append({"kind": "交货日期逾期", "ref": "promise", "due": case.values["due"]})
    deadline = case.values.get("deadline")
    if deadline and deadline < as_of and (case.phase == "review" or case.local and case.phase in ("draft", "returned", "approved")):
        reasons.append({"kind": "订单办理延期", "ref": "order", "due": deadline})
    if risks is None:
        risks = fulfillment.risks(case, delivery, None, as_of)
    covered_batches = case.data.get("rescheduledBatchDelays", {})
    for risk in risks:
        kind, ref, due = risk["kind"], risk["ref"], risk["due"]
        if kind in ("技术延期", "生产延期", "整改延期"):
            reasons.append({"kind": kind, "ref": ref, "due": due})
        elif kind == "交付逾期" and ref != "promise" and covered_batches.get(ref) != due:
            reasons.append({"kind": "发货批次逾期", "ref": ref, "due": due})
    return sorted(reasons, key=lambda item: (item["due"], item["ref"]))


def pending_due(case):
    return (case.data.get("change") or {}).get("key") == "due"


def due_reschedule_block(case, delivery):
    if not case.permits("订单管理", "编辑"):
        return 403, "当前账号没有本单的订单编辑权限，请由订单负责人或有权限的销售主管修改交货日期。"
    if not case.active or delivery["complete"] or not any(item["sent"] < item["ordered"] for item in delivery["items"]):
        return 409, "仅可修改办理中且尚未发完的订单。"
    if pending_due(case):
        return 409, "本单已有待处理的交货日期变更。"
    return None


def reschedule_due(db, company, actor, data, receipt):
    need(actor.role in SALES, "当前账号无权修改交货日期。", 403)
    orders = data.get("orders")
    need(isinstance(orders, list) and orders, "请至少勾选一张订单。")
    due = checked_date(data.get("due"), "新交货日期")
    as_of = today()
    need(due >= as_of, "新交货日期不能早于今天。")
    note = required_text(data.get("note"), 1500, "改期原因")
    cases = {}
    for entry in orders:
        need(isinstance(entry, dict), "请核对所选订单。")
        number = required_text(entry.get("id"), 100, "订单编号")
        need(number not in cases, "同一订单只能勾选一次。")
        try:
            case = load(db, company, actor, number)
            delivery = fulfillment.progress(case)
            reasons = due_overdue_reasons(case, delivery, as_of)
            blocked = due_reschedule_block(case, delivery)
            if blocked:
                raise Problem(*blocked)
            need(case.version == entry.get("version"), "订单已有更新，请重新打开改期窗口核对。", 409)
            later = next((batch for batch in delivery["batches"] if not batch["complete"] and batch["due"] > due), None)
            if later:
                raise Problem(409, f"未发完的批次 {later['id']} 安排在 {later['due']}，请先调整该批次或改用较晚交货日期。")
        except Problem as exc:
            raise Problem(exc.status, f"{number}：{exc.message}") from exc
        cases[number] = (case, reasons)

    for case, reasons in cases.values():
        previous = case.values.get("due")
        case.data.setdefault("fields", {})["due"] = due
        production = case.data.get("production", {})
        if production.get("latestStartManual") is False:
            production["latestStart"] = fulfillment.derived_latest_start(due, production.get("start"), production.get("end"))
        covered = {item["ref"]: item["due"] for item in reasons if item["kind"] == "发货批次逾期"}
        if covered:
            case.data.setdefault("rescheduledBatchDelays", {}).update(covered)
        submitted = case.data.get("submitted")
        # The direct date change must not invalidate a separate order review already in progress.
        if case.phase == "review" and submitted and submitted.get("due") == previous:
            submitted["due"] = due
            for difference in case.data.get("differences", []):
                if difference[0] == FIELDS["due"]:
                    difference[2] = due
        case.data.pop("reviewHash", None)
        case.event("修改交货日期", note, changes=[[FIELDS["due"], previous, due]])
        save_case(case)
        accounts.audit(db, actor.id, "订单办理 · 修改交货日期", case.id)
    db.execute("INSERT INTO order_receipts VALUES(?,?,?,?)", (*receipt, digest(data)))
    return {"saved": True}


def invoice_batch(db, company, actor, data, receipt):
    need(actor.role in SALES, "当前账号无权登记开票。", 403)
    orders = data.get("orders")
    need(isinstance(orders, list) and orders, "请至少勾选一张订单。")
    is_batch = len(orders) > 1
    common = {key: data.get(key) for key in ("number", "date", "note")}
    cases = {}
    customer = None
    for entry in orders:
        need(isinstance(entry, dict), "请核对开票订单。")
        number = required_text(entry.get("id"), 100, "订单编号")
        need(number not in cases, "同一订单只能勾选一次。")
        try:
            case = load(db, company, actor, number)
            need(case.version == entry.get("version"), "订单已更新，请重新打开登记开票核对余额。", 409)
            name = normalized(case.values.get("customer") or "")
            key = ("id", case.customer_id) if case.customer_id else ("name", name)
            need(key[1] and (customer is None or customer == key), "只能合并登记同一客户的订单。", 409)
            customer = key
            fields = {**common, "money": entry.get("money")}
            staff_business.check_write(case, "invoice", fields)
            fulfillment.act(case, "invoice", fields)
        except Problem as exc:
            raise Problem(exc.status, f"{number}：{exc.message}") from exc
        if is_batch:
            case.data["entries"][-1]["batchId"] = receipt[2]
        cases[number] = case

    # Validation and invoice events above only change the loaded snapshots.
    # Publish all allocations in the same transaction, with one receipt for retry.
    action = "批量登记开票" if is_batch else "登记开票"
    for case in cases.values():
        save_case(case)
        accounts.audit(db, actor.id, "订单办理 · " + action, case.id)
    db.execute("INSERT INTO order_receipts VALUES(?,?,?,?)", (*receipt, digest(data)))
    return {"saved": True}

FIELDS = {
    "name": "项目名称", "type": "订单类型", "notes": "内部备注", "contact": "联系人",
    "phone": "联系电话", "address": "交货地址", "shipping": "交货方式", "batchesAllowed": "分批交付",
    "technicalNotes": "技术要求", "packaging": "包装及运输", "deadline": "办理期限", "due": "交货日期",
}
IMPORTANT = {"due", "shipping", "address", "batchesAllowed", "technicalNotes", "packaging", "name", "type"}
EXTERNAL = {"quantity": "订货数量", "amount": "订单金额", "drawing": "生效图纸", "specification": "产品规格"}


def checked_date(value, label):
    text = required_text(value, 10, label)
    try:
        day = date.fromisoformat(text)
    except ValueError:
        day = None
    need(day and day.isoformat() == text, label + "无效。")
    return text


def validate_field(key, value):
    need(key in FIELDS, "该字段不可直接修改。")
    text = string(value, 1500 if key in ("notes", "packaging", "technicalNotes") else 200)
    if key in ("deadline", "due") and (text or key == "due"):
        return checked_date(text, FIELDS[key])
    if key == "name":
        need(text, "项目名称不能为空。")
    if key == "batchesAllowed":
        need(text in ("", "是", "否"), "分批交付选项无效。")
    return text


def edit(c, data):
    fields = data.get("fields")
    need(isinstance(fields, dict), "订单字段格式无效。")
    changes = []
    for key, raw in fields.items():
        if key == "due" and not raw and not c.values.get("due"):
            continue
        value = validate_field(key, raw)
        before = c.values.get(key) or ""
        if value == before:
            continue
        need(key != "batchesAllowed" or value == "是" or not c.data.get("commitments"),
             "已有分批承诺，不能取消分批。", 409)
        need(not (key == "due" and before) and not (key in IMPORTANT and c.phase not in ("draft", "returned")),
             "已登记的交货日期或已评审的订单内容请通过变更申请修改。", 409)
        changes.append([FIELDS[key], before, value])
        c.data.setdefault("fields", {})[key] = value
    need(changes, "尚未修改任何内容。")
    c.event("更新订单资料", changes=changes)


def line_index(c, value):
    text = string(value, 8)
    need(text.isascii() and text.isdecimal() and int(text) < len(c.lines), "请选择有效的订货明细。")
    return int(text)


def apply_change(c, data):
    key = required_text(data.get("key"), 50, "变更字段")
    reason = required_text(data.get("note"), 1500, "变更原因")
    need(key in IMPORTANT or key in EXTERNAL, "该字段不支持变更。")
    line = None
    label = FIELDS.get(key) or EXTERNAL.get(key)
    if key in IMPORTANT:
        before = c.values.get(key, "")
        value = validate_field(key, data.get("value"))
    else:
        value = required_text(data.get("value"), 200, "变更后的内容")
        if key == "amount":
            before = c.values.get(key)
        else:
            line = line_index(c, data.get("line"))
            label = f"第 {line + 1} 项 · {label}"
            before = c.lines[line].get("drawingVersion" if key == "drawing" else key)
        if key in ("amount", "quantity"):
            need(re.fullmatch(r"[0-9]{1,12}(?:\.[0-9]{1,2})?", value) and Decimal(value) > 0, "请输入有效的正数。")
            if before is not None:
                need(Decimal(str(before)) != Decimal(value), "变更前后相同。")
    need(value and str(before or "") != value, "请填写与原值不同的内容。")
    diff = [[label, before, value]]
    c.data["change"] = {"key": key, "line": line, "value": value, "note": reason, "by": c.actor.id,
                        "at": c.now, "changes": diff, "external": key in EXTERNAL}
    c.event("申请变更", reason, changes=diff)


def decide_change(c, data, approve):
    pending = c.data.pop("change")
    reason = string(data.get("note"), 1500)
    need(approve or reason, "请填写退回原因。")
    if approve:
        plans = c.data.get("plans", [])
        if pending["key"] == "due":
            need(not any(p["due"] > pending["value"] for p in plans), "请先调整晚于新交货日期的交付计划。", 409)
        if pending["key"] == "batchesAllowed" and pending["value"] != "是":
            need(not c.data.get("commitments"), "已有分批承诺，不能取消分批。", 409)
        if pending["key"] == "batchesAllowed" and pending["value"] != "是" and plans:
            lines, _ = fulfillment.totals(c)
            need(len(plans) == 1 and all(x["planned"] == x["ordered"] for x in lines)
                 and not c.data.get("shipments"), "已有分批安排，不能直接取消分批。", 409)
        c.data.pop("reviewHash", None)
    if approve and pending["external"]:
        c.data.setdefault("externalChanges", []).append({**pending, "approvedBy": c.actor.name, "approvedAt": c.now})
        title = "变更已核准 · 待业务系统执行"
    elif approve:
        c.data.setdefault("fields", {})[pending["key"]] = pending["value"]
        title = "变更已生效"
    else:
        title = "变更退回"
    c.data.setdefault("changeHistory", []).append({**pending, "result": title, "reason": reason, "at": c.now})
    c.event(title, reason, changes=pending["changes"])
    route_to_technical(c)


def assign(c, data):
    target = required_text(data.get("person"), 100, "经办人")
    need(target in {p["id"] for p in c.directory("sales")}, "只能指派本组销售人员。", 403)
    previous = c.data.get("assignee") or c.source.get("currentOwner")
    need(target != previous, "该人员已是当前经办人。")
    c.data["assignee"] = target
    c.event("调整销售经办人", string(data.get("note"), 1500), changes=[["经办人", c.name(previous) or "未分配", c.name(target)]])

def order_quantities_ready(c):
    return bool(c.lines) and all((line.get("quantity") or 0) > 0 for line in c.lines)


def draft_node(c):
    if not c.values.get("due") and not c.data.get("commitments"):
        return "待补交货日期"
    if not order_quantities_ready(c):
        return "待核对订货明细"
    return "待提交订单审核"


def review_content(c):
    return {"version": c.version_id, "lines": c.lines, "amount": c.values.get("amount"),
            "customer": c.values.get("customer"),
            "attachments": [[f["name"], f["digest"]] for f in c.data.get("files", [])
                            if f["current"] and f["category"] == "技术资料"],
            **{k: c.values.get(k, "") for k in sorted(IMPORTANT)}}


def submitted_order_content(c):
    saved = c.data.get("submitted", {})
    if "contract" not in saved and "terms" not in saved:
        return saved
    # Older pending reviews included contract fields and files. Match the order portion on approval.
    contract_files = {(f["name"], f["digest"]) for f in c.data.get("files", []) if f["category"] == "合同资料"}
    return {**{k: v for k, v in saved.items() if k not in ("contract", "terms")},
            "attachments": [f for f in saved.get("attachments", []) if tuple(f) not in contract_files]}


def submit_converted(db, company, number):
    """Start the first sales review in the conversion transaction. Never approve or resubmit here."""
    row = db.execute(SOURCE + " AND o.id=?", (company, number)).fetchone()
    need(row, "找不到转单记录。", 404)
    people = roster(db)
    owner = people.get(row["owner"])
    need(owner and owner.role in SALES, "请先确认订单的销售负责人。", 409)
    case = Order(db, company, owner, row, people)
    if case.phase != "draft" or case.data.get("submitted"):
        return
    need(case.local and case.team and (case.version_id or case.source.get("origin") == "direct-contract"),
         "当前订单无法自动送审。", 409)
    submit(case, {"note": "转为销售订单后自动送审"})
    case.data.update(autoReview=True, nodeStarted=case.now)
    save_case(case)
    accounts.audit(db, owner.id, "订单办理 · 自动提交审核", number)


def submit(c, data):
    need(c.values.get("due") or c.data.get("commitments"), "请登记交货日期或分批交期。")
    need(order_quantities_ready(c), "请先核实订货明细和数量。")
    content = review_content(c)
    previous = submitted_order_content(c)
    c.data["submitted"] = content
    reviewers = [p for p in c.people.values() if p.review_quotes and p.role in SALES
                 and p.team == c.team and p.id != c.actor.id]
    need(reviewers, "本组暂无其他有评审权限的主管，请由销售经办人提交。", 409)
    changes = []
    if previous:
        for key in sorted(IMPORTANT):
            if previous.get(key) != content[key]:
                changes.append([FIELDS[key], previous.get(key), content[key]])
        if previous["attachments"] != content["attachments"]:
            def files_label(snapshot):
                return "、".join(f[0] + " · " + f[1][:8] for f in snapshot["attachments"])
            changes.append(["技术附图与资料", files_label(previous), files_label(content)])
    c.data.update(phase="review", submittedBy=c.actor.id, submittedAt=c.now, differences=changes,
                  round=c.data.get("round", 0)+1)
    c.event("重新提交评审" if previous else "提交订单评审", string(data.get("note"), 1500), changes=changes)


def review(c, data, approved):
    reason = string(data.get("note"), 1500)
    line = line_index(c, data["line"]) if data.get("line") else None
    if line is not None and reason:
        reason = f"第 {line + 1} 项 · " + reason
    need(approved or reason, "请填写退回原因。")
    if approved:
        need(submitted_order_content(c) == review_content(c), "订单送审内容已发生变化，请退回更新后再审。", 409)
    c.data.update(phase="approved" if approved else "returned", reason="" if approved else reason,
                  reviewed={"name": c.actor.name, "at": c.now, "approved": approved, "note": reason})
    c.event("订单评审通过" if approved else "评审退回", reason)
    if approved:
        if c.data.get("autoReview"):
            c.data["productionOrder"] = {"actor": c.actor.id, "by": c.actor.name, "at": c.now, "automatic": True}
            need(route_to_technical(c), "未能创建技术主管待办，请核对订单明细后重试。", 409)
        else:
            route_to_technical(c)


def guard_import(db, company, number, item, snapshot, old):
    row = db.execute("SELECT document FROM order_work WHERE company=? AND number=?", (company, number)).fetchone()
    if not row:
        return
    w = json.loads(row[0])
    for key, source_key in (("name", "name"), ("lines", "lines"), ("amount", "amountCents"), ("stage", "stage"),
                            ("due", "due"), ("currentNode", "currentNode"), ("cancelled", "cancelled")):
        if source_key not in item and key in old:
            snapshot[key] = old[key]
    if any(w.get(k) for k in ("commitments", "plans", "production", "signature", "periods", "entries", "cases")):
        need(not w.get("signature") or not snapshot.get("contract", {}).get("signedOn")
             or snapshot["contract"]["signedOn"] == w["signature"]["date"],
             "来源合同签订日期与本单履约记录不符。", 409)
        need(not snapshot.get("cancelled") and all(old.get(key) == snapshot.get(key) for key in
             ("stage", "lines", "amount", "contractNumber", "customer")), "已有履约记录，请先核对订单变更。", 409)
    if snapshot.get("cancelled"):
        return
    if w.get("submitted") or w.get("tasks") or w.get("change"):
        protected = ["lines", "amount", "contract", "due", "name", "type", "buyer"]
        if old.get("contractNumber"):
            protected.append("contractNumber")
        for key in protected:
            if key in w.get("fields", {}) and snapshot.get(key) == w["fields"][key]:
                continue
            need(old.get(key) == snapshot.get(key), "订单已进入办理，请先核对变更，不能覆盖原单。", 409)
    if old.get("stage") == "sales" and snapshot.get("stage") != "sales":
        need(w.get("phase") == "done" and not w.get("change"), "该订单尚未办结技术交接。", 409)


def current_node(c):
    w = c.data
    if w.get("change") or c.phase == "review":
        author = w["change"]["by"] if w.get("change") else w["submittedBy"]
        eligible = [p.id for p in c.people.values() if p.team == c.team and p.review_quotes
                    and p.role in SALES and p.id != author]
        return ("待审批变更" if w.get("change") else NODES["review"], eligible[0] if len(eligible) == 1 else "")
    if c.phase == "approved" and needs_production_release(c):
        return "待确认技术交接", c.assignee
    if c.phase == "working":
        tasks = [t for t in w["tasks"] if t["type"] == "handoff" and t["state"] != "done"]
        if any(t["state"] == "returned" for t in tasks):
            return "待补技术资料", c.assignee
        if any(t["state"] == "awaitingSupervisor" for t in tasks):
            return "待技术主管接收", ""
        assigning = {t.get("supervisor", "") for t in tasks if t["state"] == "awaitingAssignment"}
        if assigning:
            return "待技术主管分配", next(iter(assigning)) if len(assigning) == 1 else ""
        owners = {t["person"] for t in tasks}
        return ("待技术人员接收" if all(t["state"] == "waiting" for t in tasks) else "技术处理中",
                owners.pop() if len(owners) == 1 else "")
    if c.phase == "technicalReview":
        return NODES["technicalReview"], ""
    if c.phase == "done":
        return "技术处理完成", ""
    if c.phase == "draft" and c.source.get("currentNode") not in ("交货日期待确认", "承诺交期待确认", "待完善订单", "订单待提交评审") and (
            c.source.get("currentNode") or c.source.get("currentOwner")) and not w.get("assignee"):
        return "", ""
    responsible = w.get("assignee", "") if c.phase == "draft" else c.assignee
    return draft_node(c) if c.phase == "draft" else NODES[c.phase], responsible


def sales_actions(c):
    if not c.sales:
        return []
    actions = ["mark"]
    if not c.active or not c.editor:
        if c.editor and c.source.get("stage") == "closed" and not c.source["cancelled"]:
            if c.permits("订单管理", "编辑"):
                actions.append("issue")
            issues = [task for task in c.data.get("tasks", []) if task["type"] == "issue"]
            if issues:
                actions.append("tasks")
            if any(task["state"] == "returned" for task in issues):
                actions.append("supplement")
            if any(task["state"] == "verify"
                   and (task["issuer"] == c.actor.id or c.reviewer) for task in issues):
                actions += ["verify", "rework"]
        return actions
    can_send = any(p.role in SALES and p.team == c.team and p.review_quotes and p.id != c.actor.id
                   for p in c.people.values())
    w = c.data
    if c.permits("订单管理", "编辑"):
        actions += ["comment", "upload", "issue"]
    if c.permits("订单管理", "指派") and c.phase != "review":
        actions.append("assign")
    if fulfillment.shipping_complete(c):
        actions = [a for a in actions if a != "assign"]
    elif w.get("change"):
        if c.permits("订单管理", "审批", w["change"]["by"]):
            actions += ["decide", "acceptChange", "denyChange"]
    elif c.local and c.phase == "review":
        if c.permits("订单管理", "审批", w["submittedBy"]):
            actions += ["review", "approve", "reject"]
    else:
        if c.local and c.permits("订单管理", "编辑"):
            actions.append("edit")
            if (c.phase in ("draft", "returned") and (c.values.get("due") or w.get("commitments"))
                    and order_quantities_ready(c) and can_send):
                actions.append("submit")
            if c.phase == "approved" and needs_production_release(c):
                state = production_order_state(c)
                if not state["requiresSignature"] or state.get("signedOn"):
                    actions.extend(("confirmProductionOrder", "recordProductionBlocker"))
        if (c.values.get("due") or c.phase in ("approved", "working", "technicalReview", "done")) and can_send and c.permits("订单管理", "编辑"):
            actions.append("change")
    if w.get("tasks"):
        actions.append("tasks")
        if engineering_inbox.pending(c):
            actions.append("decideEngineering")
        if can_answer_questions(c) and any(q.get("status") == "sales" for t in w["tasks"]
                                           for q in t.get("questions", [])):
            actions.append("answerQuestion")
        for task in w["tasks"]:
            if task["state"] == "returned":
                actions.append("supplement")
            if task["state"] == "verify" and (task["issuer"] == c.actor.id or c.reviewer):
                actions += ["verify", "rework"]
    return actions


def handle_sales(c, action, data):
    if action == "edit":
        edit(c, data)
    elif action == "assign":
        assign(c, data)
    elif action == "change":
        apply_change(c, data)
    elif action == "confirmProductionOrder":
        confirm_production_order(c, data)
    elif action == "recordProductionBlocker":
        blocker = required_text(data.get("note"), 500, "技术交接卡点")
        c.data["productionBlocker"] = blocker
        c.event("更新技术交接卡点", blocker)
    elif action in ("acceptChange", "denyChange"):
        decide_change(c, data, action == "acceptChange")
    elif action == "submit":
        submit(c, data)
    elif action in ("approve", "reject"):
        review(c, data, action == "approve")
    elif action == "issue":
        issue(c, data)
    elif action == "decideEngineering":
        engineering_orders.decide(c, get_task(c, data), data)
    elif action == "answerQuestion":
        question_event(c, get_task(c, data), action, data)
    elif action in ("supplement", "verify", "rework"):
        progress(c, action, data)
    elif action in ("comment", "upload", "mark"):
        collaboration(c, action, data)
    else:
        need(False, "该操作不可提交。")

DISPATCH_STATES = {"awaitingSupervisor": "待技术主管接收", "awaitingAssignment": "待技术主管分配"}
TASK_STATES = {**DISPATCH_STATES, "waiting": "待接收", "active": "处理中", "returned": "待补资料",
               "verify": "待验收", "done": "已完成"}


def available_lines(c):
    taken = {i for t in c.data.get("tasks", []) if t["type"] == "handoff" for i in t["lines"]}
    lines = fulfillment.commitment_dates(c) if c.data.get("commitments") else range(len(c.lines))
    return [i for i in lines if i not in taken]


def selected_files(c, data):
    ids = data.get("files", [])
    need(isinstance(ids, list) and len(ids) <= 50, "附件选择无效。")
    valid = {f["id"] for f in c.data.get("files", []) if f["current"] and f["category"] in ("技术资料", "整改资料")}
    need(all(isinstance(file, str) and file in valid for file in ids), "只可交接当前技术或整改资料。")
    return list(dict.fromkeys(ids))


def source_drawings(c):
    """Only recommend uniquely matched lines of the order's approved version."""
    return {i: line for i, line in approved_lines(c, json.loads(c.approved or "{}")).items()
            if line.get("fileId") and line.get("drawing")}


def approved_lines(c, approved):
    """A linked line wins over its label. Older unlinked orders need a unique exact match."""
    originals = approved.get("lines", [])
    selected = {}
    for i, line in enumerate(c.lines):
        source_line = line.get("sourceQuoteLineId")
        matches = [
            src for src in originals if (src.get("lineId") == source_line if source_line else
                                         all(line.get(k) == src.get(k) for k in ("name", "specification", "unit")))
            and (not line.get("drawingVersion") or line["drawingVersion"] == src.get("revision"))
        ]
        if len(matches) == 1:
            selected[i] = matches[0]
    return selected


def attach_original(c, task, source):
    row = c.db.execute("""SELECT f.content FROM files f JOIN quote_versions v ON f.quote_id=v.quote_id
                          WHERE v.company=? AND v.id=? AND f.id=? AND f.line_id=?""",
                       (c.company, c.version_id, source["fileId"], source["lineId"])).fetchone()
    if not row:
        return None
    content = row[0]
    name = source["drawing"]
    mime, signature = TYPES.get(PurePath(name).suffix.lower(), ("application/octet-stream", b""))
    if not content.startswith(signature):
        mime = "application/octet-stream"
    file_id = str(uuid.uuid4())
    c.db.execute("INSERT INTO order_files VALUES(?,?,?,?,?,?)",
                 (c.company, c.id, file_id, name, mime, workspace_assets.save(c.db, "files", content)))
    drawing_threads.handoff(c, source["fileId"], file_id)
    c.data.setdefault("files", []).append({
        "id": file_id, "name": name, "category": "技术资料", "at": c.now, "by": "系统",
        "sourceLine": source["lineId"], "size": len(content), "version": 1,
        "revision": source.get("revision"), "current": True,
        "digest": hashlib.sha256(content).hexdigest(), "task": task["id"],
        "preview": mime != "application/octet-stream"})
    return file_id


def route_to_technical(c):
    phase = c.data.get("phase")
    split = bool(c.data.get("commitments"))
    if (not c.local or not c.team or c.data.get("change") or
            phase not in (("approved", "working", "technicalReview", "done") if split else ("approved", "working"))):
        return False
    if needs_production_release(c):
        return False
    lines = available_lines(c)
    if not lines:
        return False

    original = source_drawings(c)
    dates = fulfillment.commitment_dates(c) if split else {}
    groups = {}
    if split:
        for index in lines:
            key = drawing_product(c.lines[index])
            if key not in groups:
                groups[key] = [i for i, item in enumerate(c.lines) if drawing_product(item) == key]
    else:
        groups[None] = lines
    for product_lines in groups.values():
        due = min((dates[i] for i in product_lines if i in dates), default="")
        name = c.lines[product_lines[0]].get("name", "")
        title = "出图 · " + name if split and name else "订单技术交接"
        task = {
            "id": "TH-" + uuid.uuid4().hex[:12].upper(), "type": "handoff", "automatic": True,
            "person": "", "issuer": "", "issuerName": "系统", "title": title,
            "deadline": due or c.values.get("deadline") or c.values.get("due") or "",
            "instructions": "核对订单明细及技术资料", "requirements": c.values.get("technicalNotes", ""),
            "lines": product_lines, "state": "awaitingSupervisor", "created": c.now,
            "files": [f["id"] for f in c.data.get("files", []) if f["current"] and f["category"] == "技术资料"
                      and not f.get("task")],
        }
        if split:
            task["commitmentDue"] = due
        for index in product_lines:
            if index not in original:
                continue
            file_id = attach_original(c, task, original[index])
            if file_id:
                task["files"].append(file_id)
        c.data.setdefault("tasks", []).append(task)
        c.event("自动转入技术主管待办 · " + task["id"], due, task=task, system=True)
    c.data.update(phase="working", nodeStarted=c.now)
    return True


def drawing_product(line):
    return tuple(line.get(field) or "" for field in
                 ("code", "name", "specification", "material", "color", "drawingVersion"))


def update_commitment_tasks(c):
    dates = fulfillment.commitment_dates(c)
    for task in c.data.get("tasks", []):
        if task["type"] != "handoff" or "commitmentDue" not in task:
            continue
        due = min((dates[i] for i in task["lines"] if i in dates), default="")
        if not due or due == task["commitmentDue"]:
            continue
        task["commitmentDue"] = due
        if task["state"] == "done":
            continue
        if not task.get("drawingDeadline"):
            task["deadline"] = due
        elif task["drawingDeadline"][:10] > due:
            task.update(drawingDeadline=due + "T23:59", deadline=due)
        c.event("更新产品最近承诺交期 · " + task["id"], due, task=task)
    route_to_technical(c)


def route_previously_approved(db, company):
    people = roster(db)
    system = SimpleNamespace(id="", name="系统", team="", role="", review_quotes=False)
    rows = db.execute(SOURCE + """ AND json_extract(o.snapshot,'$.stage')='sales'
                      AND json_extract(w.document,'$.phase') IN ('approved','working','done')""", (company,))
    for row in rows.fetchall():
        case = Order(db, company, system, row, people)
        routed = route_to_technical(case)
        if case.local and case.phase == "working":
            for task in case.data.get("tasks", []):
                if task["type"] == "handoff" and task["state"] == "waiting" and not task["person"]:
                    task["state"] = "awaitingSupervisor"
                    case.data["nodeStarted"] = case.now
                    case.event("转入技术主管待办 · " + task["id"], task=task, system=True)
                    routed = True
        if routed or route_unreviewed_drawings(case) or fulfillment.route_to_production(case):
            save_case(case)


def route_unreviewed_drawings(c):
    w = c.data
    if (not c.local or not c.team or (w.get("production") and not w.get("commitments")) or
            w.get("phase") != "done" or w.get("technicalApproval")):
        return False
    w.update(phase="technicalReview", nodeStarted=c.now, technicalApproval={"state": "pending", "submittedAt": c.now})
    c.event("自动转入图纸审核", system=True)
    w["events"][0]["stage"] = "技术"
    return True


def review_technical_drawings(c, data, approve):
    w = c.data
    if approve:
        for t in w.get("tasks", []):
            if t["type"] == "handoff" and t["state"] == "done":
                engineering_orders.require_submission(c,t,review=True)
    note = string(data.get("note"), 1500)
    need(approve or note, "请填写图纸退回原因。")
    if approve and c.source.get("trackingVersion") == 2:
        need(data.get("customerConfirmed") == "yes", "图纸须经客户确认后才能通过技术评审。")
        w["technicalApproval"]["customerConfirmedAt"] = c.now
    w["technicalApproval"].update(state="approved" if approve else "returned",
                                  reviewer=c.actor.name, at=c.now, note=note)
    c.event("图纸审核通过" if approve else "图纸审核退回", note)
    w["events"][0]["stage"] = "技术"
    w["nodeStarted"] = c.now
    if approve:
        for task in w.get("tasks", []):
            if task["type"] == "handoff" and task.get("commitmentDue") and task["state"] == "done":
                task["drawingApprovedAt"] = c.now
        w["phase"] = "done"
        fulfillment.route_to_production(c)
    else:
        w["phase"] = "working"
        for task in w["tasks"]:
            if task["type"] == "handoff" and not task.get("drawingApprovedAt"):
                task.update(state="active", updated=c.now)
                task.pop("completed", None)


def factory_people(c):
    rows = c.db.execute(SOURCE + f""" AND {ORDER_TEAM}=? AND w.number IS NOT NULL
                          AND NOT coalesce(json_extract(o.snapshot,'$.cancelled'),0)
                          AND json_extract(w.document,'$.operators.factory') IS NOT NULL""", (c.company, c.team))
    people = {json.loads(row["document"])["operators"]["factory"] for row in rows}
    return [{"id": person, "name": c.name(person)} for person in sorted(people)
            if person in c.people and c.people[person].team == c.team]


def factory_issue(task):
    return bool(task and task["type"] == "issue" and task.get("department") == "工厂")


def visible_factory_task(c, task, pool=None):
    if not factory_issue(task) or c.source["cancelled"] or c.team != c.actor.team or c.actor.id not in c.people:
        return False
    if task["person"]:
        eligible = task["person"] == c.actor.id
    else:
        people = factory_people(c) if pool is None else pool
        eligible = task["state"] == "waiting" and any(person["id"] == c.actor.id for person in people)
    if not eligible:
        return False
    bound = getattr(c.db, "staff_policy", None)
    if not bound:
        return True
    resource = staff_business.order_resource(c, "生产管理")
    return bool(bound.grants("生产管理", "生产", replace(resource, assigned=(c.actor.id,))))


def issue(c, data):
    target = string(data.get("person"), 100)
    if "person" not in data:
        target = c.data.get("operators", {}).get("factory", "")
    need(not target or target in {p["id"] for p in factory_people(c)}, "请选择本组有工厂办理权限的人员。")
    deadline = checked_date(data.get("deadline"), "办理期限")
    instructions = required_text(data.get("note"), 1500, "办理要求")
    lines = data.get("lines", [])
    need(isinstance(lines, list) and len(lines) <= len(c.lines), "明细选择无效。")
    lines = [line_index(c, value) for value in lines]
    task_id = "RC-" + data["nonce"][:12].upper()
    task = {"id": task_id, "type": "issue", "person": target, "issuer": c.actor.id, "issuerName": c.actor.name,
            "deadline": deadline, "instructions": instructions, "lines": lines, "state": "waiting",
            "created": c.now, "files": selected_files(c, data), "department": "工厂",
            "title": required_text(data.get("issue"), 200, "整改事项"), "source": string(data.get("source"), 50)}
    need(task["source"] in ("客户新要求", "部门工作差错"), "请选择整改来源。")
    if complaint := string(data.get("complaintId"), 100):
        need(any(record["id"] == complaint for record in c.data.get("cases", [])),
             "该客诉不属于当前订单。", 409)
        task["complaintId"] = complaint
    c.data.setdefault("tasks", []).append(task)
    c.event("下发工厂整改单 · " + task_id, instructions, task=task)


def staff_technical_supervisor(policy, actor):
    """Report the dispatcher role even before the first team order exists."""
    if not policy or actor.role != "engineering" or policy.subject != actor.id or actor.team != policy.team:
        return False
    target = Resource(department=policy.department, team=actor.team, company=policy.company, crew=policy.crew)
    return bool(policy.grants("技术交接", "分配", target))


def technical_supervisor(c):
    return (c.actor.role == "engineering" and c.actor.team == c.team
                                 and c.people.get(c.actor.id) == c.actor and fulfillment.department_grants(c, "technicalDispatcher"))


def manages_technical_task(c, task):
    return (c.local and task["type"] == "handoff" and task["state"] in DISPATCH_STATES
            and technical_supervisor(c) and (not task.get("supervisor") or task["supervisor"] == c.actor.id))


def design_candidates(db, actor, people, target, *, costing=False):
    """Use the same verified recipients for costing and order handoffs."""
    # A task-only binding can open assigned order work but not the costing desk.
    resolve = staff_business.workspace_policy if costing else staff_business.read_policy
    sender = getattr(db, "staff_policy", None)
    if not sender and (pid := staff_business.binding(db, actor)):
        sender = resolve(db.staff_database, db, actor, pid, target.company)
        if not sender:
            return
    if sender and (sender.subject != actor.id or sender.team != target.team):
        return
    for person in people:
        if person.id == actor.id or person.team != target.team or person.role != "engineering":
            continue
        binding = staff_business.binding(db, person)
        if binding:
            try:
                policy = resolve(db.staff_database, db, person, binding, target.company)
            except Problem:
                continue
            if not policy:
                continue
            department, crew = policy.units[person.id]
            resource = replace(target, department=department, crew=crew, assigned=(person.id,))
            if not policy.grants("技术交接", "设计", resource):
                continue
            if sender and actor.role == "engineering" and not sender.grants("技术交接", "分配", resource):
                continue
        elif sender:
            continue
        yield person


def technical_designers(c):
    target = Resource(owner=c.owner, team=c.team, company=c.company, project=c.id)
    candidates = [{"id": p.id, "name": p.name} for p in design_candidates(c.db, c.actor, c.people.values(), target)]
    return sorted(candidates, key=lambda person: (person["name"], person["id"]))


def dispatch_technical(c, action, data):
    task = next((item for item in c.data.get("tasks", []) if item["id"] == data.get("ref")), None)
    need(task and manages_technical_task(c, task), "该任务仅可由本组技术主管办理。", 403)
    need(not c.data.get("change"), "订单变更处理中，请稍后办理。", 409)
    note = string(data.get("note"), 1500)
    if action == "acceptTechnical":
        need(task["state"] == "awaitingSupervisor", "技术主管已接收该任务。", 409)
        task.update(state="awaitingAssignment", supervisor=c.actor.id, receivedBySupervisor=c.now)
        c.event("技术主管接收任务 · " + task["id"], note, task=task)
    else:
        need(task["state"] == "awaitingAssignment", "请先接收技术任务。", 409)
        person = required_text(data.get("person"), 100, "技术人员")
        need(any(item["id"] == person for item in technical_designers(c)), "请选择本组具备设计权限的技术人员。", 403)
        drawing_deadline = string(data.get("drawingDeadline"), 30)
        if drawing_deadline:
            try:
                parsed = datetime.fromisoformat(drawing_deadline)
            except ValueError:
                parsed = None
            need(parsed and parsed.tzinfo is None and parsed.isoformat(timespec="minutes") == drawing_deadline,
                 "请填写有效的画图截止时间。")
            need(not task.get("commitmentDue") or parsed.date().isoformat() <= task["commitmentDue"],
                 "画图截止日期不能晚于该产品最近承诺交期。")
            task.update(drawingDeadline=drawing_deadline, deadline=parsed.date().isoformat())
        need(task.get("deadline"), "请填写画图截止时间。")
        task.update(state="waiting", person=person, assignedAt=c.now, assignmentNote=note)
        c.event("分配技术任务 · " + task["id"], c.name(person) + (" · " + note if note else ""), task=task)


def visible_task(c, task):
    if factory_issue(task):
        return visible_factory_task(c, task)
    if task["type"] == "handoff" and task["state"] in DISPATCH_STATES:
        return manages_technical_task(c, task)
    if c.actor.role != "engineering" or c.team != c.actor.team:
        return False
    policy = getattr(c.db, "staff_policy", None)
    if policy:
        target = staff_business.technical_assignment(c, task)
        return bool(target and policy.grants("技术交接", "设计", target))
    return (task["person"] == c.actor.id or task["type"] != "handoff" and not task["person"] and task["state"] == "waiting")


def supervises_task(c, task):
    """Read-only follow-up for the supervisor who actually assigned this handoff."""
    return (c.local and task["type"] == "handoff" and task["state"] not in DISPATCH_STATES
            and bool(task.get("person")) and task.get("supervisor") == c.actor.id and technical_supervisor(c))


def original_drawing_ids(c, task):
    return [f["id"] for f in c.data.get("files", []) if f["id"] in task["files"]
            and f.get("task") == task["id"] and f["category"] == "技术资料" and f.get("by") == "系统"]


def get_task(c, data):
    task = next((t for t in c.data.get("tasks", []) if t["id"] == data.get("ref")), None)
    need(task and (c.sales or visible_task(c, task)), "没有可办理的任务。", 403)
    return task


def progress(c, action, data):
    task = get_task(c, data)
    note = string(data.get("note"), 1500)
    if action == "supplement":
        need(task["state"] == "returned", "当前任务不需要补件。", 409)
        need(note, "请填写补充说明。")
        files = selected_files(c, data)
        if task["type"] == "handoff":
            available = {f["id"] for f in c.data.get("files", []) if f["category"] == "技术资料"
                         and (not f.get("task") or f["task"] == task["id"])}
            need(set(files) <= available, "请仅选择本次交接的技术资料。", 403)
        task["files"] = list(dict.fromkeys(task["files"] + files))
        resume = task.pop("returnState", "active")
        task.update(state=resume, supplement=note)
        title = "补充资料并重提"
    else:
        need(task["state"] == "verify" and (c.actor.id == task["issuer"] or c.reviewer),
             "只有发起人或本组主管可验收该整改。", 403)
        need(note, "请填写验收意见。")
        task["acceptance"] = note
        if action == "verify":
            task.update(state="done", completed=c.now)
            title = "整改验收通过"
        else:
            task["state"] = "active"
            title = "退回整改"
    c.event(title + " · " + task["id"], note, task=task)


def can_answer_questions(c):
    return (c.local and c.editor and c.actor.id == c.assignee and c.permits("订单管理", "编辑"))


def question_can_ask(c, task):
    return (c.local and task["type"] == "handoff" and not c.data.get("change")
            and task["state"] in (*DISPATCH_STATES, "waiting", "active") and visible_task(c, task))


def question_card(c, task, q):
    # Derive actions from the current assignment on every read. Chat membership
    # alone must never grant the right to answer or sign off for another user.
    return dict(q, canAnswer=q["status"] == "sales" and can_answer_questions(c),
                canReview=q["status"] == "review" and c.local and visible_task(c, task))


def project_questions(c, task):
    # Old free-text marks have no post or workflow. Leave their history intact.
    return [question_card(c, task, q) for q in task.get("questions", []) if q.get("id")]


def question_region(c, task, index, region):
    need(type(region) is dict, "框选区域无效。")
    drawing = {"index": index}
    handoff_lines(c, task, [drawing], [f for f in c.data.get("files", []) if f["id"] in task["files"]])
    file_id = uid(region.get("fileId"))
    need(drawing.get("fileId") == file_id, "请选择当前产品的交接原图。", 403)
    page, rotation = region.get("page"), region.get("rotation")
    need(type(page) is int and 1 <= page <= 10000 and type(rotation) is int
         and rotation in (0, 90, 180, 270), "图纸页码或旋转角度无效。")
    x, y, w, h = [region.get(k) for k in ("x", "y", "w", "h")]
    need(all(type(v) in (int, float) and 0 <= v <= 1 for v in (x, y, w, h))
         and w > 0 and h > 0 and x+w <= 1.000001 and y+h <= 1.000001, "请在图纸范围内框选。")
    return dict(fileId=file_id, page=page, rotation=rotation, x=x, y=y, w=w, h=h)


def question_event(c, task, action, data):
    """Append the business event and the room post in the same order transaction."""
    import messages
    need(task["type"] == "handoff" and c.local, "请选择当前技术交接。", 403)
    files = []
    note = string(data.get("note"), 1500)
    if action == "question":
        need(question_can_ask(c, task), "当前任务不能发起疑问。", 403)
        index = data.get("line")
        index = line_index(c, str(index) if type(index) is int else index)
        need(index in task["lines"], "请选择当前任务中的产品。")
        kind, pause = data.get("kind", "info"), data.get("pause", False)
        need(kind in ("config", "drawing", "info") and type(pause) is bool, "请确认疑问类型和暂停选项。")
        need(note, "请填写疑问说明。")
        q = dict(id=str(uuid.uuid4()), task=task["id"], line=index, note=note, author=c.actor.id,
                 by=c.actor.name, at=c.now, status="sales", kind=kind, pause=pause, history=[])
        if "sourcePost" in data:
            q["sourcePost"] = messages.number(data, "sourcePost")
            need(q["sourcePost"], "请选择订单群中的原消息。")
        attachments = data.get("files", [])
        need(isinstance(attachments, list), "请重新选择疑问附图。")
        files.extend(attachments)
        for key in ("current", "expected"):
            if text := string(data.get(key), 200):
                q[key] = text
        if data.get("region") is not None:
            q["region"] = question_region(c, task, index, data["region"])
        if image := string(data.get("screenshot"), 14_000_000):
            need("region" in q, "截图必须关联当前产品的图纸位置。")
            files.append(dict(name="图纸框选" + (".jpg" if image.startswith("/9j/") else ".png"), data=image))
        task.setdefault("questions", []).append(q)
        title = "标记疑问"
    else:
        qid = uid(data.get("question"))
        q = next((item for item in task.get("questions", []) if item.get("id") == qid), None)
        need(q and q["line"] in task["lines"], "找不到本任务的疑问。", 404)
        index = q["line"]
        card = question_card(c, task, q)
        if action == "answerQuestion":
            need(card["canAnswer"], "请由当前销售经办人回复待确认的疑问。", 403)
            need(note, "请填写回复。")
            q.update(status="review", answer=note)
            title = "销售已回复"
        else:
            need(card["canReview"], "请由当前技术经办人复核销售回复。", 403)
            if action == "resolveQuestion":
                q["status"] = "resolved"
                title = "确认解决"
            else:
                need(action == "reopenQuestion" and note, "请填写追问内容。")
                q["status"] = "sales"
                title = "再次提问"
    q["updated"] = c.now
    q["history"].append(dict(event=action, by=c.actor.name, author=c.actor.id, at=c.now, note=note))
    c.event(f"{title} · 第{index + 1}项 {c.lines[index].get('name', '')} · {task['id']}", note, task=task)
    result = messages.order_post(c, task, q, action, files)
    if action == "question" and result:
        q["seq"] = result["seq"]


def return_handoff(c, task, data):
    dispatch = task["state"] in DISPATCH_STATES
    if dispatch:
        need(manages_technical_task(c, task), "仅当前技术主管可办理。", 403)
    else:
        need(task.get("person") == c.actor.id and task["state"] == "active", "请先接收该任务。", 403)
    need(not c.data.get("change"), "订单变更处理中，请稍后办理。", 409)
    note = required_text(data.get("note"), 1500, "退回原因")
    value = data.get("line")
    index = None
    if dispatch or value is not None:
        index = line_index(c, str(value) if type(value) is int else value)
        need(index in task["lines"], "请选择当前任务中的产品。")
    task.update(returnState=task["state"], state="returned", reason=note)
    if index is None:
        task.pop("returnLine", None)
    else:
        task["returnLine"] = index
    title = "退回补资料"
    if index is not None:
        title += f" · 第{index + 1}项 {c.lines[index].get('name', '')}"
    c.event(title + " · " + task["id"], note, task=task)


def handle_engineer(c, action, data):
    task = get_task(c, data)
    need(not (task["type"] == "handoff" and not c.local), "当前订单已离开技术办理阶段。", 409)
    if task["type"] == "handoff":
        if action in ("question", "resolveQuestion", "reopenQuestion"):
            return question_event(c, task, action, data)
        if action == "return":
            return return_handoff(c, task, data)
        need(task["person"] == c.actor.id, "等待技术主管分配任务。", 403)
    note = string(data.get("note"), 1500)
    if action == "take":
        need(task["state"] == "waiting", "任务已被接收，请刷新。", 409)
        task.update(person=c.actor.id, state="active", started=c.now)
        if task["type"] == "handoff":
            if engineering_orders.provision(c, task):
                task["engineeringRequired"] = True
        title = "接收任务"
    else:
        need(task["person"] == c.actor.id and task["state"] == "active", "请先接收该任务。", 403)
        if action == "upload":
            return upload(c, data, task)
        need(action in ("return", "finish") and note, "请填写处理结果或退回原因。")
        if action == "return":
            task.update(state="returned", reason=note)
            title = "退回补资料"
        elif task["type"] == "issue":
            task.update(state="verify", result=note)
            title = "提交整改验收"
        else:
            paused = sorted({q["line"] + 1 for q in task.get("questions", [])
                             if q.get("pause") and q.get("status") != "resolved"})
            need(not paused, "第 " + "、".join(map(str, paused)) + " 项有暂停中的疑问，请先复核解决。", 409)
            engineering_orders.require_submission(c,task)
            task.update(state="done", result=note, completed=c.now)
            if not available_lines(c) and all(t["state"] == "done" for t in c.data["tasks"] if t["type"] == "handoff"):
                c.data["phase"] = "done"
            title = "提交工程成果" if task.get("engineeringSubmission") else "完成技术处理"
    c.event(title + " · " + task["id"], note, task=task)
    if action == "finish" and task["type"] == "handoff" and c.data.get("phase") == "done":
        c.data.pop("technicalApproval", None)
        route_unreviewed_drawings(c)


def sales_tasks(c):
    def projects(t):
        info = engineering_orders.task_info(c, t)
        for project in info.get("projects", []):
            if c.sales and project["revision"] > 1:
                link = engineering_orders.lookup(c.db, project["projectId"])
                if active := applied_configuration(c, link):
                    revision, fields = active
                    project["effective"] = dict(revision=revision, quantity=fields.get("quantity", 1),
                                                **configuration_summary(fields), canCost=can_read_engineering_cost(c))
            if change := project.get("change"):
                change["canDecide"] = engineering_inbox.can_decide(c, t, change)
        return info

    return [{**t, **projects(t), "stateLabel": TASK_STATES[t["state"]],
             **({"questions": [question_card(c, t, q) if q.get("id") else q for q in t["questions"]]}
                if t.get("questions") else {}),
             **({"supervisorName": c.name(t["supervisor"])} if t.get("supervisor") else {}),
             "personName": c.name(t["person"] or t.get("supervisor", "")) or
                           ("工厂待接收队列" if factory_issue(t) else "技术主管")}
            for t in c.data.get("tasks", [])]


HANDOFF_FIELDS = ("series", "model", "width", "height", "depth", "material", "cabinetMaterial", "thickness",
                  "frontDoor", "rearDoor", "doorHinge", "doorLock", "mountMaterial", "finish", "color",
                  "requirements", "drawingNo", "baseHeight", "structure")


def handoff_parts(fields):
    """Use only the approved per-unit installation. Never query today's assortment or return pricing."""
    from ae_kits import KITS, POSTS, RODS, part_name
    from ae_linkage import PROFILE
    from ae_inner_door import CODES as INNER
    from material_standards import AE_LARGE_LOCK, GROUPS
    from decimal import InvalidOperation

    assembly = fields.get("salesAssembly") or {}
    parents = assembly.get("optionParents") or {}
    inner = assembly.get("innerEquipment") or {}
    standard = assembly.get("standard", [])
    selected = [p for group in (fields.get("catalogParts") or {}).values() for p in group]
    # The order inspector sees the signed selection. Do not resolve a historical
    # order against current stock or change its quantities in storage.
    scope = (assembly.get("scope") or "").partition(":")[0]
    ae = scope in ("AE-101", "AE-202")
    picked = {p["id"] for p in selected if p.get("id")}
    owners = {p["id"]: p.get("parentItemId") for p in standard if p.get("id")}
    def follows_selection(key):
        seen = set()
        while key and key not in seen:
            if key in picked:
                return True
            seen.add(key)
            key = owners.get(key) or parents.get(key)
        return False

    rows = [(p, "linked" if p.get("linked") else "standard") for p in standard]
    rows += [(p, "optional") for p in selected]
    if not rows:
        for p in (fields.get("materialBom") or {}).get("rows", []):
            kind = "linked" if p.get("depth") or p.get("source") == "关联" else "standard" if p.get("standard") else "optional"
            rows.append((p, kind))
    names = {p["id"]: p["name"] for p, _ in rows if p.get("id") and p.get("name")}
    by_code = {p["code"]: p["name"] for p, _ in rows if p.get("code") and p.get("name")}
    leaf = names.get(inner.get("parentItemId")) or by_code.get(INNER["leaf"], "内门板")
    kit_codes = {code: key for key in (RODS, POSTS) for code in KITS[key][1]}
    result, groups = [], {}

    def append(p, kind, *, inside=False):
        code, count, unit = p.get("code"), p.get("perUnit"), p.get("unit")
        if count in (None, ""):
            count = p.get("quantity")
        kit = kit_codes.get(code)
        packed = unit == "套" or p.get("kind") == "rods"
        name = p.get("name")
        if kit and not packed:
            name = part_name(code, name)
        if not isinstance(name, str) or not name:
            return
        parent_id = p.get("parentItemId") or parents.get(p.get("id"))
        path = p["path"].rpartition("/")[0] if isinstance(p.get("path"), str) else ""
        parent_id = parent_id or path.rsplit("/", 1)[-1]
        if inside and not parent_id:
            parent_id = inner.get("parentItemId") or ""
        parent = names.get(parent_id, "")
        position = p.get("location") or p.get("position") or ""
        location = ""
        if (inside or p.get("inner") or kit == POSTS or position in ("inner", "内门")
                or parent_id and parent_id == inner.get("parentItemId")):
            location = "内门"
            parent = parent or leaf
        elif kit == RODS or GROUPS.get(code) in ("门锁", "铰链") or position in ("outer", "外门"):
            location = "外门"
            if kit == RODS and not parent_id:
                parent = by_code.get(AE_LARGE_LOCK, "")
        record = dict(name=name, kind=kind, unit=unit if isinstance(unit, str) else "",
                      quantity=count if type(count) in (int, float, str) else None)
        if ae:
            record["included"] = not (inside or kind == "optional" or follows_selection(parent_id)
                                      or kit == POSTS or p.get("inner") or p.get("depth"))
        for key, value in (("parent", parent), ("location", location)):
            if value and isinstance(value, str):
                record[key] = value
        result.append(record)
        if not kit or packed:
            return
        try:
            qty = Decimal(str(count))
        except InvalidOperation:
            return
        if not qty.is_finite() or qty <= 0 or qty != qty.to_integral_value():
            return
        # A BOM path separates installations even when both refer to the same catalogue parent.
        place = "" if position in ("inner", "outer", "内门", "外门") else str(position)
        scope = (kit, kind, parent_id, path, location, place, qty)
        groups.setdefault(scope, {}).setdefault(code, []).append(len(result) - 1)

    for part, kind in rows:
        append(part, kind)
    for part in assembly.get("processes", ()):
        entry = dict(part, location="内门" if part.get("inner") else "外门")
        if ae and part.get("code") == PROFILE["foamRule"]["code"] and part.get("perUnit") is not None:
            entry.update(unit="圈", perUnit=2 if scope == "AE-202" and not part.get("inner") else 1)
        append(entry, "linked" if part.get("inner") else "standard")
    mount = PROFILE["mountPlateRule"]
    if (ae and (fields.get("mountMaterial") or (fields.get("sheetStock") or {}).get("mount"))
            and not {mount["code"], PROFILE["structure"]["studRule"]["host"]}.intersection(by_code)):
        result.append(dict(name=mount["name"], kind="standard", unit="块", quantity=1, location="柜体", included=True))
    # New snapshots carry presentation rows. The legacy hardware array mirrors the same leaf.
    for part in inner.get("rows", assembly.get("innerHardware", [])):
        append(part, "linked", inside=True)
    for (kit, *_), members in groups.items():
        title, codes = KITS[kit]
        if all(len(members.get(code, ())) == 1 for code in codes):
            first, second = sorted(members[code][0] for code in codes)
            result[first].update(name=title, unit="套")
            result[second] = None
    return [entry for entry in result if entry is not None]


def applied_configuration(c, link):
    """Overlay only a released order model. Signed sales lines remain immutable."""
    if link["version"] != c.version_id or link["company"] != c.company or link["number"] != c.id:
        return None
    approved = json.loads(c.approved or "{}")
    original = approved_lines(c, approved).get(link["line"]) or {}
    if original.get("lineId") != link["source"]:
        return None
    # A subsequent drawing-only revision inherits the last approved physical selection.
    row = c.db.execute("""
        SELECT p.revision, json_extract(p.payload,'$._orderSelection') AS selection
          FROM engineering_project_previews p
         WHERE p.task_id=? AND p.state='ready' AND p.revision>1
           AND EXISTS (SELECT 1 FROM order_engineering_events e
                 JOIN engineering_project_previews a ON a.task_id=e.project
                      AND a.revision>e.revision AND a.revision<=p.revision AND a.state='ready'
                      AND json_extract(a.payload,'$.draftVersion')=json_extract(e.detail,'$.version')
                WHERE e.project=p.task_id AND e.action='change' AND json_extract(e.detail,'$.state')='approved')
         ORDER BY p.revision DESC LIMIT 1""", (link["project"],)).fetchone()
    if not row or not row["selection"]:
        return None
    source = next((s["fields"] for s in approved.get("selection", ()) if s.get("key")==link["source"]), None)
    if not source:
        return None
    fields = dict(source)
    for key in ("innerEquipment", "materialBom", "salesAssembly", "catalogParts", "doorLock"):
        fields.pop(key, None)
    fields.update(json.loads(row["selection"]))
    return row["revision"], fields


def can_read_engineering_cost(c):
    return bool(c.editor and (c.actor.role == "admin" or c.actor.id in (c.assignee, c.owner))
                and c.permits("订单管理", "编辑"))


def engineering_cost(db, company, actor, args):
    import engineering_order_cost
    pid = args["engineeringCost"][0]
    link = engineering_orders.lookup(db, pid)
    need(link and link["company"] == company and actor.role in SALES, "找不到可访问的订单工程。", 403)
    c = load(db, company, actor, link["number"])
    need(can_read_engineering_cost(c), "无权核对该订单成本。", 403)
    active = applied_configuration(c, link)
    need(active and args.get("revision") == [str(active[0])], "修订已变化，请刷新订单。", 409)
    revision, fields = active
    row = db.execute("""SELECT payload FROM engineering_project_previews
                       WHERE task_id=? AND revision=? AND state='ready'""", (pid, revision)).fetchone()
    return engineering_order_cost.breakdown(db, company, link, revision, json.loads(row[0]), fields)


def configuration_summary(fields):
    config = {k: fields[k] for k in HANDOFF_FIELDS
              if type(fields.get(k)) in (str, int, float) and fields[k] != ""}
    import ae_sales
    assembly = fields.get("salesAssembly") or {}
    position = assembly.get("stayPosition") or ae_sales.saved_stay(fields, assembly.get("scope"))
    where = ae_sales.stay_label(position)
    if where:
        config["stayPosition"] = where
    return dict(config=config, parts=handoff_parts(fields))


def handoff_lines(c, task, lines, files):
    approved = json.loads(c.approved or "{}")
    originals = approved_lines(c, approved)
    selections = {item["key"]: item.get("fields") or {} for item in approved.get("selection", []) if item.get("key")}
    projects = {l["line"]: l for l in engineering_orders.links(c, task)}
    for line in lines:
        original = originals.get(line["index"])
        if not original or not original.get("lineId"):
            continue
        key = original["lineId"]
        if fields := selections.get(key):
            link = projects.get(line["index"])
            if link and (active := applied_configuration(c, link)):
                line["engineeringRevision"], fields = active
            line.update(configuration_summary(fields))
        # The quote file id is not an order download token. Pre-linkage handoffs
        # may only fall back to an unambiguous system copy in this very task.
        if original.get("fileId"):
            matches = [f for f in files if f.get("task") == task["id"] and f.get("by") == "系统"
                       and (f.get("sourceLine") == key if f.get("sourceLine") else
                            f["name"] == original.get("drawing") and f.get("revision") == original.get("revision"))]
            if len(matches) == 1:
                line["fileId"] = matches[0]["id"]


def technical_changes(c, task):
    """Expose only approved engineering facts, never the reason text or commercial changes."""
    changes = []
    for row in c.data.get("changeHistory", []):
        key, line = row.get("key"), row.get("line")
        if key not in ("due", "technicalNotes", "packaging", "quantity", "specification", "drawing"):
            continue
        if line is not None and line not in task["lines"]:
            continue
        if row.get("result") not in ("变更已生效", "变更已核准 · 待业务系统执行"):
            continue
        for label, before, after in row.get("changes", []):
            changes.append(dict(line=line, label=label, before=before, after=after,
                                pending=bool(row.get("external")), at=row.get("at")))
    return changes


def task_record(c, task, include_customer=False):
    lines = [{k: line.get(k) for k in ("name", "specification", "quantity", "unit", "drawingVersion", "material", "color")}
             | {"index": i} for i, line in enumerate(c.lines) if i in task["lines"]]
    files = [f for f in c.data.get("files", []) if f["id"] in task["files"]]
    result = {"id": c.id, "name": c.values.get("name"), "customer": c.values.get("customer") if include_customer else "",
              "due": c.values.get("due"), "lines": lines, "task": task,
              "work": {"actor": c.actor.id, "version": c.version, "files": files,
                       "events": [e for e in c.data.get("events", []) if e.get("task") == task["id"]]}}
    if include_customer and task["type"] == "handoff" and c.actor.role == "engineering":
        seller = c.people.get(c.assignee) or c.people.get(c.owner)
        result["salesperson"] = seller.name if seller else ""
        if c.quote_code and c.quote_number:
            result.update(quoteCode=c.quote_code, quoteVersion="V" + str(c.quote_number))
        if changes := technical_changes(c, task):
            result["technicalChanges"] = changes
        if "technicalNotes" in c.data.get("fields", {}):
            result["task"] = dict(task, requirements=c.values.get("technicalNotes", ""))
        handoff_lines(c, task, lines, files)
    return result


def factory_inbox(db, company, actor):
    people = roster(db)
    results = []
    pool = None
    for row in db.execute(SOURCE + f" AND {ORDER_TEAM}=? AND json_array_length(w.document, '$.tasks') > 0", (company, actor.team)):
        c = Order(db, company, actor, row, people)
        if pool is None:
            pool = factory_people(c)
        results.extend(task_record(c, task) for task in sales_tasks(c) if visible_factory_task(c, task, pool))
    return {"items": sorted(results, key=lambda row: (row["task"]["deadline"], row["id"], row["task"]["id"]))}


def technical_report(db, company, actor):
    need(actor.role == "engineering", "请使用技术岗位查看出图报表。", 403)
    people = roster(db)
    policy = getattr(db, "staff_policy", None)
    orders = []
    supervisor = False
    for row in technical_cases(db, company, actor):
        c = Order(db, company, actor, row, people)
        if c.source["cancelled"]:
            continue
        manages = technical_supervisor(c)
        supervisor = supervisor or manages
        for task in sales_tasks(c):
            if task["type"] != "handoff":
                continue
            person = task["person"]
            managed = manages and (not policy or not person or
                                    fulfillment.drawing_grant(c, "technicalDispatcher", person))
            if not (managed or person == actor.id and visible_task(c, task)):
                continue
            approval = c.data.get("technicalApproval", {})
            state = ("待图纸审核" if task["state"] == "done" and approval.get("state") == "pending"
                     else "图纸已审核" if task["state"] == "done" and approval.get("state") == "approved"
                     else task["stateLabel"])
            orders.append({"order": c.id, "name": c.values.get("name", ""), "state": state,
                           "person": task["personName"], "deadline": task.get("drawingDeadline") or task["deadline"],
                           "finished": task.get("completed", "") if task["state"] == "done" else "",
                           "task": task["id"]})
    supervisor = supervisor or staff_technical_supervisor(policy, actor)
    return {"supervisor": supervisor, "items": sorted(orders, key=lambda item: (not bool(item["deadline"]),
                                                                              item["deadline"], item["order"]))}


def inbox(db, company, actor):
    need(actor.role == "engineering", "请使用技术岗位查看任务。", 403)
    people = roster(db)
    results = []
    supervising = []
    policy = getattr(db, "staff_policy", None)
    supervisor = (staff_technical_supervisor(policy, actor) if policy else
                  actor.username in getattr(db, "preview_fulfillment", {}).get("technicalDispatcher", ()))
    designers = None
    for row in technical_cases(db, company, actor):
        c = Order(db, company, actor, row, people)
        if not supervisor:
            supervisor = technical_supervisor(c)
        review = c.local and c.phase == "technicalReview" and "approveDrawings" in fulfillment.actions(c)
        allowed_files = {f["id"] for f in fulfillment.production_files(c)} if review else set()
        for task in sales_tasks(c):
            if (not c.active and c.source.get("stage") == "closed" and not c.source["cancelled"]
                    and task["type"] == "handoff" and task["state"] == "done" and task.get("person")
                    and (visible_task(c, task) or task.get("supervisor") == actor.id and technical_supervisor(c))):
                originals = original_drawing_ids(c, task)
                if originals:
                    archive = dict(task, superviseOnly=True, files=originals, projects=[])
                    supervising.append(dict(task_record(c, archive, include_customer=True),
                                            superviseOnly=True, archived=True))
                continue
            if factory_issue(task) or (not c.active and task["type"] != "issue"):
                continue
            if review and task["type"] == "handoff" and task["state"] == "done":
                task = dict(task, reviewOnly=True, files=[key for key in task["files"] if key in allowed_files])
            elif not visible_task(c, task):
                if supervises_task(c, task):
                    watched = dict(task, superviseOnly=True, files=original_drawing_ids(c, task))
                    supervising.append(dict(task_record(c, watched, include_customer=True), superviseOnly=True))
                continue
            if designers is None and task["state"] == "awaitingAssignment":
                designers = technical_designers(c)
            results.append(task_record(c, task, include_customer=True))
    return {"items": sorted(results, key=lambda row: (row["task"]["deadline"], row["id"])),
            "supervisor": supervisor, "designers": designers, "supervising": supervising}


def technical_cases(db, company, actor):
    source = SOURCE + " AND w.number IS NOT NULL"
    return db.execute(source + f" AND {ORDER_TEAM}=?", (company, actor.team))

CATEGORIES = ("客户资料", "合同资料", "技术资料", "交付资料", "整改资料", "其他附件")
TYPES = {".pdf": ("application/pdf", b"%PDF-"), ".jpg": ("image/jpeg", b"\xff\xd8\xff"),
         ".jpeg": ("image/jpeg", b"\xff\xd8\xff"), ".png": ("image/png", b"\x89PNG\r\n\x1a\n")}


def upload(c, data, task=None):
    category = string(data.get("category"), 20)
    need(category in CATEGORIES, "请选择附件类型。")
    if task:
        need(category == ("整改资料" if task["type"] == "issue" else "技术资料"), "请选择对应任务的资料类型。")
    elif category == "技术资料":
        need(c.phase != "review", "审核中的订单技术资料已锁定。", 409)
        c.data.pop("reviewHash", None)
    name = required_text(data.get("filename"), 150, "文件名")
    need(not any(ch in name for ch in "/\\:") and all(ord(ch) >= 32 for ch in name), "文件名无效。")
    extension = PurePath(name).suffix.lower()
    need(extension in TYPES or extension in (".docx", ".xlsx", ".dxf", ".dwg", ".step", ".stp", ".zip", ".txt"),
         "此文件类型暂不支持。")
    try:
        content = base64.b64decode(string(data.get("content"), 15_000_000), validate=True)
    except (ValueError, binascii.Error):
        need(False, "文件数据无效。")
    need(0 < len(content) <= 10 * 1024 * 1024, "文件不能为空或超过 10 MB。")
    mime, signature = TYPES.get(extension, ("application/octet-stream", b""))
    need(content.startswith(signature), "文件内容与扩展名不符。")
    key = task["id"] if task else ""
    files = c.data.setdefault("files", [])
    versions = [f for f in files if f["name"].casefold() == name.casefold()
                and f["category"] == category and f.get("task", "") == key]
    checksum = hashlib.sha256(content).hexdigest()
    if versions:
        prior = versions[-1]
        need(prior["digest"] != checksum, "与当前版本内容相同，无需重复上传。")
        prior["current"] = False
    file_id = str(uuid.uuid4())
    record = {"id": file_id, "name": name, "category": category, "at": c.now, "by": c.actor.name,
              "size": len(content), "version": len(versions)+1, "current": True, "digest": checksum,
              "task": key, "preview": extension in TYPES}
    if isinstance(c, customer_complaints.Case):
        c.store_file(file_id, name, mime, content)
    else:
        if category in ("技术资料", "整改资料"):
            content = workspace_assets.save(c.db, "order_files", content, name)
        c.db.execute("INSERT INTO order_files VALUES(?,?,?,?,?,?)", (c.company, c.id, file_id, name, mime, content))
    files.append(record)
    if task:
        task["files"].append(file_id)
    c.event("上传" + category, name + " · V" + str(record["version"]), task=task, flow=False)
    return file_id


def download(db, company, actor, file_id):
    ref = (company, uid(file_id))
    row = db.execute("SELECT number FROM order_files WHERE company=? AND id=?", ref).fetchone()
    if not row:
        customer_file = customer_complaints.find_file(db, company, actor, ref[1])
        need(customer_file, "找不到该附件。", 404)
        return customer_file
    source = db.execute(SOURCE + " AND o.id=?", (company, row[0])).fetchone()
    need(source, "找不到可访问的附件。", 404)
    c = Order(db, company, actor, source, roster(db))
    verifying = any(fulfillment.is_verifier(c, record) and
                    (record.get("file") == file_id or file_id in record.get("evidence", []))
                    for record in c.data.get("cases", []))
    # A linked salesperson needs the handoff drawing to verify a question.
    # Do not open the rest of the order file store to a task-only login.
    assigned_original = drawing_threads.order_access(c, file_id)
    need(not c.source["cancelled"] and
         (verifying or c.sales and not getattr(db, "staff_policy", None) or
          assigned_original or
          any(file["id"] == file_id for file in fulfillment.production_files(c)) or
          any((c.active or t["type"] == "issue") and visible_task(c, t) and file_id in t["files"]
              for t in c.data.get("tasks", []))), "找不到可访问的附件。", 404)
    return tuple(db.execute("SELECT name,content,mime FROM order_files WHERE company=? AND id=?", ref).fetchone())


def collaboration(c, action, data):
    if action == "mark":
        c.data.setdefault("read", {})[c.actor.id] = c.now
        return
    if action == "upload":
        return upload(c, data)
    text = required_text(data.get("note"), 1500, "评论内容")
    line = line_index(c, data["line"]) if data.get("line") else None
    users = {p.id for p in c.people.values() if p.role in SALES and (p.id == c.owner
             or c.data.get("assignee") == p.id or p.review_quotes and p.team == c.team)}
    mention = string(data.get("mention"), 100)
    parent = string(data.get("ref"), 100)
    need(not mention or mention in users, "仅可提醒有本单权限的人员。", 403)
    comments = c.data.setdefault("comments", [])
    reply = next((x for x in comments if x["id"] == parent), None)
    need(not parent or reply, "原评论不存在。", 404)
    attached = upload(c, {**data, "category": "其他附件"}) if data.get("filename") else None
    recipients = {mention, reply["actor"] if reply else None} - {"", None, c.actor.id}
    comments.insert(0, {"id": data["nonce"], "at": c.now, "actor": c.actor.id, "name": c.actor.name,
                        "text": text, "line": line, "parent": parent, "attachment": attached,
                        "mention": c.name(mention), "recipients": sorted(recipients)})
    c.event("回复评论" if reply else "发表评论", flow=False)

def unread(c):
    last = c.data.get("read", {}).get(c.actor.id, "")
    return [item for item in c.data.get("comments", []) if c.actor.id in item["recipients"] and item["at"] > last]


def sales_todos(c):
    w = c.data
    todos = []

    def add(key, label, owner, note="", deadline="", *, approval=False, at=None):
        todos.append({"key": key, "label": label, "person": owner, "personName": c.name(owner),
                      "note": note, "deadline": deadline, "approval": approval,
                      "at": at or (w.get("events") or [{}])[0].get("at")})

    if unread(c):
        message = unread(c)[0]
        add("comments", "评论提醒", c.actor.id, message["name"] + " · " + message["text"], at=message["at"])
    if not c.editor:
        return todos
    actions = sales_actions(c)
    if c.active and (w.get("change") or c.phase == "review"):
        mine = "review" in actions or "decide" in actions
        title = "订单变更审批" if w.get("change") else "订单审核"
        add("review", title if mine else "待主管审核", c.actor.id if mine else "销售主管",
            w.get("change", {}).get("note", ""), c.values.get("deadline"), approval=mine)
    elif c.local and c.phase in ("draft", "returned"):
        label = "评审退回" if c.phase == "returned" else draft_node(c)
        add("order", label, c.assignee, w.get("reason", ""), c.values.get("deadline"))
    if c.active and c.reviewer and not c.source.get("currentOwner") and not w.get("assignee") and not w.get("phase") and not w.get("change"):
        add("assign", "待分配经办人", c.actor.id, "请确认销售经办人")
    for task in sales_tasks(c):
        if task["state"] in (*DISPATCH_STATES, "done") or not c.active and not factory_issue(task):
            continue
        factory = factory_issue(task)
        if factory and task["state"] in ("waiting", "active") and visible_factory_task(c, task):
            continue
        owner = task["person"] or ("工厂" if factory else "技术组")
        label = task["title"] + " · " + task["stateLabel"]
        note = task["instructions"]
        if task["state"] == "verify":
            owner = task["issuer"]
            note = task["result"]
        elif task["state"] == "returned":
            owner = c.assignee
            note = task["reason"]
        if task["deadline"] and task["deadline"] < today():
            label = "超期 · " + label
        add(task["id"], label, owner, note, task["deadline"], at=task["updated"])
    return todos
