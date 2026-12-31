"""Versioned technical reviews. A trial never writes a BOM, a price or a manufacturing approval."""
import hashlib
import json
import math

import ae_fixings as fix
import ae_hinges as hinges
import ae_inner_door as inner
import ae_linkage
import ae_outfit
import material_bom as bom
import material_catalog as catalog
import material_fittings as fit
import material_standards as standards
import mount_editions as editions
import mount_profiles
import mount_followers
import mount_review_views
import mount_parameters
import mount_supports
import mount_parents
import mount_canopy
import mount_roof_kit
import mount_registry
from workspace_common import Problem, encoded, need

SCHEMA = """
CREATE TABLE IF NOT EXISTS material_mount_reviews(
 company TEXT NOT NULL, item TEXT NOT NULL, scope TEXT NOT NULL, revision INTEGER NOT NULL,
 fingerprint TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL,
 PRIMARY KEY(company,item,scope,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
);
-- A shared trial is never a release, a single-door review or a project override.
CREATE TABLE IF NOT EXISTS material_mount_trials(
 company TEXT NOT NULL, item TEXT NOT NULL, family TEXT NOT NULL, revision INTEGER NOT NULL,
 fingerprint TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL,
 PRIMARY KEY(company,item,family,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
);
"""
SCOPES = {"AE-101:left": ("AE-101", "left"), "AE-101:right": ("AE-101", "right"),
          "AE-202": ("AE-202", "both")}
# Geometry references are deliberately separate from the cabinet assignments.
REFERENCES = {"JN-ATT-026", "JN-ATT-027", "JN-ATT-033", "JN-ATT-009-LIGHT", "JN-ATT-009-LIMIT",
              "JN-AE-EYE-BOLT", "JN-AE-HINGE", "JN-AE-HINGE-PLATE", "JN-AE-LOCK-ROD", "AE-REF-EARTH-200"}
RODS = standards.AE_RODS
LOCKS = standards.DOOR_LOCKS


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def linked_inputs(code, link):
    """Only include the cabinet inputs used by this mechanism in its evidence."""
    cfg = {**ae_linkage.DEFAULTS, **link.get("settings", {})}
    fixing = cfg.get("fixing", {})
    if code in LOCKS | RODS:
        drive = {k: cfg[k] for k in sorted(mount_followers.DRIVE_FIELDS | {"lift", "automatic"}) if k in cfg}
        return drive, fixing.get("structure", {}).get("panels", {}).get("lock")
    if code in (hinges.HINGE, hinges.TUBE):
        return cfg["hingeTop"], cfg["hingeBottom"]
    if code == ae_linkage.SEAL:
        return {k: cfg[k] for k in cfg if k.startswith("seal")}
    if code in ae_outfit.CODES.values():
        name = next(k for k, v in ae_outfit.CODES.items() if v == code)
        name = "base" if name == "cover" else name
        section = fixing.get("outfit", {})
        keys = (name, "height", "heightOverride", "sides") if name == "base" else (name, name+"Rear")
        return {k: section.get(k, ae_outfit.DEFAULT.get(k)) for k in keys}
    # Keep other fixing inputs conservative, without linking seal/rod preferences.
    return fixing


def binding_stamp(source, link, scope, versions, saved):
    # Preserve fingerprints on pre-upgrade records without updating history.
    if not link:
        return digest([source, {}, scope])
    used = linked_inputs(source["code"], link)
    original = digest([source, {}, scope])
    canonical = original if used == linked_inputs(source["code"], {}) else digest([source, used, scope])
    if not saved or canonical in saved:
        return canonical
    for v in versions:
        if used == linked_inputs(source["code"], v):
            stamp = digest([source, v, scope])
            if stamp in saved:
                return stamp
    return canonical


def subjects(db, company, offer=None):
    import ae_lifting, ae_wall
    from mount_stud_rule import lifting_registered, wall_registered, lock_brace_registered, lock_brace_review_basis
    lock_brace = lock_brace_registered(db, company)
    unchanged = lock_brace_review_basis(lock_brace)
    double_small = lock_brace_review_basis(lock_brace, double=True)
    wall = wall_registered(db, company)
    lift = lifting_registered(db, company)
    from mount_stud_rule import base_window_registered
    windows = base_window_registered(db, company)
    states = catalog.assignments(db, company)
    rules = fit.latest(db, company)
    usage = standards.latest(db, company)
    info = catalog.catalog(db, company)
    moves = catalog.moved_parts(db, company)
    records = {}
    versions, saved = {}, {}
    if any(k[0].startswith("cabinet-linkage:") for k in rules):
        for ref, value in db.execute("SELECT item,definition FROM material_fitting_rules WHERE company=? "
                                     "AND version=? AND item LIKE 'cabinet-linkage:%' ORDER BY revision DESC",
                                     (company, ae_linkage.VERSION)):
            versions.setdefault(ref, []).append(json.loads(value))
        for ref, scope, stamp in db.execute("SELECT DISTINCT item,scope,fingerprint FROM material_mount_reviews WHERE company=?", (company,)):
            saved.setdefault((ref, scope), set()).add(stamp)
    for row in db.execute("SELECT id,kind,metadata FROM price_catalog WHERE company=? AND archived=0 "
                          "AND kind IN ('accessory','auxiliary')", (company,)):
        key = row["id"]
        item = catalog.describe(dict(json.loads(row["metadata"]), id=key, kind=row["kind"]), states)
        targets = [scope for scope, (model, _) in SCOPES.items() if standards.available(item, model, info)]
        bracket = ae_wall.variant(item, wall)
        if bracket:
            targets = [s for s, (m, _) in SCOPES.items() if info["cabinetIndex"].get(m, {}).get("active")]
        lifting = ae_lifting.eligible(item, lift) and "AE-101" in item.get("targets", [])
        if lifting and info["cabinetIndex"].get("AE-202", {}).get("active"):
            targets = list(dict.fromkeys([*targets, "AE-202"]))
        if (windows and item["code"] in (ae_outfit.CODES["base"], ae_outfit.CODES["cover"])
                and "AE-202" in item["targets"] and "AE-101" in item["targets"]
                and item.get("modelCode") == item["code"] and item.get("version") == windows["modelVersion"]
                and info["cabinetIndex"].get("AE-202", {}).get("active")):
            targets.append("AE-202")
        if offer and offer[0] == key:
            scope = offer[1]
            model = SCOPES[scope][0]
            need(ae_outfit.supports(item, model) and info["cabinetIndex"].get(model, {}).get("active")
                 and not (rules.get((key, item["version"])) or {}).get("revision"),
                 "该柜型或物料版本缺少试装基准。", 409)
            if scope not in targets:
                targets.append(scope)
        if not targets and item["code"] not in REFERENCES:
            continue
        v = item.get("version")
        definition = rules.get((key, v)) or fit.defaults(item, lock_brace) or {}
        # Only a recorded price-library transfer preserves this input. All
        # model, fitting, scope and release evidence must still match exactly.
        move = moves.get(key)
        basis_kind = move[0] if move and move[1] == item["kind"] else item["kind"]
        source = dict(model=v, code=item["code"], asset=item.get("modelCode"), kind=basis_kind,
                      variant=item.get("standardVariant", standards.VARIANTS.get(item.get("specification"))),
                      selectable=item.get("selectable"), fitting=definition, standard=usage.get(key),
                      builtin=fit.AE_PROFILE["version"])
        if bracket:
            source["wallRule"] = wall
        if lifting:
            source["liftingRule"] = lift
        # A previous latch review must not approve a new frame engagement or shifted rod.
        previous = source
        if lock_brace and (item["code"] in ("30102000002", "30104000002") or item["code"] in RODS):
            source["lockBraceRule"] = lock_brace
            if unchanged is not lock_brace:
                # Default fitting definitions also contain the other cabinet's lock edge.
                previous = dict(source, lockBraceRule=unchanged,
                                fitting=rules.get((key, v)) or fit.defaults(item, unchanged) or {})
        cases = {}
        for scope in targets or ["reference"]:
            model = SCOPES.get(scope, ("", ""))[0]
            link = rules.get((ae_linkage.slot(model), ae_linkage.VERSION), {}) if model else {}
            changed = (item["code"] == "30102000002" and model == "AE-202") or (
                lock_brace and lock_brace.get("guide") and
                (item["code"] == "30104000002" or item["code"] in RODS))
            basis = source if changed else previous
            if item["code"] == "30102000002" and model == "AE-202" and double_small is not lock_brace:
                basis = dict(source, lockBraceRule=double_small)
            stamp = binding_stamp(basis, link, scope, versions.get("cabinet-linkage:"+model, ()), saved.get((key, scope)))
            cases[scope] = dict(stamp=stamp, version=v, rule=definition.get("revision", 0),
                                link=link.get("revision", 0), revision=0, history=[])
            if item["code"] == standards.AE_LARGE_LOCK and model:
                cases[scope]["followerReverse"] = link.get("settings", {}).get("reverse", False)
            # An unconfigured solid may start a scope-local panel rule. Do not
            # reinterpret dedicated hardware, references, disabled or saved rules.
            if (model and definition.get("template") == "panel" and not definition.get("revision")
                    and not definition.get("rules") and not definition.get("size") and not definition.get("datum")
                    and not definition.get("placeholder") and item.get("modelFormat") not in ("block", "cylinder")
                    and item.get("selectable") is True
                    and item["code"] not in REFERENCES | LOCKS | RODS | {hinges.HINGE, hinges.TUBE, ae_linkage.SEAL}
                    and not fix.kind(dict(item, modelVersion=v))):
                cases[scope]["newPanel"] = True
            if ae_outfit.supports(item, model) and not definition.get("revision"):
                cases[scope]["template"] = mount_parameters.TEMPLATE
        records[key] = cases
    return records


