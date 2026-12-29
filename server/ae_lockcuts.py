"""AE lock cuts. Only server-resolved fitting instances can own machining geometry."""
from hashlib import sha256
from math import cos, sin, radians

import ae_fixings
import ae_linkage
import ae_panels
import engineering_openings as openings
import material_fittings as fit
import engineering_hole_checks as hole_checks
from workspace_common import encoded, need

MODELS = {("30102000002", "JN-MS813-"+kind): "MS813" for kind in ("ZINC", "STAINLESS")}
MODELS.update({("30104000002", "JN-MS821-"+kind): "MS821" for kind in ("PLASTIC", "STAINLESS")})


def pattern(model, face, u, v, c=0):
    """锁开孔.dwg, mm. Local V zero is the face centre, NOT the MS821 linkage pin."""
    def item(kind, offset=0, **values):
        return dict(type=kind, face=face, u=round(u, 6), v=round(v+offset, 6), **values)
    need(0 <= c <= .5, "锁孔单边余量应为 0 至 0.5 mm。")
    if model in ae_panels.TEMPLATES:
        need(not c, "图纸锁孔按原轮廓加工。")
        return ae_panels.make_lock(model,face,u,v)
    if model == "MS813":
        return [item("rectangle", width=21.2+2*c, height=21.2+2*c)]
    need(model == "MS821", "没有匹配的锁孔图纸。")
    w, r = 9.25+c, 3+c
    path = [(-w, 4-c, 0), (w, 4-c, 0), (w, 46+c, 0), (r, 46+c, 0),
            (r, 50, 1), (-r, 50, 0), (-r, 46+c, 0), (-w, 46+c, 0)]
    return [item("profile", d*28.5, width=2*w, height=49+2*c,
                 contour=[[d*x, round(d*(y-28.5), 6), b] for x, y, b in path])
            for d in (1, -1)] + [item("circle", diameter=5.2+2*c)]


def template_holes(params):
    """Display-only locations for undoing a native template cut on the edited 2D surface."""
    cfg = params["configuration"]
    if cfg.get("version") != 2 or "lockMachining" in params:
        return []
    double = cfg["kind"] == "double"
    width = params["width"]/(2 if double else 1)-5
    holes = pattern("MS821" if double else "MS813", "door_right" if double else "door",
                    width-(35 if double else 52.5), (params["height"]-6)/2)
    return [dict(hole, id="template-"+str(index), anchor="left", anchorV="bottom")
            for index, hole in enumerate(holes)]


def selected_only(sheet, parts):
    """Pre-BOM handoffs own only their explicit machining operations."""
    selected = {r["id"] for r in parts}
    return dict(sheet, rows=[r for r in sheet["rows"] if r["id"] in selected or
                             ((r.get("code"), r.get("modelCode")) not in MODELS and not ae_fixings.kind(r))])


def explicit(db, company, payload):
    """Rebuild the technical inputs for old sales packets without touching their prices."""
    params = payload["parameters"]
    dual = params["configuration"]["kind"] == "double"
    spec = dict(model="AE-202" if dual else "AE-101", hinge=payload["doorHinge"] or "both",
                **{k: params[k] for k in ("width", "height", "depth")})
    rows = []
    for p in payload["assembly"]:
        model = (p.get("trialFit") or {}).get("lockModel")
        if (p["code"], model) in MODELS:
            definition = p["trialFit"]
            settings = definition["instances"]
            rows.append(dict(id=p["id"], depth=0, code=p["code"], modelCode=model, modelVersion=p["version"],
                             perUnit=p["perUnit"], fitting=dict(definition, rules={spec["model"]:settings[0]})))
    fixtures = list(ae_fixings.explicit_rows(db, company, payload["assembly"]))
    if not rows and not fixtures:
        return {}
    saved = fit.latest(db, company)
    sheet = dict(spec=spec, rows=rows, linkage=ae_linkage.defaults(saved, spec["model"]))
    if fixtures:
        spec["thickness"] = params.get("thickness", {}).get("body", 1.5)
        rows.extend(r for r in fixtures if (r["id"], r["modelVersion"]) not in saved)
        ae_fixings.attach(sheet)
    return sheet


