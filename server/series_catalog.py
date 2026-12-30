"""Company product series. Stable material keys also identify standards and model families."""
import base64
import binascii
from copy import deepcopy
from decimal import Decimal
import hashlib
import json
import re

import material_catalog
import selection_foundation as foundation
import material_directory as directory
import quick_quote
from workspace_common import encoded, need, string

# Keep heavy assets out of the material matcher and price cache keys. No quote migrations.
SCHEMA = """
CREATE TABLE IF NOT EXISTS series_pictures(
 company TEXT NOT NULL, digest TEXT NOT NULL, body BLOB NOT NULL, PRIMARY KEY(company,digest)
);
CREATE TABLE IF NOT EXISTS series_preferences(
 company TEXT NOT NULL, owner TEXT NOT NULL, favorites TEXT NOT NULL, recent TEXT NOT NULL,
 PRIMARY KEY(company,owner)
);
"""
LEGACY = {"JA", "JE"}
AE_MODELS = {"AE-101": "SINGLE", "AE-202": "DOUBLE"}
DOORS = ("LEFT_SINGLE", "RIGHT_SINGLE", "DOUBLE")
BOUNDS = ["width", "height", "depth"]
MATERIALS = foundation.MATERIALS


def _entries(db, company):
    return directory.load(db, company, material_catalog.FAMILIES, {})


def _revision(entries):
    return directory.digest({k: v for k, v in entries.items() if v["kind"] != "category"})


def _preferences(db, company, owner):
    row = db.execute("SELECT favorites,recent FROM series_preferences WHERE company=? AND owner=?",
                     (company, owner)).fetchone()
    return dict(favorites=json.loads(row[0]), recent=json.loads(row[1])) if row else dict(favorites=[], recent=[])


def personal(db, company, owner, data):
    key = string(data.get("key"), 64)
    entries = _entries(db, company)
    row = entries.get(key)
    need(row and row["kind"] == "family" and row["status"] != "deleted" and key not in LEGACY,
         "该系列已变更，请刷新。", 409)
    pref = _preferences(db, company, owner)
    if data["action"] == "favorite":
        need(type(data.get("on")) is bool, "请指定收藏状态。")
        pref["favorites"] = ([key] if data["on"] else []) + [v for v in pref["favorites"] if v != key]
    else:
        need(data["action"] == "recent" and directory.enabled(entries, row)
             and row.get("selection", {}).get("enabled", True), "系列已暂停选用。", 409)
        pref["recent"] = [key] + [v for v in pref["recent"] if v != key][:11]
    db.execute("INSERT INTO series_preferences VALUES(?,?,?,?) ON CONFLICT(company,owner) DO UPDATE "
               "SET favorites=excluded.favorites,recent=excluded.recent",
               (company, owner, encoded(pref["favorites"]), encoded(pref["recent"])))
    return pref


def _models(entries, key):
    return [e for e in directory.ordered(entries) if e["kind"] == "model" and e["parent"] == key
            and e["status"] != "deleted"]


def _products(raw, key):
    # JA/JE are compatibility aliases. JC variants retain their original shared product code.
    result = []
    for item in raw:
        code = item.get("product_code")
        if not isinstance(code, str) or not code:
            continue
        base = re.sub(r"_(SINGLE|DOUBLE|EXP)$", "", code)
        if base == "JC" and key in ("JC:STANDARD", "JC:LUXURY") or (
                "AE" if base in LEGACY else base) == key:
            result.append(dict(product_code=code, product_name=string(item.get("product_name"), 128) or code,
                               models=[x for x in item.get("models") or [] if isinstance(x, str)]))
    return result


