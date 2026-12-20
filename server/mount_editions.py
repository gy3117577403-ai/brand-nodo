"""Released geometry lives on immutable review events. A project pins their ids, never 'latest'."""
import json
from copy import deepcopy

from workspace_common import need

ZERO = [0] * 6


def scope_of(spec):
    model = spec["model"]
    return model + ":" + spec["hinge"] if model == "AE-101" else model


def key_of(scope, item):
    return scope + "|" + item


def updates(raw):
    if raw is None:
        return {}
    need(isinstance(raw, dict) and len(raw) <= 512 and all(
        isinstance(k, str) and len(k) <= 200 and k.count("|") == 1 and type(v) is int and v >= 0
        for k, v in raw.items()), "装配版本无效，请重新选择。")
    return raw


def releases(db, company):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='material_mount_reviews'").fetchone():
        return
    rows = db.execute("""SELECT item,scope,revision,fingerprint,detail FROM material_mount_reviews
                         WHERE company=? AND json_extract(detail,'$.edition') IS NOT NULL
                         ORDER BY revision DESC""", (company,))
    for item, scope, rev, stamp, raw in rows:
        record = json.loads(raw)
        changes = ("placementChange", "kitChange", "baseChange", "poseChange",
                   "followerChange", "profileChange", "parameterRelease")
        if record["state"] == "confirmed" or any(record.get(k) for k in changes):
            yield key_of(scope, item), rev, stamp, record["edition"]


def current(db, company):
    result = {}
    cases = None
    for key, rev, stamp, _ in releases(db, company):
        if cases is None:
            from mount_reviews import index
            cases = index(db, company)
        scope, item = key.split("|")
        case = cases.get(item, {}).get(scope, {})
        if stamp == case.get("stamp") and not case.get("blocked"):
            result.setdefault(key, rev)
    return result


def project(db, company, base, chosen=None):
    # Upgrade requests can only point at actual releases of this company. Keep saved
    # drafts reproducible even if a newer release appeared while the draft was closed.
    policy = dict(base or {})
    requested = updates(chosen)
    if requested:
        valid = {k for k, rev, _, _ in releases(db, company) if requested.get(k) in (0,rev)}
        need(valid == set(requested), "安装规则版本不存在，请重新选择。", 409)
        from mount_reviews import index
        cases = index(db, company)
        for k, rev in requested.items():
            if rev and policy.get(k) != rev:
                scope, item = k.split("|")
                need(not cases.get(item, {}).get(scope, {}).get("blocked"),
                     "该装配规则已标记问题，请重新选择。",409)
            if rev:
                policy[k] = rev
            else:
                policy.pop(k, None)
    return policy


def active_sheet(row, task, active, original):
    if active:
        previous = json.loads(active["payload"]).get("materialBom")
        if previous is not None:
            return previous.get("mountPolicy", {})
    if task is None:
        return json.loads(row["initial"]).get("_mountPolicy", {})
    return (original.get("materialBom") or {}).get("mountPolicy", {})


def move(row, i=0):
    return row.get("mountEdition", {}).get("moves", {}).get(str(i), ZERO)


def pin_models(db, company, items, spec, policy, parts):
    """Use archived geometry for a pinned standard part even without a manual selection."""
    if not policy:
        return
    from material_fittings import at_version
    explicit = {part["id"] for part in parts}
    for key, rev, _, entry in releases(db, company):
        if policy.get(key) != rev:
            continue
        scope, item = key.split("|")
        if scope == scope_of(spec) and item in items and item not in explicit:
            items[item] = at_version(items[item], entry["version"])


def rotate(x, y, turn):
    return [(x, y), (-y, x), (-x, -y), (y, -x)][turn % 4]