_STRUCTURE_CHECKS = (
    ("fastening", "请核对内门与资料盒固定点。"),
    ("entry", "请核对底部进线与底板开孔。"),
    ("controls", "请核对门控与顶板种焊。"),
    ("panels", "请先核对门板与通风孔组。"),
)
_LOCK_CHECK = "请先核对门锁位置及双门锁扣，生成确认后的工程修订。"


def geometry_issue(payload):
    """Only invalid geometry blocks drawings. Review and sign-off stay independent."""
    core = payload.get("structurePlan", {})
    if core.get("issues"):
        return "请核对基础结构与槽口位置。"
    for section, message in _STRUCTURE_CHECKS:
        if core.get(section, {}).get("issues"):
            return message
    if payload.get("fixingPlan", {}).get("issues"):
        return "请先核对安装件位置，生成新修订。"
    if payload.get("hingePlan", {}).get("issue"):
        return "请先核对铰链数量和安装间距，再生成修订。"
    if any(lock.get("issue") for lock in payload.get("lockPlan", ())):
        return _LOCK_CHECK
    return ""


def ensure_resolved(payload):
    # Takeoff still requires both valid geometry and the original technical checks.
    if (payload.get("holeReview") or {}).get("mode") == "release":
        need(not any(not f.get("ignored") for f in payload.get("holeFindings", ())),
             "请先完成板面开孔复核。", 409)
    issue = geometry_issue(payload)
    need(not issue, issue, 409)
    core = payload.get("structurePlan", {})
    for section, message in _STRUCTURE_CHECKS:
        part = core.get(section, {})
        if section == "entry":
            need(not part.get("hold"), part.get("hold", ""), 409)
        need(not part.get("pending"), message, 409)
    fixture = payload.get("fixingPlan", {})
    need(not fixture.get("outfit", {}).get("pending"), "请技术岗核对底座与防雨顶孔位。", 409)
    hinge = payload.get("hingePlan", {})
    need(not hinge.get("tubeCount") or hinge.get("confirmed"), "待技术岗确认铰链管焊接贴合。", 409)
    for lock in payload.get("lockPlan", ()):
        need(not lock.get("check") or lock.get("confirmed"), _LOCK_CHECK, 409)


def options(value):
    """Project overrides, never price rows or library settings."""
    if value is None:
        return {}
    need(isinstance(value, dict) and len(value) <= 60, "工程锁具设置无效。")
    out = {}
    for key, row in value.items():
        need(isinstance(key, str) and 0 < len(key) <= 160 and isinstance(row, dict) and
             isinstance(row.get("confirmed", ""), str) and len(row.get("confirmed", "")) <= 64,
             "请核对工程锁具安装设置。")
        out[key] = dict(rule=fit.rule(row.get("rule"), "lock"), confirmed=row.get("confirmed", ""))
    return out


