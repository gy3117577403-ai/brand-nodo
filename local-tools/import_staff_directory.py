"""Offline first import of a reviewed roster. Run without --apply to validate only.

Only the import machine needs openpyxl. Neither input is served by the web app.
The directory is local to this OS user and workspace. This command never creates accounts.
"""
from collections import Counter
from contextlib import closing
from datetime import date
from io import BytesIO
import argparse
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import staff_directory as directory
from workspace_common import Problem, need

HEADER = ("部门路径", "姓名", "岗位", "正式工号", "复核状态", "岗位核对", "核对备注")
SUMMARY = ("部门路径", "人数", "岗位为空", "待复核", "暂无复核记录")
REVIEW = ("待复核", "暂无复核记录")

SCHEMA = """
CREATE TABLE import_batch(
    id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL,
    workspace_key TEXT NOT NULL, as_of TEXT NOT NULL, checksum TEXT NOT NULL
);
CREATE TABLE departments(
    ordinal INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL,
    parent TEXT REFERENCES departments(code) DEFERRABLE INITIALLY DEFERRED,
    name TEXT NOT NULL, kind TEXT NOT NULL
);
CREATE TABLE employees(
    ordinal INTEGER PRIMARY KEY, source TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL, department TEXT NOT NULL REFERENCES departments(code),
    title TEXT NOT NULL, review TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
    employee_no TEXT UNIQUE
);
"""


def chart_data(path):
    fragments = re.findall(
        r"""<script\b[^>]*\bid=["']directory-data["'][^>]*>([\s\S]*?)</script\s*>""",
        path.read_text(encoding="utf-8-sig"), flags=re.I)
    need(len(fragments) == 1, "架构图必须包含唯一的人员数据。")
    return json.loads(fragments[0])


def workbook_rows(path):
    import openpyxl
    content = path.read_bytes()

    def read(cached):
        return closing(openpyxl.load_workbook(BytesIO(content), read_only=True, data_only=cached, keep_links=False))

    # Only derived checks may be formulas. Never evaluate the workbook. Recompute
    # each derived value independently in prepare() and reject stale caches.
    with read(False) as raw, read(True) as saved:
        def rows(tab, fields, derived):
            entries = []
            raw_rows = raw[tab].iter_rows(min_row=5)
            saved_rows = saved[tab].iter_rows(min_row=5, values_only=True)
            for num, (cells, values) in enumerate(zip(raw_rows, saved_rows, strict=True), 5):
                for column, cell in enumerate(cells, 1):
                    need(cell.data_type != "e" and
                         (cell.data_type != "f" or (num > 5 and column in derived)),
                         f"{tab}第 {num} 行有异常值或非核对列公式。")
                if num == 5:
                    need(values == fields, "工作表列与核对表不一致。")
                elif any(c.value is not None for c in cells):
                    entries.append(values)
            need(entries, "核对表未提供数据。")
            return entries
        return rows("员工名单", HEADER, {6}), rows("部门汇总", SUMMARY, {2, 3, 4, 5})


def clean(value):
    need(isinstance(value, str) and value.strip() and len(value) <= 250 and
         not any(ord(c) < 32 for c in value), "档案字段为空、过长或含有控制字符。")
    return value.strip()


def prepare(chart, rows, summary):
    units = {}
    for unit in chart["units"]:
        code = clean(str(unit["id"]))
        need(code not in units and unit["id"] is not None and unit["active"] is True, "组织编号重复、缺失或已停用。")
        parent = unit["parentId"]
        units[code] = dict(code=code, parent=None if parent is None else clean(str(parent)),
                           name=clean(unit["name"]), kind=clean(unit["kind"]))
    roots = [u for u in units.values() if u["parent"] is None]
    need(len(roots) == 1 and roots[0]["kind"] == "company" and roots[0]["name"] == chart["company"],
         "须有唯一的公司根节点。")
    paths = {}
    for code in units:
        current, names, seen = code, [], set()
        while current != roots[0]["code"]:
            need(current in units and current not in seen, "组织层级存在循环或上级缺失。")
            seen.add(current)
            names.insert(0, units[current]["name"])
            current = units[current]["parent"]
        path = " / ".join(names)
        need(path not in paths.values(), "存在重复的部门路径。")
        paths[code] = path

    checks = {}
    totals = {}
    for num, row in enumerate(rows, 6):
        group, name, job, number, review, missing, remark = row
        key = (clean(group), clean(name), clean(job) if job else "")
        need(key not in checks, f"核对表第 {num} 行与其他行无法区分，请核对来源编号。")
        need(number is None and remark is None, f"第 {num} 行已有正式工号或备注，请单独核对。")
        need(review in REVIEW and (missing or "") == ("岗位为空" if not job else ""), f"第 {num} 行核对状态有误。")
        checks[key] = review
        count = totals.setdefault(key[0], [0, 0, 0, 0])
        for i, flag in enumerate((True, not job, review == REVIEW[0], review == REVIEW[1])):
            count[i] += int(flag)
    totals["合计"] = list(map(sum, zip(*totals.values())))
    need(len(summary) == len(totals) and {r[0]: list(r[1:]) for r in summary} == totals,
         "核对表中的员工明细与部门汇总不一致。")

    people, sources = [], set()
    for index, p in enumerate(chart["people"], 1):
        code = clean(p["code"])
        need(code not in sources and p["active"] is True and p["demo"] is False,
             f"架构图第 {index} 条记录来源编号重复或人员状态不符。")
        sources.add(code)
        need(len(p["assignments"]) == 1, f"第 {index} 条记录的归属不唯一。")
        assignment = p["assignments"][0]
        dep = str(assignment["unitId"])
        need(dep in units and assignment["primary"] is True, f"第 {index} 条记录的部门无效。")
        title = assignment.get("title")
        title = "" if title in ("", None, "未提供") else clean(title)
        name = clean(p["name"])
        key = (paths[dep], name, title)
        need(key in checks, f"第 {index} 条记录未匹配到唯一的姓名、部门路径和岗位。")
        people.append(dict(source=code, name=name, department=dep, title=title, review=checks.pop(key),
                           active=1, employee_no=None))
    need(people and not checks, "两份来源的人员数量不一致。")
    as_of = date.fromisoformat(chart["exportedAt"]).isoformat()
    # Keep the organization hierarchy and the order of the employee checklist.
    order = {(r[0].strip(), r[1].strip(), (r[2] or "").strip()): i for i, r in enumerate(rows)}
    people.sort(key=lambda p: order[paths[p["department"]], p["name"], p["title"]])
    return dict(asOf=as_of, units=list(units.values()), people=people)


