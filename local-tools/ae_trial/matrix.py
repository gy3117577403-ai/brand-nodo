"""Exercise the same BOM commands as the workbench, against a read-only development backup."""
from copy import deepcopy
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import sys

from fixtures import compose, load, open_backup, save, sizes, standards
import ae_controls as controls
import ae_entry as entry
import ae_fixings as fix
import ae_inner_door as inner
import ae_panels as panels
import ae_structure as structure
import price_library
import material_catalog as catalog
import material_fittings as fittings

LOCKS = ("30102000002", "30104000002")
RODS = ("30199000155", "30199000156")
INNER = tuple(inner.CODES.values())
MESH_FIELDS = ("id","name","kind","code","version","modelCode","asset","specification","targets","selectable")
PLAN = ("spec","rows","structurePlan","fixingPlan","hingePlan","lockPlan","linkage","warnings","total","known")
REFS = {"2519.000","JN-ATT-009-LIMIT","FJ.JP.XCZJ.30","JN-ATT-009-LIGHT"}


def snapshot(sheet):
    return {k:sheet[k] for k in PLAN if k in sheet}


def digest(sheet):
    return sha256(json.dumps(snapshot(sheet),sort_keys=True,ensure_ascii=False).encode()).hexdigest()


def by_id(sheet):
    return {x["id"]:x for x in sheet["rows"] if not x["depth"]}


def link(spec, *, panelLock=False, **parts):
    return dict(type="linkage", spec=spec, panelLock=panelLock, settings=dict(
        fixing=dict(fix.DEFAULT,structure=dict(structure.DEFAULT,**parts))))


def choose_in_db(db, items, rec, spec, lift=0):
    code=rec["code"]
    item=rec["id"]
    # Start with the real standards. Suppress the automatic lifting pair when testing unrelated options.
    stock=compose(db,spec,[])
    std=by_id(stock)
    keys={r["code"]:r["id"] for r in std.values()}
    def get(k):
        return next(x["id"] for x in items.values() if x["code"]==k and
                    (not x["standard"]["rules"] or x["standard"]["rules"][0]["variant"] in ("",spec["material"])))
    def add(k,n=1):
        return dict(type="add",id=get(k),qty=n)
    def remove(i):
        return dict(type="remove",id=i)
    def replace(k):
        return dict(type="replace",id=next(keys[c] for c in LOCKS if c in keys),target=get(k),qty=1)
    before=[]
    if fix.RING in keys and code not in (fix.RING,fix.PLATE):
        before.append(remove(keys[fix.RING]))
    note="选配"
    if code in INNER:
        before.extend(add(k) for k in INNER if k!=code)
        note="内门配套"
    if code=="FJ.AE.DZ.600.100.350.03":
        before.append(add("FJ.AE.DZ.500.100.250"))
        note="先装底座"
    if code in RODS and LOCKS[1] not in keys:
        before.append(replace(LOCKS[1]))
        note="随 MS821"
    if code==fix.PLATE and fix.RING not in keys:
        before.append(add(fix.RING,2))
        note="随吊环"
    initial=compose(db,spec,before) if before else stock
    active=by_id(initial)
    if item in active:
        # Explicitly remove and reselect the same standard/follower at its own tier.
        minus=before+[remove(item)]
        removed=compose(db,spec,minus)
        assert item not in by_id(removed), "移除标配失败"
        keys_added=set(removed["edits"])-set(initial["edits"])
        assert len(keys_added)==1, "标配恢复缺少唯一调整项"
        steps=minus+[dict(type="restore",id=keys_added.pop())]
        if note=="选配":
            note="标配重装"
    elif code in LOCKS:
        steps=before+[replace(code)]
        note="替换门锁"
    else:
        count=4 if code in fix.WALL else 2 if code==fix.RING else 1
        steps=before+[add(code,count)]
    if lift:
        steps.append(dict(type="linkage",id=spec["model"],settings=dict(lift=lift)))
        note += " · 锁轴上移 "+str(lift)+" mm"
    sheet=compose(db,spec,steps)
    row=by_id(sheet).get(item)
    assert row and row["perUnit"]>0 and row["quantity"]==row["perUnit"],"清单缺项"
    check_price=all((r.get("price") is None and items[r["id"]].get("price") is None) or
                    Decimal(str(r["price"]))==Decimal(str(items[r["id"]]["price"]))
                    for r in by_id(sheet).values())
    assert check_price,"未沿用原价档"
    minus=compose(db,spec,steps+[remove(item)])
    assert item not in by_id(minus),"物料删除后残留"
    reset=compose(db,spec,steps+[remove(item),dict(type="reset")])
    assert digest(reset)==digest(stock),"恢复后基础清单或孔位发生变化"
    return snapshot(sheet),note,stock,steps