def index(db, company, offer=None):
    result = subjects(db, company, offer)
    parameter_heads = set()
    for row in db.execute("SELECT * FROM material_mount_reviews WHERE company=? ORDER BY revision DESC", (company,)):
        case = result.get(row["item"], {}).get(row["scope"])
        if not case:
            continue
        case["revision"] = max(case["revision"], row["revision"])
        current = case["stamp"] == row["fingerprint"]
        detail = json.loads(row["detail"])
        # A separate position review must not bury the latest unfinished parameter work.
        stream = (row["item"], row["scope"])
        draft = detail if detail.get("parameterDraft") else detail.get("remainingDraft")
        if current and (draft or detail.get("selected") or detail.get("parameters")):
            if draft:
                entry = dict(draft, revision=row["revision"], created=row["created"])
                if stream not in parameter_heads:
                    case["parameterDraft"] = dict(entry, actor=row["actor"], matches=True)
                if len(case.setdefault("parameterHistory", [])) < 10:
                    case["parameterHistory"].append(entry)
            parameter_heads.add(stream)
        if detail.get("parameterDraft"):
            continue
        if current and "blocked" not in case and not detail.get("kitCheck") and not detail.get("memberCheck") and detail.get("state") != "draft":
            case["blocked"] = detail["state"] in ("issue", "missing", "pending") and "edition" not in detail
        if current and "edition" in detail and "active" not in case:
            case["active"] = detail["edition"]
        if (len(case["history"]) < 30 or (current and ("edition" in detail or "confirmedRelease" in detail
                or "kitCheck" in detail or "memberCheck" in detail or not detail.get("kitChange") and not any(
                    not log.get("kitChange") for log in case["history"])))):
            case["history"].append(dict(detail, actor=row["actor"], created=row["created"],
                                        revision=row["revision"], matches=current))
    for item, scopes in result.items():
        for scope, case in scopes.items():
            for entry in case["history"]:
                if entry.get("parents") and entry["matches"]:
                    entry["matches"] = entry["parents"] == mount_parents.evidence(
                        result, scope, item, mount_parents.host_of(case.get("active")))
    return result


def confirmed_picks(db, company, model, items):
    """A new manual pick can pin an existing release even in an older project."""
    if not items or not db.execute("SELECT 1 FROM sqlite_master WHERE name='material_mount_reviews'").fetchone():
        return
    records = index(db, company)
    for item in items:
        for scope, case in records.get(item["id"], {}).items():
            if SCOPES.get(scope, (None,))[0] != model or not case["history"] or case.get("blocked"):
                continue
            active = case.get("active")
            review = next((log for log in case["history"] if log["matches"] and not log.get("kitChange") and log["state"]!="draft"), {})
            release = next((log for log in case["history"] if log["matches"] and
                            log.get("edition") and log["edition"] == active), None)
            if not release:
                continue
            if any(release.get(k) for k in ("kitChange", "baseChange", "directRelease", "poseChange")):
                # Saving editable geometry publishes an edition, separate from a technical confirmation.
                # Respect a later rejection or explicit return to pending review.
                if (review.get("revision", 0) > release["revision"] and
                        review.get("state") != "confirmed"):
                    continue
                revision = release["revision"]
            else:
                revision = review.get("confirmedRelease")
                if not revision or not review["matches"] or review["state"] != "confirmed":
                    continue
            if active["version"] == item.get("version") and revision == release["revision"]:
                item.setdefault("confirmedMounts", {})[scope] = revision


def target(db, company, data):
    key, scope = data.get("id"), data.get("scope")
    need(isinstance(key, str) and isinstance(scope, str), "请选择物料及柜型。")
    offer = (key, scope) if data.get("tryScope") is True and scope in SCOPES else None
    case = subjects(db, company, offer).get(key, {}).get(scope)
    need(case and case["stamp"] == data.get("stamp"), "物料、规则或适用柜型已变化，请重新读取。", 409)
    return key, scope, case


