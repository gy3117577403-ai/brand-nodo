"""Whole-cabinet scenarios. Reuse the same fifteen sizes, settings and real BOM edits as the workbench."""
from copy import deepcopy
from pathlib import Path
import sqlite3
import sys

from combinations import CODES, RAIL, make_steps, mx, price_check, round_trip
from fixtures import compose, load, save, sizes
from pairs import GRADES, catalogue, make, open_backup, trial

FAMILIES = [
    "锁具与锁杆", "门板与资料盒", "内门与门控", "扩展轨与横装", "吊装与防雨顶", "壁挂与背板",
    "底部进线与底座", "通风散热", "铰链与门轴", "双门中缝", "非标操作", "整柜密集装配",
]


def matrix(base):
    small = base[1] in "123"
    dual = base.startswith("D")
    big = "大锁 " if small else ""
    rail = "轨道 " if base[1] != "1" else ""
    yield 1, "MS821 与上下杆", big+"铰链管"
    yield 1, "MS813 与门控", ("小锁 " if not small else "")+"提升 开关"
    yield 1, "双锁与限位", "双锁 限位 提升"
    yield 2, "先装 A3", "A3 A4 螺钉"
    yield 2, "先装 A4", "A4 A3 螺钉"
    yield 2, "同柜多份 A4", "两盒 螺钉"
    yield 2, "锁杆与资料盒", big+"A4 螺钉 通风"
    if not dual:
        yield 3, "内门在先", "内门 接地 限位 开关 短灯"
        yield 3, "开关在先", "开关 限位 短灯 内门 接地"
        yield 3, "内门与门控全套", "内门 接地 开关 限位 提升 短灯 灯架"
    yield 3, "开关照明及灯架", "提升 限位 开关 短灯 灯架"
    yield 3, "原灯与开关", "原灯 开关"
    yield 4, "横装与支架", rail+"安装条 横装 支架"
    yield 4, "安装条与灯", "安装条 短灯"
    if rail:
        yield 4, "铰链侧轨", "轨道 居中轨 A4"
        yield 4, "锁侧轨", "轨道 锁侧轨 A4"
        yield 4, "锁舌行程", "轨道 解锁轨 A4"
    if not dual:
        loops = "吊环 " if small else ""
        yield 5, "吊装与照明", loops+"短灯 灯架"
        yield 5, "保留吊环与防雨顶", loops+"防雨顶"
        yield 5, "保留吊环与焊接顶", loops+"焊接顶"
        for roof in ("防雨顶", "焊接顶"):
            yield 5, roof+"与壁挂", ("" if small else "去吊环 ")+roof+" 壁挂"
    yield 6, "壁挂与安装板", "壁挂 侧风"
    yield 6, "40 壁挂与照明", "壁挂40 短灯 开关"
    yield 7, "进线板与接地", "底孔 壁挂"
    yield 7, "凸台底盖", ("" if dual else "底座 底盖 ")+"凸台 壁挂"
    yield 8, "双风口重叠", "通风 叠孔"
    yield 8, "通风与资料盒", "A4 螺钉 通风 侧风"
    if not dual:
        yield 8, "内门与侧风机", "内门 接地 侧风"
    yield 9, "焊接管", "壁挂 A4"
    yield 9, "全套采购管", "全管 壁挂 A4"
    if dual:
        yield 10, "大锁与双侧门控", big+"限位 提升 开关"
        yield 10, "双锁与资料盒", "双锁 A3 螺钉"
    yield 11, "更换锁型再复原", "A4 螺钉 "+("大锁" if small else "小锁")+" 还原锁"
    yield 11, "拆除资料盒", "A4 螺钉 通风 去A4"
    yield 11, "撤销风口", "A4 种焊 通风 撤孔"
    yield 11, "非标改尺寸", "壁挂 A4 螺钉 通风 移孔"
    if not dual:
        yield 11, "铰链换向", "壁挂 A4 螺钉 通风 移孔"
    yield 12, "高密度试装", rail+"安装条 壁挂 A4 螺钉 通风 侧风 凸台 开关 限位 提升 短灯"
    yield 12, "常规整柜", "壁挂 A4 螺钉 底孔 短灯 开关"
    yield 12, "多区域组装", "壁挂40 A4 种焊 侧风 全管 底孔"
    if not dual:
        yield 12, "内门综合柜", "内门 接地 限位 开关 短灯 壁挂 A4 螺钉 凸台"
    for code, title, _ in mx.special(dict(sizes())[base]):
        if code.startswith("vent") or code in {"MS705", "MS713-C", "MS830"}:
            yield 8 if code.startswith("vent") else 1, title, "壁挂 专项"+code


