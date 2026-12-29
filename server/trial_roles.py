"""Internal workbench seats for a private flow trial. No login or account switching API."""
from contextlib import closing
from pathlib import Path
import sqlite3

import accounts
import organization
import staff_access
import staff_business
import staff_directory as directory
import staff_identity
import staff_matching
from staff_provision import OFFICE_ROLES
from workspace_common import encoded, need, string


SEATS = {"sales": "销售经办", "supervisor": "销售主管", "lead": "技术主管", "engineer": "技术工程师"}
_ROLES = {"sales": "sales", "supervisor": "supervisor", "lead": "designLead", "engineer": "drawing"}
_TEAM = "flow-trial"


def _path(db_path):
    path = Path(db_path)
    need(path.name == "trial.sqlite3" and path.parent.name == _TEAM and path.is_file()
         and path.resolve() == path.absolute() and path.stat().st_nlink == 1, "测试账套路径无效。", 403)
    return path.resolve()


def _display_name(operator, seat):
    # Match the office account name limit while preserving the role suffix.
    suffix = "·" + SEATS[seat]
    return operator[:80 - len(suffix)] + suffix


def _organization(path, operator):
    units = [dict(code="trial", name="流程测试", parent=None, kind="company"),
             dict(code="sales", name="销售部", parent="trial", kind="department"),
             dict(code="engineering", name="技术部", parent="trial", kind="department")]
    people = [dict(source=seat, name=_display_name(operator, seat), department=OFFICE_ROLES[_ROLES[seat]],
                   title=label, review="已复核", active=1, employee_no="trial-" + seat)
              for seat, label in SEATS.items()]
    base = dict(units=units, people=people, asOf=staff_access.today())
    state = organization.initial(base, directory.workspace_key(path))
    roles = {**state["roles"], **staff_matching.alternatives()}
    state["roles"] = {key: roles[key] for key in _ROLES.values()}
    ids = {p["number"]: pid for pid, p in state["people"].items()}
    for seat, role in _ROLES.items():
        person = state["people"][ids["trial-" + seat]]
        manager = {"sales": "supervisor", "engineer": "lead"}.get(seat)
        person.update(team=_TEAM, roles=[role], manager=ids["trial-" + manager] if manager else "",
                      head=not manager)
    organization.check_all(state)
    for pid in ids.values():
        profile = staff_access.profile(state, pid, staff_identity.status(state), [_TEAM])
        staff_access.change(state, dict(id=pid, mode="confirm", stamp=profile["stamp"]), "独立测试岗位", [_TEAM])
    return base, state, ids


def _write_personnel(db, path, base, state):
    # Use the same immutable import and approval formats read by staff_business.
    key = directory.workspace_key(path)
    db.execute("""CREATE TABLE personnel.import_batch(
                  id INTEGER PRIMARY KEY, version INTEGER, workspace_key TEXT, as_of TEXT, checksum TEXT)""")
    db.execute("""CREATE TABLE personnel.departments(
                  ordinal INTEGER PRIMARY KEY, code TEXT UNIQUE, parent TEXT, name TEXT, kind TEXT)""")
    db.execute("""CREATE TABLE personnel.employees(
                  ordinal INTEGER PRIMARY KEY, source TEXT UNIQUE, name TEXT, department TEXT,
                  title TEXT, review TEXT, active INTEGER, employee_no TEXT UNIQUE)""")
    db.execute("INSERT INTO personnel.import_batch VALUES(1,?,?,?,?)",
               (directory.VERSION, key, base["asOf"], directory.digest(base)))
    db.executemany("INSERT INTO personnel.departments VALUES(NULL,:code,:parent,:name,:kind)", base["units"])
    db.executemany("""INSERT INTO personnel.employees
                      VALUES(NULL,:source,:name,:department,:title,:review,:active,:employee_no)""", base["people"])
    db.execute("""CREATE TABLE management.workspace(
                  id INTEGER PRIMARY KEY, base TEXT, revision INTEGER, current TEXT, previous TEXT, stamp TEXT)""")
    version = (directory.digest([key, base]), 1, encoded(state), None)
    db.execute("INSERT INTO management.workspace VALUES(1,?,?,?,?,?)", (*version, directory.digest(version)))


