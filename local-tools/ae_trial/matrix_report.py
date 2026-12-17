"""Compile the AE coverage ledger from actual results. Missing shards may not count as a pass."""
from base64 import b64encode
from collections import Counter
import csv
from datetime import datetime
from hashlib import sha256
import gzip
import json
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED

from fixtures import load, sizes
from report import render
from retest import CONFLICT, LIMIT, read_rows

LABEL = {"direct":"原位通过", "moved":"避让通过", "lamp":"短灯示意", "review":"需复核",
         "limit":"规格受限", "exclusive":"互斥", "split":"分开选配"}
GOOD = ("direct","moved","lamp")


def classify(row):
    if row.get("excluded"):
        return "split"
    assert row.get("triangles") and row.get("mounted"), row["id"]
    text = " ".join(row.get("warnings", []))
    if text:
        if CONFLICT.search(text):
            return "exclusive"
        if LIMIT.search(text):
            return "limit"
        return "review"
    assert not row["missing"] and row["path"]["restored"], row["id"]
    assert not row["survey"]["faults"] and row["path"]["poses"] > 0
    if any("短灯示意" in t for t in row.get("moved", [])):
        return "lamp"
    return "moved" if row.get("moved") else "direct"


def collect(root):
    stock = {k:{f:v[f] for f in ("name","kind","code","specification","targets")} for k,v in
             load(root/"catalog.json").items() if v.get("id")}
    direct = set(stock)
    stock.update(load(root/"support.json"))
    samples = {v["id"]:v for v in load(root/"candidate-checks.json")}
    info = load(root/"investigation.json")
    dense = load(root/"dense.json")
    cad = load(root/"cad.json")
    assert set(dense) == {r["base"] for r in samples.values()} == set(dict(sizes()))
    assert Counter(r["key"] for r in cad) == Counter([*dict(sizes()), "L3a","R3a","D3a"])
    live = {v["id"][1:]: v for v in read_rows(root, "resolved")}
    motion = {v["id"]:v for v in read_rows(root, "motion")}
    ids = load(root/"pairs.json")+load(root/"campaign.json")
    data = {r["id"]: r for phase in ("pairs","campaign") for r in read_rows(root, phase)}
    assert len(data) == len(ids) and set(data) == set(ids) and live.keys() <= data.keys()
    props = {k:dict(width=s["width"],height=s["height"],depth=s["depth"],model=s["model"]) for k,s in sizes()}
    rows = []
    for k in ids:
        r=data[k]
        z=live.get(k,r)
        group=r.get("category","两两组合")
        grade = classify(z)
        c=z.get("control",{})
        if r["id"] in motion:
            assert motion[k]["signature"] == r["signature"], k
        assert r["targetIds"] == z["targetIds"]
        before = motion.get(k,r)
        if z is not r:
            assert z["moved"] and sorted(z["qty"]) == sorted(r["qty"]), k
        if group=="两两组合":
            assert len(set(r["targetIds"])) == 2
            assert all(h[1]=="铰链" for h in z.get("holes", [])), (k,"unexpected accessory machining")
        if r["name"] == "高密度试装":
            assert grade in GOOD, k
            assert len([h for h in z["holes"] if h[0]!="returns"]) == dense[r["base"]]["through"], k
        extras=[]
        for key, v in stock.items():
            if key in direct or grade=="split":
                continue
            if v.get("parent") in r["targetIds"] or (v["code"]=="2519.000" and c.get("arm")) or (
                v["code"]=="FJ.JP.XCZJ.30" and c.get("fit")=="jp") or (v["code"]=="CL253-1" and k in samples):
                extras.append(key)
        row=dict(id=k, base=r["base"], name=r["name"], group=group, status=grade, targets=r["targetIds"], aids=extras,
                 material=z.get("grade"), case=z["id"], note=r.get("note"), issues=z.get("warnings",[]),
                 before=r.get("warnings",[]), reason=z.get("excluded"), actions=z.get("moved",[]),
                 contacts=before.get("contacts",[]), saved=r.get("saved",False), sample=samples.get(k),
                 **{f:z[f] for f in ("technical","qty","triangles","mounted","holes","counts","levels","end","path",
                      "survey","control","swing","positions","signature","missing","inner") if f in z})
        if c.get("low"):
            row["guide"]=True
        if k in info:
            row.update(info[k])
            row["tip"]="沿用对应内门方案加回提升器和灯架，提升座仍与内门相碰。先核对提升座外形、灯架和开关位置。对照柜不含提升器与独立灯架。"
        if grade=="lamp":
            row["tip"]="原长灯未通过。此处仅验证 330 mm 可调示意灯，没有替换原价档。"
        if k in ("CL5-08","CR5-09"):
            row["alias"]="O004"
        if grade=="review" and any("其他资料盒" in v for v in z["warnings"]):
            row["tip"]="两盒原尺寸并排需 612.1 mm，上下叠放需 660.8 mm，尚未计入边距。建议用较高柜，或由技术岗确认改安装面。"
            row["alternative"]="C"+r["base"][0]+"3-04"
        rows.append(row)
    index={r["id"]:r for r in rows}
    rails = {i:int(v["code"].split(".")[-1]) for i,v in stock.items() if v["code"].startswith("FJ.AE.KZG.")}
    for row in rows:
        if row["status"]=="review" and (common:=rails.keys() & set(row["targets"])):
            other = set(row["targets"])-common
            candidates = [(rails[t],v) for v in rows if v["base"]==row["base"] and v["status"] in GOOD and
                          v["group"]=="两两组合" and other.issubset(v["targets"]) for t in v["targets"] if t in rails and rails[t]<rails[next(iter(common))]]
            length, good = max(candidates, key=lambda a:a[0])
            row["alternative"]=good["id"]
            row["tip"]=f"原轨与内门立柱重叠。同柜保留内门，{length} mm 轨已复测通过。换料需确认，原件仍保留。"
        if "alternative" in row:
            assert index[row["alternative"]]["status"] in GOOD
    pair=[r for r in rows if r["group"]=="两两组合"]
    for k, v in stock.items():
        source=pair if k in direct else rows
        cases=[r for r in source if k in r["targets"]+r["aids"]]
        grid={}
        for b, spec in props.items():
            if spec["model"] in v["targets"]:
                group=[r for r in cases if r["base"]==b]
                assert group, (k,b,"missing material/cabinet coverage")
                grid[b]=dict(total=len(group),good=sum(r["status"] in GOOD for r in group))
        v["grid"]=grid
        assert any(t["good"] for t in grid.values()), k
    for b,s in props.items():
        n=sum(b in stock[k]["grid"] for k in direct)
        combos={tuple(sorted(r["targets"])) for r in pair if r["base"]==b}
        assert len(combos)==n*(n-1)//2==sum(r["base"]==b for r in pair), b
    stats=Counter(r["status"] for r in rows)
    stats.update(total=len(rows),pairs=len(pair),orders=len(rows)-len(pair),active=len(direct),
                 sizeTier=sum(len(stock[k]["grid"]) for k in direct),tiers=len(stock),
                 cad=sum(r["through"] for r in cad), dense=sum(q["through"] for q in dense.values()),
                 filled=sum(r["filled"] for r in cad),native=sum(r["native"] for r in cad),
                 guide=sum(bool(v.get("guide")) for v in rows),saved=sum(bool(v.get("saved")) for v in rows),
                 poses=sum(r.get("path",{}).get("poses",0) for r in rows),
                 holes=sum(r.get("survey",{}).get("checked",0) for r in rows),
                 rigs=sum(bool(r.get("control")) for r in rows),
                 contacts=sum(bool(r["contacts"]) for r in rows),
                 peaks=sum(any(c.get("peak") for c in r["contacts"]) for r in rows),
                 inner=sum(bool(r.get("inner") or r.get("control",{}).get("inner")) for r in rows))
    photos={}
    for k in load(root/"gallery.json"):
        pictures=[]
        for side,q in zip(("closed","open"),load(root/"views"/(k+".json"))):
            raw=(root/"views"/(k+"-"+side+".png")).read_bytes()
            assert sha256(raw).hexdigest()==q["sha256"] and q["body"] and q["part"], k
            pictures.append(b64encode(raw).decode("ascii"))
        assert len(pictures)==2
        photos[k]=pictures
    for r in rows:
        if r["status"]=="review":
            assert r["id"] in photos and r.get("tip"), r["id"]
        if r["name"]=="高密度试装":
            assert r["id"] in photos and r["case"] in photos
    return dict(rows=rows, photos=photos, stock=stock, specs=props, stats=stats, dense=dense, cad=cad,
                labels=LABEL, stamp=datetime.now().strftime("%Y-%m-%d %H:%M"))


