"""Dimension and orientation checks for the three AE component drawings."""

import math
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

try:
    import ezdxf  # noqa: F401
    from shapely import Polygon, box
except ImportError:
    raise unittest.SkipTest("零件图排版测试需要 CAD Python") from None

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_part_door import _free_plane, _slots, annotate
from ae_part_door_brace import _pattern
from ae_part_holes import mark
from ae_sheet_fit import check_print
from ae_sheet_marks import Paper


def path(*commands):
    return dict(op="path", d=commands, layer="VIEW", lw=.35)


def line(x, y, u, v):
    return path(["M", x, y], ["L", u, v])


def rectangle(w, h):
    x, y = w/2, h/2
    return [line(-x, -y, x, -y), line(x, -y, x, y), line(x, y, -x, y), line(-x, y, -x, -y)]


def board():
    # Three cubic spans have control points further out than the physical
    # semicircle. Its centre and depth still come from the tangent ends.
    edges = []
    for u in (-1, 1):
        for v in (-1, 1):
            x, y = u*150, v*255
            edges += [line(u*172.5, y, u*160, v*267.5),
                      line(x-5, y, x-5, v*267.5), line(x+5, y, x+5, v*267.5)]
            points = [["M", x+5, y]]
            f = 20*math.tan(math.pi/12)/3
            for i in range(3):
                a, b = i*math.pi/3, (i+1)*math.pi/3
                points.append(["C", x+5*math.cos(a)-f*math.sin(a), y-v*(5*math.sin(a)+f*math.cos(a)),
                               x+5*math.cos(b)+f*math.sin(b), y-v*(5*math.sin(b)-f*math.cos(b)),
                               x+5*math.cos(b), y-v*5*math.sin(b)])
            edges.append(path(*points))
    return edges


def angle(right):
    def bore(x, y, dia):
        return dict(op="circle", cx=x, cy=-y if right else y, r=dia/2, layer="VIEW", lw=.35)

    return {"main": rectangle(510, 15),
            "upper": rectangle(510, 12)+[bore(x, -1, 6) for x in (-248.5, 248.5)],
            "lower": rectangle(510, 12)+[bore(x, 1, 6) for x in (-248.5, 248.5)]
                     + [bore(-212.5+i*25, 1, 4.2) for i in range(18)]}


def paper(name, ratio):
    return Paper(dict(key="formed_"+name, width=420, height=297, ratio=ratio, items=[]))


class PartTest(unittest.TestCase):
    def test_slot_uses_arc_not_control_box_or_stud_position(self):
        self.assertEqual(_slots(board(), 345, 535), (150, 255, 5, 12.5))
        with self.assertRaisesRegex(ValueError, "槽口"):
            _slots(board()[:-1], 345, 535)

    def test_slot_and_column_have_distinct_vertical_pitches(self):
        g = paper("mount", 2.5)
        pieces = {"mount": dict(size=[345, 2.5, 535]), "stud_0": dict(bounds=[[0, 0, 26], [0, 0, 29]]),
                  "stud_1": dict(bounds=[[0, 0, 541], [0, 0, 544]])}
        annotate(g, "formed_mount", {"main": board()}, {"parameters": {}}, pieces, {"drawingProject": "AE"})
        check_print(g.sheet)
        dims = {item["text"] for item in g.items if item["layer"] == "DIM" and item["op"] == "text"}
        self.assertTrue({"345", "535", "300", "510", "22.5", "10", "12.5", "4×R5"} <= dims)
        self.assertNotIn("515", dims)
        self.assertTrue(any("螺柱纵距 515" in item.get("text", "") for item in g.items))

    def test_section_moves_off_a_mid_height_cut(self):
        door = dict(size=[395, 15, 564], bounds=[[0, 0, 3], [395, 15, 567]])
        full = Polygon([(0, 0), (395, 0), (395, 15), (393, 15),
                        (393, 2), (2, 2), (2, 15), (0, 15)])
        with patch("ae_installation._section", side_effect=[full.difference(box(95, -1, 112, 5)), full]):
            z, result = _free_plane(door)
        self.assertNotEqual(z, 285)
        self.assertEqual(result, full)

    def test_incomplete_or_misaligned_wing_rejected(self):
        for face in ("upper", "lower"):
            views = angle(False)
            views[face][-1]["cx"] -= .8
            with self.assertRaisesRegex(ValueError, "孔位"):
                _pattern(views, 510)

    def test_actual_holes_dimensioned_and_reference_only_in_notes(self):
        for right in (False, True):
            g = paper("brace", 2)
            solid = box(0, 0, 12, 15).difference(box(1.5, 1.5, 13, 13.5) if not right
                                                else box(-1, 1.5, 10.5, 13.5))
            piece = dict(code="FJ.WJJ.510", size=[12, 15, 510], thickness=1.5, bounds=[[0, 0, 30], [12, 15, 540]])
            with patch("ae_installation._section", return_value=solid):
                annotate(g, "formed_brace", angle(right), {}, {"brace_left": piece}, {"drawingProject": "AE"})
            check_print(g.sheet)
            dims = {i["text"] for i in g.items if i["layer"] == "DIM" and i["op"] == "text"}
            notes = " ".join(i["text"] for i in g.items if i["layer"] == "NOTE")
            self.assertTrue({"18-Ø4.2", "17×25=425", "42.5", "6.5", "Ø6", "497", "510"} <= dims)
            self.assertTrue({"Ø3.4", "Ø5", "18×25=450"}.isdisjoint(dims))
            for text in ("FJ.JSAZT.347", "未选配", "待核", "Ø3.4", "18×25=450", "Ø5"):
                self.assertIn(text, notes)


class FormedHoleTest(unittest.TestCase):
    def project(self, face, hand, axes, world, state="through"):
        g = paper("door", 3)
        g.view("main", rectangle(240, 300), 120, 130)
        hole = dict(id="H8", face=face, type="circle", diameter=12)
        part = dict(bounds=[[20, 15, 10], [260, 45, 310]],
                    holes=[dict(id="H8", worldCenter=world, cutStatus=state)])
        face_key = "right" if face == "left" and hand == "right" else face
        mapping = {face_key: ("p", "main", *axes, 80, 180, 72, 190)}
        with patch.dict(sys.modules, cut_shapes=SimpleNamespace(label=lambda hole: "Ø12")):
            result = mark(g, {"parameters": {"holes": [hole]}}, {"p": part},
                          {"doorHinge": hand}, {"main": (120, 130)}, mapping)
        g.break_centers()
        check_print(g.sheet)
        return result

    def test_inside_door_and_mount_look_in_opposite_directions(self):
        door, = self.project("door", "left", ("-x", "-z"), [50, 30, 100])
        plate, = self.project("mount", "left", ("x", "-z"), [50, 30, 100])
        self.assertEqual(door["center"], [450, 441])
        self.assertEqual(plate["center"], [270, 441])
        self.assertEqual(door["worldCenter"], plate["worldCenter"])
        self.assertEqual(plate["labelPlacement"], "view-and-table")

    def test_right_hand_swaps_face_once_and_skips_invisible_leader(self):
        row, = self.project("left", "right", ("-y", "-z"), [260, 21, 130])
        self.assertEqual(row["face"], "right")
        self.assertEqual(row["visibility"], "hidden")
        self.assertEqual(row["labelPlacement"], "schedule")
        self.assertEqual(row["center"], [369, 471])

    def test_unmachined_feature_has_no_annotation(self):
        self.assertEqual(self.project("door", "left", ("-x", "-z"), [95, 20, 85], "outside"), [])


if __name__ == "__main__":
    unittest.main()
