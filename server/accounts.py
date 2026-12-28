"""Accounts and revocable sessions for the office workbench."""

import hashlib
import hmac
import re
import secrets
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from http.cookies import CookieError, SimpleCookie
from threading import Lock

from workspace_common import need


ROLES = {"sales", "costing", "engineering"}
ACCESS_COOKIE = "brand_nodo_office"
LOGIN_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
# Password sessions include the marker in the stored digest. Old sessions
# and preview switches still work for business pages, never for personnel.
LOGIN_PREFIX = "login."
SESSION_TOKEN = re.compile(rf"(?:{re.escape(LOGIN_PREFIX)})?[A-Za-z0-9_-]{{43}}")
SESSION_SECONDS = 8 * 60 * 60
SCHEMA = """
CREATE TABLE IF NOT EXISTS office_accounts(
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('sales','costing','engineering')),
    team TEXT NOT NULL,
    maintain_prices INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    temporary INTEGER NOT NULL DEFAULT 1,
    salt BLOB NOT NULL,
    password_hash BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS office_sessions(
    digest BLOB PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES office_accounts(id),
    expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS office_sessions_account ON office_sessions(account_id);
-- Only operator-confirmed employees can be linked. A task-only binding alone
-- does not enable an office workspace.
CREATE TABLE IF NOT EXISTS office_staff_bindings(
    account_id TEXT PRIMARY KEY REFERENCES office_accounts(id),
    employee_id TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS office_staff_workspaces(
    account_id TEXT PRIMARY KEY REFERENCES office_staff_bindings(account_id),
    employee_id TEXT NOT NULL UNIQUE REFERENCES office_staff_bindings(employee_id),
    role_key TEXT NOT NULL CHECK(role_key IN ('supervisor','sales','designLead','drawing'))
);
CREATE TABLE IF NOT EXISTS office_portraits(
    account_id TEXT PRIMARY KEY REFERENCES office_accounts(id),
    thumb TEXT NOT NULL, full_size TEXT NOT NULL, version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS office_session_details(
    digest TEXT PRIMARY KEY REFERENCES office_sessions(digest) ON DELETE CASCADE,
    started INTEGER NOT NULL, device TEXT NOT NULL, via TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS office_administrators(
    account_id TEXT PRIMARY KEY REFERENCES office_accounts(id)
);
CREATE TABLE IF NOT EXISTS office_preview_account_groups(
    session_digest BLOB PRIMARY KEY REFERENCES office_sessions(digest) ON DELETE CASCADE,
    group_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS office_preview_account_grants(
    group_id TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES office_accounts(id),
    expires INTEGER NOT NULL,
    PRIMARY KEY(group_id, account_id)
);
CREATE TABLE IF NOT EXISTS office_quote_reviewers(
    account_id TEXT PRIMARY KEY REFERENCES office_accounts(id)
);
CREATE TABLE IF NOT EXISTS office_quote_teams(
    quote_id TEXT PRIMARY KEY REFERENCES quotes(id),
    team TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS office_audit(
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    subject TEXT NOT NULL
);
"""


@dataclass(frozen=True)
class Account:
    id: str
    username: str
    name: str
    role: str
    team: str
    maintain_prices: bool
    temporary: bool
    review_quotes: bool = False

    @property
    def can_review_quotes(self):
        return self.role == "admin" or (self.role == "sales" and self.review_quotes)


ACCOUNT_FIELDS = """a.*,
    EXISTS(SELECT 1 FROM office_administrators m WHERE m.account_id=a.id) AS administrator,
    EXISTS(SELECT 1 FROM office_quote_reviewers r WHERE r.account_id=a.id) AS review_quotes"""


def account(row):
    role = "admin" if "administrator" in row.keys() and row["administrator"] else row["role"]
    return Account(row["id"], row["username"], row["name"], role, row["team"],
                   bool(row["maintain_prices"]), bool(row["temporary"]),
                   "review_quotes" in row.keys() and bool(row["review_quotes"]))


def audit(db, actor, action, subject):
    db.execute("INSERT INTO office_audit(at,actor,action,subject) VALUES(?,?,?,?)",
               (int(time.time()), actor, action, subject))


def password_hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 600_000)


def password_fields(password):
    need(bool(password), "请输入密码。")
    salt = secrets.token_bytes(16)
    return salt, password_hash(password, salt)


