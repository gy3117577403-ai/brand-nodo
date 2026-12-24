"""AE trial fitting. Keep rule revisions and per-project adjustments separate from prices and manufacturing."""
from functools import lru_cache
from pathlib import Path
import hashlib
import json

from workspace_common import encoded, need

SCHEMA = """
CREATE TABLE IF NOT EXISTS material_fitting_rules(
 company TEXT NOT NULL, item TEXT NOT NULL, version INTEGER NOT NULL, revision INTEGER NOT NULL,
 actor TEXT NOT NULL, created TEXT NOT NULL, definition TEXT NOT NULL,
 PRIMARY KEY(company,item,version,revision)
);
"""
AE_PROFILE = json.loads((Path(__file__).resolve().parents[1] /
                         "arc-segmented-control/src/ae-linkage.json").read_text(encoding="utf-8"))
CABINET_INTERFACES = json.loads((Path(__file__).resolve().parents[1] /
                                "arc-segmented-control/src/cabinet-interfaces.json").read_text(encoding="utf-8"))
MODELS = tuple(CABINET_INTERFACES["cabinets"])
KEYS = (*MODELS, "AE-101:left", "AE-101:right")
MAX_COPIES = 12
DRAWING_BOX = AE_PROFILE["fastening"]["locateOnly"]
# Samples are virtual. Opening the editor never creates assignments or makes an engineering release.
SAMPLES = {
    ("JN-ATT-010", "JN-ATT-010", 1): ("box", [342.1, 430.8, 90]),
    ("JN-ATT-010-SS", "JN-ATT-010-SS", 1): ("box", [342.1, 430.8, 90]),
    ("FJ.A4", "FJ.A4", 1): ("box", [270, 230, 30]),
    (DRAWING_BOX["code"], DRAWING_BOX["code"], DRAWING_BOX["version"]): ("box", DRAWING_BOX["size"]),
    ("30104000002", "JN-MS821-PLASTIC", 1): ("lock", [28, 117, 28]),
    ("30104000002", "JN-MS821-STAINLESS", 1): ("lock", [28, 117, 28]),
    ("JN-ATT-011", "JN-ATT-011", 1): ("box", [255.1, 307.8, 90]),
    ("JN-ATT-011-SS", "JN-ATT-011-SS", 1): ("box", [255.1, 307.8, 90]),
    ("30102000002", "JN-MS813-ZINC", 1): ("lock", [31, 35, 35]),
    ("30102000002", "JN-MS813-STAINLESS", 1): ("lock", [31, 35, 35]),
}

# First-edition position studies. The door footprint is the face, not the
# bounding box of the rear cam / links. No entry in ae_lockcuts.MODELS.
TRIAL_LOCKS = {
    "JN-" + model + "-" + finish: (model, size)
    for model, size in (("MS705-1", (28, 28, 29.8)), ("MS713-3A", (33.5, 92, 29.28)),
                        ("MS830", (32, 201, 55.063)))
    for finish in ("STEEL", "STAINLESS")
}


def locate_only(code, version):
    return code == DRAWING_BOX["code"] and version == DRAWING_BOX["version"]


def initial(template):
    lock = template == "lock"
    return dict(enabled=True, face="right", side="outside" if lock else "inside",
                across="latch" if lock else "center", vertical="center" if lock else "bottom",
                x=AE_PROFILE["lockEdges"]["MS813"]["AE-101"] if lock else 0, y=0 if lock else 60, turn=0)


def number(value, low=-10000, high=10000):
    need(type(value) in (int, float) and low <= value <= high, "请核对安装尺寸。")
    return round(value, 3)


