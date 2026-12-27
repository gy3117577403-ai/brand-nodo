"""Bind engineering trials to catalog models and documented AE assembly rules."""

import json
from decimal import Decimal

import price_library
import material_fittings
import material_standards as standards
import sales_door_lock
from engineering_handoff import configuration_packet
from workspace_common import need

A3_CODE = "JN-ATT-010"
A3_SPEC = "A3 · 碳钢"
A3_MODEL = "jn-att-010-v1"
A3_INSTANCE = "a1n1"
A3_DIGEST = "463081a78537e88c74bf93fbe20cd7d462ce1793738217518d081560c7990731"
PART_FIELDS = ("id", "name", "code", "specification", "version", "unit", "perUnit")


def check_sales_options(options, fixing, sheet):
    # The technical lock picker can send restore hints for the previous lock.
    # Only the panel choice drives this sales BOM, never independent overrides.
    if not options:
        return
    locks = {"part:" + row["id"] for row in sheet["rows"] if row.get("code") in standards.STOCK_LOCKS}
    need(set(options) == {"restore"} and sales_door_lock.panel_choice(fixing)
         and set(options["restore"]) <= locks | {"group:门锁"},
         "销售标配须随销售选型调整，不能替换为独立工程标配。")


def check_lock_selection(db, company, draft, previous):
    """An existing trial may stay in its original cabinet, never act as a new choice."""
    def scope(value):
        model = value.get("model")
        if not model and value.get("parameters"):
            model = "AE-101" if value["parameters"]["configuration"]["kind"] == "single" else "AE-202"
        body = value.get("sheetStock", {}).get("body", {})
        return model, value.get("doorHinge", ""), body.get("category") == "stainless"

    def panel_lock(value):
        structure = (value.get("fixingSettings") or {}).get("structure") or {}
        return structure.get("panels", {}).get("lock", {})

    def occupied(value):
        seats = {}
        for p in value.get("parts", value.get("assembly", ())):
            version = p.get("version")
            if type(version) is not int and version is not None:
                version = object()  # Never inherit an incomplete catalogue edition.
            seat = ("part", p["kind"], version, p["id"])
            seats[seat] = seats.get(seat, 0) + p["perUnit"]
        for op in (value.get("assemblyOptions") or {}).get("actions", ()):
            if op["type"] in ("replace", "quantity"):
                seats[op["type"], op["id"], op.get("target", op["id"])] = op["qty"]
        return seats

    if scope(previous) != scope(draft):
        previous = {}
    lock = panel_lock(draft)
    need(standards.approved_lock_mode(lock.get("kind")) or lock == panel_lock(previous),
         standards.LOCK_SELECTION_ERROR, 409)
    old = occupied(previous)
    added = {key[-1] for key, n in occupied(draft).items() if n > old.get(key, 0)}
    if not added:
        return
    # Resolve IDs on the server even for autosave. The submitted name, code and
    # the fact that a fitting has a match are not proof of lock approval.
    placeholders = ",".join("?" for _ in added)
    for raw, rule in db.execute(f"""
            SELECT p.metadata, (SELECT f.definition FROM material_fitting_rules f
                WHERE f.company=p.company AND f.item=p.id
                AND f.version=json_extract(p.metadata,'$.version') ORDER BY revision DESC LIMIT 1)
            FROM price_catalog p WHERE p.company=? AND p.id IN ({placeholders})""", (company, *added)):
        item = json.loads(raw)
        if rule:
            item["fitting"] = json.loads(rule)
        need(not standards.unapproved_lock(item), standards.LOCK_SELECTION_ERROR, 409)


