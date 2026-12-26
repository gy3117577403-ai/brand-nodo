"""AE body datums in assembled coordinates. Studs are weld marks, never hole rows."""
import math

import ae_outfit
import ae_mount
import ae_panels
import ae_controls
import ae_rails
import ae_interior
import ae_entry
import ae_fastening
import engineering_openings as openings
import material_fittings
import mount_stud_rule
import engineering_hole_checks as hole_checks
from workspace_common import need

PROFILE = material_fittings.AE_PROFILE
RULE = PROFILE["structure"]
SIZE = PROFILE["sizing"]
DEFAULT = RULE["defaults"]
SLOT = RULE["slot"]
SEAL = "30215000004"
PAD = tuple(k for k in PROFILE["ranges"] if k.startswith("seal"))


def options(raw):
    need(isinstance(raw, dict) and raw.keys()-{"mounting","pad","panels","controls","entry","fastening"} == DEFAULT.keys(), "请检查基础结构设置。")
    result = {}
    for k, (lo, hi) in RULE["ranges"].items():
        x = raw[k]
        need(type(x) in (float, int) and (lo <= x <= hi or k in ("door", "mount") and x == 0)
             and (k != "fold" or x in (0, 1, 2)), "板厚、折边或焊点尺寸超出范围。")
        result[k] = round(x, 2)
    if "mounting" in raw:
        result["mounting"] = ae_mount.options(raw["mounting"])
    if "fastening" in raw:
        result["fastening"] = ae_fastening.options(raw["fastening"])
    if "entry" in raw:
        result["entry"] = ae_entry.options(raw["entry"])
    if "controls" in raw:
        result["controls"] = ae_controls.options(raw["controls"])
    if "panels" in raw:
        result["panels"] = ae_panels.options(raw["panels"])
    if "pad" in raw:
        pad = raw["pad"]
        need(isinstance(pad, dict) and set(pad) == set(PAD), "请检查密封胶位置。")
        for k, x in pad.items():
            lo, hi = PROFILE["ranges"][k]
            need(type(x) in (int, float) and lo <= x <= hi, "密封胶尺寸超出范围。")
        result["pad"] = {k: round(pad[k], 2) for k in PAD}
    return result


def gauges(spec, cfg, stock, door_rule=None, plate_rule=None):
    auto = dict(door=(door_rule or PROFILE["outerDoorRule"])["standardGauge"], mount=(plate_rule or PROFILE["mountPlateRule"])["thickness"])
    chosen = {k: stock.get(k, {}).get("thickness") or cfg[k] or auto[k] for k in auto}
    return auto, chosen


def sizing(spec, wrap, panel, door_rule=None):
    w, h, d = (spec[k] for k in ("width","height","depth"))
    door = door_rule or PROFILE["outerDoorRule"]
    model = "AE-101" if w < door["doubleMin"] else "AE-202" if w > door["singleMax"] else ""
    dual = spec["model"] == "AE-202"
    low = 1.2 if max(w,h) <= SIZE["small"] and d < SIZE["shallow"] else 1.5
    notes = []
    if model and model != spec["model"]:
        notes.append("按柜宽推荐 "+model+"，保留当前柜型")
    clear = w - 2 * door["sideGap"]
    leaf_width = (clear - door["middleGap"]) / 2 if dual else clear
    if not all(low <= t <= 1.5 for t in (wrap,*panel.values())):
        notes.append("围板或顶底板超出推荐厚度，保留指定值")
    # Both formed panels fit inside the wrap and end 0.1 mm before its rear inner face.
    panel_width = round(w - 2 * wrap, 3)
    panel_depth = round(d - SIZE["front"] - wrap - 0.1, 3)
    return dict(model=model, minimum=low, notes=notes,
                leaf=[leaf_width,h-2*door["endGap"]],
                wrap=[w,d-SIZE["front"],h],
                **{k:[panel_width, panel_depth] for k in panel})


def studs(w, h, cfg, rule=None):
    # Keep the four historical IDs stable. The centre pair is always 4 and 5.
    return ae_mount.studs(w, h, ae_mount.bounds(w,h,cfg), cfg, rule or mount_stud_rule.standard())