def rule(value, template=None):
    need(isinstance(value, dict) and type(value.get("enabled")) is bool and
         value.get("face") in ("left", "right") and value.get("side") in ("inside", "outside") and
         value.get("across") in ("left", "right", "hinge", "latch", "center", "ratio") and
         value.get("vertical") in ("top", "bottom", "center", "ratio") and
         type(value.get("turn")) is int and value["turn"] in range(4), "请核对安装面、方向及定位方式。")
    need(template != "lock" or value["side"] == "outside", "锁具应安装在门板外侧。")
    out = {k: value[k] for k in ("enabled", "face", "side", "across", "vertical", "turn")}
    for field, anchor in (("x", "across"), ("y", "vertical")):
        out[field] = number(value.get(field), 0, 100) if out[anchor] == "ratio" else number(value.get(field))
    if "cut" in value or "allowance" in value:
        need(template in (None, "lock") and type(value.get("cut", True)) is bool, "请核对锁具开孔设置。")
        out.update(cut=value.get("cut", True), allowance=number(value.get("allowance", 0), 0, .5))
    for dim in ("Width", "Height", "Depth"):
        low, high = "min" + dim, "max" + dim
        for key in (low, high):
            if key in value:
                out[key] = number(value[key], 0, 10000)
        need(out.get(low, 0) <= out.get(high, 10000), "最小尺寸不能超过最大尺寸。")
    return out


def overrides(raw, template=None):
    if raw is None:
        return {}
    need(isinstance(raw, dict) and all(k in KEYS for k in raw), "请核对工程安装位置。")
    out = {}
    for key, rows in raw.items():
        need(isinstance(rows, list) and len(rows) <= MAX_COPIES, "请核对试装数量。")
        values = [None if item is None else rule(item, template) for item in rows]
        while values and values[-1] is None:
            values.pop()
        if values:
            out[key] = values
    return out


def pin_rules(db, company, parts, previous=(), saved=()):
    """Keep a private revision reference for each imported part, even on an ungenerated draft."""
    known = {(p["id"],p["version"]): p["trialFit"]["revision"] for p in previous
             if (p.get("trialFit") or {}).get("datum")}
    known.update({(key,version):revision for key,version,revision in saved})
    pins = []
    for part in parts:
        key,version = part["id"],part.get("version")
        if version is None:
            continue
        need(type(version) is int and 0 < version < 2**63, "装配模型版次无效。")
        revision = known.get((key,version))
        if not revision:
            row = db.execute("""SELECT revision FROM material_fitting_rules
               WHERE company=? AND item=? AND version=? AND json_type(definition,'$.datum')='object'
               ORDER BY revision DESC LIMIT 1""", (company,key,version)).fetchone()
            if row:
                revision = row[0]
        if revision:
            pins.append([key,version,revision])
    return pins


def pinned(db, company, part, fallback):
    revision = part.get("mountRevision")
    if not revision or revision == fallback.get("revision"):
        return fallback
    entry = db.execute("""SELECT definition FROM material_fitting_rules WHERE company=? AND item=?
                      AND version=? AND revision=?""",(company,part["id"],part["version"],revision)).fetchone()
    need(entry, "未找到原安装规则，请核对该工程的模型版次。",409)
    result = json.loads(entry[0])
    need(result.get("datum"), "安装类型与原工程不一致。",409)
    return result


def at_version(meta, version):
    """Resolve only immutable catalog entries. No asset or rule paths come from a draft."""
    if version is None or version == meta.get("version"):
        return meta
    archived = next((m for m in meta.get("modelArchive", ()) if m["version"] == version), None)
    if not archived:
        return meta
    return dict(meta, version=version, asset=archived["asset"], modelFormat=archived["format"],
                mesh=True, **({"targets":archived["targets"]} if "targets" in archived else {}))