def find(db, username):
    return db.execute(f"SELECT {ACCOUNT_FIELDS} FROM office_accounts a WHERE a.username=?", (username,)).fetchone()


def create(db, username, name, role, team, maintain_prices, password, actor):
    need(LOGIN_NAME.fullmatch(username) and LOGIN_NAME.fullmatch(team), "工号或办理组格式无效。")
    need(0 < len(name.strip()) <= 80 and role in ROLES, "姓名或岗位无效。")
    need(not maintain_prices or role == "costing", "自制件与采购件单价维护权限仅可授予核算岗。")
    need(not find(db, username), "这个工号已存在。", 409)
    account_id = str(uuid.uuid4())
    db.execute(
        """INSERT INTO office_accounts(id,username,name,role,team,maintain_prices,salt,password_hash)
           VALUES(?,?,?,?,?,?,?,?)""",
        (account_id, username, name.strip(), role, team, maintain_prices, *password_fields(password)),
    )
    audit(db, actor, "创建账号", account_id)


def grant_administrator(db, account_id, actor):
    result = db.execute("INSERT OR IGNORE INTO office_administrators VALUES(?)", (account_id,))
    if result.rowcount:
        revoke(db, account_id)
        audit(db, actor, "授予管理员权限", account_id)


def authenticate(db, username, password):
    row = find(db, username)
    salt = row["salt"] if row else bytes(16)
    expected = row["password_hash"] if row else bytes(32)
    valid = hmac.compare_digest(password_hash(password, salt), expected)
    need(valid and row and row["active"], "工号或密码不正确。", 401)
    return account(row)


def revoke(db, account_id):
    db.execute("DELETE FROM office_sessions WHERE account_id=?", (account_id,))
    db.execute("DELETE FROM office_preview_account_grants WHERE account_id=?", (account_id,))


def change_password(db, current, password, *, temporary, actor):
    salt, digest = password_fields(password)
    db.execute("UPDATE office_accounts SET salt=?, password_hash=?, temporary=? WHERE id=?",
               (salt, digest, temporary, current.id))
    revoke(db, current.id)
    audit(db, actor, "重置密码" if temporary else "修改密码", current.id)


def token_digest(token):
    return hashlib.sha256(token.encode("ascii")).digest()


def is_password_session(token):
    return bool(token and token.startswith(LOGIN_PREFIX))


def new_session(db, current, *, password_verified=False):
    token = (LOGIN_PREFIX if password_verified else "") + secrets.token_urlsafe(32)
    now = int(time.time())
    db.execute("DELETE FROM office_sessions WHERE expires <= ?", (now,))
    db.execute("INSERT INTO office_sessions VALUES(?,?,?)",
               (token_digest(token), current.id, now + SESSION_SECONDS))
    return token


def read_token(header):
    try:
        cookies = SimpleCookie(header or "")
    except CookieError:
        return None
    item = cookies.get(ACCESS_COOKIE)
    return item.value if item and SESSION_TOKEN.fullmatch(item.value) else None


def session_account(db, token):
    if not token:
        return None
    row = db.execute(
        f"""SELECT {ACCOUNT_FIELDS}
           FROM office_sessions s JOIN office_accounts a ON a.id=s.account_id
           WHERE s.digest=? AND s.expires>? AND a.active=1""",
        (token_digest(token), int(time.time())),
    ).fetchone()
    return account(row) if row else None


def end_session(db, token):
    if token:
        db.execute("DELETE FROM office_sessions WHERE digest=?", (token_digest(token),))


def cookie_header(token=None, *, secure=False):
    return (f"{ACCESS_COOKIE}={token or ''}; Path=/; HttpOnly; SameSite=Strict; "
            f"Max-Age={SESSION_SECONDS if token else 0}" + ("; Secure" if secure else ""))


class LoginAttempts:
    """Limit repeated guesses and bound the number of names kept in memory."""

    def __init__(self):
        self.lock = Lock()
        self.attempts = OrderedDict()

    def take(self, username):
        now = time.monotonic()
        with self.lock:
            while self.attempts and next(iter(self.attempts.values()))[0] <= now:
                self.attempts.popitem(last=False)
            end, count = self.attempts.get(username, (now + 300, 0))
            need(count < 8 and (username in self.attempts or len(self.attempts) < 512),
                 "尝试次数过多，请稍后再试。", 429)
            self.attempts[username] = (end, count + 1)

    def clear(self, username):
        with self.lock:
            self.attempts.pop(username, None)
