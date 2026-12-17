"""Private layout report. Verify joins, closed/open projections and data, keep geometry outside Git."""
from base64 import b64encode
from collections import Counter
from datetime import datetime
import csv
import gzip
from hashlib import sha256
import io
import json
from pathlib import Path
import sys
from zipfile import ZipFile,ZIP_DEFLATED

from fixtures import load, sizes
from report import render
from retest import read_rows

HAND={"L":"左开","R":"右开","D":"双门"}
LABEL={"rail":"扩展轨与内门","box":"A3 与 A4 资料盒","control":"内门与门控全套"}
RESULT={"rail":"同柜换轨","box":"换柜保留两盒","control":"低矮座试装待核"}


def dimensions(spec):
    return " × ".join(str(spec[k]) for k in ("width","height","depth"))


def write(root,dest):
    prior=load(root/"prior.json")
    old={v["id"]:v for v in read_rows(root,"layout-input")}
    new={v["id"]:v for v in read_rows(root,"layout-output")}
    options=load(root/"proposals.json")
    cad=load(root/"layout-cad.json")
    assert set(old)==set(options) and prior.keys()<=old.keys()
    assert {v["base"] for v in old.values()}==dict(sizes()).keys()
    assert all(not r["warnings"] and r["path"]["restored"] and not r["missing"] for r in new.values())
    assert all(not r["contacts"] and not r["faults"] and not r["survey"]["faults"] for r in new.values())
    assert sum(a["through"] for a in cad.values())==120 and len(cad)==27
    assert all(c["through"]==0 for k,c in cad.items() if not k.endswith("-04"))
    assert set(new)=={"A"+str(i)+k for k,v in options.items() for i in range(len(v))}
    rows=[]
    scenes={}
    store={}
    def scene(k):
        v=load(root/"results"/(k+".json"))
        assert not v.get("error") and not v.get("faults") and v["shapes"]
        if k in new:
            assert not v["flags"],(k,v["flags"])
        for item in v["shapes"]:
            code=item[0]
            if code in store:
                continue
            raw=(root/"shapes"/(code+".gz")).read_bytes()
            assert sha256(gzip.decompress(raw)).hexdigest()[:24]==code
            store[code]=b64encode(raw).decode()
        pictures=[]
        for side,info in zip(("closed","open"),load(root/"views"/(k+".json"))):
            raw=(root/"views"/(k+"-"+side+".png")).read_bytes()
            assert sha256(raw).hexdigest()==info["sha256"] and info["body"] and info["part"]
            pictures.append(b64encode(raw).decode())
        scenes[k]=dict(shapes=v["shapes"],views=pictures,angles=v["open"],triangles=v["gross"])
    body=io.StringIO(newline="")
    writer=csv.writer(body)
    writer.writerow(["编号","范围","原柜","方向","原尺寸 mm","场景","问题","方案","推荐","结果柜","结果尺寸 mm",
        "调整","技术待核","状态","原 BOM","方案 BOM","装配件数","三角面","外门采样","内门采样","最小外门角",
        "门控采样","网格包络检查","最小间隙 mm","回锁","实际贯穿孔","技术确认后的顶板标记数","试装时的加工与核价提示","门控配套明细"])
    def parts(k):
        rows=load(root/"cases"/(k+".json"))["plan"]["rows"]
        return " / ".join(r["code"]+" × "+str(int(r["perUnit"])) for r in rows if not r["depth"])
    for key,source in old.items():
        scene(key)
        entry=load(root/"cases"/(key+".json"))
        before=dimensions(entry["spec"])
        assert source["warnings"]
        group="control" if key.endswith("-10") else "box" if entry["plan"]["structurePlan"]["fastening"]["boxes"] else "rail"
        original=key in prior
        name=entry["name"].replace("（图纸版）","").replace("AE 箱深度扩展轨","扩展轨")
        r=dict(id=key,base=entry["base"],group=group,name=name,original=original,before=before,
               hand=HAND[entry["base"][0]],reason=source["warnings"][0],issues=source["warnings"],plans=[])
        for i,move in enumerate(options[key]):
            uid="A"+str(i)+key
            scene(uid)
            after=load(root/"cases"/(uid+".json"))
            v=new[uid]
            control=v.get("control",{})
            if control:
                assert control["inner"]==90 and control["outer"]==110 and control["meshGap"]>=2.999
                assert control["released"] and control["lights"]==[False,True,True,False]
                assert control["low"] and after["plan"]["structurePlan"]["controls"]["config"]["leaves"][0]["compact"]
            if original:
                assert bool(move.get("swap"))==(group=="rail")
                assert bool(move.get("size"))==(group=="box")
                assert bool(control)==(group=="control")
            size=dimensions(after["spec"])
            outcome=RESULT[group] if original else "换轨对照" if move.get("swap") else "同柜调位"
            mach=cad.get(key) if i==0 else None
            record=dict(uid=uid,title=move["title"],action=move["label"],trial=move.get("trial",""),
                        result=outcome,base=after["base"],size=size,qty=v["mounted"],motion=v["path"]["poses"],
                        inner=v.get("inner",0),ctrl=control,cad=mach,bom=parts(uid),notes=v["technical"],
                        kits=[f"{el['name']} × {el['perUnit']} {el['unit']}" for el in
                              after["plan"]["structurePlan"].get("controls",{}).get("kits",[])])
            r["plans"].append(record)
            writer.writerow([key,"待核原例" if original else "相关回归",r["base"],r["hand"],before,
                name,r["reason"],i+1,move["title"],v["base"],size,move["label"],record["trial"],outcome,parts(key),record["bom"],
                v["mounted"],v["triangles"],record["motion"],record["inner"],control.get("minimum"),control.get("poses"),
                control.get("meshChecks"),control.get("meshGap"),"已复位",mach["through"] if mach else "",mach["marks"] if mach else "",
                " / ".join(record["notes"])," / ".join(record["kits"])])
        rows.append(r)
    groups=Counter(r["group"] for r in rows if r["original"])
    assert groups==dict(rail=30,box=12,control=6)
    rows.sort(key=lambda r:(not r["original"],list(LABEL).index(r["group"]),r["base"],r["id"]))
    stats=dict(total=len(rows),plans=len(new),focus=sum(len(r["plans"]) for r in rows if r["original"]),
               meshes=sum(r.get("control",{}).get("meshChecks",0) for r in new.values()),
               poses=sum(r["path"]["poses"] for r in new.values()),rig=sum(r.get("control",{}).get("poses",0) for r in new.values()),
               holes=sum(r["through"] for r in cad.values()),cad=len(cad))
    date=datetime.now().astimezone().isoformat(timespec="minutes")
    detail=body.getvalue().encode("utf-8-sig")
    payload=dict(date=date,rows=rows,stats=stats,labels=LABEL,scenes=scenes,store=store,csv=b64encode(detail).decode())
    packed=gzip.compress(json.dumps(payload,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode(),compresslevel=6)
    (root/"layout.json.gz").write_bytes(packed)
    (dest/"AE-智能推荐复测.html").write_bytes(render(packed,layout=True))
    (dest/"AE-逐方案明细.csv").write_bytes(detail)
    with ZipFile(dest/"AE-复测证据.zip","w",ZIP_DEFLATED) as archive:
        for p in [*root.glob("layout-*-?.jsonl"),root/"layout-cad.json",root/"proposals.json",*root.glob("views/*"),
                  *root.glob("layout-cad/*/cabinet.json"),*root.glob("base/*/cabinet.json")]:
            archive.write(p,str(p.relative_to(root)))
        for key in scenes:
            archive.write(root/"cases"/(key+".json"),"cases/"+key+".json")
        archive.writestr("AE-逐方案明细.csv",detail)
    print(stats, len(packed))


if __name__=="__main__":
    write(*map(Path,sys.argv[1:3]))
