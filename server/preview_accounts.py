"""Account switching for the local preview session."""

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


def options(db, current, token, *, direct_accounts=frozenset()):
    group = None if direct_accounts else group_id(db, token)
    rows = db.execute(
        f"SELECT {accounts.ACCOUNT_FIELDS} FROM office_accounts a WHERE a.active=1 AND NOT EXISTS (SELECT 1 FROM office_staff_bindings b WHERE b.account_id=a.id) ORDER BY a.username"
    ).fetchall()
    choices = []
    for item in map(accounts.account, rows):
        choice = {"id": item.id, "number": item.username, "name": item.name, "role": item.role,
                  "canReviewQuotes": item.can_review_quotes, "current": item.id == current.id}
        if direct_accounts:
            if item.temporary or item.username.lower() not in direct_accounts:
                continue
            choice["direct"] = True
        else:
            choice["verified"] = choice["current"] or grant_expiry(db, group, item.id) is not None
        choices.append(choice)
    return choices


def remember(db, group, account_id, expires):
    db.execute(
        """INSERT INTO office_preview_account_grants VALUES(?,?,?)
           ON CONFLICT(group_id,account_id) DO UPDATE SET expires=excluded.expires""",
        (group, account_id, expires),
    )


def session_expiry(db, token):
    return db.execute("SELECT expires FROM office_sessions WHERE digest=?",
                      (accounts.token_digest(token),)).fetchone()["expires"]


def verified_group(db, token, current, target, password):
    group = group_id(db, token)
    expiry = grant_expiry(db, group, target.id)
    if password:
        accounts.authenticate(db, target.username, password)
        expiry = int(time.time()) + accounts.SESSION_SECONDS
    need(expiry is not None, "请验证此账号的密码。", 403)
    if group is None:
        group = secrets.token_urlsafe(32)
        remember(db, group, current.id, session_expiry(db, token))
    if password:
        remember(db, group, target.id, expiry)
    db.execute("DELETE FROM office_preview_account_grants WHERE expires<=?", (int(time.time()),))
    return group, expiry


def switch(db, token, number, password, *, direct_accounts=frozenset()):
    current = accounts.session_account(db, token)
    need(current and not current.temporary, "登录已失效，请重新登录。", 401)
    row = accounts.find(db, number)
    need(row and row["active"], "该账号当前不可用。", 403)
    target = accounts.account(row)
    need(not db.execute("SELECT 1 FROM office_staff_bindings WHERE account_id IN (?,?)",
                        (current.id, target.id)).fetchone(), "员工身份不能通过预览账号切换。", 403)
    need(target.id != current.id, "该账号已登录。", 409)
    need(not target.temporary, "请先登录该账号并修改初始密码。", 403)
    if direct_accounts:
        need(current.username.lower() in direct_accounts and target.username.lower() in direct_accounts,
             "该账号不在本机切换名单中。", 403)
        # Direct switches inherit the original deadline and never grant password verification.
        group, expiry = None, session_expiry(db, token)
    else:
        group, expiry = verified_group(db, token, current, target, password)
    new_token = accounts.new_session(db, target)
    digest = accounts.token_digest(new_token)
    db.execute("UPDATE office_sessions SET expires=? WHERE digest=?", (expiry, digest))
    if group is not None:
        db.execute("INSERT INTO office_preview_account_groups VALUES(?,?)", (digest, group))
    accounts.end_session(db, token)
    accounts.audit(db, current.id, "切换预览账号", target.id)
    return target, new_token


def forget_browser(db, token):
    if token:
        db.execute("DELETE FROM office_preview_account_grants WHERE group_id=?", (group_id(db, token),))
