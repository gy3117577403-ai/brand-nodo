"""Company-owned AE kits. Stock, mounting and valuation remain on the two real components."""
import json
from decimal import Decimal
from pathlib import Path

from workspace_common import need

from material_fittings import AE_PROFILE

CATALOG = json.loads((Path(__file__).resolve().parents[1] /
                      "arc-segmented-control/src/ae-catalog.json").read_text("utf-8"))
RODS, POSTS = "kit:ae:rods", "kit:ae:posts"
_INNER = AE_PROFILE["innerDoor"]["codes"]
_SLOTS = {s["role"]: s for f in AE_PROFILE["followerFamilies"] if f["key"] == "MS821" for s in f["slots"]}
KITS = {
    RODS: (CATALOG["kits"]["rods"], (_SLOTS["top"]["code"], _SLOTS["bottom"]["code"])),
    POSTS: (CATALOG["kits"]["posts"], (_INNER["post03"], _INNER["post0301"])),
}
_ROLES = {
    RODS: (("top", _SLOTS["top"]["name"]), ("bottom", _SLOTS["bottom"]["name"])),
    POSTS: (("hinge", "铰链侧立柱"), ("lock", "锁侧立柱")),
}
_MEMBERS = {code: (key, i) for key, (_, codes) in KITS.items() for i, code in enumerate(codes)}

# A master is a stable relation, not an additional billable part. A complete
# pair is inserted atomically. An import cannot replace an existing member.
SCHEMA = """
CREATE TABLE IF NOT EXISTS price_kit_masters(
 company TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
 unit TEXT NOT NULL DEFAULT '套' CHECK(unit='套'),
 first_item TEXT NOT NULL, second_item TEXT NOT NULL,
 PRIMARY KEY(company,id), UNIQUE(company,first_item), UNIQUE(company,second_item),
 CHECK(first_item<>second_item),
 FOREIGN KEY(company,first_item) REFERENCES price_catalog(company,id),
 FOREIGN KEY(company,second_item) REFERENCES price_catalog(company,id)
);
"""


def kit_of(code):
    return _MEMBERS.get(code, (None, None))[0]


def business_name(code, original):
    """Resolve only registered member codes and exact legacy captions. Do not guess from text."""
    key = kit_of(code)
    if key:
        return KITS[key][0]
    values = CATALOG["names"].get(code, ())
    return values[0] if original in values else original


def valid_member(item):
    """A reserved stock code cannot silently acquire an unrelated product or drawing."""
    code = item.get("code")
    if code not in _MEMBERS:
        return True
    key, index = _MEMBERS[code]
    role, label = _ROLES[key][index]
    old = CATALOG["memberNames"][key.split(":")[-1]][index]
    names = {old, label, KITS[key][0]}
    if key == RODS:
        names.add("配套锁杆")
    model = _SLOTS[role]["model"] if key == RODS else code
    return item.get("name") in names and item.get("modelCode") == model and not item.get("customModel")


def part_name(code, original):
    if code not in _MEMBERS:
        return original
    key, index = _MEMBERS[code]
    return _ROLES[key][index][1]


def discover(records):
    """Only accept an unambiguous pair from the original model families."""
    candidates = {}
    for p in records:
        code = p.get("code")
        if code not in _MEMBERS or p.get("measure") != "piece" or not p.get("selectable"):
            continue
        key, i = _MEMBERS[code]
        if key == POSTS:
            valid = p["kind"] == "accessory" and p.get("modelCode") == code
        else:
            slot = _SLOTS[_ROLES[key][i][0]]
            valid = p["kind"] == "auxiliary" and p.get("modelCode") == slot["model"]
        if valid and valid_member(p) and p.get("modelStatus") != "retired":
            candidates.setdefault(code, []).append(p["id"])
    return {key: tuple(candidates[c][0] for c in codes) for key, (_, codes) in KITS.items()
            if all(len(candidates.get(c, ())) == 1 for c in codes)}


