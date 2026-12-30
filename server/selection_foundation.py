"""Company-scoped selection dictionaries. Prices live exclusively in price_catalog."""
import json
import re
import unicodedata

import price_library
import sheet_rates
from workspace_common import encoded, need, string

SCHEMA = """
CREATE TABLE IF NOT EXISTS selection_foundation(
 company TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, entry TEXT NOT NULL,
 revision INTEGER NOT NULL, actor TEXT NOT NULL, updated TEXT NOT NULL,
 PRIMARY KEY(company,kind,code)
);
"""
MATERIALS = ("冷轧板", "SUS304", "SUS316")
COLORS = (("RAL7035", "浅灰", "#CBD0CC"), ("RAL7032", "卵石灰", "#B8B799"),
          ("RAL9005", "黑", "#101415"), ("RAL9016", "白", "#F1F0EA"), ("RAL5015", "蓝", "#2175AC"))
KINDS = ("material", "finish", "color")


def canonical(kind, code):
    key = unicodedata.normalize("NFKC", code or "").strip()
    if kind == "color":
        return "".join(key.upper().split())
    if kind == "finish":
        return {"不喷涂": "无", "不喷塑": "无", "桔纹": "橘纹"}.get(key, key)
    key = sheet_rates.grade(key)
    return {"SPCC": "冷轧板", "SECC": "冷轧板", "不锈钢304": "SUS304", "不锈钢316": "SUS316"}.get(key, key)


def _row(code, label="", **props):
    return dict(value=code, code=code, label=label or code, revision=0, active=True, **props)


def tables(db, company, *, include_prices=True, retired=False):
    mats = {key: _row(key, key if i == 0 else "不锈钢板 · " + key, gauges=[]) for i, key in enumerate(MATERIALS)}
    for item in (price_library.material_options(db, company)["items"] if include_prices else ()):
        key = canonical("material", item["value"])
        if key and key not in ("镀锌板", "SGCC", "不锈钢板"):
            mats.setdefault(key, _row(key, item["label"], gauges=[]))
    finish = {"无": _row("无", "不喷涂", allow=[], rate="无")}
    for key in price_library.COATING_FINISHES:
        finish[key] = _row(key, allow=[], rate=key)
    for item in (price_library.coating_specifications(db, company)["items"] if include_prices else ()):
        key = canonical("finish", item["value"])
        if key:
            finish.setdefault(key, _row(key, allow=[], rate=key))
    groups = dict(material=mats, finish=finish, color={
        k: _row(k, name, swatch=rgb, allow=[], surcharge=False) for k, name, rgb in COLORS})
    for kind, key, value, revision in db.execute(
            "SELECT kind,code,entry,revision FROM selection_foundation WHERE company=? ORDER BY rowid", (company,)):
        entry = dict(json.loads(value), revision=revision)
        if entry.get("deleted") and not retired:
            groups[kind].pop(key, None)
        else:
            groups[kind][key] = entry
    return groups


def listing(db, company):
    from sales_coating import _rates
    rates = _rates(db, company)
    sheets = sheet_rates.load(db, company)
    groups = tables(db, company)
    listed = {v["value"].upper() for v in price_library.material_options(db, company)["items"]}
    for code, item in groups["material"].items():
        category = "冷轧板" if code == "冷轧板" else "不锈钢板" if code in MATERIALS else None
        key = code
        if code == "冷轧板":
            key = "SECC" if any(sheet_rates.identity(m)[:2] == ("冷轧板", "SECC") for m, *_ in sheets) else ""
        _, issue = sheet_rates.resolve(sheets, key, category=category)
        item.update(link="板料价格 · " + (key or code), issue=issue, available=code == "冷轧板" or code in listed)
    for kind in ("finish", "color"):
        for item in groups[kind].values():
            rate = item.get("rate") or (price_library.COLOR_PREFIX + item["code"] if item.get("surcharge") else "")
            free = not rate or rate == "无"
            item.update(link="随表面处理" if not rate else "免喷涂" if free else "喷涂价格 · " + rate,
                        issue="" if free else rates.get(rate, {"issue": "待补价"}).get("issue", ""))
    return {k: list(v.values()) for k, v in groups.items()}