def seals(spec, pad, qty):
    """The drawing defines the socket. The pad is a trial envelope, not a new punch."""
    w, h = spec["width"], spec["height"]
    x, y = pad["sealX"], SLOT["front"]
    a, b, t = (pad[k] for k in ("sealWidth", "sealHeight", "sealThickness"))
    gap = y-pad["sealDepth"]-t
    for name, key in (("上", "sealTop"), ("下", "sealBottom")):
        base = pad[key]
        delta = base+b/2-SLOT["base"]
        reason = ""
        if qty != 2:
            reason = "请核对上下密封件用量"
        elif abs(x)+a/2 > w/2 or pad["sealDepth"]+t > spec["depth"] or pad["sealTop"]+pad["sealBottom"]+2*b > h:
            reason = "密封件超界或重叠"
        elif abs(x)+SLOT["width"]/2 > a/2 or abs(delta)+SLOT["height"]/2 > b/2:
            reason = name+"胶未覆盖原槽"
        elif abs(gap) > .05:
            reason = name+"胶未贴合槽口" if gap > 0 else name+"胶穿入折边"
        elif base+b > SLOT["step"] and pad["sealDepth"]+t > 19.5:
            reason = name+"胶进入中缝台阶"
        yield dict(side=key, x=w/2, y=y, z=h-SLOT["base"] if name=="上" else SLOT["base"],
                   dx=x, dz=round(delta, 3), gap=round(gap, 3), issue=reason)


def plate_bounds(spec, config, gauge):
    """Solid envelope of the plate and its two forward returns."""
    w,h,d = (spec[k] for k in ("width","height","depth"))
    folded = config["fold"] == 2 if config["fold"] else h > SIZE["foldAbove"]
    t = gauge["mount"]
    back = d-25
    left, base, pw, ph = ae_mount.bounds(w,h,config)
    keep = [[left,back-t,base,left+pw,back,base+ph]]
    if folded:
        end = 10 if spec["model"]=="AE-202" else 12.5
        for x in (left,left+pw-1-t):
            keep.append([x,back-config["lip"],base+end,x+t+1,back,base+ph-end])
    return keep


def clearance(spec, config, gauge, groups, wrap, positions=()):
    w = spec["width"]
    keep = plate_bounds(spec, config, gauge)
    grounds = ae_interior.earth_points(spec, config)
    for key in ("interior","innerDoor","crossbars"):
        for item in groups.get(key,{}).get("parts",[]):
            for a in [item["bounds"],*item.get("supports",())]:
                name = item.get("name") or item["code"]
                if item.get("code") in ae_rails.LENGTHS:
                    prefix = f'{name} · {ae_interior.FACES[item["position"]["face"]]}第 {item["index"]+1} 根'
                    depth = ae_rails.plate_penetration(spec,item,keep)
                    if depth>.005:
                        yield f"{prefix}与安装板或折边重叠 {depth:g} mm"
                    if ae_rails.stud_conflict(spec,item,positions):
                        yield prefix+"与安装板 M8 螺柱重叠"
                elif any(all(min(a[k+3], b[k+3])-max(a[k], b[k])>.005 for k in range(3)) for b in keep):
                    yield name+"与安装板或折边重叠"
                if "接地螺柱" not in item.get("issue","") and any(
                        (a[0]<wrap+14 if side=="left" else a[3]>w-wrap-14) and
                        a[1]<y+5 and a[4]>y-5 and a[2]<z+5 and a[5]>z-5 for side,y,z in grounds):
                    yield name+"与接地螺柱重叠"


