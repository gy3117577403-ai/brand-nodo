"""Customer follow-up reminders and confirmed loss records."""

from datetime import date, datetime, timedelta, timezone

import accounts
from workspace_common import need, string


BUSINESS_ZONE = timezone(timedelta(hours=8))
INACTIVE_DAYS = 90
SCHEMA = """
CREATE TABLE IF NOT EXISTS customer_losses(
    company TEXT NOT NULL, customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    last_order_on TEXT NOT NULL, confirmed_on TEXT NOT NULL, confirmed_at TEXT NOT NULL,
    confirmed_by TEXT NOT NULL, reason TEXT NOT NULL,
    PRIMARY KEY(company,customer_id,last_order_on)
);
"""


def business_day(value):
    if not value:
        return ""
    try:
        if len(value) == 10:
            return date.fromisoformat(value).isoformat()
        dt = datetime.fromisoformat(value)
        return (dt.astimezone(BUSINESS_ZONE) if dt.tzinfo else dt).date().isoformat()
    except (AttributeError, TypeError, ValueError, OverflowError):
        return ""


def collect(desk, customers, *, today=None, reminders_only=False):
    from quote_flow import ORDER_HEADER, ORDER_JOINS

    if not desk.actor:
        return {}
    ids = {c["id"] for c in customers if not c.get("pendingOwner") and not c.get("poolTeam")
           and (desk.admin or c["ownerId"] == desk.me)}
    if not ids:
        return {}
    as_of = today or datetime.now(BUSINESS_ZONE).date()
    today_key = as_of.isoformat()
    since = (as_of - timedelta(days=INACTIVE_DAYS)).isoformat()
    results = {key: {"losses": []} for key in ids}

    def newest(key, field, value):
        result = results.get(key)
        day = business_day(value)
        if result is not None and day and result.get(field, "") < day <= today_key:
            result[field] = day

    if not reminders_only:
        for row in desk.db.execute(f"""SELECT json_extract({ORDER_HEADER},'$.customerId') AS customer_id, o.confirmed_at
                {ORDER_JOINS} WHERE o.company=? AND COALESCE(json_extract(o.snapshot,'$.cancelled'),0)=0""",
                                   (desk.company,)):
            newest(row["customer_id"], "lastOrderOn", row["confirmed_at"])
    # One pass for the directory and the detail. Only expose dates for the same
    # customers as the private activity ledger, never the notes or the author.
    latest_manual = {}
    for key, stamp, source, outcome, following in desk.db.execute("""
            SELECT customer_id, json_extract(payload,'$.at'), json_extract(payload,'$.source'),
                   json_extract(payload,'$.result'), json_extract(payload,'$.next')
            FROM customer_activity WHERE company=? AND id<>'tags' AND (
              json_extract(payload,'$.source')='manual' OR
              (json_extract(payload,'$.source')='chat' AND json_extract(payload,'$.side')='客户'))
            ORDER BY rowid""", (desk.company,)):
        if key not in results:
            continue
        if source == "chat" or outcome in ("有效", "待跟进"):
            newest(key, "lastContactOn", stamp)
        if source == "manual" and stamp and stamp >= latest_manual.get(key, ""):
            latest_manual[key] = stamp
            results[key]["manualOn"] = business_day(stamp)
            results[key]["manualNext"] = business_day(following)
    if reminders_only:
        return results
    for row in desk.db.execute("""SELECT json_extract(q.header,'$.customerId') AS customer_id, f.recorded_at
            FROM quote_followups f JOIN quote_versions v ON v.id=f.version_id AND v.company=f.company
            JOIN quotes q ON q.id=v.quote_id AND q.company=v.company
            WHERE f.company=? AND trim(f.note)<>''""", (desk.company,)):
        newest(row["customer_id"], "lastFollowupOn", row["recorded_at"])
    for row in desk.db.execute("""SELECT customer_id,recorded_at FROM customer_changes
            WHERE company=? AND json_array_length(fields)>0""", (desk.company,)):
        newest(row["customer_id"], "lastMaintenanceOn", row["recorded_at"])
    for row in desk.db.execute("""SELECT customer_id,last_order_on,confirmed_on,confirmed_by,reason FROM customer_losses
            WHERE company=? AND confirmed_on<=? ORDER BY confirmed_at""", (desk.company, today_key)):
        result = results.get(row["customer_id"])
        if result is not None:
            result["losses"].append(row["confirmed_on"])
            result["lastLoss"] = {"lastOrderOn": row["last_order_on"], "on": row["confirmed_on"],
                                  "by": row["confirmed_by"], "reason": row["reason"]}

    paused = {c["id"] for c in customers if c.get("paused")}
    for key, result in results.items():
        order = result.get("lastOrderOn")
        loss = result.get("lastLoss")
        if loss and (not order or loss["lastOrderOn"] >= order):
            result["state"] = "lost"
        elif key not in paused and order and order <= since and all(
                result.get(field, "") < since for field in ("lastContactOn", "lastFollowupOn", "lastMaintenanceOn")):
            result["state"] = "review"
        else:
            result["state"] = "current"
    return results


def confirm(desk, customer, raw):
    need(desk.actor and customer.get("canEdit") and not customer.get("poolTeam") and not customer.get("pendingOwner")
         and (desk.admin or customer["ownerId"] == desk.me), "当前账号无权确认此客户流失。", 403)
    reason = string(raw.get("reason"), 1000)
    need(reason, "请填写确认流失的依据。")
    state = collect(desk, [customer]).get(customer["id"], {})
    need(state.get("state") == "review" and state.get("lastOrderOn") == raw.get("lastOrderOn"),
         "订单或客户维护记录已有变化，请刷新后核对。", 409)
    now = datetime.now(BUSINESS_ZONE)
    desk.db.execute("""INSERT INTO customer_losses(company,customer_id,last_order_on,confirmed_on,confirmed_at,confirmed_by,reason)
            VALUES(?,?,?,?,?,?,?)""", (desk.company, customer["id"], state["lastOrderOn"], now.date().isoformat(),
                                         now.astimezone(timezone.utc).isoformat(), desk.actor.name, reason))
    accounts.audit(desk.db, desk.me, "客户管理 · 确认流失", customer["id"])
    return {"message": "已确认客户流失"}
