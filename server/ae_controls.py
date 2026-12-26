"""AE door hardware. Only signed top weld marks may leave the preview.
The mechanism uses a fixed pin and a pivot on the moving leaf, never a scaled arm.
"""
from collections import Counter
from hashlib import sha256
import json
from math import sin, cos, hypot, radians, ceil

import ae_interior
import ae_rails
import ae_door_motion as motion
from material_fittings import AE_PROFILE
import engineering_hole_checks as hole_checks
from workspace_common import encoded, need

PROFILE = AE_PROFILE["controls"]
STAY = AE_PROFILE["stayRule"]
LEGACY_STAY = dict(STAY, revision=1, perLeaf=1)
LEGACY_STAY.pop("ends")
LIFT = AE_PROFILE["liftRule"]
HEADER = AE_PROFILE["headerFit"]
INNER_GUIDE = AE_PROFILE["innerDoor"]["guide"]
FRONT = AE_PROFILE["structure"]["slot"]["front"]


class StayInterference(ValueError):
    """A generated top must clear the moving pin as well as the slotted arm."""


def header_issue(dual, thickness, leaf, points=None, height=0, guide=None, end="top"):
    upper = end == "top"
    frame, seat_issue = ("上框", "限位器上座与顶板折弯干涉") if upper else ("下框", "限位器下座与底板折弯干涉")
    pin = (motion.FIT["guideDrop"] if guide else leaf["down"]) - HEADER["stayPinRise"]
    seat = leaf["back"] - (guide["depth"]/2 if guide else HEADER["staySeatHalf"])
    ceiling = thickness if guide else STAY["top"] - HEADER["staySeatTopOffset"]
    eps = 1e-4
    if points is not None:
        # Same coordinates as the browser. Only the front return is relevant.
        limit = FRONT + HEADER["crownRadius"]
        edge = [(y, height-z if upper else z) for _, y, z in points if y <= limit + eps]
        if not edge:
            return "缺少"+frame+"截面，无法核对门限位器"
        drop = max(z for _, z in edge)
        if any(y > seat+eps and ceiling+eps < z < ceiling+HEADER["staySeatHeight"]-eps for y, z in edge):
            return seat_issue
    else:
        drop = HEADER["doubleDrop"] if dual else HEADER["bendCenter"] + HEADER["returnRadius"] + thickness
    if drop > pin + eps:
        return "门限位器开合与"+frame+"折边干涉"
    if thickness > 2 or FRONT + thickness > seat + eps or thickness > ceiling + eps:
        return seat_issue
    return ""


def verify_stay_header(model, request):
    core = request.get("structurePlan") or {}
    controls = core.get("controls") or {}
    leaves = controls.get("config", {}).get("leaves", ())
    for i, leaf in enumerate(leaves):
        if not (leaf.get("stop") and leaf.get("stopR1")):
            continue
        dual = len(leaves) == 2
        for end in motion.stay_ends(leaf):
            cap = next((p for p in model["parts"] if p.get("id") == end), None)
            if not cap or not cap.get("vertices"):
                raise StayInterference("缺少"+("顶板" if end=="top" else "底板")+"模型，无法核对门限位器。")
            vertices = cap["vertices"]
            if not isinstance(vertices[0], (list, tuple)):
                vertices = zip(*[iter(vertices)] * 3)
            error = header_issue(dual, cap.get("thickness") or core["panel"][end], leaf,
                                 vertices, model["dimensions"]["height"], controls.get("innerGuide"), end)
            if error:
                title = ("右门" if i == 0 else "左门") if dual else "门板"
                raise StayInterference(title + error + "，请复核柜框与限位器。")


def stay_coordinates(rule):
    return dict(angle=rule["angle"], pivot=round(rule["pivotX"]-rule["axis"],4),
                seat=round(rule["side"]-rule["axis"],4), back=rule["blockY"], down=rule["drop"])


LAMP = AE_PROFILE["interior"]["lamp"]
STRIP = AE_PROFILE["interior"]["strip"]
CATALOG = AE_PROFILE["controlMaterials"]
CONTROL_KITS = {"行程开关": CATALOG["sensor"], "行程开关支架": CATALOG["bracket"],
                "照明灯 987 mm": CATALOG["lamp"], "灯支架 "+LAMP: LAMP}


def catalog_uses(controls):
    """Compare actual seats. Short trial lamps and AE transfer arms have no vendor SKU."""
    items = set()
    if not controls:
        return items
    if controls["light"]["enabled"] and controls["light"]["original"]:
        items.add(("lamp", 0))
        if controls["light"]["mount"] == "weld":
            items.add(("holder", 0))
    for index, leaf in enumerate(controls["leaves"]):
        if leaf["sensor"]:
            items.add(("sensor", index))
            if leaf.get("fit", "jp") == "jp":
                items.add(("bracket", index))
    return items
MESSAGE = "请核对门控与照明设置。"


