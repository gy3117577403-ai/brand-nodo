"""AE 1U panel and offset bracket. Dimensions and slot centres are in mm."""
from material_fittings import AE_PROFILE
from ae_interior import mm, overlap
from ae_inner_door import post_sections
from mount_editions import move
from workspace_common import need

P = AE_PROFILE["crossbars"]
PANEL, BRACKET = P["panel"], P["bracket"]
CODES = (PANEL, BRACKET)
PANEL_LAYOUT = P["panelLayout"]
BRACKET_LAYOUT = P["bracketLayout"]
PANEL_COUNTS = {int(height): qty for height, qty in PANEL_LAYOUT["counts"].items()}


def panel_edition(code, version):
    return code == PANEL and version == PANEL_LAYOUT["version"]


def bracket_edition(code, version):
    return code == BRACKET and version == BRACKET_LAYOUT["version"]


def panel_count(item, spec):
    """Only the drawing-matched 11-hole panel uses the height schedule."""
    if (spec["model"] in ("AE-101", "AE-202") and item.get("modelCode") == PANEL
            and panel_edition(item.get("code"), item.get("version"))):
        return PANEL_COUNTS.get(spec["height"])


def scheduled_layout(row, height):
    code, version = row["code"], row.get("modelVersion")
    if panel_edition(code, version):
        return PANEL_LAYOUT
    if bracket_edition(code, version) and height in BRACKET_LAYOUT["heights"]:
        return BRACKET_LAYOUT


def shape(code, version=1):
    if bracket_edition(code, version):
        return BRACKET_LAYOUT["shape"]
    return P["panelShape"] if code == PANEL else P["bracketShape"]


def points(x, y, z):
    return [[mm(x+a*P["pitchX"]/2), mm(y), mm(z+b*P["pitchZ"]/2)]
            for a in (-1, 1) for b in (-1, 1)]


def options(raw):
    need(isinstance(raw, dict) and raw.keys() <= set(CODES), "请核对横装物料。")
    result = {}
    for code, positions in raw.items():
        need(isinstance(positions, list) and len(positions) <= P["limit"], "同款每台最多 12 件。")
        result[code] = []
        for pos in positions:
            need(isinstance(pos, dict) and pos.keys()-{"support"} == {"lift", "offset"}
                 and (not pos.get("support", 0) or type(pos["support"]) in (float,int) and 16 <= pos["support"] <= 120)
                 and all(type(n) in (float, int) and -10000 <= n <= 10000 for n in pos.values()),
                 "请核对面板与支架的排高和进深。")
            result[code].append({k:mm(v) for k,v in pos.items()})
    return result


def bounds(x, y, z, profile):
    a, b = P["width"]/2, P["height"]/2
    return [mm(n) for n in (x-a, y+profile["min"]-profile["ear"], z-b,
                            x+a, y+profile["max"]-profile["ear"], z+b)]


def conflict(box, env, extra):
    x, y, z, right, back, top = box
    if x < env["left"] or right > env["right"]:
        return "柜内净宽不足 498 mm"
    if z < env["bottom"] or top > env["top"]:
        return "排高超出柜内空间"
    if y < env["front"] or back > env["rear"]:
        return "进深超出前框与安装板之间的空间"
    for p in extra.get("interior", {}).get("parts", []):
        if overlap(box, p["bounds"]):
            return "与"+p["name"]+"重叠"
    for p in extra.get("innerDoor", {}).get("parts", []):
        door = p["bounds"]
        if any(overlap(box, section) for section in post_sections(p)):
            return "与内门板重叠" if p["kind"] == "leaf" else "与内门立柱重叠"
        if p["kind"] == "leaf" and back <= door[1] and top > door[2] and z < door[5]:
            return "挡住内门开合，请向柜内移动"
    return ""


def free_lift(used, height):
    # A new, unpositioned item may use another free row. Explicit positions never move.
    for step in (P["spacing"], P["height"]):
        for n in range(2*P["limit"]+1):
            for v in (n*step, -n*step):
                if abs(v)+P["height"]/2 <= height/2 and all(abs(v-p) >= P["height"] for p in used):
                    return v
    return 0


