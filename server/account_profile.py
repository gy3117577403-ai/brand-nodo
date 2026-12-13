"""Authenticated account settings. No directory access or staff-to-login mapping."""
from contextlib import closing
import json
import time

import accounts
import portraits
from workspace_common import encoded, need

PATH = "/api/workspace/account-profile"


def remember(db, token, headers, method):
    agent = headers.get("User-Agent", "")
    system = next((s for s in ("Windows", "Android", "iPad", "iPhone", "Macintosh", "Linux") if s in agent), "")
    browser = next((name for key, name in [("Edg/", "Edge"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"),
                                           ("Safari/", "Safari")] if key in agent), "")
    device = " · ".join(filter(None, (system, browser))) or "未识别设备"
    db.execute("INSERT INTO office_session_details VALUES(?,?,?,?)",
               (accounts.token_digest(token), int(time.time()), device, method))


def thumbnails(db, actor):
    return {r["account_id"]: r["thumb"] for r in db.execute("""
        SELECT p.account_id,p.thumb FROM office_portraits p JOIN office_accounts a ON a.id=p.account_id
        WHERE a.active=1 AND a.team=? AND p.thumb!=''""", (actor.team,))}


def current(db, actor, token):
    mark = accounts.token_digest(token)
    sessions = []
    verified = accounts.is_password_session(token)
    for row in db.execute("""SELECT s.digest,s.expires,d.started,d.device,d.via FROM office_sessions s
            LEFT JOIN office_session_details d ON d.digest=s.digest
            WHERE s.account_id=? AND s.expires>? AND (? OR s.digest=?)
            ORDER BY s.digest=? DESC, d.started DESC""", (actor.id, int(time.time()), verified, mark, mark)):
        sessions.append(dict(current=row["digest"] == mark, expires=row["expires"], started=row["started"],
                             device=row["device"] or "设备未记录", via=row["via"] or (
                                 "密码登录" if verified and row["digest"] == mark else "登录方式未记录")))
    photo = db.execute("SELECT * FROM office_portraits WHERE account_id=?", (actor.id,)).fetchone()
    return dict(id=actor.id, name=actor.name, number=actor.username, team=actor.team, verified=verified,
                photo=photo["full_size"] if photo else "", thumb=photo["thumb"] if photo else "",
                version=photo["version"] if photo else 0, sessions=sessions)


def serve(handler):
    actor = handler.principal
    need(actor and handler.office_origin and not actor.temporary, "请先登录。", 401)
    need(handler.headers.get("X-NODO-Request") == "account-profile", "请从个人菜单进入。", 403)
    token = accounts.read_token(handler.headers.get("Cookie"))
    changing = handler.command == "POST"
    need(changing or handler.command == "GET", "操作方式无效。", 405)
    if changing:
        need(accounts.is_password_session(token) and handler.headers.get("Origin") == handler.office_origin,
             "请使用账号密码登录后再操作。", 403)
        need(handler.headers.get_content_type() == "application/json", "请用工作台提交。", 415)
        length = int(handler.headers.get("Content-Length", 0))
        need(0 < length <= 131072, "请求过大。", 413)
        data = json.loads(handler.rfile.read(length))
        need(type(data) is dict and data.get("id") == actor.id, "登录账号已变化，请刷新。", 409)
    with closing(handler.connect_workspace()) as db, db:
        db.execute("BEGIN IMMEDIATE" if changing else "BEGIN")
        need(accounts.session_account(db, token) == actor, "登录已失效。", 401)
        if changing:
            if data.get("action") == "portrait":
                need(set(data) == {"action", "id", "version", "photo"}, "请仅提交本人头像。")
                before = db.execute("SELECT version FROM office_portraits WHERE account_id=?", (actor.id,)).fetchone()
                need(type(data["version"]) is int and data["version"] == (before[0] if before else 0),
                     "头像已在其他页面更新，请重新打开。", 409)
                photo = portraits.picture(data["photo"]) or dict(full="", thumb="")
                db.execute("INSERT OR REPLACE INTO office_portraits VALUES(?,?,?,?)",
                           (actor.id, photo["thumb"], photo["full"], data["version"] + 1))
                accounts.audit(db, actor.id, "更新个人头像", actor.id)
            else:
                need(data == {"action": "endOthers", "id": actor.id}, "不支持此操作。", 403)
                db.execute("DELETE FROM office_sessions WHERE account_id=? AND digest<>?",
                           (actor.id, accounts.token_digest(token)))
                db.execute("DELETE FROM office_preview_account_grants WHERE account_id=?", (actor.id,))
                accounts.audit(db, actor.id, "退出其他会话", actor.id)
        result = current(db, actor, token)
    handler.reply(200, encoded(result).encode(), extra={"Cross-Origin-Resource-Policy": "same-origin"})
