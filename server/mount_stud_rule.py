"""Revisioned AE box weld standard. The mounting plate owns the record, not a new SKU."""
import hashlib
import json

from material_fittings import AE_PROFILE
from workspace_common import encoded, need

# Older workspaces predate the shared trial catalog. Only explicit registration
# may create it, and the schema participates in the same transaction as the row.
TRIAL_CATALOG = """
CREATE TABLE IF NOT EXISTS material_mount_trials(
 company TEXT NOT NULL, item TEXT NOT NULL, family TEXT NOT NULL, revision INTEGER NOT NULL,
 fingerprint TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL, detail TEXT NOT NULL,
 PRIMARY KEY(company,item,family,revision),
 FOREIGN KEY(company,item) REFERENCES price_catalog(company,id)
)
"""


def standard():
    structure = AE_PROFILE["structure"]
    return dict(structure["studRule"], threshold=AE_PROFILE["sizing"]["extraStudAt"],
                edge=structure["defaults"]["edge"], end=structure["defaults"]["end"])


def fingerprint(rule):
    return hashlib.sha256(json.dumps(rule, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def registered(db, company):
    # Older catalogs have no trial table. Reads must not initialize it or create materials.
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='material_mount_trials'").fetchone():
        return None
    expected = standard()
    rows = db.execute(
        "SELECT t.revision,t.fingerprint,t.detail,p.metadata,p.archived FROM material_mount_trials t "
        "JOIN price_catalog p ON p.company=t.company AND p.id=t.item "
        "WHERE t.company=? AND t.family=? ORDER BY t.revision DESC LIMIT 2",
        (company, expected["family"])).fetchall()
    if not rows:
        return None
    revision, stamp, detail, metadata, archived = rows[0]
    need(not archived and json.loads(metadata).get("code") == expected["host"] and
         (len(rows) == 1 or rows[1][0] < revision), "请核对安装板种焊螺柱的归属和版本。", 409)
    rule = json.loads(detail)
    need(revision == expected["revision"] and stamp == fingerprint(rule) and rule == expected,
         "安装板种焊螺柱的规则版本不一致，请核对装配规则库。", 409)
    return rule


def register(db, company, actor, now):
    """Explicit catalog operation inside a caller-owned transaction. No release or project edits."""
    need(db.in_transaction, "请在装配规则事务中登记螺柱。")
    rule = standard()
    existing = registered(db, company)
    if existing:
        return existing
    matches = [key for key, raw in db.execute(
        "SELECT id,metadata FROM price_catalog WHERE company=? AND archived=0 AND kind='accessory'", (company,))
        if json.loads(raw).get("code") == rule["host"]]
    need(len(matches) == 1, "请核对标准安装板档案。", 409)
    db.execute(TRIAL_CATALOG)
    db.execute("INSERT INTO material_mount_trials(company,item,family,revision,fingerprint,actor,created,detail) "
               "VALUES(?,?,?,?,?,?,?,?)", (company, matches[0], rule["family"], rule["revision"],
                                          fingerprint(rule), actor, now, encoded(rule)))
    return registered(db, company)