def options(raw):
    need(isinstance(raw, dict) and raw.keys()-{"approved"} == {"leaves","light","mark"}
         and isinstance(raw["leaves"],list) and 1 <= len(raw["leaves"]) <= 2
         and type(raw["mark"]) is bool, MESSAGE)

    def part(data, kind):
        need(isinstance(data,dict) and PROFILE[kind].keys() <= data.keys()
             <= PROFILE[kind].keys() | PROFILE["fittings"][kind].keys(),MESSAGE)
        out={}
        for k,v in data.items():
            if k=="fit":
                need(v in ("jp","bridge","side"),MESSAGE)
            elif k=="mount":
                need(v in ("weld","strip","rail"),MESSAGE)
            elif k in PROFILE["limits"]:
                low,high=PROFILE["limits"][k]
                if data.get("stopR1") and k in ("back","down"):
                    low=high=stay_coordinates(STAY)[k]
                need(type(v) in (int,float) and low<=v<=high,MESSAGE)
                v=round(float(v),4)
            else:
                need(type(v) is bool,MESSAGE)
            out[k]=v
        if kind=="leaf" and out.get("liftR1"):
            # R1 permitted only this fixed pair. Upgrade this preset on edit.
            if (out["liftX"],out["rise"]) == (118,62.5):
                out.update(liftX=LIFT["edge"],rise=LIFT["bottom"])
            need(out["lift"] and not out.get("compact") and "roller" not in out and out["gap"] == 0
                 and out["liftX"] == LIFT["edge"] and out["rise"] == LIFT["bottom"],
                 "请重新选择 TS015 门提升器，核对孔排与门边定位。")
        if kind=="leaf" and ("stopTop" in out or "stopBottom" in out):
            need({"stopTop","stopBottom"} <= out.keys()
                 and (out["stopTop"] or out["stopBottom"]) == bool(out.get("stopR1")) == out["stop"],
                 "请核对门限位器上下安装位置。")
        if kind=="leaf" and out.get("stopR1"):
            need(out.get("stop") and not out.get("low") and out.get("pinStop")
                 and all(out[k]==v for k,v in stay_coordinates(STAY).items()),"请重新选择 2519.000 门限位器。")
        return out
    result=dict(mark=raw["mark"], leaves=[part(d,"leaf") for d in raw["leaves"]],light=part(raw["light"],"light"))
    if "approved" in raw:
        need(isinstance(raw["approved"],str) and len(raw["approved"])==64,MESSAGE)
        result["approved"]=raw["approved"]
    return result


def joint(leaf, gauge, angle, front=PROFILE["axisY"]):
    a=radians(angle)
    x, y=leaf["pivot"],gauge+(STAY["pivotY"] if leaf.get("stopR1") else PROFILE["pinY"])-front
    u,v=x*cos(a)+y*sin(a), y*cos(a)-x*sin(a)
    return u, v+front


def arm(leaf, gauge, angle, front=PROFILE["axisY"]):
    u,v=joint(leaf,gauge,angle,front)
    return hypot(u-leaf["seat"],v-leaf["back"])


def sweep(leaf, gauge, limit, width, depth, wrap, blocks, pivot=None):
    # Sweep the unscaled 150 x 18 link through intermediate door poses. Bounds
    # here are clearance envelopes, never a source of drilling coordinates.
    axis,axis_front=pivot or (7.1+gauge,PROFILE["axisY"])
    end=min(leaf["angle"],limit)
    for i in range(ceil(end*2)+1):
        u,v=joint(leaf,gauge,min(end,i/2),axis_front)
        dx,dy=leaf["seat"]-u,leaf["back"]-v
        length=hypot(dx,dy)
        if length<1e-6:
            return "滑槽与门销重合"
        dx,dy=dx/length,dy/length
        x=axis+u
        tail=x+142*dx
        if tail<wrap+9 or tail>width-4 or v+142*dy>depth-wrap-9:
            return "限位臂摆动超出柜内"
        for title,left,front,right,rear in blocks:
            # R1 has R9 ends. The box below is already inflated by 9 mm.
            lo,hi=(1,133) if leaf.get('stopR1') else (-8,142)
            for initial,delta,a,b in ((x,dx,left-9,right+9),(v,dy,front-9,rear+9)):
                if abs(delta)<1e-8:
                    if initial<a or initial>b:
                        hi=lo-1
                    continue
                t0,t1=(a-initial)/delta,(b-initial)/delta
                lo,hi=max(lo,min(t0,t1)),min(hi,max(t0,t1))
            if lo<=hi:
                return "限位臂摆动与"+title+f"重叠 · 外门 {min(end,i/2):g}°"
    return ""


