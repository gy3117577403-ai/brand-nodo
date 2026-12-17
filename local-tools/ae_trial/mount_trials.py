"""Isolated parametric CAD checks for all 15 AE configurations, using a read-only backup."""
from concurrent.futures import ThreadPoolExecutor
import math
from pathlib import Path
import sys

from fixtures import compose, sizes, open_backup, load, save
import ae_structure
import ae_hinges
from bases import build


def job(db, out, legacy, key, spec):
    i = int(key[1])
    mode = dict(width=spec["width"]-125, height=spec["height"]-145, anchor=(i*2)%9, dx=40, dz=30, count=0)
    if i == 1:
        mode.update(anchor=0, stations=[[22.5,10,0],[25,12,1],[315,15,0],[323,10,1]])
    if i == 2:
        mode.update(margins=[35,45,65,55], count=6)
    if i == 3:
        mode.update(width=0,height=0,anchor=4,dx=-8,dz=5)
    if i == 4:
        mode.update(count=4)
    if i == 5:
        mode.update(height=270,anchor=8,dx=75,dz=52)
    cfg = ae_structure.options(dict(ae_structure.DEFAULT, mounting=mode))
    sheet = compose(db,spec,[])
    sheet["hingePlan"] = ae_hinges.plan(sheet,dict(sides="installed",hingeTop=57.5,hingeBottom=57.5))
    dual = key.startswith("D")
    params = dict(width=spec["width"],height=spec["height"],depth=spec["depth"],revision="V01",
                  configuration=dict(kind=spec["door"],version=2,seam=5,
                                     templateId="AE-DOUBLE-02" if dual else "AE-SINGLE-02"),
                  holes=[dict(id=f"H{j}",face="mount",type="circle",diameter=d,u=u,v=v,anchor="left",anchorV="bottom")
                         for j,(u,v,d) in enumerate([(58,61,1.5),(73,87,1.5),(115,66,8)],1)],
                  accessories=[],materials={"body":{"category":"galvanized","grade":"SECC"}},thickness={"body":1.5})
    data = dict(operation="preview",quantity=1,assembly=[],parameters=params,sheetStock={},doorHinge="" if dual else spec["hinge"])
    ae_hinges.apply(data,sheet)
    ae_structure.apply(data,sheet,dict(structure=cfg),False)
    return key,out/"mount"/key,legacy,data


def run(task):
    key,folder,_,data = task
    build(task)
    core = data["structurePlan"]
    mesh = load(folder/"cabinet.json")
    face = next(f for f in mesh["faces"] if f["id"]=="mount")
    plate = next(p for p in mesh["parts"] if p["id"]=="mount")
    assert [face["width"],face["height"]] == [core["width"],core["height"]]
    right = key.startswith("R")
    assert face["origin"][::2] == [core["origin"][0]+(core["width"] if right else 0),core["origin"][1]]
    for i,(x,z) in enumerate(core["studs"]):
        points = next(p for p in mesh["parts"] if p["id"]==f"stud_{i}")["vertices"]
        for k,value in ((0,x),(2,z)):
            assert abs((max(pt[k] for pt in points)+min(pt[k] for pt in points))/2-value)<.01
    assert core["kits"][0]["perUnit"] == len(core["studs"])
    for expected in data["parameters"]["holes"][:3]:
        cut = next(c for c in plate["holes"] if c["id"]==expected["id"])
        assert cut["cutStatus"]=="through"
        assert math.isclose(cut["cutArea"],math.pi*(expected["diameter"]/2)**2,abs_tol=.001)
        assert all(abs(a-b-d)<.001 for a,b,d in zip(cut["worldCenter"][::2],core["origin"],(core["width"]-expected["u"] if right else expected["u"],expected["v"])))
    return dict(key=key,origin=core["origin"],size=[core["width"],core["height"]],studs=len(core["studs"]),holes=3)


if __name__=="__main__":
    backup, out, legacy = (Path(v).resolve() for v in sys.argv[1:4])
    db = open_backup(backup)
    tasks = [job(db,out,legacy,k,s) for k,s in sizes() if not sys.argv[4:] or k in sys.argv[4:]]
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(run,tasks))
    save(out/"mount-trials.json",results)
