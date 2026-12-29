"""Synthetic unscaled geometry. No customer model or CAD installation required."""

from copy import deepcopy
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_projection_check import check_door_solids, check_projection, expected_projection


def line(x, y, u, v, layer="VIEW"):
    return dict(op="path", layer=layer, d=[["M", x, y], ["L", u, v]])


def rectangle(l, t, r, b, layer="VIEW"):
    return [line(l, t, r, t, layer), line(l, b, r, b, layer),
            line(l, t, l, b, layer), line(r, t, r, b, layer)]


def weld(right=False):
    x = 36 if right else 1
    l = -19 if right else 16
    pieces = dict(door=dict(bounds=[[0, 0, 0], [40, 4, 60]]))
    views = dict(front=rectangle(-20, -30, 20, 30), left=rectangle(-2, -30, 2, 30),
                 section=rectangle(-20, -2, 20, 2))
    for key, z in (("hinge_bottom", 3), ("hinge_top", 52)):
        pieces[key] = dict(bounds=[[x, .5, z], [x+3, 3.5, z+5]], thickness=.5)
        views["front"].extend(rectangle(l, 25-z, l+3, 30-z))
        views["left"].extend(rectangle(-1.5, 25-z, 1.5, 30-z, "HIDDEN"))
    # The upper tube is above A-A. The lower one has an outer and inner bend.
    for h in (1.5, 1):
        edge = l if right else l+3
        tangent = l+1.5
        tip = tangent + (h if right else -h)
        arc = [["M", tangent, -h], ["C", tip, -h, tip, h, tangent, h]]
        views["section"].extend([dict(op="path", layer="VIEW", d=arc),
                                 line(edge, -h, tangent, -h), line(edge, h, tangent, h)])
    return views, pieces


class ProjectionCheckTest(unittest.TestCase):
    def test_mirrored_tubes_occluded_side_and_section_membership(self):
        for right in (False, True):
            views, pieces = weld(right)
            before = deepcopy((views, pieces))
            report = check_projection("door_weld", views, pieces)
            self.assertEqual(report, dict(front=["door", "hinge_bottom", "hinge_top"],
                                          left=["door", "hinge_bottom", "hinge_top"],
                                          section=["door", "hinge_bottom"]))
            self.assertEqual((views, pieces), before)

    def test_missing_tube_even_with_correct_whole_door_extent(self):
        for view in ("front", "left"):
            for start, key in ((4, "hinge_bottom"), (8, "hinge_top")):
                with self.subTest(view=view, key=key):
                    views, pieces = weld()
                    old = views[view][start:start+4]
                    # Duplicate strokes from the other tube and a non-geometry
                    # layer cannot make the missing tube pass by entity count.
                    views[view][start:start+4] = [dict(i, layer="DIM") for i in old]
                    views[view].extend(views[view][12-start:16-start])
                    with self.assertRaisesRegex(ValueError, view + "/" + key):
                        check_projection("door_weld", views, pieces)

    def test_fragmented_edges_may_join_but_a_gap_is_an_error(self):
        views, pieces = weld()
        views["front"][4:5] = [line(16, 22, 17, 22), line(17, 22, 19, 22)]
        check_projection("door_weld", views, pieces)
        views["front"][5]["d"][0][1] += .1
        with self.assertRaisesRegex(ValueError, "front/hinge_bottom"):
            check_projection("door_weld", views, pieces)

    def test_hidden_front_only_missing_bore_and_missing_plate_edge(self):
        for view, index, member in (("front", 4, "hinge_bottom"), ("section", 7, "hinge_bottom"),
                                    ("left", 2, "door")):
            with self.subTest(view=view):
                views, pieces = weld()
                views[view][index]["layer"] = "HIDDEN"
                with self.assertRaisesRegex(ValueError, view + "/" + member):
                    check_projection("door_weld", views, pieces)

    def test_wrong_hand_and_missing_solid_cannot_reach_hlr(self):
        _, pieces = weld()
        _, mirrored = weld(True)
        solids = []
        for key, piece in pieces.items():
            lo, hi = piece["bounds"]
            shape = SimpleNamespace(bounding_box=lambda a=lo, b=hi: SimpleNamespace(min=a, max=b))
            solids.append(dict(id=key, shape=shape))
        check_door_solids(solids, pieces)
        with self.assertRaisesRegex(ValueError, "hinge_bottom"):
            check_door_solids(solids, mirrored)
        with self.assertRaisesRegex(ValueError, "实体与网格零件"):
            check_door_solids(solids[:-1], pieces)

    def test_weld_uses_near_side_stud_and_the_real_boss_location(self):
        pieces = dict(wrap=dict(bounds=[[0, 2, 0], [40, 22, 60]]),
                      top=dict(bounds=[[1, 2, 58], [39, 21, 60]]),
                      bottom=dict(bounds=[[1, 2, 0], [39, 21, 2]]),
                      stud_0=dict(bounds=[[4, 14, 7], [6, 21, 9]]),
                      earth_0=dict(bounds=[[35, 4, 5], [39, 6, 7]]))
        stud = dict(op="circle", cx=-15, cy=22, r=1, layer="VIEW")
        earth = dict(op="circle", cx=-7, cy=24, r=1, layer="HIDDEN")
        views = dict(front=rectangle(-20, -30, 20, 30) + rectangle(-19, -30, 19, -28)
                     + rectangle(-19, 28, 19, 30) + [stud],
                     rear=rectangle(-20, -30, 20, 30) + [dict(stud, cx=15, layer="HIDDEN")],
                     left=rectangle(-10, -30, 10, 30) + [earth], right=rectangle(-10, -30, 10, 30),
                     above=rectangle(-19, -10, 19, 9), below=rectangle(-19, -9, 19, 10))
        self.assertEqual(check_projection("body_weld", views, pieces)["left"], ["earth_0", "wrap"])
        stud["cx"] += .5
        with self.assertRaisesRegex(ValueError, "front/stud_0"):
            check_projection("body_weld", views, pieces)

    def test_formed_member_uses_model_dimensions_and_all_registered_views(self):
        pieces = {"door": {"bounds": [[0, 0, 0], [40, 4, 60]]}}
        views = dict(main=rectangle(-20, -30, 20, 30), side=rectangle(-2, -30, 2, 30))
        self.assertEqual(check_projection("formed_door", views, pieces),
                         expected_projection("formed_door", pieces))
        views["side"] = rectangle(-3, -30, 3, 30)
        with self.assertRaisesRegex(ValueError, "side/door"):
            check_projection("formed_door", views, pieces)
        del views["side"]
        with self.assertRaisesRegex(ValueError, "视图不全"):
            check_projection("formed_door", views, pieces)


if __name__ == "__main__":
    unittest.main()
