"""AE mounting datums. Points on three different sheets never share a drilling list."""
from collections import Counter
from hashlib import sha256
import json

import ae_crossbars
import ae_inner_door as inner
import engineering_openings as openings
import material_fittings as fit
import engineering_hole_checks as hole_checks
from workspace_common import encoded, need

P = fit.AE_PROFILE["fastening"]
DEFAULT = dict(mark=False, ground=P["ground"], boxes=[])
ERROR = "请核对内门与资料盒固定设置。"
mm = inner.mm


def options(raw):
    need(isinstance(raw, dict) and raw.keys()-{"approved","access"} == DEFAULT.keys()
         and type(raw["mark"]) is bool and isinstance(raw["boxes"], list)
         and len(raw["boxes"]) <= 2*fit.MAX_COPIES, ERROR)
    g = raw["ground"]
    need(isinstance(g, dict) and g.keys() == P["ground"].keys()
         and g["side"] in ("left", "right", "auto"), ERROR)
    ground = dict(side=g["side"], edge=fit.number(g["edge"],0,5000),
                  bottom=fit.number(g["bottom"],0,5000), length=fit.number(g["length"],4,80))
    rows, seen = [], set()
    for b in raw["boxes"]:
        need(isinstance(b, dict) and set(b) == {"id","version","index","mode","dx","dy","rule","count","bore"}
             and isinstance(b["id"], str) and 0 < len(b["id"]) <= 170
             and type(b["version"]) is int and b["version"] > 0
             and type(b["index"]) is int and 0 <= b["index"] < fit.MAX_COPIES
             and b["mode"] in ("locate","weld","screw") and type(b["count"]) is int and b["count"] in (2,4)
             and (b["id"],b["index"]) not in seen, ERROR)
        seen.add((b["id"],b["index"]))
        rule = fit.rule(b["rule"], "box")
        need(rule["enabled"] and rule["side"]=="inside", "资料盒请安装在门板内侧。")
        rows.append(dict(b, rule=rule, dx=fit.number(b["dx"],10,1000),
                         dy=fit.number(b["dy"],10,1000), bore=fit.number(b["bore"],2,16)))
    value = dict(mark=raw["mark"],ground=ground,boxes=rows)
    if "access" in raw:
        value["access"] = fit.number(raw["access"], 0, 300)
    if "approved" in raw:
        need(isinstance(raw["approved"],str) and len(raw["approved"])==64, ERROR)
        value["approved"] = raw["approved"]
    return value


def retained(fixing, rows):
    """Remove stale locations and approvals after the source component is removed."""
    panel = ae_crossbars.PANEL
    saved = fixing.get("crossbars", {})
    if panel in saved:
        qty = int(next((r["perUnit"] for r in rows if not r.get("depth") and r.get("code") == panel), 0))
        if not qty or qty < len(saved[panel]):
            positions = dict(saved)
            if qty:
                positions[panel] = saved[panel][:qty]
            else:
                positions.pop(panel)
            fixing = dict(fixing, crossbars=positions)
    core = fixing.get("structure", {})
    cfg = core.get("fastening")
    if not cfg:
        return fixing
    top = [r for r in rows if not r.get("depth")]
    qty = {r["id"]:r["perUnit"] for r in top}
    keep = [b for b in cfg["boxes"] if b["index"] < qty.get(b["id"],0)]
    has_inner = any(r["code"]==inner.CODES["leaf"] for r in top)
    if keep==cfg["boxes"] and (has_inner or not cfg["mark"]):
        return fixing
    fresh = dict(cfg if has_inner else DEFAULT,boxes=keep)
    if keep and "access" in cfg:
        fresh["access"] = cfg["access"]
    fresh.pop("approved",None)
    return dict(fixing, structure=dict(core,fastening=fresh))


def prune(edits, slot, rows):
    link = edits.get(slot, {})
    settings = link.get("settings", {})
    fixing = settings.get("fixing", {})
    updated = retained(fixing,rows)
    if fixing is not updated:
        edits[slot] = dict(link,settings=dict(settings,fixing=updated))


