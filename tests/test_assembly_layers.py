"""Focused tests for the six-view DWG layer and same-revision SVG endpoints."""
import json
from pathlib import Path
import sqlite3
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import engineering_assembly_layers as layers
import engineering_drawings as drawings
from workspace_common import Problem


def entity(kind, layer, **kwargs):
    result = Mock()
    result.dxftype.return_value = kind
    result.dxf = SimpleNamespace(layer=layer, **kwargs)
    result.ocs.return_value.to_wcs.side_effect = lambda v: v
    return result


class ProjectionTests(unittest.TestCase):
    def test_only_the_opposite_opening_moves_and_remains_in_the_dwg(self):
        hidden = "REFERENCE_BOTTOM_HIDDEN"
        visible = "REFERENCE_BOTTOM_VISIBLE"
        contours = {hidden: [("line", ((150, 95), (450, 95))), ("circle", ((100, 100), 6.5))]}
        far = entity("LINE", hidden, start=(150, 95), end=(378, 95))
        real = entity("LINE", visible, start=(150, 95), end=(450, 95))
        fold = entity("LINE", hidden, start=(20, 95), end=(520, 95))
        other = entity("CIRCLE", hidden, center=(100, 100), radius=15)
        cut = entity("CIRCLE", hidden, center=(100, 100), radius=6.5)
        doc = Mock()
        doc.modelspace.return_value = [far, real, fold, other, cut]
        self.assertEqual(layers.separate(doc, contours), {hidden: 2})
        self.assertEqual([e.dxf.layer for e in doc.modelspace()], [layers.LAYER, visible, hidden, hidden, layers.LAYER])
        doc.layers.new.return_value.off.assert_called_once()
        self.assertEqual(layers.separate(doc, contours), {})

    def test_arc_with_same_center_on_other_half_does_not_match(self):
        e = entity("ARC", "hidden", center=(1, 0), radius=1)
        edge = [("arc", ((1, 0), 1, 0, layers.math.pi))]
        e.vertices.return_value = [(2, 0), (1, 1), (0, 0)]
        self.assertTrue(layers.matches(e, edge))
        e.vertices.return_value = [(0, 0), (1, -1), (2, 0)]
        self.assertFalse(layers.matches(e, edge))

    def test_mirrored_center_is_not_mirrored_twice(self):
        v = dict(id="bottom", hiddenLayer="bottom-hidden", uAxis=[1, 0, 0], vAxis=[0, -1, 0])
        note = dict(id="x", view="top", worldCenter=[250, 100, 800])
        info = dict(holes=[dict(id="x", face="top", type="profile")], holeAnnotations=[note],
                    assemblyLayout=dict(views=[v]))
        template = SimpleNamespace(project_point=lambda view, xyz: [xyz[0], 250 - xyz[1]])
        shapes = SimpleNamespace(vertices=lambda h: [(-3, -2), (3, -2), (2, 2)], arc=lambda a, b: None)
        with patch.dict(sys.modules, assembly_template=template, cut_shapes=shapes):
            result = layers.project_contours(info, {"top": v}, True)
        self.assertEqual(result["bottom-hidden"][0][1][0][:2], [253, 148])
        self.assertEqual(result["bottom-hidden"][0][1][1][:2], [247, 148])

    def test_hidden_preview_requires_distinct_content_with_same_frame(self):
        primary = b'<svg width="1"><path d="M0,0"/></svg>'
        other = b'<svg width="1"><path d="M2,3"/></svg>'
        entry = dict(category="assembly", part="assembly")
        with patch.object(drawings, "sheet_preview", return_value=other):
            self.assertEqual(drawings.hidden_preview(None, entry, "preview/assembly-hidden.svg", primary), other)
            for data in [other, primary.replace(b'"1"', b'"2"')]:
                with self.assertRaises(drawings.PreviewError):
                    drawings.hidden_preview(None, entry, "preview/assembly-hidden.svg", data)
            with self.assertRaises(drawings.PreviewError):
                drawings.hidden_preview(None, entry, "preview/other.svg", primary)

    def test_hidden_preview_cannot_cross_projects_revisions_or_workspaces(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript(drawings.SCHEMA)
        for revision in (1, 2):
            sheet = dict(key="d1", category="assembly", name="总装")
            if revision == 2:
                sheet["hasHiddenLines"] = True
            db.execute("INSERT INTO engineering_drawing_jobs VALUES(1,'item',?,?,?,'ready',?,NULL,'')",
                       (revision, str(revision), "same", json.dumps([sheet])))
        db.execute("INSERT INTO engineering_drawing_files VALUES('2','d1-hidden.svg','总装.svg',?)", (b"svg",))
        with patch.object(drawings, "base_index", return_value=None):
            for version in (1, 2):
                current = drawings.public_drawings(db, "item", version, True, {}, None, None, False, "/files")
                self.assertEqual("hiddenPreview" in current["sheets"][0], version == 2)
        self.assertEqual(drawings.artifact(db, "item", 2, True, {}, None, None, "d1-hidden.svg")[1], b"svg")
        for args in [("item", 1, True), ("other", 2, True), ("item", 2, False)]:
            with self.assertRaises(Problem) as err:
                drawings.artifact(db, *args, {}, None, None, "d1-hidden.svg")
            self.assertEqual(err.exception.status, 404)
        with self.assertRaises(Problem):
            drawings.artifact(db, "item", 2, True, {}, None, None, "d1-hidden.dwg")
