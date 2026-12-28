"""Company-owned AE kits. Stock, mounting and valuation remain on the two real components."""
import json

from material_fittings import AE_PROFILE

RODS, POSTS = "kit:ae:rods", "kit:ae:posts"
_INNER = AE_PROFILE["innerDoor"]["codes"]
_SLOTS = {s["role"]: s for f in AE_PROFILE["followerFamilies"] if f["key"] == "MS821" for s in f["slots"]}
KITS = {
    RODS: ("配套锁杆", (_SLOTS["top"]["code"], _SLOTS["bottom"]["code"])),
    POSTS: ("内门立柱", (_INNER["post03"], _INNER["post0301"])),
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
            valid = p["kind"] == "accessory" and p.get("modelCode") == code and not p.get("supplySource")
        else:
            slot = _SLOTS[_ROLES[key][i][0]]
            valid = p["kind"] == "auxiliary" and p.get("modelCode") == slot["model"]
        if valid and not p.get("customModel") and p.get("modelStatus") != "retired":
            candidates.setdefault(code, []).append(p["id"])
    return {key: tuple(candidates[c][0] for c in codes) for key, (_, codes) in KITS.items()
            if all(len(candidates.get(c, ())) == 1 for c in codes)}


def register(db, company=None):
    """Backfill once on upgrade and after library imports. Never change pinned order lines."""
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
        for key, name, first, second in db.execute(
                "SELECT id,name,first_item,second_item FROM price_kit_masters WHERE company=?", (company,)):
            if key in KITS:
                bound[key] = (name, (first, second))
    if len(bound) < len(KITS):
        for key, pair in discover(records).items():
            bound.setdefault(key, (KITS[key][0], pair))
    return bound


def describe(db, company, rows):
    by_id = {row["id"]: row for row in rows}
    for key, (name, pair) in masters(db, company, rows).items():
        for i, item in enumerate(pair):
            p = by_id.get(item)
            if p and p["code"] == KITS[key][1][i]:
                role, label = _ROLES[key][i]
                p.update(kitId=key, kitName=name, kitRole=role, kitPartName=label, name=label)
