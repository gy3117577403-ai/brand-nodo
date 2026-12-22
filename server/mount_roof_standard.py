"""Shared, revisioned roof trials. Nothing here updates a release or a project."""
from copy import deepcopy
import json

import ae_outfit
import mount_parameters as param
import mount_roof_kit
import roof_drawing
from workspace_common import encoded, need

FAMILY = "ae/weld/pdf/1"
SCOPES = {
    "AE-101:left": dict(width=400, height=800, depth=250),
    "AE-101:right": dict(width=600, height=800, depth=300),
    "AE-202": dict(width=1000, height=800, depth=350),
}
# Roof coordinates start at the low (rear) edge. The cabinet origin is the door.
DEFAULTS = dict(side=5, rear=20, low=25, rise=25, inset=20.5, subtract=105,
                datum=53.5, frontGap=40, rearGap=8, steel=1.5, gauge=1.5,
                diameter=7, slotX=12.5, slotY=10.5, seat="plate")


def edition(v, refs):
    need(isinstance(v, dict) and v.keys() == DEFAULTS.keys() and v["seat"] in ("plate", "edge") and
         all(param.numeric(n, 0) and round(n, 2) == n for k, n in v.items() if k != "seat"),
         "请填写完整的试装尺寸，最多两位小数。")
    # Keep derived half-widths and both slot centres on the same 0.01 mm grid.
    mm = ae_outfit.mm
    template = deepcopy(param.DEFAULT)
    template.update(gauge=v["steel"], supportGauge=v["gauge"], diameter=v["diameter"],
                    kit="M6 不锈钢螺栓及防水密封垫圈", quantity=4, anchorX="center", anchorY="front")
    template["formulas"].update(
        spanX=param.formula("width", 2*v["side"]), spanY=param.formula("depth", v["rear"]),
        low=param.fixed(v["low"]), rise=param.fixed(v["rise"]),
        pitchX=param.formula("width", -2*v["inset"]), pitchY=param.formula("depth", -v["subtract"]),
        support=param.formula("depth", mm(v["rear"]-v["frontGap"]-v["rearGap"])),
        x=param.fixed(0), y=param.fixed(0))
    rules = roof_drawing.defaults()
    rules["lid"].update(riseMode="parent", rise=v["rise"], low=v["low"], gauge=v["steel"])
    for side in ("left", "right"):
        plate = rules[side]
        # The slot centre, not the return lip, defines the bolt axis. The
        # material is welded against the side wall, not scaled from the mesh.
        plate.update(across="wall", offset=mm(v["inset"]+v["side"]-v["steel"]-plate["width"]/2),
                     lengthMode="parent", along="low", end=v["rearGap"], highEnd=v["frontGap"],
                     firstMode="low", first=mm(v["datum"]-v["rearGap"]),
                     last=mm(v["subtract"]+v["rear"]-v["datum"]-v["frontGap"]),
                     pitchMode="parent", slotWidth=v["slotX"], slotLength=v["slotY"], gauge=v["gauge"])
    return dict(number=0, version=1, count=1, moves={"0": [0, 0, 0, 0, 0, 2]},
                parameters=param.validate(template),
                roofKit=dict(schema=roof_drawing.SCHEMA, refs=refs, sheets=list(roof_drawing.SHEETS), seat=v["seat"],
                             rules=roof_drawing.validate(rules)))


def simulate(db, company, key, scope, dims, candidate):
    import mount_reviews as reviews
    sheet = reviews.build(db, company, key, scope, dims, deepcopy(candidate), proposed=True)
    outfit = sheet["fixingPlan"]["outfit"]
    part = next((p for p in outfit["parts"] if p["item"] == key and p["kind"] == "weld"), None)
    need(part, "未生成焊接式防雨顶。")
    issues = ae_outfit.installation_check(sheet, key)
    structure = part.get("structure") or {}
    plates = structure.get("plates", [])
    expected, _, _ = param.roof(candidate["parameters"], dims, ae_outfit.mm)
    if len(plates) != 2 or any(q["length"] != expected["supportLength"] for q in plates):
        issues.append("左右固定板长度与试装规则不符")
    if part["front"] != 0 or part.get("left") != expected["left"]:
        issues.append("原有安装偏移与流程图定位不符")
    if candidate["roofKit"].get("seat") == "plate" and len(plates) == 2:
        seat = part.get("roofSeat")
        if not seat or any(ae_outfit.mm(q["height"]-q["gauge"]-seat["drop"]) != 0 for q in plates):
            issues.append("左右固定板带孔面未同时贴合柜顶")
    points = part["points"]
    if len(points) == 4 and len(plates) == 2:
        mm = ae_outfit.mm
        holes = sorted((p["x"], p["y"]) for p in points)
        # The drawing is measured from the low edge. The assembled roof is turned
        # by 180 degrees, so measure its mating features from the opposite edge.
        slots = sorted((mm(part["left"] + part["width"] - q["left"] - q["slotX"]),
                        mm(part["depth"] - q["lowEnd"] - q["first"] - delta))
                       for q in plates for delta in (0, q["pitch"]))
        if holes != slots or any(p["diameter"] != candidate["parameters"]["diameter"] for p in points):
            issues.append("柜顶四孔与固定板槽孔不匹配")
        if any(part[k] != expected[k] for k in ("pitchX", "pitchY")):
            issues.append("固定板孔距与两轴公式不一致")
    if part.get("warning"):
        issues.append(part["warning"])
    if outfit.get("approved") or any(p.get("source") == "new" for p in points):
        issues.append("试装不能使用已批准的开孔方案")
    sheet["trialIssues"] = list(dict.fromkeys(issues))
    return sheet