def resolve(sheet, parts, overrides):
    spec = sheet["spec"]
    model = spec["model"]
    rows = []
    for row in sheet["rows"]:
        kind = MODELS.get((row["code"], row.get("modelCode")))
        if not kind or row["depth"] or row.get("modelVersion") != 1:
            continue
        definition = row.get("fitting") or {}
        if definition.get("template") != "lock" or not definition.get("size"):
            continue
        rules = definition["rules"]
        base = rules.get(fit.rule_key(model, spec["hinge"], rules))
        if not fit.applicable(base, spec):
            continue
        local = next((p.get("fitOverrides") or {} for p in parts if p["id"] == row["id"]
                      and p.get("version") == row["modelVersion"]), {})
        specific = local.get(fit.rule_key(model, spec["hinge"], local), [])
        count = row["perUnit"]
        pos = ae_panels.lock_positions(sheet.get("lockBraceRule"), model, kind)
        if not (1 <= count <= fit.MAX_COPIES and int(count) == count):
            rows.append(dict(id=row["id"]+"/0", kind=kind, issue="请核对每柜锁具数量", holes=[]))
            continue
        for i in range(int(count)):
            key = row["id"]+"/"+str(i)
            custom = overrides.get(key, {}).get("rule") or (specific[i] if i < len(specific) else None)
            rule = dict(custom or base)
            pair = count == 2 and kind == "MS813"
            if not custom and (pos or pair or sheet.get("structurePlan",{}).get("panels")):
                rule = ae_panels.lock_rule(rule,kind,i,count,ae_panels.selected(sheet),pos)
                if kind=="MS813" and model=="AE-202" and rule!=base:
                    rule=fit.rule(rule,"lock")
            # Engineering version two defaults to positioning, without touching old revisions.
            if sheet.get("hingePlan", {}).get("version") == 2 and key not in overrides and (
                    custom or ae_panels.selected(sheet)["lock"]["kind"] != kind):
                rule["cut"] = False
            if not custom and i % 2 and model == "AE-202" and not pair:
                rule["face"] = "left" if rule["face"] == "right" else "right"
            frame = ("bottom" if i else "top") if pos and pair and model=="AE-202" else None
            item = locate(sheet, key, kind, definition["size"], rule, frame)
            if pos and (kind=="MS821" and count!=1 or kind=="MS813" and (count>2 or model=="AE-202" and not pair)):
                item.update(issue="请核对本柜的门锁数量", holes=[])
            rows.append(item)
    return rows


def locate(sheet, key, kind, size, rule, frame=None):
    spec = sheet["spec"]
    dual = spec["model"] == "AE-202"
    right = (rule["face"] if dual else spec["hinge"]) == "right"
    width = (spec["width"]-10)/2 if dual else spec["width"]-5
    height = spec["height"]-6
    cfg = sheet["linkage"]["settings"]
    big = kind == "MS821"
    x, y, w, h, turn = fit.pose("lock", size, rule, right, width, height, upright=big)
    if big:
        y += cfg["lift"]
    edge = width-x if not right else x
    # The right-hand CAD face's local U is mirrored, as is a single RH door on display.
    face = "door_right" if dual and right else "door"
    u = width-x if right else x
    allowance = rule.get("allowance", 0)
    checks = []
    if not fit.applicable(rule, spec) or rule["side"] != "outside":
        checks.append("锁面须在门外，请核对安装规则")
    if turn % 2 or (not big and turn != (0 if right else 2)):
        checks.append("请竖装大锁" if big else "锁舌应朝锁边")
    if min(x, width-x) < w/2 or min(y, height-y) < h/2 or spec["depth"] < size[2]:
        checks.append("锁体超出门板或柜内空间")
    radius = 16.7 if big else 13
    panels = ae_panels.selected(sheet)
    brace = ae_panels.brace_position(sheet, panels)
    if reason := ae_panels.brace_lock_issue(panels, brace, width, dual, kind, edge):
        checks.append(reason)
    meeting = (cfg.get("foamRule") or {}).get("meeting") if dual and right else None
    half = (9.25 if big else 10.6) + allowance
    if meeting and not big:
        half = max(half, meeting["plateWidth"]/2)
    seam = meeting["rightInset"] if meeting else cfg["inset"]
    if cfg.get("foam") and ((not (meeting and meeting.get("rightOpen")) and edge-half < seam+cfg["radius"]) or
                            min(width-edge-radius, y-h/2, height-y-h/2) < cfg["inset"]+cfg["radius"]):
        checks.append("与发泡密封带重叠")
    out = dict(id=key, kind=kind, face=face, hand="right" if right else "left", rule=rule,
               x=round(x, 6), y=round(y, 6), u=round(u, 6), edge=round(edge, 6), holes=[])
    if frame:
        # On the active leaf each MS813 engages its own horizontal frame.
        # Measure from the cabinet end: door clearance 3, frame return 22.
        outer = sheet.get("outerDoorRule") or fit.AE_PROFILE["outerDoorRule"]
        distance = (height-y if frame=="top" else y)+outer["endGap"]
        overlap = 44+22-distance
        label = "上框" if frame=="top" else "下框"
        out.update(frame=frame, overlap=round(overlap,3), keeperReview=label+"搭接待核")
        if distance < 44:
            checks.append("锁舌伸出"+label)
        elif overlap <= 0:
            checks.append("锁舌未搭接"+label)
    elif not big:
        if dual:
            out["keeperReview"] = "中缝锁扣待核"
        # The passive leaf returns 15 mm beyond its edge across the 5 mm seam.
        reach = ae_panels.selected(sheet)["lock"].get("keeper",15) if dual else 22
        overlap = min(reach, 44+reach-(5 if dual else 2.5)-edge)
        out["overlap"] = round(overlap, 3)
        if not dual and edge < 44-2.5:
            checks.append("锁舌伸出柜框")
        elif overlap <= 0:
            checks.append("锁舌未搭接" + ("中缝折边" if dual else "柜框"))
    if dual and not right:
        checks.append("双门锁具须装在右侧主动门")
    # A trial seam pad without overlap cannot produce even a provisional door cut.
    if rule.get("cut", True) and not (dual and not big and overlap <= 0 and
                                      (frame or "keeper" in ae_panels.selected(sheet)["lock"])):
        out["holes"] = pattern(kind, face, u, y, allowance)
    out["issue"] = " · ".join(checks)
    return out


