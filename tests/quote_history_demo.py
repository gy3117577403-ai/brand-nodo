"""Local handoff demo. Uses the existing quote fixtures, no JDY session or external services."""
from contextlib import closing
import os
from pathlib import Path
import sys
import tempfile
import threading
from types import SimpleNamespace
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / name) for name in ("server", "local-tools", "tests")]

import dev_server
from dev_server import wb
import test_quote_history_sync as samples


def sample_reader(items, folder):
    yield dict(kind="scanning")
    new = samples.discovery_item(1)
    found = [] if any(r["source"] == new["source"] for r in items) else [new]
    yield dict(kind="discovered", items=found)
    if found:
        yield samples.first_read(len(items), new, folder)
    for i, item in enumerate(items):
        yield dict(kind="reading", index=i, code=item["code"])
        yield samples.outcome(i, item, folder)


def main():
    with tempfile.TemporaryDirectory(prefix="nodo-quote-demo-") as tmp:
        os.environ["LOCALAPPDATA"] = tmp
        os.environ.pop("NODO_PERSONNEL_DIR", None)
        key = uuid4().hex
        with dev_server.LocalOffice(("127.0.0.1", 0), wb.Handler) as server:
            server.db_path, accounts, _ = dev_server.initialize(Path(tmp) / key)
            origin = server.office_origin = "http://127.0.0.1:" + str(server.server_port)
            wb.accounts.ACCESS_COOKIE = "nodo_quote_demo_" + key
            server.origins = {origin}
            server.role = "sales"
            server.office_network = None
            server.engineering_user = "zhou"
            server.login_attempts = wb.accounts.LoginAttempts()
            server.auth_slots = threading.BoundedSemaphore(4)
            server.price_assets = server.price_viewer = server.price_covers = None
            server.cad_exchange = server.cad_drawing_root = None
            with closing(wb.connect(server.db_path)) as db:
                samples.seed(SimpleNamespace(db=db, database=server.db_path, server=server), sample_reader)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                print("销售报价交接样例，仅使用虚构数据。先用 dev-admin 登录，再打开历史报价。")
                print("账号文件", accounts)
                print(origin + "/login")
                print(origin + "/project-workbench.html?view=staff&tab=business&panel=data&source=history", flush=True)
                input("请保留窗口。完成同步后按回车退出并清理本次样例。\n")
            except (KeyboardInterrupt, EOFError):
                pass
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    main()
