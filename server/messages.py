"""Local NODO conversations. Room membership never changes workspace access."""
import base64
import binascii
import hashlib
from contextlib import closing
from io import BytesIO
import json
from pathlib import PurePath
import threading
import time
from urllib.parse import parse_qs, quote
import uuid

import accounts
import message_topics as topics
import order_work
from workspace_common import encoded, need, string, uid

PATH = "/api/workspace/messages"
BULLETIN = "company"
ROLES = {"admin", "sales", "engineering"}
PAGE = 48
MAX_BYTES = 10 * 1024 * 1024
SCHEMA = """
CREATE TABLE IF NOT EXISTS message_rooms(
    company TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL,
    title TEXT NOT NULL, owner TEXT NOT NULL, created INTEGER NOT NULL, team TEXT NOT NULL DEFAULT '',
    pair TEXT, source TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '', task TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(company,id), UNIQUE(company,pair)
);
CREATE TABLE IF NOT EXISTS message_members(
    company TEXT NOT NULL, room TEXT NOT NULL, person TEXT NOT NULL REFERENCES office_accounts(id),
    cursor INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, muted INTEGER NOT NULL DEFAULT 0,
    opened INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(company,room,person), FOREIGN KEY(company,room) REFERENCES message_rooms(company,id)
);
CREATE INDEX IF NOT EXISTS msg_inbox ON message_members(company,person,room);
CREATE TABLE IF NOT EXISTS message_posts(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, company TEXT NOT NULL, room TEXT NOT NULL,
    author TEXT NOT NULL REFERENCES office_accounts(id), sent INTEGER NOT NULL, body TEXT NOT NULL,
    mentions TEXT NOT NULL, parent INTEGER REFERENCES message_posts(seq), nonce TEXT NOT NULL,
    checksum TEXT NOT NULL, UNIQUE(company,author,nonce),
    FOREIGN KEY(company,room) REFERENCES message_rooms(company,id)
);
CREATE INDEX IF NOT EXISTS msg_history ON message_posts(company,room,seq);
CREATE TABLE IF NOT EXISTS message_files(
    company TEXT NOT NULL, id TEXT NOT NULL, post INTEGER NOT NULL REFERENCES message_posts(seq),
    name TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL, thumb BLOB,
    PRIMARY KEY(company,id)
);
CREATE INDEX IF NOT EXISTS msg_by_post ON message_files(company,post);
"""


def now():
    return time.time_ns() // 1000000


class Changes:
    """Notify only affected clients. Never hold a DB transaction open during a wait."""
    def __init__(self):
        self.signal = threading.Condition()
        self.seed = uuid.uuid4().hex
        self.bookmarks = {}

    def listen(self, actor, since):
        def token():
            return self.bookmarks.get(actor, self.seed)
        with self.signal:
            if since == token():
                self.signal.wait_for(lambda: token() != since, timeout=12)
            return token()

    def publish(self, members):
        with self.signal:
            token = uuid.uuid4().hex
            self.bookmarks.update({p: token for p in members})
            self.signal.notify_all()


def exact(data, keys):
    need(type(data) is dict and set(data) <= set(keys.split()), "请检查提交内容。")


def number(data, key):
    value = data.get(key, 0)
    need(type(value) is int and 0 <= value < 2**63, "消息位置无效。")
    return value


def identity_list(value, valid):
    need(type(value) is list and all(type(k) is str and k in valid for k in value)
         and len(value) == len(set(value)), "名单已变化或超出可选范围，请重新选择。")
    return value