def source_parts(db, task):
    packet = configuration_packet(task)
    parts = []
    # Door controls and strips are fitted by the structural plan. Keep the
    # original picks in the handoff, but never position a second loose model.
    managed = {r["id"] for r in packet["materialBom"]["rows"] if r.get("assemblyRole")
               and not r["depth"]} if packet.get("salesAssembly") else set()
    for kind in price_library.MODEL_KINDS:
        for original in packet["parts"].get(kind, ()):
            if original.get("id") in managed:
                continue
            part = {key: original.get(key) for key in PART_FIELDS}
            row = db.execute(
                "SELECT metadata FROM price_catalog WHERE company=? AND id=? AND archived=0",
                (task["company"], part["id"]),
            ).fetchone()
            meta = material_fittings.at_version(json.loads(row["metadata"]), part["version"]) if row else {}
            matching = all(part[key] == meta.get(key) for key in ("code", "specification", "version"))
            parts.append({
                **part, "kind": kind, "origin": "sales",
                "asset": meta.get("asset") if matching else None,
                "measure": meta.get("measure") if matching else ("metre" if part["unit"] == "米" else "piece"),
            })
    return parts


def catalog_part(db, company, kind, key, version, *, saved_draft=False):
    row = price_library.find(db, company, key)
    meta = material_fittings.at_version(json.loads(row["metadata"]), version)
    # A persisted draft can outlive a catalog move. Rebind only an actual move,
    # leaving the saved draft and earlier releases unchanged.
    if saved_draft and row["kind"] != kind and row["kind"] in price_library.MODEL_KINDS:
        moved = db.execute(
            """SELECT 1 FROM material_batches b, json_each(b.changes) c WHERE b.company=?
               AND json_extract(c.value, '$.id')=? AND json_extract(c.value, '$.before.kind')=?
               AND json_extract(c.value, '$.after.kind')=? LIMIT 1""", (company, key, kind, row["kind"]),
        ).fetchone()
        if moved:
            kind = row["kind"]
    need(row["kind"] == kind and meta["selectable"], "该档案不可用于这一组工程选配。", 403)
    need(meta["version"] == version, "型号已换版，请从当前价格库重新选用。", 409)
    return {"id": key, "kind": kind, **{field: meta[field] for field in
            ("name", "code", "specification", "version", "unit", "asset", "measure")}}


def selections(db, task, initial, saved, raw, *, saved_draft=False):
    if raw is None:
        return saved if saved is not None else initial
    need(isinstance(raw, list) and len(raw) <= 300, "工程选配格式无效或超出 300 行。")
    sources = {part["id"]: part for part in initial}
    previous = {part["id"]: part for part in saved or ()}
    seen = set()
    result = []
    for choice in raw:
        need(isinstance(choice, dict), "工程选配格式无效。")
        key, kind, version = choice.get("id"), choice.get("kind"), choice.get("version")
        need(isinstance(key, str) and price_library.ITEM_KEY.fullmatch(key) and key not in seen
             and kind in price_library.MODEL_KINDS
             and (version is None or type(version) is int and version > 0)
             and "version" in choice, "选配档案、分类或模型版次无效。")
        seen.add(key)
        source = sources.get(key)
        retained = next((part for part in (previous.get(key), source)
                         if part and part["kind"] == kind and part["version"] == version), None)
        record = retained if retained is not None else catalog_part(
            db, task["company"], kind, key, version, saved_draft=saved_draft)
        raw_quantity = str(choice.get("perUnit", ""))
        need(price_library.QUANTITY.fullmatch(raw_quantity), "每台用量最多保留三位小数。")
        quantity = Decimal(raw_quantity)
        by_length = record["measure"] == "metre"
        need(0 < quantity <= 10000 and (by_length or quantity % 1 == 0),
             "每台用量须大于零且不超过 10000，计件用量须为整数。")
        inherited = source and source["kind"] == kind and source["version"] == version and source["perUnit"] == quantity
        offset = choice.get("placement")
        if offset is not None:
            need(record["code"] == A3_CODE and isinstance(offset, dict) and set(offset) == {"u", "v"}
                 and all(type(value) in (int, float) and -1000 <= value <= 1000
                         for value in offset.values()), "此自制件的安装偏移无效。")
        custom = material_fittings.overrides(choice.get("fitOverrides"))
        need(not (custom and offset), "请只使用一种安装定位方式。")
        clean = {field: value for field, value in record.items()
                 if field not in ("placement", "fitOverrides", "trialFit", "partId", "state", "note", "cabinetMount")}
        result.append({
            **clean, "perUnit": float(quantity) if by_length else int(quantity),
            "origin": "sales" if inherited and not offset and not custom else "engineering",
            **({"cabinetMount": choice["cabinetMount"]} if choice.get("cabinetMount") is not None else {}),
            **({"fitOverrides": custom} if custom else {}),
            **({"placement": offset} if offset and any(offset.values()) else {}),
        })
    return result


