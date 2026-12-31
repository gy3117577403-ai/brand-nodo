"""Company-scoped price catalog and versioned quote-line selections."""

import hashlib
import json
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode

import ae_kits
import catalog_corrections
import material_catalog
import material_structure
import material_face_prices
import material_standards as standards
import price_changes
import sheet_rates
from workspace_common import encoded, need, string


BASE = "/api/price-library"
MODEL_LABELS = material_catalog.LABELS
MODEL_KINDS = material_catalog.KINDS
LEGACY_PART_LABELS = {
    "附件": MODEL_LABELS["accessory"],
    "辅料": MODEL_LABELS["auxiliary"],
    "外购件": MODEL_LABELS["auxiliary"],
}
RATE_KINDS = ("sheet", "coating", "packaging")
# A company has one freight rate. It can be edited but not created or archived
# from the generic rate forms, and a read never seeds the price catalogue.
FREIGHT_ID = "freight-rate-1"
DEFAULT_FREIGHT = "1.0000"
KINDS = (*MODEL_KINDS, *RATE_KINDS, "freight")
BASIS = sheet_rates.BASES
SHEET_CATEGORIES = ("冷轧板", "不锈钢板", "镀锌板", "碳钢")
COATING_FINISHES = ("平光", "橘纹")
COLOR_PREFIX = "色号附加·"
LIBRARY_ROLES = {"admin", "engineering", "costing"}
VIEWER_ROLES = {"admin", "engineering"}
EDITOR_ROLES = {"admin", "costing"}
HISTORY_ROLES = {"admin", "costing"}
ASSET_KEY = re.compile(r"[a-z0-9][a-z0-9_-]{0,100}-v[1-9][0-9]*")
ITEM_KEY = re.compile(r"(?:accessory|auxiliary|sheet|coating|packaging)-(?:rate-|model-)?[1-9][0-9]*")
MONEY = re.compile(r"(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?")
QUANTITY = re.compile(r"(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,3})?")
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
SCHEMA = """
CREATE TABLE IF NOT EXISTS price_catalog(
 company TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, metadata TEXT NOT NULL,
 price TEXT, basis TEXT NOT NULL, note TEXT NOT NULL, revision INTEGER NOT NULL,
 archived INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(company,id)
);
CREATE INDEX IF NOT EXISTS price_catalog_kind ON price_catalog(company,kind);
CREATE TABLE IF NOT EXISTS material_cost_library(
 company TEXT PRIMARY KEY, payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS material_first_categories(
 company TEXT NOT NULL, item TEXT NOT NULL, identity TEXT NOT NULL, category TEXT NOT NULL,
 PRIMARY KEY(company,item), FOREIGN KEY(company,item) REFERENCES price_catalog(company,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS price_recent_views(
 company TEXT NOT NULL, member TEXT NOT NULL, item_id TEXT NOT NULL,
 model_version INTEGER, opened_at TEXT NOT NULL,
 PRIMARY KEY(company,member,item_id),
 FOREIGN KEY(company,item_id) REFERENCES price_catalog(company,id)
);
CREATE INDEX IF NOT EXISTS price_recent_views_order ON price_recent_views(company,member,opened_at DESC);
""" + ae_kits.SCHEMA + material_catalog.SCHEMA + standards.SCHEMA + price_changes.SCHEMA + material_face_prices.SCHEMA


def ensure_schema(db):
    columns = {column["name"] for column in db.execute("PRAGMA table_info(price_catalog)")}
    if "archived" not in columns:
        db.execute("ALTER TABLE price_catalog ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")
    ae_kits.register(db)


def normalized_price(value, may_be_empty):
    if value in (None, "") and may_be_empty:
        return None
    need(isinstance(value, str) and MONEY.fullmatch(value) and Decimal(value) > 0,
         "请填写大于零的单价，最多四位小数。")
    return format(Decimal(value), ".4f")


def _default_freight(company):
    meta = dict(name="自动运费", code="", category="成本运费", specification="按计价重量",
                unit="kg", measure="", modelCode="", modelStatus="", version=None,
                asset=None, thumbnail=False, mesh=False, selectable=False, effectiveFrom="")
    return dict(company=company, id=FREIGHT_ID, kind="freight", metadata=encoded(meta), price=DEFAULT_FREIGHT,
                basis=BASIS[0], note="自动计重", revision=0)


def _freight_record(db, company):
    row = db.execute("SELECT * FROM price_catalog WHERE company=? AND id=? AND kind='freight' AND archived=0",
                     (company, FREIGHT_ID)).fetchone()
    if row and MONEY.fullmatch(row["price"] or "") and Decimal(row["price"]) > 0:
        return row
    return dict(_default_freight(company), revision=row["revision"] if row else 0)


def freight_rate(db, company):
    return float(_freight_record(db, company)["price"])


