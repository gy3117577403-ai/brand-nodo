"""Resolve AE quote choices against the engineering catalogue, without changing price records."""
from copy import deepcopy
import json

import ae_controls as controls
import ae_fixings
import ae_lifting
import ae_panels
import ae_outfit
import ae_structure
import ae_wall
import ae_rails
import ae_inner_door
import material_standards as standards
import mount_editions
from price_changes import unit_basis
from workspace_common import need


def prepare_hardware(db, company, items, spec):
    from mount_stud_rule import (base_window_registered, lifting_registered,
                                 outfit_fastener_registered, wall_registered)
    model = spec["model"]
    windows = base_window_registered(db, company)
    ae_fixings.ae_outfit.prepare_plinth(items, model, windows)
    wall = wall_registered(db, company)
    ae_wall.prepare(items, model, wall)
    lift = ae_lifting.resolve(lifting_registered(db, company), spec["depth"])
    ae_lifting.prepare(items, model, lift)
    return wall, lift, windows, outfit_fastener_registered(db, company)


def catalogue(db, company):
    # Price-only databases and historical test catalogues have no AE matching layer.
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='material_ae_matches' AND type='table'").fetchone():
        return None
    import mount_directory
    return mount_directory.directory(db, company)


def selection(items, db, company, spec, book, lift):
    """Only the matched installation at the current version is a selectable product."""
    scope = mount_editions.scope_of(spec)
    model = spec["model"]
    count = 2 if model == "AE-202" else 1
    active = {k: v for k, v in book["adaptations"].items() if scope in v["scopes"]}
    managed = {controls.CATALOG["lamp"]: "lamp", controls.CATALOG["sensor"]: "sensor",
               controls.STAY["code"]: "stay", controls.LIFT["code"]: "lift"}
    # A matched stay or lifter can be a placement-only model. Leave its source
    # record non-selectable for unrelated jobs and leave absent prices blank.
    for row in db.execute("SELECT id,kind,metadata,revision,price,basis FROM price_catalog "
                          "WHERE company=? AND archived=0 AND kind IN ('accessory','auxiliary')", (company,)):
        key = row["id"]
        if key in items or key not in active:
            continue
        item = json.loads(row["metadata"])
        if item["code"] not in (controls.STAY["code"], controls.LIFT["code"]):
            continue
        if item.get("version") != active[key]["version"]:
            continue
        item.update({k: row[k] for k in ("id","kind","price","revision")})
        item["basis"] = unit_basis(row["kind"], row["price"], row["basis"])
        item.update(selectable=True, targets=[model], standard=dict(revision=0, rules=[]))
        items[key] = item
    def ready(role):
        return sum(1 for entry in active.values() if entry["version"] == 1 and
                   role in (entry.get("support"), entry.get("control"))) == 1

    available_codes = {items[key]["code"] for key in active if key in items
                       and active[key]["version"] == items[key].get("version")}
    for key, item in items.items():
        match = active.get(key)
        code = item["code"]
        item["aePick"] = bool(match and not match.get("linked") and match["version"] == item.get("version")
                              and not standards.unapproved_lock(item))
        if not item["aePick"]:
            continue
        value = match.get("quick", {}).get(scope, {}).get("value")
        if code == controls.STAY["code"]:
            # Endpoints are installation capabilities. A new selection has one upper seat per leaf.
            value = book.get("stayPosition") or value or "top"
        item["assemblyChoice"] = value
        if code in (ae_fixings.PLATE, *ae_inner_door.POSTS):
            item["aePick"] = False
            continue
        if code in ae_fixings.WALL:
            item["assemblyCount"] = 4
        if code in ae_rails.LENGTHS:
            item["aePick"] = code == ae_rails.match(spec["depth"])
        if code == controls.CATALOG["sensor"]:
            item["aePick"] = ready("bracket")
        if code == controls.CATALOG["lamp"]:
            support = (ae_rails.match(spec["depth"]) if value == "rail" else
                       controls.STRIP if value == "strip" else controls.LAMP)
            item["aePick"] = (spec["width"] - 2*spec["thickness"] >= controls.PROFILE["lightSize"][0]
                              and (ready("holder") if support == controls.LAMP else support in available_codes))
        if lift and item.get("liftingTrial") and code == lift["code"]:
            # Keep the engineering rule optional. Depth fixes the quantity only
            # after selection, and the support plate follows the selected eye.
            item["assemblyCount"] = lift["quantity"]
        if code == (book.get("doorStripRule") or {}).get("code"):
            role = "strip"
        else:
            role = managed.get(code)
        if not role:
            continue
        item["assemblyRole"] = role
        n = count
        if role == "lamp":
            n = 1
        if role in ("lift", "sensor") and value in ("left", "right"):
            n = 1
        if role == "stay":
            n = sum(0 if end == "none" else 1 if end in ("top", "bottom") else 2
                    for end in (value.split(":") if value and ":" in value else [value] * count))
        item["assemblyCount"] = n


