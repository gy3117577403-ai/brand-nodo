"""Validate captured combo trials and produce a local, administrator-only evidence pack."""
from collections import Counter
from datetime import datetime
from hashlib import sha256
import gzip
import json
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED

from report import enc, entry, load, render, write_csv

TITLE="AE箱整柜装配复核实测"
GROUP={"A":"整柜组合","V":"撤孔与配套","R":"变更","O":"专项"}
SIZE={"A01L1","A01L2","A01R1","A01R2","A04L1","A04R1","A05L1","A05R1","A05D1"}
BLOCK={"O006","O007","O010","O015","O016","O017","O018"}


def verify(root,q):
    key=q["id"]
    before=key.startswith("B")
    main=key[1:] if before else key
    p=load(root/"cases"/(key+".json"))
    sheet=p["plan"]
    q["phase"]=main[0]
    q["baseSha"]=sha256((root/"base"/q["base"]/"cabinet.json").read_bytes()).hexdigest()
    assert q["trace"]==p["trace"] and q["warnings"]==sheet["warnings"] and q["restored"]
    assert not q["faults"] and not q.get("error"),(key,q["faults"])
    assert bool(q["flags"])==bool(q["warnings"])==(before or main in SIZE|BLOCK),key
    assert len(q["cuts"])==q["counts"]["开孔"]+q["counts"]["种焊"]
    assert len(q["cuts"])==len(set((c[0],c[1],c[4],c[5]) for c in q["cuts"])),key
    v=q["physical"]
    assert v["checked"]==q["counts"]["开孔"]==q["checked"]+v["folds"] and v["folds"]==4*len(q["levels"])
    assert not v["failures"] and min(v["inside"],v["outside"])>=4*v["checked"]
    core=sheet["structurePlan"]
    panel=core["panels"]
    if panel["issues"]:
        assert not panel["holes"] and not any(g["ids"] for g in panel["groups"])
    motion=q.get("motion",{})
    route=q["pathCheck"]
    q["prices"]=[[r["code"],r["name"],r["perUnit"],r["quantity"],r["unit"],r.get("basis") or "待核",
                  "未定价" if r.get("price") is None else "与原档一致"] for r in sheet["rows"] if not r["depth"]]
    q.pop("targetIds",None)
    if main[0]=="O":
        q["item"]=main if q["code"]!="fan" else "fan"
        if q["code"]!="fan":
            q["name"]=main+" · "+q["name"]
    elif main[0]=="A":
        q["name"]=q["code"]+" · "+q["name"]
    if q["warnings"]:
        assert not route["poses"] and not motion.get("poses") and not q["saved"]
        q.update(status="规格不适用" if main in SIZE else "存在干涉",summary=q["warnings"][0])
        if before:
            q.update(status="避让前",source=main)
        if key=="O010":
            assert not any(g["holes"] for g in sheet["lockPlan"])
        if key=="O006":
            assert motion["locked"] and not q["moved"]
        return q
    assert q["planned"]>0 and q["saved"] and route["restored"] and route["stroke"]==180,key
    assert route["poses"] and route["trace"][0]==route["trace"][-1]
    if q["base"].startswith("D"):
        assert route["trace"][2]["right"]==16 and route["trace"][2]["left"]==0
    if motion:
        assert motion["poses"] and (not motion["guide"] or 24<=min(motion["guide"])<=max(motion["guide"])<=120)
        if motion["inner"]:
            assert motion["inner"]==90 and motion["minimum"]<=motion["outer"] and motion["meshGap"]>=2.999
            assert not any(t[1]=="种焊" and "开关" in t[2] for t in q["cuts"])
    code=q["code"]
    if code=="A01":
        assert motion["inner"] and len(core["fastening"]["holes"])==4
    if code=="A02":
        assert len(core["slots"])==2 and all(t[0]=="MS821" and t[4]==3 for t in q["holes"])
        assert sheet["lockPlan"][0]["edge"]==38 and len(q["holes"])==1
        assert {"30199000155","30199000156"}<={r[0] for r in q["prices"]}
    if code=="A03":
        assert {"30315000020","FJ.AE.DHJQB.50"}<={r[0] for r in q["prices"]}
        assert motion["lights"]==[False,True,False]
    if code in {"A04","double"}:
        e=core["entry"]
        assert all(b["boss"]==24 for b in e["config"]["plates"])
        assert len(e["plates"])==(1 if code=="A04" else 2)
        assert len(e["holes"])+len(e["marks"])==sum(1+len(b["points"]) for b in e["plates"])
    if code in {"A05","reverse","resize"}:
        assert len(core["fastening"]["holes"])==4 and len(panel["holes"])==5
    if code=="A06":
        assert len(sheet["lockPlan"])==2 and all(k["overlap"]==14 and not k["confirmed"] for k in sheet["lockPlan"])
        assert not any("中缝锁扣" in t[2] for t in q["cuts"])
    if code=="remove":
        assert not any(t[2]=="资料盒" for t in q["cuts"]) and len(panel["holes"])==5
    if code=="drop":
        assert not panel["holes"] and len(core["fastening"]["marks"])==4
    if code=="vent":
        assert len(panel["holes"])==10
    # Separate unresolved mechanical mating from routine drawing and price sign-off.
    pending=[n for n in dict.fromkeys(q["notes"]) if any(k in n for k in ("MS813 锁扣配合","低矮导向座","安装条固定配合"))]
    q["status"]="技术待核" if pending else "调整后通过" if q["moved"] else "装配通过"
    detail=" · ".join(q["moved"])
    if code in ("resize","reverse"):
        detail=q["trace"][-1][0]+" · 风机中心随门高保持 75%，资料盒固定孔随门板移动。"
    if code=="A06":
        detail="两个 15 mm 试装锁扣，各搭接 14 mm。锁扣仅定位，锁孔待确认。"
    q["summary"]=detail or "模型装配、开合复位、孔形采样与清单重开检查通过。"
    if pending:
        q["summary"]+="　待核对 "+"、".join(pending)
    return q


