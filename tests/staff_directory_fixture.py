"""Fictional loopback staff fixture. No real input paths or saved account credentials."""
from contextlib import closing
import os
from pathlib import Path
import sys
import tempfile
import threading

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-tools"))
import import_staff_directory as importer
from order_work_fixture import seed, wb


def inputs():
    specs = [
        ("NODO", None, "company"), ("运营中心", 0, "department"),
        ("客户协作部", 1, "department"), ("图纸中心", 1, "department"),
        ("电气组", 3, "team"), ("结构组", 3, "team"), ("制造中心", 0, "department"),
        ("一车间", 6, "workshop"), ("装配组", 7, "team"), ("品控组", 6, "team"),
        ("装配组", 6, "team"), ("支持中心", 0, "department"),
    ]
    units = [dict(id=i, parentId=p, kind=k, name=n, active=True) for i, (n,p,k) in enumerate(specs)]
    paths = [""]
    for item in units[1:]:
        paths.append((paths[item["parentId"]] + " / " + item["name"]).lstrip("/ "))
    names = "沈砚秋 林栖远 姜知衡 卢南禾 章砚书 许晴舟 贺望宁 段叙白 宋映川 唐墨行 周庭松 叶新澄 顾清漪 陈晴果 余庭和 姚初月".split()
    names += [s+n for s in "乔黎甘夏" for n in ("闻星","可颂","洛杉","时安","羽柠","亦洲","楠禾","芊宁")]
    names[9] = names[1]
    groups = [(1,"运营主管"),(2,"客户经理"),(2,"销售助理"),(4,"电气设计"),(5,"结构设计"),
              (8,"装配技术员"),(9,"质量工程师"),(10,"装配技术员"),(11,"综合助理")]
    people, review, summary = [], [], {}
    for i, name in enumerate(names):
        unit, title = groups[i%len(groups)]
        if i in (4,11,17,24): title=""
        status = "暂无复核记录" if i==13 else "待复核"
        path = paths[unit]
        people.append(dict(code="sample-"+str(i), name=name, active=True, demo=False,
                           assignments=[dict(unitId=unit, primary=True, title=title or "未提供")]))
        review.append((path, name, title or None, None, status, None if title else "岗位为空", None))
        totals=summary.setdefault(path,[0,0,0,0])
        totals[0]+=1
        totals[1]+=not title
        totals[2]+=status=="待复核"
        totals[3]+=status=="暂无复核记录"
    summary["合计"]=list(map(sum,zip(*summary.values())))
    return (dict(company="NODO", exportedAt="2026-12-01", units=units, people=people),
            review, [(name,*counts) for name,counts in summary.items()])


def run(prepare=None):
    with tempfile.TemporaryDirectory(prefix="nodo-directory-") as folder:
        os.environ["LOCALAPPDATA"]=folder
        db_path=Path(folder)/"office.sqlite3"
        wb.init(db_path)
        with closing(wb.connect(db_path)) as db, db:
            users,_=seed(db)
        data=importer.prepare(*inputs())
        importer.run(db_path,data,importer.directory.digest(data))
        if prepare:
            prepare(db_path,data)

        class Fixture(wb.Handler):
            def serve_office(self,route):
                if route=="/staff-fixture":
                    self.reply(200,b'{"fixture":"staff-accounts"}' if prepare else b'{"fixture":"staff-directory"}')
                    return True
                if route=="/start":
                    with closing(wb.connect(db_path)) as db, db:
                        token=wb.accounts.new_session(db,users["000"],password_verified=True)
                    self.redirect("/project-workbench.html?view=dashboard", wb.accounts.cookie_header(token))
                    return True
                return super().serve_office(route)

        server=wb.ThreadingHTTPServer(("127.0.0.1",0),Fixture)
        server.db_path=db_path
        server.office_origin=f"http://127.0.0.1:{server.server_port}"
        server.origins={server.office_origin}
        server.role="sales"
        server.auth_slots=threading.BoundedSemaphore(1)
        server.login_attempts=wb.accounts.LoginAttempts()
        server.preview_account_switch=True
        server.preview_direct_accounts=set(users)
        print(server.office_origin+"/start",flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.server_close()


if __name__=="__main__":
    run()