def check_locks(sheet, previous):
    """Compare the resolved quote to its own frozen line, including template and kit imports."""
    if (not previous or previous["units"] != sheet["units"]
            or any(previous["spec"].get(k) != sheet["spec"].get(k) for k in ("model", "hinge", "material"))):
        previous = {}

    def identity(r):
        return r["path"], r["code"], r.get("modelCode"), r.get("modelVersion")

    retained = {identity(r): r["perUnit"] for r in previous.get("rows", ()) if standards.unapproved_lock(r)}
    for row in sheet["rows"]:
        if standards.unapproved_lock(row):
            need(row["perUnit"] == retained.get(identity(row)), standards.LOCK_SELECTION_ERROR, 409)

    # A drawing lock can be selected through a panel setting without any price row.
    def panel_lock(edit):
        core = edit.get("settings", {}).get("fixing", {}).get("structure", {})
        return core.get("panels", {}).get("lock", {})

    for slot, edit in sheet.get("edits", {}).items():
        if edit["type"] == "linkage":
            lock = panel_lock(edit)
            need(standards.approved_lock_mode(lock.get("kind"))
                 or lock == panel_lock(previous.get("edits", {}).get(slot, {})),
                 standards.LOCK_SELECTION_ERROR, 409)


def bind(sheet, items):
    """A priced selection and its structural placement refer to one physical item."""
    plan = sheet.get("structurePlan", {})
    kits = plan.get("controls", {}).get("kits", [])
    for row in sheet["rows"]:
        if row["depth"]:
            continue
        item = items[row["id"]]
        if item.get("assemblyCount"):
            row["assemblyCount"] = item["assemblyCount"]
        role = row.get("assemblyRole") or item.get("assemblyRole")
        if role:
            row["assemblyRole"] = role
        if not role:
            continue
        if role == "strip":
            count = plan.get("panels", {}).get("strips", {}).get("perUnit")
        else:
            name = {"stay": controls.STAY["name"], "lift": controls.LIFT["name"]}.get(role)
            kit = next((k for k in kits if (k["name"] == name if name else k.get("code") == row["code"])), {})
            count = kit.get("perUnit")
            if count:
                row["assemblyKit"] = kit["name"]
        if count != row["perUnit"]:
            sheet["warnings"].append(row["name"] + "与结构装配数量不一致。")


def settings(rows, items, spec, base, window_rule):
    """Material selections become structural accessories, never loose second models."""
    roots = {r["code"]: r for r in rows if not r["depth"]}
    for code in ae_fixings.WALL:
        if code in roots:
            direction = items[roots[code]["id"]].get("assemblyChoice")
            if direction in ("vertical", "horizontal"):
                base["wallDirection"] = direction
    plinth = roots.get(ae_outfit.CODES["base"])
    cover = roots.get(ae_outfit.CODES["cover"])
    if window_rule and (plinth or cover):
        need(plinth, "请先选配底座，再增加盖板。")
        setup = base["outfit"]
        setup.update(ae_outfit.base_size_choice(items[plinth["id"]].get("assemblyChoice") or "standard"))
        cuts = setup["windows"] = []
        if cover:
            sides = list(window_rule["sides"])
            first = items[cover["id"]].get("assemblyChoice")
            if first in sides:
                sides.insert(0, sides.pop(sides.index(first)))
            need(cover["perUnit"] <= len(sides), "底座每面最多一块盖板。")
            w, d, *_ = ae_outfit.shape("base", spec["width"], spec["depth"], setup["height"])
            for side in sides[:int(cover["perUnit"])]:
                length = w if side in ("front", "back") else setup.get("baseDepth", {}).get("depth", d)
                cuts.append(dict(side=side, u=length/2, v=setup["height"]/2,
                                 width=window_rule["width"], height=window_rule["height"]))
    selected = [r for r in rows if not r["depth"] and items[r["id"]].get("assemblyRole")]
    if not selected:
        return base
    core = dict(base.get("structure", ae_structure.DEFAULT))
    count = 2 if spec["model"] == "AE-202" else 1
    leaves = [dict(controls.PROFILE["leaf"]) for _ in range(count)]
    light = dict(controls.PROFILE["light"])
    for row in selected:
        item = items[row["id"]]
        role = row["assemblyRole"] = item["assemblyRole"]
        value = item.get("assemblyChoice")
        need(row["perUnit"] == item["assemblyCount"], "装配用量已变化，请刷新物料清单。", 409)
        if role == "strip":
            core["panels"] = dict(core.get("panels", ae_panels.DEFAULT),
                                  strips=dict(revision=controls.AE_PROFILE["doorStripRule"]["revision"],
                                              rows=[[value or 0] for _ in leaves]))
            continue
        if role == "lamp":
            light.update(enabled=True, original=True, mount=value or "weld")
            continue
        for i, leaf in enumerate(leaves):
            if role == "stay":
                end = value.split(":")[i] if value and ":" in value else value
                if end != "none":
                    leaf.update(stop=True, stopR1=True, stopTop=end != "bottom", stopBottom=end != "top",
                                low=False, pinStop=True, **controls.stay_coordinates(controls.STAY))
            elif count == 2 and value in ("right", "left") and i != int(value == "left"):
                continue
            elif role == "lift":
                leaf.update(lift=True, liftR1=True, compact=False, liftX=controls.LIFT["edge"],
                            rise=controls.LIFT["bottom"], gap=0)
            elif role == "sensor":
                leaf.update(sensor=True, fit="jp")
    if any(row["assemblyRole"] != "strip" for row in selected):
        core["controls"] = controls.options(dict(mark=True, leaves=leaves, light=light))
    return dict(base, structure=core)


