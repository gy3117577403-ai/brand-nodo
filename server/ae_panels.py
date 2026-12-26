"""Panel machining is derived from the selected drawing and the current leaf.
All stored positions use percentages of the usable face. No catalog prices here.
"""
from collections import Counter
from hashlib import sha256
import json
from math import ceil, floor

import engineering_openings as openings
import ae_controls
import ae_entry
import ae_fastening
import material_fittings
import engineering_hole_checks as hole_checks
from workspace_common import encoded, need

RULE = material_fittings.AE_PROFILE["panels"]
TEMPLATES = RULE["templates"]
FACES = ("door", "door_right", "back", "left", "right")
KNOWN = {"30102000002":"MS813","30104000002":"MS821"}
DEFAULT = dict(brace=RULE["brace"],lock=RULE["lock"],vents=[])
MESSAGE = "请核对门板和通风设置。"


def brace_profile(cfg):
    """Only an explicit drawing on the registered V1 pair selects a fixed section."""
    if "braceVariant" not in cfg:
        return None
    profile = next((v for v in material_fittings.AE_PROFILE["doorBraceVariants"]
                    if v["code"] == cfg["braceVariant"]), None)
    need(profile and cfg.get("braceRevision") == material_fittings.AE_PROFILE["doorBraceRule"]["revision"],
         "弯角件图号或装配版本无效，请重新选配。")
    return None if cfg.get("braceDisabled") else dict(profile)


def brace_spans(brace, width, dual, clearance=0):
    """Door-local U. Both Z feet extend towards the middle of the leaf."""
    inset = brace["inset"]
    latch = width - brace.get("seam", inset + (35 if dual else 0))
    profile = brace.get("profile")
    if profile:
        offset = material_fittings.AE_PROFILE["doorBraceRule"]["holeOffset"]
        outer = profile["frontX"] - offset
        inner = profile["width"] - outer
    else:
        inner = outer = material_fittings.AE_PROFILE["doorBraceRule"]["width"] / 2
    return ((inset-outer-clearance, inset+inner+clearance),
            (latch-inner-clearance, latch+outer+clearance))


def brace_lock_issue(cfg, brace, width, dual, kind, edge):
    if cfg.get("braceDisabled"):
        return ""
    profile = brace_profile(cfg)
    radius = 16.7 if kind == "MS821" else 13
    if profile and profile["profile"] == "Z":
        # The lock overlaps the wide Z foot in depth, so compare against
        # the real asymmetric section rather than the original C envelope.
        left, right = brace_spans(dict(brace, profile=profile), width, dual)
        u = width-edge
        if u+radius >= right[0] and u-radius <= right[1]:
            target = "中缝侧" if dual else "锁侧"
            return f"Z 型弯角件与 {kind} 重叠，请将{target}基准边距调至 {ceil(edge+radius)} mm 或更换门锁。"
        if u+radius >= left[0] and u-radius <= left[1]:
            return "与铰链侧弯角件重叠"
    else:
        inset = brace["inset"]
        latch = brace.get("seam", inset+(35 if dual else 0))
        if abs(edge-latch) <= 8+radius or abs(width-edge-inset) <= 8+radius:
            return "与门内加强件重叠"
    return ""


def brace_hold(payload):
    machining = (payload.get("parameters") or {}).get("structureMachining") or {}
    panels = (payload.get("structurePlan") or {}).get("panels") or {}
    variant = (machining.get("brace") or {}).get("variant") or (panels.get("brace") or {}).get("variant")
    if variant:
        return f"{variant} 弯角件试装，孔位与装配待核，暂停加工出图。"


def number(x, lo, hi):
    need(type(x) in (float,int) and lo <= x <= hi, MESSAGE)
    return round(x, 6)


