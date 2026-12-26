"""Resolve AE quote choices against the engineering catalogue, without changing price records."""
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
        item.update({k: row[k] for k in ("id","kind","price","revision","basis")})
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
            item["assemblyCount"] = lift["quantity"]
            # Keep the quotation's automatic inclusion for tall single doors.
            # Short and double doors can still choose the same depth-based kit.
            if model == "AE-101":
                from material_standards import presets
                rules = [dict(rule, qty=dict(type="fixed", value=lift["quantity"]))
                         for rule in presets(item) if rule["target"] == model]
                if rules:
                    item["standard"] = dict(item["standard"], rules=rules)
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
