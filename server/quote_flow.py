"""Approved quotation snapshots, dispatch receipts and customer follow-up."""

import json
import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP

from workspace_common import encoded, need, string, uid

BASE = "/api/quote-flow/versions"
ROLES = {"sales", "admin"}
CHANNELS = {"email", "wechat", "platform", "other"}
OUTCOMES = {"received", "negotiating", "drawing_change", "price_change", "other"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_versions(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, quote_id TEXT NOT NULL REFERENCES quotes(id),
    number INTEGER NOT NULL, snapshot TEXT NOT NULL, approved_at TEXT NOT NULL,
    approved_by TEXT NOT NULL, approval_ref TEXT NOT NULL, UNIQUE(company,quote_id,number)
);
CREATE TABLE IF NOT EXISTS quote_dispatches(
    version_id TEXT PRIMARY KEY REFERENCES quote_versions(id), company TEXT NOT NULL,
    occurred_at TEXT NOT NULL, channel TEXT NOT NULL, recipient TEXT NOT NULL,
    owner TEXT NOT NULL, recorded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_followups(
    version_id TEXT NOT NULL REFERENCES quote_dispatches(version_id), company TEXT NOT NULL,
    id TEXT NOT NULL, line_id TEXT, outcome TEXT NOT NULL, note TEXT NOT NULL,
    next_at TEXT, owner TEXT NOT NULL, recorded_at TEXT NOT NULL, PRIMARY KEY(version_id,id)
);
CREATE INDEX IF NOT EXISTS quote_followups_by_version ON quote_followups(version_id);
"""


def require_role(role):
    need(role in ROLES, "当前岗位无权办理或查看报价跟进。", 403)


def required_text(value, limit, label):
    value = string(value, limit)
    need(value, "请填写" + label + "。")
    return value


def iso_time(value, label):
    need(isinstance(value, str) and re.fullmatch(
        r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})", value
    ), "请填写有效的" + label + "。")
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc).isoformat(timespec="milliseconds")
    except (ValueError, OverflowError):
        need(False, "请填写有效的" + label + "。")


def current_time():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def snapshot_line(db, quote_id, line):
    need(isinstance(line, dict), "报价明细格式无效。")
    line_id = uid(line.get("lineId"))
    need(db.execute("SELECT 1 FROM lines WHERE quote_id=? AND id=?", (quote_id, line_id)).fetchone(),
         "批准版明细与原报价不匹配。")
    raw_quantity = line.get("quantity")
    need(type(raw_quantity) in {int, float, str} and re.fullmatch(r"\d{1,9}(?:\.\d{1,6})?", str(raw_quantity)),
         "批准版明细数量无效。")
    quantity = Decimal(str(raw_quantity))
    price = line.get("unitPriceCents")
    need(quantity > 0 and type(price) is int and 0 <= price <= 100_000_000_000, "批准版明细数量或单价无效。")
    amount = int((quantity * price).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    need(amount <= 9_007_199_254_740_991, "批准版明细金额超出范围。")
    file_id = uid(line["fileId"]) if line.get("fileId") else None
    if file_id:
        original = db.execute(
            "SELECT meta FROM files WHERE id=? AND quote_id=? AND line_id=?", (file_id, quote_id, line_id)
        ).fetchone()
        need(original, "批准版图纸与原报价明细不匹配。")
        drawing = json.loads(original["meta"])["name"]
    else:
        drawing = string(line.get("drawing"), 250)
    return {
        "lineId": line_id, "name": required_text(line.get("name"), 200, "明细名称"),
        "specification": string(line.get("specification"), 350),
        "quantity": float(quantity), "unit": required_text(line.get("unit"), 24, "计量单位"),
        "unitPriceCents": price, "amountCents": amount, "drawing": drawing,
        "revision": string(line.get("revision"), 80), "fileId": file_id,
    }


def import_approved_versions(db, company, owner, data):
    """Accept a manifest provided by the workspace operator, outside sales HTTP."""
    need(isinstance(data, dict) and data.get("schemaVersion") == 1 and isinstance(data.get("versions"), list),
         "批准报价清单格式无效。")
    for entry in data["versions"]:
        need(isinstance(entry, dict), "批准版格式无效。")
        quote_id = uid(entry.get("quoteId"))
        quote = db.execute("SELECT code FROM quotes WHERE id=? AND company=? AND owner=?",
                           (quote_id, company, owner)).fetchone()
        need(quote, "批准版对应的原报价不存在或不在当前工作区。", 404)
        number = entry.get("number")
        need(type(number) is int and 0 < number < 1_000_000, "报价版本号无效。")
        approval = entry.get("approval")
        need(isinstance(approval, dict), "请提供批准依据。")
        approved_at = iso_time(approval.get("at"), "批准时间")
        need(approved_at <= current_time(), "批准时间晚于当前时间。")
        approver = required_text(approval.get("by"), 100, "批准人")
        approval_ref = required_text(approval.get("reference"), 200, "批准记录编号")
        source_lines = entry.get("lines")
        need(isinstance(source_lines, list) and 0 < len(source_lines) <= 200, "请提供已批准的报价明细。")
        lines = [snapshot_line(db, quote_id, line) for line in source_lines]
        need(len({line["lineId"] for line in lines}) == len(lines), "批准版明细重复。")
        amount = sum(line["amountCents"] for line in lines)
        need(amount <= 9_007_199_254_740_991, "批准版金额超出范围。")
        snapshot = encoded({
            "customer": required_text(entry.get("customer"), 200, "批准版客户"),
            "subject": required_text(entry.get("subject"), 200, "报价主题"),
            "material": string(entry.get("material"), 200), "process": string(entry.get("process"), 200),
            "validUntil": iso_time(entry["validUntil"], "报价截止时间") if entry.get("validUntil") else None,
            "lines": lines, "amountCents": amount,
        })
        prior = db.execute(
            "SELECT snapshot,approved_at,approved_by,approval_ref FROM quote_versions WHERE company=? AND quote_id=? AND number=?",
            (company, quote_id, number),
        ).fetchone()
        values = (snapshot, approved_at, approver, approval_ref)
        if prior:
            need(tuple(prior) == values, "已批准版本不能覆盖，请提供新的版本号。", 409)
        else:
            db.execute(
                "INSERT INTO quote_versions VALUES(?,?,?,?,?,?,?,?)",
                (str(uuid.uuid4()), company, quote_id, number, *values),
            )


def version_rows(db, company, owner, version_id=None):
    sql = """
        SELECT v.*,q.code,q.owner,q.header FROM quote_versions v JOIN quotes q ON q.id=v.quote_id
        WHERE v.company=? AND q.company=v.company AND q.owner=?
    """
    if version_id is not None:
        row = db.execute(sql + " AND v.id=?", (company, owner, uid(version_id))).fetchone()
        need(row, "找不到此工作区的报价版本。", 404)
        return row
    return db.execute(sql + " ORDER BY v.number DESC,v.approved_at DESC,v.id", (company, owner))


def dispatch_row(db, row):
    return db.execute(
        "SELECT * FROM quote_dispatches WHERE version_id=? AND company=?", (row["id"], row["company"])
    ).fetchone()


def followup_view(row):
    return {
        "id": row["id"], "lineId": row["line_id"], "outcome": row["outcome"], "note": row["note"],
        "nextAt": row["next_at"], "ownerId": row["owner"], "recordedAt": row["recorded_at"],
    }


def version_view(db, row, detail=False):
    snapshot = json.loads(row["snapshot"])
    header = json.loads(row["header"])
    sent = dispatch_row(db, row)
    followups = [
        followup_view(item) for item in db.execute(
            """SELECT * FROM quote_followups WHERE version_id=? AND company=? ORDER BY rowid DESC"""
            + ("" if detail else " LIMIT 1"), (row["id"], row["company"])
        )
    ]
    first = snapshot["lines"][0]
    summary = {
        "id": row["id"], "quoteId": row["quote_id"], "code": row["code"], "number": row["number"],
        "version": "V" + str(row["number"]), "owner": header.get("owner") or row["owner"],
        "customer": snapshot["customer"], "subject": snapshot["subject"],
        "material": snapshot["material"], "process": snapshot["process"], "validUntil": snapshot["validUntil"],
        "amountCents": snapshot["amountCents"], "lineCount": len(snapshot["lines"]), "firstLine": first,
        "approvedAt": row["approved_at"], "approvedBy": row["approved_by"], "approvalRef": row["approval_ref"],
        "dispatch": None if not sent else {
            "occurredAt": sent["occurred_at"], "channel": sent["channel"], "recipient": sent["recipient"],
            "ownerId": sent["owner"], "recordedAt": sent["recorded_at"],
        },
        "nextFollowup": followups[0] if followups else None,
    }
    if detail:
        summary.update({"lines": snapshot["lines"], "followups": followups})
    return summary


def versions(db, company, owner):
    return [version_view(db, row) for row in version_rows(db, company, owner)]


def get_version(db, company, owner, version_id):
    return version_view(db, version_rows(db, company, owner, version_id), detail=True)


def register_dispatch(db, company, owner, version_id, data):
    row = version_rows(db, company, owner, version_id)
    at = iso_time(data.get("occurredAt"), "实际发出时间")
    channel = string(data.get("channel"), 20)
    need(channel in CHANNELS, "请选择发出渠道。")
    recipient = required_text(data.get("recipient"), 200, "收件人")
    previous = dispatch_row(db, row)
    if previous:
        need((previous["occurred_at"], previous["channel"], previous["recipient"]) == (at, channel, recipient),
             "该版本已登记发出，请重新打开核对发出记录。", 409)
    else:
        recorded = current_time()
        need(row["approved_at"] <= at <= recorded, "实际发出时间须在批准之后且不晚于当前时间。")
        db.execute("INSERT INTO quote_dispatches VALUES(?,?,?,?,?,?,?)",
                   (row["id"], company, at, channel, recipient, owner, recorded))
    return version_view(db, row, detail=True)


def add_followup(db, company, owner, version_id, data):
    row = version_rows(db, company, owner, version_id)
    need(dispatch_row(db, row), "请先登记本版报价的实际发出。", 409)
    entry_id = uid(data.get("id"))
    line_id = data.get("lineId")
    if line_id is not None:
        line_id = uid(line_id)
        need(any(item["lineId"] == line_id for item in json.loads(row["snapshot"])["lines"]),
             "请选择本版已批准的明细项。")
    outcome = string(data.get("outcome"), 30)
    need(outcome in OUTCOMES, "请选择客户反馈。")
    note = required_text(data.get("note"), 2000, "沟通记录")
    next_at = data.get("nextAt")
    if next_at is not None:
        next_at = iso_time(next_at, "下次跟进时间")
    previous = db.execute(
        "SELECT id,line_id,outcome,note,next_at FROM quote_followups WHERE version_id=? AND company=? AND id=?",
        (row["id"], company, entry_id),
    ).fetchone()
    if previous:
        need(tuple(previous) == (entry_id, line_id, outcome, note, next_at), "该次跟进已记录，请重新读取。", 409)
    else:
        latest = db.execute(
            "SELECT id FROM quote_followups WHERE version_id=? AND company=? ORDER BY rowid DESC LIMIT 1",
            (row["id"], company),
        ).fetchone()
        expected = data.get("previousId")
        if expected is not None:
            expected = uid(expected)
        need((latest["id"] if latest else None) == expected, "本版跟进有新记录，请重新读取后再保存。", 409)
        db.execute(
            "INSERT INTO quote_followups VALUES(?,?,?,?,?,?,?,?,?)",
            (row["id"], company, entry_id, line_id, outcome, note, next_at, owner, current_time()),
        )
    return version_view(db, row, detail=True)
