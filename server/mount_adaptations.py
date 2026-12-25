"""One engineering eligibility decision per price record, model version and AE door.

A usable installation and a signed technical verdict are separate facts. Never
promote a review, change an assignment, or rewrite an archived BOM on read.
"""
import json
from pathlib import Path

import mount_reviews as reviews
from workspace_common import need
from material_fittings import AE_PROFILE

CONTROLS = AE_PROFILE["controlMaterials"]

SAMPLES = json.loads((Path(__file__).resolve().parents[1] /
                      "arc-segmented-control/src/assembly-samples.json").read_text("utf-8"))["items"]


def ready(item, fit, scope, case, directory):
    model, _ = reviews.SCOPES[scope]
    version, code = item.get("version"), item["code"]
    if (not version or not item.get("mesh") or not item.get("asset") or case.get("blocked")
            or case.get("version") != version or case.get("rule") != fit.get("revision", 0)):
        return False
    latest = next((h for h in case["history"] if not h.get("kitChange") and h["matches"]
                   and not h.get("selected") and h["state"] != "draft"), None)
    if latest and latest["state"] in ("issue", "missing"):
        return False

    def registered(key):
        rule = directory.get(key, {})
        return scope in rule.get("scopes", ()) and rule.get("modelVersion", version) == version

    # A control's structural adapter owns its position and BOM, even if the
    # vendor model is reference-only in the ordinary price picker.
    for key in ("stayRule", "liftRule"):
        if directory.get(key, {}).get("code") == code and item.get("modelCode") == code:
            return registered(key)
    if code in CONTROLS.values():
        return (version == 1 and item.get("modelCode") == code and not fit.get("revision")
                and (item.get("selectable") or code == CONTROLS["bracket"]))
    if code == (directory.get("studRule") or {}).get("host"):
        # This is the M8 trial's price reference, never a second physical plate.
        return (version == 1 and item.get("modelCode") == code
                and registered("studRule") and registered("mountPlateRule"))
    if not item.get("selectable"):
        return False

    row = dict(item, modelVersion=version, fitting=fit)
    placement = (case.get("active") or {}).get("placement")
    if placement and placement.get("kind") == "panel":
        return True
    position = fit.get("rules", {}).get(scope, fit.get("rules", {}).get(model))
    if position and not position.get("enabled"):
        return False
    hardware = reviews.fix.kind(row)
    if hardware == "weld" and model == "AE-202":
        return scope in directory.get("roofScopes", ())
    if hardware in ("base", "cover"):
        return registered("baseWindowRule")
    if hardware in ("ring", "plate"):
        return registered("liftingRule")
    if hardware == "wall":
        return registered("wallRule") and any(v["code"] == code for v in directory["wallRule"]["variants"])
    if hardware == "innerDoor":
        return registered("innerPostRule")
    if hardware == "interior" and code in reviews.fix.ae_interior.RAILS:
        return registered("railRule")
    if reviews.hinges.owned(row, reviews.hinges.HINGE) or reviews.hinges.owned(row, reviews.hinges.TUBE):
        return registered("hingeJointRule")
    if hardware or any(reviews.hinges.owned(row, k) for k in reviews.RODS):
        return True
    if code == reviews.ae_linkage.SEAL and not fit.get("revision"):
        return model == "AE-202" and version == 1 and item.get("modelCode") == "JN-AE-DOUBLE-SEAL"
    # A generic model, a newPanel candidate or an unsaved parameter draft is
    # never enough. A published panel, an enabled dimensioned fitting or an
    # exact scoped trial can supply positioning without a machining approval.
    if not (position and fit.get("size") and position.get("enabled")):
        return False
    if latest and latest["state"] == "confirmed" or case.get("active"):
        return True
    if fit.get("template") == "box" or fit.get("trialLock"):
        return SAMPLES.get(code, {}).get("stamps", {}).get(scope) == case["stamp"]
    if code in reviews.LOCKS:
        return registered("lockBraceRule")
    return bool(fit.get("revision"))