def receive_files(items):
    need(isinstance(items, list) and len(items) <= 4, "一次最多发送 4 个文件。")
    total = 0
    result = []
    for item in items:
        exact(item, "name data")
        name = string(item["name"], 150)
        need(name and not any(ch in "/\\:" or ord(ch) < 32 or 0x202a <= ord(ch) <= 0x202e for ch in name),
             "文件名无效。")
        suffix = PurePath(name).suffix.lower()
        need(suffix in {*order_work.TYPES, ".docx", ".xlsx", ".dwg", ".dxf", ".step", ".stp", ".zip", ".txt"},
             "暂不支持此文件格式。")
        try:
            raw = base64.b64decode(string(item["data"], 14_000_000), validate=True)
        except (binascii.Error, ValueError):
            need(False, "文件读取失败，请重新选择。")
        total += len(raw)
        need(raw and total <= MAX_BYTES, "文件不能为空，合计不能超过 10 MB。")
        mime, magic = order_work.TYPES.get(suffix, ("application/octet-stream", b""))
        need(raw.startswith(magic), "文件类型和内容不一致。")
        small = None
        if mime.startswith("image/"):
            from PIL import Image, ImageOps
            try:
                with Image.open(BytesIO(raw), formats=["JPEG", "PNG"]) as image:
                    need(image.width * image.height <= 32_000_000, "图片分辨率过高。")
                    image.thumbnail((720, 560))
                    image = ImageOps.exif_transpose(image).convert("RGBA")
                    clean = Image.new("RGB", image.size, "white")
                    clean.paste(image, mask=image.getchannel("A"))
                    out = BytesIO()
                    clean.save(out, format="JPEG", quality=88)
                    small = out.getvalue()
            except (OSError, ValueError, Image.DecompressionBombError, SyntaxError, OverflowError):
                need(False, "图片已损坏，请重新选择。")
        result.append((str(uuid.uuid4()), name, len(raw), mime, raw, small))
    return result


def role(person):
    if person.role == "sales" and person.review_quotes:
        return "销售主管"
    return {"sales":"销售", "admin":"管理员", "engineering":"技术", "costing":"核算"}[person.role]


