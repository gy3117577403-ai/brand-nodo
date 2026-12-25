"""AE-101 optional inner leaf and its two handed posts. All datums are in mm.
Weld points are reference features only and never enter the cabinet hole list.
"""
from decimal import Decimal, ROUND_HALF_UP
from math import ceil, hypot

from material_fittings import AE_PROFILE
import ae_inner_openings as openings
import ae_inner_hardware as hardware
from mount_editions import move
from workspace_common import need

P = AE_PROFILE["innerDoor"]
CODES = P["codes"]
KINDS = {code: kind for kind, code in CODES.items()}
POSTS = (CODES["post03"], CODES["post0301"])
DEFAULT = P["defaults"]


def mm(value):
    return float(Decimal(str(value)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP))


def options(raw):
    need(isinstance(raw, dict) and raw.keys()-{"equipment","jointRevision"} == DEFAULT.keys() and raw["hand"] in ("left", "right"),
         "请核对内门方向与轴位。")
    result = {"hand": raw["hand"]}
    if "jointRevision" in raw:
        need(raw["jointRevision"] == 5, "请核对内门铰链规则版本。")
        result["jointRevision"] = 5
    if "equipment" in raw:
        result["equipment"] = hardware.equipment(raw["equipment"])
    for key, lo, hi in (("recess", 0, 10000), ("axis", 0, 30), ("pivot", -15, 15)):
        value = raw[key]
        need(type(value) in (int, float) and lo <= value <= hi, "请核对内门进深和轴心位置。")
        result[key] = mm(value)
    return result


def joint_config(cfg, rule):
    """Upgrade editable V4 settings around the post datum. Frozen parts bypass arrange()."""
    if not rule or not rule.get("joint") or cfg.get("jointRevision"):
        return cfg
    joint = rule["joint"]
    if (cfg["axis"], cfg["pivot"]) == (DEFAULT["axis"], DEFAULT["pivot"]):
        cfg = dict(cfg, axis=joint["axis"], pivot=joint["pivot"])
    return dict(cfg, jointRevision=5, recess=mm(cfg["recess"]+P["gap"]-rule["gap"]))


def post_joint(rule, cfg, wrap, gear):
    joint = rule["joint"]
    levels = next(([z for _,z in k["points"]] for k in gear if k.get("kind")=="hinge"), [])
    # Coordinates on 03 are measured from the side against the wrap, never from the return.
    return dict(joint, stockWidth=rule["postWidth"], levels=levels,
                holeX=mm(rule["edge"]+cfg["axis"]+joint["screwOffset"]-wrap),
                depth=mm(cfg["pivot"]-rule["fold"]-rule["gap"]),
                backShift=mm(rule["gauge"]-joint["clampGap"]))


def catalog_part(item):
    return (item.get("code") in KINDS and item.get("modelCode") == item["code"]
            and item.get("version") == 1 and item.get("measure") == "piece" and bool(item.get("asset")))


def intersects(a, b):
    return all(min(a[i+3], b[i+3]) > max(a[i], b[i])+.001 for i in range(3))


def post_sections(p):
    if p.get("section") != "Z" or not p.get("supports"):
        return [p["bounds"]]
    x,y,z,X,Y,Z = p["bounds"]
    t = p["gauge"]
    u = x if p["hand"] == "left" else X-t
    return [[u,y,z,u+t,Y,Z], [x,y,z,X,y+t,Z], *p["supports"]]