def _profile(row, products, models):
    key = row["key"]
    available = list(DOORS) if key == "AE" else ["SINGLE", "DOUBLE"]
    if key == "AE":
        kinds = {AE_MODELS.get(m["key"]) for m in models if m["status"] == "active"}
        available = [d for d in available if d.split("_")[-1] in kinds]
    elif products and all(p["product_code"].endswith(("_SINGLE", "_DOUBLE")) for p in products):
        available = [d for d in available if any(p["product_code"].endswith("_" + d) for p in products)]
    config = dict(enabled=True, doors=available, materials=list(MATERIALS) if key == "AE" else [],
                  thickness="", bounds={axis: ["", ""] for axis in BOUNDS}, picture="")
    config.update(row.get("selection", {}))
    config["doors"] = [d for d in available if d in config["doors"]]
    return config, available


def listing(db, company, owner, raw, editable):
    entries = _entries(db, company)
    standards = {k: (latest, live) for k, latest, live in db.execute(
        "SELECT target,max(revision),max(CASE WHEN published THEN revision ELSE 0 END) "
        "FROM cabinet_configurations WHERE company=? GROUP BY target", (company,))}
    face_counts = {}
    for face in quick_quote.face_rows():
        family = face.get("series")
        if family in quick_quote.AE_FACE_SERIES:
            family = "AE"
        if family and isinstance(face.get("unitPrice"), (float, int, Decimal)) and face["unitPrice"] > 0:
            face_counts[family] = face_counts.get(family, 0) + 1
    rows = []
    for row in directory.ordered(entries):
        key = row["key"]
        if row["kind"] != "family" or key in LEGACY or row["status"] == "deleted":
            continue
        models = _models(entries, key)
        products = _products(raw, key)
        profile, available = _profile(row, products, models)
        # Locally added series may be selected for specification without pretending to own a formula.
        if not products and not row["preset"]:
            products = [dict(product_code=key, product_name=row["name"], models=[])]
        targets = [key] + [m["key"] for m in models if m["status"] == "active"]
        configs = []
        for code in targets:
            rev, live = standards.get(code, (0, 0))
            inherited = standards.get(key, (0, 0))[1] if code != key else 0
            source = ("V" + str(live) if live else "沿用系列 V" + str(inherited) if inherited else
                      "默认配置" if code in AE_MODELS else "未发布")
            configs.append(dict(code=code, source=source, draft=rev > live))
        technical = [code for code in targets if code in AE_MODELS and key == "AE"]
        issues = []
        if not products:
            issues.append("缺产品编码")
        if key != "AE":
            issues.append("自动核价待接入")
        elif not face_counts.get(key):
            issues.append("柜体面价待维护")
        if not any(c["source"] != "未发布" for c in configs):
            issues.append("标准配置待发布")
        if not technical:
            issues.append("三维待开发")
        active = directory.enabled(entries, row)
        usable = bool(products and active and profile["enabled"] and profile["doors"])
        rows.append(dict(value=key, label=row["name"], code=row["code"], revision=row["version"],
                         products=products, variant=key.split(":")[1] if key in ("JC:STANDARD", "JC:LUXURY") else "",
                         technical=technical, configs=configs, faces=face_counts.get(key, 0), issues=issues, profile=profile,
                         available=available, active=active, usable=usable, pinned=row["pinned"],
                         children=[dict(key=m["key"], name=m["name"], code=m["code"], active=m["status"]=="active")
                                   for m in models]))
    return dict(rows=rows, revision=_revision(entries), editable=editable, foundations=foundation.listing(db, company),
                preferenceKey=directory.digest(["series-view", company, owner]), **_preferences(db, company, owner))


def details(db, company, key):
    entries = _entries(db, company)
    need(key in entries and entries[key]["kind"] == "family", "该系列不存在。", 404)
    codes = {key, *(m["key"] for m in _models(entries, key))}
    if key == "AE":
        codes.update(LEGACY)
    # Counts only. Never serialize documents, prices, customer information or other users' preferences.
    parts = sum(1 for item in directory.read_items(db, company).values() if codes.intersection(item["targets"]))
    used = bool(codes & directory.referenced_cabinets(db, company, entries, standards=False))
    history = []
    for actor, stamp, action, raw in db.execute(
            "SELECT b.actor,b.created,b.action,c.value FROM material_directory_log d JOIN material_batches b "
            "ON d.company=b.company AND d.batch=b.id,json_each(d.changes) c WHERE d.company=? "
            "AND json_extract(c.value,'$.after.key')=? ORDER BY d.batch DESC LIMIT 50", (company, key)):
        after = json.loads(raw)["after"]
        history.append(dict(actor=actor, stamp=stamp, action=action, version=after["version"],
                            name=after["name"], code=after["code"], profile=after.get("selection")))
    return dict(parts=parts, used=used, history=history)


