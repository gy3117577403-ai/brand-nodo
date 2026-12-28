"""Synthetic outlines and solids only. No shop drawings or customer data."""

from math import sqrt
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from production_geometry import cut_sizes, mesh_areas


def line(x0, y0, x1, y1):
    return f"0\nLINE\n8\nCUT\n10\n{x0}\n20\n{y0}\n11\n{x1}\n21\n{y1}\n"


def rectangle(x, y, w, h):
    # Out of order and with mixed segment directions.
    return (line(x, y, x + w, y) + line(x + w, y + h, x, y + h)
            + line(x, y, x, y + h) + line(x + w, y, x + w, y + h))


def dxf(body, units=4):
    text = (f"0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n{units}\n0\nENDSEC\n"
            f"0\nSECTION\n2\nENTITIES\n{body}0\nENDSEC\n0\nEOF\n")
    return text.replace("\n", "\r\n").encode()


def model(*ids, dual=False):
    config = (dict(kind="double", templateId="AE-DOUBLE-02") if dual else
              dict(kind="single", templateId="AE-SINGLE-02"))
    parts = [dict(id=i, code="brace" if i.startswith("brace_") else i, thickness=1, size=[15, 9, 5])
             for i in ids]
    return dict(parameters=dict(configuration=config), parts=parts)


def flat(key, label):
    return dict(key=key, category="flat", name=label + "展开图", code="")


class CutSizesTests(unittest.TestCase):
    def test_single_sheet_order_independent_of_longer_edge_and_manifest_position(self):
        names = ("底板", "加强件", "安装板", "顶板", "围板", "门板")
        rows = [flat("d" + str(i), name) for i, name in enumerate(names, start=21)]
        files = {r["key"] + ".dxf": dxf(rectangle(-10, 7, 47.124, 19.877)) for r in rows}
        rows.append(dict(key="d4", name="顶板零件图", category="formed", code="top"))
        mesh = model("wrap", "door", "brace_left", "brace_right", "mount", "bottom", "top", "hinge")
        sizes = cut_sizes(rows, files, mesh)
        self.assertEqual(set(sizes), {"top", "bottom", "door", "mount", "wrap", "brace"})
        for key, item in sizes.items():
            expected = (47.12, 19.88) if key in ("wrap", "brace") else (19.88, 47.12)
            self.assertEqual((item["length"], item["width"]), expected)
            self.assertEqual("review" in item, key in ("bottom", "mount"))
        rows[-1]["name"] = "顶板成形设计图"
        self.assertIn("排料方向待核", cut_sizes(rows, files, mesh)["top"]["review"])

    def test_two_door_blanks_are_independent(self):
        rows = [flat("d2", "右门板"), flat("d7", "左门板"),
                dict(key="d3", category="formed", code="door", name="左门板设计图"),
                dict(key="d5", category="formed", code="door_right", name="右门板设计图")]
        mesh = model("door", "door_right", dual=True)
        files = {"d2.dxf": dxf(rectangle(13, 8, 51, 82)), "d7.dxf": dxf(rectangle(13, 8, 63, 82))}
        self.assertEqual(cut_sizes(rows, files, mesh), {
            "door": {"length": 63, "width": 82}, "door_right": {"length": 51, "width": 82}})
        self.assertIn("待核", cut_sizes(rows[:-1], files, mesh)["door_right"]["review"])
        del files["d2.dxf"]
        sizes = cut_sizes(rows, files, mesh)
        self.assertEqual(sizes["door"]["length"], 63)
        self.assertIsNone(sizes["door_right"]["length"])
        self.assertIn("待核", sizes["door_right"]["review"])

    def test_arc_covers_only_its_sweep_and_holes_are_internal(self):
        arc = "0\nARC\n8\nCUT\n10\n5\n20\n3\n40\n5\n50\n270\n51\n90\n"
        outline = arc + line(3, -2, 5, -2) + line(3, -2, 3, 8) + line(3, 8, 5, 8)
        holes = rectangle(4, 2, 1, 1) + "0\nCIRCLE\n8\nCUT\n10\n7\n20\n3\n40\n1\n"
        size = cut_sizes([flat("d1", "围板")], {"d1.dxf": dxf(outline + holes)}, model("wrap"))
        self.assertEqual(size["wrap"], {"length": 7, "width": 10})

    def test_no_formed_or_partial_fallback_for_invalid_files(self):
        outline = rectangle(2, 3, 8, 13)
        for raw in (b"", b"AutoCAD Binary DXF", dxf(outline)[:-5], dxf(outline, units=1),
                    dxf(outline.replace("LINE", "SPLINE", 1)), dxf(outline.replace("CUT", "BEND", 1)),
                    dxf(outline + "67\n1\n"), dxf(outline + "230\n-1\n"), dxf(outline + "31\n2\n"),
                    dxf(outline.replace("10\n2\n", "10\nnan\n", 1)), dxf(line(0, 0, 3, 4)),
                    dxf(line(0, 0, 3, 4) + line(3, 4, 0, 0)),
                    dxf(outline + rectangle(21, 6, 7, 4)), dxf(outline + line(2, 3, 0, 0)),
                    dxf(outline + "0\nCIRCLE\n8\nCUT\n10\n9\n20\n5\n40\n4\n")):
            with self.subTest(raw=raw):
                item = cut_sizes([flat("d1", "门板")], {"d1.dxf": raw}, model("door"))["door"]
                self.assertIsNone(item["length"])
                self.assertIsNone(item["width"])
                self.assertIn("待核", item["review"])

    def test_reject_ambiguous_or_unrelated_sheets_and_mixed_braces(self):
        files = {"d1.dxf": dxf(rectangle(1, 6, 81, 13))}
        row = flat("d1", "加强件")
        mesh = model("brace_left", "brace_right")
        for rows in ([row, flat("d2", "加强件")], [row, flat("d1", "顶板")], [dict(row, part="other")],
                     [dict(row, code="wrong")], [dict(row, category="formed")], [flat("d1", "附件")]):
            self.assertIsNone(cut_sizes(rows, files, mesh)["brace"]["length"])
        mesh["parts"][0]["thickness"] = 2
        self.assertIsNone(cut_sizes([row], files, mesh)["brace"]["length"])
        mesh["parameters"]["configuration"]["templateId"] = "unregistered"
        self.assertIn("模板", cut_sizes([row], files, mesh)["brace"]["review"])


