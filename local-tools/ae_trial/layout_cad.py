"""Confirm only isolated test copies. Compare actual cut centres with both box patterns."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
import sys

from bases import build
from check_linked import solid
from fixtures import load, save, sizes, open_backup
from pairs import HINGES, catalogue, make, price_check
import ae_fixings
import ae_hinges
import ae_lockcuts


def generate(backup,root,legacy,execute):
    db=open_backup(backup)
    items,_=catalogue(db)
    work=[]
    prior=load(root/"prior.json")
    cases=["C"+b+"-04" for b,_ in sizes()]
    for base in ("L3","L4","L5","R3","R4","R5"):
        cases.extend(["C"+base+"-10",next(k for k,r in prior.items() if r["base"]==base and "扩展轨" in r["name"])])
    summary={}
    for key in cases:
        data=load(root/"cases"/("A0"+key+".json"))
        base=data["base"]
        plan=data["plan"]
        fixing=deepcopy(plan["linkage"]["settings"]["fixing"])
        core=plan["structurePlan"]
        for kind in ("fastening","controls"):
            if core.get(kind,{}).get("check"):
                assert core[kind]["pending"]
                fixing["structure"][kind]["approved"]=core[kind]["check"]
        sheet=make(db,data["spec"],data["steps"],fixing_settings=fixing)
        assert not sheet["warnings"], (key,sheet["warnings"])
        price_check(sheet,items)
        raw=load(root/"base"/base/"request.json")
        params=raw["parameters"]
        for name in ("hingeMachining","structureMachining"):
            params.pop(name,None)
        ae_lockcuts.apply(raw,sheet,{},managed=True)
        ae_hinges.apply(raw,sheet,HINGES)
        ae_fixings.apply(raw,sheet,fixing)
        linked=core["fastening"]["holes"]
        points=[p for box in core["fastening"]["boxes"] for p in box["points"]]
        assert len(points)==len(linked)==len(params["holes"])==(8 if key.endswith("-04") else 0)
        def coords(p):
            return (p["face"],p["u"],p["v"])
        assert sorted(map(coords,points))==sorted(map(coords,params["holes"]))
        marks=core.get("controls",{}).get("marks",[])
        assert [[m["u"],m["v"]] for m in marks]==params["structureMachining"].get("topMarks",[])
        folder=root/"layout-cad"/key
        summary[key]=dict(base=base,through=len(points),marks=len(marks),centres=list(map(coords,points)))
        work.append((key,folder,legacy,raw))
    if not execute:
        return
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(build,work))
    for key,folder,_,raw in work:
        parts={p["id"]:p for p in load(folder/"cabinet.json")["parts"]}
        found=[h for p in parts.values() for h in p.get("holes",[])]
        assert len(found)==summary[key]["through"] and sorted(map(coords,found))==sorted(summary[key]["centres"])
        for hole in found:
            x,_,z=hole["worldCenter"]
            assert hole["cutStatus"]=="through" and hole["removedVolume"]>0 and not solid(parts[hole["face"]],x,z)
        summary[key]["valid"]=len(parts)
    save(root/"layout-cad.json",summary)
    print("CAD",len(summary),"through",sum(v["through"] for v in summary.values()))


if __name__=="__main__":
    generate(*[Path(a).resolve(strict=True) for a in sys.argv[1:4]],"--cad" in sys.argv)
