import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from engineering_handoff_fixture import KEYS, QUOTE, REQUIREMENT, drawing, quotation, wb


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

    def finish_worker(self, item, *, height=801, fails=False):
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
        self.write_json(folder / run / "mesh.json", {
            "dimensions": {"width": 1000, "depth": 300, "height": height},
            "parts": [{"vertices": [[0, 0, 0], [1, 0, 0], [0, 0, 1]], "triangles": [[0, 1, 2]]}],
        })
        self.write_json(folder / "status.json", {"state": "done", "run": run, "files": {"mesh": "mesh.json"}})

    def generate(self, revision=0, height=801):
        return self.cabinet(data={"revision": revision, "dimensions": {"width": 1000, "depth": 300, "height": height}})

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


if __name__ == "__main__":
    unittest.main()