def reach(leaf, gauge, front=PROFILE["axisY"]):
    lo,hi=STAY["slot"] if leaf.get("stopR1") else PROFILE["slot"]
    # Check both ends of the guide and the sweep between them, including intermediate extrema.
    def fits(a):
        return lo-1e-6 <= arm(leaf,gauge,a,front) <= hi+1e-6
    if not fits(0):
        return 0
    end=STAY["angle"] if leaf.get("stopR1") else 147.6
    for i in range(1,ceil(end*4)+1):
        a=min(end,i/4)
        if not fits(a):
            low,high=(i-1)/4,a
            for _ in range(18):
                mid=(low+high)/2
                if fits(mid):
                    low=mid
                else:
                    high=mid
            return int(low*10)/10
    return end


def inner_sweep(door, seats):
    return motion.swing(door, seats)

def lift_available(spec, rule=LIFT):
    return spec["width"] >= rule["minWidth"] or spec["height"] >= rule["minHeight"]


def lift_footprint(q, rule=LIFT):
    # Distinguish the wide fixing flange from the narrower fork below it.
    # All ordinates are relative to the door bottom, not the frame.
    half = rule["height"]/2
    return ((q["rise"], rule["width"]/2, half, rule["standOff"]+rule["depth"]),
            (q["rise"]-(rule["drop"]+half)/2, rule["wheel"]/2, (rule["drop"]-half)/2,
             rule["standOff"]+(rule["depth"]+rule["wheel"])/2))


def lift_sweep(q, rule=LIFT):
    """Projected material at the mounting plate, fork, axle and tyre respectively."""
    z = q["rise"]
    radius = rule["wheel"]/2
    axle = z-rule["drop"]+radius
    back, depth = rule["standOff"], rule["depth"]
    fork = rule["tread"]/2+1+rule["thickness"]
    high = z+rule["height"]/2
    kit = rule["hardware"]
    return ((rule["width"]/2, z-rule["height"]/2, high, kit["length"]),
            (fork, axle-7, high, back+depth),
            (fork+6, axle-5, axle+5, back+depth/2+5),
            (rule["tread"]/2, axle-radius, axle+radius, back+depth/2+radius))


