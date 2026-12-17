"""Read the captured trials, emit a private offline report. No database or server imports."""
from base64 import b64encode
from collections import Counter
import csv
from datetime import datetime
import gzip
from hashlib import sha256
import json
from pathlib import Path
import sys
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
THREE = HERE.parents[1] / "node_modules" / "three"
TITLE = "AE箱逐件装配实测"
PHASE = dict(accessory="自制件", auxiliary="采购件", extra="AE专项")
HANDS = dict(L="左开", R="右开", D="双门")


def render(data, combo=False, doors=False, fit=False, matrix=False, layout=False, delivery=False, speed=False):
    # Only trusted checkout files are executable. Inject the private payload as base64, never HTML.
    if matrix or delivery or speed:
        name = "speed" if speed else "delivery" if delivery else "matrix"
        template = (HERE/(name+".html")).read_text(encoding="utf8")
        template = template.replace("__AE_SCRIPT__", (HERE/(name+".js")).read_text(encoding="utf8"))
        return template.replace("__AE_PAYLOAD__", b64encode(data).decode("ascii")).encode("utf8")
    template = (HERE/("layout.html" if layout else "report.html")).read_text(encoding="utf8")
    if combo or doors or fit:
        for source, replacement in [
            ("逐件装配","组合装配"), ("物料范围","测试类别"), ("查找物料","查找组合"),
            ("尺寸受限","已拦截"),("调位后通过","调整后通过"), ("不适用","未安排"),
            ("聚焦零件","聚焦组合"), ("每次只选一种目标物料，保留必要配套。","保留原标配，逐项叠加选配。"),
        ]:
            template=template.replace(source,replacement)
    if fit:
        template=template.replace("组合装配","整柜装配复核").replace("查找组合","查找编号或组合")
        template=template.replace("测试说明</button>","结果与待核项</button>")
    if doors:
        template = template.replace("组合装配","内外门联动").replace("聚焦组合","门控近景").replace("查找组合","查找编号或组合")
    license_text = (THREE/"LICENSE").read_text(encoding="utf8")
    library = (THREE/"build/three.cjs").read_text(encoding="utf8")
    code = (HERE/("layout.js" if layout else "report.js")).read_text(encoding="utf8")
    return (template.replace("/*THREE*/", "/*"+license_text+"*/\n"+library)
            .replace("/*APP*/", code).replace("@@DATA@@", b64encode(data).decode("ascii"))).encode("utf8")


def enc(data):
    return b64encode(data).decode("ascii")


def load(path):
    return json.loads(path.read_text(encoding="utf8"))


def status(q):
    if not q["restored"] or q.get("error"):
        return "异常"
    if any("直杆段不足" in x for x in q["flags"]):
        return "需调位"
    if any(term in x for x in q["flags"] for term in
           ("内门空间不足","净宽不足","放不下","试装需要柜宽","照明灯超出顶部净空")):
        return "尺寸受限"
    if q["faults"] or q["flags"] or not any(row[1] for row in q["shapes"]):
        return "异常"
    return "通过"


def entry(root, key, archive, store):
    q=load(root/"results"/(key+".json"))
    assert q["id"]==key and q["restored"] and q.get("gross",0)>0
    q["status"]=status(q)
    q["views"]=[]
    q["projection"]=load(root/"views"/(key+".json"))
    for i,side in enumerate(("closed","open")):
        picture=key+"-"+side+".png"
        raw=(root/"views"/picture).read_bytes()
        assert sha256(raw).hexdigest()==q["projection"][i]["sha256"]
        archive.writestr("views/"+picture,raw)
        q["views"].append(enc(raw))
    for row in q["shapes"]:
        k=row[0]
        if k not in store:
            blob=(root/"shapes"/(k+".gz")).read_bytes()
            assert sha256(gzip.decompress(blob)).hexdigest()[:24]==k
            store[k]=enc(blob)
    if q["id"].startswith("A") and (root/"before"/(key+".json")).exists():
        q["before"]=load(root/"before"/(key+".json"))["flags"]
        q["middle"]=load(root/"pass50"/(key+".json"))["flags"]
    return q


