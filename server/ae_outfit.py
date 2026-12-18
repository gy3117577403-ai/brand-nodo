"""AE-101 optional plinth and rain canopies. Keep the pilot pattern separate from approved cuts."""
import hashlib
import mount_editions
import json
from decimal import Decimal, ROUND_HALF_UP
from math import hypot

from material_fittings import AE_PROFILE
import engineering_hole_checks as hole_checks
from workspace_common import need

DEFAULT = AE_PROFILE["outfit"]
CODES = AE_PROFILE["outfitCodes"]
KINDS = {code: key for key, code in CODES.items()}
LABEL = dict(base="底座", cover="底座盖板", weld="焊接防雨顶", slope="FJD1 防雨顶")
SIDE = dict(front="前", back="后", left="左", right="右")
FOLD_CLEARANCE = 3


def mm(value):
    return float(Decimal(str(value)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP))


def options(raw):
    need(isinstance(raw, dict) and raw.keys()-{"approved"} == DEFAULT.keys(), "请核对底座与防雨顶设置。")
    def dim(v, lo, hi):
        need(type(v) in (float, int) and lo <= v <= hi, "底座或防雨顶尺寸超出范围。")
        return mm(v)
    sides = raw["sides"]
    need(isinstance(sides, list) and len(sides) == 4 and all(k in sides for k in SIDE), "请核对盖板安装面。")
    result = dict(sides=sides[:], height=dim(raw["height"], 85, 2000))
    result["weldRear"] = dim(raw["weldRear"], 0, 20)
    result["slopeRear"] = dim(raw["slopeRear"], 0, 30.1)
    for key in ("base", "weld", "slope"):
        z = raw[key]
        need(isinstance(z, dict) and z.keys() == DEFAULT[key].keys() and type(z["drill"]) is bool, "请核对安装孔。")
        result[key] = dict(across=dim(z["across"], -5000, 5000), along=dim(z["along"], -5000, 5000),
                           drill=z["drill"], diameter=dim(z["diameter"], *((8, 12) if key == "base" else (6, 9))))
    if "approved" in raw:
        tag = raw["approved"]
        need(isinstance(tag, str) and len(tag) <= 64, "请重新核对孔位。")
        result["approved"] = tag
    return result


def shape(key, w, d, height):
    # Width, depth, height and centre-to-centre pitches. Keep the folds and overhangs constant.
    if key == "base":
        return w-1, d-20, height, w-122, d-93.4, 0
    if key == "weld":
        return w+10, d+20, 25+(d+20)*25/270, w-41, d-130, 0
    return w+60, d+30.1, 60, w-30, d-90, 20.05


def footprint(hole, u, v):
    if hole["type"] == "circle":
        return hypot(u-hole["u"], v-hole["v"]) - hole["diameter"]/2
    return hypot(max(0, abs(u-hole["u"])-hole["width"]/2), max(0, abs(v-hole["v"])-hole["height"]/2))


def near_fold(w, d, wrap, u, v, diameter):
    return min(u, w-2*wrap-u, v, d-22.6-wrap-v) < diameter/2+FOLD_CLEARANCE