def catalog(db, company, directory, cases, records):
    from mount_roof_standard import FAMILY
    assignments = reviews.catalog.assignments(db, company)
    info = reviews.catalog.catalog(db, company)
    result = {}
    for key, (item, fit) in records.items():
        assignment = assignments.get(key, {})
        targets = assignment.get("targets", [])
        models = reviews.catalog.ae_models(info, targets) if assignment.get("aeRule") else set()
        admitted = [scope for scope, (model, _) in reviews.SCOPES.items() if model in models]
        complete = []
        result[key] = dict(version=item.get("version"), managementVersion=assignment.get("version", 0),
                           admitted=admitted, scopes=complete)
        if not admitted:
            continue
        rules = directory
        if item["code"] == reviews.ae_outfit.CODES["weld"]:
            roof = db.execute("SELECT detail FROM material_mount_trials WHERE company=? AND item=? "
                              "AND family=? AND revision=2", (company, key, FAMILY)).fetchone()
            if roof:
                detail = json.loads(roof[0])
                if detail.get("values", {}).get("seat") == "plate":
                    rules = dict(directory, roofScopes=detail["scopes"])
        for scope, case in cases.get(key, {}).items():
            if scope not in admitted:
                continue
            if ready(item, fit, scope, case, rules):
                complete.append(scope)
    # A JP bracket follows its switch. Never treat a reference model as a
    # second, independently orderable assembly, or silently substitute a SKU.
    for key, (p, _) in records.items():
        code = p["code"]
        if code in CONTROLS.values():
            result[key]["control"] = next(k for k,v in CONTROLS.items() if v == code)
            if code == CONTROLS["bracket"]:
                result[key]["linked"] = True
        if code == AE_PROFILE["interior"]["lamp"]:
            result[key]["support"] = "holder"
        if code == (directory.get("studRule") or {}).get("host"):
            result[key].update(linked=True, structural="AE03")
    for scope in reviews.SCOPES:
        for name in CONTROLS:
            matches = [v for v in result.values() if v.get("control") == name and scope in v["scopes"]]
            if len(matches) > 1:
                for v in matches:
                    v["scopes"].remove(scope)
    # Welded members inherit the assembly, never an independent pick.
    for role in ("base", "weld"):
        code = reviews.ae_outfit.CODES[role]
        parents = [result[key] for key, (p, _) in records.items() if p["code"] == code]
        if len(parents) != 1:
            continue
        for key, (p, _) in records.items():
            if (p["code"] in (code+".01", code+".02") and p.get("version") == 1 and p.get("mesh")
                    and p.get("modelCode") == p["code"] and not p.get("selectable")):
                result[key].update(scopes=[s for s in parents[0]["scopes"] if s in result[key]["admitted"]], linked=True)
    return result


def check_new(db, company, spec, selected, previous, replacements=(), controls=()):
    """Recheck changes on preview and generation. Preserve pinned historical rows."""
    from mount_directory import directory
    retained = {(p["id"], p.get("version")) for p in previous}
    added = [p for p in selected if (p["id"], p.get("version")) not in retained]
    if not added and not replacements and not controls:
        return
    scope = spec["model"] + (":" + spec["doorHinge"] if spec["model"] == "AE-101" else "")
    register = directory(db, company)["adaptations"]
    for control in controls:
        code = AE_PROFILE["interior"]["lamp"] if control == "holder" else CONTROLS[control]
        need(sum((r.get("control") == control or r.get("support") == control) and scope in r["scopes"]
                 and r["version"] == 1 for r in register.values()) == 1,
             f"请先在价格库为 {code} 选择当前 AE 柜型并确认装配规则，核对模型版本。", 409)
    for key in replacements:
        record = register.get(key, {})
        need(scope in record.get("admitted", ()), "替换物料尚未纳入当前柜型，请先在价格库确认装配规则。", 409)
        need(not record.get("linked") and not record.get("control") and scope in record.get("scopes", ()),
             "替换物料尚未完成当前柜型和开向的适配，请重新选择。", 409)
    for p in added:
        record = register.get(p["id"], {})
        need(scope in record.get("admitted", ()),
             f"「{p['name']}」尚未纳入当前柜型，请先在价格库选择适用柜型并确认装配规则。", 409)
        need(not record.get("linked") and not record.get("control") and scope in record.get("scopes", ())
             and record["version"] == p.get("version"),
             f"「{p['name']}」尚未完成当前柜型和开向的适配，请重新选配。", 409)
