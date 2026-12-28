"""AZ-02/03 upgrades use a frozen job and stay separate from the engineering book."""

import json
from types import SimpleNamespace
import unittest
from urllib.parse import unquote
from zipfile import ZipFile

import test_ae_assembly_revision as revisions
import test_ae_sheet_archive as sheets
import engineering_drawings as drawings
from workspace_common import Problem, encoded


PAGES = (("AZ-02", "e7", "门板"), ("AZ-03", "e9", "箱体"))


def position_pages(bill, printed):
    for row in bill["rows"]:
        row["area"] = "箱体" if row["part"] in {"wrap", "top", "bottom", "mount", "stud"} else "门板"
        row["docs"] = [bill["pages"][0]["key"]]
    for code, key, area in PAGES:
        rows = [r for r in bill["rows"] if r["area"] == area]
        for r in rows:
            r["docs"].append(key)
        nos = [r["no"] for r in rows]
        page = dict(name=area+"装配与定位", key=key, category="installation", code=code, nos=nos,
                    roundtrip=True, hits=[dict(no=n, x=12, y=30, u=25, v=42) for n in nos])
        bill["pages"].append(page)
        for ext in ("svg", "dwg"):
            page[ext] = f"02-installation/{key}-{code}.{ext}"
        if printed:
            page.update(installationEdition=3, plotRatio=3 if code == "AZ-02" else 4, paper="A3",
                        pdf=f"02-installation/{key}-{code}.pdf", hashes={})
        else:
            page["hits"].reverse()
        yield page


class PositionRevisionTest(unittest.TestCase):
    def setUp(self):
        self.case = case = revisions.AssemblyRevisionTest()
        self.addCleanup(case.doCleanups)
        case.setUp()
        case.archived_field_source()
        case.archived_book(4)
        self.original = case.archived_book(5)
        self.db = db = case.db
        self.manifest = json.loads(drawings.lookup(db, case.project, 5, True)["manifest"])
        self.bill = json.loads(db.execute("""SELECT content FROM engineering_drawing_files
                                             WHERE token='job5' AND asset='revision.json'""").fetchone()[0])
        for page in position_pages(self.bill, False):
            self.manifest.append({k: page[k] for k in ("name", "category", "key", "code")})
            for ext in ("svg", "dwg"):
                asset = page["key"] + "." + ext
                db.execute("INSERT INTO engineering_drawing_files VALUES('job5',?,?,?)", (asset, asset, asset.encode()))
        db.execute("UPDATE engineering_drawing_jobs SET manifest=? WHERE token='job5'", (encoded(self.manifest),))
        db.execute("UPDATE engineering_drawing_files SET content=? WHERE token='job5' AND asset='revision.json'",
                   (encoded(self.bill).encode(),))

    def test_only_the_two_location_sheets_change_in_the_review(self):
        case = self.case
        original = list(self.db.execute("SELECT * FROM engineering_drawing_files WHERE token='job5'"))
        review = case.generate()
        self.assertEqual((review["state"], review["revision"]), ("confirm", 5))
        self.assertEqual([d["label"] for d in review["differences"]], ["装配定位图版式"])
        for term in ("门板装配与定位", "箱体装配与定位", "沿用原装配和孔位"):
            self.assertIn(term, review["differences"][0]["after"])
        case.generate(review["confirmation"])
        case.generate(review["confirmation"])
        latest, stored, *_ = case.previews()
        self.assertEqual((latest["state"], latest["revision"]), ("queued", 6))
        self.assertEqual(json.loads(stored["payload"]), self.original)
        expected = json.loads(stored["payload"])
        expected.update(draftVersion=case.row()["draft_version"], source_version=str(case.row()["draft_version"]))
        expected["parameters"]["revision"] = "V06"
        self.assertEqual(json.loads(latest["payload"]), expected)
        self.assertEqual(list(self.db.execute("SELECT * FROM engineering_drawing_files WHERE token='job5'")), original)

    def test_historical_position_pages_never_advertise_a_missing_pdf(self):
        for revision in (3, 4, 5):
            token = f"job{revision}"
            job = drawings.lookup(self.db, self.case.project, revision, True)
            manifest = json.loads(job["manifest"])
            if revision < 5:
                manifest.extend(self.manifest[-2:])
                self.db.execute("UPDATE engineering_drawing_jobs SET manifest=? WHERE token=?", (encoded(manifest), token))
            source = self.db.execute("SELECT content FROM engineering_drawing_files WHERE token=? AND asset='revision.json'",
                                     (token,)).fetchone()[0]
            self.db.execute("UPDATE engineering_drawing_files SET content=? WHERE token=? AND asset='revision.json'",
                            (encoded(dict(json.loads(source), downloads={})).encode(), token))
            args = (self.db, self.case.project, revision, True)
            info = drawings.public_drawings(*args, None, None, self.original, True, "/archived")
            self.assertEqual([link["url"] for link in info["downloads"] if link["url"].endswith(".pdf")],
                             ["/archived/sheets.pdf", "/archived/e17.pdf"])
            self.assertEqual(sum("pdf" in p for p in info["sheets"]), 4)
            for _, key, _ in PAGES:
                with self.assertRaises(Problem) as error:
                    drawings.artifact(*args, {}, None, None, key+".pdf")
                self.assertEqual(error.exception.status, 404)

    def test_missing_mixed_or_already_printed_sheets_never_propose_a_revision(self):
        m = self.manifest
        for mutation in (m[:-1], [*m, dict(m[-2], key="e8")], [*m[:-1], dict(m[-1], key="e7")],
                         [*m[:-1], dict(m[-1], installationEdition=3)], [dict(m[0], scale="1:8"), *m[1:]],
                         m[:-2]+[dict(p, installationEdition=3, paper="A3", scale="1:3") for p in m[-2:]]):
            with self.subTest(mutation=mutation):
                self.db.execute("UPDATE engineering_drawing_jobs SET manifest=? WHERE token='job5'", (encoded(mutation),))
                self.assertIsNone(drawings.prior_assembly_job(self.db, self.case.row(), self.case.previews()[0],
                                                               self.original))

    def test_changed_or_removed_legacy_assets_invalidate_confirmation(self):
        token = self.case.generate()["confirmation"]
        for sql in ("UPDATE engineering_drawing_files SET content=x'00' WHERE token='job5' AND asset='e7.svg'",
                    "DELETE FROM engineering_drawing_files WHERE token='job5' AND asset='e9.dwg'",
                    "DELETE FROM engineering_drawing_files WHERE token='job5' AND asset='e17.pdf'",
                    "INSERT INTO engineering_drawing_files VALUES('job5','e7.pdf','bad',x'01')"):
            with self.subTest(sql=sql):
                self.db.execute("SAVEPOINT old")
                self.db.execute(sql)
                with self.assertRaises(Problem) as error:
                    self.case.generate(token)
                self.assertEqual(error.exception.status, 409)
                self.db.execute("ROLLBACK TO old")
                self.db.execute("RELEASE old")
        self.assertEqual(len(self.case.previews()), 5)


