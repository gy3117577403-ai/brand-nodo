"""Ephemeral office workspace for the customer directory browser checks."""
import os
import secrets
import subprocess
import sys
import tempfile
import threading
import uuid
from contextlib import closing
from pathlib import Path

from selection_fixture import wb


def seed(db, password):
    def ident():
        return str(uuid.uuid4())

    actors = {}
    for handle, name, team in (("crm-admin", "管理岗", "north"), ("crm-lead", "许澄", "north"),
                               ("crm-agent", "林知遥", "north"), ("crm-other", "舒屿", "south")):
        db.execute("""INSERT INTO office_accounts(id,username,name,role,team,temporary,salt,password_hash)
                      VALUES(?,?,?,'sales',?,0,?,?)""", (ident(), handle, name, team, *wb.accounts.password_fields(password)))
        who = wb.accounts.find(db, handle)["id"]
        if handle == "crm-admin":
            wb.accounts.grant_administrator(db, who, "fixture")
        if handle == "crm-lead":
            db.execute("INSERT INTO office_quote_reviewers VALUES(?)", (who,))
        actors[handle] = wb.accounts.account(wb.accounts.find(db, handle))
    desk = wb.customer_desk.Desk(db, wb.COMPANY, actors["crm-admin"], actors["crm-admin"].id, "admin")
    names = ["云砚成套协作组", "北岫装配一组", "松涧机柜工坊", "云栖技术协作站",
             "卓禾储能工装组", "巡屿设备协作组", "杉屿钣金工坊", "长棠电控技术组",
             "青峦光伏配电协作组", "辰岚装配组", "砚湾节能设备协作组",
             "云砚多项目联合钣金箱体与光伏高低压成套配电设备制造协作长名称组"]
    first = None
    for i, name in enumerate(names):
        contact = ident()
        owner = actors[("crm-agent", "crm-lead")[i % 2]].id
        rec = wb.customers.save(db, wb.COMPANY, owner, {
            "id": ident(), "name": name, "region": ("云岭", "月河", "岚港")[i % 3],
            "alias": "北岫" if i == 1 else "", "priority": i in (0, 1), "sourceCode": "C-"+str(i+1).zfill(5),
            "status": "合作中" if i % 3 else "跟进中", "category": ("设备集成", "钣金加工", "电气成套")[i % 3],
            "contacts": [{"id": contact, "name": ("乔墨", "陆晓棠", "陈宛", "夏晴")[i % 4],
                          "department": "项目部", "role": "采购", "mobile": "10000000"+str(i).zfill(3),
                          "phone": "000-6880-"+str(i).zfill(3), "isDefault": True}] if i != 6 else [],
            "addresses": [{"id":ident(),"kind":"delivery","address":"云岭园区东侧收货点","isDefault":True,
                           "contactIds":[contact]}] if i == 1 else [],
            "business": {"taxRate":"13","paymentMethod":"按合同约定","bankAccount":"000000001123"},
        })
        if i == 1:
            first = rec
        if i in (3, 5):
            desk.change(rec["id"], {"action":"release","team":"north","revision":1})
            if i == 3:
                person = actors["crm-agent"]
                wb.customer_desk.Desk(db, wb.COMPANY, person, person.id, person.role).change(
                    rec["id"], {"action":"request","revision":2})
        if i == 7:
            desk.change(rec["id"], {"action":"pause","revision":1})
    return first, actors


def seed_batch(db, *, link=False):
    # This independent workspace also has the twelve role-specific records from seed().
    import hashlib
    from unittest.mock import patch
    import customer_import
    clients = [(i+2, dict(编码=f"00-X-{i:04}", 名称=f"云岫资料组{i:04}", 暂停使用="0",
                          业务员="原经办", 主联系人="雨澄", 地址="云岫收发点")) for i in range(801)]
    if link:
        for i in range(8):
            clients[i][1]["名称"]=f"上海云岫工装组{i:02}"
    people = [(i+2, dict(ID=f"C{i}", CSID=f"S{i}", 姓名="雨澄", 客户=r["名称"], 手机="00000011"))
              for i, (_, r) in enumerate(clients)]
    sample = b"isolated-customer-library"
    with patch.object(wb.customer_preflight, "read", return_value=((clients, people), False)):
        customer_import.write(db, wb.COMPANY, sample, hashlib.sha256(sample).hexdigest(),
                              dict(customers=len(clients), contacts=len(people), addresses=len(clients), paused=0))