def options(raw):
    need(isinstance(raw,dict) and raw.keys()-{"approved","braceRevision","braceVariant","strips","braceDisabled"} == DEFAULT.keys(), MESSAGE)
    b, lock, vents = (raw[k] for k in ("brace","lock","vents"))
    need(isinstance(b,dict) and b.keys()-{"seam"}==RULE["brace"].keys(), MESSAGE)
    need(isinstance(lock,dict) and lock.keys()-{"drive","keeper","followAssembly"}==RULE["lock"].keys(), MESSAGE)
    need(lock["kind"] in ("stock","none","MS813","MS821",*TEMPLATES)
         and type(lock["count"]) is int and lock["count"] in (1,2)
         and (lock["count"]==1 or lock["kind"]=="MS813")
         and all(type(lock[k]) is bool for k in ("sync","cut")), MESSAGE)
    out = dict(brace=dict(inset=number(b["inset"],26,500),end=number(b["end"],20,500)),
               lock=dict(lock,edge=number(lock["edge"],0,5000),top=number(lock["top"],0,100),
                         bottom=number(lock["bottom"],0,100)),vents=[])
    if "seam" in b:
        out["brace"]["seam"] = number(b["seam"],26,500)
    if "followAssembly" in lock:
        need(lock["followAssembly"] is True and lock["kind"] in KNOWN.values(), MESSAGE)
    if "keeper" in lock:
        need(lock["kind"]=="MS813", MESSAGE)
        out["lock"]["keeper"]=number(lock["keeper"],1,15)
    if "drive" in lock:
        drive = lock["drive"]
        need(lock["kind"]=="MS830" and isinstance(drive,dict) and drive.keys()==RULE["transmission"].keys(),MESSAGE)
        out["lock"]["drive"] = {key:number(drive[key],lo,hi) for key,lo,hi in
                                (("upper",10,400),("lower",10,400),("guide",24,400),("stroke",1,22))}
    if lock["sync"] and lock["count"]==2:
        out["lock"]["bottom"]=round(100-out["lock"]["top"],6)
    need(isinstance(vents,list) and len(vents)<=24,"每柜最多 24 组通风件。")
    filter_rows = set()
    for v in vents:
        need(isinstance(v,dict) and v.keys()-{"filterRow"}=={"face","model","kit","x","z","cut","bore"} and
             v["face"] in FACES and type(v["model"]) is int and 0<=v["model"]<len(RULE["vents"]) and
             v["kit"] in ("filter","fan","pair") and type(v["cut"]) is bool, MESSAGE)
        if "filterRow" in v:
            row = v["filterRow"]
            need(row in ("top","bottom") and row not in filter_rows and v["model"]==2 and
                 v["kit"]=="pair" and v["face"] in ("left","right"),
                 "左右侧 9803 过滤网与 1238 风机组合的上、下排各限一组。")
            filter_rows.add(row)
        template = RULE["vents"][v["model"]]
        need(v["kit"]=="filter" or template["fan"], "该图未指定配套风机。")
        bore = number(v["bore"],2,10)
        need(v["model"]==2 or bore==template["bore"],"固定孔径应与原图一致。")
        need(not (v["model"]==5 and v["kit"]=="filter" and v["cut"]), "国产 9802 单独滤网不加工。")
        out["vents"].append(dict(v,x=number(v["x"],0,100),z=number(v["z"],0,100),bore=bore))
    # Hand selection owns the existing pair, never a second assembly or priced item.
    if "braceDisabled" in raw:
        need(type(raw["braceDisabled"]) is bool, MESSAGE)
        if raw["braceDisabled"]:
            out["braceDisabled"] = True
    if "strips" in raw:
        strips = raw["strips"]
        need(isinstance(strips,dict) and set(strips)=={"revision","rows"}
             and type(strips["revision"]) is int and strips["revision"]>0
             and isinstance(strips["rows"],list) and 1<=len(strips["rows"])<=2
             and all(isinstance(row,list) and len(row)<=400 and all(type(k) is int and abs(k)<=400 for k in row)
                     for row in strips["rows"]) and any(strips["rows"]), "请核对门安装条的门扇与孔排。")
        out["strips"] = strips
    if "braceRevision" in raw:
        revision = raw["braceRevision"]
        need(type(revision) is int and revision == material_fittings.AE_PROFILE["doorBraceRule"]["revision"],
             "弯角件规则版本已变更，请重新试装。")
        out["braceRevision"] = revision
    if "braceVariant" in raw:
        brace_profile(raw)
        out["braceVariant"] = raw["braceVariant"]
    if "approved" in raw:
        need(isinstance(raw["approved"],str) and len(raw["approved"])==64,MESSAGE)
        out["approved"]=raw["approved"]
    return out


def selected(sheet):
    source = sheet.get("structurePlan",{}).get("config",{})
    return source.get("panels",DEFAULT)


def lock_positions(standard, model, kind):
    if standard:
        return standard["double" if model == "AE-202" else "single"].get(kind)


def brace_position(sheet, cfg, core=None):
    """Only the resolved plan receives automatic insets. Never pin them in the user's settings."""
    core = core if core is not None else sheet.get("structurePlan", {})
    rule = core.get("doorBraceRule") or sheet.get("doorBraceRule") or material_fittings.AE_PROFILE["doorBraceRule"]
    b = cfg["brace"]
    if "seam" in b or b["inset"] != RULE["brace"]["inset"]:
        return b
    kind = next((KNOWN[r["code"]] for r in sheet.get("rows",()) if not r.get("depth") and r.get("code") in KNOWN), None)
    standard = core.get("lockBraceRule") or sheet.get("lockBraceRule")
    pos = lock_positions(standard, sheet["spec"]["model"], kind)
    if not pos:
        return b
    half = rule["width"]/2
    return dict(b, inset=pos["hinge"]+half, seam=pos["latch"]+half)