def boxes(sheet, parts, core):
    spec = sheet["spec"]
    model, hinge = spec["model"], spec.get("hinge","")
    dual = model=="AE-202"
    width, height = spec["width"]/(2 if dual else 1)-5, spec["height"]-6
    cfg = core.get("config",{}).get("fastening",DEFAULT)
    wanted = {(b["id"],b["index"]):b for b in cfg["boxes"]}
    for row in sheet["rows"]:
        definition = row.get("fitting") or {}
        if row.get("mountEdition",{}).get("inTransit"):
            continue
        if row.get("depth") or definition.get("template")!="box" or not definition.get("size"):
            continue
        rules = definition["rules"]
        base = rules.get(fit.rule_key(model,hinge,rules))
        if not fit.applicable(base,spec):
            continue
        part = next((p for p in parts if p["id"]==row["id"] and p.get("version")==row.get("modelVersion")), {})
        local = part.get("fitOverrides") or {}
        specific = local.get(fit.rule_key(model,hinge,local),[])
        for i in range(min(int(row["perUnit"]),fit.MAX_COPIES)):
            custom = specific[i] if i<len(specific) else None
            rule = dict(custom or base)
            if dual and i%2 and not custom:
                rule["face"] = "left" if rule["face"]=="right" else "right"
            pattern = P["patterns"].get(row.get("code"))
            selected = wanted.get((row["id"],i))
            opts = None
            if pattern and row.get("modelCode")==row["code"]:
                opts = dict(id=row["id"],version=row["modelVersion"],index=i,rule=rule,
                            mode="locate", count=P["count"],bore=P["bore"],**pattern)
                if selected and selected["version"]==row["modelVersion"]:
                    # These are centres of existing slots in the part. They do not authorize
                    # drilling the door, marking welds or adding hardware to the bill.
                    if fit.locate_only(row["code"], row["modelVersion"]):
                        need(all(selected[k] == opts[k] for k in ("mode", "count", "dx", "dy")),
                             "FJ.A4 V2 仅支持原图四点定位，固定方式待确认。")
                    opts, rule = selected, selected["rule"]
            right = (rule["face"] if dual else hinge)=="right"
            x,y,w,h,turn = fit.pose("box",definition["size"],rule,right,width,height)
            u = width-x if right else x
            yield dict(code=row["code"],name=row["name"],option=opts,right=right,face="door_right" if dual and right else "door",
                       x=mm(x),y=mm(y),u=mm(u),size=definition["size"],turn=turn,
                       bounds=[mm(t) for t in (u-w/2,y-h/2,u+w/2,y+h/2)],points=[],issue="")


def inner_points(spec, layout, cfg, issues, kits):
    door = layout.get("innerDoor")
    if not door or not door["complete"] or spec["model"]!="AE-101":
        return None
    g, hand = cfg["ground"], door["config"]["hand"]
    w,h = door["width"],door["height"]
    left = (hand if g["side"]=="auto" else g["side"])=="left"
    x,y = mm(g["edge"] if left else w-g["edge"]), g["bottom"]
    marks = [dict(face=p["hand"],depth=d,v=z) for p in door["parts"] for _,d,z in p["studs"]]
    fault = ""
    if min(x,y,w-x,h-y)<10:
        fault = "接地螺柱靠近内门折边"
    leaf = next(p for p in door["parts"] if p["kind"]=="leaf")
    spot = dict(type="circle", diameter=14, u=x, v=y)
    if any(inner.openings.overlaps(spot, c) for c in leaf.get("cuts", ())):
        fault = "接地螺柱与内门开孔重叠"
    a,b,z = leaf["bounds"][:3]
    d = b+door["gauge"]
    stud = [a+x-5,d,z+y-5,a+x+5,d+g["length"],z+y+5]
    if any(inner.intersects(stud,p["bounds"]) for p in door["parts"] if p["kind"]!="leaf"):
        fault = "接地螺柱与立柱重叠"
    if stud[4]>spec["depth"]-27.5:
        fault = "接地螺柱靠近安装板"
    for key in ("interior","crossbars"):
        for part in layout.get(key,{}).get("parts",[]):
            if part.get("bounds") and inner.intersects(stud,part["bounds"]):
                fault = "接地螺柱与柜内件重叠"
    if fault:
        issues.append(fault)
    if cfg["mark"]:
        issues.extend(door["issues"])
    kits["内门 M6 不锈钢接地螺柱","根"] += 1
    return dict(x=x, y=y, length=g["length"], width=w, height=h, gauge=door["gauge"],
                hand=hand, windows=door["windows"], marks=marks, issue=fault)

