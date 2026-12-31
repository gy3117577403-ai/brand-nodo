"""One engineering eligibility decision per price record, model version and AE door.

A usable installation and a signed technical verdict are separate facts. Never
promote a review, change an assignment, or rewrite an archived BOM on read.
"""
import json
from pathlib import Path

import ae_kits
import ae_model_index
import mount_reviews as reviews
from workspace_common import need, Problem
from material_fittings import AE_PROFILE

# Like the review directory, create the separate choice store only on first edit.
MATCH_SCHEMA = """CREATE TABLE IF NOT EXISTS material_ae_matches(
 company TEXT NOT NULL, item TEXT NOT NULL, binding TEXT NOT NULL, revision INTEGER NOT NULL,
 actor TEXT NOT NULL, updated TEXT NOT NULL,
 PRIMARY KEY(company,item), FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
)"""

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


def catalog(db, company, directory, cases, records, editing=None):
    from mount_roof_standard import FAMILY
    assignments = reviews.catalog.assignments(db, company)
    info = reviews.catalog.catalog(db, company)
    result = {}
    blocked = ae_model_index.conflicts(records)
    for key, (item, fit) in records.items():
        assignment = assignments.get(key, {})
        targets = assignment.get("targets", [])
        models = reviews.catalog.ae_models(info, targets)
        admitted = [scope for scope, (model, _) in reviews.SCOPES.items() if model in models]
        complete = []
        result[key] = dict(version=item.get("version"), managementVersion=assignment.get("version", 0),
                           admitted=admitted, scopes=complete)
        if key in blocked:
            result[key]["conflict"] = blocked[key]
            continue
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
            if (key not in blocked and p["code"] in (code+".01", code+".02") and p.get("version") == 1 and p.get("mesh")
                    and p.get("modelCode") == p["code"] and not p.get("selectable")):
                result[key].update(scopes=[s for s in parents[0]["scopes"]
                                           if s in result[key]["admitted"] and s in cases.get(key, {})], linked=True)
    # A valid rule is a preview candidate only. Never infer a user selection
    # from legacy admissions, technical reviews, or another part in a kit.
    saved = {}
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_ae_matches'").fetchone():
        saved = {item: (binding, revision) for item, binding, revision in db.execute(
            "SELECT item,binding,revision FROM material_ae_matches WHERE company=?", (company,))}
    for key, record in result.items():
        candidates = record["scopes"]
        stored, revision = saved.get(key, ("", 0))
        identities = [(scope, cases[key][scope]["stamp"], (cases[key][scope].get("active") or {}).get("number"))
                      for scope in candidates]
        signature = reviews.digest([company, key, record["version"], identities])
        # Old, item-wide confirmations remain valid only for their exact original set.
        # New confirmations pin each door separately. Reading never migrates user data.
        bindings = {v[0]: reviews.digest([company, key, record["version"], v]) for v in identities}
        confirmed = list(candidates) if stored == signature else []
        per_door = {}
        if stored.startswith("{"):
            try:
                per_door = json.loads(stored)
            except ValueError:
                per_door = {}
            confirmed = [k for k, stamp in bindings.items() if per_door.get(k) == stamp]
        # Keep expired confirmations visible to managers without granting a new fit.
        if isinstance(per_door, dict):
            stale = [s for s in per_door if s in record["admitted"] and s not in confirmed]
            if stale:
                record["expired"] = stale
        if stored and not stored.startswith("{") and stored != signature:
            record["expired"] = record["admitted"]
        record.update(available=candidates, scopes=confirmed,
                      matchToken=reviews.digest([signature, record["managementVersion"], revision]))
        if key == editing or (editing and ae_kits.kit_of(records[key][0]["code"])):
            record["_bindings"] = bindings
    # Lock both optimistic revisions together, even if the user opened one end.
    for kit, (_, ids) in ae_kits.masters(db, company, ()).items():
        if all(i in result and records[i][0]["code"] == c for i, c in zip(ids, ae_kits.KITS[kit][1])):
            token = reviews.digest([kit, *(result[i]["matchToken"] for i in ids)])
            for i in ids:
                result[i].update(kit=kit, matchToken=token)
    from mount_choices import attach
    attach(db, company, directory, records, cases, result, editing)
    return result


