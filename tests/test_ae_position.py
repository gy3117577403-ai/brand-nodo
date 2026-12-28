"""AZ-02 and AZ-03 field dimensions. No customer CAD assets required."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

try:
    import numpy as np
    import shapely  # noqa: F401
    import ezdxf  # noqa: F401
except ImportError:
    raise unittest.SkipTest("定位图排版测试需要 CAD Python") from None

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_position import Position, _join_guides, _parts, _sites
from ae_position_details import _hinge
from ae_position_views import _levels, _Elevation
from ae_delivery_paper import documents
from ae_sheet_bridge import FIELD_EDITION
from ae_sheet_fit import Crowded, check_print
from ae_sheet_marks import Paper


def plot():
    return Paper(dict(key="position", width=420, height=297, ratio=3, items=[]))


class PositionTest(unittest.TestCase):
    def test_position_pair_does_not_consume_component_pages(self):
        row = dict(no="09", kind="自制", item="sample", points=["p"], code="P", name="试件", per=1)
        bill = dict(size=[400, 570, 250], rows=[row])
        scene = dict(placements=[dict(no="09", side="左门", solids=[dict(vertices=[[0, 0, 0], [1, 2, 3]])])])
        pair = [(None, "", code, [], "installation") for code in ("AZ-02", "AZ-03")]
        with patch("ae_installation.Installation", return_value=SimpleNamespace(edition=FIELD_EDITION)), \
                patch("ae_position.positions", return_value=pair), patch("ae_delivery_paper.draw_view"), \
                patch("ae_delivery_paper.Paper"):
            pages = list(documents(bill, dict(parts=[]), scene, {}, printable=True))
        self.assertEqual([page[2] for page in pages], ["AZ-01", "AZ-02", "AZ-03", "CK-09"])

    def test_left_and_right_hands_reversed_only_on_the_inside_view(self):
        for right in (False, True):
            for door in (False, True):
                g = plot()
                ctx = SimpleNamespace(width=400, height=570, right=right, hinge=[390.95 if right else 9.05, 7.9])
                v = _Elevation(g, ctx, door, centre=(130, 129))
                self.assertEqual(v.x(ctx.hinge[0]) > v.cx, right != door)
                top, bottom = (567, 3) if door else (570, 0)
                _levels(g, v, v.side(-65), v.y(top), v.y(bottom), [v.y(512.5), v.y(57.5)], top-bottom)
                labels = [i["text"] for i in g.items if i["op"] == "text"]
                end = "54.5" if door else "57.5"
                self.assertEqual(labels, [str(top-bottom), end, "(455)", end])
                check_print(g.sheet)

    def test_pivot_and_finished_door_do_not_share_a_datum(self):
        parts = dict(hinge=[dict(point=[9.05, 7.9, z]) for z in (57.5, 512.5)],
                     tube=[57.5, 512.5], **{"hinge-pin": [57.5, 512.5]})
        plan = dict(axis=dict(edge=9.05, front=7.9), levels=[512.5, 57.5])
        def bounds(part):
            if part == "door":
                return np.array([[2.5, 0, 3], [397.5, 15, 567]])
            return np.array([[0, 0, part-12.5], [0, 0, part+12.5]])
        ctx = SimpleNamespace(hinge=[9.05, 7.9], parts=parts, schema=dict(hingePlan=plan), bounds=bounds, right=False)
        self.assertIn("距柜侧 9.05、距门侧 6.55", _hinge(ctx)[2])
        parts["hinge-pin"][1] += 1
        self.assertIn("待核", _hinge(ctx)[2])

    def test_lock_relocates_balloon_only_when_height_coincides_with_door_tag(self):
        g = plot()
        y = 129-(370-282)/3
        door = ((34, 83.52), (65.5, 89.52))
        lock = ((34, y-14), (82.5, y))
        sites = _sites(g, {"lock": lock, "door": door})
        self.assertEqual(sites["door"], door)
        self.assertEqual(sites["lock"], ((34, y+14), lock[1]))

    def test_lock_leader_skips_a_projected_rail_bore(self):
        g = plot()
        g.path([(73, 125), (74, 126), (73, 127), (72, 126), (73, 125)], "VIEW")
        g.items[-1]["group"] = "door_inner"
        target = (82.5, 129)
        result = _sites(g, {"lock": ((34, 115), target)})
        self.assertEqual(result["lock"], ((34, 143), target))

    def test_active_web_marker_is_larger_than_ink(self):
        g = plot()
        g.line(40, 63, 100, 63, "VIEW")
        with self.assertRaises(Crowded):
            _sites(g, {"tube": ((55, 57.4), (81, 76))})
        g = plot()
        g.text("22.5", 95, 80, 3.5)
        with self.assertRaises(Crowded):
            _sites(g, {"stud": ((60, 66), (95, 85.5))})

    def test_guides_merge_without_bridging_label_or_changing_geometry(self):
        g = plot()
        g.line(61, 30, 61, 90, "VIEW")
        original = g.items[0]
        g.line(60, 30, 60, 70, "CENTER")
        g.line(60, 40, 60, 90, "CENTER")
        g.text("515", 60, 53, angle=-90)
        g.break_centers()
        _join_guides(g)
        self.assertIs(g.items[0], original)
        spans = [i["d"] for i in g.items if i["layer"] == "CENTER"]
        self.assertEqual(len(spans), 2)
        self.assertLess(spans[0][1][2], 53)
        self.assertGreater(spans[1][0][2], 53)

    def test_table_preserves_cabinet_numbers_and_per_unit_quantity(self):
        g = plot()
        ctx = SimpleNamespace(kinds={"12": "hinge-pin", "05": "tube"}, right=False, bill=dict(size=(400, 570, 250)))
        rows = [dict(no=n, name=t, unit="根", per=2.0, total=60) for n, t in (("12", "插销"), ("05", "动管"))]
        _parts(g, ctx, rows, True)
        labels = [i["text"] for i in g.items if i["op"] == "text"]
        self.assertEqual(labels.count("2 根"), 2)
        self.assertLess(labels.index("12"), labels.index("05"))
        self.assertNotIn("60", labels)
        check_print(g.sheet)

    def test_next_scale_and_title_block_follow_actual_placement(self):
        def draw(g, ctx, door, shift):
            if g.ratio == 3:
                raise Crowded("尺寸空间不足")
            return {"tube": ((34, 99), (90, 110))}
        ctx = SimpleNamespace(bill=dict(revision="V06", cabinet="AE-101", size=[400, 570, 250]),
                              right=False, kinds={"05": "tube"})
        row = dict(no="05", name="动管", per=2)
        with patch("ae_sheet._brand", return_value=[]), \
                patch("ae_position.door_details", return_value=({}, ["一", "二", "三"])), \
                patch("ae_position.elevation", side_effect=draw):
            position = Position(ctx, [row], "AZ-02")
        self.assertEqual(position.sheet["ratio"], 4)
        title = {e.get("text") for e in position.sheet["items"] if e["layer"] == "TITLE"}
        self.assertTrue({"1:4", "V06", "AZ-02", "门板装配与定位"} <= title)
        self.assertEqual(position.hits[0]["no"], "05")


if __name__ == "__main__":
    unittest.main()