def stats(data):
    people = data["people"]
    return dict(people=len(people), organizations=len(data["units"]),
                occupied=len({p["department"] for p in people}),
                duplicateGroups=sum(n > 1 for n in Counter(p["name"] for p in people).values()),
                missingJobs=sum(not p["title"] for p in people),
                missingNumbers=sum(p["employee_no"] is None for p in people),
                pending=sum(p["review"] == REVIEW[0] for p in people),
                unreviewed=sum(p["review"] == REVIEW[1] for p in people))


def verify_workspace(database):
    # Check the target without reading any account identifiers, credentials or order content.
    with closing(sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        admins = db.execute("""SELECT count(*) FROM office_accounts a JOIN office_administrators m
                            ON m.account_id=a.id WHERE a.active=1 AND a.temporary=0""").fetchone()[0]
        need(admins, "未找到在用的工作台管理员。")
        return db.execute("SELECT count(*) FROM office_accounts").fetchone()[0]


def write_new(path, database, data):
    with closing(sqlite3.connect(path)) as db:
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA synchronous=FULL")
        db.executescript(SCHEMA)
        with db:
            db.execute("INSERT INTO import_batch VALUES(1,?,?,?,?)",
                       (directory.VERSION, directory.workspace_key(database), data["asOf"], directory.digest(data)))
            db.executemany("INSERT INTO departments VALUES(?,?,?,?,?)",
                           ((i, d["code"], d["parent"], d["name"], d["kind"]) for i, d in enumerate(data["units"])))
            db.executemany("INSERT INTO employees VALUES(?,?,?,?,?,?,?,?)",
                           ((i, p["source"], p["name"], p["department"], p["title"], p["review"], p["active"],
                             p["employee_no"]) for i, p in enumerate(data["people"])))
        need(db.execute("PRAGMA integrity_check").fetchone()[0] == "ok" and
             db.execute("PRAGMA foreign_key_check").fetchone() is None, "人员库完整性检查失败。")
    need(directory.snapshot(path, database) == data, "落库前逐行比对失败。")


def run(database, data, apply=None):
    target = directory.store_path(database)
    accounts = verify_workspace(database)
    checksum = directory.digest(data)
    result = dict(**stats(data), accounts=accounts, asOf=data["asOf"])
    if apply is not None:
        need(apply == checksum, "原始数据与预检批次不一致，请重新预检。")
    if target.exists():
        need(directory.snapshot(target, database) == data, "已有其他人员批次，未覆盖。", 409)
        return dict(**result, status="unchanged", verified=True)
    if apply is None:
        return dict(**result, status="ready", checksum=checksum)
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with TemporaryDirectory(prefix=".staff-", dir=target.parent) as tmp:
        pending = Path(tmp) / "roster.sqlite3"
        write_new(pending, database, data)
        if os.name != "nt":
            pending.chmod(0o600)
        # Publish only a complete, verified file. Never overwrite another import, even in a race.
        os.link(pending, target)
    need(directory.snapshot(target, database) == data, "导入后逐行比对失败。")
    need(verify_workspace(database) == accounts, "工作台账号数量已变化，请核对。")
    return dict(**result, status="imported", verified=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--chart", type=Path, required=True)
    parser.add_argument("--checklist", type=Path, required=True)
    parser.add_argument("--apply", metavar="CHECKSUM", help="只接受预检返回的批次指纹")
    args = parser.parse_args()
    try:
        data = prepare(chart_data(args.chart), *workbook_rows(args.checklist))
        print(json.dumps(run(args.database, data, args.apply), ensure_ascii=False))
    except Problem as exc:
        raise SystemExit(exc.message) from None
    except (ValueError, TypeError, KeyError, AttributeError, OSError, sqlite3.Error):
        raise SystemExit("无法核对来源或人员库，请检查输入格式和目标目录。") from None


if __name__ == "__main__":
    main()
