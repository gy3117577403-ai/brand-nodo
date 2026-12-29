"""One engineering change history, projected into the order, its room and the sales inbox."""
import json
import uuid

import engineering_orders as orders
from workspace_common import need, string


def impacts(data):
    values = data.get("impacts", [])
    need(type(values) is list and len(values) <= 3 and all(k in ("price", "due", "agreement") for k in values),
         "请核对变更影响范围。")
    return list(dict.fromkeys(values))


def can_decide(c, task, item):
    import order_work
    if not item or item["state"] != "pending" or not orders.active(c, task):
        return False
    if item.get("stage") == "supervisor":
        author = item.get("salesBy")
        if not (author and c.actor.role == "sales" and c.reviewer and c.actor.id not in (author, c.assignee)
                and c.permits("订单管理", "审批", author)):
            return False
        # Bound salespeople have a verified reporting line. A legacy group
        # reviewer must not step in for their supervisor just by sharing a team.
        bound = c.db.execute("SELECT 1 FROM office_staff_bindings WHERE account_id=?", (author,)).fetchone()
        policy = getattr(c.db, "staff_policy", None)
        return not bound or author in getattr(policy, "credit_reports", {})
    return order_work.can_answer_questions(c)


def pending(c):
    if not (c.sales and c.local and c.phase == "working" and not c.data.get("change")):
        return False
    for task in c.data.get("tasks", []):
        if task["type"] != "handoff" or task["state"] != "active":
            continue
        for link in orders.links(c, task):
            item = orders.change(c.db, link["project"])
            if can_decide(c, task, item):
                return True
    return False


def review_tasks(c, tasks):
    if c.phase != "working" or c.data.get("change"):
        return []
    result = []
    for task in tasks:
        lines = [r["line"] for r in orders.links(c,task) if r["line"] in task["lines"]
                 and can_decide(c,task,orders.change(c.db,r["project"]))]
        if lines:
            result.append(dict(task,lines=lines))
    return result


def cards(c, tasks):
    # Each participant only sees their own live handoff lines. Historical cards
    # keep their outcome and never acquire actions from a later submission.
    result = []
    for task in tasks:
        for link in orders.links(c, task):
            if link["line"] not in task["lines"]:
                continue
            pid = link["project"]
            latest = orders.change(c.db, pid)
            if not latest:
                continue
            history = {}
            for row in c.db.execute("""SELECT detail FROM order_engineering_events
                    WHERE project=? AND action='change' ORDER BY seq""", (pid,)):
                item = json.loads(row[0])
                if item.get("id"):
                    history[item["id"]] = item
            for key, item in history.items():
                current = key == latest.get("id")
                if current:
                    item = latest
                elif item["state"] == "approved":
                    # A subsequent submission supersedes the dynamic status
                    # returned by orders.change; match the earlier draft only.
                    ready = c.db.execute("""SELECT min(revision) FROM engineering_project_previews
                            WHERE task_id=? AND state='ready' AND revision>?
                            AND json_extract(payload,'$.draftVersion')=?""",
                            (pid,item["revision"],item["version"])).fetchone()[0]
                    if ready is not None:
                        item.update(state="applied",appliedRevision=ready)
                # Do not forward internal costs or commercial documents into chat.
                card = {k:item[k] for k in ("id","stage","state","revision","version","at","summary","reason",
                        "author","note","reviewer","impacts","salesName","salesNote","appliedRevision","withdrawn",
                        "question","sourcePost","seq") if k in item}
                if current and item["state"] == "approved":
                    preview = orders.latest(c.db, pid)
                    card["failed"] = bool(not link["pending"] and
                                          (link["error"] or preview and preview["state"] == "failed"))
                result.append(dict(card, task=task["id"], line=link["line"], projectId=pid,
                                   canDecide=current and can_decide(c, task, item),
                                   canModel=task.get("person") == c.actor.id and c.actor.role == "engineering"))
    return result


