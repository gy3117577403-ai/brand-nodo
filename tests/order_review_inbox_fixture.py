"""Run the order inbox browser checks against an ephemeral sales workspace."""
import os
import secrets
import subprocess
import tempfile
import threading
import uuid
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

from order_work_fixture import NUMBER, seed, wb, work


def run():
    with tempfile.TemporaryDirectory(prefix="nodo-inbox-") as tmp:
        path = Path(tmp) / "workspace.sqlite3"
        wb.init(path)
        password = secrets.token_urlsafe(24)
        with closing(wb.connect(path)) as db, db:
            people, _ = seed(db)
            for handle in ("001", "grid-supervisor"):
                db.execute("UPDATE office_accounts SET salt=?,password_hash=? WHERE username=?",
                           (*wb.accounts.password_fields(password), handle))
            actor = people["001"]
            for action, fields in (("edit", dict(fields=dict(due=(date.today() + timedelta(days=3)).isoformat(),
                                                         address="西区一号库", contact="收货组"))), ("submit", {})):
                case = work.load(db, wb.COMPANY, actor, NUMBER)
                work.act(db, wb.COMPANY, actor, dict(id=NUMBER, action=action, nonce=str(uuid.uuid4()),
                                                    actor=actor.id, version=case.version, **fields))
            before = work.load(db, wb.COMPANY, actor, NUMBER).version
        with wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler) as service:
            origin = f"http://127.0.0.1:{service.server_port}"
            service.db_path, service.role = path, "sales"
            service.office_origin, service.origins = origin, {origin}
            service.login_attempts = wb.accounts.LoginAttempts()
            service.auth_slots = wb.BoundedSemaphore(4)
            service.price_assets = service.price_viewer = service.price_covers = None
            service.cad_exchange = service.cad_drawing_root = None
            thread = threading.Thread(target=service.serve_forever, daemon=True)
            thread.start()
            try:
                script = Path(__file__).with_name("order-review-inbox.browser.cjs")
                subprocess.run(["node", str(script)], check=True, timeout=90, env=dict(
                    os.environ, NODO_FIXTURE_PASSWORD=password, NODO_FIXTURE_URL=origin, NODO_TEST_ORDER=NUMBER))
            finally:
                service.shutdown()
                thread.join()
        with closing(wb.connect(path)) as db:
            assert work.load(db, wb.COMPANY, actor, NUMBER).version == before
            print("PASS original pending application untouched")


if __name__ == "__main__":
    run()
