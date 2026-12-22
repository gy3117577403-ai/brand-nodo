import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from selection_fixture import fixture, QUOTE, KEYS, wb


class SelectionTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.path = Path(self.folder.name) / "selection.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        header, files = fixture()
        self.pdf = files["p"]
        with self.db:
            self.doc = wb.register(self.db, header, files)

    def tearDown(self):
        self.db.close()
        self.folder.cleanup()

    def put(self, index, status="confirmed", revision=0, reason="", **overrides):
        l = self.doc["lines"][index]
        fields = {**l["fields"], "kind": "sheet", **overrides}
        with self.db:
            return wb.save_line(
                self.db,
                QUOTE,
                l["key"],
                {"status": status, "revision": revision, "fields": fields, "reason": reason},
            )

    def send(self, *pairs):
        with self.db:
            return wb.submit(
                self.db, QUOTE, {"lines": [{"key": KEYS[i], "revision": v} for i, v in pairs]}
            )

    def test_partial_and_retry(self):
        self.put(
            0, kind="cabinet", model="AE-202", width="1000", depth="300", height="807", finish="喷粉"
        )
        with self.assertRaises(wb.Problem):
            self.put(1, "missing", reason="待客户补充孔距")
        with self.db:
            self.db.execute("UPDATE lines SET status='missing',reason=? WHERE quote_id=? AND id=?",
                            ("旧报价待客户补充孔距", QUOTE, KEYS[1]))
        self.assertEqual(self.put(1, "draft")["lines"][1]["reason"], "旧报价待客户补充孔距")
        doc = self.send((0, 1))
        self.assertEqual([l["status"] for l in doc["lines"]], ["submitted", "missing", "draft"])
        self.assertEqual(self.send((0, 1))["lines"][0]["receipt"], doc["lines"][0]["receipt"])
        snapshot = wb.json.loads(self.db.execute("SELECT snapshot FROM costing").fetchone()[0])
        self.assertTrue(any(part["name"] == "MS821 大锁" for part in snapshot["standardParts"]))
        self.assertEqual(snapshot["line"]["files"][0]["revisionLabel"], "B2")
        self.assertEqual(
            self.db.execute(
                "SELECT content FROM files WHERE id=?", (snapshot["line"]["files"][0]["id"],)
            ).fetchone()[0],
            self.pdf,
        )
        with self.assertRaises(wb.Problem):
            self.put(0, "draft", revision=1)

    def test_atomicity_and_stale_edit(self):
        self.put(0)
        with self.assertRaises(wb.Problem):
            self.send((0, 1), (1, 0))
        self.assertEqual(self.db.execute("SELECT count(*) FROM costing").fetchone()[0], 0)
        with self.assertRaises(wb.Problem):
            self.put(0, revision=0)
        self.put(0, "draft", revision=1)
        with self.assertRaises(wb.Problem):
            self.send((0, 1))

    def test_rules_by_product_and_evidence(self):
        for invalid in [
            dict(kind="cabinet", model="AE-202"),
            dict(kind="sheet", thickness="0"),
            dict(kind="other", model="", requirements=""),
            dict(
                evidence={
                    "width": {
                        "file": self.doc["lines"][1]["files"][0]["id"],
                        "page": 1,
                        "x": 0.2,
                        "y": 0.5,
                    }
                }
            ),
        ]:
            with self.assertRaises(wb.Problem):
                self.put(0, **invalid)
        self.put(2, kind="other", model="支架")
        with self.assertRaises(wb.Problem):
            self.put(1, "missing", reason="")

    def test_original_supplement(self):
        fid = self.doc["lines"][0]["files"][0]["id"]
        self.put(0, evidence={"width": {"file": fid, "page": 2, "x": 0.3, "y": 0.4}})
        payload = {"revision": 1, "revisionLabel": "C3", "files": [{"part": "x", "name": "补图.pdf"}]}
        with self.db:
            doc = wb.add_originals(self.db, QUOTE, KEYS[0], payload, {"x": self.pdf})
        self.assertEqual(doc["lines"][0]["status"], "draft")
        self.assertEqual([f["revisionLabel"] for f in doc["lines"][0]["files"]], ["B2", "C3"])
        self.assertFalse(doc["lines"][0]["fields"]["evidence"])
        with self.assertRaises(wb.Problem), self.db:
            wb.add_originals(self.db, QUOTE, KEYS[0], payload, {"x": self.pdf})

    def test_cabinet_thresholds(self):
        def parts(model, height):
            return {
                p["code"]: p["perUnit"]
                for p in wb.standard_parts({"kind": "cabinet", "model": model, "height": height})
            }

        self.assertIn("30102000002", parts("AE-202", 800))
        self.assertNotIn("30104000002", parts("AE-202", 800))
        self.assertEqual(parts("AE-101", 605)["30102000002"], 1)
        self.assertEqual(parts("AE-101", 606)["30102000002"], 2)
        self.assertEqual(parts("AE-202", 605)["30102000002"], 2)
        self.assertEqual(parts("AE-202", 806)["30102000002"], 2)
        self.assertIn("30199000155", parts("AE-202", 807))
        self.assertIn("30199000156", parts("AE-202", 807))
        self.assertEqual(parts("AE-202", 801)["30209000001"], 6)
        self.assertEqual(parts("AE-101", 801)["30209000001"], 3)
        self.assertNotIn("30315000020", parts("AE-101", 999))
        self.assertEqual(parts("AE-101", 1000)["30315000020"], 2)
        self.assertNotIn("30315000020", parts("AE-202", 1100))
        self.assertNotIn("FJ.AE.DHJQB.50", parts("AE-101", 999))
        self.assertEqual(parts("AE-101", 1000)["FJ.AE.DHJQB.50"], 2)
        self.assertNotIn("FJ.AE.DHJQB.50", parts("AE-202", 1100))
        self.assertEqual(parts("AE-101", 1001)["30315000020"], 2)
        self.assertFalse(parts("其他", 900))

    def test_master_ids_and_workspace(self):
        header, files = fixture()
        with self.db:
            same = wb.register(self.db, header, files)
        self.assertEqual(same["lines"][0]["files"][0]["id"], self.doc["lines"][0]["files"][0]["id"])
        header["id"] = str(uuid.uuid4())
        header["project"] = {"id": "P-2", "name": "客户项目"}
        header["originInquiryId"] = "XJ-00001"
        header["lines"][0]["originLineKey"] = KEYS[1]
        with self.db:
            second = wb.register(self.db, header, files)
        self.assertNotEqual(second["code"], self.doc["code"])
        self.assertEqual(second["project"]["id"], "P-2")
        self.assertEqual(second["lines"][0]["originLineKey"], KEYS[1])
        for change in [{"kind": "inquiry"}, {"companyId": "other"}, {"ownerId": "other"}]:
            with self.assertRaises(wb.Problem), self.db:
                wb.register(self.db, {**header, **change}, {})
        with self.assertRaises(wb.Problem), self.db:
            wb.save_line(self.db, QUOTE, str(uuid.uuid4()), {})

    def test_two_concurrent_deliveries(self):
        self.put(0)

        def deliver(_):
            db = wb.connect(self.path)
            try:
                with db:
                    db.execute("BEGIN IMMEDIATE")
                    return wb.submit(db, QUOTE, {"lines": [{"key": KEYS[0], "revision": 1}]})["lines"][
                        0
                    ]["receipt"]
            finally:
                db.close()

        with ThreadPoolExecutor(2) as pool:
            ids = list(pool.map(deliver, range(2)))
        self.assertEqual(ids[0], ids[1])
        self.assertEqual(self.db.execute("SELECT count(*) FROM costing").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
