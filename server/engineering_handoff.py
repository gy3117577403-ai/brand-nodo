"""Line-scoped pre-sales engineering handoffs for the local workbench."""

import hashlib
import json
import uuid
from datetime import date, datetime, timezone
from pathlib import PurePath

import engineering_stock as stock
import quote_bom
import sales_assembly
import sales_mount
from price_library import LEGACY_PART_LABELS
import workspace_assets
from workspace_common import drawing_point, encoded, need, string, uid

BASE = "/api/engineering"
MEMBERS = {"zhou": "周临", "xu": "许棠"}
RETURN_REASONS = {
    "details": "缺少补充资料",
    "original": "原图缺失或无法打开",
    "revision": "原图图版不符",
}
FILE_TYPES = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".dwg", ".dxf", ".step", ".stp"}
SCHEMA = """
CREATE TABLE IF NOT EXISTS engineering_tasks(
    id TEXT PRIMARY KEY,
    company TEXT NOT NULL,
    quote_id TEXT NOT NULL,
    line_id TEXT NOT NULL,
    input_revision INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','working','supplement','done','superseded')),
    version INTEGER NOT NULL DEFAULT 1,
    assignee TEXT NOT NULL DEFAULT '',
    packet TEXT NOT NULL,
    supplement_files TEXT NOT NULL DEFAULT '[]',
    return_kind TEXT NOT NULL DEFAULT '',
    return_note TEXT NOT NULL DEFAULT '',
    return_point TEXT NOT NULL DEFAULT 'null',
    conclusion TEXT NOT NULL DEFAULT '',
    updated TEXT NOT NULL,
    UNIQUE(quote_id,line_id,input_revision),
    FOREIGN KEY(quote_id,line_id) REFERENCES lines(quote_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS engineering_active_line
    ON engineering_tasks(quote_id,line_id) WHERE state <> 'superseded';
CREATE TABLE IF NOT EXISTS engineering_events(
    task_id TEXT NOT NULL REFERENCES engineering_tasks(id),
    version INTEGER NOT NULL,
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    note TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY(task_id,version)
);
CREATE TABLE IF NOT EXISTS engineering_configuration_changes(
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES engineering_tasks(id),
    company TEXT NOT NULL,
    base_version INTEGER NOT NULL,
    base_input_revision INTEGER NOT NULL,
    author TEXT NOT NULL,
    reason TEXT NOT NULL,
    differences TEXT NOT NULL,
    proposal TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending','applying','applied','rejected','failed','superseded')),
    decision_by TEXT NOT NULL DEFAULT '',
    decision_note TEXT NOT NULL DEFAULT '',
    candidate_revision INTEGER,
    created TEXT NOT NULL,
    decided TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS engineering_configuration_in_progress
    ON engineering_configuration_changes(task_id) WHERE state IN ('pending','applying');
"""


def ensure_schema(db):
    columns = {row["name"] for row in db.execute("PRAGMA table_info(engineering_tasks)")}
    if "return_point" not in columns:
        db.execute("ALTER TABLE engineering_tasks ADD COLUMN return_point TEXT NOT NULL DEFAULT 'null'")
    if "effective_packet" not in columns:
        db.execute("ALTER TABLE engineering_tasks ADD COLUMN effective_packet TEXT")


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def latest(db, qid, lid):
    return db.execute(
        "SELECT * FROM engineering_tasks WHERE quote_id=? AND line_id=? ORDER BY input_revision DESC LIMIT 1",
        (qid, lid),
    ).fetchone()


def member_name(db, member):
    if not member or member in MEMBERS:
        return MEMBERS.get(member, "")
    row = db.execute("SELECT name FROM office_accounts WHERE id=?", (member,)).fetchone()
    return row["name"] if row else ""


def summary(row, assignee=None):
    packet = json.loads(row["packet"])
    original = packet["original"]
    restored = [file for file in json.loads(row["supplement_files"]) if file["sha256"] == original["sha256"]]
    return {
        "id": row["id"], "state": row["state"], "version": row["version"],
        "drawingRevision": original["revisionLabel"], "originalFileId": (restored[-1] if restored else original)["id"],
        "inputRevision": row["input_revision"],
        "assignee": MEMBERS.get(row["assignee"], "") if assignee is None else assignee,
        "returnKind": row["return_kind"],
        "returnNote": row["return_note"], "returnPoint": json.loads(row["return_point"]),
        "conclusion": row["conclusion"], "updated": row["updated"],
        "resubmitted": row["state"] == "pending" and bool(row["return_kind"]),
    }