def _save_freight_rate(db, company, data, allowed_kinds):
    need("freight" in allowed_kinds, "当前岗位无权维护运费单价。", 403)
    amount = normalized_price(data.get("price"), False)
    revision = data.get("revision")
    need(type(revision) is int and 0 <= revision < 2 ** 63, "价格档案版本无效。")
    if revision == 0:
        row = _default_freight(company)
        written = db.execute(
            """INSERT OR IGNORE INTO price_catalog(company,id,kind,metadata,price,basis,note,revision)
               VALUES(:company,:id,:kind,:metadata,:price,:basis,:note,1)""", dict(row, price=amount))
    else:
        written = db.execute(
            """UPDATE price_catalog SET price=?, revision=revision+1
               WHERE company=? AND id=? AND kind='freight' AND archived=0 AND revision=?""",
            (amount, company, FREIGHT_ID, revision))
    need(written.rowcount == 1, "运费单价已更新，请重新打开后再修改。", 409)
    return find(db, company, FREIGHT_ID)


def _part_freight(meta, details):
    if "freightMode" not in details and "freightUnitKg" not in details:
        return
    mode = details.get("freightMode")
    need(mode in ("auto", "include", "exempt", "pending"), "请选择运费计重方式。")
    weight = details.get("freightUnitKg")
    if mode == "include":
        need(type(weight) in (str, int, float) and len(str(weight)) <= 15
             and re.fullmatch(r"(?:0|[1-9][0-9]{0,5})(?:\.[0-9]{1,6})?", str(weight))
             and Decimal(str(weight)) > 0, "请填写大于零的单件重量，最多六位小数。")
        meta["freightUnitKg"] = float(weight)
    else:
        need(weight in (None, ""), "所选计重方式无需填写单件重量。")
        meta.pop("freightUnitKg", None)
    if mode == "auto":
        meta.pop("freightMode", None)
    else:
        meta["freightMode"] = mode


def snapshot_records(company, snapshot, *, assets=None):
    if assets is not None:
        need(assets.is_dir(), "价格库模型目录不存在。")
    need(isinstance(snapshot, dict) and snapshot.get("company") == company, "价格资料不属于当前工作区。", 403)
    rows = snapshot.get("items")
    need(isinstance(rows, list) and len(rows) <= 20000, "价格目录格式无效。")
    records = []
    keys = set()
    for item in rows:
        need(isinstance(item, dict), "价格档案格式无效。")
        key, kind = item.get("id"), item.get("kind")
        need(isinstance(key, str) and ITEM_KEY.fullmatch(key) and kind in KINDS and key.startswith(kind + "-"),
             "价格档案标识无效。")
        need(key not in keys, f"价格档案重复：{key}。")
        keys.add(key)
        asset = item.get("asset")
        need(asset is None or isinstance(asset, str) and ASSET_KEY.fullmatch(asset), "模型版本标识无效。")
        metadata = {
            name: string(item.get(name), 240)
            for name in ("code", "name", "specification", "category", "unit", "modelCode", "modelStatus", "measure", "effectiveFrom")
        }
        metadata.update(asset=asset, version=item.get("version"), thumbnail=item.get("thumbnail") is True,
                        mesh=item.get("mesh") is True, selectable=item.get("selectable") is True)
        if kind in MODEL_KINDS and item.get("materialModel"):
            metadata["materialModel"] = string(item["materialModel"], 120)
        if kind in MODEL_KINDS and item.get("modelNote"):
            metadata["modelNote"] = string(item["modelNote"], 240)
        if kind in MODEL_KINDS:
            _part_freight(metadata, item)
        need(metadata["name"] and metadata["unit"], "价格档案缺少名称或单位。")
        if assets is not None:
            for preview, label in (("mesh", "三维网格"), ("thumbnail", "封面")):
                if metadata[preview]:
                    need(asset_path(assets, asset, preview), f"价格档案 {key} 缺少{label}资源。")
        price = normalized_price(item.get("price"), kind in MODEL_KINDS)
        basis = item.get("basis")
        need(basis in BASIS, "价格性质无效。")
        records.append((company, key, kind, encoded(metadata), price, basis, string(item.get("note"), 240), 1))
    return records


def import_snapshot(db, company, path, *, assets=None):
    records = snapshot_records(company, json.loads(path.read_text(encoding="utf-8")), assets=assets)
    with db:
        if not db.in_transaction:
            db.execute("BEGIN IMMEDIATE")
        directory = material_catalog.directory
        existing = directory.read_items(db, company)
        inserted = 0
        for record in records:
            added = db.execute(
                "INSERT OR IGNORE INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) VALUES(?,?,?,?,?,?,?,?)",
                record,
            ).rowcount
            inserted += added
            if added and record[2] in MODEL_KINDS and existing:
                targets = directory.inherited_scope(existing, json.loads(record[3]), record[1])
                if targets is not None:
                    db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)",
                               (company, record[1], encoded(targets)))
        ae_kits.register(db, company)
    return {"records": len(records), "inserted": inserted, "retained": len(records) - inserted}


def find(db, company, key):
    row = db.execute("SELECT * FROM price_catalog WHERE company=? AND id=? AND archived=0", (company, key)).fetchone()
    need(row, "价格档案不存在。", 404)
    return row


