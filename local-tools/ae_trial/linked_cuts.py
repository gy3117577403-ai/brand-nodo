"""Isolated CAD replay. Confirm only synthetic test drill patterns, never a project or drawing."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
import sys

from bases import build
from campaign import settings_step
from combinations import price_check
from fixtures import load, open_backup, save, sizes
from pairs import GRADES, HINGES, catalogue, make, trial
import ae_fixings
import ae_fastening
import ae_hinges
import ae_lockcuts


def job(db, items, ids, base, spec, root, shift):
    dual = spec["door"] == "double"
    steps = [dict(type="linkage", id=spec["model"], settings=dict(fixing=trial()))]
    state = make(db, spec, steps)
    # For the double door, exercise the large lock without signing off an unverified keeper.
    if dual and spec["height"] <= 800:
        steps.append(settings_step(spec, state, "大锁", ids))
        state = make(db, spec, steps)
    if dual and spec["height"] == 550:
        steps.append(dict(type="linkage", id=spec["model"], settings=dict(state["linkage"]["settings"], lift=15)))
        state = make(db, spec, steps)
    for token in ["壁挂", "A4"]:
        steps.append(settings_step(spec, state, token, ids))
        state = make(db, spec, steps)
    assert not state["warnings"], (base, state["warnings"])
    lock = state["lockPlan"][0]
    assert not lock["holes"] and not state["fixingPlan"]["holes"]
    assert not state["structurePlan"]["fastening"]["holes"]
    overrides = {lock["id"]: dict(rule=dict(lock["rule"], cut=True))}
    fixing = deepcopy(state["linkage"]["settings"]["fixing"])
    fixing["wall"]["drill"] = True
    screws = settings_step(spec, state, "螺钉", ids)["settings"]["fixing"]["structure"]
    fixing["structure"] = screws
    opts = screws["fastening"]
    opts["boxes"][0]["rule"]["y"] += shift
    def calculate():
        return make(db, spec, steps, lock_rules=overrides, fixing_settings=fixing)
    plan = calculate()
    assert not plan["warnings"], (base, plan["warnings"])
    manual = [dict(id="H71", face="door", type="circle", u=120, v=spec["height"]-105, diameter=8)]
    def review():
        return ae_fastening.plan(plan, plan["structurePlan"], manual, plan["fixingPlan"], [], plan["lockPlan"])
    points = review()
    assert points["pending"] and len(points["holes"]) == 4
    opts["approved"] = points["check"]
    plan = calculate()
    assert not review()["pending"]
    price_check(plan, items)
    assert [(r["id"], r["quantity"]) for r in plan["rows"]] == [(r["id"], r["quantity"]) for r in state["rows"]]
    raw = load(root/"base"/base/"request.json")
    params = raw["parameters"]
    for k in ("hingeMachining", "structureMachining"):
        params.pop(k, None)
    params["holes"] = manual
    raw["assembly"] = []
    ae_lockcuts.apply(raw, plan, overrides, managed=True)
    ae_hinges.apply(raw, plan, HINGES)
    ae_fixings.apply(raw, plan, fixing)
    assert len([h for h in params["holes"] if h["id"] == "H71"]) == 1
    return raw


def generate(bk, root, legacy, filter_by, run):
    db = open_backup(bk)
    items, available = catalogue(db)
    work = []
    for base, spec in sizes():
        if filter_by and base not in filter_by:
            continue
        ids = {r["code"]: r["id"] for r in available[spec["model"]] if GRADES.get(r["specification"]) != "stainless"}
        before, after = [job(db, items, ids, base, spec, root, delta) for delta in (0, 20)]
        a, b = [q["parameters"]["holes"] for q in (before, after)]
        assert len(a) == len(b) and len({h["id"] for h in b}) == len(b)
        changed = [(x, y) for x, y in zip(a, b) if x != y]
        assert len(changed) == 4 and all(dict(x, v=x["v"]+20) == y for x, y in changed)
        if base in ("L3", "R3", "D3"):
            work.append((base+"a", root/"linked"/(base+"a"), legacy, before))
        work.append((base, root/"linked"/base, legacy, after))
        save(root/"datum"/(base+".json"), dict(old=a, new=b))
        print(base, len(a), len(changed), flush=True)
    if run:
        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(build, work))


if __name__ == "__main__":
    generate(*[Path(s).resolve(strict=True) for s in sys.argv[1:4]],
             set(sys.argv[4:])-{"--cad"}, "--cad" in sys.argv)