def configuration_packet(row):
    effective = row["effective_packet"] if "effective_packet" in row.keys() else None
    return json.loads(effective or row["packet"])


def latest_change(db, task_id):
    return db.execute(
        "SELECT * FROM engineering_configuration_changes WHERE task_id=? ORDER BY rowid DESC LIMIT 1",
        (task_id,),
    ).fetchone()


def change_summary(row):
    if not row:
        return None
    differences = json.loads(row["differences"])
    for entry in differences:
        group, separator, name = entry["label"].partition(" · ")
        if separator and group in LEGACY_PART_LABELS:
            entry["label"] = LEGACY_PART_LABELS[group] + separator + name
    return {
        "id": row["id"], "state": row["state"], "reason": row["reason"],
        "author": MEMBERS.get(row["author"], row["author"]),
        "decisionBy": row["decision_by"], "decisionNote": row["decision_note"],
        "created": row["created"], "decided": row["decided"],
        "revision": row["candidate_revision"], "differences": differences,
    }


def quote_statuses(db, qid):
    result = {}
    for row in db.execute(
        "SELECT * FROM engineering_tasks WHERE quote_id=? ORDER BY input_revision DESC", (qid,)
    ):
        result.setdefault(row["line_id"], []).append({
            **summary(row, member_name(db, row["assignee"])), "change": change_summary(latest_change(db, row["id"])),
        })
    return result


def find(db, company, task_id, *, owner=None, team=None):
    row = db.execute(
        """SELECT t.*,q.owner AS owner FROM engineering_tasks t JOIN quotes q ON q.id=t.quote_id
           WHERE t.id=? AND t.company=? AND q.company=?
             AND (? IS NULL OR EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=?))""",
        (task_id, company, company, team, team),
    ).fetchone()
    need(row and (owner is None or row["owner"] == owner), "未找到可办理的技术任务。", 404)
    return row


def view(db, row, member=None):
    return {
        **summary(row, member_name(db, row["assignee"])), **configuration_packet(row),
        "change": change_summary(latest_change(db, row["id"])),
        "assignedToMe": bool(member and row["assignee"] == member),
        "supplements": json.loads(row["supplement_files"]),
        "events": [dict(event) for event in db.execute(
            "SELECT action,actor,note,at FROM engineering_events WHERE task_id=? ORDER BY version", (row["id"],)
        )],
    }


def can_read_task(row, member):
    return row["state"] == "pending" or row["assignee"] == member


def queue(db, company, member, *, team=None):
    rows = db.execute(
        """SELECT t.* FROM engineering_tasks t JOIN quotes q ON q.id=t.quote_id
           WHERE t.company=? AND q.company=?
             AND (? IS NULL OR EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=?))
           ORDER BY t.updated DESC, t.rowid DESC""",
        (company, company, team, team),
    )
    tasks = []
    for row in rows:
        if team is None or can_read_task(row, member):
            tasks.append(view(db, row, member))
        elif row["state"] in {"working", "supplement"}:
            packet = json.loads(row["packet"])
            tasks.append({
                **{key: packet[key] for key in ("quoteCode", "lineNumber", "name", "due")},
                "id": row["id"], "state": row["state"], "version": row["version"],
                "drawingRevision": packet["original"]["revisionLabel"], "customer": "",
                "assignee": member_name(db, row["assignee"]), "assignedToMe": False,
                "updated": row["updated"], "events": [], "restricted": True,
            })
    return {"member": member_name(db, member), "tasks": tasks}


def event(db, task_id, version, action, actor, note, at):
    db.execute("INSERT INTO engineering_events VALUES(?,?,?,?,?,?)", (task_id, version, action, actor, note, at))


def touch_line(db, qid, lid, at):
    db.execute("UPDATE lines SET updated=? WHERE quote_id=? AND id=?", (at, qid, lid))


