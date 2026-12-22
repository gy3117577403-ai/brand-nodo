"""Short-lived admin upload buffers. Only the final quote operation can attach originals."""
import base64
from contextlib import ExitStack, contextmanager
import mmap
import tempfile
import threading
import time
from uuid import uuid4

import organization
from workspace_common import need, uid

MB = 1024 * 1024
CHUNK = 4 * MB
SINGLE = 500 * MB
TOTAL = 1024 * MB
LOCK = threading.Lock()
PENDING = {}
TTL = 15 * 60


def discard(key):
    upload = PENDING.pop(key, None)
    if upload:
        upload["timer"].cancel()
        upload["stack"].close()


def expire(key):
    with LOCK:
        if key in PENDING:
            seconds = TTL - (time.monotonic()-PENDING[key]["last"])
            if seconds > 0:
                watch(key, seconds)
            else:
                discard(key)


def watch(key, delay):
    timer = threading.Timer(delay, expire, args=(key,))
    timer.daemon = True
    PENDING[key]["timer"] = timer
    timer.start()


def transfer(owner, data):
    from quote_management import upload_info
    with LOCK:
        if data.get("action") == "startUpload":
            organization.fields(data, {"action", "files"})
            files = data.get("files")
            need(type(files) is list and 0 < len(files) <= 1000, "一次最多上传 1000 个附件。")
            for f in files:
                organization.fields(f, {"name", "size"})
                upload_info(f)
            need(sum(f["size"] for f in files) <= TOTAL, "单次最多上传 1 GB。")
            need(not any(k[0] == owner for k in PENDING), "请先完成正在上传的附件，未完成的上传将在 15 分钟后失效。", 409)
            key = (owner, str(uuid4()))
            PENDING[key] = dict(stack=ExitStack(), last=time.monotonic(), files=files, parts=[], index=0)
            watch(key, TTL)
            return dict(upload=key[1], chunk=CHUNK)
        key = (owner, uid(data.get("upload")))
        if data.get("action") == "cancelUpload":
            discard(key)
            return dict(cancelled=True)
        organization.fields(data, {"action", "upload", "index", "offset", "content"})
        item = PENDING.get(key)
        need(item and data.get("action") == "uploadChunk", "上传已失效，请重新选择附件。", 409)
        index = data.get("index")
        need(type(index) is int and index == item["index"] and index < len(item["files"]), "附件顺序已变化。", 409)
        if len(item["parts"]) == index:
            item["parts"].append(item["stack"].enter_context(tempfile.TemporaryFile()))
        part = item["parts"][index]
        need(type(data.get("offset")) is int and part.tell() == data["offset"], "分块未按顺序到达，请重新上传。", 409)
        try:
            raw = base64.b64decode(data["content"], validate=True)
        except (ValueError, KeyError, TypeError):
            need(False, "附件分块内容无效。")
        size = item["files"][index]["size"]
        need(0 < len(raw) <= CHUNK and part.tell()+len(raw) <= size, "附件大小与预览不符。")
        part.write(raw)
        item["last"] = time.monotonic()
        if part.tell() == size:
            item["index"] += 1
        return dict(received=part.tell())


@contextmanager
def consume(owner, data):
    if "upload" not in data:
        yield
        return
    key = (owner, uid(data.pop("upload")))
    with LOCK:
        item = PENDING.pop(key, None)
    need(item, "上传已失效，请重新选择附件。", 409)
    item["timer"].cancel()
    with item["stack"] as stack:
        files = data.get("files")
        need(type(files) is list and len(files) == len(item["files"]) == item["index"], "有附件尚未上传完成。")
        for f, origin, part in zip(files, item["files"], item["parts"]):
            need(type(f) is dict and f.get("name") == origin["name"] and f.get("size") == origin["size"],
                 "附件与预览不一致。", 409)
            part.flush()
            f["content"] = stack.enter_context(mmap.mmap(part.fileno(), 0, access=mmap.ACCESS_READ))
        yield


def insert(db, fid, quote, line, meta, content):
    if not isinstance(content, mmap.mmap) or not hasattr(db, "blobopen"):
        db.execute("INSERT INTO files VALUES(?,?,?,?,?)", (fid, quote, line, meta, content))
        return
    row = db.execute("INSERT INTO files VALUES(?,?,?,?,zeroblob(?))", (fid, quote, line, meta, len(content)))
    with db.blobopen("files", "content", row.lastrowid) as blob:
        for offset in range(0, len(content), CHUNK):
            blob.write(content[offset:offset+CHUNK])
