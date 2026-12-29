"""Reissue only eligible local A3 and AZ-01 archives. No worker or HTTP server."""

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

    def save(self, revision=1):
        row = self.row()
        projects.save_draft(self.db, row, None, dict(version=row["draft_version"], value=self.draft,
                                                    base=dict(taskVersion=None, revision=revision)))

    def generate(self, confirmation=None):
        row = self.row()
        with patch.object(cabinet.cad_runtime, "problem", return_value=""), \
                patch.object(cabinet, "worker_state", return_value="online"):
            return projects.generate(self.db, row, None, row["draft_version"], None, wb.standard_parts,
                                     confirmation=confirmation)

    def archive_installation(self, revision):
        """Stand in for CAD completing the requested revision, leaving prior archives in place."""
        if revision == 2:
            review = self.generate()
            self.generate(review["confirmation"])
        page = dict(key="e17", category="installation", name="整柜装配图", code="AZ-01")
        assets = ["e17.dwg", "e17.svg"]
        if revision == 3:
            page.update(installationEdition=1, paper="A3")
            assets.append("e17.pdf")
        sheets = [dict(self.sheets[0], assemblyEdition=2), *self.sheets[1:], page]
        token = f"job{revision}"
        self.db.execute("""UPDATE engineering_project_previews SET state='ready',
                           mesh=(SELECT mesh FROM engineering_project_previews WHERE revision=1)
                           WHERE revision=?""", (revision,))
        self.db.execute("""INSERT INTO engineering_drawing_jobs
                           (workspace,task_id,revision,token,model_hash,state,manifest,archived_at)
                           SELECT workspace,task_id,?,?,model_hash,'ready',?,'saved'
                           FROM engineering_drawing_jobs WHERE token='old'""", (revision, token, encoded(sheets)))
        self.db.execute("""INSERT INTO engineering_drawing_files
                           SELECT ?,asset,filename,content FROM engineering_drawing_files WHERE token='old'""", (token,))
        self.db.executemany("INSERT INTO engineering_drawing_files VALUES(?,?,?,?)",
                            [(token, asset, asset, asset.encode()) for asset in assets])
        projects.clear_draft(self.db, self.row())
        self.save(revision)
        return sheets

    def test_installation_reissue_is_one_confirmed_change_without_model_edits(self):
        archived = self.archive_installation(2)
        saved = dict(self.row())
        original = [p["payload"] for p in self.previews()]
        review = self.generate()
        self.assertEqual((review["state"], review["revision"]), ("confirm", 2))
        self.assertEqual([d["label"] for d in review["differences"]], ["整柜装配图版式"])
        self.assertIn("AZ-01", review["differences"][0]["before"])
        self.assertIn("沿用原装配和孔位", review["differences"][0]["after"])
        self.assertEqual(dict(self.row()), saved)
        self.generate(review["confirmation"])
        self.generate(review["confirmation"])
        third, second, first = self.previews()
        self.assertEqual((third["revision"], third["state"]), (3, "queued"))
        self.assertEqual([second["payload"], first["payload"]], original)
        expected = json.loads(original[0])
        expected.update(draftVersion=saved["draft_version"], source_version=str(saved["draft_version"]))
        expected["parameters"]["revision"] = "V03"
        self.assertEqual(json.loads(third["payload"]), expected)
        self.assertEqual(drawings.lookup(self.db, self.project, 2, True)["manifest"], encoded(archived))
        self.archive_installation(3)
        self.assertEqual(self.generate(), dict(state="unchanged", revision=3))
        self.assertEqual(len(self.previews()), 3)

    def archived_field_source(self):
        """An old single-sheet bill, in a different part order to the CAD mesh."""
        self.archive_installation(2)
        self.generate(self.generate()["confirmation"])
        sheets = self.archive_installation(3)
        page = sheets[-1]
        page["scale"] = "1:5"
        old = json.loads(self.previews()[0]["payload"])
        old["materialBom"].update(
            spec=dict(width=400, height=570, depth=250, hinge="left", doors=1, model="AE-101"),
            lockPlan=[dict(id="body/lock", kind="MS813", holes=[])],
            hingePlan=dict(axis=dict(edge=9), levels=[60, 510], joint=dict(rule=dict(fixedCode="HINGE"))),
            structurePlan=dict(earthRule=dict(pitch=70), gauge=dict(mount=2.5),
                               panels=dict(brace=dict(first=42.5))),
            foamRule=dict(inset=17), doorBraceRule=dict(pitch=25))
        self.db.execute("UPDATE engineering_project_previews SET payload=? WHERE revision=3", (encoded(old),))
        self.db.execute("UPDATE engineering_drawing_jobs SET manifest=? WHERE token='job3'", (encoded(sheets),))
        rows = []
        for part, count, name in (
                ("wrap", 1, "wrap"), ("top", 1, "top"), ("bottom", 1, "bottom"), ("mount", 1, "mount"),
                ("stud", 2, "earth_"), ("door", 1, "door"), ("stud", 4, "stud_"), ("brace", 2, "brace"),
                ("tube", 2, "tube"), ("pin", 2, "pin"), (None, 2, "fixed"),
                (None, 1, "body/lock"), (None, 1, "foam/")):
            points = [dict(id=name+str(i) if count > 1 else name) for i in range(count)]
            rows.append(dict(no=f"{len(rows)+1:02}", part=part, points=points, per=count, total=3*count,
                             code="HINGE" if name == "fixed" else ""))
        numbers = [r["no"] for r in rows]
        hashes = {ext: drawings.digest(("e17."+ext).encode()) for ext in ("dwg", "svg", "pdf")}
        info = dict(page, hashes=hashes, roundtrip=True, plotRatio=5,
                    nos=numbers, hits=[dict(no=n) for n in numbers])
        self.bill = dict(hash=drawings.lookup(self.db, self.project, 3, True)["model_hash"], revision="V03",
                         bomRevision=old["materialBom"]["revision"], rows=rows, pages=[info])
        self.db.execute("INSERT INTO engineering_drawing_files VALUES('job3','revision.json','bill',?)",
                        (encoded(self.bill).encode(),))
        return old

    def test_field_assembly_reissues_only_the_layout_once(self):
        original = self.archived_field_source()
        def history():
            return list(self.db.execute("""SELECT revision,payload,mesh FROM engineering_project_previews
                                           WHERE task_id=? AND revision<=3 ORDER BY revision""", (self.project,)))

        saved = history()
        archive = dict(drawings.lookup(self.db, self.project, 3, True))
        review = self.generate()
        self.assertEqual([d["label"] for d in review["differences"]], ["整柜装配图版式"])
        self.assertIn("六组详图", review["differences"][0]["after"])
        self.generate(review["confirmation"])
        self.generate(review["confirmation"])
        new, *retained = self.previews()
        self.assertEqual((new["state"], new["revision"]), ("queued", 4))
        self.assertEqual(len(retained), 3)
        self.assertEqual(history(), saved)
        self.assertEqual(dict(drawings.lookup(self.db, self.project, 3, True)), archive)
        original["parameters"]["revision"] = "V04"
        original.update(draftVersion=self.row()["draft_version"], source_version=str(self.row()["draft_version"]))
        self.assertEqual(json.loads(new["payload"]), original)

    def archived_book(self, revision):
        """Finish a layout-only revision with the already approved AZ-01 page."""
        self.generate(self.generate()["confirmation"])
        sheets = self.archive_installation(revision)
        sheets[-1].update(installationEdition=2, paper="A3", scale="1:5")
        if revision == 5:
            sheets[0]["assemblyEdition"] = 3
            for sheet, scale in zip(sheets, ["1:5", "1:6", "1:3", "1:2.5"]):
                sheet["scale"] = scale
        bill = dict(self.bill, revision=f"V{revision:02}", pages=[dict(self.bill["pages"][0], installationEdition=2)])
        token = f"job{revision}"
        self.db.execute("UPDATE engineering_drawing_jobs SET manifest=? WHERE token=?", (encoded(sheets), token))
        assets = {"e17.pdf": b"e17.pdf", "revision.json": encoded(bill).encode()}
        assets.update({s["key"] + ".svg": b"<svg/>" for s in sheets[:4]})
        self.db.executemany("INSERT INTO engineering_drawing_files VALUES(?,?,?,?)",
                            [(token, asset, asset, body) for asset, body in assets.items()])
        return json.loads(self.previews()[0]["payload"])

    def test_adaptive_reissue_preserves_v04_assembly_and_is_only_offered_once(self):
        self.archived_field_source()
        original = self.archived_book(4)
        prior = drawings.lookup(self.db, self.project, 4, True)
        files = dict(self.db.execute("SELECT asset, content FROM engineering_drawing_files WHERE token='job4'"))
        request = dict(original, drawingProject="AE", previous=dict(
            revision=4, sheet=original["materialBom"], openings=original["parameters"]["holes"]))
        order = drawings._installation_order(self.db, prior, request)
        self.assertEqual(len(order), 15)
        self.assertEqual(order[:6], ["wrap", "top", "bottom", "mount", "earth_0", "earth_1"])
        review = self.generate()
        self.assertEqual((review["state"], review["revision"]), ("confirm", 4))
        self.assertEqual([d["label"] for d in review["differences"]], ["工程图版式"])
        for text in ("总装图", "箱体焊接图", "门板焊接图", "顶板零件图", "A3 横向自适应", "沿用原装配和孔位"):
            self.assertIn(text, review["differences"][0]["after"])
        current = self.archived_book(5)
        self.assertEqual(json.loads(self.previews()[1]["payload"]), original)
        original.update(draftVersion=current["draftVersion"], source_version=str(current["draftVersion"]))
        original["parameters"]["revision"] = "V05"
        self.assertEqual(current, original)
        self.assertEqual(self.generate(), dict(state="unchanged", revision=5))
        self.assertEqual(len(self.previews()), 5)
        self.assertEqual(drawings.lookup(self.db, self.project, 4, True), prior)
        self.assertEqual(dict(self.db.execute(
            "SELECT asset, content FROM engineering_drawing_files WHERE token='job4'")), files)

    def test_adaptive_reissue_cannot_mix_a3_or_az01_revisions(self):
        self.archived_field_source()
        self.archived_book(4)
        token = self.generate()["confirmation"]
        for sql, values in (
                ("DELETE FROM engineering_drawing_files WHERE token='job4' AND asset='d15.svg'", ()),
                ("DELETE FROM engineering_drawing_files WHERE token='job4' AND asset='d2.pdf'", ()),
                ("UPDATE engineering_drawing_files SET content=x'01' WHERE token='job4' AND asset='e17.pdf'", ()),
                ("UPDATE engineering_drawing_files SET content=? WHERE token='job4' AND asset='revision.json'",
                 (encoded(self.bill).encode(),)),
                ("UPDATE engineering_drawing_jobs SET manifest=replace(manifest,?,?) WHERE token='job4'",
                 ('"scale":"1:8"', '"scale":"1:3"')),
                ("UPDATE engineering_drawing_jobs SET manifest=replace(manifest,?,?) WHERE token='job4'",
                 ('"assemblyEdition":2', '"assemblyEdition":3'))):
            with self.subTest(sql=sql, values=values[:1] if len(values) == 2 else ()):
                self.db.execute("SAVEPOINT stale")
                self.db.execute(sql, values)
                with self.assertRaises(Problem) as error:
                    self.generate(token)
                self.assertEqual(error.exception.status, 409)
                self.assertEqual(self.generate(), dict(state="unchanged", revision=4))
                self.db.execute("ROLLBACK TO stale")
                self.db.execute("RELEASE stale")
        self.assertEqual(len(self.previews()), 4)

    def test_field_reissue_needs_the_exact_previous_edition_and_files(self):
        self.archived_field_source()
        token = self.generate()["confirmation"]
        stale = encoded(dict(self.bill, revision="V02")).encode()
        for sql, values in (
                ("DELETE FROM engineering_drawing_files WHERE token='job3' AND asset='e17.pdf'", ()),
                ("UPDATE engineering_drawing_files SET content=x'01' WHERE token='job3' AND asset='e17.svg'", ()),
                ("UPDATE engineering_drawing_files SET content=? WHERE token='job3' AND asset='revision.json'", (stale,)),
                ("UPDATE engineering_drawing_jobs SET manifest=replace(manifest,?,?) WHERE token='job3'",
                 ('"installationEdition":1', '"installationEdition":2'))):
            with self.subTest(sql=sql):
                self.db.execute("SAVEPOINT stale")
                self.db.execute(sql, values)
                with self.assertRaises(Problem) as error:
                    self.generate(token)
                self.assertEqual(error.exception.status, 409)
                self.assertEqual(self.generate(), dict(state="unchanged", revision=3))
                self.db.execute("ROLLBACK TO stale")
                self.db.execute("RELEASE stale")
        self.assertEqual(len(self.previews()), 3)

    def test_field_layout_never_assumes_the_sample_bom(self):
        schema = self.archived_field_source()["materialBom"]
        r = self.bill["rows"]
        bridge = drawings.ae_sheet_bridge
        self.assertEqual(bridge.installation_edition(schema, list(reversed(r))), bridge.FIELD_EDITION)
        for rows in (r[:-1], [*r, dict(r[0], no="14")], [dict(r[0], per=2), *r[1:]],
                     [dict(r[0], no=r[1]["no"]), *r[1:]], [dict(r[0], part="base"), *r[1:]]):
            self.assertEqual(bridge.installation_edition(schema, rows), bridge.INSTALLATION_EDITION)
        for changed in (dict(lockPlan=[dict(id="body/lock", kind="MS821")]), dict(foamRule=None),
                        dict(spec=dict(schema["spec"], width=600)), dict(hingePlan=None),
                        dict(structurePlan=dict(schema["structurePlan"], folded=True))):
            self.assertEqual(bridge.installation_edition({**schema, **changed}, r), bridge.INSTALLATION_EDITION)

    def test_layout_only_reissue_keeps_balloon_numbers_on_a_cold_cad_build(self):
        from ae_delivery_cad import _ordered_parts

        source = self.archived_field_source()
        prior = drawings.lookup(self.db, self.project, 3, True)
        request = dict(source, drawingProject="AE", previous=dict(
            revision=3, sheet=source["materialBom"], openings=source["parameters"]["holes"]))
        order = drawings._installation_order(self.db, prior, request)
        self.assertEqual(len(order), 15)
        self.assertEqual(order[:6], ["wrap", "top", "bottom", "mount", "earth_0", "earth_1"])
        other = dict(parts=[dict(id=key) for key in reversed(order)])
        result = _ordered_parts(other, order)
        self.assertEqual([p["id"] for p in result["parts"]], order)
        self.assertEqual([p["id"] for p in other["parts"]], order[::-1])
        self.assertIs(result["parts"][0], other["parts"][-1])
        for ids in (order[:-1], [*order[:-1], "new"], [*order[:-1], order[0]]):
            self.assertIs(_ordered_parts(other, ids), other)
        for change in (dict(revision=2), dict(openings=[]), dict(sheet={})):
            changed = dict(request, previous={**request["previous"], **change})
            self.assertEqual(drawings._installation_order(self.db, prior, changed), [])

    def test_only_one_complete_old_installation_page_qualifies(self):
        sheets = self.archive_installation(2)
        row, active = self.row(), self.previews()[0]
        original = json.loads(active["payload"])
        page = sheets[-1]
        update = "UPDATE engineering_drawing_jobs SET manifest=? WHERE token='job2'"
        self.db.execute(update, (encoded([*sheets[:-1], dict(page, paper="A3")]),))
        self.assertEqual(drawings.prior_assembly_job(self.db, row, active, original)["upgrade"], "installation")
        invalid = [sheets[:-1], [*sheets, dict(page, key="e18")], [*sheets, dict(page, code="AZ-02")],
                   [dict(sheets[0], assemblyEdition=3), *sheets[1:]]]
        for change in (dict(category="component"), dict(code="AZ-02"), dict(name="其他装配图"),
                       dict(key="d1"), dict(installationEdition=1)):
            invalid.append([*sheets[:-1], dict(page, **change)])
        for manifest in invalid:
            with self.subTest(manifest=manifest):
                self.db.execute(update, (encoded(manifest),))
                self.assertIsNone(drawings.prior_assembly_job(self.db, row, active, original))

    def test_installation_files_and_review_must_still_match_at_confirmation(self):
        self.archive_installation(2)
        token = self.generate()["confirmation"]
        with patch.object(drawings.ae_sheet_bridge, "INSTALLATION_EDITION", 2):
            with self.assertRaises(Problem) as error:
                self.generate(token)
            self.assertEqual(error.exception.status, 409)
        for sql in ("DELETE FROM engineering_drawing_files WHERE token='job2' AND asset='e17.dwg'",
                    "UPDATE engineering_drawing_files SET content=x'' WHERE token='job2' AND asset='e17.svg'",
                    "INSERT INTO engineering_drawing_files VALUES('job2','e17.pdf','e17.pdf',x'25')",
                    "DELETE FROM engineering_drawing_files WHERE token='job2' AND asset='d15.pdf'"):
            with self.subTest(sql=sql):
                self.db.execute("SAVEPOINT changed")
                self.db.execute(sql)
                with self.assertRaises(Problem) as error:
                    self.generate(token)
                self.assertEqual(error.exception.status, 409)
                self.assertEqual(self.generate(), dict(state="unchanged", revision=2))
                self.db.execute("ROLLBACK TO changed")
                self.db.execute("RELEASE changed")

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
        for change in [dict(width=401), dict(configuration=dict(kind="double", version=2)),
                       dict(configuration=dict(kind="double", version=2, templateId="AE-DOUBLE-02"))]:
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
