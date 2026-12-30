"""Shared drawing annotations. Coordinates are relative to the unturned original.
The bytes, sales snapshot, engineering model and their revisions never change here.
"""
import json
import uuid

from quote_flow import current_time
from workspace_common import encoded, need, string, uid

SCHEMA = """
CREATE TABLE IF NOT EXISTS drawing_threads(
  company TEXT NOT NULL, document TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(company,document,id)
);
CREATE TABLE IF NOT EXISTS drawing_handoffs(
  company TEXT NOT NULL, original TEXT NOT NULL, number TEXT NOT NULL, attachment TEXT NOT NULL,
  PRIMARY KEY(company,attachment)
);
CREATE INDEX IF NOT EXISTS drawing_order_sources ON drawing_handoffs(company,original,number);
CREATE TABLE IF NOT EXISTS drawing_writes(
  company TEXT NOT NULL, actor TEXT NOT NULL, nonce TEXT NOT NULL, request TEXT NOT NULL,
  PRIMARY KEY(company,actor,nonce)
);
"""
COLORS = ("#e34541", "#d78515", "#256ece", "#168775", "#875aba")


def handoff(c, original, attachment):
    """Freeze the exact line revision once, in the order_files transaction.

    Two orders based on the same quote must never inherit each other's replies.
    """
    c.db.execute("INSERT INTO drawing_handoffs VALUES(?,?,?,?)", (c.company, original, c.id, attachment))
    if pinned_copy(c, attachment) == attachment:
        c.db.execute("""INSERT INTO drawing_threads SELECT company,?,id,body FROM drawing_threads
                        WHERE company=? AND document=?""", ("o:" + attachment, c.company, "q:" + original))


def pinned_copy(c, file_id):
    # Repeated dispatches share an order thread only for the exact same source
    # file. Even identical PDF bytes can represent different uploaded revisions.
    row = c.db.execute("""
        SELECT first.attachment FROM drawing_handoffs current
        JOIN drawing_handoffs first USING(company,original,number)
        WHERE current.company=? AND current.number=? AND current.attachment=?
        ORDER BY first.rowid LIMIT 1""", (c.company, c.id, file_id)).fetchone()
    return row[0] if row else file_id


def order_access(c, key):
    import order_work as work
    if c.source.get("cancelled"):
        return False
    for task in c.data.get("tasks", []):
        if task["type"] != "handoff" or key not in work.original_drawing_ids(c, task):
            continue
        if c.sales and (not getattr(c.db, "staff_policy", None) or c.permits("订单管理", "")):
            return True
        if work.can_answer_questions(c) or work.visible_task(c, task) or work.supervises_task(c, task):
            return True
        if (task.get("person") and task.get("supervisor") == c.actor.id and work.technical_supervisor(c)):
            return True
    return False


def order_context(db, company, actor, file_id):
    import order_work as work
    row = db.execute(work.SOURCE + """ AND o.id=(SELECT number FROM order_files
                     WHERE company=? AND id=?)""", (company, company, file_id)).fetchone()
    if row:
        c = work.Order(db, company, actor, row, work.roster(db))
        if order_access(c, file_id):
            return c
    return None


def scope(db, company, actor, kind, file_id):
    if kind == "quote":
        row = db.execute("""SELECT q.owner,json_extract(f.meta,'$.supersededBy'),s.state
            FROM files f JOIN quotes q ON q.id=f.quote_id LEFT JOIN quote_ledger_states s ON s.quote_id=q.id
            WHERE q.company=? AND f.id=? AND coalesce(s.state,'active')!='trash'""", (company, file_id)).fetchone()
        need(row and (actor.role == "admin" or actor.role == "sales" and actor.id == row[0]), "无权查看这份原图的批注。", 403)
        links = db.execute("""SELECT attachment FROM drawing_handoffs WHERE rowid IN (
                              SELECT max(rowid) FROM drawing_handoffs WHERE company=? AND original=?
                              GROUP BY number LIMIT 2)""",
                           (company, file_id)).fetchall()
        # Only follow an unambiguous order that this account can actually read.
        if len(links) == 1 and order_context(db, company, actor, links[0][0]):
            return scope(db, company, actor, "order", links[0][0])
        return "q:" + file_id, not links and not row[1] and row[2] != "archived"
    need(kind == "order", "请指定图纸来源。")
    c = order_context(db, company, actor, file_id)
    need(c, "无权查看这份交接图纸。", 403)
    key = pinned_copy(c, file_id)
    return "o:" + key, c.active and (actor.role == "engineering" or c.editor and
                                     (not getattr(db, "staff_policy", None) or c.permits("订单管理", "编辑")))


