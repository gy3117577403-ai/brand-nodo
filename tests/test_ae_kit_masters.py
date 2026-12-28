"""Master links are company scoped. Only physical members hold prices and model history."""
from pathlib import Path
import json
import sqlite3
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import ae_kits
import price_library


class KitMasters(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(price_library.SCHEMA)
        self.db.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        self.org = self.db.execute("SELECT company FROM price_catalog LIMIT 1").fetchone()[0]

    def stock(self):
        return [tuple(r) for r in self.db.execute("SELECT * FROM price_catalog ORDER BY company,id")]

    def test_upgrade_keeps_the_two_physical_members_and_all_prices(self):
        original = self.stock()
        price_library.ensure_schema(self.db)
        price_library.ensure_schema(self.db)
        self.assertEqual(self.stock(), original)
        sets = ae_kits.masters(self.db, self.org, [])
        self.assertEqual(set(sets), {ae_kits.POSTS, ae_kits.RODS})
        self.assertEqual(ae_kits.masters(self.db, "other", []), {})
        self.assertEqual(len({k for _, pair in sets.values() for k in pair}), 4)
        for key, (_, pair) in sets.items():
            rows = []
            for item in pair:
                r = price_library.find(self.db, self.org, item)
                rows.append(dict(json.loads(r["metadata"]), id=item, kind=r["kind"]))
            ae_kits.describe(self.db, self.org, rows)
            self.assertEqual([r["kitId"] for r in rows], [key, key])
            self.assertEqual([r["name"] for r in rows], ["铰链侧立柱", "锁侧立柱"] if key == ae_kits.POSTS
                             else ["上锁杆", "下锁杆"])

    def test_missing_or_ambiguous_member_cannot_create_another_kit(self):
        records = [dict(json.loads(raw), id=item, kind=kind) for raw, item, kind in self.db.execute(
            "SELECT metadata,id,kind FROM price_catalog WHERE kind='accessory'")]
        code = ae_kits.KITS[ae_kits.POSTS][1][0]
        post = next(r for r in records if r["code"] == code)
        self.assertNotIn(ae_kits.POSTS, ae_kits.discover([*records, dict(post, id="copy")]))
        self.assertNotIn(ae_kits.POSTS, ae_kits.discover([r for r in records if r is not post]))
        ae_kits.register(self.db)
        rows = [*records, dict(post, id="copy")]
        ae_kits.describe(self.db, self.org, rows)
        self.assertNotIn("kitId", rows[-1])
        self.assertEqual(post["kitId"], ae_kits.POSTS)
