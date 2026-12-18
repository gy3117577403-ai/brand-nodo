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
import mount_review_views
from workspace_common import encoded, need

SCHEMA = """
CREATE TABLE IF NOT EXISTS material_mount_reviews(
 company TEXT NOT NULL, item TEXT NOT NULL, scope TEXT NOT NULL, revision INTEGER NOT NULL,
 fingerprint TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL,
 PRIMARY KEY(company,item,scope,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
);
"""
SCOPES = {"AE-101:left": ("AE-101", "left"), "AE-101:right": ("AE-101", "right"),
          "AE-202": ("AE-202", "both")}
# Geometry references are deliberately separate from the cabinet assignments.
REFERENCES = {"JN-ATT-026", "JN-ATT-027", "JN-ATT-033", "JN-ATT-009-LIGHT", "JN-ATT-009-LIMIT",
              "JN-AE-EYE-BOLT", "JN-AE-HINGE", "JN-AE-HINGE-PLATE", "JN-AE-LOCK-ROD", "AE-REF-EARTH-200"}
RODS = standards.AE_RODS
LOCKS = {"30102000002", "30104000002"}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def subjects(db, company):
    states = catalog.assignments(db, company)
    rules = fit.latest(db, company)
    usage = standards.latest(db, company)
    info = catalog.catalog(db, company)
    records = {}
    for row in db.execute("SELECT id,kind,metadata FROM price_catalog WHERE company=? AND archived=0 "
                          "AND kind IN ('accessory','auxiliary')", (company,)):
        key = row["id"]
        item = catalog.describe(dict(json.loads(row["metadata"]), id=key, kind=row["kind"]), states)
        targets = [scope for scope, (model, _) in SCOPES.items() if standards.available(item, model, info)]
        if not targets and item["code"] not in REFERENCES:
            continue
        v = item.get("version")
        definition = rules.get((key, v)) or fit.defaults(item) or {}
        source = dict(model=v, code=item["code"], asset=item.get("modelCode"), kind=item["kind"],
                      variant=item.get("standardVariant", standards.VARIANTS.get(item.get("specification"))),
                      selectable=item.get("selectable"), fitting=definition, standard=usage.get(key),
                      builtin=fit.AE_PROFILE["version"])
        cases = {}
        for scope in targets or ["reference"]:
            model = SCOPES.get(scope, ("", ""))[0]
            link = rules.get((ae_linkage.slot(model), ae_linkage.VERSION), {}) if model else {}
            cases[scope] = dict(stamp=digest([source, link, scope]), version=v, rule=definition.get("revision", 0),
                                link=link.get("revision", 0), revision=0, history=[])
        records[key] = cases
    return records


def index(db, company):
    result = subjects(db, company)
    for row in db.execute("SELECT * FROM material_mount_reviews WHERE company=? ORDER BY revision DESC", (company,)):
        case = result.get(row["item"], {}).get(row["scope"])
        if not case:
            continue
        case["revision"] = max(case["revision"], row["revision"])
        current = case["stamp"] == row["fingerprint"]
        detail = json.loads(row["detail"])
        if current and "edition" in detail and "active" not in case:
            case["active"] = detail["edition"]
        if len(case["history"]) < 30 or (current and "edition" in detail):
            case["history"].append(dict(detail, actor=row["actor"], created=row["created"],
                                        revision=row["revision"], matches=current))
    return result


def target(db, company, data):
    key, scope = data.get("id"), data.get("scope")
    need(isinstance(key, str) and isinstance(scope, str), "请选择物料及柜型。")
    case = subjects(db, company).get(key, {}).get(scope)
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
    key, scope, case = target(db, company, data)
    weld, base = ae_outfit.CODES["weld"], ae_outfit.CODES["base"]
    primary = db.execute("SELECT metadata FROM price_catalog WHERE company=? AND id=? AND archived=0",
                         (company, key)).fetchone()
    need(primary, "未找到该物料。", 404)
    meta = json.loads(primary[0])
    code = meta.get("code", "")
    if roof_only:
        need(scope.startswith("AE-101:") and case["version"] and code == weld, "请选择 AE-101 防雨顶。", 404)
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