def _roles(sheet):
    rows = {}
    for row in sheet.get("rows", ()):
        role = row.get("assemblyRole")
        if role and not row["depth"]:
            need(role not in rows, "同一结构选件存在多个物料，请先核对原销售选型。", 409)
            rows[role] = row
    return rows


def _installed(role, core):
    # A missing section is an untouched setting. A submitted section owns the
    # complete set of seats, including explicit deselections.
    if role == "strip":
        panels = core.get("panels")
        if panels is None:
            return None
        strips = panels.get("strips")
        need(not (strips and panels.get("braceDisabled")),
             "门安装条需要弯角件，请恢复弯角件或先取消门安装条。", 409)
        return sum(map(len, strips["rows"])) if strips else 0
    devices = core.get("controls")
    if devices is None:
        return None
    if role == "lamp":
        return int(devices["light"]["enabled"] and devices["light"]["original"])
    leaves = devices["leaves"]
    if role == "stay":
        return sum(len(controls.motion.stay_ends(q)) for q in leaves if q.get("stopR1"))
    if role == "lift":
        return sum(1 for q in leaves if q["lift"] and q.get("liftR1"))
    if role == "sensor":
        return sum(q["sensor"] for q in leaves)
    need(False, "销售选件的装配类型已变化，请重新核对选配。", 409)


def stay_position(core):
    """Serialize the actual active seats, including a single leaf of a double door."""
    leaves = ((core or {}).get("controls") or {}).get("leaves", ())
    if not leaves:
        return None
    positions = []
    for leaf in leaves:
        ends = controls.motion.stay_ends(leaf) if leaf.get("stopR1") else ()
        positions.append("both" if len(ends) == 2 else ends[0] if ends else "none")
    if not any(p != "none" for p in positions):
        return None
    return positions[0] if len(set(positions)) == 1 else ":".join(positions)


def stay_label(position):
    labels = {"top": "仅上", "bottom": "仅下", "both": "上下", "none": "不装"}
    if not isinstance(position, str):
        return ""
    if position in labels:
        return labels[position]
    seats = position.split(":")
    if len(seats) == 2 and all(side in labels for side in seats):
        return f"右门{labels[seats[0]]}、左门{labels[seats[1]]}"
    return ""


def saved_stay(fields, scope):
    """Read old, server-owned snapshots without reapplying a newer catalogue default."""
    frozen = fields.get("salesAssembly") or {}
    part = next((p for group in fields.get("catalogParts", {}).values()
                 for p in group if p.get("code") == controls.STAY["code"]), None)
    if not part:
        return None
    origin = frozen.get("scope") or part.get("assemblyScope")
    if origin and (origin == "AE-202") != (scope == "AE-202"):
        return None  # Never transfer a two-leaf pattern to a single door.
    position = frozen.get("stayPosition") or part.get("stayPosition")
    if position:
        return position
    # Pre-position drafts held the scope and physical count, not an endpoint.
    if part.get("perUnit") == (4 if scope == "AE-202" else 2):
        return "both"
    return None


