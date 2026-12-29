"""Exercise the shared AZ print plan without private templates or a DWG worker."""

from importlib.util import find_spec
from pathlib import Path
import sys
import unittest
from unittest.mock import patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_installation_rules import CAPACITY, EDITION, adaptive, page_plan


class PagePlanTest(unittest.TestCase):
    def test_legacy_field_installation_keeps_its_template(self):
        from ae_sheet_bridge import FIELD_EDITION
        with patch("ae_sheet_bridge.installation_edition", return_value=FIELD_EDITION):
            self.assertFalse(adaptive({"spec": {"model": "AE-101", "doors": 1}}, []))
        self.assertFalse(adaptive({"spec": {"model": "JC", "doors": 2}}, []))

    def test_plan_is_shared_and_numbered_once_per_section(self):
        rows = [dict(no=f"{i:02}", points=[{}, {}], area="门内") for i in range(1, CAPACITY+2)]
        rows += [dict(no="62", points=[{}], area="柜顶"), dict(no="63", points=[], area="配套")]
        plan = page_plan(rows)
        self.assertEqual(list(plan), ["AZ-01", "AZ-01-2", "AZ-02", "AZ-02-2", "AZ-03"])
        self.assertEqual(plan["AZ-01-2"], ("整柜装配图 2", ["25", "62"]))
        self.assertEqual(plan["AZ-02-2"], ("门板装配与定位 2", ["25"]))
        self.assertEqual(plan["AZ-03"][1], ["62"])
        with self.assertRaisesRegex(ValueError, "序号重复"):
            page_plan(rows + [rows[0]])


def _box(origin, size):
    vertices = [[v+(d if i & (1 << j) else 0) for j, (v, d) in enumerate(zip(origin, size))]
                for i in range(8)]
    quads = ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5))
    triangles = [face for a, b, c, d in quads for face in ((a, b, c), (a, c, d))]
    return dict(vertices=vertices, triangles=triangles)


def _book(w, h, d, hinge, *, stops=1, extras=0):
    from ae_delivery_paper import documents
    double = hinge == "both"
    spec = dict(model="AE-202" if double else "AE-101", doors=1+int(double), hinge=hinge,
                width=w, height=h, depth=d)
    rows, parts, placed = [], [], []

    def add(name, part, area, points):
        no = f"{len(rows)+1:02}"
        rows.append(dict(no=no, name=name, part=part, area=area, points=points,
                         kind="采购", spec="试装待核", per=len(points), unit="件", total=len(points)*9))
        return no

    def native(key, name, area, origin, size):
        points = [dict(id=key, xyz=[v+length/2 for v, length in zip(origin, size)])]
        no = add(name, key, area, points)
        parts.append(dict(_box(origin, size), id=key, group="body" if key=="wrap" else key, no=no))

    native("wrap", "围板", "箱体", [0, 6, 0], [w, d-6, h])
    leaf = w/spec["doors"]
    native("door", "左门板" if double else "门板", "门板", [2.5, 0, 3], [leaf-5, 15, h-6])
    if double:
        native("door_right", "右门板", "门板", [leaf+2.5, 0, 3], [leaf-5, 15, h-6])
    pins = [dict(id="aux/stop/0", xyz=[42, 21, h-22], side="上框")]
    if stops == 2:
        pins.append(dict(id="aux/stop/0/bottom", xyz=[42, 21, 22], side="下框"))
    no = add("门限位器", None, "门板", pins)
    for p in pins:
        placed.append(dict(p, no=no, type="aux", solids=[_box(p["xyz"], [42, 10, 6])]))
    for i in range(extras):
        # A subordinate kit may have an anchor but no independent solid.
        add(f"紧固件 {i+1}", None, "柜顶", [dict(id=f"bolt{i}", xyz=[50+i*6, 100, h])])
    bill = dict(rows=rows, size=[w, h, d], revision="V02", cabinet=spec["model"])
    with patch("ae_sheet._brand", return_value=[]):
        return list(documents(bill, dict(parts=parts), dict(placements=placed), {"spec": spec}, printable=True))


@unittest.skipUnless(all(find_spec(m) for m in ("numpy", "scipy", "shapely", "ezdxf", "matplotlib")),
                     "需要 CAD Python")
class LayoutTest(unittest.TestCase):
    def _check(self, pages):
        from ae_sheet_fit import check_print
        for paper, name, code, numbers, category in pages:
            self.assertEqual(category, "installation")
            self.assertEqual(paper.edition, EDITION)
            self.assertEqual([hit["no"] for hit in paper.hits], numbers)
            self.assertTrue(all(0 < hit[k] < 100 for hit in paper.hits for k in ("x", "y", "u", "v")))
            sheet = paper.sheet
            self.assertEqual((sheet["width"], sheet["height"]), (420, 297))
            titles = {m["text"] for m in sheet["items"] if m["layer"] == "TITLE" and m["op"] == "text"}
            self.assertTrue({name, code, "V02", f"1:{sheet['ratio']}"} <= titles)
            check_print(sheet)

    def test_single_and_double_actual_door_stations_and_quantities(self):
        for w, h, d, side, stops in ((1000, 1800, 600, "right", 2), (320, 410, 190, "left", 1),
                                    (1000, 1000, 300, "both", 1)):
            with self.subTest(side=side):
                pages = _book(w, h, d, side, stops=stops)
                self._check(pages)
                self.assertEqual([p[2] for p in pages], ["AZ-01", "AZ-02", "AZ-03"])
                cells = [m["text"] for m in pages[0][0].sheet["items"] if m["layer"]=="BOM" and m["op"]=="text"]
                self.assertEqual(cells.count("门限位器"), 1)
                self.assertIn(f"{stops} 件", cells)
                self.assertNotIn(f"{9*stops} 件", cells)
                self.assertEqual("右门板" in cells, side == "both")

    def test_shared_placements_do_not_show_only_the_first_hole(self):
        from ae_installation_register import _hint
        points = [dict(mode=f"关联 H{n}") for n in (8001, 8002, 8003, 8004)]
        self.assertEqual(_hint(dict(points=points[:2]), None), "关联 H8001、H8002")
        self.assertEqual(_hint(dict(points=points + points), None), "关联 H8001、H8002、H8003、H8004")
        self.assertEqual(_hint(dict(points=points + [dict(mode="关联 H8005")]), None), "关联 5 孔，见定位表")
        self.assertEqual(_hint(dict(points=points + [dict(mode="仅定位")]), None), "分处核对定位表")

    def test_dense_page_never_drops_points_or_reuses_serials(self):
        pages = _book(800, 1200, 400, "right", extras=25)
        self._check(pages)
        whole = [n for _, _, code, numbers, _ in pages if code.startswith("AZ-01") for n in numbers]
        self.assertEqual(whole, [f"{i:02}" for i in range(1, 29)])
