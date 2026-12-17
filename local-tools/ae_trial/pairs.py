"""Enumerate AE tiers in an isolated development backup and replay BOM edits.

The matrix is generated from the active cabinet assignments. IDs include the
grade (never use a shared mesh or a shared code as a price key).
"""
from copy import deepcopy
from itertools import combinations
from pathlib import Path
import json
import sys
import time

from combinations import CODES, mx, price_check
from fixtures import bom, load, open_backup, save, sizes, standards
from workspace_common import Problem

HINGES = dict(hingeTop=57.5, hingeBottom=57.5, sides="installed")
GRADES = {"普钢配置": "steel", "不锈钢配置": "stainless"}


def trial():
    fixing = deepcopy(dict(mx.fix.DEFAULT, outfit=mx.fix.ae_outfit.DEFAULT))
    for part in [fixing["wall"], fixing["ring"], *[fixing["outfit"][k] for k in ("base", "slope", "weld")]]:
        part["drill"] = False
    return fixing


def make(db, spec, steps, **options):
    return bom.compose(db, "nodo", "trial", "ae-pair", 1, dict(spec=spec, units=1, steps=steps),
                       None, True, hinge_settings=HINGES, **options)


def select(choices, stock, by_code):
    codes = [q["code"] for q in choices]
    if mx.LOCKS[0] in codes and (mx.LOCKS[1] in codes or set(mx.RODS).intersection(codes)):
        return "同一门锁位只能选一种锁，155/156 随 MS821"
    if len(set(GRADES[c["specification"]] for c in choices if c["specification"] in GRADES)) > 1:
        return "普钢与不锈钢标配分柜验证"
    live = {r["code"]: r["id"] for r in mx.by_id(stock).values()}
    steps = []
    selected = set(codes)
    if mx.fix.PLATE in selected:
        selected.add(mx.fix.RING)
    if mx.RODS[0] in selected or mx.RODS[1] in selected:
        selected.add(mx.LOCKS[1])
    if CODES["底盖"] in selected:
        selected.add(CODES["底座"])
    if selected.intersection(mx.INNER):
        selected.update(mx.INNER)
    if selected.intersection({CODES["焊接顶"], CODES["防雨顶"]}) and mx.fix.RING in live and mx.fix.RING not in selected:
        steps.append(dict(type="remove", id=live[mx.fix.RING]))
    for code in mx.LOCKS:
        if code in selected and code not in live:
            old = next((live[c] for c in mx.LOCKS if c in live), None)
            steps.append(dict(type="replace", id=old, target=by_code[code], qty=1) if old
                         else dict(type="add", id=by_code[code], qty=1))
    # Dependent rows are provided by the actual rules, not inserted twice.
    for code in dict.fromkeys([CODES["底座"], mx.fix.RING, *mx.INNER, *codes]):
        if code not in selected or code in live or code in (*mx.LOCKS, *mx.RODS, mx.fix.PLATE):
            continue
        steps.append(dict(type="add", id=by_code[code], qty=4 if code in mx.fix.WALL else 2 if code == mx.fix.RING else 1))
    return steps


def catalogue(db):
    info = mx.catalog.catalog(db, "nodo")
    items = standards.inventory(db, "nodo")
    by_model = {kind: sorted([q for q in items.values() if standards.available(q, kind, info)],
                            key=lambda q: (q["code"], q["id"])) for kind in ("AE-101", "AE-202")}
    return items, by_model


def prepare(db, items, spec, choices, stock, by_code, key, base):
    result = dict(id=key, base=base, phase="pair", spec=spec, targetIds=[q["id"] for q in choices],
                  name=" + ".join(q["name"] for q in choices), note=choices[-1]["code"])
    steps = select(choices, stock, by_code)
    if isinstance(steps, str):
        return dict(result, excluded=steps)
    steps.append(dict(type="linkage", id=spec["model"], settings=dict(fixing=trial())))
    result["steps"] = steps
    try:
        sheet = make(db, spec, steps)
        for q in choices:
            if q["id"] not in mx.by_id(sheet):
                # Some databases have no automatic companion rule for a tier.
                steps.insert(-1, dict(type="add", id=q["id"], qty=2 if q["code"] == mx.fix.PLATE else 1))
                sheet = make(db, spec, steps)
        price_check(sheet, items)
        assert all(q["id"] in mx.by_id(sheet) for q in choices), "装配清单缺少指定价档"
        assert sheet["hingePlan"]["sides"] == "installed"
        return dict(result, plan=mx.snapshot(sheet), warnings=sheet["warnings"])
    except Problem as e:
        return dict(result, rejected=str(e))


def replay(db, items, out, key, moves):
    original = load(out / "cases" / (key+".json"))
    steps = original["steps"][:]
    for move in moves:
        steps.append(dict(type="linkage", id=original["spec"]["model"], settings=move["settings"]))
    sheet = make(db, original["spec"], steps)
    price_check(sheet, items)
    def signature(rows):
        return sorted((r["id"], r["quantity"], r.get("price")) for r in rows)
    assert signature(sheet["rows"]) == signature(original["plan"]["rows"]), key
    save(out / "cases" / ("M"+key+".json"), dict(original, id="M"+key, plan=mx.snapshot(sheet),
                                               warnings=sheet["warnings"], moved=[m["label"] for m in moves]))


def generate(backup, out, only):
    db = open_backup(backup)
    items, available = catalogue(db)
    if only and only[0] == "--moves":
        for key, moves in load(out / only[1]).items():
            replay(db, items, out, key, moves)
        return
    start = time.monotonic()
    keys = []
    errors = []
    stocks = {}
    for base, original in sizes():
        candidates = available[original["model"]]
        for choices in combinations(candidates, 2):
            key = f"P{len(keys)+1:04}"
            keys.append(key)
            if only and base not in only and key not in only:
                continue
            grade = "stainless" if any(q["specification"] == "不锈钢配置" for q in choices) else "steel"
            spec = dict(original, material=grade)
            if (base, grade) not in stocks:
                by_code = {q["code"]: q["id"] for q in candidates if GRADES.get(q["specification"], grade) == grade}
                stocks[base, grade] = make(db, spec, []), by_code
            row = prepare(db, items, spec, choices, *stocks[base, grade], key, base)
            save(out / "cases" / (key+".json"), row)
            if "rejected" in row:
                errors.append((key, row["name"], row["rejected"]))
        if not only or base in only:
            print(base, len(keys), len(errors), round(time.monotonic()-start, 2), flush=True)
    save(out/"pairs.json", keys)
    if not only:
        save(out/"rejects.json", errors)
    print(len(keys), "pairs", errors[:2], flush=True)


if __name__ == "__main__":
    generate(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:])