def plan(sheet, config, manual=(), stock=None):
    spec, stock = sheet["spec"], stock or {}
    cfg = config.get("structure", DEFAULT)
    w, h, d = (spec[k] for k in ("width", "height", "depth"))
    wrap = stock.get("wrap", {}).get("thickness", spec["thickness"])
    door_rule = sheet.get("outerDoorRule")
    plate_rule = sheet.get("mountPlateRule")
    recommended, gauge = gauges(spec, cfg, stock, door_rule, plate_rule)
    folded = cfg["fold"] == 2 if cfg["fold"] else h > (plate_rule or PROFILE["mountPlateRule"])["foldAbove"]
    rule = sheet.get("studRule") or mount_stud_rule.standard()
    positions = studs(w, h, cfg, rule)
    earth = sheet.get("earthRule") or mount_stud_rule.earth_standard()
    y, z = earth["frontPlane"]+cfg["earthFront"], cfg["earthBase"]
    rect = ae_mount.bounds(w, h, cfg)
    left, base, pw, ph = rect
    faults = list(ae_mount.issues(w,h,rect,positions,cfg,rule))
    if cfg.get("mounting", {}).get("edition") and not plate_rule:
        faults.append("请先登记安装板装配规则")
    grounds = ae_interior.earth_points(spec, cfg, earth)
    if any(depth > d-wrap-7 or level > h-8 for _,depth,level in grounds):
        faults.append("接地螺柱超出侧板")
    # The stud reaches in from either side wall. A narrow or off-centre custom
    # mounting plate can reach its end even when the standard plate clears it.
    tip = wrap+earth["length"]
    for a,b,c,x2,y2,z2 in plate_bounds(spec,cfg,gauge):
        if any((a < tip if face == "left" else x2 > w-tip)
               and math.hypot(max(0,b-depth,depth-y2),max(0,c-level,level-z2)) < earth["radius"]
               for face,depth,level in grounds):
            faults.append("接地螺柱与安装板或折边重叠")
            break
    if d-25-(cfg["lip"] if folded else gauge["mount"]) < 24:
        faults.append("安装板与前框间距不足")
    reverse = spec["model"] == "AE-101" and spec["hinge"] == "right"
    for hole in manual:
        face = hole["face"]

        def near(u, v, r, code, name):
            gap = ae_outfit.footprint(hole, u, v)
            return gap <= r+.001 and not hole_checks.allow(
                hole, code, name, [r,wrap], at=(u,v), gap=gap, limit=r, target="core")
        if face == "back" and any(near(w-a if reverse else a,b,6,"stud","靠近安装板螺柱") for a,b in positions):
            faults.append("安装板螺柱靠近孔位 "+hole["id"])
        if any(face==side and near(d-depth,level,earth["clearance"],"earth","靠近接地螺柱") for side,depth,level in grounds):
            faults.append("接地螺柱靠近孔位 "+hole["id"])
        if face == "mount":
            u = pw-hole["u"] if reverse else hole["u"]
            v = hole["v"]
            rx = hole.get("width", hole.get("diameter", 0))/2
            ry = hole.get("height", hole.get("diameter", 0))/2
            # A partial cut can be accepted as an edge notch in the hole review.
            if "mounting" in cfg and min(u+rx,pw-u+rx,v+ry,ph-v+ry) <= 0:
                faults.append("安装板尺寸不足，孔位超出板面 "+hole["id"])
            if any(abs(a-left-u) <= rx+7 and
                   (v-ry <= b-base+9.5 if b-base < ph/2 else v+ry >= b-base-9.5) for a,b in positions):
                key = [positions,cfg["end"],gauge["mount"]]
                if "mounting" in cfg:
                    key.append(rect)
                if not hole_checks.allow(hole,"notch","靠近安装板缺口",key,target="core"):
                    faults.append("安装板缺口靠近孔位 "+hole["id"])
            gap = min(u, pw-u)-rx
            if folded and gap <= 1+gauge["mount"] and not hole_checks.allow(
                    hole,"fold","靠近安装板折边",[cfg["lip"],gauge["mount"]],gap=gap,limit=1+gauge["mount"],
                    at=(0 if u <= pw/2 else pw,hole["v"]),target="core"):
                faults.append("安装板折边靠近孔位 "+hole["id"])
    pad = cfg.get("pad") or {k: sheet["linkage"]["settings"].get(k, PROFILE["defaults"][k]) for k in PAD}
    rows = [r for r in sheet["rows"] if not r["depth"] and r.get("code") == SEAL and r.get("seal")]
    if rows and not cfg.get("pad") and rows[0].get("mountEdition", {}).get("moves"):
        from mount_editions import move
        top, bottom = move(rows[0]), move(rows[0], 1)
        x, y = (top if any(top) else bottom)[:2]
        pad = dict(pad, sealX=pad["sealX"]+x, sealDepth=pad["sealDepth"]+y,
                   sealTop=pad["sealTop"]-top[2], sealBottom=pad["sealBottom"]+bottom[2])
    slots = list(seals(spec, pad, sum(r["perUnit"] for r in rows))) if spec["model"]=="AE-202" and rows else []
    faults.extend(s["issue"] for s in slots if s["issue"])
    panel = {k:stock.get(k, {}).get("thickness", spec["thickness"]) for k in ("top","bottom")}
    return dict(version=1, config=cfg, width=pw, height=ph, **({"origin":[left,base]} if "mounting" in cfg else {}),
                wrap=wrap, gauge=gauge, recommended=recommended, sizing=sizing(spec, wrap, panel, door_rule),
                **({"outerDoorRule":door_rule} if door_rule else {}),
                **({"doorBraceRule":sheet["doorBraceRule"]} if sheet.get("doorBraceRule") else {}),
                **({"mountPlateRule":plate_rule} if plate_rule else {}),
                **({"doorStripRule":sheet["doorStripRule"]} if sheet.get("doorStripRule") else {}),
                **({"lockBraceRule":sheet["lockBraceRule"]} if sheet.get("lockBraceRule") else {}),
                locked=[k for k in gauge if k in stock], folded=folded, studs=positions, earth=[y,z], earthPoints=grounds,
                pad=pad, slots=slots, issues=list(dict.fromkeys(faults)),
                panel=panel, **({"studRule":rule} if "studRule" in sheet else {}),
                **({"earthRule":earth} if "earthRule" in sheet else {}),
                kits=[dict(name=rule["name"]+" "+rule["code"], perUnit=len(positions), unit="根"),
                      dict(name=earth["name"]+" "+earth["code"], perUnit=len(grounds), unit="根")])


