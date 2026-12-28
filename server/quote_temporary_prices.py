"""Line-local sales prices. Only verified installations may acquire an override."""
import ae_inner_door
import quick_quote
import quote_bom
from workspace_common import need


PRIVATE_FIELDS = ("temporaryPrices", "temporaryPriceHistory", "salesPriceSnapshot")


def clear(fields):
    for name in PRIVATE_FIELDS:
        fields.pop(name, None)


def _parts(fields):
    return {p["id"]: p for group in fields.get("catalogParts", {}).values() for p in group}


def retain(prior, fields):
    """Draft saves may not have a frozen assembly yet. Never recreate a removed slot."""
    clear(fields)
    if not any(k in prior for k in PRIVATE_FIELDS):
        return
    previous, parts = _parts(prior), _parts(fields)
    ids = {key for key in previous.keys() & parts.keys() if all(
        previous[key].get(attr) == parts[key].get(attr) for attr in ("code", "version", "specification", "unit"))}
    same_inner = any(parts[key].get("code") == ae_inner_door.CODES["leaf"] for key in ids)
    gear = fields.get("innerEquipment") or {}
    same_outer = fields.get("kind") == "cabinet" and prior.get("doorLock") == fields.get("doorLock")

    def keep(key):
        if key.startswith("manual:"):
            return fields.get("kind") == "accessory" and not parts and quick_quote.manual_price_key(fields) == key
        if key.startswith("inner:") and same_inner:
            kind = key.split(":")[1]
            if kind in ("lock", "upper", "lower"):
                return gear.get("lock") == (prior.get("innerEquipment") or {}).get("lock")
            return gear.get(kind) or (kind == "brace" and gear.get("strip"))
        return key in ids or (key.startswith("outer:") and same_outer)

    for attr in ("temporaryPrices", "salesPriceSnapshot"):
        saved = {key: val for key, val in prior.get(attr, {}).items() if keep(key)}
        if saved:
            fields[attr] = saved
    if prior.get("temporaryPriceHistory"):
        fields["temporaryPriceHistory"] = prior["temporaryPriceHistory"]


def _changes(db, prior, fields, prices, names, at):
    previous = prior.get("temporaryPrices", {})
    history = list(prior.get("temporaryPriceHistory", ()))
    prior_names = {entry["key"]: entry["name"] for entry in history}
    for key in sorted(prices.keys() | previous.keys()):
        if previous.get(key) != prices.get(key):
            history.append(dict(key=key, name=names.get(key, prior_names.get(key, key)),
                                at=at, actor=quote_bom.actor_name(db),
                                fromCents=previous.get(key), toCents=prices.get(key)))
    if history:
        fields["temporaryPriceHistory"] = history
    if prices:
        fields["temporaryPrices"] = prices
    else:
        fields.pop("temporaryPrices", None)


def on_draft_save(db, prior, fields, at):
    retain(prior, fields)
    _changes(db, prior, fields, fields.get("temporaryPrices", {}), {}, at)


def prepare(db, company, line, fields, configuration, *, confirm, at):
    """Only a deliberate, revision-checked calculation can set prices and refresh the book."""
    prior = line["fields"]
    retain(prior, fields)
    if not confirm or line["status"] == "submitted":
        return fields
    requested = configuration.get("temporaryPrices", fields.get("temporaryPrices", {}))
    need(isinstance(requested, dict) and len(requested) <= 512 and all(
        isinstance(key, str) and 0 < len(key) <= 240 and type(cents) is int and 0 <= cents <= 100_000_000_000
        for key, cents in requested.items()), "请核对本次报价的临时单价。")
    fields = quick_quote.refresh_sales_prices(db, company, fields)
    if requested or prior.get("temporaryPrices"):
        # The browser submits a price, never a quantity, recipient, history entry or price source.
        names = {row["key"]: row["name"] for row in quick_quote.price_details(db, company, fields)}
        previous = prior.get("temporaryPrices", {})
        need(all(key in names or previous.get(key) == price for key, price in requested.items()),
             "配件或安装位置已变更，请重新打开价格明细。", 409)
        prices = {key: cents for key, cents in requested.items() if key in names}
        _changes(db, prior, fields, prices, names, at)
    return fields
