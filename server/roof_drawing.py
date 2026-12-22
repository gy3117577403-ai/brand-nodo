"""Drawing 2409062ABCD+12. Local Y starts at the LOW end, before the release turn.
The sample, the old catalog mesh and a published scalable rule are separate inputs.
"""
from copy import deepcopy
import math

from workspace_common import need

SHEETS = (
    "871cc037a1f1d4f065a50dcbc3af7fc48a86982dba4f1d8de6857f98756a21e5",
    "ac1bba0a9d78b5b613e435d0dab01fc647c28c778380f2b3c181645d9667c324",
    "8d47b3a4a5d78ee7844c0daca15e7c772cfa84c8c08c6b9837ea9919f17d112a",
    "f7a0eba03e4513f1d3da0c6801cfe247727de4e7e9a6088222ffe8f25a928fd7",
    "a16187872186fce5b1225c2f0abbe5325e1051ff00e152526409ed5dfe6ef222")
NAMES = {"left":"左固定板", "right":"右固定板", "lid":"防雨顶板"}
SCHEMA = 2


def defaults():
    # .02 and its flat: 36 across; centre 12 from the free edge, 58/44 at ends.
    # Assembly: edges 1.5/408.5, centres 25.5/384.5, 66/186. A-A starts at 8.
    # A sample value never implies how it scales.
    plate = dict(across="sample", edge=1.5, offset=6, fold="out", bearing="top",
                 lengthMode="sample", length=222, end=8, highEnd=40, along="low",
                 firstMode="low", first=58, last=44, pitchMode="sample", pitch=120,
                 slotWidth=12.5, slotLength=10.5, height=17, width=36, radius=4.5,
                 gaugeMode="parent", gauge=1.5)
    return dict(lid=dict(gaugeMode="parent", gauge=1.5, notch=40, low=25, lowMode="parent",
                         # A-A, upper arc centre (28.4977 - 11.9082), not a bend allowance.
                         notchRadius=4.5, notchCenter=16.5895,
                         rise=25, riseMode="sample"), left=dict(plate), right=dict(plate))


def validate(rules):
    enums = dict(across=("sample","wall","edge","holes"), fold=("in","out"),
                 bearing=("bottom","top"), lengthMode=("sample","parent","fixed","trim"),
                 along=("low","high","center"), firstMode=("low","high","center"),
                 pitchMode=("sample","ends","fixed","parent"), gaugeMode=("parent","fixed"),
                 lowMode=("parent","fixed"), riseMode=("sample","parent","fixed","slope"))
    template = defaults()
    need(isinstance(rules,dict) and rules.keys()==template.keys(), "请选择完整的焊接式防雨顶。")
    for role,values in rules.items():
        need(isinstance(values,dict) and values.keys()==template[role].keys(), "请补齐"+NAMES[role]+"规则。")
        for key,value in values.items():
            if key in enums:
                need(value in enums[key], NAMES[role]+"基准无效。")
            else:
                minimum = -5000 if key=="offset" else 0
                need(type(value) in (int,float) and minimum<=value<=5000 and math.isfinite(value)
                     and (value>0 or key in ("offset","end","highEnd","edge","radius")), NAMES[role]+"尺寸无效。")
    return rules


def envelope(rules, depth, height, extra, mm):
    lid = rules["lid"]
    native = extra.get("low",25)
    low = native if lid["lowMode"]=="parent" else lid["low"]
    rise = dict(sample=25, fixed=lid["rise"], slope=lid["rise"]*depth/270,
                parent=height-native)[lid["riseMode"]]
    extra["low"] = low
    return mm(low+rise)