def lock_rule(rule, kind, index, count, cfg, pos=None):
    lock = cfg["lock"]
    chosen = lock["kind"] == kind and lock["count"] == count
    if chosen and not lock.get("followAssembly"):
        y = lock["bottom" if index else "top"]
        return dict(rule,face="right",side="outside",across="latch",x=lock["edge"],
                    vertical="ratio",y=round(y,3),turn=0,cut=lock["cut"],allowance=rule.get("allowance",0))
    if chosen:
        rule = dict(rule, cut=lock["cut"])
    if pos:
        pair = kind=="MS813" and count==2
        return dict(rule, face="right", across="latch", x=pos["edge"],
                    vertical=("bottom" if index else "top") if pair else "center",
                    y=(pos["end"] if index else pos.get("topEnd", pos["end"])) if pair else 0)
    if kind=="MS813" and count==2:
        from material_standards import LOCK_POLICY
        return dict(rule, face="right", vertical="ratio",
                    y=LOCK_POLICY["lowerPercent" if index else "upperPercent"])
    return rule


def dims(spec,face):
    if face in ("door","door_right"):
        return spec["width"]/(2 if spec["model"]=="AE-202" else 1)-5, spec["height"]-6
    return (spec["width"] if face=="back" else spec["depth"]-20),spec["height"]


def make_lock(kind,face,u,v):
    return [dict({k:t for k,t in h.items() if k!="dy"},face=face,u=round(u,6),v=round(v+h["dy"],6))
            for h in TEMPLATES[kind]]


def size(h):
    return [h.get(k,h.get("diameter")) for k in ("width","height")]


def box(h):
    w,hgt = size(h)
    return h["u"]-w/2,h["v"]-hgt/2,h["u"]+w/2,h["v"]+hgt/2


def overlap(a,b,space=0):
    return all(min(a[i+2],b[i+2])+space>max(a[i],b[i]) for i in (0,1))


def occupied_boxes(sheet,parts):
    for b in ae_fastening.boxes(sheet,parts,sheet.get("structurePlan",{})):
        yield b["face"],b["bounds"],b["name"]


def transmission(lock, face, width, height):
    d=lock.get("drive")
    if not d or lock["kind"]!="MS830":
        return None
    g=RULE["gear"]
    u,v=width-lock["edge"],height*lock["top"]/100
    def rod(sign,end):
        start=v+(g["rise"] if sign>0 else -g["fall"])
        length=round(sign*(end-start),3)
        return dict(start=round(start,3),end=round(end,3),length=length,guide=round(end-sign*d["guide"],3))
    return dict(face=face,u=u,v=v,stroke=d["stroke"],upper=rod(1,height-d["upper"]),lower=rod(-1,d["lower"]))


def hits_rod_end(sheet, lock, bounds):
    """Check the moving roller sweep and the separate door-fixed guide footprint."""
    drive=sheet.get("linkage",{}).get("drive")
    if not drive or lock.get("kind")!="MS821":
        return False
    guide=material_fittings.AE_PROFILE["rodGuide"]
    half=guide["width"]/2
    block=((sheet.get("structurePlan") or {}).get("lockBraceRule") or sheet.get("lockBraceRule") or {}).get("guide")
    if block:
        spec=sheet["spec"]
        right=spec["model"]=="AE-202" or spec.get("hinge")=="right"
        cx=block["edge"] if right else spec["width"]-5-block["edge"]
        hw=block["width"]/2
    for row in sheet.get("rows",()):
        rod=row.get("rod")
        if not rod or not rod.get("length") or rod.get("issue"):
            continue
        sign=1 if rod["side"]=="top" else -1
        if block:
            low=spec["height"]-6-block["end"]-block["length"] if sign==1 else block["end"]
            if overlap(bounds,(cx-hw,low,cx+hw,low+block["length"]),.5):
                return True
        z=drive["shaft"]+sign*(rod["length"]-material_fittings.AE_PROFILE["pin"])
        u=lock["u"]
        stroke=(block or {}).get("stroke", material_fittings.AE_PROFILE["lockBraceRule"]["guide"]["stroke"])
        stop=z-sign*(guide["length"]+stroke)
        if overlap(bounds,(u-half,min(z,stop),u+half,max(z,stop)),.5):
            return True
    return False


