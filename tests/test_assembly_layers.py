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

    def test_body_weld_uses_its_own_six_views_and_skips_door_and_mount(self):
        weld = SimpleNamespace(compose=Mock())
        layers.adapt_assembly(True)["weld_drawing"](weld)
        views = [dict(id=k, origin=[27, 150], size=[200, 120], hiddenLayer="source-" + k,
                      uAxis=[1, 0, 0], vAxis=[0, 1, 0]) for k in ("top", "bottom")]
        weld.compose.__wrapped__.return_value = {"sourceLayout": dict(views=views, plotRatio=8)}
        params = dict(holes=[dict(id=k, face=k, type="circle", diameter=13) for k in ("top", "door", "mount")])
        notes = Mock(return_value=[dict(id="top", view="top", worldCenter=[50, 100, 800])])
        template = SimpleNamespace(hole_annotations=notes, project_point=lambda v, p: [v["origin"][0]+p[0], p[1]])
        doc = Mock()
        far = entity("CIRCLE", "source-bottom", center=(77, 100), radius=6.5)
        doc.modelspace.return_value = [far]
        cad = SimpleNamespace(readfile=Mock(return_value=doc))
        with patch.dict(sys.modules, assembly_template=template, cut_shapes=Mock(), parameters=SimpleNamespace(face_specs=lambda p: []),
                        drawings=Mock(), ezdxf=cad, **{"ezdxf.enums": Mock()}):
            weld.compose("door_weld", params, Path("job"), {})
            cad.readfile.assert_not_called()
            info = weld.compose("body_weld", params, Path("job"), {})
        self.assertEqual(notes.call_args.args[0]["holes"], params["holes"][:1])
        self.assertEqual(info["oppositeEdges"], {"source-bottom": 1})
        self.assertEqual(far.dxf.layer, layers.LAYER)
        self.assertEqual([v["name"] for v in views], ["俯视（顶板）", "仰视（底板）"])
        doc.saveas.assert_called_once_with(Path("job/drawing/body_weld.dxf"))

    def test_hidden_preview_requires_distinct_content_with_same_frame(self):
        primary = b'<svg width="1"><path d="M0,0"/></svg>'
        other = b'<svg width="1"><path d="M2,3"/></svg>'
        entry = dict(category="assembly", part="assembly")
        with patch.object(drawings, "sheet_preview", return_value=other):
            self.assertEqual(drawings.hidden_preview(None, entry, "preview/assembly-hidden.svg", primary), other)
            weld = dict(category="weld", part="body_weld")
            self.assertEqual(drawings.hidden_preview(None, weld, "preview/body_weld-hidden.svg", primary), other)
            with self.assertRaises(drawings.PreviewError):
                drawings.hidden_preview(None, weld, "preview/assembly-hidden.svg", primary)
            with self.assertRaises(drawings.PreviewError):
                drawings.hidden_preview(None, dict(category="weld", part="door_weld"), "preview/door_weld-hidden.svg", primary)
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
                # A saved revision always supplies its payload, including when it predates A3.
                payload = {"parameters": {"revision": f"V{version:02}", "holes": []}}
                current = drawings.public_drawings(db, "item", version, True, {}, None, payload, False, "/files")
                self.assertEqual("hiddenPreview" in current["sheets"][0], version == 2)
        self.assertEqual(drawings.artifact(db, "item", 2, True, {}, None, None, "d1-hidden.svg")[1], b"svg")
        for args in [("item", 1, True), ("other", 2, True), ("item", 2, False)]:
            with self.assertRaises(Problem) as err:
                drawings.artifact(db, *args, {}, None, None, "d1-hidden.svg")
            self.assertEqual(err.exception.status, 404)
        with self.assertRaises(Problem):
            drawings.artifact(db, "item", 2, True, {}, None, None, "d1-hidden.dwg")
