"""Project conversations use live source visibility. Never copy a sales document into chat."""
import json
from urllib.parse import urlencode

import fulfillment
import order_work

TYPES = {"order": "订单", "quote": "报价", "handoff": "技术交接", "exception": "生产异常"}
PAGE = "/project-workbench.html?"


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
    if (kind != "handoff" and case.data.get("production") and not case.data.get("delivered")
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
            # The sales editor resolves only the current user's active documents.
            params = dict(role="sales", scope="all" if actor.can_review_quotes else "mine", ledgerQuote=row["id"])
            if row["state"] == "archived":
                params["quoteView"] = "archived"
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
            for k in ("order", "handoff", "exception"):
                if kind and kind != k:
                    continue
                for task in case.data.get("tasks", []) if k == "handoff" else [None]:
                    if task_id != "" and (not task or task["id"] != task_id):
                        continue
                    card = order_topic(case, k, task, cases)
                    if card:
                        yield card
    if kind in ("", "quote"):
        yield from quote_topics(db, company, roster, actor, ref)


def lookup(db, company, actor, roster, kind, ref, task):
    if kind not in TYPES or not ref or (kind == "handoff") != bool(task):
        return None
    return next(topics(db, company, actor, roster, kind, ref, task), None)
