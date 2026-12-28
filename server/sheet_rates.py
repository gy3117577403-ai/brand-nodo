"""One effective kg price and density per material, independent of the drawing gauge."""
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import json
import re

from workspace_common import need


BASES = ("参考价", "业务价", "试算参考价")
LEGACY_SPEC = re.compile(r"(?:(.*) · )?(\d+(?:\.\d+)?) mm")
DENSITY = re.compile(r"(?:0|[1-9][0-9]?)(?:\.[0-9]{1,4})?")


def grade(value):
    name = (value or "").strip().upper()
    compact = name.replace(" ", "")
    for number in ("304", "316"):
        if compact in (number, "SUS" + number, "AISI" + number):
            return "SUS" + number
    return name


def identity(meta):
    code = grade(meta.get("code"))
    # Older catalogues placed SECC under either carbon or cold rolled steel.
    category = meta.get("category")
    if category == "碳钢":
        category = "冷轧板"
    return category, code, (meta.get("supplyCondition") or "").strip().casefold()


def density(meta):
    code = grade(meta.get("code"))
    raw = meta.get("density")
    if code == "SUS316":
        return 7.98
    if raw is None:
        if code == "SUS304":
            return 7.93
        if meta.get("category") in ("冷轧板", "碳钢", "镀锌板"):
            return 7.85
    if DENSITY.fullmatch(str(raw)) and float(raw) > 0:
        return float(raw)
    return None


def input_density(details, meta):
    value = density(meta) if "density" not in details else details["density"]
    need(DENSITY.fullmatch(str(value)) and float(value) > 0, "请填写有效的材质密度，最多四位小数。")
    need(grade(meta.get("code")) != "SUS316" or float(value) == 7.98, "SUS316 密度为 7.98 g/cm³。")
    return float(value)


def metadata(raw):
    """Keep old gauges readable only for already pinned engineering selections."""
    meta = json.loads(raw)
    if "thicknessMm" not in meta:
        spec = meta.get("specification") or ""
        match = LEGACY_SPEC.fullmatch(spec)
        meta.setdefault("supplyCondition", (match[1] or "") if match else spec.removesuffix("按材质参考价").removesuffix(" · "))
        meta["thicknessMm"] = match[2] if match else ""
    meta["density"] = density(meta)
    return meta


def _amount(value):
    try:
        number = Decimal(str(value))
        if number.is_finite() and number > 0:
            return number
    except InvalidOperation:
        pass
    return None


def equivalents(rows):
    """Collapse identical legacy gauge variants without rewriting the catalogue on read."""
    groups = {}
    for row in rows:
        meta = metadata(row["metadata"])
        price = _amount(row["price"])
        if not price or not meta["thicknessMm"] or not meta["density"] or meta.get("unit") != "kg":
            continue
        key = (identity(meta), price, meta["density"], meta.get("effectiveFrom") or "")
        groups.setdefault(key, []).append(row)
    aliases = {}
    for group in groups.values():
        if len(group) > 1:
            ordered = sorted(group, key=lambda r: (r["basis"] != "业务价", r["id"]))
            aliases[ordered[0]["id"]] = [row["id"] for row in ordered[1:]]
    return aliases


def load(db, company):
    """Read current rows once per computation, including only effective kg rates."""
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    rates = []
    for raw, price, basis, revision in db.execute(
        "SELECT metadata,price,basis,revision FROM price_catalog WHERE company=? AND kind='sheet' AND archived=0",
        (company,)
    ):
        if basis not in BASES:
            continue
        meta = metadata(raw)
        if meta.get("unit") != "kg" or (meta.get("effectiveFrom") or "") > today:
            continue
        rates.append((meta, _amount(price), basis, revision))
    return rates


def resolve(rates, code, *, category=None, condition=""):
    """No substitution of a different grade or supply condition. Never use a gauge to break a tie."""
    target = grade(code)
    condition = (condition or "").strip().casefold()
    candidates = []
    for meta, price, basis, revision in rates or ():
        family, actual, state = identity(meta)
        if category and family != category:
            continue
        if (actual or (family if not category else "")) != target or (state and state != condition):
            continue
        if family == "不锈钢板" and not actual:
            continue
        if price is not None:
            candidates.append(((basis == "业务价", bool(state)), meta, price, basis, revision))
    if not candidates:
        return None, "缺少匹配的板材单价"
    rank = max(r[0] for r in candidates)
    best = [r for r in candidates if r[0] == rank]
    if len({(identity(m), p, m["density"]) for _, m, p, _, _ in best}) != 1:
        return None, "同一材质的单价或密度不一致，请核对板料价格"
    _, meta, price, basis, revision = max(best, key=lambda row: (row[1].get("effectiveFrom") or "", row[4]))
    if not meta["density"]:
        return None, "请在板料价格中补充材质密度"
    label = " · ".join(filter(None, ["板料价格库", meta.get("code") or meta["category"],
                                     meta.get("supplyCondition"), basis, meta.get("effectiveFrom")]))
    return dict(density=meta["density"], unitPrice=float(price), priceSource=label,
                reference=basis != "业务价", priceRevision=revision), ""


def formula_rates(catalog, rates):
    # An empty catalogue must never revive a price embedded in a formula example.
    for material in catalog.get("materials", []):
        material.pop("density", None)
        material.pop("price", None)
        rate, message = resolve(rates, material.get("code"))
        if rate:
            material.update(price=rate["unitPrice"], density=rate["density"],
                            priceSource=rate["priceSource"], priceRevision=rate["priceRevision"])
        else:
            material["rateIssue"] = message