def validate(row, scope, moves, sheet):
    import ae_inner_door as inner
    import ae_interior as interior
    import ae_crossbars as bars
    import ae_linkage
    import ae_fixings as fix
    import ae_hinges as hinge
    import ae_outfit as outfit
    from material_standards import AE_RODS
    code = row["code"]
    spec = sheet["spec"]
    template = (row.get("fitting") or {}).get("template")
    for i, (x, y, z, a, b, c) in moves.items():
        need(abs(x) < spec["width"] and abs(y) < spec["depth"] and abs(z) < spec["height"],
             "校正超出本次试装尺寸，请缩小偏移或暂存草稿。")
        if code in (hinge.HINGE, hinge.TUBE):
            need(not (x or y or a or b or c), "铰链与焊接管须共轴，请沿高度调整，其他改动可暂存。")
            if scope == "AE-202":
                other = str(int(i) ^ 1)
                need(other not in moves or moves[other][2] == z, "同一高度的左右铰链应对齐，请核对两侧偏移。")
        elif code in (fix.RING, fix.PLATE, *[outfit.CODES[t] for t in ("weld", "slope", "base")]):
            need(not (z or a or b), "请保持贴合安装面，可左右、前后移动或绕竖轴旋转。")
        elif code in fix.WALL or template in ("lock", "box"):
            need(not (y or a or c), "请保持贴板，可左右、上下移动或绕板面法线旋转。")
            if template == "lock":
                need(b == 0 or (b == 2 and code == "30104000002"), "请核对锁舌朝向和传动轴，横装锁具可先暂存。")
        elif code in AE_RODS:
            need(not (x or y or z or a or b), "锁杆端点随大锁联动。请在大锁上移动，杆体可绕长轴旋转。")
        elif code in inner.KINDS:
            need(not (x or z or a or b or c), "内门板和两侧立柱需要共用转轴，请前后调整整组进深。")
        elif code in interior.CODES:
            wall = code in interior.RAILS
            need(not (x if wall else z) and not b and not (c if wall else a) and not (a if wall else c) % 2,
                 "请沿原安装面调整。调转方向时请绕安装面法线旋转 180°。")
        elif code in bars.CODES:
            need(not (a or c or b % 2), "请保持支承面与四孔对齐，可绕前后轴调转 180°。")
        elif code == ae_linkage.SEAL:
            need(not (a or b or c) and all(t[:2] == [x, y] for t in moves.values()),
                 "上下密封胶须与中缝槽口对齐，请保持方向及横向、前后偏移一致。")
        elif code == outfit.CODES["cover"]:
            need(not (x or y or z or a or b or c), "盖板须跟随底座窗口，改动底座后一起定位。")
    if moves and template in ("lock", "box") and not (row.get("fitting") or {}).get("datum"):
        import material_fittings as fit
        test = dict(row, mountEdition={"moves": moves})
        orient(test, spec)
        definition = test["fitting"]
        rule = definition["rules"][fit.rule_key(spec["model"], spec["hinge"], definition["rules"])]
        dual = spec["model"] == "AE-202"
        width, height = spec["width"]/(2 if dual else 1)-5, spec["height"]-6
        right = (rule["face"] if dual else spec["hinge"]) == "right"
        x, y, w, h, _ = fit.pose(template, definition["size"], rule, right, width, height)
        need(min(x, width-x) >= w/2 and min(y, height-y) >= h/2,
             "校正后超出门板，请调整位置或暂存草稿。")


def hinge_levels(hinges, tubes, levels, dual, height):
    # Preserve the top and bottom datums when a taller cabinet gains a middle hinge.
    result = list(levels)
    step = 2 if dual else 1
    for rank, z in enumerate(levels):
        offsets = set()
        for row in hinges + tubes:
            count = row.get("mountEdition", {}).get("count", 0)
            if not count:
                continue
            last = (count-1)//step
            original = last if rank == len(levels)-1 else rank if rank < last or not last and not rank else None
            if last == 0:
                original = 0 if not rank else None
            if original is not None:
                offsets.update(move(row, original*step+j)[2] for j in range(step))
        offsets.discard(0)
        if len(offsets) > 1:
            return levels, "铰链和铰链管校正高度不同，请核对共轴位置"
        result[rank] = round(z + next(iter(offsets), 0), 6)
    if result and (min(result[0], height-result[-1]) < 30 or any(b-a < 59.999999 for a, b in zip(result, result[1:]))):
        return levels, "校正后铰链间距或端部空间不足"
    return result, ""