def dimensions(data):
    dims = data.get("dims")
    need(isinstance(dims, dict) and set(dims) == {"width", "height", "depth"} and
         all(type(n) in (int, float) and 50 <= n <= 5000 for n in dims.values()), "试装尺寸应在 50–5000 mm 之间。")
    return dims


def roof_sheets(db, company, query, roots):
    return review_sheets(db, company, query, roots, True)


def original_files(roots, item, meta):
    import price_library
    from ae_delivery_cad import source_drawings
    try:
        mesh = price_library.asset_path(roots, meta.get("asset"), "mesh")
        if mesh:
            reference = dict(item=item, code=meta["code"], asset=meta["asset"], model=meta.get("version"))
            return source_drawings(dict(referenceLibrary=roots[1].with_suffix(".ae-library"),
                                        assets={item: mesh}), reference)
    except (OSError, KeyError, TypeError, ValueError, AttributeError):
        pass
    return []


def review_sheets(db, company, query, roots, roof_only=False):
    """Resolve just this reviewed assembly's original sheets, never a client-supplied path."""
    data = {k: values[0] for k, values in query.items() if values}
    data["tryScope"] = data.get("tryScope") == "1"
    key, scope, case = target(db, company, data)
    weld, base = ae_outfit.CODES["weld"], ae_outfit.CODES["base"]
    primary = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=? AND archived=0",
                         (company, key)).fetchone()
    need(primary, "未找到该物料。", 404)
    meta = json.loads(primary[0])
    code = meta.get("code", "")
    if roof_only:
        need(scope in SCOPES and case["version"] and code == weld, "请选择焊接式防雨顶。", 404)
    children = {weld: (("顶板", 1), ("固定板", 2)), base: (("焊件 1", 1), ("焊件 2", 1))}.get(code, ())
    entries = {code: (key, meta)}
    for row in db.execute("SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0 "
                          "AND kind IN ('accessory','auxiliary')", (company,)):
        meta = json.loads(row["metadata"])
        if children and meta.get("code") in (code+".01", code+".02") and meta.get("selectable") is False:
            entries[meta["code"]] = (row["id"], meta)
    results, included = [], []
    labels = [("", "总装图" if children else "零件图")]
    labels.extend((f".{i:02}", label) for i, (label, _) in enumerate(children, 1))
    for suffix, label in labels:
        if code+suffix not in entries:
            continue
        item, meta = entries[code+suffix]
        files = original_files(roots, item, meta)
        for dwg, svg, flat in files:
            if data.get("sheet") == dwg.stem:
                return svg.read_bytes()
            results.append(dict(id=dwg.stem, title=("展开图" if not suffix else label+"展开图") if flat else label))
        # Quantities come from the two V1 fabrication drawings.
        # These are reference children of the assembly, never additional bill/price rows.
        if not suffix and files and meta.get("version") == 1:
            for i, (_, quantity) in enumerate(children, 1):
                sub = f".{i:02}"
                if code+sub in entries:
                    child = entries[code+sub][1]
                    if child.get("version") == 1 and child.get("name"):
                        included.append(dict(name=child["name"], quantity=quantity))
        # A replaced assembly must never pick up the previous drawing set by code alone.
        if not suffix and not files:
            break
    need("sheet" not in data, "原图不可用，请刷新后核对。", 404)
    return dict(sheets=results, included=included)


def has_rule(row, scope, spec):
    """Only independently positioned items can receive a technical verdict."""
    rule = row.get("fitting") or {}
    if fix.kind(row) or any(hinges.owned(row, code) for code in (hinges.HINGE, hinges.TUBE, *RODS)):
        return True
    if (row["code"] == ae_linkage.SEAL and row.get("modelCode") == "JN-AE-DOUBLE-SEAL" and
            row.get("modelVersion") == 1 and not rule.get("revision")):
        return spec["model"] == "AE-202"
    positions = rule.get("rules", {})
    position = positions.get(scope, positions.get(spec["model"], {}))
    if not (rule.get("size") and position.get("enabled")):
        return False
    for dimension in ("width", "height", "depth"):
        name = dimension.capitalize()
        if not (position.get("min"+name) or 0) <= spec[dimension] <= (position.get("max"+name) or 10000):
            return False
    return True


