"""Project conversations use live source visibility. Never copy a sales document into chat."""
import json
from types import SimpleNamespace
from urllib.parse import urlencode

import fulfillment
import engineering_inbox
import order_work
import staff_business
from workspace_common import Problem

TYPES = {"order": "订单", "quote": "报价", "handoff": "技术交接", "exception": "生产异常"}
PAGE = "/project-workbench.html?"


def room_tasks(case):
    """Participation in the official room is derived from the handoff, never a chat invite."""
    if not case.team or case.team != case.actor.team or not case.active:
        return []
    tasks = [t for t in case.data.get("tasks", []) if t["type"] == "handoff"]
    if not tasks:
        return []
    if case.sales:
        if case.actor.id == case.assignee:
            return tasks
        # Include a sales approver only for an actual pending review they can perform.
        if case.actor.role == "sales" and case.reviewer:
            if (case.phase == "review" or case.data.get("change")) and (
                    {"decide", "review"}.intersection(order_work.sales_actions(case))):
                return tasks
            return engineering_inbox.review_tasks(case,tasks)
        return []
    if case.actor.role != "engineering":
        return []
    return [t for t in tasks if order_work.visible_task(case, t) or order_work.supervises_task(case, t) or (
        t["state"] == "returned" and t.get("returnState") in order_work.DISPATCH_STATES
        and (not t.get("supervisor") or t["supervisor"] == case.actor.id)
        and order_work.technical_supervisor(case))]


def room_card(case, source, people, policies):
    """Project a different set of products for each participant in a split order."""
    tasks = room_tasks(case)
    if not tasks:
        return None
    eligible = [case.actor.id]
    for person in people.values():
        if person.id == case.actor.id or person.team != case.team:
            continue
        if person.role != "engineering" and person.id != case.assignee and not (
                person.role == "sales" and person.review_quotes and
                (case.phase in ("review","working") or case.data.get("change"))):
            continue
        # Never apply the caller's department/crew permissions to another member.
        if person.id not in policies:
            employee = staff_business.binding(case.db, person)
            if employee:
                try:
                    policy = staff_business.workspace_policy(case.db.staff_database, case.db, person,
                                                             employee, case.company)
                except Problem:
                    policy = None
                policies[person.id] = policy or False
            else:
                policies[person.id] = None
        if policies[person.id] is False:
            continue
        scope = SimpleNamespace(staff_policy=policies[person.id], execute=case.db.execute,
                                preview_fulfillment=getattr(case.db, "preview_fulfillment", {}))
        other = order_work.Order(scope, case.company, person, source, people)
        if room_tasks(other):
            eligible.append(person.id)
    lines, questions = [], []
    for task in tasks:
        ask = order_work.question_can_ask(case, task)
        items = [{"index": i} for i in task["lines"] if 0 <= i < len(case.lines)]
        files = [f for f in case.data.get("files", []) if f["id"] in task["files"]]
        order_work.handoff_lines(case, task, items, files)
        for item in items:
            i = item["index"]
            line = case.lines[i]
            row = dict(task=task["id"], line=i, name=line.get("name", ""),
                       specification=line.get("specification", ""), ask=ask)
            config = item.get("config") or {}
            dimensions = [config.get(k) for k in ("width", "height", "depth")]
            if all(dimensions):
                row["specification"] = " × ".join(map(str, dimensions)) + " mm"
            if item.get("fileId"):
                row["fileId"] = item["fileId"]
            lock = next((p["name"] for p in item.get("parts", []) if p.get("location") == "外门"
                         and "锁" in p["name"] and "锁杆" not in p["name"]), None)
            if lock:
                row["lock"] = lock
            lines.append(row)
        questions.extend(q for q in order_work.project_questions(case, task) if q["line"] in task["lines"])
    params = {"project": case.id} if case.sales else {
        "view": "dashboard", "workItem": case.id, "workTask": tasks[0]["id"]}
    status = (order_work.TASK_STATES.get(tasks[0]["state"]) if len(tasks) == 1 else None)
    return dict(kind="order", ref=case.id, task="", number=case.id, label="订单",
                title=case.values.get("customer") or case.values.get("name") or case.id,
                status=status or order_work.NODES.get(case.phase, "在办"), href=PAGE + urlencode(params),
                eligible=eligible, orderRoom=True, version=case.version,
                salesName=case.name(case.assignee), lines=lines, questions=questions,
                changes=engineering_inbox.cards(case, tasks))