class Inbox:
    def __init__(self, db, company, actor):
        self.db, self.company, self.actor = db, company, actor
        bound = {r[0] for r in db.execute("SELECT account_id FROM office_staff_bindings")}
        self.all = {k:p for k,p in order_work.roster(db).items() if k not in bound and p.role in ROLES}
        self.me = actor.id
        need(self.all.get(self.me) == actor, "身份已变化，请重新登录。", 403)
        self.people = {k:p for k,p in self.all.items() if p.id == self.me or actor.team and p.team == actor.team}
        self.publish = actor.can_review_quotes
        self.notify = {self.me}
        self.visible = {}
        self.sources = {}

    def cards(self):
        return topics.topics(self.db, self.company, self.actor, self.people)

    def source(self, kind, ref, task):
        key = kind, ref, task
        if key not in self.sources:
            self.sources[key] = topics.lookup(self.db, self.company, self.actor, self.people, kind, ref, task)
        return self.sources[key]

    def visible_room(self, row):
        if not row:
            return None
        rid, kind = row["id"], row["kind"]
        if rid in self.visible:
            return self.visible[rid]
        bulletin = kind == "notice"
        card = None
        if bulletin:
            ids = list(self.all)
        else:
            if not self.actor.team or self.actor.team != row["team"]:
                return None
            members = self.db.execute("SELECT person FROM message_members WHERE company=? AND room=? ORDER BY rowid",
                                      (self.company, rid))
            ids = [m[0] for m in members if m[0] in self.people]
            if self.me not in ids or kind == "direct" and len(ids) != 2:
                return None
            if row["source"]:
                card = self.source(row["source"], row["ref"], row["task"])
                if not card:
                    return None
                ids = [i for i in ids if i in card["eligible"]]
        if self.me not in ids:
            return None
        name = row["title"]
        if kind == "direct":
            name = self.people[next(i for i in ids if i != self.me)].name
        info = dict(id=rid, kind=kind, title=name, created=row["created"], revision=row["revision"],
                    members=ids if not bulletin else [], owner=row["owner"], count=len(ids),
                    post=not bulletin or self.publish, card=card,
                    manage=kind in ("group", "project") and row["owner"] == self.me)
        self.visible[rid] = info
        return info

    def room(self, rid):
        need(type(rid) is str, "请选择会话。")
        row = self.db.execute("SELECT * FROM message_rooms WHERE company=? AND id=?",(self.company, rid)).fetchone()
        info = self.visible_room(row)
        need(info, "会话不存在或你已无权查看。", 403)
        return info

    def rooms(self):
        rows = self.db.execute("""SELECT r.*,COALESCE(m.cursor,0) AS cursor,m.pinned,m.muted,m.opened
           FROM message_rooms r LEFT JOIN message_members m
           ON m.company=r.company AND m.room=r.id AND m.person=?
           WHERE r.company=? AND (m.person IS NOT NULL OR r.kind='notice')""", (self.me, self.company))
        for row in rows:
            info = self.visible_room(row)
            if not info:
                continue
            args = self.company, row["id"]
            last = self.db.execute("""SELECT p.seq,p.sent,p.author,p.body,
                (SELECT name FROM message_files WHERE post=p.seq LIMIT 1) AS file
                FROM message_posts p WHERE company=? AND room=? ORDER BY seq DESC LIMIT 1""", args).fetchone()
            if not last and info["kind"] == "direct" and info["owner"] != self.me and not row["opened"]:
                # Opening a blank composer must not notify the other side.
                continue
            unread = self.db.execute("""SELECT count(*),sum(CASE WHEN EXISTS(
                SELECT 1 FROM json_each(p.mentions) WHERE value=?) OR par.author=? THEN 1 ELSE 0 END)
                FROM message_posts p LEFT JOIN message_posts par ON p.parent=par.seq
                WHERE p.company=? AND p.room=? AND p.seq>? AND p.author!=?""",
                (self.me, self.me, *args, row["cursor"], self.me)).fetchone()
            recent = ""
            if last:
                who = self.all.get(last["author"])
                prefix = "" if info["kind"] == "direct" else ("我" if last["author"] == self.me else who.name if who else "原成员") + "："
                recent = prefix + (last["body"][:82] or "[文件] " + (last["file"] or ""))
            yield dict(**info, last=last["seq"] if last else 0, updated=last["sent"] if last else row["created"],
                       summary=recent, pinned=bool(row["pinned"]), muted=bool(row["muted"]),
                       unread=unread[0], important=unread[1] or 0, cursor=row["cursor"])

    def overview(self):
        people = [dict(id=p.id, name=p.name, job=role(p), handle=p.username) for p in self.people.values()]
        return dict(people=people, rooms=list(self.rooms()), publish=self.publish)

    def start(self, data):
        exact(data, "kind title members topic")
        kind = data.get("kind")
        need(kind in ("direct", "group", "project"), "请选择会话类型。")
        ids = identity_list(data["members"], self.people)
        need(self.actor.team and self.me not in ids and 1 <= len(ids) <= 124, "请选择其他成员。")
        ids = [self.me, *ids]
        title = string(data.get("title"), 48)
        pair = None
        source = ref = task = ""
        if kind == "direct":
            need(len(ids) == 2 and not title and not data.get("topic"), "私聊只能选择一人。")
            pair = encoded([self.actor.team,*sorted(ids)])
            row = self.db.execute("SELECT id FROM message_rooms WHERE company=? AND pair=?",
                                  (self.company, pair)).fetchone()
            if row:
                rid = self.room(row["id"])["id"]
                self.db.execute("UPDATE message_members SET opened=1 WHERE company=? AND room=? AND person=?",
                                (self.company,rid,self.me))
                return dict(room=rid)
        else:
            if kind == "project":
                target = data.get("topic")
                exact(target, "kind ref task")
                source, ref, task = (string(target.get(k), 150) for k in ("kind","ref","task"))
                card = self.source(source, ref, task)
                need(card and set(ids) <= set(card["eligible"]), "请选择可查看该业务的同组成员。", 403)
                title = card["label"] + " · " + (task or card["number"])
                rows = self.db.execute("""SELECT * FROM message_rooms WHERE company=? AND source=? AND ref=? AND task=?""",
                                       (self.company, source, ref, task))
                for row in rows:
                    room = self.visible_room(row)
                    if room and set(ids) == set(room["members"]):
                        return dict(room=room["id"])
            else:
                need(title and title != "公司公告" and not data.get("topic") and all(ord(c)>=32 for c in title),
                     "请填写有效的群名称。")
        rid = str(uuid.uuid4())
        self.db.execute("""INSERT INTO message_rooms(company,id,kind,title,owner,created,pair,source,ref,task,team)
            VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (self.company,rid,kind,title,self.me,now(),pair,source,ref,task,self.actor.team))
        self.db.executemany("INSERT INTO message_members(company,room,person) VALUES(?,?,?)",
                            [(self.company,rid,p) for p in ids])
        self.notify.update(ids)
        return dict(room=rid)

    def change(self, data):
        exact(data,"room revision members title leave")
        room = self.room(data["room"])
        rid = room["id"]
        need(room["kind"] in ("group","project"), "此会话不能调整成员。", 403)
        need(number(data,"revision") == room["revision"], "成员已有变化，请重新打开。", 409)
        self.notify.update(room["members"])
        title, owner = room["title"], room["owner"]
        if data.get("leave") is True:
            ids = [p for p in room["members"] if p != self.me]
            if owner == self.me:
                owner = ids[0] if ids else ""
        else:
            need(room["manage"], "仅群主能管理此会话。", 403)
            ids = identity_list(data["members"], room["card"]["eligible"] if room["card"] else self.people)
            need(self.me in ids and len(ids) <= 125, "请保留群主。")
            if room["kind"] == "group":
                title = string(data.get("title"),48)
                need(title and title != "公司公告" and all(ord(c)>=32 for c in title), "请填写有效的群名称。")
            need(set(ids) != set(room["members"]) or title != room["title"], "未修改群资料。")
        self.db.execute("""UPDATE message_rooms SET title=?,owner=?,revision=revision+1
                        WHERE company=? AND id=?""", (title,owner,self.company,rid))
        current = {row[0] for row in self.db.execute("SELECT person FROM message_members WHERE company=? AND room=?",
                                                       (self.company,rid))}
        self.db.executemany("DELETE FROM message_members WHERE company=? AND room=? AND person=?",
                            [(self.company,rid,k) for k in current-set(ids)])
        self.db.executemany("INSERT INTO message_members(company,room,person) VALUES(?,?,?)",
                            [(self.company,rid,k) for k in ids if k not in current])
        self.visible.pop(rid, None)
        self.notify.update(current | set(ids))
        return {"room": rid if self.me in ids else None}

    def setting(self, data):
        exact(data, "room muted pinned read")
        room = self.room(data["room"])
        args = self.company, room["id"], self.me
        self.db.execute("INSERT OR IGNORE INTO message_members(company,room,person) VALUES(?,?,?)", args)
        for name in ("muted", "pinned"):
            if name in data:
                need(type(data[name]) is bool,"设置值无效。")
                self.db.execute(f"UPDATE message_members SET {name}=? WHERE company=? AND room=? AND person=?",
                                (data[name], *args))
        if "read" in data:
            seq = number(data, "read")
            need(self.find(room["id"], seq), "消息未找到。", 404)
            self.db.execute("""UPDATE message_members SET cursor=MAX(cursor,?)
                             WHERE company=? AND room=? AND person=?""", (seq, *args))
        return {"saved":True}

    def find(self, rid, seq):
        return self.db.execute("SELECT * FROM message_posts WHERE company=? AND room=? AND seq=?",
                               (self.company,rid,seq)).fetchone()

    def send(self, data):
        exact(data, "room text mentions parent files nonce")
        room = self.room(data["room"])
        rid = room["id"]
        need(room["post"], "只有管理员和销售主管可以发布公司公告。", 403)
        text = string(data.get("text"), 4000)
        need(text or data.get("files"), "请填写消息或添加文件。")
        parent = number(data, "parent")
        need(not parent or self.find(rid,parent), "引用消息不属于这个会话。")
        mentions = identity_list(data.get("mentions", []), room["members"])
        need(self.me not in mentions, "不能提醒自己。")
        need(room["kind"] != "notice" or not parent, "公司公告不支持引用回复。")
        nonce = uid(data["nonce"])
        checksum = hashlib.sha256(json.dumps(data,sort_keys=True).encode()).hexdigest()
        old = self.db.execute("""SELECT seq,checksum FROM message_posts
            WHERE company=? AND author=? AND nonce=?""", (self.company,self.me,nonce)).fetchone()
        if old:
            need(old["checksum"] == checksum, "已处理过该请求，请核对消息。",409)
            return dict(seq=old["seq"])
        files = receive_files(data.get("files", []))
        seq = self.db.execute("""INSERT INTO message_posts(company,room,author,sent,body,mentions,parent,nonce,checksum)
             VALUES(?,?,?,?,?,?,?,?,?)""",
             (self.company,rid,self.me,now(),text,encoded(mentions),parent or None,nonce,checksum)).lastrowid
        self.db.executemany("INSERT INTO message_files VALUES(?,?,?,?,?,?,?,?)",
                            [(self.company,key,seq,*rest) for key,*rest in files])
        self.notify.update(self.all if rid == BULLETIN else room["members"])
        return dict(seq=seq)

    def file_list(self, seq):
        return [dict(r) for r in self.db.execute("""SELECT id,name,size,mime,thumb IS NOT NULL AS picture
               FROM message_files WHERE company=? AND post=? ORDER BY rowid""",(self.company,seq))]

    def label(self, person):
        item = self.all.get(person)
        return item.name if item else "原成员"

    def post(self, row):
        parent = self.find(row["room"], row["parent"]) if row["parent"] else None
        return dict(seq=row["seq"], room=row["room"], author=row["author"], name=self.label(row["author"]),
                    sent=row["sent"], text=row["body"], files=self.file_list(row["seq"]),
                    mentions=[dict(id=p,name=self.label(p)) for p in json.loads(row["mentions"])],
                    reply=dict(seq=parent["seq"], name=self.label(parent["author"]),
                               text=parent["body"][:120] or "[文件]") if parent else None)

    def history(self, data):
        exact(data,"room before around after")
        rid = self.room(data["room"])["id"]
        before, around, after = (number(data,k) for k in ("before","around","after"))
        need(sum(bool(i) for i in [before,around,after])<=1,"一次只能定位一条消息。")
        sql = "SELECT * FROM message_posts WHERE company=? AND room=? "
        args = (self.company,rid)
        if around:
            need(self.find(rid,around),"找不到该条消息。",404)
            leading = list(self.db.execute(sql+"AND seq<? ORDER BY seq DESC LIMIT ?",(*args,around,PAGE//2)))
            rows = list(reversed(leading))+list(self.db.execute(sql+"AND seq>=? ORDER BY seq LIMIT ?",(*args,around,PAGE)))
        elif after:
            rows = list(self.db.execute(sql+"AND seq>? ORDER BY seq LIMIT ?",(*args,after,PAGE)))
        else:
            rows = list(reversed(list(self.db.execute(sql+"AND seq<? ORDER BY seq DESC LIMIT ?",
                                                      (*args,before or 2**63-1,PAGE)))))
        first, last = self.db.execute("SELECT MIN(seq),MAX(seq) FROM message_posts WHERE company=? AND room=?",args).fetchone()
        return dict(items=[self.post(r) for r in rows], older=bool(rows and rows[0]["seq"]>first),
                    newer=bool(rows and rows[-1]["seq"]<last))

    def search(self, data):
        exact(data,"room query files before")
        query = string(data.get("query"),100).lower()
        only_files = data.get("files") is True
        need(query or only_files, "请输入关键词。")
        rooms = [self.room(data["room"])] if data.get("room") else self.rooms()
        ids = [r["id"] for r in rooms]
        if not ids:
            return {"items":[],"more":False}
        rows = list(self.db.execute("""SELECT p.* FROM message_posts p WHERE p.company=?
            AND p.room IN (SELECT value FROM json_each(?)) AND p.seq<?
            AND ((?=0 AND instr(lower(p.body),?)) OR EXISTS(
                SELECT 1 FROM message_files f WHERE f.company=p.company AND f.post=p.seq AND instr(lower(f.name),?)))
            ORDER BY p.seq DESC LIMIT ?""", (self.company,encoded(ids),number(data,"before") or 2**63-1,
                                            only_files,query,query,PAGE+1)))
        return dict(items=[self.post(r) for r in rows[:PAGE]],more=len(rows)>PAGE)

    def download(self, ident, thumb):
        row = self.db.execute("""SELECT f.*,p.room FROM message_files f JOIN message_posts p
            ON p.seq=f.post AND p.company=f.company WHERE f.company=? AND f.id=?""",
            (self.company,uid(ident))).fetchone()
        need(row, "找不到该附件。",404)
        self.room(row["room"])
        need(not thumb or row["thumb"], "没有图片预览。",404)
        return row["name"],row["thumb"] if thumb else row["content"],"image/jpeg" if thumb else row["mime"]


def initialize(db, company):
    db.execute("""INSERT OR IGNORE INTO message_rooms(company,id,kind,title,owner,created)
               VALUES(?,?,'notice','公司公告','',0)""", (company,BULLETIN))


def serve(handler, company, route):
    actor = handler.principal
    need(handler.office_origin and actor and actor.role in ROLES
         and not actor.temporary, "请登录工作台后使用消息。",403)
    need(handler.headers.get("X-NODO-Request")=="messages","请从工作台进入消息。",403)
    token = accounts.read_token(handler.headers.get("Cookie"))
    hub = vars(handler.server).setdefault("message_changes", Changes())
    if handler.command == "GET":
        params = parse_qs(route.query)
        need(handler.headers.get("X-NODO-Actor")==actor.id, "账号已切换，请刷新。",409)
        with closing(handler.connect_workspace()) as db:
            db.execute("BEGIN")
            need(accounts.session_account(db,token)==actor,"登录已失效。",401)
            box = Inbox(db,company,actor)
            thumb = params.get("thumb")==["1"]
            name, body, mime = box.download(params.get("file",[""])[0],thumb)
        disposition = "inline" if thumb else "attachment"
        return handler.reply(200, body, mime, extra={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(name,safe='')}",
            "Content-Security-Policy":"sandbox; default-src 'none'",
            "Cross-Origin-Resource-Policy":"same-origin"})
    need(handler.command=="POST" and handler.headers.get("Origin")==handler.office_origin, "请求来源无效。",403)
    need(handler.headers.get_content_type()=="application/json","请提交消息内容。",415)
    length = int(handler.headers.get("Content-Length",0))
    need(0 < length <= 14_300_000, "消息内容过大。",413)
    body = json.loads(handler.rfile.read(length))
    exact(body,"op actor data")
    need(body.get("actor")==actor.id, "账号已切换，请刷新页面。",409)
    op = body["op"]
    data = body.get("data",{})
    need(type(data) is dict and isinstance(op,str),"消息格式无效。")
    mutations = {"send","setting","change","start"}
    need(op in mutations or op in ("sync","history","search","topics"),"未知消息操作。")
    if op == "sync":
        exact(data,"since")
        bookmark = hub.listen(actor.id,string(data.get("since"),64))
    with closing(handler.connect_workspace()) as db, db:
        db.execute("BEGIN IMMEDIATE" if op in mutations else "BEGIN")
        need(accounts.session_account(db,token)==actor,"登录已失效，请重新登录。",401)
        box = Inbox(db,company,actor)
        if op=="sync":
            result = dict(**box.overview(), since=bookmark)
        elif op=="topics":
            exact(data,"")
            result = dict(items=list(box.cards()))
        else:
            result = getattr(box,op)(data)
        if op in {"start","change"}:
            accounts.audit(db,actor.id,"新建或进入会话" if op=="start" else "更新会话成员",result["room"] or data["room"])
    if op in mutations:
        hub.publish(box.notify)
    handler.reply(200,encoded(result).encode(),extra={"Cross-Origin-Resource-Policy":"same-origin"})