def _install(db, path, company, operator):
    base, state, ids = _organization(path, operator)
    _write_personnel(db, path, base, state)
    db.execute("CREATE TABLE trial_role_setup(id INTEGER PRIMARY KEY CHECK(id=1), company TEXT, operator TEXT)")
    db.execute("INSERT INTO trial_role_setup VALUES(1,?,?)", (company, operator))
    for seat, role in _ROLES.items():
        account = "trial-" + seat
        pid = ids[account]
        # Empty blobs cannot match the password verifier's fixed-length digest.
        db.execute("""INSERT INTO office_accounts(id,username,name,role,team,temporary,salt,password_hash)
                      VALUES(?,?,?,?,?,0,X'',X'')""",
                   (account, account, state["people"][pid]["name"], OFFICE_ROLES[role], _TEAM))
        db.execute("INSERT INTO office_staff_bindings VALUES(?,?)", (account, pid))
        db.execute("INSERT INTO office_staff_workspaces VALUES(?,?,?)", (account, pid, role))
    db.execute("INSERT INTO office_quote_reviewers VALUES('trial-supervisor')")
    db.execute("""CREATE TRIGGER trial_no_sessions BEFORE INSERT ON office_sessions
                  BEGIN SELECT RAISE(ABORT,'测试岗位不允许登录'); END""")
    db.execute("""CREATE TRIGGER trial_no_passwords BEFORE UPDATE OF salt,password_hash ON office_accounts
                  BEGIN SELECT RAISE(ABORT,'测试岗位不允许设置口令'); END""")


def _check_setup(db, path, company, operator=None):
    need(db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trial_role_setup'").fetchone(),
         "未初始化测试岗位。", 403)
    row = db.execute("SELECT company,operator FROM trial_role_setup WHERE id=1").fetchone()
    need(row and row[0] == company and (operator is None or row[1] == operator), "测试账套身份不匹配。", 403)
    for file in (directory.store_path(path), organization.store_path(path)):
        need(file.is_file() and file.resolve() == file and file.stat().st_nlink == 1, "测试人员库路径无效。", 403)
    need({r[0] for r in db.execute("SELECT id FROM office_accounts")} == {"trial-" + s for s in SEATS}
         and not db.execute("SELECT 1 FROM office_administrators LIMIT 1").fetchone(),
         "测试岗位配置不一致。", 403)
    return row[1]


def ensure(db_path, company, operator_name):
    """Initialize only an already-created empty trial ledger. Never repair or take over an existing one."""
    path = _path(db_path)
    operator = string(operator_name, 80)
    need(operator and company, "缺少测试操作人或公司。", 403)
    created = []
    try:
        with closing(sqlite3.connect(path.as_uri() + "?mode=rw", uri=True, timeout=12)) as db:
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trial_role_setup'").fetchone():
                _check_setup(db, path, company, operator)
                return
            for table in ("office_accounts", "office_staff_bindings", "office_administrators", "office_sessions",
                          "office_quote_reviewers", "office_staff_workspaces", "quotes", "customers"):
                need(not db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone(), "只能初始化空白测试账套。", 409)
            for name, file in (("personnel", directory.store_path(path)), ("management", organization.store_path(path))):
                need(file.parent == path.parent and not file.exists() and not file.is_symlink(),
                     "测试人员库已存在，未覆盖。", 409)
                file.touch(mode=0o600, exist_ok=False)
                created.append(file)
                db.execute(f"ATTACH DATABASE ? AS {name}", (str(file),))
            _install(db, path, company, operator)
            db.commit()
    except Exception:
        for file in created:
            file.unlink(missing_ok=True)
        raise


def resolve(db_path, db, company, seat):
    """The caller authorizes the real operator first, then resolves exactly one internal workbench."""
    path = _path(db_path)
    need(isinstance(seat, str) and seat in SEATS, "测试岗位无效。", 403)
    main = db.execute("PRAGMA database_list").fetchone()
    need(main and main[1] == "main" and Path(main[2]).resolve() == path, "测试账套连接不匹配。", 403)
    operator = _check_setup(db, path, company)
    account = "trial-" + seat
    row = accounts.find(db, account)
    need(row and row["id"] == account and row["name"] == _display_name(operator, seat) and row["active"]
         and row["team"] == _TEAM and not row["temporary"] and not row["maintain_prices"]
         and row["password_hash"] == b"" and row["salt"] == b"", "测试岗位不可用。", 403)
    principal = accounts.account(row)
    employee = staff_business.binding(db, principal)
    policy = staff_business.workspace_policy(path, db, principal, employee, company)
    need(policy and set(policy.roles) == {_ROLES[seat]}, "测试岗位未授权。", 403)
    return principal, employee, policy
