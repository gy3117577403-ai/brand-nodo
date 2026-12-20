"""Read-only index of model revisions, cabinet planes and assembly-local seats.

A catalog model describes a shape. Only a cabinet profile or an instantiated
assembly supplies a receiving surface. Directory labels never authorize a fit.
"""
from collections import defaultdict

import material_fittings as fit


SOURCE = fit.CABINET_INTERFACES
META = SOURCE["mounting"]
TYPES = {**META["boards"], **META["optional"], **META["hosts"]}
FAMILIES = {code: name for name, codes in META["variants"].items() for code in codes}
KITS = {code: name for name, codes in META["assemblies"].items() for code in codes}
OUTFIT = fit.AE_PROFILE["outfitCodes"]
INNER = fit.AE_PROFILE["innerDoor"]["codes"]
# A component's own mounting datum is different from the seats it can offer.
# Parent identities below are library relationships, not approval of a position.
CHILDREN = {(row.get("code") or OUTFIT[row["part"]])+row.get("suffix", ""): row
            for row in META["components"]}


def labels():
    return tuple((key, row["name"], row["color"]) for key, row in TYPES.items())


def windows():
    # Defined by the geometry adapter, never inferred from the order of a BOM.
    import ae_outfit
    return [side for side in META["hosts"]["baseKit"]["order"]
            if side in ae_outfit.DEFAULT["sides"] and side in ae_outfit.SIDE]


def boards(model, *, optional=(), source=None):
    """Expand one design into physical instances. No implicit fallback to another cabinet."""
    source = SOURCE if source is None else source
    cabinet = source["cabinets"].get(model)
    if not cabinet:
        return []
    meta = source["mounting"]
    planes = source["profiles"].get(cabinet["profile"], {})
    result = []
    for key, row in meta["boards"].items():
        plane = planes.get(key)
        if not plane or not all(k in plane for k in ("part", "origin", "n", "u", "v", "size", "gauge")):
            continue
        faces = plane.get("faces", row["faces"])
        if not faces or not set(faces).issubset(row["faces"]):
            continue
        binding = dict(type=key, faces=faces, profile=cabinet["profile"], part=plane["part"])
        if row.get("leaves") and cabinet["leaves"] != 1:
            if cabinet["leaves"] == len(row["leaves"]):
                for hand, name in row["leaves"].items():
                    result.append(dict(binding, id=key+":"+hand, name=name, hand=hand))
        else:
            result.append(dict(binding, id=key, name=row["name"]))
    for key in cabinet.get("optional", ()):
        row = meta["optional"].get(key)
        if key in optional and row:
            result.append(dict(id=key, type=key, name=row["name"], faces=row["faces"],
                               assembly=row["assembly"], part=row["part"]))
    return result


def trial_boards(sheet):
    plan = sheet.get("fixingPlan") or {}
    present = [key for key, row in META["optional"].items()
               if any(p.get("kind") == row["part"] for p in
                      (plan.get(row["assembly"]) or {}).get("parts", ()))]
    return boards(sheet["spec"]["model"], optional=present)


def describe(meta, rule, cases):
    code = meta.get("code", "")
    # Unknown and custom models are indexed by their actual id/revision. A
    # name match or a matching material category cannot grant a mounting face.
    item = dict(version=meta.get("version"), modelCode=meta.get("modelCode"),
                cabinets=sorted({scope.split(":")[0] for scope in cases if scope != "reference"}),
                role="part", mesh=bool(meta.get("mesh") and meta.get("asset")))
    if code in FAMILIES:
        item.update(family=FAMILIES[code], role="board")
    if code in KITS:
        item.update(family=KITS[code], role="assembly")
    if code in CHILDREN:
        child = CHILDREN[code]
        item.update({key: child[key] for key in ("parent", "family", "role", "seat") if key in child})
    if code == OUTFIT["slope"]:
        item.update(role="assembly", family="防雨顶")
    # Keep a replacement revision browsable. Only the adapters for an exact
    # model revision can expose a physical window, leaf or receiving assembly.
    original = (item["modelCode"] == code and item["mesh"] and meta.get("measure") == "piece"
                and meta.get("selectable") is True)
    for key, row in META["hosts"].items():
        if code == (row.get("code") or OUTFIT.get(row["part"])):
            item.update(role="assembly", family=row["family"])
            if original and item["version"] in row["versions"]:
                item.update(host=key, support=row["support"], side=row["side"])
                if row.get("seats") == "windows":
                    item["windows"] = windows()
    for key, row in META["optional"].items():
        if code == (row.get("code") or INNER.get(row["part"])):
            item.update(role="board", family=row["name"])
            if original and item["version"] in row["versions"]:
                item["host"] = key
    if rule.get("datum") and not rule.get("placeholder"):
        item["mode"] = rule["datum"]["mode"]
    elif rule.get("template") == "box" and rule.get("size"):
        item["mode"] = "box"
    return item


def library(info, models):
    by_host = defaultdict(list)
    for key, item in models.items():
        if item.get("host") and item["mesh"] and item["version"]:
            by_host[item["host"]].append(key)
    cabinets = {}
    for code, cabinet in info["cabinetIndex"].items():
        if not cabinet.get("active") or code not in SOURCE["cabinets"]:
            continue
        design = SOURCE["cabinets"][code]
        planes = {b["type"]: b["faces"] for b in boards(code)}
        hosts = {}
        for role, refs in by_host.items():
            host = META["hosts"].get(role)
            if host and host["side"] not in planes.get(host["support"], ()):
                continue
            if not host and role not in design.get("optional", ()):
                continue
            ids = [i for i in refs if code in models[i]["cabinets"]]
            if ids:
                hosts[role] = ids
        cabinets[code] = dict(profile=design["profile"], leaves=design["leaves"], hosts=hosts,
                              boards=boards(code, optional=hosts))
    profiles = {p["profile"] for p in cabinets.values()}
    return dict(schema=META["schema"], cabinets=cabinets, models=models,
                planes={name: SOURCE["profiles"][name] for name in sorted(profiles) if name in SOURCE["profiles"]})
