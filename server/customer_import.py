"""Offline, company-scoped initial customer import. No HTTP write endpoint or client-supplied ownership."""
import argparse
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import sys
import uuid
from types import SimpleNamespace

import accounts
import customer_preflight as preflight
import customer_recycle
from customers import child_rows, normalized
from workspace_common import Problem, encoded, need, string


def identifier():
    return str(uuid.uuid4())


def values(row, columns):
    return {key: string(row.get(label), 4000 if key == "notes" else 500) for key, label in columns.items()}


def prepare(source, people):
    data = values(source, dict(name="名称", sourceCode="编码", alias="客户简称", category="客户类别", region="区域",
                               sourceDepartment="所属部门", taxId="税务登记号", notes="备注"))
    data.update(imported=True, pendingOwner=True, paused=source["暂停使用"] == "1", status="", priority=False,
                assistants=[], coordinator="", contacts=[], addresses=[])
    need(data["name"] != "客户待补录", "请先核对客户全称。")
    business = values(source, dict(invoiceTitle="发票名称", invoicePhone="增值税电话", bank="开户银行",
                                   bankAccount="银行帐户", bankAddress="增值税银行地址", taxMethod="计税方式",
                                   taxRate="增值税税率", paymentMethod="付款方式", creditLimit="信用额度",
                                   statementDay="对账日每月"))
    if not business["invoiceTitle"]:
        business["invoiceTitle"] = string(source.get("增值税公司名称"), 500)
    term = source.get("信用期限")
    business["creditTerm"] = string(term + source.get("信用期限单位", ""), 500) if term else ""
    for key, pattern, limit in (("taxRate", r"\d{1,3}(\.\d{1,4})?", 100),
                                ("creditLimit", r"\d{1,15}(\.\d{1,2})?", 10**15), ("statementDay", r"\d{1,2}", 31)):
        v = business[key]
        if v and (not re.fullmatch(pattern, v) or float(v) > limit):
            business[key] = ""
    data["business"] = business
    names = Counter(p["姓名"] for _, p in people)
    deliveries, incomplete = {}, set()
    for _, person in people:
        p = values(person, dict(name="姓名", sourceId="ID", role="职务", department="部门", phone="电话",
                                mobile="手机", fax="传真", email="E-Mail", notes="备注"))
        p["id"] = identifier()
        for k in ("name", "department"):
            if not any(c.isalnum() for c in p[k]):
                p[k] = ""
        if not p["name"]:
            incomplete.add(p["id"])
        if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", p["email"]):
            p["email"] = ""
        need(person.get("暂停使用", "0") in ("0", "1"), "请先核对联系人使用状态。")
        p["paused"] = not p["name"] or person.get("暂停使用") == "1"
        p["isDefault"] = not p["paused"] and source.get("主联系人") == p["name"] and names[p["name"]] == 1
        data["contacts"].append(p)
        address = person.get("发货地址")
        if address:
            deliveries.setdefault(normalized(address), (address, []))[1].append(p["id"])
    for kind, label in (("main", "地址"), ("invoice", "发票地址")):
        if source.get(label):
            data["addresses"].append(dict(id=identifier(), kind=kind, address=source[label], isDefault=True,
                                          postalCode=source.get("邮编", "") if kind == "main" else ""))
    for address, ids in deliveries.values():
        data["addresses"].append(dict(id=identifier(), kind="delivery", address=address, contactIds=ids,
                                      isDefault=len(deliveries) == 1))
    data["contacts"] = child_rows(data, "contacts", incomplete=incomplete)
    data["addresses"] = child_rows(data, "addresses")
    return data


def build(db, company, blob):
    (clients, people), warning = preflight.read(blob)
    audit = preflight.analyze(db, company, clients, people)
    for item in ("客户名称或编码缺失、重复", "与现有档案同名或同编码", "使用状态无效",
                 "无法唯一关联客户", "联系人编号缺失或冲突", "客户 CSID 与名称不一致"):
        need(not audit["counts"].get(item), item + "，本批次未写入。", 409)
    groups = defaultdict(list)
    for i, p in people:
        groups[normalized(p["客户"])].append((i, p))
    plan = []
    for line, source in clients:
        children = groups[normalized(source["名称"])]
        data = prepare(source, children)
        plan.append((line, data, dict(customer=source, contacts=children)))
    summary = dict(customers=len(plan), contacts=sum(len(d["contacts"]) for _, d, _ in plan),
                   addresses=sum(len(d["addresses"]) for _, d, _ in plan),
                   paused=sum(d["paused"] for _, d, _ in plan))
    need(summary["contacts"] == len(people) and summary["addresses"] == audit["totals"]["addresses"],
         "联系人和地址与原表未勾稽，已停止。", 409)
    return plan, summary, warning