def record_view(db, company, member, key, data, opened_at):
    row = find(db, company, key)
    need(row["kind"] in MODEL_KINDS, "此价格类别不支持最近使用。", 404)
    version = data.get("version")
    need("version" in data and (version is None or type(version) is int and version > 0),
         "模型版次无效。")
    need(json.loads(row["metadata"]).get("version") == version, "资料已换版，请重新打开。", 409)
    db.execute(
        """INSERT OR REPLACE INTO price_recent_views(company,member,item_id,model_version,opened_at)
           VALUES(?,?,?,?,?)""",
        (company, member, key, version, opened_at),
    )
    return {"id": key}


def recent_views(db, company, member):
    rows = db.execute(
        """SELECT c.id,c.kind,c.metadata,v.model_version,v.opened_at
           FROM price_recent_views v JOIN price_catalog c ON c.company=v.company AND c.id=v.item_id
           WHERE v.company=? AND v.member=? AND c.archived=0
             AND json_extract(c.metadata,'$.version') IS v.model_version
           ORDER BY v.opened_at DESC,v.rowid DESC LIMIT 3""",
        (company, member),
    )
    return [
        {"id": row["id"], "kind": row["kind"], "name": json.loads(row["metadata"])["name"],
         "version": row["model_version"], "openedAt": row["opened_at"]}
        for row in rows
    ]


def metadata_for(row):
    if row["kind"] == "sheet":
        return sheet_rates.metadata(row["metadata"])
    meta = json.loads(row["metadata"])
    # An older import can still carry the retired library discriminator.
    meta.pop("supplySource", None)
    return meta


def workspace_models(database):
    path = Path(database)
    return path.with_name(path.name + ".models")


def asset_path(root, asset, kind):
    if not root or not asset or not ASSET_KEY.fullmatch(asset):
        return None
    # A workbench can extend a read-only catalog. Existing keys always resolve there first.
    if isinstance(root, tuple):
        original, workspace = root
        return asset_path(original, asset, kind) or asset_path(workspace, asset, kind)
    directory = (root / ("meshes" if kind == "mesh" else "thumbnails")).resolve()
    path = (directory / (asset + (".json" if kind == "mesh" else ".png"))).resolve()
    return path if path.parent == directory and path.is_file() else None


def preview_url(key, kind, scope="", scale=None):
    query = "&".join(x for x in (scope, "scale=2" if scale == 2 else "") if x)
    return f"{BASE}/asset/{key}/{kind}" + ("?" + query if query else "")


def preview_links(key, meta, asset, *, root, covers, view, scope="", assembly=False):
    """The directory and the quote picker must resolve both files from the same model."""
    label = catalog_corrections.preview_kind(key, meta)
    if label == "gd60":
        scope = "&".join(filter(None, (scope, "preview=" + catalog_corrections.GD60)))
    mesh_scope = scope
    if meta.get("customModel") and not assembly:
        mesh_scope = "&".join(filter(None, (scope, "version=" + str(meta["version"]))))
    mesh = view and meta.get("mesh") and asset_path(root, asset, "mesh")
    thumb = meta.get("thumbnail") and asset_path(root, asset, "thumbnail")
    links = dict(meshUrl=preview_url(key, "mesh", mesh_scope) if mesh else None,
                 imageUrl=preview_url(key, "thumbnail", scope) if thumb else None,
                 image2x=preview_url(key, "thumbnail", scope, scale=2)
                 if thumb and asset_path(covers, asset, "thumbnail") else None)
    if mesh and not assembly:
        # Scope the identity to the authorized asset. Price-only revisions must not
        # recreate a live directory viewer, and no local paths leave the server.
        links["previewAsset"] = hashlib.sha256(f"{scope}|{mesh}".encode()).hexdigest()
    if assembly and mesh and not thumb:
        links["imageUrl"] = preview_url(key, "thumbnail", scope + "&project=1")
    if label:
        links["previewKind"] = label
    return links


def public_record(row, *, root, covers, view, editable, scope=""):
    meta = metadata_for(row)
    if row["kind"] == "sheet":
        meta.pop("thicknessMm", None)
        meta["specification"] = meta.get("supplyCondition", "")
    # Computed commercial fields must come only from the authorized management read.
    for field in material_face_prices.MANAGEMENT_FIELDS:
        meta.pop(field, None)
    # Only translate the public model category. Pricing and edits use the stored metadata.
    if row["kind"] in MODEL_KINDS:
        meta["cabinetGroup"] = material_catalog.directory.cabinet_group(meta, row["id"])
        meta["category"] = material_catalog.display_category(row["kind"], meta.get("category", ""))
        editable = editable and meta.get("selectable") is True
    history = meta.pop("modelArchive", [])
    if view and history:
        meta["modelHistory"] = [dict(version=x["version"],format=x["format"],revision=x["revision"]) for x in history]
    if row["kind"] == "coating":
        meta.update(name=meta.get("specification", ""), code="")
    # Corrections are presentation only. Neither the original drawing metadata
    # nor the price, fitting revision or stock selection is rewritten here.
    meta.pop("modelSource", None)
    meta.pop("previewKind", None)
    asset = catalog_corrections.resolve(row["id"], meta, root)
    links = preview_links(row["id"], meta, asset, root=root, covers=covers, view=view, scope=scope)
    for field in ("asset", "mesh", "thumbnail"):
        meta.pop(field, None)
    if not view:
        meta.pop("modelNote", None)
    return dict(
        meta, id=row["id"], kind=row["kind"], price=row["price"],
        basis=price_changes.unit_basis(row["kind"], row["price"], row["basis"]),
        note=row["note"], revision=row["revision"], editable=editable, **links,
        modelStatus="restricted" if not view and meta["version"] else
        ("no_mesh" if meta["modelStatus"] in {"available", "pending"} and not links["meshUrl"] else meta["modelStatus"]),
    )