def resolve(p, rules, turn=0):
    w,d = p["width"],p["depth"]
    lid = rules["lid"]
    low = p.get("low",25)
    t = p.get("skin",1.5) if lid["gaugeMode"]=="parent" else lid["gauge"]
    issues,pending,plates = [],[],[]
    if turn not in (0,2):
        issues.append("请核对总成旋转基准")
    if d!=270 and lid["riseMode"]=="sample":
        pending.append("防雨顶板 · 坡面高差")
    if t>=min(low,w/2,d/2,18) or not 8<lid["notch"]<d or p["height"]<=low:
        issues.append("防雨顶板厚度、高差或切口超出折边范围")
    radius,center=lid["notchRadius"],lid["notchCenter"]
    if (radius>min(lid["notch"],d-lid["notch"],center) or center+radius>=p["height"]-low
            or t*math.hypot(d,p["height"]-low)>=low*d):
        issues.append("请核对切口圆角、圆心高度和高差")
    for role,side in (("left",-1),("right",1)):
        r=rules[role]
        def problem(msg):
            issues.append(NAMES[role]+" · "+msg)
        sign = -side if turn==2 else side
        width,height,offset = r["width"],r["height"],r["offset"]
        g = p.get("supportGauge",1.5) if r["gaugeMode"]=="parent" else r["gauge"]
        if r["across"]=="sample" and (w!=410 or t!=1.5):
            pending.append(NAMES[role]+" · 横向定位")
        if r["lengthMode"]=="sample" and d!=270:
            pending.append(NAMES[role]+" · 板长")
        length = dict(sample=222, fixed=r["length"], parent=p.get("supportLength",d-48),
                      trim=d-r["end"]-r["highEnd"])[r["lengthMode"]]
        start = r["end"] if r["lengthMode"]=="trim" else dict(
            low=r["end"], high=d-length-r["highEnd"], center=(d-length)/2)[r["along"]]
        if r["pitchMode"]=="sample" and (length!=222 or d!=270):
            pending.append(NAMES[role]+" · 孔距")
        pitch = dict(sample=120, fixed=r["pitch"], parent=p["pitchY"],
                     ends=length-r["first"]-r["last"])[r["pitchMode"]]
        first = r["first"] if r["pitchMode"]=="ends" else dict(
            low=r["first"], high=length-pitch-r["last"], center=(length-pitch)/2)[r["firstMode"]]
        edge = dict(sample=1.5,wall=t,edge=r["edge"],holes=(w-p["pitchX"]-width)/2-offset)[r["across"]]
        x = edge+width/2+offset
        sw,sl = r["slotWidth"],r["slotLength"]
        if length<=0 or min(edge-t,start-t,d-start-length)<-1e-7:
            problem("超出顶盖内边或碰到低侧折边")
        if height<=g or height>low-t or width<=g or r["radius"]>min(length,height-g):
            problem("折边高度、圆角或板厚不合适")
        if (width/2-abs(offset)<=sw/2 or min(first,length-first-pitch)<=sl/2 or pitch<=sl or
                width/2+(offset if r["fold"]=="out" else -offset)<=sw/2+g):
            problem("槽孔越界或与折边重叠")
        if min(sw,sl)<p.get("holeDiameter",0):
            problem("槽口小于总成安装孔")
        if start+length>d-lid["notch"] and r["fold"]=="out" and edge==t:
            problem("焊接边超出侧板切口")
        plates.append(dict(role=role,left=edge if sign<0 else w-edge-width,
            front=start,end=start if turn==0 else d-start-length,first=first,localFirst=first,
            lowEnd=start,highEnd=d-start-length,last=length-first-pitch,
            edge=edge,length=length,width=width,height=height,gauge=g,offset=offset,
            pitch=pitch,slotX=width/2-sign*offset,slotWidth=sw,slotLength=sl,
            bearing=r["bearing"],lip=sign if r["fold"]=="out" else -sign,radius=r["radius"],
            axis=x if sign<0 else w-x, error=[0,0,0]))
    if sum(q["width"]+q["edge"] for q in plates)>w:
        issues.append("左右固定板重叠")
    # A rectangular cabinet pattern must have two common longitudinal rows.
    a,b = plates
    y0,y1 = [q["front"]+q["first"] for q in plates]
    across = abs(a["axis"]-b["axis"])
    if round(y0-y1,6) or round(a["pitch"]-b["pitch"],6):
        issues.append("左右槽心未成两排，请核对端距与孔距")
    if not 50<=across<=w-34 or not 30<=a["pitch"]<=d-75:
        issues.append("孔距超出总成安装范围")
    # Check the dimensioned drawing directly, independent of which editing modes produced it.
    match = None
    if (w,d)==(410,270):
        match = not (issues or pending) and (low,p["height"],t,lid["notch"])==(25,50,1.5,40)
        match &= (radius,center)==(4.5,16.5895)
        for q in plates:
            negative = (q["role"]=="left") != (turn==2)
            match &= (q["left"],q["axis"],q["lip"])==((1.5,25.5,-1) if negative else (372.5,384.5,1))
            match &= (q["front"],q["length"],q["width"],q["height"],q["gauge"],q["radius"])==(8,222,36,17,1.5,4.5)
            match &= (q["first"],q["last"],q["pitch"],q["slotWidth"],q["slotLength"],q["bearing"])==(58,44,120,12.5,10.5,"top")
    return dict(schema=SCHEMA,skin=t,notch=lid["notch"],notchRadius=radius,notchCenter=center,
                plates=plates,issues=issues,pending=pending,drawingMatch=match,
                xs=sorted(q["axis"] for q in plates),ys=[y0,y0+a["pitch"]])

