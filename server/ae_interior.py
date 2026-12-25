"""AE internal hardware. Face coordinates are measured from the left/bottom and from the door.
The two lamp points are layout datums only. This module never emits machining jobs or holes.
"""
from decimal import Decimal, ROUND_HALF_UP
import ae_rails

from material_fittings import AE_PROFILE
from mount_editions import move
from workspace_common import need

PROFILE = AE_PROFILE["interior"]
RAILS = PROFILE["rails"]
STRIP, LAMP = PROFILE["strip"], PROFILE["lamp"]
CODES = (STRIP, LAMP, *RAILS)
FACES = {"left": "左侧", "right": "右侧", "top": "顶部", "bottom": "底部"}
OPPOSITE = {"left": "right", "right": "left"}


def mm(n):
    return float(Decimal(str(n)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP))


def options(data):
    need(isinstance(data, dict) and data.keys() <= set(CODES), "请核对柜内安装件。")
    result = {}
    for code, entries in data.items():
        need(isinstance(entries, list) and len(entries) <= 12, "同款柜内件每台最多 12 件。")
        positions = result[code] = []
        pairs = {}
        for p in entries:
            need(isinstance(p, dict) and p.keys() == {"face", "across", "along", "pair"}
                 and isinstance(p["face"], str) and p["face"] in FACES
                 and type(p["pair"]) is int and 0 <= p["pair"] <= 12
                 and all(type(p[k]) in (int, float) and -10000 <= p[k] <= 10000 for k in ("across", "along")),
                 "请核对柜内件安装面与位置。")
            point = dict(face=p["face"], across=mm(p["across"]), along=mm(p["along"]), pair=p["pair"])
            positions.append(point)
            if point["pair"]:
                pairs.setdefault(point["pair"], []).append(point)
        for pair in pairs.values():
            need(len(pair) == 2 and pair[1] == dict(pair[0], face=OPPOSITE.get(pair[0]["face"])),
                 "对称安装需左右各一件且位置一致。")
    return result


def limits(spec, stock, wrap):
    # Ordinary interior parts retain the flat working zone. Rails bridge the
    # front return and rear wall; the plate is checked separately by profile.
    w, h, d = (spec[k] for k in ("width", "height", "depth"))
    top, bottom = (stock.get(k, {}).get("thickness", spec["thickness"]) for k in ("top", "bottom"))
    result = {}
    for face in FACES:
        side = face in OPPOSITE
        first, last = (20 + wrap, d - wrap) if side else (22.5, d - 27.5)
        clear = mm(last - first)
        gauge = wrap if side else top if face == "top" else bottom
        low, high = (bottom, h-top) if side else (wrap, w-wrap)
        result[face] = dict(first=mm(first), last=mm(last), low=mm(low), high=mm(high), gauge=mm(gauge),
                            clear=max(0, clear), recommended=ae_rails.length(d))
    return result