def post(c, task, link, item, label, *, submission=False, attachment=None):
    import messages
    box = messages.Inbox(c.db, c.company, c.actor)
    rid = box.orderRoom({"ref": c.id})["room"]
    room = box.room(rid)
    target = [task.get("person"), c.assignee]
    if item["state"] == "pending" and item.get("stage") == "supervisor":
        target = [p for p in room["members"] if c.people.get(p) and c.people[p].role == "sales"
                  and c.people[p].review_quotes and p != c.assignee]
        need(target, "当前订单没有可复核的销售主管，请核对审批权限。", 409)
    mentions = [p for p in target if p != c.actor.id and p in room["members"]]
    line = link["line"]
    message = dict(room=rid, text=f"{label} · 第 {line+1} 项 {c.lines[line].get('name','')}",
                   nonce=str(uuid.uuid4()), context=dict(task=task["id"], line=line), mentions=mentions)
    source = item.get("sourcePost" if submission else "seq")
    if source:
        message["parent"] = source
    if attachment is not None:
        message["files"] = [attachment]
    sent = box.send(message, event="engineering:" + item["id"])
    c.db.order_message_members = box.notify
    if submission:
        item["seq"] = sent["seq"]


def submit(c, task, link, revision, row, summary, reason, data, extra=None):
    import messages
    import order_work
    item = dict(extra or {})
    item.update(id=str(uuid.uuid4()), stage="sales", state="pending", summary=summary, reason=reason,
                at=c.now, version=row["draft_version"], revision=revision, author=c.actor.name, impacts=impacts(data))
    if data.get("question") is not None:
        q = next((q for q in task.get("questions", []) if q.get("id") == data["question"]
                  and q["line"] == link["line"] and q.get("seq")), None)
        need(q, "请关联当前产品的疑问。", 403)
        item.update(question=q["id"], sourcePost=q["seq"])
    if data.get("sourcePost") is not None:
        source = messages.number(data, "sourcePost")
        need(source and source == item.get("sourcePost", source), "请核对变更依据。")
        item["sourcePost"] = source
    post(c, task, link, item, "工程变更待销售确认", submission=True, attachment=data.get("attachment"))
    orders.record(c, link["project"], revision, "change", item)
    c.event(f"申请工程变更 · 第 {link['line']+1} 项", reason, task=task)
    order_work.save_case(c)


def withdraw(c, task, link, edit):
    import order_work
    edit.update(state="returned", withdrawn=True, at=c.now, note="技术已撤回")
    if edit.get("id"):
        post(c, task, link, edit, "工程变更已撤回")
    orders.record(c, link["project"], edit["revision"], "change", edit)
    c.event(f"撤回工程变更 · 第 {link['line']+1} 项", "", task=task)
    order_work.save_case(c)


def decide(c, task, data):
    pid = data.get("projectId")
    link = next((r for r in orders.links(c,task) if r["project"] == pid), None)
    need(link and link["line"] in task["lines"] and link["version"] == c.version_id,
         "该工程不属于本次技术任务。", 403)
    item = orders.change(c.db,pid)
    need(can_decide(c,task,item), "当前变更已处理或不在你的审批范围。", 403)
    stage = item.get("stage", "sales")
    need(data.get("changeId") == item.get("id") and data.get("stage", "sales") == stage,
         "审批轮次已变化，请查看最新申请。", 409)
    project = orders.project(c.db, pid)
    active = orders.approval_base(c.db, pid, item)
    need(active and active["state"] == "ready" and project["draft"] and not link["checked"]
         and type(data.get("draftVersion")) is int
         and item["version"] == data.get("draftVersion") == project["draft_version"]
         and item["revision"] == active["revision"] and item["summary"] == orders.model.change_summary(c.db,project),
         "变更已处理或草稿已更新。", 409)
    note = string(data.get("note"), 1500)
    approve = data.get("decision") == "approve"
    need(approve or (data.get("decision") == "return" and note), "请填写退回原因。")
    requested = impacts(data)
    need(not requested or stage == "sales", "主管复核不能更改申请范围。")
    if stage == "sales":
        item["impacts"] = list(dict.fromkeys([*item.get("impacts", []), *requested]))
    escalate = approve and stage == "sales" and bool(item["impacts"])
    item.update(at=c.now)
    if escalate:
        item.update(stage="supervisor",salesBy=c.actor.id,salesName=c.actor.name,salesNote=note)
        label = "工程变更待销售主管复核"
    else:
        item.update(state="approved" if approve else "returned",note=note,reviewer=c.actor.name)
        label = "工程变更已同意" if approve else "工程变更已退回"
    # Grant the approver access on escalation, revoke it only after the final
    # message. Both writes and the post commit in the same order transaction.
    if escalate:
        orders.record(c,pid,item["revision"],"change",item)
    if item.get("id"):
        post(c,task,link,item,label)
    if not escalate:
        orders.record(c,pid,item["revision"],"change",item)
        if approve:
            orders.queue_approved(c.db,pid,item,c.now)
    c.event(f"{label} · 第 {link['line']+1} 项",note,task=task)
