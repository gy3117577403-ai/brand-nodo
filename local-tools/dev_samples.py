"""Fictional data for a newly created NODO developer workspace only."""

from contextlib import closing
from datetime import datetime, timedelta, timezone
import secrets
import uuid

import import_staff_directory as staff
import messages_fixture
import order_work as work
import order_work_fixture
import published_preview
import quote_flow_fixture
import selection_fixture
import staff_directory_fixture
import workbench as wb


USERS = {
    "000": ("dev-admin", "管理员"),
    "grid-supervisor": ("dev-lead", "销售主管"),
    "001": ("dev-sales", "销售"),
    "002": ("dev-tech", "技术"),
    "grid-external": ("dev-other", "另一组销售"),
    "cost": ("dev-cost", "核算"),
}
DIRECT = frozenset(number for number, role in USERS.values())
CUSTOMERS = ("岫汀装配", "北岫装配一组", "云砚成套协作组", "松涧机柜工坊", "云栖技术协作站", "杉屿钣金工坊",
             "巡屿设备协作组", "长棠电控技术组", "辰岚装配组", "澄湾工装组", "青峦配电组", "砚湾节能设备协作组")


def ident():
    return str(uuid.uuid4())


def create_people(db, *, published=False):
    if published:
        order_work_fixture.seed_accounts(db)
        messages_fixture.name_people(db)
    else:
        messages_fixture.prepare(db)
    wb.accounts.create(db, "cost", "顾清漪", "costing", "office", False, secrets.token_urlsafe(24), "dev")
    passwords = {}
    for old, (number, role) in USERS.items():
        person = wb.accounts.account(wb.accounts.find(db, old))
        password = secrets.token_urlsafe(18)
        wb.accounts.change_password(db, person, password, temporary=False, actor="dev")
        db.execute("UPDATE office_accounts SET username=? WHERE id=?", (number, person.id))
        passwords[number] = password
    return passwords


def directory(db, people):
    admin = people["dev-admin"]
    desk = wb.customer_desk.Desk(db, wb.COMPANY, admin, admin.id, admin.role)
    result = []
    for i, name in enumerate(CUSTOMERS):
        owner = people["dev-sales" if i == 1 or i % 2 == 0 else "dev-lead"]
        contact = {"id": ident(), "name": ("乔墨", "陆晓棠", "陈宛", "夏晴")[i % 4],
                   "department": "项目部", "role": "采购", "isDefault": True}
        payload = {"id": ident(), "sourceCode": f"DC-{i+1:04}", "name": name,
                   "region": ("云岭", "月河", "岚港")[i % 3], "priority": i < 2,
                   "category": ("设备集成", "钣金加工", "电气成套")[i % 3],
                   "status": "合作中" if i < 4 else "跟进中", "contacts": [contact] if i != 7 else []}
        record = wb.customers.save(db, wb.COMPANY, owner.id, payload)
        result.append((owner, record["id"]))
        if i in (9, 10):
            desk.change(record["id"], {"action": "release", "team": owner.team, "revision": 1})
            if i == 9:
                agent = people["dev-sales"]
                wb.customer_desk.Desk(db, wb.COMPANY, agent, agent.id, agent.role).change(
                    record["id"], {"action": "request", "revision": 2})
        if i == 11:
            desk.change(record["id"], {"action": "pause", "revision": 1})
    return result


def add_project(database, i, subject, customer, people):
    owner, client_id = customer
    now = datetime.now(timezone.utc)
    due = (now.astimezone(timezone(timedelta(hours=8))).date() + timedelta(days=i+2)).isoformat()
    header, parts = selection_fixture.fixture()
    header.update(id=ident(), code=f"S{48+i:05}", customer=CUSTOMERS[i], customerId=client_id,
                  subject=subject, owner=owner.name, ownerId=owner.id, due=due,
                  createdAt=(now - timedelta(days=5)).isoformat())
    for row in header["lines"]:
        row["key"] = ident()
    with closing(wb.connect(database, principal=owner)) as db, db:
        if i > 3:
            wb.register(db, header, parts)
            return
        doc = quote_flow_fixture.submit_cabinet(db, header, parts)
        manifest = quote_flow_fixture.manifest(doc)
        for item in manifest["versions"]:
            item["approval"].update(reference=f"SP-{i:04}-{item['number']}", by=people["dev-lead"].name)
        flow = wb.quote_flow
        flow.import_approved_versions(db, wb.COMPANY, owner.id, manifest)
        version = db.execute("SELECT id FROM quote_versions WHERE quote_id=? AND number=2", (doc["id"],)).fetchone()[0]
        flow.register_dispatch(db, wb.COMPANY, owner.id, version, {
            "occurredAt": (now - timedelta(minutes=10)).isoformat(), "channel": "email", "recipient": "项目部"})
        number = f"PO-D-{i:03}"
        order = dict(id=number, versionId=version, confirmedOn=now.isoformat(), amountCents=1090000,
                     contractNumber=f"HT-D-{i:03}", due=due, type="钣金", lines=[
                         dict(name="双门控制柜", quantity=2, unit="台", specification="AE-202 · 1120 × 350 × 850",
                              drawingVersion="B1", unitPriceCents=525000, amountCents=1050000),
                         dict(name="安装板", quantity=4, unit="件", specification="SPCC · 1.5 mm",
                              drawingVersion="A1", unitPriceCents=10000, amountCents=40000)])
        flow.import_sales_orders(db, wb.COMPANY, {"schemaVersion": 1, "orders": [order]})

        def act(actor, action, **fields):
            case = work.load(db, wb.COMPANY, actor, number)
            work.act(db, wb.COMPANY, actor, dict(id=number, action=action, nonce=ident(),
                     actor=actor.id, version=case.version, **fields))

        act(owner, "edit", fields=dict(batchesAllowed="是", address="东区收货点", contact="装配组", due=due))
        if i in (1, 2):
            act(owner, "submit")
        if i == 2:
            act(people["dev-lead"], "approve")
            act(owner, "handoff", deadline=due, lines=["0", "1"], note="核对柜体图纸及安装板尺寸")


def seed(database, key):
    if database.exists():
        raise FileExistsError("只可在新建的开发库中初始化。")
    wb.init(database)
    published = published_preview.SNAPSHOT.is_file()
    with closing(wb.connect(database)) as db, db:
        passwords = create_people(db, published=published)
        db.execute("CREATE TABLE nodo_dev_workspace (workspace_key TEXT PRIMARY KEY)")
        db.execute("INSERT INTO nodo_dev_workspace VALUES (?)", (key,))
        if published:
            published_preview.restore(db)
            return passwords
        people = {p.username: p for p in work.roster(db).values()}
        customers = directory(db, people)
    projects = ("装配线电控柜扩建", "配电室改造", "泵站控制箱配套", "仓储照明控制系统", "光伏并网柜改造", "变频柜扩容")
    for i, subject in enumerate(projects, 1):
        add_project(database, i, subject, customers[i], people)
    return passwords


def seed_staff(database):
    data = staff.prepare(*staff_directory_fixture.inputs())
    staff.run(database, data, staff.directory.digest(data))
