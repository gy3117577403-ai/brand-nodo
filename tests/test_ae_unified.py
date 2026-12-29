"""Check old-archive reissue and physical vs. billable AE components in isolation."""
import gzip
import json
import sqlite3
import unittest
from unittest.mock import patch

import ae_bom_integrity as bom
import ae_sheet_bridge as bridge
import engineering_cabinet as cabinet
import engineering_drawings as drawings
from workspace_common import Problem, encoded


class Reissue(unittest.TestCase):
    def setUp(self):
        db = self.db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript(cabinet.preview_schema(cabinet.WORKSPACE_PREVIEWS, "engineering_model_projects")
                         + drawings.SCHEMA)
        self.project = dict(id="sample", name="test AE", draft=None, sales_task=None)
        params = dict(revision="V02", width=620, height=1080, depth=280,
                      configuration=dict(kind="single", version=2, templateId="AE-SINGLE-02"),
                      holes=[dict(x=39, y=85, diameter=14)])
        self.payload = dict(parameters=params, draftVersion=8, structurePlan=dict(controls={"pending": True}))
        self.mesh = encoded(dict(parameters=params, parts=[dict(id="plate/door")])).encode()
        db.execute("INSERT INTO engineering_project_previews VALUES ('sample',2,'mesh',?,'ready','',?,'now')",
                   (encoded(self.payload), gzip.compress(self.mesh)))
        db.execute("INSERT INTO engineering_drawing_jobs VALUES (1,'sample',2,'old',?,'ready',?,'now','')",
                   (drawings.digest(self.mesh), encoded([dict(key="d1", category="assembly")])))
        db.execute("INSERT INTO engineering_drawing_files VALUES ('old','d1.svg','reference.svg',?)", (b"old",))
        db.commit()

    def upgrade(self, *, revision=2, available=True, **overrides):
        with self.db, patch.object(drawings, "engine_ready", return_value=available):
            drawings.upgrade_layout(self.db, dict(self.project, **overrides), revision, None, None, None)

    def test_new_revision_reuses_geometry_including_holes_even_with_reviews(self):
        self.upgrade()
        new, prior = cabinet.previews(self.db, "sample", workspace=True)
        self.assertEqual((new["revision"], prior["revision"]), (3, 2))
        self.assertEqual(json.loads(prior["payload"]), self.payload)
        self.assertEqual(cabinet.mesh_bytes(self.db, "sample", 2, workspace=True), self.mesh)
        self.assertEqual(self.db.execute("SELECT content FROM engineering_drawing_files").fetchone()[0], b"old")
        next_mesh = cabinet.mesh_bytes(self.db, "sample", 3, workspace=True)
        job = drawings.lookup(self.db, "sample", 3, True)
        self.assertEqual((job["state"], job["model_hash"]), ("queued", drawings.digest(next_mesh)))
        restored = json.loads(next_mesh)
        self.assertEqual(restored["parameters"].pop("revision"), "V03")
        restored["parameters"]["revision"] = "V02"
        self.assertEqual(restored, json.loads(self.mesh))
        payload = json.loads(new["payload"])
        self.assertNotIn("draftVersion", payload)
        self.assertEqual(payload["layoutSource"], dict(revision=2, modelHash=drawings.digest(self.mesh)))
        self.assertRaises(Problem, self.upgrade)
        self.assertEqual(len(cabinet.previews(self.db, "sample", workspace=True)), 2)

    def test_stale_draft_missing_runtime_or_changed_model_do_not_leave_an_extra_revision(self):
        for options in (dict(draft="{}"), dict(revision=1), dict(revision=True),
                        dict(available=False), dict(sales_task="sales")):
            with self.subTest(options):
                self.assertRaises(Problem, self.upgrade, **options)
                self.assertIsNone(drawings.lookup(self.db, "sample", 3, True))
                self.assertEqual(len(cabinet.previews(self.db, "sample", workspace=True)), 1)
        self.db.execute("UPDATE engineering_drawing_jobs SET model_hash='wrong'")
        self.db.commit()
        self.assertRaises(Problem, self.upgrade)
        self.assertEqual(len(cabinet.previews(self.db, "sample", workspace=True)), 1)

    def test_both_door_types_recognize_complete_archives(self):
        for kind in ("single", "double"):
            request = dict(self.payload, drawingProject="test")
            request["parameters"]["configuration"].update(kind=kind, templateId=f"AE-{kind.upper()}-02")
            rows = [dict(paper="A3", category=category, projectionEdition=bridge.PROJECTION_EDITION)
                    for category in bridge.print_parts(request).values()]
            self.assertFalse(drawings.requires_layout(request, rows))
            self.assertTrue(drawings.requires_layout(request, rows[:-1]))
            rows[-1].pop("projectionEdition")
            self.assertTrue(drawings.requires_layout(request, rows))