def output(root, dest):
    bundle=collect(root)
    print(bundle["stats"],"projections",len(bundle["photos"])*2,flush=True)
    dest.mkdir(parents=True,exist_ok=True)
    content=json.dumps(bundle,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode("utf8")
    compressed=gzip.compress(content,compresslevel=7,mtime=0)
    (root/"matrix.json.gz").write_bytes(compressed)
    html=dest/"AE-组合装配实测.html"
    html.write_bytes(render(compressed,matrix=True))
    ledger=dest/"AE-测试明细.csv"
    with ledger.open("w",encoding="utf-8-sig",newline="") as stream:
        w=csv.writer(stream)
        w.writerow(["序号","柜体","柜型","宽×高×深 mm","范围","工况","材质","指定物料","配套与对照","结果","初始问题","调位","待复核",
                    "对照用例","开合采样","内门开角","开孔轮廓数","技术备注","提示"])
        for q in bundle["rows"]:
            s=bundle["specs"][q["base"]]
            def parts(keys):
                return " / ".join(bundle["stock"][k]["code"]+" "+bundle["stock"][k]["name"] for k in keys)
            w.writerow([q["id"],q["base"],s["model"],"×".join(str(s[f]) for f in ("width","height","depth")),
                        q["group"],q["name"],{"steel":"普钢","stainless":"不锈钢"}.get(q["material"],""),
                        parts(q["targets"]),parts(q["aids"]),LABEL[q["status"]],q["reason"] or " / ".join(q["before"]),
                        " / ".join(q["actions"])," / ".join(q["issues"]),q.get("alternative",""),
                        q.get("path",{}).get("poses",""),q.get("swing",{}).get("limit",""),
                        q.get("survey",{}).get("checked","")," / ".join(q.get("technical",[])),q.get("tip","")])
    pack=dest/"AE-实测证据.zip"
    with ZipFile(pack,"w",compression=ZIP_DEFLATED) as z:
        for path in (html, ledger, root/"cad.json",root/"dense.json",root/"candidate-checks.json",root/"investigation.json"):
            z.write(path,path.name)
        z.writestr("results.json",content)
        for folder in ("base","dense","linked"):
            for path in sorted((root/folder).glob("*/cabinet.json")):
                mesh=load(path)
                facts=[dict(part=p["id"],valid=p["valid"],volume=p["volume"],solids=p["solids"],
                       holes=[{k:v for k,v in h.items() if k in ("id","face","type","u","v","diameter","width","height",
                              "removedVolume","cutStatus","worldCenter")} for h in p.get("holes",[])]) for p in mesh["parts"]]
                z.writestr(folder+"/"+path.parent.name+".json",json.dumps(dict(parts=facts,
                           digest=sha256(path.read_bytes()).hexdigest()),ensure_ascii=False))
    print("private output",len(compressed),pack.stat().st_size)


if __name__=="__main__":
    output(Path(sys.argv[1]), Path(sys.argv[2]))
