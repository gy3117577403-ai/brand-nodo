"""AE door matrix. Work only with an archived database and isolated in-memory orders."""
from copy import deepcopy
from pathlib import Path
import sqlite3
import sys
from combinations import make_case, mx
from fixtures import load, save, sizes, open_backup, standards

BOTH = "内门 接地 限位 开关 短灯"


def matrix():
    for i,(base,s) in enumerate(sizes(),1):
        yield f"C{i:03}",base,"stock","基柜门控回归","限位 开关 短灯",{}
    for i,(base,s) in enumerate(list(sizes())[:10],1):
        if base[1] in "12":
            yield f"V{i:03}",base,"small","四窗内门尺寸保护",BOTH,{}
    for i,base in enumerate(("L3","L4","L5","R3","R4","R5"),1):
        same="left" if base[0]=="L" else "right"
        other="left" if same=="right" else "right"
        for j,(code,name,actions,options) in enumerate([
                ("together","同向 · 内门照明柜",BOTH,{}),
                ("opposite","反向 · 内门照明柜",BOTH,dict(hand=other)),
                ("deeper","内门进深 100",BOTH,dict(recess=100)),
                ("shallower","内门进深 65",BOTH,dict(recess=65)),
                ("switch","仅配开关及照明","内门 接地 开关 短灯",{}),
                ("stop","仅配限位器","内门 接地 限位",{}),
                ("side","侧装开关 · 调整前后","内门 接地 开关 短灯",dict(fit="side",sense=106)),
        ]):
            key="O004" if base=="L5" and j==0 else f"R{j+1}{i:02}"
            yield key,base,code,name,actions,dict(dict(hand=same),**options)
    for i,(code,name,options) in enumerate([
        ("pinned","手动锁定原位置",dict(pinSwitch=True,pinStop=True)),
        ("over","压入超过行程",dict(press=5)),
        ("miss","关门未触发",dict(press=.5)),
        ("low","外门限位 60°",dict(angle=60,low=True,fit="bridge",sense=234)),
        ("deep","100 mm 进深 · 原开关锁定",dict(recess=100,pinSwitch=True)),
        ("angle","外门限位 90°",dict(angle=90,low=True,fit="bridge",sense=234)),
        ("axis","轴距及轴深偏移",dict(axis=6,pivotShift=2)),
        ("move","手动触片与限位臂",dict(low=True,fit="bridge",sense=196,offsetY=6,pinSwitch=True)),
        ("reverse","换向 · 100 mm 进深",dict(hand="right",recess=100)),
        ("follow","进深改为 120 · 复核定位",dict(low=True,fit="bridge",sense=234,recess=120)),
        ("replay","手动位置保护 · 可用",dict(low=True,fit="bridge",sense=260,pinSwitch=True)),
        ("stopheight","导向座高度越界",dict(low=True,guideDrop=28,fit="bridge",sense=234,pinStop=True)),
        ("lower","最低可开角边界",dict(low=True,angle=93,fit="bridge",sense=234)),
    ],1):
        yield f"V1{i:02}","L5",code,name,BOTH,options


def configure(values):
    def setup(f):
        args = deepcopy(values)
        f["innerDoor"]=dict(mx.inner.DEFAULT,hand=args.pop("hand","left"),recess=args.pop("recess",80),
                            axis=args.pop("axis",5),pivot=args.pop("pivotShift",0))
        f["structure"]["controls"]["leaves"][0].update(args)
    return setup


def generate(backup,root,keys):
    db=open_backup(backup)
    mem=sqlite3.connect(":memory:")
    mem.row_factory=sqlite3.Row
    db.backup(mem)
    info=mx.catalog.catalog(db,"nodo")
    items=standards.inventory(db,"nodo")
    ids={v["code"]:i for i,v in items.items() if v["specification"]!="不锈钢配置"
         and any(standards.available(v,m,info) for m in ("AE-101","AE-202"))}
    configs=dict(sizes())
    moves=load(root/"moves.json") if (root/"moves.json").exists() else {}
    targets,originals=[],[]
    for key,base,code,name,actions,options in matrix():
        targets.append(key)
        if keys and key not in keys:
            continue
        for before in ([False, True] if key in moves else [False]):
            index=("B" if before else "")+key
            case=make_case(db,mem,items,ids,base,configs[base],code,name,actions,index,
                           [] if before else moves.get(key),configure(options) if options else None)
            case["motion"]=True
            if before:
                assert case["warnings"]
                originals.append(index)
            save(root/"cases"/(index+".json"),case)
    if not keys:
        save(root/"combo.json",targets)
        save(root/"originals.json",originals)
    print(len(targets),"door cases",len(originals),"before adjustment")


if __name__=="__main__":
    generate(Path(sys.argv[1]),Path(sys.argv[2]),set(sys.argv[3:]))
