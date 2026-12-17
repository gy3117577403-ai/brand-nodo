"""Verify the actual triangulated material, including the formerly drilled area."""
from pathlib import Path
from math import hypot
import sys

from fixtures import load, save, sizes


def solid(panel, x, z):
    # A ray normal to a flat door must hit a triangle of its front skin.
    vertices = panel["vertices"]
    for ids in panel["triangles"]:
        a, b, c = (vertices[i] for i in ids)
        if max(abs(a[1]), abs(b[1]), abs(c[1])) > .001:
            continue
        edges = [(u[0]-x)*(v[2]-z)-(u[2]-z)*(v[0]-x) for u, v in ((a,b), (b,c), (c,a))]
        if abs(sum(edges))>.0001 and (min(edges)>=-1e-6 or max(edges)<=1e-6):
            return True
    return False


def check(root, base, spec, original=False):
    key = base+("a" if original else "")
    data = load(root/"datum"/(base+".json"))
    active = data["old" if original else "new"]
    job = root/"linked"/key
    request = load(job/"request.json")
    mesh = load(job/"cabinet.json")
    parts = {p["id"]: p for p in mesh["parts"]}
    levels = request["hingePlan"]["levels"]
    assert len(levels) == [2,3,3,3,4][int(base[1])-1]
    x1 = [10.5,spec["width"]-10.5]
    wrap = parts["wrap"]
    sides = [sum(all(sum(abs(v-y)<.01 and abs(hypot(u-x,w-z)-2.5)<.01 for u,v,w in wrap["vertices"])>=4
                     for y in (20,20+wrap["thickness"])) for center in levels for z in (center-8.75,center+8.75)) for x in x1]
    assert sides == [0 if base.startswith("R") else len(levels)*2,0 if base.startswith("L") else len(levels)*2], (key,sides)
    wall = [s for s in request["fixingPlan"]["stations"] if s["kind"]=="wall"]
    assert len(wall)==4 and all(s["source"]=="native" for s in wall)
    found = [h for p in parts.values() for h in p.get("holes",[])]
    assert {h["id"] for h in found}=={h["id"] for h in active} and len(found)==len(active)
    filled = 0
    for h in found:
        expected = next(e for e in active if e["id"]==h["id"])
        assert all(h[f]==expected[f] for f in ("face","u","v","type"))
        assert h["cutStatus"]=="through" and h["removedVolume"]>0, (key,h["id"])
        part = parts[h["face"]]
        x, _, z = h["worldCenter"]
        assert not solid(part,x,z), (key,h["id"],"solid centre")
        if h["id"].startswith("H5"):
            assert solid(part,x,z+(20 if original else -20)), (key,h["id"],"old centre missing")
            filled += 1
    assert filled==4
    return dict(key=key, through=len(found), filled=filled, hinge=sides, native=len(wall),
                manual=next(h["worldCenter"] for h in found if h["id"]=="H71"))


if __name__=="__main__":
    root = Path(sys.argv[1])
    rows = [check(root,k,s,old) for k,s in sizes() for old in ([False,True] if k[1]=="3" else [False])]
    save(root/"cad.json", rows)
    for group in (rows, [r for r in rows if len(r["key"])==2]):
        print(len(group),{k:sum(r[k] for r in group) for k in ("through","filled","native")})
