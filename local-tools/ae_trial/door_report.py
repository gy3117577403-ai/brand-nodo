"""Validate the motion trace, drawings and BOM evidence before exposing a local report."""
from collections import Counter
from datetime import datetime
from pathlib import Path
import gzip
import json
import sys
from zipfile import ZipFile, ZIP_DEFLATED

from combo_report import verify, describe
from report import enc, entry, load, render, write_csv

TITLE = "AE箱内外门联动实测"
RESTRICTIONS = {"small","pinned","over","miss","low","deep","angle","move","stopheight"}


def export(root,dest):
    dest.mkdir(parents=True,exist_ok=True)
    ids,initial = load(root/"combo.json"),load(root/"originals.json")
    store={}
    with ZipFile(dest/(TITLE+"-证据.zip"),"w",compression=ZIP_DEFLATED) as archive:
        all_rows=[verify(entry(root,k,archive,store),root,True) for k in ids+initial]
        main=all_rows[:len(ids)]
        assert len(set(ids))==len(ids) and len({q["base"] for q in main})==15
        assert {q["id"] for q in main if q["moved"]}=={k[1:] for k in initial}
        assert len({(q["item"],q["base"]) for q in main})==len(main)
        by_id={q["id"]:q for q in all_rows}
        assert by_id["O004"]["saved"] and by_id["BO004"]["warnings"]
        assert by_id["O004"]["prices"]==by_id["BO004"]["prices"]
        assert by_id["O004"]["motion"]["recess"]==80
        assert by_id["O004"]["motion"]["arm"]==[150,18,3]
        assert by_id["O004"]["motion"]["lights"]==[False,True,True,False]
        assert by_id["O004"]["motion"]["minimum"]==93
        assert by_id["O004"]["motion"]["outer"]==110
        assert by_id["O004"]["motion"]["inner"]==90
        assert by_id["V111"]["motion"]["sense"]==260
        assert by_id["V113"]["motion"]["outer"]==93
        for q in main:
            m=q["motion"]
            assert (q["status"]=="已拦截")==(q["code"] in RESTRICTIONS),q["id"]
            if q["warnings"]:
                assert not q["saved"] and not m["poses"]
                continue
            assert m["poses"] and (not m["guide"] or 24<=min(m["guide"])<=max(m["guide"])<=120)
            if m.get("recess") is not None:
                assert m["inner"]==90 and m["meshGap"]>=2.999 and m["minimum"]<=m["outer"]
                assert m["meshChecks"]>0
            if q["moved"]:
                prior=by_id["B"+q["id"]]
                assert q["prices"]==prior["prices"]
                assert m["direction"]==prior["motion"]["direction"] and m["recess"]==prior["motion"]["recess"]
                assert m["outer"]==prior["motion"]["outer"]
                assert m["arm"]==prior["motion"]["arm"] if m["guide"] else not prior["motion"]["guide"]
            if m["fit"] in ("bridge","side"):
                assert all("JP." not in k[0] for k in q["kit"])
                assert not any(p[1]=="种焊" and "开关" in p[2] for p in q["cuts"])
        motion=[["编号","基柜","内门方向","进深","支架","距铰链侧","闭门压入","首次释放采样角","限位座","外门目标","最小外门角","内门开度",
                 "槽行程最小","槽行程最大","灯状态","采样姿态","包络对数","最小分离量","验收"]]
        pilots=[["编号","固定件","安装面","X","Y","Z","用途"]]
        cuts=[["编号","安装面","工艺","物料","点号","U","V","规格","状态"]]
        bom=[["编号","编码","物料","每台","总量","单位","价格性质","原价档核对"]]
        steps=[["编号","次序","操作","清单行数","提示数"]]
        for q in all_rows:
            m=q["motion"]
            motion.append([q["id"],q["base"],m.get("direction"),m.get("recess"),m["fit"],m["sense"],m["press"],
                           *list(m["released"] or [None]),"低矮" if m["low"] else "原座" if m.get("arm") else "无",
                           m["outer"],m.get("minimum"),m["inner"],*(m["guide"] or [None,None]),
                           " → ".join("亮" if v else "灭" for v in m["lights"]),m["poses"],m["meshChecks"],m.get("meshGap"),q["status"]])
            pilots.extend([q["id"],p["owner"],p["face"],p["x"],p["y"],p["z"],"仅定位，待核"] for p in m["fixed"])
            cuts.extend([q["id"],*p] for p in q["cuts"])
            bom.extend([q["id"],*p] for p in q["prices"])
            bom.extend([q["id"],"",k,n,n,"","配套待核","未套价"] for k,n in q["kit"])
            steps.extend([q["id"],i,*p] for i,p in enumerate(q["trace"],1))
        for name,items in [("明细",describe(main)),("原位置",describe(all_rows[len(main):])),("开合",motion),
                           ("试装定位",pilots),("加工点",cuts),("清单",bom),("操作",steps)]:
            path=dest/(TITLE+"-"+name+".csv")
            write_csv(path,items)
            archive.write(path,path.name)
    data=dict(stamp=datetime.now().astimezone().isoformat(timespec="minutes"),combo=True,doors=True,
              rows=all_rows,resize=[],store=store,csv=enc((dest/(TITLE+"-明细.csv")).read_bytes()))
    raw=gzip.compress(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode(),compresslevel=4,mtime=0)
    (root/"report.json.gz").write_bytes(raw)
    (dest/(TITLE+".html")).write_bytes(render(raw,doors=True))
    print(Counter(q["status"] for q in main),len(all_rows),len(store))
    print("poses",sum(q["motion"]["poses"] for q in main),"mesh pairs",sum(q["motion"]["meshChecks"] for q in main))


if __name__=="__main__":
    export(*map(Path,sys.argv[1:3]))