def orient(row, spec):
    """Re-express world offsets in the rule's actual anchors, before drives, cuts or checks."""
    import material_fittings as fit
    rule = row.get("fitting") or {}
    template = rule.get("template")
    if template not in ("box", "lock") or not rule.get("size") or rule.get("datum"):
        return
    model, hand = spec["model"], spec["hinge"]
    rules = rule["rules"]
    key = fit.rule_key(model, hand, rules)
    if key not in rules:
        return
    pos = dict(rules[key])
    double = model == "AE-202"
    right = (pos["face"] if double else hand) == "right"
    width, height = (spec["width"]-10)/2 if double else spec["width"]-5, spec["height"]-6
    dx, _, dz, _, ry, _ = move(row)
    before = fit.pose(template, rule["size"], pos, right, width, height)
    pos["turn"] = (pos["turn"] - ry) % 4
    after = fit.pose(template, rule["size"], pos, right, width, height)
    across = pos["across"]
    if across in ("hinge", "latch"):
        across = "right" if (across == "hinge") == right else "left"
    for i, (attr, axis, span, delta) in enumerate((
            ("x", across, width, dx), ("y", pos["vertical"], height, dz))):
        diff = before[i] - after[i] + delta
        if axis == "ratio":
            diff *= 100 / span
        elif axis in ("right", "top"):
            diff *= -1
        pos[attr] = round(pos[attr] + diff, 9)
    row["fitting"] = dict(rule, rules={**rules, key: pos})
    row["mountEdition"]["native"] = True


def attach(db, company, sheet, policy, trial=None, project_parts=()):
    if not policy and not trial:
        return
    sheet["mountPolicy"] = dict(policy)
    scope = scope_of(sheet["spec"])
    selected = {k: (rev, e) for k, rev, _, e in releases(db, company) if policy.get(k) == rev}
    need(len(selected) == len(policy), "工程引用的装配版本缺失，已保留原模型，请恢复版本记录。", 409)
    if trial:
        key, correction = trial
        selected[key_of(scope, key)] = (0, correction)
    for row in sheet["rows"]:
        key = key_of(scope, row["id"])
        if row["depth"] or key not in selected:
            continue
        rev, entry = selected[key]
        need(row.get("modelVersion") == entry["version"], "「"+row["name"]+"」模型版本已变，请核对原模型和装配版本。", 409)
        if entry.get("placement", {}).get("kind") == "panel" or entry.get("sites"):
            # A project override uses the original coordinate system. Never apply it
            # to another board when a newer library edition is available.
            from material_fittings import rule_key
            manual = next((p for p in project_parts if p["id"] == row["id"] and
                           p.get("version") == row["modelVersion"]), {})
            local = manual.get("fitOverrides") or {}
            spec = sheet["spec"]
            if manual.get("placement") or local.get(rule_key(spec["model"], spec["hinge"], local)):
                row["mountEdition"] = dict(number=1, version=entry["version"], moves={}, local=True)
                continue
        row["mountEdition"] = dict(deepcopy(entry), revision=rev)
        original = row["mountEdition"].pop("baseRule", None)
        if original:
            row["fitting"] = original
        if entry["moves"]:
            orient(row, sheet["spec"])


