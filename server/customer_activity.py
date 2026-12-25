"""Private customer communication ledger. Each chat message is idempotent per customer."""
from datetime import date, datetime, timedelta, timezone
import hashlib
import json
from workspace_common import encoded, need, string, uid


def read(desk, key):
    result = {"tags": [], "records": []}
    for row in desk.db.execute("""SELECT id, payload FROM customer_activity
            WHERE company=? AND customer_id=? ORDER BY rowid DESC""", (desk.company, key)):
        value = json.loads(row["payload"])
        if row["id"] == "tags":
            result["tags"] = value
        else:
            result["records"].append(value)
    return result


def required(value, limit):
    value = string(value, limit)
    need(value, "请填写完整的沟通信息。")
    return value


def timestamp(value):
    try:
        at = datetime.fromisoformat(required(value, 40))
        need(at.tzinfo is not None, "请提供带时区的沟通时间。")
        return at.astimezone(timezone.utc).isoformat()
    except (ValueError, OverflowError):
        need(False, "沟通时间无效。")


def save(desk, row, raw):
    customer = desk.view(row)
    need(desk.actor and customer.get("canEdit") and not customer.get("poolTeam") and not customer.get("pendingOwner")
         and (desk.admin or row["owner"] == desk.me), "当前账号不能修改此客户的沟通记录或标签。", 403)
    key = row["id"]
    scope = (desk.company, key)
    action = raw["action"]
    now = datetime.now(timezone.utc).isoformat()

    def append(record):
        return desk.db.execute("""INSERT INTO customer_activity(company,customer_id,id,payload,actor,created)
            VALUES(?,?,?,?,?,?) ON CONFLICT(company,customer_id,id) DO NOTHING""",
            (*scope, record["id"], encoded(record), desk.me, now)).rowcount

    count = 0
    if action == "tags":
        tags = raw.get("tags")
        need(isinstance(tags, list) and len(tags) <= 30, "最多选择 30 个标签。")
        tags = list(dict.fromkeys(required(tag, 40) for tag in tags))
        current = desk.db.execute("SELECT payload FROM customer_activity WHERE company=? AND customer_id=? AND id='tags'",
                                  scope).fetchone()
        need(raw.get("previous") == (json.loads(current[0]) if current else []), "客户标签已更新，请刷新后再试。", 409)
        desk.db.execute("""INSERT INTO customer_activity(company,customer_id,id,payload,actor,created)
            VALUES(?,?,'tags',?,?,?) ON CONFLICT(company,customer_id,id) DO UPDATE SET
            payload=excluded.payload,actor=excluded.actor,created=excluded.created""", (*scope, encoded(tags), desk.me, now))
    elif action == "communication":
        kind, result = raw.get("kind"), raw.get("result")
        need(kind in ("电话", "拜访", "邮件", "微信", "询盘", "会议", "其他") and
             result in ("有效", "待跟进", "未接通", "无效"), "请选择沟通方式和结果。")
        at = timestamp(raw.get("at"))
        try:
            follow = date.fromisoformat(required(raw.get("next"), 10))
        except ValueError:
            need(False, "下次跟进日期无效。")
        need(follow >= (datetime.fromisoformat(at) + timedelta(hours=8)).date(), "跟进日期不能早于沟通日期。")
        count = append(dict(id=uid(raw.get("id")), source="manual", at=at, kind=kind, result=result,
                            title=required(raw.get("title"), 120), text=string(raw.get("text"), 3000),
                            next=follow.isoformat(), author=desk.actor.name))
    else:
        messages = raw.get("messages")
        need(isinstance(messages, list) and 0 < len(messages) <= 500, "每次请提供 1 至 500 条客户会话消息。")
        for msg in messages:
            need(isinstance(msg, dict) and msg.get("side") in ("客户", "我方"), "请标明我方或客户。")
            at, side = timestamp(msg.get("at")), msg["side"]
            text = required(msg.get("text"), 3000)
            author = string(msg.get("author"), 80) or (customer["name"] if side == "客户" else desk.actor.name)
            ref = hashlib.sha256(encoded([at, side, author, text]).encode()).hexdigest()
            count += append(dict(id="chat:"+ref, source="chat", kind="聊天", at=at, author=author, side=side, text=text))
    return {**read(desk, key), "added": count}
