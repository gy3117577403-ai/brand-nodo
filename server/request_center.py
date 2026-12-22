"""Account-scoped request workflow. Only successful journal entries can advance delivery."""
import base64
from contextlib import closing
from datetime import date
from io import BytesIO
import json
import os
from pathlib import Path
import re
import sqlite3
import uuid
import zipfile

from PIL import Image

import release_registry as journal
from workspace_common import encoded, need, string

TEAMS = ("green", "blue")
FINAL = ("已完成", "已撤销")
MIME = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp"}
MAX_BYTES = 8 * 1024**2


def profiles():
    people = {}
    for key in TEAMS:
        prefix = "NODO_REQUEST_" + key.upper()
        people[key] = dict(id=os.getenv(prefix + "_ID"), name=os.getenv(prefix + "_NAME", key))
    return people


def initialize(db):
    for schema in ("cards(number INTEGER PRIMARY KEY, doc TEXT NOT NULL)",
                   "assets(id TEXT PRIMARY KEY, number INTEGER, bytes BLOB NOT NULL)",
                   "seen(actor TEXT, number INTEGER, version INTEGER, PRIMARY KEY(actor,number))",
                   "watch(actor TEXT, number INTEGER, PRIMARY KEY(actor,number))"):
        db.execute("CREATE TABLE IF NOT EXISTS " + schema)


def validate_image(raw):
    try:
        with Image.open(BytesIO(raw), formats=list(MIME)) as image:
            need(image.width * image.height <= 20000000 and not getattr(image, "is_animated", False),
                 "请使用 2000 万像素以内的静态截图。")
            mime = MIME[image.format]
            image.load()
            return mime
    except (OSError, ValueError, Image.DecompressionBombError):
        need(False, "截图无法读取，请使用 PNG、JPEG 或 WebP。")


def uploads(items):
    need(isinstance(items, list) and len(items) <= 6, "单次最多 6 个附件。")
    total = 0
    result = []
    for item in items:
        name = string(item["name"], 150)
        need(name and not re.search(r'[/\\\x00-\x1f]', name), "文件名不合法。")
        raw = base64.b64decode(item["data"], validate=True)
        total += len(raw)
        need(raw and total <= MAX_BYTES, "附件不能为空，单次合计最多 8 MB。")
        suffix = Path(name).suffix.lower()
        if suffix == ".pdf":
            need(raw.startswith(b"%PDF-"), "PDF 格式错误。")
            mime = "application/pdf"
        elif suffix == ".xlsx":
            try:
                with zipfile.ZipFile(BytesIO(raw)) as z:
                    need("xl/workbook.xml" in z.namelist() and not any(
                        n.lower().endswith(".bin") for n in z.namelist()), "仅支持无宏的 xlsx。")
            except zipfile.BadZipFile:
                need(False, "Excel 格式错误。")
            mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        else:
            mime = validate_image(raw)
            name = (Path(name).stem or "截图") + "." + mime.split("/")[-1]
        result.append((dict(id=uuid.uuid4().hex, name=name, mime=mime), raw))
    return result


def event(card, action, name, who="", text="", files=None, **fields):
    card["version"] += 1
    card["updated"] = journal.now()
    card["events"].append(dict(action=action, name=name, who=who, text=text, files=files or [],
                               time=card["updated"], round=card["round"], **fields))


def branch():
    return dict(state="待接单", tasks=[])


def new_card(number, actor, name, data, people):
    keys = data["devs"]
    need(isinstance(keys, list) and 1 <= len(keys) <= 2 and all(k in TEAMS for k in keys)
         and len(set(keys)) == len(keys) and all(people[k]["id"] for k in keys), "请指定已绑定的开发人员。")
    title, detail = string(data["title"], 90), string(data["text"], 4000)
    need(title and detail, "请填写需求标题和具体内容。")
    module = string(data["module"], 30)
    need(module and data["priority"] in ("普通", "重要", "紧急"), "请检查模块与优先级。")
    due = string(data.get("due"), 10)
    if due:
        need(date.fromisoformat(due).isoformat() == due and due >= journal.now()[:10], "期望日期不能早于今天。")
    return dict(number=number, code=f"REQ-{number:06d}", version=0, round=1, title=title,
                creator=actor.id, owner=name, team=string(data.get("department"), 50) or ("办公组" if actor.team == "office" else actor.team),
                module=module, priority=data["priority"], due=due, public=data.get("public") is True,
                page=string(data.get("page"), 100), criteria=string(data.get("criteria"), 1500),
                lead=keys[0], branches={k: branch() for k in keys}, state="处理中", events=[])


