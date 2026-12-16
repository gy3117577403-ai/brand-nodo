"""Multi-part test orders against an isolated backup. Never save to a developer workspace."""
from copy import deepcopy
from decimal import Decimal
from pathlib import Path
import sqlite3
import sys
import uuid

from fixtures import bom, compose, load, open_backup, save, sizes, standards
from workspace_common import Problem
import ae_fastening as fastening
import matrix as mx

GROUPS = [
    ("locks", "锁具、锁杆与资料盒", "A3 螺钉"),
    ("inner", "内门、立柱与接地", "内门 接地 A4 螺钉"),
    ("controls", "限位、提升与行程开关", "限位 提升 开关"),
    ("lights", "照明与支承", "短灯 灯轨"),
    ("inside", "安装条、扩展轨与横装件", "安装条 轨道 横装"),
    ("vent", "风机滤网与资料盒", "A4 螺钉 通风"),
    ("outside", "外装与壁挂固定", "壁挂"),
    ("base", "进线板与底部组件", "底孔"),
]
ORDERS = [
    ("L1","小型标准柜","标配"),
    ("L3","壁挂通风柜","壁挂 A4 螺钉 通风"),
    ("R4","锁杆与柜内支承","A3 螺钉 安装条 轨道"),
    ("L5","内门照明柜 · 原方案","内门 接地 限位 开关 短灯"),
    ("D3","双门双锁密封","双锁 壁挂"),
    ("D5","双门综合柜","壁挂 A4 螺钉 通风 轨道 短灯 限位 开关 凸台"),
]
CODES = {"A3":"JN-ATT-010","A4":"FJ.A4","内门":mx.INNER[0],"壁挂":mx.fix.WALL[0],
         "底座":"FJ.AE.DZ.500.100.250","底盖":"FJ.AE.DZ.600.100.350.03","吊环":mx.fix.RING,
         "横装":"FJ.AE.1UMB","安装条":"FJ.AE.AZT.477","防雨顶":"FJ.AE.FJD1.600.300",
         "焊接顶":"FJ.FYD.400.250","灯架":"FJ.AE.DZJ.400.60","铰链管":"30209000002"}
RAIL = "FJ.AE.KZG."


def extras(key, name, actions):
    if key.startswith("D"):
        if name=="inner":
            return None
    else:
        if name=="base":
            actions="底座 底盖 凸台"
        if name=="outside":
            actions+=" 吊环" if key[1] in "123" else " 防雨顶"
    if name=="locks":
        actions=("大锁 " if key[1] in "123" else "")+actions
    if name=="inside" and key[1]=="1":
        actions="安装条 横装"
    return actions


def make_steps(spec, state, token, ids):
    keys = {r["code"]:r["id"] for r in mx.by_id(state).values()}
    if token in CODES or token=="轨道":
        code = CODES.get(token) or RAIL+str(max((v for v in (187,227,277,327) if v<=spec["depth"]-23),default=187))
        return dict(type="add",id=ids[code],qty={"壁挂":4,"吊环":2}.get(token,1))
    if token=="大锁":
        return dict(type="replace",id=keys[mx.LOCKS[0]],target=ids[mx.LOCKS[1]],qty=1)
    if token.startswith("去"):
        return dict(type="remove",id=keys[CODES[token[1:]]])
    settings=deepcopy(state["linkage"]["settings"])
    fixing=settings.setdefault("fixing",deepcopy(mx.fix.DEFAULT))
    core=fixing.setdefault("structure",deepcopy(mx.structure.DEFAULT))
    panel=False
    if token in ("螺钉","接地","种焊"):
        boxes=[dict(b["option"],mode="screw" if token=="螺钉" else "weld") for b in state["structurePlan"]["fastening"]["boxes"]]
        core["fastening"]=dict(fastening.DEFAULT,mark="AE04.600.800.02" in keys,boxes=boxes)
    elif token in ("居中轨","锁侧轨","解锁轨"):
        code=next(k for k in keys if k.startswith(RAIL))
        side="right" if spec["hinge"]=="right" else "left"
        if token!="居中轨":
            side="left" if side=="right" else "right"
        fixing["interior"]={code:[dict(face=side,across=50 if token=="解锁轨" else 0,along=0,pair=0)]}
    elif token in ("灯轨","短灯","原灯","提升","开关","限位"):
        t={"灯轨":"rail","短灯":"light","原灯":"original","提升":"lift","开关":"sensor","限位":"stop"}[token]
        conf=next(steps[0]["settings"]["fixing"]["structure"]["controls"] for k,_,steps in mx.special(spec) if k==t)
        val=core.setdefault("controls",conf)
        if t in ("lift","sensor","stop"):
            for leaf in val["leaves"]:
                leaf[t]=True
        else:
            val["light"]=conf["light"]
    elif token in ("底孔","凸台","双锁"):
        kind={"底孔":"floor0","凸台":"floor24","双锁":"MS813"}[token]
        key="panels" if kind=="MS813" else "entry"
        core[key]=next(steps[0]["settings"]["fixing"]["structure"][key] for k,_,steps in mx.special(spec) if k==kind)
        panel=key=="panels"
    elif token in ("通风","侧风","移孔","撤孔","叠孔"):
        p=core.setdefault("panels",deepcopy(mx.panels.DEFAULT))
        if token=="撤孔":
            p["vents"]=[]
        elif token=="移孔":
            p["vents"][0]["z"]=75
        else:
            face=("right" if spec["hinge"]=="right" else "left") if token=="侧风" else "door_right" if spec["door"]=="double" else "door"
            p["vents"].append(dict(model=0,face=face,x=50,z=50 if token=="侧风" else 25,cut=True,kit="pair",bore=6))
    else:
        raise ValueError(token)
    return dict(type="linkage",id=spec["model"],settings=settings,panelLock=panel)


