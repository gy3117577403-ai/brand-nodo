"""Verified accounts available to the current local preview session."""

import secrets
import time

import accounts
from workspace_common import need


PATH = "/api/workspace/preview-accounts"


def group_id(db, token):
    row = db.execute(
        "SELECT group_id FROM office_preview_account_groups WHERE session_digest=?",
        (accounts.token_digest(token),),
    ).fetchone()
    return row["group_id"] if row else None


def grant_expiry(db, group, account_id):
    row = db.execute(
        "SELECT expires FROM office_preview_account_grants WHERE group_id=? AND account_id=? AND expires>?",
        (group, account_id, int(time.time())),
    ).fetchone()
    return row["expires"] if row else None


def options(db, current, token):
    group = group_id(db, token)
    rows = db.execute(
        f"SELECT {accounts.ACCOUNT_FIELDS} FROM office_accounts a WHERE a.active=1 ORDER BY a.username"
    ).fetchall()
    return [
        {"id": item.id, "number": item.username, "name": item.name, "role": item.role,
         "current": item.id == current.id,
         "verified": item.id == current.id or grant_expiry(db, group, item.id) is not None}
        for item in map(accounts.account, rows)
    ]


def remember(db, group, account_id, expires):
    db.execute(
        """INSERT INTO office_preview_account_grants VALUES(?,?,?)
           ON CONFLICT(group_id,account_id) DO UPDATE SET expires=excluded.expires""",
        (group, account_id, expires),
    )


def switch(db, token, number, password):
    current = accounts.session_account(db, token)
    need(current and not current.temporary, "登录已失效，请重新登录。", 401)
    group = group_id(db, token)
    row = accounts.find(db, number)
    need(row and row["active"], "该账号当前不可用。", 403)
    target = accounts.account(row)
    need(target.id != current.id, "该账号已登录。", 409)
    expiry = grant_expiry(db, group, target.id)
    if password:
        target = accounts.authenticate(db, number, password)
        expiry = int(time.time()) + accounts.SESSION_SECONDS
    need(expiry is not None, "请验证此账号的密码。", 403)
    need(not target.temporary, "请先登录该账号并修改初始密码。", 403)

    if group is None:
        group = secrets.token_urlsafe(32)
        current_expiry = db.execute("SELECT expires FROM office_sessions WHERE digest=?",
                                    (accounts.token_digest(token),)).fetchone()["expires"]
        remember(db, group, current.id, current_expiry)
    if password:
        remember(db, group, target.id, expiry)
    db.execute("DELETE FROM office_preview_account_grants WHERE expires<=?", (int(time.time()),))
    new_token = accounts.new_session(db, target)
    digest = accounts.token_digest(new_token)
    db.execute("UPDATE office_sessions SET expires=? WHERE digest=?", (expiry, digest))
    db.execute("INSERT INTO office_preview_account_groups VALUES(?,?)", (digest, group))
    accounts.end_session(db, token)
    accounts.audit(db, current.id, "切换预览账号", target.id)
    return target, new_token


def forget_browser(db, token):
    if token:
        db.execute("DELETE FROM office_preview_account_grants WHERE group_id=?", (group_id(db, token),))
