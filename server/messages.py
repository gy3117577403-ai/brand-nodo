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
SHARES = {"order": "订单", "quote": "报价", "product": "产品", "drawing": "原图"}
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
CREATE TABLE IF NOT EXISTS message_order_context(
    post INTEGER PRIMARY KEY REFERENCES message_posts(seq),
    task TEXT NOT NULL, line INTEGER NOT NULL, question TEXT, event TEXT
);
CREATE TABLE IF NOT EXISTS message_shares(
    post INTEGER PRIMARY KEY REFERENCES message_posts(seq), kind TEXT NOT NULL
);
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


def receive_files(items, *, images_only=False):
    need(isinstance(items, list) and len(items) <= 4, "一次最多发送 4 个文件。")
    total = 0
    result = []
    for item in items:
        exact(item, "name data")
        name = string(item.get("name"), 150)
        need(name and not any(ch in "/\\:" or ord(ch) < 32 or 0x202a <= ord(ch) <= 0x202e for ch in name),
             "文件名无效。")
        suffix = PurePath(name).suffix.lower()
        if images_only:
            need(suffix in (".jpg", ".jpeg", ".png"), "疑问附图仅支持 PNG 或 JPG 图片。")
        need(suffix in {*order_work.TYPES, ".docx", ".xlsx", ".dwg", ".dxf", ".step", ".stp", ".zip", ".txt"},
             "暂不支持此文件格式。")
        try:
            raw = base64.b64decode(string(item.get("data"), 14_000_000), validate=True)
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


def order_key(ref):
    # Different shape from a one-to-one conversation's [team, first, second].
    return encoded(["order", ref])


def product(room, context):
    exact(context, "task line")
    card = room.get("card") or {}
    task, line = context.get("task"), context.get("line")
    need(card.get("orderRoom") and type(line) is int and
         any(item["task"] == task and item["line"] == line for item in card["lines"]),
         "该产品不属于当前任务或已转派。", 403)
    return task, line


def share_title(room, kind, target):
    """A share is only a pointer to this room's live, recipient-specific business projection."""
    card = room.get("card") or {}
    need(isinstance(kind, str) and kind in SHARES and card, "请选择本会话关联的业务。", 403)
    if kind in ("order", "quote"):
        need(card["kind"] == kind, "业务与当前会话不符。", 403)
    else:
        item = next((line for line in card.get("lines", []) if (line["task"], line["line"]) == target), None)
        need(item and (kind != "drawing" or item.get("fileId")), "本产品或交接原图已不可用。", 403)
    return "[" + SHARES[kind] + "]"


def scope(rooms, context=None):
    """Apply the same live product filter before pagination, summaries, search and unread counts."""
    if context is not None:
        return (" AND EXISTS (SELECT 1 FROM message_order_context x WHERE x.post=p.seq AND x.task=? AND x.line=?)",
                product(rooms[0], context))
    allowed = [[r["id"], item["task"], item["line"]] for r in rooms
               for item in (r.get("card") or {}).get("lines", [])]
    return (""" AND NOT EXISTS (SELECT 1 FROM message_order_context x WHERE x.post=p.seq AND NOT EXISTS (
        SELECT 1 FROM json_each(?) acl WHERE json_extract(acl.value,'$[0]')=p.room
          AND json_extract(acl.value,'$[1]')=x.task AND json_extract(acl.value,'$[2]')=x.line))""",
            (encoded(allowed),))


