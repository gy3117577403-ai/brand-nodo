"""Run an isolated, authenticated copy of the NODO office UI on loopback."""

import argparse
from contextlib import closing
import hashlib
import os
from pathlib import Path
import socket
import sqlite3
import sys
import tempfile
import threading
import webbrowser


ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / name) for name in ("server", "local-tools", "tests")]

import dev_samples
import workbench as wb


def state_dir():
    home = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local" / "share"))
    key = hashlib.sha256(os.path.normcase(str(ROOT)).encode("utf-8")).hexdigest()[:16]
    return home.resolve() / "NODO-Dev" / key


def initialize(folder):
    database = folder / "workspace.sqlite3"
    note = folder / "accounts.txt"
    os.environ["NODO_PERSONNEL_DIR"] = str(folder / "personnel")
    fresh = not folder.exists()
    if fresh:
        folder.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        # A cancelled first run must never leave a partially populated workspace.
        with tempfile.TemporaryDirectory(dir=folder.parent, prefix="seed-") as tmp:
            pending = Path(tmp) / "ready"
            pending.mkdir(mode=0o700)
            passwords = dev_samples.seed(pending / database.name, folder.name)
            rows = ["NODO  ·  本机开发账号", "", "岗位\t工号\t密码"]
            rows.extend(f"{role}\t{login}\t{passwords[login]}" for login, role in dev_samples.USERS.values())
            rows.extend(["", "仅供本机虚构资料使用。请勿转发、提交或用于正式系统。",
                         "首次登录可选 dev-admin。登录后在左下角点击头像，选择「切换账号」。",
                         "进入核算页后，请点「退出登录」返回登录页。"])
            private = pending / note.name
            private.write_text("\n".join(rows) + "\n", encoding="utf-8-sig")
            private.chmod(0o600)
            pending.rename(folder)
    else:
        # Never initialize an unrecognized DB, replace its data or grant accounts on subsequent runs.
        with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
            if db.execute("SELECT workspace_key FROM nodo_dev_workspace").fetchall() != [(folder.name,)]:
                raise ValueError("开发库与当前目录不匹配，已停止启动。")
        # A preview restart upgrades the schema, never reassigns existing orders.
        wb.init(database, route_orders=False)
    if not wb.staff_directory.store_path(database).exists():
        dev_samples.seed_staff(database)
    return database, note, fresh


class LocalOffice(wb.ThreadingHTTPServer):
    # Concurrent workbench loads can open more than the default five pending connections.
    request_queue_size = 64
    allow_reuse_address = os.name != "nt"

    def handle_error(self, request, client_address):
        # Rapid navigation can cancel in-flight downloads on Windows.
        if not isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            super().handle_error(request, client_address)

    def server_bind(self):
        if os.name == "nt":
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def serve(port, browser):
    folder = state_dir()
    try:
        server = LocalOffice(("127.0.0.1", port), wb.Handler)
    except OSError as error:
        raise SystemExit(f"无法使用本机端口 {port}。如已启动请回到原窗口，或运行 Start-NODO.cmd --port 61201。\n{error}") from None
    with server:
        server.db_path, note, fresh = initialize(folder)
        origin = f"http://127.0.0.1:{server.server_port}"
        # Cookies are shared across ports on 127.0.0.1. Leave other local NODO sessions intact.
        wb.accounts.ACCESS_COOKIE = "nodo_dev_" + folder.name
        server.office_origin = origin
        server.origins = {origin}
        server.office_network = None
        server.role = "sales"
        server.engineering_user = "zhou"
        server.preview_account_switch = True
        server.preview_direct_accounts = dev_samples.DIRECT
        server.login_attempts = wb.accounts.LoginAttempts()
        server.auth_slots = threading.BoundedSemaphore(4)
        server.price_assets = server.price_viewer = server.price_covers = None
        # Optional local material preview. Keep the production CAD job queue disconnected.
        server.cad_exchange = None
        cad = folder / "cad"
        server.cad_drawing_root = cad if (cad / ".nodo-draw/engineering/ae-cabinet/src/flats.py").is_file() else None
        if server.cad_drawing_root and (cad / "python/python.exe").is_file():
            os.environ.setdefault("NODO_CAD_PYTHON", str((cad / "python/python.exe").resolve()))
        print(f"\nNODO  ·  本机开发环境\n{origin}/login\n账号文件  {note}")
        print("仅使用本机虚构数据。请保留本窗口，按 Ctrl+C 停止。", flush=True)
        if browser:
            try:
                webbrowser.open(origin + "/login")
                if fresh and os.name == "nt":
                    os.startfile(note)
            except OSError:
                print("请手动打开上方登录地址和账号文件。")
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=61200)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--accounts", action="store_true", help="打开本机开发账号文件")
    args = parser.parse_args()
    if args.accounts:
        note = state_dir() / "accounts.txt"
        if not note.is_file():
            parser.error("本机未找到开发账号文件。请先运行 Start-NODO.cmd 初始化。")
        print(note)
        if os.name == "nt" and not args.no_browser:
            os.startfile(note)
        return
    if not (0 <= args.port <= 65535):
        parser.error("请输入有效的本机端口。")
    serve(args.port, not args.no_browser)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nNODO 本机服务已停止。")
    except (sqlite3.Error, OSError, ValueError, wb.Problem) as exc:
        raise SystemExit(f"开发环境启动失败，请核对 {state_dir()}。\n{exc}") from None
