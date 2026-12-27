"""Duplicate model review uses synthetic meshes and an isolated workbench only."""
import base64
from hashlib import sha256
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from test_material_catalog import API, Client, wb, prices
from test_fitting_models import shape
from workspace_common import Problem
import catalog_corrections
import fitting_models
import model_conflicts


def file_data(model):
    return dict(format="json", file=base64.b64encode(json.dumps(model).encode()).decode())


class ModelConflictTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.path = self.root / "sample.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        self.assets = self.root / "catalog"
        (self.assets / "meshes").mkdir(parents=True)
        self.roots = self.assets, prices.workspace_models(self.path)
        rule = dict(across="center", vertical="center", face="right", side="outside",
                    x=0, y=0, turn=0, enabled=True)
        self.new = dict(code="NEW", kind="auxiliary", format="json", name="Test model",
                        specification="sample", geometry=shape(20), rules={"AE-101": rule},
                        datum=dict(mode="fixed", surface="mount", pin=[0, 0, 0], normal=[0, 0, 1], offset=0))

    def add(self, n, code, *, model=None, company=wb.COMPANY, archived=0, source=None,
            model_code=None, part="source", indent=None):
        key = "accessory-model-" + str(n)
        asset = code.lower() + "-v1"
        if model is not None:
            body = dict(model=code, key=source, parts=[dict(model, name=code, id=part)])
            (self.assets / "meshes" / (asset + ".json")).write_text(json.dumps(body, indent=indent), "utf-8")
        metadata = dict(name=code, code=code, modelCode=model_code or code, unit="件", version=1, asset=asset,
                        mesh=True, thumbnail=False, category="测试", selectable=True, measure="piece",
                        specification="试装", modelStatus="available", salesPrice="32.0000")
        with self.db:
            self.db.execute("INSERT INTO price_catalog VALUES (?,?,?,?,?,?,?,?,?)",
                            (company, key, "accessory", json.dumps(metadata), "12.0000", "业务价", "", 1, archived))
        return key

    def preview(self, data):
        return fitting_models.convert(data, db=self.db, company=wb.COMPANY, roots=self.roots)

    def save(self, **changes):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return fitting_models.save(self.db, wb.COMPANY, dict(self.new, **changes), "qa", wb.now(), self.roots)

    def report(self):
        return model_conflicts.inventory(self.db, wb.COMPANY, self.roots)

    def test_geometry_across_names_order_origins_and_same_size_different_solids(self):
        a = self.add(1, "A", model=shape(20))
        # Reorder vertices and faces, reverse normals and translate the origin.
        moved = dict(vertices=[[x+10, y-2, z] for x, y, z in reversed(shape(20)["vertices"])],
                     triangles=[[3-c, 3-b, 3-a] for a, b, c in reversed(shape(20)["triangles"])])
        moved["vertices"].append([-100, -100, -100])
        b = self.add(2, "B", model=moved, indent=2)
        other = shape(20)
        other["vertices"][3][0] = 1
        self.add(3, "C", model=other)
        self.add(4, "ARCHIVED", model=moved, archived=1)
        self.add(5, "PRIVATE", model=moved, company="other")
        before = self.db.total_changes
        result = self.report()
        self.assertEqual(result["checked"], 3)
        self.assertEqual({k: [m["id"] for m in v] for k, v in result["items"].items()}, {a: [b], b: [a]})
        self.assertEqual(set(result["items"][a][0]), {"id", "code", "modelCode", "name", "version"})
        self.assertEqual(self.preview(dict(geometry=shape(20), id=a)), {"modelConflicts": result["items"][a]})
        self.assertFalse(self.preview(dict(geometry=shape(21)))["modelConflicts"])
        self.assertEqual(self.db.total_changes, before)
        self.assertFalse(self.roots[1].exists())
        with patch.object(model_conflicts, "_read", side_effect=AssertionError("uncached read")):
            self.assertEqual(self.report(), result)

    def test_default_trial_and_original_are_one_card_for_reuse_checks(self):
        key = self.add(19, "JN-ATT-002", model=shape(20))
        target = self.roots[1] / "meshes" / (catalog_corrections.TRIAL_MESHES["plate"] + ".json")
        target.parent.mkdir(parents=True)
        target.write_text(json.dumps(dict(parts=[shape(31)])), "utf-8")
        for size in (20, 31):
            result = self.preview(dict(geometry=shape(size)))
            self.assertEqual([row["id"] for row in result["modelConflicts"]], [key])
            self.assertEqual(self.preview(dict(geometry=shape(size), id=key))["modelConflicts"], [])
        self.assertEqual(self.report(), dict(checked=1, items={}, unavailable=[]))
        self.add(89, "TRIAL-COPY", model=shape(31))
        report = self.report()
        self.assertEqual(report["checked"], 2)
        self.assertEqual([r["code"] for r in report["items"][key]], ["TRIAL-COPY"])

    def test_only_active_preview_revisions_and_gaps_are_reported(self):
        self.add(19, "JN-ATT-002", model=shape(20))
        jk = self.add(37, "JN-ATT-024", model=shape(20))
        gd60 = self.add(61, "JN-ATT-037-GD-60-F-PUS", model=shape(30))
        self.add(53, "JN-ATT-037-GD-100-F-PUS", model=shape(30))
        self.assertEqual([i["id"] for i in self.report()["unavailable"]], [gd60])
        self.assertEqual(self.report()["checked"], 2)
        corrected = self.assets / "meshes" / (catalog_corrections.GD60 + ".json")
        corrected.write_text(json.dumps(dict(parts=[shape(10)])), encoding="utf-8")
        self.assertEqual(self.report(), dict(items={}, checked=3, unavailable=[]))
        self.assertEqual([i["id"] for i in self.preview(file_data(shape(10)))["modelConflicts"]], [gd60])
        with self.assertRaises(Problem):
            self.save(id=jk, kind="accessory", version=1, revision=0, priceRevision=1)
        corrected.write_text("{}", encoding="utf-8")
        self.assertEqual([i["id"] for i in self.report()["unavailable"]], [gd60])

    def test_race_rechecked_before_install_and_same_material_new_revision(self):
        a = self.add(1, "A", model=shape(20))
        result = self.preview(file_data(shape(20)))
        self.assertEqual([r["id"] for r in result["modelConflicts"]], [a])
        b = self.add(2, "B", model=shape(20))
        for options in ({}, dict(confirmedModelIds=[a], modelTicket=result["modelTicket"]),
                        dict(confirmedModelIds=[a, b], modelTicket="untrusted"),
                        dict(geometry=shape(30), modelTicket=result["modelTicket"])):
            with self.assertRaises(Problem) as caught:
                self.save(**options)
            self.assertEqual(caught.exception.status, 409)
            self.assertFalse(self.roots[1].exists())
        saved = self.save(confirmedModelIds=[a, b], modelTicket=result["modelTicket"])
        key = saved["id"]
        self.assertEqual({i["id"] for i in self.report()["items"][a]}, {b, key})
        self.assertEqual(self.save(id=key, geometry=None, version=1, priceRevision=1, revision=1)["revision"], 2)
        self.save(id=key, geometry=shape(40), version=1, priceRevision=1, revision=2)
        self.assertNotIn(key, self.report()["items"])
        self.assertFalse(self.preview(dict(file_data(shape(40)), id=key))["modelConflicts"])
        self.assertNotIn("modelSource", json.loads(prices.find(self.db, wb.COMPANY, key)["metadata"]))
        original = prices.find(self.db, wb.COMPANY, a)
        self.assertEqual((original["price"], json.loads(original["metadata"])["salesPrice"]), ("12.0000", "32.0000"))
        self.assertTrue(json.loads(prices.find(self.db, wb.COMPANY, key)["metadata"])["modelArchive"])

    def test_raw_source_match_with_different_tessellation_and_no_source_disclosure(self):
        data = file_data(shape(20))
        source = sha256(base64.b64decode(data["file"])).hexdigest()
        split = shape(20)
        split["vertices"].append([10, 0, 0])
        split["triangles"][:2] = [[0, 2, 4], [4, 2, 1], [0, 4, 3], [4, 1, 3]]
        a = self.add(1, "MASTER", model=split, source=source)
        result = self.preview(data)
        self.assertEqual(result["modelConflicts"][0]["id"], a)
        self.assertNotIn(source, json.dumps(result))
        b = self.add(2, "SECOND", model=shape(20), source=source)
        self.assertEqual(self.report()["items"][a][0]["id"], b)
        with self.assertRaises(Problem):
            self.save(modelTicket=result["modelTicket"], confirmedModelIds=[a])
        # Recheck without re-uploading the source. A forged key cannot substitute for its ticket.
        raw_mesh = dict(format="json", geometry=shape(20), modelSource=source)
        self.assertEqual([r["id"] for r in self.preview(raw_mesh)["modelConflicts"]], [b])
        recheck = dict(raw_mesh, modelTicket=result["modelTicket"])
        refreshed = self.preview(recheck)
        self.assertEqual([r["id"] for r in refreshed["modelConflicts"]], [a, b])
        self.assertEqual(refreshed["modelTicket"], result["modelTicket"])
        with self.assertRaises(Problem):
            self.preview(dict(recheck, format="stl"))
        with patch.object(model_conflicts, "monotonic", return_value=float("inf")), self.assertRaises(Problem):
            self.preview(recheck)
        saved = self.save(modelTicket=refreshed["modelTicket"], confirmedModelIds=[a, b])
        self.assertIn(saved["id"], self.report()["items"])
        catalog = prices.directory(self.db, wb.COMPANY, "auxiliary", "admin", self.roots, None)
        self.assertNotIn(source, json.dumps(catalog))
        self.assertNotIn(source, json.dumps(self.report()))
        self.assertNotIn(source, next((self.roots[1]/"meshes").glob("*.json")).read_text("utf-8"))

    def test_aliases_placeholders_and_distinct_components_do_not_conflict(self):
        self.add(1, "A", model=shape(20), model_code="ITEM", source="a"*64)
        self.add(2, "B", model=shape(20), model_code="Item", source="b"*64)
        self.add(3, "C", model=shape(30), source="a"*64, part="subassembly")
        self.save(format="block")
        self.assertEqual(self.report(), dict(items={}, checked=3, unavailable=[]))

    def test_management_http_permissions_and_checked_import(self):
        a = self.add(1, "A", model=shape(20))
        with wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler) as server:
            origin = "http://127.0.0.1:" + str(server.server_port)
            server.origins, server.db_path = {origin}, self.path
            server.price_assets, server.price_covers = self.assets, None
            client = Client(origin)
            def call(action, data=None, expected=200):
                status, _, raw = client.request(API + action, data=data, route="prices")
                self.assertEqual(status, expected, raw)
                return json.loads(raw)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                for role in ("sales", "costing"):
                    server.role = role
                    call("model-conflicts", expected=403)
                    call("model-convert", file_data(shape(20)), expected=403)
                server.role = "engineering"
                result = call("model-convert", file_data(shape(20)))
                self.assertEqual(result["modelConflicts"][0]["id"], a)
                call("model-mount", self.new, expected=409)
                saved = call("model-mount", dict(self.new, modelTicket=result["modelTicket"], confirmedModelIds=[a]))
                server.role = "admin"
                self.assertIn(saved["id"], call("model-conflicts")["items"])
            finally:
                server.shutdown()
                worker.join()