def specs(fields):
    keys = ("kind", "model", "quantity", "unit", "width", "depth", "height", "baseHeight",
            "structure", "material", "thickness", "finish", "color", "requirements", "drawingNo", "doorHinge")
    result = {**{key: fields.get(key, "") for key in keys}, "sheetStock": fields.get("sheetStock", {})}
    if sales_mount.family(fields) or sales_assembly.bound(fields):
        # Translate only in the engineering packet. Sales keeps its series,
        # single-door direction and pricing identity on the original line.
        result.update(model=sales_mount.model(fields), doorHinge=sales_mount.hinge(fields))
        if fields.get("doorLock"):
            result["doorLock"] = fields["doorLock"]
        if fields.get("cabinetMaterial") or fields.get("mountMaterial"):
            result.update(stock.selection(fields))
            sales_mount.apply(result)
    return result


def parts(fields, standard):
    visible = ("id", "code", "name", "specification", "version", "unit", "perUnit")
    catalog = fields.get("catalogParts") or {}
    groups = {
        group: [{key: pick[key] for key in visible if key in pick} for pick in items]
        for group, items in {
            "accessory": catalog.get("accessory", []),
            "auxiliary": catalog.get("auxiliary", []),
            "standard": standard + fields.get("extras", []),
        }.items()
    }
    if sales_assembly.bound(fields):
        for item, row in zip(groups["standard"], standard):
            item.update({k: row[k] for k in ("modelVersion", "ruleVersion", "linked") if k in row})
            # A sales standard uses 'total' for the number of parts. The technical
            # BOM calls that quantity and reserves 'total' for private amounts.
            if "total" in row:
                item["quantity"] = row["total"]
    return groups


def original_exists(db, qid, lid, file):
    row = db.execute("SELECT content FROM files WHERE quote_id=? AND line_id=? AND id=?", (qid, lid, file["id"])).fetchone()
    return bool(row and row[0] and hashlib.sha256(row[0]).hexdigest() == file["sha256"])


def send(db, company, doc, line, data, standard):
    need(not doc.get("hasOfficialVersion") and (doc.get("review") or {}).get("status") != "approval",
         "报价已送审或批准，不能重新交接技术核对。", 409)
    version = line["revision"]
    need(type(data.get("revision")) is int and data["revision"] == version,
         "报价明细已经更新，请重新载入。", 409)
    need(line["status"] == "confirmed", "请先确认本明细的选型。", 409)
    fields = line["fields"]
    quote_bom.require_handoff(fields)
    configuration = specs(fields)
    if configuration["model"].strip().upper() == "AE-101":
        need(configuration["doorHinge"] in ("left", "right"), "请销售确认单开门的铰链方向后再交接。", 409)
    previous = latest(db, doc["id"], line["key"])
    if previous and previous["state"] != "superseded":
        need(previous["input_revision"] == version, "当前资料已经交接，请刷新查看。", 409)
        return
    note = string(data.get("note"), 1600)
    need(note, "请填写要技术核对的问题。")
    due = string(data.get("due"), 10)
    if due:
        need(date.fromisoformat(due).isoformat() == due, "请填写有效的技术核对期限。")
    drawing = string(line.get("revisionLabel"), 80)
    originals = [
        file for file in line["files"]
        if file.get("revisionLabel") and file["revisionLabel"].casefold() == drawing.casefold()
        and not file.get("engineeringSupplement")
    ]
    original_id = uid(data.get("fileId"))
    original = next((file for file in originals if file["id"] == original_id), None)
    need(drawing and original, "请选择当前图版已归档的主原图。")
    need(original_exists(db, doc["id"], line["key"], original), "主原图内容缺失或无法核验。")
    packet = {
        "quoteCode": doc["code"], "lineNumber": line["number"], "name": line["name"], "customer": doc["customer"],
        "salesperson": doc["owner"], "due": due, "request": note,
        "specs": configuration, "parts": parts(line["fields"], standard),
        "original": original, "drawings": originals,
    }
    if fields.get("materialBom"):
        packet["materialBom"] = quote_bom.for_technical(fields["materialBom"])
    elif sales_assembly.bound(fields):
        # Freeze the checked installation here. The sales line keeps its own
        # commercial snapshot and does not opt into quotation BOM pricing.
        packet["materialBom"] = sales_assembly.handoff(db, company, fields)
        packet["salesAssembly"] = True
    task_id = str(uuid.uuid4())
    at = timestamp()
    db.execute(
        """INSERT INTO engineering_tasks(id,company,quote_id,line_id,input_revision,state,packet,updated)
           VALUES(?,?,?,?,?,'pending',?,?)""",
        (task_id, company, doc["id"], line["key"], version, encoded(packet), at),
    )
    event(db, task_id, 1, "销售交接", doc["owner"], note, at)
    touch_line(db, doc["id"], line["key"], at)