def strip_layout(sheet, core, request, brace, manual, locks, groups, parts, drive, issues):
    """Rows are offsets from the nearest common pair of brace holes, lower on ties."""
    spec, rule, base = sheet["spec"], core.get("doorStripRule"), core.get("doorBraceRule")
    dual = spec["model"]=="AE-202"
    scope = "AE-202" if dual else "AE-101:"+spec["hinge"]
    need(rule and base and request["revision"]==rule["revision"] and scope in rule["scopes"]
         and base["pitch"]==rule["pitch"], "当前门安装条版次与弯角件不匹配，请重新选配。")
    width,height = dims(spec,"door")
    pitch,half = rule["pitch"],rule["width"]/2
    left = brace["inset"]+base["holeOffset"]
    right = width-brace.get("seam",brace["inset"]+(base["seamExtra"] if dual else 0))-base["holeOffset"]
    start,stop = left-rule["end"],right+rule["end"]
    length = round(stop-start,6)
    n = max(0,floor((length-2*rule["minMargin"])/pitch)+1)
    if length<2*rule["relief"]+2*rule["radius"] or not n or not brace["count"]:
        issues.append("门安装条缺少可用孔位，请调整弯角件。")
    if len(request["rows"]) != (2 if dual else 1):
        issues.append("请按当前柜型重新选择门安装条的门扇。")
    points = []
    occupied = list(occupied_boxes(sheet,parts))
    occupied += [(g["face"],g["bounds"],g["name"]) for g in groups]
    occupied += [(h["face"],box(h),"门板开孔") for h in manual if h["face"].startswith("door")]
    if drive:
        u,r = drive["u"],RULE["gear"]["reach"]
        occupied.append(("door_right" if dual else "door",[u-r,drive["lower"]["end"],u+r,drive["upper"]["end"]],"MS830 传动"))
    count=brace["count"]
    mid=(count-1)//2
    for leaf, rows in enumerate(request["rows"]):
        face = "door_right" if leaf else "door"
        if len(set(rows))!=len(rows):
            issues.append("门安装条占用了同一排孔，请上下错开。")
        for offset in rows:
            index = mid+offset
            if not 0<=index<count:
                issues.append("门安装条超出弯角件排孔范围，请向中间移动。")
                continue
            z = round(height/2+(index-(count-1)/2)*pitch,6)
            box2d = [start,z-half,stop,z+half]
            if min(start,width-stop,z-half,height-z-half)<23:
                issues.append("门安装条进入门板折边或密封带。")
            for side,bounds,name in occupied:
                if face==side and overlap(box2d,bounds):
                    issues.append("门安装条与"+name+"重叠，请换一排孔。")
            for lock in locks:
                if lock.get("face")!=face or "u" not in lock:
                    continue
                u,v=lock["u"],lock["y"]
                large=lock["kind"]=="MS821"
                extent=62 if large else 19
                if (overlap(box2d,(u-19,v-extent,u+19,v+extent)) or
                    large and (start<u+12 and stop>u-12 or hits_rod_end(sheet,lock,box2d))):
                    issues.append("门安装条与"+lock["kind"]+" 锁具或锁杆重叠，请调整位置。")
            points.append(dict(face=face,step=offset,row=index+1,z=z))
    return dict(revision=rule["revision"],length=length,span=round(right-left,6),start=round(start,6),
                count=n,first=round((length-(n-1)*pitch)/2,6),points=points,perUnit=len(points),
                low=-mid,high=count-1-mid,seat=core["gauge"]["door"]+brace.get("profile",base)["depth"])


