"""AE assembly specifications. Lengths describe a trial fit and never select a rate or change a quantity."""
from decimal import Decimal, ROUND_HALF_UP
import math

import material_fittings as fitting
import ae_fixings
import ae_panels
import mount_followers
from workspace_common import encoded, need

PROFILE = fitting.AE_PROFILE
VERSION = PROFILE["version"]
DEFAULTS = PROFILE["defaults"]
SEAL = "30215000004"


def mm(value):
    return float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def settings(raw):
    # Only a registered, frozen structure rule may change the sweep, never a setting from the client.
    if isinstance(raw, dict) and "foamRule" in raw:
        from mount_stud_rule import fingerprint, FOAM_SEAM_V1, FOAM_SEAM_V2
        rule = raw["foamRule"]
        meeting = rule.get("meeting") if isinstance(rule, dict) else None
        legacy = (isinstance(meeting, dict)
                  and (meeting.get("revision"), fingerprint(meeting)) in (FOAM_SEAM_V1, FOAM_SEAM_V2)
                  and rule == dict(PROFILE["foamRule"], meeting=meeting))
        need(legacy or rule in (PROFILE["foamRule"], dict(PROFILE["foamRule"], meeting=PROFILE["foamSeamRule"])),
             "发泡规则已变更，请重新读取。", 409)
        raw = {k:v for k,v in raw.items() if k != "foamRule"}
    need(isinstance(raw, dict) and set(raw)-{"fixing"}-mount_followers.MODES <= DEFAULTS.keys(), "请核对联动参数。")
    result = dict(DEFAULTS)
    for name, value in raw.items():
        if name == "fixing":
            need(value is not None, "请检查安装点。")
            result[name] = ae_fixings.options(value)
            # Only a technical draft may carry a drilling approval.
            result[name].get("outfit", {}).pop("approved", None)
            for section in ("panels","controls","entry","fastening"):
                result[name].get("structure",{}).get(section,{}).pop("approved",None)
        elif name in mount_followers.MODES or type(DEFAULTS[name]) is bool:
            need(type(value) is bool, "请核对联动方式。")
            result[name] = value
        else:
            low, high = PROFILE["ranges"][name]
            need(type(value) in (int, float) and low <= value <= high, "安装尺寸超出范围。")
            result[name] = mm(value)
    need(result["corner"] > result["radius"] and result["inset"] >= result["radius"],
         "转角半径应大于胶条半径，边距不能小于胶条半径。")
    return result


def slot(model):
    # Cabinet-level fitting versions have a separate namespace from catalog material IDs.
    need(isinstance(model, str) and model in fitting.MODELS, "仅支持 AE-101、AE-202。")
    return "cabinet-linkage:" + model


def defaults(saved, model):
    item = saved.get((slot(model), VERSION), dict(revision=0, settings=DEFAULTS))
    return dict(item, settings=settings(item["settings"]))


def save(db, company, data, actor, now):
    model = data.get("model")
    key = slot(model)
    need(db.in_transaction and data.get("action") == "linkage", "请核对联动设置。")
    revision = defaults(fitting.latest(db, company), model)["revision"]
    need(type(data.get("revision")) is int and data["revision"] == revision, "联动规则已更新，请重新打开。", 409)
    result = dict(revision=revision+1, settings=settings(data.get("settings")))
    # Per-order overrides travel with the project. They cannot become cabinet defaults.
    core = result["settings"].get("fixing", {}).get("structure")
    if core:
        from mount_stud_rule import earth_registered
        earth = earth_registered(db, company)
        if earth:
            need((core["earthFront"],core["earthBase"]) == (earth["front"],earth["bottom"]),
                 "特殊订单的接地位置只能在当前工程中保存。")
    db.execute("INSERT INTO material_fitting_rules VALUES(?,?,?,?,?,?,?)",
               (company, key, VERSION, revision+1, actor, now, encoded(result)))
    return result