def price_check(q, items):
    for r in mx.by_id(q).values():
        old=items[r["id"]].get("price")
        assert r["quantity"]==r["perUnit"]*q["units"]
        assert (r.get("price") is None and old is None) or Decimal(str(r["price"]))==Decimal(str(old))
    if q["missing"]:
        assert q["total"] is None


def round_trip(tmp, spec, steps, sheet, name):
    key=str(uuid.uuid4())
    data=dict(document=key,revision=0,title=name,units=1,spec=spec,steps=steps)
    args=tmp,"nodo","trial","trial"
    now="2026-12-17T00:00:00Z"
    preview=bom.configure(*args,data,True,now)
    assert mx.digest(preview)==mx.digest(sheet)
    with tmp:
        tmp.execute("BEGIN IMMEDIATE")
        final=bom.configure(*args,dict(data,check=preview["check"]),True,now,True)
    opened=bom.read(tmp,"nodo","trial",dict(id=[key],revision=["1"]),True)
    assert opened==final and mx.digest(opened)==mx.digest(sheet)


def make_case(db,tmp,items,ids,base,spec,tag,name,actions,key,movement=None,setup=None,save_all=False):
    steps=[]
    stock=state=compose(db,spec,steps)
    trace=[]
    for token in actions.split():
        if token!="标配":
            steps.append(make_steps(spec,state,token,ids))
            state=compose(db,spec,steps)
        price_check(state,items)
        trace.append([token,len(state["rows"]),len(state["warnings"])])
    if setup:
        settings=deepcopy(state["linkage"]["settings"])
        setup(settings["fixing"])
        steps.append(dict(type="linkage",id=spec["model"],settings=settings))
        state=compose(db,spec,steps)
        price_check(state,items)
        trace.append([name,len(state["rows"]),len(state["warnings"])])
    if tag in ("resize","reverse") and key.removeprefix("B").startswith("R"):
        origin=base[0]+str(int(base[1])%5+1) if tag=="resize" else ("R" if base[0]=="L" else "L")+base[1]
        source=dict(sizes())[origin]
        alt=compose(db,source,[])
        steps=[]
        for token in actions.split():
            steps.append(dict(make_steps(source,alt,token,ids),spec=source))
            alt=compose(db,source,steps)
            price_check(alt,items)
        state=compose(db,spec,steps)
        price_check(state,items)
        assert state["spec"]==stock["spec"]
        for q in [alt,state]:
            feature=q["structurePlan"]["panels"]
            assert len(feature["groups"])==1
            h=q["spec"]["height"]-6
            assert abs(feature["groups"][0]["at"][1]-.75*h)<.01
            assert len(q["structurePlan"]["fastening"]["boxes"])==1
        trace.append([origin+" → "+base,len(state["rows"]),len(state["warnings"])])
    if movement:
        original=steps.copy()
        for candidate in movement:
            before=[(r["id"],r["quantity"],r.get("price")) for r in state["rows"]]
            steps.append(dict(type="linkage",id=spec["model"],settings=candidate["settings"]))
            state=compose(db,spec,steps)
            assert before==[(r["id"],r["quantity"],r.get("price")) for r in state["rows"]]
            price_check(state,items)
            trace.append([candidate["label"],len(state["rows"]),len(state["warnings"])])
        # The editor groups successive suggestions into one undoable step.
        steps=original+[steps[-1]]
        assert mx.digest(compose(db,spec,steps))==mx.digest(state)
    if "去A4" in actions:
        assert not state["structurePlan"].get("fastening",{}).get("boxes")
    if "撤孔" in actions:
        assert not state["structurePlan"]["panels"]["groups"]
    reset=compose(db,spec,steps+[dict(type="reset")])
    assert mx.digest(reset)==mx.digest(stock),"重置不一致"
    saved=(save_all or key.startswith("O")) and not state["warnings"]
    if saved:
        round_trip(tmp,spec,steps,state,name)
    elif state["warnings"]:
        try:
            round_trip(tmp,spec,steps,state,name)
        except Problem as error:
            assert "冲突" in str(error)
        else:
            raise AssertionError("有冲突的清单仍可保存")
    targets=[r["id"] for r in mx.by_id(state).values() if r["code"]!="30209000001"]
    return dict(id=key,base=base,phase="combo",item="combo-"+tag,code=tag,name=name,spec=spec,
                trace=trace,saved=saved,restored=True,plan=mx.snapshot(state),note=actions,targetIds=targets,
                baseline=mx.digest(stock),moved=[c["label"] for c in movement or []],warnings=state["warnings"])