def arrange(rows, spec, settings, stock, wrap, extra, manual=()):
    w, h, d = (spec[k] for k in ("width", "height", "depth"))
    env = dict(left=wrap, right=mm(w-wrap), front=P["front"], rear=mm(d-P["rear"]),
               bottom=stock.get("bottom", {}).get("thickness", spec["thickness"]),
               top=mm(h-stock.get("top", {}).get("thickness", spec["thickness"])))
    parts, issues, instances, used = [], [], [], []
    mid = (env["front"]+env["rear"])/2
    for row in rows:
        code, qty = row["code"], row["perUnit"]
        name = row.get("name") or ("1U 面板" if code == PANEL else "凹凸支架 1")
        if not 1 <= qty <= P["limit"] or qty != int(qty):
            issues.append(name+" 每台限 1–12 件")
            continue
        saved = settings.get(code, [])
        layout = scheduled_layout(row, h)
        for index in range(int(qty)):
            pos = saved[index] if index < len(saved) else None
            dx, dy, dz = move(row, index)[:3]
            # Reserve both datums before looking for free rows, in either BOM order.
            # The ear's rear face is the common seat, independent of the folded depth.
            if not pos and layout:
                dy = mm(d-layout["rear"]-mid+dy)
                if code == PANEL:
                    pos = dict(lift=mm(h/2-layout["top"]-index*layout["pitch"]+dz), offset=dy)
                elif index == 0:
                    pos = dict(lift=mm(layout["bottom"]-h/2+dz), offset=dy)
            if pos:
                used.append(pos["lift"])
            instances.append((row, name, index, pos, dx, dy, dz))
    for row, name, index, pos, dx, dy, dz in instances:
        code, version = row["code"], row.get("modelVersion")
        profile = shape(code, version)
        if not pos:
            lift = free_lift(used, min(h-2*env["bottom"], 2*env["top"]-h))
            pos = dict(lift=lift+dz, offset=dy)
            used.append(lift+dz)
        x, y, z = mm(w/2+dx), mm(mid+pos["offset"]), mm(h/2+pos["lift"])
        box = bounds(x, y, z, profile)
        issue = conflict(box, env, extra)
        part = dict(item=row["id"], code=code, name=name, index=index, position=pos, centre=[x, y, z],
                    bounds=box, points=points(x, y, z), gauge=profile["gauge"], issue=issue,
                    size=[P["width"], P["height"], mm(profile["max"]-profile["min"])])
        if bracket_edition(code, version):
            part["modelVersion"] = version
        depth = pos.get("support",0)
        if depth:
            # The drawn ear sits on the front flange, return terminates on the wrap.
            part["supports"] = []
            for a,b in ((wrap,x-P["pitchX"]/2+8),(x+P["pitchX"]/2-8,w-wrap)):
                seat = [mm(n) for n in (a,y,z-24,b,y+depth,z+24)]
                part["supports"].append(seat)
                part["issue"] = part["issue"] or conflict(seat,env,extra)
                for hole in manual:
                    if hole["face"] not in ("left","right"):
                        continue
                    rx=hole.get("width",hole.get("diameter",0))/2
                    rz=hole.get("height",hole.get("diameter",0))/2
                    if y-rx<d-hole["u"]<y+depth+rx and abs(hole["v"]-z)<24+rz:
                        part["issue"] = part["issue"] or "横装侧支承与孔 "+hole["id"]+" 重叠"
            if x-P["width"]/2-wrap < 4:
                part["issue"] = part["issue"] or "侧支承折边空间不足"
        for other in parts:
            if abs(other["centre"][2]-z) < P["height"]-.001:
                msg = "同排只能安装一件，请拉开排距"
                part["issue"] = part["issue"] or msg
                other["issue"] = other["issue"] or msg
        parts.append(part)
    issues.extend(p["name"]+" · "+p["issue"] for p in parts if p["issue"])
    result = dict(version=1, limits=env, parts=parts, issues=list(dict.fromkeys(issues)))
    counts = {}
    for part in parts:
        if part.get("supports"):
            key = part["position"]["support"]
            counts[key] = counts.get(key,0)+2
    if counts:
        result["kits"] = [dict(name=f"横装侧支承 · 回边 {n:g} mm（试装）",perUnit=m,unit="件")
                          for n,m in counts.items()]
    return result


def describe(layout):
    return "，".join(f'{p["name"]} · 中心高 {p["centre"][2]:g} mm · 安装面距柜前 {p["centre"][1]:g} mm'
                     + (f' · 双侧支承回边 {p["position"]["support"]:g} mm' if p["position"].get("support") else "")
                     for p in layout["parts"])