def build(db, company, key, scope, dims, correction=None, *, proposed=False, sample_parent=None, covers=None,
          surface_parent=None, matched=False, quick=None, parent_defaults=None):
    """Resolve the selected SKU and its real parent/mating parts through the normal calculation."""
    need(scope in SCOPES, "候选模型尚未绑定 AE 装配规则。")
    model, hand = SCOPES[scope]
    info, items = catalog.catalog(db, company), standards.inventory(db, company)
    if matched:
        from mount_stud_rule import base_window_registered
        ae_outfit.prepare_plinth(items, model, base_window_registered(db, company))
    if proposed:
        ae_outfit.prepare_trial(items, info, key, model)
    item = items.get(key)
    need(item and item.get("version"), "参考件或未绑定模型的物料不能确认独立装配。")
    code = item["code"]
    material = item.get("standardVariant") or standards.VARIANTS.get(item.get("specification")) or "steel"
    spec = standards.parameters(info, dict(dims, model=model, hinge=hand, material=material, thickness=1.5, baseHeight=0))
    import ae_lifting
    from mount_stud_rule import lifting_registered
    lift = ae_lifting.resolve(lifting_registered(db, company), spec["depth"]) if code in (fix.RING, fix.PLATE) else None
    import ae_wall
    from mount_stud_rule import wall_registered
    wall = wall_registered(db, company) if code in fix.WALL else None
    ae_wall.prepare(items, model, wall)
    ae_lifting.prepare(items, model, lift)
    base = bom.calculate(info, items, spec, 1, {})
    rows = {r["id"]: r for r in base["rows"] if not r["depth"]}
    steps = []

    def find(article):
        matches = [k for k, v in items.items() if v["code"] == article and bom.compatible(v, spec, info)]
        need(len(matches) == 1, "请核对配套物料 " + article + " 的材质和柜型。")
        return matches[0]

    def add(k, qty=1):
        if k not in rows and not any(a["type"] == "add" and a["id"] == k for a in steps):
            steps.append(dict(type="add", id=k, qty=qty))

    policy = editions.current(db, company)
    host = mount_parents.host_of(correction)
    if sample_parent:
        # The selected child is being lifted off the previous support. Do not
        # test its old door holes against the trial parent.
        if code == ae_outfit.CODES["weld"]:
            correction = mount_canopy.native(correction)
        else:
            seed = correction.get("baseRule") if correction and correction["number"] == 0 else None
            correction = dict(number=0, inTransit=True, version=item["version"], moves={}, count=1)
            if seed:
                correction["baseRule"] = seed
    # Resolve every actual ancestor in the temporary trial only. Never add
    # parts while composing a customer/project BOM.
    import mount_surfaces
    path = mount_surfaces.dependencies(db, company, key, scope, correction, policy, sample_parent or surface_parent)
    for parent, link in path:
        parent_item = items.get(parent)
        need(parent_item and bom.compatible(parent_item, spec, info), "父部件不适用当前柜型或材质。")
        if parent_item["code"] in (ae_outfit.CODES["weld"], ae_outfit.CODES["slope"]):
            steps.extend(dict(type="remove", id=k) for k, r in rows.items() if r["code"] == fix.RING)
        add(parent, link["count"])
    mode, choice = quick or (None, None)
    if mode == "tube":
        # The shared joint supplies the tube. Adding a second purchased tube
        # here would disable the joint and force the 25 mm procurement model.
        key = next((k for k, row in rows.items() if row["code"] == hinges.HINGE), None)
        need(key, "该柜型缺少铰链主件。")
    elif code in LOCKS | RODS:
        wanted = find(standards.AE_LARGE_LOCK) if code in RODS else key
        old = next((k for k, r in rows.items() if r["code"] in LOCKS), None)
        if old and old != wanted:
            # One replacement represents the whole lock set, including both
            # MS813 instances. Followers are recomputed from the new parent.
            qty = 2 if items[wanted]["code"] == "30102000002" and (
                model == "AE-202" or spec["height"] - standards.LOCK_POLICY["doorDeduction"]
                >= standards.LOCK_POLICY["singlePairAt"]) else 1
            steps.append(dict(type="replace", id=old, target=wanted, qty=qty))
        else:
            add(wanted)
    elif code in inner.POSTS:
        add(find(inner.CODES["leaf"]))
    elif code in (fix.PLATE, fix.RING):
        add(key if code == fix.RING else find(fix.RING), lift["quantity"] if lift else 2)
    else:
        if code in (ae_outfit.CODES["weld"], ae_outfit.CODES["slope"]):
            steps.extend(dict(type="remove", id=k) for k, r in rows.items() if r["code"] == fix.RING)
        if code == ae_outfit.CODES["cover"]:
            add(find(ae_outfit.CODES["base"]))
        qty = 4 if code in fix.WALL else 2 if code == ae_linkage.SEAL else 1
        if code == hinges.TUBE:
            qty = next((r["perUnit"] for r in rows.values() if r["code"] == hinges.HINGE), 1)
        add(key, host["count"] if host and host["mode"] == "each" else qty)
    if covers and covers["seats"]:
        need(code == ae_outfit.CODES["base"] and find(ae_outfit.CODES["cover"]) == covers["id"],
             "底座盖板不适用于当前规格。")
        add(covers["id"], len(covers["seats"]))
        correction = dict(correction, _trialWindows=dict(seats=covers["seats"], rule=covers["rule"]))
    policy.pop(editions.key_of(scope, key), None)
    fixing = None
    kwargs = {}
    if mode in ("wall", "face", "tube", "inner", "cover", "plinth"):
        # Overriding one setting must preserve the catalogue's other datums
        # and installed hinge seats, as in the normal sales_trial path.
        defaults = ae_linkage.defaults(fit.latest(db, company), model)["settings"]
        fixing = fix.trial_settings(defaults.get("fixing"))
        kwargs["hinge_settings"] = {**{k: defaults[k] for k in hinges.ENDS}, "sides": "installed"}
    if matched and code in (ae_outfit.CODES["base"], ae_outfit.CODES["cover"]):
        # Mirror syncPlinth: [] denotes a solid base. Missing windows is a
        # legacy four-cut model; a selected cover reserves a single real cut.
        rule = base_window_registered(db, company)
        cuts = []
        if fixing is None:
            fixing = fix.trial_settings()
        outfit = fixing["outfit"]
        size = choice if mode == "plinth" else "standard"
        if code == ae_outfit.CODES["cover"]:
            parent = find(ae_outfit.CODES["base"])
            preference = (parent_defaults or {}).get(parent, {}).get("quick", {}).get(scope)
            if preference and preference["kind"] == "plinth":
                size = preference["value"]
        outfit.pop("baseDepth", None)
        outfit.update(ae_outfit.base_size_choice(size))
        height = outfit["height"]
        if code == ae_outfit.CODES["cover"]:
            side = choice if mode == "cover" else rule["sides"][0]
            width, length, *_ = ae_outfit.shape("base", spec["width"], spec["depth"], height)
            if side in ("left", "right"):
                width = outfit.get("baseDepth", {}).get("depth", length)
            cuts.append(dict(side=side, u=width/2, v=height/2,
                             width=rule["width"], height=rule["height"]))
        outfit.update(windows=cuts, base=dict(ae_outfit.DEFAULT["base"]))
    if mode == "box":
        definition = fit.latest(db, company).get((key, item["version"])) or fit.defaults(item)
        rule = dict(definition["rules"][scope], face=choice)
        kwargs["project_parts"] = [dict(id=key, code=code, version=item["version"], perUnit=1,
                                        fitOverrides={scope: [rule]})]
    elif mode == "wall":
        fixing["wallDirection"] = choice
    elif mode == "face":
        zone = fix.ae_interior.limits(spec, {}, spec["thickness"])["left"]
        position = fix.ae_interior.default_position(code, 0, zone["clear"])
        fixing["interior"] = {**fixing.get("interior", {}), code: [dict(position, face=choice)]}
    elif mode == "inner":
        from mount_stud_rule import inner_registered
        post = inner_registered(db, company)
        fixing["innerDoor"] = dict(inner.joint_config(fixing.get("innerDoor") or inner.DEFAULT, post), hand=hand,
                                   recess=choice - post["doorFaceGap"] + post["recess"])
    elif mode == "tube":
        kwargs["hinge_settings"]["tubeLength"] = float(choice)
    sheet = bom.compose(db, company, "", "mount-review", 0, dict(units=1, spec=spec, steps=steps),
                        None, False, sales_trial=fixing is None, fixing_settings=fixing, mount_policy=policy, **kwargs,
                        mount_trial=(key, correction) if correction else None,
                        trial_item=key if proposed else None, ensure_trial_parts=True, lifting_trial=bool(matched or lift or wall))
    actual = next((r for r in sheet["rows"] if r["id"] == key and not r["depth"]), None)
    need(actual, "当前规格未带入该物料，请核对配套件和选用条件。")
    need(has_rule(actual, scope, spec), "当前柜型及尺寸下没有启用的安装位置，请核对适用范围。")
    if mode == "box":
        # Some document boxes have no fastening adapter. Pass the same per-door
        # setting on the preview row without changing the price definition.
        definition = actual["fitting"]
        actual["fitting"] = dict(definition, rules={**definition["rules"], scope: rule})
    # No price fields or temporary edit history belong to a technical review.
    kept = {k: sheet[k] for k in ("spec", "rows", "linkage", "fixingPlan", "hingePlan", "structurePlan",
                                  "lockPlan", "lockBraceRule", "warnings", "units") if k in sheet}
    # Keep review-only dimensions outside the production plan and its approval token.
    if actual["code"] == ae_outfit.CODES["weld"]:
        kept["reviewPlate"] = ae_outfit.review_plate(sheet, key)
    else:
        kept["reviewView"] = mount_review_views.describe(sheet, actual)
    return bom.visible(kept, False)


