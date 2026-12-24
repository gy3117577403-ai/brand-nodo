"""Cable entry coordinates are from the cabinet's physical left and front.
Only the bottom blank of the right-hinged 101 reverses U in the CAD engine.
"""
from collections import Counter
from hashlib import sha256
import json
from math import ceil

import engineering_openings as openings
import ae_formed_entry as formed
import ae_flat_entry as flat
from material_fittings import AE_PROFILE
import engineering_hole_checks as hole_checks
from workspace_common import encoded, need

PROFILE = AE_PROFILE["entry"]
MESSAGE = "请核对底部进线板尺寸和固定方式。"


def options(raw):
    if isinstance(raw, dict) and "standard" in raw:
        return flat.selection(raw) if raw["standard"] == flat.STANDARD["code"] else formed.selection(raw)
    need(isinstance(raw, dict) and raw.keys()-{"approved"} == {"plates","sync","cut"}
         and isinstance(raw["plates"], list) and len(raw["plates"]) in (1, 2)
         and type(raw["sync"]) is bool and type(raw["cut"]) is bool, MESSAGE)
    plates = []
    for p in raw["plates"]:
        need(isinstance(p, dict) and p.keys() == PROFILE["plate"].keys() and type(p["stud"]) is bool, MESSAGE)
        plate = {"stud":p["stud"]}
        for k, (low, high) in PROFILE["limits"].items():
            v = p[k]
            need(type(v) in (float, int) and low <= v <= high, MESSAGE)
            plate[k] = round(float(v), 3)
        plates.append(plate)
    need(not raw["sync"] or plates[0] == plates[-1], "同步时左右进线板应对称。")
    result = dict(plates=plates, sync=raw["sync"], cut=raw["cut"])
    if "approved" in raw:
        need(isinstance(raw["approved"], str) and len(raw["approved"]) == 64, MESSAGE)
        result["approved"] = raw["approved"]
    return result


def mm(n):
    return round(n, 4)


def points(x0, y0, x1, y1, edge, pitch):
    # Walk both edges at equal intervals, counting a corner only once.
    w, d = x1-x0-2*edge, y1-y0-2*edge
    if min(w, d) <= 0:
        return
    nx, ny = max(1,ceil(mm(w)/pitch)), max(1,ceil(mm(d)/pitch))
    for i in range(nx+1):
        for y in (y0+edge, y1-edge):
            yield mm(x0+edge+w*i/nx), mm(y)
    for j in range(1, ny):
        for x in (x0+edge, x1-edge):
            yield mm(x), mm(y0+edge+d*j/ny)


