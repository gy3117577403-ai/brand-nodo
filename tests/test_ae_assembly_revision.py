"""Reissue only a local, archived first-edition A3 set. No worker or HTTP server."""

import gzip
import json
import unittest
import uuid
from unittest.mock import Mock, patch

from selection_fixture import wb
import engineering_cabinet as cabinet
import engineering_drawings as drawings
import engineering_projects as projects
from workspace_common import Problem, encoded


class AssemblyRevisionTest(unittest.TestCase):
    def setUp(self):
        self.db = db = wb.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("PRAGMA temp_store=MEMORY")
        with patch.object(wb, "connect", return_value=db), patch.object(type(db), "close"):
            wb.init(Mock())
        self.project = projects.create(db, wb.COMPANY, "owner", dict(
            id=str(uuid.uuid4()), name="AE 单门核对", model="AE-101", doorHinge="left",
            dimensions=dict(width="400", height="570", depth="250"), material="SPCC", thickness="1.5"))
        self.generate()
        # Historical archived inputs may include information no longer emitted by today's catalogue.
        payload = json.loads(self.previews()[0]["payload"])
        hole = dict(id="H1", face="door", type="circle", diameter=10, u=108, v=123)
        payload["parameters"].update(holes=[hole], archivedRule="R1")
        payload["materialBom"]["archiveNote"] = "原版清单"
        self.frozen = encoded(payload)
        mesh = b'{"parts":[],"faces":[{"id":"door","width":395,"height":564}]}'
        db.execute("""UPDATE engineering_project_previews SET state='ready',payload=?,mesh=?
                      WHERE task_id=? AND revision=1""", (self.frozen, gzip.compress(mesh), self.project))
        self.sheets = [
            dict(key="d1", name="总装图", category="assembly", paper="A3", scale="1:6", code="AE00.400.570.250"),
            dict(key="d14", name="箱体焊接图", category="weld", paper="A3", scale="1:6", code="AE01.400.570.250"),
            dict(key="d15", name="门板焊接图", category="weld", paper="A3", scale="1:8", code="AE04.400.570"),
            dict(key="d2", name="顶板零件图", category="formed", paper="A3", scale="1:3", code="AE01.400.250.02"),
            dict(key="d3", name="底板", category="formed"),
        ]
        db.execute("""INSERT INTO engineering_drawing_jobs
                      (workspace,task_id,revision,token,model_hash,state,manifest,archived_at)
                      VALUES(1,?,1,'old',?,'ready',?,'saved')""",
                   (self.project, drawings.digest(mesh), encoded(self.sheets)))
        assets = ["sheets.pdf"] + [s["key"] + ext for s in self.sheets[:4] for ext in (".pdf", ".dwg")]
        db.executemany("INSERT INTO engineering_drawing_files VALUES('old',?,?,?)",
                       [(asset, asset, asset.encode()) for asset in assets])
        projects.clear_draft(db, self.row())
        self.draft = projects.initial_draft(cabinet.preview_summary(self.previews()[0]))
        self.draft["holes"] = [hole]
        self.save()
        db.commit()

    def row(self):
        return projects.find(self.db, wb.COMPANY, "owner", self.project)[0]

    def previews(self):
        return cabinet.previews(self.db, self.project, workspace=True)

    def save(self):
        row = self.row()
        projects.save_draft(self.db, row, None, dict(version=row["draft_version"], value=self.draft,
                                                    base=dict(taskVersion=None, revision=1)))

    def generate(self, confirmation=None):
        row = self.row()
        with patch.object(cabinet.cad_runtime, "problem", return_value=""), \
                patch.object(cabinet, "worker_state", return_value="online"):
            return projects.generate(self.db, row, None, row["draft_version"], None, wb.standard_parts,
                                     confirmation=confirmation)

    def test_confirmed_reissue_preserves_archive_and_uses_original_inputs_once(self):
        saved = dict(self.row())
        review = self.generate()
        self.assertEqual(review["state"], "confirm")
        self.assertEqual([e["label"] for e in review["differences"]], ["总装图版式"])
        self.assertIn("沿用原装配", review["differences"][0]["after"])
        self.assertEqual(dict(self.row()), saved)
        self.assertEqual(len(self.previews()), 1)
        self.generate(review["confirmation"])
        self.generate(review["confirmation"])
        self.assertEqual([(p["revision"], p["state"]) for p in self.previews()], [(2, "queued"), (1, "ready")])
        second, first = self.previews()
        self.assertEqual(first["payload"], self.frozen)
        expected = json.loads(self.frozen)
        expected.update(draftVersion=saved["draft_version"], source_version=str(saved["draft_version"]))
        expected["parameters"]["revision"] = "V02"
        self.assertEqual(json.loads(second["payload"]), expected)
        self.assertEqual(drawings.lookup(self.db, self.project, 1, True)["manifest"], encoded(self.sheets))
        self.assertIsNone(drawings.lookup(self.db, self.project, 2, True))

    def test_no_offer_for_other_archives_or_missing_tables(self):
        for sql in (
                "UPDATE engineering_drawing_jobs SET workspace=0",
                "UPDATE engineering_drawing_jobs SET state='queued'",
                "UPDATE engineering_drawing_jobs SET revision=2",
                "UPDATE engineering_drawing_jobs SET model_hash='wrong'",
                "UPDATE engineering_drawing_jobs SET manifest='[]'",
                "UPDATE engineering_drawing_jobs SET manifest='broken'",
                "DELETE FROM engineering_drawing_files WHERE asset='d15.pdf'",
                "DROP TABLE engineering_drawing_files",
                "DROP TABLE engineering_drawing_jobs"):
            with self.subTest(sql=sql):
                self.db.execute("SAVEPOINT old")
                self.db.execute(sql)
                self.assertEqual(self.generate(), dict(state="unchanged", revision=1))
                self.db.execute("ROLLBACK TO old")
                self.db.execute("RELEASE old")

    def test_only_matching_unmarked_a3_sheets_in_a_local_project_qualify(self):
        row, active, original = self.row(), self.previews()[0], json.loads(self.frozen)
        self.assertIsNone(drawings.prior_assembly_job(self.db, dict(row, sales_task="handoff"), active, original))
        for change in [dict(width=401), dict(configuration=dict(kind="double", version=2))]:
            payload = dict(original, parameters=dict(original["parameters"], **change))
            self.assertIsNone(drawings.prior_assembly_job(self.db, row, active, payload))
        for change in [dict(assemblyEdition=2), dict(name="旧总装"), dict(paper="A2"), dict(key="d2")]:
            manifest = [dict(self.sheets[0], **change), *self.sheets[1:]]
            self.db.execute("UPDATE engineering_drawing_jobs SET manifest=?", (encoded(manifest),))
            self.assertIsNone(drawings.prior_assembly_job(self.db, row, active, original))

    def test_stale_review_is_rejected_and_real_edits_follow_normal_confirmation(self):
        token = self.generate()["confirmation"]
        self.draft["reason"] = "重新核对"
        self.save()
        with self.assertRaises(Problem) as error:
            self.generate(token)
        self.assertEqual(error.exception.status, 409)
        new = self.generate()["confirmation"]
        self.db.execute("UPDATE engineering_drawing_jobs SET state='failed'")
        with self.assertRaises(Problem) as error:
            self.generate(new)
        self.assertEqual(error.exception.status, 409)
        self.assertIsNotNone(self.row()["draft"])
        self.db.execute("UPDATE engineering_drawing_jobs SET state='ready'")
        self.draft["dimensions"]["height"] = "580"
        self.save()
        review = self.generate()
        self.assertEqual([item["label"] for item in review["differences"]], ["柜高"])
        self.generate(review["confirmation"])
        self.assertEqual(json.loads(self.previews()[0]["payload"])["parameters"]["height"], 580)
