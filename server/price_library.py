"""Company-scoped price catalog and versioned quote-line selections."""

import json
import re
from decimal import Decimal
from urllib.parse import urlencode

from workspace_common import encoded, need, string


BASE = "/api/price-library"
MODEL_KINDS = ("accessory", "auxiliary")
KINDS = (*MODEL_KINDS, "sheet", "coating", "packaging")
BASIS = ("参考价", "业务价", "试算参考价")
LIBRARY_ROLES = {"admin", "engineering", "costing"}
VIEWER_ROLES = {"admin", "engineering"}
EDITOR_ROLES = {"admin", "costing"}
ASSET_KEY = re.compile(r"[a-z0-9][a-z0-9_-]{0,100}-v[1-9][0-9]*")
ITEM_KEY = re.compile(r"(?:accessory|auxiliary|sheet|coating|packaging)-(?:rate-|model-)?[1-9][0-9]*")
MONEY = re.compile(r"(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?")
QUANTITY = re.compile(r"(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,3})?")
SCHEMA = """
CREATE TABLE IF NOT EXISTS price_catalog(
 company TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, metadata TEXT NOT NULL,
 price TEXT, basis TEXT NOT NULL, note TEXT NOT NULL, revision INTEGER NOT NULL,
 PRIMARY KEY(company,id)
);
CREATE INDEX IF NOT EXISTS price_catalog_kind ON price_catalog(company,kind);
"""


def normalized_price(value, may_be_empty):
    if value in (None, "") and may_be_empty:
        return None
    need(isinstance(value, str) and MONEY.fullmatch(value) and Decimal(value) > 0,
         "请填写大于零的单价，最多四位小数。")
    return format(Decimal(value), ".4f")


def import_snapshot(db, company, path):
    snapshot = json.loads(path.read_text(encoding="utf-8"))
    need(snapshot.get("company") == company, "价格资料不属于当前工作区。", 403)
    rows = snapshot.get("items")
    need(isinstance(rows, list) and len(rows) <= 20000, "价格目录格式无效。")
    records = []
    for item in rows:
        key, kind = item.get("id"), item.get("kind")
        need(isinstance(key, str) and ITEM_KEY.fullmatch(key) and kind in KINDS and key.startswith(kind + "-"),
             "价格档案标识无效。")
        asset = item.get("asset")
        need(asset is None or isinstance(asset, str) and ASSET_KEY.fullmatch(asset), "模型版本标识无效。")
        metadata = {
            name: string(item.get(name), 240)
            for name in ("code", "name", "specification", "category", "unit", "modelCode", "modelStatus", "measure", "effectiveFrom")
        }
        metadata.update(asset=asset, version=item.get("version"), thumbnail=item.get("thumbnail") is True,
                        mesh=item.get("mesh") is True, selectable=item.get("selectable") is True)
        need(metadata["name"] and metadata["unit"], "价格档案缺少名称或单位。")
        price = normalized_price(item.get("price"), kind in MODEL_KINDS)
        basis = item.get("basis")
        need(basis in BASIS, "价格性质无效。")
        records.append((company, key, kind, encoded(metadata), price, basis, string(item.get("note"), 240), 1))
    with db:
        db.executemany("INSERT OR IGNORE INTO price_catalog VALUES(?,?,?,?,?,?,?,?)", records)


def find(db, company, key):
    row = db.execute("SELECT * FROM price_catalog WHERE company=? AND id=?", (company, key)).fetchone()
    need(row, "价格档案不存在。", 404)
    return row


def asset_path(root, asset, kind):
    if not root or not asset or not ASSET_KEY.fullmatch(asset):
        return None
    directory = (root / ("meshes" if kind == "mesh" else "thumbnails")).resolve()
    path = (directory / (asset + (".json" if kind == "mesh" else ".png"))).resolve()
    return path if path.parent == directory and path.is_file() else None


def preview_url(key, kind, scope="", scale=None):
    query = "&".join(x for x in (scope, "scale=2" if scale == 2 else "") if x)
    return f"{BASE}/asset/{key}/{kind}" + ("?" + query if query else "")