def defaults(meta, lock_brace=None):
    if meta.get("selectable") is False:
        return None
    if not meta.get("mesh") or not meta.get("asset") or not meta.get("version") or meta.get("measure") != "piece":
        return None
    code = meta.get("code")
    if meta["version"] == 1 and code == meta.get("modelCode") and code in TRIAL_LOCKS:
        model, size = TRIAL_LOCKS[code]
        # The 705 drawing shows the tongue to the right. For a right hinge
        # rotate the round lock toward the latch. Keep both escutcheons upright.
        rules = {cabinet: dict(initial("lock"), x=58 if cabinet == "AE-101" else 36,
                              turn=2 if model == "MS705-1" else 0, cut=False)
                 for cabinet in MODELS}
        return dict(template="lock", trialLock=model, size=list(size), revision=0, rules=rules)
    sample = SAMPLES.get((code, meta.get("modelCode"), meta["version"]))
    template, size = sample if sample else ("panel", None)
    rules = {key: initial(template) for key in MODELS} if sample else {}
    if template == "lock":
        from ae_panels import lock_positions
        kind = "MS821" if meta["code"] == "30104000002" else "MS813"
        for model, position in rules.items():
            loc = lock_positions(lock_brace, model, kind)
            position["x"] = loc["edge"] if loc else AE_PROFILE["legacyLockEdges"][kind][model]
    return dict(template=template, size=size, revision=0, rules=rules)


def attach_assembly(db, company, sheet, items):
    """Freeze the rule alongside its model version. Never copy prices or mesh data into a rule."""
    if sheet["spec"]["model"] not in MODELS:
        return
    from mount_stud_rule import registered, earth_registered, inner_registered, entry_registered, flat_entry_registered
    from mount_stud_rule import outer_door_registered, door_brace_registered, door_strip_registered, lock_brace_registered, foam_for
    rule = registered(db, company)
    if rule:
        sheet["studRule"] = rule
        from mount_stud_rule import mount_plate_registered
        plate = mount_plate_registered(db, company)
        if plate:
            sheet["mountPlateRule"] = plate
    entry = entry_registered(db, company)
    if entry:
        sheet["entryRule"] = entry
    flat_entry = flat_entry_registered(db, company)
    if flat_entry:
        sheet["flatEntryRule"] = flat_entry
    earth = earth_registered(db, company)
    if earth:
        sheet["earthRule"] = earth
    model = sheet["spec"]["model"]
    if model in ("AE-101", "AE-202"):
        from mount_stud_rule import rail_registered, stay_registered, door_lift_registered
        lifter = door_lift_registered(db, company)
        if lifter:
            sheet["liftRule"] = lifter
        stay = stay_registered(db, company)
        if stay:
            sheet['stayRule'] = stay
        rail = rail_registered(db, company)
        if rail:
            sheet["railRule"] = rail
        outer = outer_door_registered(db, company)
        if outer:
            sheet["outerDoorRule"] = outer
        foam = foam_for(db, company, model == "AE-202")
        if foam:
            sheet["foamRule"] = foam
        brace = door_brace_registered(db, company)
        if brace:
            sheet["doorBraceRule"] = brace
            strip = door_strip_registered(db, company)
            if strip:
                sheet["doorStripRule"] = strip
        joint = lock_brace_registered(db, company)
        if joint:
            sheet["lockBraceRule"] = joint
        inner = inner_registered(db, company)
        if inner:
            # A double-door cabinet may inspect the envelope but must never
            # receive an applicable inner-door fixing rule or an installed kit.
            sheet["innerPostRule" if model == "AE-101" else "innerSpaceRule"] = inner
    saved = latest(db, company)
    for row in sheet["rows"]:
        if row["depth"]:
            continue
        meta = items[row["id"]]
        definition = defaults(meta, sheet.get("lockBraceRule"))
        if definition:
            row["fitting"] = pinned(db,company,meta,saved.get((row["id"], meta["version"]), definition))
    return saved


def latest(db, company):
    return {(row["item"], row["version"]): json.loads(row["definition"]) for row in db.execute(
        """SELECT r.* FROM material_fitting_rules r JOIN (
             SELECT company,item,version,MAX(revision) AS revision FROM material_fitting_rules WHERE company=?
             GROUP BY company,item,version
           ) s USING(company,item,version,revision)""", (company,))}


