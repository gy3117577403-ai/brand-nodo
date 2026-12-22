"""Local workbook preflight and admin-owned, restart-aware quote task receipts."""
import base64
from contextlib import closing
from datetime import date, datetime
from io import BytesIO, StringIO
import json
import threading
from uuid import uuid4
from zipfile import ZipFile

import accounts
import organization
import quote_ledger as ledger
import staff_business
from workspace_common import Problem, encoded, need, uid

MAX_ROWS = 100_000
MAX_FLOW_ROWS = 300
RUN = str(uuid4())
SCHEMA = """
CREATE TABLE IF NOT EXISTS quote_import_jobs(
    id TEXT PRIMARY KEY, company TEXT NOT NULL, actor TEXT NOT NULL, run TEXT NOT NULL,
    kind TEXT NOT NULL, status TEXT NOT NULL, started TEXT NOT NULL, ended TEXT NOT NULL DEFAULT '',
    total INTEGER NOT NULL, saved INTEGER NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '',
    result TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS quote_import_owner ON quote_import_jobs(company,actor,started);
"""


def cell(value):
    if value is None:
        return ""
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10]
    if type(value) is float and value.is_integer():
        return str(int(value))
    return str(value).strip()


def table(names, index, iterator):
    headers = [cell(v) for v in next(iterator, ())]
    need(0 < len(headers) <= 256 and any(headers), "请把字段名称放在第一行，最多 256 列。")
    rows, length = [], 0
    for n, row in enumerate(iterator, 2):
        values = [cell(v) for v in row]
        if not any(values):
            continue
        need(not any(values[len(headers):]), "第 %s 行超出表头，请补齐第一行的列名。" % n)
        need(n <= MAX_ROWS+1, "单次导入最多 10 万行。")
        length += sum(map(len, values))
        need(length <= 32_000_000, "单元格内容过多，请拆分后导入。")
        rows.append(dict(line=n, cells=values))
    return dict(sheets=names, index=index, headers=headers, rows=rows)


def workbook(data):
    organization.fields(data, {"action", "content", "sheet"})
    index = data.get("sheet", 0)
    need(type(index) is int and index >= 0 and type(data.get("content")) is str, "请选择工作表。")
    sheets = []
    try:
        content = base64.b64decode(data["content"], validate=True)
        legacy = content.startswith(bytes.fromhex("D0CF11E0A1B11AE1"))
        need(legacy or content.startswith(b"PK\x03\x04"), "请选择 XLS 或 XLSX 工作簿。")
        need(len(content) <= (5 if legacy else 20)*1024*1024, "XLS 限 5 MB，XLSX 限 20 MB。")
        if legacy:
            import xlrd
            with xlrd.open_workbook(file_contents=content, logfile=StringIO(), on_demand=True, ragged_rows=True) as book:
                need(index < book.nsheets, "工作表不存在。")
                sheets = book.sheet_names()
                sheet = book.sheet_by_index(index)
                need(sheet.ncols <= 256 and sheet.nrows <= MAX_ROWS+1, "工作表超出 10 万行或 256 列。")
                def legacy_cells():
                    for i in range(sheet.nrows):
                        row = sheet.row(i)
                        need(all(c.ctype != xlrd.XL_CELL_ERROR for c in row), "第 %s 行存在错误单元格。" % (i+1))
                        yield [xlrd.xldate_as_datetime(c.value, book.datemode) if c.ctype == xlrd.XL_CELL_DATE
                               else c.value for c in row]
                return table(sheets, index, legacy_cells())
        import openpyxl
        with ZipFile(BytesIO(content)) as archive:
            files = archive.infolist()
            need(len(files) <= 1000 and sum(f.file_size for f in files) <= 200*1024*1024, "工作簿解压后过大，请拆分。")
            need(not any(f.filename.lower().endswith("vbaproject.bin") for f in files), "请去掉工作簿中的宏。")
        with closing(openpyxl.load_workbook(BytesIO(content), read_only=True, keep_links=False, data_only=False)) as book:
            need(index < len(book.worksheets), "工作表不存在。")
            sheets = [s.title for s in book.worksheets]
            sheet = book.worksheets[index]
            need((sheet.max_row or 0) <= MAX_ROWS+1 and (sheet.max_column or 0) <= 256, "工作表超出 10 万行或 256 列。")
            def cells():
                for n, row in enumerate(sheet.iter_rows(), 1):
                    need(n <= MAX_ROWS+1 and len(row) <= 256, "工作表超出 10 万行或 256 列。")
                    need(not any(c.data_type in ("f", "e") for c in row), "第 %s 行含公式或错误值，请先转成有效值。" % n)
                    yield [c.value for c in row]
            return table(sheets, index, cells())
    except Problem as error:
        # A blank cover sheet or a summary with formulas must not block a valid data sheet.
        if len(sheets) > 1:
            return dict(sheets=sheets, index=index, rows=[], headers=[], sheetError=error.message)
        raise
    except ImportError:
        need(False, "请在报价服务环境中安装 requirements-customer.txt 中的工作簿读取依赖。", 503)
    except Exception:
        need(False, "无法读取此工作簿，请核对文件格式和加密状态。")