def set_match(db, company, body, actor, now):
    """Only the exact price record chosen in the preview is writable."""
    from mount_directory import directory
    need(db.in_transaction, "请在事务中保存匹配。")
    key, task = body.get("id"), body.get("task")
    need(set(body) - {"scope"} == {"kind", "task", "id", "matchToken", "revision"} and isinstance(key, str)
         and task in ("match", "unmatch"), "请选择一个物料进行匹配。")
    register = directory(db, company, editing=key)["adaptations"]
    record = register.get(key)
    need(record and record["matchToken"] == body["matchToken"], "物料或匹配状态已更新，请重新打开后操作。", 409)
    need(record["admitted"] and record["available"], "当前物料没有可用的 AE 装配规则。", 409)
    scope = body.get("scope", "all")
    need(scope == "all" or scope in record["available"], "当前柜型没有可用的装配规则。", 409)
    targets = set(record["available"] if scope == "all" else [scope])
    meta = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?", (company, key)).fetchone()
    kit = ae_kits.kit_of(json.loads(meta[0])["code"])
    need(not kit or record.get("kit") == kit, "缺少完整套件，不能单独匹配。", 409)
    members = ae_kits.masters(db, company, ())[kit][1] if kit else (key,)
    updates = {}
    for member in members:
        row = register[member]
        need(not row.get("conflict") and (task == "unmatch" or targets <= set(row["available"])),
             "套件尚未全部具备当前门型的装配规则。", 409)
        current = set(row["scopes"])
        changed = current | targets if task == "match" else current - targets
        if changed != current:
            updates[member] = {s: v for s, v in row["_bindings"].items() if s in changed}
    need(updates, "匹配状态已变化，请重新打开。", 409)
    db.execute(MATCH_SCHEMA)
    for member, selected in updates.items():
        binding = json.dumps(selected, separators=(",", ":")) if selected else ""
        db.execute("""INSERT INTO material_ae_matches(company,item,binding,revision,actor,updated)
                      VALUES(?,?,?,1,?,?) ON CONFLICT(company,item) DO UPDATE SET binding=excluded.binding,
                      revision=revision+1,actor=excluded.actor,updated=excluded.updated""",
                   (company, member, binding, actor, now))
    scopes = list(updates.get(key, record["scopes"]))
    return dict(id=key, matched=bool(scopes), scopes=scopes, members=list(members))


def draft_items(draft):
    """Only the selected version, replacement slot and occupied control seats can be retained."""
    from ae_controls import catalog_uses
    items = {("part", p["id"], p.get("version")): p["perUnit"] for p in draft.get("parts", ())
             if type(p.get("version")) is int or p.get("version") is None}
    for action in (draft.get("assemblyOptions") or {}).get("actions", ()):
        if action["type"] == "replace":
            items["replace", action["id"], action["target"]] = action["qty"]
    structure = (draft.get("fixingSettings") or {}).get("structure") or {}
    for role, seat in catalog_uses(structure.get("controls")):
        items["control", role, seat] = 1
    return items


def saved_limits(saved, spec):
    if not saved or any(saved.get(k) != spec.get(k) for k in ("model", "doorHinge")):
        return {}
    # Drafts predating matching have no private limits. Never take these from the request.
    if "_aeLimits" in saved:
        return {tuple(key): n for key, n in saved["_aeLimits"]}
    return draft_items(saved)