def describe(rows):
    yield ["编号","类别","组合","基柜","型号","宽","高","深","操作","结果","处理","原始提示或待核","开孔","种焊","轮廓采样孔","定位","运动检查至","整柜三角面","快照","恢复","关门图","开门图","基柜 SHA-256"]
    for q in rows:
        key=q["id"]
        yield [key,GROUP[q["phase"]],q["name"],q["base"],q["spec"]["model"],*[q["spec"][k]for k in ("width","height","depth")],
               q["note"],q["status"],q["summary"]," / ".join(dict.fromkeys(q["flags"]+q["notes"])),
               q["counts"]["开孔"],q["counts"]["种焊"],q["physical"]["checked"],q["marks"],max(q["angles"].values()) if q["saved"] else "已拦截",q["gross"],
               "保存重开一致" if q["saved"] else "拒绝保存" if q["warnings"] else "仅试装","一致",
               "views/"+key+"-closed.png","views/"+key+"-open.png",q["baseSha"]]


def export(root,dest):
    dest.mkdir(parents=True,exist_ok=True)
    keys,initial=load(root/"combo.json"),load(root/"originals.json")
    store={}
    with ZipFile(dest/(TITLE+"-证据.zip"),"w",compression=ZIP_DEFLATED) as archive:
        all_rows=[verify(root,entry(root,k,archive,store)) for k in keys+initial]
        main=all_rows[:len(keys)]
        by_id={q["id"]:q for q in all_rows}
        assert len(keys)==len({(q["base"],q["item"]) for q in main})==138
        assert len({q["base"] for q in main})==15 and len(by_id)==len(all_rows)
        assert {q["id"] for q in main if q["moved"]}=={k[1:] for k in initial}
        for k in initial:
            assert by_id[k]["prices"]==by_id[k[1:]]["prices"] and by_id[k[1:]]["saved"]
        assert by_id["O004"]["motion"]["minimum"]==93 and by_id["O004"]["motion"]["lights"]==[False,True,True,False]
        assert by_id["O005"]["motion"]["recess"]>=95 and len(by_id["O005"]["moved"])==2
        for k in ("O008","O009"):
            codes=[t[0] for t in by_id[k]["prices"]]
            assert ("30315000020" in codes)==("FJ.AE.DHJQB.50" in codes)==(k=="O009")
            assert ("FJ.AE.FJD1.600.300" in codes)==(k=="O008")
        motion=[["编号","基柜","解锁至回锁采样","解锁回锁采样","回锁复位","门控补充姿态","内门与附件包络对数","最小分离量",
                 "最小外门角","内门角度","内门进深","开关位置","触头释放角度","灯状态","左门/右门/解锁进度","结论"]]
        survey=[["编号","基柜","开孔","其中折边孔","孔内取样","孔外取样","残料或缺料","种焊点","仅定位"]]
        steps=[["编号","次序","操作","清单行数","提示数"]]
        cuts=[["编号","安装面","工艺","物料","点号","U","V","规格","状态"]]
        bom=[["编号","编码","物料","每台","总量","单位","价格性质","原价档核对"]]
        for q in all_rows:
            t,m,v=q["pathCheck"],q.get("motion",{}),q["physical"]
            motion.append([q["id"],q["base"],t["poses"],t.get("stroke"),"一致" if t["restored"] else "已拦截",
                           m.get("poses"),m.get("meshChecks"),m.get("meshGap"),m.get("minimum"),m.get("inner"),
                           m.get("recess"),m.get("sense"),str(m.get("released",[]))," → ".join("亮" if i else "灭" for i in m.get("lights",[])),
                           " → ".join(f'{i["left"]}/{i["right"]}/{i["release"]}' for i in t.get("trace",[])),q["status"]])
            survey.append([q["id"],q["base"],v["checked"],v["folds"],v["inside"],v["outside"],len(v["faults"]),q["counts"]["种焊"],q["marks"]])
            cuts.extend([q["id"],*p] for p in q["cuts"])
            bom.extend([q["id"],*p] for p in q["prices"])
            bom.extend([q["id"],"",k,n,n,"","配套待核","未套价"] for k,n in q["kit"])
            steps.extend([q["id"],i,*p] for i,p in enumerate(q["trace"],1))
        for name,items in [("明细",describe(main)),("原位置",describe(all_rows[len(keys):])),("开合",motion),
                           ("孔形",survey),("加工点",cuts),("清单",bom),("操作",steps)]:
            path=dest/(TITLE+"-"+name+".csv")
            write_csv(path,items)
            archive.write(path,path.name)
    data=dict(stamp=datetime.now().astimezone().isoformat(timespec="minutes"),combo=True,fit=True,
              rows=all_rows,resize=[],store=store,csv=enc((dest/(TITLE+"-明细.csv")).read_bytes()))
    raw=gzip.compress(json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode(),compresslevel=4,mtime=0)
    (root/"report.json.gz").write_bytes(raw)
    (dest/(TITLE+".html")).write_bytes(render(raw,fit=True))
    print(Counter(q["status"] for q in main),len(all_rows),len(store))


if __name__=="__main__":
    export(*map(Path,sys.argv[1:3]))