def describe(item, saved, lock_brace=None):
    for old in item.get("modelHistory", ()):
        if archived := saved.get((item["id"], old["version"])):
            old["fitting"] = archived
        elif item.get("code") == DRAWING_BOX["code"] and old["version"] == 1:
            # The original folded-box preview used a built-in rule, without a saved revision.
            old["fitting"] = defaults(dict(item, mesh=True, asset=True, version=old["version"]))
    current = saved.get((item["id"], item.get("version")))
    if current:
        item["fitting"] = current
    elif item.get("meshUrl"):
        item["fitting"] = defaults(dict(item, mesh=True, asset=True), lock_brace)
    return item


@lru_cache(maxsize=12)
def geometry(path, modified, length, seat=None):
    if not 0 < length <= 24 * 1024 * 1024:
        raise ValueError("模型文件大小异常")
    import mount_base_rule
    data = mount_base_rule.current_mesh(path.stem, path.read_bytes())
    parts = json.loads(data)["parts"]
    vertices, triangles = [], []
    for part in parts:
        start = len(vertices)
        dz = 0
        if seat:
            kind, gauge, rear = seat[:3]
            name = part.get("name", "")
            if kind == "MS821" and name.startswith(("H_后安装", "H_后部传动")):
                dz = -gauge
            if kind == "MS813":
                if name.startswith("H_安装压板"):
                    dz = 2-gauge
                if name.startswith(("H_连接轴", "H_锁舌", "R_锁舌")):
                    dz = 21-(rear+.5)
        # The face remains upright. Only the rotating MS813 mechanism engages the frame.
        if (seat and len(seat) > 3 and kind == "MS813" and
                name.startswith(("H_连接轴", "H_锁舌", "R_锁舌", "H_锁芯_工具孔", "H_锁芯中心定位柱"))):
            sign = 1 if seat[3] == "top" else -1
            vertices.extend([[sign*y, -sign*x, z+dz] for x, y, z in part["vertices"]])
        else:
            vertices.extend([[x, y, z+dz] for x, y, z in part["vertices"]] if dz else part["vertices"])
        triangles.extend([[i + start for i in tri] for tri in part["triangles"]])
    if not vertices or not triangles:
        raise ValueError("模型缺少三维网格")
    bounds = [[fn(p[i] for p in vertices) for i in range(3)] for fn in (min, max)]
    return vertices, triangles, bounds, hashlib.sha256(data).hexdigest()


def read_asset(root, asset, seat=None):
    from price_library import asset_path
    path = asset_path(root, asset, "mesh")
    if not path:
        raise ValueError("没有这个版次的模型")
    stat = path.stat()
    return geometry(path, stat.st_mtime_ns, stat.st_size, seat)


def save(db, company, data, actor, now, root):
    import price_library
    need(db.in_transaction and data.get("action") == "rules" and isinstance(data.get("id"), str), "安装规则请求无效。")
    row = price_library.find(db, company, data["id"])
    meta = json.loads(row["metadata"])
    base = defaults(meta)
    need(row["kind"] in price_library.MODEL_KINDS and not row["archived"] and base, "该物料没有可用的计件模型。")
    need(type(data.get("version")) is int and data["version"] == meta["version"], "物料模型已换版，请重新选择。", 409)
    current = latest(db, company).get((row["id"], meta["version"]), base)
    need(not current.get("datum"), "请使用装配定义调整此模型的安装基准。", 409)
    need(type(data.get("revision")) is int and data["revision"] == current["revision"],
         "安装规则已更新，请关闭后重新打开。", 409)
    rules = data.get("rules")
    need(isinstance(rules, dict) and all(k in KEYS for k in rules), "仅支持 AE-101 和 AE-202。")
    try:
        _, _, (lo, hi), digest = read_asset(root, meta["asset"])
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        need(False, "当前版次模型不可用，请核对物料。", 409)
    size = base["size"] or [round(b-a, 3) for a, b in zip(lo, hi)]
    need(all(0 < v < 10000 for v in size), "该模型无法按板面定位。")
    result = dict(template=base["template"], size=size, revision=current["revision"]+1,
                  rules={k: rule(v, base["template"]) for k, v in rules.items()}, digest=digest)
    if base.get("trialLock"):
        result["trialLock"] = base["trialLock"]
        for position in result["rules"].values():
            need(not position.get("cut"), "该款门锁仅供定位试装，不生成门板孔。")
            position.update(cut=False)
    db.execute("INSERT INTO material_fitting_rules VALUES(?,?,?,?,?,?,?)",
               (company, row["id"], meta["version"], result["revision"], actor, now, encoded(result)))
    return result


