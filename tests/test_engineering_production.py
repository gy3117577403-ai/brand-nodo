"""Integration of revision-scoped production sheets with the actual SQLite schema."""
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from uuid import uuid4

from engineering_handoff_fixture import CONCLUSION, QUOTE, REQUIREMENT, quotation, wb
import engineering_production as production
from production_edits import FIELDS
from workspace_common import Problem, encoded


DIMENSIONS = dict(width=530, height=725, depth=260)
PLATES = {"top": "顶板", "wrap": "围板", "bottom": "底板"}


def flat():
    vertices = [(0, 0), (527, 0), (527, 282), (0, 282), (0, 0)]
    header = "0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n"
    lines = [f"0\nLINE\n8\nCUT\n10\n{x}\n20\n{y}\n11\n{u}\n21\n{v}\n"
             for (x, y), (u, v) in zip(vertices, vertices[1:])]
    return (header + "".join(lines) + "0\nENDSEC\n0\nEOF\n").encode()


def action(view, name="save"):
    return dict(version=view["version"], source=view["source"], action=name)


def editable(view, kind):
    form = view["book"][kind]
    rows = [dict({k: r[k] for k in FIELDS[kind]}, key=r["key"], manualQty="qty" in r["manual"])
            for r in form["rows"]]
    return dict(action(view), kind=kind, rows=rows, order=form["order"], units=view["units"])


def rows(view, kind="parts"):
    return {r["key"]: r for r in view["book"][kind]["rows"]}


class EngineeringProductionTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "production.sqlite3"
        wb.init(self.path)
        self.db = wb.connect(self.path)
        self.addCleanup(self.db.close)
        self.project = self.create()
        self.digest = self.archive(self.project)

    def create(self, member="zhou"):
        with self.db:
            return wb.engineering_projects.create(self.db, wb.COMPANY, member, dict(
                id=str(uuid4()), name="生产清单测试", model="AE-101", doorHinge="left", material="SPCC",
                dimensions=DIMENSIONS, thickness="1.5"))

    def archive(self, key, revision=3, workspace=True, dims=DIMENSIONS, units=1):
        table = production.cabinet.preview_table(workspace, False)
        config = dict(kind="single", templateId="AE-SINGLE-02") if workspace else dict(kind="double", templateId="AE-DOUBLE-02")
        params = dict(dims, revision=f"V{revision:02}", configuration=config)
        parts = [dict(id=k, name=v, code="D-" + k, thickness=1.5, material=dict(category="cold_rolled"))
                 for k, v in PLATES.items()]
        mesh = encoded(dict(parameters=params, dimensions=dims, parts=parts)).encode()
        items = [dict(id=k, name="选件" + k, code=k, kind="auxiliary", perUnit=n, unit="件", specification="初始",
                      quantity=n * units, price=9876) for k, n in (("A", 2), ("B", 1), ("C", 3))]
        spec = dict(dims, model="AE-101" if workspace else "AE-202")
        payload = dict(parameters=params, quantity=units, materialBom=dict(
            revision=7, units=units, spec=spec, rows=items))
        with self.db:
            self.db.execute(f"INSERT INTO {table}(task_id,revision,token,payload,state,mesh,created) "
                            "VALUES (?,?,?,?,'ready',?,?)",
                            (key, revision, uuid4().hex, encoded(payload), gzip.compress(mesh), wb.engineering.timestamp()))
        return hashlib.sha256(mesh).hexdigest()

    def drawings(self, digest=None, bom=7):
        # A drawing job can finish after an initial list was saved against the same 3-D model.
        token = uuid4().hex
        files = [dict(key="d1", category="weld", name="箱体焊接图", code="BODY"),
                 dict(key="d2", category="formed", name="顶板零件图", code="D-top"),
                 dict(key="d3", category="flat", name="顶板展开图", code="D-top")]
        bill = [dict(key="cad/" + k, name=v, part=k, code="D-" + k, kind="自制", per=1, unit="件", material="冷轧板")
                for k, v in PLATES.items()]
        bill += [dict(key="item/" + k, name="选件" + k, code=k, kind="采购", spec="归档规格", per=n, unit="件")
                 for k, n in (("D", 4), ("B", 1), ("A", 5))]
        delivery = dict(hash=self.digest, revision="V03", bomRevision=bom, cabinet="AE-101", qty=1,
                        size=list(DIMENSIONS.values()), rows=bill)
        with self.db:
            self.db.execute("INSERT INTO engineering_drawing_jobs(workspace,task_id,revision,token,model_hash,state,manifest) "
                            "VALUES(1,?,3,?,?,'ready',?)", (self.project, token, digest or self.digest, encoded(files)))
            self.db.executemany("INSERT INTO engineering_drawing_files(token,asset,filename,content) VALUES(?,?,?,?)",
                                [(token, k, k, b) for k, b in (("revision.json", encoded(delivery).encode()), ("d3.dxf", flat()))])

    def read(self, data=None, *, db=None, key=None, member="zhou", workspace=True, revision=3, team=None, company=wb.COMPANY):
        return production.handle(db or self.db, company, member, team, key or self.project, revision, workspace, data)

    def denied(self, status, *args, **kwargs):
        with self.assertRaises(Problem) as caught:
            self.read(*args, **kwargs)
        self.assertEqual(status, caught.exception.status)

    def test_v03_reads_matching_model_drawing_and_takeoff(self):
        self.drawings()
        summary = dict(coating=dict(rows=[dict(key=k, area=.2) for k in PLATES]))
        with self.db:
            self.db.execute("INSERT INTO engineering_project_takeoffs "
                            "SELECT task_id,revision,token,?,'sheet','paint','ready','',created,?,NULL "
                            "FROM engineering_project_previews", (self.digest, encoded(summary)))
        view = self.read()
        self.assertEqual((0, 1, True), (view["version"], view["units"], view["editable"]))
        self.assertNotIn('"price"', encoded(view))
        self.assertEqual("530.725.260", view["book"]["cut"]["size"])
        self.assertEqual((282, 527), tuple(rows(view, "cut")["cad/top"][f] for f in ("length", "width")))
        self.assertEqual(5, rows(view)["item/A"]["qty"])
        body = rows(view, "spray")["weld/body"]
        self.assertEqual("BODY", body["code"])
        self.assertIsNone(body["unitArea"])
        self.assertIn("0.600", "".join(body["review"]))
        self.assertFalse(self.db.execute("SELECT 1 FROM engineering_project_production").fetchone())

    def test_mismatched_archives_never_substitute_another_revision(self):
        self.drawings(digest="0" * 64)
        with self.db:
            self.db.execute("INSERT INTO engineering_project_takeoffs "
                            "SELECT task_id,revision,token,'wrong','s','c','ready','',created,?,NULL "
                            "FROM engineering_project_previews", (encoded(dict(coating=dict(
                                rows=[dict(key=k, area=12.5) for k in PLATES]))),))
        view = self.read()
        self.assertIsNone(rows(view, "cut")["cad/top"]["width"])
        self.assertNotIn("37.500", encoded(view))
        self.assertEqual("", rows(view, "spray")["weld/body"]["code"])
        self.assertEqual(2, rows(view)["item/A"]["per"])
        with self.db:
            self.db.execute("DELETE FROM engineering_drawing_jobs")
        self.drawings(bom=6)
        self.assertNotIn("item/D", rows(self.read()))
        with self.db:
            payload = json.loads(self.db.execute("SELECT payload FROM engineering_project_previews").fetchone()[0])
            payload["materialBom"]["spec"]["height"] += 50
            self.db.execute("UPDATE engineering_project_previews SET payload=?", (encoded(payload),))
        self.assertEqual({}, rows(self.read()))
        with self.db:
            payload["parameters"]["revision"] = "V02"
            self.db.execute("UPDATE engineering_project_previews SET payload=?", (encoded(payload),))
        self.denied(409)

    def test_empty_or_incompatible_delivery_falls_back_to_this_cabinet_only(self):
        self.drawings()
        raw = self.db.execute("SELECT content FROM engineering_drawing_files WHERE asset='revision.json'").fetchone()[0]
        for value in (b"null", b"{", encoded(dict(json.loads(raw), rows=[])),
                      encoded(dict(json.loads(raw), cabinet="AE-202"))):
            with self.db:
                self.db.execute("UPDATE engineering_drawing_files SET content=? WHERE asset='revision.json'", (value,))
            view = self.read()
            self.assertEqual(2, rows(view)["item/A"]["qty"])
            self.assertNotIn("item/D", rows(view))
            self.assertTrue(view["issues"])
        payload = json.loads(self.db.execute("SELECT payload FROM engineering_project_previews").fetchone()[0])
        payload["doorHinge"] = "right"
        for model, hinge in (("AE-202", ""), ("AE-101", "left")):
            payload["materialBom"]["spec"].update(model=model, hinge=hinge)
            with self.db:
                self.db.execute("UPDATE engineering_project_previews SET payload=?", (encoded(payload),))
            self.assertNotIn("item/A", rows(self.read()))

    def test_retained_reuse_can_be_repaired_in_two_sheets_one_at_a_time(self):
        # A later archive corrects per-cabinet quantities in both operations.
        self.drawings()
        view = self.read()
        for k in ("parts", "cut"):
            patch = editable(view, k)
            patch.update(units=4)
            patch["rows"][0]["reuse"] = 4
            view = self.read(patch)
        with self.db:
            current = json.loads(self.db.execute(
                "SELECT content FROM engineering_drawing_files WHERE asset='revision.json'").fetchone()[0])
            for row in current["rows"]:
                row.update(per=.5)
            self.db.execute("UPDATE engineering_drawing_files SET content=? WHERE asset='revision.json'", (encoded(current),))
        updated = self.read(action(self.read(action(view, "preview")), "regenerate"))
        for kind in ("parts", "cut"):
            change = editable(updated, kind)
            self.assertEqual(4, change["rows"][0]["reuse"])
            self.assertIsNone(change["rows"][0]["qty"])
            change["rows"][0]["reuse"] = 1
            updated = self.read(change)
            self.assertEqual(1, updated["book"][kind]["rows"][0]["qty"])

    def test_edit_reuse_across_forms_reopen_and_originals(self):
        self.drawings()

        def originals():
            return [self.db.execute(f"SELECT * FROM {table}").fetchall() for table in
                    ("engineering_project_previews", "engineering_drawing_files", "engineering_model_projects")]

        before = originals()
        data = editable(self.read(), "cut")
        data.update(units=10, order="O-1")
        data["rows"][0].update(reuse=9, note="已有库存")
        view = self.read(data)
        self.assertEqual(1, view["version"])
        self.assertEqual(1, rows(view, "cut")["cad/top"]["qty"])
        self.assertEqual(10, rows(view, "spray")["weld/body"]["qty"])
        self.assertEqual(50, rows(view)["item/A"]["qty"])
        self.assertTrue(all(f["order"] == "O-1" and f["units"] == 10 and not f["author"]
                            for f in view["book"].values()))
        data = editable(view, "parts")
        self.denied(422, dict(data, units=8))  # Would make cut reuse larger than the new theoretical count.
        data["rows"][0].update(qty=7, manualQty=True)
        saved = self.read(data)
        self.assertEqual(7, rows(saved)["item/D"]["qty"])
        self.assertIn("qty", rows(saved)["item/D"]["manual"])
        other = wb.connect(self.path)
        try:
            self.assertEqual(saved, self.read(db=other))
        finally:
            other.close()
        self.assertEqual(before, originals())
        self.assertEqual([1, 2], [r[0] for r in self.db.execute(
            "SELECT version FROM engineering_project_production ORDER BY version")])

    def test_preview_then_rebase_preserves_edits_deletion_and_manual_line(self):
        data = editable(self.read(), "parts")
        data["rows"] = [r for r in data["rows"] if r["key"] != "item/B"]
        for row in data["rows"]:
            row["note"] = "手改" + row["code"]
        manual = "manual/" + uuid4().hex
        data["rows"].append(dict(data["rows"][0], key=manual, name="临时备件", code="M", per=4))
        old = self.read(data)
        self.drawings()
        stale = self.read()
        self.assertTrue(stale["stale"])
        self.assertEqual(old["book"], stale["book"])
        self.denied(409, editable(old, "parts"))
        preview = self.read(action(stale, "preview"))
        self.assertEqual(stale, self.read())  # Preview did not write or increment the version.
        self.assertNotEqual(old["source"], preview["source"])
        self.assertIn("保持删除", "".join(preview["differences"]))
        self.denied(409, action(old, "regenerate"))
        refreshed = self.read(action(preview, "regenerate"))
        self.assertFalse(refreshed["stale"])
        self.assertEqual(preview["book"], refreshed["book"])
        selected = rows(refreshed)
        self.assertEqual({"item/A", "item/D", manual}, set(selected))
        self.assertEqual(("手改A", 5, "归档规格"), tuple(selected["item/A"][k] for k in ("note", "per", "spec")))
        held, = refreshed["held"]["parts"]
        self.assertIn("来源行已移除", "".join(held["review"]))
        self.assertEqual(("item/C", "手改C"), (held["key"], held["note"]))
        self.assertEqual(4, selected[manual]["qty"])
        self.assertEqual(["item/B"], refreshed["deleted"]["parts"])
        self.assertEqual(refreshed["book"], self.read()["book"])
        self.assertEqual(refreshed["held"], self.read(editable(refreshed, "parts"))["held"])

    def test_only_one_concurrent_save_can_append(self):
        data = action(self.read())
        gate = Barrier(2, timeout=10)

        def save(_):
            db = wb.connect(self.path)
            try:
                gate.wait()
                return self.read(data, db=db)["version"]
            except Problem as exc:
                return exc.status
            finally:
                db.close()

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual([1, 409], pool.map(save, range(2)))
        self.denied(409, data)
        self.assertEqual(1, self.read()["version"])

    def test_permissions_history_cascade_and_stale_source(self):
        other = self.create("xu")
        self.archive(other)
        self.archive(self.project, 2)
        self.assertFalse(self.read(revision=2)["editable"])
        view = self.read()
        data = action(view)
        self.denied(409, data, revision=2)
        self.denied(404, revision=4)
        self.denied(404, key=other)
        self.denied(404, data, key=other)
        self.denied(404, member="xu")
        self.denied(404, company="not-this-company")
        self.denied(404, workspace=False)
        self.denied(409, dict(data, source="wrong"))
        self.denied(400, dict(data, author="another"))
        form = editable(view, "parts")
        form["rows"][0]["price"] = 10
        self.denied(422, form)
        self.read(data)
        self.assertEqual(0, self.read(revision=2)["version"])
        other_scope = dict(member="xu", key=other)
        self.read(action(self.read(**other_scope)), **other_scope)
        with self.db:
            wb.engineering_projects.delete_local(self.db, wb.COMPANY, "zhou", self.project)
        self.denied(404)
        self.assertEqual([other], [r[0] for r in self.db.execute("SELECT task_id FROM engineering_project_production")])
        self.assertEqual(1, self.read(member="xu", key=other)["version"])

    def test_identical_cabinets_do_not_share_save_tokens_or_history(self):
        other = self.create()
        self.assertEqual(self.digest, self.archive(other))
        view = self.read()
        self.assertEqual(view["book"], self.read(key=other)["book"])
        change = editable(view, "parts")
        change["rows"][0]["note"] = "仅本工程"
        self.denied(409, change, key=other)
        self.denied(409, action(view, "regenerate"), key=other)
        saved = self.read(change)
        self.archive(self.project, 4)
        historical = self.read()
        self.assertFalse(historical["editable"])
        self.assertEqual(saved["book"], historical["book"])
        self.denied(409, action(historical))
        for current in (self.read(revision=4), self.read(key=other)):
            self.assertTrue(current["editable"])
            self.assertEqual(0, current["version"])
            self.assertEqual("", rows(current)["item/A"]["note"])

    def test_invalid_edits_are_rejected_without_writing_partial_rows(self):
        view = self.read()
        for units in (False, 0, -1, 1.5, 1_000_000):
            with self.subTest(units=units):
                self.denied(422, dict(editable(view, "parts"), units=units))
        for patch in (dict(per=True), dict(per=float("inf")), dict(reuse=-1), dict(reuse=3),
                      dict(manualQty=True, qty=float("nan")), dict(manualQty=True, qty=-1),
                      dict(author="伪造"), dict(key="item/unknown"), dict(name=" ")):
            with self.subTest(patch=patch):
                data = editable(view, "parts")
                data["rows"][0].update(patch)
                self.denied(422, data)
        data = editable(view, "parts")
        data["rows"].append(data["rows"][0])
        self.denied(422, data)
        self.assertEqual(view, self.read())

    def test_assigned_sales_task_signs_only_after_completion_and_then_locks(self):
        with self.db:
            doc = quotation(self.db)
            line = doc["lines"][0]
            wb.engineering.send(self.db, wb.COMPANY, doc, line, dict(
                revision=line["revision"], fileId=line["files"][-1]["id"], note=REQUIREMENT),
                wb.standard_parts(line["fields"]))
            task = wb.engineering.latest(self.db, QUOTE, line["key"])
            wb.engineering.act(self.db, task, "claim", "zhou", {"version": task["version"]})
            packet = wb.engineering.configuration_packet(task)
            packet.update(cabinetRevision=3)
            self.db.execute("UPDATE engineering_tasks SET effective_packet=? WHERE id=?", (encoded(packet), task["id"]))
        scope = dict(key=task["id"], workspace=False)
        dims = wb.engineering_cabinet.cabinet_specs(None, packet["specs"])["dimensions"]
        count = int(packet["specs"]["quantity"])
        self.archive(**scope, dims=dims, units=count)
        self.archive(**scope, revision=2, dims=dims, units=count)
        self.denied(404, member="xu", **scope)
        self.denied(404, team="other-team", **scope)
        self.denied(404, key=task["id"], workspace=True)
        current = self.read(**scope)
        self.assertTrue(current["editable"])
        self.assertEqual("", current["book"]["spray"]["author"])
        self.assertIn(packet["specs"]["color"], current["book"]["spray"]["rows"][0]["finish"])
        saved = self.read(action(current), **scope)
        with self.db:
            task = wb.engineering.latest(self.db, QUOTE, line["key"])
            wb.engineering.act(self.db, task, "complete", "zhou", dict(version=task["version"], note=CONCLUSION))
        done = self.read(**scope)
        self.assertFalse(done["editable"])
        self.assertEqual(saved["version"], done["version"])
        self.assertTrue(all(r["author"] == "周临" for r in done["book"].values()))
        self.assertFalse(self.read(revision=2, **scope)["book"]["parts"]["author"])
        self.denied(409, action(done), **scope)
        self.denied(404, member="xu", **scope)


if __name__ == "__main__":
    unittest.main()