def prepare(db, company, data):
    """Read an unassigned case without publishing it to the directory or the BOM."""
    key, scope = data.get("id"), data.get("scope")
    need(isinstance(key, str) and isinstance(scope, str) and scope in SCOPES, "请选择试装柜型。")
    case = index(db, company, (key, scope)).get(key, {}).get(scope)
    need(case, "物料已变化，请重新读取。", 409)
    state = catalog.assignments(db, company).get(key, {})
    need(state.get("version", 0) == data.get("managementVersion"), "物料范围已更新，请重新读取。", 409)
    model = SCOPES[scope][0]
    return dict(entry=case, assigned=scope in subjects(db, company).get(key, {}),
                model=model, targets=state.get("targets", []))


def scope_change(db, company, key, model):
    items = catalog.directory.read_items(db, company)
    members = catalog.directory.group_members(items, [key])
    old = {t for member in members for t in items[member]["targets"]}
    info = catalog.catalog(db, company)
    family = info["cabinetIndex"][model]["parent"]
    need("*" not in old, "请先在物料库指定具体柜型，保留原有通用范围。", 409)
    if family not in old:
        return dict(action="scope", ids=[key], mode="append", targets=[model])
    # Keep all existing children of a historic family selection.
    targets = set(old)
    targets.remove(family)
    targets.update(k for k, m in info["cabinetIndex"].items() if m["parent"] == family and m["active"])
    targets.add(model)
    return dict(action="scope", ids=[key], mode="replace", targets=sorted(targets))


def parameter_set(db, company, key, scope, case, data):
    if "parameters" in data:
        need(case.get("template") and data.get("tryScope") is True, "该物料尚无可编辑的参数模板。")
        params = mount_parameters.validate(data["parameters"], case["template"])
        if params["excludes"]:
            inventory = standards.inventory(db, company)
            need(all(i in inventory and i != key for i in params["excludes"]), "互斥物料已变化，请重新选择。")
        return params
    if not case.get("template"):
        return None
    restore = data.get("restore")
    if restore == 1:
        return None
    for name, _, stamp, edition in editions.releases(db, company):
        if name == editions.key_of(scope, key) and stamp == case["stamp"] and (not restore or restore == edition["number"]):
            return edition.get("parameters")
    need(not restore, "原版规则已变化，请刷新后重试。", 409)


def parameter_check(db, company, data, state):
    key, scope, case = data["id"], data["scope"], state["entry"]
    need(data.get("revision") == case["revision"], "本条规则已有新版本，请重新读取。", 409)
    need("parameters" in data and case.get("template"), "请选择可编辑的参数规则。")
    params = parameter_set(db, company, key, scope, case, data)
    samples = data.get("samples")
    need(isinstance(samples, list) and 1 <= len(samples) <= 12, "请提供 1–12 个试装规格。")
    dims = [dimensions(dict(dims=d)) for d in samples]
    need(len({tuple(d[k] for k in ("width", "height", "depth")) for d in dims}) == len(dims),
         "核对列表中有重复规格，请调整。")
    moves = data.get("moves")
    row = dict(modelVersion=case["version"], perUnit=1, code=ae_outfit.CODES["weld"])
    check_moves(row, moves, case)
    need(not moves or moves["0"][2:5] == [0, 0, 0] and moves["0"][5] in (0, 2), "参数化防雨顶须贴合柜顶，请核对方向。")
    preview = data.get("previewOnly") is True
    if preview:
        need(not data.get("selected"), "试装预览不能指定生效项。")
        correction = dict(parameters=params, moves=moves, version=case["version"], count=1, number=0)
        selected, remaining = [], False
    else:
        correction, selected, remaining = mount_parameters.merge_selection(case, data.get("selected"), params, moves)
    source = data.get("inherit")
    previous = case.get("active") or {}
    inherited = {k: v for k, v in previous.get("inherited", {}).items()
                 if k not in selected and k in correction.get("fieldVersions", {})}
    if source is not None:
        other = {"AE-101:left":"AE-101:right", "AE-101:right":"AE-101:left"}.get(scope)
        sibling = index(db, company).get(key, {}).get(other, {})
        origin = sibling.get("active") or {}
        need(not preview and other and state["assigned"] and not sibling.get("blocked")
             and not origin.get("placement") and not origin.get("sites")
             and source == dict(scope=other, stamp=sibling.get("stamp"), revision=sibling.get("revision"))
             and origin.get("version") == case["version"], "另一门向已变化，请重新读取。", 409)
        local = previous.get("fieldVersions", {})
        # An earlier editor may have set the span/anchor directly instead of named edges.
        protected = {edge for edges, _, *fields in mount_parameters.AXES
                     if any(field in local for field in fields) for edge in edges}
        need(not previous.get("sites") and set(selected) <= {"direction", *mount_parameters.EDGE_NAMES}
             and all(k not in protected and k in origin.get("fieldVersions", {}) and k not in origin.get("inherited", {})
                     and (k not in local or k in previous.get("inherited", {})) for k in selected),
             "不能覆盖独立门向的参数。")
        witness, _, _ = mount_parameters.merge_selection(case, selected,
            origin.get("parameters") or case["template"]["defaults"], origin["moves"])
        need(witness == correction, "共享参数与来源不符。")
        inherited.update({k: dict(scope=other, number=origin["number"], field=origin["fieldVersions"][k])
                          for k in selected})
    if inherited:
        correction["inherited"] = inherited
    mount_roof_kit.inherit(correction, previous)
    mount_profiles.preserve(correction, previous)
    moves = correction["moves"]
    effective = correction.get("parameters")
    results = []
    for d in dims:
        result = dict(dims=d)
        try:
            editions.validate(row, scope, moves, dict(spec=d))
            sheet = build(db, company, key, scope, d, correction, proposed=True)
            issues = ae_outfit.installation_check(sheet, key)
            p = next((p for p in sheet.get("fixingPlan", {}).get("outfit", {}).get("parts", []) if p["item"] == key), None)
            if p:
                result.update({k:p[k] for k in ("width","height","depth","pitchX","pitchY","front","points")})
                if sheet.get("reviewPlate"):
                    result["clearance"] = sheet["reviewPlate"]["clearance"]
                if "left" in p:
                    dx, dy = moves.get("0", [0, 0])[:2]
                    x, y = p["left"]+dx, p["front"]+dy
                    # A measured setback, not an assumed engineering tolerance.
                    edges = (-x, x+p["width"]-d["width"], -y, y+p["depth"]-d["depth"])
                    result["edges"] = [ae_outfit.mm(n) for n in edges]
                if p.get("warning"):
                    issues.append(p["warning"])
            result["issues"] = list(dict.fromkeys(issues))
        except Problem as exc:
            if exc.status != 422:
                raise
            result["issues"] = [exc.message]
        results.append(result)
    plan = None
    if not state["assigned"]:
        plan = catalog.plan(db, company, scope_change(db, company, key, state["model"]), False)
    # Bind the explicit selection, source draft, effective values and reports to this revision.
    signature = digest([key, scope, data["stamp"], case["revision"], selected, params, data["moves"],
                        correction, results, state["targets"], plan and plan["check"]])
    missing = mount_parameters.uncovered(case["template"], effective, dims) if effective else []
    return dict(results=results, missing=missing, check="" if preview else signature, change=bool(plan), scopePlan=plan,
                candidate=correction, selected=selected, remaining=remaining)


