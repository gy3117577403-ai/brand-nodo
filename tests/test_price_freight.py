"""Internal freight rates and model-level weight maintenance."""
import json
import sqlite3
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import price_library as prices
from workspace_common import Problem


class FreightCatalogTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript(prices.SCHEMA)
        self.addCleanup(self.db.close)
        self.company = "test"
        self.db.executemany("INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision) "
                            "VALUES(?,?,?,?,?,?,?,?)", prices.snapshot_records(self.company, {
            "company": self.company,
            "items": [dict(id=kind + "-1", kind=kind, name="门锁", unit="件", measure="piece",
                           price="8.00", basis="业务价", specification="规格一", selectable=True)
                      for kind in prices.MODEL_KINDS],
        }))

    def get(self, kind="freight", role="sales"):
        return prices.directory(self.db, self.company, kind, role, None, None, office=True)["items"][0]

    def put(self, item, role="sales", **data):
        allowed = prices.maintenance_kinds(role, office=True, maintain=False)
        return prices.update_price(self.db, self.company, item["id"],
                                   dict(data, revision=item["revision"]), allowed_kinds=allowed)

    def test_default_rate_is_virtual_then_versioned_by_company(self):
        initial = self.get()
        self.assertEqual((initial["unit"], initial["price"], initial["revision"]), ("kg", "1.0000", 0))
        self.assertEqual(prices.freight_rate(self.db, self.company), 1.0)
        self.assertFalse(self.db.execute("SELECT 1 FROM price_catalog WHERE kind='freight'").fetchone())
        self.assertFalse(self.get(role="engineering")["editable"])
        with self.assertRaises(Problem) as denied:
            self.put(initial, "engineering", price="3.5")
        self.assertEqual(denied.exception.status, 403)
        self.put(initial, price="1.2543")
        self.assertEqual(prices.freight_rate(self.db, self.company), 1.2543)
        self.assertEqual(prices.freight_rate(self.db, "other"), 1.0)
        with self.assertRaises(Problem) as stale:
            self.put(initial, price="1.1")
        self.assertEqual(stale.exception.status, 409)
        current = self.get()
        self.assertEqual(current["revision"], 1)
        self.put(current, "admin", price="1.75")
        self.assertEqual(self.get()["price"], "1.7500")
        with self.assertRaises(Problem):
            self.put(current, price="1.76")

    def test_rate_must_be_positive_and_unique(self):
        entry = self.get()
        for value in ("0", "-.1", "1.00001", "NaN", "", 4, True, None):
            with self.subTest(value=value), self.assertRaises(Problem):
                self.put(entry, price=value)
        self.put(entry, price="1.5")
        with self.assertRaises(Problem):
            prices.archive_price(self.db, self.company, entry["id"], {"revision": 1})
        with self.assertRaises(Problem):
            prices.create_price(self.db, self.company, dict(kind="freight", price="2"))
        self.assertEqual(prices.freight_rate(self.db, self.company), 1.5)
        self.db.execute("UPDATE price_catalog SET price=NULL WHERE kind='freight'")
        self.assertEqual(prices.freight_rate(self.db, self.company), 1)
        self.put(self.get(), price="1.2")
        self.assertEqual(prices.freight_rate(self.db, self.company), 1.2)

    def test_weight_only_does_not_reprice_and_auto_removes_overrides(self):
        for kind in prices.MODEL_KINDS:
            item = self.get(kind)
            change = dict(freightMode="include", freightUnitKg="0.012345")
            with self.assertRaises(Problem):
                self.put(item, "engineering", freight=change)
            self.put(item, freight=change)
            saved = self.get(kind)
            self.assertEqual((saved["freightMode"], saved["freightUnitKg"]), ("include", 0.012345))
            for field in ("price", "basis", "note", "specification", "unit"):
                self.assertEqual(saved[field], item[field])
            with self.assertRaises(Problem):
                self.put(item, freight=dict(freightMode="pending"))
            for mode in ("exempt", "pending", "auto"):
                self.put(self.get(kind), freight=dict(freightMode=mode))
                value = self.get(kind)
                self.assertEqual(value.get("freightMode", "auto"), mode)
                self.assertNotIn("freightUnitKg", value)
            self.assertNotIn("freightMode", self.get(kind))
        self.assertFalse(self.db.execute("SELECT 1 FROM material_price_changes").fetchone())

    def test_reprice_preserves_weight_but_spec_change_invalidates_it(self):
        item = self.get("accessory")
        pricing = dict(price="2", basis="参考价", note="测试")
        saved = self.put(item, **pricing, details=dict(freightMode="include", freightUnitKg="0.25"))
        changed = self.put(saved, **pricing)
        self.assertEqual(json.loads(changed["metadata"])["freightUnitKg"], 0.25)
        new = self.put(changed, **pricing, details=dict(specification="规格二"))
        self.assertNotIn("freightUnitKg", json.loads(new["metadata"]))

    def test_invalid_weights_do_not_advance_revision(self):
        item = self.get("auxiliary")
        for value in (-1, True, {}, 0, "", "0.0000001", "nan", "1e5", "1.2.3", None):
            with self.subTest(value=value), self.assertRaises(Problem):
                self.put(item, freight=dict(freightMode="include", freightUnitKg=value))
        for mode in ("exempt", "pending", "invalid", "auto"):
            with self.subTest(mode=mode), self.assertRaises(Problem):
                self.put(item, freight=dict(freightMode=mode, freightUnitKg="3"))
        self.assertEqual(self.get("auxiliary")["revision"], item["revision"])