def touches(a, b):
    def size(h, dim):
        return h.get("diameter", h.get(dim))
    return a["face"] == b["face"] and all(
        abs(a[axis]-b[axis])*2 <= size(a, dim)+size(b, dim)+1e-6
        for axis, dim in (("u", "width"), ("v", "height")))

def tongue_clearance(sheet, group):
    """Match the default 0..90 degree release sweep in lock-clearance.ts."""
    if group["kind"]!="MS813" or sheet["spec"]["model"]!="AE-101":
        return ""
    layout=sheet.get("fixingPlan",{})
    wrap=sheet.get("structurePlan",{}).get("wrap",sheet["spec"]["thickness"])
    front=20+wrap+.5
    hand=group["hand"]
    for part in layout.get("interior",{}).get("parts",()):
        if part["position"]["face"]!=("right" if hand=="left" else "left"):
            continue
        x,y,z,X,Y,Z=part["bounds"]
        if y>=front+4.49 or Y<=front+.01:
            continue
        # Project the rotating 53 x 20 tongue into the rail's X/Z plane.
        a,b=26.495,9.995
        ex,ez=(X-x)/2-.005,(Z-z)/2-.005
        for i in range(91):
            r=radians(180+i if hand=="left" else -i)
            c,s=cos(r),sin(r)
            dx=group["x"]+2.5-17.5*c-(x+X)/2
            dz=group["y"]+3-17.5*s-(z+Z)/2
            if (abs(dx)<=ex+a*abs(c)+b*abs(s) and abs(dz)<=ez+a*abs(s)+b*abs(c)
                    and abs(dx*c+dz*s)<=a+ex*abs(c)+ez*abs(s)
                    and abs(dz*c-dx*s)<=b+ex*abs(s)+ez*abs(c)):
                moment=f"解锁约 {round(i/90*100)}% 时" if i else "关门时"
                return moment+"锁舌与"+part["name"]+"重叠"
    return ""