def plan(sheet, core, manual=(), locks=(), fixture=None, parts=()):
    spec=sheet["spec"]
    cfg=core["config"].get("panels",DEFAULT)
    rule=core.get("doorBraceRule") or sheet.get("doorBraceRule")
    standard=rule or material_fittings.AE_PROFILE["doorBraceRule"]
    enabled = not cfg.get("braceDisabled")
    profile = brace_profile(cfg)
    if enabled and "braceRevision" in cfg:
        scope = spec["model"] + (":" + spec.get("hinge", "") if spec["model"]=="AE-101" else "")
        need(rule and cfg["braceRevision"]==rule["revision"] and scope in rule["scopes"],
             "本柜未匹配弯角件装配规则，请重新核对柜型和版本。")
    b=brace_position(sheet,cfg,core)
    lock=cfg["lock"]
    dual=spec["model"]=="AE-202"
    door="door_right" if dual else "door"
    width,height=dims(spec,door)
    length=spec["height"]-2*b["end"]
    count=max(0,floor((length-2*standard["minMargin"])/standard["pitch"])+1)
    brace=dict(length=length,count=count,inset=b["inset"],end=b["end"],endBore=standard["endBore"])
    if rule:
        brace.update(perUnit=rule["perLeaf"]*(2 if dual else 1),
                     first=(length-(count-1)*rule["pitch"])/2 if count else None,
                     revision=rule["revision"],endPending=rule["pending"])
    if profile:
        brace.update(variant=profile["code"], profile=profile, length=profile["length"],
                     count=profile["count"], first=profile["first"], endBore=profile["endBore"], endPending=True)
    # Preserve the setup and strip hole rows, never emit hardware for a
    # suspended pair. Reactivating rechecks the current leaf and lock.
    if not enabled:
        brace.update(perUnit=0, count=0, first=None)
    inset=b["inset"]
    if "seam" in b:
        brace["seam"] = b["seam"]
    right=width-b.get("seam",inset+(standard["seamExtra"] if dual else 0))
    issues,groups,holes,reviews=[],[],[],[]
    if profile:
        if abs(length-profile["length"])>1e-6:
            issues.append(f'{profile["code"]} 长度固定为 {profile["length"]} mm，请核对柜高和上下端距。')
        for item in locks:
            if profile["profile"]=="Z" and "edge" in item and (reason := brace_lock_issue(cfg,b,width,dual,item["kind"],item["edge"])):
                issues.append(reason)
    kits=Counter()
    if "keeper" in lock and not (sheet.get("lockBraceRule") or core.get("lockBraceRule")):
        if not dual:
            issues.append("中缝锁扣仅适用于双门")
        elif round(44+lock["keeper"]-5-lock["edge"],2)<=0:
            issues.append("锁舌未搭接试装锁扣")
        kits[f'MS813 中缝锁扣 {lock["keeper"]:g} mm（试装待核）']+=lock["count"]
    spans = brace_spans(brace,width,dual)
    if enabled and (count<1 or right-inset<30 or spans[0][1]>=spans[1][0]):
        issues.append("弯角件长度或左右间距不足")
    if lock["count"]==2 and not lock.get("followAssembly") and lock["top"]<=lock["bottom"]:
        issues.append("上锁应高于下锁")
    picked=[r for r in sheet["rows"] if not r.get("depth") and r.get("code") in KNOWN]
    if lock["kind"] in KNOWN.values() and (len(picked)!=1 or KNOWN[picked[0]["code"]]!=lock["kind"]
                                            or picked[0]["perUnit"]!=lock["count"]):
        issues.append("锁具与清单不一致，请重新应用门锁")
    if lock["kind"] in TEMPLATES and picked:
        issues.append("请先移除原门锁，再应用图纸锁孔")
    if lock["kind"] in KNOWN.values() and "lockPlan" in sheet and not locks:
        issues.append("未匹配有效的锁具模型或安装规则")
    if lock["kind"]=="none" and picked:
        issues.append("清单仍有门锁，请核对选配")
    if lock["kind"] in TEMPLATES and any(r.get("code") in ("30199000155","30199000156")
                                          and not r.get("depth") for r in sheet["rows"]):
        issues.append("请核对原锁杆用量，不自动套用新锁")
    existing=list(manual)
    if enabled and (b!=DEFAULT["brace"] or "braceRevision" in cfg):
        for hole in manual:
            if not hole["face"].startswith("door"):
                continue
            x,z,X,Z=box(hole)
            if z<height-b["end"]+3 and Z>b["end"]-3 and any(x<hi+2 and X>lo-2 for lo,hi in spans):
                basis = dict(b,variant=profile["code"]) if profile else b
                if not hole_checks.allow(hole,"brace","与门板弯角件重叠",basis,target="panels"):
                    issues.append("弯角件与已有孔 "+hole["id"]+" 重叠")
    for group in locks:
        existing.extend(group.get("holes",()))
    if fixture:
        existing.extend(fixture.get("holes",()))
    used={h["id"] for h in existing}
    tags=(f"H{i}" for i in range(7001,8000) if f"H{i}" not in used)
    mirror = not dual and spec.get("hinge")=="right"
    pads=[("back",spec["width"]-x if mirror else x,z,6) for x,z in core["studs"]]
    pads.extend((f,spec["depth"]-y,z,5) for f,y,z in core.get("earthPoints") or
                [[face,*core["earth"]] for face in ("left","right")])
    pads.extend(("back",x,z,9.1) for x in (20,spec["width"]-20) for z in (20,spec["height"]-20))
    boxes=list(occupied_boxes(sheet,parts)) if cfg["vents"] or lock["kind"] in TEMPLATES else []
    foam=sheet["linkage"]["settings"]
    margin=max(18,foam.get("inset",17)+foam.get("radius",6) if foam.get("foam",True) else 0)
    if enabled and "braceRevision" in cfg:
        # Check the outer foot against the inner edge of the existing rounded seal.
        # A tangent nominal envelope remains a trial, not clearance certification.
        side=min(spans[0][0],width-spans[1][1])
        tip=b["end"]-(spec["height"]-height)/2
        path_rule=foam.get("foamRule")
        corner=path_rule["outer"] if path_rule else foam.get("corner",16)
        centre=foam.get("inset",17)+corner
        vertical=path_rule["edge"]+corner if path_rule else centre
        radius=corner-foam.get("radius",6)
        if min(side,tip)<margin:
            issues.append("弯角件进入门板折边或密封带，请增大边距")
        elif foam.get("foam",True) and max(0,centre-side)**2+max(0,vertical-tip)**2>radius**2+1e-8:
            issues.append("弯角件与密封条转角重叠，请增大距柜顶和柜底的距离")
        for side,rect,name in occupied_boxes(sheet,parts):
            x,z,X,Z=rect
            if side.startswith("door") and z<height-b["end"]+3 and Z>b["end"]-3 and any(
                    x<hi and X>lo for lo,hi in spans):
                issues.append("弯角件与"+name+"重叠，请调整门边距或资料盒位置")
    # Reserve existing through holes, welds, both braces and hardware, even when viewing a bare panel.
    def obstacle(face,r,vent=False,reused=()):
        w,h=dims(spec,face)
        x,z,X,Z=r
        leaf=face.startswith("door")
        if face=="door_right" and not dual:
            return "柜型已变化，请重选门板"
        edge = margin if leaf else 12
        meeting = (foam.get("foamRule") or {}).get("meeting", {})
        lock_edge = 18 if dual and leaf and meeting.get("rightOpen" if face == "door_right" else "leftOpen") else edge
        if min(x,z,h-Z)<edge or w-X<lock_edge:
            return "靠近折边或密封带"
        if vent and face in ("left","right") and fixture:
            # The side-board U datum is at the back. Inside parts are positioned from the front.
            hand=("right" if face=="left" else "left") if not dual and spec.get("hinge")=="right" else face
            for part in fixture.get("interior",{}).get("parts",()):
                if part["position"]["face"]==hand:
                    _,y0,z0,_,y1,z1=part["bounds"]
                    if overlap(r,(spec["depth"]-y1,z0,spec["depth"]-y0,z1),.5):
                        return "与"+part["name"]+"重叠"
            for post in fixture.get("innerDoor",{}).get("parts",()):
                if post["kind"]!="leaf" and post["hand"]==hand:
                    _,y0,z0,_,y1,z1=post["bounds"]
                    if overlap(r,(spec["depth"]-y1,z0,spec["depth"]-y0,z1),.5):
                        return "与内门立柱重叠"
        if enabled and leaf and any(x<hi+1 and X>lo-1 and z<h-b["end"]+3 and Z>b["end"]-3 for lo,hi in spans):
            return "与门内弯角件重叠"
        for side,a,c,t in pads:
            if face==side and overlap(r,(a-t,c-t,a+t,c+t)):
                return "与原孔或螺柱重叠"
        for other in existing:
            if other["id"] not in reused and other["face"]==face and overlap(r,box(other),.5):
                if not hole_checks.allow(other,"vent" if vent else "panel","与"+("通风件" if vent else "门板配件")+"安装范围重叠",
                                         r,at=((x+X)/2,(z+Z)/2),target="panels"):
                    return "与已有孔 "+other["id"]+" 重叠"
        for side,rect,name in boxes:
            if side==face and overlap(r,rect,.5):
                return "与"+name+"重叠"
        if vent and leaf:
            for g in locks:
                if g.get("face")!=face or "u" not in g:
                    continue
                if hits_rod_end(sheet,g,r):
                    return "与锁杆端头重叠"
                a,c=g["u"],g["y"]
                tall=62 if g["kind"]=="MS821" else 19
                if overlap(r,(a-19,c-tall,a+19,c+tall)) or (g["kind"]=="MS821" and x<a+12 and X>a-12):
                    return "与门锁或锁杆重叠"
        if any(g["face"]==face and overlap(r,g["bounds"],1) for g in groups):
            return "与其他孔组重叠"
        return ""

    def append(face,name,at,rect,rows,check=False,vent=False,enabled=True):
        fresh, reused = openings.split_cuts(rows,manual)
        reason=obstacle(face,rect,vent,reused)
        rows = fresh if enabled else []
        if reason:
            issues.append(name+" · "+reason)
        if check and enabled and (rows or reused):
            reviews.append(name)
        for h in rows:
            h["id"]=next(tags)
        groups.append(dict(face=face,name=name,at=at,bounds=rect,ids=[h["id"] for h in rows],issue=reason))
        if reused and enabled:
            groups[-1]["reused"] = reused
        holes.extend(rows)

    kind=lock["kind"]
    drive=transmission(lock,door,width,height)
    if drive:
        gear=RULE["gear"]
        x=drive["u"]
        rect=[x-gear["reach"],drive["lower"]["end"],x+gear["reach"],drive["upper"]["end"]]
        fault=obstacle(door,rect)
        if fault:
            issues.append("MS830 传动 · "+fault)
        for key,title in (("upper","上"),("lower","下")):
            length_rod=drive[key]["length"]
            if length_rod < lock["drive"]["guide"]+48 or lock["drive"]["guide"] < drive["stroke"]+8:
                issues.append("MS830 "+title+"杆导向座行程不足")
            if length_rod>0:
                kits[f"MS830 {title}传动杆 {length_rod:g} mm（试装）"]+=1
        kits["MS830 传动盒（试装）"]+=1
        kits["MS830 导向座（试装）"]+=2
    if kind in TEMPLATES:
        u=width-lock["edge"]
        v=height*lock["top"]/100
        rows=make_lock(kind,door,u,v)
        rectangles=[box(h) for h in rows]
        extent=[f(r[i] for r in rectangles) for i,f in enumerate((min,min,max,max))]
        append(door,kind,[u,v],extent,rows,True,enabled=lock["cut"])
        kits[kind+" 锁具（图纸示意）"]+=1
    for n,row in enumerate(cfg["vents"]):
        face=row["face"]
        w,h=dims(spec,face)
        u,v=round(w*row["x"]/100,6),round(h*row["z"]/100,6)
        idx,kit=row["model"],row["kit"]
        t=RULE["vents"][idx]
        a,g=t["size"],t["pitch"]/2
        if kit!="fan":
            kits[t["name"]+" 过滤网"]+=2 if idx==5 and kit=="pair" else 1
        if kit!="filter":
            kits[t["fan"]+" 风机"]+=1
        vent_cuts=[dict(type="rectangle",face=face,u=u,v=v,width=a,height=a)]
        vent_cuts.extend(dict(type="circle",face=face,diameter=row["bore"],u=round(u+i*g,6),v=round(v+j*g,6))
                     for i in (-1,1) for j in (-1,1))
        r=g+max(5,row["bore"]/2)
        if kit!="filter" and face in ("back","left","right"):
            fan=core["wrap"]+min(32,a*.26)+(8 if idx==5 and kit=="pair" else 0)
            radius=r if idx==5 and kit=="pair" else a/2
            lip=core["config"]["lip"] if core.get("folded") else core["gauge"]["mount"]
            left, base = core.get("origin",[27.5,17.5])
            right, top = left+core.get("width",spec["width"]-55), base+core.get("height",spec["height"]-35)
            front_x = spec["width"]-u if mirror else u
            if face=="back" and fan>25 and front_x+radius>left and front_x-radius<right and v+radius>base and v-radius<top:
                issues.append(f'通风件 {n+1} 风机与安装板重叠')
            if face!="back" and fan>(left if (face=="left")!=mirror else spec["width"]-right) and u-radius<25+lip and u+radius>25 and v+radius>base and v-radius<top:
                issues.append(f'通风件 {n+1} 风机与安装板或折边重叠')
        if face in ("left","right"):
            for p in (fixture or {}).get("crossbars",{}).get("parts",[]):
                if any(overlap((spec["depth"]-q[4],q[2],spec["depth"]-q[1],q[5]), (u-r,v-r,u+r,v+r),.5)
                       for q in p.get("supports",())):
                    issues.append("通风件 "+str(n+1)+" 与横装侧支承重叠")
        if drive and face==door and overlap(rect,(u-r,v-r,u+r,v+r),.5):
            issues.append("通风件 "+str(n+1)+" 与 MS830 传动重叠")
        append(face,t["name"]+" · "+str(n+1),[u,v],[u-r,v-r,u+r,v+r],vent_cuts,idx in (2,5),True,enabled=row["cut"] and not (idx==5 and kit=="filter"))
    strips = strip_layout(sheet,core,cfg["strips"],brace,manual,locks,groups,parts,drive,issues) if enabled and cfg.get("strips") else None
    if issues:
        # Keep the drawing datums for editing but withhold the entire conflicting cut set.
        holes=[]
        reviews=[]
        for group in groups:
            group["ids"]=[]
    if reviews:
        # Browser round trips can reorder properties and turn 1.0 into 1.
        data=[spec,core["gauge"],core["wrap"],b,lock,cfg["vents"],holes]
        if profile:
            data.append(profile["code"])
        if any("reused" in item for item in groups):
            data.append([item.get("reused",[]) for item in groups])
        canonical=json.loads(encoded(data),parse_int=float)
        token=sha256(json.dumps(canonical,sort_keys=True).encode()).hexdigest()
    else:
        token=""
    return dict(**({"drive":drive} if drive else {}),config=cfg,double=dual,mirror=not dual and spec.get("hinge")=="right",
                brace=brace,**({"strips":strips} if strips else {}),
                groups=groups,holes=openings.normalize(holes),issues=list(dict.fromkeys(issues)),
                kits=[dict(name=k,perUnit=v,unit="件") for k,v in kits.items()],
                check=token,pending=reviews if token!=cfg.get("approved","") else [])


