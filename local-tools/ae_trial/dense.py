"""Physical replay of the final dense cases in a separate directory, never a signed engineering revision."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
import sys

from bases import build
from fixtures import load, open_backup, save, sizes
from pairs import make, HINGES, catalogue, price_check
import ae_fixings
import ae_hinges
import ae_lockcuts


def generate(backup, out, legacy):
    db = open_backup(backup)
    items, _ = catalogue(db)
    jobs = []
    for key in load(out/"campaign.json"):
        row = load(out/"cases"/(key+".json"))
        if row["name"] != "高密度试装":
            continue
        source = load(out/"cases"/("M"+key+".json")) if row["warnings"] else row
        s = source["plan"]
        base = row["base"]
        cfg = deepcopy(s["fixingPlan"]["settings"])
        core = s["structurePlan"]
        # Synthetic test attestation is bound to the computed geometry and stays in memory.
        for name in ("controls", "entry", "fastening"):
            if core[name].get("check"):
                cfg["structure"][name]["approved"] = core[name]["check"]
        q = make(db, row["spec"], row["steps"], fixing_settings=cfg)
        assert not q["warnings"] and not s["warnings"], (key, q["warnings"])
        assert all(not q["structurePlan"][name]["pending"] for name in ("controls", "entry", "fastening"))
        assert all(core[name]["holes"] == q["structurePlan"][name]["holes"] for name in ("panels", "entry", "fastening"))
        price_check(q, items)
        raw = load(out/"base"/base/"request.json")
        for a in ("hingeMachining", "structureMachining"):
            raw["parameters"].pop(a, None)
        ae_lockcuts.apply(raw, q, {}, managed=True)
        ae_hinges.apply(raw, q, HINGES)
        ae_fixings.apply(raw, q, cfg)
        planned = [h for name in ("panels", "entry", "fastening") for h in core[name]["holes"]]
        assert {h["id"] for h in raw["parameters"]["holes"]} == {h["id"] for h in planned}
        jobs.append((base, out/"dense"/base, legacy, raw))
    assert {j[0] for j in jobs} == dict(sizes()).keys()
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(build, jobs))


def check(out):
    result = {}
    for base, spec in sizes():
        folder = out/"dense"/base
        mesh = load(folder/"cabinet.json")
        wanted = load(folder/"request.json")["parameters"]["holes"]
        holes = [h for p in mesh["parts"] for h in p.get("holes", [])]
        counts = Counter(h["face"] for h in holes)
        assert len(holes) == len(wanted) == len({h["id"] for h in holes})
        assert counts["door_right" if spec["door"] == "double" else "door"] == 9
        assert counts["right" if base.startswith("R") else "left"] == 5
        assert counts["bottom"] >= 7
        for h in holes:
            w = next(x for x in wanted if x["id"] == h["id"])
            assert h["cutStatus"] == "through" and h["removedVolume"] > 0
            assert all(h[f] == w[f] for f in ("face", "type"))
            assert all(abs(h[f]-w[f]) < .001 for f in ("u", "v", "diameter", "width", "height") if f in w)
        result[base] = dict(counts=counts, through=len(holes),
                            volume=round(sum(h["removedVolume"] for h in holes), 2))
    save(out/"dense.json", result)
    print(len(result), sum(x["through"] for x in result.values()), flush=True)


if __name__ == "__main__":
    bk, root, cad = (Path(k).resolve(strict=True) for k in sys.argv[1:4])
    if "--cad" in sys.argv[4:]:
        generate(bk, root, cad)
    check(root)