def plan(sheet, parts=(), overrides=None, manual=()):
    if not sheet.get("linkage"):
        return []
    overrides = overrides or {}
    detached = {r["id"] + "/" + slot for r in sheet.get("rows", ()) if not r.get("depth")
                for slot in r.get("mountEdition", {}).get("sites", {}) if slot.isdigit()}
    groups = [g for g in resolve(sheet, parts, overrides) if g["id"] not in detached]
    used = {h["id"] for h in manual}
    available = (f"H{n}" for n in range(9001, 10000) if f"H{n}" not in used)
    prior = []
    for group in groups:
        if "rule" not in group:
            continue
        holes = group["holes"]
        for hole in holes:
            hole["id"] = next(available)
        fresh, reused = openings.split_cuts(holes, manual)
        group["holes"] = openings.normalize(fresh)
        if reused:
            group["reused"] = reused
        for cut in holes:
            for other in [*manual, *prior]:
                if not touches(cut, other) or (other["id"] in reused and openings.same_cut(cut, other)):
                    continue
                if not hole_checks.allow(other,"lock", "与 "+group["kind"]+" 锁孔重叠",
                                         hole_checks.shape(cut),at=(cut["u"],cut["v"]),target=group["id"],other=cut["id"]):
                    group["issue"] = group["issue"] or "与孔位 " + other["id"] + " 重叠，请移位或关闭自动开孔"
        if any(g.get("face") == group["face"] and abs(g["x"]-group["x"]) < 31
               and abs(g["y"]-group["y"]) < sum(117 if v["kind"] == "MS821" else 35
                                                 for v in (g, group))/2 for g in groups if g is not group):
            group["issue"] = "锁具安装位置重叠"
        if not group["issue"]:
            group["issue"]=tongue_clearance(sheet, group)
        prior.extend(holes)
        if group["face"] == "door_right" and group["kind"] == "MS813" and holes:
            spec = sheet["spec"]
            key = [spec[k] for k in ("model", "width", "height", "depth")]
            if group.get("frame"):
                key.extend([group["frame"],sheet["lockBraceRule"]["revision"]])
            gauge = sheet.get("structurePlan", {}).get("gauge", {}).get("door", 2)
            if gauge != 2:
                key.append(float(gauge))
            # A JSON client sends e.g. 75.0 back as 75. Preserve old tokens outside panel edits.
            signed=group["rule"]
            if ae_panels.selected(sheet)["lock"]["kind"]=="MS813":
                keeper=None if group.get("frame") else ae_panels.selected(sheet)["lock"].get("keeper")
                if keeper is not None:
                    key.append(float(keeper))
                signed={k:float(v) if type(v) in (int,float) else v for k,v in signed.items()}
            if reused:
                key.append(reused)
            token = sha256(encoded([key, group["id"], signed, holes]).encode()).hexdigest()
            group["check"] = token
            group["confirmed"] = overrides.get(group["id"], {}).get("confirmed") == token
            if group["confirmed"]:
                group.pop("keeperReview", None)
    return groups


def apply(payload, sheet, overrides=None, *, managed=False, initial=False):
    """Derive anew before review and queue. Original drawing inputs are immutable."""
    params = payload["parameters"]
    groups = plan(sheet, payload["assembly"], overrides, params["holes"])
    if not groups and not managed:
        return
    cuts = []
    for g in groups:
        pending = g.get("check") and not g["confirmed"]
        target = "上下框搭接" if g.get("frame") else "中缝锁扣"
        error = g["issue"] or (f"请由技术岗核对双门小方锁的{target}并确认。" if pending else "")
        if error:
            # A sales handoff needs a base model before a technician can edit/confirm it.
            need(initial or (hole_checks.model_only() and not g["issue"]), g["kind"]+" · "+error)
            g["holes"] = []
            continue
        cuts.extend(g["holes"])
    params.update(lockMachining=1, _blankDoor=True, openingGeometry=openings.MATERIAL_INTERSECTION,
                  lockHoleIds=[h["id"] for h in cuts], holes=openings.normalize([*params["holes"], *cuts]))
    payload["lockPlan"] = groups
    payload["lockRules"] = {g["id"]: overrides[g["id"]] for g in groups if overrides and g["id"] in overrides}
    if payload.get("materialBom"):
        payload["materialBom"] = dict(payload["materialBom"], lockPlan=groups)
