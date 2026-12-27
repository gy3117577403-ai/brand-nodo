import json
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import workbench


class FaceCatalogTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.db = Path(directory.name) / "workspace.sqlite3"
        self.snapshot = self.db.with_suffix(".face-prices.json")

    def fetch(self, role="sales", method="GET", signed_in=True, query=""):
        handler = SimpleNamespace(
            principal=SimpleNamespace(maintain_prices=False) if signed_in else None,
            command=method, role=role, server=SimpleNamespace(db_path=self.db),
            reply=lambda status, body: (status, json.loads(body)),
        )
        route = urlsplit("/api/price-library/face-catalog" + query)
        return workbench.Handler.serve_price_library(handler, route, None)

    def test_workspace_snapshot_is_optional_and_read_only(self):
        self.assertEqual(self.fetch(), (200, []))
        rows = [{"id": "part-a", "unitPrice": 10.1234567, "basis": "原表参考"}]
        self.snapshot.write_text(json.dumps(rows), encoding="utf-8")
        for role in ("sales", "admin"):
            self.assertEqual(self.fetch(role), (200, rows))
        self.assertFalse(self.db.exists())

    def test_access_and_scope(self):
        for options, status in [
            (dict(role="engineering"), 403), (dict(signed_in=False), 403),
            (dict(query="?picking=1"), 403), (dict(method="PUT"), 405),
        ]:
            with self.subTest(options=options), self.assertRaises(workbench.Problem) as error:
                self.fetch(**options)
            self.assertEqual(error.exception.status, status)

    def test_malformed_snapshot_is_not_shown_as_empty(self):
        for invalid in ("{", "{}"):
            self.snapshot.write_text(invalid, encoding="utf-8")
            with self.assertRaises(workbench.Problem) as error:
                self.fetch()
            self.assertEqual(error.exception.status, 500)