def save_parameters(db, company, data, actor, now):
    # Independent drafts share the revision lock, but never change the existing technical verdict.
    need(db.in_transaction and data.get("tryScope") is True and "parameters" in data, "请从参数编辑页保存。")
    key, scope, _ = target(db, company, data)
    prepared = prepare(db, company, data)
    case = prepared["entry"]
    need(data.get("state") == "draft" or "roofTop" not in case.get("active", {}),
         "当前位置使用自定义安装面，请先切回顶板外侧再发布顶板专用参数。")
    need(type(data.get("revision")) is int and data["revision"] == case["revision"], "参数已更新，请重新读取。", 409)
    params = parameter_set(db, company, key, scope, case, data)
    moves, note, state = data.get("moves"), data.get("note"), data.get("state")
    check_moves(dict(modelVersion=case["version"], perUnit=1), moves, case)
    need(not moves or moves["0"][2:5] == [0, 0, 0] and moves["0"][5] in (0, 2), "请保持贴顶，只能平移或前后调转。")
    need(state in ("draft","confirmed") and isinstance(note, str) and len(note) <= 600, "请检查规则状态和依据。")
    samples = data.get("samples")
    need(isinstance(samples, list) and 1 <= len(samples) <= 12, "请保留 1–12 个规格。")
    revision = case["revision"] + 1
    detail = dict(state=state, moves=moves, note=note.strip(), dims=dimensions(data),
                  samples=[dimensions(dict(dims=d)) for d in samples], parameters=params,
                  version=case["version"], rule=case["rule"], link=case["link"])
    if state == "draft":
        detail["parameterDraft"] = True
    else:
        need(not data.get("previewOnly"), "试装预览不可直接生效。")
        need(data.get("acknowledged") is True and note.strip(), "请填写参数依据并确认本次规则变更。")
        need(len(samples) >= 2 and detail["dims"] in samples, "请核对当前尺寸和至少一个其他规格。")
        verified = parameter_check(db, company, data, prepared)
        need(verified["check"] == data.get("check"), "规则或核对结果已变化，请重新核对。", 409)
        need(all(not r["issues"] for r in verified["results"]), "请先处理选定规格的装配异常。")
        need(not verified["missing"], "请补齐分段核对规格。" + " · ".join(verified["missing"]))
        if verified["change"]:
            need(data.get("syncScope") is True, "请确认同步新增适用柜型。")
            request = scope_change(db, company, key, prepared["model"])
            batch = catalog.apply(db, company, dict(request, check=verified["scopePlan"]["check"]), False, actor, now)
            detail["scopeBatch"] = batch["id"]
            target(db, company, dict(data, tryScope=False))
        edition = verified["candidate"]
        # Keep unselected edits in a separate draft, never in the released pose or BOM.
        if verified["remaining"]:
            detail["remainingDraft"] = dict(detail, parameterDraft=True, state="draft", note="")
            detail["remainingDraft"].pop("scopeBatch", None)
        detail.pop("parameters")
        if "parameters" in edition:
            detail["parameters"] = edition["parameters"]
        detail.update(state="pending", parameterRelease=True, edition=edition, moves=edition["moves"], selected=verified["selected"])
        detail["checkedSizes"] = verified["results"]
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company, key, scope, revision, case["stamp"], actor, now, encoded(detail)))
    return dict(detail, actor=actor, created=now, revision=revision, matches=True)


