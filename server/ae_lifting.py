"""Registered depth-dependent lift trial. Never change shared sales eligibility or approve a lift."""


def resolve(rule, depth):
    """Resolve the registered rule per cabinet without mutating the catalogue."""
    if not rule or rule["revision"] < 2:
        return rule
    count = rule["deepQuantity"] if depth >= rule["fourFromDepth"] else rule["quantity"]
    return dict(rule, quantity=count)


def sync_parts(db, company, parts, depth):
    """Only editable, independent cabinets follow the new quantity tier."""
    from mount_stud_rule import lifting_registered
    from ae_fixings import RING
    if not any(p.get("code") == RING for p in parts):
        return parts
    rule = resolve(lifting_registered(db, company), depth)
    if not rule or rule["revision"] < 2:
        return parts
    return [dict(p, perUnit=rule["quantity"])
            if p.get("code") == rule["code"] and p.get("version") == rule["modelVersion"] else p
            for p in parts]


def eligible(meta, rule):
    if not rule or not meta.get("selectable") or meta.get("version") != rule["modelVersion"]:
        return False
    code = meta.get("code")
    model = meta.get("modelCode")
    return ((code == rule["code"] and model == "AE-PUR-" + code) or
            (code == rule["plate"] and model == code))


def prepare(items, model, rule):
    """Adapt only the working inventory for an independent engineering or review request."""
    if not rule or model not in ("AE-101", "AE-202"):
        return
    eyes = []
    plates = []
    for key, item in items.items():
        if not eligible(item, rule) or "AE-101" not in item.get("targets", ()):
            continue
        if item["standard"]["revision"]:
            continue
        (eyes if item["code"] == rule["code"] else plates).append(key)
    if not eyes or len(plates) != 1:
        return
    for key in eyes + plates:
        item = items[key]
        standard = item["standard"]
        if key in eyes:
            # Manual choice only. A placement rule does not establish rated capacity.
            rules = [dict(r, target=model, mode="optional", groups=[],
                          qty=dict(type="fixed", value=rule["quantity"]))
                     for r in standard["rules"] if r["target"] == "AE-101" and r["variant"]]
        else:
            rules = [dict(target=model, mode="conditional", groups=[[dict(field="has", op="=", value=eye)]],
                          variant="", group="", exclusive=False, qty=dict(type="follow", source=eye, value=1))
                     for eye in eyes]
        if rules:
            items[key] = dict(item, targets=[model], liftingTrial=True, standard=dict(standard, rules=rules))


def check(sheet, groups, rule):
    spec = sheet["spec"]
    eyes, plates = groups["ring"], groups["plate"]
    errors = []
    if (len(eyes) != 1 or len(plates) != 1 or
            any(r["perUnit"] != rule["quantity"] for r in eyes+plates)):
        errors.append(f'每台需同一款 M12 吊环 {rule["quantity"]} 件及配套加强板 {rule["quantity"]} 块。')
    if rule["revision"] == 1 and not rule["minHeight"] <= spec["height"] <= rule["maxHeight"]:
        errors.append("M12 吊环仅供柜高 1000–1200 mm 的重型柜试装。")
    if any(r["code"] in rule["exclude"] for r in sheet["rows"] if not r["depth"]):
        errors.append("吊环与防雨顶互斥，请先移除一组。")
    return errors


def settings(rule):
    return dict(sync=True, drill=True, diameter=rule["bore"],
                points=[dict(a=rule["side"], b=0, turn=0) for _ in range(rule["quantity"])])


def hold(payload):
    rule = (payload.get("fixingPlan") or {}).get("liftingRule")
    if rule:
        return "吊环试装 · " + "、".join(rule["pending"]) + "待核，暂停加工出图。"