class PositionArchiveTest(unittest.TestCase):
    def read_status(self, case):
        (case.folder / "status.json").write_text(encoded(case.status), encoding="utf8")
        (case.out / "result.json").write_text(encoded(case.proof), encoding="utf8")
        handler = SimpleNamespace(command="GET", server=SimpleNamespace(), catalog_assets=None, reply=lambda *a: a)
        result = sheets.wb.Handler.serve_drawings(handler, case.db, "project", 2, None, "owner", case.exchange,
                                                  workspace=True)
        return json.loads(result[1])

    def worker(self, change=None):
        source = revisions.AssemblyRevisionTest()
        self.addCleanup(source.doCleanups)
        source.setUp()
        schema = source.archived_field_source()["materialBom"]
        case = sheets.SheetArchiveTest()
        self.addCleanup(case.doCleanups)
        case.setUp()
        case.installation()
        case.payload["materialBom"] = dict(schema, revision="M", units=3)
        case.db.execute("UPDATE engineering_project_previews SET payload=?", (encoded(case.payload),))
        path = case.out / case.paths["bundle"]
        with ZipFile(path) as zipped:
            files = {k: zipped.read(k) for k in zipped.namelist()}
        bill = json.loads(files["09-review/revision.json"])
        bill["rows"] = source.bill["rows"]
        page = bill["pages"][0]
        page.update(installationEdition=2, nos=[r["no"] for r in bill["rows"]])
        page["hits"] = [dict(no=n, x=20, y=35, u=23, v=41) for n in page["nos"]]
        for p in position_pages(bill, True):
            code = p["code"].encode()
            data = dict(svg=b'<svg xmlns="http://www.w3.org/2000/svg"><title>'+code+b'</title></svg>',
                        dwg=b"AC1032-"+code, pdf=b"%PDF-1.4\n"+code+b"\n%%EOF\n")
            for ext, body in data.items():
                files[p[ext]] = body
                p["hashes"][ext] = drawings.digest(body)
            (case.out/"layout"/(p["key"]+".pdf")).write_bytes(data["pdf"])
        if change:
            change(bill["pages"], files)
        files["09-review/revision.json"] = encoded(bill).encode()
        with ZipFile(path, "w") as zipped:
            for name, body in files.items():
                zipped.writestr(name, body)
        return case

    def test_downloads_match_each_zip_page_without_reclassifying_or_changing_the_book(self):
        case = self.worker()
        data = self.read_status(case)
        self.assertEqual(data["state"], "ready")
        self.assertEqual(sum("pdf" in p for p in data["sheets"]), 4)
        pages = [p for p in data["sheets"] if p["category"] == "installation"]
        self.assertEqual([p["scale"] for p in pages], ["1:5", "1:3", "1:4"])
        links = {d["name"]: d["url"] for d in data["downloads"]}
        with ZipFile(case.out / case.paths["bundle"]) as zipped:
            for code, key, area in PAGES:
                title = area + "装配与定位（含明细）"
                self.assertTrue(links[title].endswith("/"+key+".pdf"))
                for ext in ("pdf", "dwg", "svg"):
                    status, body, mime, headers = case.serve(key+"."+ext)
                    self.assertEqual((status, body), (200, zipped.read(f"02-installation/{key}-{code}.{ext}")))
                    if ext == "pdf":
                        self.assertEqual(mime, "application/pdf")
                        self.assertIn("样板_一_V02_"+title+".pdf", unquote(headers["Content-Disposition"]))
                        with self.assertRaises(Problem):
                            case.serve(key+".pdf", "other")

    def test_a_bad_position_page_prevents_partial_publication(self):
        for change in (lambda p, f: p.pop(),
                       lambda p, f: p[1].update(installationEdition=2),
                       lambda p, f: p[-1].update(plotRatio=8),
                       lambda p, f: p[-1]["hits"].pop(),
                       lambda p, f: p[-1].update(nos=p[1]["nos"]),
                       lambda p, f: p[1].update(pdf=p[-1]["pdf"]),
                       lambda p, f: f.update({p[1]["pdf"]: f[p[-1]["pdf"]]}),
                       lambda p, f: f.update({p[1]["dwg"]: f[p[-1]["dwg"]]})):
            with self.subTest(change=change):
                case = self.worker(change)
                self.assertEqual(self.read_status(case)["state"], "failed")
                self.assertEqual(case.db.execute("SELECT count(*) FROM engineering_drawing_files").fetchone()[0], 0)
