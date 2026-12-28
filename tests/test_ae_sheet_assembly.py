"""Regression checks for AE single-door dimensions on a fixed A3 plot."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_sheet_assembly import Assembly, _bore_edges, _check_labels, mounting_pattern
from ae_sheet_layout import _cabinet, _locate
from ae_sheet_fit import try_mark
from ae_sheet_marks import Paper


def rear(diameter=8.5):
    return [dict(layer=layer, op="circle", cx=x, cy=y, r=d/2)
            for x in (-180, 180) for y in (-265, 265)
            for layer, d in (("HIDDEN", 4), ("VIEW", 16.8), ("VIEW", 10.5), ("VIEW", diameter))]


def paper():
    g = Paper(dict(key="assembly", ratio=6, items=[]))
    g.detail = Mock()  # Native clipping is exercised separately by the CAD worker.
    return g


def labels(g):
    return [it["text"] for it in g.items if it["op"] == "text"]


class AssemblyTest(unittest.TestCase):
    def setUp(self):
        self.mesh = dict(dimensions=dict(width=400, height=570, depth=250), hinge=[9.05, 7.9, 0])
        self.pieces = dict(door=dict(bounds=[[2.5, 0, 3], [397.5, 15, 567]]), wrap={},
                           mount=dict(bounds=[[27.5, 222.5, 17.5], [372.5, 225, 552.5]]))
        # Keep the original rig to test the dimension routines independently
        # of the new placement search.
        self.pos = dict(front=(161, 146), left=(67, 146), right=(256, 146), rear=(353, 146),
                        above=(161, 48), below=(161, 244))

    def test_one_small_through_bore_per_concentric_stack(self):
        entities = rear()
        self.assertEqual(mounting_pattern(entities, 400, 570), ([-180, 180], [-265, 265], 8.5))
        for broken in (entities[:-1], entities[:-1]+[dict(entities[-1], r=5)]):
            with self.assertRaisesRegex(ValueError, "背部四角"):
                mounting_pattern(broken, 400, 570)

    def test_bore_detail_ignores_edges_seen_through_the_hole_not_its_rim(self):
        inside = dict(layer="VIEW", op="path", d=[["M", 180, -265], ["L", 182, -267]])
        beyond = dict(inside, d=[["M", 180, -265], ["C", 190, -265, 181, -265, 182, -267]])
        source = rear() + [inside, beyond]
        snapshot = deepcopy(source)
        self.assertEqual(list(_bore_edges(source, 180, -265, 8.5)), rear()+[beyond])
        self.assertEqual(source, snapshot)

    def test_cover_expands_paper_rails_without_moving_the_case_datums(self):
        g = paper()
        overhang = _cabinet(g, "assembly", self.pos, self.mesh, self.pieces,
                            ((-30, -30.1, 0), (430, 250, 630)))
        self.assertEqual(overhang, (5, 5, 10))
        self.assertTrue({"400", "570", "250 柜深", "460", "630", "280.1 含附件"} <= set(labels(g)))
        left = self.pos["front"][0] - 230/g.ratio
        height = next(it for it in g.items if it.get("text") == "564")
        self.assertLess(height["x"], left)

    def test_model_dimensions_and_review_flag_do_not_force_original_values(self):
        for bore in (8.5, 10):
            g = paper()
            assembly = Assembly(rear(bore), self.mesh, self.pieces, None)
            _cabinet(g, "assembly", self.pos, self.mesh, self.pieces, None)
            assembly.draw(g, self.pos, {"front": []}, {})
            assembly.check(g, [])
            for expected in ("400", "570", "395", "564", "250 柜深", "345", "535", "27.5",
                             "17.5", "360", "530", f"4-Ø{bore} 通孔"):
                self.assertIn(expected, labels(g))
            self.assertEqual(labels(g).count("20"), 2)
            self.assertEqual("原图 Ø10，孔径待核" in labels(g), bore != 10)
            self.assertNotIn("B", labels(g))
            self.assertEqual(assembly.cut_letter(0), "B")
            self.assertEqual(g.detail.call_args.args[2:], ((184, -269), (234, 41), 24))
            g.items[:] = [item for item in g.items if item.get("text") != "530"]
            with self.assertRaisesRegex(ValueError, "530"):
                assembly.check(g, [])

    def test_left_right_door_edge_and_lock_location_are_measured_once(self):
        for sign, side in ((1, "left"), (-1, "right")):
            for kind, inset, w, h, ratio in (("MS813", 55, 15.5, 17.5, 2), ("MS821", 35, 14, 58.5, 3)):
                with self.subTest(side=side, kind=kind):
                    u = sign*(197.5-inset)
                    scene = dict(placements=[dict(id="K", type="lock", point=[200+u, 0, 285])])
                    request = dict(lockPlan=[dict(id="K", kind=kind, holes=[])])
                    saved = deepcopy((self.pieces, scene, request))
                    view = [dict(lock="K", layer="FITTING", op="path",
                                 d=[["M", u+w, -h], ["L", u+w, h], ["L", u-w, h]]),
                            dict(lock="other", layer="FITTING", op="path",
                                 d=[["M", -190, 150], ["L", 190, 150]])]
                    assembly = Assembly(rear(), self.mesh, self.pieces, scene)
                    g = paper()
                    self.mesh["hinge"][0] = 200-sign*190.95
                    _cabinet(g, "assembly", self.pos, self.mesh, self.pieces, None)
                    assembly.draw(g, self.pos, {"front": view}, request)
                    self.assertEqual(g.detail.call_args.kwargs["ratio"], ratio)
                    self.assertIn(str(inset), labels(g))
                    self.assertIn("282", labels(g))
                    self.assertEqual([assembly.cut_letter(i) for i in range(2)], ["C", "D"])
                    self.assertEqual(saved, (self.pieces, scene, request))
                    _locate(g, "assembly", "door", [(161+u/6, 146), (161, 146-139/6)],
                            161, 146, self.pieces, self.mesh["dimensions"], None, assembly)
                    _check_labels(g)
                    self.assertIn("139", labels(g))
                    self.assertIn("146", labels(g))

    def test_optional_marks_do_not_overwrite_frame_or_mandatory_dimensions(self):
        g = paper()
        g.text("530", 308, 145)
        for point in ((308, 145), (255, 240), (24, 55)):
            self.assertFalse(try_mark(g, Paper.text, "H1", *point))
        self.assertEqual(labels(g), ["530"])
        self.assertEqual(len(g.occupied), 1)
        self.assertTrue(try_mark(g, Paper.text, "H1", 75, 60))
        g.line(30, 60, 110, 60, witness=True)
        g.line(30, 60, 110, 60, "VIEW")
        g.break_centers()
        self.assertEqual(sum(bool(item.get("witness")) for item in g.items), 2)
        self.assertEqual(sum(item["layer"] == "VIEW" for item in g.items), 1)

    def test_opening_detail_requires_matching_visible_cut(self):
        aperture = dict(type="circle", diameter=23)
        circle = dict(layer="VIEW", op="circle", cx=12, cy=-18, r=11.5)
        self.assertTrue(Assembly.detail_size(aperture, [circle], 2, -3, 6))
        for other in (dict(circle, layer="FITTING"), dict(circle, layer="HIDDEN"), dict(circle, r=6)):
            self.assertFalse(Assembly.detail_size(aperture, [other], 2, -3, 6))
        opening = dict(type="rectangle", width=20, height=10)
        path = dict(layer="VIEW", op="path", d=[["M", 2, -23], ["L", 22, -23],
                                                ["L", 22, -13], ["L", 2, -13]])
        self.assertTrue(Assembly.detail_size(opening, [path], 2, -3, 6))
        self.assertFalse(Assembly.detail_size(opening, [path], -2, -3, 6))


if __name__ == "__main__":
    unittest.main()