def plan(sheet,core,manual,layout,parts,locks):
    from ae_panels import box, overlap, dims, hits_rod_end
    spec = sheet["spec"]
    width,height = dims(spec,"door")
    cfg = core["config"].get("fastening",DEFAULT)
    issues,kits,holes,marks,active = [],Counter(),[],[],[]
    ground = inner_points(spec,layout,cfg,issues,kits)
    all_boxes = list(boxes(sheet,parts,core))
    panels = core.get("panels",{})
    brace = panels.get("brace",fit.AE_PROFILE["panels"]["brace"])
    foam = sheet["linkage"]["settings"]
    edge = max(18,foam.get("inset",17)+foam.get("radius",6) if foam.get("foam",True) else 0)
    used = {h["id"] for h in manual}
    ids = (f"H{i}" for i in range(5001,6000) if f"H{i}" not in used)
    groups = panels.get("groups",[])
    if ground:
        def side(face):
            return ("left" if face=="right" else "right") if spec["hinge"]=="right" else face
        # A side vent may miss all three centres and still cut through the post web.
        for part in layout["innerDoor"]["parts"]:
            if part["kind"]=="leaf":
                continue
            _,y,z,_,end,top = part["bounds"]
            for a in groups:
                if a["face"]==side(part["hand"]) and overlap((spec["depth"]-end,z,spec["depth"]-y,top),a["bounds"]):
                    issues.append("内门立柱与"+a["name"]+"重叠")
        for p in ground["marks"]:
            for a in groups:
                if a["face"]==side(p["face"]):
                    x,y = spec["depth"]-p["depth"],p["v"]
                    if overlap((x-8,y-8,x+8,y+8),a["bounds"]):
                        issues.append("立柱焊点与"+a["name"]+"重叠")
    def conflict(b):
        r,face = b["bounds"],b["face"]
        x,y,X,Y = r
        opt = b["option"]
        w,h,d = b["size"]
        if not fit.applicable(opt["rule"],spec) or opt["rule"]["side"]!="inside":
            return "请核对门板内侧安装规则"
        meeting = (foam.get("foamRule") or {}).get("meeting", {})
        lock_edge = 18 if spec["model"] == "AE-202" and meeting.get("rightOpen" if face == "door_right" else "leftOpen") else edge
        if (min(x,y,height-Y) < edge or width-X < lock_edge) and (
                min(x,y,width-X,height-Y) < 0 or not hole_checks.fit_gap(b, "靠近折边或密封带", [width,height,edge])):
            return "靠近折边或密封带"
        inset = brace["inset"]
        latch = brace.get("seam", inset+(35 if spec["model"]=="AE-202" else 0))
        if brace.get("perUnit") != 0 and y<height-brace["end"] and Y>brace["end"] and any(
                x<t+7 and X>t-7 for t in (inset,width-latch)):
            return "与门内弯角件重叠"
        clearance = opt["bore"]/2 if opt["mode"]=="screw" else 3
        if (opt["dx"]+2*clearance>w or opt["dy"]+2*clearance>h or
                min(opt["dx"],opt["dy"])<=2*clearance):
            return "固定点超出盒体或间距不足"
        for other in all_boxes:
            if other is not b and face==other["face"] and overlap(r,other["bounds"],.5):
                return "与其他资料盒重叠"
        for a in groups:
            if a["face"]==face and overlap(r,a["bounds"],1):
                return "与"+a["name"]+"重叠"
        for lock in locks:
            if lock.get("face")!=face or "u" not in lock:
                continue
            if hits_rod_end(sheet,lock,r):
                return "与锁杆端头重叠"
            a,c = lock["u"],lock["y"]
            t = 62 if lock["kind"]=="MS821" else 19
            if overlap(r,(a-19,c-t,a+19,c+t)) or (lock["kind"]=="MS821" and x<a+12 and X>a-12):
                return "与门锁或锁杆重叠"
        for hole in manual:
            if hole["face"]==face and hole["id"] not in b.get("reused",()) and overlap(r,box(hole),.5):
                if not hole_checks.allow(hole,"box","与"+b["name"]+"安装范围重叠",r,
                                         at=((r[0]+r[2])/2,(r[1]+r[3])/2),target="points"):
                    return "与已有孔 "+hole["id"]+" 重叠"
        if d+core["gauge"]["door"]>spec["depth"]-27.5:
            return "与安装板重叠"
        if ground and d+core["gauge"]["door"]>layout["innerDoor"]["config"]["recess"]-fit.AE_PROFILE["controls"]["jointFit"]["clearance"]:
            gap = layout["innerDoor"]["config"]["recess"]-d-core["gauge"]["door"]
            if gap < 0 or not hole_checks.fit_gap(b, "与内门间隙不足", [gap,layout["innerDoor"]["config"]], "inner"):
                return "与内门间隙不足，请增加内门进深"
        return ""

    for b in all_boxes:
        o = b["option"]
        if not o:
            continue
        active.append(b)
        dx,dy = o["dx"]/2,o["dy"]/2
        for a in (-dx,dx):
            for t in ((dy,-dy) if o["count"]==4 else (dy,)):
                du,dv = ((a,t),(-t,a),(-a,-t),(t,-a))[b["turn"]]
                p = dict(face=b["face"],u=mm(b["u"]+(-du if b["right"] else du)),v=mm(b["y"]+dv))
                b["points"].append(p)
                if o["mode"]=="screw":
                    candidate = dict(p,id=next(ids),type="circle",diameter=o["bore"])
                    cuts, reused = openings.split_cuts([candidate],manual)
                    holes.extend(cuts)
                    if reused:
                        b.setdefault("reused",[]).extend(reused)
                    kits["资料盒螺钉紧固组件","套"] += 1
                elif o["mode"]=="weld":
                    marks.append(p)
                    kits["资料盒种焊螺柱","根"] += 1
                    kits["资料盒紧固螺母及垫圈","套"] += 1
        b["issue"] = conflict(b)
        if b["issue"]:
            issues.append(b["name"]+" · "+b["issue"])
    if not active and not ground:
        return None
    selected = { (o["id"],o["index"]):o for o in cfg["boxes"] }
    if any(o["version"]!=selected.get((o["id"],o["index"]),o)["version"] for o in (b["option"] for b in active)):
        issues.append("资料盒模型版本变动，请重新核对固定点")
    signature = ""
    if (holes or marks or any(b.get("reused") for b in active) or ground and cfg["mark"]) and not issues:
        context = [spec,core["gauge"],core["wrap"],edge,brace,active,ground,cfg["mark"],groups,
                   layout.get("innerDoor",{}).get("config"),core.get("earth"),
                   [[k.get(key) for key in ("kind","face","u","y")] for k in locks],
                   [dict((k,h[k]) for k in ("id","face","u","v","type","width","height","diameter","contour") if k in h)
                    for h in manual if h["face"] in ("door","door_right","left","right")]]
        signature = sha256(json.dumps(json.loads(encoded(context),parse_int=float),sort_keys=True).encode()).hexdigest()
    return dict(config=cfg,ground=ground,boxes=active,issues=list(dict.fromkeys(issues)),check=signature,
                pending=bool(signature and signature!=cfg.get("approved")),
                holes=openings.normalize(holes) if signature else [],marks=marks if signature else [],
                kits=[dict(name=k,unit=u,perUnit=v) for (k,u),v in kits.items()])