def perimeter(width, height, count, units, config):
    w, h = width - 2*config["inset"], height - 2*config["inset"]
    r = config["corner"]
    if not config["foam"]:
        return None
    trial = config.get("foamRule")
    if trial:
        # Local tangent-to-tangent transition z(t) = edge + delta * (3t² - 2t³).
        outer, span = trial["outer"], trial["blend"]
        delta = trial["inset"] - trial["edge"]
        ends = 4 if count == 1 else 2
        if w < (outer+span)*(ends//2) + (r if count == 2 else 0) or h < 2*max(outer-delta, r if count == 2 else 0):
            return dict(issue="门板不足以容纳发泡过渡")
        def speed(t):
            return math.hypot(span, 6*delta*t*(1-t))
        curve = sum((1 if i in (0,64) else 4 if i%2 else 2)*speed(i/64) for i in range(65))/192
        loop = 2*(w+h) + (math.pi/2-2)*(ends*outer+(4-ends)*r) + ends*(delta+curve-span)
    else:
        if min(w, h) < 2*r:
            return dict(issue="门板不足以容纳发泡路径")
        loop = 2*(w+h-4*r) + 2*math.pi*r
    meeting = trial.get("meeting") if trial and count == 2 else None
    if meeting:
        opened = meeting.get("rightOpen", False)
        if opened:
            # Two straight lock-side terminals, two outer blends and the hinge-side run.
            straight = width - trial["inset"] - outer - span - meeting["rightInset"]
            right = 2*(straight + curve) + math.pi*outer + height - 2*(trial["edge"] + outer)
        else:
            right = loop + 2*(trial["inset"]-meeting["rightInset"])
        length = height - 2*(meeting["end"]-meeting["doorEnd"])
        if length <= 0:
            return dict(issue="左门搭边长度不足")
        # V3 mirrors the active leaf. The lap strip remains a separate run.
        left = right if meeting.get("leftOpen") else loop
        runs = int(opened) + int(meeting.get("leftOpen", False))
        total = left + right + length
        return dict(loops=2-runs, **({"openRuns": runs} if runs else {}),
                    left=mm(left), right=mm(right), strip=mm(length),
                    perUnit=mm(total), totalLength=mm(total*units))
    return dict(loops=count, perDoor=mm(loop), perUnit=mm(loop*count), totalLength=mm(loop*count*units))


def drive(rows, spec, config, width, height, parts, options=None, panel=None, lock_brace=None):
    locks = [r for r in rows if r.get("modelCode") in ("JN-MS821-PLASTIC", "JN-MS821-STAINLESS")
             and r.get("code") == "30104000002"]
    if len(locks) != 1 or locks[0]["perUnit"] != 1:
        return None
    row = locks[0]
    definition = row.get("fitting") or {}
    if definition.get("template") != "lock" or not definition.get("size"):
        return None
    model, hinge = spec["model"], spec["hinge"]
    rules = definition["rules"]
    base = rules.get(fitting.rule_key(model, hinge, rules))
    if not fitting.applicable(base, spec):
        return None
    overrides = next((p.get("fitOverrides") or {} for p in parts if p["id"] == row["id"]
                      and p.get("version") == row.get("modelVersion")), {})
    positions = overrides.get(fitting.rule_key(model, hinge, overrides))
    pos = ae_panels.lock_positions(lock_brace, model, "MS821")
    rule = (options or {}).get(row["id"]+"/0", {}).get("rule") or (
        positions[0] if positions and positions[0] else ae_panels.lock_rule(base,"MS821",0,1,panel or ae_panels.DEFAULT,pos))
    if not fitting.applicable(rule, spec):
        return None
    right = (rule["face"] if model == "AE-202" else hinge) == "right"
    x, y, w, h, turn = fitting.pose("lock", definition["size"], rule, right, width, height, upright=True)
    y += config["lift"]
    if rule["side"] == "inside" and definition["size"][2] > spec["depth"]:
        return None
    if turn % 2 or x < w/2 or x > width-w/2 or y < h/2 or y > height-h/2:
        return None
    return dict(id=row["id"], rule=rule, x=mm(x), y=mm(y), shaft=mm(y+(1 if turn == 2 else -1)*PROFILE["shaft"]))


def rod(code, lock, config, width, height, depth):
    upper = (code == "30199000155") != config["reverse"]
    side = "top" if upper else "bottom"
    source = PROFILE["rods"][code]
    guide = PROFILE["rodGuide"]
    half_span = guide["bend"] + guide["strapThickness"]/2
    stock = source["stock"]
    # Reference geometry fixes the two rigid ends. It does not specify the available lengths.
    limit = source.get("supplyLimit")
    result = dict(side=side, stock=stock, supplyLimit=limit)
    if not lock:
        return dict(result, issue="需一把有效的竖装 MS821")
    span = height-lock["shaft"] if upper else lock["shaft"]
    target = mm(span-config[side+"Gap"]+PROFILE["pin"]+config[side+"Extra"])
    length = target if config.get(side+"Automatic", config["automatic"]) else config[side+"Length"]
    result.update(length=length, target=target)
    if length <= mm(stock-(source["end"]-source["start"])):
        result["issue"] = "直杆段不足，无法保留两端"
    elif length > span + PROFILE["pin"] + .001:
        result["issue"] = "超出门板"
    elif min(lock["x"], width-lock["x"]) < half_span or depth < 40:
        result["issue"] = "门内空间不足"
    if limit is not None and length > limit:
        result["overLimit"] = mm(length-limit)
    if length != target:
        result["deviation"] = mm(length-target)
    return result


def seal_issue(config, half_width, height, depth, count):
    if count != 2:
        return "请核对上下密封件用量"
    if (abs(config["sealX"]) + config["sealWidth"]/2 > half_width or
            config["sealDepth"]+config["sealThickness"] > depth or
            config["sealBottom"]+config["sealTop"]+2*config["sealHeight"] > height):
        return "密封件超界或重叠"
    return ""


def attach(sheet, current, parts=(), options=None, fixing=None):
    spec = sheet["spec"]
    model = spec["model"]
    edit = sheet["edits"].get(slot(model))
    config = settings(edit["settings"] if edit else current["settings"])
    if "configuration" in sheet:
        config["foam"] = any(not p["inner"] for p in sheet["configuration"]["processes"])
    rule = sheet.get("foamRule")
    if rule:
        scope = model + (":" + spec.get("hinge","") if model == "AE-101" else "")
        need(scope in rule["scopes"], "发泡规则与柜型不符。", 409)
        config.update(foamRule=rule, radius=rule["radius"], inset=rule["inset"], corner=rule["seam"])
    double = model == "AE-202"
    width = (spec["width"]-10)/2 if double else spec["width"]-5
    height = spec["height"]-6
    rows = [r for r in sheet["rows"] if not r["depth"]]
    # A local linkage edit wins over library settings. Editing a different
    # system (hinges, seal, etc.) with stock values need not suppress a new lock.
    local = bool(edit and any(config.get(k) != current["settings"].get(k)
                              for k in mount_followers.DRIVE_FIELDS | {"automatic"}))
    group = mount_followers.configure(rows, config, local)
    panel = (fixing or config.get("fixing",{})).get("structure",{}).get("panels")
    lock = drive(rows, spec, config, width, height, parts, options, panel, sheet.get("lockBraceRule"))
    sheet["linkage"] = dict(version=VERSION, revision=current["revision"], settings=config, drive=lock,
                            foam=perimeter(width, height, 2 if double else 1, sheet["units"], config))
    if group:
        sheet["linkage"]["followers"] = group
    for row in rows:
        code = row["code"]
        if row.get("modelVersion") != 1 or (row.get("fitting") or {}).get("revision"):
            continue
        if code in PROFILE["rods"] and row.get("modelCode") == "AE-PUR-" + code:
            row["rod"] = (rod(code, lock, config, width, height, spec["depth"]) if row["perUnit"] == 1
                          else dict(issue="请核对锁杆数量"))
        if double and code == SEAL and row.get("modelCode") == "JN-AE-DOUBLE-SEAL":
            row["seal"] = dict(issue=seal_issue(config, spec["width"]/2, spec["height"], spec["depth"], row["perUnit"]),
                               size=[config[k] for k in ("sealWidth", "sealHeight", "sealThickness")])