def cases():
    for tag,title,actions in GROUPS:
        for k in dict(sizes()):
            doing=extras(k,tag,actions)
            if doing:
                yield "C",k,tag,title,doing
    for n,(k,title,actions) in enumerate(ORDERS):
        yield "O",k,"order"+str(n+1),title,actions
    for k in dict(sizes()):
        if k[1]!="1":
            yield "V",k,"railvent","侧板通风避开扩展轨","轨道 侧风"
        yield "V",k,"change","移孔与拆件","A4 螺钉 通风 移孔 去A4"
        yield "V",k,"drop","撤销孔组","A4 种焊 通风 撤孔"
        yield "V",k,"double","同位孔组避让","通风 叠孔"
    yield "O","L5","variant","内门照明柜 · 分开试装","内门 接地 短灯"
    for k in dict(sizes()):
        if k[1] in "234":
            yield "V",k,"hinge","居中轨避让铰链","轨道 居中轨"
        if k[0]!="D":
            yield "V",k,"long","原长灯与短灯","原灯"
    for i in range(1,6):
        yield "V","D"+str(i),"long","原长灯与短灯","原灯"
    for k in ("L2","L3","R2","R3"):
        yield "V",k,"latch","锁侧扩展轨 · 关门","轨道 锁侧轨"
        yield "V",k,"release","锁侧扩展轨 · 解锁","轨道 解锁轨"
    for k in dict(sizes()):
        yield "R",k,"resize","保留选配与位置改尺寸","壁挂 A4 螺钉 通风 移孔"


def generate(backup, out, only):
    db=open_backup(backup)
    tmp=sqlite3.connect(":memory:")
    tmp.row_factory=sqlite3.Row
    db.backup(tmp)
    items=standards.inventory(db,"nodo")
    info=mx.catalog.catalog(db,"nodo")
    ids={v["code"]:i for i,v in items.items() if v["specification"]!="不锈钢配置"
         and any(standards.available(v,m,info) for m in ("AE-101","AE-202"))}
    numbers={}
    all_keys=[]
    before=[]
    errors=[]
    specs=dict(sizes())
    moves=load(out/"moves.json") if (out/"moves.json").is_file() else {}
    for group,k,tag,title,actions in cases():
        numbers[group]=n=numbers.get(group,0)+1
        key=group+str(n).zfill(3)
        all_keys.append(key)
        if only and key not in only:
            continue
        try:
            case=make_case(db,tmp,items,ids,k,specs[k],tag,title,actions,key,moves.get(key))
            save(out/"cases"/(key+".json"),case)
            if key in moves:
                first=make_case(db,tmp,items,ids,k,specs[k],tag,title,actions,"B"+key)
                assert first["warnings"],"未发现需要避让的初始条件"
                assert first["baseline"]==case["baseline"]
                save(out/"cases"/("B"+key+".json"),first)
                before.append("B"+key)
        except Exception as e:
            import traceback
            errors.append([key,k,tag,str(e),traceback.format_exc()])
    save(out/"combo.json",all_keys)
    if not only:
        save(out/"originals.json",before)
    save(out/"errors.json",errors)
    print(numbers,len(errors))
    if errors:
        print(errors[0][-1])
        raise SystemExit(1)


if __name__=="__main__":
    generate(Path(sys.argv[1]),Path(sys.argv[2]),set(sys.argv[3:]))