def latest(db, company, key):
    rows = db.execute("SELECT revision, actor, created, fingerprint, detail FROM material_mount_trials "
                      "WHERE company=? AND item=? AND family=? ORDER BY revision DESC", (company, key, FAMILY))
    records = []
    for rev, actor, created, stamp, detail in rows:
        rule = json.loads(detail)
        # Trials predating the bearing datum kept the bottom of the skirt at H.
        # Never backfill a new datum into an existing snapshot.
        rule["values"].setdefault("seat", "edge")
        records.append(dict(revision=rev, actor=actor, created=created, fingerprint=stamp, **rule))
    return records


def project_edition(db, company, key, scope, revision):
    """Resolve a cabinet's explicit reference, independent of later edits to the library."""
    import mount_reviews as reviews
    row = db.execute("SELECT fingerprint, detail FROM material_mount_trials "
                     "WHERE company=? AND item=? AND family=? AND revision=?",
                     (company, key, FAMILY, revision)).fetchone()
    need(row, f"规则库缺少本柜引用的防雨顶 R{revision}，请核对试装版本。", 409)
    record = json.loads(row[1])
    entry = record["edition"]
    kit = entry["roofKit"]
    need(scope in SCOPES and scope in record["scopes"] and entry["version"] == 1
         and entry["count"] == 1 and kit.get("seat") == "plate" and kit["schema"] == roof_drawing.SCHEMA
         and sorted(kit["sheets"]) == sorted(roof_drawing.SHEETS)
         and row[0] == reviews.digest([FAMILY, kit["refs"], sorted(kit["sheets"])]),
         "防雨顶试装版与当前柜型、模型或图纸不匹配，请核对规则库。", 409)
    return dict(entry, local=True, roofRevision=revision)


def review(db, company, data, roots, actor=None, now=None):
    import mount_reviews as reviews

    key, scope = data.get("id"), data.get("scope")
    need(isinstance(key, str) and isinstance(scope, str) and scope in SCOPES and roots,
         "请选择焊接式防雨顶和试装柜型。")
    need(not data.keys() - {"id", "scope", "operation", "action", "dims", "revision", "fingerprint", "values"},
         "试装规则不能修改柜型绑定、安装偏移或生效记录。")
    action = data.get("action")
    writing = actor is not None
    need((action == "save" and db.in_transaction) if writing else action in ("read", "trial"),
         "请在装配规则库单独保存试装版。")
    refs, sheets = mount_roof_kit.reference(db, company, key, roots)
    need(sheets == sorted(roof_drawing.SHEETS), "样板图纸已变化，请重新核对原图。", 409)
    source = reviews.subjects(db, company, (key, scope)).get(key, {}).get(scope)
    need(source and source.get("template"), "当前物料不支持焊接式试装。", 409)
    fingerprint = reviews.digest([FAMILY, refs, sheets])
    records = latest(db, company, key)
    head = records[0] if records else None
    revision = head["revision"] if head else 0
    need(not head or head["fingerprint"] == fingerprint, "试装模型或图纸已变化，请核对原有规则。", 409)
    if action == "read":
        history = [dict(revision=r["revision"], created=r["created"], values=r["values"]) for r in records]
        return dict(revision=revision, fingerprint=fingerprint, history=history,
                    scopes=list(SCOPES), values=head["values"] if head else DEFAULTS)
    need(type(data.get("revision")) is int and data["revision"] == revision and
         data.get("fingerprint") == fingerprint, "试装规则或样板已更新，请重新读取。", 409)
    values = data.get("values", head["values"] if head else DEFAULTS)
    candidate = edition(values, refs)
    if not writing:
        saved = next((r for r in records if r["values"] == values), None)
        return simulate(db, company, key, scope, reviews.dimensions(data), saved["edition"] if saved else candidate)

    need("values" in data and (not head or values != head["values"]), "试装规则没有变化。")
    # Save a new immutable snapshot only after every supported cabinet fits.
    for target, sample in SCOPES.items():
        sheet = simulate(db, company, key, target, sample, candidate)
        need(not sheet["trialIssues"], target + " · " + "、".join(sheet["trialIssues"]))
    detail = dict(values=values, scopes=list(SCOPES), edition=candidate)
    db.execute("INSERT INTO material_mount_trials VALUES(?,?,?,?,?,?,?,?)",
               (company, key, FAMILY, revision+1, fingerprint, actor, now, encoded(detail)))
    return dict(revision=revision+1)