def clamp_check(post, rule, interior):
    """Check before hanging the leaf. Tool reach is swept up to withdrawal past the tip."""
    # V1 registration fixes the slot and stud. Freeze the trial hardware separately
    # so older engineering snapshots keep their original model and trial identity.
    f = post["clamp"] = dict(P["clampTrial"], **{k: rule[k] for k in (
        "studLength", "studDiameter", "slot", "sideDatum", "postEnd")})
    left, t = post["hand"] == "left", post["gauge"]
    _, y0, z0, _, y1, z1 = post["bounds"]
    span, width = f["slot"]
    for i, (x, y, z) in enumerate(post["studs"]):
        label = ("左" if left else "右")+f"立柱第{i+1}处"
        dz = abs(z - (z0+f["postEnd"], (z0+z1)/2, z1-f["postEnd"])[i])
        dy = abs(y - (y1-f["sideDatum"]))
        # Distance to the centre segment of the obround, including both round ends.
        radius = width/2-hypot(max(0, dy-(span-width)/2), dz)
        if radius <= max(f["studDiameter"], f["root"]+f["rootTolerance"])/2 or t <= f["rootHeight"]:
            return label+"焊钉根部与长圆孔配合不足"
        if (f["bearing"]-width)/2 <= dz or f["studLength"] < t+f["nutHeight"]:
            return label+"法兰承压面或螺纹伸出不足"
        if min(y-y0-t, y1-y, z-z0, z1-z) <= max(f["flange"], f["socket"])/2:
            return label+"法兰或套筒与立柱边缘间隙不足"
        start, end = sorted(x + (1 if left else -1)*d for d in (t, f["studLength"]+f["socketLength"]))
        for obj in (interior or {}).get("parts", []):
            a, b, c, A, B, C = obj["bounds"]
            if start < A and end > a and hypot(max(b-y, y-B, 0), max(c-z, z-C, 0)) <= f["socket"]/2:
                return label+"锁紧套筒受"+obj["name"]+"阻挡"
    return ""