def attach(sheet,manual=(),parts=()):
    core = sheet.get("structurePlan")
    if not core:
        return
    core.pop("fastening",None)
    data = plan(sheet,core,manual,sheet.get("fixingPlan",{}),parts,sheet.get("lockPlan",()))
    if data:
        core["fastening"] = data


def apply(payload,sheet,initial):
    core = payload.get("structurePlan")
    if not core or core["issues"]:
        return
    params = payload["parameters"]
    linked = set(params.get("fixingHoleIds",())) | set(params.get("lockHoleIds",()))
    manual = [h for h in params["holes"] if h["id"] not in linked]
    parts = payload.get("assembly",())
    data = plan(sheet,core,manual,payload.get("fixingPlan",{}),parts,payload.get("lockPlan",sheet.get("lockPlan",())))
    if not data:
        return
    core["fastening"] = data
    cfg = data["config"]
    for part in parts:
        instances = [dict(b["option"]["rule"], face="right" if b["right"] else "left")
                     for b in data["boxes"] if b["option"]["id"]==part["id"]]
        if not instances or not any(b["id"]==part["id"] for b in cfg["boxes"]):
            continue
        row = next(r for r in sheet["rows"] if r["id"]==part["id"])
        definition = row["fitting"]
        if part.get("placement") or len(instances)!=part["perUnit"] or row["modelVersion"]!=part.get("version"):
            data["issues"].append("请核对资料盒工程位置与版本")
        elif not data["issues"]:
            # The delivered mesh and the generated features share one resolved pose.
            part.update(state="placeable",note="内侧试装",
                        partId="fit_"+sha256(part["id"].encode()).hexdigest()[:16],
                        trialFit=dict(template="box",size=definition["size"],revision=definition["revision"],
                                      digest=definition.get("digest"),back=row["code"]=="FJ.A4",instances=instances))
    if initial and data["check"]:
        data["pending"] = True
    if initial or data["issues"] or data["pending"]:
        need(initial or (hole_checks.model_only() and not data["issues"]), " · ".join(data["issues"]) or "请技术岗核对固定点后再出图。")
        return
    machining = params["structureMachining"]
    if cfg["mark"] and data["ground"]:
        g = data["ground"]
        machining["wrapMarks"] = [[p["face"],p["depth"],p["v"]] for p in g["marks"]]
        machining["innerGround"] = {k:v for k,v in g.items() if k not in ("marks","issue")}
    for p in data["marks"]:
        machining.setdefault(p["face"]+"Marks",[]).append([p["u"],p["v"]])
    if data["holes"]:
        params.setdefault("fixingHoleIds",[]).extend(h["id"] for h in data["holes"])
        params["holes"] = openings.normalize([*params["holes"],*data["holes"]])


def describe(data):
    if not data:
        return "无"
    parts = []
    g = data["ground"]
    if g:
        parts.append(f'内门六点 · 接地 {g["x"]:g}/{g["y"]:g} × {g["length"]:g} · '+
                     ("焊点" if data["config"]["mark"] else "定位"))
    for b in data["boxes"]:
        o = b["option"]
        mode = {"screw":f'开孔 Ø{o["bore"]:g}',"weld":"种焊","locate":"定位"}[o["mode"]]
        parts.append(f'{b["name"]} {"右" if b["right"] else "左"} · {b["x"]:g}/{b["y"]:g} · '
                     f'{o["count"]} 点 {o["dx"]:g}×{o["dy"]:g} · {mode}')
    return "，".join(parts)