def seed_customer_order(db, actor):
    from datetime import datetime, timedelta, timezone
    from quote_flow_fixture import submit_cabinet, manifest
    from selection_fixture import fixture
    customer = next(c for c in wb.customers.directory(db,wb.COMPANY) if c["name"]=="云砚成套协作组")
    data, parts = fixture()
    db.owner = actor.id
    data.update(id=str(uuid.uuid4()), code="S00092", customerId=customer["id"], ownerId=actor.id, owner=actor.name)
    for line in data["lines"]:
        line["key"]=str(uuid.uuid4())
    doc=submit_cabinet(db,data,parts)
    db.execute("INSERT INTO office_quote_teams VALUES(?,?)",(doc["id"],actor.team))
    flow=wb.quote_flow
    flow.import_approved_versions(db,wb.COMPANY,actor.id,manifest(doc))
    version=flow.versions(db,wb.COMPANY,actor.id)[0]
    flow.register_dispatch(db,wb.COMPANY,actor.id,version["id"],dict(
        occurredAt=(datetime.now(timezone.utc)-timedelta(minutes=10)).isoformat(),
        channel="email",recipient="云砚收件人"))
    flow.import_sales_orders(db,wb.COMPANY,dict(schemaVersion=1,orders=[
        dict(id="SO-C092",versionId=version["id"],confirmedOn=flow.current_time(),amountCents=328500)]))
    assert version["customerId"] == flow.sales_orders(db,wb.COMPANY,actor.id)[0]["customerId"] == customer["id"]


def folder_fixture(db, temp):
    from selection_fixture import drawing

    wb.price_library.create_price(db, wb.COMPANY, dict(
        kind="sheet", price="5", basis="参考价", note="合成选型目录", details=dict(category="冷轧板", code="SPCC")))
    wb.price_library.create_price(db, wb.COMPANY, dict(
        kind="coating", price="5", details=dict(specification="平光")))
    extras = Path(temp) / "extras"
    extras.mkdir()
    for i, name in enumerate(("补充.pdf", "改版.pdf")):
        (extras / name).write_bytes(drawing(f"R{i}"))
    supplied = os.getenv("NODO_DRAWING_FOLDER")
    folder = Path(supplied) if supplied else Path(temp) / "drawings"
    if not supplied:
        folder.mkdir()
        for i in range(1, 11):
            suffix = " .PDF" if i == 2 else ".pdf"
            (folder / f"云砚 . 试件-{i:02d}{suffix}").write_bytes(drawing(f"D{i}"))
    return dict(NODO_DRAWING_FOLDER=str(folder.resolve(strict=True)), NODO_DRAWING_EXTRAS=str(extras),
                NODO_SYNTHETIC_DRAWINGS="0" if supplied else "1")


def seed_costing_inbox(db, actors, password, folder):
    """Exercise the real team inbox without submitting the sales drafts opened by the browser."""
    from selection_fixture import drawing, fixture
    from test_sales_assembly import seed_assembly

    seed_assembly(db, wb.COMPANY, stainless=True)
    cabinets = (("cold_rolled", "冷轧板"), ("galvanized", "镀锌板"), ("stainless", "不锈钢板"))
    team = actors["crm-lead"].team
    db.execute("""INSERT INTO office_accounts(id,username,name,role,team,temporary,salt,password_hash)
                  VALUES(?,?,?,'costing',?,0,?,?)""",
               (str(uuid.uuid4()), "crm-costing", "秦溪", team, *wb.accounts.password_fields(password)))

    def handoff(actor, files):
        db.owner, db.principal = actor.id, actor
        header, _ = fixture()
        template = header["lines"][1]
        header.update(id=str(uuid.uuid4()), ownerId=actor.id, owner=actor.name, lines=[])
        parts = {}
        for i, (name, content) in enumerate(files, 1):
            part = f"part{i}"
            parts[part] = content
            header["lines"].append(dict(template, key=str(uuid.uuid4()), number=i, name=f"核算试件-{i:02d}",
                                        files=[dict(name=name, part=part)]))
        quote = wb.register(db, header, parts)
        for index, line in enumerate(quote["lines"]):
            fields = dict(line["fields"], kind="sheet")
            if index <= len(cabinets):
                fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE", frontDoor="DOUBLE",
                              width="1000", height="800", depth="300", thickness="1.5", finish="平光",
                              quantity="1", unit="台", material="", mountMaterial="stainless")
                # Retain one pre-cabinet-contract receipt with a historical plate only.
                if index < len(cabinets):
                    category, label = cabinets[index]
                    fields.update(cabinetMaterial=category, material=label, mountMaterial="galvanized")
            wb.save_line(db, quote["id"], line["key"], dict(status="confirmed", revision=line["revision"],
                         fields=fields))
        wb.submit(db, quote["id"], dict(lines=[dict(key=line["key"], revision=line["revision"] + 1)
                                               for line in quote["lines"]]))

    originals = sorted(p for p in Path(folder).rglob("*") if p.is_file() and p.suffix.lower() == ".pdf")
    assert len(originals) == 10
    handoff(actors["crm-lead"], ((p.name, p.read_bytes()) for p in originals))
    # The other team's submitted drawing must not appear in this inbox.
    handoff(actors["crm-other"], [("其他组原件.pdf", drawing("Z1"))])