def plate_seat(part, width, depth, turn, mm):
    """Seat the two upper flanges on the top face. Positive drop lowers the whole weldment."""
    structure = part["structure"]
    plates, issues = structure["plates"], structure["issues"]
    levels = [mm(q["height"]-q["gauge"]) for q in plates]
    if turn != 2 or any(q["bearing"] != "top" for q in plates) or levels[0] != levels[1]:
        issues.append("请核对排水方向和两块固定板的带孔面高度")
    drop = levels[0]
    # Only the skirt and the outside return legs extend below cabinet height.
    overhang = min(-part["left"], part["left"]+part["width"]-width)
    side = mm(overhang - max(q["edge"]+q["gauge"] for q in plates))
    rear = mm(part["front"]+part["depth"]-depth-structure["skin"])
    front = mm(part["height"]-part["low"]-drop)
    if side <= 0:
        issues.append("固定板折边没有避开柜侧，请核对每侧外伸和板厚")
    if rear <= 0:
        issues.append("后沿折边没有避开柜背，请核对向后外伸和顶盖板厚")
    if front <= 0:
        issues.append("前沿折边未高出柜顶，请核对坡面高差和固定板高度")
    return dict(drop=drop, side=side, rear=rear, front=front)


def review(db,company,data,roots,case,refs,active,dims,actor,now):
    """Preview the exact project edition. Nothing is persisted on an ordinary trial."""
    import mount_reviews as reviews
    import mount_supports
    import mount_roof_kit as legacy
    import ae_outfit
    from workspace_common import encoded
    sheets=list(SHEETS)
    key,scope=data["id"],data["scope"]
    current=active.get("roofKit",{})
    need(not current or current.get("refs")==refs, "零件版本已变化，请重新核对原图。",409)
    viewing=data.get("view")
    need(viewing in ("drawing","live"), "请重新选择版本。")
    converted=current.get("schema")==SCHEMA
    baseline=current["rules"] if converted else defaults()
    live=viewing=="live"
    need(not live or (actor is None and "rules" not in data), "历史版本仅供对照。")
    rules=validate(data.get("rules",baseline))
    motion=active["moves"].get("0",[0]*6)
    turn=motion[5]
    need(turn in (0,2) and not any(motion[3:5]),"请核对防雨顶方向。")
    rev=next((log["revision"] for log in case["history"] if log.get("edition")==active),0)
    edition=deepcopy(active)
    edition.pop("restore",None)
    edition["roofKit"]=dict(schema=SCHEMA,refs=refs,sheets=list(SHEETS),rules=rules,
                            parentRelease=current.get("parentRelease",rev))
    sheet=reviews.build(db,company,key,scope,dims,active if live else edition)
    row=mount_supports.row_of(sheet,key)
    part=(row.get("fitting") or {}).get("canopy") or next((p for p in
          sheet["fixingPlan"]["outfit"]["parts"] if p["item"]==key and p["kind"]=="weld"),None)
    need(part and part.get("kind")=="weld", "无法按当前尺寸生成顶盖。")
    structure=part.get("structure")
    if live and not structure and not part.get("invalid"):
        structure=legacy.resolve(part,legacy.defaults(),turn)
    need(structure and (live or structure.get("schema")==SCHEMA),part.get("issue") or "当前尺寸缺少安装基准。")
    pending=structure.get("pending",[])
    issues=list(structure["issues"])
    if active.get("placement"):
        if not issues and not pending:
            mount_supports.validate(sheet,key,active["placement"])
    elif not pending:
        for issue in ae_outfit.installation_check(sheet,key):
            if issue not in issues:issues.append(issue)
    token=reviews.digest([case["stamp"],case["revision"],refs,sheets,dims,viewing,rules,turn,part,issues])
    proof=reviews.digest([refs,sheets])
    checks={}
    for log in case["history"]:
        check=log.get("kitCheck")
        if (converted and check and check["number"]==active["number"] and log["matches"]
                and check["source"]==proof and log["dims"]==dims):
            checks.setdefault(check["role"],dims)
    changed=[k for k in NAMES if rules[k]!=baseline[k]]
    if actor is None:
        return dict(part=dict(part,structure=dict(structure,issues=issues)),turn=turn,rules=rules,
                    baseline=baseline,original=defaults(),token=token,number=active["number"],
                    converted=converted,reviews=checks,live=live)
    need(token==data.get("token"),"总成预览已变化，请重新读取。",409)
    need(not pending, "尚未定义随动方式 · "+"、".join(pending))
    need(not issues, " · ".join(issues[:2]))
    detail=dict(state="pending",note="",dims=dims,moves=active["moves"],version=case["version"],
                rule=case["rule"],link=case["link"],kitChange=True)
    role=data.get("accept")
    if role is not None:
        need(not active.get("sites"), "安装面已更改，不能沿用原总成孔位确认。")
        need(converted and not changed and role in NAMES and role not in checks, "请先保存当前装配基准。")
        detail["kitCheck"]=dict(role=role,number=active["number"],source=proof)
    else:
        need(not converted or changed,"内部规则没有变化。")
        edition["number"]=active["number"]+1
        detail.update(edition=edition,internalParts=changed if converted else list(NAMES))
    revision=case["revision"]+1
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company,key,scope,revision,case["stamp"],actor,now,encoded(detail)))
    return dict(detail,actor=actor,created=now,revision=revision,matches=True)