def picture(db, company, digest):
    row = db.execute("SELECT body FROM series_pictures WHERE company=? AND digest=?", (company, digest)).fetchone()
    need(row, "系列图片不存在。", 404)
    return row[0]

def _store_picture(db, company, image):
    image = string(image, 120000)
    if not image:
        return ""
    if re.fullmatch("[0-9a-f]{64}", image):
        picture(db, company, image)
        return image
    prefix = "data:image/jpeg;base64,"
    need(image.startswith(prefix), "请使用处理后的产品图片。")
    try:
        raw = base64.b64decode(image[len(prefix):], validate=True)
    except (ValueError, binascii.Error):
        raw = b""
    need(raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9") and len(raw) <= 86016,
         "封面无效，请换一张图片。")
    digest = hashlib.sha256(raw).hexdigest()
    db.execute("INSERT OR IGNORE INTO series_pictures VALUES(?,?,?)", (company, digest, raw))
    return digest


def _size(v):
    text = string(v, 16)
    need(not text or re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,3})?", text) and float(text) > 0,
         "请输入大于零的尺寸或厚度，最多保留三位小数。")
    return text


def _save_profile(db, company, entry, data, raw, models):
    p = data.get("profile")
    need(isinstance(p, dict) and type(p.get("enabled")) is bool, "请设置选用状态。")
    _, available = _profile(entry, _products(raw, entry["key"]), models)
    doors, materials = p.get("doors"), p.get("materials")
    need(isinstance(doors, list) and all(d in available for d in doors) and (doors or not p["enabled"]),
         "请选择适用门型。")
    allowed = MATERIALS if entry["key"] == "AE" else foundation.tables(db, company)["material"]
    need(isinstance(materials, list) and all(isinstance(m, str) and m in allowed for m in materials), "请核对系列材质。")
    bounds = {}
    need(isinstance(p.get("bounds"), dict), "请核对尺寸范围。")
    for k in BOUNDS:
        values = p["bounds"].get(k)
        need(isinstance(values, list) and len(values) == 2, "请核对尺寸上下限。")
        lo, hi = [_size(x) for x in values]
        need(not lo or not hi or float(lo) <= float(hi), "尺寸下限不能高于上限。")
        bounds[k] = [lo, hi]
    entry["selection"] = dict(enabled=p["enabled"], doors=list(dict.fromkeys(doors)),
                              materials=list(dict.fromkeys(materials)), bounds=bounds,
                              thickness=_size(p.get("thickness")), picture=_store_picture(db, company, p.get("picture")))


def _new_code(code, raw):
    code = string(code, 48).upper()
    reserved = {p.get("product_code") for p in raw}
    reserved.update(m for p in raw for m in p.get("models") or [] if isinstance(m, str))
    need(code and code not in reserved and code not in ("JC", "ACCESSORY", "SHEET", "OTHER", "CABINET")
         and not code.startswith("JC:") and not code.endswith(("_SINGLE", "_DOUBLE", "_EXP")),
         "系列或子型号编码已被产品目录保留，请另取编码。")
    return code


