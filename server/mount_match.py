"""Read-only AE assembly preview. Use the same plans as engineering, without a project or approval."""
import json

import ae_controls as controls
import ae_panels
import ae_structure
import mount_directory
import mount_choices
import mount_reviews as reviews
import mount_roof_standard as roof
from workspace_common import need


def structural_sheet(db, company, scope, dims, code, book, choice=None):
    model, hand = reviews.SCOPES[scope]
    count = 2 if model == "AE-202" else 1
    core = dict(ae_structure.DEFAULT)
    if code == (book.get("doorStripRule") or {}).get("code"):
        strip = book["doorStripRule"]
        core["panels"] = dict(ae_panels.DEFAULT, strips=dict(
            revision=strip["revision"], rows=[[choice] if choice is not None else strip["defaultRows"] for _ in range(count)]))
    elif code == (book.get("studRule") or {}).get("host"):
        if choice and choice != "standard":
            width, height = map(int, choice.split("x"))
            core["mounting"] = dict(anchor=4, dx=0, dz=0, count=0, width=width, height=height, weld="plate",
                                    edition=book["mountPlateRule"]["revision"])
    else:
        leaf = dict(controls.PROFILE["leaf"])
        light = dict(controls.PROFILE["light"])
        if code == controls.STAY["code"]:
            leaf.update(stop=True, stopR1=True, stopTop=choice != "bottom",
                        stopBottom=controls.STAY["revision"] >= 2 and choice != "top",
                        low=False, pinStop=True, **controls.stay_coordinates(controls.STAY))
        elif code == controls.LIFT["code"]:
            leaf.update(lift=True, liftR1=True, compact=False, liftX=controls.LIFT["edge"],
                        rise=controls.LIFT["bottom"], gap=0)
        elif code in (controls.CATALOG["sensor"], controls.CATALOG["bracket"]):
            leaf.update(sensor=True, fit="jp")
        else:
            need(code == controls.CATALOG["lamp"], "请核对关联物料。")
            light.update(enabled=True, original=True, mount=choice or "weld")
        leaves = [leaf.copy() for _ in range(count)]
        if code == controls.STAY["code"] and count == 2 and choice and ":" in choice:
            # Paired choices follow the existing control indices (right, left).
            for i, end in enumerate(choice.split(":")):
                if end == "none":
                    leaves[i] = dict(controls.PROFILE["leaf"])
                else:
                    leaves[i].update(stopTop=end != "bottom", stopBottom=end != "top")
        if code in (controls.LIFT["code"], controls.CATALOG["sensor"]) and count == 2 and choice in ("left", "right"):
            # Control leaves are ordered by active door (right) first.
            leaves[0 if choice == "left" else 1] = dict(controls.PROFILE["leaf"])
        core["controls"] = controls.options(dict(mark=True, leaves=leaves, light=light))
    spec = dict(dims, model=model, hinge=hand, material="steel", thickness=1.5, baseHeight=0)
    sheet = reviews.bom.compose(db, company, "", "mount-review", 0, dict(units=1, spec=spec, steps=[]),
                                None, False, fixing_settings=dict(reviews.fix.DEFAULT, structure=core),
                                lifting_trial=True)
    kept = {k:sheet[k] for k in ("spec", "rows", "linkage", "fixingPlan", "hingePlan", "structurePlan",
                                "lockPlan", "lockBraceRule", "lampStrip", "warnings", "units") if k in sheet}
    return reviews.bom.visible(kept, False)


def preview(db, company, data, *, book=None):
    need(set(data) - {"choice"} == {"operation", "id", "scope", "dims", "stamp", "revision"},
         "匹配预览只读取现有装配规则。")
    key, scope, _ = reviews.target(db, company, data)
    index = reviews.index(db, company)
    current = index.get(key, {}).get(scope)
    need(current and current["revision"] == data.get("revision"), "装配规则已变更，请重新读取。", 409)
    dims = reviews.dimensions(data)
    book = book or mount_directory.directory(db, company)
    match = book["adaptations"].get(key, {})
    need(scope in match.get("available", ()), "当前柜型缺少有效装配规则，请核对适用柜型和模型版本。", 409)
    # Inventory deliberately excludes price references. Resolve the exact item, never a name match.
    row = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=? AND archived=0",
                     (company, key)).fetchone()
    need(row, "物料已更新，请重新打开。", 409)
    code = json.loads(row[0])["code"]
    quick = match.get("quick", {}).get(scope)
    value = mount_choices.validate(quick, data["choice"]) if "choice" in data else quick and quick["value"]
    if (match.get("control") or match.get("structural") or
            any(code == (book.get(rule) or {}).get("code") for rule in ("doorStripRule", "stayRule", "liftRule"))):
        sheet = structural_sheet(db, company, scope, dims, code, book, value)
        if quick and quick["kind"] in ("lamp", "sensor"):
            issues = sheet["structurePlan"]["controls"]["issues"]
            need(not issues, "、".join(issues))
        if quick and quick["kind"] in ("strip", "plate"):
            issues = sheet.get("warnings", [])
            need(not issues, "、".join(issues))
        return sheet
    if match.get("linked"):
        parent = code.rsplit(".", 1)[0]
        records = reviews.standards.inventory(db, company)
        owners = [k for k, item in records.items() if item["code"] == parent and
                  scope in book["adaptations"].get(k, {}).get("available", ())]
        need(len(owners) == 1, "请核对总成与当前焊件的关联。")
        key, code = owners[0], parent
        if code == reviews.ae_outfit.CODES["base"]:
            quick = book["adaptations"][key].get("quick", {}).get(scope)
            value = quick and quick["value"]
    active = index[key][scope].get("active")
    r2 = code == reviews.ae_outfit.CODES["weld"] and any(
        row["revision"] == 2 and scope in row["scopes"] and row["values"]["seat"] == "plate"
        for row in roof.latest(db, company, key))
    if r2:
        active = roof.project_edition(db, company, key, scope, 2)
    setting = (quick["kind"], value) if quick else None
    defaults = book["adaptations"] if code == reviews.ae_outfit.CODES["cover"] else None
    sheet = reviews.build(db, company, key, scope, dims, active, proposed=bool(r2), matched=True,
                          quick=setting, parent_defaults=defaults)
    if quick and quick["kind"] in ("inner", "face", "cover", "plinth"):
        issues = sheet.get("fixingPlan", {}).get("issues", [])
        need(not issues, "、".join(issues))
    return sheet