def trial(db, company, data, roots=None):
    if data.get("operation") == "roofStandard":
        import mount_roof_standard
        return mount_roof_standard.review(db, company, data, roots)
    if data.get("operation") == "profile":
        return mount_profiles.review(db, company, data)
    if data.get("operation") == "matchPreview":
        import mount_match
        return mount_match.preview(db, company, data)
    if data.get("operation") == "libraryAudit":
        import mount_audit
        return mount_audit.report(db, company, data, roots)
    if data.get("operation") == "followers":
        return mount_followers.review(db, company, data)
    if data.get("operation") == "surface":
        import mount_surfaces
        return mount_surfaces.review(db, company, data, roots)
    if data.get("operation") == "baseRule":
        import mount_base_rule
        return mount_base_rule.review(db,company,data,roots)
    if data.get("operation") == "roofKit":
        return mount_roof_kit.review(db, company, data, roots)
    if data.get("operation") == "prepare":
        return prepare(db, company, data)
    key, scope, case = target(db, company, data)
    dims = dimensions(data)
    proposed = data.get("tryScope") is True
    if proposed:
        state = prepare(db, company, data)
    if data.get("operation") == "parameterCheck":
        need(proposed and "parameters" in data, "请先选择参数化规则。")
        return parameter_check(db, company, data, state)
    params = parameter_set(db, company, key, scope, case, data)
    base = dict(parameters=params, moves={}, version=case["version"], count=1, number=0) if params else None
    versions = mount_supports.published(db, company, key, scope, case) if not proposed else {}
    restore = data.get("restore")
    need(restore is None or type(restore) is int and (restore == 1 or restore in versions or params),
         "请重新选择本模型的历史版本。", 409)
    active = versions.get(restore or max(versions, default=1))
    if active and (active.get("sites") or active.get("followers") or active.get("profile")) and not params:
        base = active
    if base is not None and base is not active:
        mount_profiles.preserve(base, active)
        mount_roof_kit.inherit(base, state["entry"].get("active") if proposed else active)
    placed = active if active and (active.get("placement") or "windowRule" in active) else None
    request = mount_parents.sample(data)
    need(not request or (not proposed and roots and data.get("placementTools")), "请在装配规则库试装父部件。")
    if case.get("template") and not proposed and data.get("placementTools"):
        # Keep the published direction, dimensions and part revision together.
        # A transient correction is still previewed without changing the release.
        if request:
            base = mount_canopy.native(active)
        elif not params and active and not placed and (data.get("previewMoves") == active["moves"] or "previewMoves" not in data):
            base = active
    if request:
        placed = None

    initialize = case.get("newPanel") and not placed and not proposed and data.get("placementTools")
    if initialize:
        need(not restore and not data.get("previewMoves"), "请先选择安装位置。")
        base = mount_supports.first_panel(db, company, key, scope, case, roots)

    def with_tools(result):
        if data.get("placementTools"):
            result["boards"] = mount_registry.trial_boards(result)
        if roots and data.get("placementTools") and not proposed:
            offer = mount_supports.tools(result, key, roots, request)
            if offer:
                result["support"] = offer
        return result
    try:
        sheet = build(db, company, key, scope, dims, placed or base, proposed=proposed, sample_parent=request)
        if mount_parents.host_of(placed):
            result = mount_supports.row_of(sheet, key).get("mountLink", {})
            need(result.get("instances") and not result.get("issue"), result.get("issue") or "父部件基准缺失。")
        if (initialize or request or "previewMoves" not in data or placed and not data["previewMoves"] or
                base is not None and base is active and data["previewMoves"] == active["moves"]):
            return with_tools(sheet)
    except Problem as exc:
        if not (roots and data.get("placementTools") and not restore and mount_parents.host_of(placed)):
            raise
        # Repair is a labelled catalog preview only. Never substitute this pose
        # into a project, a historical release or a technical confirmation.
        baseline = mount_canopy.native(placed) if case.get("template") else None
        if case.get("newPanel"):
            baseline = mount_supports.first_panel(db, company, key, scope, case, roots)
        sheet = build(db, company, key, scope, dims, baseline)
        sheet["repair"] = exc.message
        return with_tools(sheet)
    need(not placed, "请在安装位置中调整偏移。")
    row = next(r for r in sheet["rows"] if r["id"] == key and not r["depth"])
    moves = data["previewMoves"]
    check_moves(row, moves, case)
    editions.validate(row, scope, moves, sheet)
    correction = dict(moves=moves, version=case["version"], count=int(row["perUnit"]), number=0)
    if params:
        correction["parameters"] = params
    if active and active.get("followers"):
        correction["followers"] = active["followers"]
    mount_profiles.preserve(correction, state["entry"].get("active") if proposed else active)
    mount_roof_kit.inherit(correction, state["entry"].get("active") if proposed else active)
    result = build(db, company, key, scope, dims, correction, proposed=proposed)
    if proposed:
        result["trialIssues"] = ae_outfit.installation_check(result, key)
        if data.get("publishPreview"):
            need(data.get("revision") == state["entry"]["revision"], "这条试装已有更新，请重新读取。", 409)
            if not state["assigned"]:
                request = scope_change(db, company, key, state["model"])
                result["scopePlan"] = catalog.plan(db, company, request, False)
            result["trialCheck"] = digest([data["stamp"], data["revision"], dims, moves, result])
    return with_tools(result)


def check_moves(row, moves, case):
    need(isinstance(moves, dict) and len(moves) <= 12, "校正数量无效。")
    need(row.get("modelVersion") and row.get("modelVersion") == case["version"], "请先核对模型版本。")
    need(row["perUnit"] <= 12 and row["perUnit"] == int(row["perUnit"]) and row["perUnit"] > 0,
         "请先核对试装数量。")
    allowed = {str(i) for i in range(int(row["perUnit"]))}
    for i, values in moves.items():
        need(i in allowed and isinstance(values, list) and len(values) == 6 and all(
            type(v) in (float, int) and -5000 <= v <= 5000 and math.isfinite(v) for v in values[:3])
            and all(type(v) is int and 0 <= v < 4 for v in values[3:]), "请核对位置偏移及旋转角度。")