def run():
    with tempfile.TemporaryDirectory(prefix="nodo-customer-ui-") as temp:
        database = Path(temp) / "workspace.sqlite3"
        wb.init(database)
        password = secrets.token_urlsafe(24)
        env = dict(os.environ, NODO_FIXTURE_PASSWORD=password)
        price_assets = price_viewer = None
        with closing(wb.connect(database)) as db, db:
            _, actors = seed(db, password)
            if any(flag in sys.argv for flag in ("--folder", "--roles", "--products", "--viewer", "--dimensions")):
                env.update(folder_fixture(db, temp))
            if "--roles" in sys.argv:
                seed_costing_inbox(db, actors, password, env["NODO_DRAWING_FOLDER"])
            if "--sheet-rates" in sys.argv:
                catalog = Path(__file__).resolve().parents[1] / "data/price-library/catalog.sql"
                db.executescript(catalog.read_text(encoding="utf8"))
                wb.accounts.create(db, "sheet-tech", "工程选材", "engineering", "north", False, password, "fixture")
                db.execute("UPDATE office_accounts SET temporary=0 WHERE username='sheet-tech'")
            elif "--assembly" in sys.argv:
                from quote_assembly_fixture import preview_assets, seed_sales_assembly
                seed_sales_assembly(db, Path(temp), with_rules="--missing-rules" not in sys.argv)
                if "--missing-rules" not in sys.argv and "--door-lock" not in sys.argv:
                    price_assets, price_viewer = preview_assets(db)
            elif "--folder" in sys.argv:
                # This flow confirms a saved AE configuration after testing drawing recovery.
                from test_sales_assembly import seed_assembly
                seed_assembly(db, wb.COMPANY, stainless=True)
            if "--recycle" in sys.argv or "--link" in sys.argv or "--picker" in sys.argv:
                seed_batch(db, link="--link" in sys.argv)
            if "--link" in sys.argv:
                from selection_fixture import fixture
                data, parts = fixture()
                actor = actors["crm-admin"]
                db.owner = actor.id
                wb.register(db, dict(data, customer="123", ownerId=actor.id, owner=actor.name), parts)
                seed_customer_order(db, actors["crm-agent"])
        service = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        service.db_path, service.role = database, "sales"
        service.office_origin = "http://127.0.0.1:" + str(service.server_port)
        service.origins = {service.office_origin}
        service.login_attempts = wb.accounts.LoginAttempts()
        service.auth_slots = wb.BoundedSemaphore(4)
        service.price_assets, service.price_viewer = price_assets, price_viewer
        service.price_covers = None
        service.cad_exchange = service.cad_drawing_root = None
        thread = threading.Thread(target=service.serve_forever, daemon=True)
        thread.start()
        try:
            script = "quote-customer-picker.browser.cjs" if "--picker" in sys.argv else "customer_stage2.browser.cjs"
            if "--folder" in sys.argv:
                script = "quote-folder.browser.cjs"
            if "--roles" in sys.argv:
                script = "quote-roles.browser.cjs"
            if "--products" in sys.argv:
                script = "quote-product-menu.browser.cjs"
            if "--viewer" in sys.argv:
                script = "drawing-viewer.browser.cjs"
            if "--assembly" in sys.argv:
                script = "quote-assembly.browser.cjs"
            if "--dimensions" in sys.argv:
                script = "quote-dimensions.browser.cjs"
            if "--sheet-rates" in sys.argv:
                script = "price-sheet.browser.cjs"
            subprocess.run(["node", str(Path(__file__).with_name(script)), *sys.argv[1:]],
                           check=True, env=dict(env, NODO_FIXTURE_URL=service.office_origin))
        finally:
            service.shutdown()
            service.server_close()
            thread.join()


if __name__ == "__main__":
    run()