class Inbox:
    def __init__(self, db, company, actor):
        self.db, self.company, self.actor = db, company, actor
        import staff_business
        people = staff_business.workspace_people(db, order_work.roster(db))
        self.all = {k:p for k,p in people.items() if p.role in ROLES}
        self.me = actor.id
        need(self.all.get(self.me) == actor, "身份已变化，请重新登录。", 403)
        self.people = {k:p for k,p in self.all.items() if p.id == self.me or actor.team and p.team == actor.team}
        self.publish = actor.can_review_quotes
        self.notify = {self.me}
        self.visible = {}
        self.sources = {}
        self.policies = {}

    def order_card(self, ref):
        if ref not in self.sources:
            row = self.db.execute(order_work.SOURCE+" AND o.id=?", (self.company,ref)).fetchone()
            if not row or row["team"] != self.actor.team:
                return None
            case = order_work.Order(self.db, self.company, self.actor, row, self.people)
            self.sources[ref] = topics.room_card(case, row, self.people, self.policies)
        return self.sources[ref]

    def orderRoom(self, data):
        """Opt-in on first discussion. Never merge or promote a private project conversation."""
        exact(data, "ref")
        ref = string(data.get("ref"), 100)
        card = self.order_card(ref)
        need(card, "此订单没有可参与的技术交接。", 403)
        key = order_key(ref)
        row = self.db.execute("SELECT id FROM message_rooms WHERE company=? AND pair=?", (self.company,key)).fetchone()
        if row:
            rid = row["id"]
        else:
            rid = str(uuid.uuid4())
            self.db.execute("""INSERT INTO message_rooms(company,id,kind,title,owner,created,team,pair,source,ref)
                VALUES(?,?,'project',?,'',?,?,?,'order',?)""", (self.company, rid, ref, now(), self.actor.team, key, ref))
            self.notify.update(card["eligible"])
        self.room(rid)
        return {"room":rid}

    def cards(self):
        return topics.topics(self.db, self.company, self.actor, self.people)

    def applying(self, data):
        """Small, permission-checked probe for CAD completion without a new chat event."""
        exact(data, "room")
        card = self.room(data.get("room")).get("card") or {}
        need(card.get("orderRoom"), "请从订单群查看工程变更。", 403)
        return dict(ids=[item["id"] for item in card["changes"]
                         if item["state"] == "approved" and not item.get("failed")])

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
        official = row["source"] == "order" and row["pair"] == order_key(row["ref"])
        card = None
        if bulletin:
            ids = list(self.all)
        elif official:
            card = self.order_card(row["ref"])
            if not card:
                return None
            # Membership follows the live assignments; message_members only stores personal preferences.
            ids = card["eligible"]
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
        name = card["number"] + " · " + card["title"] if official else row["title"]
        if kind == "direct":
            name = self.people[next(i for i in ids if i != self.me)].name
        info = dict(id=rid, kind=kind, title=name, created=row["created"], revision=row["revision"],
                    members=ids if not bulletin else [], owner=row["owner"], count=len(ids),
                    post=not bulletin or self.publish, card=card,
                    manage=kind in ("group", "project") and row["owner"] == self.me)
        if official:
            self.question_images(info)
        self.visible[rid] = info
        return info

    def question_images(self, room):
        # A todo can open a question outside the current chat page. Do not copy
        # its bytes into order JSON or expose an attachment after a reassignment.
        owners = {}
        questions = {q["id"]:q for q in room["card"]["questions"]}
        for card in (*questions.values(), *room["card"].get("changes", [])):
            source = questions.get(card.get("question"), {})
            for seq in {card.get("seq"), card.get("sourcePost"), source.get("sourcePost")}:
                if seq:
                    owners.setdefault(seq, []).append(card)
        if not owners:
            return
        sql, params = scope([room])
        for row in self.db.execute("""SELECT f.post,f.id,f.name,f.size,f.mime FROM message_files f
                JOIN message_posts p ON p.seq=f.post AND p.company=f.company
                WHERE p.company=? AND p.room=? AND p.seq IN (SELECT value FROM json_each(?))
                AND f.thumb IS NOT NULL""" + sql + " ORDER BY f.rowid",
                (self.company, room["id"], encoded(list(owners)), *params)):
            item = dict(row)
            for owner in owners[item.pop("post")]:
                owner.setdefault("files", []).append(dict(item, picture=1))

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
           WHERE r.company=? AND (m.person IS NOT NULL OR r.kind='notice' OR
                 (r.source='order' AND r.pair IS NOT NULL))""", (self.me, self.company))
        for row in rows:
            info = self.visible_room(row)
            if not info:
                continue
            args = self.company, row["id"]
            sql, params = scope([info])
            last = self.db.execute("""SELECT p.seq,p.sent,p.author,p.body,
                (SELECT name FROM message_files WHERE post=p.seq LIMIT 1) AS file
                FROM message_posts p WHERE company=? AND room=?""" + sql + " ORDER BY seq DESC LIMIT 1",
                (*args, *params)).fetchone()
            if not last and info["kind"] == "direct" and info["owner"] != self.me and not row["opened"]:
                # Opening a blank composer must not notify the other side.
                continue
            unread = self.db.execute("""SELECT count(*),sum(CASE WHEN EXISTS(
                SELECT 1 FROM json_each(p.mentions) WHERE value=?) OR par.author=? THEN 1 ELSE 0 END)
                FROM message_posts p LEFT JOIN message_posts par ON p.parent=par.seq
                WHERE p.company=? AND p.room=? AND p.seq>? AND p.author!=?""" + sql,
                (self.me, self.me, *args, row["cursor"], self.me, *params)).fetchone()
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
                rows = self.db.execute("""SELECT * FROM message_rooms WHERE company=? AND source=? AND ref=? AND task=?
                                       AND pair IS NULL""",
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
        need(not (room.get("card") or {}).get("orderRoom"), "订单群成员随经办人自动调整。", 403)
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
        sql, params = scope([self.room(rid)])
        return self.db.execute("SELECT * FROM message_posts p WHERE company=? AND room=? AND seq=?" + sql,
                               (self.company,rid,seq,*params)).fetchone()

    def context(self, seq):
        row = self.db.execute("SELECT task,line,question,event FROM message_order_context WHERE post=?", (seq,)).fetchone()
        if not row:
            return None
        context = {k:v for k,v in dict(row).items() if v is not None}
        if context.get("event", "").startswith("engineering:"):
            context["event"], context["change"] = context["event"].split(":", 1)
        return context

    def send(self, data, *, question=None, event=None):
        exact(data, "room text mentions parent files nonce context share")
        room = self.room(data["room"])
        rid = room["id"]
        need(room["post"], "只有管理员和销售主管可以发布公司公告。", 403)
        text = string(data.get("text"), 4000)
        parent = number(data, "parent")
        need(not parent or self.find(rid,parent), "引用消息不属于这个会话。")
        context = data.get("context")
        target = product(room, context) if context is not None else None
        prior = self.context(parent) if parent else None
        if prior:
            inherited = prior["task"], prior["line"]
            need(not target or target == inherited, "请在原产品下回复。")
            target = inherited
        if parent and event == "question":
            need(not prior or not (prior.get("question") or prior.get("change")), "请在原业务卡片中继续处理。")
            # Order writes use BEGIN IMMEDIATE, so two clients cannot both promote a post.
            duplicate = self.db.execute("""SELECT 1 FROM message_posts p
                JOIN message_order_context x ON x.post=p.seq
                WHERE p.company=? AND p.room=? AND p.parent=? AND x.event='question' LIMIT 1""",
                (self.company, rid, parent)).fetchone()
            need(not duplicate, "该消息已转为疑问，请查看原疑问。", 409)
        share = data.get("share")
        if share is not None:
            label = share_title(room, share, target)
            text = text or label
        need(text or data.get("files"), "请填写消息或添加文件。")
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
        files = receive_files(data.get("files", []), images_only=event is not None)
        seq = self.db.execute("""INSERT INTO message_posts(company,room,author,sent,body,mentions,parent,nonce,checksum)
             VALUES(?,?,?,?,?,?,?,?,?)""",
             (self.company,rid,self.me,now(),text,encoded(mentions),parent or None,nonce,checksum)).lastrowid
        if target:
            self.db.execute("INSERT INTO message_order_context(post,task,line,question,event) VALUES(?,?,?,?,?)",
                            (seq,*target,question,event))
        if share is not None:
            self.db.execute("INSERT INTO message_shares(post,kind) VALUES(?,?)", (seq,share))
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
        context = self.context(row["seq"])
        files = self.file_list(row["seq"])
        if parent and context and context.get("event") == "question":
            files = [f for f in self.file_list(parent["seq"]) if f["picture"]] + files
        return dict(seq=row["seq"], room=row["room"], author=row["author"], name=self.label(row["author"]),
                    sent=row["sent"], text=row["body"], files=files,
                    mentions=[dict(id=p,name=self.label(p)) for p in json.loads(row["mentions"])],
                    reply=dict(seq=parent["seq"], name=self.label(parent["author"]),
                               text=parent["body"][:120] or "[文件]") if parent else None,
                    **({"context": context} if context else {}),
                    **({"share": row["share"]} if row["share"] else {}))

    def history(self, data):
        exact(data,"room before around after context")
        room = self.room(data["room"])
        rid = room["id"]
        before, around, after = (number(data,k) for k in ("before","around","after"))
        need(sum(bool(i) for i in [before,around,after])<=1,"一次只能定位一条消息。")
        clause, params = scope([room],data.get("context"))
        query = " FROM message_posts p WHERE company=? AND room=?" + clause + " "
        sql = "SELECT p.*, (SELECT kind FROM message_shares WHERE post=p.seq) AS share" + query
        args = (self.company,rid,*params)
        if around:
            need(self.db.execute(sql+"AND seq=?", (*args,around)).fetchone(),"找不到该条消息。",404)
            leading = list(self.db.execute(sql+"AND seq<? ORDER BY seq DESC LIMIT ?",(*args,around,PAGE//2)))
            rows = list(reversed(leading))+list(self.db.execute(sql+"AND seq>=? ORDER BY seq LIMIT ?",(*args,around,PAGE)))
        elif after:
            rows = list(self.db.execute(sql+"AND seq>? ORDER BY seq LIMIT ?",(*args,after,PAGE)))
        else:
            rows = list(reversed(list(self.db.execute(sql+"AND seq<? ORDER BY seq DESC LIMIT ?",
                                                      (*args,before or 2**63-1,PAGE)))))
        first, last = self.db.execute("SELECT MIN(seq),MAX(seq)" + query,args).fetchone()
        return dict(items=[self.post(r) for r in rows], older=bool(rows and rows[0]["seq"]>first),
                    newer=bool(rows and rows[-1]["seq"]<last))

    def search(self, data):
        exact(data,"room query files before")
        query = string(data.get("query"),100).lower()
        only_files = data.get("files") is True
        need(query or only_files, "请输入关键词。")
        rooms = [self.room(data["room"])] if data.get("room") else list(self.rooms())
        ids = [r["id"] for r in rooms]
        if not ids:
            return {"items":[],"more":False}
        sql, params = scope(rooms)
        rows = list(self.db.execute("""SELECT p.*, (SELECT kind FROM message_shares WHERE post=p.seq) AS share
            FROM message_posts p WHERE p.company=?
            AND p.room IN (SELECT value FROM json_each(?)) AND p.seq<?
            AND ((?=0 AND instr(lower(p.body),?)) OR EXISTS(
                SELECT 1 FROM message_files f WHERE f.company=p.company AND f.post=p.seq AND instr(lower(f.name),?)))
            """+sql+" ORDER BY p.seq DESC LIMIT ?", (self.company,encoded(ids),number(data,"before") or 2**63-1,
                                            only_files,query,query,*params,PAGE+1)))
        return dict(items=[self.post(r) for r in rows[:PAGE]],more=len(rows)>PAGE)

    def download(self, ident, thumb):
        row = self.db.execute("""SELECT f.*,p.room FROM message_files f JOIN message_posts p
            ON p.seq=f.post AND p.company=f.company WHERE f.company=? AND f.id=?""",
            (self.company,uid(ident))).fetchone()
        need(row, "找不到该附件。",404)
        need(self.find(row["room"],row["post"]), "无权查看此附件。",403)
        need(not thumb or row["thumb"], "没有图片预览。",404)
        return row["name"],row["thumb"] if thumb else row["content"],"image/jpeg" if thumb else row["mime"]


def order_post(case, task, question, event, files=None):
    """Persist a verified lifecycle event with its order in one transaction.

    Only the order workflow can write a question or transition a card. A regular
    send (including a reply) cannot impersonate these events or update the order.
    """
    box = Inbox(case.db, case.company, case.actor)
    rid = box.orderRoom({"ref": case.id})["room"]
    room = box.room(rid)
    reviewer = task.get("person") or task.get("supervisor") or question["author"]
    target = reviewer if event == "answerQuestion" else case.assignee
    mentions = [target] if target in room["members"] and target != case.actor.id else []
    label = {"config":"配置疑问", "drawing":"图纸疑问", "info":"技术疑问"}[question["kind"]]
    title = {"question":label, "answerQuestion":"销售已回复", "resolveQuestion":"已解决",
             "reopenQuestion":"再次提问"}[event]
    line = question["line"]
    text = [f"@{case.name(target)}" if mentions else "", title, case.lines[line].get("name")]
    if event == "question":
        text.append(" → ".join([v for v in (question.get("current"), question.get("expected")) if v]))
    text.append(question["history"][-1]["note"])
    post = dict(room=rid, text=" · ".join(filter(None,text)), files=files or [], nonce=str(uuid.uuid4()),
                context=dict(task=task["id"],line=line), mentions=mentions)
    if event == "question" and question.get("sourcePost"):
        post["parent"] = question["sourcePost"]
    result = box.send(post, question=question["id"], event=event)
    case.db.order_message_members = box.notify
    return dict(result, room=rid, recipients=list(box.notify))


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
    mutations = {"send","setting","change","start","orderRoom"}
    need(op in mutations or op in ("sync","history","search","topics","applying"),"未知消息操作。")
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
        if op in {"start","change","orderRoom"}:
            accounts.audit(db,actor.id,"更新会话成员" if op=="change" else "新建或进入会话",result["room"] or data["room"])
    if op in mutations:
        hub.publish(box.notify)
    handler.reply(200,encoded(result).encode(),extra={"Cross-Origin-Resource-Policy":"same-origin"})
