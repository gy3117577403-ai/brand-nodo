"""V1 catalogue corrections, on a disposable workbench with synthetic resources."""
from contextlib import closing
import json
from pathlib import Path
import tempfile
import threading
import unittest

from test_material_catalog import BASE, Client, prices, wb
import catalog_corrections as cards


class CardTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name)
        self.dbfile = home / "test.sqlite3"
        wb.init(self.dbfile)
        self.root = home / "catalog"
        self.work = prices.workspace_models(self.dbfile)
        self.roots = self.root, self.work
        self.items = []
        self.keys = {}
        for key, (code, asset, kind) in cards._DRAWINGS.items():
            self.keys[kind] = key
            self.items.append(dict(id=key, kind="accessory", name=kind, unit="件", measure="piece",
                                   code=code, modelCode=code, asset=asset, version=1, modelStatus="pending",
                                   selectable=True, mesh=True, thumbnail=True, price="12.50", basis="参考价"))
            self.install(self.root, asset, "original-" + kind)
        p = home / "snapshot.json"
        p.write_text(json.dumps(dict(company=wb.COMPANY, items=self.items)), "utf-8")
        with closing(wb.connect(self.dbfile)) as db, db:
            prices.import_snapshot(db, wb.COMPANY, p, assets=self.root)
        self.db = wb.connect(self.dbfile)
        self.addCleanup(self.db.close)

    @staticmethod
    def install(root, asset, label):
        for sub, ext in [("meshes", ".json"), ("thumbnails", ".png")]:
            folder = root / sub
            folder.mkdir(parents=True, exist_ok=True)
            (folder / (asset + ext)).write_bytes(label.encode())

    def row(self, kind):
        return prices.find(self.db, wb.COMPANY, self.keys[kind])

    def read(self, kind, *, view=True, scope=""):
        return prices.public_record(self.row(kind), root=self.roots, covers=self.root,
                                    view=view, editable=True, scope=scope)

    def test_catalogue_keeps_archive_and_commercial_fields(self):
        before = list(self.db.iterdump())
        self.install(self.work, cards.GD60, "rebuilt")
        for kind in self.keys:
            card = self.read(kind)
            self.assertEqual(card["previewKind"], kind)
            self.assertEqual((card["id"], card["price"], card["basis"], card["revision"], card["version"]),
                             (self.keys[kind], "12.5000", "参考价", 1, 1))
            self.assertTrue(card["selectable"] and card["editable"])
            self.assertEqual(bool(card["meshUrl"]), kind != "jk")
            self.assertEqual(bool(card["imageUrl"]), kind != "jk")
            self.assertIsNone(self.read(kind, view=False)["meshUrl"])
            self.assertNotIn("asset", card)
        self.assertIsNone(self.read("jk")["image2x"])
        self.assertIsNone(self.read("gd60")["image2x"])
        self.assertIn("quote=q&line=l&preview=", self.read("gd60", scope="quote=q&line=l")["meshUrl"])
        self.assertEqual(before, list(self.db.iterdump()))

    def test_missing_rebuild_never_serves_the_100(self):
        self.assertEqual(self.read("gd60")["modelStatus"], "no_mesh")
        for kind in ("gd60", "jk"):
            card = self.read(kind)
            self.assertIsNone(card["meshUrl"] or card["imageUrl"] or card["image2x"])
        self.assertTrue(self.read("gd100")["meshUrl"])

    def test_new_revision_or_different_identity_is_untouched(self):
        for key, (_, _, label) in cards._DRAWINGS.items():
            row = dict(self.row(label))
            original = json.loads(row["metadata"])
            self.assertIsNone(cards.preview_kind("accessory-model-900", original))
            for changes in (dict(version=2), dict(customModel=True), dict(asset="new-v1"),
                            dict(modelCode="OTHER"), dict(code="OTHER"), dict(supplySource="import")):
                meta = dict(original, modelSource="private", previewKind="gd60", **changes)
                self.assertIsNone(cards.preview_kind(key, meta))
                self.assertEqual(cards.resolve(key, meta, self.roots), meta["asset"])
                result = prices.public_record(dict(row, metadata=json.dumps(meta)), root=self.roots,
                                              covers=None, view=True, editable=False)
                self.assertNotIn("modelSource", result)
                self.assertNotIn("previewKind", result)

    def test_effective_files_are_enforced_on_direct_http_reads(self):
        self.install(self.work, cards.GD60, "rebuilt")
        with wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler) as server:
            origin = "http://127.0.0.1:" + str(server.server_port)
            server.origins, server.db_path, server.role = {origin}, self.dbfile, "engineering"
            server.price_assets, server.price_covers = self.root, self.root
            server.price_viewer = None
            client = Client(origin)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                def read(kind, name):
                    return client.request(BASE + "/asset/" + self.keys[kind] + "/" + name, route="prices")
                for file in ("mesh", "mesh?version=1", "thumbnail", "thumbnail?scale=2"):
                    self.assertEqual(read("jk", file)[0], 404)
                for file in ("mesh", "thumbnail"):
                    self.assertEqual(read("gd60", file)[2], b"rebuilt")
                    self.assertEqual(read("gd100", file)[2], b"original-gd100")
                self.assertEqual(read("gd60", "thumbnail?scale=2")[0], 404)
                self.assertEqual(read("gd60", "mesh?version=9")[0], 404)
            finally:
                server.shutdown()
                worker.join()