def order_access(case, kind, task):
    """Use the source projections. An open task queue does not grant chat access."""
    actor = case.actor
    if not case.active or kind == "exception" and not case.data.get("production"):
        return None
    if case.sales:
        params = {"project": case.id}
        if kind != "order":
            params["orderTask"] = "execution.production" if kind == "exception" else task["id"]
        return PAGE + urlencode(params)
    if (kind != "handoff" and case.data.get("production") and not fulfillment.shipping_complete(case)
            and fulfillment.member(case)):
        view = "dashboard" if actor.role == "engineering" else "order-delivery"
        return PAGE + urlencode({"view": view, "workItem": case.id, "workQueue": "production"})
    if actor.role == "engineering" and kind != "exception":
        for record in ([task] if task else case.data.get("tasks", [])):
            if record.get("person") == actor.id and order_work.visible_task(case, record):
                return PAGE + urlencode({"view": "dashboard", "workItem": case.id, "workTask": record["id"]})
    return None


def order_topic(case, kind, task, cases):
    href = order_access(case, kind, task)
    if not href:
        return None
    eligible = [pid for pid, other in cases.items() if order_access(other, kind, task)]
    status = order_work.NODES.get(case.phase, "在办")
    if task:
        status = order_work.TASK_STATES.get(task["state"], "交接中")
    elif case.data.get("production"):
        state = case.data["production"].get("state")
        status = {"waiting":"待接收", "working":"生产中", "quality":"待质检", "qualified":"质检通过"}.get(state, "履约中")
        if case.data["production"].get("reworkNote") and state == "working":
            status = "返工中"
    return dict(kind=kind, ref=case.id, task=task["id"] if task else "", number=case.id,
                label=TYPES[kind], title=(task["title"] if task else case.values.get("name")) or case.id,
                status=status, href=href, eligible=eligible)


def quote_topics(db, company, roster, actor, ref):
    if actor.role not in order_work.SALES:
        return
    sql = """SELECT q.code,q.id,q.owner,g.team,q.header,s.state,
       (SELECT v.number FROM quote_versions v WHERE v.quote_id=q.id AND v.company=q.company
        ORDER BY v.number DESC LIMIT 1) AS version
       FROM quotes q LEFT JOIN office_quote_teams g ON g.quote_id=q.id
       LEFT JOIN quote_ledger_states s ON s.quote_id=q.id
       WHERE q.company=? AND COALESCE(s.state,'active')!='trash'"""
    if ref:
        sql += " AND q.id=?"
    for row in db.execute(sql+" ORDER BY q.rowid DESC", (company, ref) if ref else (company,)):
        eligible = [p.id for p in roster.values() if p.role == "admin" or p.role == "sales" and
                    (p.id == row["owner"] or p.review_quotes and p.team == row["team"])]
        if actor.id not in eligible:
            continue
        params = dict(role="sales", quote=row["code"], rid=row["id"], task="current")
        if row["owner"] != actor.id or row["state"] == "archived":
            params = dict(view="dashboard", quoteDetail=row["id"])
        elif row["version"]:
            params["version"] = "V" + str(row["version"])
        yield dict(kind="quote", ref=row["id"], task="", number=row["code"], label=TYPES["quote"],
                   title=json.loads(row["header"]).get("subject") or "销售报价",
                   status="已归档" if row["state"] == "archived" else "已批准" if row["version"] else "报价中",
                   eligible=eligible, href=PAGE + urlencode(params))


def topics(db, company, actor, roster, kind="", ref="", task_id=""):
    if kind != "quote":
        sql = order_work.SOURCE + (" AND o.id=?" if ref else "") + " ORDER BY o.confirmed_at DESC"
        for row in db.execute(sql, (company, ref) if ref else (company,)):
            cases = {k:order_work.Order(db, company, p, row, roster) for k,p in roster.items()}
            case = cases[actor.id]
            linked = room_tasks(case) if not kind else []
            for k in ("order", "handoff", "exception"):
                if kind and kind != k:
                    continue
                for task in case.data.get("tasks", []) if k == "handoff" else [None]:
                    if task_id != "" and (not task or task["id"] != task_id):
                        continue
                    card = order_topic(case, k, task, cases)
                    if linked and (k == "order" or (k == "handoff" and task in linked)):
                        if not card:
                            # A dispatcher may open this official room before accepting.
                            # Do not make that dispatcher eligible for older private groups.
                            card = dict(kind=k, ref=case.id, task=task["id"] if task else "",
                                        number=case.id, label=TYPES[k], title=task["title"] if task else case.id,
                                        status=order_work.TASK_STATES.get((task or linked[0])["state"], "交接中"),
                                        href=PAGE + urlencode({"view":"dashboard","workItem":case.id,
                                                               "workTask":(task or linked[0])["id"]}), eligible=[])
                        card["autoOrder"] = True
                    if card:
                        yield card
    if kind in ("", "quote"):
        yield from quote_topics(db, company, roster, actor, ref)


def lookup(db, company, actor, roster, kind, ref, task):
    if kind not in TYPES or not ref or (kind == "handoff") != bool(task):
        return None
    return next(topics(db, company, actor, roster, kind, ref, task), None)
