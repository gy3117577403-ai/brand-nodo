"""Read-only AE assembly preview. Use the same plans as engineering, without a project or approval."""
import json

import ae_controls as controls
import ae_panels
import ae_structure
import mount_directory
import mount_reviews as reviews
import mount_roof_standard as roof
from workspace_common import need


def structural_sheet(db, company, scope, dims, code, book):
    model, hand = reviews.SCOPES[scope]
    count = 2 if model == "AE-202" else 1
    core = dict(ae_structure.DEFAULT)
    if code == (book.get("doorStripRule") or {}).get("code"):
        strip = book["doorStripRule"]
        core["panels"] = dict(ae_panels.DEFAULT, strips=dict(
            revision=strip["revision"], rows=[strip["defaultRows"] for _ in range(count)]))
    elif code != (book.get("studRule") or {}).get("host"):
        leaf = dict(controls.PROFILE["leaf"])
        light = dict(controls.PROFILE["light"])
        if code == controls.STAY["code"]:
            leaf.update(stop=True, stopR1=True, stopTop=True, stopBottom=controls.STAY["revision"] >= 2,
                        low=False, pinStop=True, **controls.stay_coordinates(controls.STAY))
        elif code == controls.LIFT["code"]:
            leaf.update(lift=True, liftR1=True, compact=False, liftX=controls.LIFT["edge"],
                        rise=controls.LIFT["bottom"], gap=0)
        elif code in (controls.CATALOG["sensor"], controls.CATALOG["bracket"]):
            leaf.update(sensor=True, fit="jp")
        else:
            need(code == controls.CATALOG["lamp"], "请核对关联物料。")
            light.update(enabled=True, original=True, mount="weld")
        core["controls"] = controls.options(dict(mark=True, leaves=[leaf.copy() for _ in range(count)], light=light))
    spec = dict(dims, model=model, hinge=hand, material="steel", thickness=1.5, baseHeight=0)
    sheet = reviews.bom.compose(db, company, "", "mount-review", 0, dict(units=1, spec=spec, steps=[]),
                                None, False, fixing_settings=dict(reviews.fix.DEFAULT, structure=core),
                                lifting_trial=True)
    kept = {k:sheet[k] for k in ("spec", "rows", "linkage", "fixingPlan", "hingePlan", "structurePlan",
                                "lockPlan", "lockBraceRule", "warnings", "units") if k in sheet}
    return reviews.bom.visible(kept, False)


def preview(db, company, data):
    need(set(data) == {"operation", "id", "scope", "dims", "stamp", "revision"},
         "匹配预览只读取现有装配规则。")
    key, scope, _ = reviews.target(db, company, data)
    index = reviews.index(db, company)
    current = index.get(key, {}).get(scope)
    need(current and current["revision"] == data.get("revision"), "装配规则已变更，请重新读取。", 409)
    dims = reviews.dimensions(data)
    book = mount_directory.directory(db, company)
    match = book["adaptations"].get(key, {})
    need(scope in match.get("available", ()), "当前柜型缺少有效装配规则，请核对适用柜型和模型版本。", 409)
    # Inventory deliberately excludes price references. Resolve the exact item, never a name match.
    row = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=? AND archived=0",
                     (company, key)).fetchone()
    need(row, "物料已更新，请重新打开。", 409)
    code = json.loads(row[0])["code"]
    if (match.get("control") or match.get("structural") or
            any(code == (book.get(rule) or {}).get("code") for rule in ("doorStripRule", "stayRule", "liftRule"))):
        return structural_sheet(db, company, scope, dims, code, book)
    if match.get("linked"):
        parent = code.rsplit(".", 1)[0]
        records = reviews.standards.inventory(db, company)
        owners = [k for k, item in records.items() if item["code"] == parent and
                  scope in book["adaptations"].get(k, {}).get("available", ())]
        need(len(owners) == 1, "请核对总成与当前焊件的关联。")
        key, code = owners[0], parent
    active = index[key][scope].get("active")
    r2 = code == reviews.ae_outfit.CODES["weld"] and any(
        row["revision"] == 2 and scope in row["scopes"] and row["values"]["seat"] == "plate"
        for row in roof.latest(db, company, key))
    if r2:
        active = roof.project_edition(db, company, key, scope, 2)
    return reviews.build(db, company, key, scope, dims, active, proposed=bool(r2), matched=True)