def history(db, company, key):
    from price_library import find
    row = find(db, company, key)
    meta = json.loads(row["metadata"])
    fallback = defaults(meta)
    need(fallback, "没有可用的计件模型。")
    entries = [dict(revision=r["revision"], date=r["created"][:10], rules=json.loads(r["definition"])["rules"])
               for r in db.execute("""SELECT revision, created, definition FROM material_fitting_rules
                                      WHERE company=? AND item=? AND version=? ORDER BY revision DESC LIMIT 30""",
                                   (company, key, meta["version"]))]
    entries.append(dict(revision=0, date="", rules=fallback["rules"]))
    return dict(version=meta["version"], items=entries)


def rule_key(model, hinge, rules):
    key = model + ":" + hinge
    return key if model == "AE-101" and key in rules else model


def applicable(rule, dims):
    return rule and rule["enabled"] and all(rule.get("min"+k.title(), 0) <= dims[k] <= rule.get("max"+k.title(), 10000)
                                            for k in ("width", "height", "depth"))


def axis(anchor, offset, span, inset):
    if anchor == "ratio":
        return span*offset/100
    if anchor == "center":
        return span/2 + offset
    if anchor in ("left", "bottom"):
        return offset + inset
    return span - offset - inset


def pose(template, size, rule, right, width, height, upright=False):
    lock = template == "lock"
    turn = (rule["turn"] + (2 if lock and not right and not upright else 0)) % 4
    w, h = (size[1], size[0]) if turn % 2 else size[:2]
    across = rule["across"]
    if across in ("hinge", "latch"):
        across = "right" if (across == "hinge") == right else "left"
    x = axis(across, rule["x"], width, 0 if lock else w/2)
    y = axis(rule["vertical"], rule["y"], height, 0 if lock else h/2)
    return x, y, w, h, turn