def allowed(c, mine, dev):
    state = c["state"]
    actions = ["讨论"]
    if state in FINAL:
        return []
    if mine:
        actions += ["确认完成", "继续修改"] if state == "待验收" else ["撤销"]
        if any(b["state"] == "待补充" for b in c["branches"].values()):
            actions.append("补充资料")
    if dev in c["branches"] and state == "处理中":
        actions += {"待接单": ["接单", "要求补充"], "待补充": [], "已暂停": ["恢复"],
                    "开发中": ["提交测试", "要求补充", "暂停", "添加子任务", "切换子任务"],
                    "测试中": ["测试通过", "测试退回"], "已就绪": []}[c["branches"][dev]["state"]]
        if dev == c["lead"]:
            actions += ["转交"] if len(c["branches"]) == 1 else ["移交主责"]
    if dev == c["lead"] and state == "待发布":
        actions.append("关联发布")
    return actions


def deliver(c, row):
    c["state"] = "待验收"
    event(c, "已发布", row["publisher"], text=row["title"], release=row["id"], label=row["version"])


def transition(c, data, dev, name, people, history, files):
    action = data["action"]
    text = string(data.get("text"), 4000)
    fields = {}
    branches = c["branches"]
    current = branches.get(dev)
    if action in ("要求补充", "暂停", "测试退回", "继续修改", "撤销", "转交", "移交主责", "添加子任务"):
        need(text, "请填写具体说明。")
    if action in ("讨论", "补充资料", "提交测试"):
        need(text or files, "请填写说明或添加附件。")
    if action == "关联发布":
        row = next((r for r in history if r["id"] == data.get("release") and r["mode"] == "发布"
                    and r["time"] >= c["ready"]), None)
        need(row, "请选择本轮就绪后成功发布的版本。")
        event(c, action, name, dev, text, files)
        deliver(c, row)
        return
    if action in ("接单", "恢复", "测试退回"):
        current["state"] = "开发中"
    elif action == "要求补充":
        current["state"] = "待补充"
    elif action == "补充资料":
        for b in branches.values():
            if b["state"] == "待补充":
                b["state"] = "待接单"
    elif action == "暂停":
        current["state"] = "已暂停"
    elif action == "添加子任务":
        need(len(text) <= 200 and len(current["tasks"]) < 50, "最多 50 项，每项 200 字。")
        current["tasks"].append(dict(title=text, done=False))
    elif action == "切换子任务":
        index = data["index"]
        need(type(index) is int and 0 <= index < len(current["tasks"]), "子任务已变化。")
        task = current["tasks"][index]
        task["done"] = not task["done"]
        text = ("完成 " if task["done"] else "重开 ") + task["title"]
    elif action == "提交测试":
        need(all(t["done"] for t in current["tasks"]), "还有未完成的子任务。")
        current["state"] = "测试中"
    elif action == "测试通过":
        current["state"] = "已就绪"
        if all(b["state"] == "已就绪" for b in branches.values()):
            c.update(state="待发布", ready=journal.now())
    elif action in ("转交", "移交主责"):
        other = next(k for k in TEAMS if k != dev)
        need(people[other]["id"], "接收人尚未绑定。")
        if action == "转交":
            branches[other] = branches.pop(dev)
            branches[other]["state"] = "待接单"
        c["lead"] = other
        text = "交给" + people[other]["name"] + " · " + text
    elif action == "继续修改":
        targets = data.get("targets")
        need(isinstance(targets, list) and targets and all(t in branches for t in targets), "请选择返修人员。")
        for key in targets:
            branches[key]["state"] = "待接单"
        c.update(state="处理中", round=c["round"] + 1)
        fields["targets"] = targets
    elif action in ("确认完成", "撤销"):
        c["state"] = "已完成" if action == "确认完成" else "已撤销"
    event(c, action, name, dev, text, files, **fields)


def visible(c, actor, dev):
    return c["public"] or c["creator"] == actor.id or dev in c["branches"] or actor.role == "admin"


def save(db, card):
    db.execute("INSERT OR REPLACE INTO cards VALUES(?,?)", (card["number"], encoded(card)))


