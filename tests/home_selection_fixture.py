"""Exercise the real sales dashboard and quote ledger with disposable data only."""
import os
import secrets
import subprocess
import tempfile
import threading
import uuid
from contextlib import closing
from pathlib import Path

from customer_stage2_fixture import seed
from selection_fixture import drawing, wb


def populate(db, password):
    _, actors = seed(db, password)
    ids = {}
    for n in range(1, 6):
        user = actors["crm-other" if n == 5 else "crm-admin"]
        db.principal, db.owner, db.team_read = user, user.id, user.role == "admin"
        rows = [{
            "number": i, "key": str(uuid.uuid4()), "name": f"控制柜 {i}",
            "unit": "台", "quantity": "1", "files": [{"part": str(i), "name": f"控制柜-{i}.pdf"}]
        } for i in range(1, 4 if n == 1 else 2)]
        doc = wb.register(db, {
            "id": str(uuid.uuid4()), "kind": "quote", "companyId": wb.COMPANY, "code": f"S9010{n}",
            "ownerId": user.id, "owner": user.name, "customer": f"北山设备试样 {n}",
            "createdAt": wb.now(), "subject": "控制柜", "lines": rows,
        }, {str(r["number"]): drawing() for r in rows}, importing=True)
        ids[doc["code"]] = doc["id"]
        if n == 4:
            # Include one pending approval owned by the same person who owns the editable drafts.
            qid = doc["id"]
            db.execute("""UPDATE lines SET status='confirmed',
                          fields=json_set(fields,'$.reviewUnitPriceCents',25800) WHERE quote_id=?""", (qid,))
            db.execute("UPDATE quotes SET header=json_set(header,'$.salesApprovalFlow',json('true')) WHERE id=?",
                       (qid,))
            snapshot = wb.encoded(wb.review_snapshot(wb.documents(db, qid)))
            stamp = wb.now()
            db.execute("""INSERT INTO quote_review_rounds(quote_id,round,version,reason,reviewer,returned_at,
                          previous_snapshot,submitted_at,submitted_snapshot) VALUES(?,1,'V1','','',?,?,?,?)""",
                       (qid, stamp, snapshot, stamp, snapshot))
    return ids


def original_data(db):
    return [db.execute(f"SELECT * FROM {table} ORDER BY rowid").fetchall()
            for table in ("quotes", "lines", "files", "quote_review_rounds")]


def run():
    with tempfile.TemporaryDirectory(prefix="nodo-home-selection-") as temp:
        path = Path(temp) / "workspace.sqlite3"
        wb.init(path)
        password = secrets.token_urlsafe(24)
        with closing(wb.connect(path)) as db, db:
            ids = populate(db, password)
            before = original_data(db)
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
                script = Path(__file__).with_name("home-selection.browser.cjs")
                subprocess.run(["node", str(script)], check=True, timeout=150, env=dict(
                    os.environ, NODO_FIXTURE_PASSWORD=password, NODO_FIXTURE_URL=origin,
                    NODO_HOME_QUOTES=wb.encoded(ids)))
            finally:
                service.shutdown()
                thread.join()

        with closing(wb.connect(path)) as db:
            assert original_data(db) == before, "Quote, product, drawing or pending review changed"
            assert not db.execute("SELECT 1 FROM deleted_quote_drafts").fetchone()
            assert not db.execute("SELECT 1 FROM quote_ledger_states WHERE state <> 'active'").fetchone()
            print("Original quotes, products, PDFs and submitted review preserved.")


if __name__ == "__main__":
    run()