def attach_first_categories(db, company, rows):
    catalog = {r["item"]: r for r in db.execute(
        "SELECT * FROM material_first_categories WHERE company=?", (company,))}
    for item in rows:
        record = catalog.get(item["id"])
        if not record or json.loads(record["identity"]) != [
            item.get(k) for k in ("code", "name", "specification", "unit", "material")
        ]:
            continue
        item["firstCategory"] = record["category"]


def sales_price(meta):
    value = str(meta.get("salesPrice") or "")
    if MONEY.fullmatch(value) and Decimal(value) > 0:
        return Decimal(value)
    return None


def hide_prices(item):
    for field in ("salesPrice", *material_face_prices.MANAGEMENT_FIELDS):
        item.pop(field, None)
    item.update(price=None, basis="", note="")
    return item


def can_open_library(role, *, office):
    return role in LIBRARY_ROLES or (office and role == "sales")


def can_preview_models(role, *, office):
    return role in VIEWER_ROLES or (office and role == "sales")


def maintenance_kinds(role, *, office, maintain):
    if not office:
        return KINDS if role in EDITOR_ROLES else ()
    if role in {"sales", "admin"}:
        return KINDS
    return MODEL_KINDS if role in EDITOR_ROLES and maintain else ()


def ae_picking(fields):
    if fields is None:
        return False
    model, series = (str(fields.get(k) or "").strip().upper() for k in ("model", "series"))
    return (model in standards.AE["doors"] or model in ("AE_SINGLE", "AE_DOUBLE")
            or series == "AE" or not (model or series))


def _manual_options(db, company, info, ctx):
    if not ctx or ctx.get("series") in ("", "JA", "JE") or ae_picking(ctx):
        return None
    from standard_library import manual_options
    return manual_options(db, company, info, ctx)


