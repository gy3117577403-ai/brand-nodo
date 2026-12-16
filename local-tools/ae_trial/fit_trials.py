"""Six AE whole-cabinet families, plus reversible changes and intentional blocks."""
from pathlib import Path
import sqlite3
import sys
from combinations import make_case, mx
from fixtures import load, save, sizes, open_backup, standards


def matrix():
    for i,(base,spec) in enumerate(sizes(),1):
        dual=base.startswith("D")
        small=base[1] in "123"
        if not dual:
            yield "A01"+base,base,"A01","内门、资料盒与门控","内门 接地 A4 螺钉 开关 限位",dict(hand=spec["hinge"])
            yield "A03"+base,base,"A03","吊环、加强板与照明门控",("吊环 " if small else "")+"短灯 限位 开关",{}
            yield "A04"+base,base,"A04","底座、进线、凸台底盖与安装板","底座 底盖 凸台",{}
            yield f"R1{i:02}",base,"reverse","换铰链方向 · 保留孔组","A4 螺钉 通风 移孔",{}
        else:
            yield "A02"+base,base,"A02","大锁、双杆、密封胶与弯角件","大锁" if small else "标配",{}
            yield "A06"+base,base,"A06","双锁、锁扣、提升器与限位","双锁 提升 限位",dict(keeper=15)
            yield "V01"+base,base,"double","双进线、凸台与安装板 · 无单门底座","凸台",{}
            yield "V02"+base,base,"lighting","双门灯与门控 · 无单门吊环","短灯 限位 开关",{}
        yield "A05"+base,base,"A05","风机滤网、资料盒、扩展轨与安装条","A4 螺钉 通风 安装条 轨道",{}
        yield f"R2{i:02}",base,"resize","带选配改尺寸 · 保留孔组","A4 螺钉 通风 移孔",{}
        yield "V03"+base,base,"remove","移动孔组再移除资料盒","A4 螺钉 通风 移孔 去A4",{}
        yield "V04"+base,base,"drop","保留资料盒焊点 · 撤销通风孔","A4 种焊 通风 撤孔",{}
    yield "O004","L5","repeat","O004 原组合回归","内门 接地 限位 开关 短灯",dict(hand="left")
    yield "O005","R5","repeat","O004 镜像加 A3","内门 接地 A3 螺钉 限位 开关 短灯",dict(hand="right")
    yield "O006","L5","pinned","手动锁定限位与开关","内门 接地 限位 开关",dict(hand="left",pinned=True)
    yield "O007","L5","roof","保留原选择 · 阻止吊环叠装防雨顶","防雨顶",{}
    yield "O008","L5","swap","确认换装顶盖 · 同步移除吊环与加强板","去吊环 防雨顶",{}
    yield "O009","R3","swap","确认换装吊环 · 恢复加强板","防雨顶 去防雨顶 吊环",{}
    yield "O010","D5","short","过短中缝锁扣 · 禁止出孔","双锁 提升 限位",dict(keeper=1)
    yield "O011","R3","vent","重叠风口 · 整组避让","通风 叠孔",{}
    yield "O012","L3","swing","锁侧轨 · 关门动态检查","轨道 锁侧轨",{}
    yield "O013","R3","swing","锁侧轨 · 解锁行程","轨道 解锁轨",{}
    yield "O014","R5","shallow","内门浅装 · 检查资料盒","内门 接地 A4 螺钉 开关 限位",dict(hand="right",recess=65)
    yield "O015","L5","sweep","外门限位过早 · 四窗内门","内门 接地 A4 螺钉 开关 限位",dict(hand="left",angle=60,pinned=True,low=True)
    for i,base in enumerate(["L2","R2","D2","L3","R3","D3"],16):
        yield f"O{i:03}",base,"fan","9804 侧风机与安装板折边","侧风",dict(fan=3)


def configure(values):
    def setup(f):
        core=f["structure"]
        if "hand" in values:
            f["innerDoor"]=dict(mx.inner.DEFAULT,hand=values["hand"],recess=values.get("recess",80),axis=5,pivot=0)
            leaf=core["controls"]["leaves"][0]
            if values.get("pinned"):
                leaf.update(pinSwitch=True,pinStop=True)
            if "angle" in values:
                leaf.update(angle=values["angle"],low=True,fit="bridge",sense=234)
        if "keeper" in values:
            core["panels"]["lock"]["keeper"]=values["keeper"]
        if "fan" in values:
            core["fold"]=2
            v=values["fan"]
            core["panels"]["vents"][0].update(model=v,bore=mx.panels.RULE["vents"][v]["bore"])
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
                           [] if before else moves.get(key),configure(options) if options else None,save_all=True)
            case["motion"]=bool(case["plan"]["structurePlan"].get("controls"))
            case["survey"]=True
            if before:
                assert case["warnings"]
                originals.append(index)
            save(root/"cases"/(index+".json"),case)
    if not keys:
        save(root/"combo.json",targets)
        save(root/"originals.json",originals)
    print(len(targets),"whole cabinet trials",len(originals),"before adjustment")


if __name__=="__main__":
    generate(Path(sys.argv[1]),Path(sys.argv[2]),set(sys.argv[3:]))