class Components(unittest.TestCase):
    def test_archived_category_aliases_share_the_same_lists(self):
        import ae_delivery_excel as excel
        import production_sources
        from test_production_sources import fixture

        data = fixture()
        baseline = production_sources.generate(**data)["book"]
        for row in data["delivery"]["rows"]:
            if row["kind"] in ("自制", "采购", "配套"):
                row["kind"] += "件"
        self.assertEqual(production_sources.generate(**data)["book"], baseline)
        kinds = ("自制", "自制件", "采购", "采购件", "配套", "配套件", "紧固件", "工艺")
        rows = [dict(no=str(i), name=k, code=k, spec="", material="", per=1, total=1, unit="件",
                     kind=k, source="", area="", note="", docs=[], points=[]) for i, k in enumerate(kinds)]
        bill = dict(rows=rows, issues=[], changes=[], cabinet="AE", revision="V01", bomRevision="", qty=1)
        with patch.object(excel, "workbook", side_effect=lambda title, columns, rows: rows):
            output = dict(excel.exports(bill))
        for k, expected in [("engineering", kinds), ("production", kinds[:2]), ("purchase", kinds[2:-1])]:
            self.assertEqual([v[1] for v in output[k]], list(expected))

    def test_complete_kit_only_describes_the_physical_parts_in_the_same_group(self):
        kits = bom.catalog_kits()
        for key, kit in kits.items():
            first, second = kit["members"]
            rows = [dict(key=f"item/{code}", code=code, per=1) for code in (first, second)]
            alerts = []
            bom.annotate_kits(rows, kits, lambda row, msg: alerts.append(msg))
            self.assertEqual(alerts, [])
            self.assertEqual([r["kitKey"] for r in rows], [key, key])
            self.assertEqual({r["kitCount"] for r in rows}, {1})
            fragment = [dict(key=f"item/{first}", code=first, per=1)]
            bom.annotate_kits(fragment, kits, lambda row, msg: alerts.append(msg))
            self.assertNotIn("kitKey", fragment[0])
            self.assertEqual(len(alerts), 1)

    def test_stay_selection_and_physical_instances_are_not_two_requirements(self):
        for count in (1, 2):
            source = dict(assemblyRole="stay", id="chosen", code="2519.000", perUnit=count, quantity=count * 3,
                          source="选配", unit="件", charged=False)
            sheet = dict(rows=[source], stayRule=dict(code=source["code"], name="门限位器"),
                         structurePlan=dict(controls=dict(leaves=[dict(hand="right")])))
            rows = [dict(key="kit/controls/门限位器", points=[], per=count, total=count * 3)]
            stops = ["aux/stop/0", "aux/stop/0/bottom"][:count]
            points = {"@reference": [dict(id=k, point=[1, 2, 3]) for k in stops + ["other"]]}
            bom.bind_stay(sheet, rows, points, self.fail,
                          lambda row, obj, xyz, side, _: row["points"].append(dict(side=side)),
                          lambda row, warning: self.fail(warning))
            self.assertEqual(len(rows), 1)
            self.assertFalse(rows[0]["charge"])
            self.assertEqual(rows[0]["note"], "、".join(["右门上框", "右门下框"][:count]))
            self.assertEqual([p["id"] for p in points["@reference"]], ["other"])
