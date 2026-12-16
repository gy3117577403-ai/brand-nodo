"""Additional trials: keep the SKU and price, including after a change of cabinet dimensions."""
from collections import Counter
from matrix import (Path, sys, compose, standards, open_backup, save, load,
                    choose_in_db, digest, by_id, LOCKS, RODS, fix)


def followup(backup, out):
    db=open_backup(backup)
    items=standards.inventory(db, "nodo")
    keys=load(out/"accessory.json")+load(out/"auxiliary.json")
    trial=[]
    groups={}
    for k in keys:
        row=load(out/"cases"/(k+".json"))
        result=load(out/"results"/(k+".json"))
        rec=items[row["item"]]
        spec=row["spec"]
        groups.setdefault((row["item"],row["base"][0]),[]).append(row)
        if row["code"] not in (LOCKS[1],*RODS) or not any("直杆段" in t for t in result["flags"]):
            continue
        # A trial edit in memory, never a change of defaults or library records.
        plan,note,stock,_=choose_in_db(db,items,rec,spec,lift=15)
        assert digest(stock)==row["baseline"]
        assert [r["price"] for r in plan["rows"]]==[r["price"] for r in row["plan"]["rows"]]
        assert plan["linkage"]["drive"]["shaft"]-row["plan"]["linkage"]["drive"]["shaft"]==15
        assert [v["y"] for v in plan["lockPlan"]]==[v["y"]+15 for v in row["plan"]["lockPlan"]]
        rods=[r["rod"] for r in plan["rows"] if r.get("rod")]
        assert len(rods)==2 and not any(r.get("issue") for r in rods)
        key="T"+k[1:]
        save(out/"cases"/(key+".json"),dict(row,id=key,source=k,note=note,plan=plan,rods=rods))
        trial.append(key)
    save(out/"trial.json",trial)
    print("lock trials",len(trial),flush=True)
    links=[]
    for (item,_),group in groups.items():
        ordered=sorted(group,key=lambda r:r["base"])
        assert len(ordered)==5
        for a,b in zip(ordered,ordered[1:]):
            # Replay the actual edit in the original dimensions, then request a different final spec.
            *_,steps=choose_in_db(db,items,items[item],a["spec"])
            final=compose(db,b["spec"],[dict(c,spec=a["spec"]) for c in steps])
            template=b["plan"]
            assert final["spec"]==template["spec"]
            if item not in by_id(final):
                # Restored standard follows the stock schedule, including a switch to a different lock.
                assert a["note"] in ("标配重装","随 MS821","随吊环","替换门锁"),a["id"]
                assert a["code"]==LOCKS[0] and LOCKS[1] in {x["code"] for x in by_id(final).values()}
                state="标配切换为 MS821"
            else:
                assert by_id(final)[item].get("price")==by_id(template)[item].get("price")
                fields=("hingePlan","lockPlan","fixingPlan","structurePlan","linkage")
                different=[f for f in fields if final.get(f)!=template.get(f)]
                state="复算一致"
                if different:
                    added=by_id(final).keys()-by_id(template).keys()
                    assert {by_id(final)[i]["code"] for i in added}=={fix.RING,fix.PLATE}
                    assert all(by_id(final)[i]["perUnit"]==2 for i in added)
                    ring=next(i for i in added if by_id(final)[i]["code"]==fix.RING)
                    rings=[s for s in final["fixingPlan"]["stations"] if s["kind"]=="ring"]
                    holes={h["id"]:h for h in final["fixingPlan"]["holes"]}
                    assert len(rings)==2
                    for s in rings:
                        if s.get("issue"):
                            assert "防雨顶" in s["issue"] and s["holeId"] not in holes
                            assert any("遮挡吊环" in msg for msg in final["warnings"])
                            continue
                        h=holes[s["holeId"]]
                        assert all(h[k]==s[k] for k in ("face","diameter","u","v"))
                    clean=compose(db,b["spec"],[dict(c,spec=a["spec"]) for c in steps]+[dict(type="remove",id=ring)])
                    assert all(clean.get(f)==template.get(f) for f in fields),a["id"]
                    state=("防雨顶遮挡吊环，已拦截开孔，移除吊环后复算一致"
                           if any(s.get("issue") for s in rings) else "新增吊环与加强板，移除后复算一致")
            links.append([a["id"],b["id"],state])
    save(out/"resize.json",links)
    print(Counter(j[-1] for j in links))


if __name__=="__main__":
    followup(*map(Path,sys.argv[1:3]))