def directory(db, company, kind, role, root, covers, quote=None, line=None, *, office=False, maintain=False,
              picking=None, assembly=False, assembly_items=()):
    need(kind in KINDS, "价格库分类无效。")
    scoped = bool(quote and line)
    if scoped:
        need(kind in MODEL_KINDS, "报价选料分类无效。")
    else:
        need(can_open_library(role, office=office),
             "请从报价原单的「添加自制件」或「添加采购件」打开选料。", 403)
    # A historical model can resolve its own pinned assets without requesting
    # the entire management catalogue. Never mix this read with a picker.
    if assembly_items:
        need((scoped or picking is None) and not assembly and kind == "auxiliary"
             and len(assembly_items) <= 300 and all(ITEM_KEY.fullmatch(key) for key in assembly_items),
             "请从原有装配清单查询历史物料。")
        if scoped:
            # The handler already checked access to this quote. A pinned read
            # must match its own saved line, never another line or a new pick.
            saved = db.execute("SELECT fields FROM lines WHERE quote_id=? AND id=?", (quote, line)).fetchone()
            fields = json.loads(saved["fields"]) if saved else {}
            parts = (fields.get("catalogParts") or {}).get(kind, [])
            rows = (fields.get("materialBom") or {}).get("rows", [])
            pinned = {p["id"] for p in [*parts, *rows] if p.get("code") in material_catalog.fittings.TRIAL_LOCKS}
            need(set(assembly_items) <= pinned, "只能查看本条报价中原有的门锁。", 403)
    scope = urlencode({"quote": quote, "line": line}) if scoped else ""
    editable = not scoped and kind in maintenance_kinds(role, office=office, maintain=maintain)
    view = scoped or can_preview_models(role, office=office)
    records = [_freight_record(db, company)] if kind == "freight" else db.execute(
        "SELECT * FROM price_catalog WHERE company=? AND kind=? AND archived=0 ORDER BY id", (company, kind))
    if kind == "sheet":
        records = list(records)
        duplicate_ids = {key for group in sheet_rates.equivalents(records).values() for key in group}
        records = [r for r in records if r["id"] not in duplicate_ids]
    rows = [
        public_record(row, root=root, covers=covers, view=view, editable=editable, scope=scope)
        for row in records if (not assembly_items or row["id"] in assembly_items)
        and (not scoped or json.loads(row["metadata"])["selectable"])
    ]
    management = {}
    if kind in MODEL_KINDS:
        ae_kits.describe(db, company, rows)
        info = material_catalog.catalog(db, company)
        states = material_catalog.assignments(db, company)
        manager = role in material_catalog.MANAGERS
        picking = picking if picking is not None else ({} if scoped else None)
        ctx = material_catalog.context(info, **picking) if picking is not None else None
        fit_rules = material_catalog.fittings.latest(db, company)
        from mount_stud_rule import lock_brace_registered
        lock_brace = lock_brace_registered(db, company)
        detached = material_catalog.detached_groups(db, company) if ctx and not ctx["strict"] else set()
        rows = [material_catalog.fittings.describe(
                    material_catalog.describe(row, states, ctx, detached=detached), fit_rules, lock_brace)
                for row in rows if not ctx or row.get("selectable")]
        if not ctx:
            # Draw cross-library labels from the same snapshot as the BOM. Never expose
            # inventory pricing or attach rule suggestions to a quote picker.
            inventory = standards.inventory(db, company)
            relations = standards.catalog_relations(info, inventory)
            if not assembly:
                from standard_library import catalog_rules
                catalog_rules(db, company, info, inventory, relations)
            for item in rows:
                if item["id"] in inventory:
                    item["standard"] = inventory[item["id"]]["standard"]
        # An assembly may need the full stock rules, but must not download trial locks.
        # The material library still supports reviewing individual source models.
        if scoped and assembly_items:
            rows = [row for row in rows if row["code"] in material_catalog.fittings.TRIAL_LOCKS]
        elif assembly or ae_picking(ctx):
            rows = [row for row in rows if not standards.unapproved_lock(row)]
        if not ctx:
            info["relations"] = {row["id"]: relations[row["id"]] for row in rows if row["id"] in relations}
        if ctx and not assembly and not assembly_items:
            choices = _manual_options(db, company, info, ctx)
            if choices is not None:
                for item in rows:
                    item["manualOption"] = item["id"] in choices and not item.get("kitId")
        if ctx and not manager:
            rows = [row for row in rows if row["applicable"]]
        if ctx and ctx.get("model") and manager and not scoped:
            import mount_reviews
            mount_reviews.confirmed_picks(db, company, ctx["model"], [
                r for r in rows if r["applicable"] and r["code"] in (mount_reviews.ae_outfit.CODES["weld"], standards.AE_LARGE_LOCK)
            ])
        if not ctx and not scoped:
            attach_first_categories(db, company, rows)
        else:
            for item in rows:
                if scoped and role in ("sales", "admin"):
                    item["hasSalesPrice"] = sales_price(item) is not None
                item.pop("salesPrice", None)
        info["structure"] = material_structure.describe(db, company, rows)
        info["canRetire"] = manager and role == "admin" and not ctx and not scoped and editable
        management = dict(materialCatalog=info, picking=ctx, canInspect=manager,
                          canManage=manager and not ctx)
        if (kind == "accessory" and picking is None and not scoped and not assembly
                and not (office and role == "engineering")):
            if material_face_prices.can_read(role, office):
                management.update(displayDefaults=material_face_prices.display_defaults(db, company),
                                  canChooseDisplay=role == "admin" and editable)
            management.update(material_face_prices.attach(
                db, company, rows, material_face_prices.can_read(role, office),
                material_face_prices.can_write(role, office, maintain)))
    if office and kind in MODEL_KINDS and (role == "engineering" or (role == "sales" and scoped)):
        for item in rows:
            hide_prices(item)
            item["priceHidden"] = True
    return {
        **management, "items": rows,
        "configured": bool(db.execute("SELECT 1 FROM price_catalog WHERE company=? LIMIT 1", (company,)).fetchone()),
        "canMaintain": editable,
        "canReadHistory": not scoped and role in HISTORY_ROLES,
    }


def material_options(db, company):
    rows = db.execute(
        "SELECT metadata, archived FROM price_catalog WHERE company=? AND kind='sheet' ORDER BY id",
        (company,),
    ).fetchall()
    today = date.today().isoformat()
    options = {}
    for row in rows:
        if row["archived"]:
            continue
        entry = json.loads(row["metadata"])
        code = string(entry.get("code"), 120)
        category = string(entry.get("category"), 40)
        value = code or category
        effective = entry.get("effectiveFrom")
        if not value or (effective and effective > today) or value.casefold() in options:
            continue
        name = entry.get("name")
        label = (name if name and name != code else category) if code else ""
        options[value.casefold()] = {"value": value, "label": f"{label} · {value}" if label and label != value else value}
    return {"configured": bool(rows), "items": list(options.values())}


def coating_specifications(db, company):
    today = date.today().isoformat()
    options = {}
    for row in db.execute("""SELECT metadata FROM price_catalog
                             WHERE company=? AND kind='coating' AND archived=0 ORDER BY id""", (company,)):
        entry = json.loads(row["metadata"])
        spec = string(entry.get("specification"), 160)
        if spec and not spec.startswith(COLOR_PREFIX) and (entry.get("effectiveFrom") or "") <= today:
            options.setdefault(spec.casefold(), spec)
    return {"items": [{"value": spec, "label": spec} for spec in options.values()]}


def check_revision(row, data):
    need(type(data.get("revision")) is int and data["revision"] == row["revision"],
         "价格档案已更新，请重新打开后再修改。", 409)