def maintain(db, company, data, actor, now):
    kind, entry = data.get("kind"), data.get("entry")
    need(kind in KINDS and isinstance(entry, dict), "请选择基础库。")
    code = canonical(kind, string(entry.get("code"), 40))
    need(code and len(code) <= (30 if kind == "color" else 40) and not code.startswith(price_library.COLOR_PREFIX)
         and not re.search(r"[\x00-\x1f\x7f]", code), "请核对档案编码。")
    groups = tables(db, company)
    old = groups[kind].get(code)
    if not old:
        need(not db.execute("SELECT 1 FROM selection_foundation WHERE company=? AND kind=? AND code=?",
                            (company, kind, code)).fetchone(), "此编码已有删除记录，请使用新编码。", 409)
    revision = old["revision"] if old else -1
    need(entry.get("revision") == revision, "档案已更新或编码重复，请刷新后再维护。", 409)
    label = string(entry.get("label"), 60)
    need(label and type(entry.get("active")) is bool, "请填写名称和选用状态。")
    row = _row(code, label)
    row["active"] = entry["active"]
    if kind == "material":
        need(code not in ("镀锌板", "SGCC", "不锈钢板"), "请填写柜体板料牌号，安装板单独维护。")
        gauges = entry.get("gauges")
        need(isinstance(gauges, list) and len(gauges) <= 30 and
             all(isinstance(g, str) and re.fullmatch(r"\d{1,3}(?:\.\d{1,4})?", g)
                 and float(g) > 0 for g in gauges), "请核对可选料厚。")
        row["gauges"] = list(dict.fromkeys(gauges))
    else:
        source = groups["material" if kind == "finish" else "finish"]
        allowed = entry.get("allow")
        need(isinstance(allowed, list) and len(allowed) <= 500 and
             all(isinstance(k, str) and k != "无" and (k in source or k in (old or {}).get("allow", []))
                 for k in allowed), "请核对适用范围。")
        row["allow"] = list(dict.fromkeys(allowed))
        if kind == "finish":
            rate = string(entry.get("rate"), 40)
            fixed = code in (*price_library.COATING_FINISHES, "无") or (old and old["rate"] == code)
            need((fixed and rate == code) or (not fixed and rate in price_library.COATING_FINISHES),
                 "请选择对应的喷涂价格。")
            row["rate"] = rate
        else:
            swatch = string(entry.get("swatch"), 7)
            need(re.fullmatch("#[0-9A-Fa-f]{6}", swatch) and type(entry.get("surcharge")) is bool,
                 "请核对色样和附加费选项。")
            row.update(swatch=swatch, surcharge=entry["surcharge"])
    db.execute("""INSERT INTO selection_foundation VALUES(?,?,?,?,?,?,?)
                  ON CONFLICT(company,kind,code) DO UPDATE SET entry=excluded.entry,revision=excluded.revision,
                  actor=excluded.actor,updated=excluded.updated""",
               (company, kind, code, encoded(row), max(0, revision) + 1, actor, now))
    return kind + "/" + code


def bind(db, company, previous, fields):
    """Bind price identities server-side only on a new choice. Never rebind an old quote on open."""
    if fields["kind"] != "cabinet":
        return
    changed = {k for k in (*KINDS, "series", "thickness") if fields.get(k) != previous.get(k)}
    if not changed.intersection({"finish", "color"}) and previous.get("surfaceRates"):
        fields["surfaceRates"] = previous["surfaceRates"]
    if not changed:
        return
    # Selecting a dimension does not require scanning either price ledger.
    groups = tables(db, company, include_prices=False, retired=True)
    mat, finish, color = [canonical(k, fields.get(k)) for k in KINDS]
    material, process, tone = [groups[k].get(v) for k, v in zip(KINDS, (mat, finish, color))]
    for kind, item, title in zip(KINDS, (material, process, tone), ("柜体材质", "表面处理", "色号")):
        if kind in changed and item:
            need(item["active"], title + "已停用，请重新选择。", 409)
    if changed.intersection({"material", "thickness", "series"}) and material and material["gauges"]:
        gauge = fields.get("thickness")
        if gauge:
            need(re.fullmatch(r"\d+(?:\.\d+)?", gauge) and any(float(gauge) == float(v) for v in material["gauges"]),
                 "料厚与所选材质不匹配。")
    if changed.intersection({"material", "finish", "series"}) and process and mat:
        need(not process["allow"] or mat in process["allow"], "表面处理与柜体材质不匹配。")
    if not changed.intersection({"finish", "color"}):
        return
    if finish == "无":
        need(not color, "选择不喷涂时请移除色号。")
        return
    if tone and finish:
        need(not tone["allow"] or finish in tone["allow"], "色号不适用于当前表面处理。")
    links = {}
    if process and process["rate"] != finish:
        links["texture"] = process["rate"]
    if tone and tone["surcharge"] and finish:
        links["extra"] = price_library.COLOR_PREFIX + tone["code"]
    if links:
        fields["surfaceRates"] = links