def placement(task, source, dimensions, parts, *, local=False, db=None, strict=True, boxes=()):
    base_height = None if local else configuration_packet(task)["specs"].get("baseHeight")
    supported = (source.get("model", "AE-202") == "AE-202"
                 and dimensions["width"] == 1000 and dimensions["depth"] == 300
                 and dimensions["height"] in (700, 801) and source["material"] == "SECC"
                 and source["thickness"] == 1.5 and base_height in (None, "", "0", 0))
    a3_count = sum(part["perUnit"] for part in parts
                   if part["code"] == A3_CODE)
    rows = []
    for part in sorted(parts, key=lambda part: (part["kind"], str(part["id"]))):
        state = "review"
        note = "请核对安装面、定位和装配依据。"
        if part["version"] is None:
            state, note = "unlinked", "请关联对应版次的模型。"
        elif part["code"] == A3_CODE:
            if (part["asset"] != A3_MODEL or part["version"] != 1
                    or part["specification"] != A3_SPEC or part["measure"] != "piece"):
                note = "请匹配 A3 碳钢按件档案及 V01 模型。"
            elif a3_count != 1:
                note = "旧版右门试装规则每柜适用 1 件。"
            elif not supported:
                note = "请按 AE-202 右门装配规则核对柜体规格。"
            else:
                state, note = "placeable", "右门内侧"
        elif part["code"] == "JN-ATT-011":
            note = "请核对 A4 安装孔距和右门定位基准。"
        need(not part.get("placement") or state == "placeable", "当前规格缺少该自制件的安装定位依据。")
        rows.append({**part, "state": state, "note": note,
                     "partId": A3_INSTANCE + "_model" if state == "placeable" else None})
    if db is not None and rows:
        material_fittings.bind(db, task["company"], source, dimensions, rows, strict=strict, boxes=boxes)
    return rows


def cad_accessories(parts):
    piece = next((part for part in parts if part["state"] == "placeable" and not part.get("trialFit")), None)
    if not piece:
        return []
    # AE-202 right-door trial placement from the legacy A3 V01 source rule.
    return [{
        "id": A3_INSTANCE, "face": "door_right", "side": "inside",
        **piece.get("placement", {"u": 0, "v": 0}), "rotation": 0,
        "anchor": "center", "anchorV": "center", "height": 430.8, "thickness": 2, "overhang": 0,
        "definition": {
            "id": "jn-att-010", "name": "A3 资料盒", "code": A3_CODE, "kind": "step", "status": "pending",
            "version": 1, "assetHash": A3_DIGEST, "assetPath": f"library/{A3_DIGEST}.step",
            "size": [342.1, 430.8, 90], "bounds": [[-171.05, 0, -20], [171.05, 430.8, 70]],
            "source": "AE-202 右门内侧试装定位", "holes": [],
            "mount": {"unit": "mm", "datum": [0, 215.4, -20], "normal": "z", "up": "y",
                      "throughPanel": False, "clearance": 0},
            "rules": {"faces": ["door_right"], "maxQuantity": 1, "minThickness": 2, "maxThickness": 2},
        },
    }]


def public_parts(parts):
    return [{key: value for key, value in part.items() if key not in ("asset", "measure")}
            for part in parts]


def verify_assembly_mesh(parts, accessories):
    by_id = {part.get("id"): part for part in parts if part.get("accessoryId")}
    for item in accessories:
        part = by_id.get(item["id"] + "_model", {})
        if (part.get("accessoryId") != item["id"] or part.get("group") != item["face"]
                or part.get("definitionVersion") != item["definition"]["version"]
                or not part.get("valid") or not part.get("solids")):
            raise ValueError("柜体网格缺少当前版本的自制件装配")