def plan(sheet, core, manual, fixture):
    spec, cfg = sheet["spec"], core["config"]["entry"]
    w, d, wrap = spec["width"], spec["depth"], core["wrap"]
    flip = spec["model"] == "AE-101" and spec["hinge"] == "right"
    pair = len(cfg["plates"]) == 2
    gap = sum(p["inner"] for p in cfg["plates"]) if pair else 0
    base = next((p for p in (fixture or {}).get("outfit",{}).get("parts",()) if p["kind"]=="base"), None)
    bottom = [h for h in manual if h["face"]=="bottom"]
    used = {h["id"] for h in manual}
    ids = (f"H{i}" for i in range(6001,7000) if f"H{i}" not in used)
    obstacles = []
    for h in bottom:
        x = wrap+h["u"]
        x, y = w-x if flip else x, d-wrap-.1-h["v"]
        a, b = (h.get(k, h.get("diameter", 0))/2 for k in ("width","height"))
        obstacles.append((x-a,y-b,x+a,y+b,"已有孔 "+h["id"]))
    for k in ("interior","innerDoor","crossbars"):
        for item in (fixture or {}).get(k,{}).get("parts",()):
            a,b,z,c,e,_ = item["bounds"]
            if z < core["panel"]["bottom"]+18:
                obstacles.append((a,b,c,e,item.get("name") or item["code"]))
    left, plate_base = core.get("origin",[27.5,17.5])
    if core["panel"]["bottom"]+18>plate_base:
        obstacles.append((left,d-25-core["gauge"]["mount"],left+core.get("width",w-55),d-25,"安装板下沿"))
    if base:
        for point in base["points"]:
            x, y = point["x"],point["y"]
            obstacles.append((x-9,y-9,x+9,y+9,"底座固定点"))

    def uv(x,y):
        return dict(u=mm((w-x if flip else x)-wrap), v=mm(d-wrap-.1-y))

    if cfg.get("standard"):
        module = flat if cfg["standard"] == flat.STANDARD["code"] else formed
        return module.layout(sheet, core, cfg, uv, obstacles, base)

    panels, holes, marks, issues, kits = [], [], [], [], Counter()
    for i, p in enumerate(cfg["plates"]):
        side, inner, y0, y1 = p["side"],p["inner"],p["front"],d-p["rear"]
        x0, x1 = (w/2+inner,w-side) if i else (side,(w/2 if pair else w)-inner)
        a,b = mm(x1-x0),mm(y1-y0)
        lap, edge, radius = p["lap"],p["edge"],p["bore"]/2
        cw,cd = mm(a-2*lap),mm(b-2*lap)
        x,y = mm((x0+x1)/2),mm((y0+y1)/2)
        title = ("右板" if i else "左板") if pair else "进线板"
        faults = []
        if min(x0-wrap,w-wrap-x1,y0-22.5,d-wrap-.1-y1) < PROFILE["bend"]:
            faults.append("靠近底板折边或密封槽")
        if pair and gap < PROFILE["minGap"]:
            faults.append("中缝不足，请增大板间距")
        if min(cw,cd) < PROFILE["minClear"]:
            faults.append("净开口过小，请减小搭边或加大盖板")
        if edge < radius+2 or lap-edge-radius < p["seal"]+PROFILE["sealLand"]+1:
            faults.append("固定孔超出板边或压住密封带")
        if p["boss"] and p["boss"] < 2*p["gauge"]:
            faults.append("凸台高度小于两倍板厚")
        if base:
            if min(x0-.5,w-.5-x1,y0-20,d-y1) < PROFILE["frame"]:
                faults.append("与底座翻边重叠")
            if p["boss"]+p["gauge"]+PROFILE["sealThickness"] >= base["height"]:
                faults.append("凸台超出底座")
        pts = [dict(x=u,y=v,**uv(u,v)) for u,v in points(x0,y0,x1,y1,edge,p["pitch"])]
        pattern = [dict(face="bottom",type="rectangle",width=cw,height=cd,**uv(x,y))]
        if not p["stud"]:
            pattern.extend(dict(face="bottom",type="circle",diameter=p["bore"],u=q["u"],v=q["v"]) for q in pts)
        fresh, reused = openings.split_cuts(pattern,bottom)
        for left,front,right,rear,name in obstacles:
            if name.startswith("已有孔 ") and name[4:] in reused:
                continue
            if x0 < right+1 and x1 > left-1 and y0 < rear+1 and y1 > front-1:
                source = next((k for k in bottom if name == "已有孔 "+k["id"]), None)
                if source and hole_checks.allow(source,"entry","与"+title+"重叠",[x0,x1,y0,y1,lap,edge],
                                               at=tuple(uv(x,y).values()),target="entry"):
                    continue
                faults.append("与"+name+"重叠")
        issues.extend(title+msg for msg in faults)
        panels.append(dict(x=x,y=y,width=a,depth=b,clearWidth=cw,clearDepth=cd,points=pts,
                           issue=title+faults[0] if faults else "",**uv(x,y)))
        if cfg["cut"] and not faults:
            holes.extend(dict(cut,id=next(ids)) for cut in fresh)
            if reused:
                panels[-1]["reused"] = reused
            if p["stud"]:
                marks.extend(pts)
        name = f'凸台底盖 H{p["boss"]:g}' if p["boss"] else "底部进线板"
        # Equal outer dimensions need not describe interchangeable covers. The
        # hole datum and boss footprint must match before combining quantities.
        if p["boss"]:
            name += f" · 台面 {cw:g} × {cd:g}"
        size = f'{a:g} × {b:g} × {p["gauge"]:g} mm'
        pattern = f'{len(pts)}-Ø{p["bore"]:g} · 边距 {edge:g}'
        kits[(f'{name} · {size} · {pattern}',"块")] += 1
        land = 2*PROFILE["sealLand"]
        kits[(f'进线板密封圈 · 内框 {cw+land:g} × {cd+land:g} · 带宽 {p["seal"]:g} mm',"件")] += 1
        if p["stud"]:
            kits[("进线板种焊螺柱","根")] += len(pts)
        kits[("进线板螺母及垫圈" if p["stud"] else "进线板螺栓紧固件","套")] += len(pts)

    token = ""
    if cfg["cut"] and not issues:
        # Include the actual blank gauge, absolute datums and existing cutouts. A resized
        # or re-handed cabinet must not inherit a prior machining signature.
        body = [spec,wrap,core["panel"]["bottom"],{k:v for k,v in cfg.items() if k!="approved"},
                panels,obstacles,base and base["height"]]
        token = sha256(json.dumps(json.loads(encoded(body),parse_int=float),sort_keys=True).encode()).hexdigest()
    return dict(config=cfg,plates=panels,issues=list(dict.fromkeys(issues)),
                holes=openings.normalize(holes) if token else [],marks=marks if token else [],
                pending=bool(token and token!=cfg.get("approved")),check=token,
                kits=[dict(name=k,perUnit=n,unit=u) for (k,u),n in kits.items()])