def bind(db, company, spec, dims, rows, *, strict=True, boxes=()):
    """Resolve rules on the server. Persist an immutable copy in each new engineering preview."""
    saved = latest(db, company)
    model, hinge = spec["model"], spec.get("doorHinge") or ""
    from mount_stud_rule import lock_brace_registered
    from ae_panels import lock_rule, lock_positions, KNOWN, DEFAULT
    standard = lock_brace_registered(db, company) if model in MODELS else None
    double = model == "AE-202"
    width = (dims["width"]-10)/2 if double else dims["width"]-5
    height = dims["height"]-6
    # The fastening inspector overrides the per-copy trial rule, just as in ae_fastening.boxes.
    positions = {(box["id"], box["version"], box["index"]): box["rule"] for box in boxes}
    occupied = []
    for part in rows:
        raw = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=?", (company, part["id"])).fetchone()
        meta = at_version(json.loads(raw[0]),part["version"]) if raw else {}
        default = defaults(meta, standard)
        if not default or meta.get("version") != part["version"] or part.get("asset") != meta["asset"] or part.get("placement"):
            need(not part.get("fitOverrides"), "请重新选择与安装位置匹配的模型。", 409)
            continue
        definition = pinned(db,company,part,saved.get((part["id"], part["version"]), default))
        template, rules = definition["template"], definition["rules"]
        trial = definition.get("trialLock")
        upright = template == "lock" and (meta.get("modelCode", "").startswith("JN-MS821-")
                                           or trial in ("MS713-3A", "MS830"))
        back = template == "box" and meta.get("modelCode") == "FJ.A4"
        local = overrides(part.get("fitOverrides"), template)
        specific = local.get(rule_key(model, hinge, local), [])
        base = rules.get(rule_key(model, hinge, rules))
        if not base and not specific and not definition["revision"]:
            continue
        part.pop("trialFit", None)
        part.update(state="review", note="没有适用的安装规则", partId=None)
        if not applicable(base, dims):
            continue
        count = part["perUnit"]
        if not 1 <= count <= MAX_COPIES or int(count) != count:
            part["note"] = "超出可视化试装数量"
            continue
        instances = []
        for i in range(int(count)):
            custom = specific[i] if i < len(specific) else None
            if (template == "box" and meta.get("modelCode") == part["code"]
                    and part["code"] in AE_PROFILE["fastening"]["patterns"]):
                custom = positions.get((part["id"], part["version"], i), custom)
            setting = dict(custom or base)
            if trial:
                need(not setting.get("cut"), "该款门锁仅供定位试装，不生成门板孔。")
                setting.update(cut=False)
            kind = KNOWN.get(meta.get("code")) if template == "lock" else None
            if not custom and kind and (standard or count == 2 and kind=="MS813"):
                setting = lock_rule(setting, kind, i, count, DEFAULT, lock_positions(standard, model, kind))
            elif i % 2 and double and not custom:
                setting["face"] = "right" if setting["face"] == "left" else "left"
            right = (setting["face"] if double else hinge) == "right"
            setting["face"] = "right" if right else "left"
            if definition.get("datum"):
                instances.append(setting)
                continue
            x, y, w, h, _ = pose(template, definition["size"], setting, right, width, height, upright)
            rect = (right, setting["side"], x-w/2, y-h/2, x+w/2, y+h/2)
            if (rect[2] < -0.001 or rect[3] < -0.001 or rect[4] > width+.001 or rect[5] > height+.001
                    or setting["side"] == "inside" and definition["size"][2] > dims["depth"]):
                part["note"] = "超出安装范围，请调整尺寸或位置"
                break
            if any(r[:2] == rect[:2] and min(r[4],rect[4]) > max(r[2],rect[2])+.001 and
                   min(r[5],rect[5]) > max(r[3],rect[3])+.001 for r in occupied):
                part["note"] = "安装位置重叠，请分别调整"
                break
            occupied.append(rect)
            instances.append(setting)
        if len(instances) == count:
            key = "fit_" + hashlib.sha256(part["id"].encode()).hexdigest()[:16]
            part.update(state="placeable", note=("外侧" if instances[0]["side"] == "outside" else "内侧") + "试装",
                        partId=key, trialFit=dict(template=template, size=definition["size"], revision=definition["revision"],
                                                 digest=definition.get("digest"), instances=instances,
                                                 **({k:definition[k] for k in ("datum","bounds","placeholder")}
                                                    if definition.get("datum") else {}),
                                                 **({"lockModel": meta["modelCode"]} if template == "lock" else {}),
                                                 **({"trialLock": trial} if trial else {}),
                                                 **({"upright": True} if upright else {}),
                                                 **({"back": True} if back else {})))
        else:
            if instances:
                del occupied[-len(instances):]
            need(not strict, part["name"] + " · " + part["note"], 409)