def check_version(row, data):
    need(type(data.get("version")) is int and data["version"] == row["version"],
         "任务已变化，请刷新后再办理。", 409)


def move(db, row, action, actor, note, state, *,
         assignee="", return_kind=None, return_note=None, return_point=None, conclusion=None, added=()):
    version = row["version"] + 1
    at = timestamp()
    files = json.loads(row["supplement_files"]) + list(added)
    db.execute(
        """UPDATE engineering_tasks SET state=?,version=?,assignee=?,return_kind=?,return_note=?,return_point=?,
           conclusion=?,supplement_files=?,updated=? WHERE id=?""",
        (state, version, assignee, row["return_kind"] if return_kind is None else return_kind,
         row["return_note"] if return_note is None else return_note,
         row["return_point"] if return_note is None else encoded(return_point),
         row["conclusion"] if conclusion is None else conclusion, encoded(files), at, row["id"]),
    )
    event(db, row["id"], version, action, actor, note, at)
    touch_line(db, row["quote_id"], row["line_id"], at)


def act(db, row, action, member, data):
    check_version(row, data)
    state, assignee = row["state"], row["assignee"]
    actor = member_name(db, member)
    if action == "return":
        need(state == "pending" or (state == "working" and assignee == member),
             "只有待接收任务或本人正在处理的任务可退回。", 409)
        kind = data.get("reason")
        note = string(data.get("note"), 1600)
        need(kind in RETURN_REASONS and note, "请选择退回类别并填写具体缺项。")
        point = data.get("point")
        if point is not None:
            need(state == "working", "接单后才可提交图纸标注。", 409)
            files = json.loads(row["packet"])["drawings"] + json.loads(row["supplement_files"])
            point = drawing_point(point, {file["id"] for file in files})
        move(db, row, "技术退回", actor, RETURN_REASONS[kind] + " · " + note, "supplement",
             return_kind=kind, return_note=note, return_point=point)
        return
    original = json.loads(row["packet"])["original"]
    sources = [original, *json.loads(row["supplement_files"])]
    need(any(file["sha256"] == original["sha256"] and
             original_exists(db, row["quote_id"], row["line_id"], file) for file in sources),
         "原图缺失或内容不一致，请先退回补资料。", 409)
    if action == "claim":
        need(state == "pending", "任务已由其他操作更新，请刷新查看。", 409)
        move(db, row, "技术接单", actor, "", "working", assignee=member)
    else:
        need(action == "complete" and state == "working" and assignee == member,
             "只有当前技术经办人可完成核对。", 409)
        note = string(data.get("note"), 1600)
        need(note, "请填写核对结论。")
        move(db, row, "完成核对", actor, note, "done", assignee=member, conclusion=note)