def attach(sheet, config, manual=(), stock=None):
    result = plan(sheet, config, manual, stock)
    sheet["structurePlan"] = result
    ae_panels.attach(sheet, manual)
    # Vertical separation only. No inference of compression or a waterproof joint.
    usage = sheet.get("linkage", {}).get("foam")
    if usage and "strip" in usage and len(result["slots"]) == 2:
        end = sheet["foamRule"]["meeting"]["end"]
        pad = result["pad"]
        usage["endGaps"] = [round(end-pad[name]-pad["sealHeight"], 2) for name in ("sealTop","sealBottom")]
    for r in sheet["rows"]:
        if r.get("seal") and result["slots"]:
            r["seal"] = dict(issue=next((s["issue"] for s in result["slots"] if s["issue"]), ""),
                             size=[result["pad"][k] for k in ("sealWidth","sealHeight","sealThickness")])
    return result


def apply(payload, sheet, config, initial):
    params = payload["parameters"]
    value = plan(sheet, config, params["holes"], payload.get("sheetStock"))
    payload.update(structurePlan=value, fixingSettings=config)
    if "materialBom" in payload:
        payload["materialBom"] = dict(payload["materialBom"], structurePlan=value)
    if value["issues"]:
        need(initial, " · ".join(value["issues"]))
        return
    params.setdefault("thickness", {}).update(value["gauge"])
    params["openingGeometry"] = openings.MATERIAL_INTERSECTION
    params["structureMachining"] = dict(version=1, studs=value["studs"], earth=value["earth"],
                                        lip=value["config"]["lip"] if value["folded"] else 0)
    # The CAD worker mirrors the single-door prototype after building the welds.
    mirror = sheet["spec"]["model"] == "AE-101" and sheet["spec"]["hinge"] == "right"
    params["structureMachining"]["earthPoints"] = [
        [ae_interior.OPPOSITE[side] if mirror else side, y,z] for side,y,z in value["earthPoints"]]
    if "origin" in value:
        # The single-door CAD worker mirrors its entire input at export. The editor
        # and BOM keep front-view coordinates, including asymmetric stud positions.
        x,z = value["origin"]
        if sheet["spec"]["model"] == "AE-101" and sheet["spec"]["hinge"] == "right":
            w = params["width"]
            x = w-x-value["width"]
            params["structureMachining"]["studs"] = [[w-u,v] for u,v in value["studs"]]
        params["structureMachining"]["plate"] = [x,z,value["width"],value["height"]]
    ae_panels.apply(payload, sheet, value, initial)


def boards(rows, layout):
    if not layout:
        return rows
    result = []
    for row in rows:
        key = row["key"]
        if key in layout["gauge"] and key not in layout["locked"]:
            row = dict(row, thickness=layout["gauge"][key],
                       thicknessSource="结构指定" if layout["config"][key] else "结构推荐")
        result.append(row)
    return result