def preview_mesh(model, assembly, root, locks=(), structure=None):
    """Layer real catalog meshes on CAD door datums for viewing only. Never modify the machining mesh."""
    faces = {face["id"]: face for face in model.get("faces", [])}
    double = "door_right" in faces
    from fitting_models import matrices
    transforms = iter(matrices(model, assembly, faces, structure))
    for part in assembly:
        fit = part.get("trialFit")
        if not fit:
            continue
        groups = {g["id"]: g for g in locks if g["id"].startswith(part["id"]+"/") and "rule" in g}
        seat = None
        if groups:
            sample = next(iter(groups.values()))
            gauge = faces[sample["face"]]["thickness"]
            wrap = model.get("parameters", {}).get("thickness", {}).get("body", 1.5)
            seat = (sample["kind"], gauge, 19.5+gauge if double else 20+wrap)
        lock = fit["template"] == "lock"
        for index, rule in enumerate(fit["instances"]):
            group = groups.get(part["id"]+"/"+str(index))
            if group:
                rule = group["rule"]
            pose_seat = (*seat, group["frame"]) if group and group.get("frame") else seat
            verts, triangles, (lo, hi), digest = read_asset(root, part["asset"], pose_seat)
            if fit.get("digest") and digest != fit["digest"]:
                raise ValueError("试装模型内容与修订不符")
            right = (rule["face"] if double else model.get("doorHinge")) == "right"
            if fit.get("datum"):
                mat = next(transforms)
                door = (rule.get("frame") or fit["datum"])["surface"] == "door"
                panel = faces["door_right" if double and right else "door"]
                dx = min(panel["origin"][0], panel["origin"][0]+panel["uAxis"][0]*panel["width"]) if door else 0
                offset = (dx, panel["origin"][1], panel["origin"][2]) if door else (0,0,0)
                points = [[round(sum(mat[4*j+i]*v[j] for j in range(3))+mat[12+i]+offset[i],5)
                           for i in range(3)] for v in verts]
                bounds = [[fn(d) for d in zip(*points)] for fn in (min,max)]
                model["parts"].append(dict(id=part["partId"]+("_"+str(index+1) if index else ""),
                    name=part["name"],code=part["code"],group=panel["id"] if door else "body",
                    thickness=None,explode=[0,0,0],bounds=bounds,size=[b-a for a,b in zip(*bounds)],
                    vertices=points,triangles=triangles,color=[.29,.51,.58],valid=True,solids=0,trialFit=True))
                continue
            face = faces["door_right" if double and right else "door"]
            x, y, _, _, turn = pose(fit["template"], fit["size"], rule, right, face["width"], face["height"], fit.get("upright"))
            if group:
                x, y = group["x"], group["y"]
            # Cabinet frame is X right, Y inward, Z up. The right door's CAD U runs to the left.
            x += min(face["origin"][0], face["origin"][0] + face["uAxis"][0]*face["width"])
            y += face["origin"][2]
            inside = rule["side"] == "inside"
            depth = face["origin"][1] + (face["thickness"] if inside else 0)
            reverse = bool(fit.get("back"))
            # The trial models already use the face centre as (0,0,0). Off-centre
            # transmission ends must not displace the lock on the door.
            recenter = fit.get("upright") and not fit.get("trialLock")
            center = (0, (hi[1]+lo[1])/2 if recenter else 0, 0) if lock else (
                (lo[0]+hi[0])/2, (lo[1]+hi[1])/2, hi[2] if reverse else lo[2])
            sign = 1 if inside != reverse else -1
            c, s = (1, 0, -1, 0)[turn], (0, 1, 0, -1)[turn]
            def transform(point):
                a = (point[0]-center[0]) * -sign
                b = point[1]-center[1]
                z = (point[2]-center[2]) * sign
                return [round(x+c*a-s*b, 5), round(depth+z, 5), round(y+s*a+c*b, 5)]
            points = [transform(p) for p in verts]
            bounds = [[fn(v[i] for v in points) for i in range(3)] for fn in (min,max)]
            model["parts"].append(dict(
                id=part["partId"] + ("_"+str(index+1) if index else ""), name=part["name"], code=part["code"],
                group="door_right" if right else "door", thickness=None, explode=[0, 0, 0],
                bounds=bounds, size=[b-a for a,b in zip(*bounds)], vertices=points, triangles=triangles,
                color=[.26, .32, .39] if lock else [.29, .51, .58], valid=True, solids=0, trialFit=True))
    return model
