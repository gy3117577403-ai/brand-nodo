"""Provision office accounts from the workbench operator's shell."""

import argparse
import getpass
import json
import os
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path

import accounts
import price_library
import quote_flow
import workbench
from workspace_common import Problem, encoded, need, uid


PILOT_ACCOUNTS = (
    ("sales-01", "销售一", "sales"),
    ("sales-02", "销售二", "sales"),
    ("costing-01", "核算一", "costing"),
    ("eng-01", "工程一", "engineering"),
    ("eng-02", "工程二", "engineering"),
)


def prompt_password():
    password = getpass.getpass("初始密码：")
    need(password == getpass.getpass("确认初始密码："), "两次输入的密码不同。")
    return password


def seed_pilot(db, path, actor):
    need(not db.execute("SELECT 1 FROM office_accounts LIMIT 1").fetchone(), "办公账号已存在。")
    issued = []
    for username, name, role in PILOT_ACCOUNTS:
        password = secrets.token_urlsafe(18)
        accounts.create(db, username, name, role, "office", False, password, actor)
        issued.append(f"{username}\t{name}\t{password}\n")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        output.writelines(issued)


def transfer(db, kind, key, current, actor):
    need(current.role == "sales", "负责人须为启用的销售账号。")
    if kind == "customer":
        changed = db.execute(
            """UPDATE customers SET owner=?,revision=revision+1 WHERE company=? AND id=?
            AND json_extract(data,'$.trashed') IS NULL AND json_extract(data,'$.pendingOwner') IS NULL""",
            (current.id, workbench.COMPANY, key),
        ).rowcount
    else:
        row = db.execute(
            """SELECT q.header FROM quotes q JOIN office_quote_teams g ON g.quote_id=q.id
               WHERE q.company=? AND q.id=? AND g.team=?""",
            (workbench.COMPANY, key, current.team),
        ).fetchone()
        need(row, "找不到同办理组的报价。", 404)
        header = json.loads(row["header"])
        header.update(owner=current.name, ownerId=current.id)
        changed = db.execute("UPDATE quotes SET owner=?,header=? WHERE id=?",
                             (current.id, encoded(header), key)).rowcount
    need(changed, "找不到可分派的记录。", 404)
    accounts.audit(db, actor, "转交客户" if kind == "customer" else "转交报价", key)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, required=True)
    actions = parser.add_subparsers(dest="action", required=True)
    add = actions.add_parser("add")
    add.add_argument("username")
    add.add_argument("--name", required=True)
    role = actions.add_parser("set-role")
    role.add_argument("username")
    for command in (add, role):
        command.add_argument("--role", choices=sorted(accounts.ROLES), required=True)
        command.add_argument("--team", default="office")
        command.add_argument("--maintain-prices", action="store_true", help="授权核算岗维护自制件和采购件单价")
    for name in ("reset", "enable", "disable"):
        actions.add_parser(name).add_argument("username")
    pilot = actions.add_parser("seed-pilot")
    pilot.add_argument("password_file", type=Path)
    move = actions.add_parser("transfer")
    move.add_argument("username")
    move.add_argument("kind", choices=("quote", "customer"))
    move.add_argument("id")
    reviewer = actions.add_parser("quote-review")
    reviewer.add_argument("username")
    reviewer.add_argument("permission", choices=("grant", "revoke"))
    approved = actions.add_parser("import-approved")
    approved.add_argument("username")
    approved.add_argument("source", type=Path)
    prices = actions.add_parser("import-prices", help="校验模型文件并导入价格目录")
    prices.add_argument("source", type=Path)
    prices.add_argument("--assets", type=Path, required=True)
    args = parser.parse_args()
    actor = "operator:" + os.environ.get("SUDO_USER", getpass.getuser())
    try:
        password = prompt_password() if args.action in {"add", "reset"} else None
        if args.action == "import-prices":
            need(args.database.is_file(), "工作台数据库不存在。", 404)
            with closing(workbench.connect(args.database)) as db:
                report = price_library.import_snapshot(db, workbench.COMPANY, args.source, assets=args.assets)
            print(encoded(report))
            return
        workbench.init(args.database)
        with closing(workbench.connect(args.database)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if args.action == "seed-pilot":
                seed_pilot(db, args.password_file, actor)
                return
            if args.action == "add":
                accounts.create(db, args.username, args.name, args.role, args.team, args.maintain_prices, password, actor)
                return
            row = accounts.find(db, args.username)
            need(row, "工号不存在。", 404)
            current = accounts.account(row)
            if args.action == "reset":
                accounts.change_password(db, current, password, temporary=True, actor=actor)
            elif args.action == "set-role":
                need(accounts.LOGIN_NAME.fullmatch(args.team), "办理组格式无效。")
                need(not args.maintain_prices or args.role == "costing", "自制件与采购件单价维护权限仅可授予核算岗。")
                db.execute("UPDATE office_accounts SET role=?,team=?,maintain_prices=? WHERE id=?",
                           (args.role, args.team, args.maintain_prices, current.id))
                if args.role != "sales" or args.team != current.team:
                    db.execute("DELETE FROM office_quote_reviewers WHERE account_id=?", (current.id,))
                accounts.revoke(db, current.id)
                accounts.audit(db, actor, "更新岗位与办理组", current.id)
            elif args.action in {"enable", "disable"}:
                db.execute("UPDATE office_accounts SET active=? WHERE id=?", (args.action == "enable", current.id))
                accounts.revoke(db, current.id)
                accounts.audit(db, actor, "启用账号" if args.action == "enable" else "停用账号", current.id)
            elif args.action == "transfer":
                need(row["active"], "负责人须为启用的销售账号。")
                transfer(db, args.kind, uid(args.id), current, actor)
            elif args.action == "quote-review":
                granting = args.permission == "grant"
                if granting:
                    need(row["active"] and current.role == "sales", "只可给启用的销售账号授权审批。")
                    db.execute("INSERT OR IGNORE INTO office_quote_reviewers VALUES(?)", (current.id,))
                else:
                    db.execute("DELETE FROM office_quote_reviewers WHERE account_id=?", (current.id,))
                accounts.audit(db, actor, "授权报价审批" if granting else "撤销报价审批", current.id)
            elif args.action == "import-approved":
                need(current.role == "sales", "批准版本须关联销售经办人。")
                quote_flow.import_approved_versions(
                    db, workbench.COMPANY, current.id, json.loads(args.source.read_text(encoding="utf-8-sig")),
                )
                accounts.audit(db, actor, "导入批准版本", current.id)
    except (Problem, OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, (error.message if isinstance(error, Problem) else str(error)) + "\n")


if __name__ == "__main__":
    main()