def describe(plan):
    if not plan:
        return "原图"
    p=plan["config"]
    b=plan["brace"]
    pending=" 试装待核" if b.get("endPending") else ""
    location = (f'铰链侧 / 锁侧中线 {b["inset"]:g} / {b["seam"]:g}' if "seam" in b
                else f'中线距门边 {b["inset"]:g}')
    data=["弯角件已停用"] if p.get("braceDisabled") else [f'弯角件 长 {b["length"]:g} · {location} · 端孔 Ø{b["endBore"]:g}{pending}']
    if b.get("variant"):
        data[0] += f' · {b["variant"]} · {b["profile"]["material"]} · t{b["profile"]["thickness"]:g}'
    if plan.get("strips"):
        rail=plan["strips"]
        data.append(f'门安装条 {rail["length"]:g} mm · {rail["perUnit"]} 根 · 孔排 '+
                    "、".join(("右门" if p["face"]=="door_right" else "左门" if plan["double"] else "")+str(p["row"]) for p in rail["points"]))
    faces=dict(door="左门" if plan.get("double") else "门板",door_right="右门",
               left="左侧板",right="右侧板",back="背板")
    if plan.get("mirror"):
        faces.update(left="右侧板",right="左侧板")
    kinds=dict(filter="滤网",fan="风机",pair="风机与滤网")
    start=len(plan["groups"])-len(p["vents"])
    for i,g in enumerate(plan["groups"]):
        detail=g["name"]
        if i>=start:
            vent=p["vents"][i-start]
            if "filterRow" in vent:
                detail+=" 上排" if vent["filterRow"]=="top" else " 下排"
            detail+=" "+kinds[vent["kit"]]+(f' Ø{vent["bore"]:g}' if vent["cut"] else "")
        data.append(f'{detail} {faces[g["face"]]} {g["at"][0]:g} × {g["at"][1]:g} · {len(g["ids"])} 孔')
    if plan.get("drive"):
        drive=plan["drive"]
        data.append(f'MS830 试装上杆 {drive["upper"]["length"]:g} · 下杆 {drive["lower"]["length"]:g} mm'
                    f' · 行程 {drive["stroke"]:g} · 导向距端 {p["lock"]["drive"]["guide"]:g} mm，导向点不钻孔')
    if plan["pending"]:
        data.append("待核孔")
    return "，".join(data)