def write(db, company, blob, digest, expected, *, allow_warning=False):
    need(db.in_transaction, "先开启写入事务。", 409)
    need(hashlib.sha256(blob).hexdigest() == digest, "文件与核准版本不一致。", 409)
    need(not db.execute("SELECT 1 FROM customer_import_sources WHERE company=? AND batch=?",
                        (company, digest)).fetchone(), "该批次已处理，请勿重复导入。", 409)
    plan, summary, warning = build(db, company, blob)
    need(allow_warning or not warning, "原表存在读取警告，请先独立核对原表。", 409)
    need(summary == expected, "原表与核对结果数量不符，已停止。", 409)
    now = datetime.now(timezone.utc).isoformat()
    start = db.execute("SELECT coalesce(max(serial),0) FROM customers WHERE company=?", (company,)).fetchone()[0]
    for serial, (line, data, source) in enumerate(plan, start+1):
        key = identifier()
        db.execute("""INSERT INTO customers(id,company,serial,owner,name_key,revision,data)
                      VALUES(?,?,?,'',?,1,?)""", (key, company, serial, normalized(data["name"]), encoded(data)))
        db.execute("INSERT INTO customer_changes VALUES(?,?,?,?,?)",
                   (company, key, 1, now, encoded(["原始客户资料导入 · " + digest[:12]])))
        db.execute("INSERT INTO customer_import_sources VALUES(?,?,?,?,?,?)",
                   (company, key, digest, normalized(data["sourceCode"]), line, encoded(source)))
    stored = db.execute("""SELECT s.source_line,s.original,c.data,c.owner FROM customer_import_sources s
        JOIN customers c ON c.company=s.company AND c.id=s.customer_id
        WHERE s.company=? AND s.batch=? ORDER BY s.source_line""", (company, digest)).fetchall()
    need(len(stored) == len(plan) and all(
        r[0] == n and r[1] == encoded(source) and r[2] == encoded(data) and r[3] == ""
        for r, (n, data, source) in zip(stored, plan)), "核对写入结果失败，本批次已中止。", 409)
    accounts.audit(db, "customer-import", "导入客户档案", digest)
    return summary


def withdraw(db, company, digest):
    """Retract only a pristine batch. Never replace the database or remove subsequent business data."""
    need(db.in_transaction, "先开启写入事务。", 409)
    rows = db.execute("""SELECT c.* FROM customers c JOIN customer_import_sources s
        ON c.company=s.company AND c.id=s.customer_id WHERE s.company=? AND s.batch=?""",
                      (company, digest)).fetchall()
    protected = customer_recycle.linked(db, company)
    need(rows and all(r["revision"] == 1 and r["id"] not in protected and not r["owner"] for r in rows),
         "未找到批次或导入后已有变动。请逐项核对，未回退任何客户。", 409)
    now = datetime.now(timezone.utc).isoformat()
    operator = SimpleNamespace(id="customer-import", name="批次回退")
    for row in rows:
        data = json.loads(row["data"])
        data["trashed"] = dict(at=now, by=operator.name)
        customer_recycle.record(db, row, data, operator, "批次移入回收站", now)
    return dict(withdrawn=len(rows))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("database", type=Path)
    p.add_argument("action", choices=["preview", "import", "withdraw"])
    p.add_argument("--sha256", required=True)
    p.add_argument("--counts", type=int, nargs=4, metavar=("CUSTOMERS", "CONTACTS", "ADDRESSES", "PAUSED"))
    p.add_argument("--verified-reader-warning", action="store_true")
    args = p.parse_args()
    need(re.fullmatch(r"[0-9a-f]{64}", args.sha256), "请输入完整文件摘要。")
    read_only = args.action == "preview"
    uri = args.database.resolve(strict=True).as_uri() + ("?mode=ro" if read_only else "?mode=rw")
    with closing(sqlite3.connect(uri, uri=True, timeout=15)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        if args.action != "withdraw":
            blob = sys.stdin.buffer.read(preflight.MAX_BYTES + 1)
            need(hashlib.sha256(blob).hexdigest() == args.sha256, "实际文件摘要不符。", 409)
        db.execute("BEGIN" if read_only else "BEGIN IMMEDIATE")
        if args.action == "withdraw":
            result = withdraw(db, "nodo", args.sha256)
        elif read_only:
            _, result, warning = build(db, "nodo", blob)
            result["readerWarning"] = warning
        else:
            need(args.counts, "请指定核准的客户、联系人、地址和停用数量。")
            result = write(db, "nodo", blob, args.sha256,
                           dict(zip(("customers", "contacts", "addresses", "paused"), args.counts)),
                           allow_warning=args.verified_reader_warning)
    print(encoded(result))


if __name__ == "__main__":
    try:
        main()
    except Problem as e:
        sys.exit(e.message)
