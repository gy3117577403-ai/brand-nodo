"""Technical notes and drawing metadata must never approve reference-order data."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_sheet_fit import check_print
from ae_sheet_frame import frame_items
from ae_sheet_info import assembly_info
from ae_sheet_layout import _notes
from ae_sheet_marks import Paper


def _sample():
    config = dict(kind="single", version=2, templateId="AE-SINGLE-02")
    panels = dict(brace=dict(length=510, perUnit=2))
    plan = dict(width=345, height=535, panels=panels)
    return dict(drawingProject="AE 单门箱", parameters=dict(width=400, height=570, depth=250,
                configuration=config, revision="V08"), materialBom=dict(
                    spec=dict(model="AE-101", hinge="left", doors=1), structurePlan=plan))


def _paper(part, **fields):
    sheet = dict(key=part, ratio=3, width=420, height=297, items=[], bom=[{}]*3,
                 title=dict(stage="工程核对", revision="V08", **fields))
    sheet["items"].extend(frame_items(sheet))
    return Paper(sheet)


def _text(g, layer):
    check_print(g.sheet)
    return " ".join(item["text"] for item in g.items if item["op"] == "text" and item["layer"] == layer)


class ProcessNotesTest(unittest.TestCase):
    def test_weld_checks_and_measured_offsets_print_outside_title(self):
        for part, phrases in (
            ("body_weld", ("点焊", "找平", "氩弧焊满焊", "虚焊", "打磨", "返修")),
            ("door_weld", ("工装", "模板", "焊渣", "四角", "表面处理", "7.9", "6.55", "8.6")),
        ):
            with self.subTest(part=part):
                g = _paper(part, material="冷轧板 SPCC")
                g.sheet["reviewFacts"] = dict(axis=7.9, inset=6.55)
                _notes(g, part, _sample(), {}, 1)
                note = _text(g, "NOTE")
                for phrase in (*phrases, "原图工艺待核", "未经签审不得投产", "工程开孔 1 处"):
                    self.assertIn(phrase, note)
                self.assertNotIn("8.6", _text(g, "TITLE"))

    def test_reference_tolerance_is_pending_and_pilot_only(self):
        request = _sample()
        for template, pilot in (("AE-SINGLE-02", True), ("other", False)):
            request["parameters"]["configuration"]["templateId"] = template
            _, notes = assembly_info({}, {"parameters": {}}, {"wrap": {}}, request, 0)
            lines = [line for line in notes if "GB1804-m" in line]
            self.assertEqual(len(lines), int(pilot))
            if lines:
                self.assertIn("GB1184-k", lines[0])
                self.assertIn("待核", lines[0])

    def test_title_never_labels_cut_area_as_surface_or_accepts_unverified_signatures(self):
        g = _paper("formed_top", flatArea="0.1036", designer="历史制图人", reviewer="历史审核人")
        text = _text(g, "TITLE")
        for expected in ("展开面积", "0.1036 m²", "工 程 核 对", "V08", "设计", "审核", "批准"):
            self.assertIn(expected, text)
        for wrong in ("表面积", "历史", "见零件图"):
            self.assertNotIn(wrong, text)

    def test_partial_weld_mass_is_only_a_named_sheet_subtotal(self):
        try:
            import ezdxf  # noqa: F401
        except ImportError:
            self.skipTest("板件净重需 CAD Python")
        from ae_sheet import _stock_fields

        stock = dict(name="冷轧板", category="cold_rolled", grade="SPCC", finish="喷粉")
        parts = [dict(id="door", material=stock, volume=200000.0),
                 dict(id="brace_left", material=dict(stock), volume=10000.0),
                 dict(id="hinge_bottom", volume=812.0)]
        initial = deepcopy(parts)
        title = _stock_fields("door_weld", parts)
        self.assertEqual(parts, initial)
        self.assertEqual(title["weight"], "")
        self.assertEqual(title["material"], "冷轧板 SPCC")
        self.assertEqual(title["finish"], "喷粉")
        self.assertIn("板件净重 1.6485 kg", _text(_paper("door_weld", **title), "TITLE"))
        del parts[1]["material"]
        unknown = _stock_fields("door_weld", parts)
        for key in ("material", "finish", "weight", "plateWeight"):
            self.assertEqual(unknown[key], "")


if __name__ == "__main__":
    unittest.main()
