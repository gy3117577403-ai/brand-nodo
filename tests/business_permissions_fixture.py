"""Run local browser checks against temporary people, accounts, prices and quotes."""
from contextlib import closing
import os
from pathlib import Path
import subprocess
import sys
import uuid

from test_business_permissions import BusinessGroups, wb


def admin_quote(case):
    admin = wb.accounts.account(wb.accounts.find(case.db, "000"))
    with closing(wb.connect(case.database, principal=admin)) as db, db:
        qid, customer = str(uuid.uuid4()), str(uuid.uuid4())
        wb.customers.save(db, wb.COMPANY, admin.id,
                          dict(id=customer, name="翠松设备工坊", alias="翠松", status="合作中"), private=True)
        wb.register(db, dict(id=qid, code="S00002", companyId=wb.COMPANY, ownerId=admin.id, kind="quote",
                             customerId=customer, customer="翠松设备工坊", createdAt=wb.now(), subject="高层配电报价",
                             lines=[dict(number=1, key=str(uuid.uuid4()), name="配电柜", quantity="2", unit="台")]), {})
        return qid


def run():
    options = ["entry", "admin", "edge", "member"]
    modes = sys.argv[1:] or options
    if not set(modes) <= set(options):
        raise SystemExit("Expected entry, admin, edge or member.")
    case = BusinessGroups()
    try:
        case.setUp()
        case.setup_groups()
        record = case.call(3, "/create", case.payload)["id"]
        qid = admin_quote(case) if "entry" in modes else ""
        # Screenshots are temporary unless the caller supplies an existing local directory.
        env = dict(os.environ, FIXTURE=case.origin, NODO_FIXTURE="synthetic-business-permissions",
                   SHOTS=os.environ.get("NODO_SHOTS") or case.folder.name, RECORD=record, QID=qid)
        runner = Path(__file__).with_name("business_permissions.browser.cjs")
        return subprocess.call(["node", str(runner), *modes], env=env)
    finally:
        case.doCleanups()


if __name__ == "__main__":
    sys.exit(run())