def controls(sheet,core,manual,parts,locks):
    if "controls" not in core["config"]:
        return None
    attached=list(ae_fastening.boxes(sheet,parts,core))
    boxes=[(p["face"],p["bounds"],p["name"]) for p in attached]
    boxes.extend((g["face"],g["bounds"],g["name"]) for g in core["panels"]["groups"])
    drive=core["panels"].get("drive")
    if drive:
        u,r=drive["u"],RULE["gear"]["reach"]
        boxes.append((drive["face"],[u-r,drive["lower"]["end"],u+r,drive["upper"]["end"]],"MS830 传动"))
    strip=core["panels"].get("strips")
    if strip:
        half=core["doorStripRule"]["width"]/2
        a=strip["start"]
        boxes.extend((p["face"],[a,p["z"]-half,a+strip["length"],p["z"]+half],"门安装条") for p in strip["points"])
    work=ae_controls.plan(sheet,core,manual,locks,boxes,attached)
    core["controls"]=work
    return work


def attach(sheet, manual=(), parts=()):
    core=sheet.get("structurePlan")
    if not core:
        return
    data=plan(sheet,core,manual,sheet.get("lockPlan",()),sheet.get("fixingPlan"),parts)
    sheet["structurePlan"]=dict(core,panels=data)
    controls(sheet,sheet["structurePlan"],manual,parts,sheet.get("lockPlan",()))
    ae_entry.attach(sheet,manual)
    ae_fastening.attach(sheet,manual,parts)