def ack(db, actor, card):
    db.execute("INSERT OR REPLACE INTO seen VALUES(?,?,?)", (actor.id, card["number"], card["version"]))


def process(db, actor, data, history, attachments):
    people = profiles()
    dev = next((k for k in TEAMS if people[k]["id"] == actor.id), "")
    name = people[dev]["name"] if dev else actor.name
    action = data.get("action", "列表")
    n = data.get("number")
    cards = {i: json.loads(raw) for i, raw in db.execute("SELECT number,doc FROM cards")}
    cards = {i: c for i, c in cards.items() if visible(c, actor, dev)}
    if action == "附件":
        need(n in cards and any(f["id"] == data["file"] for e in cards[n]["events"] for f in e["files"]),
             "附件不可用。", 403)
        return db.execute("SELECT bytes FROM assets WHERE number=? AND id=?", (n, data["file"])).fetchone()[0]
    for c in cards.values():
        if c["state"] == "待发布":
            ref = c["code"] + ":" + str(c["round"])
            for r in reversed(history):
                if r["mode"] == "发布" and r["time"] >= c["ready"] and ref in r.get("requests", []):
                    deliver(c, r)
                    save(db, c)
                    break
    if action != "列表":
        meta = [f for f, _ in attachments]
        if action == "发布需求":
            n = db.execute("SELECT coalesce(max(number),0)+1 FROM cards").fetchone()[0]
            c = cards[n] = new_card(n, actor, name, data, people)
            event(c, action, name, dev, string(data["text"]), meta)
            save(db, c)
        else:
            need(n in cards, "无权访问此需求。", 403)
            c = cards[n]
            need(data.get("version") == c["version"], "需求已变化，请刷新核对后提交。", 409)
            if action == "关注":
                if data.get("follow") is True:
                    db.execute("INSERT OR IGNORE INTO watch VALUES(?,?)", (actor.id, n))
                else:
                    db.execute("DELETE FROM watch WHERE actor=? AND number=?", (actor.id, n))
            elif action != "已读":
                need(action in allowed(c, c["creator"] == actor.id, dev), "当前账号或节点不能执行此操作。", 403)
                transition(c, data, dev, name, people, history, meta)
                save(db, c)
        if action not in ("关注", "已读"):
            for f, raw in attachments:
                db.execute("INSERT INTO assets VALUES(?,?,?)", (f["id"], n, raw))
        ack(db, actor, c)
    seen = dict(db.execute("SELECT number,version FROM seen WHERE actor=?", (actor.id,)))
    watching = {r[0] for r in db.execute("SELECT number FROM watch WHERE actor=?", (actor.id,))}
    for i, c in cards.items():
        mine = c.pop("creator") == actor.id
        involved = mine or dev in c["branches"] or i in watching
        mentions = involved and any("@" + name in e["text"] for e in c["events"][seen.get(i, 0):])
        c.update(mine=mine, mentioned=mentions, actions=allowed(c, mine, dev), following=i in watching,
                 unread=involved and seen.get(i, 0) < c["version"])
    return dict(cards=list(cards.values()), dev=dev, manager=actor.role == "admin", name=name, selected=n,
                today=journal.now()[:10], people={k: v["name"] for k, v in people.items() if v["id"]},
                releases=[{k: r[k] for k in ("id", "version", "title", "time")} for r in history if r["mode"] == "发布"])


def serve(handler):
    need(handler.command == "POST" and handler.headers.get("Origin") == handler.office_origin
         and handler.headers.get_content_type() == "application/json", "请从工作台打开需求中心。", 403)
    length = int(handler.headers.get("Content-Length", 0))
    need(0 < length <= 12 * 1024**2, "请缩小附件。", 413)
    data = json.loads(handler.rfile.read(length))
    actor = handler.principal
    need(isinstance(data, dict) and data.get("actor") == actor.id, "账号已切换，请刷新页面。", 409)
    path = str(handler.server.db_path)
    source = Path(os.getenv("NODO_RELEASE_JOURNAL", path + ".releases.json"))
    attachments = uploads(data.get("files", []))
    with closing(sqlite3.connect(path + ".requests", timeout=8)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        initialize(db)
        history = journal.read(source)["history"] if source.is_file() else []
        result = process(db, actor, data, history, attachments)
    if isinstance(result, bytes):
        return handler.reply(200, result, "application/octet-stream")
    return handler.reply(200, encoded(result).encode())