def apply_change(items, data, actor):
    op = data.get("op")
    author = dict(author=actor.id, name=actor.name, role=actor.role, at=current_time())
    if op in ("create", "edit", "reply"):
        text = string(data.get("text"), 1500)
        need(text, "请填写批注内容。" if op != "reply" else "请填写回复。")
    if op in ("create", "edit"):
        color = data.get("color")
        need(color in COLORS, "请选择批注颜色。")
    if op == "create":
        page, box = data.get("page"), data.get("box")
        need(type(page) is int and 1 <= page <= 100000, "页码无效。")
        need(isinstance(box, list) and len(box) == 4 and
             all(type(v) in (int, float) and 0 <= v <= 1 for v in box) and
             box[2] > box[0] and box[3] > box[1], "圈选范围无效。")
        return dict(author, id=str(uuid.uuid4()), version=1, page=page, box=box, color=color,
                    text=text, replies=[], resolved=False)
    item = items.get(uid(data.get("id")))
    need(item and not item.get("removed"), "批注已变化，请重新查看。", 409)
    if op == "reply":
        need(not item["resolved"], "该批注已经解决。", 409)
        item["replies"].append(dict(author, text=text))
    else:
        need(op in ("edit", "remove", "resolve"), "未知批注操作。")
        need(item["author"] == actor.id, "只有发起人可以修改这条批注。", 403)
        need(item["version"] == data.get("version"), "已有新回复或修改，请刷新批注。", 409)
        if op == "resolve":
            item.update(resolved=not item["resolved"])
        else:
            need(not item["replies"] and not item["resolved"], "请保留已有讨论，使用回复补充。", 409)
            if op == "edit":
                item.update(color=color, text=text, edited=author["at"])
            else:
                item.update(removed=True)
    item["version"] += 1
    return item


def serve(db, company, actor, args, data=None):
    file_id = uid(args["drawingNotes"][0])
    doc, writable = scope(db, company, actor, args.get("scope", [""])[0], file_id)
    items = {key: json.loads(body) for key, body in db.execute(
        "SELECT id,body FROM drawing_threads WHERE company=? AND document=? ORDER BY rowid", (company, doc))}
    if data is not None:
        need(writable, "该版本已归档，批注只读。", 409)
        need(data.get("document") == doc, "图纸已交接，请刷新后再保存。", 409)
        nonce = uid(data.get("nonce"))
        request = json.dumps(data, sort_keys=True, ensure_ascii=False)
        ref = company, actor.id, nonce
        previous = db.execute("SELECT request FROM drawing_writes WHERE company=? AND actor=? AND nonce=?", ref).fetchone()
        if previous:
            need(previous[0] == request, "重复的批注请求。", 409)
        else:
            item = apply_change(items, data, actor)
            items[item["id"]] = item
            db.execute("""INSERT INTO drawing_threads VALUES(?,?,?,?)
                          ON CONFLICT(company,document,id) DO UPDATE SET body=excluded.body""",
                       (company, doc, item["id"], encoded(item)))
            db.execute("INSERT INTO drawing_writes VALUES(?,?,?,?)", (*ref, request))
    return dict(actor=actor.id, document=doc, writable=writable,
                items=[item for item in items.values() if not item.get("removed")])
