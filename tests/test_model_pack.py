"""Synthetic model packs, without local shop drawings, prices or accounts."""

import base64
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "local-tools"))
from import_model_pack import import_models, materials, prices, wb
from workspace_common import Problem


class ModelPackTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        path = self.root / "dev.sqlite3"
        wb.init(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.dest = prices.workspace_models(path)
        self.pack = self.root / "pack"
        self.asset = "example-v1"
        self.mesh = self.pack / "meshes" / (self.asset + ".json")
        png = self.pack / "thumbnails" / (self.asset + ".png")
        self.mesh.parent.mkdir(parents=True)
        png.parent.mkdir()
        png.write_bytes(base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="))
        self.mesh.write_text(json.dumps({"parts": [{
            "id": "sample", "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]],
            "triangles": [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]],
        }]}), encoding="utf-8")
        self.row = dict(id="accessory-model-1", kind="accessory", code="MODEL", modelCode="MODEL",
                        name="样例", measure="piece", unit="件", version=1, asset=self.asset,
                        basis="参考价", mesh=True, thumbnail=True, modelStatus="pending", modelNote="折弯待核对",
                        selectable=True, targets=["AE-101"],
                        meshSha256=hashlib.sha256(self.mesh.read_bytes()).hexdigest(),
                        thumbnailSha256=hashlib.sha256(png.read_bytes()).hexdigest())

    def load(self, apply=True, **options):
        (self.pack / "catalog.json").write_text(json.dumps(
            dict(company=wb.COMPANY, items=[self.row])), encoding="utf-8")
        return import_models(self.db, self.pack, self.dest, apply=apply, **options)

    def test_preview_reimport_and_price_protection(self):
        self.assertEqual(self.load(False)["new"], 1)
        self.assertFalse(self.dest.exists())
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM price_catalog").fetchone()[0], 0)
        self.assertEqual(self.load()["batches"], [1])
        roots = (None, self.dest)
        self.assertEqual(materials.fittings.read_asset(roots, self.asset)[2][1], [1, 1, 1])
        data = prices.directory(self.db, wb.COMPANY, "accessory", "admin", roots, None)
        item = data["items"][0]
        self.assertIsNone(item["price"])
        self.assertEqual((item["modelNote"], item["note"]), ("折弯待核对", ""))
        self.assertEqual(item["targets"], ["AE-101"])
        self.assertTrue(item["meshUrl"] and item["imageUrl"])
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='1.1000', revision=2")
            self.db.execute("UPDATE material_assignments SET targets='[]'")
        self.assertEqual(self.load(), dict(new=0, retained=1, files=0, batches=[]))
        self.assertEqual(prices.find(self.db, wb.COMPANY, item["id"])["price"], "1.1000")
        self.assertEqual(materials.assignments(self.db, wb.COMPANY)[item["id"]]["targets"], [])
        self.row["modelCode"] = self.row["code"] = "NEW"
        with self.assertRaises(Problem):
            self.load()

    def test_reference_visible_but_excluded_from_picks_and_new_rules(self):
        self.row["selectable"] = False
        self.load()
        args = (self.db, wb.COMPANY, "accessory", "admin", (None, self.dest), None)
        ref = prices.directory(*args)["items"][0]
        self.assertTrue(ref["meshUrl"])
        self.assertIsNone(ref.get("fitting"))
        self.assertEqual(prices.directory(*args, picking={"model": "AE-101"})["items"], [])
        with self.assertRaises(Problem), self.db:
            self.db.execute("BEGIN IMMEDIATE")
            materials.fittings.save(self.db, wb.COMPANY, dict(action="rules", id=ref["id"],
                version=1, revision=0, rules={}), "test", wb.now(), (None, self.dest))

    def test_corrupt_mesh_collision_or_bad_scope_reject_the_whole_import(self):
        with self.assertRaises(Problem):
            self.load(original=self.pack)
        self.row["targets"] = ["unknown"]
        with self.assertRaises(Problem):
            self.load()
        self.row["targets"] = ["AE-101"]
        mesh = json.loads(self.mesh.read_bytes())
        mesh["parts"][0]["triangles"][0][0] = 10
        self.mesh.write_text(json.dumps(mesh), encoding="utf-8")
        with self.assertRaises(Problem):
            self.load()
        self.row["meshSha256"] = hashlib.sha256(self.mesh.read_bytes()).hexdigest()
        with self.assertRaises(Problem):
            self.load()
        self.assertFalse(self.dest.exists())
        self.assertEqual(prices.asset_path((self.pack, self.dest), self.asset, "mesh"), self.mesh)

    def test_scope_failure_rolls_back_without_overwriting_existing_resource(self):
        shared = self.dest / "meshes" / self.mesh.name
        shared.parent.mkdir(parents=True)
        shared.write_bytes(self.mesh.read_bytes())
        with patch.object(materials, "apply", side_effect=ValueError), self.assertRaises(ValueError):
            self.load()
        self.assertEqual(shared.read_bytes(), self.mesh.read_bytes())
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM price_catalog").fetchone()[0], 0)
        self.assertFalse(list((self.dest / "thumbnails").glob("*.png")))
