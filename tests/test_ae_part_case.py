"""Geometry-level AE case drawing regressions without the native CAD runtime."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_part_case import _edge, _fold, _hinges, _rear, _return
from ae_sheet_fit import check_print
from ae_sheet_marks import Paper


def line(a, b, c, d, layer="VIEW"):
    return dict(op="path", layer=layer, lw=.35, d=[["M", a, b], ["L", c, d]])


def ring(x, y, radius, layer="VIEW"):
    return dict(op="circle", layer=layer, lw=.35, cx=x, cy=y, r=radius)


def page(part="wrap", ratio=4):
    return Paper(dict(key="formed_"+part, ratio=ratio, width=420, height=297, items=[]))


def labels(g):
    return [item["text"] for item in g.items if item["op"] == "text"]


def section(sign):
    # The stock gauge is 1.5. Rounded bend tangencies stop short of the
    # theoretical corner at (178, ±110). The other layer is not part geometry.
    return [line(180, sign*100, 198, sign*100), line(198, sign*101.5, 180, sign*101.5),
            line(178, sign*102, 178, sign*109), line(184, sign*116, 179, sign*111),
            line(176, sign*102, 176, sign*109, "HIDDEN")]


class CaseDrawingTest(unittest.TestCase):
    def test_fold_in_both_viewing_directions_uses_theoretical_sharp(self):
        for sign, name in [(-1, "bottom"), (1, "wrap")]:
            with self.subTest(part=name):
                view = section(sign)
                original = deepcopy(view)
                self.assertEqual(_return(view, 200, 116, sign, 1.5),
                                 (178, 100, 101.5, 110, 184, 1))
                g = page(name, 2 if sign < 0 else 4)
                with patch.object(g, "detail") as detail:  # Native clipping runs in the CAD worker.
                    datum, angle, note = _fold(g, "A", view, (125, 100), (337, 154), 200, 116, sign, 1.5)
                self.assertEqual(detail.call_args.args[2], (189, sign*108))
                self.assertEqual((datum, angle), (101.5, "135°"))
                self.assertIn("折边深度 16，原图 16.5，待核", note)
                self.assertIn("8.49", labels(g))
                self.assertEqual(view, original)
                check_print(g.sheet)

    def test_unverified_section_cannot_fall_back_to_reference_dimensions(self):
        with self.assertRaisesRegex(ValueError, "料厚"):
            _return(section(1), 200, 116, 1, 2)
        with self.assertRaisesRegex(ValueError, "轮廓"):
            _return(section(1)[:3], 200, 116, 1, 1.5)

    def test_witness_finds_actual_mitred_edge(self):
        view = [line(50, -60, 50, 70), line(50, -74, 50, 72, "HIDDEN"), line(44, -76, 35, -66)]
        self.assertEqual(_edge(view, 0, 50), -60)
        self.assertEqual(_edge(view, 1, -76), 44)
        with self.assertRaisesRegex(ValueError, "界线"):
            _edge(view, 0, 46)

    def test_hinge_pair_uses_actual_station_and_mirrors_the_detail(self):
        mesh = {"parameters": {"hingeMachining": {"sides": "installed", "levels": [60, 510]}}}
        for side in (-1, 1):
            view = [ring(189.5*side, y+d, 2.5) for y in (-225, 225) for d in (-8.75, 8.75)]
            g = page()
            with patch.object(g, "detail") as detail:
                note = _hinges(g, view, (115, 105), 400, 570, mesh, side)
            self.assertEqual(detail.call_args.args[2], (189.5*side, -225))
            self.assertIn("左侧" if side == -1 else "右侧", note)
            self.assertEqual(labels(g).count("60"), 2)
            self.assertTrue({"10.5", "450", "17.5", "4-Ø5"} <= set(labels(g)))
            check_print(g.sheet)
            with self.assertRaises(ValueError):
                _hinges(page(), view, (115, 105), 400, 570, mesh, -side)
            view[-1]["cy"] += 1
            with self.assertRaisesRegex(ValueError, "轴线"):
                _hinges(page(), view, (115, 105), 400, 570, mesh, side)

    def test_unpunched_and_legacy_two_sided_hinges_are_distinct(self):
        absent = {"parameters": {"hingeMachining": {"sides": "none"}}}
        g = page()
        self.assertIn("无铰链安装孔", _hinges(g, [], (115, 105), 400, 570, absent, -1))
        self.assertFalse(g.items)
        circles = [ring(x, y, 2.5) for x in (-189.5, 189.5)
                   for y in (-236.25, -218.75, 218.75, 236.25)]
        with patch.object(g, "detail"):
            self.assertIn("两侧对称", _hinges(g, circles, (115, 105), 400, 570, {"parameters": {}}, -1))
        self.assertIn("8-Ø5", labels(g))
        with self.assertRaisesRegex(ValueError, "无孔"):
            _hinges(page(), circles, (115, 105), 400, 570, absent, -1)

    def test_mounting_bore_dimensions_use_concentric_through_edge(self):
        rings = [ring(x, y, r, "HIDDEN") for x in (-180, 180) for y in (-265, 265)
                 for r in (8.4, 5.25, 4.25)]
        rings.append(ring(-189.5, 236.25, 2.5))
        original = deepcopy(rings)
        for side in (-1, 1):
            g = page()
            self.assertEqual(_rear(g, rings, (115, 105), 400, 570, side), 8.5)
            self.assertTrue({"20", "360", "530", "570", "4-Ø8.5 柜背挂装孔"} <= set(labels(g)))
            check_print(g.sheet)
            self.assertEqual(rings, original)
        with self.assertRaisesRegex(ValueError, "压凸孔"):
            _rear(page(), rings[1:], (115, 105), 400, 570, -1)


if __name__ == "__main__":
    unittest.main()
