"""nodo · isolated loopback UI fixture. All identities and conversations are fictional."""
import base64
import tempfile
import threading
import uuid
from pathlib import Path

from order_work_fixture import NUMBER, prepare_production, seed, wb, work
import messages


def name_people(db):
    for handle, name in [("001","沈砚秋"),("002","卢南禾"),("000","姜知衡"),
                         ("grid-supervisor","林映川"),("grid-external","乔嘉言")]:
        db.execute("UPDATE office_accounts SET name=? WHERE username=?", (name,handle))
    return {p.username:p for p in work.roster(db).values()}


def prepare(db, empty=False):
    seed(db)
    people = name_people(db)
    prepare_production(db,people)
    seller, tech, lead, admin = (people[k] for k in ("001","002","grid-supervisor","000"))
    case = work.load(db,wb.COMPANY,lead,NUMBER)
    work.act(db,wb.COMPANY,lead,dict(id=NUMBER,action="delegate",nonce=str(uuid.uuid4()),actor=lead.id,
             version=case.version,factory=tech.id,inspector=lead.id,dispatcher=seller.id,start=work.today(),end=work.today()))
    if empty:
        return people

    def box(actor):
        return messages.Inbox(db,wb.COMPANY,actor)

    def post(room, actor, text, **kw):
        return box(actor).send(dict(room=room,text=text,nonce=str(uuid.uuid4()),**kw))["seq"]

    def join(kind, members, **kw):
        return box(seller).start(dict(kind=kind,members=[p.id for p in members],**kw))["room"]

    post(messages.BULLETIN,admin,"新版图纸请在文件名中标注版本号，方便各组核对。")
    team = join("group",[lead,admin,tech],title="销售与技术协作")
    post(team,lead,"周五的交付计划已经更新，大家可以到订单里查看。")
    direct = join("direct",[tech])
    post(direct,tech,"安装板的尺寸已经核对好了。")
    post(direct,seller,"收到，下午一起看一下装配要求。")
    post(direct,tech,"好，我把最新的开孔图也一起带上。")
    card = next(c for c in box(seller).cards() if c["kind"]=="order")
    topic = {key:card[key] for key in ("kind","ref","task")}
    order = join("project",[lead,tech],topic=topic)
    post(order,seller,"客户已确认柜体尺寸。安装板的开孔位置有变化吗？")
    seq = post(order,tech,"开孔位置不变。门板改用 B2 版，安装板沿用 A1。")
    post(order,tech,"这里是本次变更的记录。",files=[dict(name="门板变更说明 B2.txt",
         data=base64.b64encode("门板版本 B2，安装板版本 A1。".encode()).decode())])
    post(order,seller,"我来同步交付清单，完工前再核对一次。",parent=seq)
    box(seller).setting(dict(room=order,read=seq))
    post(order,lead,"@沈砚秋 核对好后，麻烦在这里回复一下。",mentions=[seller.id])
    box(seller).setting(dict(room=order,pinned=True))
    db.execute("UPDATE message_posts SET sent=sent-(SELECT MAX(seq)+1 FROM message_posts)*185000+seq*185000")
    return people


def run(empty=False,operator=False):
    with tempfile.TemporaryDirectory(prefix="nodo-chat-ui-") as folder:
        path = Path(folder) / "messages.sqlite3"
        wb.init(path)
        db = wb.connect(path)
        with db:
            people = prepare(db,empty)
            if operator:
                # Reuse the assigned sample operator with a sales menu but no sales record rights.
                db.execute("UPDATE office_accounts SET role='sales' WHERE username='002'")
                people = {p.username:p for p in work.roster(db).values()}
        db.close()

        class Fixture(wb.Handler):
            def serve_office(self, route):
                if route == "/messages-fixture":
                    self.reply(200,b'{"fixture":"messages"}')
                    return True
                entry = {"/start":"001", "/start-tech":"002", "/start-lead":"grid-supervisor",
                         "/start-admin":"000", "/start-outside":"grid-external"}
                if route in entry:
                    conn=wb.connect(path)
                    with conn:
                        session=wb.accounts.new_session(conn,people[entry[route]])
                    conn.close()
                    self.redirect("/?view=dashboard#messages",wb.accounts.cookie_header(session))
                    return True
                return super().serve_office(route)

        server=wb.ThreadingHTTPServer(("127.0.0.1",0),Fixture)
        server.office_origin=f"http://127.0.0.1:{server.server_port}"
        server.origins={server.office_origin}
        server.db_path=path
        server.role="sales"
        server.auth_slots=threading.BoundedSemaphore(1)
        server.login_attempts=wb.accounts.LoginAttempts()
        server.preview_account_switch=True
        server.preview_direct_accounts=set(people)
        print(server.office_origin+"/start",flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()


if __name__=="__main__":
    import sys
    run("--empty" in sys.argv,"--operator" in sys.argv)