def special(spec):
    dual=spec["model"]=="AE-202"
    for key,name in (("stop","门限位器 2519.000"),("lift","门提升器"),("sensor","行程开关"),
                     ("light","短灯与支座"),("original","原长灯 987"),("strip","灯具与安装条"),("rail","灯具与扩展轨")):
        leaf=dict(controls.PROFILE["leaf"])
        is_leaf=key in ("stop","lift","sensor")
        if is_leaf:
            leaf[key]=True
        lamp=dict(controls.PROFILE["light"],enabled=not is_leaf,original=key=="original",
                  mount=key if key in ("strip","rail") else "weld")
        conf=dict(leaves=[leaf.copy() for _ in range(2 if dual else 1)],light=lamp,mark=True)
        yield key,name,[link(spec,controls=conf)]
    for kind in ("MS705","MS713-C","MS830","MS813"):
        two=kind=="MS813"
        edge=(38 if kind=="MS713-C" else 36) if dual else 58
        lock=dict(panels.DEFAULT["lock"],kind=kind,count=2 if two else 1,top=75 if two else 50,
                  edge=(40 if dual else 52.5) if two else edge)
        if kind=="MS830":
            lock["drive"]=panels.RULE["transmission"]
        yield kind,kind+(" 双锁" if two else " 传动" if kind=="MS830" else ""),[
            link(spec,panelLock=True,panels=dict(panels.DEFAULT,lock=lock))]
    for i,t in enumerate(panels.RULE["vents"]):
        v=dict(model=i,face="door",x=50,z=50,kit="pair" if t["fan"] else "filter",cut=True,bore=t["bore"])
        yield "vent"+str(i),t["name"]+(" 风机滤网" if t["fan"] else " 滤网"),[link(spec,panels=dict(panels.DEFAULT,vents=[v]))]
    for boss in (0,24):
        n=2 if dual else 1
        rear=min(60,max(16,(spec["depth"]-116)/2))
        piece=dict(entry.PROFILE["plate"],rear=rear,front=rear+20,boss=boss,inner=20 if dual else 80)
        yield "floor"+str(boss),"凸台底盖" if boss else "底部进线板",[
            link(spec,entry=dict(plates=[piece.copy() for _ in range(n)],sync=True,cut=True))]
    yield "brace","门板弯角件",[link(spec,panels=deepcopy(panels.DEFAULT))]


def export(backup, out, phase, limit=None):
    db=open_backup(backup)
    info=catalog.catalog(db,"nodo")
    items=standards.inventory(db,"nodo")
    rules=fittings.latest(db,"nodo")
    live=[x for x in items.values() if any(standards.available(x,k,info) for k in ("AE-101","AE-202"))]
    pending=sorted(live,key=lambda x:(x["kind"],x["code"],x["specification"]))
    records={}
    sources=(backup/"original",backup/"workspace.sqlite3.models")
    (out/"mesh").mkdir(exist_ok=True)
    for x in live:
        rec={k:x[k] for k in MESH_FIELDS}
        rec["meshUrl"]=bool(x.get("mesh"))
        rec["fitting"]=rules.get((x["id"],x["version"]),fittings.defaults(x))
        records[x["id"]]=rec
    for row in db.execute("SELECT metadata FROM price_catalog WHERE company='nodo' AND archived=0"):
        x=json.loads(row[0])
        if x["code"] in REFS and x.get("mesh") and x.get("modelCode")==x["code"]:
            records[x["code"]]={k:x.get(k) for k in MESH_FIELDS}
    for x in records.values():
        original=price_library.asset_path(sources,x["asset"],"mesh")
        if not original:
            raise ValueError("Missing mesh for "+x["code"])
        data=original.read_bytes()
        (out/"mesh"/original.name).write_bytes(data)
        x["sha256"]=sha256(data).hexdigest()
    save(out/"catalog.json",records)
    if phase=="catalog":
        return
    dims=dict(sizes())
    jobs=[]
    if phase=="extra":
        for name,spec in dims.items():
            for code,title,steps in special(spec):
                jobs.append((name,dict(id=code,code=code,name=title,kind=phase),spec,steps))
    else:
        for rec in pending:
            if rec["kind"]!=phase:
                continue
            for name,s in dims.items():
                if not standards.available(rec,s["model"],info):
                    continue
                if rec["specification"]=="不锈钢配置":
                    s=dict(s,material="stainless")
                jobs.append((name,rec,s,None))
    index=[]
    for i,(name,rec,spec,cmds) in enumerate(jobs,1):
        key={"accessory":"A","auxiliary":"P","extra":"X"}[phase]+str(i).zfill(3)
        if limit and key not in limit:
            continue
        title=rec["name"]+(" · "+rec["specification"].removesuffix("配置") if rec.get("specification") in ("普钢配置","不锈钢配置") else "")
        data=dict(id=key,base=name,item=rec["id"],code=rec["code"],name=title,phase=phase,spec=spec)
        try:
            if cmds is None:
                plan,note,stock,_=choose_in_db(db,items,rec,spec)
            else:
                stock=compose(db,spec,[])
                steps=[dict(type="remove",id=r["id"]) for r in stock["rows"] if r["code"]==fix.RING]+cmds
                plan=snapshot(compose(db,spec,steps))
                reset=compose(db,spec,steps+[dict(type="reset")])
                assert digest(reset)==digest(stock),"联动设置恢复不完整"
                note="专项"
            name_base=name+"-"+spec["material"]
            save(out/"standard"/(name_base+".json"),snapshot(stock))
            data.update(note=note,restored=True,baseline=digest(stock),plan=plan)
        except Exception as exc:
            data["error"]=type(exc).__name__+" · "+str(exc)
            print(key,title,data["error"][:120],flush=True)
        save(out/"cases"/(key+".json"),data)
        index.append(key)
    if not limit:
        save(out/(phase+".json"),index)
    print(phase,len(index),flush=True)


if __name__=="__main__":
    backup,out=map(Path,sys.argv[1:3])
    export(backup.resolve(strict=True),out.resolve(strict=True),sys.argv[3],set(sys.argv[4:]))