def attach(sheet, manual):
    core = sheet.get("structurePlan")
    if core and "entry" in core["config"]:
        core["entry"] = plan(sheet,core,manual,sheet.get("fixingPlan"))


def apply(payload, sheet, initial):
    core = payload.get("structurePlan")
    if not core or "entry" not in core["config"] or core["issues"]:
        return
    params = payload["parameters"]
    generated = set(params.get("fixingHoleIds",()))
    manual = [h for h in params["holes"] if h["id"] not in generated]
    data = core["entry"] = plan(sheet,core,manual,payload.get("fixingPlan"))
    if initial or data["issues"] or data["pending"]:
        need(initial or (hole_checks.model_only() and not data["issues"]), " · ".join(data["issues"]) or "请技术岗核对底板开口、固定孔和种焊位置。")
        if initial and data["check"]:
            data["pending"] = True
        return
    if data.get("standard"):
        module = flat if data["rule"]["family"] == flat.STANDARD["family"] else formed
        module.apply(payload, sheet, data)
        return
    if data["marks"]:
        params["structureMachining"]["bottomMarks"] = [[p["u"],p["v"]] for p in data["marks"]]
    if data["holes"]:
        params.setdefault("fixingHoleIds",[]).extend(h["id"] for h in data["holes"])
        params["holes"] = openings.normalize([*params["holes"],*data["holes"]])


def describe(data):
    if not data:
        return "整体底板"
    if data.get("standard"):
        return f'{data["rule"]["name"]} {data["standard"]["code"]} × {len(data["plates"])} · {data["hold"]}'
    cfg = data["config"]
    parts = []
    for p, a in zip(cfg["plates"],data["plates"]):
        shape = f'凸台 H{p["boss"]:g}' if p["boss"] else "平盖"
        fix = "种焊" if p["stud"] else "螺栓"
        parts.append(f'{shape} {a["width"]:g}×{a["depth"]:g}×{p["gauge"]:g} · 中心 {a["x"]:g}/{a["y"]:g} '
                     f'净口 {a["clearWidth"]:g}×{a["clearDepth"]:g} · {fix} {len(a["points"])}-Ø{p["bore"]:g} '
                     f'边距 {p["edge"]:g} 孔距上限 {p["pitch"]:g} 密封 {p["seal"]:g}')
    return "，".join(parts)+" · "+("仅定位" if not cfg["cut"] else "待核" if data["pending"] or data["issues"] else "已核")