def save(db, company, data, actor, now, roots=None):
    if data.get("operation") == "roofStandard":
        import mount_roof_standard
        return mount_roof_standard.review(db, company, data, roots, actor, now)
    if data.get("operation") == "profile":
        return mount_profiles.review(db, company, data, actor, now)
    if data.get("operation") == "followers":
        return mount_followers.review(db, company, data, actor, now)
    if data.get("operation") == "surface":
        import mount_surfaces
        return mount_surfaces.review(db, company, data, roots, actor, now)
    if data.get("operation") == "baseRule":
        import mount_base_rule
        return mount_base_rule.review(db,company,data,roots,actor,now)
    if data.get("operation") == "roofKit":
        return mount_roof_kit.review(db, company, data, roots, actor, now)
    if data.get("operation") == "place":
        return mount_supports.save(db, company, data, actor, now, roots)
    need("placement" not in data, "请在安装位置内保存。")
    if data.get("operation") == "parameters":
        return save_parameters(db, company, data, actor, now)
    need("parameters" not in data, "请在安装规则中保存。")
    key, scope, case = target(db, company, data)
    proposed = data.get("tryScope") is True
    batch = None
    publish_pose = data.get("operation") == "releasePose"
    confirming = "confirmRelease" in data
    if publish_pose:
        need(not proposed and not confirming and data.get("state") == "confirmed" and
             not case.get("newPanel") and not case.get("template") and "restore" not in data,
             "请在当前安装位置保存校正。")
    if confirming:
        need(not proposed and data.get("state") == "confirmed" and case.get("template") and
             type(data["confirmRelease"]) is int and data.get("restore") is None,
             "请在生效规则中确认当前版本。")
    if proposed:
        need(db.in_transaction and data.get("state") in ("draft", "confirmed"), "请先保存试装或预览柜型规则。")
        state = prepare(db, company, data)
        if data["state"] == "confirmed":
            check = trial(db, company, dict(data, operation=None, previewMoves=data.get("moves"), publishPreview=True))
            need(check["trialCheck"] == data.get("trialCheck"), "试装或适用范围已变化，请重新预览。", 409)
            need(not check["trialIssues"], "请先处理装配异常。" + " · ".join(check["trialIssues"]))
            if not state["assigned"]:
                change = scope_change(db, company, key, state["model"])
                batch = catalog.apply(db, company, dict(change, check=check["scopePlan"]["check"]), False, actor, now)
            target(db, company, dict(data, tryScope=False))
    last = db.execute("SELECT MAX(revision) FROM material_mount_reviews WHERE company=? AND item=? AND scope=?",
                      (company, key, scope)).fetchone()[0] or 0
    need(type(data.get("revision")) is int and data["revision"] == last, "同事已更新本条核对，请重新读取。", 409)
    state, note = data.get("state"), data.get("note")
    if state == "confirmed":
        from mount_stud_rule import lifting_registered
        from mount_stud_rule import wall_registered
        if wall_registered(db, company):
            record = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?", (company, key)).fetchone()
            need(not record or json.loads(record[0]).get("code") not in fix.WALL,
                 "壁挂件仍在试装，紧固、密封与承载能力待核。", 409)
        if lifting_registered(db, company):
            target_row = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?", (company,key)).fetchone()
            need(not target_row or json.loads(target_row[0]).get("code") not in (fix.RING, fix.PLATE),
                 "吊环孔位、M12 锁紧螺母及吊装承载能力待核，暂不能确认。", 409)
    need(state in ("confirmed", "issue", "missing", "draft", "pending"), "核对状态无效。")
    need(isinstance(note, str) and len(note) <= 600, "备注请控制在 600 字内。")
    need(note.strip() or state not in ("issue", "missing"), "请记录需要修改或补充的内容。")
    dims = dimensions(data)
    moves = data.get("moves")
    need(isinstance(moves, dict) and len(moves) <= 12, "校正数量无效。")
    if state in ("confirmed", "draft") or moves:
        existing = None
        if case.get("newPanel"):
            known = mount_supports.published(db, company, key, scope, case)
            existing = known.get(max(known, default=0))
            need(existing and existing.get("placement") and not moves, "请先保存安装位置。")
            need(data.get("restore") != 1, "该配件没有初始装配位置。")
        sheet = build(db, company, key, scope, dims, existing, proposed=proposed)
        row = next(r for r in sheet["rows"] if r["id"] == key and not r["depth"])
        check_moves(row, moves, case)
    revision = last + 1
    detail = dict(state=state, note=note.strip(), dims=dims, moves=moves, version=case["version"],
                  rule=case["rule"], link=case["link"])
    if batch:
        detail["scopeBatch"] = batch["id"]
    if state == "confirmed":
        if not proposed and scope == "AE-202" and row["code"] == ae_outfit.CODES["weld"]:
            checked = trial(db, company, dict(data, operation=None, publishPreview=False, tryScope=False, previewMoves=moves))
            faults = ae_outfit.installation_check(checked, key)
            need(not faults, "请先处理装配异常。" + " · ".join(faults))
        # Drafts, issue reports and pre-edition review history are not releases.
        releases = [(rev, v) for k, rev, stamp, v in editions.releases(db, company)
                    if k == editions.key_of(scope, key) and stamp == case["stamp"]]
        published = {v["number"]: v for _, v in releases}
        active = published.get(max(published, default=1), {"number": 1, "moves": {}})
        need("plinth" not in active and row["code"] != ae_outfit.CODES["base"],
             "请使用底座规则编辑器核对并保存新版本。",409)
        restore = data.get("restore")
        clean = {i: a for i, a in moves.items() if any(a)}
        if restore is not None:
            need(type(restore) is int and (restore == 1 or restore in published) and
                 clean == published.get(restore, {"moves": {}})["moves"], "请重新选择本模型的历史版本。", 409)
        if restore and any(v.get("sites") or v.get("placement") or "windowRule" in v for v in (active, published.get(restore, {}))):
            return mount_supports.restore(db, company, key, scope, case, last, actor, now, dims, published, restore, roots)
        need("roofTop" not in active, "新安装面尚无独立孔位依据，可保存位置，不能确认原顶板孔位。")
        host = mount_parents.host_of(active)
        if host:
            checked = build(db, company, key, scope, dims, active)
            mount_supports.validate(checked, key, active["placement"])
            actual = mount_supports.tools(checked, key, roots)
            need(actual and actual["token"] == data.get("supportToken"), "父部件基准已变化，请重新试装。", 409)
            detail["parents"] = mount_parents.evidence(index(db, company), scope, key, host)
            need(detail["parents"], "请先补齐父部件。")
        need(not active.get("placement") or not clean, "请在安装位置中调整偏移。")
        params = published.get(restore, {}).get("parameters") if restore else active.get("parameters")
        need(not active.get("sites") or restore, "安装面已变更，请在安装位置中调整，原孔位不能沿用确认。")
        if confirming:
            # A review points at the immutable release used by project selection.
            # Never promote a draft, change the pose or manufacture a new edition.
            parent_release = active.get("roofKit", {}).get("parentRelease")
            need(releases and data["confirmRelease"] in (releases[0][0], parent_release)
                 and data["confirmRelease"] > 0 and releases[0][1] == active
                 and not active.get("placement") and moves == clean == active["moves"],
                 "生效规则已变化，请刷新后重新确认。", 409)
            detail["confirmedRelease"] = data["confirmRelease"]
        if params or confirming:
            preview = trial(db, company, dict(data, operation=None, publishPreview=False, previewMoves=moves))
            need(not ae_outfit.installation_check(preview, key), "当前参数规则存在装配异常，请重新核对。")
        if (active["moves"] != clean or params != active.get("parameters") or
                restore and any(published.get(restore, {}).get(k) != active.get(k) for k in ("roofKit", "followers", "profile"))):
            editions.validate(row, scope, clean, sheet)
            detail["edition"] = dict(number=active["number"]+1, moves=clean, version=case["version"],
                                     count=int(row["perUnit"]), **({"restore": restore} if restore else {}))
            if params:
                detail["edition"]["parameters"] = params
            # A rollback restores that edition's evidence. A position change invalidates
            # only the individual pose fields it actually replaces.
            source = published.get(restore, {}) if restore else active
            if source.get("followers"):
                detail["edition"]["followers"] = source["followers"]
            mount_roof_kit.inherit(detail["edition"], source)
            mount_profiles.preserve(detail["edition"], source)
            if "fieldVersions" in source:
                before = source["moves"].get("0", editions.ZERO)
                after = clean.get("0", editions.ZERO)
                detail["edition"]["fieldVersions"] = {
                    k: v for k, v in source["fieldVersions"].items()
                    if mount_parameters.pose_kept(k, before, after)}
                kept = {k: v for k, v in source.get("inherited", {}).items()
                        if k in detail["edition"]["fieldVersions"]}
                if kept:
                    detail["edition"]["inherited"] = kept
            if row.get("fitting"):
                detail["edition"]["baseRule"] = row["fitting"]
            candidate = build(db, company, key, scope, dims, detail["edition"])
            if source.get("followers"):
                issue = mount_followers.check(candidate, key)
                need(not issue, issue)
            if restore and (active.get("followers") or source.get("followers")):
                detail.update(state="pending", followerChange=True, directRelease=True)
            added = [w for w in candidate.get("warnings", []) if w not in sheet.get("warnings", [])]
            need(not added, "校正后需要复核，可先保存校正。" + " · ".join(added[:2]))
        if publish_pose:
            need(detail.get("edition"), "位置未变化。")
            detail.update(state="pending", poseChange=True)
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company, key, scope, revision, case["stamp"], actor, now, encoded(detail)))
    return dict(detail, actor=actor, created=now, revision=revision, matches=True)
