"""Check the general assembly title and technical notes without running CAD."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from ae_sheet_info import assembly_info
from ae_sheet_marks import label_width


class AssemblyInfoTest(unittest.TestCase):
    def setUp(self):
        self.title = dict(number="AE00.400.570.250", revision="V02", name="AE箱单开门",
                          material="见明细", finish="见零件图", weight="12.7")
        self.pieces = dict(wrap=dict(thickness=1.5), mount=dict(thickness=2.5),
                           door=dict(holes=[]), brace_left={}, brace_right={})
        for i in range(4):
            self.pieces[f"stud_{i}"] = dict(code="M8×32")
        for i in range(2):
            self.pieces[f"earth_{i}"] = dict(code="M6×14")
        self.mesh = dict(parameters=dict(holes=[], materials={}))
        self.request = dict(
            doorHinge="left", quantity=7, delivery=True,
            sheetStock=dict(body=dict(category="cold_rolled", grade="SPCC", thickness=1.5)),
            cabinetMaterial="cold_rolled", mountMaterial="galvanized",
            lockPlan=[dict(kind="MS813", holes=[])], hingePlan=dict(count=2.0),
            structurePlan=dict(doorBraceRule=dict(pending=True), lockBraceRule=dict(pending=True)),
            materialBom=dict(foamRule=dict(name="PU 发泡密封条"),
                             linkage=dict(settings=dict(foam=True), foam=dict(loops=1))))

    def render(self, count=0):
        args = self.title, self.mesh, self.pieces, self.request
        original = deepcopy(args)
        title, notes = assembly_info(*args, count)
        self.assertEqual(args, original)
        self.assertLessEqual(len(notes), 10)
        for i, line in enumerate(notes, 1):
            self.assertLessEqual(label_width(f"{i}. {line}", 3.35), 87)
        self.assertIn("未经签审不得投产", notes[-1])
        return title, "\n".join(notes)

    def test_revision_uses_actual_parts_per_cabinet_and_no_unverified_totals(self):
        title, notes = self.render()
        self.assertEqual(title, dict(self.title, material="柜体 SPCC 冷轧板", finish="", weight="", area=""))
        for text in ("左铰链", "1.5 mm SPCC 冷轧板", "安装板 1 块，2.5 mm 镀锌板",
                     "MS813 小方锁 1 把", "铰链 2 套", "弯角件 2 根", "PU 发泡密封条 1 圈",
                     "M8×32 安装板螺柱 4 根", "M6×14 接地螺柱 2 根",
                     "未开锁孔", "弯角件与门锁固定点待核", "AZ-01"):
            self.assertIn(text, notes)
        self.assertNotIn("门安装条", notes)
        self.assertNotIn("孔位表", notes)

    def test_right_hand_large_lock_uses_matching_holes_including_reused_cuts(self):
        self.request.update(doorHinge="right", lockPlan=[
            dict(kind="MS821", holes=[dict(id="H9"), dict(id="H10")], reused=["H1"])])
        self.pieces.update(strip_0={}, strip_1={}, top=dict(holes=[dict(id="H2")]))
        for name in ("H1", "H9", "H10"):
            self.pieces["door"]["holes"].append(dict(id=name, cutStatus="through"))
            self.mesh["parameters"]["holes"].append(dict(id=name, face="door"))
        self.mesh["parameters"]["holes"].append(dict(id="H2", face="top"))
        _, notes = self.render(4)
        for text in ("右铰链", "MS821 大锁 1 把", "门安装条 2 根", "门孔按柜体左上角定位",
                     "顶孔按顶板左后角定位", "工程开孔 4 处", "同版孔位表"):
            self.assertIn(text, notes)
        for text in ("MS813", "未开锁孔", "锁孔与定位待核"):
            self.assertNotIn(text, notes)

    def test_reused_cut_is_not_mistaken_for_a_missing_lock_hole(self):
        self.request["lockPlan"][0]["reused"] = ["H1"]
        self.pieces["door"]["holes"] = [dict(id="H1", cutStatus="through")]
        self.mesh["parameters"]["holes"] = [dict(id="H1", face="door")]
        _, notes = self.render(1)
        self.assertNotIn("未开锁孔", notes)
        self.assertNotIn("锁孔与定位待核", notes)
        self.pieces["door"]["holes"][0]["cutStatus"] = "outside"
        _, notes = self.render()
        self.assertIn("锁孔与定位待核", notes)
        self.assertNotIn("同版孔位表", notes)

    def test_removed_options_do_not_leak_from_catalogue_rules(self):
        self.request.update(lockPlan=[], delivery=False)
        self.request["materialBom"]["linkage"]["settings"]["foam"] = False
        self.request["materialBom"]["lockPlan"] = [dict(kind="MS813")]
        for k in ("brace_left", "brace_right", "earth_1"):
            del self.pieces[k]
        _, notes = self.render()
        for text in ("门锁", "MS813", "弯角件", "发泡", "AZ-01"):
            self.assertNotIn(text, notes)
        self.assertIn("M6×14 接地螺柱 1 根", notes)

    def test_technical_override_and_unconfirmed_material(self):
        self.request["sheetStock"]["body"]["finish"] = "喷粉"
        self.assertEqual(self.render()[0]["finish"], "喷粉")
        self.mesh["parameters"]["materials"] = dict(parts=dict(wrap=dict(category="stainless", grade="SUS304")))
        self.pieces["wrap"]["thickness"] = 1.2
        title, notes = self.render()
        self.assertEqual(title["material"], "围板 SUS304 不锈钢板")
        self.assertEqual(title["finish"], "")
        self.assertIn("1.2 mm SUS304 不锈钢板", notes)
        self.mesh["parameters"]["materials"] = {}
        del self.request["cabinetMaterial"]
        self.request["sheetStock"]["body"] = dict(category="cold_rolled", thickness=1.5)
        title, notes = self.render()
        self.assertEqual(title["material"], "")
        self.assertNotIn("冷轧板", notes)
        self.assertIn("镀锌板", notes)


if __name__ == "__main__":
    unittest.main()
