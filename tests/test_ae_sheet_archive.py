"""Isolated drawing-worker fixtures exercising the real archive and HTTP handler."""

import gzip
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from urllib.parse import unquote
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import engineering_drawings as drawings
import ae_sheet_bridge as bridge
from ae_projection_check import expected_projection
from ae_sheet_bridge import ASSEMBLY_EDITION, INSTALLATION_EDITION, INSTALLATION_RATIO, SHEETS, STYLE
import workbench as wb
from workspace_common import Problem


class SheetArchiveTest(unittest.TestCase):
    BOOK_KEYS = ["d1", "d4", "d2", "d7", "d8", "d9", "d6", "d5", "d10"]

    @staticmethod
    def printed_scale(entry, ratio):
        entry.update(sheetStyle=STYLE, plotRatio=ratio)
        entry["attributes"].update({"图纸比例": f"1:{ratio:g}", "标记A": "V02"})
        entry["validation"].update(sheetStyle=STYLE, plotRatio=ratio, layoutVerified=True,
                                   frameAndTitlePreserved=True, attributes=dict(entry["attributes"]))

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.exchange = Path(tmp.name)
        self.folder = self.exchange / "brand-nodo-drawings" / "run"
        self.out = self.folder / "output"
        for name in ("dwg", "cuts", "preview", "standard"):
            (self.out / name).mkdir(parents=True)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(wb.engineering_projects.SCHEMA + drawings.SCHEMA + wb.engineering_orders.SCHEMA)
        self.db.execute("""INSERT INTO engineering_model_projects(id,company,member,name,initial,created)
                           VALUES('project', ?, 'owner', '样板/一', '{}', '')""", (wb.COMPANY,))
        config = dict(kind="single", version=2, templateId="AE-SINGLE-02")
        dims = dict(width=400, height=570, depth=250)
        self.payload = dict(parameters=dict(**dims, configuration=config, holes=[], revision="V02"))
        members = ("top", "bottom", "mount", "wrap", "door", "hinge_top", "hinge_bottom",
                   "brace_left", "brace_right")
        pieces = {}
        for key in members:
            z = 8 if key == "hinge_top" else 0
            pieces[key] = dict(id=key, bounds=[[0, 0, z], [10, 10, z + 10]], valid=True, solids=1, volume=1000)
        mesh = json.dumps(dict(dimensions=dims, faces=[], parts=list(pieces.values()))).encode()
        (self.out / "mesh.json").write_bytes(mesh)
        self.db.execute("""INSERT INTO engineering_project_previews(task_id,revision,token,payload,state,mesh,created)
                           VALUES('project',2,'model',?,'ready',?,'')""", (json.dumps(self.payload), gzip.compress(mesh)))
        self.db.execute("""INSERT INTO engineering_drawing_jobs(workspace,task_id,revision,token,model_hash,state)
                           VALUES(1,'project',2,'run',?,'queued')""", (drawings.digest(mesh),))
        self.db.commit()
        self.paths = dict(bundle="cabinet-drawings.zip", step="model.step", bom="bom.csv",
                          holes="hole-coordinates.csv", sheets="standard/sheets.pdf")
        self.proof = dict(validation=dict(stepReadback=dict(valid=True), package=dict(crcVerified=True)), drawings=[])
        self.status = dict(state="done", files=self.paths, sourceHash=drawings.digest(mesh))
        # Interleave a flat cut with the nine standard pages in native CAD order.
        for i, (part, category, ratio) in enumerate((
                ("assembly", "assembly", 6), ("formed_top", "formed", 3), ("wrap", "flat", None),
                ("body_weld", "weld", 6), ("formed_door", "formed", 6), ("door_weld", "weld", 8),
                ("formed_bottom", "formed", 3), ("formed_wrap", "formed", 6),
                ("formed_mount", "formed", 6), ("formed_brace", "formed", 3)), 1):
            key = f"d{i}"
            self.paths[key] = f"dwg/{part}.dwg"
            self.paths[key + "p"] = f"preview/{part}.svg"
            dwg = b"AC1032-" + part.encode()
            (self.out / self.paths[key]).write_bytes(dwg)
            svg = f'<svg xmlns="http://www.w3.org/2000/svg"><title>{part}</title></svg>'.encode()
            (self.out / self.paths[key + "p"]).write_bytes(svg)
            entry = dict(part=part, category=category, name=part, sha256=drawings.digest(dwg),
                         validation=dict(roundtripGeometryEqual=True), attributes={"图纸编号": f"TEST-{i}"})
            if ratio:
                entry["name"], entry["attributes"]["图纸名称"], _ = SHEETS[part]
                entry["projectionCheck"] = expected_projection(part, pieces)
                self.printed_scale(entry, ratio)
                if part in bridge.BLANKS:
                    entry["titleBlank"] = dict(cut="cuts/" + part.removeprefix("formed_") + ".dxf",
                                               axes=bridge.BLANKS[part][1], basis="cut-profile")
                    entry["validation"].update(titleBlankVerified=True, titleTextFits=True,
                                               titleDimensionBasis="cut-profile")
                entry["standardPreviewHash"] = drawings.digest(svg)
                self.paths[key + "pdf"] = f"standard/{part}.pdf"
            if part == "assembly":
                entry["oppositeEdges"] = {"REFERENCE_BACK_HIDDEN": 1}
                self.paths[key + "h"] = "preview/assembly-hidden.svg"
                (self.out / self.paths[key + "h"]).write_bytes(b'<svg xmlns="http://www.w3.org/2000/svg"><circle/></svg>')
            if category == "flat":
                self.paths[key + "c"] = f"cuts/{part}.dxf"
                (self.out / self.paths[key + "c"]).write_bytes(b"cut")
            self.proof["drawings"].append(entry)
        for key in ("step", "bom", "holes"):
            (self.out / self.paths[key]).write_bytes(b"header\n")
        with ZipFile(self.out / self.paths["bundle"], "w") as bundle:
            for path in self.paths.values():
                if path.endswith(".pdf"):
                    body = b"%PDF-1.4\n" + path.encode() + b"\n%%EOF\n"
                    (self.out / path).write_bytes(body)
                    bundle.writestr(path, body)
        for i, entry in enumerate(self.proof["drawings"], 1):
            if entry.get("sheetStyle"):
                entry["printHash"] = drawings.digest((self.out / self.paths[f"d{i}pdf"]).read_bytes())
                if entry["part"] == "assembly":
                    entry["bookHash"] = drawings.digest((self.out / self.paths["sheets"]).read_bytes())

    def serve(self, asset=None, member="owner"):
        (self.folder / "status.json").write_text(json.dumps(self.status), encoding="utf-8")
        (self.out / "result.json").write_text(json.dumps(self.proof), encoding="utf-8")
        handler = SimpleNamespace(command="GET", server=SimpleNamespace(), reply=lambda *args: args)
        return wb.Handler.serve_drawings(handler, self.db, "project", 2, asset, member, self.exchange, workspace=True)

    def test_archived_sheet_ids_match_zip_and_downloads_after_reordering(self):
        data = json.loads(self.serve()[1])
        self.assertEqual(data["state"], "ready")
        sheets = data["sheets"]
        self.assertEqual([s["key"] for s in sheets], self.BOOK_KEYS + ["d3"])
        self.assertEqual([s["name"] for s in sheets[:9]],
                         ["总装图", "箱体焊接图", "顶板零件图", "底板零件图", "围板零件图",
                          "安装板零件图", "门板焊接图", "门板零件图", "弯角件零件图"])
        self.assertEqual([s["scale"] for s in sheets[:9]],
                         ["1:6", "1:6", "1:3", "1:3", "1:6", "1:6", "1:8", "1:6", "1:3"])
        self.assertEqual(sheets[0]["assemblyEdition"], ASSEMBLY_EDITION)
        self.assertFalse(any("assemblyEdition" in s for s in sheets[1:]))
        for sheet in sheets[:9]:
            key = sheet["key"]
            self.assertEqual(sheet["projectionEdition"], bridge.PROJECTION_EDITION)
            self.assertEqual((sheet["paper"], sheet["code"]), ("A3", "TEST-" + key[1:]))
            self.assertTrue(sheet["pdf"].endswith("/" + key + ".pdf"))
            self.assertEqual(self.serve(key + ".pdf")[1], (self.out / self.paths[key + "pdf"]).read_bytes())
            self.assertEqual(self.serve(key + ".dwg")[1], (self.out / self.paths[key]).read_bytes())
        self.assertTrue(sheets[9]["cut"].endswith("/d3.dxf"))
        self.assertTrue(sheets[0]["hiddenPreview"].endswith("/d1-hidden.svg"))
        self.assertEqual(self.serve("d1-hidden.svg")[1], (self.out / self.paths["d1h"]).read_bytes())
        self.assertFalse(any("pdf" in s for s in sheets[9:]))
        self.assertTrue(data["downloads"][-1]["url"].endswith("/sheets.pdf"))
        code, body, mime, headers = self.serve("sheets.pdf")
        self.assertEqual((code, mime, body), (200, "application/pdf", (self.out / self.paths["sheets"]).read_bytes()))
        self.assertIn("样板_一_V02_九张工程图合订本.pdf", unquote(headers["Content-Disposition"]))
        self.assertNotIn("drawingProject", self.db.execute("SELECT payload FROM engineering_project_previews").fetchone()[0])

    def installation(self, **changes):
        # A component original can precede AZ-01; its key is not necessarily e1.
        self.status["delivery"] = True
        self.payload.update(materialBom=dict(revision="M", units=3))
        self.db.execute("UPDATE engineering_project_previews SET payload=?", (json.dumps(self.payload),))
        page = dict(key="e2", code="AZ-01", category="installation", name="整柜装配图", paper="A3",
                    installationEdition=INSTALLATION_EDITION, plotRatio=INSTALLATION_RATIO, roundtrip=True,
                    hashes={}, nos=["07"], hits=[dict(no="07", x=12, y=34, u=23, v=46)])
        bill = dict(hash=self.status["sourceHash"], revision="V02", bomRevision="M", qty=3, pages=[page],
                    rows=[dict(no="07", points=[dict(id="a"), dict(id="b")], per=2, total=6)],
                    downloads={}, model={})
        pdf = b"%PDF-1.4\nAZ-01\n%%EOF\n"
        (self.out / "layout").mkdir()
        (self.out / "layout/e2.pdf").write_bytes(pdf)
        with ZipFile(self.out / self.paths["bundle"], "a") as bundle:
            for asset in drawings.EXTRA:
                body = b"PK" if asset.endswith(".xlsx") else b"ISO-10303-21;"
                if asset == "assembly.step":
                    bill["model"]["sha256"] = drawings.digest(body)
                bill["downloads"][asset] = asset
                bundle.writestr(asset, body)
            for ext, data in (("dwg", b"AC1032"), ("svg", b'<svg xmlns="http://www.w3.org/2000/svg"/>'), ("pdf", pdf)):
                page[ext] = "01-assembly/e2-AZ-01." + ext
                page["hashes"][ext] = drawings.digest(data)
                bundle.writestr(page[ext], data)
            page.update(changes)
            bundle.writestr("09-review/revision.json", json.dumps(bill))
        return pdf

    def test_installation_stays_separate_from_the_nine_sheet_book(self):
        pdf = self.installation()
        data = json.loads(self.serve()[1])
        self.assertEqual(data["state"], "ready")
        self.assertEqual(len([s for s in data["sheets"] if "pdf" in s]), 9)
        sheet = data["sheets"][-1]
        self.assertEqual((sheet["code"], sheet["category"], sheet["paper"]), ("AZ-01", "installation", "A3"))
        self.assertNotIn("pdf", sheet)
        links = [d["url"].split("/")[-1] for d in data["downloads"] if d["url"].endswith(".pdf")]
        self.assertEqual(links, ["sheets.pdf", "e2.pdf"])
        code, body, mime, headers = self.serve("e2.pdf")
        self.assertEqual((code, body, mime), (200, pdf, "application/pdf"))
        self.assertIn("样板_一_V02_整柜装配图（含明细）.pdf", unquote(headers["Content-Disposition"]))
        for asset, user in (("e2.pdf", "other"), ("e1.pdf", "owner")):
            with self.assertRaises(Problem):
                self.serve(asset, user)

    def test_installation_missing_worker_result_does_not_publish_partial_set(self):
        self.payload["delivery"] = True
        self.db.execute("UPDATE engineering_project_previews SET payload=?", (json.dumps(self.payload),))
        self.assertEqual(json.loads(self.serve()[1])["state"], "failed")
        self.assertEqual(self.db.execute("SELECT count(*) FROM engineering_drawing_files").fetchone()[0], 0)

    def test_installation_refuses_wrong_balloon(self):
        self.installation(hits=[dict(no="08", x=12, y=34, u=23, v=46)])
        self.assertEqual(json.loads(self.serve()[1])["state"], "failed")
        self.assertEqual(self.db.execute("SELECT count(*) FROM engineering_drawing_files").fetchone()[0], 0)

    def test_installation_must_match_archive(self):
        self.installation()
        (self.out / "layout/e2.pdf").write_bytes(b"%PDF-1.4\nother\n%%EOF\n")
        self.assertEqual(json.loads(self.serve()[1])["state"], "failed")
        self.assertEqual(self.db.execute("SELECT count(*) FROM engineering_drawing_files").fetchone()[0], 0)

    def test_pdf_access_follows_owner_workspace_job_and_revision(self):
        self.serve()
        for name in ("sheets.pdf", "d1.pdf"):
            with self.assertRaises(Problem):
                self.serve(name, "other")
            for subject, version, scope in (("project", 1, True), ("other", 2, True), ("project", 2, False)):
                with self.assertRaises(Problem) as denied:
                    drawings.artifact(self.db, subject, version, scope, {}, None, None, name)
                self.assertEqual(denied.exception.status, 404)
        for name in ("d3.pdf", "basis_01.pdf", "e1.pdf", "../sheets.pdf", "standard/assembly.pdf"):
            with self.assertRaises(Problem):
                self.serve(name)

    def test_old_ready_manifest_does_not_gain_unarchived_pdfs(self):
        old = [dict(key="d1", name="原总装", category="assembly"), dict(key="d2", name="旧顶板", category="formed")]
        self.db.execute("UPDATE engineering_drawing_jobs SET state='ready',manifest=?", (json.dumps(old),))
        data = json.loads(self.serve()[1])
        self.assertEqual([s["name"] for s in data["sheets"]], ["原总装", "旧顶板"])
        self.assertFalse(any("pdf" in s for s in data["sheets"]))
        self.assertFalse(any(d["url"].endswith(".pdf") for d in data["downloads"]))

    def test_historical_four_sheet_archive_is_downloaded_without_rebuilding(self):
        old = []
        for key, (part, category) in zip(("d1", "d4", "d6", "d2"), bridge.PARTS.items()):
            name, _, ratio = SHEETS[part]
            old.append(dict(key=key, name=name, category=category, paper="A3", scale=f"1:{ratio}"))
        manifest = json.dumps(old)
        self.db.execute("UPDATE engineering_drawing_jobs SET state='ready',manifest=?", (manifest,))
        assets = ["sheets.pdf"] + [s["key"] + ".pdf" for s in old]
        self.db.executemany("INSERT INTO engineering_drawing_files VALUES('run',?,?,?)",
                            [(a, a, b"historical-" + a.encode()) for a in assets])
        data = json.loads(self.serve()[1])
        self.assertEqual([s["key"] for s in data["sheets"] if "pdf" in s], ["d1", "d4", "d6", "d2"])
        self.assertEqual(data["downloads"][-1]["name"], "四张工程图合订本")
        self.assertTrue(drawings.requires_layout(dict(self.payload, drawingProject="样板"), data["sheets"]))
        for asset in assets:
            self.assertEqual(self.serve(asset)[1], b"historical-" + asset.encode())
        with self.assertRaises(Problem):
            self.serve("d7.pdf")
        self.assertEqual(drawings.lookup(self.db, "project", 2, True)["manifest"], manifest)

    def test_adaptive_scales_follow_the_dwg_proof_and_stay_in_the_archive(self):
        for entry, ratio in zip(self.proof["drawings"], (5, 2.5, None, 6, 6, 3)):
            if ratio:
                self.printed_scale(entry, ratio)
        data = json.loads(self.serve()[1])
        self.assertEqual(data["state"], "ready")
        standard = data["sheets"][:9]
        self.assertEqual([s["scale"] for s in standard],
                         ["1:5", "1:6", "1:2.5", "1:3", "1:6", "1:6", "1:3", "1:6", "1:3"])
        self.assertEqual(standard[0]["assemblyEdition"], 3)
        for s in standard:
            key = s["key"]
            self.assertEqual(self.serve(key + ".svg")[1], (self.out / self.paths[key + "p"]).read_bytes())
            self.assertEqual(self.serve(key + ".pdf")[1], (self.out / self.paths[key + "pdf"]).read_bytes())
            self.assertEqual(self.serve(key + ".dwg")[1], (self.out / self.paths[key]).read_bytes())
        # The viewer always reads the saved manifest, even if CAD later chooses another scale.
        self.printed_scale(self.proof["drawings"][5], 4)
        self.assertEqual(json.loads(self.serve()[1])["sheets"][6], standard[6])

    def test_invalid_scale_or_inconsistent_readback_cannot_be_archived(self):
        door = self.proof["drawings"][5]
        self.printed_scale(door, 3)
        job = drawings.lookup(self.db, "project", 2, True)
        payload = dict(self.payload, drawingProject="样板")
        for key, changes in (
                ("validation", {"plotRatio": 4}), ("validation", {"layoutVerified": False}),
                ("attributes", {"图纸比例": "1:4"}), ("attributes", {"标记A": "V01"}),
                ("entry", {"name": "箱体焊接图"}), ("attributes", {"图纸名称": "箱体焊接"}),
                ("entry", {"standardPreviewHash": self.proof["drawings"][0]["standardPreviewHash"]}),
                ("entry", {"sheetStyle": "AE-SINGLE-A3-02"}), ("entry", {"plotRatio": "3"}),
                ("all", {"plotRatio": 2.75})):
            with self.subTest(key=key, changes=changes):
                page = self.proof["drawings"][5] = json.loads(json.dumps(door))
                if key == "all":
                    self.printed_scale(page, changes["plotRatio"])
                else:
                    (page if key == "entry" else page[key]).update(changes)
                (self.out / "result.json").write_text(json.dumps(self.proof), encoding="utf-8")
                with self.assertRaises(ValueError):
                    drawings.collect(self.db, "project", 2, True, job, self.folder, self.status, payload)
        self.assertEqual(self.db.execute("SELECT count(*) FROM engineering_drawing_files").fetchone()[0], 0)

    def test_other_dimensions_use_same_book_order_and_keep_native_ids(self):
        self.payload["parameters"]["width"] = 600
        mesh = json.loads((self.out / "mesh.json").read_bytes())
        mesh["dimensions"]["width"] = 600
        body = json.dumps(mesh).encode()
        self.db.execute("UPDATE engineering_project_previews SET payload=?,mesh=?",
                        (json.dumps(self.payload), gzip.compress(body)))
        (self.out / "mesh.json").write_bytes(body)
        self.status["sourceHash"] = drawings.digest(body)
        self.db.execute("UPDATE engineering_drawing_jobs SET model_hash=?", (self.status["sourceHash"],))
        data = json.loads(self.serve()[1])
        self.assertEqual(data["state"], "ready")
        self.assertEqual([s["key"] for s in data["sheets"]], self.BOOK_KEYS + ["d3"])
        self.assertEqual([s["key"] for s in data["sheets"] if "pdf" in s], self.BOOK_KEYS)
        self.assertEqual(len(data["downloads"]), len(drawings.DOWNLOADS) + 1)
        self.assertFalse(drawings.requires_layout(dict(self.payload, drawingProject="样板"), data["sheets"]))

    def test_archive_rejects_missing_or_swapped_files_and_invalid_identity(self):
        (self.out / "result.json").write_text(json.dumps(self.proof), encoding="utf-8")
        job = drawings.lookup(self.db, "project", 2, True)
        payload = dict(self.payload, drawingProject="样板")
        for fault in (dict(d1pdf=self.paths["d2pdf"]), dict(sheets="sheets.pdf"), dict(d3pdf="standard/wrap.pdf")):
            with self.subTest(fault=fault), self.assertRaises(ValueError):
                drawings.collect(self.db, "project", 2, True, job, self.folder,
                                 dict(self.status, files={**self.paths, **fault}), payload)
        payload["parameters"]["width"] = 600
        with self.assertRaises(ValueError):
            drawings.collect(self.db, "project", 2, True, job, self.folder, self.status, payload)
        del self.paths["d4pdf"]
        self.assertEqual(json.loads(self.serve()[1])["state"], "failed")

    def test_wrong_print_scale_or_different_prints_are_rejected(self):
        page = self.proof["drawings"][0]
        job = drawings.lookup(self.db, "project", 2, True)
        payload = dict(self.payload, drawingProject="样板")
        for field, bad in (("plotRatio", 5), ("printHash", "0"*64), ("bookHash", "0"*64)):
            with self.subTest(field=field):
                original = page[field]
                page[field] = bad
                (self.out / "result.json").write_text(json.dumps(self.proof), encoding="utf-8")
                with self.assertRaises(ValueError):
                    drawings.collect(self.db, "project", 2, True, job, self.folder, self.status, payload)
                page[field] = original

    def test_zip_mismatch_rejects_all_files_atomically(self):
        (self.out / self.paths["d1pdf"]).write_bytes((self.out / self.paths["d6pdf"]).read_bytes())
        self.assertEqual(json.loads(self.serve()[1])["state"], "failed")
        self.assertEqual(self.db.execute("SELECT count(*) FROM engineering_drawing_files").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
