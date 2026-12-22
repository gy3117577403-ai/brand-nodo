"""Quote comments stay with the quote, never copied into general activity feeds."""
import json

import accounts
import organization
import quote_ledger as ledger
import staff_business
from workspace_common import Problem, encoded, need, string, uid

SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_comments(
    id TEXT PRIMARY KEY, quote_id TEXT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
    actor TEXT NOT NULL, body TEXT NOT NULL, mentions TEXT NOT NULL, recorded_at TEXT NOT NULL,
    filename TEXT NOT NULL, content BLOB
);
CREATE INDEX IF NOT EXISTS quote_comments_by_quote ON quote_comments(quote_id, recorded_at);
CREATE TABLE IF NOT EXISTS quote_comment_reads(
    comment_id TEXT NOT NULL REFERENCES quote_comments(id) ON DELETE CASCADE, account TEXT NOT NULL,
    PRIMARY KEY(comment_id,account)
);
"""


def recipients(db, state, row):
    """A mention never grants a reader access to a record or its discussion."""
    import quote_members as members
    company, qid = row["company"], row["id"]
    team = db.execute("SELECT team FROM office_quote_teams WHERE quote_id=?", (qid,)).fetchone()
    links = staff_business.verified_links(db, state)[0]
    choices = {}
    if not team:
        return choices
    for result in db.execute(f"""SELECT {accounts.ACCOUNT_FIELDS} FROM office_accounts a
                                WHERE team=? AND active=1 AND temporary=0 ORDER BY name""", (team[0],)):
        actor = accounts.account(result)
        if actor.id == db.principal.id or actor.id not in links:
            continue
        try:
            grants = members.subject(db, company, actor, links[actor.id], state)
            rights, _, _ = members.evaluate(db, actor, grants, members.entry(db, company, actor, qid))
        except Problem:
            continue
        if "comment" in rights:
            choices[actor.id] = actor.name + " · " + actor.username
    return choices


def unread(db, qid):
    return db.execute("""SELECT COUNT(*) FROM quote_comments c
         WHERE quote_id=? AND EXISTS(SELECT 1 FROM json_each(c.mentions) WHERE key=?)
         AND NOT EXISTS(SELECT 1 FROM quote_comment_reads WHERE comment_id=c.id AND account=?)""",
                      (qid, db.principal.id, db.principal.id)).fetchone()[0]


def discussion(db, state, row, data=None, *, before=""):
    from quote_management import upload_info, uploaded_bytes
    qid, me = row["id"], db.principal.id
    need(row["state"] != "trash", "请先恢复报价。", 409)
    choices = recipients(db, state, row) if row["state"] == "active" else {}
    if data is not None:
        need(data.get("id") == qid, "请选择当前报价。")
        if data.get("action") == "readComments":
            organization.fields(data, {"id", "action", "ids"})
            ids = data.get("ids")
            need(type(ids) is list and 0 < len(ids) <= 50, "请核对评论。")
            for key in ids:
                db.execute("""INSERT OR IGNORE INTO quote_comment_reads SELECT id,? FROM quote_comments
                   WHERE id=? AND quote_id=? AND EXISTS(SELECT 1 FROM json_each(mentions) WHERE key=?)""",
                           (me, uid(key), qid, me))
            return dict(unread=unread(db, qid))
        need(row["state"] == "active", "归档的报价仅供查看。", 409)
        organization.fields(data, {"id", "action", "commentId", "body", "mentions", "file"})
        key = uid(data.get("commentId"))
        body = string(data.get("body"), 2000)
        ids = data.get("mentions", [])
        need(type(ids) is list and len(ids) <= 20 and all(type(k) is str and k in choices for k in ids),
             "被提及的成员不可访问本报价的评论，请重新选择。", 403)
        filename, content = "", None
        if data.get("file") is not None:
            file = data["file"]
            organization.fields(file, {"name", "size", "content"})
            filename, size = upload_info(file)
            need(size <= 4*1024*1024, "评论附件限 4 MB。")
            content = uploaded_bytes(file, size)
        need(body or filename, "请填写评论或添加附件。")
        mentions = encoded({k: choices[k].split(" · ")[0] for k in ids})
        previous = db.execute("""SELECT 1 FROM quote_comments WHERE id=? AND quote_id=? AND actor=?
                AND body=? AND mentions=? AND filename=? AND content IS ?""",
                              (key, qid, me, body, mentions, filename, content)).fetchone()
        if not previous:
            need(not db.execute("SELECT 1 FROM quote_comments WHERE id=?", (key,)).fetchone(),
                 "评论版本不一致，请刷新。", 409)
            db.execute("INSERT INTO quote_comments VALUES(?,?,?,?,?,?,?,?)",
                       (key, qid, me, body, mentions, ledger.timestamp(), filename, content))
            accounts.audit(db, me, "发表报价评论", qid)
    limit = ""
    params = [qid]
    if before:
        limit = " AND c.rowid < (SELECT rowid FROM quote_comments WHERE id=? AND quote_id=?)"
        params += [uid(before), qid]
    rows = db.execute("""SELECT c.id,c.actor,c.body,c.mentions,c.recorded_at,c.filename,a.name,r.account
        FROM quote_comments c LEFT JOIN office_accounts a ON a.id=c.actor
        LEFT JOIN quote_comment_reads r ON r.comment_id=c.id AND r.account=?
        WHERE c.quote_id=?""" + limit + " ORDER BY c.rowid DESC LIMIT 51", [me, *params]).fetchall()
    items = []
    for item in rows[:50]:
        tags = json.loads(item["mentions"])
        items.append(dict(id=item["id"], author=item["name"] or "原成员", at=item["recorded_at"],
                          body=item["body"], mentions=list(tags.values()), mentioned=me in tags,
                          unread=me in tags and not item["account"], file=item["filename"]))
    return dict(items=items, more=len(rows) > 50, choices=choices, writable=row["state"] == "active")


def attachment(db, row, key):
    need(row["state"] != "trash", "请先恢复报价。", 409)
    f = db.execute("SELECT filename,content FROM quote_comments WHERE id=? AND quote_id=? AND filename<>''",
                   (uid(key), row["id"])).fetchone()
    need(f, "未找到评论附件。", 404)
    return f[0], f[1]
