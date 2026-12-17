"""Replay previous unresolved rows against a read-only development backup and new CAD bases."""
import gzip
import json
import sys
from pathlib import Path

from fixtures import load, save, sizes, open_backup
from pairs import make, catalogue, price_check, mx
from retest import run, read_rows


def prepare(db, root, history):
    previous = json.loads(gzip.decompress((history / "matrix.json.gz").read_bytes()))
    baseline = {r["id"]: r for r in previous["rows"] if r["status"] == "review"}
    assert len(baseline) == 48
    ids = dict.fromkeys([*baseline, *("C"+base+order for base,_ in sizes() for order in ("-04","-05")),
                         "P1684","P1685","P1219"])
    items, _ = catalogue(db)
    selected = []
    for key in ids:
        row = load(history / "cases" / (key+".json"))
        sheet = make(db, row["spec"], row["steps"])
        price_check(sheet, items)
        if key in baseline:
            assert sheet["warnings"], key
        row.update(plan=mx.snapshot(sheet), warnings=sheet["warnings"], original=key in baseline,
                   targetIds=list(mx.by_id(sheet)), motion=True)
        save(root/"cases"/(key+".json"),row)
        selected.append(key)
    save(root/"layout-input.json",selected)
    save(root/"prior.json",baseline)
    print(len(baseline), "review +", len(selected)-len(baseline), "regression")


def apply(db, root):
    items,_ = catalogue(db)
    keys = []
    options = load(root/"proposals.json")
    for key, moves in options.items():
        before = load(root/"cases"/(key+".json"))
        assert moves, (key, before["warnings"])
        for n,move in enumerate(moves):
            spec = dict(before["spec"], **move.get("size", {}))
            base = next(c for c,t in sizes() if t==spec)
            steps = before["steps"][:]
            swap = move.get("swap")
            if swap:
                assert items[swap["to"]]["code"].startswith("FJ.AE.KZG.")
                steps = [dict(step,id=swap["to"]) if step["id"]==swap["from"] and step["type"]=="add"
                         else step for step in steps]
            steps.append(dict(id=spec["model"],type="linkage",
                         settings=dict(before["plan"]["linkage"]["settings"],fixing=move["fixing"])))
            fresh = make(db,spec,steps)
            price_check(fresh,items)
            old,new = map(mx.by_id,(before["plan"],fresh))
            for k,r in old.items():
                expected = swap["to"] if swap and swap["from"]==k else k
                if move.get("size") and r["standard"]:
                    continue
                assert expected in new and new[expected]["perUnit"]==r["perUnit"], (key,r["code"])
                if expected==k:
                    assert new[k].get("price")==r.get("price"),(key,k)
            assert not swap or swap["from"] not in new
            if not move.get("size"):
                assert len(old)==len(new)
            after = mx.snapshot(fresh)
            # Reload the stored settings from JSON, as a second request would do.
            saved = json.loads(json.dumps(steps))
            assert mx.digest(make(db,spec,saved)) == mx.digest(fresh)
            base_plan = make(db,before["spec"],before["steps"])
            assert mx.snapshot(base_plan) == before["plan"], key
            uid = "A"+str(n)+key
            out = dict(before,base=base,id=uid,spec=spec,steps=steps,plan=after,
                       warnings=fresh["warnings"],targetIds=list(new),moved=[move["label"]])
            if fresh["warnings"]:
                print(uid, fresh["warnings"][:2])
            save(root/"cases"/(uid+".json"),out)
            keys.append(uid)
    save(root/"layout-output.json",keys)
    save(root/"layout.json",list(options)+keys)
    print("replayed",len(keys))


if __name__=="__main__":
    backup,root=map(Path,sys.argv[1:3])
    db=open_backup(backup)
    action=sys.argv[3]
    if action=="prepare":
        prepare(db,root,Path(sys.argv[4]))
    elif action=="apply":
        apply(db,root)
    elif action=="scan":
        phase=sys.argv[4]
        run(root,phase,3)
        rows=list(read_rows(root,phase))
        assert sorted(z["id"] for z in rows)==sorted(load(root/(phase+".json")))
        print("rows",len(rows),"full motion",sum(bool(q.get("path")) for q in rows))