def price_terms(kind, data):
    amount = normalized_price(data.get("price"), kind in MODEL_KINDS)
    basis = data.get("basis")
    if kind == "coating" and basis is None:
        return amount, BASIS[0], "在喷涂价格库维护纹理原料单价"
    allowed = BASIS if kind != "coating" else BASIS[:2]
    need(basis in allowed, "请选择价格性质。")
    note = string(data.get("note"), 240)
    need(amount is None or note, "请填写取价依据。")
    return amount, basis, note


def effective_date(value):
    value = string(value, 10)
    need(DATE.fullmatch(value), "请选择有效的生效日期。")
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        need(False, "请选择有效的生效日期。")


def rate_details(kind, details):
    need(isinstance(details, dict), "请填写价格档案详情。")
    if kind == "sheet":
        category = string(details.get("category"), 40)
        need(category in SHEET_CATEGORIES, "请选择板材类别。")
        code = string(details.get("code"), 120)
        condition = string(details.get("supplyCondition"), 120)
        need(code or category != "不锈钢板", "请填写不锈钢牌号。")
        effective = details.get("effectiveFrom")
        meta = dict(category=category, code=code, name=code or category, supplyCondition=condition,
                    specification=condition, unit="kg", effectiveFrom=effective_date(effective) if effective else "")
        meta["density"] = sheet_rates.input_density(details, meta)
        return meta
    if kind == "coating":
        finish = string(details.get("specification"), 40)
        need(finish in COATING_FINISHES or finish.startswith(COLOR_PREFIX), "请选择喷涂纹理或色号附加费。")
        today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
        return dict(category="自喷原料", code="", name=finish, specification=finish, unit="㎡", effectiveFrom=today)
    effective_from = effective_date(details.get("effectiveFrom"))
    name = string(details.get("name"), 80)
    unit = string(details.get("unit"), 16)
    need(name and unit, "请填写包装名称和计价单位。")
    return dict(category="包装", code="", name=name, specification=string(details.get("specification"), 160),
                unit=unit, effectiveFrom=effective_from)


def rate_identity(kind, meta):
    if kind == "sheet":
        return sheet_rates.identity(meta)
    return (meta["specification"],)


def _sheet_aliases(db, company, key):
    rows = db.execute("SELECT * FROM price_catalog WHERE company=? AND kind='sheet' AND archived=0", (company,))
    groups = sheet_rates.equivalents(rows)
    need(not any(key in ids for ids in groups.values()), "该板料价格已合并，请刷新后维护。", 409)
    return groups.get(key, [])


def _archive_aliases(db, company, aliases):
    # Only on explicit maintenance of a consolidated material. The previous bytes
    # stay in the archive, never resurfacing as a second price after an edit.
    db.executemany("UPDATE price_catalog SET archived=1,revision=revision+1 "
                   "WHERE company=? AND kind='sheet' AND id=? AND archived=0", [(company, k) for k in aliases])


def check_rate_duplicate(db, company, kind, key, meta, aliases=()):
    if kind == "packaging":
        return
    if kind == "coating" and meta["specification"].startswith(COLOR_PREFIX):
        color = meta["specification"][len(COLOR_PREFIX):]
        linked = db.execute("SELECT entry FROM selection_foundation WHERE company=? AND kind='color' AND code=?",
                            (company, color)).fetchone()
        need(linked and json.loads(linked[0]).get("surcharge"), "请先在色号库启用该色号的附加费。")
    identity = rate_identity(kind, meta)
    existing = db.execute(
        "SELECT * FROM price_catalog WHERE company=? AND kind=? AND archived=0 AND id<>?",
        (company, kind, key),
    )
    need(all(rate_identity(kind, metadata_for(row)) != identity for row in existing if row["id"] not in aliases),
         "该纹理已有价格，请编辑原档案。" if kind == "coating"
         else "该材质、牌号和供货条件已登记，请编辑原档案。", 409)


def create_price(db, company, data, *, allowed_kinds=KINDS):
    kind = data.get("kind")
    need(kind in RATE_KINDS, "请选择可新建的价格分类。")
    need(kind in allowed_kinds, "当前岗位无权维护此类价格档案。", 403)
    key = f"{kind}-local-{uuid.uuid4().hex}"
    meta = dict(measure="", modelCode="", modelStatus="", version=None, asset=None,
                thumbnail=False, mesh=False, selectable=False, effectiveFrom="")
    meta.update(rate_details(kind, data.get("details")))
    check_rate_duplicate(db, company, kind, key, meta)
    amount, basis, note = price_terms(kind, data)
    db.execute(
        "INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) VALUES(?,?,?,?,?,?,?,1)",
        (company, key, kind, encoded(meta), amount, basis, note),
    )
    return find(db, company, key)