def check(data):
    size = MAX_FLOW_ROWS if data.get("costing") else MAX_ROWS
    need(type(data.get("rows")) is list and 0 < len(data["rows"]) <= size,
         "触发流程时最多 300 行。" if size == MAX_FLOW_ROWS else "每次可导入 1 至 10 万行报价。")


def start(db, company, data):
    check(data)
    key = uid(data.get("batch"))
    mode = organization.one(data.get("mode"), ("create", "update", "upsert"), "导入方式")
    kind = {"create": "仅新增数据", "update": "仅更新数据", "upsert": "更新和新增数据"}[mode]
    need(data.get("apply") is True, "请先核对数据。")
    need(not db.execute("SELECT 1 FROM quote_import_jobs WHERE id=?", (key,)).fetchone(),
         "已接收本次导入，请查看任务记录。", 409)
    need(not db.execute("""SELECT 1 FROM quote_import_jobs WHERE actor=? AND company=? AND run=?
                           AND status='running'""", (db.owner, company, RUN)).fetchone(),
         "上一批仍在导入，请完成后重试。", 409)
    db.execute("""INSERT INTO quote_import_jobs(id,company,actor,run,kind,status,started,total)
                  VALUES(?,?,?,?,?,'running',?,?)""", (key, company, db.owner, RUN, kind, ledger.timestamp(), len(data["rows"])))
    return key


def finish(db, key, result):
    rows = [{k: item[k] for k in ("line", "status", "reason", "operation", "code") if k in item}
            for item in result["items"]]
    db.execute("""UPDATE quote_import_jobs SET status='done',ended=?,saved=?,result=? WHERE id=?""",
               (ledger.timestamp(), sum(row["status"] == "applied" for row in rows), encoded(rows), key))


def jobs(db, company, key=""):
    where = "company=? AND actor=?"
    values = [company, db.owner]
    if key:
        where += " AND id=?"
        values.append(uid(key))
    rows = db.execute(f"""SELECT id,kind,status,started,ended,total,saved,message,run
                        {',result' if key else ''} FROM quote_import_jobs WHERE {where}
                        ORDER BY started DESC LIMIT 100""", values)
    items = []
    for row in rows:
        item = dict(row)
        if item.pop("run") != RUN and item["status"] == "running":
            item.update(status="failed", message="服务重启，本批未完成，请重新预览。")
        if key:
            item["result"] = json.loads(item["result"])
        items.append(item)
    need(not key or items, "找不到此导入任务。", 404)
    return dict(items=items)


def launch(path, company, actor, token, state, key, data):
    """Quote writes and the successful receipt commit together. No saved session or source workbook."""
    from workbench import connect
    from quote_management import import_changes

    def fail(message):
        with closing(connect(path, principal=actor)) as db, db:
            db.execute("""UPDATE quote_import_jobs SET status='failed',ended=?,message=?
                        WHERE id=? AND status='running'""", (ledger.timestamp(), message, key))

    def worker():
        try:
            with closing(connect(path, principal=actor)) as db, db:
                db.execute("BEGIN IMMEDIATE")
                need(accounts.session_account(db, token) == actor and actor.role == "admin", "登录或授权已失效。", 403)
                need(staff_business.verified_state(path) == state, "组织权限已变更，请重新预览。", 409)
                result = import_changes(db, company, state, data)
                need(staff_business.verified_state(path) == state and accounts.session_account(db, token) == actor,
                     "组织权限或登录状态已变化，已撤回本批。", 409)
                finish(db, key, result)
        except Problem as error:
            fail(error.message)
        except Exception:
            fail("本批未写入。请重新检查数据并重试。")
    try:
        threading.Thread(target=worker, name="quote-import-"+key[:8], daemon=True).start()
    except RuntimeError:
        fail("无法启动导入任务，请重试。")
