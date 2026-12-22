"""Read-only source adapter and additive history revisions. Never enter the live quote workflow."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import threading
from urllib.parse import urlsplit

import accounts
import quote_history_import as history
from workspace_common import Problem, encoded, need

ZONE = timezone(timedelta(hours=8))
CATEGORIES = ("flow", "logs", "comments", "attachments")
MAX_FILE = 500 * 1024 * 1024
MESSAGES = {
    "login": "请在独立窗口登录简道云，再重试同步。",
    "missing": "找不到唯一的报价编号，请核对简道云记录和访问权限。",
    "source": "简道云页面未完整加载，请检查授权和网络后重试。",
    "file": "附件未下载完整，已保留原件。",
    "identity": "来源记录信息不匹配，已跳过。",
    "logs": "数据日志不完整，已保留原记录。",
    "comments": "未能完整读取评论，已保留原记录。",
    "flow": "流程动态或抄送名单不完整，已保留原记录。",
    "expired": "管理员会话已失效，请重新登录。",
    "limit": "本次读取超过安全上限，未写入该单。",
    "timeout": "读取简道云超时，请重试。",
    "failed": "同步中断，未完成的报价可再试。",
    "form": "报价字段或明细未读取完整，未导入该单。",
    "conflict": "来源标识或编号与已导入报价冲突，未覆盖。",
    "discovery": "未完整读取简道云新增列表，请检查排序、权限或网络后重试。",
}


def stamp():
    return datetime.now(ZONE).strftime("%Y-%m-%d %H:%M:%S")


def scope(db, company):
    """Use committed archive bindings, never the request or a filtered UI grid."""
    return tuple((key, source, code) for key, source, code in db.execute(
        "SELECT h.id,h.source_id,h.code FROM quote_history_import h JOIN quote_history_materials m "
        "ON h.id=m.history_id WHERE h.company=? ORDER BY h.code DESC", (company,)))


def record(db, company, target):
    key, source, code = target
    row = db.execute("SELECT h.body,m.snapshot FROM quote_history_import h JOIN quote_history_materials m "
                     "ON h.id=m.history_id WHERE h.company=? AND h.id=? AND h.source_id=? AND h.code=?",
                     (company, key, source, code)).fetchone()
    need(row, MESSAGES["identity"], 409)
    body = json.loads(row[0])
    return body, history.materials(db, key, body, row[1])


def plan(db, company, targets):
    result = []
    for target in targets:
        body, info = record(db, company, target)
        item = {k:body[k] for k in ("code", "customer", "subject", "submitted")}
        item["updated"] = info["changes"].get("updated", body.get("updated"))
        item["files"] = [[a["field"], a["name"]] for a in info["attachments"]]
        # Already verified historical copies can be reused for identical, absolute-time events.
        item["copies"] = [dict(node=e["node"], at=e["at"], copies=e["copies"], copyTime=e.get("copyTime"))
                          for e in info["flow"] if e.get("copies")]
        item["version"] = info["version"]
        item["source"] = target[1]
        result.append(item)
    return result


def time_range(event, fallback):
    """A relative source label is an interval. Do not manufacture a precise event second."""
    val = event.get("at", "")
    try:
        t = datetime.fromisoformat(val)
        return t, t
    except ValueError:
        found = re.fullmatch(r"(\d+)(秒|分钟|小时)前", val)
        if val == "刚刚":
            seconds, unit = 0, 60
        elif found:
            unit = {"秒":1, "分钟":60, "小时":3600}[found[2]]
            seconds = int(found[1]) * unit
        else:
            return None
        end = datetime.fromisoformat(event.get("observed", fallback)) - timedelta(seconds=seconds)
        return end - timedelta(seconds=unit+3), end + timedelta(seconds=3)


def identity(kind, e):
    if kind == "comments":
        return (e["actor"], e["text"], e.get("reply", ""))
    keys = tuple(sorted(v["key"] for v in e.get("changes", [])))
    return (e["action"], tuple(e["names"]), e.get("node"), keys, tuple(sorted(e.get("copies", []))))


def additions(kind, incoming, saved, now, last):
    """Match occurrences, not just distinct values. Two identical same-second submissions can be real."""
    by_key = {}
    for old in saved:
        by_key.setdefault(identity(kind, old), []).append(time_range(old, last))
    fresh = []
    for item in reversed(incoming):
        prior = by_key.get(identity(kind, item), [])
        interval = time_range(item, now)
        need(interval, MESSAGES[kind])
        item["observed"] = now
        match = next((i for i, old in enumerate(prior)
                      if old and old[0] <= interval[1] and interval[0] <= old[1]), None)
        if match is None:
            fresh.append(item)
        else:
            prior.pop(match)
    # A partial page or changed label must never turn existing activities into "new" ones.
    # Comments can be removed at the source and still survive in the local archive.
    if kind in ("flow", "logs"):
        need(not any(by_key.values()), MESSAGES[kind])
    return fresh[::-1]


def validate(remote, body, info):
    for field in ("code", "customer", "subject", "submitted"):
        need(remote.get(field) and remote[field].strip() == str(body[field]).strip(), MESSAGES["identity"], 409)
    status = remote["status"]
    need(set(status) <= history.STATUS_FIELDS and {"stage", "current", "assignee", "updated"} <= set(status),
         MESSAGES["identity"])
    prior = info["changes"].get("updated", body.get("updated"))
    need(status["updated"] and (not prior or status["updated"] >= prior), "来源时间早于本地版本，已跳过。", 409)
    flow, logs = remote["flow"], remote["logs"]
    need(flow and flow[0]["node"] and not flow[0]["action"] and flow[-1]["action"] == "提交", MESSAGES["flow"])
    if status["stage"] == "进行中":
        need(flow[0]["names"] and status["current"] and flow[0]["start"], MESSAGES["flow"])
    else:
        need(status["stage"] in ("流转完成", "手动结束") and flow[0].get("total"), MESSAGES["flow"])
    for e in flow[1:]:
        need(e["action"] and e["names"] and e["node"] and e["text"] and
             (e["action"] != "抄送" or e["copies"]), MESSAGES["flow"])
    need(logs and logs[-1]["action"] == "创建", MESSAGES["logs"])
    for e in logs:
        need(e["text"] and e["names"] and
             (e["action"] == "创建" or e["changes"] and e["count"] == f'有{len(e["changes"])}处更改') and
             all(c["key"] and isinstance(c["old"], str) and isinstance(c["value"], str)
                 for c in e["changes"]), MESSAGES["logs"])
    need(remote["commentsChecked"] is True and isinstance(remote["comments"], list) and
         all(c["actor"] and c["text"] for c in remote["comments"]), MESSAGES["comments"])
    need(remote.get("filesChecked") is True, MESSAGES["file"])


def checked_files(remote, directory, saved):
    """Verify the entire file group inside the quote transaction, including same-name replacements."""
    total = 0
    for f in remote["files"]:
        field, name, slot = f["field"], f["name"], f["slot"]
        need(field in history.FILE_FIELDS and len(name) <= 512 and name and not re.search(r"[\x00-\x1f/\\]", name)
             and re.fullmatch(r"\d+\.bin", slot), MESSAGES["file"])
        file = directory / slot
        need(file.is_file() and not file.is_symlink() and file.resolve().parent == directory and
             0 < file.stat().st_size == f["size"] <= MAX_FILE, MESSAGES["file"])
        total += f["size"]
        need(total <= 1024*1024*1024, MESSAGES["limit"])
        data = file.read_bytes()
        digest = sha256(data).hexdigest()
        need(digest == f["sha256"], MESSAGES["file"])
        if (field, name, digest) not in saved:
            saved.add((field, name, digest))
            yield field, name, digest, data


def number(value):
    if not value:
        return None
    raw = value.strip().replace(",", "").removesuffix("%")
    need(re.fullmatch(r"-?\d{1,20}(\.\d{1,20})?", raw), MESSAGES["form"])
    return float(raw) if "." in raw else int(raw)


def new_body(item, remote, cutoff):
    """Map the six visible sections to the existing export columns, preserving the two approver fields."""
    fields = remote["fields"]
    values = {}
    numeric = {"cost", "cabinetQuantity", "amount", "review", "profit", "rate", "price", "margin", "seq"}
    for key, label in zip(history.MAIN.values(), history.EXPECTED, strict=True):
        if key in ("source", "title", "current", "assignee"):
            continue
        if key == "confirmer":
            label = "辅助/报价批准人员指定"
        need(label in fields and isinstance(fields[label], str), MESSAGES["form"])
        raw = fields[label].strip()
        values[key] = number(raw) if key in numeric else raw or None
    status = remote["status"]
    need(item["source"] == remote.get("source") and values["code"] == item["code"] and
         values["updated"] == status["updated"] and values["stage"] == status["stage"] and
         values["author"] and values["customer"] and values["subject"] and values["submitted"] and
         cutoff <= values["submitted"] <= values["updated"], MESSAGES["identity"], 409)
    for k in ("submitted", "updated"):
        datetime.strptime(values[k], "%Y-%m-%d %H:%M:%S")
    values.update(source=item["source"], title=remote["title"] or values["customer"] + values["subject"],
                  current=status["current"], assignee=status["assignee"])
    for name, width in (("lines", 12), ("track", 2)):
        rows = remote[name]
        need(isinstance(rows, list), MESSAGES["form"])
        values[name] = []
        for row in rows:
            need(isinstance(row, list) and len(row) == width and all(isinstance(x, str) for x in row),
                 MESSAGES["form"])
            if any(row):
                values[name].append([number(x) if name=="lines" and i in (7, 9, 10) else x or None
                                     for i,x in enumerate(row)])
    return values


def import_new(db, company, item, remote, directory, cutoff):
    need(db.in_transaction, MESSAGES["failed"])
    body = new_body(item, remote, cutoff)
    validate(remote, body, {"changes": {}})
    now = remote["asOf"]
    datetime.strptime(now, "%Y-%m-%d %H:%M:%S")
    for category in ("flow", "logs", "comments"):
        entries = remote[category][1:] if category == "flow" else remote[category]
        need(all(time_range(event, now) for event in entries), MESSAGES[category])
    need(not db.execute("SELECT 1 FROM quote_history_import WHERE company=? AND (source_id=? OR code=?)",
                        (company, item["source"], item["code"])).fetchone(), MESSAGES["conflict"], 409)
    need(history.ingest(db, company, [body]) == 1, MESSAGES["conflict"], 409)
    files = [dict(field=k, name=n, content=data)
             for k, n, _, data in checked_files(remote, directory, set())]
    history.supplement(db, company, source=item["source"], code=item["code"], as_of=now,
                       flow=remote["flow"], logs=remote["logs"], comments=remote["comments"], files=files, changes={})
    db.execute("INSERT INTO quote_history_checks SELECT id,? FROM quote_history_import WHERE company=? AND source_id=?",
               (now, company, item["source"]))
    return dict(flow=len(remote["flow"]), logs=len(remote["logs"]), comments=len(remote["comments"]),
                attachments=len(files), changed=0)


def candidates(rows, existing):
    """The worker may only add previously unseen IDs from the configured form, never replace a binding."""
    known = {r["source"] for r in existing}
    fresh = []
    for row in rows:
        code, source = row["code"], row["source"]
        need(re.fullmatch(r"BJ[0-9]{9}", code) and re.fullmatch(r"[a-f0-9]{24}", source)
             and source not in known, MESSAGES["discovery"])
        known.add(source)
        fresh.append(dict(code=code, source=source, new=True))
    return fresh


def merge(db, company, target, version, remote, directory):
    """Caller holds a per-quote transaction. All file inserts roll back if any part is incomplete."""
    key = target[0]
    body, info = record(db, company, target)
    need(db.in_transaction and version == info["version"], "历史版本已变化，请重新同步。", 409)
    need(remote.get("source") == target[1], MESSAGES["identity"], 409)
    validate(remote, body, info)
    now, head = remote["asOf"], remote["flow"][0]
    need(datetime.fromisoformat(now) >= datetime.fromisoformat(info["asOf"]), "采集时间早于本地记录。")
    update = {"head":head, "attachments":[], "changes":{}}
    for category in ("flow", "logs", "comments"):
        start = 1 if category == "flow" else 0
        update[category] = additions(category, remote[category][start:], info[category][start:], now, info["asOf"])
    current = {**body, **info["changes"]}
    for k, val in remote["status"].items():
        if val != current.get(k):
            update["changes"][k] = val
    old_head = info["flow"][0]
    changed = any(head.get(k) != old_head.get(k) for k in ("node", "names", "total"))
    if not changed and head.get("start") != old_head.get("start"):
        old = time_range(dict(at=old_head.get("start") or "", observed=old_head.get("observed", info["asOf"])), info["asOf"])
        new = time_range(dict(at=head.get("start") or ""), now)
        changed = bool(old and new and (old[0] > new[1] or new[0] > old[1]))
    if not changed:
        update["head"] = old_head
    else:
        head["observed"] = now
    saved = {(f["field"], f["name"], f["sha256"]) for f in info["attachments"]}
    for field, name, digest, data in checked_files(remote, directory, saved):
        file_id = sha256(encoded([key, field, name, digest]).encode()).hexdigest()
        db.execute("INSERT INTO quote_history_files VALUES(?,?,?,?,?)", (key, file_id, name, digest, data))
        update["attachments"].append(dict(id=file_id, field=field, name=name, size=len(data), sha256=digest, addedAt=now))
    counts = {k:len(update[k]) for k in CATEGORIES}
    changed = bool(changed or update["changes"] or any(counts.values()))
    if changed:
        db.execute("INSERT INTO quote_history_revisions VALUES(?,?,?,?)", (key, version+1, now, encoded(update)))
    db.execute("INSERT INTO quote_history_checks VALUES(?,?) ON CONFLICT(history_id) DO UPDATE SET checked=excluded.checked",
               (key, now))
    return dict(counts, changed=int(changed))


class BrowserReader:
    """Local, fixed JDY form. A dedicated Chrome profile handles login, never a submitted URL or cookie."""
    def __init__(self, url, profile, node, chrome, playwright):
        parsed = urlsplit(url)
        need(parsed.scheme == "https" and parsed.netloc == "dingtalk.jiandaoyun.com" and
             re.fullmatch(r"/dashboard/app/[a-f0-9]{24}/form/[a-f0-9]{24}/edit", parsed.path)
             and parsed.fragment == "/data" and not parsed.query, "请核对简道云报价管理地址。")
        self.options = dict(url=url, profile=str(profile), chrome=str(chrome), playwright=str(playwright))
        self.node = str(node)

    def __call__(self, items, folder):
        script = Path(__file__).with_name("quote_history_reader.cjs")
        allowed = {"SYSTEMROOT", "SYSTEMDRIVE", "TEMP", "TMP", "PROGRAMFILES", "PROGRAMFILES(X86)",
                   "PROGRAMW6432", "USERPROFILE", "APPDATA", "PATH", "COMSPEC", "PATHEXT", "WINDIR",
                   "HOMEDRIVE", "HOMEPATH", "USERNAME", "USERDOMAIN", "PROCESSOR_ARCHITECTURE",
                   "NUMBER_OF_PROCESSORS", "HOME", "LANG", "DISPLAY", "XDG_RUNTIME_DIR"}
        env = {k:v for k,v in os.environ.items() if k.upper() in allowed}
        if os.name == "nt":
            env["LOCALAPPDATA"] = str(Path.home() / "AppData" / "Local")
        with subprocess.Popen([self.node, str(script)], cwd=folder, env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              encoding="utf-8", creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0)) as p:
            timeout = threading.Event()
            def expire():
                timeout.set()
                if p.poll() is None:
                    p.kill()
            timer = threading.Timer(1200, expire)
            timer.daemon = True
            timer.start()
            try:
                p.stdin.write(encoded(dict(self.options, items=items))+"\n")
                p.stdin.close()
                for line in p.stdout:
                    need(len(line) < 12*1024*1024, MESSAGES["limit"])
                    yield json.loads(line)
                need(not timeout.is_set(), MESSAGES["timeout"])
                need(p.wait(timeout=5) == 0, MESSAGES["source"])
            finally:
                timer.cancel()
                if p.poll() is None:
                    p.kill()


class HistorySync:
    def __init__(self, path, company, targets, reader):
        need(targets and all(len({t[i] for t in targets}) == len(targets) for i in range(3)),
             "请核对首次导入的历史报价绑定。")
        self.path, self.company, self.initial, self.reader = path, company, frozenset(targets), reader
        self.lock = threading.Lock()
        self.state = dict(status="idle", total=len(targets))

    def status(self):
        with self.lock:
            return json.loads(encoded(self.state))

    def start(self, actor, token):
        need(actor.role == "admin", "仅管理员可同步历史报价。", 403)
        with self.lock:
            if self.state["status"] in ("running", "login"):
                return dict(self.state)
            self.state = dict(status="running", total=len(self.initial), done=0, imported=0, message="正在连接简道云",
                              counts={k:0 for k in (*CATEGORIES, "changed")}, failed=[], started=stamp())
            try:
                threading.Thread(target=self._worker, args=(actor,token),
                                 name="historical-quotes", daemon=True).start()
            except RuntimeError:
                self.state.update(status="failed", message=MESSAGES["failed"])
            return dict(self.state)

    def _worker(self, actor, token):
        from workbench import connect
        def authorize(db):
            need(accounts.session_account(db, token) == actor and actor.role == "admin", MESSAGES["expired"], 403)
        def change(**values):
            with self.lock:
                self.state.update(values)
        seen = set()
        try:
            with closing(connect(self.path, principal=actor)) as db, db:
                db.execute("BEGIN")
                authorize(db)
                targets = scope(db, self.company)
                need(self.initial.issubset(targets), MESSAGES["identity"], 409)
                items = plan(db, self.company, targets)
                for target, item in zip(targets, items):
                    item["initial"] = target in self.initial
                # Never advance the cutoff after a partial sync. Even older failed candidates are retried.
                cutoff = max(item["submitted"] for item in items if item["initial"])
                change(total=len(items), since=cutoff)
                scanned = False
                discovery_error = False
            # Hold no SQLite locks during sign-in, network waits or downloads.
            with tempfile.TemporaryDirectory(prefix="nodo-history-") as tmp:
                directory = Path(tmp).resolve()
                for event in self.reader(list(items), directory):
                    kind = event["kind"]
                    if kind == "login":
                        change(status="login", message="请在独立 Chrome 窗口登录简道云，登录后自动继续。")
                        continue
                    if kind == "error":
                        raise Problem(409, MESSAGES.get(event.get("reason"), MESSAGES["failed"]))
                    if kind == "scanning":
                        change(status="running", message="正在查找简道云新增报价")
                        continue
                    if kind == "discovered":
                        need(not scanned and not seen, MESSAGES["discovery"])
                        scanned = True
                        discovery_error = bool(event.get("incomplete"))
                        fresh = candidates(event["items"], items)
                        items.extend(fresh)
                        change(status="running", total=len(items), found=len(fresh),
                               discoveryError=MESSAGES["discovery"] if discovery_error else "",
                               message="正在核对历史报价")
                        continue
                    index = event["index"]
                    need(type(index) is int and 0 <= index < len(items) and index not in seen, MESSAGES["identity"])
                    item = items[index]
                    need(item["code"] == event["code"], MESSAGES["identity"])
                    if kind == "reading":
                        with closing(connect(self.path, principal=actor)) as db:
                            authorize(db)
                        change(status="running", message=("正在导入 " if item.get("new") else "正在核对 ")+item["code"])
                        continue
                    error = None
                    try:
                        if kind == "skip":
                            raise Problem(409, MESSAGES.get(event.get("reason"), MESSAGES["source"]))
                        need(kind == "row", MESSAGES["source"])
                        with closing(connect(self.path, principal=actor)) as db, db:
                            db.execute("BEGIN IMMEDIATE")
                            authorize(db)
                            if item.get("new"):
                                counts = import_new(db, self.company, item, event["row"], directory, cutoff)
                            else:
                                counts = merge(db, self.company, targets[index], item["version"], event["row"], directory)
                            authorize(db)
                    except Problem as exc:
                        if exc.status == 403:
                            raise
                        error = exc.message
                    except Exception:
                        error = MESSAGES["source"]
                    seen.add(index)
                    with self.lock:
                        if error:
                            self.state["failed"].append(dict(code=item["code"], reason=error))
                        else:
                            if item.get("new"):
                                self.state["imported"] += 1
                            for k, value in counts.items():
                                self.state["counts"][k] += value
                        self.state["done"] = len(seen)
            need(len(seen) == len(items), MESSAGES["failed"])
            failed = len(self.state["failed"])
            change(status="failed" if failed == len(items) else "partial" if failed or discovery_error else "done",
                   message="新增列表未完整核对" if discovery_error else
                           "有报价未更新，可重试。" if failed else "同步完成", ended=stamp())
        except Problem as exc:
            change(status="failed", message=exc.message, ended=stamp())
        except Exception:
            change(status="failed", message=MESSAGES["failed"], ended=stamp())