def build(db, company, key, scope, dims, correction=None):
    """Resolve the selected SKU and its real parent/mating parts through the normal calculation."""
    need(scope in SCOPES, "候选模型尚未绑定 AE 装配规则。")
    model, hand = SCOPES[scope]
    info, items = catalog.catalog(db, company), standards.inventory(db, company)
    item = items.get(key)
    need(item and item.get("version"), "参考件或未绑定模型的物料不能确认独立装配。")
    code = item["code"]
    material = item.get("standardVariant") or standards.VARIANTS.get(item.get("specification")) or "steel"
    spec = standards.parameters(info, dict(dims, model=model, hinge=hand, material=material, thickness=1.5, baseHeight=0))
    base = bom.calculate(info, items, spec, 1, {})
    rows = {r["id"]: r for r in base["rows"] if not r["depth"]}
    steps = []

    def find(article):
        matches = [k for k, v in items.items() if v["code"] == article and bom.compatible(v, spec, info)]
        need(len(matches) == 1, "请核对配套物料 " + article + " 的材质和柜型。")
        return matches[0]

    def add(k, qty=1):
        if k not in rows:
            steps.append(dict(type="add", id=k, qty=qty))

    if code in LOCKS | RODS:
        wanted = find(standards.AE_LARGE_LOCK) if code in RODS else key
        old = next((k for k, r in rows.items() if r["code"] in LOCKS), None)
        if old and old != wanted:
            steps.append(dict(type="replace", id=old, target=wanted, qty=1))
        else:
            add(wanted)
    elif code in inner.POSTS:
        add(find(inner.CODES["leaf"]))
    elif code in (fix.PLATE, fix.RING):
        add(key if code == fix.RING else find(fix.RING), 2)
    else:
        if code in (ae_outfit.CODES["weld"], ae_outfit.CODES["slope"]):
            steps.extend(dict(type="remove", id=k) for k, r in rows.items() if r["code"] == fix.RING)
        if code == ae_outfit.CODES["cover"]:
            add(find(ae_outfit.CODES["base"]))
        qty = 4 if code in fix.WALL else 2 if code == ae_linkage.SEAL else 1
        if code == hinges.TUBE:
            qty = next((r["perUnit"] for r in rows.values() if r["code"] == hinges.HINGE), 1)
        add(key, qty)
    policy = editions.current(db, company)
    policy.pop(editions.key_of(scope, key), None)
    sheet = bom.compose(db, company, "", "mount-review", 0, dict(units=1, spec=spec, steps=steps),
                        None, False, sales_trial=True, mount_policy=policy, mount_trial=(key, correction) if correction else None)
    actual = next((r for r in sheet["rows"] if r["id"] == key and not r["depth"]), None)
    need(actual, "当前规格未带入该物料，请核对配套件和选用条件。")
    need(has_rule(actual, scope, spec), "当前柜型及尺寸下没有启用的安装位置，请核对适用范围。")
    # No price fields or temporary edit history belong to a technical review.
    kept = {k: sheet[k] for k in ("spec", "rows", "linkage", "fixingPlan", "hingePlan", "structurePlan",
                                  "lockPlan", "warnings", "units") if k in sheet}
    # Keep review-only dimensions outside the production plan and its approval token.
    if actual["code"] == ae_outfit.CODES["weld"]:
        fixing = sheet.get("fixingPlan", {})
        wrap = fixing.get("wrap", spec["thickness"])
        w, d = spec["width"], spec["depth"]
        for part in fixing.get("outfit", {}).get("parts", []):
            if part["item"] == key:
                kept["reviewPlate"] = dict(width=round(w-2*wrap, 4), depth=round(d-22.6-wrap, 4),
                    clearance=ae_outfit.FOLD_CLEARANCE,
                    conflicts=[i for i, p in enumerate(part["points"])
                               if ae_outfit.near_fold(w,d,wrap,p["u"],p["v"],p["diameter"])])
    else:
        kept["reviewView"] = mount_review_views.describe(sheet, actual)
    return bom.visible(kept, False)


def trial(db, company, data):
    key, scope, case = target(db, company, data)
    dims = dimensions(data)
    sheet = build(db, company, key, scope, dims)
    if "previewMoves" not in data:
        return sheet
    row = next(r for r in sheet["rows"] if r["id"] == key and not r["depth"])
    moves = data["previewMoves"]
    check_moves(row, moves, case)
    editions.validate(row, scope, moves, sheet)
    correction = dict(moves=moves, version=case["version"], count=int(row["perUnit"]), number=0)
    return build(db, company, key, scope, dims, correction)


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


def save(db, company, data, actor, now):
    key, scope, case = target(db, company, data)
    last = db.execute("SELECT MAX(revision) FROM material_mount_reviews WHERE company=? AND item=? AND scope=?",
                      (company, key, scope)).fetchone()[0] or 0
    need(type(data.get("revision")) is int and data["revision"] == last, "同事已更新本条核对，请重新读取。", 409)
    state, note = data.get("state"), data.get("note")
    need(state in ("confirmed", "issue", "missing", "draft", "pending"), "核对状态无效。")
    need(isinstance(note, str) and len(note) <= 600, "备注请控制在 600 字内。")
    need(note.strip() or state not in ("issue", "missing"), "请记录需要修改或补充的内容。")
    dims = dimensions(data)
    moves = data.get("moves")
    need(isinstance(moves, dict) and len(moves) <= 12, "校正数量无效。")
    if state in ("confirmed", "draft") or moves:
        sheet = build(db, company, key, scope, dims)
        row = next(r for r in sheet["rows"] if r["id"] == key and not r["depth"])
        check_moves(row, moves, case)
    revision = last + 1
    detail = dict(state=state, note=note.strip(), dims=dims, moves=moves, version=case["version"],
                  rule=case["rule"], link=case["link"])
    if state == "confirmed":
        # Drafts, issue reports and pre-edition review history are not releases.
        published = {v["number"]: v for k, _, stamp, v in editions.releases(db, company)
                     if k == editions.key_of(scope, key) and stamp == case["stamp"]}
        active = published.get(max(published, default=1), {"number": 1, "moves": {}})
        restore = data.get("restore")
        clean = {i: a for i, a in moves.items() if any(a)}
        if restore is not None:
            need(type(restore) is int and (restore == 1 or restore in published) and
                 clean == published.get(restore, {"moves": {}})["moves"], "请重新选择本模型的历史版本。", 409)
        if active["moves"] != clean:
            editions.validate(row, scope, clean, sheet)
            detail["edition"] = dict(number=active["number"]+1, moves=clean, version=case["version"],
                                     count=int(row["perUnit"]), **({"restore": restore} if restore else {}))
            if row.get("fitting"):
                detail["edition"]["baseRule"] = row["fitting"]
            candidate = build(db, company, key, scope, dims, detail["edition"])
            added = [w for w in candidate.get("warnings", []) if w not in sheet.get("warnings", [])]
            need(not added, "校正后需要复核，可先保存校正。" + " · ".join(added[:2]))
    db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
               (company, key, scope, revision, case["stamp"], actor, now, encoded(detail)))
    return dict(detail, actor=actor, created=now, revision=revision, matches=True)