def apply(payload, sheet, value, initial):
    params=payload["parameters"]
    if "panels" not in sheet.get("structurePlan",{}) and "panels" not in value["config"] and "controls" not in value["config"]:
        return
    linked=set(params.get("lockHoleIds",()))
    manual=[h for h in params["holes"] if h["id"] not in linked]
    sheet=dict(sheet,structurePlan=value)
    data=plan(sheet,value,manual,payload.get("lockPlan",sheet.get("lockPlan",())),sheet.get("fixingPlan"),payload.get("assembly",()))
    value["panels"]=data
    work=controls(sheet,value,manual,payload.get("assembly",()),payload.get("lockPlan",sheet.get("lockPlan",())))
    if work and (work["issues"] or work["pending"]):
        need(initial or (hole_checks.model_only() and not work["issues"])," · ".join(work["issues"]) or "请技术岗核对顶板种焊位置，或改为仅定位。")
    elif work and work["check"] and "structureMachining" in params:
        params["structureMachining"]["topMarks"]=[[p["u"],p["v"]] for p in work["marks"]]
    if "structureMachining" in params and data["config"].get("braceDisabled"):
        params["structureMachining"]["braceDisabled"] = True
    if data["issues"] or data["pending"]:
        fixed = data["brace"].get("variant")
        # A pending vent pattern withholds the cuts, not the selected brace.
        # Never substitute a standard rail when the fixed section cannot fit.
        need((initial and not fixed) or (not data["issues"] and (initial or hole_checks.model_only())),
             " · ".join(data["issues"]) or "请技术岗核对图纸孔组后再生成。")
        data["holes"]=[]
        if not fixed:
            return
    if "structureMachining" in params:
        if data.get("strips"):
            params["structureMachining"]["strips"]=dict(data["strips"],rule=value["doorStripRule"])
        if not data["config"].get("braceDisabled"):
            params["structureMachining"]["brace"]={k:data["brace"][k] for k in ("inset","end","seam","variant","profile") if k in data["brace"]}
            if profile := data["brace"].get("profile"):
                # Override only this revision's CAD input. The original stock
                # stays in the draft/preview so a return to standard restores it.
                material = {"category":"stainless"}
                if "SUS304" in profile["material"]:
                    material["grade"] = "SUS304"
                params.setdefault("materials",{}).setdefault("parts",{})["brace"] = material
                params.setdefault("thickness",{}).setdefault("parts",{})["brace"] = profile["thickness"]
    if data["holes"] and not value["issues"]:
        params["fixingHoleIds"]=[h["id"] for h in data["holes"]]
        params["holes"]=openings.normalize([*params["holes"],*data["holes"]])
