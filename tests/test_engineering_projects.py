import base64
import gzip
import hashlib
import json
import os
import tempfile
import threading
import time
import unittest
import uuid
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import unquote
from urllib.request import Request, urlopen
from xml.etree import ElementTree

from engineering_handoff_fixture import QUOTE, quotation, wb
import engineering_draw_cad


class ModelProjectTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        root = Path(scratch.name)
        self.exchange = root / "cad"
        self.exchange.mkdir()
        (self.exchange / "worker.json").write_text(json.dumps({"time": time.time()}), encoding="utf-8")
        self.server = wb.ThreadingHTTPServer(("127.0.0.1", 0), wb.Handler)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.addCleanup(self.server.server_close)
        self.server.origins = {self.origin}
        self.server.db_path = root / "workspace.sqlite3"
        self.server.role = "engineering"
        self.server.engineering_user = "zhou"
        self.server.cad_exchange = self.exchange
        wb.init(self.server.db_path)
        self.db = wb.connect(self.server.db_path)
        self.addCleanup(self.db.close)
        with self.db:
            doc = quotation(self.db)
            line = doc["lines"][0]
            wb.engineering.send(self.db, wb.COMPANY, doc, line, {
                "revision": line["revision"], "fileId": line["files"][-1]["id"], "note": "核对当前柜体。",
            }, wb.standard_parts(line["fields"]))
            task = wb.engineering.latest(self.db, QUOTE, line["key"])
            wb.engineering.act(self.db, task, "claim", "zhou", {"version": task["version"]})
            self.task = task["id"]
        worker = threading.Thread(target=self.server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(self.server.shutdown)

    def request(self, path, body=None):
        request = Request(self.origin + "/api/engineering" + path, headers={
            "Origin": self.origin, "X-NODO-Request": "engineering", "Content-Type": "application/json",
        }, data=json.dumps(body).encode() if body is not None else None)
        with urlopen(request, timeout=3) as response:
            return json.load(response)

    def project(self, key, tail="", body=None):
        return self.request("/model-projects/" + key + tail, body)

    def denied(self, status, action):
        with self.assertRaises(HTTPError) as caught:
            action()
        self.assertEqual(caught.exception.code, status)
        caught.exception.close()

    def draft(self, height="720"):
        initial = self.project(self.task)
        value = wb.engineering_projects.initial_draft(initial["source"])
        value["dimensions"]["height"] = height
        value["reason"] = "按客户资料核对柜高"
        return {"base": initial["workingDraft"]["base"], "value": value, "version": initial["workingDraft"]["version"]}

    def local_project(self, **changes):
        data = {"id": str(uuid.uuid4()), "name": "配电柜结构核对", "model": "AE-202", "doorHinge": "",
                "dimensions": {"width": "1000", "height": "700", "depth": "300"}, "material": "SECC", "thickness": "1.5"}
        return {**data, **changes}

    def finish_cad(self, reference, revision, wrong=False, faces=(), *, plate_review=False, workspace=True):
        parent = reference
        if workspace:
            parent = self.db.execute(
                "SELECT id FROM engineering_model_projects WHERE id=? OR sales_task=?", (reference, reference),
            ).fetchone()[0]
        row = next(item for item in wb.engineering_cabinet.previews(self.db, parent, workspace=workspace, plate_review=plate_review)
                   if item["revision"] == revision)
        payload = json.loads(row["payload"])
        configuration = payload["parameters"]
        request_dir = self.exchange / row["token"]
        self.assertEqual(json.loads((request_dir / "request.json").read_text(encoding="utf-8")), payload)
        run = "run-" + "4" * 32
        (request_dir / run).mkdir()
        double = configuration["configuration"]["kind"] == "double"
        boards = wb.engineering_stock.rows(configuration["materials"], configuration["thickness"], {}, double=double)
        braces = ("brace_left", "brace_right")
        mapping = {"door": ("door", "door_right"), "brace": (*braces, "brace_left_right", "brace_right_right")} if double else {"brace": braces}
        parts = [{"id": key, "thickness": stock["thickness"], "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
                  "triangles": [[0, 1, 2]]} for stock in boards for key in mapping.get(stock["key"], (stock["key"],))]
        if wrong:
            parts[0]["thickness"] = 99
        output = {"parameters": configuration, "parts": parts, "faces": faces,
                  "dimensions": {axis: configuration[axis] for axis in ("width", "height", "depth")}}
        if not double:
            door = next(part for part in parts if part["id"] == "door")
            door.update(group="door", bounds=[[0, 0, 0], [1, 1, 0]])
            output["hinge"] = [9.1, 8.5, 0]
        (request_dir / run / "mesh.json").write_text(json.dumps(output), encoding="utf-8")
        (request_dir / "status.json").write_text(json.dumps({
            "state": "done", "run": run, "files": {"mesh": "mesh.json"},
        }), encoding="utf-8")

    def test_partial_draft_is_persisted_and_concurrent_edits_are_guarded(self):
        writing = self.draft("")
        saved = self.project(self.task, "/draft", writing)
        self.assertEqual(self.project(self.task)["workingDraft"], saved)
        self.assertEqual(saved["value"]["dimensions"]["height"], "")
        self.assertEqual(self.project(self.task, "/draft", writing)["version"], saved["version"])
        writing["value"]["dimensions"]["height"] = "730"
        self.denied(409, lambda: self.project(self.task, "/draft", writing))
        self.assertEqual(self.project(self.task)["workingDraft"]["value"]["dimensions"]["height"], "")
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(self.task))

    def test_hole_import_is_scoped_to_a_saved_draft_and_preserves_its_original(self):
        data = self.local_project()
        key = data["id"]
        created = self.request("/model-projects", data)
        self.project(key, "/generate", {"version": created["workingDraft"]["version"]})
        self.finish_cad(key, 1, faces=[
            {"id": "door", "width": 488, "height": 690, "margin": 2},
            {"id": "mount", "width": 450, "height": 650, "margin": 2},
        ])
        baseline = self.project(key)
        draft = baseline["workingDraft"]
        body = {"name": "门板.dxf", "content": base64.b64encode(b"original drawing").decode(),
                "face": "door", "draftVersion": draft["version"], "geometryRevision": 1, "draftGeometry": False}
        self.denied(409, lambda: self.project(key, "/hole-imports", body))
        draft["value"] = wb.engineering_projects.initial_draft(baseline["source"])
        saved = self.project(key, "/draft", draft)
        self.denied(409, lambda: self.project(key, "/hole-imports", {**body, "draftVersion": saved["version"], "face": "top"}))
        body["draftVersion"] = saved["version"]
        source_id = self.project(key, "/hole-imports", body)["id"]
        bind = {"sourceId": source_id, "face": "mount", "draftVersion": saved["version"],
                "geometryRevision": 1, "draftGeometry": False}
        self.assertEqual(self.project(key, "/hole-imports", body)["id"], source_id)
        self.assertEqual(self.project(key, "/hole-imports/" + source_id)["state"], "pending")
        self.denied(409, lambda: self.project(key, "/hole-imports", bind))
        request_dir = self.exchange / source_id
        request = json.loads((request_dir / "request.json").read_text(encoding="utf-8"))
        self.assertEqual((request["operation"], request["source_format"], request["content"]),
                         ("hole_dxf", "dxf", body["content"]))
        run = "run-" + "1" * 32
        (request_dir / run).mkdir()
        hole = {"id": 0, "type": "circle", "layer": "CUT", "x": 80, "y": 90, "diameter": 10}
        (request_dir / run / "hole-dxf.json").write_text(json.dumps(
            {"unit": "mm", "layers": ["CUT"], "holes": [hole]},
        ), encoding="utf-8")
        (request_dir / "status.json").write_text(json.dumps(
            {"state": "done", "run": run, "files": {"hole_dxf": "hole-dxf.json"}},
        ), encoding="utf-8")
        status = self.project(key, "/hole-imports/" + source_id)
        self.assertEqual((status["state"], status["geometry"]["holes"], status["preview"]), ("ready", [hole], False))
        original = self.origin + "/api/engineering/model-projects/" + key + "/hole-imports/" + source_id + "/original"
        with urlopen(original) as response:
            self.assertEqual(response.read(), b"original drawing")
            self.assertIn("attachment;", response.headers["Content-Disposition"])
        imported = {"id": "H1", "face": "door", "u": 80, "v": 90, "type": "circle", "diameter": 10, "sourceId": source_id}
        second = {**imported, "id": "H2", "face": "mount"}
        saved["value"]["holes"] = [second]
        self.denied(409, lambda: self.project(key, "/draft", saved))
        self.denied(409, lambda: self.project(key, "/hole-imports", {**bind, "face": "top"}))
        self.denied(409, lambda: self.project(key, "/hole-imports", {**bind, "draftVersion": 0}))
        self.denied(404, lambda: self.project(key, "/hole-imports", {**bind, "sourceId": "0" * 32}))
        self.assertEqual(self.project(key, "/hole-imports", bind)["id"], source_id)
        self.assertEqual(self.project(key, "/hole-imports", bind)["id"], source_id)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM engineering_hole_sources").fetchone()[0], 1)
        saved["value"]["holes"] = [imported]
        saved["value"]["lastHoleGroup"] = ["H1"]
        saved = self.project(key, "/draft", saved)
        self.assertEqual(saved["value"]["holes"][0]["sourceId"], source_id)
        undo = {"holes": saved["value"]["holes"], "lastHoleGroup": ["H1"]}
        saved["value"].update(holes=[], lastHoleGroup=[], lastHoleRemoval=undo)
        removed = self.project(key, "/draft", saved)
        self.assertEqual(self.project(key)["workingDraft"]["value"]["lastHoleRemoval"], undo)
        self.assertEqual(removed["value"]["holes"], [])
        removed["value"].update(holes=undo["holes"], lastHoleGroup=["H1"])
        self.denied(422, lambda: self.project(key, "/draft", removed))
        del removed["value"]["lastHoleRemoval"]
        removed["value"]["holes"].append(second)
        saved = self.project(key, "/draft", removed)
        review = self.project(key, "/generate", {"version": saved["version"]})["saveDecision"]
        self.assertEqual([entry["label"] for entry in review["differences"]], ["孔位 H1", "孔位 H2"])
        self.project(key, "/generate", {"version": saved["version"], "confirmation": review["confirmation"]})
        pending = wb.engineering_cabinet.previews(self.db, key, workspace=True)[0]
        payload = json.loads(pending["payload"])
        self.assertEqual(payload["holeSources"], {"H1": source_id, "H2": source_id})
        self.assertNotIn("sourceId", payload["parameters"]["holes"][0])
        another = self.local_project(name="另一个工程")
        self.request("/model-projects", another)
        self.denied(404, lambda: self.project(another["id"], "/hole-imports/" + source_id))
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, "/hole-imports/" + source_id))

    def test_batch_hole_import_preserves_prior_holes_and_is_atomic(self):
        data = self.local_project()
        key = data["id"]
        created = self.request("/model-projects", data)
        self.project(key, "/generate", {"version": created["workingDraft"]["version"]})
        self.finish_cad(key, 1, faces=[
            {"id": "door", "width": 488, "height": 690, "margin": 2},
            {"id": "mount", "width": 450, "height": 650, "margin": 2},
        ])
        baseline = self.project(key)
        draft = baseline["workingDraft"]
        draft["value"] = wb.engineering_projects.initial_draft(baseline["source"])
        existing = {"id": "H1", "face": "door", "u": 85, "v": 185, "type": "circle", "diameter": 12}
        draft["value"]["holes"] = [existing]
        saved = self.project(key, "/draft", draft)
        source_id = "e" * 32
        contour = {"type": "rectangle", "layer": "AM_0", "x": 0, "y": 0, "width": 488, "height": 690}
        slot = {**contour, "type": "slot", "width": 20, "height": 10, "crossLayerEdges": 4}
        drawing = {"unit": "mm", "holes": [
            {"id": 1, "type": "circle", "layer": "CUT", "x": 0, "y": 0, "diameter": 1.5},
            {**contour, "id": 2, "width": 300, "height": 40},
            {**contour, "id": 3},
            {**contour, "id": 4, "width": 493, "height": 696},
            {**contour, "id": 5, "x": 650, "width": 450, "height": 650},
            {**slot, "id": 6, "x": 820},
            {**slot, "id": 7, "x": 850, "reviewReason": "branch"},
        ], "contourIssues": [{"id": 8, "reason": "gap", "x": 890, "y": 0, "width": 20, "height": 10}]}
        with self.db:
            self.db.execute(
                """INSERT INTO engineering_hole_sources(id,project_id,face,name,format,digest,content,result)
                   VALUES(?,?,?,?,?,?,?,?)""",
                (source_id, key, "door", "整柜.dxf", "dxf", "drawing", b"original", json.dumps(drawing)),
            )
        mount = {"face": "mount", "u": -0.5, "v": 95, "type": "circle", "diameter": 1.5,
                 "sourceId": source_id, "sourceContourId": 1, "sourceScale": 1}
        door = {**mount, "face": "door", "u": 180, "type": "rectangle", "width": 300, "height": 40,
                "sourceContourId": 2}
        mount_datum = {"from": {"x": 25, "y": 15}, "to": {"x": -25.5, "y": 110}, "scale": 1,
                       "turn": 0, "flip": True, "reverseU": False, "sourceCorner": None, "targetCorner": None}
        mount["sourceDatum"] = mount_datum
        request = {"holes": [mount, door], "draftVersion": saved["version"],
                   "geometryRevision": 1, "draftGeometry": False}
        self.assertEqual(self.project(key, "/hole-imports/roles", {
            "sourceId": source_id, "geometryRevision": 1, "draftGeometry": False,
        }), {"frames": [3, 4], "review": [5]})
        path = "/hole-imports/apply"
        outline = {**door, "sourceContourId": 4, "width": 493, "height": 696, "confirmedOpening": True}
        ambiguous = {**door, "sourceContourId": 5, "width": 450, "height": 650}
        standard = {**door, "sourceContourId": 6, "type": "slot", "width": 20, "height": 10, "u": 210}
        branched = {**standard, "sourceContourId": 7, "u": 230}
        door_datum = {**mount_datum, "from": {"x": 800, "y": 10}, "to": {"x": 230, "y": 105}}
        standard["sourceDatum"] = door_datum
        self.denied(422, lambda: self.project(key, path, {**request, "holes": [{**mount, "u": 1}, door]}))
        self.denied(404, lambda: self.project(key, path, {**request, "holes": [mount, {**door, "sourceId": "0" * 32}]}))
        self.denied(422, lambda: self.project(key, path, {**request, "holes": [mount, outline]}))
        self.denied(422, lambda: self.project(key, path, {**request, "holes": [mount, ambiguous]}))
        self.denied(422, lambda: self.project(key, path, {**request, "holes": [mount, branched]}))
        self.denied(422, lambda: self.project(key, path, {**request, "holes": [
            mount, {**branched, "sourceContourId": 8, "confirmedOpening": True},
        ]}))
        self.denied(422, lambda: self.project(key, path, {**request, "holes": [mount, {**door, "width": 0}]}))
        self.denied(422, lambda: self.project(key, path, {**request, "holes": [mount, {**door, "width": 301}]}))
        self.assertEqual(self.project(key)["workingDraft"], saved)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM engineering_hole_source_faces").fetchone()[0], 0)
        request["holes"].extend(({**ambiguous, "confirmedOpening": True}, standard, {**branched, "confirmedOpening": True}))
        result = self.project(key, path, request)
        self.assertEqual(result["version"], saved["version"] + 1)
        self.assertEqual(result["value"]["holes"][0], saved["value"]["holes"][0])
        self.assertEqual([(hole["u"], hole.get("diameter"), hole.get("width"), hole.get("height"))
                          for hole in result["value"]["holes"][1:]],
                         [(-0.5, 1.5, None, None), (180, None, 300, 40), (180, None, 450, 650),
                          (210, None, 20, 10), (230, None, 20, 10)])
        self.assertEqual([(hole["face"], hole["sourceId"]) for hole in result["value"]["holes"][1:]],
                         [("mount", source_id)] + [("door", source_id)] * 4)
        self.assertEqual([hole["sourceContourId"] for hole in result["value"]["holes"][1:]], [1, 2, 5, 6, 7])
        self.assertEqual(result["value"]["holes"][1]["sourceDatum"], mount_datum)
        self.assertEqual(result["value"]["holes"][4]["sourceDatum"], door_datum)
        self.assertEqual(result["value"]["lastHoleGroup"], ["H2", "H3", "H4", "H5", "H6"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM engineering_hole_source_faces").fetchone()[0], 1)
        self.denied(409, lambda: self.project(key, path, request))
        self.assertEqual(self.project(key)["workingDraft"], result)
        wrong = {**result["value"], "holes": [*result["value"]["holes"][:-1],
                 {**result["value"]["holes"][-1], "sourceContourId": 8}]}
        self.denied(409, lambda: self.project(key, "/draft", {**result, "value": wrong}))
        review = self.project(key, "/generate", {"version": result["version"]})["saveDecision"]
        queued = self.project(key, "/generate", {"version": result["version"], "confirmation": review["confirmation"]})
        self.assertEqual(queued["workingPreview"]["holes"], result["value"]["holes"])
        payload = json.loads(wb.engineering_cabinet.previews(self.db, key, workspace=True)[0]["payload"])
        self.assertNotIn("sourceContourId", payload["parameters"]["holes"][1])
        self.assertNotIn("sourceDatum", payload["parameters"]["holes"][1])
        self.assertEqual(payload["holeSourceDatums"], {"H2": mount_datum, "H5": door_datum})

    def test_fixed_datum_is_per_plate_and_invalidates_changed_sources_and_surfaces(self):
        created = self.request("/model-projects", self.local_project(model="AE-101", doorHinge="right"))
        key = created["project"]["id"]
        plate = {"id": "top", "part": "top", "name": "顶板", "width": 597, "height": 225.9,
                 "origin": [1.5, 248.4, 800], "uAxis": [1, 0, 0], "vAxis": [0, -1, 0], "normal": [0, 0, 1]}
        door = {"id": "door", "part": "door", "name": "门板", "width": 595, "height": 794,
                "origin": [2.5, 0, 3], "uAxis": [1, 0, 0], "vAxis": [0, 0, 1], "normal": [0, -1, 0]}
        self.project(key, "/generate", {"version": created["workingDraft"]["version"]})
        self.finish_cad(key, 1, faces=[plate, door])
        first_view = self.project(key)
        path = "/hole-imports/datum"
        a, same, other = ("a" * 32, "b" * 32, "c" * 32)
        with self.db:
            self.db.executemany(
                """INSERT INTO engineering_hole_sources(id,project_id,face,name,format,digest,content,result)
                   VALUES(?,?,?,?,'dwg',?,?,'{"holes":[]}')""",
                [(a, key, "top", "顶板原图.dwg", "original", b"original"),
                 (same, key, "door", "顶板原图.dwg", "original", b"original"),
                 (other, key, "top", "新版.dwg", "new", b"new")],
            )
        full = {"face": "top", "geometryRevision": 1, "draftGeometry": False}
        read = {"action": "read", **full}
        point = {"from": {"x": -1895.324385, "y": 1959.98354}, "to": {"x": 0, "y": 0}, "scale": 1,
                 "turn": 0, "flip": False, "sourceCorner": "右下", "targetCorner": "右下"}
        self.assertEqual(self.project(key, path, read)["state"], "empty")
        locked = self.project(key, path, {**full, "action": "lock", "sourceId": a, "version": None, "datum": point})
        self.assertEqual((locked["state"], locked["datum"]), ("fixed", point))
        self.assertEqual(self.project(key, path, read), locked)
        self.assertEqual(self.project(key, path, {**read, "sourceId": same}), locked)
        self.assertEqual(self.project(key, path, {**read, "face": "door"})["state"], "empty")
        changed = self.project(key, path, {**read, "sourceId": other})
        self.assertEqual((changed["state"], changed["reason"]), ("stale", "drawing"))
        self.assertNotIn("datum", changed)
        self.denied(409, lambda: self.project(key, path, {**full, "action": "unlock", "sourceId": a, "version": "0" * 32}))
        self.assertEqual(self.project(key)["workingDraft"], first_view["workingDraft"])

        draft = first_view["workingDraft"]
        draft["value"] = wb.engineering_projects.initial_draft(first_view["source"])
        draft["value"]["dimensions"]["width"] = "1020"
        draft = self.project(key, "/draft", draft)
        review = self.project(key, "/generate", {"version": draft["version"]})["saveDecision"]
        self.project(key, "/generate", {"version": draft["version"], "confirmation": review["confirmation"]})
        self.finish_cad(key, 2, faces=[{**plate, "width": 1017}, door])
        self.assertEqual(self.project(key)["activeRevision"], 2)
        revised = {**full, "geometryRevision": 2, "sourceId": a}
        mismatch = self.project(key, path, {**revised, "action": "read"})
        self.assertEqual((mismatch["state"], mismatch["reason"]), ("stale", "surface"))
        self.assertNotIn("datum", mismatch)
        self.denied(409, lambda: self.project(key, path, {**full, "action": "unlock",
                                                        "sourceId": a, "version": locked["version"]}))
        reset = self.project(key, path, {**revised, "action": "lock", "version": mismatch["version"], "datum": point})
        self.assertNotEqual(reset["version"], locked["version"])
        self.assertEqual(self.project(key, path, {**revised, "action": "unlock", "version": reset["version"]})["state"], "empty")
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, path, {**revised, "action": "read"}))

    def test_linked_cut_cannot_be_removed_from_an_archived_model(self):
        data = self.local_project()
        key = data["id"]
        initial = self.request("/model-projects", data)
        self.project(key, "/generate", {"version": initial["workingDraft"]["version"]})
        self.finish_cad(key, 1)
        self.project(key)
        opening = wb.engineering_cabinet.openings.normalize([
            {"id": "H1", "face": "door", "u": 50, "v": 80, "type": "circle", "diameter": 10},
        ])[0]
        archived = wb.engineering_cabinet.previews(self.db, key, workspace=True)[0]
        payload = json.loads(archived["payload"])
        payload["parameters"]["holes"] = [opening]
        mesh = json.loads(wb.engineering_cabinet.mesh_bytes(self.db, key, 1, workspace=True))
        mesh["parameters"]["holes"] = [{**opening, "accessoryUsers": ["assembly-1"]}]
        with self.db:
            self.db.execute(f"UPDATE {wb.engineering_cabinet.WORKSPACE_PREVIEWS} SET payload=?,mesh=? WHERE task_id=?",
                            (json.dumps(payload), gzip.compress(json.dumps(mesh).encode()), key))
        baseline = self.project(key)
        draft = baseline["workingDraft"]
        draft["value"] = wb.engineering_projects.initial_draft(baseline["source"])
        self.denied(409, lambda: self.project(key, "/draft", draft))
        self.assertEqual(self.project(key)["previews"][0]["holes"], [opening])

    def test_cad_mesh_with_a_removed_opening_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "仍含本次已删孔位"):
            wb.engineering_cabinet.openings.verify_cut_mesh({"parts": [{"id": "door", "holes": [{"id": "H3"}]}]}, [])
        wb.engineering_cabinet.openings.verify_cut_mesh({"parts": [{"id": "door", "holes": [{"id": "lock"}]}]}, [])

    def test_curved_opening_retains_contour_and_checks_arc_extent(self):
        openings = wb.engineering_cabinet.openings
        bulge = -.414213562373
        contour = [[-25, -5, bulge], [-15, 5, 0], [15, 5, bulge], [25, -5, 0]]
        opening = {"id": "H1", "face": "right", "type": "profile", "width": 50, "height": 10,
                   "u": 72.45, "v": 656, "sourceId": "8" * 32, "contour": contour}
        native = openings.normalize([opening], keep_source=True)[0]
        self.assertEqual(native["contour"], contour)
        self.assertEqual(native["sourceId"], opening["sourceId"])
        self.assertIn("异形开口", wb.engineering_changes.describe_hole(native, {"doorHinge": "right"}))
        with self.assertRaisesRegex(wb.Problem, "尺寸或基准点不符"):
            openings.normalize([{**opening, "contour": [[-25, -5, 1], *contour[1:]]}])

    def test_stale_basis_preserves_the_draft_and_blocks_generation(self):
        saved = self.project(self.task, "/draft", self.draft())
        with self.db:
            self.db.execute("UPDATE engineering_tasks SET version=version+1 WHERE id=?", (self.task,))
        stale = self.project(self.task)["workingDraft"]
        self.assertTrue(stale["stale"])
        self.assertEqual(stale["value"], saved["value"])
        self.denied(409, lambda: self.project(self.task, "/generate", {"version": saved["version"]}))
        self.denied(409, lambda: self.request(f"/{self.task}/changes", {"draftVersion": saved["version"]}))

    def test_sales_preview_and_submission_use_the_same_saved_snapshot(self):
        saved = self.project(self.task, "/draft", self.draft())
        preview = self.project(self.task, "/generate", {"version": saved["version"]})
        key = preview["workingPreview"]["revision"]
        self.assertEqual(preview["workingPreview"]["state"], "queued")
        self.assertEqual(self.project(self.task, "/generate", {"version": saved["version"]})["workingPreview"]["revision"], key)
        self.finish_cad(self.task, key)
        result = self.project(self.task)
        self.assertEqual(result["workingPreview"]["state"], "ready")
        self.assertEqual(result["workingPreview"]["dimensions"]["height"], 720)
        self.denied(404, lambda: self.project(self.task, f"/previews/{key}/drawings"))
        self.assertEqual(self.request(f"/{self.task}/cabinet")["previews"], [])
        self.server.role = "sales"
        self.denied(403, lambda: self.project(self.task, f"/previews/{key}/mesh"))
        self.server.role = "engineering"
        pending = self.request(f"/{self.task}/changes", {"draftVersion": saved["version"]})
        self.assertEqual(pending["task"]["change"]["state"], "pending")
        self.assertEqual(pending["task"]["change"]["differences"][0]["after"], "720 mm")
        self.assertIsNone(self.project(self.task)["workingDraft"]["value"])
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0]["fields"]["height"], "801")

    def test_sales_approval_keeps_the_reviewed_manual_opening(self):
        face = {"id": "door", "width": 495, "height": 795, "uAxis": [1, 0, 0]}
        self.request(f"/{self.task}/cabinet", {"action": "initialize"})
        self.finish_cad(self.task, 1, faces=[face], workspace=False)
        before = self.project(self.task)
        self.assertEqual(before["activeRevision"], 1)
        draft = wb.engineering_projects.initial_draft(before["source"])
        draft["reason"] = "补录漏选的图纸孔位"
        board = {"model": draft["model"], "doorHinge": draft["doorHinge"], "width": 495, "height": 795, "reverseU": False}
        placement = {"board": board}
        draft["holes"] = [{"id": "H1", "face": "door", "type": "circle", "diameter": 22,
                           "u": 42.125, "v": 275, "manualPlacement": placement}]
        saved = self.project(self.task, "/draft", {**before["workingDraft"], "value": draft})
        pending = self.request(f"/{self.task}/changes", {"draftVersion": saved["version"]})
        change = pending["task"]["change"]
        self.assertEqual(pending["activeRevision"], 1)
        self.assertEqual(change["state"], "pending")
        self.assertIn("孔位 H1", {item["label"] for item in change["differences"]})
        self.server.role = "sales"
        self.request(f"/{self.task}/changes/{change['id']}", {"action": "approve"})
        rows = wb.engineering_cabinet.previews(self.db, self.task)
        candidate = json.loads(rows[0]["payload"])
        self.assertEqual(rows[0]["state"], "queued")
        self.assertEqual(candidate["manualHolePlacements"], {"H1": placement})
        self.assertEqual(candidate["parameters"]["holes"][0]["u"], 42.125)

    def test_local_project_retains_independent_ready_revisions(self):
        data = self.local_project()
        self.denied(422, lambda: self.request("/model-projects", {**data, "model": "AE-101"}))
        created = self.request("/model-projects", data)
        key = created["project"]["id"]
        self.assertEqual(self.request("/model-projects", data)["project"]["id"], key)
        self.assertIsNone(created["task"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM engineering_tasks").fetchone()[0], 1)
        version = created["workingDraft"]["version"]
        self.project(key, "/generate", {"version": version})
        self.finish_cad(key, 1, wrong=True)
        failed = self.project(key)
        self.assertIsNone(failed["activeRevision"])
        self.assertEqual(failed["workingDraft"]["version"], version)
        self.assertEqual(failed["workingPreview"]["state"], "failed")
        self.project(key, "/generate", {"version": version})
        self.finish_cad(key, 2)
        result = self.project(key)
        self.assertEqual(result["activeRevision"], 2)
        self.assertIsNone(result["workingDraft"]["value"])
        self.assertEqual(self.project(key, "/generate", {"version": version})["activeRevision"], 2)
        self.assertTrue(self.project(key, "/previews/2/takeoff")["canGenerate"])
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, "/previews/2/mesh"))

    def local_archive(self, faces=()):
        created = self.request("/model-projects", self.local_project())
        key = created["project"]["id"]
        first = self.project(key, "/generate", {"version": created["workingDraft"]["version"]})
        self.assertNotIn("saveDecision", first)
        self.assertEqual(first["workingPreview"]["revision"], 1)
        self.finish_cad(key, 1, faces=faces)
        view = self.project(key)
        self.assertEqual(view["activeRevision"], 1)
        value = wb.engineering_projects.initial_draft(view["source"])
        return key, view, value

    def fetch_mesh(self, path, encoding="gzip", check=None, method="GET"):
        headers = {"Origin": self.origin, "Accept-Encoding": encoding}
        if check:
            headers["If-None-Match"] = check
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        try:
            connection.request(method, path, headers=headers)
            with connection.getresponse() as response:
                if response.status in (200, 304) and response.headers.get("ETag"):
                    self.assertEqual(response.version, 11)
                return response.status, response.headers, response.read()
        finally:
            connection.close()

    def test_mesh_negotiation_uses_final_bytes_and_rechecks_access(self):
        key, _, _ = self.local_archive()
        path = f"/api/engineering/model-projects/{key}/previews/1/mesh"
        original = wb.engineering_cabinet.mesh_bytes(self.db, key, 1, workspace=True)
        status, headers, data = self.fetch_mesh(path, "br, GZip; Q=0.8")
        self.assertEqual(status, 200)
        self.assertEqual(gzip.decompress(data), original)
        self.assertLess(len(data), len(original))
        self.assertEqual(int(headers["Content-Length"]), len(data))
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertEqual(headers["X-Nodo-Mesh-Sha256"], hashlib.sha256(original).hexdigest())
        self.assertEqual(headers["Cache-Control"], "private, no-cache")
        self.assertEqual(set(headers["Vary"].split(", ")), {"Origin", "Accept-Encoding", "Cookie"})
        tag = headers["ETag"]
        for match in (tag, '"other", ' + tag.removeprefix("W/"), "*"):
            status, cached, body = self.fetch_mesh(path, check=match)
            self.assertEqual((status, body), (304, b""))
            self.assertNotIn("Content-Length", cached)
            for header in ("ETag", "Cache-Control", "Vary", "X-Nodo-Mesh-Sha256"):
                self.assertEqual(cached[header], headers[header])
        status, head, data = self.fetch_mesh(path, method="HEAD")
        self.assertEqual((status, data), (200, b""))
        self.assertEqual(head["Content-Length"], headers["Content-Length"])
        for coding in ("", "br", "gzip;q=0, *;q=1", "gzip;q=0.2, identity;q=1"):
            status, plain, body = self.fetch_mesh(path, coding, tag)
            self.assertEqual((status, body), (200, original))
            self.assertNotIn("Content-Encoding", plain)
            self.assertNotEqual(plain["ETag"], tag)
        self.assertEqual(self.fetch_mesh(path, "gzip;q=0, identity;q=0")[0], 406)
        self.server.engineering_user = "another"
        status, denied, _ = self.fetch_mesh(path, check=tag)
        self.assertEqual(status, 404)
        self.assertEqual(denied["Cache-Control"], "no-store")
        self.assertNotIn("ETag", denied)

    def test_mesh_cache_respects_asset_bytes_history_and_role(self):
        root = self.server.db_path.parent
        self.server.price_assets, self.server.price_covers = root, None
        (root / "meshes").mkdir()
        (root / "thumbnails").mkdir()
        old, current = b'{"parts":[1]}', b'{"parts":[2]}'
        (root / "meshes/item-v1.json").write_bytes(old)
        asset = root / "meshes/item-v2.json"
        asset.write_bytes(current)
        (root / "thumbnails/item-v2.png").write_bytes(b"cover")
        meta = {"mesh": True, "thumbnail": True, "asset": "item-v2", "version": 2,
                "modelArchive": [{"version": 1, "asset": "item-v1"}]}
        with self.db:
            self.db.execute("""INSERT INTO price_catalog(company,id,kind,metadata,price,basis,note,revision)
                               VALUES(?, 'accessory-model-28', 'accessory', ?, NULL, '', '', 1)""",
                            (wb.COMPANY, json.dumps(meta)))
        path = "/api/price-library/asset/accessory-model-28/"
        status, headers, raw = self.fetch_mesh(path + "mesh", "*")
        self.assertEqual((status, gzip.decompress(raw)), (200, current))
        tag = headers["ETag"]
        self.assertEqual(self.fetch_mesh(path + "mesh", "*", tag)[0], 304)
        status, _, raw = self.fetch_mesh(path + "mesh?version=1", check=tag)
        self.assertEqual((status, gzip.decompress(raw)), (200, old))
        self.assertEqual(self.fetch_mesh(path + "mesh?version=3", check=tag)[0], 404)
        status, cover, raw = self.fetch_mesh(path + "thumbnail", check=tag)
        self.assertEqual((status, raw, cover["Cache-Control"]), (200, b"cover", "no-store"))
        self.assertNotIn("ETag", cover)
        self.server.role = "costing"
        self.assertEqual(self.fetch_mesh(path + "mesh", check=tag)[0], 403)
        self.server.role = "engineering"
        asset.write_bytes(b'{"parts":[3]}')
        status, updated, raw = self.fetch_mesh(path + "mesh", check=tag)
        self.assertEqual((status, gzip.decompress(raw)), (200, asset.read_bytes()))
        self.assertNotEqual(updated["ETag"], tag)

    def test_fastening_drilling_needs_approval_and_preserves_v01(self):
        from test_quote_bom import library
        from test_ae_lockcuts import enable_models
        from test_ae_fastening import config, box, A4, library as samples
        key,view,draft=self.local_archive()
        library(self.server.db_path)
        with self.db:
            enable_models(self.db)
            samples(self.db)
        draft["parts"]=[dict(id=A4,version=1,kind="accessory",perUnit=1,name="A4",code="FJ.A4",specification="test",unit="件")]
        draft["fixingSettings"]=config(box(x=19))
        preview=self.project(key,"/assembly",draft)
        # This independent 700 mm fixture also requires the existing MS813 keeper review.
        draft["lockRules"]={g["id"]:dict(rule=g["rule"]) for g in preview["lockPlan"] if g.get("check")}
        adjusted=self.project(key,"/assembly",draft)
        for g in adjusted["lockPlan"]:
            if g.get("check"):
                draft["lockRules"][g["id"]]["confirmed"]=g["check"]
        work=adjusted["structurePlan"]["fastening"]
        self.assertTrue(work["pending"])
        self.assertEqual(work["issues"],[])
        old=self.project(key,"/bom",{"revision":1})
        self.assertNotIn("fastening",old.get("structurePlan",{}))
        saved=self.project(key,"/draft",{**view["workingDraft"],"value":draft})
        self.denied(422,lambda:self.project(key,"/generate",{"version":saved["version"]}))
        draft["fixingSettings"]["structure"]["fastening"]["approved"]=work["check"]
        saved=self.project(key,"/draft",{**saved,"value":draft})
        checked=self.project(key,"/assembly",saved["value"])["structurePlan"]["fastening"]
        self.assertFalse(checked["pending"])
        review=self.project(key,"/generate",{"version":saved["version"]})["saveDecision"]
        result=self.project(key,"/generate",{"version":saved["version"],"confirmation":review["confirmation"]})
        out=result["workingPreview"]
        self.assertEqual(out["revision"],2)
        self.assertEqual(out["holes"],[])
        self.assertEqual(len(out["structurePlan"]["fastening"]["holes"]),4)
        self.assertEqual(len(out["structurePlan"]["fastening"]["marks"]),0)
        self.assertEqual(out["structurePlan"]["fastening"]["boxes"][0]["option"]["rule"]["x"],19)
        self.assertEqual(self.project(key)["activeRevision"],1)

    def test_bottom_entry_needs_approval_and_preserves_v01(self):
        from test_quote_bom import library
        from test_ae_lockcuts import enable_models
        from test_ae_entry import config
        key,view,draft=self.local_archive()
        library(self.server.db_path)
        with self.db:
            enable_models(self.db)
        draft["fixingSettings"]=config(stud=True)
        preview=self.project(key,"/assembly",draft)
        # This independent 700 mm fixture also requires the existing MS813 keeper review.
        draft["lockRules"]={g["id"]:dict(rule=g["rule"]) for g in preview["lockPlan"] if g.get("check")}
        adjusted=self.project(key,"/assembly",draft)
        for g in adjusted["lockPlan"]:
            if g.get("check"):
                draft["lockRules"][g["id"]]["confirmed"]=g["check"]
        work=adjusted["structurePlan"]["entry"]
        self.assertTrue(work["pending"])
        self.assertEqual(work["issues"],[])
        old=self.project(key,"/bom",{"revision":1})
        self.assertNotIn("entry",old.get("structurePlan",{}))
        saved=self.project(key,"/draft",{**view["workingDraft"],"value":draft})
        self.denied(422,lambda:self.project(key,"/generate",{"version":saved["version"]}))
        draft["fixingSettings"]["structure"]["entry"]["approved"]=work["check"]
        saved=self.project(key,"/draft",{**saved,"value":draft})
        checked=self.project(key,"/assembly",saved["value"])["structurePlan"]["entry"]
        self.assertFalse(checked["pending"])
        review=self.project(key,"/generate",{"version":saved["version"]})["saveDecision"]
        result=self.project(key,"/generate",{"version":saved["version"],"confirmation":review["confirmation"]})
        out=result["workingPreview"]
        self.assertEqual(out["revision"],2)
        self.assertEqual(out["holes"],[])
        self.assertEqual(len(out["structurePlan"]["entry"]["holes"]),2)
        self.assertEqual(len(out["structurePlan"]["entry"]["marks"]),12)
        self.assertEqual(self.project(key)["activeRevision"],1)

    def test_top_weld_review_does_not_drill_or_modify_v01(self):
        from test_quote_bom import library
        from test_ae_lockcuts import enable_models
        from test_ae_controls import config
        key,view,draft=self.local_archive()
        library(self.server.db_path)
        with self.db:
            enable_models(self.db)
        draft["fixingSettings"]=config()
        preview=self.project(key,"/assembly",draft)
        # This independent 700 mm fixture also requires the existing MS813 keeper review.
        draft["lockRules"]={g["id"]:dict(rule=g["rule"]) for g in preview["lockPlan"] if g.get("check")}
        adjusted=self.project(key,"/assembly",draft)
        for g in adjusted["lockPlan"]:
            if g.get("check"):
                draft["lockRules"][g["id"]]["confirmed"]=g["check"]
        work=adjusted["structurePlan"]["controls"]
        self.assertTrue(work["pending"])
        self.assertEqual(work["issues"],[])
        old=self.project(key,"/bom",{"revision":1})
        self.assertNotIn("controls",old.get("structurePlan",{}))
        saved=self.project(key,"/draft",{**view["workingDraft"],"value":draft})
        self.denied(422,lambda:self.project(key,"/generate",{"version":saved["version"]}))
        draft["fixingSettings"]["structure"]["controls"]["approved"]=work["check"]
        saved=self.project(key,"/draft",{**saved,"value":draft})
        checked=self.project(key,"/assembly",saved["value"])["structurePlan"]["controls"]
        self.assertFalse(checked["pending"])
        review=self.project(key,"/generate",{"version":saved["version"]})["saveDecision"]
        result=self.project(key,"/generate",{"version":saved["version"],"confirmation":review["confirmation"]})
        out=result["workingPreview"]
        self.assertEqual(out["revision"],2)
        self.assertEqual(out["holes"],[])
        self.assertEqual(len(out["structurePlan"]["controls"]["marks"]),6)
        self.assertEqual(self.project(key)["activeRevision"],1)

    def test_lock_approval_uses_material_id_for_local_and_sales_drafts(self):
        from test_quote_bom import library, prices, D
        from test_ae_lockcuts import enable_models
        from test_ae_panels import config
        import engineering_assembly as assembly
        from workspace_common import Problem

        library(self.server.db_path)
        code = "JN-MS705-1-STEEL"
        with self.db:
            enable_models(self.db)
            item = prices.find(self.db, wb.COMPANY, D)
            meta = dict(json.loads(item["metadata"]), code=code, modelCode=code, version=1,
                        mesh=True, asset="trial", name="MS705-1")
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), D))
        # Simulate a cached client sending an approved name with the trial item's ID.
        part = dict(id=D, kind=item["kind"], code="30102000002", name="MS813", specification="普钢配置",
                    version=1, perUnit=1, unit="件")
        created = self.request("/model-projects", self.local_project())
        for key, request in ((created["project"]["id"], created["workingDraft"]), (self.task, self.draft())):
            draft = request["value"]
            before = self.project(key)["workingDraft"]
            for edit in (dict(parts=[part]),
                         dict(assemblyOptions=dict(actions=[dict(type="replace", id="auxiliary-rate-12",
                                                                target=D, qty=1)])),
                         dict(fixingSettings=config("MS713-C", []))):
                changed = dict(draft, **edit)
                self.denied(409, lambda: self.project(key, "/draft", dict(request, value=changed)))
                self.denied(409, lambda: self.project(key, "/assembly", changed))
            self.assertEqual(self.project(key)["workingDraft"], before)
        old = dict(created["workingDraft"]["value"], parts=[part])
        check = lambda current, saved: assembly.check_lock_selection(self.db, wb.COMPANY, current, saved)
        check(dict(old, reason="核对旧柜"), old)
        check(dict(old, parts=[]), old)
        for change in (dict(parts=[dict(part, perUnit=2)]), dict(parts=[dict(part, version=2)]),
                       dict(model="AE-101", doorHinge="right"), dict(parts=[part, part])):
            with self.assertRaises(Problem):
                check(dict(old, **change), old)
        with self.assertRaises(Problem):
            check(old, dict(old, parts=[]))

    def test_panel_drawings_require_technical_review_and_preserve_unedited_revision(self):
        from test_quote_bom import library
        from test_ae_lockcuts import enable_models
        from test_ae_panels import config,vent
        key,view,draft=self.local_archive()
        library(self.server.db_path)
        with self.db:
            enable_models(self.db)
        from ae_panels import RULE
        draft["fixingSettings"]=config("MS830",[vent(2,"left")],edge=38,drive=RULE["transmission"])
        self.denied(409,lambda:self.project(key,"/assembly",draft))
        self.denied(409,lambda:self.project(key,"/draft",{**view["workingDraft"],"value":draft}))
        # Only a pre-existing server-side draft may keep this drawing lock.
        with self.db:
            self.db.execute("UPDATE engineering_model_projects SET draft=?,draft_base=? WHERE id=?",
                            (json.dumps(dict(draft, reason="历史图纸锁")),json.dumps(view["workingDraft"]["base"]),key))
        work=self.project(key,"/assembly",draft)["structurePlan"]["panels"]
        self.assertEqual(work["pending"],["MS830","9803 · 1"])
        self.assertEqual(work["drive"]["stroke"],12)
        self.assertEqual(work["drive"]["face"],"door_right")
        self.assertNotIn("price",work["kits"][0])
        old=self.project(key,"/bom",{"revision":1})
        self.assertFalse(old.get("structurePlan",{}).get("panels"))
        saved=self.project(key,"/draft",{**view["workingDraft"],"value":draft})
        # A model-only revision can defer pending holes. The review still must
        # be outstanding, with no change to the existing approved revision.
        pending=self.project(key,"/generate",{"version":saved["version"]})["saveDecision"]
        self.assertEqual(pending["state"],"confirm")
        self.assertEqual(self.project(key)["activeRevision"],1)
        self.assertEqual(self.project(key,"/assembly",saved["value"])["structurePlan"]["panels"]["pending"],
                         ["MS830","9803 · 1"])
        draft["fixingSettings"]["structure"]["panels"]["approved"]=work["check"]
        saved=self.project(key,"/draft",{**saved,"value":draft})
        checked=self.project(key,"/assembly",saved["value"])["structurePlan"]["panels"]
        self.assertFalse(checked["pending"])
        review=self.project(key,"/generate",{"version":saved["version"]})["saveDecision"]
        result=self.project(key,"/generate",{"version":saved["version"],"confirmation":review["confirmation"]})
        out=result["workingPreview"]
        self.assertEqual(out["revision"],2)
        self.assertEqual(out["holes"],[])
        self.assertEqual(len(out["structurePlan"]["panels"]["holes"]),9)
        self.assertEqual(out["structurePlan"]["panels"]["drive"],work["drive"])
        self.assertEqual(self.project(key)["activeRevision"],1)

    def test_fixed_brace_uses_same_drawing_and_lock_datum_in_review_and_generation(self):
        from test_quote_bom import library
        from test_ae_lockcuts import enable_models
        from test_ae_panels import config
        import mount_stud_rule as rules
        key, view, draft = self.local_archive()
        library(self.server.db_path)
        with self.db:
            enable_models(self.db)
            rules.register_door_brace(self.db, wb.COMPANY, "test", "2026")
            rules.register_lock_brace(self.db, wb.COMPANY, "test", "2026")
        draft["dimensions"]["height"] = "1000"
        draft["fixingSettings"] = config()
        panel = draft["fixingSettings"]["structure"]["panels"]
        panel.update(braceVariant="FJ.WJJ.940(SUS)", braceRevision=1)
        saved = self.project(key, "/draft", {**view["workingDraft"], "value":draft})
        version = {"version":saved["version"]}
        with patch("engineering_opening_jobs.launch") as launch:
            self.project(key, "/plate-review", version)
        bare = json.loads(launch.call_args.args[-1])["parameters"]
        self.assertEqual(bare["holes"], [])
        self.assertEqual(bare["structureMachining"]["brace"]["seam"], 66)
        row = wb.engineering_projects.plate_reviews(self.db, {"id":key})[0]
        self.assertTrue(wb.engineering_projects.matching_plate_specs(row, draft))
        review = self.project(key, "/generate", version)["saveDecision"]
        self.assertIn(panel["braceVariant"], json.dumps(review["differences"]))
        with patch("engineering_opening_jobs.launch") as launch:
            self.project(key, "/generate", {**version, "confirmation":review["confirmation"]})
        generated = json.loads(launch.call_args.args[-1])["parameters"]
        for k in ("thickness","materials"):
            self.assertEqual(generated[k], bare[k])
        self.assertEqual(generated["structureMachining"]["brace"], bare["structureMachining"]["brace"])
        panel["braceVariant"] = "FJ.WJJ.940(SUS304)"
        self.assertFalse(wb.engineering_projects.matching_plate_specs(row, draft))
        self.assertEqual(self.project(key)["activeRevision"], 1)

    def test_side_filter_draft_repositions_removes_and_submits_only_reviewed_cuts(self):
        from test_quote_bom import library
        from test_ae_lockcuts import enable_models
        from test_ae_panels import config,side_filters,work
        key,view,draft=self.local_archive()
        library(self.server.db_path)
        with self.db:
            enable_models(self.db)
        draft["fixingSettings"]=config(vents=side_filters(height=700))
        saved=self.project(key,"/draft",{**view["workingDraft"],"value":draft})
        loaded=self.project(key)["workingDraft"]["value"]
        p=loaded["fixingSettings"]["structure"]["panels"]
        self.assertEqual([v["filterRow"] for v in p["vents"]],["top","bottom"])
        initial=work(self.project(key,"/assembly",loaded))
        self.assertEqual(len(initial["holes"]),10)
        self.assertEqual(len(initial["pending"]),2)
        p["approved"]=initial["check"]
        top,bottom=p["vents"]
        p["vents"]=[dict(top,face="right",x=50,z=75)]
        moved=work(self.project(key,"/assembly",loaded))
        self.assertEqual(moved["pending"],["9803 · 1"])
        self.assertEqual((moved["groups"][0]["face"],moved["groups"][0]["at"]),("right",[140,525]))
        self.assertEqual(len(moved["holes"]),5)
        p["vents"]=[]
        removed=work(self.project(key,"/assembly",loaded))
        self.assertEqual((removed["groups"],removed["holes"],removed["pending"]),([],[],[]))
        p["vents"]=[top,bottom]
        restored=work(self.project(key,"/assembly",loaded))
        self.assertEqual(restored["holes"],initial["holes"])
        self.assertFalse(restored["pending"])
        saved=self.project(key,"/draft",{**saved,"value":loaded})
        review=self.project(key,"/generate",{"version":saved["version"]})["saveDecision"]
        with patch("engineering_opening_jobs.launch") as launch:
            result=self.project(key,"/generate",{"version":saved["version"],"confirmation":review["confirmation"]})
        out=result["workingPreview"]
        self.assertEqual(out["holes"],[])
        row=next(r for r in wb.engineering_cabinet.previews(self.db,key,workspace=True) if r["revision"]==out["revision"])
        self.assertEqual(launch.call_args.args[-1],row["payload"])
        params=json.loads(row["payload"])["parameters"]
        self.assertEqual([h for h in params["holes"] if h["id"] in params["fixingHoleIds"]],initial["holes"])
        self.assertEqual(self.project(key)["activeRevision"],1)

    def test_live_assembly_uses_unsaved_dimensions_without_writing_or_submitting(self):
        from test_quote_bom import library
        library(self.server.db_path)
        key, view, draft = self.local_archive()
        previous = view["workingDraft"]
        draft["dimensions"]["height"] = "1100"
        draft.update(price=300, materialBom={"rows": []})
        result = self.project(key, "/assembly", draft)
        self.assertEqual(result["spec"]["height"], 1100)
        self.assertEqual(result["units"], 1)
        codes = [r["code"] for r in result["rows"]]
        self.assertIn("30104000002", codes)
        self.assertNotIn("30102000002", codes)
        self.assertNotIn("price", result["rows"][0])
        self.assertEqual(self.project(key)["workingDraft"], previous)
        self.assertEqual(self.project(key)["activeRevision"], 1)
        self.assertEqual(self.db.execute("SELECT count(*) FROM material_bom_versions").fetchone()[0], 0)
        self.denied(422, lambda: self.project(key, "/assembly", dict(draft, parts=[{}])))
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, "/assembly", draft))

    def test_standard_exceptions_are_per_project_and_do_not_leak_into_prices(self):
        from test_quote_bom import library
        from test_ae_lockcuts import enable_models
        # Start from a legacy revision before models were bound. Never approve a
        # dual door keeper merely to create a fixture.
        key, view, draft = self.local_archive()
        library(self.server.db_path)
        with self.db:
            enable_models(self.db)
        prices = self.db.execute("SELECT * FROM price_catalog ORDER BY id").fetchall()

        def inspect():
            return self.project(key, "/assembly", draft)

        stock = inspect()
        lock = next(r for r in stock["rows"] if r["code"] == "30102000002")
        rm = dict(type="remove", id=lock["id"], lock=True)
        draft["assemblyOptions"] = dict(actions=[rm], foam=False)
        preview = inspect()
        self.assertFalse(preview["lockPlan"])
        self.assertFalse(preview["linkage"]["settings"]["foam"])
        self.assertNotIn("price", json.dumps(preview["assemblyChanges"]))
        draft["dimensions"]["height"] = "801"
        resized = inspect()
        self.assertEqual(resized["lockPlan"][0]["kind"], "MS821")
        self.assertEqual(len(resized["lockPlan"][0]["holes"]), 3)
        draft["dimensions"]["height"] = "700"
        self.assertEqual(inspect()["rows"], preview["rows"])
        saved = self.project(key, "/draft", {**view["workingDraft"], "value": draft})
        self.assertEqual(saved["value"]["assemblyOptions"], draft["assemblyOptions"])
        request = {"version": saved["version"]}
        review = self.project(key, "/generate", request)["saveDecision"]
        self.assertTrue(any(r["label"] == "标配调整" and lock["name"] in r["after"] for r in review["differences"]))
        job = self.project(key, "/generate", dict(request, confirmation=review["confirmation"]))
        self.assertEqual(job["workingPreview"]["assemblyOptions"], draft["assemblyOptions"])
        self.assertEqual(job["workingPreview"]["revision"], 2)
        self.assertEqual(job["activeRevision"], 1)
        self.assertFalse(job["workingPreview"]["lockPlan"])
        self.assertTrue(self.project(key, "/bom", {"revision": 1})["linkage"]["settings"]["foam"])
        self.assertEqual(self.db.execute("SELECT * FROM price_catalog ORDER BY id").fetchall(), prices)

    def test_standard_editor_rejects_foreign_fields_and_repeated_operations(self):
        from test_quote_bom import library
        library(self.server.db_path)
        key, view, draft = self.local_archive()
        item = self.project(key, "/assembly", draft)["rows"][0]
        change = dict(id=item["id"], type="quantity", qty=4)
        for bad in [{"actions": [change, change]}, {"price": 0}, {"foam": 0}, {"actions": [dict(change, qty=0)]},
                    {"actions": [dict(change, price=1)]}, {"restore": ["sub:" + item["id"]]}]:
            invalid = dict(draft, assemblyOptions=bad)
            self.denied(422, lambda: self.project(key, "/assembly", invalid))
            self.denied(422, lambda: self.project(key, "/draft", {**view["workingDraft"], "value": invalid}))
        self.assertEqual(self.project(key)["workingDraft"], view["workingDraft"])

    def test_local_bom_reads_a_ready_revision_only_and_keeps_draft(self):
        from test_quote_bom import library
        library(self.server.db_path)
        key, view, draft = self.local_archive()
        draft["dimensions"]["height"] = "910"
        pending = {"base": view["workingDraft"]["base"], "version": view["workingDraft"]["version"], "value": draft}
        change = self.project(key, "/draft", pending)
        result = self.project(key, "/bom", {"revision": 1})
        self.assertEqual(result["spec"]["height"], 700)
        self.assertEqual(result["units"], 1)
        self.assertTrue(result["rows"])
        self.assertNotIn("price", result["rows"][0])
        self.assertEqual(self.project(key)["workingDraft"]["version"], change["version"])
        self.assertEqual(self.db.execute("SELECT count(*) FROM material_bom_versions").fetchone()[0], 0)
        self.denied(409, lambda: self.project(key, "/bom", {"revision": 2}))
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, "/bom", {"revision": 1}))

    def test_unchanged_local_save_keeps_the_revision_with_cad_offline(self):
        key, view, value = self.local_archive()
        value["dimensions"]["height"] = "0700.0"
        saved = self.project(key, "/draft", {**view["workingDraft"], "value": value})
        archived = wb.engineering_cabinet.mesh_bytes(self.db, key, 1, workspace=True)
        self.server.cad_exchange = None
        unchanged = self.project(key, "/generate", {"version": saved["version"]})
        self.assertEqual(unchanged["saveDecision"], {"state": "unchanged", "revision": 1})
        self.assertIsNone(unchanged["workingDraft"]["value"])
        self.assertEqual([preview["revision"] for preview in unchanged["previews"]], [1])
        self.assertEqual(wb.engineering_cabinet.mesh_bytes(self.db, key, 1, workspace=True), archived)

    def test_manual_opening_requires_review_on_new_plate_and_retries_offline(self):
        face = {"id": "door", "width": 495, "height": 694, "uAxis": [1, 0, 0]}
        key, view, value = self.local_archive(faces=[face])
        stamp = {"width": 495, "height": 694, "model": "AE-202", "doorHinge": "", "reverseU": False}
        edges = {"horizontal": {"from": "right", "to": "center", "distance": 40.125},
                 "vertical": {"from": "top", "to": "edge", "distance": 80}}
        hole = {"id": "H1", "face": "door", "type": "circle", "diameter": 22, "u": 454.875, "v": 603,
                "manualPlacement": {"board": stamp, "edges": edges}}
        value["holes"] = [{**hole, "v": 614}]
        self.denied(422, lambda: self.project(key, "/draft", {**view["workingDraft"], "value": value}))
        value["holes"] = [hole]
        saved = self.project(key, "/draft", {**view["workingDraft"], "value": value})
        self.assertEqual(saved["value"]["holes"][0]["manualPlacement"], hole["manualPlacement"])
        value["dimensions"]["height"] = "730"
        resized = self.project(key, "/draft", {**saved, "value": value})
        self.denied(409, lambda: self.project(key, "/generate", {"version": resized["version"]}))
        probe = self.project(key, "/plate-review", {"version": resized["version"]})["plateReview"]
        self.assertEqual(probe["state"], "queued")
        self.finish_cad(key, probe["revision"], faces=[{**face, "height": 724}], plate_review=True)
        read = self.project(key)
        self.assertEqual(read["activeRevision"], 1)
        self.assertEqual(read["plateReview"]["state"], "ready")
        self.denied(409, lambda: self.project(key, "/generate", {"version": resized["version"]}))
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, f"/plate-review/{probe['revision']}/mesh"))
        self.server.engineering_user = "zhou"
        value["holes"] = [{**hole, "v": 633, "manualPlacement": {"board": {**stamp, "height": 724}, "edges": edges}}]
        checked = self.project(key, "/draft", {**resized, "value": value})
        review = self.project(key, "/generate", {"version": checked["version"]})["saveDecision"]
        self.assertIn("V 633.00", review["differences"][-1]["after"])
        confirmed = {"version": checked["version"], "confirmation": review["confirmation"]}
        self.server.cad_exchange = None
        self.denied(503, lambda: self.project(key, "/generate", confirmed))
        self.assertEqual(self.project(key)["workingDraft"], checked)
        self.server.cad_exchange = self.exchange
        queued = self.project(key, "/generate", confirmed)["workingPreview"]
        self.assertEqual(queued["revision"], 2)
        self.assertEqual(queued["holes"][0]["manualPlacement"], value["holes"][0]["manualPlacement"])
        captured = wb.engineering_cabinet.previews(self.db, key, workspace=True)[0]["payload"]
        self.assertNotIn("manualPlacement", json.loads(captured)["parameters"]["holes"][0])

    def test_manual_datum_is_checked_in_the_current_plates_axis_direction(self):
        normalize = wb.engineering_cabinet.openings.normalize
        board = {"width": 595, "height": 824, "model": "AE-101", "doorHinge": "right", "reverseU": True}
        cases = [
            ({"kind": "corner", "corner": "左上"}, (500, 736)),
            ({"kind": "corner", "corner": "右上"}, (95, 736)),
            ({"kind": "corner", "corner": "左下"}, (500, 88)),
            ({"kind": "corner", "corner": "右下"}, (95, 88)),
            ({"kind": "point", "u": 200, "v": 300}, (295, 388)),
        ]
        for reference, (u, v) in cases:
            with self.subTest(reference=reference):
                placement = {"board": board, "datum": {"reference": reference, "horizontal": 95, "vertical": 88}}
                hole = {"id": "H1", "face": "door", "type": "circle", "diameter": 17, "u": u, "v": v,
                        "manualPlacement": placement}
                self.assertEqual(normalize([hole], keep_source=True)[0]["manualPlacement"], placement)
                with self.assertRaisesRegex(wb.Problem, "孔心与手动基点及距离不符"):
                    normalize([{**hole, "u": u + .01}], keep_source=True)

    def test_local_hole_review_shows_two_decimals_and_keeps_the_original_draft(self):
        key, view, value = self.local_archive()
        circle = {"id": "H1", "face": "door", "type": "circle", "diameter": 1.4999999999999996,
                  "u": 350.0005000000001, "v": 34.999999999999886}
        slot = {"id": "H2", "face": "top", "type": "slot", "width": 18.2359, "height": 8.0099,
                "u": 0, "v": -0.001}
        value["holes"] = [circle, slot]
        saved = self.project(key, "/draft", {**view["workingDraft"], "value": value})
        pending = self.project(key, "/generate", {"version": saved["version"]})
        self.assertEqual(pending["saveDecision"]["differences"], [
            {"label": "孔位 H1", "before": "未设置", "after": "左门板 · 圆孔 · Ø1.50 mm · U 350.00 / V 35.00"},
            {"label": "孔位 H2", "before": "未设置", "after": "顶板 · 长圆孔 · 18.24 × 8.01 mm · U 0.00 / V 0.00"},
        ])
        self.assertEqual(pending["workingDraft"]["value"]["holes"], [
            {**hole, "anchor": "left", "anchorV": "bottom"} for hole in value["holes"]
        ])
        self.assertEqual(pending["workingPreview"]["revision"], 1)

    def test_hole_review_preserves_a_change_smaller_than_its_display_precision(self):
        _, view, _ = self.local_archive()
        spec = view["source"]
        hole = {"id": "H1", "face": "door", "type": "circle", "diameter": 1.5, "u": 100.001, "v": 35}
        previous = {"assembly": [], "parameters": {"holes": [hole]}}
        proposal = {"assembly": [], "parameters": {"holes": [{**hole, "u": 100.002}]}}
        summary = "左门板 · 圆孔 · Ø1.50 mm · U 100.00 / V 35.00"
        self.assertEqual(wb.engineering_changes.differences(spec, spec, previous, proposal, round_hole_measurements=True), [
            {"label": "孔位 H1", "before": summary, "after": summary + " · 原始值有变动"},
        ])
        self.assertEqual(wb.engineering_changes.differences(spec, spec, previous, previous, round_hole_measurements=True), [])

    def test_local_changes_must_be_confirmed_against_the_exact_saved_draft(self):
        key, view, value = self.local_archive()
        value["dimensions"]["height"] = "700.0001"
        value["sheetStock"]["top"] = {"category": "galvanized", "grade": "SECC", "thickness": 1.8}
        saved = self.project(key, "/draft", {**view["workingDraft"], "value": value})
        pending = self.project(key, "/generate", {"version": saved["version"]})
        self.assertEqual(pending["workingPreview"]["revision"], 1)
        self.assertEqual(pending["workingDraft"], saved)
        review = pending["saveDecision"]
        self.assertEqual((review["state"], review["revision"]), ("confirm", 1))
        diff = {item["label"]: item for item in review["differences"]}
        self.assertEqual(set(diff), {"柜高", "顶板"})
        self.assertEqual(diff["柜高"]["after"], "700.0001 mm")
        self.assertIn("1.8 mm", diff["顶板"]["after"])

        value["dimensions"]["height"] = "725"
        saved = self.project(key, "/draft", {**saved, "value": value})
        self.denied(409, lambda: self.project(key, "/generate", {
            "version": saved["version"], "confirmation": review["confirmation"],
        }))
        pending = self.project(key, "/generate", {"version": saved["version"]})
        self.assertEqual(pending["workingPreview"]["revision"], 1)
        confirmed = {"version": saved["version"], "confirmation": pending["saveDecision"]["confirmation"]}
        queued = self.project(key, "/generate", confirmed)
        self.assertEqual(queued["workingPreview"]["revision"], 2)
        self.assertEqual(queued["workingPreview"]["state"], "queued")
        self.assertEqual(self.project(key, "/generate", confirmed)["workingPreview"]["revision"], 2)
        self.finish_cad(key, 2)
        archived = self.project(key)
        self.assertEqual(archived["activeRevision"], 2)
        self.assertEqual(archived["source"]["dimensions"]["height"], 725)
        self.assertEqual([item["revision"] for item in archived["previews"]], [2, 1])

    def test_drawings_match_full_standard_and_preserve_original_bytes(self):
        legacy = self.exchange.parent / "legacy"
        self.server.cad_drawing_root = legacy
        metadata = legacy / "addons/nodo_draw/data"
        rules = legacy / ".nodo-draw/engineering/ae-cabinet"
        reference = self.exchange / "reference/double"
        for folder in (metadata, rules, reference):
            folder.mkdir(parents=True)
        (metadata / "reference_cabinets.json").write_text(json.dumps({
            "double": {"label": "双开门原图", "dimensions": {"width": 1000, "height": 700, "depth": 300},
                       "sheet_count": 1},
        }), encoding="utf-8")
        stock = wb.engineering_stock
        (rules / "sheet-rules.json").write_text(json.dumps({
            "parts": {key: {"default": rule[2]} for key, rule in stock.BOARDS.items()},
        }), encoding="utf-8")
        (rules / "materials.json").write_text(json.dumps({
            "groups": stock.DEFAULT_CATEGORIES, "sourceFinish": {"wrap": "RAL7035"},
        }), encoding="utf-8")
        original = b"AC1032 original drawing"
        (reference / "basis_01.dwg").write_bytes(original)
        (reference / "basis_01.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>', encoding="utf-8")
        (reference / "index.json").write_text(json.dumps([{
            "key": "basis_01", "name": "总装", "category": "assembly", "filename": "AE00-总装.dwg",
            "sha256": hashlib.sha256(original).hexdigest(),
        }]), encoding="utf-8")

        key, view, value = self.local_archive()
        v1 = "/previews/1/drawings"
        self.assertEqual(self.project(key, v1)["state"], "idle")
        self.assertEqual(len(self.project(key, v1)["base"]["sheets"]), 1)

        value["sheetStock"] = {"body": {"category": "cold_rolled", "thickness": 1.5},
                               "wrap": {"category": "cold_rolled", "thickness": 1.5, "finish": "RAL7035"}}
        saved = self.project(key, "/draft", {**view["workingDraft"], "value": value})
        review = self.project(key, "/generate", {"version": saved["version"]})["saveDecision"]
        self.project(key, "/generate", {"version": saved["version"], "confirmation": review["confirmation"]})
        self.finish_cad(key, 2)
        self.assertEqual(self.project(key)["activeRevision"], 2)
        v2 = "/previews/2/drawings"
        result = self.project(key, v2, {})
        self.assertEqual(result["state"], "reference")
        self.assertFalse(result["canGenerate"])
        self.assertEqual(result["versions"], [
            {"revision": 2, "current": True, "state": "reference", "sheetCount": 1,
             "hasTakeoff": False, "archivedAt": None},
            {"revision": 1, "current": False, "state": "idle", "sheetCount": 0,
             "hasTakeoff": False, "archivedAt": None},
        ])
        self.assertEqual(self.db.execute("SELECT count(*) FROM engineering_drawing_jobs").fetchone()[0], 0)
        self.denied(409, lambda: self.project(key, v1, {}))
        original_url = self.origin + result["sheets"][0]["dwg"]
        with urlopen(original_url, timeout=3) as downloaded:
            self.assertEqual(downloaded.read(), original)
            name = unquote(downloaded.headers["Content-Disposition"])
            self.assertTrue(name.endswith("配电柜结构核对_V02_基础原图_AE00-总装.dwg"), name)
        (reference / "basis_01.dwg").write_bytes(b"wrong original")
        self.denied(404, lambda: urlopen(original_url, timeout=3))
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, v2))

    @unittest.skipUnless(os.name == "nt", "Windows 状态文件占用回归")
    def test_drawing_status_publish_retries_an_open_file(self):
        status = self.exchange / "status.json"
        status.write_text('{"state":"running"}', encoding="utf-8")
        replace = os.replace
        attempts = []

        def replace_when_available(source, destination):
            attempts.append(destination)
            if len(attempts) == 1:
                raise PermissionError("status file is being read")
            replace(source, destination)

        with patch.object(os, "replace", side_effect=replace_when_available):
            engineering_draw_cad.publish(status, {"state": "done"})
        self.assertEqual(attempts, [status, status])
        self.assertEqual(json.loads(status.read_text(encoding="utf-8")), {"state": "done"})

    def test_drawings_keep_failure_reason_and_scope_it_to_the_revision(self):
        key, _, _ = self.local_archive()
        token = uuid.uuid4().hex
        with self.db:
            self.db.execute(
                """INSERT INTO engineering_drawing_jobs (workspace,task_id,revision,token,model_hash,state)
                   VALUES (1,?,1,?,?,'queued')""", (key, token, "hash"),
            )
        folder = self.exchange / "brand-nodo-drawings" / token
        folder.mkdir(parents=True)
        (folder / "status.json").write_text(json.dumps({"state": "failed", "failure": "resources"}), encoding="utf-8")
        route = "/previews/1/drawings"
        failed = self.project(key, route)
        self.assertEqual(failed["state"], "failed")
        self.assertIn("DWG 转换器", failed["message"])
        self.assertEqual(failed["versions"][0]["state"], "failed")
        self.assertEqual(failed["downloads"], [])
        self.assertEqual(self.project(key, route)["message"], failed["message"])

    def test_drawings_require_hole_table_and_labels_to_match_the_archived_right_door(self):
        drawing = wb.engineering_drawings
        mesh = {"parts": [{"holes": [{"id": "H1", "worldCenter": [397.5, 0, 163]}]}]}
        expected = [{"id": "H1"}]
        labels = [{"category": "formed", "holeAnnotations": [{"id": "H1", "worldCenter": [397.5, 0, 163]}]},
                  {"category": "flat", "holes": [{"id": "H1", "flatX": 405.58, "flatY": 171.6}]}]
        coordinates = "孔号,世界X,世界Y,世界Z,展开X/mm,展开Y/mm\nH1,397.5,0,163,405.58,171.6\n"
        drawing.verify_hole_records(mesh, labels, coordinates.encode(), expected)
        with self.assertRaisesRegex(ValueError, "归档三维坐标"):
            drawing.verify_hole_records(mesh, labels, coordinates.replace("397.5", "202.5").encode(), expected)
        with self.assertRaisesRegex(ValueError, "展开图与孔位表"):
            drawing.verify_hole_records(mesh, labels, coordinates.replace("405.58", "212.82").encode(), expected)

    def test_right_takeoff_queues_the_native_geometry_against_the_unchanged_archive(self):
        data = self.local_project(model="AE-101", doorHinge="right")
        created = self.request("/model-projects", data)
        key = created["project"]["id"]
        self.project(key, "/generate", {"version": created["workingDraft"]["version"]})
        self.finish_cad(key, 1)
        self.assertEqual(self.project(key)["activeRevision"], 1)
        takeoff = wb.engineering_takeoff
        route = "/previews/1/takeoff"
        self.assertTrue(self.project(key, route)["canGenerate"])
        self.assertEqual(self.project(key, route, {})["state"], "queued")
        job = takeoff.lookup(self.db, key, 1, workspace=True)
        _, model_path = takeoff.source_paths(self.exchange, job)
        archived = wb.engineering_cabinet.mesh_bytes(self.db, key, 1, workspace=True)
        self.assertEqual(job["mesh_sha256"], hashlib.sha256(archived).hexdigest())
        right = json.loads(archived)
        native = json.loads(model_path.read_bytes())
        self.assertEqual((right["doorHinge"], native["doorHinge"]), ("right", "left"))
        self.assertEqual(right["parameters"], native["parameters"])
        door = next(part for part in native["parts"] if part["id"] == "door")
        self.assertEqual(door["group"], "door")
        self.assertEqual(door["vertices"], [[0, 0, 0], [1, 0, 0], [0, 1, 0]])
        self.assertEqual(door["triangles"], [[0, 1, 2]])
        self.assertEqual(door["bounds"], [[0, 0, 0], [1, 1, 0]])
        self.assertEqual(wb.engineering_cabinet.mesh_bytes(self.db, key, 1, workspace=True), archived)
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, route, {}))

    def test_right_flat_reflects_all_artwork_in_the_original_view_box(self):
        takeoff = wb.engineering_takeoff
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-15 -10 120 80"><path d="M20 0h5v5Z"/><line x1="22" x2="30"/></svg>'
        self.assertEqual(takeoff.flat_preview(svg, mirrored=False), svg.decode())
        result = ElementTree.fromstring(takeoff.flat_preview(svg, mirrored=True))
        self.assertEqual(result.get("viewBox"), "-15 -10 120 80")
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0].get("transform"), "matrix(-1 0 0 1 90 0)")
        self.assertEqual([item.tag for item in result[0]], [takeoff.SVG + "path", takeoff.SVG + "line"])
        self.assertEqual(result[0][0].get("d"), "M20 0h5v5Z")

    def test_only_the_owner_can_delete_a_standalone_project_and_its_artifacts(self):
        data = self.local_project()
        key = self.request("/model-projects", data)["project"]["id"]
        self.project(key, "/generate", {"version": 1})
        self.finish_cad(key, 1)
        self.assertEqual(self.project(key)["activeRevision"], 1)
        self.assertEqual(self.project(key, "/previews/1/takeoff", {})["state"], "queued")
        survivor = self.request("/model-projects", self.local_project())["project"]["id"]

        self.denied(404, lambda: self.project(key, "/delete"))
        self.server.engineering_user = "xu"
        self.denied(404, lambda: self.project(key, "/delete", {}))
        self.server.engineering_user = "zhou"
        self.assertEqual(self.project(key, "/delete", {}), {"deleted": True})
        self.assertEqual(self.project(key, "/delete", {}), {"deleted": True})
        self.assertEqual([item["id"] for item in self.request("/model-projects")["local"]], [survivor])
        self.assertEqual(self.project(survivor)["workingDraft"]["version"], 1)
        for table in (wb.engineering_cabinet.WORKSPACE_PREVIEWS, wb.engineering_takeoff.WORKSPACE_TAKEOFFS):
            self.assertIsNone(self.db.execute(f"SELECT 1 FROM {table} WHERE task_id=?", (key,)).fetchone())
        for route in ("", "/previews/1/mesh", "/previews/1/takeoff"):
            self.denied(404, lambda: self.project(key, route))
        self.denied(404, lambda: self.project(key, "/draft", {"version": 1, "value": None}))
        self.denied(409, lambda: self.request("/model-projects", data))

    def test_sales_task_and_its_private_working_copy_cannot_be_deleted(self):
        saved = self.project(self.task, "/draft", self.draft())
        private = self.db.execute(
            "SELECT id FROM engineering_model_projects WHERE sales_task=?", (self.task,),
        ).fetchone()[0]
        self.denied(404, lambda: self.project(self.task, "/delete", {}))
        self.denied(404, lambda: self.project(private, "/delete", {}))
        self.assertEqual(self.project(self.task)["workingDraft"], saved)
        self.assertEqual(self.request("/model-projects")["sales"][0]["id"], self.task)


if __name__ == "__main__":
    unittest.main()