def describe(plan):
    if not plan:
        return "原图模板"
    c = plan["config"]
    shape = f"双折边 {c['lip']:g}" if plan["folded"] else "平板"
    pad = plan["pad"]
    notes = (" · 胶 " + "/".join(f"{pad[k]:g}" for k in PAD)) if plan["slots"] else ""
    if "origin" in plan:
        x,z = plan["origin"]
        m = c["mounting"]
        mode = "四边留量" if m.get("margins") else (
            ("左上","上中","右上","左中","中心","右中","左下","下中","右下")[m["anchor"]]+"基点 · "+
            ("固定宽" if m["width"] else "宽随柜")+" / "+("固定高" if m["height"] else "高随柜"))
        link = "孔位固定" if m.get("fixed") else "孔随板"
        if m.get("stations"):
            pitch = "逐点 " + "、".join(f"{'上' if top else '下'} {u:g}/{d:g}" for u,d,top in m["stations"])
        elif plan.get("studRule") and ae_mount.automatic(c, plan["studRule"]):
            xs, zs = zip(*plan["studs"])
            pitch = f"按柜宽 · 间距 {max(xs)-min(xs):g} × {max(zs)-min(zs):g}"
        else:
            pitch = ("指定" if m["count"] else "自动")+f" · 距板边 {c['edge']-27.5:g} × {c['end']-17.5:g}"
        return (f"{shape} · {plan['width']:g} × {plan['height']:g} · 左 {x:g} 底 {z:g} · {mode} · {link} · "
                f"板厚 {plan['gauge']['mount']:g} / 门厚 {plan['gauge']['door']:g} · "
                f"{len(plan['studs'])} 点 {pitch} · 接地 {c['earthFront']:g} × {c['earthBase']:g}"+notes)
    return (f"{shape} · 板厚 {plan['gauge']['mount']:g} / 门厚 {plan['gauge']['door']:g} · "
            f"{len(plan['studs'])} 点 {c['edge']:g} × {c['end']:g} · 接地 {c['earthFront']:g} × {c['earthBase']:g}"+notes)


def verify_brace_holes(part, variant, x, y, z, sign):
    """Check the outer and contact flanges independently, before door mirroring."""
    if part.get("code")!=variant["code"] or part.get("thickness")!=variant["thickness"]:
        raise ValueError("弯角件图号或板厚与试装不符。")
    length = variant["length"]
    holes = [(variant["first"]+i*variant["pitch"],variant["bore"]) for i in range(variant["count"])]
    holes.extend((u,variant["endBore"]) for u in (variant["endInset"],length-variant["endInset"]))
    n,start = variant["backCount"],variant["backInset"]
    back = [(start+i*(length-2*start)/(n-1),variant["backBore"]) for i in range(n)]
    rear_x = x+sign*(variant["backX"]-variant["frontX"])
    for u,depth,pattern in ((x,y[1],holes),(rear_x,y[0],back)):
        # Restrict the rings to their own plane. Coincident holes on the
        # opposite side of the C profile are not evidence of a drilled flange.
        plane = [(a-u,c-z) for a,b,c in part["vertices"] if abs(b-depth)<.01 and abs(a-u)<4]
        for v,diameter in pattern:
            rim = {(a,c) for a,c in plane if abs(c-v)<4 and abs(a*a+(c-v)**2-(diameter/2)**2)<.1}
            if len(rim)<12:
                raise ValueError("弯角件排孔或端孔与图号不符。")


