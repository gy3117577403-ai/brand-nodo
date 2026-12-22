"""AE02. Keep the formed blank and its removable kit on one drawing datum."""
import json
import math
import os
from pathlib import Path
import subprocess

from material_fittings import AE_PROFILE
from workspace_common import need

STANDARD = AE_PROFILE["entryRule"]


def selection(config):
    # Store only the stable selection. Never persist client-computed holes or a
    # machining approval. Recompute the count and coordinates on every resize.
    need(config.keys() == {"standard", "revision", "plates", "sync", "cut"} and
         type(config["revision"]) is int and config["revision"] == STANDARD["revision"] and
         config["standard"] in [t["code"] for t in STANDARD["templates"]] and
         config["plates"] == [] and config["sync"] is True and config["cut"] is False,
         "请从手动选配重新选择凸台底盖板规格。")
    return dict(config)


def layout(sheet, core, cfg, uv, obstacles, base):
    rule = sheet.get("entryRule")
    need(rule and rule == STANDARD and cfg["revision"] == rule["revision"],
         "凸台底盖板规则未登记或版本不一致，请核对装配规则库。", 409)
    spec = sheet["spec"]
    scope = spec["model"] + (":" + spec["hinge"] if spec["model"] == "AE-101" else "")
    need(scope in rule["scopes"], "当前柜型不支持凸台底盖板。")
    t = next(q for q in rule["templates"] if q["code"] == cfg["standard"])
    w, d, wrap = spec["width"], spec["depth"], core["wrap"]
    n = 2 if scope == "AE-202" and w >= rule["pairAt"] else 1
    a, b, (cw, cd, radius) = t["width"], t["depth"], t["opening"]
    back = round(d-wrap-.1, 4)
    y = round(back-rule["rear"]-cd/2, 4)
    profile = AE_PROFILE["entry"]
    panels, inputs, issues = [], [], []
    if core["panel"]["bottom"] != rule["steel"]:
        issues.append("凸台图纸仅核过 1.5 mm 底板，请核对底板厚度。")
    if n == 2 and w/2-a < profile["minGap"]:
        issues.append("两块盖板中缝不足，请选择较小规格。")
    for i in range(n):
        x = round(w*(2*i+1)/(2*n), 4)
        left, right, front, rear = x-a/2, x+a/2, y-b/2, y+b/2
        label = ("左板" if not i else "右板") if n == 2 else "底盖板"
        faults = []
        if min(left-wrap, w-wrap-right, front-22.5, back-rear) < profile["bend"]:
            faults.append(label+"过近底板折边，请选择较小规格。")
        if base and min(left-.5, w-.5-right, front-20, d-rear) < profile["frame"]:
            faults.append(label+"与底座翻边重叠，请核对底座及拆装空间。")
        for x0, y0, x1, y1, name in obstacles:
            if left < x1+5 and right > x0-5 and front < y1+5 and rear > y0-5:
                # A raised seat and the M4 ends are below a normal mounting board.
                if name == "安装板下沿" and core.get("origin", [27.5,17.5])[1] >= 13:
                    continue
                faults.append(label+"与"+name+"安装区域重叠")
        points = []
        for dx, dy in t["offsets"]:
            # Drawing depth is positive from the rear. The 3# side pair is
            # deliberately offset 0.25 mm on BOTH the plate and its mating face.
            px, py = round(x+dx,4), round(y-dy,4)
            points.append(dict(x=px, y=py, **uv(px,py)))
        panels.append(dict(x=x,y=y, **uv(x,y), width=a,depth=b,clearWidth=cw,clearDepth=cd,
                           points=points,issue=faults[0] if faults else ""))
        edge = min(left,w-right)
        inputs.append(dict(profile["plate"], side=edge,inner=w/(2*n)-a/2,
                           front=front,rear=d-rear,lap=(a-cw)/2,boss=rule["formedHeight"],
                           gauge=rule["gauge"],bore=rule["bore"],stud=False))
        issues.extend(faults)
    qty = n*len(t["offsets"])
    kits = [dict(code=t["code"],name=f'凸台底盖板 {t["code"]} · {a} × {b} × {rule["gauge"]} mm',perUnit=n,unit="块"),
            dict(name=f'底盖板密封垫 · {t["no"]} 号 · {rule["seal"]} mm（试装）',perUnit=n,unit="件"),
            dict(name=f'底盖板固定螺钉 · {rule["thread"]}',perUnit=qty,unit="颗")]
    return dict(config=dict(cfg, plates=inputs),plates=panels, issues=list(dict.fromkeys(issues)),
                holes=[],marks=[],check="",pending=False,kits=kits,standard=t,rule=rule,
                hold=f'凸台剖面与平面定位相差 {rule["reviewOffset"]} mm，按平面图试装，待核。')


