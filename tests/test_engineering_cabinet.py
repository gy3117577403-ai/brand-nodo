import hashlib
import json
import tempfile
import threading
import time
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import patch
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

    def claim_for_fixture(self, task_id=None):
        """Custom V01 fixtures supply their own geometry after the worker comes online."""
        with patch.object(self.server, "cad_exchange", None):
            claimed = self.claim(task_id)
        self.assertEqual(claimed["state"], "working")
        self.assertIn("CAD", claimed["modelNotice"])
        self.assertEqual(wb.engineering_cabinet.previews(self.db, task_id or self.task_id), [])
        return claimed

    def assert_http_error(self, status, action):
        with self.assertRaises(HTTPError) as denied:
            action()
        self.assertEqual(denied.exception.code, status)
        denied.exception.close()

    def assert_geometry_error(self, status, action):
        with self.assertRaises(wb.Problem) as denied:
            action()
        self.assertEqual(denied.exception.status, status)

    def fixture_preview(self, data, task_id=None):
        """Exercise archived geometry independently of the sales approval transport."""
        target = task_id or self.task_id
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            task = wb.engineering.find(self.db, wb.COMPANY, target)
            wb.engineering_cabinet.submit(self.db, task, data, self.exchange)
        return self.cabinet(target)

    def finish_worker(self, item, *, height=801, fails=False, attached=False, boards=False, cuts=(),
                      sheet_parts=False, incorrect_stock=False):
        job = self.db.execute(
            "SELECT token,payload FROM engineering_cabinet_previews WHERE task_id=? AND revision=?",
            (self.task_id, item["revision"]),
        ).fetchone()
        payload = json.loads(job["payload"])
        parameters = payload["parameters"]
        cabinet = wb.engineering_cabinet
        material_intersection = cabinet.openings.uses_material_intersection(parameters)
        folder = (cabinet.opening_jobs.job_folder(self.exchange, job["token"])
                  if material_intersection else self.exchange / job["token"])
        folder.mkdir(parents=True, exist_ok=True)
        if fails:
            self.write_json(folder / "status.json", {"state": "failed"})
            return
        run = "run-" + "2" * 32
        (folder / run).mkdir()
        triangles = {"vertices": [[0, 0, 0], [1, 0, 0], [0, 0, 1]], "triangles": [[0, 1, 2]]}
        faces = []
        parts = [triangles]
        if payload.get("verifyStock"):
            selected = wb.engineering_cabinet.stock.rows(parameters["materials"], parameters["thickness"], {}, double=True)
            ids = {"door": ("door", "door_right"),
                   "brace": ("brace_left", "brace_right", "brace_left_right", "brace_right_right")}
            parts = [{**triangles, "id": key, "thickness": board["thickness"]}
                     for board in selected for key in ids.get(board["key"], (board["key"],))]
            if incorrect_stock:
                parts[0]["thickness"] += .2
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
            for face in faces:
                part = next((item for item in parts if item.get("id") == face["part"]), None)
                if part is None:
                    part = {**triangles, "id": face["part"]}
                    parts.append(part)
                face["thickness"] = part.get("thickness", 1.5)
                records = [cut for cut in cuts if cut["face"] == face["id"]]
                if material_intersection:
                    records = [{"cutArea": cut["removedVolume"] / face["thickness"],
                                "cutStatus": "through", **cut} for cut in records]
                part.update(valid=True, solids=1, holes=records)
        if sheet_parts:
            plates = [key for key in wb.engineering_takeoff.PLATES if key != "brace"]
            plates.extend(f"brace_{position}" for position in range(4))
            parts = [{**triangles, "id": key, "code": "柜体试件", "thickness": 1.5} for key in plates]
        self.write_json(folder / run / "mesh.json", {
            "dimensions": {"width": 1000, "depth": 300, "height": height},
            "parts": parts, "faces": faces,
            "parameters": parameters if payload.get("verifyStock") else
                          {"configuration": {"kind": "double", "templateId": "AE-DOUBLE-02"}},
        })
        self.write_json(folder / "status.json", {"state": "done", "run": run, "files": {"mesh": "mesh.json"}})

    def generate(self, revision=0, height=801):
        return self.fixture_preview({"revision": revision, "dimensions": {"width": 1000, "depth": 300, "height": height}})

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
        return self.fixture_preview({"revision": revision, "dimensions": {"width": 1000, "depth": 300, "height": height},
                                     "parts": parts}, task_id)

    def drill(self, holes, revision, height=700):
        return self.fixture_preview({"revision": revision, "dimensions": {"width": 1000, "depth": 300, "height": height},
                                     "holes": holes})

    def takeoff(self, revision, data=None):
        return self.api(f"/{self.task_id}/cabinet/{revision}/takeoff", data)

    def finish_takeoff(self, revision, *, wrong_code=False, sheet_only=False):
        takeoff = wb.engineering_takeoff
        row = takeoff.lookup(self.db, self.task_id, revision)
        source_dir, model_path = takeoff.source_paths(self.exchange, row)
        self.assertFalse((source_dir / "request.json").exists())
        stored_mesh = wb.engineering_cabinet.mesh_bytes(self.db, self.task_id, revision)
        self.assertEqual(model_path.read_bytes(), stored_mesh)
        self.assertEqual(row["mesh_sha256"], hashlib.sha256(stored_mesh).hexdigest())
        mesh = json.loads(stored_mesh)
        groups = takeoff.group_parts(mesh)
        names = ("围板", "顶板", "底板", "左门板", "右门板", "安装板", "门内加强件")
        rows = []
        parts = []
        for name, (key, group) in zip(names, groups.items()):
            pieces = len(group)
            rows.append({"key": key, "name": name, "code": "柜体试件", "material": "SECC", "thickness": 1.5,
                         "quantity": pieces, "area": 0.25, "weight": 0.25 * 1.5 * 7.85 * pieces,
                         "area_source": {"method": "derived"}, "needs_review": True,
                         "instances": [{"id": identity} for identity in group]})
            for identity in group:
                parts.append({"id": identity, "code": "错误板件" if wrong_code else "柜体试件",
                              "faces": [{"id": f"{identity}:{n:03}", "side": side, "area_mm2": area}
                                        for n, (side, area) in enumerate(zip(takeoff.SIDES, (120000, 100000, 3000)), 1)]})
        usage = {"rows": rows, "area": 2.5, "pieces": 10, "weight": 2.5 * 1.5 * 7.85,
                 "density": 7.85, "sheet_profile": {"template": "AE-DOUBLE-02"}}
        coating = {"parts": parts, "signature": "a" * 64, "dimensions": mesh["dimensions"]}
        for field, operation, _ in takeoff.OPERATIONS:
            root = self.exchange / row[field]
            self.assertEqual(json.loads((root / "request.json").read_text()),
                             {"operation": operation, "model_token": row["model_token"]})
            if sheet_only and field == "coating_token":
                continue
            run = "run-" + "3" * 32
            folder = root / run
            folder.mkdir()
            if field == "sheet_token":
                files = {"usage": "usage.json"}
                self.write_json(folder / files["usage"], usage)
                for key in groups:
                    files[key] = key + ".svg"
                    (folder / files[key]).write_text('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0H1V1Z"/></svg>')
            else:
                files = {"mesh": "mesh.json", "coating": "coating.json"}
                self.write_json(folder / files["coating"], coating)
            self.write_json(root / "status.json", {"state": "done", "run": run, "files": files})

    def ready_sheet_model(self, revision=0, height=801):
        item = self.generate(revision, height)["previews"][0]
        self.finish_worker(item, height=height, sheet_parts=True)
        return self.cabinet()["previews"][0]

    def test_takeoff_uses_one_snapshot_and_preserves_archived_images(self):
        self.claim_for_fixture()
        first = self.ready_sheet_model()
        revision = first["revision"]
        self.assertEqual(self.takeoff(revision)["state"], "idle")
        self.assertEqual(self.takeoff(revision, {})["state"], "queued")
        before = wb.engineering_takeoff.lookup(self.db, self.task_id, revision)["model_token"]
        self.takeoff(revision, {})
        self.assertEqual(wb.engineering_takeoff.lookup(self.db, self.task_id, revision)["model_token"], before)
        self.finish_takeoff(revision)
        result = self.takeoff(revision)
        self.assertEqual(result["state"], "ready")
        self.assertEqual((result["result"]["sheet"]["pieces"], result["result"]["sheet"]["area"]), (10, 2.5))
        self.assertAlmostEqual(result["result"]["coating"]["area"], 2.23)
        task = self.propose_change(dimensions={"width": 1000, "height": 700, "depth": 300})["task"]
        self.server.role = "sales"
        approval = self.api(f"/{self.task_id}/changes/{task['change']['id']}", {"action": "approve"})
        active = approval["lines"][0]["engineering"]["change"]["revision"]
        self.server.role = "engineering"
        self.finish_worker({"revision": active}, height=700)
        self.assertEqual(self.cabinet()["activeRevision"], active)
        self.assertEqual(self.takeoff(active)["state"], "idle")
        self.server.cad_exchange = None
        archived = self.takeoff(revision)
        self.assertFalse(archived["canGenerate"])
        self.assertEqual(archived["result"], result["result"])
        image = next(row["imageUrl"] for row in result["result"]["sheet"]["rows"] if row["key"] == "door_right")
        with urlopen(self.origin + image, timeout=3) as response:
            self.assertEqual(response.headers.get_content_type(), "image/svg+xml")
            self.assertIn("sandbox", response.headers["Content-Security-Policy"])
            self.assertIn(b"<svg", response.read())
        self.assert_http_error(404, lambda: self.api(image.removeprefix("/api/engineering").replace("door_right.svg", "invalid.svg")))

    def test_takeoff_requires_current_archived_model_and_assignee(self):
        self.claim_for_fixture()
        self.assert_http_error(404, lambda: self.takeoff(1, {}))
        self.ready_sheet_model()
        self.ready_sheet_model(1, height=700)
        self.assert_http_error(409, lambda: self.takeoff(2, {}))
        self.assertFalse(self.takeoff(2)["canGenerate"])
        self.assertTrue(self.takeoff(1)["canGenerate"])
        self.server.engineering_user = "xu"
        self.assert_http_error(404, lambda: self.takeoff(2, {}))
        self.server.role = "sales"
        self.assert_http_error(403, lambda: self.takeoff(2))

    def test_takeoff_waits_for_both_outputs(self):
        self.claim_for_fixture()
        self.ready_sheet_model()
        self.takeoff(1, {})
        self.finish_takeoff(1, sheet_only=True)
        state = self.takeoff(1)
        self.assertEqual(state["state"], "running")
        self.assertIsNone(state["result"])

    def test_takeoff_rejects_wrong_measurements_and_allows_retry(self):
        self.claim_for_fixture()
        self.ready_sheet_model()
        self.takeoff(1, {})
        self.finish_takeoff(1, wrong_code=True)
        invalid = self.takeoff(1)
        self.assertEqual(invalid["state"], "failed")
        self.assertIsNone(invalid["result"])
        self.assertEqual(self.takeoff(1, {})["state"], "queued")
        self.finish_takeoff(1)
        self.assertEqual(self.takeoff(1)["state"], "ready")

    def test_openings_and_a3_archive_as_one_revision(self):
        self.claim_for_fixture()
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
        self.assert_geometry_error(409, lambda: self.drill([], base["revision"]))
        mesh = self.api(newest["meshUrl"].removeprefix("/api/engineering"))
        self.assertEqual({part["id"] for part in mesh["parts"] if part.get("holes")}, {"mount", "door_right"})
        self.assertEqual(self.generate(newest["revision"], height=700)["previews"][0]["revision"], newest["revision"])

    def test_openings_require_a_plate_and_finite_positive_dimensions(self):
        self.claim_for_fixture()
        self.assert_geometry_error(409, lambda: self.drill([MOUNT_HOLE], 0))
        base = self.generate(height=700)["previews"][0]
        self.finish_worker(base, height=700, boards=True)
        self.assertEqual(self.cabinet()["previews"][0]["state"], "ready")
        for holes in ([{**MOUNT_HOLE, "face": "a1n1_model"}], [{**MOUNT_HOLE, "diameter": 0}],
                      [{**MOUNT_HOLE, "diameter": True}], [DOOR_HOLE, DOOR_HOLE],
                      [{**DOOR_HOLE, "type": "slot", "width": -22}]):
            with self.subTest(holes=holes):
                self.assert_geometry_error(422, lambda: self.drill(holes, base["revision"]))
        self.assertEqual(len(self.cabinet()["previews"]), 1)
        trial = self.drill([{**MOUNT_HOLE, "u": -30, "diameter": 1.5},
                            {**DOOR_HOLE, "type": "rectangle", "width": 300, "height": 40}],
                           base["revision"])["previews"][0]
        self.assertEqual(trial["holes"][0]["u"], -30)
        self.assertEqual(trial["holes"][1]["width"], 300)

    def test_worker_without_matching_through_cut_does_not_archive(self):
        self.claim_for_fixture()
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
        self.assert_http_error(409, lambda: self.cabinet(data={"dimensions": {"height": 700}}))
        self.server.engineering_user = "xu"
        self.assert_http_error(404, self.cabinet)
        self.assert_http_error(404, lambda: self.cabinet(data={"action": "initialize"}))
        self.server.role = "sales"
        self.assert_http_error(403, self.cabinet)

    def test_claim_starts_and_archives_without_opening_the_cabinet(self):
        claimed = self.claim()
        self.assertNotIn("modelNotice", claimed)
        self.assertTrue(claimed["assignedToMe"])
        first, = wb.engineering_cabinet.previews(self.db, self.task_id)
        self.assertEqual((first["revision"], first["state"]), (1, "queued"))
        request = json.loads((self.exchange / first["token"] / "request.json").read_text(encoding="utf-8"))
        self.assertEqual(request["standardParts"], claimed["parts"]["standard"])
        self.assertEqual(request["parameters"]["height"], 801)
        self.assert_http_error(409, self.claim)
        self.finish_worker(first)
        deadline = time.monotonic() + 5
        while True:
            row, = wb.engineering_cabinet.previews(self.db, self.task_id)
            if row["state"] != "queued" or time.monotonic() >= deadline:
                break
            time.sleep(.05)
        self.assertEqual((row["state"], row["token"]), ("ready", first["token"]))
        view = self.cabinet(data={"action": "initialize"})
        self.assertEqual((view["activeRevision"], len(view["previews"])), (1, 1))
        self.assertNotIn("modelNotice", view["task"])

    def test_offline_claim_keeps_assignment_and_manual_retry(self):
        claimed = self.claim_for_fixture()
        self.assertTrue(claimed["assignedToMe"])
        view = self.cabinet(data={"action": "initialize"})
        self.assertEqual((view["task"]["version"], view["activeRevision"]), (claimed["version"], 1))
        self.assertNotIn("modelNotice", view["task"])

    def test_claim_preserves_queued_model_when_exchange_is_temporarily_unwritable(self):
        with patch.object(wb.engineering_cabinet, "queue_file", side_effect=OSError):
            claimed = self.claim()
        self.assertIn("暂不可写", claimed["modelNotice"])
        first, = wb.engineering_cabinet.previews(self.db, self.task_id)
        request = self.exchange / first["token"] / "request.json"
        self.assertFalse(request.exists())
        self.assertEqual(self.cabinet()["activeRevision"], 1)
        self.assertTrue(request.is_file())
        self.assertEqual(len(wb.engineering_cabinet.previews(self.db, self.task_id)), 1)

    def test_incomplete_legacy_handoff_can_still_be_claimed(self):
        packet = json.loads(wb.engineering.latest(self.db, QUOTE, KEYS[0])["packet"])
        packet["specs"].update(model="AE-101", doorHinge="")
        with self.db:
            self.db.execute("UPDATE engineering_tasks SET packet=? WHERE id=?", (wb.encoded(packet), self.task_id))
        claimed = self.claim()
        self.assertEqual(claimed["state"], "working")
        self.assertIn("铰链方向", claimed["modelNotice"])
        self.assertFalse(self.cabinet()["previews"])

    def test_returned_claim_cannot_queue_a_stale_model(self):
        self.claim_for_fixture()
        claimed = wb.engineering.latest(self.db, QUOTE, KEYS[0])
        self.api(f"/{self.task_id}/return", {"version": claimed["version"], "reason": "details", "note": REQUIREMENT})
        wb.engineering_changes.initialize_claimed(self.db, claimed, self.exchange, team=None)
        self.assertEqual(wb.engineering_cabinet.previews(self.db, self.task_id), [])

    def test_cad_failure_retries_and_deduplicates_submission(self):
        self.claim()
        first = self.generate()["previews"][0]
        self.assertEqual(first["state"], "queued")
        self.assertEqual(self.generate()["previews"], [first])
        self.assert_geometry_error(409, lambda: self.generate(height=700))
        self.finish_worker(first, fails=True)
        self.assertEqual(self.cabinet()["previews"][0]["state"], "failed")
        self.assert_geometry_error(409, self.generate)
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
        self.assert_http_error(409, lambda: self.cabinet(data={"action": "initialize"}))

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
        self.claim_for_fixture(b2)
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
        self.claim_for_fixture()
        self.assert_geometry_error(409, lambda: self.assemble([{**A3, "version": 2}]))
        trial = self.assemble([A3])["previews"][0]
        self.finish_worker(trial)
        failed = self.cabinet()["previews"][0]
        self.assertEqual(failed["state"], "failed")
        self.assertIsNone(failed["meshUrl"])
        excessive = self.assemble([{**A3, "perUnit": 2}], revision=1)["previews"][0]
        self.assertEqual(excessive["parts"][0]["state"], "review")
        self.assertIsNone(excessive["parts"][0]["partId"])

    def propose_change(self, **data):
        view = self.cabinet()
        return self.api(f"/{self.task_id}/changes", {
            "version": view["task"]["version"], "baseRevision": view["activeRevision"],
            "reason": "核对原图后调整", **data,
        })

    def sales_plate(self, category, *, cabinet=False, **options):
        from selection_fixture import fixture

        header, files = fixture()
        qid = str(uuid.uuid4())
        header.update(id=qid, lines=[dict(header["lines"][0], material="")])
        fields = dict(kind="cabinet", series="AE", model="AE_DOUBLE", frontDoor="DOUBLE",
                      width="1000", depth="300", height="801", thickness="1.5", finish="平光",
                      quantity="2", unit="台", mountMaterial=category, material="")
        if cabinet:
            fields.update(cabinetMaterial=category, material=wb.engineering_stock.CATEGORIES[category],
                          mountMaterial="galvanized")
        fields.update(options)
        with self.db:
            wb.register(self.db, header, {"p": files["p"]})
            line = wb.save_line(self.db, qid, KEYS[0], {
                "status": "confirmed", "revision": 0, "fields": fields,
            })["lines"][0]
        self.server.role = "sales"
        doc = self.api("", dict(quoteId=qid, lineId=KEYS[0], revision=line["revision"],
                                 fileId=line["files"][0]["id"], note=REQUIREMENT))
        self.server.role = "engineering"
        self.task_id = doc["lines"][0]["engineering"]["id"]
        self.claim()
        return qid

    def finish_sales_model(self, preview):
        # This synthetic worker carries the real board stock but its triangles
        # have no weld geometry. Keep material, thickness and BOM checks live.
        self.finish_worker(preview)
        with patch.object(wb.engineering_cabinet.ae_structure, "verify_mesh"):
            return self.cabinet()

    def lock_catalog(self):
        from test_sales_assembly import seed_assembly
        from test_sales_door_lock import seed_locks

        with self.db:
            seed_assembly(self.db, wb.COMPANY, stainless=True)
            seed_locks(self.db, wb.COMPANY)

    def assert_lock_assembly(self, sheet, lock, hand):
        kind = "MS813" if lock == "MS813-pair" else lock
        count = 0 if lock == "none" else 2 if lock == "MS813-pair" else 1
        groups = sheet["lockPlan"]
        self.assertEqual([(g["kind"], g["hand"], g["issue"]) for g in groups], [(kind, hand, "")] * count)
        roles = wb.material_standards
        rows = [r for r in sheet["rows"] if not r["depth"]]
        locks = [r for r in rows if r["code"] in roles.STOCK_LOCKS]
        rods = [r for r in rows if r["code"] in roles.AE_RODS]
        self.assertEqual(len(locks), int(bool(count)))
        if locks:
            self.assertEqual(locks[0]["perUnit"], count)
            self.assertIn(kind, locks[0]["modelCode"])
            self.assertEqual(locks[0]["modelCode"].endswith("-STAINLESS"), sheet["spec"]["material"] == "stainless")
        self.assertEqual(sorted((r["code"], r["perUnit"]) for r in rods),
                         sorted((code, 1) for code in roles.AE_RODS) if kind == "MS821" else [])
        self.assertEqual(bool(sheet["linkage"].get("drive")), kind == "MS821")

    def test_sales_door_lock_handoff_draft_and_cad_request(self):
        self.lock_catalog()
        for category, front, height, lock in (
            ("cold_rolled", "LEFT_SINGLE", "1000", "MS813"),
            ("stainless", "RIGHT_SINGLE", "700", "MS821"),
            ("galvanized", "DOUBLE", "801", "MS813-pair"),
            ("stainless", "DOUBLE", "801", "none"),
        ):
            with self.subTest(category=category, front=front, lock=lock):
                double = front == "DOUBLE"
                hand = "left" if front == "LEFT_SINGLE" else "right"
                self.sales_plate(category, cabinet=True, doorLock=lock, height=height, frontDoor=front,
                                 width="1000" if double else "600", model="AE_DOUBLE" if double else "AE_SINGLE")
                queued, = wb.engineering_cabinet.previews(self.db, self.task_id)
                self.assert_lock_assembly(json.loads(queued["payload"])["materialBom"], lock, hand)
                path = "/model-projects/" + self.task_id
                project = self.api(path)
                self.assertEqual(project["task"]["specs"]["doorLock"], lock)
                self.assertEqual(project["source"]["doorLock"], lock)
                self.assert_lock_assembly(project["task"]["materialBom"], lock, hand)
                draft = wb.engineering_projects.initial_draft(project["source"])
                draft["doorLock"] = "none" if lock != "none" else "MS821"
                saved = self.api(path + "/draft", dict(project["workingDraft"], value=draft))
                self.assertEqual(saved["value"]["doorLock"], lock)
                self.assert_lock_assembly(self.api(path + "/assembly", saved["value"]), lock, hand)
                preview = self.cabinet(data={"action": "initialize"})["previews"][0]
                self.assertEqual(preview["doorLock"], lock)
                request = json.loads(wb.engineering_cabinet.previews(self.db, self.task_id)[0]["payload"])
                self.assert_lock_assembly(request["materialBom"], lock, hand)
                self.assertEqual(request["doorLock"], lock)
                # Selecting a model is not authorization to machine a door.
                self.assertEqual(request["parameters"]["lockHoleIds"], [])
                self.assertNotIn("deltaCents", json.dumps(request))

    def test_sales_door_lock_approval_reprices_only_the_changed_line(self):
        import ae_fixings
        import sales_door_lock

        self.lock_catalog()
        qid = self.sales_plate("galvanized", cabinet=True, doorLock="MS821")
        path = "/model-projects/" + self.task_id
        initial = self.cabinet(data={"action": "initialize"})["previews"][0]
        ready = self.finish_sales_model(initial)
        self.assertEqual(ready["previews"][0]["state"], "ready")
        self.assert_lock_assembly(ready["previews"][0]["materialBom"], "MS821", "right")
        with self.db:
            header = json.loads(self.db.execute("SELECT header FROM quotes WHERE id=?", (qid,)).fetchone()[0])
            header["draftQuoteOutput"] = dict(revision=4, edits={KEYS[0]: dict(
                unitPriceCents=12340, componentPrices={"cabinet": 12340}, note="保留备注")})
            self.db.execute("UPDATE quotes SET header=? WHERE id=?", (json.dumps(header), qid))
            self.db.execute("UPDATE lines SET fields=json_set(fields,'$.reviewUnitPriceCents',12340) "
                            "WHERE quote_id=? AND id=?", (qid, KEYS[0]))
        draft = wb.engineering_projects.initial_draft(ready["source"])
        fixing = sales_door_lock.panel_settings(ae_fixings.trial_settings(), sales_door_lock.setting("none"))
        options = {"restore": ["group:门锁"]}
        changed = dict(draft, fixingSettings=fixing, assemblyOptions=options)
        self.assert_lock_assembly(self.api(path + "/assembly", changed), "none", "right")
        self.assert_http_error(422, lambda: self.api(path + "/assembly", dict(changed, assemblyOptions={"reset": True})))
        change = self.propose_change(fixingSettings=fixing, assemblyOptions=options)["task"]["change"]
        self.server.role = "sales"
        pending = self.api(f"/{self.task_id}/changes/{change['id']}", {"action": "approve"})["lines"][0]
        self.assertEqual((pending["fields"]["doorLock"], pending["unitPriceCents"]), ("MS821", 12340))
        self.server.role = "engineering"
        approved = self.finish_sales_model({"revision": pending["engineering"]["change"]["revision"]})
        self.assertEqual([p["doorLock"] for p in approved["previews"]], ["none", "MS821"])
        self.assert_lock_assembly(approved["previews"][0]["materialBom"], "none", "right")
        self.assert_lock_assembly(approved["previews"][1]["materialBom"], "MS821", "right")
        doc = wb.documents(self.db, qid)
        line = doc["lines"][0]
        self.assertEqual(line["fields"]["doorLock"], "none")
        self.assertEqual(line["fields"]["salesAssembly"]["doorLock"]["value"], "none")
        self.assertEqual(line["fields"]["salesAssembly"]["doorLock"]["deltaCents"], -2000)
        self.assertFalse(line.get("unitPriceCents"))
        self.assertEqual(doc["draftQuoteOutput"]["edits"][KEYS[0]], {"note": "保留备注"})
        self.assertEqual(doc["draftQuoteOutput"]["revision"], 5)
        self.assertEqual(self.api(path)["source"]["doorLock"], "none")

    def test_sales_lock_engineering_cut_request_stays_on_trial(self):
        import ae_fixings
        import sales_door_lock

        self.lock_catalog()
        qid = self.sales_plate("cold_rolled", cabinet=True, doorLock="MS813-pair")
        path = "/model-projects/" + self.task_id
        project = self.api(path)
        draft = wb.engineering_projects.initial_draft(project["source"])
        fixing = sales_door_lock.panel_settings(ae_fixings.trial_settings(), sales_door_lock.setting("MS821"))
        fixing["structure"]["panels"]["lock"]["cut"] = True
        prior = project["task"]["materialBom"]["assemblyChanges"]
        draft.update(fixingSettings=fixing, assemblyOptions={"restore": [entry["slot"] for entry in prior]})
        sheet = self.api(path + "/assembly", draft)
        self.assert_lock_assembly(sheet, "MS821", "right")
        cuts = sheet["lockPlan"][0]["holes"]
        self.assertEqual([h["type"] for h in cuts], ["profile", "profile", "circle"])
        self.assertTrue(all(h["face"] == "door_right" for h in cuts))
        saved = self.api(path + "/draft", dict(project["workingDraft"], value=draft))
        self.assertEqual(saved["value"]["doorLock"], "MS821")
        result = self.api(path + "/generate", {"version": saved["version"]})
        self.assertEqual(result["workingPreview"]["doorLock"], "MS821")
        key = self.db.execute("SELECT id FROM engineering_model_projects WHERE sales_task=?", (self.task_id,)).fetchone()[0]
        job = json.loads(wb.engineering_cabinet.previews(self.db, key, workspace=True)[0]["payload"])
        self.assertEqual(job["parameters"]["lockHoleIds"], [h["id"] for h in cuts])
        self.assertEqual(job["parameters"]["holes"], cuts)
        self.assert_lock_assembly(job["materialBom"], "MS821", "right")
        self.assertEqual(wb.documents(self.db, qid)["lines"][0]["fields"]["doorLock"], "MS813-pair")

    def test_sales_cabinet_handoff_and_model_materials(self):
        from test_sales_assembly import seed_assembly

        with self.db:
            seed_assembly(self.db, wb.COMPANY, stainless=True)
        for category, family in (("cold_rolled", "steel"), ("galvanized", "steel"), ("stainless", "stainless")):
            with self.subTest(category=category):
                self.sales_plate(category, cabinet=True)
                path = "/model-projects/" + self.task_id
                project = self.api(path)
                source = project["source"]
                self.assertEqual((source["cabinetMaterial"], source["mountMaterial"]), (category, "galvanized"))
                self.assertEqual(source["material"], wb.engineering_stock.CATEGORIES[category])
                self.assertNotIn("door", source["sheetStock"])
                draft = wb.engineering_projects.initial_draft(source)
                draft.update(cabinetMaterial="stainless", mountMaterial="cold_rolled")
                saved = self.api(path + "/draft", dict(project["workingDraft"], value=draft))["value"]
                self.assertEqual((saved["cabinetMaterial"], saved["mountMaterial"]), (category, "galvanized"))
                self.assertEqual(self.api(path + "/assembly", saved)["spec"]["material"], family)
                preview = self.cabinet(data={"action": "initialize"})["previews"][0]
                job = wb.engineering_cabinet.previews(self.db, self.task_id)[0]
                request = json.loads(job["payload"])
                params = request["parameters"]
                self.assertEqual(params["materials"], dict(body=dict(category=category), door=dict(category=category),
                                                          mount=dict(category="galvanized")))
                self.assertEqual(params["thickness"], {"body": 1.5, "mount": 2.5, "door": 2})
                self.assertEqual(request["materialBom"]["spec"]["material"], family)
                self.finish_sales_model(preview)
                ready = self.cabinet(data={"action": "initialize"})
                self.assertEqual((ready["activeRevision"], len(ready["previews"])), (1, 1))
                archived = ready["previews"][0]
                self.assertEqual((archived["cabinetMaterial"], archived["mountMaterial"]), (category, "galvanized"))
                boards = {b["key"]: (b["category"], b["thickness"]) for b in archived["boards"]}
                self.assertEqual(boards, dict(wrap=(category, 1.5), top=(category, 1.5), bottom=(category, 1.5),
                                              door=(category, 2), brace=(category, 1.5), mount=("galvanized", 2.5)))
                self.assertEqual({b["materialSource"] for b in archived["boards"] if b["key"] != "mount"}, {"跟随柜体"})
                mesh = self.api(archived["meshUrl"].removeprefix("/api/engineering"))
                self.assertEqual(mesh["parameters"]["materials"], params["materials"])

    def test_catalog_material_keeps_independent_engineering_gauges(self):
        stock = wb.engineering_stock
        rate = wb.price_library.create_price(self.db, wb.COMPANY, dict(
            kind="sheet", price="32.4", basis="参考价", note="工程选材",
            details=dict(category="不锈钢板", code="SUS316", density=7.98)))
        ref = dict(id=rate["id"], revision=rate["revision"])
        raw = dict(body=dict(ref, thickness=1.5), door=dict(ref, thickness=2, grade="SUS304"))
        chosen = stock.requested(self.db, wb.COMPANY, raw)
        materials, gauges = stock.cad_parameters(chosen)
        self.assertEqual(gauges, {"body": 1.5, "door": 2})
        self.assertEqual([materials[key]["grade"] for key in ("body", "door")], ["SUS316", "SUS316"])
        for invalid in (ref, dict(ref, thickness=3.1), dict(ref, thickness=None),
                        dict(ref, id="sheet-local-wrong", thickness=2)):
            self.assert_geometry_error(422, lambda: stock.requested(self.db, wb.COMPANY, {"door": invalid}))
        wb.price_library.update_price(self.db, wb.COMPANY, rate["id"], dict(
            revision=rate["revision"], basis="参考价", note="新参考价", price="33"))
        self.assert_geometry_error(409, lambda: stock.requested(self.db, wb.COMPANY, raw))
        self.assertEqual(stock.requested(self.db, wb.COMPANY, chosen, chosen), chosen)

    def test_legacy_sheet_reference_only_supplies_gauge_when_omitted(self):
        snapshot = self.exchange.parent / "sheets.json"
        self.write_json(snapshot, {"company": wb.COMPANY, "items": [
            dict(id="sheet-1", kind="sheet", name="SPCC", code="SPCC", category="冷轧板",
                 specification="退火 · 1.25 mm", unit="kg", price="5", basis="业务价"),
        ]})
        wb.price_library.import_snapshot(self.db, wb.COMPANY, snapshot)
        legacy = dict(id="sheet-1", revision=1)
        sheets = wb.engineering_stock.requested(self.db, wb.COMPANY, {
            "top": legacy, "door": dict(legacy, thickness=2)})
        self.assertEqual((sheets["top"]["thickness"], sheets["door"]["thickness"]), (1.25, 2))
        self.assertEqual(sheets["door"]["condition"], "退火")

    def test_cabinet_independent_stock_and_overrides(self):
        for grade, category in (("SPCC", "cold_rolled"), ("SGCC", "galvanized"), ("SUS304", "stainless")):
            with self.subTest(grade=grade):
                new = dict(id=str(uuid.uuid4()), name="柜体材质联动", model="AE-202", doorHinge="",
                           dimensions=dict(width="1000", height="800", depth="300"), material=grade, thickness="1.8")
                project = self.api("/model-projects", new)
                source = project["source"]
                self.assertEqual((source["cabinetMaterial"], source["mountMaterial"]), (category, "galvanized"))
                self.assertEqual(project["workingDraft"]["value"]["cabinetMaterial"], category)
                self.assertEqual({b["key"]: b["category"] for b in source["boards"]}, dict(
                    wrap=category, top=category, bottom=category, door=category, brace=category, mount="galvanized"))
                materials, gauges = wb.engineering_stock.model_parameters(source)
                self.assertEqual(materials["door"], {"category": category, "grade": grade})
                self.assertEqual(gauges, {"body": 1.8})
                fields = wb.quote_bom.engineering_fields(source)
                self.assertEqual(wb.quote_bom.dimensions(fields)[0]["material"],
                                 "stainless" if category == "stainless" else "steel")
                # Only the chosen parts change. A manual plate never switches the accessories.
                override = dict(source["sheetStock"], door=dict(category="cold_rolled", thickness=1.6, grade="SPCC"),
                                mount=dict(category="stainless", thickness=3), top=dict(category="galvanized", thickness=1))
                changed = wb.engineering_stock.proposal(override, source)
                self.assertEqual((changed["cabinetMaterial"], changed["mountMaterial"]), (category, "stainless"))
                chosen, thickness = wb.engineering_stock.model_parameters(changed)
                self.assertEqual(chosen["door"], dict(category="cold_rolled", grade="SPCC"))
                self.assertEqual(chosen["parts"]["top"], dict(category="galvanized"))
                self.assertEqual(thickness, dict(body=1.8, door=1.6, mount=3, parts=dict(top=1)))
                partial = {"body": override["body"]}
                self.assertEqual(wb.engineering_stock.proposal(partial, changed)["sheetStock"]["mount"],
                                 override["mount"])
                restored = wb.engineering_stock.proposal(partial, changed, independent=True)
                self.assertEqual(restored["mountMaterial"], "galvanized")
                self.assertNotIn("mount", restored["sheetStock"])

    def test_sales_cabinet_approval_rechecks_body_and_keeps_plate(self):
        from test_sales_assembly import seed_assembly

        with self.db:
            seed_assembly(self.db, wb.COMPANY, stainless=True)
        qid = self.sales_plate("cold_rolled", cabinet=True)
        start = self.cabinet(data={"action": "initialize"})
        self.finish_sales_model(start["previews"][0])
        sheets = dict(start["source"]["sheetStock"], body=dict(category="stainless", thickness=1.5, grade="SUS316"))
        change = self.propose_change(sheetStock=sheets)["task"]["change"]
        self.server.role = "sales"
        pending = self.api(f"/{self.task_id}/changes/{change['id']}", {"action": "approve"})["lines"][0]
        self.assertEqual(pending["fields"]["cabinetMaterial"], "cold_rolled")
        self.server.role = "engineering"
        approved = self.finish_sales_model({"revision": pending["engineering"]["change"]["revision"]})
        self.assertEqual([p["cabinetMaterial"] for p in approved["previews"]], ["stainless", "cold_rolled"])
        fields = wb.documents(self.db, qid)["lines"][0]["fields"]
        self.assertEqual((fields["cabinetMaterial"], fields["material"], fields["mountMaterial"]),
                         ("stainless", "SUS316", "galvanized"))
        self.assertIn("不锈钢配置", [p["specification"] for p in fields["salesAssembly"]["standard"]])

    def test_sales_plate_stock_in_model_requests_and_archived_previews(self):
        from test_sales_assembly import seed_assembly

        with self.db:
            seed_assembly(self.db, wb.COMPANY, stainless=True)
        for category, family in (("cold_rolled", "steel"), ("galvanized", "steel"), ("stainless", "stainless")):
            with self.subTest(category=category):
                self.sales_plate(category)
                path = "/model-projects/" + self.task_id
                project = self.api(path)
                source = project["source"]
                self.assertEqual((source["model"], source["material"], source["mountMaterial"]), ("AE-202", "", category))
                draft = wb.engineering_projects.initial_draft(source)
                saved = self.api(path + "/draft", dict(project["workingDraft"], value=draft))
                self.assertEqual(saved["value"]["mountMaterial"], category)
                self.assertEqual(self.api(path + "/assembly", draft)["spec"]["material"], family)
                started = self.cabinet(data={"action": "initialize"})
                preview = started["previews"][0]
                self.assertTrue(preview["standardParts"])
                boards = {b["key"]: b["category"] for b in preview["boards"]}
                self.assertEqual(boards["mount"], category)
                self.assertEqual({v for k, v in boards.items() if k != "mount"}, {"cold_rolled"})
                job = wb.engineering_cabinet.previews(self.db, self.task_id)[0]
                request = json.loads(job["payload"])
                params = request["parameters"]
                self.assertEqual(params["materials"], {"mount": {"category": category}})
                self.assertEqual(params["thickness"], {"body": 1.5, "mount": 2.5, "door": 2})
                ready = self.finish_sales_model(preview)
                self.assertEqual(ready["activeRevision"], 1)
                self.assertEqual(len(self.cabinet(data={"action": "initialize"})["previews"]), 1)
                archived = ready["previews"][0]
                self.assertEqual(archived["mountMaterial"], category)
                self.assertEqual(next(b for b in archived["boards"] if b["key"] == "wrap")["materialSource"], "原图模板")
                mesh = self.api(archived["meshUrl"].removeprefix("/api/engineering"))
                self.assertEqual(mesh["parameters"]["materials"], params["materials"])

    def test_sales_plate_preserves_explicit_enclosure_and_door(self):
        body = {"category": "stainless", "grade": "SUS316", "thickness": 1.8}
        door = {"category": "cold_rolled", "grade": "SPCC", "thickness": 2, "finish": "平光"}
        mount = {"category": "stainless", "grade": "SUS304", "thickness": 3}
        fields = dict(kind="cabinet", series="AE", model="AE_SINGLE", frontDoor="LEFT_SINGLE",
                      width="650", height="720", depth="250", thickness="1.8", material="SUS316",
                      mountMaterial="galvanized", sheetStock=dict(body=body, door=door, mount=mount))
        source = wb.engineering_cabinet.cabinet_specs(None, wb.engineering.specs(fields))
        self.assertEqual((source["material"], source["doorHinge"]), ("SUS316", "left"))
        self.assertEqual(fields["sheetStock"]["mount"], mount)
        materials, gauges = wb.engineering_stock.model_parameters(source)
        self.assertEqual(materials, {"mount": {"category": "galvanized"},
                                    "body": {"category": "stainless", "grade": "SUS316"},
                                    "door": {"category": "cold_rolled", "grade": "SPCC", "finish": "平光"}})
        self.assertEqual(gauges, {"body": 1.8, "door": 2, "mount": 3})
        proposal = wb.engineering_stock.proposal(source["sheetStock"], source)
        self.assertEqual((proposal["material"], proposal["sheetStock"]["door"]), ("SUS316", door))

    def test_sales_plate_approval_keeps_pending_body_and_translates_door(self):
        from test_sales_assembly import seed_assembly

        with self.db:
            seed_assembly(self.db, wb.COMPANY, stainless=True)
        qid = self.sales_plate("galvanized")
        start = self.cabinet(data={"action": "initialize"})
        self.finish_sales_model(start["previews"][0])
        sheets = dict(start["source"]["sheetStock"], mount={"category": "stainless", "thickness": 2.5})
        change = self.propose_change(sheetStock=sheets)["task"]["change"]
        self.server.role = "sales"
        pending = self.api(f"/{self.task_id}/changes/{change['id']}", {"action": "approve"})["lines"][0]
        self.assertEqual(pending["fields"]["mountMaterial"], "galvanized")
        self.server.role = "engineering"
        approved = self.finish_sales_model({"revision": pending["engineering"]["change"]["revision"]})
        self.assertEqual([p["mountMaterial"] for p in approved["previews"]], ["stainless", "galvanized"])
        fields = wb.documents(self.db, qid)["lines"][0]["fields"]
        self.assertEqual((fields["model"], fields["material"], fields["mountMaterial"]), ("AE_DOUBLE", "", "stainless"))
        self.assertNotIn("body", fields["sheetStock"])
        self.assertIn("不锈钢配置", [p["specification"] for p in fields["salesAssembly"]["standard"]])
        self.propose_change(model="AE-101", doorHinge="right")
        proposal = json.loads(wb.engineering.latest_change(self.db, self.task_id)["proposal"])
        sales = proposal["fields"]
        self.assertEqual((sales["model"], sales["frontDoor"], sales["doorHinge"]), ("AE_SINGLE", "RIGHT_SINGLE", ""))
        technical = wb.engineering.specs(sales)
        self.assertEqual((technical["model"], technical["doorHinge"]), ("AE-101", "right"))

    def test_imported_hole_source_follows_the_original_sales_change(self):
        self.claim()
        started = self.cabinet(data={"action": "initialize"})
        self.finish_worker(started["previews"][0], boards=True)
        path = "/model-projects/" + self.task_id
        view = self.api(path)
        draft = view["workingDraft"]
        draft["value"] = wb.engineering_projects.initial_draft(view["source"])
        saved = self.api(path + "/draft", draft)
        source = self.api(path + "/hole-imports", {
            "name": "安装板.dxf", "content": "c291cmNl", "face": "mount",
            "draftVersion": saved["version"], "geometryRevision": 1, "draftGeometry": False,
        })["id"]
        run = "run-" + "3" * 32
        folder = self.exchange / source
        (folder / run).mkdir()
        self.write_json(folder / run / "hole-dxf.json", {"unit": "mm", "layers": ["CUT"], "holes": [
            {"id": 0, "type": "circle", "layer": "CUT", "x": 80, "y": 90, "diameter": 10},
        ]})
        self.write_json(folder / "status.json", {"state": "done", "run": run, "files": {"hole_dxf": "hole-dxf.json"}})
        self.assertEqual(self.api(path + "/hole-imports/" + source)["state"], "ready")
        saved["value"]["holes"] = [{**MOUNT_HOLE, "sourceId": source}]
        saved["value"]["reason"] = "按安装图导入开孔"
        saved = self.api(path + "/draft", saved)
        submitted = self.api(f"/{self.task_id}/changes", {"draftVersion": saved["version"]})
        change = submitted["task"]["change"]
        self.assertEqual((change["state"], submitted["activeRevision"]), ("pending", 1))
        self.assertEqual([entry["label"] for entry in change["differences"]], ["孔位 H1"])
        self.server.role = "sales"
        approved = self.api(f"/{self.task_id}/changes/{change['id']}", {"action": "approve"})
        revision = approved["lines"][0]["engineering"]["change"]["revision"]
        self.server.role = "engineering"
        candidate = next(item for item in wb.engineering_cabinet.previews(self.db, self.task_id)
                         if item["revision"] == revision)
        parameters = json.loads(candidate["payload"])["parameters"]
        cut = {**parameters["holes"][0], "worldCenter": [107.5, 272.5, 107.5], "removedVolume": 150}
        self.finish_worker({"revision": revision}, boards=True, cuts=[cut])
        published = self.api(path)
        self.assertEqual(published["activeRevision"], revision)
        self.assertEqual(published["previews"][0]["holes"][0]["sourceId"], source)
        self.assertEqual(published["previews"][1]["holes"], [])

    def pending_revision(self):
        self.claim()
        initial = self.cabinet(data={"action": "initialize"})
        self.finish_worker(initial["previews"][0])
        sent = self.propose_change(dimensions={"width": 1000, "height": 700, "depth": 300})
        self.server.role = "sales"
        return f"/{self.task_id}/changes/{sent['task']['change']['id']}"

    def assert_applied_once(self, before, revision):
        task = wb.engineering.find(self.db, wb.COMPANY, self.task_id)
        line = wb.engineering_changes.line_record(self.db, task)
        self.assertEqual(wb.engineering.latest_change(self.db, self.task_id)["state"], "applied")
        self.assertEqual(task["version"], before["version"] + 1)
        self.assertEqual(task["input_revision"], before["input_revision"] + 1)
        self.assertEqual(line["revision"], task["input_revision"])
        self.assertEqual(json.loads(line["fields"])["height"], "700")
        self.assertEqual(json.loads(task["effective_packet"])["cabinetRevision"], revision)
        self.assertEqual(len(wb.engineering_cabinet.previews(self.db, self.task_id)), 2)
        events = self.db.execute("""SELECT actor FROM engineering_events
                                    WHERE task_id=? AND action='销售批准工程变更'""", (self.task_id,)).fetchall()
        self.assertEqual([row["actor"] for row in events], [wb.OWNER])

    def test_approval_runs_without_a_page_and_repeated_approval_is_harmless(self):
        tail = self.pending_revision()
        before = wb.engineering.find(self.db, wb.COMPANY, self.task_id)
        wb.start_quote_changes(self.server)
        self.assertFalse(wb.engineering_changes.dispatch(self.db, wb.COMPANY, self.exchange, wb.standard_parts))
        self.assertEqual(wb.engineering.latest_change(self.db, self.task_id)["state"], "pending")
        approved = self.api(tail, {"action": "approve"})["lines"][0]
        revision = approved["engineering"]["change"]["revision"]
        self.api(tail, {"action": "approve"})
        self.finish_worker({"revision": revision}, height=700)
        # No cabinet/quotation read or additional wake between approval and activation.
        deadline = time.monotonic() + 6
        while (wb.engineering.latest_change(self.db, self.task_id)["state"] == "applying"
               and time.monotonic() < deadline):
            time.sleep(.05)
        self.assert_applied_once(before, revision)
        self.api(tail, {"action": "approve"})
        self.server.quote_changes().join(3)
        self.assert_applied_once(before, revision)

    def test_startup_and_page_race_over_one_archived_revision(self):
        tail = self.pending_revision()
        before = wb.engineering.find(self.db, wb.COMPANY, self.task_id)
        approved = self.api(tail, {"action": "approve"})["lines"][0]
        revision = approved["engineering"]["change"]["revision"]
        self.finish_worker({"revision": revision}, height=700)
        preview = wb.engineering_cabinet.previews(self.db, self.task_id)[0]
        wb.engineering_cabinet.synchronize(self.db, preview, self.exchange, "offline")
        self.assertEqual(wb.engineering.latest_change(self.db, self.task_id)["state"], "applying")
        self.assertEqual(wb.engineering_cabinet.previews(self.db, self.task_id)[0]["state"], "ready")
        barrier = threading.Barrier(3, timeout=5)

        def resume(page):
            with closing(wb.connect(self.server.db_path)) as db:
                barrier.wait()
                if page:
                    wb.engineering_changes.refresh(db, before, self.exchange, wb.standard_parts)
                else:
                    wb.engineering_changes.dispatch(db, wb.COMPANY, self.exchange, wb.standard_parts)

        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(resume, [True, False, False]))
        self.assert_applied_once(before, revision)
        self.assertFalse(wb.engineering_changes.dispatch(self.db, wb.COMPANY, self.exchange, wb.standard_parts))
        self.assert_applied_once(before, revision)

    def test_background_never_overwrites_a_newer_quotation_line(self):
        tail = self.pending_revision()
        self.api(tail, {"action": "approve"})
        task = wb.engineering.find(self.db, wb.COMPANY, self.task_id)
        with self.db:
            self.db.execute("UPDATE lines SET revision=revision+1 WHERE quote_id=? AND id=?",
                            (task["quote_id"], task["line_id"]))
        before = wb.engineering_changes.line_record(self.db, task)
        self.assertFalse(wb.engineering_changes.dispatch(self.db, wb.COMPANY, self.exchange, wb.standard_parts))
        self.assertEqual(wb.engineering.latest_change(self.db, self.task_id)["state"], "superseded")
        self.assertEqual(wb.engineering_changes.line_record(self.db, task), before)
        self.assertEqual(wb.engineering.find(self.db, wb.COMPANY, self.task_id)["version"], task["version"])

    def test_sales_approval_activates_only_a_verified_revision(self):
        with self.db:
            doc = wb.documents(self.db, QUOTE)
            line = doc["lines"][0]
            scope = (wb.COMPANY, wb.OWNER)
            wb.quote_flow.import_approved_versions(self.db, *scope, {"schemaVersion": 1, "versions": [{
                "quoteId": QUOTE, "number": 1, "customer": doc["customer"], "subject": doc["subject"],
                "approval": {"reference": "SP-0048", "by": "许棠", "at": "2000-01-01T12:00:00Z"},
                "lines": [{"lineId": line["key"], "name": line["name"], "quantity": 2, "unit": "台",
                           "unitPriceCents": 700000, "fileId": line["files"][-1]["id"],
                           "specification": "1000 × 801 × 300 mm", "revision": "B1"}],
            }]})
            version = wb.quote_flow.versions(self.db, *scope)[0]
            sent = wb.quote_flow.register_dispatch(self.db, *scope, version["id"], {
                "occurredAt": "2000-01-01T14:00:00Z", "channel": "email", "recipient": "客户项目联系人",
            })
        self.claim()
        start = self.cabinet(data={"action": "initialize"})
        baseline = start["previews"][0]
        self.finish_worker(baseline)
        submitted = self.propose_change(dimensions={"width": 1000, "height": 700, "depth": 300},
                                        sheetStock={"top": {"category": "galvanized", "grade": "SECC", "thickness": 1.8}})
        change = submitted["task"]["change"]
        self.assertEqual((change["state"], submitted["activeRevision"]), ("pending", 1))
        self.assertEqual({delta["label"] for delta in change["differences"]}, {"柜高", "顶板"})
        tail = f"/{self.task_id}/changes/{change['id']}"
        self.assert_http_error(403, lambda: self.api(tail, {"action": "approve"}))
        self.assert_http_error(409, lambda: self.api(f"/{self.task_id}/complete", {
            "version": submitted["task"]["version"], "note": "核对完成",
        }))
        self.server.role = "sales"
        approved = self.api(tail, {"action": "approve"})["lines"][0]
        self.assertEqual(approved["fields"]["height"], "801")
        self.assertEqual(approved["engineering"]["change"]["state"], "applying")
        candidate = approved["engineering"]["change"]["revision"]
        self.api(tail, {"action": "approve"})
        self.server.role = "engineering"
        self.assert_http_error(404, lambda: self.api(f"/{self.task_id}/cabinet/{candidate}/mesh"))
        self.finish_worker({"revision": candidate}, height=700)
        published = self.cabinet()
        self.assertEqual(published["activeRevision"], candidate)
        self.assertEqual(published["task"]["change"]["state"], "applied")
        self.assertEqual([row["revision"] for row in published["previews"]], [2, 1])
        self.assertEqual(next(b for b in published["previews"][0]["boards"] if b["key"] == "top")["thickness"], 1.8)
        self.assertEqual(next(b for b in published["previews"][1]["boards"] if b["key"] == "top")["thickness"], 1.5)
        order = wb.documents(self.db, QUOTE)["lines"][0]
        self.assertEqual(order["fields"]["height"], "700")
        self.assertEqual(order["revision"], order["engineering"]["inputRevision"])
        self.assertEqual(wb.quote_flow.get_version(self.db, *scope, version["id"]), sent)

    def test_rejection_keeps_a_revisable_proposal_and_a_failed_mesh_keeps_baseline(self):
        self.claim()
        initial = self.cabinet(data={"action": "initialize"})
        self.finish_worker(initial["previews"][0])
        dims = {"width": 1000, "height": 700, "depth": 300}
        sent = self.propose_change(dimensions=dims)
        change = sent["task"]["change"]
        self.server.role = "sales"
        self.assert_http_error(422, lambda: self.api(f"/{self.task_id}/changes/{change['id']}", {"action": "return"}))
        self.api(f"/{self.task_id}/changes/{change['id']}", {"action": "return", "note": "请复核交期"})
        self.server.role = "engineering"
        self.assertEqual(self.cabinet()["returnedDraft"]["dimensions"], dims)
        sent = self.propose_change(dimensions=dims)
        self.server.role = "sales"
        approved = self.api(f"/{self.task_id}/changes/{sent['task']['change']['id']}", {"action": "approve"})
        candidate = approved["lines"][0]["engineering"]["change"]["revision"]
        self.server.role = "engineering"
        self.finish_worker({"revision": candidate}, height=700, incorrect_stock=True)
        restored = self.cabinet()
        self.assertEqual((restored["activeRevision"], restored["task"]["change"]["state"]), (1, "failed"))
        self.assertEqual(restored["returnedDraft"]["dimensions"], dims)
        self.assertTrue(restored["changeError"])
        self.assert_http_error(409, lambda: self.api(f"/{self.task_id}/complete", {
            "version": restored["task"]["version"], "note": "核对完成",
        }))


if __name__ == "__main__":
    unittest.main()
