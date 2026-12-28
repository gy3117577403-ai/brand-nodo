"""Operator-only, all-or-nothing enrolment of confirmed employee principals."""
from contextlib import closing
from pathlib import Path
import sqlite3

import accounts
import organization
import staff_access
import staff_business
import staff_identity
import staff_matching
import staff_planning
from workspace_common import need


OFFICE_ROLES = {"supervisor": "sales", "sales": "sales", "designLead": "engineering", "drawing": "engineering"}
FIELDS = {"employee", "username", "name", "role", "team", "password"}


def canonical_role(role_key, role):
    """Only standard profiles can use a whole workbench. Labels and list ordering are cosmetic."""
    if not isinstance(role_key, str) or role_key not in OFFICE_ROLES or not isinstance(role, dict):
        return False
    default = staff_planning.templates().get(role_key) or staff_matching.alternatives()[role_key]
    rights = role.get("rights")
    if (not isinstance(rights, dict) or rights.keys() != default["rights"].keys()
            or role.get("scopes", {}) != {} or set(role) - default.keys() - {"scopes"}
            or role.get("active") is not True or role.get("scope") != default["scope"]
            or role.get("desk") != default["desk"]):
        return False

    def same(items, expected):
        return isinstance(items, list) and all(isinstance(i, str) for i in items) and sorted(items) == sorted(expected)

    return same(role.get("sensitive"), default["sensitive"]) and all(
        same(rights[menu], ops) for menu, ops in default["rights"].items())


def _check_batch(db, state, entries):
    teams = {row[0] for row in db.execute("SELECT DISTINCT team FROM office_accounts WHERE active=1 AND temporary=0")}
    linked = {row[0] for row in db.execute(
        "SELECT employee_id FROM office_staff_bindings UNION SELECT employee_id FROM office_staff_workspaces")}
    identities = staff_identity.status(state)
    handles = set()
    for entry in entries:
        pid, key = entry["employee"], entry["role"]
        person = state["people"].get(pid)
        need(person and person["status"] == "在职" and person["review"] == "已复核",
             "仅可为已复核的在职员工开户。")
        profile = staff_access.profile(state, pid, identities, teams)
        need(profile["approved"] and not profile["secondary"], "员工主档尚未确认权限或需要重审。", 409)
        need(person["number"] == entry["username"] and person["name"] == entry["name"]
             and organization.team_of(state, person) == entry["team"], "员工身份或办理组不一致。", 409)
        need(person["roles"] == [key] and canonical_role(key, state["roles"].get(key))
             and not state.get("roleLimits", {}).get(pid), "只有单一标准角色可开通对应工作台。", 403)
        group = profile["identity"]
        employees = set(group["ids"]) if group.get("primary") == pid else {pid}
        username = entry["username"]
        need(not linked.intersection(employees), "主档或兼任档案已关联账号。", 409)
        need(username.casefold() not in handles and not accounts.find(db, username), "正式工号已占用。", 409)
        linked.update(employees)
        handles.add(username.casefold())


def _create(db, actor, entry):
    key, pid = entry["role"], entry["employee"]
    accounts.create(db, entry["username"], entry["name"], OFFICE_ROLES[key], entry["team"],
                    False, entry["password"], actor)
    account_id = accounts.find(db, entry["username"])["id"]
    db.execute("INSERT INTO office_staff_bindings(account_id,employee_id) VALUES(?,?)", (account_id, pid))
    db.execute("INSERT INTO office_staff_workspaces(account_id,employee_id,role_key) VALUES(?,?,?)",
               (account_id, pid, key))
    accounts.audit(db, actor, "开通员工工作台 · " + key, account_id)
    if key == "supervisor":
        db.execute("INSERT INTO office_quote_reviewers(account_id) VALUES(?)", (account_id,))
        accounts.audit(db, actor, "授权报价审批", account_id)


def provision(database, company, actor, entries, *, dry_run=False):
    """Trusted local operator or authenticated administrator only. Never accept a request body here."""
    import workbench
    need(company == workbench.COMPANY and isinstance(actor, str) and actor.strip(), "请核实公司和经办人。", 403)
    need(type(dry_run) is bool and isinstance(entries, (list, tuple)) and 1 <= len(entries) <= 4,
         "每次请核对一至四个账号。")
    need(all(type(row) is dict and row.keys() == FIELDS and
             all(type(v) is str and v.strip() for v in row.values()) and
             accounts.LOGIN_NAME.fullmatch(row["username"]) and accounts.LOGIN_NAME.fullmatch(row["team"])
             for row in entries), "开户资料不完整或格式无效。")
    entries = [row.copy() for row in entries]
    path = organization.store_path(database)
    need(Path(database).is_file() and path.is_file(), "工作台或员工主档不存在。", 404)
    # The organisation is a separate SQLite file. Reserve its writer slot until
    # the office transaction has committed, so a concurrent transfer or revocation
    # cannot slip between checking the approval and binding a principal.
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=rw", uri=True, timeout=6)) as guard, \
            closing(workbench.connect(database)) as db, db:
        guard.execute("BEGIN IMMEDIATE")
        db.execute("BEGIN IMMEDIATE")
        need((actor.startswith("operator:") and actor[9:].strip()) or db.execute("""
            SELECT 1 FROM office_administrators m JOIN office_accounts a ON m.account_id=a.id
            WHERE a.id=? AND a.active=1 AND a.temporary=0""", (actor,)).fetchone(),
             "请由运维人员或已启用的管理员办理。", 403)
        state = staff_business.verified_state(database)
        _check_batch(db, state, entries)
        if not dry_run:
            for entry in entries:
                _create(db, actor, entry)
    return dict(checked=len(entries), created=0 if dry_run else len(entries),
                reviewers=sum(row["role"] == "supervisor" for row in entries))