def update_price(db, company, key, data, *, allowed_kinds=KINDS, actor="local", restoring=False, kit=None):
    if key == FREIGHT_ID:
        return _save_freight_rate(db, company, data, allowed_kinds)
    row = find(db, company, key)
    kind = row["kind"]
    need(kind in allowed_kinds, "当前岗位无权维护此类价格档案。", 403)
    check_revision(row, data)
    # Weight maintenance is independent of monetary terms, including legacy
    # records with no price source. Do not add an unchanged price to its trail.
    if kind in MODEL_KINDS and "freight" in data:
        values = data["freight"]
        need(set(data) == {"revision", "freight"} and isinstance(values, dict) and "freightMode" in values,
             "请单独提交运费计重设置。")
        meta = metadata_for(row)
        need(meta.get("selectable"), "参考模型不能维护计重。")
        _part_freight(meta, values)
        db.execute("UPDATE price_catalog SET metadata=?,revision=revision+1 WHERE company=? AND id=?",
                   (encoded(meta), company, key))
        return find(db, company, key)
    if kind in MODEL_KINDS:
        owner = ae_kits.kit_of(metadata_for(row).get("code"))
        need(not owner or owner == kit, "请从套件详情按套维护单价和面价。", 409)
    aliases = _sheet_aliases(db, company, key) if kind == "sheet" else ()
    price_supplied = "price" in data
    # A list-price-only edit does not resubmit or change a unit price.
    if kind in MODEL_KINDS and (not price_supplied or restoring):
        if restoring:
            amount = normalized_price(data["price"], True)
            basis, note = price_changes.unit_basis(kind, amount, data["basis"]), data["note"]
        else:
            amount, basis, note = row["price"], row["basis"], row["note"]
    elif kind in MODEL_KINDS:
        amount = normalized_price(data["price"], True)
        basis = "业务价"
        note = (string(data.get("note"), 240) or
                (row["note"] if amount == row["price"] else "") or "物料总库录入")
    else:
        amount, basis, note = price_terms(kind, data)
    meta = metadata_for(row)
    need(kind not in MODEL_KINDS or meta.get("selectable"), "参考模型不能录价。")
    if kit == ae_kits.POSTS and price_supplied:
        if amount:
            meta["kitCost"] = kit
        else:
            meta.pop("kitCost", None)
    if "details" in data:
        details = data["details"]
        need(isinstance(details, dict), "价格档案详情无效。")
        if kind in MODEL_KINDS:
            specification = string(details.get("specification", meta["specification"]), 240)
            standards.keep_variant(meta, specification)
            old_spec = meta["specification"]
            meta["specification"] = specification
            previous = meta.get("measure")
            price_changes.set_method(meta, details)
            if previous != meta.get("measure") or old_spec != specification:
                # A different specification must not inherit a previous unit mass.
                meta.pop("freightMode", None)
                meta.pop("freightUnitKg", None)
            _part_freight(meta, details)
            if "salesPrice" in details:
                sale = normalized_price(details["salesPrice"], True)
                if sale:
                    meta["salesPrice"] = sale
                else:
                    meta.pop("salesPrice", None)
            elif previous != meta.get("measure") or old_spec != specification:
                meta.pop("salesPrice", None)
            if previous != meta.get("measure"):
                need((price_supplied and amount is not None) or restoring, "切换单位请重新录价。")
                if previous == "metre":
                    rules = standards.latest(db, company).get(key, (0, []))[1]
                    need(all(r["qty"]["type"] != "length" and r["qty"]["value"] % 1 == 0 for r in rules),
                         "该物料仍使用长度公式或小数用量，请先调整配置规则。")
        else:
            meta.update(rate_details(kind, details))
            check_rate_duplicate(db, company, kind, key, meta, aliases)
    if kind == "sheet":
        meta.pop("thicknessMm", None)
        meta["specification"] = meta.get("supplyCondition", "")
        _archive_aliases(db, company, aliases)
    if (kind in MODEL_KINDS and meta == metadata_for(row)
            and (amount, basis, note) == (row["price"], row["basis"], row["note"])):
        return row
    db.execute(
        "UPDATE price_catalog SET metadata=?,price=?,basis=?,note=?,revision=revision+1 WHERE company=? AND id=?",
        (encoded(meta), amount, basis, note, company, key),
    )
    current = find(db, company, key)
    if kind in MODEL_KINDS:
        price_changes.log(db, row, current, actor)
    return current


def archive_price(db, company, key, data, *, allowed_kinds=KINDS):
    row = find(db, company, key)
    need(row["kind"] in RATE_KINDS and row["kind"] in allowed_kinds, "当前岗位无权停用此价格档案。", 403)
    check_revision(row, data)
    if row["kind"] == "sheet":
        _archive_aliases(db, company, _sheet_aliases(db, company, key))
    db.execute("UPDATE price_catalog SET archived=1,revision=revision+1 WHERE company=? AND id=?", (company, key))
    return {"id": key}


