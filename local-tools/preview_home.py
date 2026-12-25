"""Opt-in identity picker for the dedicated loopback developer workspace."""

from contextlib import closing
from html import escape
from pathlib import Path
from secrets import token_urlsafe
from string import Template

import dev_samples
import preview_drafts
import workbench as wb


ADDRESS = ("127.0.0.1", 61200)
PICK = "/login/identity"
PAGE = Template(Path(__file__).with_suffix(".html").read_text(encoding="utf-8"))

# The browser only selects a tile. Resolve the actual account, permissions and
# team from the workspace on every submission, including after a stale page.
ROLES = {
    "sales": ("001", "sales", "客户与报价"),
    "admin": ("000", "admin", "销售与技术工作台"),
    "engineering": ("002", "engineering", "3D 模型与工程"),
    "lead": ("grid-supervisor", "sales", "团队订单与评审"),
    "costing": ("cost", "costing", "核算收件"),
    "other": ("grid-external", "sales", "另一组客户与订单"),
}


def identities(db, allowed):
    choices = {}
    for key, (sample, role, _) in ROLES.items():
        username, _ = dev_samples.USERS[sample]
        if username not in allowed:
            continue
        row = wb.accounts.find(db, username)
        if not row or not row["active"] or row["temporary"]:
            continue
        account = wb.accounts.account(row)
        if account.role != role or (role == "sales" and account.can_review_quotes != (key == "lead")):
            continue
        if db.execute("SELECT 1 FROM office_staff_bindings WHERE account_id=?", (account.id,)).fetchone():
            continue
        choices[key] = account
    return choices


def render(choices, message=""):
    buttons = []
    for key in choices:
        sample, _, hint = ROLES[key]
        _, label = dev_samples.USERS[sample]
        buttons.append(f"""<button type="submit" name="identity" value="{key}" aria-label="{escape(label)}">
          <svg aria-hidden="true"><use href="#{key}"/></svg>
          <strong>{escape(label)}</strong><span>{escape(hint)}</span>
          <svg class="arrow" aria-hidden="true"><use href="#arrow"/></svg>
        </button>""")
    if not buttons:
        message = "暂无可用的本机预览身份。"
    feedback = f'<p role="alert">{escape(message)}</p>' if message else ""
    return PAGE.substitute(action=PICK, feedback=feedback, buttons="\n".join(buttons)).encode("utf-8")


class PreviewHomeHandler(wb.Handler):
    """Selected explicitly by a local launcher. The ordinary server never imports this module."""

    def local_preview(self):
        return (self.server.server_address == ADDRESS and self.client_address[0] == ADDRESS[0]
                and self.office_origin == f"http://{ADDRESS[0]}:{ADDRESS[1]}"
                and getattr(self.server, "office_network", None) is None
                and getattr(self.server, "preview_account_switch", False)
                and bool(getattr(self.server, "preview_direct_accounts", None))
                and wb.accounts.ACCESS_COOKIE == "nodo_dev_" + self.server.db_path.parent.name)

    def choices(self, db):
        # A regular office database cannot be used, even on the same port.
        marker = db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='nodo_dev_workspace'").fetchone()
        if not marker or [r[0] for r in db.execute("SELECT workspace_key FROM nodo_dev_workspace")] != [
                self.server.db_path.parent.name]:
            return {}
        return identities(db, self.server.preview_direct_accounts)

    def show_picker(self, message="", status=200):
        with closing(self.connect_workspace()) as db:
            body = render(self.choices(db), message)
        self.reply(status, body, mime=wb.MIMES[".html"], extra={
            "Content-Security-Policy": "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; "
                                       "form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        })

    def sign_in_page(self, page, message="", status=200):
        # Keep the ordinary password check accessible for protected personnel operations.
        if (page == "login" and self.command in {"GET", "HEAD"}
                and self.path != "/login?verify=1" and self.local_preview()):
            return self.show_picker(message, status)
        return super().sign_in_page(page, message, status)

    def show_ae_trial(self, kind):
        # Local evidence is separate from the office server, business files and public assets.
        wb.need(self.local_preview(), "页面不存在。", 404)
        wb.need(self.command in {"GET", "HEAD"}, "请只读查看报告。", 405)
        token = wb.accounts.read_token(self.headers.get("Cookie"))
        with closing(self.connect_workspace()) as db:
            account = wb.accounts.session_account(db, token)
            if not account:
                self.redirect("/login")
                return True
            admin = self.choices(db).get("admin")
            wb.need(admin and admin.id == account.id, "请使用本机预览管理员查看。", 403)
        from ae_trial.report import render
        suffix = "-ae-" + kind + ".json.gz"
        data = self.server.db_path.parent.parent / (self.server.db_path.parent.name + suffix)
        wb.need(data.is_file() and not data.is_symlink(), "尚未生成本机 AE 试装报告。", 404)
        # A blob download needs the local origin. Trust only the two scripts in the
        # checked-in template. Private trial bytes are base64, never executable markup.
        nonce = token_urlsafe(24)
        flags = {} if kind == "trial" else {kind: True}
        page = render(data.read_bytes(), **flags).replace(b"<script>", f'<script nonce="{nonce}">'.encode())
        self.reply(200, page, mime=wb.MIMES[".html"], extra={
            "Content-Security-Policy": "sandbox allow-scripts allow-downloads allow-same-origin; default-src 'none'; "
                                       f"script-src 'nonce-{nonce}'; img-src data: blob:; "
                                       "style-src 'unsafe-inline'; frame-ancestors 'none'; "
                                       "form-action 'none'; base-uri 'none'",
        })
        return True

    def serve_office(self, path):
        if path in ("/ae-trial.html", "/ae-combo.html", "/ae-doors.html", "/ae-fit.html", "/ae-matrix.html", "/ae-layout.html", "/ae-delivery.html", "/ae-speed.html"):
            return self.show_ae_trial(path[4:-5])
        if path != PICK:
            if super().serve_office(path):
                return True
            if path == preview_drafts.PATH or self.headers.get("X-NODO-Draft-Actor") is not None:
                wb.need(self.local_preview() and self.preview_account_switch, "页面不存在。", 404)
                wb.need(self.headers.get("X-NODO-Draft-Actor") == str(self.owner),
                        "登录身份已变化，已保留本机草稿。", 403)
                if path == preview_drafts.PATH:
                    return preview_drafts.serve(self, wb)
            return False
        # Handler.run has already checked the request Host and exact same-origin POST.
        wb.need(self.local_preview(), "页面不存在。", 404)
        wb.need(self.command == "POST", "请选择本机预览身份。", 405)
        form = self.form_data()
        wb.need(set(form) == {"identity"}, "请选择一个预览身份。", 400)
        token = wb.accounts.read_token(self.headers.get("Cookie"))
        with closing(self.connect_workspace()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if wb.accounts.session_account(db, token):
                # A different tab has already signed in. Never switch it behind its back.
                self.redirect("/")
                return True
            account = self.choices(db).get(form["identity"])
            if account:
                wb.accounts.end_session(db, token)
                session = wb.accounts.new_session(db, account)
                wb.account_profile.remember(db, session, self.headers, "本机身份登录")
        if account:
            self.redirect("/", wb.accounts.cookie_header(session))
        else:
            self.show_picker("该身份已不可用，请重新选择。", 403)
        return True