def public_record(row, *, root, covers, view, editable, scope=""):
    meta = json.loads(row["metadata"])
    asset = meta.pop("asset")
    has_mesh = meta.pop("mesh") and view and asset_path(root, asset, "mesh")
    has_thumb = meta.pop("thumbnail") and asset_path(root, asset, "thumbnail")
    return dict(
        meta, id=row["id"], kind=row["kind"], price=row["price"], basis=row["basis"],
        note=row["note"], revision=row["revision"], editable=editable,
        meshUrl=preview_url(row["id"], "mesh", scope) if has_mesh else None,
        imageUrl=preview_url(row["id"], "thumbnail", scope) if has_thumb else None,
        image2x=preview_url(row["id"], "thumbnail", scope, scale=2)
        if has_thumb and asset_path(covers, asset, "thumbnail") else None,
        modelStatus="restricted" if not view and meta["version"] else
        ("no_mesh" if meta["modelStatus"] in {"available", "pending"} and not has_mesh else meta["modelStatus"]),
    )


def directory(db, company, kind, role, root, covers, quote=None, line=None):
    need(kind in KINDS, "价格库分类无效。")
    scoped = bool(quote and line)
    if scoped:
        need(kind in MODEL_KINDS, "报价选料分类无效。")
    else:
        need(role in LIBRARY_ROLES, "请从报价原单的「添加附件」或「添加辅料」打开选料。", 403)
    scope = urlencode({"quote": quote, "line": line}) if scoped else ""
    records = db.execute(
        "SELECT * FROM price_catalog WHERE company=? AND kind=? ORDER BY id", (company, kind)
    )
    rows = [
        public_record(row, root=root, covers=covers, view=scoped or role in VIEWER_ROLES,
                      editable=not scoped and role in EDITOR_ROLES, scope=scope)
        for row in records if not scoped or json.loads(row["metadata"])["selectable"]
    ]
    return {"items": rows, "configured": bool(db.execute(
        "SELECT 1 FROM price_catalog WHERE company=? LIMIT 1", (company,)
    ).fetchone())}


def update_price(db, company, key, data):
    row = find(db, company, key)
    need(type(data.get("revision")) is int and data["revision"] == row["revision"],
         "价格档案已更新，请重新打开后再修改。", 409)
    amount = normalized_price(data.get("price"), row["kind"] in MODEL_KINDS)
    basis = data.get("basis")
    need(basis in BASIS, "请选择价格性质。")
    note = string(data.get("note"), 240)
    need(amount is None or note, "请填写取价依据。")
    db.execute(
        "UPDATE price_catalog SET price=?,basis=?,note=?,revision=revision+1 WHERE company=? AND id=?",
        (amount, basis, note, company, key),
    )


def quote_picks(db, company, raw, saved):
    if raw is None:
        return saved
    need(isinstance(raw, dict) and set(raw) <= set(MODEL_KINDS), "选料分组无效。")
    result = {}
    for kind in MODEL_KINDS:
        candidates = raw.get(kind, saved.get(kind, []))
        need(isinstance(candidates, list) and len(candidates) <= 300, "选料明细过多或格式无效。")
        previous = {entry["id"]: entry for entry in saved.get(kind, [])}
        seen = set()
        group = []
        for candidate in candidates:
            need(isinstance(candidate, dict), "选料格式无效。")
            key = candidate.get("id")
            revision = candidate.get("revision")
            need(isinstance(key, str) and ITEM_KEY.fullmatch(key) and key not in seen and
                 type(revision) is int and revision > 0, "选料标识无效或重复。")
            seen.add(key)
            existing = previous.get(key)
            if existing and existing["revision"] == revision:
                selected = existing.copy()
            else:
                row = find(db, company, key)
                meta = json.loads(row["metadata"])
                need(row["kind"] == kind and meta["selectable"], "此档案不可在该选料清单中使用。", 403)
                need(row["revision"] == revision, "目录单价已更新，请重新选用该型号后保存。", 409)
                selected = {
                    **{field: meta[field] for field in ("code", "name", "unit", "measure", "specification", "version")},
                    **{field: row[field] for field in ("id", "price", "basis", "note", "revision")},
                }
            quantity = str(candidate.get("perUnit", ""))
            need(QUANTITY.fullmatch(quantity) and 0 < Decimal(quantity) <= 10000 and
                 (selected["measure"] == "metre" or Decimal(quantity) % 1 == 0),
                 "每台用量须大于零且不超过 10000，按米最多三位小数，其余单位为整数。")
            selected["perUnit"] = float(quantity) if selected["measure"] == "metre" else int(Decimal(quantity))
            group.append(selected)
        result[kind] = group
    return result