def arrange(groups, spec, config, stock, wrap, manual, stations, available, *, wall_offset):
    w, h, d = (spec[k] for k in ("width", "height", "depth"))
    mirrored = spec["hinge"] == "right"
    setup = config.setdefault("outfit", options(DEFAULT))
    base = bool(groups["base"])
    specified = spec.get("baseHeight", 0) if base else 0
    if 85 <= specified <= 2000:
        setup["height"] = mm(specified)
    count = sum(r["perUnit"] for r in groups["cover"])
    parts, pending, issues, notes, kits = [], [], [], [], []
    if spec["model"] != "AE-101":
        issues.append("底座与防雨顶仅用于 AE-101")
    if specified and not 85 <= specified <= 2000:
        issues.append("请核对清单底座高度，试装支持 85–2000 mm")
    if groups["weld"] and groups["slope"]:
        issues.append("两款防雨顶只能选一种")
    if count and not base:
        issues.append("盖板需要底座")
    if count > 4 or count != int(count) or len(groups["cover"]) > 1:
        issues.append("每面一块盖板，最多四块")
    frame_height = setup["height"] if base else 0
    roof_height = 0
    for key in ("base", "weld", "slope"):
        if not groups[key]:
            continue
        row = groups[key][0]
        floor = key == "base"
        face = "bottom" if floor else "top"
        name = LABEL[key]
        settings = setup[key]
        dia = settings["diameter"]
        bw, bd, bh, px, py, offset = shape(key, w, d, frame_height)
        px, py = mm(px+settings["across"]), mm(py+settings["along"])
        rear = 0 if floor else setup[key+"Rear"]
        front = mm(d+rear-bd)
        cx, cy = w/2, front+bd/2+offset
        if not floor:
            roof_height = max(roof_height, bh)
        gauge = stock.get(face, {}).get("thickness", spec["thickness"])
        p = dict(kind=key, item=row["id"], index=0, width=mm(bw), depth=mm(bd), height=mm(bh),
                 pitchX=px, pitchY=py, front=front, face=face, gauge=mm(gauge), points=[], issue="", warning="")
        parts.append(p)
        def fail(text):
            p["issue"] = p["issue"] or text
            if text not in issues:
                issues.append(text)
        if len(groups[key]) != 1 or row["perUnit"] != 1:
            fail(name+"每台只能安装一件")
        minimum = {"base": (431, 225), "weld": (330, 238), "slope": (350, 220)}[key]
        if w < minimum[0] or d < minimum[1]:
            fail(f"{name}试装需要柜宽 ≥ {minimum[0]}、深 ≥ {minimum[1]} mm")
            p["invalid"] = True
            continue
        if floor:
            # The M8 cage nuts sit in 14 mm square openings on the 50 mm return.
            if not (100 <= px <= bw-100 and 20 <= bd-py <= 80):
                fail("底座方孔超出翻边")
            if any(s["kind"] == "wall" for s in stations):
                p["warning"] = "底座与壁挂组合，核对离墙和落地空间"
        else:
            if key == "weld" and not (50 <= px <= bw-34 and 30 <= py <= bd-75):
                fail("孔距超出顶盖固定板")
            if key == "slope" and not (15 <= bw-px <= 92 and 30 <= py <= bd-60):
                fail("孔距超出 FJD1 翻边")
            for anchor in stations:
                if anchor["kind"] == "ring":
                    fail("防雨顶遮挡吊环，请移除吊环或防雨顶")
                    anchor["issue"] = anchor["issue"] or "吊环与防雨顶重叠"
                elif rear > wall_offset:
                    p["warning"] = f"后檐超出挂耳贴墙面 {mm(rear-wall_offset):g} mm，请缩小后伸量"
                elif rear > 0 and anchor["z"]+47 > h and not p["warning"]:
                    p["warning"] = "上方挂耳靠近后檐，核对离墙空间"
        if p["warning"]:
            notes.append(p["warning"])
        kits.append(dict(name="M8 紧固件及卡扣螺母" if floor else "M6 不锈钢螺栓及防水垫圈", perUnit=4))
        dx, dy, _, _, _, turn = mount_editions.move(row)
        for vy in (cy-py/2, cy+py/2):
            for vx in (cx-px/2, cx+px/2):
                x, y = vx, vy
                if dx or dy or turn:
                    rx, ry = mount_editions.rotate(vx-w/2, vy-front-bd/2, turn)
                    x, y = w/2+rx+dx, front+bd/2+ry+dy
                u, v = mm((w-x if mirrored else x)-wrap), mm(d-wrap-.1-y)
                a = dict(x=mm(x), y=mm(y), u=u, v=v, diameter=dia, source="preview" if settings["drill"] else "off")
                p["points"].append(a)
                if near_fold(w, d, wrap, u, v, dia):
                    fail(name+"孔过于靠近折边")
                for hole in manual:
                    if hole["face"] != face:
                        continue
                    gap = footprint(hole, u, v)
                    if (hole["type"] == "circle" and abs(hole["diameter"]-dia) < .001 and
                            hypot(u-hole["u"], v-hole["v"]) < .001 and a["source"] != "manual"):
                        a.update(source="manual", holeId=hole["id"])
                    elif gap <= dia/2+1 and not hole_checks.allow(
                            hole,"outfit","靠近"+name+"安装孔",[dia,settings["drill"]],at=(u,v),gap=gap-dia/2,limit=1,target="assembly"):
                        fail(name+"与孔位 "+hole["id"]+" 冲突")
                if a["source"] == "preview":
                    pending.append((face, a))
        if floor:
            # Preserve the clear central cable entry. Check manual and imported profile envelopes too.
            for hole in manual:
                if hole["face"] != "bottom" or any(a.get("holeId") == hole["id"] for a in p["points"]):
                    continue
                x, y = hole["u"]+wrap, d-wrap-.1-hole["v"]
                if (abs(x-w/2)+hole.get("width", hole.get("diameter", 0))/2 > bw/2-50 or
                        abs(y-(d+20)/2)+hole.get("height", hole.get("diameter", 0))/2 > bd/2-50):
                    if hole_checks.allow(hole,"base","底座翻边遮挡开口",[bw,bd,wrap],target="assembly"):
                        continue
                    p.setdefault("blocked", []).append(hole["id"])
                    fail("底座翻边遮挡底部开口 "+hole["id"])
    if base and groups["cover"] and not any(p.get("invalid") for p in parts if p["kind"]=="base"):
        for i, side in enumerate(setup["sides"][:int(count)]):
            parts.append(dict(kind="cover", item=groups["cover"][0]["id"], index=i, side=side, width=180,
                              height=80, depth=1.5, face="bottom", points=[], issue="", warning=""))
    # Approval belongs to the engineering draft. It cannot be inherited from a default or a sales edit.
    inputs = [mm(w), mm(h), mm(d), spec["hinge"], mm(wrap), parts,
              [a for a in manual if a["face"] in ("top", "bottom")]]
    token = hashlib.sha256(json.dumps(inputs, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    approved = bool(pending) and not issues and setup.get("approved") == token
    cuts = []
    if approved:
        for face, a in pending:
            a.update(source="new", holeId=next(available))
            cuts.append(dict(id=a["holeId"], type="circle", face=face, u=a["u"], v=a["v"], diameter=a["diameter"]))
    return dict(parts=parts, kits=kits, notes=notes, token=token, approved=approved, pending=bool(pending) and not approved,
                totalHeight=mm(h+frame_height+roof_height), fixedHeight=bool(specified)), cuts, issues


def describe(outfit):
    labels = []
    for p in outfit["parts"]:
        if p["kind"] == "cover":
            labels.append(SIDE[p["side"]]+"盖板")
        else:
            state = "不开孔" if all(pt["source"]=="off" for pt in p["points"]) else "待核孔" if outfit["pending"] else "已核孔"
            start = f' · 前缘 {p["front"]:g} mm' if p["face"] == "top" else ""
            labels.append(f'{LABEL[p["kind"]]} {p["width"]:g}×{p["height"]:g}×{p["depth"]:g} mm{start} · '
                          f'孔距 {p["pitchX"]:g}×{p["pitchY"]:g} · {state}')
    return "，".join(labels)
