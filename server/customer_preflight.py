"""Read-only source workbook checks. No staging tables, file paths or import command."""
from collections import Counter, defaultdict
from contextlib import closing
from io import BytesIO, StringIO
import json
import re
from threading import BoundedSemaphore
from zipfile import ZipFile

from customers import normalized
from workspace_common import need, Problem

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 5001
GATE = BoundedSemaphore(1)
COLUMNS = {"Customer": ("编码", "名称", "暂停使用", "业务员"),
           "联系人": ("客户", "姓名", "ID", "CSID")}
NOTE = "请选择包含 Customer 和联系人两张工作表的客户原表。"


def cell(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def table(name, rows):
    headers = list(map(cell, next(rows, ())))
    need(len(headers) <= 120, "每张表最多预检 120 列。")
    have = [k for k in headers if k]
    need(len(have) == len(set(have)), name + " 表有重名列，请核对表头。")
    missing = [k for k in COLUMNS[name] if k not in have]
    need(not missing, name + " 表缺少 " + "、".join(missing))
    out = []
    for number, row in enumerate(rows, 2):
        need(number <= MAX_ROWS and len(row) <= 120, "每张表最多预检 5000 行、120 列。")
        values = dict.fromkeys(headers, "")
        values.update(zip(headers, map(cell, row)))
        if any(values.values()):
            out.append((number, values))
    return out


def read(blob):
    need(0 < len(blob) <= MAX_BYTES, "请选择不超过 5 MB 的客户文件。")
    if blob.startswith(b"PK\x03\x04"):
        import openpyxl
        with ZipFile(BytesIO(blob)) as archive:
            need(len(archive.infolist()) <= 400 and sum(i.file_size for i in archive.infolist()) <= 24000000,
                 "工作簿解压后过大，请精简后再试。")
        with closing(openpyxl.load_workbook(BytesIO(blob), read_only=True, keep_links=False, data_only=False)) as book:
            need("客户预检" not in book.sheetnames or "Customer" in book.sheetnames,
                 "这是脱敏确认清单。请改选原始客户文件，避免将脱敏值当作客户资料。")
            need(all(name in book.sheetnames for name in COLUMNS), NOTE)
            data = []
            for name in COLUMNS:
                sheet = book[name]
                need((sheet.max_row or 0) <= MAX_ROWS and (sheet.max_column or 0) <= 120, "工作表超过预检范围。")
                def cells(sheet):
                    for row in sheet.iter_rows():
                        need(not any(c.data_type in ("f", "e") for c in row), "请先将公式转为值，并核对错误单元格。")
                        yield [c.value for c in row]
                data.append(table(name, cells(sheet)))
            return data, False
    need(blob.startswith(bytes.fromhex("D0CF11E0A1B11AE1")), NOTE)
    import xlrd
    log = StringIO()
    with xlrd.open_workbook(file_contents=blob, logfile=log, on_demand=True, ragged_rows=True) as book:
        need(all(k in book.sheet_names() for k in COLUMNS), NOTE)
        data = []
        for name in COLUMNS:
            sheet = book.sheet_by_name(name)
            need(sheet.nrows <= MAX_ROWS and sheet.ncols <= 120, "每张表最多预检 5000 行、120 列。")
            need(not any(xlrd.XL_CELL_ERROR in sheet.row_types(i) for i in range(sheet.nrows)), "请先处理原表中的错误单元格。")
            data.append(table(name, (sheet.row_values(i) for i in range(sheet.nrows))))
        return data, bool(log.getvalue().strip())


def staff_names(handler, company):
    import accounts
    import staff_directory as directory
    if not directory.available(handler) or not accounts.is_password_session(accounts.read_token(handler.headers.get("Cookie"))):
        return None
    import organization
    database = handler.server.db_path
    base = directory.snapshot(directory.store_path(database), database)
    people = organization.session(database, base, company, handler.principal.name, summary=True)["people"]
    return Counter(normalized(p["name"]) for p in people if p["active"])


def inspect(db, company, blob, staff=None):
    need(GATE.acquire(blocking=False), "已有文件正在预检，请稍后再试。", 409)
    try:
        try:
            (clients, contacts), warning = read(blob)
        except ImportError:
            raise Problem(503, "服务端尚未配置该格式的工作簿读取器。") from None
        except Problem:
            raise
        except Exception:
            raise Problem(422, "无法读取工作簿，请检查文件是否损坏、加密或格式不符。") from None
        return analyze(db, company, clients, contacts, staff, warning)
    finally:
        GATE.release()


def analyze(db, company, clients, contacts, staff=None, warning=False):
    need(clients, "客户表中没有可核对的记录。")
    issues, counts, locations = [], Counter(), {}
    def issue(sheet, line, item):
        counts[item] += 1
        locations.setdefault(item, {"sheet": sheet, "rows": []})["rows"].append(line)
        if len(issues) < 200:
            issues.append(dict(sheet=sheet, row=line, issue=item))

    names, codes, taxes, banks, refs = [Counter() for _ in range(5)]
    def digits(t):
        return re.sub(r"\s+", "", normalized(t))
    for _, r in clients:
        names[normalized(r["名称"])] += 1
        codes[normalized(r["编码"])] += 1
        taxes[digits(r.get("税务登记号", ""))] += 1
        banks[digits(r.get("银行帐户", "")).replace("-", "")] += 1
    existing_names, existing_codes = set(), set()
    for name, value in db.execute("SELECT name_key,data FROM customers WHERE company=?", (company,)):
        existing_names.add(name)
        existing_codes.add(normalized(json.loads(value).get("sourceCode", "")))
    groups, identities, seen_ids = defaultdict(list), {}, {}
    totals = Counter()
    for n, r in contacts:
        name, cid = normalized(r["客户"]), r["CSID"]
        refs[r["ID"]] += 1
        if not name or names[name] != 1:
            issue("联系人", n, "无法唯一关联客户")
        else:
            groups[name].append(r)
        if not r["ID"] or refs[r["ID"]] > 1 or r.get("联系人", r["ID"]) != r["ID"]:
            issue("联系人", n, "联系人编号缺失或冲突")
        if not cid or identities.setdefault(cid, name) != name or seen_ids.setdefault(name, cid) != cid:
            issue("联系人", n, "客户 CSID 与名称不一致")
        if not any(x.isalnum() for x in r["姓名"]):
            issue("联系人", n, "姓名缺失或仅含符号")
        if r.get("部门") and not any(x.isalnum() for x in r["部门"]):
            issue("联系人", n, "部门仅含符号")
        if r.get("E-Mail") and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", r["E-Mail"]):
            issue("联系人", n, "邮箱格式待核对")
        if not any(r.get(k) for k in ("电话", "手机", "E-Mail")):
            issue("联系人", n, "缺少联系方式")
    for n, r in clients:
        name, code = normalized(r["名称"]), normalized(r["编码"])
        tax = digits(r.get("税务登记号", ""))
        bank = digits(r.get("银行帐户", "")).replace("-", "")
        if not name or not code or names[name] > 1 or codes[code] > 1:
            issue("Customer", n, "客户名称或编码缺失、重复")
        if name in existing_names or (code and code in existing_codes):
            issue("Customer", n, "与现有档案同名或同编码")
        if tax and taxes[tax] > 1:
            issue("Customer", n, "多家共用税号")
        if tax and not re.fullmatch(r"[a-z0-9]{15}|[a-z0-9]{18}", tax):
            issue("Customer", n, "税号格式待核对")
        if bank and banks[bank] > 1:
            issue("Customer", n, "多家共用银行账号")
        if bank and not bank.isdecimal():
            issue("Customer", n, "账号含其他字符")
        if "个人" in name:
            issue("Customer", n, "请核实客户主体")
        if r["暂停使用"] == "1":
            totals["paused"] += 1
        elif r["暂停使用"] != "0":
            issue("Customer", n, "使用状态无效")
            totals["pending"] += 1
        elif r["业务员"]:
            found = staff.get(normalized(r["业务员"]), 0) if staff is not None else None
            if found == 1:
                totals["matched"] += 1
            else:
                totals["pending"] += 1
                issue("Customer", n, "未核对员工目录" if found is None else "业务员同名" if found else "业务员未匹配")
        elif any(r.get("业务员" + str(k)) for k in range(2, 7)):
            totals["pending"] += 1
            issue("Customer", n, "仅有协办人")
        elif not all("业务员" + str(k) in r for k in range(2, 7)):
            totals["pending"] += 1
            issue("Customer", n, "缺少协办列，暂不归入公海")
        else:
            totals["pool"] += 1
        people = groups[name]
        if r.get("主联系人"):
            if sum(p["姓名"] == r["主联系人"] for p in people) != 1:
                issue("Customer", n, "主联系人无法唯一匹配")
        elif people:
            issue("Customer", n, "未指定主联系人")
        if len({normalized(p["姓名"]) for p in people}) != len(people):
            issue("Customer", n, "同一客户下联系人同名")
        deliveries = {normalized(p["发货地址"]) for p in people if p.get("发货地址")}
        totals["addresses"] += len(deliveries) + bool(r.get("地址")) + bool(r.get("发票地址"))
        if len(deliveries) > 1:
            issue("Customer", n, "收货地址需要选择默认项")
        if any(re.search(r"\d{7,}|电话|手机|收货人|联系人|\n", v or "")
               for v in [r.get("地址"), *(p.get("发货地址") for p in people)]):
            issue("Customer", n, "地址可能含收件信息")
    return dict(customers=len(clients), contacts=len(contacts), totals=totals, issues=issues, counts=counts,
                locations=locations,
                staffChecked=staff is not None, warnings=warning, totalIssues=sum(counts.values()))