def engineering_roles(prior, fixing, options=None, *, order_model=False):
    """Resolve structural seats to one authorised option, including additions made by engineering."""
    retained = {}
    core = (fixing or {}).get("structure", {})
    quoted = _roles(prior or {})
    for role, row in quoted.items():
        if row.get("standard"):
            continue  # Included by the assembly rule, never add a second billable pick.
        count = _installed(role, core)
        if count == 0:
            continue
        if order_model and role == "stay" and count is not None:
            # Recalculate from validated physical seats, never a posted quantity.
            need((options or {}).get(row["id"], {}).get("assemblyCount") == count,
                 "门限位器安装位置与用量不一致，请核对。", 409)
            retained[row["id"]] = count
            continue
        need(count is None or count == row["perUnit"],
             f'「{row["name"]}」每台原选 {row["perUnit"]:g} {row["unit"]}，当前安装 {count} {row["unit"]}。'
             "请调回原数量、整项取消，或请销售重新选配。", 409)
        retained[row["id"]] = row["perUnit"]
    if options is not None:
        for role, label in (("lift", "门提升器"), ("stay", "门限位器"), ("sensor", "门控开关"),
                            ("lamp", "照明灯"), ("strip", "门安装条")):
            if role in quoted:
                continue
            count = _installed(role, core)
            if not count:
                continue
            matches = [key for key, item in options.items() if item.get("assemblyRole") == role
                       and item.get("assemblyCount") == count]
            need(len(matches) == 1, f"{label}每台 {count} 件未能唯一匹配已确认的销售选配，请核对型号和用量。", 409)
            retained[matches[0]] = count
    return retained


def _frozen_settings(sheet):
    saved = dict(sheet.get("linkage", {}).get("settings", {}).get("fixing") or {})
    saved.update(sheet.get("fixingPlan", {}).get("settings") or {})
    if sheet.get("structurePlan"):
        saved["structure"] = sheet["structurePlan"]["config"]
    return saved


_LEAF_KEYS = {
    "stay": ("stop", "stopR1", "stopTop", "stopBottom", "pinStop", "angle", "pivot", "seat",
             "back", "down", "low", "guideDrop", "saddle"),
    "lift": ("lift", "liftR1", "compact", "liftX", "rise", "gap", "roller"),
    "sensor": ("sensor", "fit", "sense", "press", "trip", "travel", "pinSwitch", "pad", "offsetY", "fixedStroke"),
}


def _sync_roles(result, original, sales, old, current):
    if not (old or current):
        return
    core = result.setdefault("structure", dict(ae_structure.DEFAULT))
    source = sales.get("structure", {})
    for role in sorted(old.keys() | current.keys()):
        section = "panels" if role == "strip" else "controls"
        if section not in core:
            saved = original.get("structure", {}).get(section) or source.get(section)
            if saved:
                core[section] = deepcopy(saved)
        installed = _installed(role, core)
        if role in current:
            # The technician may have moved an existing item to another leaf.
            if installed:
                continue
            template = source.get(section)
            need(template, "未找到销售选件对应的装配位置，请核对选型。", 409)
        elif installed:
            template = None
        else:
            continue
        target = core[section]
        target.pop("approved", None)
        if role == "strip":
            if template:
                target["strips"] = deepcopy(template["strips"])
            else:
                target.pop("strips", None)
        elif role == "lamp":
            target["light"] = dict(template["light"] if template else controls.PROFILE["light"])
        else:
            need(not template or len(template["leaves"]) == len(target["leaves"]),
                 "门扇数量已变化，请重新核对门控选件。", 409)
            for index, leaf in enumerate(target["leaves"]):
                values = template["leaves"][index] if template else controls.PROFILE["leaf"]
                for key in _LEAF_KEYS[role]:
                    if key in values:
                        leaf[key] = values[key]
                    else:
                        leaf.pop(key, None)


def configured_settings(sheet, items, spec, fixing):
    """Supply placements for standard devices without resetting the engineer's other seats."""
    roles = _roles(sheet)
    missing = {role: row for role, row in roles.items()
               if not _installed(role, (fixing or {}).get("structure", {}))}
    if not missing:
        return fixing
    defaults = settings(list(missing.values()), items, spec, ae_fixings.trial_settings(), None)
    result = deepcopy(fixing or ae_fixings.trial_settings())
    _sync_roles(result, {}, defaults, {}, missing)
    return result


