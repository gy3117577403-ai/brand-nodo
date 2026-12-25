"""Hardware in leaf coordinates. Use the same stock and rules without changing the outer door."""
from math import floor
from material_fittings import AE_PROFILE as profile
from workspace_common import need


def equipment(raw):
    panel = profile["innerDoor"]["postRule"]["panel"]
    need(isinstance(raw,dict) and not raw.keys() - {"hinges","lock", *panel["accessories"]} and
         all(type(value) is bool for k,value in raw.items() if k!="lock") and
         raw.get("lock","none") in ("none","auto",*panel["lockKinds"]), "请核对内门附件选配。")
    return dict(raw, brace=True) if raw.get("strip") else dict(raw)


def gear(cfg, spec, w, h, t, panel, issues):
    from ae_lockcuts import pattern
    from ae_linkage import rod, perimeter, DEFAULTS
    from material_standards import LOCK_POLICY
    left = cfg["hand"]=="left"
    q = cfg.get("equipment", {})
    lock = q.get("lock",panel["lock"])
    if lock=="auto":
        lock = "MS821" if h>LOCK_POLICY["rodAbove"] else "MS813"
    positions = profile["lockBraceRule"]["single"].get(lock,profile["lockBraceRule"]["single"]["MS813"])
    cutouts, items = [], []
    def put(kind,name,points,unit="件",code="",**kw):
        items.append(dict(kind=kind,name="内门"+(" " if name[0].isascii() else "")+name.removeprefix("门"),points=points,perUnit=len(points),unit=unit,code=code,**kw))
    def side(distance):
        return round(w-distance if left else distance,3)
    if q.get("hinges",panel["defaultHinges"]):
        joint = profile["hingeJointRule"]
        n = next(v["single"] for v in joint["tiers"]
                 if v.get("minHeight",0)<=h<=v.get("maxHeight",10000)
                 and v.get("above",-1)<h<v.get("below",10001))
        end=panel["end"]
        pts=[[cfg["axis"] if left else w-cfg["axis"],round(end+i*(h-2*end)/(n-1),3)] for i in range(n)]
        if (h-2*end)/(n-1)<joint["pinLength"]:
            issues.append("内门铰链上下安装空间不足")
        put("hinge","静铰链",pts,code=panel["hinge"])
        put("tube","动铰链管",pts,"根",panel["tube"],length=joint["defaultLength"])
        put("pin","铰链插销",pts,"根",length=joint["pinLength"])
    if lock!="none":
        pair=lock=="MS813" and h>=LOCK_POLICY["singlePairAt"]
        x=side(positions["edge"])
        pts=[[x,z] for z in ([h-positions["end"],positions["end"]] if pair else [h/2])]
        put("lock",lock+(" 小方锁" if lock=="MS813" else " 大锁"),pts,
            code="30102000002" if lock=="MS813" else "30104000002")
        for i, (u,v) in enumerate(pts):
            cutouts.extend(dict(b,id=f"inner-lock-{i}-{j}",anchor="left",anchorV="bottom")
                           for j,b in enumerate(pattern(lock,"inner",u,v)))
        if lock=="MS821":
            r=profile["lockBraceRule"]["guide"]
            d=dict(DEFAULTS,automatic=True,reverse=False,topGap=r["rodEnd"],bottomGap=r["rodEnd"],topExtra=0,bottomExtra=0)
            shaft=h/2-profile["shaft"]
            for sign,code,tag in [(1,"30199000155","上"),(-1,"30199000156","下")]:
                size=rod(code,dict(x=x,shaft=shaft),d,w,h,spec["depth"]-cfg["recess"])
                if size.get("issue"):
                    issues.append("内门"+tag+"锁杆"+size["issue"])
                put("upper" if sign>0 else "lower",tag+"锁杆",[[x,shaft+sign*(size["length"]/2-profile["pin"])]],
                    "根",code,length=size["length"])
            a=r["end"]+r["length"]/2
            put("guide","锁杆导向块",[[side(r["edge"]),h-a],[side(r["edge"]),a]],code=r["code"])
    if q.get("brace"):
        b=profile["doorBraceRule"]
        # Outer H-60 expressed from each finished leaf edge (3 mm cabinet allowance).
        length=h-2*(b["end"]-profile["sizing"]["heightTrim"]/2)
        a=positions["hinge"]+b["width"]/2
        z=positions["latch"]+b["width"]/2
        put("brace","弯角件",[[side(w-a),h/2],[side(z),h/2]],"根",b["code"],length=length)
        if q.get("strip"):
            r=profile["doorStripRule"]
            n=max(0,floor((length-2*b["minMargin"])/b["pitch"])+1)
            span=w-a-z-2*b["holeOffset"]+2*r["end"]
            count=max(0,floor((span-2*r["minMargin"])/r["pitch"])+1)
            if not count or not n or span<=2*r["relief"]+2*r["radius"]:
                issues.append("内门安装条缺少配套弯角件孔位")
            else:
                put("strip","安装条",[[side((w+z-a)/2),h/2-(0 if n%2 else b["pitch"]/2)]],"根",r["code"],
                    length=span,first=(span-(count-1)*r["pitch"])/2,count=count)
    if q.get("foam"):
        rule=profile["foamRule"]
        seal=perimeter(w,h,1,1,dict(DEFAULTS,foam=True,foamRule=rule,radius=rule["radius"],inset=rule["inset"]))
        if seal.get("issue"):
            issues.append("内门"+seal["issue"])
        else:
            put("foam","PU 发泡密封条",[[w/2,h/2]],"圈",rule["code"],length=seal["perDoor"])
    if q.get("lift"):
        r=profile["liftRule"]
        x,z=side(r["edge"]),r["bottom"]
        put("lift",r["name"],[[x,z]],code=r["code"])
        for k in ("stud","nut","sleeve"):
            put(k,r["hardware"][k],[[x-r["pitch"]/2,z],[x+r["pitch"]/2,z]])
    # Carry the exact source model through to the archived scene even if the
    # outer door has a different lock, or has its own hinges disabled.
    stainless=spec.get("material")=="stainless"
    for item in items:
        k=item["kind"]
        if k=="lock":
            code=("JN-MS813-"+("STAINLESS" if stainless else "ZINC") if lock=="MS813"
                  else "JN-MS821-"+("STAINLESS" if stainless else "PLASTIC"))
        elif k in ("hinge","tube","upper","lower"):
            code="AE-PUR-"+item["code"]
        else:
            continue
        item.update(modelCode=code, modelVersion=1, modelAsset=code.lower()+"-v1")
    return items,cutouts
