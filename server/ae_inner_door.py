"""AE-101 optional inner leaf and its two handed posts. All datums are in mm.
Weld points are reference features only and never enter the cabinet hole list.
"""
from decimal import Decimal, ROUND_HALF_UP

from material_fittings import AE_PROFILE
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
    need(isinstance(raw, dict) and raw.keys() == DEFAULT.keys() and raw["hand"] in ("left", "right"),
         "请核对内门方向与轴位。")
    result = {"hand": raw["hand"]}
    for key, lo, hi in (("recess", 0, 10000), ("axis", 0, 30), ("pivot", -15, 15)):
        value = raw[key]
        need(type(value) in (int, float) and lo <= value <= hi, "请核对内门进深和轴心位置。")
        result[key] = mm(value)
    return result


def catalog_part(item):
    return (item.get("code") in KINDS and item.get("modelCode") == item["code"]
            and item.get("version") == 1 and item.get("measure") == "piece" and bool(item.get("asset")))


def intersects(a, b):
    return all(min(a[i+3], b[i+3]) > max(a[i], b[i])+.001 for i in range(3))


def arrange(rows, spec, config, stock, wrap, blocks, interior, rule=None):
    cfg = options(config)
    post = rule or P
    shifts = {move(r)[1] for r in rows if move(r)[1]}
    if shifts and cfg["recess"] == DEFAULT["recess"]:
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
    ww, wh = P["window"]
    windows = [[mm((w-ww)/2), mm(h-P["windowTop"]-wh-i*P["pitch"]), ww, wh] for i in range(4)]
    # Retain the original four windows and the centre lock opening. Never crop a cutout.
    fits = (w >= P["minLeaf"][0] and h >= P["minLeaf"][1] and
            all(x >= P["lockEdge"]+10.01 or y > h/2+10.01 or y+wh < h/2-10.01
                for x, y, _, _ in windows))
    if not fits:
        issues.append("内门空间不足，请核对四窗、锁孔和折边")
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
        x = edge if leaf else wrap if hand == "left" else width-wrap-post["postWidth"]
        y = front if leaf else seat
        span = w if leaf else post["postWidth"]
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
                    break
        for part in (interior or {}).get("parts", []):
            if any(intersects(b,part["bounds"]) for b in [bounds,*extra.get("supports",())]):
                issue = row.get("name", row["code"])+"与"+part["name"]+"重叠"
                break
        if issue:
            issues.append(issue)
        parts.append(dict(item=row["id"], code=row["code"], kind=kind, hand=hand, bounds=bounds, studs=studs,
                          size=[span,h,reach], gauge=gauge if leaf else post.get("gauge",2), issue=issue, **extra))
    return dict(version=1, config=cfg, width=w, height=h, gauge=gauge, wrap=wrap, pivot=pivot, windows=windows,
                complete=complete, fits=fits and 0 < gauge < P["fold"], parts=parts,
                blocks=[b for b in blocks if b["face"] in ("left", "right")],
                kits=P["kits"] if "leaf" in selected else [], issues=list(dict.fromkeys(issues)),
                **({"postRule":rule} if rule else {}))


def describe(plan):
    cfg = plan["config"]
    return (f'内门 {plan["width"]:g} × {plan["height"]:g} × {plan["gauge"]:g} mm · '
            + ("左轴" if cfg["hand"] == "left" else "右轴")
            + f' · 进深 {cfg["recess"]:g} · 轴距边 {cfg["axis"]:g} · 轴深偏移 {cfg["pivot"]:g} mm · '
            + "、".join(p["code"] for p in plan["parts"]))