def plan(sheet, core, manual, locks, boxes, attachments=()):
    from ae_panels import brace_spans
    spec=sheet["spec"]
    dual=spec["model"]=="AE-202"
    cfg=core["config"]["controls"]
    need(len(cfg["leaves"])==(2 if dual else 1),"请按当前柜型重新选择门控。")
    w,h,d=(spec[k] for k in ("width","height","depth"))
    width=w/(2 if dual else 1)-5
    t,top,wrap=core["gauge"]["door"],core["panel"]["top"],core["wrap"]
    datum=(sheet.get("hingePlan") or {}).get("axis", {})
    axis,front=datum.get("edge",7.1+t),datum.get("front",PROFILE["axisY"])
    fixture=sheet.get("fixingPlan") or {}
    interior=fixture.get("interior",{}).get("parts",[])
    lamp=cfg["light"]
    # Keep the requested light in core.config. Only the resolved assembly,
    # its linked kits and machining checks use these conditional settings.
    shared_at = ae_rails.switched_light_at(d, cfg)
    if lamp["enabled"]:
        combo = AE_PROFILE["controlCombinations"]
        if shared_at is not None:
            lamp = dict(lamp, at=shared_at)
        if lamp["mount"] == "rail" and sheet.get("lampStrip"):
            lamp = dict(lamp, mount=combo["railConflict"]["mount"])
        cfg = dict(cfg, light=lamp)
    panels=core.get("panels",{})
    brace=panels.get("brace",{"inset":31})
    mounts=Counter()
    leaves,marks,issues,notes,clearances=[],[],[],[],[]
    def issue(msg):
        if msg not in issues:
            issues.append(msg)

    def weld(owner,x,y):
        u=round((w-x if not dual and spec.get("hinge")=="right" else x)-wrap,4)
        v=round(d-wrap-.1-y,4)
        if min(u,w-2*wrap-u,v,d-wrap-24.1-v)<8:
            issue(owner+"种焊点靠近顶板折边")
        if any(hypot(s["u"]-u,s["v"]-v)<12 for s in marks):
            issue(owner+"种焊点重叠")
        # The welded stud can miss the support envelope and still meet the edge of a cut.
        for hole in [*manual,*fixture.get("holes",())]:
            if hole["face"]!="top":
                continue
            du=abs(hole["u"]-u)
            dv=abs(hole["v"]-v)
            clash=(hypot(du,dv)<=3+hole["diameter"]/2 if hole["type"]=="circle" else
                   hypot(max(0,du-hole["width"]/2),max(0,dv-hole["height"]/2))<=3)
            if clash and not hole_checks.allow(hole,"weld","与"+owner+"种焊点重叠",[u,v],at=(u,v),target="controls"):
                issue(owner+"种焊点与顶板孔 "+hole["id"]+" 重叠")
        marks.append(dict(owner=owner,x=round(x,4),y=round(y,4),u=u,v=v))

    # Both panel faces and welds share the physical (outside left, front) frame.
    blocks=ae_interior.obstacles(spec,manual,wrap,fixture.get("stations",()),fixture.get("outfit"))
    def reserve(name,x,y,a,b,height,ignore=(),end="top"):
        z = h-top-height if end=="top" else core["panel"]["bottom"]
        bounds=[x-a/2,y-b/2,z,x+a/2,y+b/2,z+height]
        if bounds[0]<wrap or bounds[3]>w-wrap or bounds[1]<20 or bounds[4]>d-(ae_rails.RULE["rear"] if name=="灯用扩展轨" else 26):
            issue(name+("超出顶部净空" if end=="top" else "超出底部净空"))
        for k in blocks:
            if k["face"]==end and abs(k["u"]-x)<(a+k["a"])/2 and abs(k["y"]-y)<(b+k["b"])/2:
                issue(name+"与"+k["title"]+"重叠")
        for key in ("interior","innerDoor","crossbars"):
            for p in fixture.get(key,{}).get("parts",[]):
                if p not in ignore and ae_interior.overlap(bounds,p["bounds"]):
                    issue(name+"与"+p.get("name","柜内件")+"重叠")
        for title,area in clearances:
            if name=="照明灯" and title=="灯用扩展轨":
                continue
            if ae_interior.overlap(bounds,area):
                issue(name+"与"+title+"重叠")
        clearances.append((name,bounds))

    seats=[]
    pilots=[]
    inner=fixture.get('innerDoor') or {}
    # Resolve the low-profile head only in this assembly. Keep the saved
    # hardware selection intact so removing the leaf restores the standard head.
    requested = cfg
    guide = None
    if not dual and inner.get("complete") and inner.get("postRule") and cfg["leaves"][0].get("stopR1"):
        guide = INNER_GUIDE
        cfg = dict(cfg, leaves=[dict(cfg["leaves"][0], low=True, guideDrop=motion.FIT["guideDrop"])])
    def seat(part, x, y, z, a, b, c):
        seats.append(dict(name=part, bounds=[round(v,4) for v in (x-a/2,y-b/2,z-c,x+a/2,y+b/2,z)]))
    for i,q in enumerate(cfg["leaves"]):
        hand=("left" if i else "right") if dual else spec.get("hinge","right")
        right=hand=="right"
        face="door_right" if dual and right else "door"
        title="右门" if dual and right else "左门" if dual else "门板"
        def X(x):
            return w-x if right else x
        def check(name,x,z,a,b,bracket=False):
            u=x-2.5
            rect=(u-a,z-b-3,u+a,z+b-3)
            if min(u-a,width-u-a,z-b,h-z-b)<20:
                issue(name+"靠近门折边")
            for side,area,label in boxes:
                if side==face and min(rect[2],area[2])>max(rect[0],area[0]) and min(rect[3],area[3])>max(rect[1],area[1]):
                    issue(name+"与"+label+"重叠")
            for m in locks:
                if m.get("face")==face and "u" in m and abs(m["u"]-u)<a+19 and (
                        m["kind"]=="MS821" or abs(m["y"]+3-z)<b+19):
                    issue(name+"与锁具或锁杆重叠")
            for hole in manual:
                if hole["face"]==face and abs(hole["u"]-u)<a+hole.get("width",hole.get("diameter",0))/2 and abs(hole["v"]+3-z)<b+hole.get("height",hole.get("diameter",0))/2:
                    if not hole_checks.allow(hole,"control","与"+name+"重叠",[a,b],at=(u,z-3),target="controls"):
                        issue(name+"与已有孔 "+hole["id"]+" 重叠")
            if brace.get("perUnit") != 0 and not bracket and any(
                    u-a<hi and u+a>lo for lo,hi in brace_spans(brace,width,dual,1)):
                issue(name+"与门内弯角件重叠")
        limit=147.6
        if q["stop"]:
            down=motion.drop(q)
            limit=reach(q,t,front)
            if q["angle"]>limit:
                issue(title+f"限位槽行程不足，最多 {limit:g}°")
            trial=q.get("stopR1")
            if trial:
                rule = sheet.get("stayRule")
                need(rule==STAY or rule==LEGACY_STAY and not q.get("stopBottom"),
                     "请先登记 2519.000 试装规则。",409)
                limit=min(limit,STAY["angle"])
                for end in motion.stay_ends(q):
                    upper=end=="top"
                    check(title+("限位座" if upper else "下限位座"),axis+q["pivot"]+4,
                          h-down-20 if upper else down+20,23,17,True)
                    error=header_issue(dual,core["panel"][end],q,guide=guide,end=end)
                    if error:
                        issue(title+error)
                if brace.get("perUnit") == 0:
                    issue(title+"门限位器需要弯角件，请先取消限位器或恢复弯角件")
                elif abs(brace["inset"]-STAY["braceInset"])>.01:
                    issue(title+"限位座与铰链侧弯角件孔位不符")
                elif profile := brace.get("profile"):
                    gap = abs(profile["depth"]-AE_PROFILE["doorBraceRule"]["depth"])
                    note = f"2519.000 限位座与弯角件安装面深度相差 {gap:g} mm，贴合待核"
                    if gap and note not in notes:
                        notes.append(note)
                    tip = down-min(p["z"][0] for p in AE_PROFILE["stayClevis"])
                    note = "2519.000 限位座与弯角件前翼沿高度错开，贴合待核"
                    if brace["end"]+profile["frontTrim"] >= tip and note not in notes:
                        notes.append(note)
                if abs(axis-STAY["axis"])>.001 or abs(arm(q,t,q["angle"],front)-STAY["slot"][1])>.5:
                    issue(title+"限位臂无法对准 90° 止位孔")
            elif q.get("low"):
                need(not dual, "低矮导向座仅用于单门。")
                check(title+"限位座",axis+q["pivot"]+4,h-down-20,23,17)
                if down+1.7>30-motion.GAP or down-2.3<22:
                    issue("限位臂与内门或顶框净空不足")
            else:
                check(title+"限位座",axis+q["pivot"],h-down,19,23)
            # The stationary slider is held by a reference support, not drilled.
            if q["back"]>d-42 or q["seat"]+axis>width-18:
                issue(title+"限位支座超出柜内")
            if not trial and q["pivot"]<52 and any(abs(h-down-z)<41 for z in sheet.get("hingePlan",{}).get("levels",())):
                issue(title+"限位座靠近铰链")
            if trial:
                sx,sy=X(STAY["side"]),q["back"]
                a,b=(guide["width"],guide["depth"]) if guide else (15,15)
                reach_z=down+(guide["pinDrop"] if guide else 8.5)
                for end in motion.stay_ends(q):
                    upper=end=="top"
                    name=title+("限位支座" if upper else "下限位支座")
                    gauge=core["panel"][end]
                    offset=gauge if guide else STAY["top"]-HEADER["staySeatTopOffset"]
                    reserve(name,sx,sy,a,b,reach_z-gauge,end=end)
                    seat(name,sx,sy,h-offset if upper else reach_z,a,b,reach_z-offset)
                    if guide:
                        mounts[guide["link"]]+=1
                        mounts[guide["name"]]+=1
                    else:
                        mounts[STAY["name"]]+=1
                note="2519.000 · "+("低矮导向座、固定孔位及" if guide else "固定孔位、")+"锁止配合待核"
                if note not in notes:
                    notes.append(note)
            elif q.get("low"):
                span=q.get("saddle",24)
                sx,sy=X(axis+q["seat"]),q["back"]
                reserve(title+"限位支座",sx,sy,span,18,down+1.7-top)
                seat(title+"限位支座",sx,sy,h-top,span,18,down+1.7-top)
                pilots.append(dict(owner="低矮导向座",face="top",x=sx,y=sy,z=h-top))
                mounts[f"AE 低矮导向座 {span:g} mm（试装待核）"]+=1
                notes.append("2519.000 沿用原长槽臂和门座，低矮导向座仅试装定位")
            elif q["down"]<h-25:
                span=q.get("saddle",24)
                reserve(title+"限位支座",X(axis+q["seat"]),q["back"]+4,span,24,q["down"]+12)
                seat(title+"限位支座",X(axis+q["seat"]),q["back"]+4,h-top,span,24,q["down"]-top)
                mounts[f"限位上支座 {span:g} mm（试装）"]+=1
            if not trial:
                mounts["2519.000 原长槽臂与门座（参考）" if q.get("low") else "门限位器 2519.000（参考）"]+=1
        if q.get("liftR1"):
            r = LIFT
            need(sheet.get("liftRule") == r, "请先登记 TS015 门提升器试装规则。", 409)
            name = title+"提升器"
            if not r["specialOrder"] and not lift_available(spec):
                issue(name+f"需柜宽 ≥ {r['minWidth']} mm 或柜高 ≥ {r['minHeight']} mm")
            for v,a,b,_ in lift_footprint(q):
                check(name,width+2.5-q["liftX"],v+r["doorEnd"],a,b)
            radius = r["wheel"]/2
            y = t+r["standOff"]+r["depth"]/2
            low = r["doorEnd"]+q["rise"]-r["drop"]
            if y-radius < t-1e-5:
                issue(name+"滚轮与门板重叠")
            if low < r["frameTop"]-1e-5:
                issue(name+"滚轮与下框重叠")
            elif low > r["frameTop"]+1e-5 or not r["frameBand"][0] <= y <= r["frameBand"][1]:
                notes.append(name+"滚轮与下框接触位置待核")
            foam = (sheet.get("linkage") or {}).get("settings", {})
            if foam.get("foam"):
                seal = foam.get("foamRule") or foam
                if hypot(y-t,low+radius-r["doorEnd"]-seal["inset"]) < radius+seal["radius"]-1e-5:
                    issue(name+"滚轮与下横发泡条重叠")
            mounts[r["name"]] += r["perLeaf"]
            kit = r["hardware"]
            for key in ("stud", "nut", "sleeve"):
                mounts[kit[key]] += kit["count"] * r["perLeaf"]
        elif q["lift"]:
            check(title+"提升器",width+2.5-q["liftX"],q["rise"],16,18)
            if q["gap"]>=5:
                issue(title+"提升器未搭接")
            radius=q.get("roller",7)
            x=X(width+2.5-q["liftX"])
            compact = q.get("compact", False)
            z = PROFILE["compactLift"]["axis"] if compact else q["rise"]
            cap = z + PROFILE["compactLift"]["seatHead"]
            seat(title+"提升座",x,30,cap,32,16,cap-core["panel"]["bottom"])
            if z-q["gap"]-radius < core["panel"]["bottom"]+5:
                issue(title+"提升斜座高度不足")
            if compact:
                if spec["model"] != "AE-101" or not 16 <= q["rise"]-z <= 42:
                    issue(title+"低矮提升座需单门，挂板落差 16～42 mm")
                notes.append("低矮提升座与下置滚轮为独立试装，待核尺寸和承载，不加工")
                mounts[f"下置挂板及 Ø{2*radius:g} 滚轮（试装待核价）"]+=1
                mounts["低矮提升座（试装待核价）"]+=1
            else:
                mounts[f"门提升器 Ø{2*radius:g} 滚轮（示意）"]+=1
                mounts["提升斜座（试装）"]+=1
        if q["sensor"]:
            fit=q.get("fit","jp")
            extended=fit!="jp"
            contact_z = h-motion.FIT["transferDrop"] if extended else h-top-40
            check(title+"开关触点",q["sense"],contact_z,8 if extended else 6,1 if extended else 5)
            pad=q.get("pad",0)
            if pad:
                mounts[f"行程开关触片 {pad:g} mm（试装）"]+=1
            if q["press"]+pad<q["trip"]:
                issue(title+"行程开关未触发")
            if q["press"]+pad>q["travel"]:
                issue(title+"开关压入过量")
            if q["trip"]>q["travel"]:
                issue(title+"触发行程超过允许行程")
            x,y=X(q["sense"]),t+85.8-q["press"]
            mounts["行程开关"]+=1
            if extended:
                need(not dual, "AE 专用支架仅用于单门。")
                y,length=motion.bridge(inner,q,t)
                if not 0 <= q["press"]+pad <= 5.8:
                    issue("触片超出原开关推杆行程")
                if abs(q["press"])>5.8:
                    issue("请先校准触片压入量")
                reserve(title+"后置开关",x,y-38,61,96,50)
                seat(title+"后置开关",x,y-38,h-top,61,96,50)
                # Only the flat transfer passes through the 8 mm header gap.
                if q["sense"]<54 or q["sense"]>w-54:
                    issue("传动触片靠近门框折边")
                reserve(title+"传动片",x,(24+y-86)/2,16,max(1,y-110),motion.FIT["transferDrop"]+1-top)
                seat(title+"传动片",x,(y-86)/2,contact_z+1,16,y-86,2)
                if fit=="side":
                    span=q["sense"]-wrap
                    if span>motion.FIT["sideReach"]:
                        issue("侧装支架伸出过长")
                    edge=X(wrap)
                    length_x=span-30.5
                    center=X(wrap+length_x/2)
                    reserve("侧装横座",center,y-8,length_x,24,48)
                    seat("侧装横座",center,y-8,h-top,length_x,24,48)
                    for offset in (12,36):
                        pilots.append(dict(owner="开关侧座",face=hand,x=edge,y=y-8,z=h-top-offset))
                else:
                    for sign in (-1,1):
                        pilots.append(dict(owner="开关顶座",face="top",x=x+sign*PROFILE["switchHoles"]/2,y=y,z=h-top))
                mounts["AE "+("侧装" if fit=="side" else "紧凑")+"开关支架（试装待核）"]+=1
                mounts[f"导向触片 L{length:g}（试装待核）"]+=1
                notes.append("支架与触片为试装，原开关外形保留，仅定位")
            else:
                reserve(title+"行程开关",x,y-19,61,54,64)
                seat(title+"行程开关",x,y-19,h-top,61,54,64)
                for sign in (-1,1):
                    weld(title+"开关",x+sign*PROFILE["switchHoles"]/2,y)
                mounts["行程开关支架"]+=1
                notes.append("行程开关支架固定方式待核")
        leaves.append(dict(hand=hand,limit=limit))
    support=None
    if lamp["enabled"]:
        mode=lamp["mount"]
        name={"weld":"灯支架","strip":"安装条","rail":"扩展轨"}[mode]
        codes=[LAMP] if mode=="weld" else [STRIP] if mode=="strip" else ae_interior.RAILS
        found=[v for v in interior if v["code"] in codes and v["position"]["face"]=="top"]
        x,y=w/2+lamp["offset"],d*lamp["at"]/100
        reuse=found[:2 if mode=="rail" else 1]
        if mode=="rail" and len(reuse)==1:
            issue("顶部扩展轨需成对支承")
        if reuse:
            x=sum(v["u"] for v in reuse)/len(reuse)
            y=sum(v["y"] for v in reuse)/len(reuse)
        elif mode!="rail":
            mounts["灯支架 "+LAMP if mode=="weld" else "安装条 "+STRIP]+=1
        if mode=="rail":
            # Snapping back to the nearest rail hole would undo switch clearance.
            y=d*shared_at/100 if shared_at is not None else ae_rails.lamp_row(d, d*lamp["at"]/100)
            notes.extend(t+"待核" for t in ae_rails.RULE["pending"])
        support=dict(x=round(x,4),y=round(y,4),reuse=bool(reuse))
        if mode=="weld":
            for sign in (-1,1):
                weld("灯支架",x+sign*AE_PROFILE["interior"]["lampPitch"]/2,y+13.75)
        elif mode!="rail":
            notes.append(name+"固定配合待核，不另焊顶板")
        length,depth,height=PROFILE["lightSize"] if lamp["original"] else (lamp["length"],32,24)
        if mode=="rail":
            rail=ae_interior.limits(spec,{},wrap)["top"]["recommended"]
            if reuse:
                support["rails"]=[dict(x=p["u"],y=p["y"],length=p["size"][1]) for p in reuse]
                if any(abs(p["u"]-x)+12>length/2 or abs(p["y"]-y)+16>p["size"][1]/2 for p in reuse):
                    issue("灯具未搭接两根扩展轨")
            elif not rail:
                issue("该柜深无 D−23 标准扩展轨")
            elif sheet.get("railRule"):
                issue("照明灯缺少配套的顶部扩展轨，请核对规则库")
            else:
                # Unregistered catalogues retain the legacy reference kit, never claim real SKUs.
                span=min(ae_rails.RULE["lampHalfSpan"],(length-36)/2)
                mid=ae_rails.RULE["front"]+rail/2
                support["rails"]=[dict(x=round(x+i*span,4),y=mid,length=rail) for i in (-1,1)]
                for r in support["rails"]:
                    reserve("灯用扩展轨",r["x"],mid,35,rail,25)
                mounts[f"顶部扩展轨 L{rail:g}（推荐待核）"]+=2
        reserve("照明灯",x,y,max(length,477 if mode=="strip" else 400 if mode=="weld" else 0),
                max(44 if mode=="weld" else 32,depth),height+25+lamp.get("drop",4),reuse)
        span=400 if mode=="weld" else 477 if mode=="strip" else length
        gap=lamp.get("clip") or min(240,min(length,span)-36)
        if mode!="rail" and not 20<=gap<=min(span,length)-16:
            issue("灯夹间距超出灯具或支承")
        seat("照明灯",x,y,h-top,length,depth,height+25+lamp.get("drop",4))
        mounts["灯具连接夹（试装）"]+=2
        mounts["照明灯 987 mm" if lamp["original"] else f"短灯 {length:g} mm（示意）"]+=1
        if lamp["original"]:
            notes.append("灯夹固定方式待核")
    for q,side in zip(cfg["leaves"],leaves):
        if not q["stop"]:
            continue
        right=side["hand"]=="right"
        title=("右门" if right else "左门") if dual else "门板"
        for end in motion.stay_ends(q):
            if end=="bottom":
                name_prefix=title+"下"
                z=motion.drop(q)
            else:
                name_prefix=title
                z=h-motion.drop(q)
            swept=[]
            for name,(x0,y0,z0,x1,y1,z1) in clearances:
                if z0-2<=z<=z1+2 and name!=name_prefix+"限位支座":
                    g=motion.GAP if q.get("low") else 0
                    swept.append((name,(w-x1 if right else x0)-g,y0-g,(w-x0 if right else x1)+g,y1+g))
            for part in interior:
                if not part.get("bounds"):
                    continue
                x0,y0,z0,x1,y1,z1=part["bounds"]
                if z0-2<=z<=z1+2:
                    swept.append((part["name"],w-x1 if right else x0,y0,w-x0 if right else x1,y1))
            if any(abs(z-level)<26 for level in sheet.get("hingePlan",{}).get("levels",())):
                swept.append(("铰链",0,-3,23,34))
            fault=sweep(q,t,side["limit"],width,d,wrap,swept,(axis,front))
            if fault:
                issue(name_prefix+fault)
    for part in fixture.get("crossbars",{}).get("parts",[]):
        for bounds in part.get("supports",()):
            for seat_part in seats:
                if ae_interior.overlap(bounds,seat_part["bounds"]):
                    issue("横装侧支承与"+seat_part["name"]+"重叠")
    conflict=inner_sweep(inner,seats)
    if conflict:
        issue(conflict)
    elif motion.swing(inner,seats,motion.GAP):
        issue("内门与门控运动间隙不足 3 mm")
    bands = list(motion.bands(spec,panels,attachments))
    first = cfg["leaves"][0]
    if not dual and first.get("liftR1"):
        u = width-first["liftX"]
        bands.extend((u-a,u+a,lo,hi,depth,LIFT["name"]) for a,lo,hi,depth in lift_sweep(first))
    mode = panels.get("config", {}).get("lock", {}).get("kind", "stock")
    kinds = [lock["kind"] for lock in locks] if mode == "stock" else ([] if mode == "none" else [mode])
    seq=motion.sequence(inner,spec,t,first,leaves[0]["limit"],joint,
                        bands,(axis,front),datum.get("previewLimit"),kinds)
    if seq and seq["issue"]:
        if seq["issue"].endswith(LIFT["name"]) and inner["config"]["recess"] < 73:
            seq["issue"] += "，可尝试将立柱距外门调至 90 mm 后复核"
        issue(seq["issue"])
    if marks and cfg["mark"]:
        mounts["顶板 M6×16 种焊螺钉"]+=len(marks)
        mounts["顶板配套紧固件（待核）"]+=len(marks)
    if any(q.get("liftR1") for q in cfg["leaves"]):
        notes.append("TS015 · "+"、".join(LIFT["review"])+"待核")
    if any(q["stop"] and not q.get("stopR1") or q["lift"] and not q.get("liftR1") for q in cfg["leaves"]):
        notes.append("限位及提升器只定位，不在门板和柜框开孔")
    token=""
    if cfg["mark"] and marks and not issues:
        body=[spec,wrap,top,t,{k:v for k,v in requested.items() if k!="approved"},marks]
        token=sha256(json.dumps(json.loads(encoded(body),parse_int=float),sort_keys=True).encode()).hexdigest()
    return dict(leaves=leaves,seats=seats,pilots=pilots,sequence=seq,support=support,marks=marks,notes=notes,issues=issues,check=token,
                pending=bool(token and token!=requested.get("approved")),config=requested,
                **({"innerGuide":guide} if guide else {}),
                kits=[dict(name=k,perUnit=n,unit="套" if "紧固件" in k or k in (STAY["name"], INNER_GUIDE["link"]) else "件",
                           **(dict(code=CONTROL_KITS[k],modelVersion=1) if k in CONTROL_KITS else {}))
                      for k,n in mounts.items()])


