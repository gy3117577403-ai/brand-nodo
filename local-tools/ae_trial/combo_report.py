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

TITLE = "AE箱组合装配实测"
GROUP = {"C":"组合","O":"订单","R":"改尺寸","V":"专项"}
LIMITS = {
    "inner":("四窗内门","保留四个原窗需柜高至少 680 mm、柜宽至少 515 mm。"),
    "outside":("顶盖互斥","防雨顶会遮挡吊环。保留原标配，换装前先确认要保留哪一项。"),
    "base":("底座尺寸","200 mm 柜深不足，底座要求至少 225 mm。未生成不合规格的底座。"),
    "inside":("横装净宽","净宽不足 498 mm。保留原孔距，不能缩短 1U 面板。"),
    "order4":("内门开合","原配限位器、开关与内门干涉。内门加深至 100 mm，约 2.5° 时仍碰到行程开关。另列 O007，保留内门和照明，暂不装限位器及开关。"),
}


def verify(q, root, door=False):
    key=q["id"]
    row=load(root/"cases"/(key+".json"))
    assert not q.get("error") and q["restored"] and not q["faults"], (key,q["faults"])
    assert q["trace"]==row["trace"] and q["warnings"]==row["plan"]["warnings"]
    assert q["counts"]["开孔"]==q["checked"]+4*len(q["levels"]), key
    assert len(q["cuts"])==len(set((p[0],p[1],p[4],p[5]) for p in q["cuts"])), key
    assert len(q["cuts"])==q["counts"]["开孔"]+q["counts"]["种焊"]
    core=row["plan"]["structurePlan"]
    panels=core["panels"]
    if panels["issues"]:
        assert not panels["holes"] and not any(g["ids"] for g in panels["groups"])
    if q["code"]=="change":
        assert not any(p[2]=="资料盒" for p in q["cuts"])
        assert len(panels["holes"])==5
    if q["code"]=="drop":
        assert not panels["holes"] and len(core["fastening"]["marks"])==4
    if q["code"]=="double" and not q["flags"]:
        assert len(panels["holes"])==10
    if q["code"]=="vent" and not q["flags"]:
        assert len(panels["holes"])==5 and len(core["fastening"]["holes"])==4
    initial=key.startswith("B")
    main=key[1:] if initial else key
    q["phase"]=main[0]
    if door and main=="O004":
        q["item"]="O004"
        q["name"]="O004 · 内门照明柜"
    q["baseSha"]=sha256((root/"base"/q["base"]/"cabinet.json").read_bytes()).hexdigest()
    if initial:
        assert q["flags"] and q["warnings"]
        q.update(status="避让前",source=main,summary=q["flags"][0])
    elif q["flags"]:
        assert q["warnings"] and not q["saved"] and (door or q["code"] in LIMITS)
        q.update(status="已拦截",summary=q["warnings"][0] if door else LIMITS[q["code"]][1])
    else:
        assert not q["warnings"] and q["planned"]>0
        assert q["saved"]==(key[0]=="O")
        q.update(status="调整后通过" if q["moved"] else "直接通过",
                 summary=" · ".join(q["moved"]) or "当前尺寸下，装配、开合与复位检查通过。")
    if key=="O007":
        q["summary"]="O004 的独立备选。只装内门、接地和短灯，未替换原方案。"
    if not door and key.startswith("R"):
        q["summary"]=q["trace"][-1][0]+" · 保留原操作，风机中心随门高按 75% 定位。"
    q["prices"]=[[r["code"],r["name"],r["perUnit"],r["quantity"],r["unit"],r.get("basis") or "待核",
                  "未定价" if r.get("price") is None else "与原档一致"] for r in row["plan"]["rows"] if not r["depth"]]
    q.pop("targetIds",None)
    return q


def describe(rows):
    yield ["编号","类别","组合","基柜","型号","宽","高","深","操作","结果","处理","原始提示或待核","开孔","种焊","孔心穿透","定位","运动检查至","整柜三角面","快照","恢复","关门图","开门图","基柜 SHA-256"]
    for q in rows:
        key=q["id"]
        yield [key,GROUP[q["phase"]],q["name"],q["base"],q["spec"]["model"],*[q["spec"][k]for k in ("width","height","depth")],
               q["note"],q["status"],q["summary"]," / ".join(dict.fromkeys(q["flags"]+q["notes"])),
               q["counts"]["开孔"],q["counts"]["种焊"],q["checked"],q["marks"],max(q["angles"].values()),q["gross"],
               "保存重开一致" if q["saved"] else "拒绝保存" if q["warnings"] else "仅试装","一致",
               "views/"+key+"-closed.png","views/"+key+"-open.png",q["baseSha"]]


def export(root,dest):
    dest.mkdir(parents=True,exist_ok=True)
    keys=load(root/"combo.json")
    originals=load(root/"originals.json")
    selection=load(root/"screen.json")
    store={}
    stamp=datetime.now().astimezone().isoformat(timespec="minutes")
    with ZipFile(dest/(TITLE+"-证据.zip"),"w",compression=ZIP_DEFLATED) as archive:
        rows=[verify(entry(root,k,archive,store),root) for k in keys+originals]
        main=rows[:len(keys)]
        assert len({q["base"] for q in main})==15
        assert len(set(keys))==len(keys)
        assert {q["source"] for q in rows if q.get("source")}=={q["id"] for q in main if q["moved"]}
        assert sum(q["saved"] for q in main)==6 and len(selection)==71
        assert all(q["status"]!="已拦截" for q in main if q["phase"] in ("R","V"))
        print(Counter(q["status"] for q in main),flush=True)
        cuts=[["编号","安装面","工艺","物料","点号","U","V","规格","状态"]]
        bom=[["编号","编码","物料","每台","总量","单位","价格性质","原价档核对"]]
        actions=[["编号","次序","操作","清单行数","提示数"]]
        for q in main:
            cuts.extend([q["id"],*p] for p in q["cuts"])
            bom.extend([q["id"],*p]for p in q["prices"])
            bom.extend([q["id"],"",name,n,n,"","配套待核","未套价"]for name,n in q["kit"])
            actions.extend([q["id"],i,*p] for i,p in enumerate(q["trace"],1))
        choices=[["上轮编号","基柜","物料","状态","提示","备选或建议"]]+selection
        for label,lines in [("明细",describe(main)),("原位置",describe(rows[len(keys):])),("选料",choices),
                            ("加工点",cuts),("清单",bom),("操作",actions)]:
            path=dest/(TITLE+"-"+label+".csv")
            write_csv(path,lines)
            archive.write(path,path.name)
    data=dict(stamp=stamp,combo=True,store=store,rows=rows,resize=[],selection=selection,
              csv=enc((dest/(TITLE+"-明细.csv")).read_bytes()))
    payload=json.dumps(data,ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf8")
    raw=gzip.compress(payload,compresslevel=4,mtime=0)
    (root/"report.json.gz").write_bytes(raw)
    (dest/(TITLE+".html")).write_bytes(render(raw,combo=True))
    print("Scenes",len(rows),"graphics",len(store),"images",len(rows)*2,"bytes",len(raw))


if __name__=="__main__":
    export(*map(Path,sys.argv[1:3]))
