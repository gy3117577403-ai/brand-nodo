"""A3 paper-space regression tests independent of the native modeller."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_sheet_fit import Crowded, arrangements, check_print, extent, try_mark
from ae_sheet_frame import frame_items
from ae_sheet_assembly import _detail_mark
from ae_sheet_layout import _lock_rim, _rim_fraction
from ae_sheet_marks import Paper


def projection(width, height):
    a, b = width/2, height/2
    return [dict(op="path", layer="VIEW", lw=.35,
                 d=[["M", -a, -b], ["L", a, -b], ["L", a, b], ["L", -a, b], ["Z"]])]


def page(key="door_weld", ratio=3, rows=3):
    return dict(key=key, width=420, height=297, ratio=ratio, items=[], bom=[{}]*rows,
                title=dict(name="门板焊接", revision="V05", number="AE04.400.570", count="1", page="1"))


class FitTest(unittest.TestCase):
    def test_weld_section_stays_aligned_and_clear_after_magnification(self):
        views = dict(front=projection(395, 564), left=projection(17, 564), section=projection(395, 17))
        original = deepcopy(views)
        ratio, pos = next(arrangements("door_weld", views))
        self.assertEqual(ratio, 3)
        self.assertEqual(pos["left"][1], pos["front"][1])
        self.assertEqual(pos["section"][0], pos["front"][0])
        self.assertGreater(pos["section"][1]-pos["front"][1], (564+17)/(2*ratio)+10)
        sheet = page()
        g = Paper(sheet)
        for name, view in views.items():
            g.view(name, view, *pos[name])
        check_print(sheet)
        self.assertEqual(original, views)

    def test_overheight_projection_moves_to_a_smaller_permitted_scale(self):
        views = dict(front=projection(395, 760), left=projection(17, 760), section=projection(395, 17))
        for ratio, pos in arrangements("door_weld", views):
            sheet = page(ratio=ratio)
            g = Paper(sheet)
            for name, view in views.items():
                g.view(name, view, *pos[name])
            try:
                check_print(sheet)
            except Crowded:
                continue
            break
        else:
            self.fail("no feasible alternative scale")
        self.assertEqual(ratio, 4)

    def test_cabinet_aligns_all_six_views_from_their_shared_datum(self):
        views = {k: projection(w, h) for k, w, h in [
            ("front", 400, 570), ("rear", 400, 570), ("left", 258, 570),
            ("right", 258, 570), ("above", 400, 258), ("below", 400, 258)]}
        for part in ("assembly", "body_weld"):
            ratio, pos = next(arrangements(part, views))
            self.assertEqual(ratio, 5)
            self.assertEqual(len({pos[k][0] for k in ("front", "above", "below")}), 1)
            self.assertEqual(len({pos[k][1] for k in ("front", "left", "right", "rear")}), 1)
            sheet = page(part, ratio)
            for name, view in views.items():
                Paper(sheet).view(name, view, *pos[name])
            check_print(sheet)

    def test_does_not_whiten_or_mask_outlines_to_fit_text(self):
        for angle in (0, -90, 45):
            g = Paper(page())
            g.line(70, 65, 130, 65, "VIEW")
            before = deepcopy(g.items)
            self.assertFalse(try_mark(g, lambda p: p.text("7.9", 100, 65, angle=angle)))
            self.assertEqual(g.items, before)
            self.assertFalse(g.occupied)
            self.assertTrue(try_mark(g, lambda p: p.text("7.9", 100, 80, angle=angle)))

    def test_text_must_clear_circle_and_even_an_empty_view_interior(self):
        g = Paper(page())
        g.circle(100, 80, 15)
        self.assertFalse(try_mark(g, lambda p: p.text("7.9", 115, 80, angle=-90)))
        g.view("front", projection(100, 150), 100, 100)
        self.assertFalse(try_mark(g, Paper.text, "7.9", 100, 80))
        self.assertTrue(try_mark(g, Paper.text, "7.9", 165, 80))

    def test_title_bom_and_adjoining_views_are_reserved(self):
        g = Paper(page(rows=6))
        self.assertFalse(try_mark(g, Paper.text, "H1", 240, 184))
        self.assertFalse(try_mark(g, Paper.text, "H1", 270, 275))
        g.view("front", projection(60, 60), 100, 140)
        self.assertFalse(try_mark(g, Paper.view, "left", projection(36, 60), 118, 140))
        self.assertTrue(try_mark(g, Paper.view, "left", projection(36, 60), 125, 140))

    def test_readable_print_size_and_fractional_scale_in_title(self):
        sheet = page("formed_top", 2.5, 0)
        sheet["items"].extend(frame_items(sheet))
        g = Paper(sheet)
        g.horizontal(60, 218.8, 70, 55)
        g.vertical(60, 100, 230, 250)
        g.text("尺寸", 110, 150, 2.6)
        labels = [i for i in g.items if i["op"] == "text" and i["layer"] != "FRAME"]
        self.assertTrue(all(x["height"] >= 3.5 for x in labels))
        self.assertTrue({"397", "100", "1:2.5"}.issubset({x["text"] for x in labels}))
        check_print(sheet)
        labels[-1]["height"] = 2.9
        with self.assertRaisesRegex(Crowded, "字高"):
            check_print(sheet)

    def test_only_witnesses_and_centrelines_can_break(self):
        g = Paper(page())
        g.horizontal(50, 150, 100, 70)
        g.line(100, 50, 100, 150, witness=True)
        g.text("另注", 90, 130)
        g.break_centers()
        check_print(g.sheet)
        label = next(i for i in g.items if i.get("text") == "300")
        x, y, u, v = extent(label)
        self.assertAlmostEqual(v-y, 3.5)
        self.assertFalse(try_mark(g, Paper.text, "再注", (x+u)/2, (y+v)/2))
        with self.assertRaises(Crowded):
            g.line(100, 50, 100, 150, "HIDDEN")
            check_print(g.sheet)

    def test_detail_flag_departs_from_the_near_arc_without_crossing_it(self):
        for rise in (-13, 18):
            for side in (-1, 1):
                g = Paper(page("assembly", 5))
                _detail_mark(g, "B", 100, 100, 9.2, side, 100+side*9.1, rise)
                _, x, y = g.items[1]["d"][0]
                self.assertAlmostEqual((x-100)**2 + (y-100)**2, 9.2**2)
                self.assertGreater((y-100)*rise, 0)
                self.assertLess(abs(y-100), abs(rise))
        with self.assertRaises(Crowded):
            _detail_mark(g, "B", 100, 100, 15, 1, 104, -10)

    def test_leader_intersects_the_correct_flank_or_rounded_end(self):
        slot = dict(type="slot", width=60, height=20)
        self.assertAlmostEqual(_rim_fraction(slot, 2, 4, 20), .25)
        t = _rim_fraction(slot, 2, 20, 4)
        self.assertAlmostEqual((20*t-10)**2 + (4*t)**2, 25)
        self.assertAlmostEqual(_rim_fraction(dict(type="slot", width=20, height=60), 2, 4, 20), t)
        self.assertAlmostEqual(_rim_fraction(dict(type="rectangle", width=8, height=22), 2, 10, 8), .2)
        self.assertIsNone(_rim_fraction(dict(type="profile", width=8, height=22), 2, 10, 8))

    def test_lock_rim_belongs_to_the_selected_lock_and_view(self):
        g = Paper(page("assembly", 5))
        for part, ident, x in (("front", "K", 2), ("front", "K", 4),
                               ("front", "L", 6), ("rear", "K", 8)):
            g.view(part, [dict(op="path", layer="FITTING", lock=ident,
                               d=[["M", x*5, -10], ["L", x*5, 10]])], 100, 100)
        self.assertEqual(_lock_rim(g, "K", 100, 100, 10, 2), .4)
        self.assertIsNone(_lock_rim(g, "K", 100, 100, -10, 2))


if __name__ == "__main__":
    unittest.main()
