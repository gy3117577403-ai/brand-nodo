"""Contract tests for single/double AE books and layout-only archive upgrades."""

import copy
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import ae_delivery_cad
import ae_sheet_bridge as bridge
from ae_sheet_marks import Paper
import engineering_drawings as drawings


def sample():
    config = dict(kind="single", version=2, templateId="AE-SINGLE-02")
    panel = dict(brace=dict(length=510, perUnit=2))
    plan = dict(width=350, height=450, panels=panel)
    return dict(drawingProject="样板", parameters=dict(width=400, height=570, depth=250,
                configuration=config, revision="V07"), materialBom=dict(
                    spec=dict(model="AE-101", hinge="left", doors=1), structurePlan=plan))


class PartBookTest(unittest.TestCase):
    def test_short_and_long_dimensions_share_one_arrow_and_witness(self):
        g = Paper(dict(key="formed_brace", ratio=2, width=420, height=297, items=[]))
        for _ in range(2):
            g.line(40, 70, 80, 70, "VIEW")
        g.horizontal(40, 80, 70, 40)
        g.horizontal(80, 83.25, 70, 40, outside=1)
        g.break_centers()
        self.assertEqual(sum(bool(q.get("witness")) for q in g.items), 3)
        self.assertEqual(sum(q["op"] == "path" and q.get("fill", False) for q in g.items), 3)
        self.assertEqual(sum(q["layer"] == "VIEW" for q in g.items), 2)

    def test_only_exact_sample_uses_pilot_layout_but_all_ae_sizes_get_the_book(self):
        p = sample()
        self.assertTrue(bridge.is_pilot(p))
        self.assertEqual(bridge.print_parts(p), bridge.BOOK_PARTS)
        p["materialBom"]["spec"]["hinge"] = "right"
        self.assertTrue(bridge.is_pilot(p))
        self.assertEqual(bridge.print_parts(p), bridge.BOOK_PARTS)
        plan = p["materialBom"]["structurePlan"]
        for brace in ({}, dict(length=940, perUnit=2), dict(length=510, perUnit=1),
                      dict(length=510, perUnit=2, profile="Z")):
            plan["panels"]["brace"] = brace
            self.assertFalse(bridge.is_pilot(p))
            self.assertEqual(bridge.print_parts(p), bridge.BOOK_PARTS)
        p = sample()
        p["materialBom"]["structurePlan"]["folded"] = True
        self.assertFalse(bridge.is_pilot(p))
        self.assertEqual(bridge.print_parts(p), bridge.BOOK_PARTS)
        p["parameters"]["height"] = 800
        self.assertEqual(bridge.print_parts(p), bridge.BOOK_PARTS)
        self.assertFalse(bridge.print_parts(dict(sample(), drawingProject="")))

    def test_hole_differences_do_not_create_items_or_change_cuts(self):
        for installed in (False, True):
            p = sample()
            p["parameters"]["holes"] = [dict(id="manual", x=20)]
            p["materialBom"]["structurePlan"]["panels"]["strips"] = installed
            before = copy.deepcopy(p)
            row = dict(part="brace", code="FJ.WJJ.510", no="7", per=2)
            bill = dict(rows=[dict(row)], issues=[dict(text="原有待核")])
            ae_delivery_cad._part_reviews(bill, p)
            self.assertEqual(p, before)
            self.assertEqual(bill["rows"], [row])
            prior, brace, strip = bill["issues"]
            self.assertEqual(prior["text"], "原有待核")
            self.assertEqual(brace["no"], row["no"])
            self.assertEqual(strip["no"], "")
            self.assertIn("FJ.JSAZT.347", strip["text"])
            self.assertEqual("未选配" in strip["text"], not installed)
            self.assertTrue(all("待核" in item["text"] for item in (brace, strip)))

    def archive(self, damage=None, *, request=None):
        # Native IDs follow the engine. Paper order follows the drawing index.
        request = request or sample()
        parts = bridge.print_parts(request)
        with TemporaryDirectory() as tmp, ZipFile(Path(tmp) / "book.zip", "w") as bundle:
            out = Path(tmp)
            (out / "standard").mkdir()
            paths, files, records, pages = {}, {}, [], []

            def pdf(key, stem):
                name = paths[key] = f"standard/{stem}.pdf"
                body = b"%PDF-1.7\n" + stem.encode() + b"\n%%EOF\n"
                (out / name).write_bytes(body)
                bundle.writestr(name, body)
                return drawings.digest(body)

            for i, part in enumerate(reversed(parts), 1):
                key = f"d{i}"
                title, name = bridge.sheet_title(part, request)
                pages.append(dict(key=key, name=title, code=f"TEST-{i}", category=parts[part]))
                preview = part.encode()
                files[key + ".svg"] = (title, preview)
                scale = bridge.SCALES[part][0]
                attrs = {"图纸名称": name, "图纸比例": f"1:{scale:g}", "标记A": "V07"}
                proof = dict(layoutVerified=True, frameAndTitlePreserved=True, attributes=dict(attrs),
                             plotRatio=scale, sheetStyle=bridge.STYLE, titleBlankVerified=True,
                             titleTextFits=True, titleDimensionBasis="cut-profile")
                entry = dict(part=part, attributes=attrs, validation=proof, sheetStyle=bridge.STYLE,
                             plotRatio=scale, standardPreviewHash=drawings.digest(preview),
                             printHash=pdf(key + "pdf", part))
                if part in bridge.BLANKS:
                    entry["titleBlank"] = dict(cut="cuts/" + part.removeprefix("formed_") + ".dxf",
                                               axes=bridge.BLANKS[part][1], basis="cut-profile")
                if part == "assembly":
                    entry["bookHash"] = pdf("sheets", "sheets")
                records.append(entry)
            if damage:
                damage(records, paths)
            drawings._archive_pdfs(out, bundle, paths, records, pages, files, request)
            return pages, files

    def test_all_nine_in_order_keep_native_file_keys(self):
        pages, files = self.archive()
        self.assertEqual([page["name"] for page in pages],
                         ["总装图", "箱体焊接图", "顶板零件图", "底板零件图", "围板零件图",
                          "安装板零件图", "门板焊接图", "门板零件图", "弯角件零件图"])
        self.assertEqual(len([k for k in files if k.endswith(".pdf")]), 10)
        self.assertEqual(files["sheets.pdf"][0], "九张工程图合订本.pdf")
        self.assertEqual(drawings._book_name(4), drawings.A3_BOOK)
        for n, (page, part) in enumerate(zip(pages, bridge.BOOK_PARTS)):
            self.assertEqual(page["key"], f"d{9 - n}")
            self.assertEqual(page["paper"], "A3")
            self.assertIn(part.encode(), files[page["key"] + ".pdf"][1])

    def test_archive_rejects_crossed_assets_bad_scales_or_wrong_cut(self):
        for change in (lambda r, p: p.pop("d1pdf"),
                       lambda r, p: p.update(d2pdf=p["d1pdf"]),
                       lambda r, p: r[0].update(standardPreviewHash=r[1]["standardPreviewHash"]),
                       lambda r, p: r[0].update(plotRatio=9),
                       lambda r, p: r[0]["titleBlank"].update(axes=(1, 0)),
                       lambda r, p: r[0]["titleBlank"].update(cut="cuts/door.dxf"),
                       lambda r, p: r[1]["validation"].update(titleTextFits=False),
                       lambda r, p: r.pop()):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.archive(change)

    def test_book_tracks_real_doors_and_explicit_brace_omission(self):
        for double, disabled, count, number in ((False, True, 8, "八"), (False, False, 9, "九"),
                                                (True, True, 10, "十"), (True, False, 11, "十一")):
            with self.subTest(double=double, disabled=disabled):
                p = sample()
                p["parameters"].update(width=1200 if double else 1000, height=1800, depth=600,
                                       structureMachining=dict(braceDisabled=disabled))
                if double:
                    p["parameters"]["configuration"].update(kind="double", templateId="AE-DOUBLE-02")
                    p["materialBom"]["spec"].update(model="AE-202", doors=2)
                pages, files = self.archive(request=p)
                names = ["总装图", "箱体焊接图", "顶板零件图", "底板零件图", "围板零件图", "安装板零件图"]
                names += (["左门板焊接图", "左门板零件图", "右门板焊接图", "右门板零件图"]
                          if double else ["门板焊接图", "门板零件图"])
                if not disabled:
                    names.append("弯角件零件图")
                self.assertEqual([s["name"] for s in pages], names)
                self.assertEqual([s["key"] for s in pages], [f"d{i}" for i in range(count, 0, -1)])
                self.assertEqual(len([k for k in files if k.endswith(".pdf")]), count + 1)
                self.assertEqual(files["sheets.pdf"][0], number + "张工程图合订本.pdf")

    def test_upgrade_binds_flat_and_formed_sources_and_prior_position_sheets(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE engineering_drawing_files(token,asset,content)")
        sheets, rows, pages = [], [], []

        def add(key, ext, body=None):
            name = key + "." + ext
            if body is None:
                body = name.encode()
            db.execute("INSERT INTO engineering_drawing_files VALUES('prior',?,?)", (name, body))
            return drawings.digest(body)

        single = [p for p in bridge.BLANKS if p in bridge.BOOK_PARTS]
        self.assertEqual(len(single), 6)
        for n, part in enumerate(single, 1):
            name = "加强件" if part == "formed_brace" else bridge.SHEETS[part][1]
            code = f"TEST-{n}"
            formed, flat = f"d{n}", f"d{n+6}"
            rows.append(dict(code=code, part=part.removeprefix("formed_"), docs=[formed, flat], points=[]))
            sheets.append(dict(key=formed, code=code, category="formed", name=name+"成形设计图"))
            sheets.append(dict(key=flat, category="flat", name=name+"展开图"))
            for key in (formed, flat):
                for ext in ("dwg", "svg"):
                    add(key, ext)
            add(flat, "dxf")
        for n, (code, name) in enumerate(bridge.POSITION_PAGES.items(), 2):
            key = f"e{n}"
            fields = dict(key=key, name=name, category="installation", paper="A3", code=code,
                          installationEdition=bridge.POSITION_EDITION)
            sheets.append(dict(fields, scale="1:3"))
            hashes = {ext: add(key, ext) for ext in ("svg", "dwg", "pdf")}
            pages.append(dict(fields, hashes=hashes, roundtrip=True, plotRatio=3, nos=[], hits=[]))
        source = add("revision", "json", json.dumps(dict(pages=pages, rows=rows)).encode())

        def fingerprint():
            return drawings._book_source(db, dict(token="prior"), sheets, sample(), source)

        first = fingerprint()
        self.assertTrue(first)
        for asset in ("d6.svg", "d7.dxf", "d3.dwg"):
            db.execute("UPDATE engineering_drawing_files SET content=? WHERE asset=?", (b"changed", asset))
            changed = fingerprint()
            self.assertTrue(changed)
            self.assertNotEqual(changed, first)
            first = changed
        db.execute("UPDATE engineering_drawing_files SET content=? WHERE asset='e3.pdf'", (b"other",))
        self.assertIsNone(fingerprint())


if __name__ == "__main__":
    unittest.main()