def _base_center(spec, outfit, side):
    width, depth, *_ = ae_outfit.shape("base", spec["width"], spec["depth"], outfit["height"])
    span = width if side in ("front", "back") else outfit.get("baseDepth", {}).get("depth", depth)
    return span / 2, outfit["height"] / 2


def clear_base(fixing):
    if not fixing or "outfit" not in fixing:
        return
    outfit = fixing["outfit"]
    defaults = ae_fixings.trial_settings()["outfit"]
    for key in ("windows", "windowOrder", "heightOverride", "baseDepth", "approved"):
        outfit.pop(key, None)
    for key in ("height", "base", "sides"):
        outfit[key] = defaults[key]


def _sync_base(result, original, sales, rows, previous, spec, previous_spec, rule):
    base, cover = ae_outfit.CODES["base"], ae_outfit.CODES["cover"]
    if base not in rows:
        need(cover not in rows, "请先选配底座，再增加盖板。", 409)
        if base in previous:
            clear_base(result)
        return
    if not rule:
        return  # A historical four-window weldment has no editable window list.
    preset = sales["outfit"]
    before = original.get("outfit", {}) if base in previous else {}
    outfit = result.setdefault("outfit", deepcopy(preset))
    if "windows" not in outfit:
        saved = before if "windows" in before else preset
        for key in ("baseDepth", "heightOverride", "windowOrder"):
            if key in saved:
                outfit.setdefault(key, deepcopy(saved[key]))
        if outfit["height"] == ae_outfit.DEFAULT["height"]:
            outfit["height"] = saved["height"]
    if spec.get("baseHeight") and not outfit.get("heightOverride"):
        outfit["height"] = ae_outfit.height_setting(spec["baseHeight"])
    qty = rows[cover]["perUnit"] if cover in rows else 0
    need(qty == int(qty) and 0 <= qty <= len(rule["sides"]), "底座每面最多一块盖板。", 409)
    cuts = deepcopy(outfit.get("windows", before.get("windows", []))[:int(qty)])
    for cut in cuts:
        # Follow the original centre independently along each axis. A manual
        # shift on one axis must survive resizing the other one.
        if before and previous_spec:
            old = _base_center(previous_spec, before, cut["side"])
            new = _base_center(spec, outfit, cut["side"])
            for key, start, end in zip(("u", "v"), old, new):
                if abs(cut[key] - start) < .006:
                    cut[key] = end
    for side in [q["side"] for q in preset.get("windows", [])] + rule["sides"]:
        if len(cuts) == qty:
            break
        if any(q["side"] == side for q in cuts):
            continue
        u, v = _base_center(spec, outfit, side)
        cuts.append(dict(side=side, u=u, v=v, width=rule["width"], height=rule["height"]))
    if cuts != outfit.get("windows"):
        outfit.pop("approved", None)
    if not cuts:
        outfit.pop("windowOrder", None)
    outfit["windows"] = cuts


def engineering_settings(sheet, prior, fixing, items, spec):
    """Merge confirmed sales placements with edits to the engineering draft, without mutating either."""
    prior = prior or {}
    previous = {r["code"]: r for r in prior.get("rows", ()) if not r["depth"]}
    rows = {r["code"]: r for r in sheet["rows"] if not r["depth"]}
    original, sales = _frozen_settings(prior), _frozen_settings(sheet)
    # Absence of a whole section is not a reset. In particular an outfit-only
    # edit must not re-enable a lock cut that engineering explicitly disabled.
    saved = original or sales
    result = deepcopy({**ae_fixings.trial_settings(), **saved, **(fixing or {})})
    core = result.get("structure")
    if core is not None:
        for section in ("panels", "controls"):
            prior_section = saved.get("structure", {}).get(section)
            if section not in core and prior_section:
                core[section] = deepcopy(prior_section)
    for code in ae_fixings.WALL:
        if code in rows:
            direction = (original.get("wallDirection") if code in previous else None) or sales.get("wallDirection")
            direction = direction or items.get(rows[code]["id"], {}).get("assemblyChoice")
            if direction in ("horizontal", "vertical"):
                result.setdefault("wallDirection", direction)
    _sync_base(result, original, sales, rows, previous, spec, prior.get("spec"), sheet.get("baseWindowRule"))
    _sync_roles(result, original, sales, _roles(prior), _roles(sheet))
    return ae_fixings.options(result)