def settings_step(spec, state, token, ids):
    if token == "还原锁":
        slot = next(k for k, edit in state["edits"].items() if edit["type"] == "replace")
        return dict(type="restore", id=slot)
    if token in ("支架", "壁挂40", "两盒", "全管"):
        code, n = {"支架": ("FJ.AE.ATZJ1", 1), "壁挂40": (mx.fix.WALL[1], 4),
                   "两盒": (CODES["A4"], 2), "全管": (CODES["铰链管"], int(state["hingePlan"]["count"]))}[token]
        return dict(type="add", id=ids[code], qty=n)
    if token == "小锁":
        return dict(type="replace", id=ids[mx.LOCKS[1]], target=ids[mx.LOCKS[0]], qty=1)
    if token.startswith("专项"):
        cmd = next(steps[0] for k, _, steps in mx.special(spec) if k == token[2:])
        cfg = deepcopy(state["linkage"]["settings"])
        p = cmd["settings"]["fixing"]["structure"]["panels"]
        if spec["door"] == "double":
            for v in p["vents"]:
                v["face"] = "door_right"
        cfg["fixing"]["structure"] = dict(mx.structure.DEFAULT, panels=p)
        return dict(cmd, settings=cfg)
    return make_steps(spec, state, token, ids)


def generate(backup, out, selected):
    db = open_backup(backup)
    items, available = catalogue(db)
    mem = sqlite3.connect(":memory:")
    mem.row_factory = sqlite3.Row
    db.backup(mem)
    keys = []
    for base, spec in sizes():
        ids = {q["code"]: q["id"] for q in available[spec["model"]] if GRADES.get(q["specification"]) != "stainless"}
        for count, (group, title, actions) in enumerate(matrix(base), 1):
            key = f"C{base}-{count:02d}"
            keys.append(key)
            if selected and key not in selected and base not in selected:
                continue
            origin = base
            if title == "非标改尺寸":
                origin = base[0]+str(int(base[1])%5+1)
            if title == "铰链换向":
                origin = ("L" if base[0] == "R" else "R")+base[1]
            prev = dict(sizes())[origin]
            steps = [dict(type="linkage", id=prev["model"], settings=dict(fixing=trial()), spec=prev)]
            state = make(db, prev, steps)
            for token in actions.split():
                cmd = settings_step(prev, state, token, ids)
                steps.append(dict(cmd, spec=prev))
                state = make(db, prev, steps)
                price_check(state, items)
            sheet = make(db, spec, steps)
            price_check(sheet, items)
            if origin != base:
                assert sheet["spec"]["hinge"] == spec["hinge"]
                for plan in (state, sheet):
                    assert len(plan["structurePlan"]["fastening"]["boxes"]) == 1
                    g = plan["structurePlan"]["panels"]["groups"]
                    assert len(g) == 1 and abs(g[0]["at"][1]-.75*(plan["spec"]["height"]-6)) < .01
            if "去A4" in actions:
                assert not sheet["structurePlan"].get("fastening", {}).get("boxes")
            if "撤孔" in actions:
                assert not sheet["structurePlan"]["panels"]["groups"]
            reset = make(db, spec, steps+[dict(type="reset")])
            assert mx.digest(reset) == mx.digest(make(db, spec, []))
            saved = False
            if not sheet["warnings"]:
                # The independent BOM history API uses its own legacy machining defaults.
                bom = compose(db, spec, steps)
                assert set(mx.by_id(bom)) == set(mx.by_id(sheet))
                if not bom["warnings"]:
                    round_trip(mem, spec, steps, bom, title)
                    saved = True
            targets = list(mx.by_id(sheet))
            row = dict(id=key, base=base, phase="campaign", spec=spec, category=FAMILIES[group-1],
                       name=title, note=actions, steps=steps, saved=saved, targetIds=targets,
                       plan=mx.snapshot(sheet), warnings=sheet["warnings"])
            save(out / "cases" / (key+".json"), row)
        print(base, len(keys), flush=True)
    save(out/"campaign.json", keys)


if __name__ == "__main__":
    generate(Path(sys.argv[1]), Path(sys.argv[2]), set(sys.argv[3:]))