def maintain(db, company, data, raw, actor, now):
    need(db.in_transaction, "请重新提交。", 409)
    entries = _entries(db, company)
    need(data.get("revision") == _revision(entries), "产品系列库已更新，请刷新后核对再保存。", 409)
    updated = deepcopy(entries)
    key = string(data.get("key"), 64)
    prior = updated.get(key)
    if key:
        need(prior and prior["kind"] == "family" and prior["status"] != "deleted" and key not in LEGACY,
             "请重新选择系列。")
    if data.get("action") == "order":
        need(prior, "请指定排序系列。")
        directory.reorder(updated, prior, string(data.get("anchor"), 64), data.get("after") is True)
        title = "系列排序"
    else:
        need(data.get("action") == "save", "请选择系列操作。")
        code = string(data.get("code"), 48).upper()
        if not prior or code != prior["code"]:
            _new_code(code, raw)
        item = directory.put(updated, {}, data, "family", prior)
        key = item["key"]
        need(not any(e["key"] != key and e["kind"] == "family" and e["status"] != "deleted"
                     and directory.normal(e["name"]) == directory.normal(item["name"]) for e in updated.values()),
             "已有同名系列，请修改名称。", 409)
        children = data.get("children", [])
        need(isinstance(children, list) and len(children) <= 100, "请核对子型号。")
        seen = set()
        for child in children:
            need(isinstance(child, dict), "子型号无效。")
            child_key = string(child.get("key"), 64)
            old = updated.get(child_key)
            need(not child_key or old and old["parent"] == key and old["status"] != "deleted"
                 and child_key not in seen, "子型号归属有变，请重新读取。", 409)
            if not old or old["code"] != string(child.get("code"), 48).upper():
                _new_code(child.get("code"), raw)
            if old and child.get("code") == old["code"] and child.get("name") == old["name"]:
                seen.add(child_key)
                continue
            model = directory.put(updated, {}, dict(child, parent=key), "model", old)
            seen.add(model["key"])
        # Omitting a child never removes it. Product identities and technical/price bindings cannot be copied.
        _save_profile(db, company, item, data, raw, _models(updated, key))
        title = "编辑产品系列" if prior else "新增产品系列"
    changes = directory.difference(entries, updated, directory.read_items(db, company), {})
    if changes:
        batch = db.execute("INSERT INTO material_batches(company,actor,created,action,changes) VALUES(?,?,?,?,?)",
                           (company, actor, now, title, "[]")).lastrowid
        directory.write(db, company, batch, changes)
    return key


def check_change(db, company, previous, fields):
    """Only constrain newly chosen or changed specifications, never revalidate frozen history."""
    key = fields.get("series")
    if fields.get("kind") != "cabinet" or not key or key in LEGACY:
        return
    changed = previous.get("series") != key
    if not changed and all(previous.get(k) == fields.get(k) for k in ["frontDoor", "material", *BOUNDS]):
        return
    entry = _entries(db, company).get(key)
    if not entry or entry["kind"] != "family":
        return  # compatibility for imported historical records without a material key
    profile = entry.get("selection", {})
    if changed:
        need(entry["status"] == "active" and profile.get("enabled", True), "该系列已暂停选用，请刷新系列库。", 409)
    if not profile:
        return
    door = fields.get("frontDoor")
    if door and (changed or door != previous.get("frontDoor")):
        need(door in profile["doors"] or (door == "SINGLE" and any(x.endswith("_SINGLE") for x in profile["doors"])),
             "请在系列允许的门型中重新选择。")
    material = fields.get("material")
    if material and profile["materials"] and (changed or material != previous.get("material")):
        grade = {"SPCC": "冷轧板", "SECC": "冷轧板", "不锈钢304": "SUS304", "不锈钢316": "SUS316"}.get(material, material)
        need(grade in profile["materials"], "材质与产品系列不匹配，请重新选择。")
    for axis, title in zip(BOUNDS, "宽高深"):
        size = fields.get(axis)
        if not size or not changed and previous.get(axis) == size:
            continue
        low, high = profile["bounds"][axis]
        if low or high:
            need(re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,8})?", size)
                 and (not low or float(low) <= float(size)) and (not high or float(size) <= float(high)),
                 f"{title}度超出产品系列范围（{low or '不限'} 至 {high or '不限'} mm）。")