def sync_instances(payload, sheet):
    """Manual box and lock meshes in the CAD viewer use the same anchors as the production scene."""
    rows = {r["id"]: r for r in sheet.get("rows", ()) if not r["depth"] and r.get("mountEdition")}
    groups = {g["id"]: g for g in payload.get("lockPlan", ()) if g.get("rule")}
    points = payload.get("structurePlan", {}).get("fastening", {}).get("boxes", ())
    for part in payload.get("assembly", ()):
        key = part["id"]
        trial = part.get("trialFit")
        if key in rows and rows[key]["mountEdition"].get("placement", {}).get("kind") == "panel":
            row = rows[key]
            definition = row["fitting"]
            if definition.get("canopy"):
                # Like a native welded roof, the scene emits this parametric
                # assembly. Never also insert the fixed catalog mesh.
                continue
            if part.get("placement"):
                continue
            import material_fittings as fit
            spec = sheet["spec"]
            rules = definition["rules"]
            base = rules[fit.rule_key(spec["model"], spec["hinge"], rules)]
            if part.get("version") == row["modelVersion"] and fit.applicable(base, spec):
                from hashlib import sha256
                instances = [dict(base) for _ in range(int(row["perUnit"]))]
                if definition["datum"].get("host"):
                    link = row.get("mountLink") or {}
                    if link.get("issue") or len(link.get("instances", ())) != len(instances):
                        part.pop("trialFit", None)
                        part.update(state="unplaced", note=link.get("issue") or "未定位到父部件")
                        continue
                    for record, resolved in zip(instances, link["instances"]):
                        record.update(frame=resolved["frame"], face=resolved["hand"])
                elif spec["model"] == "AE-202" and definition["datum"]["surface"] == "door":
                    for alt in instances[1::2]:
                        alt["face"] = "left" if base["face"] == "right" else "right"
                part.update(state="placeable", note="板面试装", partId="fit_"+sha256(key.encode()).hexdigest()[:16],
                            trialFit={**{k: definition[k] for k in ("template", "size", "revision", "digest", "datum", "bounds")},
                                      "instances": instances})
            continue
        if key not in rows or not trial or part.get("placement"):
            continue
        for i, base in enumerate(trial["instances"]):
            lock = groups.get(key+"/"+str(i))
            box = next((b for b in points if b["option"]["id"] == key and b["option"]["index"] == i), None)
            if lock:
                trial["instances"][i] = dict(lock["rule"], face=lock["hand"])
            elif box:
                rule = box["option"]["rule"]
                trial["instances"][i] = dict(rule, face=rule["face"] if sheet["spec"]["model"]=="AE-202" else base["face"])


def offers(db, company, sheet):
    policy = sheet.get("mountPolicy", {})
    current_policy = current(db, company)
    scope = scope_of(sheet["spec"])
    choices = {k: (rev, e) for k, rev, _, e in releases(db, company)
               if current_policy.get(k) == rev and rev != policy.get(k)}
    result = []
    for r in sheet["rows"]:
        key = key_of(scope, r["id"])
        if r["depth"] or key not in choices or r.get("mountEdition", {}).get("local"):
            continue
        rev, entry = choices[key]
        if r.get("modelVersion") == entry["version"]:
            result.append(dict(key=key, revision=rev, name=r["name"], code=r["code"], count=r["perUnit"],
                               before=r.get("mountEdition", {}).get("number", 1), after=entry["number"],
                               moves=entry["moves"], previous=r.get("mountEdition", {}).get("moves", {})))
    return result


def previous(db, company, sheet):
    """One step back for this project only. Never cross into a different model or rule source."""
    scope = scope_of(sheet["spec"])
    pinned = sheet.get("mountPolicy", {})
    if not pinned:
        return []
    saved = list(releases(db, company))
    selected = {k: (stamp, entry) for k, rev, stamp, entry in saved if pinned.get(k) == rev}
    result = []
    for row in sheet["rows"]:
        key = key_of(scope, row["id"])
        if row["depth"] or key not in selected:
            continue
        stamp, edition = selected[key]
        prior = next(((rev, e) for k, rev, source, e in saved
                     if k == key and source == stamp and rev < pinned[key]), (0, {"number": 1, "moves": {}}))
        revision, target = prior
        result.append(dict(key=key, revision=revision, name=row["name"], code=row["code"], count=row["perUnit"],
                           before=edition["number"], after=target["number"], moves=target["moves"], previous=edition["moves"]))
    return result


def differences(previous, proposal):
    def applied(p):
        return {r["id"]: (r["name"], r.get("mountEdition", {}).get("number", 1))
                for r in (p.get("materialBom") or {}).get("rows", []) if not r["depth"]}
    a, b = applied(previous), applied(proposal)
    return [dict(label="安装规则 · " + name, before="V"+str(a.get(key, ("", 1))[1]), after="V"+str(number))
            for key, (name, number) in b.items() if a.get(key, ("", 1))[1] != number]
