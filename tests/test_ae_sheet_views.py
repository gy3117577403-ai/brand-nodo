"""AE fitting projections, using only synthetic cabinet-space triangles."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest

try:
    import ezdxf
    import numpy
    import shapely
except ModuleNotFoundError:
    raise unittest.SkipTest("装配投影测试需要 CAD Python") from None
if not hasattr(shapely, "union_all"):
    raise unittest.SkipTest("装配投影测试需要 Shapely 2")

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_sheet_views import _check_view, with_fittings


def box(x, y, z, x1, y1, z1):
    vertices = [(x, y, z), (x1, y, z), (x1, y1, z), (x, y1, z),
                (x, y, z1), (x1, y, z1), (x1, y1, z1), (x, y1, z1)]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
             (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    triangles = [t for a, b, c, d in faces for t in ((a, b, c), (a, c, d))]
    return dict(vertices=vertices, triangles=triangles)


def extent(items):
    points = [p[1:] for item in items if item["layer"] == "FITTING" for p in item["d"]]
    if points:
        x, y = zip(*points)
        return min(x), min(y), max(x), max(y)


class FittingProjectionTest(unittest.TestCase):
    def setUp(self):
        self.views = {k: [] for k in ("front", "left", "right", "rear", "above", "below")}
        self.mesh = dict(dimensions=dict(width=400, depth=250, height=570))

    def project(self, *solids):
        scene = {"placements": [{"solids": [solid]} for solid in solids]}
        args = self.views, self.mesh, scene
        before = deepcopy(args)
        result = with_fittings(*args)
        self.assertEqual(args, before, "不能留下投影缓存、改变原始孔或装配场景")
        return result

    def test_no_fittings_and_missing_native_view(self):
        self.views["front"].append(dict(op="circle", layer="VIEW", cx=0, cy=0, r=8, lw=.35))
        projected, bounds = self.project()
        self.assertEqual(projected, self.views)
        self.assertEqual(bounds, ((0, 0, 0), (400, 250, 570)))
        with self.assertRaisesRegex(ValueError, "缺少可见轮廓"):
            _check_view("front", [], (0, 0), (400, 570))
        doc = ezdxf.new()
        line = doc.modelspace().add_line((-200, -285), (200, 285))
        for center, size in [((1, 0), (400, 570)), ((0, 0), (400, 560))]:
            with self.assertRaisesRegex(ValueError, "尺寸或位置不符"):
                _check_view("front", [line], center, size)

    def test_internal_parts_are_only_hidden_outlines(self):
        projected, bounds = self.project(box(24, 30, 220, 70, 45, 236))
        self.assertEqual(bounds, ((0, 0, 0), (400, 250, 570)))
        self.assertEqual([item["layer"] for item in projected.pop("front")], ["HIDDEN"])
        self.assertFalse(any(projected.values()))

    def test_obscured_hole_and_partial_edge_keep_native_datum(self):
        cut = dict(op="circle", layer="VIEW", cx=-87, cy=0, r=7, lw=.35)
        through = dict(cut, layer="REFERENCE_OPPOSITE_HIDDEN")
        edge = dict(op="path", layer="VIEW", lw=.35, d=[["M", -130, 0], ["L", -40, 0]])
        self.views["front"] = [cut, dict(cut, cx=85), through, edge]
        outside = box(95, -15, 260, 130, 40, 312)
        projected, bounds = self.project(outside, box(104, -9, 272, 124, -2, 300))
        self.assertEqual(bounds, ((0, -15, 0), (400, 250, 570)))
        front = projected["front"]
        self.assertIn(dict(cut, layer="HIDDEN", lw=.18), front)
        self.assertIn(dict(cut, cx=85), front)
        self.assertIn(through, front)
        self.assertEqual(extent(front), (-105, -27, -70, 25))
        self.assertEqual(extent(projected["left"]), (-140, -27, -125, 25))
        self.assertIsNone(extent(projected["rear"]))
        self.assertEqual(sum(i["layer"] == "FITTING" for i in front), 1)
        spans = {(i["layer"], *sorted(p[1] for p in i["d"])) for i in front
                 if i["op"] == "path" and i["layer"] != "FITTING"}
        self.assertEqual(spans, {("VIEW", -130, -105), ("HIDDEN", -105, -70), ("VIEW", -70, -40)})

    def test_first_angle_projection_and_accessory_envelope(self):
        projected, bounds = self.project(box(30, 45, 570, 60, 76, 611))
        self.assertEqual(bounds, ((0, 0, 0), (400, 250, 611)))
        self.assertEqual({k: extent(v) for k, v in projected.items()}, {
            "front": (-170, -326, -140, -285), "rear": (140, -326, 170, -285),
            "left": (-80, -326, -49, -285), "right": (49, -326, 80, -285),
            "below": (-170, 49, -140, 80), "above": None})
        projected, bounds = self.project(box(120, 100, -80, 350, 215, 0))
        self.assertEqual(bounds[0], (0, 0, -80))
        self.assertEqual(extent(projected["above"]), (-80, -25, 150, 90))
        self.assertIsNone(extent(projected["below"]))

    def test_open_frame_keeps_real_aperture_and_edge_on_reference(self):
        corners = [(-1, -1), (-1, 1), (1, 1), (1, -1)]
        vertices = [(200+x*r, -10, 285+z*r) for r in (30, 15) for x, z in corners]
        triangles = [t for a, b in ((0, 1), (1, 2), (2, 3), (3, 0))
                     for t in ((a, b, b+4), (a, b+4, a+4))]
        hole = dict(op="circle", layer="VIEW", cx=0, cy=0, r=5, lw=.35)
        self.views["front"] = [hole, dict(hole, cx=22)]
        projected, _ = self.project(dict(vertices=vertices, triangles=triangles))
        self.assertIn(hole, projected["front"])
        self.assertIn(dict(hole, cx=22, layer="HIDDEN", lw=.18), projected["front"])
        self.assertEqual(extent(projected["right"]), (135, -30, 135, 30))

    def test_invalid_mesh_is_rejected(self):
        solid = box(20, 20, 50, 50, 80, 100)
        for change in [dict(triangles=[]), dict(triangles=[(-1, 1, 2)]),
                       dict(triangles=[(0, 1, 8)]), dict(vertices=[(float("nan"), 1, 2)])]:
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "有效网格"):
                self.project(dict(solid, **change))


if __name__ == "__main__":
    unittest.main()
