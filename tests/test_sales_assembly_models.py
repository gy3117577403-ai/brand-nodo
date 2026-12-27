"""Quote option models and protected file reads, with disposable catalog resources."""

from io import BytesIO
import json
from pathlib import Path
import threading
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from PIL import Image

from test_ae_sales_transfer import LIFT, seed_lift
from test_office_access import Client
from test_sales_assembly import BOX, KEYS, QUOTE, SalesSelectionFixture, wb
import assembly_thumbnail
import catalog_corrections


MESH = b'{"parts":[{"vertices":[[0,0,0],[1,0,0],[0,1,0],[0,0,1]],"triangles":[[0,1,2],[1,2,3]]}]}'
PREVIEW = f"{wb.BASE}/quotes/{QUOTE}/lines/{KEYS[0]}/assembly-preview"


class SalesAssemblyModels(SalesSelectionFixture):
    def setUp(self):
        super().setUp()
        path = Path(self.db.execute("PRAGMA database_list").fetchone()["file"])
        self.root = path.parent / "catalog"
        self.work = wb.price_library.workspace_models(path)
        self.covers = path.parent / "covers"
        self.metadata(asset="box-v1", thumbnail=True, modelStatus="available", modelSource="internal")
        self.server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        self.addCleanup(self.server.server_close)
        origin = f"http://127.0.0.1:{self.server.server_port}"
        self.server.db_path, self.server.origins, self.server.role = path, {origin}, "sales"
        self.server.price_assets, self.server.price_covers = self.root, self.covers
        self.client = Client(origin)
        worker = threading.Thread(target=self.server.serve_forever, args=(.02,), daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.server.shutdown)

    def metadata(self, **changes):
        meta = wb.price_library.metadata_for(wb.price_library.find(self.db, wb.COMPANY, BOX))
        meta.update(changes)
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), BOX))

    @staticmethod
    def install(root, asset, *, mesh=MESH, cover=None):
        for folder, suffix, data in (("meshes", ".json", mesh), ("thumbnails", ".png", cover)):
            if data:
                (root / folder).mkdir(parents=True, exist_ok=True)
                (root / folder / (asset + suffix)).write_bytes(data)

    def options(self):
        status, _, body = self.client.request(PREVIEW, data=self.payload(self.fields), route="selection")
        self.assertEqual(status, 200, body)
        return {item["id"]: item for item in json.loads(body)["options"]}

    def test_scoped_links_do_not_change_choices_or_price(self):
        self.install(self.root, "box-v1", cover=b"catalog")
        self.install(self.covers, "box-v1", mesh=None, cover=b"high")
        before, price = self.line(), self.price(self.configured)
        with patch.object(assembly_thumbnail, "render", side_effect=AssertionError):
            options = self.options()
            self.assertEqual(list(options), [BOX])
            item = options[BOX]
            for field, content in (("imageUrl", b"catalog"), ("image2x", b"high"), ("meshUrl", MESH)):
                query = parse_qs(urlsplit(item[field]).query)
                self.assertEqual((query["quote"], query["line"], query["version"]), ([QUOTE], [KEYS[0]], ["1"]))
                self.assertNotIn("placement", query)
                status, _, data = self.client.request(item[field])
                self.assertEqual((status, data), (200, content))
            self.assertEqual(item["modelCode"], "JN-ATT-011")
            self.assertFalse(set(item) & {"asset", "modelSource", "modelArchive", "modelNote", "salesPrice", "note"})
        self.assertEqual((self.line(), self.price(self.configured)), (before, price))
        self.assertEqual(self.client.request(item["imageUrl"].replace(KEYS[0], KEYS[1]))[0], 404)
        self.server.role = "costing"
        self.assertEqual(self.client.request(item["meshUrl"])[0], 403)
        self.server.role = "sales"
        with self.db:
            self.db.execute("UPDATE quotes SET owner='other' WHERE id=?", (QUOTE,))
        self.assertEqual(self.client.request(item["meshUrl"])[0], 404)

    def test_missing_assets_and_on_demand_cover_for_current_mesh_only(self):
        item = self.options()[BOX]
        self.assertTrue(all(item[k] is None for k in ("imageUrl", "meshUrl", "image2x")))
        self.install(self.root, "box-v1", mesh=None, cover=b"cover only")
        item = self.options()[BOX]
        self.assertIsNone(item["meshUrl"])
        self.assertEqual(self.client.request(item["imageUrl"])[2], b"cover only")
        self.install(self.work, "box-v1")
        self.metadata(customModel=True, thumbnail=False)
        with patch.object(assembly_thumbnail, "render", wraps=assembly_thumbnail.render) as render:
            item = self.options()[BOX]
            render.assert_not_called()
            self.assertTrue(item["customModel"])
            self.assertIsNone(item["image2x"])
            self.assertEqual(self.client.request(item["imageUrl"].replace("&project=1", ""))[0], 404)
            status, headers, content = self.client.request(item["imageUrl"])
            self.assertEqual((status, headers["Content-Type"]), (200, "image/png"))
            with Image.open(BytesIO(content)) as image:
                self.assertEqual(image.size, (184, 184))
                self.assertIsNotNone(image.getbbox())
            self.assertEqual(self.client.request(item["meshUrl"])[2], MESH)
            render.assert_called_once()
        self.install(self.work, "box-v1", mesh=b'{"parts":[]}')
        self.assertEqual(self.client.request(item["imageUrl"])[0], 404)
        self.assertEqual(self.client.request(item["meshUrl"])[0], 200)

    def test_old_links_cannot_read_a_replacement_or_an_archived_model(self):
        self.install(self.root, "box-v1", cover=b"original")
        item = self.options()[BOX]
        self.install(self.work, "box-v2", cover=b"updated")
        self.metadata(asset="box-v2", version=2, modelArchive=[dict(version=1, asset="box-v1")])
        for field in ("imageUrl", "meshUrl"):
            self.assertEqual(self.client.request(item[field])[0], 409)
        self.assertNotIn(BOX, self.options())  # A new model must be matched again.
        self.assertEqual(self.client.request(item["meshUrl"].split("&assemblyPreview=")[0])[2], MESH)

    def test_drawings_share_the_effective_catalog_asset(self):
        self.install(self.root, "box-v1", cover=b"wrong")
        with patch.dict(catalog_corrections._DRAWINGS, {BOX: ("JN-ATT-011", "box-v1", "gd60")}):
            item = self.options()[BOX]
            self.assertIsNone(item["imageUrl"] or item["meshUrl"])
            self.install(self.work, catalog_corrections.GD60, mesh=b"corrected", cover=b"drawing")
            item = self.options()[BOX]
            self.assertEqual(item["previewKind"], "gd60")
            self.assertEqual(self.client.request(item["meshUrl"])[2], b"corrected")
            self.assertEqual(self.client.request(item["imageUrl"])[2], b"drawing")
        self.assertEqual(self.client.request(item["imageUrl"])[0], 409)

    def test_placement_only_part_stays_bound_to_its_authorized_preview(self):
        self.install(self.root, "ae-ts015-v2")
        with self.db:
            seed_lift(self.db)
        item = self.options()[LIFT]
        for field in ("meshUrl", "imageUrl"):
            path = item[field]
            self.assertEqual(self.client.request(path)[0], 200)
            self.assertEqual(self.client.request(path.replace("placement=", "placement=x"))[0], 403)
            self.assertEqual(self.client.request(path.split("&assemblyPreview=")[0])[0], 403)
        with patch.object(wb.time, "time", return_value=1000):
            self.assertEqual(self.client.request(item["meshUrl"])[0], 403)
        with self.db:
            self.save(self.fields, "draft")
        self.assertEqual(self.client.request(item["meshUrl"])[0], 403)
        fresh = self.options()[LIFT]
        self.assertEqual(self.client.request(fresh["meshUrl"])[0], 200)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            book = wb.mount_directory.directory(self.db, wb.COMPANY)
            wb.mount_directory.update(self.db, wb.COMPANY, dict(
                task="unmatch", kind="material", id=LIFT, scope="AE-202", revision=book["revision"],
                matchToken=book["adaptations"][LIFT]["matchToken"]), "test", wb.now())
        self.assertEqual(self.client.request(fresh["meshUrl"])[0], 409)
        self.assertNotIn(LIFT, self.options())
