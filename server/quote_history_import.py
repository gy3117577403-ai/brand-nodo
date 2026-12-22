"""Read-only source quotations kept separate from live assignments and generated numbers."""
import hashlib
import json
import re
from datetime import date, datetime
from uuid import uuid4

from workspace_common import encoded, need

SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_history_import(
  id TEXT PRIMARY KEY, company TEXT NOT NULL, source_id TEXT NOT NULL, code TEXT NOT NULL,
  body TEXT NOT NULL, imported_at TEXT NOT NULL, UNIQUE(company,source_id), UNIQUE(company,code)
);
CREATE TABLE IF NOT EXISTS quote_history_materials(
  history_id TEXT PRIMARY KEY REFERENCES quote_history_import(id), snapshot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS quote_history_files(
  history_id TEXT NOT NULL REFERENCES quote_history_materials(history_id), file_id TEXT NOT NULL,
  name TEXT NOT NULL, digest TEXT NOT NULL, content BLOB NOT NULL, PRIMARY KEY(history_id,file_id)
);
CREATE TABLE IF NOT EXISTS quote_history_revisions(
  history_id TEXT NOT NULL REFERENCES quote_history_materials(history_id),
  version INTEGER NOT NULL, captured TEXT NOT NULL, delta TEXT NOT NULL,
  PRIMARY KEY(history_id,version)
);
CREATE TABLE IF NOT EXISTS quote_history_checks(
  history_id TEXT PRIMARY KEY REFERENCES quote_history_materials(history_id),
  checked TEXT NOT NULL
);
"""
# Export has a second header line for two subtables and two approval columns with identical captions.
MAIN = dict(enumerate("source title generate code day customer owner customerAlias unit subject type costOwner approvalOwner requirement due".split()))
MAIN.update(enumerate("cost cabinetQuantity costNote costBy costTime amount review profit rate comment audit decision".split(),27))
MAIN.update(enumerate("closed closeTime price margin reason seq register order typeAux successor confirmer confirmed author submitted updated stage current assignee".split(),41))
EXPECTED = ("data_id 标题 单号生成及刷新 报价编号 按日重置 客户全称 所属业务员 客户简称 报价单位 项目名称 项目类型 "
            "成本核算人员指定 报价批准人员指定 报价要求 最迟报价时间 成本（元） 柜子数量 成本核算说明 成本核算人 成本核算时间 "
            "报价（元） 成本复核（元） 毛利润（元） 报价毛利率% 报价说明 报价审核意见 报价批准意见 报价结案 结案确认时间 "
            "成交价格（元） 成交毛利率% 丢标原因 1.序号 2.报价登记yyMMdd 3.报价下单状态 4.项目类型-辅助 离职人员后续单据负责 "
            "报价批准人员指定 报价批准人员指定——单据审批 提交人 提交时间 更新时间 流程状态 当前节点 当前负责人").split()


def read_export(path):
    from openpyxl import load_workbook
    book=load_workbook(path,read_only=True,data_only=True,keep_links=False)
    try:
        sheet=book["报价管理"]
        values=sheet.values
        names,sub=next(values),next(values)
        need(len(names)==59 and [names[i] for i in MAIN]==EXPECTED and names[15]=="成本明细"
             and names[39]=="跟进记录" and sub[19]=="名称" and sub[40]=="情况说明",
             "导出表头与报价管理不匹配，请先核对字段顺序。")
        result=[]
        seen=set()
        for raw in values:
            line=[v.isoformat(" ") if isinstance(v,datetime) else v.isoformat() if isinstance(v,date) else v for v in raw]
            line += [None]*(59-len(line))
            if not any(v is not None for v in line):
                continue
            if line[0]:
                item={k:line[i] for i,k in MAIN.items()}
                need(re.fullmatch(r"BJ\d{9}",str(item["code"])) and item["customer"] and item["subject"],
                     "报价缺少有效编号、客户或项目。")
                need(item["code"] not in seen and len(result)<50, "导入范围超过 50 条或存在重复编号。")
                seen.add(item["code"])
                result.append(dict(item,lines=[],track=[]))
            need(result, "明细缺少所属报价。")
            for key,part in [("lines",line[15:27]),("track",line[39:41])]:
                if any(v is not None for v in part):
                    result[-1][key].append(part)
        need(20<=len(result)<=50 and len({r["source"] for r in result})==len(result),
             "导入范围须为 20 至 50 条，来源标识必须唯一。")
        return result
    finally:
        book.close()


def ingest(db,company,rows):
    from quote_ledger import timestamp
    saved=0
    now=timestamp()
    for item in rows:
        source=item["source"]
        body=encoded({k:v for k,v in item.items() if k!="source"})
        existing=db.execute("SELECT source_id,body FROM quote_history_import WHERE company=? AND (source_id=? OR code=?)",
                            (company,source,item["code"])).fetchall()
        if existing:
            need(len(existing)==1 and tuple(existing[0])==(source,body),"导入时发现来源或内容冲突，未覆盖原记录。",409)
            continue
        need(not db.execute("SELECT 1 FROM quotes WHERE company=? AND code=?",(company,item["code"])).fetchone(),
             "存在相同编号的本地报价，未导入。",409)
        db.execute("INSERT INTO quote_history_import VALUES(?,?,?,?,?,?)",
                   (str(uuid4()),company,source,item["code"],body,now))
        saved+=1
    return saved


FILE_FIELDS = ("source1", "source2", "source3", "source4", "costFile", "quoteFile", "reviewFile")
STATUS_FIELDS = {"stage", "updated", "current", "assignee", "closed", "price", "closeTime"}


def supplement(db, company, *, source, code, as_of, flow, logs, comments, files, changes):
    """Offline only. Caller supplies verified source records within one transaction.

    Keep the initial export immutable. A replay must match the whole snapshot, including
    the order, original names and digests of attachments. Never call live quote actions.
    """
    row = db.execute("SELECT id,body FROM quote_history_import WHERE company=? AND source_id=? AND code=?",
                     (company, source, code)).fetchone()
    need(row and db.in_transaction, "未找到对应历史报价或未开启导入事务。", 409)
    history_id, body = row[0], json.loads(row[1])
    need(set(changes) <= STATUS_FIELDS and all(k in body for k in changes), "历史报价更新字段不匹配。")
    need(as_of and flow and logs and isinstance(comments, list), "历史记录不完整。")
    manifest = []
    for index, f in enumerate(files):
        name, data = f["name"], f["content"]
        need(f["field"] in FILE_FIELDS and name and not re.search(r"[\x00-\x1f/\\]", name)
             and isinstance(data, bytes), "附件名称、字段或内容不合法。")
        digest = hashlib.sha256(data).hexdigest()
        file_id = hashlib.sha256(f"{history_id}:{index}:{digest}".encode()).hexdigest()
        manifest.append(dict(id=file_id, field=f["field"], name=name, size=len(data), sha256=digest))
    snapshot = encoded(dict(asOf=as_of, flow=flow, logs=logs, comments=comments, attachments=manifest,
                            changes=changes, previous={k:body[k] for k in changes}))
    prior = db.execute("SELECT snapshot FROM quote_history_materials WHERE history_id=?", (history_id,)).fetchone()
    if prior:
        need(json.loads(prior[0]) == json.loads(snapshot), "该报价的历史资料已存在且内容不同，未覆盖。", 409)
        return 0
    db.execute("INSERT INTO quote_history_materials VALUES(?,?)", (history_id, snapshot))
    db.executemany("INSERT INTO quote_history_files VALUES(?,?,?,?,?)",
                   ((history_id, m["id"], m["name"], m["sha256"], f["content"]) for m, f in zip(manifest, files)))
    return 1


def attachment(db, company, history_id, file_id):
    row = db.execute("SELECT f.name,f.content,f.digest FROM quote_history_files f "
                     "JOIN quote_history_import h ON h.id=f.history_id "
                     "WHERE h.company=? AND h.id=? AND f.file_id=?", (company, history_id, file_id)).fetchone()
    need(row, "历史附件不存在。", 404)
    need(hashlib.sha256(row[1]).hexdigest() == row[2], "历史附件校验失败，未下载。", 409)
    return row[0], row[1]


def replay(body, snapshot, patches, version=None):
    """Rebuild an immutable view from the initial export and any subsequent additions."""
    info = json.loads(snapshot)
    versions = [info["asOf"]]
    for number, captured, delta in patches:
        versions.append(captured)
        if version is not None and number > version:
            continue
        update = json.loads(delta)
        info["asOf"] = captured
        info["changes"].update(update["changes"])
        info["flow"] = [update["head"], *update["flow"], *info["flow"][1:]]
        for key in ("logs", "comments", "attachments"):
            info[key] = update[key] + info[key]
    info["previous"] = {k:body[k] for k in info["changes"]}
    if version is not None:
        need(0 <= version < len(versions), "该历史版本不存在。", 404)
    info["version"] = len(versions)-1 if version is None else version
    info["versions"] = versions
    return info


def materials(db, key, original, snapshot, version=None):
    return replay(original, snapshot, db.execute(
        "SELECT version,captured,delta FROM quote_history_revisions WHERE history_id=? ORDER BY version",
        (key,)), version)


def list_rows(db, company, history_id=None, version=None):
    records = []
    query = ("SELECT h.id,h.body,h.imported_at,m.snapshot,c.checked FROM quote_history_import h "
             "LEFT JOIN quote_history_materials m ON m.history_id=h.id "
             "LEFT JOIN quote_history_checks c ON c.history_id=h.id WHERE h.company=? ")
    params = [company]
    if history_id is not None:
        query += "AND h.id=? "
        params.append(history_id)
    for key, body, at, snapshot, checked in db.execute(query+"ORDER BY h.code DESC", params):
        item = dict(json.loads(body), id=key, state="history", importedAt=at, editable=False)
        if snapshot:
            info = materials(db, key, item, snapshot, version)
            item.update(info.pop("changes"))
            info["lastChecked"] = checked or info["asOf"]
            item["historyData"] = info
            for field in FILE_FIELDS:
                item[field] = "、".join(f["name"] for f in info["attachments"] if f["field"] == field)
        records.append(item)
    if history_id is not None:
        need(records and records[0].get("historyData"), "未找到这条历史报价。", 404)
    return dict(records=records)