def arrange(rows, spec, config, stock, wrap, blocks, interior, rule=None, holes=()):
    cfg = joint_config(options(config),rule)
    post = rule or P
    if spec["model"] == "AE-101" and (not rule or post.get("followOuter")):
        cfg["hand"] = spec["hinge"]
    shifts = {move(r)[1] for r in rows if move(r)[1]}
    if shifts and cfg["recess"] == post.get("recess", DEFAULT["recess"]):
        cfg = dict(cfg, recess=mm(cfg["recess"]+next(iter(shifts))))
    width, height, depth = (spec[k] for k in ("width", "height", "depth"))
    edge = post["edge"]
    w, h = mm(width-2*edge), mm(height-2*edge)
    front = cfg["recess"]
    seat = mm(front+post["fold"]+post["gap"])
    gauge = stock.get("door", {}).get("thickness", P["doorGauge"])
    issues = []
    if len(shifts)>1:
        issues.append("内门板和立柱的装配进深不一致，请核对同组规则")
    selected = {KINDS[r["code"]]: r for r in rows}
    complete = set(selected) == set(CODES) and len(rows) == len(CODES) and all(r["perUnit"] == 1 for r in rows)
    if not complete:
        issues.append("内门需配内门板、03 和 03.01 立柱各一件")
    if spec["model"] != "AE-101":
        issues.append("内门组件仅适用于 AE-101")
    # Window and lock patterns are opt-in. Only the returns and actual post stations constrain a blank.
    hinge_width = post.get("joint",{}).get("postWidth",post["postWidth"])
    fits = w > hinge_width+post["postWidth"] and h > 2*post["postEnd"] + 2*post.get("slot",[16,8])[1]
    if not fits:
        issues.append("内门空间不足，请核对立柱、固定点和折边")
    gear, lock_cuts = [], []
    if "leaf" in selected and spec["model"]=="AE-101" and post.get("panel") and fits:
        gear, lock_cuts = hardware.gear(cfg,spec,w,h,gauge,post["panel"],issues)
        for kit in gear:
            if kit["kind"]=="lock" and kit["code"]=="30102000002" and post.get("joint"):
                clearance = post["joint"]["tongueClearance"]
                kit.update(tongueDepth=mm(seat+post["gauge"]+clearance-front),
                           tongueClearance=clearance, latchPending=post["joint"]["latchPending"])
    cuts = openings.resolve(w, h, gauge, [*lock_cuts,*holes], issues)
    windows = [[c["u"]-c["width"]/2, c["v"]-c["height"]/2, c["width"], c["height"]]
               for c in cuts if c["type"] == "rectangle" and c not in lock_cuts]
    if not 0 < gauge < P["fold"]:
        issues.append("请核对外门板厚")
    if front < 24 or seat+post["postDepth"] > depth-27.5:
        issues.append("内门超出前框与安装板之间的可用深度")
    if rule and seat+rule["gauge"]-rule["lip"] <= front+gauge:
        issues.append("内门板厚度与立柱回边间隙不足")
    left = cfg["hand"] == "left"
    pivot = [mm(edge+cfg["axis"] if left else width-edge-cfg["axis"]), mm(front+cfg["pivot"])]
    parts = []
    for kind, row in selected.items():
        leaf = kind == "leaf"
        hand = cfg["hand"] if kind != "post0301" else ("right" if left else "left")
        span = w if leaf else hinge_width if kind == "post03" else post["postWidth"]
        x = edge if leaf else wrap if hand == "left" else width-wrap-span
        y = front if leaf else seat
        reach = post["fold"] if leaf else post["postDepth"]
        bounds = [mm(v) for v in (x,y,edge,x+span,y+reach,height-edge)]
        studs = [] if leaf else [[mm(wrap if hand == "left" else width-wrap), mm(seat+post["slotDepth"]), mm(z)]
                                 for z in (edge+post["postEnd"], height/2, height-edge-post["postEnd"])]
        # Keep the web datum unchanged. The Z return projects toward the inner leaf.
        extra = {}
        if rule and not leaf:
            t, end = rule["gauge"], rule["lipEnd"]
            u = x+span-t if hand=="left" else x
            extra = dict(section=rule["section"], supports=[
                [mm(v) for v in (u,seat+t-rule["lip"],edge+end,u+t,seat,height-edge-end)]])
        issue = ""
        if not leaf:
            for block in blocks:
                if (block["face"] == hand and block["u"]+block["a"]/2 > edge
                        and block["u"]-block["a"]/2 < height-edge
                        and block["y"]+block["b"]/2 > y and block["y"]-block["b"]/2 < y+reach):
                    issue = "立柱与"+block["title"]+"重叠"
                    if post.get("followOuter") and block["title"] == "接地螺柱":
                        target = ceil(block["y"]+block["b"]/2+AE_PROFILE["controls"]["jointFit"]["clearance"])
                        if target+post["postDepth"] <= depth-27.5:
                            issue += f"，建议立柱距外门调至 {target} mm"
                    break
        part = dict(item=row["id"], code=row["code"], kind=kind, hand=hand, bounds=bounds, studs=studs,
                    size=[span,h,reach], gauge=gauge if leaf else post.get("gauge",2), **extra)
        for other in (interior or {}).get("parts", []):
            if any(intersects(b,other["bounds"]) for b in post_sections(part)):
                issue = row.get("name", row["code"])+"与"+other["name"]+"重叠"
                break
        clamp_issue = ""
        if rule and not leaf:
            clamp_issue = clamp_check(part, rule, interior)
            if clamp_issue:
                issues.append(clamp_issue)
        if issue:
            issues.append(issue)
        part["issue"] = issue or clamp_issue
        if leaf:
            part["cuts"] = cuts
        if kind in ("post03","leaf") and gear:
            part.update(equipment=gear,axis=cfg["axis"],pivot=cfg["pivot"])
        if kind in ("post03","leaf") and post.get("joint"):
            part["joint"] = post_joint(post,cfg,wrap,gear)
        parts.append(part)
    return dict(version=2, config=cfg, width=w, height=h, gauge=gauge, wrap=wrap, pivot=pivot, windows=windows,
                complete=complete, fits=fits and 0 < gauge < P["fold"], parts=parts,
                blocks=[b for b in blocks if b["face"] in ("left", "right")],
                lockCuts=lock_cuts, kits=[*P["kits"],*gear] if "leaf" in selected else [], issues=list(dict.fromkeys(issues)),
                **({"postRule":rule} if rule else {}))


def describe(plan):
    cfg = plan["config"]
    return (f'内门 {plan["width"]:g} × {plan["height"]:g} × {plan["gauge"]:g} mm · '
            + ("左轴" if cfg["hand"] == "left" else "右轴")
            + f' · 进深 {cfg["recess"]:g} · 轴距边 {cfg["axis"]:g} · 轴深偏移 {cfg["pivot"]:g} mm · '
            + "、".join(p["code"] for p in plan["parts"]))
