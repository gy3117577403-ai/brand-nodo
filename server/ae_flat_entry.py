"""FJ.AE.DDGB flat cable-entry plates. Physical X from left, Y from front, Z up."""
from material_fittings import AE_PROFILE
from mount_base_rule import member_on
from mount_editions import move, rotate
from workspace_common import need

STANDARD = AE_PROFILE["flatEntryRule"]


def selection(config):
    need(config.keys() == {"standard", "revision", "plates", "sync", "cut"} and
         type(config["revision"]) is int and config["revision"] == STANDARD["revision"] and
         config["standard"] == STANDARD["code"] and config["plates"] == [] and
         config["sync"] is True and config["cut"] is False, "请从手动选配重新选择普通底盖板。")
    return dict(config)


def frame_window(sheet, base):
    """Transform the actual inside edges, including asymmetric returns, with the base."""
    bw, bd = base["width"], base["depth"]
    row = next((r for r in sheet.get("rows", ()) if r["id"] == base.get("item")), {})
    dx, dy, dz, rx, ry, turn = move(row)
    cx = base.get("left", (sheet["spec"]["width"]-bw)/2) + bw/2 + dx
    cy = base["front"] + bd/2 + dy
    pair = base.get("members")
    left, right, front, back = [member_on(pair, side)["flange"] if pair else AE_PROFILE["entry"]["frame"]
                                for side in ("left", "right", "front", "back")]
    xs, ys = zip(*(rotate(x, y, turn) for x in (left-bw/2, bw/2-right)
                   for y in (front-bd/2, bd/2-back)))
    return dict(left=round(cx+min(xs), 4), right=round(cx+max(xs), 4),
                front=round(cy+min(ys), 4), rear=round(cy+max(ys), 4),
                unsupported=bool(rx or ry or dz or base.get("invalid") or row.get("mountEdition", {}).get("sites")))


def layout(sheet, core, cfg, uv, obstacles, base):
    rule = sheet.get("flatEntryRule")
    need(rule and rule == STANDARD and cfg["revision"] == rule["revision"],
         "普通底盖板规则未登记或版本不一致，请核对装配规则库。", 409)
    spec = sheet["spec"]
    dual = spec["model"] == "AE-202"
    scope = spec["model"] + (":" + spec["hinge"] if spec["model"] == "AE-101" else "")
    need(scope in rule["scopes"], "当前柜型不支持普通底盖板。")
    w, d, wrap = spec["width"], spec["depth"], core["wrap"]
    n = 2 if dual and w >= rule["pairAt"] else 1
    t, profile = rule["templates"][0], AE_PROFILE["entry"]
    a, b, (cw, cd, _) = t["width"], t["depth"], t["opening"]
    back = round(d-wrap-.1, 4)
    frame = frame_window(sheet, base) if base else None
    rear = round(frame["rear"]-rule["frameGap"] if frame else back-rule["rear"], 4)
    front, y = round(rear-b, 4), round(rear-b/2, 4)
    # The opening is offset towards the cabinet back. The fifth hole is at the front.
    cut_y = round(y+rule["openingShift"], 4)
    panels, inputs, issues = [], [], []
    if frame:
        if dual:
            issues.append("双开门带底座仅校核空间，暂不装配。")
        if frame["unsupported"]:
            issues.append("请先核对底座安装面及姿态。")
        if base["height"] <= rule["studLength"]:
            issues.append("底座高度不足，螺柱伸出底座。")
    if n == 2 and w/2-a < profile["minGap"]:
        issues.append("两块普通底盖板中缝不足。")
    for i in range(n):
        x = round(w*(2*i+1)/(2*n), 4)
        left, right = x-a/2, x+a/2
        label = ("左板" if not i else "右板") if n == 2 else "普通底盖板"
        faults = []
        # The drawing deliberately leaves 2 mm at the rear, not the generic 10 mm.
        if min(left-wrap, w-wrap-right, front-22.5) < profile["bend"] or rear > back-rule["rear"]+.0001:
            faults.append(label+"过近底板折边，请核对柜深及底座位置。")
        if frame and min(left-frame["left"], frame["right"]-right, front-frame["front"]) < 0:
            faults.append(label+"与底座翻边重叠，无法安装。")
        for x0, y0, x1, y1, name in obstacles:
            if left < x1+5 and right > x0-5 and front < y1+5 and rear > y0-5:
                # The standard mounting board starts 17.5 mm above the seating face.
                if name == "安装板下沿" and core.get("origin", [27.5, 17.5])[1] > core["panel"]["bottom"]:
                    continue
                faults.append(label+"与"+name+"安装区域重叠")
        points = []
        for dx, dy in t["offsets"]:
            px, py = round(x+dx, 4), round(y-dy, 4)
            points.append(dict(x=px, y=py, **uv(px, py)))
        panels.append(dict(x=x, y=y, **uv(x, y), width=a, depth=b, clearWidth=cw, clearDepth=cd,
                           openingY=cut_y, points=points, issue=faults[0] if faults else ""))
        inputs.append(dict(profile["plate"], side=min(left, w-right), inner=w/(2*n)-a/2,
                           front=front, rear=round(d-rear, 4), lap=(a-cw)/2, boss=0, seal=0,
                           gauge=rule["gauge"], bore=rule["bore"], stud=True))
        issues.extend(faults)
    kits = [dict(code=t["code"], name=f'普通底盖板 {t["code"]} · {a} × {b} × {rule["gauge"]} mm',
                 perUnit=n, unit="块"),
            dict(name=f'普通底盖板种焊螺柱 · {rule["thread"]}（向柜外试装）', perUnit=n*len(t["offsets"]), unit="根")]
    return dict(config=dict(cfg, plates=inputs), plates=panels, issues=list(dict.fromkeys(issues)),
                holes=[], marks=[], check="", pending=False, kits=kits, standard=t, rule=rule,
                frameWindow=frame, hold=rule["hold"])


def apply(payload, sheet, data):
    """Only a trial opening. Neither the five weld marks nor cover bores pierce the floor."""
    p = payload["parameters"]
    flip = sheet["spec"]["model"] == "AE-101" and sheet["spec"]["hinge"] == "right"
    p["structureMachining"]["flatEntry"] = dict(
        revision=data["rule"]["revision"], opening=data["standard"]["opening"][:2],
        steel=payload["structurePlan"]["panel"]["bottom"],
        centers=[[round(p["width"]-a["x"], 4) if flip else a["x"], a["openingY"]] for a in data["plates"]])
    sheet["structurePlan"]["entry"] = data


def verify_floor(part, settings):
    raw = part["vertices"]
    verts = raw if isinstance(raw[0], list) else list(zip(*[iter(raw)]*3))
    w, d = settings["opening"]
    for z in (0, settings["steel"]):
        layer = {(round(x, 2), round(y, 2)) for x, y, h in verts if abs(h-z) < .01}
        for x, y in settings["centers"]:
            if not all((round(x+i*w/2, 2), round(y+j*d/2, 2)) in layer
                       for i in (-1, 1) for j in (-1, 1)):
                raise ValueError("普通底盖板的底板开口位置或尺寸与图纸不符。")