def apply(payload, sheet, data):
    # Geometry for the approved model revision only. No DXF or cutting release.
    p = payload["parameters"]
    rule, t = data["rule"], data["standard"]
    w = p["width"]
    flip = sheet["spec"]["model"] == "AE-101" and sheet["spec"]["hinge"] == "right"
    def xy(point):
        return [round(w-point["x"],4) if flip else point["x"], point["y"]]
    p["structureMachining"]["formedEntry"] = dict(
        revision=rule["revision"], template=t,total=rule["formedHeight"],steel=rule["steel"],
        pilot=rule["pilot"],plates=[dict(center=xy(panel),points=[xy(p) for p in panel["points"]])
                                   for panel in data["plates"]])
    sheet["structurePlan"]["entry"] = data

def verify_floor(part, settings):
    """Reject obsolete flat meshes, partial patterns and off-centre pilot holes."""
    raw = part["vertices"]
    verts = raw if isinstance(raw[0],list) else list(zip(*[iter(raw)]*3))
    top, radius = settings["total"], settings["pilot"]/2
    w,d,r = settings["template"]["opening"]
    for z in (top,top-settings["steel"]):
        layer = [(x,y) for x,y,h in verts if abs(h-z)<.015]
        for plate in settings["plates"]:
            x0,y0 = plate["center"]
            for px,py in plate["points"]:
                ring = [(x,y) for x,y in layer if abs(math.hypot(x-px,y-py)-radius)<.015]
                if len(ring)<6 or any(abs((max(axis)+min(axis))/2-center)>.035
                                      for axis,center in zip(zip(*ring),(px,py))):
                    raise ValueError("凸台底盖板固定孔不完整或不同心。")
            # Vertices at both tangencies of each rounded corner must exist on both faces.
            for dx,dy in ((w/2-r,d/2),(w/2,d/2-r)):
                for i in (-1,1):
                    for j in (-1,1):
                        if not any(abs(x-x0-i*dx)<.04 and abs(y-y0-j*dy)<.04 for x,y in layer):
                            raise ValueError("底板进线口或凸台高度与装配规则不符。")


def add_layers(model, entry):
    """The original-model viewer uses the exact same kit as the live assembly."""
    data = dict(dimensions=model["dimensions"],entry=entry)
    try:
        result = subprocess.run(["node",str(Path(__file__).with_name("ae-scene.cjs")),"--entry-kit"],
                                input=json.dumps(data).encode(),capture_output=True,check=True,
                                timeout=18,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        layers = json.loads(result.stdout)
    except (OSError,subprocess.SubprocessError) as exc:
        raise ValueError("底盖板装配图层生成失败。") from exc
    palette = {"cover":("凸台底盖板",[.41,.56,.66]),"seal":("底盖板密封垫",[.19,.25,.32]),
               "fix":("M4 固定螺钉",[.32,.42,.49])}
    if entry["rule"]["direction"] == "outside":
        palette = {"cover":("普通底盖板",[.41,.56,.66]), "fix":("M5×12 种焊螺柱",[.32,.42,.49])}
    expected = {(i,key) for i in range(len(entry["plates"])) for key in palette}
    for layer in layers:
        key,index = layer["kind"],layer["index"]
        expected.remove((index,key))
        title,color = palette[key]
        vertices,triangles = [],[]
        for solid in layer["solids"]:
            n = len(vertices)
            triangles.extend([[a+n,b+n,c+n] for a,b,c in solid["triangles"]])
            vertices.extend(solid["vertices"])
        bounds = [[fn(axis) for axis in zip(*vertices)] for fn in (min,max)]
        model["parts"].append(dict(id=f"entry_{index}_{key}",name=title,code=entry["standard"]["code"] if key=="cover" else "",
                  group="body",thickness=None,explode=[0,0,0],bounds=bounds,size=[b-a for a,b in zip(*bounds)],
                  vertices=vertices,triangles=triangles,color=color,valid=True,solids=0,trialFit=True))
    if expected:
        raise ValueError("底盖板装配图层缺失。")