def supplement(db, row, data, uploads):
    check_version(row, data)
    need(row["state"] == "supplement", "只有待补资料的任务可以重提。", 409)
    kind = row["return_kind"]
    need(kind != "revision", "请先上传新版主原图，再重新送技术核对。", 409)
    note = string(data.get("note"), 1600)
    need(note, "请填写补件说明。")
    original = json.loads(row["packet"])["original"]
    qid, lid = row["quote_id"], row["line_id"]
    known = [json.loads(file[0]) for file in db.execute(
        "SELECT meta FROM files WHERE quote_id=? AND line_id=?", (qid, lid)
    )]
    known_hashes = {file["sha256"] for file in known}
    added = []
    need(0 < len(uploads) <= 20, "请选择要补交的资料。")
    if kind == "original":
        need(len(uploads) == 1, "请补交一份当时归档的主原图。")
    for name, content in uploads:
        need(name and content and PurePath(name).suffix.lower() in FILE_TYPES, "补交文件的类型或内容无效。")
        need(len(content) <= 50 * 1024 * 1024, "每份补充资料须小于 50 MiB。", 413)
        digest = hashlib.sha256(content).hexdigest()
        if kind == "original":
            need(digest == original["sha256"], "补交原图与已交接的图版内容不一致。", 409)
            name = original["name"]
        else:
            prior = next((file for file in known if file["sha256"] == digest), None)
            need(not prior or (prior.get("engineeringSupplement") == row["id"]),
                 "此文件属于已归档原图或其他交接版，请上传本版补充资料。", 409)
            need(name.casefold() != original["name"].casefold(),
                 "补充资料须单独命名。更换主原图请走新版核对。", 409)
            if digest in known_hashes:
                continue
        ident = str(uuid.uuid4())
        file = {
            "id": ident, "name": name, "size": len(content), "sha256": digest,
            "revisionLabel": original["revisionLabel"], "engineeringSupplement": row["id"],
        }
        db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (ident, qid, lid, encoded(file), workspace_assets.save(db, "files", content)))
        known_hashes.add(digest)
        added.append(file)
    salesperson = json.loads(row["packet"])["salesperson"]
    move(db, row, "销售补件重提", salesperson, note, "pending", added=added)


def download(db, row, file_id):
    files = json.loads(row["packet"])["drawings"] + json.loads(row["supplement_files"])
    reference = next((file for file in files if file["id"] == file_id), None)
    need(reference, "任务未授权读取此文件。", 404)
    file = db.execute("SELECT meta,content FROM files WHERE id=? AND quote_id=? AND line_id=?",
                      (file_id, row["quote_id"], row["line_id"])).fetchone()
    need(file and file["content"] and hashlib.sha256(file["content"]).hexdigest() == reference["sha256"],
         "交接原件缺失或内容不一致。", 404)
    return reference, file["content"]


def before_selection_change(db, qid, lid, actor):
    row = latest(db, qid, lid)
    if row and row["state"] != "superseded":
        need(row["state"] == "done", "技术核对正在办理。请通过当前交接补件或上传新版原图。", 409)
        move(db, row, "规格更新", actor, "明细已修改，需要重新核对。", "superseded", assignee=row["assignee"])


def before_new_originals(db, doc, line, label, uploads):
    row = latest(db, doc["id"], line["key"])
    if not row:
        return
    need(label and label.casefold() != line["revisionLabel"].casefold(),
         "请填写新的主原图图版。同版资料请在技术交接卡内补交。", 409)
    hashes = {file["sha256"] for file in line["files"]}
    need(all(hashlib.sha256(content).hexdigest() not in hashes for _, content in uploads),
         "上传的主原图与已归档文件内容相同，无法作为新版交接。", 409)
    if row["state"] != "superseded":
        db.execute(
            "UPDATE engineering_configuration_changes SET state='superseded' WHERE task_id=? AND state IN ('pending','applying')",
            (row["id"],),
        )
        move(db, row, "图纸换版", doc["owner"], "主原图换为 " + label + "，需要重新核对。", "superseded",
             assignee=row["assignee"])


def costing_review(db, qid, line):
    review = line.get("engineering")
    if review:
        need(review["state"] == "done" and review["inputRevision"] == line["revision"],
             "此明细须取得当前资料版的技术核对结论后才能提交核算。", 409)
        row = latest(db, qid, line["key"])
        packet = json.loads(row["packet"])
        other_drawings = [file for file in packet["drawings"] if file["id"] != packet["original"]["id"]]
        supplements = json.loads(row["supplement_files"])
        primary = next(file for file in [packet["original"], *supplements] if file["id"] == review["originalFileId"])
        need(original_exists(db, qid, line["key"], primary), "已核对的主原图无法读取，请先核对资料。", 409)
        details = [file for file in supplements if file["sha256"] != primary["sha256"]]
        return {key: review[key] for key in ("id", "drawingRevision", "assignee", "conclusion")}, [primary, *other_drawings, *details]
    return None, line["files"]