def default_position(code, i, clear=None):
    if code in RAILS:
        # Centred rails with less than one pitch free at the front can meet the
        # middle hinge or lock tongue. Reserve three pitches for the sweep.
        step = 2 * PROFILE["pitch"]
        tight = clear is not None and 0 <= clear - RAILS[code] < step
        across = i//2 * step
        if tight:
            across = (3 * PROFILE["pitch"] + i//4 * step) * (-1 if i % 4 >= 2 else 1)
        return dict(face="right" if i % 2 else "left", across=across, along=0, pair=0)
    return dict(face="bottom" if code == STRIP else "top", across=0, along=i*50, pair=0)


def dimensions(code):
    if code in RAILS:
        return [PROFILE["railSpan"], RAILS[code], PROFILE["railRise"]]
    return PROFILE["stripSize" if code == STRIP else "lampSize"]


def datums(code, u, y):
    if code in RAILS:
        return [[u, mm(y-RAILS[code]/2+ae_rails.RULE["clamp"])]]
    pitch = PROFILE["stripPitch" if code == STRIP else "lampPitch"]
    return [[mm(u+sign*pitch/2), mm(y+(13.75 if code == LAMP else 0))] for sign in (-1, 1)]


def envelope(spec, face, limit, size, u, y):
    w, h = spec["width"], spec["height"]
    a, b, rise = size
    g = limit["gauge"]
    normal = g + rise/2
    x = normal if face == "left" else w-normal if face == "right" else u
    z = normal if face == "bottom" else h-normal if face == "top" else u
    dx, dz = (rise, a) if face in OPPOSITE else (a, rise)
    return [mm(x-dx/2), mm(y-b/2), mm(z-dz/2), mm(x+dx/2), mm(y+b/2), mm(z+dz/2)]


def overlap(a, b):
    return all(min(a[i+3], b[i+3]) > max(a[i], b[i]) + .001 for i in range(3))


def earth_points(spec, core, rule=None):
    """Physical side, depth from the closed exterior and height from the cabinet bottom."""
    rule = rule or AE_PROFILE["structure"]["earthRule"]
    y = AE_PROFILE["sizing"]["front"] + core["earthFront"]
    sides = rule["sides"]
    if rule.get("single") == "hinge" and spec["model"] == "AE-101":
        sides = [spec.get("hinge") or "left"]
    offsets = (0,rule["pitch"]) if rule.get("pitch") else (0,)
    return [[side,round(y+offset,4),core["earthBase"]] for side in sides for offset in offsets]


def obstacles(spec, manual, wrap, stations, outside, core=None):
    result = []
    w, d = spec["width"], spec["depth"]
    reverse = spec["model"] == "AE-101" and spec["hinge"] == "right"
    if core:
        for face,y,z in earth_points(spec, core):
            result.append(dict(face=face, u=z, y=y,
                               a=10, b=10, title="接地螺柱", bore=0))
    for hole in manual:
        face = hole["face"]
        if face not in FACES:
            continue
        a = hole.get("width", hole.get("diameter", 0))
        b = hole.get("height", hole.get("diameter", 0))
        if face in OPPOSITE:
            if reverse:
                face = OPPOSITE[face]
            x, y = hole["v"], d-hole["u"]
            a, b = b, a
        else:
            x, y = wrap+hole["u"], d-wrap-.1-hole["v"]
            if reverse:
                x = w-x
        result.append(dict(face=face, u=mm(x), y=mm(y), a=a, b=b, title="已有孔 "+hole["id"],
                           bore=hole.get("diameter", 0) if hole["type"] == "circle" else 0))
    for s in stations:
        if s["kind"] == "ring":
            result.append(dict(face="top", u=s["x"], y=s["y"], a=50, b=50, title="吊环加强板", bore=0))
    for p in (outside or {}).get("parts", []):
        for q in p["points"]:
            result.append(dict(face=p["face"], u=q["x"], y=q["y"], a=16, b=16,
                               title="底座固定点" if p["face"] == "bottom" else "顶盖固定点", bore=0))
    return result


def arrange(rows, spec, settings, stock, wrap, manual, stations, outside, core=None, levels=(), *, lamp_strip=False):
    zones = limits(spec, stock, wrap)
    blocks = obstacles(spec, manual, wrap, stations, outside, core)
    controls = (core or {}).get("controls") or {}
    light_at = ae_rails.switched_light_at(spec["depth"], controls)
    mode = "strip" if lamp_strip else controls.get("light", {}).get("mount")
    support = {"strip": STRIP, "weld": LAMP}.get(mode)
    # The AE hinge mesh reaches 44.1 mm from the front. Use the same levels as the door.
    hands = ("left", "right") if spec["model"]=="AE-202" else (spec["hinge"],)
    for hand in hands:
        for z in levels:
            blocks.append(dict(face=hand,u=z,y=22.05,a=60,b=44.1,title="铰链",bore=0))
    parts, issues = [], []
    def fail(part, message):
        if not part["issue"]:
            part["issue"] = message
            issues.append(part["name"]+" · "+message)
    for row in rows:
        code, qty = row["code"], row["perUnit"]
        if not 1 <= qty <= 12 or qty != int(qty):
            issues.append(row["name"]+" 每台限 1–12 件")
            continue
        linked = row.get("railLinked", [])
        manual_count = int(qty)-len(linked)
        saved = settings.get(code, [])[:manual_count]
        for i in range(int(qty)):
            pos = (linked[i-manual_count] if i>=manual_count else saved[i] if i < len(saved)
                   else default_position(code, i, zones["left"]["clear"])).copy()
            dx, dy, dz, rx, _, rz = move(row, i)
            if i >= len(saved) and i < manual_count:
                pos["across"] += dz if pos["face"] in OPPOSITE else dx
                pos["along"] += dy
            rail = code in RAILS
            if rail:
                pos["along"] = 0
            if pos["pair"] and sum(q["pair"] == pos["pair"] for q in saved) < 2:
                pos["pair"] = 0
            face = pos["face"]
            z = zones[face]
            size = dimensions(code)
            if rail and row.get("modelVersion") == 1:
                size[2] = 24.62
            a, b, _ = size
            u = mm((z["high"]+z["low"])/2+pos["across"])
            # Only the first top holder is reused by the light. Leave the
            # saved position untouched so removing the switch restores it.
            if light_at is not None and code == support and face == "top":
                pos["along"] = mm(spec["depth"]*light_at/100 - (z["first"]+z["last"])/2)
                support = None
            y = mm(ae_rails.RULE["front"]+b/2 if rail else (z["first"]+z["last"])/2+pos["along"])
            bounds = envelope(spec, face, z, size, u, y)
            points = datums(code, u, y)
            if not rail and (rx == 2 or rz == 2):
                points = [[mm(2*u-px), mm(2*y-py)] for px, py in points]
            part = dict(item=row["id"], code=code, index=i, name=row["name"], position=pos, u=u, y=y,
                        size=size, bounds=bounds, points=points, gauge=z["gauge"], issue="")
            if rail:
                part["railVersion"] = row.get("modelVersion", ae_rails.RULE["modelVersion"])
                part["linked"] = i >= manual_count
                part["pending"] = ae_rails.RULE["pending"]
                if b != z["recommended"]:
                    fail(part, f'柜深 {spec["depth"]:g} mm 需 L{z["recommended"]:g} 扩展轨' if z["recommended"]
                         else f'柜深 {spec["depth"]:g} mm 无 D−23 标准扩展轨')
                elif abs(wrap-ae_rails.RULE["rear"])>.005:
                    fail(part, "非标准围板厚度，请核对前后夹紧位置")
                elif rx or rz:
                    fail(part, "扩展轨夹紧端须朝柜前，请恢复安装方向")
            elif b > z["clear"]:
                fail(part, f'净深 {z["clear"]:g} mm，放不下 {b:g} mm')
            if u-a/2 < z["low"]-.005 or u+a/2 > z["high"]+.005:
                fail(part, "超出安装面")
            elif not rail and (y-b/2 < z["first"]-.005 or y+b/2 > z["last"]+.005):
                fail(part, "前后位置超界")
            if not rail and face in OPPOSITE and z["gauge"]+size[2] > 27.5 and y+b/2 > spec["depth"]-27.5:
                fail(part, "与安装板重叠")
            for block in blocks:
                if block["face"] != face or abs(u-block["u"]) >= (a+block["a"])/2 or abs(y-block["y"]) >= (b+block["b"])/2:
                    continue
                if code == STRIP and 0 < block["bore"] <= 6.8 and any(
                        abs(x-block["u"]) < .01 and abs(v-block["y"]) < .01 for x,v in points):
                    continue
                fail(part, "与"+block["title"]+"重叠")
            for other in parts:
                if overlap(bounds, other["bounds"]):
                    fail(other, "与"+row["name"]+"重叠")
                    fail(part, "与"+other["name"]+"重叠")
            parts.append(part)
    return dict(zones=zones, blocks=blocks, parts=parts), issues


def describe(plan):
    return "，".join(f'{p["name"]} {FACES[p["position"]["face"]]} {p["u"]:g} × {p["y"]:g} mm'
                    + (" 对称" if p["position"]["pair"] else "") for p in plan["parts"])