def quote_history(db, company, owner, key, role, *, team=None):
    need(role in HISTORY_ROLES, "当前岗位无权读取报价明细。", 403)
    row = find(db, company, key)
    need(row["kind"] in MODEL_KINDS, "当前档案暂无关联报价。", 404)
    group_path = "$.catalogParts"
    if role == "admin":
        records = db.execute(
            """SELECT q.code, q.id AS quote_id, l.id AS line_id, l.updated, l.status, part.value
               FROM quotes q JOIN lines l ON l.quote_id=q.id
               JOIN json_each(l.fields, ?) AS groups ON groups.key IN ('accessory','auxiliary')
               JOIN json_each(groups.value) AS part ON json_extract(part.value, '$.id')=?
               WHERE q.company=? AND q.owner=?
               ORDER BY l.updated DESC,l.rowid DESC LIMIT 3""",
            (group_path, key, company, owner),
        )
    else:
        team_filter = ("AND EXISTS(SELECT 1 FROM office_quote_teams g WHERE g.quote_id=q.id AND g.team=:team)"
                       if team is not None else "")
        records = db.execute(
            f"""SELECT q.code, NULL AS quote_id, c.line_id, c.received AS updated, 'submitted' AS status, part.value
               FROM costing_receipts c JOIN quotes q ON q.id=c.quote_id
               JOIN json_each(c.snapshot, :group_path) AS groups ON groups.key IN ('accessory','auxiliary')
               JOIN json_each(groups.value) AS part ON json_extract(part.value, '$.id')=:key
               WHERE q.company=:company {team_filter}
               ORDER BY c.received DESC,c.revision DESC,c.seq DESC LIMIT 3""",
            {"group_path": "$.line.fields" + group_path[1:], "key": key, "company": company, "team": team},
        )
    result = []
    for entry in records:
        pick = json.loads(entry["value"])
        result.append(dict(code=entry["code"], quoteId=entry["quote_id"], lineId=entry["line_id"],
                           updated=entry["updated"], status=entry["status"], price=pick["price"],
                           perUnit=pick["perUnit"], unit=pick["unit"]))
    return {"items": result}


def quote_groups(raw, saved):
    need(isinstance(raw, dict) and set(raw) <= set(MODEL_KINDS), "选料分组无效。")
    groups = {kind: raw.get(kind, saved.get(kind, [])) for kind in MODEL_KINDS}
    need(all(isinstance(rows, list) and len(rows) <= 300 for rows in groups.values()), "选料明细过多或格式无效。")
    return groups


def quote_picks(db, company, raw, saved, *, cabinet=None, confirm=False, assembly_option=None):
    if raw is None:
        if confirm and cabinet:
            material_catalog.validate_parts(db, company, cabinet, [p for group in saved.values() for p in group])
        return saved
    groups = quote_groups(raw, saved)
    result = {}
    ae = ae_picking(cabinet)
    manual = None
    if (cabinet and cabinet.get("kind") == "cabinet" and not assembly_option and not ae
            and not any(cabinet.get(k) for k in ("materialBom", "salesAssembly", "mountMaterial"))
            and not any(part.get("assemblyScope") for group in saved.values() for part in group)):
        info = material_catalog.catalog(db, company)
        ctx = material_catalog.context(info, cabinet.get("model"), cabinet.get("series"))
        manual = _manual_options(db, company, info, ctx)
    seen = set()
    checking = []
    for kind, candidates in groups.items():
        previous = {entry["id"]: entry for entry in saved.get(kind, [])}
        group = []
        for candidate in candidates:
            need(isinstance(candidate, dict), "选料格式无效。")
            key = candidate.get("id")
            revision = candidate.get("revision")
            need(isinstance(key, str) and ITEM_KEY.fullmatch(key) and key not in seen and
                 type(revision) is int and revision > 0, "选料标识无效或重复。")
            seen.add(key)
            existing = previous.get(key)
            retained = existing and existing["revision"] == revision
            if retained:
                selected = existing.copy()
                meta = existing
            else:
                row = find(db, company, key)
                meta = json.loads(row["metadata"])
                # A placement-only model needs a matching, server-resolved technical selection.
                need(row["kind"] == kind and (meta["selectable"] or
                     assembly_option and assembly_option(key, meta.get("version"))),
                     "此档案不可在该选料清单中使用。", 403)
                need(row["revision"] == revision, "目录单价已更新，请重新选用该型号后保存。", 409)
                selected = {
                    **{field: meta[field] for field in ("code", "name", "unit", "measure", "specification", "version")},
                    **{field: row[field] for field in ("id", "price", "note", "revision")},
                    "basis": price_changes.unit_basis(row["kind"], row["price"], row["basis"]),
                }
            quantity = str(candidate.get("perUnit", ""))
            need(QUANTITY.fullmatch(quantity) and 0 < Decimal(quantity) <= 10000 and
                 (selected["measure"] == "metre" or Decimal(quantity) % 1 == 0),
                 "每台用量须大于零且不超过 10000，按米最多三位小数，其余单位为整数。")
            selected["perUnit"] = float(quantity) if selected["measure"] == "metre" else int(Decimal(quantity))
            if manual is not None and (not retained or selected["perUnit"] != existing["perUnit"]):
                need(key in manual, "此物料不可单独加选，请核对柜型、标配和配套关系。", 409)
            if ae and (not retained or selected["perUnit"] != existing["perUnit"]):
                need(not standards.unapproved_lock(meta), standards.LOCK_SELECTION_ERROR, 409)
            if confirm or not retained:
                checking.append(selected)
            group.append(selected)
        result[kind] = group
    if cabinet:
        material_catalog.validate_parts(db, company, cabinet, checking)
    return result
