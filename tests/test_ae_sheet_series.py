"""A3 fit, mirrored leaves and projection cache isolation without a CAD install."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_projection_check import expected_projection, projection_axes, check_projection
from ae_sheet_bridge import print_parts, sheet_title
from ae_sheet_fit import check_print
from ae_sheet_frame import frame_items
from ae_sheet_marks import Paper
from ae_sheet_orthography import model_bounds, series_adapters, _directions, _layers
from ae_sheet_series import annotate_series, series_layouts


def fixture(double=False, mirror=False, no_braces=False):
    w, h, d = 1000, 1000 if double else 1800, 300 if double else 600
    params = dict(width=w, height=h, depth=d, revision="V03", holes=[],
                  configuration=dict(version=2, kind="double" if double else "single",
                                     templateId="AE-DOUBLE-02" if double else "AE-SINGLE-02"),
                  structureMachining={"braceDisabled": no_braces})
    request = dict(parameters=params, doorHinge="right" if mirror else "", drawingProject="AE")
    pieces = {}

    def part(name, x, y, z, width, depth, height):
        pieces[name] = dict(id=name, code=name, bounds=[[x, y, z], [x+width, y+depth, z+height]],
                            size=[width, depth, height])

    part("wrap", 0, 5, 0, w, d-5, h)
    part("top", 1.5, 5, h-22, w-3, d-6.6, 22)
    part("bottom", 1.5, 5, 0, w-3, d-6.6, 22)
    part("mount", 27.5, d-40, 17.5, w-55, 15, h-35)
    part("door", 2.5, 0, 3, 510 if double else 995, 21.5 if double else 15, h-6)
    if double:
        part("door_right", 502.5, 0, 3, 495, 15, h-6)
    for suffix in ("", "_right") if double else ("",):
        right = bool(suffix) or mirror
        for i in range(3 if double else 4):
            part(f"hinge_{i}"+suffix, 986.2 if right else 4.5, 3.15, 45+i*(h-115)/(2 if double else 3),
                 9.3, 9.5, 25)
        if not no_braces:
            for j, x in enumerate((27.5, 425.5 if double else 925.5)):
                part(("brace_left", "brace_right")[j]+suffix, w-x-12 if right else x, 2, 30, 12, 15, h-60)
    for i in range(6):
        part(f"stud_{i}", (46, 496, 946)[i//2], d-33.5, h-31.5 if i%2 else 23.5, 8, 32, 8)
    mesh = dict(parameters=params, dimensions=dict(width=w, height=h, depth=d), parts=list(pieces.values()))
    return request, mesh, pieces


def rectangles(part, pieces):
    lo, hi = model_bounds(part, pieces)
    size = [b-a for a, b in zip(lo, hi)]
    views = {}
    for key, (u, v) in projection_axes(part).items():
        a, b = size[abs(u)-1]/2, size[abs(v)-1]/2
        corners = [(-a, -b), (a, -b), (a, b), (-a, b)]
        views[key] = [dict(op="path", layer="VIEW", lw=.35, d=[["M", *x], ["L", *y]])
                      for x, y in zip(corners, corners[1:]+corners[:1])]
    return views


class SeriesTests(unittest.TestCase):
    def test_dynamic_a3_rails_share_one_datum_per_orthographic_axis(self):
        for double, mirror, no_braces in ((False, True, False), (True, False, False), (False, False, True)):
            request, mesh, pieces = fixture(double, mirror, no_braces)
            pages = print_parts(request)
            self.assertEqual(len(pages), 9+2*double-no_braces)
            for part in pages:
                with self.subTest(part=part, mirror=mirror, double=double, no_braces=no_braces):
                    views = rectangles(part, pieces)
                    ratio, pos = next(series_layouts(part, views))
                    if part in ("assembly", "body_weld"):
                        self.assertEqual(pos["front"][0], pos["above"][0])
                        self.assertEqual(pos["front"][1], pos["rear"][1])
                    page = dict(key=part, ratio=ratio, width=420, height=297,
                                bom=[dict(qty="1", name="板件")]*3 if part.startswith("door") else [],
                                title=dict(name=sheet_title(part, request)[1], number="AE00", revision="V03"))
                    page["items"] = frame_items(page)
                    self.assertEqual(annotate_series(Paper(page), part, pos, views, views, mesh, pieces, request,
                                                     ["工程核对。"], None, None), [])
                    check_print(page)
                    captions = [q["text"] for q in page["items"] if q["op"] == "text"]
                    self.assertIn(f"1:{ratio:g}", captions)
                    if part == "assembly":
                        self.assertIn("1000", captions)
                        self.assertIn("300" if double else "600", captions)
                    if part in ("door_weld", "door_right_weld") and double:
                        self.assertIn("510" if part == "door_weld" else "495", captions)
                        self.assertIn("左门板焊接" if part == "door_weld" else "右门板焊接", captions)

    def test_each_weld_leaf_has_its_own_hinges_and_braces(self):
        _, _, pieces = fixture(double=True)
        left = expected_projection("door_weld", pieces)
        right = expected_projection("door_right_weld", pieces)
        self.assertIn("brace_right", left["front"])
        self.assertIn("brace_right_right", right["front"])
        self.assertFalse(set(left["front"]) & set(right["front"]))
        ga = expected_projection("assembly", pieces)
        self.assertEqual(set(ga["front"]), {"wrap", *left["front"], *right["front"]})
        self.assertEqual(ga["left"], ["door_right"])
        self.assertEqual(ga["right"], ["door"])
        self.assertEqual(len(ga["rear"]), 8)
        self.assertIn("hinge_1_right", right["section"])
        self.assertNotIn("hinge_2_right", right["section"])
        _, _, pieces = fixture(mirror=True)
        pieces["door"]["group"] = "door_right"
        self.assertIn("door", expected_projection("door_weld", pieces)["front"])

    def test_right_panel_cannot_reuse_left_projection(self):
        _, _, pieces = fixture(double=True)
        panel = "formed_door_right"
        views = rectangles(panel, pieces)
        self.assertEqual(check_projection(panel, views, pieces),
                         {"main": ["door_right"], "side": ["door_right"]})
        with self.assertRaisesRegex(ValueError, "door_right"):
            check_projection(panel, rectangles("formed_door", pieces), pieces)

    def test_native_axis_convention_and_cache_are_consistent(self):
        expected = {"front": (0, -1, 0), "rear": (0, 1, 0), "above": (0, 0, -1),
                    "below": (0, 0, 1), "left": (1, 0, 0), "right": (-1, 0, 0)}
        self.assertEqual({k: n for k, u, v, n in _directions("assembly")}, expected)
        for name in print_parts(fixture(double=True)[0]):
            for view in projection_axes(name):
                self.assertTrue(all(layer.startswith("REFERENCE_") for layer in _layers(view)))
        base = dict(assembly="cab", brace="rail", other="extra")
        module = SimpleNamespace(keys=lambda: dict(projections=dict(base), cuts={"brace": "flat"}), digest=tuple)
        series_adapters({"assembly", "formed_brace"})["incremental"](module)
        actual = module.keys()
        self.assertNotEqual(base["assembly"], actual["projections"]["assembly"])
        self.assertNotEqual(base["brace"], actual["projections"]["brace"])
        self.assertEqual(base["other"], actual["projections"]["other"])
        self.assertEqual(actual["cuts"], {"brace": "flat"})


if __name__ == "__main__":
    unittest.main()