def describe(data):
    if not data:
        return "未选"
    cfg=data["config"]
    parts=[]
    for leaf,geometry in zip(cfg["leaves"],data["leaves"]):
        actions=[]
        if leaf.get("stopR1"):
            position="".join("上" if e=="top" else "下" for e in motion.stay_ends(leaf))
            actions.append(f"2519.000 · {position}框距铰链侧 {STAY['side']} mm · {leaf['angle']:g}° · 固定孔位、锁止配合待核")
        elif leaf["stop"]:
            actions.append(("低矮导向座 " if leaf.get("low") else "")+
                           "限位 {angle:g}° 轴距 {pivot:g} 支座 {seat:g}/{back:g} 距顶 {down:g}".format(**dict(leaf,down=motion.drop(leaf))))
        if leaf.get("liftR1"):
            actions.append("TS015 · 距自由边 {liftX:g} mm · 孔排距门底 {rise:g} mm · 试装".format(**leaf))
        elif leaf["lift"]:
            actions.append(("低矮提升座试装 · " if leaf.get("compact") else "")+"提升器 {liftX:g}/{rise:g} 间隙 {gap:g}".format(**leaf))
        if leaf["sensor"]:
            if leaf.get("fit","jp")!="jp":
                actions.append(("侧装" if leaf["fit"]=="side" else "紧凑")+"支架 后移余量 "+str(leaf.get("offsetY",0)))
            actions.append("开关 {sense:g} 压入 {press:g} 触发 {trip:g} 行程 {travel:g}".format(**leaf))
        for key,display,enabled in (("saddle","上座宽","stop"),("roller","滚轮半径","lift"),("pad","触片厚度","sensor")):
            if leaf[enabled] and key in leaf and not (enabled=="stop" and leaf.get("stopR1")):
                actions.append(f"{display} {leaf[key]:g}")
        if actions:
            parts.append(("左门 " if geometry["hand"]=="left" else "右门 ")+"、".join(actions))
    lamp=cfg["light"]
    if lamp["enabled"]:
        label={"weld":"灯支架","strip":"安装条","rail":"扩展轨"}[lamp["mount"]]
        s=data["support"]
        parts.append(("原长灯" if lamp["original"] else f'短灯 {lamp["length"]:g}')+f' · {label} {s["x"]:g}/{s["y"]:g}')
        if "drop" in lamp or "clip" in lamp:
            gap=lamp.get("clip") if lamp["mount"]!="rail" else 0
            parts.append("灯夹间距 "+(f"{gap:g}" if gap else "自动")+f' · 下伸 {lamp.get("drop",4):g}')
    if data["marks"]:
        parts.append(str(len(data["marks"]))+" 处顶板种焊"+("待核" if data["pending"] else "已核" if data["check"] else "仅定位"))
    return "，".join(parts) or "未选"