def register(db, company=None):
    """Insert stable memberships. Display names are resolved by ID, including on legacy databases."""
    query = "SELECT company,id,kind,metadata FROM price_catalog WHERE archived=0 AND kind IN ('accessory','auxiliary')"
    companies = {}
    for org, item, kind, raw in db.execute(query + (" AND company=?" if company else ""), (company,) if company else ()):
        meta = json.loads(raw)
        if meta.get("code") in _MEMBERS:
            companies.setdefault(org, []).append(dict(meta, id=item, kind=kind))
    for org, records in companies.items():
        for key, (first, second) in discover(records).items():
            db.execute("INSERT INTO price_kit_masters(company,id,name,first_item,second_item) "
                       "VALUES(?,?,?,?,?) ON CONFLICT(company,id) DO NOTHING",
                       (org, key, KITS[key][0], first, second))


def masters(db, company, records):
    # Read-only legacy snapshots and bootstrap SQL imports may predate registration.
    bound = {}
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='price_kit_masters'").fetchone():
        for key, first, second in db.execute(
                "SELECT id,first_item,second_item FROM price_kit_masters WHERE company=?", (company,)):
            if key in KITS:
                bound[key] = (KITS[key][0], (first, second))
    if len(bound) < len(KITS):
        for key, pair in discover(records).items():
            bound.setdefault(key, (KITS[key][0], pair))
    return bound


def describe(db, company, rows):
    by_id = {row["id"]: row for row in rows}
    for key, (name, pair) in masters(db, company, rows).items():
        for i, item in enumerate(pair):
            p = by_id.get(item)
            if p and p["code"] == KITS[key][1][i] and valid_member(p):
                role, label = _ROLES[key][i]
                p.update(kitId=key, kitName=name, kitRole=role, kitPartName=label)


def _shares(value):
    """The BOM charges its real members. Do not create a third billable record."""
    from price_library import normalized_price
    amount = normalized_price(value, True)
    if not amount:
        return [None, None]
    total = Decimal(amount)
    need(total == total.quantize(Decimal(".01")), "套价请填写到分。")
    # Retain integral cents on both lines, including for an odd number of cents.
    # For 1 cent use strictly positive shares with complementary rounding.
    first = (total // Decimal(".02")) / 100 or Decimal(".004")
    return [format(first, ".4f"), format(total - first, ".4f")]


def update(db, company, data, actor, allowed):
    """One editable amount, a locked pair of revisions and two existing cost paths."""
    import material_face_prices
    import price_library as prices
    key = data.get("kit")
    field = data.get("field")
    versions = data.get("versions")
    need(db.in_transaction and set(data) == {"kit", "field", "value", "versions"} and
         isinstance(key, str) and key in KITS and field in ("price", "salesPrice")
         and isinstance(versions, dict), "请从套件详情修改整套价格。")
    name, pair = masters(db, company, ()).get(key, ("", ()))
    need(len(pair) == 2 and set(pair) == set(versions), "套件关系已更新，请重新打开。", 409)
    rows = [prices.find(db, company, item) for item in pair]
    parts = [dict(prices.metadata_for(r), id=r["id"], kind=r["kind"]) for r in rows]
    need(all(r["kind"] in allowed for r in rows), "当前岗位无权维护该套件价格。", 403)
    need(discover(parts).get(key) == pair, "分件与套件主档不符，请先核对模型。", 409)
    for row in rows:
        prices.check_revision(row, dict(revision=versions[row["id"]]))
    if key == POSTS:
        _, bindings = material_face_prices.library(db, company)
        need(not any(bindings.get(item) for item in pair), "立柱已绑定成本公式，不能再录入固定套价。", 409)
    shares = _shares(data["value"])
    for item, share in zip(pair, shares):
        change = dict(revision=versions[item])
        if field == "price":
            change.update(price=share, note=name + " · 按套维护")
        else:
            change["details"] = dict(salesPrice=share)
        prices.update_price(db, company, item, change, allowed_kinds=allowed, actor=actor, kit=key)
    return dict(id=key, count=1)