def solid(key):
    # A right tetrahedron with separate vertex records at each face boundary.
    points = [(2, 4, 1), (12, 4, 1), (2, 14, 1), (2, 4, 11)]
    faces = [(0, 2, 1), (0, 1, 3), (0, 3, 2), (1, 2, 3)]
    return dict(id=key, valid=True, solids=1, vertices=[points[i] for face in faces for i in face],
                triangles=[[i, i + 1, i + 2] for i in range(0, 12, 3)])


class MeshAreaTests(unittest.TestCase):
    def test_area_in_square_metres_and_one_total_per_group(self):
        mesh = dict(parts=[solid("top"), solid("brace_left"), solid("brace_right"), solid("hinge")])
        areas = {row["key"]: row["area"] for row in mesh_areas(mesh)}
        expected = 50 * (3 + sqrt(3)) / 1e6
        self.assertEqual(set(areas), {"top", "brace"})
        self.assertAlmostEqual(areas["top"], expected, places=12)
        self.assertAlmostEqual(areas["brace"], 2 * expected, places=12)

    def test_bad_instance_omits_its_whole_group_only(self):
        good = solid("top")
        bad = solid("brace_right")
        for changes in (dict(valid=False), dict(triangles=bad["triangles"][:-1]),
                        dict(triangles=[[0, 1, -1]]), dict(triangles=[[0, 1, 101]]),
                        dict(triangles=[[0, 1, 2], [2, 1, 0]]),
                        dict(vertices=[(0, float("inf"), 1)] + bad["vertices"][1:])):
            parts = [good, solid("brace_left"), dict(bad, **changes)]
            self.assertEqual(mesh_areas(dict(parts=parts)), mesh_areas(dict(parts=[good])))


if __name__ == "__main__":
    unittest.main()