def check_draft(db, company, spec, selected, draft, limits, previous=(), baseline=None):
    current = draft_items(draft)
    permitted = dict(limits)
    if baseline:
        for key, count in draft_items(baseline).items():
            permitted[key] = max(count, permitted.get(key, 0))
    changes = [key for key, n in current.items() if n > permitted.get(key, 0)]
    retained = [p for p in selected if p["perUnit"] <= permitted.get(("part", p["id"], p.get("version")), 0)]
    check_new(db, company, spec, selected, [*previous, *retained],
              {target for kind, _, target in changes if kind == "replace"},
              {role for kind, role, _ in changes if kind == "control"})


def pin_draft(db, company, saved, draft):
    """Autosave even an incomplete edit, without letting it authorize a new selection."""
    limits = saved_limits(saved, draft)
    current = draft_items(draft)
    if all(n <= limits.get(key, 0) for key, n in current.items()):
        return
    # Do not use a client-supplied part code to qualify for the linked-post exception.
    parts = [dict(id=p["id"], version=p.get("version"), perUnit=p["perUnit"], name=p["name"])
             for p in draft["parts"] if type(p.get("version")) is int or p.get("version") is None]
    try:
        check_draft(db, company, draft, parts, draft, limits)
    except Problem:
        # Preview and generation both recheck the outstanding changes against the live rules.
        draft["_aeLimits"] = [(key, min(n, limits[key])) for key, n in current.items() if key in limits]


def check_new(db, company, spec, selected, previous, replacements=(), controls=()):
    """Recheck changes on preview and generation. Preserve pinned historical rows."""
    from mount_directory import directory
    retained = {}
    for p in previous:
        key = (p["id"], p.get("version"))
        retained[key] = max(retained.get(key, 0), p.get("perUnit", 1))
    added = [p for p in selected if p.get("perUnit", 1) > retained.get((p["id"], p.get("version")), 0)]
    if not added and not replacements and not controls:
        return
    scope = spec["model"] + (":" + spec["doorHinge"] if spec["model"] == "AE-101" else "")
    register = directory(db, company)["adaptations"]
    for control in controls:
        code = AE_PROFILE["interior"]["lamp"] if control == "holder" else CONTROLS[control]
        need(sum((r.get("control") == control or r.get("support") == control) and scope in r["scopes"]
                 and r["version"] == 1 for r in register.values()) == 1,
             f"{code} 未匹配当前柜型，请核对适用柜型、配套件和模型版本。", 409)
    for key in replacements:
        record = register.get(key, {})
        need(scope in record.get("admitted", ()), "替换物料未关联当前 AE 柜型，请核对价格库的适用柜型。", 409)
        need(not record.get("linked") and not record.get("control") and scope in record.get("scopes", ()),
             "替换物料未匹配当前柜型和开向，请先在装配规则库确认匹配。", 409)
    # The matched leaf owns exactly one pair of the two original posts. This
    # does not admit either post as a standalone choice or create price matches.
    codes = AE_PROFILE["innerDoor"]["codes"]
    pair = [p for p in selected if p.get("code") in codes.values()]
    posts = {codes["post03"],codes["post0301"]}
    complete = (spec["model"]=="AE-101" and len(pair)==len(codes)
                and {p["code"] for p in pair}==set(codes.values())
                and all(p.get("perUnit")==1 and p.get("version")==1 for p in pair)
                and any(p["code"]==codes["leaf"] and scope in register.get(p["id"],{}).get("scopes",())
                        for p in pair))
    for p in added:
        record = register.get(p["id"], {})
        need(scope in record.get("admitted", ()),
             f"「{p['name']}」未关联当前 AE 柜型，请先在价格库选择适用柜型。", 409)
        if complete and p.get("code") in posts and record.get("version")==1:
            continue
        need(not record.get("linked") and not record.get("control") and scope in record.get("scopes", ())
             and record["version"] == p.get("version"),
             f"「{p['name']}」未匹配当前柜型和开向，请先在装配规则库确认匹配。", 409)
