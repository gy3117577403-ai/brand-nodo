"""Optional panels on the service windows of the AE-101 welded base."""
import hashlib
import json
import math
from workspace_common import need, encoded
import mount_base_rule as base

DEFAULT = dict(mode="fixed", width=180, height=80, thickness=1.5)
MESH = "9c50fccf6a68123657cf884a37a052374fdc57fd5d8a4bcc8d12d8dd9bdb6c6f"
PRINTS = {"488330c2c3f288a7673bd1cd157d7ead7eb761d02382b440dd9668cff4e2e5ff",
          "7016541f2b53ac31168b986bc3fac0997b4521c2b9969ce4b53831b46212c0ee"}
SIDES = ("front", "right", "back", "left")


def validate(rule):
    need(type(rule) is dict and rule.get("mode") in ("fixed", "window"), "请选择盖板尺寸规则。")
    dims = ("width", "height") if rule["mode"] == "fixed" else ("x", "y")
    need(set(rule) == {"mode", "thickness", *dims}, "请补全盖板尺寸。")
    for name in (*dims, "thickness"):
        v = rule[name]
        need(type(v) in (int, float) and math.isfinite(v) and 0 < v <= 5000,
             "盖板尺寸和搭边须为正数。")
    return rule


def seating(parent, side, rule, clearance, mm):
    """All coordinates are local to the original, unturned base."""
    pair = parent.get("members") or base.members()
    panel = base.member_on(pair, side)
    member = "one" if panel is pair["one"] else "two"
    long = side in ("front", "back")
    span = parent["width" if long else "depth"]
    hole_w, hole_h = panel["windowWidth"], panel["windowHeight"]
    cut = next((q for q in parent.get("windows", []) if q["side"] == side), None)
    u, v = mm(span/2), mm(parent["height"]/2)
    if cut:
        hole_w, hole_h = cut["width"], cut["height"]
        u, v = cut["u"], cut["v"]
    if rule["mode"] == "window":
        width, height = mm(hole_w + 2*rule["x"]), mm(hole_h + 2*rule["y"])
    else:
        width, height = rule["width"], rule["height"]
    # The original has R3 corners and four Ø6 holes. Do not scale the drilling
    # template or silently enlarge a fixed plate to cover an oversize opening.
    lip_x, lip_y = mm((width-hole_w)/2), mm((height-hole_h)/2)
    edge_x, edge_y = mm((span-width)/2), mm((parent["height"]-height)/2)
    problems = []
    if cut:
        from material_fittings import AE_PROFILE
        pattern = AE_PROFILE["baseWindowRule"]
        edge_x = mm(min(u, span-u)-width/2)
        edge_y = mm(min(v, parent["height"]-v)-height/2)
        dx, dy = (pattern["pitchX"]-hole_w)/2, (pattern["pitchY"]-hole_h)/2
        if math.hypot(max(0, dx), max(0, dy)) <= max(pattern["bore"], pattern["coverBore"])/2:
            problems.append("固定孔与开口相交")
        if min(lip_x, lip_y) <= 0 or min(v, parent["height"]-v)-hole_h/2 <= 2:
            problems.append("开口搭边不足或碰到底座折边")
    if min(lip_x, lip_y) < 0 or math.hypot(max(0, 3-lip_x), max(0, 3-lip_y)) > 3:
        problems.append("无法覆盖检修窗")
    if width <= 166 or height <= 66:
        problems.append("固定孔超出盖板")
    if edge_x < (0 if long else 2) or edge_y < 0:
        problems.append("超出焊件板面")
    elif min(edge_x, edge_y) < clearance:
        problems.append("与底座边缘间距不足")
    seat = dict(member=member, side=side, span=span, window=[hole_w, hole_h],
                margins=[lip_x, lip_y], edges=[edge_x, edge_y], pitch=[160, 60],
                centre=[u, v], mode=rule["mode"])
    return width, height, rule["thickness"], seat, problems


def source(db, company, key, roots):
    import mount_reviews
    import price_library
    if not roots:
        return False
    row = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=? AND archived=0",
                     (company, key)).fetchone()
    if not row:
        return False
    meta = json.loads(row[0])
    if meta.get("version") != 1:
        return False
    try:
        path = price_library.asset_path(roots, meta.get("asset"), "mesh")
        if not path or hashlib.sha256(path.read_bytes()).hexdigest() != MESH:
            return False
        return PRINTS <= {f.stem for f, _, _ in mount_reviews.original_files(roots, key, meta)
                          if f.stem in PRINTS and hashlib.sha256(f.read_bytes()).hexdigest() == f.stem}
    except OSError:
        return False


def prepare(db, company, scope, index, raw, roots):
    import ae_outfit
    import mount_reviews
    if raw is None:
        return None
    need(type(raw) is dict and set(raw) <= {"seats", "rule", "revision"}, "盖板试装参数无效。")
    seats = raw.get("seats")
    need(type(seats) is list and len(seats) <= 4 and all(k in SIDES for k in seats)
         and len(set(seats)) == len(seats), "同一窗口只能安装一块盖板。")
    matches = [k for k, r in mount_reviews.standards.inventory(db, company).items()
               if r["code"] == ae_outfit.CODES["cover"] and scope in index.get(k, {})]
    need(len(matches) == 1, "未找到唯一适用的底座盖板。")
    key = matches[0]
    case = index[key][scope]
    need(raw.get("revision", case["revision"]) == case["revision"], "盖板规则已更新，请重新打开。", 409)
    active = case.get("active", {})
    original = active.get("windowRule", DEFAULT)
    rule = validate(raw.get("rule", original))
    return dict(id=key, revision=case["revision"], stamp=case["stamp"], version=case["version"],
                number=active.get("number", 1), seats=seats, rule=rule, active=original,
                changed=rule != original, source=source(db, company, key, roots))


def release(db, company, scope, case, trial, dims, actor, now):
    # This is a rule for a separately ordered item. Never persist trial seats,
    # count, or a selection on the base. Keep its previous window preference.
    entry = dict(case.get("active", {}))
    entry.pop("restore", None)
    entry.update(version=case["version"], number=trial["number"]+1, windowRule=trial["rule"],
                 count=1, moves={})
    detail = dict(edition=entry, placementChange=True, directRelease=True, windowChange=True,
                  state="pending", note="", dims=dims, moves={}, version=case["version"],
                  rule=case["rule"], link=case["link"])
    revision = case["revision"]+1
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company, trial["id"], scope, revision, case["stamp"], actor, now, encoded(detail)))
    return dict(id=trial["id"], log=dict(detail, actor=actor, created=now, revision=revision, matches=True))
