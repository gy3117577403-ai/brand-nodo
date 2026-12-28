"""Isolated DXF readback tests. Run with the drawing runtime's Python."""

import math
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import sys

try:
    import ezdxf
except ModuleNotFoundError:
    raise unittest.SkipTest("DWG 回读测试需要 CAD Python") from None
from ezdxf.enums import TextEntityAlignment
from ezdxf.lldxf import const

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_sheet_dxf import write_dxf


class DxfWriterTest(unittest.TestCase):
    def readback(self, items, width=420, height=297, ratio=6):
        with TemporaryDirectory() as tmp:
            file = Path(tmp) / "sample.dxf"
            write_dxf(dict(key="sample", width=width, height=height,
                           ratio=ratio, items=items), file)
            doc = ezdxf.readfile(file)
        auditor = doc.audit()
        self.assertFalse(auditor.errors)
        self.assertFalse(auditor.fixes)
        return doc

    def test_millimetres_and_print_scale(self):
        for w, h, r in [(420, 297, 6), (210, 297, 4), (594, 420, 2.5)]:
            with self.subTest(paper=(w, h), ratio=r):
                frame = dict(op="path", layer="FRAME", lw=.5,
                             d=[["M", 25, 5], ["L", w - 5, 5], ["L", w - 5, h - 5],
                                ["L", 25, h - 5], ["Z"]])
                doc = self.readback([frame], w, h, r)
                self.assertEqual(doc.units, ezdxf.units.MM)
                self.assertEqual(doc.header["$EXTMAX"], (w * r, h * r, 0))
                model, paper = doc.modelspace(), doc.layout()
                self.assertEqual(len(model.query("LINE")), 4)
                self.assertEqual(model[0].dxf.start, (25*r, (h-5)*r, 0))
                self.assertEqual(model[0].dxf.lineweight, 50)
                self.assertEqual(model.dxf.plot_type, 4)
                self.assertEqual(model.dxf.plot_window_x2, w * r)
                self.assertEqual(model.dxf.plot_window_y2, h * r)
                self.assertEqual(paper.dxf.plot_type, 5)
                for layout, scale in [(model, r), (paper, 1)]:
                    dxf = layout.dxf
                    self.assertEqual((dxf.paper_width, dxf.paper_height), (w, h))
                    self.assertEqual((dxf.scale_numerator, dxf.scale_denominator), (1, scale))
                    self.assertFalse(dxf.plot_layout_flags & layout.USE_STANDARD_SCALE)
                    self.assertFalse(dxf.plot_layout_flags & layout.SCALE_LINEWEIGHTS)
                    self.assertTrue(dxf.plot_layout_flags & layout.PRINT_LINEWEIGHTS)
                    self.assertEqual((dxf.left_margin, dxf.right_margin, dxf.top_margin,
                                      dxf.bottom_margin), (0, 0, 0, 0))
                vp, = [v.dxf for v in paper.query("VIEWPORT") if v.dxf.id > 1]
                self.assertEqual((vp.width, vp.height, vp.view_height), (w, h, h * r))
                self.assertEqual(vp.view_center_point, (w * r / 2, h * r / 2, 0))
                self.assertTrue(vp.flags & const.VSF_VIEWPORT_ZOOM_LOCKING)
                self.assertFalse(doc.layers.get(vp.layer).dxf.plot)

    def test_shared_detail_vertices_survive_fractional_scale_rounding(self):
        detail = dict(op="path", layer="VIEW", lw=.30,
                      d=[["M", 290, 90], ["L", 290.80315, 96.66435], ["L", 291, 98]])
        first, second = self.readback([detail], ratio=2.5).modelspace().query("LINE")
        vertex = first.dxf.end
        self.assertEqual(vertex, second.dxf.start)
        for value, expected in zip(vertex, (727.007875, 500.839125, 0)):
            self.assertAlmostEqual(value, expected, delta=.000005001)
            self.assertEqual(value, round(value, 5))

    def test_editable_block_curves_holes_and_fills(self):
        block = dict(layer="VIEW", group="左视图", lw=.33)
        curve = dict(**block, op="path", fill=True,
                     d=[["M", 10, 10], ["C", 10, 15, 20, 15, 20, 10]])
        circle = dict(**block, op="circle", cx=42, cy=50, r=3, fill=True)
        ring = dict(op="path", layer="NOTE", fill=True, stroke=False, d=[
            ["M", 0, 0], ["L", 9, 0], ["L", 9, 9], ["L", 0, 9], ["Z"],
            ["M", 1, 1], ["L", 1, 4], ["L", 4, 4], ["L", 4, 1], ["Z"],
        ])
        doc = self.readback([curve, circle, ring], ratio=2)
        model = doc.modelspace()
        ref, = model.query("INSERT")
        self.assertIn("左视图", ref.dxf.name)
        view = doc.blocks[ref.dxf.name]
        self.assertFalse(view.query("LINE"))  # only the fill closes the open curve
        spline, = view.query("SPLINE")
        self.assertEqual(spline.dxf.degree, 3)
        self.assertEqual(list(spline.knots), [0] * 4 + [1] * 4)
        self.assertEqual(spline.construction_tool().point(.5), (30, 566.5, 0))
        hole, = view.query("CIRCLE")
        self.assertEqual(hole.dxf.radius, 6)
        self.assertEqual(hole.dxf.center, (84, 494, 0))
        self.assertEqual(hole.dxf.lineweight, 35)
        self.assertEqual(len(view.query("HATCH")), 2)
        self.assertFalse(model.query("LINE"))
        hatch, = model.query("HATCH")
        self.assertTrue(hatch.dxf.solid_fill)
        self.assertEqual(len(hatch.paths), 2)

    def test_chinese_text_baselines(self):
        label = dict(op="text", layer="DIM", text="宽度 × Φ8", height=3.5, width=20, x=50, y=80)
        doc = self.readback([label, dict(label, angle=-90), dict(label, angle=30)])
        labels = doc.modelspace().query("TEXT")
        self.assertEqual(len(labels), 3)
        for text, angle in zip(labels, (0, 90, -30)):
            self.assertEqual(text.dxf.text, label["text"])
            self.assertEqual(doc.styles.get(text.dxf.style).dxf.font, "msyh.ttc")
            self.assertEqual(text.dxf.height, 21)
            align, start, end = text.get_placement()
            self.assertEqual(align, TextEntityAlignment.FIT)
            self.assertEqual(start, (300, 1302, 0))
            self.assertAlmostEqual((end - start).magnitude, 120)
            self.assertAlmostEqual(math.degrees((end - start).angle), angle)

    def test_reject_bad_measurements_and_paths(self):
        with self.assertRaises(ValueError):
            self.readback([], ratio=0)
        for commands in [[["L", 1, 2]], [["M", 1, 2], ["Q", 1, 2, 3, 4]],
                         [["M", math.nan, 2]]]:
            with self.assertRaises(ValueError):
                self.readback([dict(op="path", layer="DIM", d=commands)])


if __name__ == "__main__":
    unittest.main()
