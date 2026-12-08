import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from engineering_handoff_fixture import KEYS, QUOTE, REQUIREMENT, drawing, quotation, wb


A3 = {"id": "accessory-rate-1", "kind": "accessory", "version": 1, "perUnit": 1}
A4 = {"id": "accessory-rate-2", "kind": "accessory", "version": 1, "perUnit": 1}
SEAL = {"id": "auxiliary-rate-9", "kind": "auxiliary", "version": 1, "perUnit": 2}
MOUNT_HOLE = {"id": "H1", "face": "mount", "type": "circle", "u": 80, "v": 90, "diameter": 10}
DOOR_HOLE = {"id": "H2", "face": "door_right", "type": "rectangle", "u": 135, "v": 155, "width": 44, "height": 22}


class EngineeringCabinetTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.exchange = Path(temporary.name) / "exchange"
        self.exchange.mkdir()
        self.write_json(self.exchange / "worker.json", {"time": time.time()})
        self.server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        self.addCleanup(self.server.server_close)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.server.origins = {self.origin}
        self.server.cad_exchange = self.exchange
        self.server.db_path = Path(temporary.name) / "cabinet.sqlite3"
        self.server.role = "engineering"
        self.server.engineering_user = "zhou"
        wb.init(self.server.db_path)
        self.db = wb.connect(self.server.db_path)
        self.addCleanup(self.db.close)
        with self.db:
            quotation(self.db)
            self.task_id = self.handoff()
        worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.server.shutdown)

    def write_json(self, path, data):
        path.write_text(json.dumps(data), encoding="utf-8")

    def handoff(self):
        doc = wb.documents(self.db, QUOTE)
        line = doc["lines"][0]
        wb.engineering.send(self.db, wb.COMPANY, doc, line, {
            "revision": line["revision"], "fileId": line["files"][-1]["id"], "note": REQUIREMENT,
        }, wb.standard_parts(line["fields"]))
        return wb.engineering.latest(self.db, QUOTE, line["key"])["id"]

    def api(self, tail, data=None, *, origin=True):
        headers = {"Content-Type": "application/json", "X-NODO-Request": "engineering"}
        if origin:
            headers["Origin"] = self.origin
        request = Request(self.origin + "/api/engineering" + tail, headers=headers,
                          data=json.dumps(data).encode() if data is not None else None)
        with urlopen(request, timeout=3) as response:
            return json.load(response)

    def cabinet(self, task_id=None, data=None, **kwargs):
        return self.api(f"/{task_id or self.task_id}/cabinet", data, **kwargs)

    def claim(self, task_id=None):
        return self.api(f"/{task_id or self.task_id}/claim", {"version": 1})

    def assert_http_error(self, status, action):
        with self.assertRaises(HTTPError) as denied:
            action()
        self.assertEqual(denied.exception.code, status)
        denied.exception.close()

    def finish_worker(self, item, *, height=801, fails=False, attached=False, boards=False, cuts=()):
        job = self.db.execute(
            "SELECT token FROM engineering_cabinet_previews WHERE task_id=? AND revision=?",
            (self.task_id, item["revision"]),
        ).fetchone()
        folder = self.exchange / job["token"]
        if fails:
            self.write_json(folder / "status.json", {"state": "failed"})
            return
        run = "run-" + "2" * 32
        (folder / run).mkdir()
        triangles = {"vertices": [[0, 0, 0], [1, 0, 0], [0, 0, 1]], "triangles": [[0, 1, 2]]}
        faces = []
        parts = [triangles]
        if attached:
            parts.append({**triangles, "id": "a1n1_model", "accessoryId": "a1n1", "group": "door_right",
                          "definitionVersion": 1, "valid": True, "solids": 1})
        if boards:
            faces = [
                {"id": "mount", "part": "mount", "width": 945, "height": height - 35, "margin": 2,
                 "origin": [27.5, 272.5, 17.5], "uAxis": [1, 0, 0], "vAxis": [0, 0, 1]},
                {"id": "door_right", "part": "door_right", "width": 495, "height": height - 6, "margin": 4.2,
                 "origin": [997.5, 0, 3], "uAxis": [-1, 0, 0], "vAxis": [0, 0, 1]},
            ]
            parts.extend({**triangles, "id": face["part"], "valid": True, "solids": 1,
                          "holes": [cut for cut in cuts if cut["face"] == face["id"]]} for face in faces)
        self.write_json(folder / run / "mesh.json", {
            "dimensions": {"width": 1000, "depth": 300, "height": height},
            "parts": parts, "faces": faces,
        })
        self.write_json(folder / "status.json", {"state": "done", "run": run, "files": {"mesh": "mesh.json"}})

    def generate(self, revision=0, height=801):
        return self.cabinet(data={"revision": revision, "dimensions": {"width": 1000, "depth": 300, "height": height}})

    def catalog(self):
        snapshot = self.exchange.parent / "catalog.json"
        specs = [
            (A3, "JN-ATT-010", "A3 资料盒", "A3 · 碳钢", "jn-att-010-v1"),
            (A4, "JN-ATT-011", "A4 资料盒", "A4 · 碳钢", "jn-att-011-v1"),
            (SEAL, "30215000004", "双门密封胶", "通用", "jn-ae-double-seal-v1"),
        ]
        self.write_json(snapshot, {"company": wb.COMPANY, "items": [
            {**entry, "name": name, "code": code, "specification": spec, "asset": asset, "unit": "件",
             "measure": "piece", "selectable": True, "modelStatus": "pending", "basis": "参考价"}
            for entry, code, name, spec, asset in specs
        ]})
        wb.price_library.import_snapshot(self.db, wb.COMPANY, snapshot)

    def assemble(self, parts, revision=0, height=801, task_id=None):
        return self.cabinet(task_id, {"revision": revision, "dimensions": {"width": 1000, "depth": 300, "height": height},
                                     "parts": parts})

    def drill(self, holes, revision, height=700):
        return self.cabinet(data={"revision": revision, "dimensions": {"width": 1000, "depth": 300, "height": height},
                                  "holes": holes})

    def test_openings_and_a3_archive_as_one_revision(self):
        self.claim()
        self.catalog()
        base = self.assemble([A3], height=700)["previews"][0]
        self.finish_worker(base, height=700, attached=True, boards=True)
        self.assertEqual(self.cabinet()["previews"][0]["holes"], [])
        queued = self.drill([MOUNT_HOLE, DOOR_HOLE], base["revision"])["previews"][0]
        self.assertEqual(queued["state"], "queued")
        self.assertEqual(self.drill([MOUNT_HOLE, DOOR_HOLE], base["revision"])["previews"][0]["revision"], queued["revision"])
        self.assertEqual([cut["anchor"] for cut in queued["holes"]], ["left", "left"])
        points = [(107.5, 272.5, 107.5), (862.5, 0, 158)]
        cuts = [{**cut, "worldCenter": list(point), "removedVolume": 150}
                for cut, point in zip(queued["holes"], points)]
        self.finish_worker(queued, height=700, attached=True, boards=True, cuts=cuts)
        newest, previous = self.cabinet()["previews"]
        self.assertEqual(newest["state"], "ready")
        self.assertEqual(newest["parts"], previous["parts"])
        self.assertEqual(previous["holes"], [])
        self.assertEqual([hole["id"] for hole in newest["holes"]], ["H1", "H2"])
        self.assert_http_error(409, lambda: self.drill([], base["revision"]))
        mesh = self.api(newest["meshUrl"].removeprefix("/api/engineering"))
        self.assertEqual({part["id"] for part in mesh["parts"] if part.get("holes")}, {"mount", "door_right"})
        self.assertEqual(self.generate(newest["revision"], height=700)["previews"][0]["revision"], newest["revision"])

    def test_openings_require_a_plate_and_safe_dimensions(self):
        self.claim()
        self.assert_http_error(409, lambda: self.drill([MOUNT_HOLE], 0))
        base = self.generate(height=700)["previews"][0]
        self.finish_worker(base, height=700, boards=True)
        self.assertEqual(self.cabinet()["previews"][0]["state"], "ready")
        for holes in ([{**MOUNT_HOLE, "u": 1}], [{**MOUNT_HOLE, "face": "a1n1_model"}],
                      [{**MOUNT_HOLE, "diameter": True}], [DOOR_HOLE, DOOR_HOLE],
                      [{**DOOR_HOLE, "type": "slot", "width": 22}]):
            with self.subTest(holes=holes):
                self.assert_http_error(422, lambda: self.drill(holes, base["revision"]))
        self.assertEqual(len(self.cabinet()["previews"]), 1)

    def test_worker_without_matching_through_cut_does_not_archive(self):
        self.claim()
        base = self.generate(height=700)["previews"][0]
        self.finish_worker(base, height=700, boards=True)
        self.cabinet()
        trial = self.drill([MOUNT_HOLE], base["revision"])["previews"][0]
        cut = {**trial["holes"][0], "removedVolume": 150, "worldCenter": [0, 0, 0]}
        self.finish_worker(trial, height=700, boards=True, cuts=[cut])
        failed, previous = self.cabinet()["previews"]
        self.assertEqual(failed["state"], "failed")
        self.assertEqual(failed["holes"], trial["holes"])
        self.assertIsNone(failed["meshUrl"])
        self.assertEqual(previous["state"], "ready")

    def test_only_assignee_can_read_or_generate(self):
        self.assert_http_error(404, self.cabinet)
        self.claim()
        self.assertTrue(self.cabinet()["editable"])
        self.assert_http_error(403, lambda: self.cabinet(data={}, origin=False))
        self.server.engineering_user = "xu"
        self.assert_http_error(404, self.cabinet)
        self.assert_http_error(404, self.generate)
        self.server.role = "sales"
        self.assert_http_error(403, self.cabinet)

    def test_cad_failure_retries_and_deduplicates_submission(self):
        self.claim()
        first = self.generate()["previews"][0]
        self.assertEqual(first["state"], "queued")
        self.assertEqual(self.generate()["previews"], [first])
        self.assert_http_error(409, lambda: self.generate(height=700))
        self.finish_worker(first, fails=True)
        self.assertEqual(self.cabinet()["previews"][0]["state"], "failed")
        self.assert_http_error(409, self.generate)
        second = self.generate(revision=1)["previews"][0]
        self.finish_worker(second)
        summary = self.cabinet()["previews"][0]
        self.assertEqual((summary["revision"], summary["state"]), (2, "ready"))
        self.assertEqual(self.api(summary["meshUrl"].removeprefix("/api/engineering"))["dimensions"]["height"], 801)

    def test_wrong_dimensions_are_never_archived(self):
        self.claim()
        first = self.generate()["previews"][0]
        self.finish_worker(first, height=700)
        failed = self.cabinet()["previews"][0]
        self.assertEqual(failed["state"], "failed")
        self.assertIsNone(failed["meshUrl"])

    def test_b2_leaves_b1_original_and_mesh_readable(self):
        self.claim()
        first = self.generate()["previews"][0]
        self.finish_worker(first)
        prior = self.cabinet()
        with self.db:
            line = wb.documents(self.db, QUOTE)["lines"][0]
            changed = wb.add_originals(self.db, QUOTE, KEYS[0], {
                "revision": line["revision"], "revisionLabel": "B2",
                "files": [{"name": "AE-202-B2.pdf", "part": "pdf"}],
            }, {"pdf": drawing("B2")})["lines"][0]
            wb.save_line(self.db, QUOTE, KEYS[0], {
                "revision": changed["revision"], "status": "confirmed",
                "fields": {**changed["fields"], "height": "700"},
            })
            b2 = self.handoff()
        self.claim(b2)
        self.assertEqual([item["label"] for item in self.cabinet(b2)["drawingVersions"]], ["B2", "B1"])
        self.server.cad_exchange = None
        recovered = self.cabinet()
        self.assertFalse(recovered["editable"])
        self.assertEqual(recovered["task"]["originalFileId"], prior["task"]["originalFileId"])
        self.assertEqual(recovered["previews"][0]["state"], "ready")
        mesh_url = recovered["previews"][0]["meshUrl"].removeprefix("/api/engineering")
        self.assertEqual(self.api(mesh_url)["dimensions"]["height"], 801)
        with urlopen(f"{self.origin}/api/engineering/{self.task_id}/files/{prior['task']['originalFileId']}") as response:
            self.assertEqual(response.read(), drawing("B1"))
        self.assert_http_error(409, lambda: self.generate(revision=1))

    def test_assembly_only_places_a3_and_retains_v01(self):
        self.catalog()
        self.claim()
        baseline = self.generate()["previews"][0]
        self.finish_worker(baseline)
        self.assertEqual(self.cabinet()["previews"][0]["state"], "ready")
        queued = self.assemble([A3, A4, SEAL], revision=1)["previews"][0]
        self.assertEqual(queued["revision"], 2)
        self.assertEqual([(item["code"], item["state"], item["partId"]) for item in queued["parts"]], [
            ("JN-ATT-010", "placeable", "a1n1_model"), ("JN-ATT-011", "review", None),
            ("30215000004", "review", None),
        ])
        self.assertIn("安装孔距", queued["parts"][1]["note"])
        self.finish_worker(queued, attached=True)
        previews = self.cabinet()["previews"]
        self.assertEqual([row["state"] for row in previews], ["ready", "ready"])
        self.assertEqual(previews[1]["parts"], [])
        mesh = self.api(previews[0]["meshUrl"].removeprefix("/api/engineering"))
        self.assertEqual([p["group"] for p in mesh["parts"] if p.get("accessoryId")], ["door_right"])
        self.assertEqual(self.assemble([SEAL, A4, A3], revision=1)["previews"], previews)

    def test_quote_parts_are_inherited_and_engineering_change_stays_in_the_trial(self):
        self.catalog()
        with self.db:
            line = wb.documents(self.db, QUOTE)["lines"][0]
            changed = wb.add_originals(self.db, QUOTE, KEYS[0], {
                "revision": line["revision"], "revisionLabel": "B2",
                "files": [{"name": "AE-202-B2.pdf", "part": "pdf"}],
            }, {"pdf": drawing("B2")})["lines"][0]
            fields = {**changed["fields"], "height": "700", "catalogParts": {
                "accessory": [{**A4, "revision": 1}], "auxiliary": [{**SEAL, "revision": 1}],
            }}
            wb.save_line(self.db, QUOTE, KEYS[0], {
                "revision": changed["revision"], "status": "confirmed", "fields": fields,
            })
            b2 = self.handoff()
        self.claim(b2)
        source = self.cabinet(b2)["sourceParts"]
        self.assertEqual([(item["id"], item["origin"]) for item in source], [(A4["id"], "sales"), (SEAL["id"], "sales")])
        trial = self.assemble([A3, SEAL], height=700, task_id=b2)["previews"][0]
        self.assertEqual([(item["id"], item["origin"]) for item in trial["parts"]], [
            (A3["id"], "engineering"), (SEAL["id"], "sales"),
        ])
        original = wb.documents(self.db, QUOTE)["lines"][0]["fields"]["catalogParts"]
        self.assertEqual([item["id"] for item in original["accessory"]], [A4["id"]])

    def test_different_model_version_and_unmatched_cad_output_are_rejected(self):
        self.catalog()
        self.claim()
        self.assert_http_error(409, lambda: self.assemble([{**A3, "version": 2}]))
        trial = self.assemble([A3])["previews"][0]
        self.finish_worker(trial)
        failed = self.cabinet()["previews"][0]
        self.assertEqual(failed["state"], "failed")
        self.assertIsNone(failed["meshUrl"])
        excessive = self.assemble([{**A3, "perUnit": 2}], revision=1)["previews"][0]
        self.assertEqual(excessive["parts"][0]["state"], "review")
        self.assertIsNone(excessive["parts"][0]["partId"])


if __name__ == "__main__":
    unittest.main()