def cell(s):
    if isinstance(s,str) and s.lstrip().startswith(("=","+","-","@")):
        return "'"+s
    return s


def write_csv(path, rows):
    with path.open("w",encoding="utf-8-sig",newline="") as out:
        writer=csv.writer(out)
        for values in rows:
            writer.writerow([cell(x) for x in values])


def detail(rows):
    yield ["编号","批次","库","料号或专项","名称","基柜","门向","型号","宽","高","深","材质","装配方式",
           "状态","系统提示","几何检查","技术及价格待核","目标模型","整柜三角面","开门角度","整柜开孔","种焊",
           "定位","铰链高度","锁位","目标包络 mm","复位校验","关门图","开门图","原用例","原位置提示","50 mm 提示"]
    for q in rows:
        s=q["spec"]
        yield [q["id"],"调位补测" if q.get("source") else "常规",PHASE[q["phase"]],q["code"],q["name"],
               q["base"],HANDS[q["base"][0]],s["model"],s["width"],s["height"],s["depth"],
               "不锈钢" if s["material"]=="stainless" else "普钢",q["note"],q["status"]," / ".join(q["flags"]),
               " / ".join(q["faults"])," / ".join(q["notes"]),"已生成" if any(t[1] for t in q["shapes"]) else "未生成",
               q["gross"],max(q["angles"]["left"],q["angles"]["right"]),q["counts"]["开孔"],q["counts"]["种焊"],
               q["counts"]["定位"],q.get("levels"),q.get("holes"),[p["bounds"] for p in q["positions"]],
               q["baseline"],"views/"+q["id"]+"-closed.png","views/"+q["id"]+"-open.png",q.get("source",""),
               " / ".join(q.get("before",[]))," / ".join(q.get("middle",[]))]


def export(root, dest):
    dest.mkdir(parents=True,exist_ok=True)
    keys=[k for phase in (*PHASE,"trial") for k in load(root/(phase+".json"))]
    assert len(set(keys))==len(keys)
    resize=load(root/"resize.json")
    store={}
    stamp=datetime.now().astimezone().isoformat(timespec="minutes")
    with ZipFile(dest/(TITLE+"-证据.zip"),"w") as bundle:
        rows=[entry(root,k,bundle,store) for k in keys]
        summary=[r for r in rows if not r.get("source")]
        adjusted={r["source"]:r for r in rows if r.get("source")}
        assert all(r["status"]=="通过" for r in adjusted.values())
        assert set(adjusted)=={q["id"] for q in summary if q["status"]=="需调位"}
        print(Counter((q["phase"],q["status"]) for q in summary), "additional",len(adjusted),flush=True)
        assert not [q["id"] for q in summary if q["status"]=="异常"]
        changes=[["原测试编号","新测试编号","保留原操作后修改尺寸"]] + resize
        cuts=[["编号","安装面","类型","来源","点号","U","V","说明","状态"]]
        cuts.extend([q["id"],*p] for q in rows for p in q["cuts"])
        for name,lines in (("明细",detail(rows)),("改尺寸",changes),("整柜加工点",cuts)):
            f=dest/(TITLE+"-"+name+".csv")
            write_csv(f,lines)
            bundle.write(f,f.name)
    csv64 = enc((dest/(TITLE+"-明细.csv")).read_bytes())
    payload=json.dumps(dict(stamp=stamp,rows=rows,resize=resize,store=store,csv=csv64),
                       ensure_ascii=False,allow_nan=False,separators=(",",":")).encode("utf8")
    data=gzip.compress(payload,compresslevel=4,mtime=0)
    (root/"report.json.gz").write_bytes(data)
    (dest/(TITLE+".html")).write_bytes(render(data))
    print("scenes",len(rows),"images",len(rows)*2,"shapes",len(store),"gzip",len(data))


if __name__=="__main__":
    export(*map(Path,sys.argv[1:3]))
