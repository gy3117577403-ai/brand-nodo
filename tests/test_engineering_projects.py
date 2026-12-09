import json
import tempfile
import threading
import time
import unittest
import uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from engineering_handoff_fixture import QUOTE, quotation, wb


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

    def finish_cad(self, reference, revision, wrong=False):
        parent = self.db.execute(
            "SELECT id FROM engineering_model_projects WHERE id=? OR sales_task=?", (reference, reference),
        ).fetchone()[0]
        row = next(item for item in wb.engineering_cabinet.previews(self.db, parent, workspace=True)
                   if item["revision"] == revision)
        payload = json.loads(row["payload"])
        configuration = payload["parameters"]
        request_dir = self.exchange / row["token"]
        self.assertEqual(json.loads((request_dir / "request.json").read_text(encoding="utf-8")), payload)
        run = "run-" + "4" * 32
        (request_dir / run).mkdir()
        boards = wb.engineering_stock.rows(configuration["materials"], configuration["thickness"], {}, double=True)
        mapping = {"door": ("door", "door_right"), "brace": ("brace_left", "brace_right", "brace_left_right", "brace_right_right")}
        parts = [{"id": key, "thickness": stock["thickness"], "vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]],
                  "triangles": [[0, 1, 2]]} for stock in boards for key in mapping.get(stock["key"], (stock["key"],))]
        if wrong:
            parts[0]["thickness"] = 99
        output = {"parameters": configuration, "parts": parts,
                  "dimensions": {axis: configuration[axis] for axis in ("width", "height", "depth")}}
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
        self.assertEqual(self.request(f"/{self.task}/cabinet")["previews"], [])
        self.server.role = "sales"
        self.denied(403, lambda: self.project(self.task, f"/previews/{key}/mesh"))
        self.server.role = "engineering"
        pending = self.request(f"/{self.task}/changes", {"draftVersion": saved["version"]})
        self.assertEqual(pending["task"]["change"]["state"], "pending")
        self.assertEqual(pending["task"]["change"]["differences"][0]["after"], "720 mm")
        self.assertIsNone(self.project(self.task)["workingDraft"]["value"])
        self.assertEqual(wb.documents(self.db, QUOTE)["lines"][0]["fields"]["height"], "801")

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


if __name__ == "__main__":
    unittest.main()
