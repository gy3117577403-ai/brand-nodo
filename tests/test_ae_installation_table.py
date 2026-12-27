"""A3 installation bill readability and quantity ownership."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_installation_table import TooManyRows, draw_table
from ae_sheet_marks import Paper


def paper():
    return Paper(dict(key="installation", ratio=6, items=[]))


def part(no, **values):
    return dict(dict(no=no, name="安装板种焊螺柱", spec="M8×32", per=4.0, unit="根",
                     total=28, points=[{}, {}], cost=9101, price=8102), **values)


def cells(g, start, end):
    return [t for t in g.items if t["op"] == "text" and 43 < t["y"] < 215
            and start < t["x"] < end]


class InstallationTableTest(unittest.TestCase):
    def assert_legible(self, g):
        for item in g.items:
            self.assertEqual(item["layer"], "BOM")
            if item["op"] == "path":
                self.assertIn(item["lw"], (.18, .25))
                for _, x, y in item["d"]:
                    self.assertTrue(235 <= x <= 415 and 16 <= y <= 236)
                self.assertFalse(all(x == 415 for _, x, _ in item["d"]))
                self.assertFalse(all(y == 236 for _, _, y in item["d"]))
        # Every text box has clearance from every table rule and other text.
        for i, (x, y, u, v) in enumerate(g.occupied):
            self.assertTrue(235 < x < u < 415 and 16 < y < v < 236)
            for a, b, c, d in g.occupied[:i]:
                self.assertTrue(u < a or x > c or y > d or v < b)
            for rule in (r for r in g.items if r["op"] == "path"):
                (_, a, b), (_, c, d) = rule["d"]
                self.assertTrue(u < a or x > c or y > d or v < b)

    def test_thirteen_rows_use_full_height_and_no_cost_or_total(self):
        rows = [part(f"{i:02d}") for i in range(1, 13)]
        rows.append(part("13", name="PU 发泡密封条", per=1.0, unit="圈",
                         spec="R6 · 每扇 1794.41 mm · 每台 1794.41 mm"))
        before = deepcopy(rows)
        g = paper()
        draw_table(g, rows)
        self.assertEqual(rows, before)
        self.assert_legible(g)
        labels = [t["text"] for t in g.items if t["op"] == "text"]
        self.assertEqual(labels[:5], ["整柜装配明细", "序号", "部件名称", "规格（mm）", "每台数量"])
        self.assertEqual([t["text"] for t in cells(g, 235, 252)], [r["no"] for r in rows])
        self.assertEqual([t["text"] for t in cells(g, 385, 415)], ["4 根"] * 12 + ["1 圈"])
        self.assertIn(rows[-1]["spec"], labels)
        self.assertFalse(any(p in " ".join(labels) for p in ("28 根", "9101", "8102", "价格", "成本")))
        names = cells(g, 252, 300)
        self.assertTrue(all(t["height"] >= 4 for t in names))
        self.assertGreater(names[-1]["y"] - names[0]["y"], 150)

    def test_original_sequence_and_multiple_points_share_one_number(self):
        g = paper()
        draw_table(g, [part("12", per=1.25, unit="m"), part("02"), part("02", points=[{}])])
        self.assertEqual([t["text"] for t in cells(g, 235, 252)], ["12", "02"])
        self.assertEqual([t["text"] for t in cells(g, 385, 415)], ["1.25 m", "4 根"])
        self.assert_legible(g)

    def test_long_name_and_spec_wrap_without_losing_details(self):
        g = paper()
        name = "安装板种焊螺柱及配套紧固件组合包"
        spec = "400 × 244.86 × 570 mm · t1.5 · " + "III-X12" * 8 + " 末端"
        draw_table(g, [part("07", name=name, spec=spec), part("09", name="底板", spec="")])
        lines = cells(g, 300, 385)
        self.assertGreater(len(lines), 1)
        self.assertEqual("".join(t["text"] for t in lines).replace(" ", ""), spec.replace(" ", ""))
        self.assertEqual("".join(t["text"] for t in cells(g, 252, 300)), name + "底板")
        self.assert_legible(g)

    def test_density_limit_and_conflicting_numbers_never_draw_partial_rows(self):
        g = paper()
        draw_table(g, [part(f"{i:02d}") for i in range(1, 23)])
        self.assertEqual(len(cells(g, 235, 252)), 22)
        self.assert_legible(g)
        for error, rows in ((TooManyRows, [part(str(i)) for i in range(35)]),
                            (ValueError, [part("04"), part("04", per=2)])):
            g = paper()
            with self.assertRaises(error):
                draw_table(g, rows)
            self.assertEqual((g.items, g.occupied), ([], []))


if __name__ == "__main__":
    unittest.main()