def verify_mesh(model, params):
    plan = params.get("structureMachining")
    if not plan:
        return
    parts = {p["id"]:p for p in model["parts"]}
    if plan.get("flatEntry"):
        from ae_flat_entry import verify_floor
        verify_floor(parts["bottom"], plan["flatEntry"])
    if plan.get("formedEntry"):
        from ae_formed_entry import verify_floor
        verify_floor(parts["bottom"],plan["formedEntry"])
    ids = {k for k in parts if k.startswith(("stud_", "earth_"))}
    grounds = plan.get("earthPoints") or [[side,*plan["earth"]] for side in ("left","right")]
    wanted = {f"stud_{i}" for i in range(len(plan["studs"]))} | {f"earth_{i}" for i in range(len(grounds))}
    if ids != wanted or "mount" not in parts:
        raise ValueError("安装板或焊点数量不符。")
    def bounds(key):
        vertices = parts[key]["vertices"]
        axes = zip(*vertices) if isinstance(vertices[0], list) else (vertices[i::3] for i in range(3))
        return [(min(a),max(a)) for a in axes]
    def check(v, target):
        if not math.isclose(v,target,abs_tol=.09):
            raise ValueError("安装板或焊点位置不符。")
    strips=plan.get("strips",{})
    if {k for k in parts if k.startswith("strip_")}!={f"strip_{i}" for i,_ in enumerate(strips.get("points",()))}:
        raise ValueError("门安装条数量与配置不一致。")
    for i,row in enumerate(strips.get("points",())):
        ident=f"strip_{i}"
        r=strips["rule"]
        a,b,c=bounds(ident)
        x=2.5+strips["start"]+strips["length"]/2
        check(sum(a)/2,params["width"]-x if row["face"]=="door_right" else x)
        check(a[1]-a[0],strips["length"])
        check(b[1],strips["seat"]+r["thickness"])
        check(b[1]-b[0],r["depth"])
        check(c[1]-c[0],r["width"])
        check(sum(c)/2,3+row["z"])
        if parts[ident]["group"]!=row["face"]:
            raise ValueError("门安装条所在门扇与规则不一致。")
    for i, (x,z) in enumerate(plan["studs"]):
        a, b, c = bounds(f"stud_{i}")
        check(sum(a)/2,x)
        check(sum(c)/2,z)
        check(b[1]-b[0],32)
    for i,(face,y,z) in enumerate(grounds):
        a,b,c = bounds(f"earth_{i}")
        check(a[1]-a[0],14)
        check(b[1]-b[0],6)
        check(c[1]-c[0],6)
        check(sum(b)/2,y)
        check(sum(c)/2,z)
        gauge = parts.get("wrap",{}).get("thickness")
        if gauge and "width" in params:
            right = face == "right"
            check(a[0],params["width"]-gauge-14 if right else gauge)
    if plan.get("braceDisabled") and any(k.startswith(("strip_", "brace_")) for k in parts):
        raise ValueError("停用弯角件后仍有弯角件或门安装条。")
    if plan.get("brace"):
        dual=params["configuration"]["kind"]=="double"
        b=plan["brace"]
        width=params["width"]
        expected={"brace_left":b["inset"]+3.5,
                  "brace_right":width/(2 if dual else 1)-b.get("seam", b["inset"]+(35 if dual else 0))-3.5}
        if dual:
            expected.update({k+"_right":width-u for k,u in list(expected.items())})
        if {k for k in parts if k.startswith("brace_")}!=set(expected):
            raise ValueError("弯角件数量不符。")
        variant=b.get("profile")
        if b.get("variant") and (not variant or variant["code"]!=b["variant"]):
            raise ValueError("弯角件缺少对应的试装截面。")
        for key,x in expected.items():
            a,y,c=bounds(key)
            check(c[0],b["end"])
            check(c[1],params["height"]-b["end"])
            if variant:
                sign=-1 if key in ("brace_right","brace_left_right") else 1
                check(a[1]-a[0],variant["width"])
                check(a[0] if sign==1 else a[1],x-sign*variant["frontX"])
                check(y[1]-y[0],variant["depth"])
                check(y[0],bounds("door")[1][0]+parts["door"]["thickness"])
                check(c[1]-c[0],variant["length"])
                if strips:
                    check(y[1],strips["seat"])
                verify_brace_holes(parts[key],variant,x,y,c[0],sign)
                continue
            check(a[1]-a[0],12)
            pts=parts[key]["vertices"]
            for z in (c[0]+6.5,c[1]-6.5):
                if sum(abs((u-x)**2+(v-z)**2-9)<.1 for u,_,v in pts)<12:
                    raise ValueError("弯角件端孔不符。")
    a,b,c = bounds("mount")
    left, base, pw, ph = plan.get("plate", [27.5,17.5,params["width"]-55,params["height"]-35])
    check(a[0],left)
    check(c[0],base)
    check(a[1]-a[0],pw)
    check(c[1]-c[0],ph)
    check(b[1]-b[0],plan["lip"] or params["thickness"]["mount"])
    # A correct bounding box alone cannot prove an open slot, or its registration.
    corners = {(x,z) for x,_,z in parts["mount"]["vertices"]}
    for x,z in plan["studs"]:
        lower = z < base+ph/2
        for u in (x-5,x+5):
            for v in (base if lower else base+ph, z+(2.5 if lower else -2.5)):
                if not any(abs(x0-u)<.01 and abs(z0-v)<.01 for x0,z0 in corners):
                    raise ValueError("安装板缺口与螺柱未对正。")
    if params["configuration"]["kind"] == "double":
        for panel in ("top","bottom"):
            center = params["height"]-SLOT["base"] if panel=="top" else SLOT["base"]
            lip = [v for v in parts.get(panel, {}).get("vertices", []) if abs(v[1]-SLOT["front"])<.01]
            for u in (-SLOT["width"]/2, SLOT["width"]/2):
                for v in (-SLOT["height"]/2, SLOT["height"]/2):
                    if not any(abs(x-params["width"]/2-u)<.01 and abs(z-center-v)<.01 for x,_,z in lip):
                        raise ValueError("双门密封胶原槽位置待核对。")
