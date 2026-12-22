"""Disposable, loopback-only sales + engineering acceptance workspace."""
import secrets
import tempfile
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path

from quote_flow_fixture import manifest, quotation, wb
import order_work as work

PROFILES = [("001", "销售二", "sales", "office"), ("002", "工程一", "engineering", "office"),
            ("000", "管理员", "sales", "office"), ("grid-supervisor", "销售主管", "sales", "office"),
            ("grid-external", "销售协作", "sales", "external"),
            ("grid-tech-lead", "技术主管", "engineering", "office")]
NUMBER = "PO-2612-048"


def seed_accounts(db):
    password = secrets.token_urlsafe()
    for username, name, role, team in PROFILES:
        wb.accounts.create(db, username, name, role, team, False, password, "fixture")
    db.execute("UPDATE office_accounts SET temporary=0")
    admin = wb.accounts.find(db, "000")["id"]
    supervisor = wb.accounts.find(db, "grid-supervisor")["id"]
    wb.accounts.grant_administrator(db, admin, "fixture")
    db.execute("INSERT INTO office_quote_reviewers VALUES(?)", (supervisor,))
    return {p.username: p for p in work.roster(db).values()}


def seed(db):
    profiles = seed_accounts(db)
    doc = quotation(db)
    flow = wb.quote_flow
    flow.import_approved_versions(db, wb.COMPANY, wb.OWNER, manifest(doc))
    version = flow.versions(db, wb.COMPANY, wb.OWNER)[0]
    now = datetime.now(timezone.utc)
    flow.register_dispatch(db, wb.COMPANY, wb.OWNER, version["id"], {
        "occurredAt": (now - timedelta(minutes=10)).isoformat(), "channel": "email", "recipient": "客户项目联系人"})
    db.execute("UPDATE quotes SET owner=? WHERE id=?", (profiles["001"].id, doc["id"]))
    db.execute("INSERT OR REPLACE INTO office_quote_teams VALUES(?,?)", (doc["id"], "office"))
    order = {"id": NUMBER, "versionId": version["id"], "confirmedOn": now.isoformat(), "amountCents": 1090000,
             "contractNumber": "HT-2612-048", "lines": [
                 {"name": "双门控制柜", "quantity": 2, "unit": "台", "specification": "AE-202 · 1120 × 350 × 850",
                  "drawingVersion":"B1", "unitPriceCents":525000, "amountCents":1050000},
                 {"name": "安装板", "quantity": 4, "unit": "件", "specification": "SPCC · 1.5 mm",
                  "drawingVersion":"A1", "unitPriceCents":10000, "amountCents":40000}]}
    flow.import_sales_orders(db, wb.COMPANY, {"schemaVersion": 1, "orders": [order]})
    return profiles, order


def prepare_production(db, people):
    """Exercise the approval and handover prerequisites on the disposable order."""
    import uuid
    def send(user, action, **fields):
        actor = people[user]
        case = work.load(db, wb.COMPANY, actor, NUMBER)
        work.act(db, wb.COMPANY, actor, dict(id=NUMBER, action=action, nonce=str(uuid.uuid4()),
                 actor=actor.id, version=case.version, **fields))
    due = (datetime.now(timezone(timedelta(hours=8))).date() + timedelta(days=3)).isoformat()
    send("001", "edit", fields=dict(batchesAllowed="是", address="西区一号库", contact="收货组", due=due))
    send("001", "submit")
    send("grid-supervisor", "approve")
    task = work.load(db, wb.COMPANY, people["001"], NUMBER).data["tasks"][0]["id"]
    db.preview_fulfillment = {"technicalDispatcher": {"grid-tech-lead"}, "technicalReviewer": {"grid-tech-lead"}}
    send("grid-tech-lead", "acceptTechnical", ref=task)
    send("grid-tech-lead", "assignTechnical", ref=task, person=people["002"].id)
    send("002", "take", ref=task)
    send("002", "finish", ref=task, note="资料核对完成")
    send("grid-tech-lead", "approveDrawings")


def run(fulfillment=False):
    with tempfile.TemporaryDirectory(prefix="nodo-order-flow-") as directory:
        path = Path(directory) / "orders.sqlite3"
        wb.init(path)
        db = wb.connect(path)
        with db:
            people, _ = seed(db)
            if fulfillment:
                prepare_production(db, people)
        db.close()

        class Fixture(wb.Handler):
            def serve_office(self, route):
                if route == "/order-fixture":
                    self.reply(200, b'{"fixture":"order-work"}')
                    return True
                if route == "/start":
                    conn = wb.connect(path)
                    with conn:
                        session = wb.accounts.new_session(conn, people["grid-supervisor" if fulfillment else "001"])
                    conn.close()
                    self.redirect("/?view=dashboard", wb.accounts.cookie_header(session))
                    return True
                return super().serve_office(route)

        server = wb.ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        server.office_origin = f"http://127.0.0.1:{server.server_port}"
        server.origins = {server.office_origin}
        server.db_path = path
        server.role = "sales"
        server.auth_slots = threading.BoundedSemaphore(1)
        server.login_attempts = wb.accounts.LoginAttempts()
        server.preview_account_switch = True
        server.preview_direct_accounts = set(people)
        print(server.office_origin + "/start", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()


if __name__ == "__main__":
    import sys
    run("--fulfillment" in sys.argv)
