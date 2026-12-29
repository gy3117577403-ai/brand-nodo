"""AE A3 dimensions in paper space, including mirrored and closely spaced features."""

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_sheet_bridge import applies
from ae_sheet_frame import frame_items
from ae_sheet_layout import _cabinet, _locate, _locations
from ae_sheet_marks import Paper


def paper(ratio=6):
    return Paper({"items": [], "ratio": ratio})


def labels(g):
    return [item["text"] for item in g.items if item["op"] == "text"]


class PaperLayoutTest(unittest.TestCase):
    def test_current_ae_sizes_share_the_book_but_templates_cannot_be_mixed(self):
        config = dict(kind="single", templateId="AE-SINGLE-02", version=2)
        params = dict(width=400, height=570, depth=250, configuration=config)
        self.assertTrue(applies(dict(parameters=params, drawingProject="V01")))
        self.assertFalse(applies(dict(parameters=params)))
        for change in (dict(height=571), dict(depth=300), dict(width=600),
                       dict(configuration=dict(config, kind="double", templateId="AE-DOUBLE-02"))):
            self.assertTrue(applies(dict(parameters={**params, **change}, drawingProject="V01")))
        for change in (dict(height=0), dict(width=-1), dict(depth=float('nan')),
                       dict(configuration=dict(config, kind="double")),
                       dict(configuration=dict(config, templateId="AE-SINGLE-01"))):
            self.assertFalse(applies(dict(parameters={**params, **change}, drawingProject="V01")))

    def test_a3_binding_edge_grid_and_unsigned_title(self):
        base = dict(width=420, height=297, key="assembly", ratio=6,
                    title=dict(name="单开门", number="AE00.400.570.250", revision="V02", count="1", page="1"))
        items = frame_items(base)
        text = [i["text"] for i in items if i["op"] == "text" and i["layer"] == "TITLE"]
        for expected in ("AE00.400.570.250", "单开门", "V02", "1:6", "设计", "审核", "批准"):
            self.assertIn(expected, text)
        paths = [i["d"] for i in items if i["op"] == "path"]
        self.assertIn([["M", 25, 5], ["L", 415, 5]], paths)
        self.assertIn([["M", 25, 292], ["L", 25, 5]], paths)
        with self.assertRaises(ValueError):
            frame_items(dict(base, width=594, height=420))

    def test_earth_both_on_one_wall_and_hinge_stations(self):
        size = dict(width=400, height=570, depth=250)
        plan = dict(levels=[57.5, 512.5], sides="installed")
        mesh = dict(dimensions=size, parameters=dict(hingeMachining=plan), hinge=[391, 7.9, 0])
        pieces = dict(wrap=dict(size=[400, 244.864, 570]))
        for i, y in enumerate((40, 110)):
            pieces["earth_"+str(i)] = dict(code="M6×14", bounds=[[384.5, y-3, 17], [398.5, y+3, 23]])
        g = paper()
        pos = dict(front=(175, 148), left=(82, 148), right=(267, 148), rear=(353, 148),
                   above=(175, 46), below=(175, 246))
        _cabinet(g, "body_weld", pos, mesh, pieces, None)
        self.assertEqual(labels(g).count("20"), 2)
        self.assertEqual(labels(g).count("90"), 1)
        self.assertEqual(labels(g).count("2-M6×14 接地螺柱"), 1)
        axis = [i["x"] for i in g.items if i.get("text") == "57.5"]
        self.assertEqual(len(axis), 2)
        self.assertTrue(all(x > 175 + 400/12 for x in axis))
        plan["sides"] = "none"
        other = paper()
        _cabinet(other, "body_weld", pos, mesh, pieces, None)
        self.assertNotIn("57.5", labels(other))

    def test_doors_locate_holes_from_different_origins(self):
        size = dict(width=400, height=570, depth=250)
        pieces = dict(door=dict(size=[395, 15, 564]))
        outer, inside = paper(), paper(8)
        _locate(outer, "assembly", "door", [(-82.5/6, 72/6)], 0, 0, pieces, size, None)
        _locate(inside, "door_weld", "door", [(82.5/8, 72/8)], 0, 0, pieces, size, None)
        self.assertEqual(labels(outer), ["117.5", "357"])
        self.assertEqual(labels(inside), ["115", "210"])

    def test_side_opening_measured_from_rear_and_top(self):
        size = dict(width=400, height=570, depth=250)
        for face, sign in (("left", -1), ("right", 1)):
            g = paper()
            _locate(g, "assembly", face, [(sign*29/6, -41/6)], 0, 0, {}, size, None)
            self.assertEqual(labels(g), ["96", "244"])

    def test_close_offsets_use_distinct_rails_and_keep_all_three_centers(self):
        g = paper(8)
        _locations(g, [(55/8, 10), (159/8, 12), (211/8, 9)], 0, 30, 6, True)
        self.assertCountEqual(labels(g), ["55", "104", "211"])
        self.assertEqual(len({e["y"] for e in g.items if e["op"] == "text"}), 2)

    def test_labels_break_only_centerlines(self):
        g = paper()
        g.cross(10, 10, 20, 20)
        g.line(0, 10, 20, 10, "VIEW")
        g.text("H1", 10, 10)
        g.break_centers()
        self.assertEqual(sum(e["layer"] == "CENTER" for e in g.items), 4)
        self.assertEqual(sum(e["layer"] == "VIEW" for e in g.items), 1)


if __name__ == "__main__":
    unittest.main()
