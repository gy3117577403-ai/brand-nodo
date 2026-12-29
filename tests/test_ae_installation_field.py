"""Paper measurements in the CAD interpreter. No private models or drawing files."""

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

try:
    import numpy as np
    from shapely import box
    import ezdxf  # noqa: F401
except ImportError:
    raise unittest.SkipTest("现场装配图测试需要 CAD Python") from None

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_installation import _leader
from ae_installation_field import FieldAssembly, _rear_note, _requirements, _spec
from ae_installation_fittings import _earth, _plate
from ae_installation_joint import _lock
from ae_installation_register import _hint
from ae_installation_views import _Elevation
from ae_sheet_marks import Paper


def piece(kind, start, end, **options):
    return dict(id=kind, no=kind, type=kind, solids=[
        dict(bounds=[start, end], vertices=[start, end], thickness=2, **options)])


def fixture(*pieces, right=False):
    rows = [dict(no=p["no"], points=[p["id"]]) for p in pieces]
    bill = dict(size=[400, 570, 250], rows=rows)
    return FieldAssembly(bill, list(pieces), [391 if right else 9, 8, 0], {})


class FieldPaperTests(unittest.TestCase):
    def setUp(self):
        self.g = Paper(dict(items=[], ratio=5))

    def text(self):
        return " ".join(i["text"] for i in self.g.items if i["op"] == "text")

    def test_model_review_is_pinned_to_the_bom_path_not_to_the_part_number(self):
        ctx = fixture()
        ctx.schema["rows"] = [dict(path="a", modelStatus="pending"), dict(path="b", modelStatus="confirmed")]
        for kind in ("hinge", "lock"):
            def label(path):
                return _spec(ctx, dict(key="item/"+path, code="123"), kind, "普钢配置")

            self.assertEqual(label("a"), "123 · 普钢配置 · 模型待核")
            self.assertEqual(label("b"), "123 · 普钢配置")
            self.assertIn("模型待核", label("unknown"))

    def test_only_door_x_is_reversed_and_clearance_uses_finished_dimensions(self):
        ctx = fixture(piece("door", (3, 0, 4), (397, 16, 566)), piece("wrap", (0, 0, 0), (400, 250, 570)))
        body, door = [_Elevation(self.g, ctx, inside) for inside in (False, True)]
        self.assertAlmostEqual(body.x(100)-body.x(50), 10)
        self.assertAlmostEqual(door.x(100)-door.x(50), -10)
        self.assertEqual(door.y(80), body.y(80))
        self.assertEqual(_spec(ctx, {}, "door", ""), "宽394 高562 折16 · t2")
        with patch("ae_installation_field.project", return_value=[]):
            _requirements(self.g, ctx)
        self.assertIn("左右各 3，上下各 4", self.text())
        self.assertIn("柜背安装孔孔径与孔距待核", self.text())

    def test_rear_bore_is_read_from_the_inner_ring_and_is_independent_of_studs(self):
        ctx = fixture(piece("wrap", (0, 0, 0), (400, 250, 570)))
        a = np.linspace(0, 2*np.pi, 24)
        rings = [[x, z]+np.c_[np.cos(a), np.sin(a)]*r for x in (24, 376)
                 for z in (21, 549) for r in (9, 6, 4.6)]
        with patch("ae_installation_field.project", return_value=rings):
            self.assertIn("4×Ø9.2，孔距 352×528，原图 Ø10，待核", _rear_note(ctx))

    def test_moving_a_stud_does_not_move_the_slot_centre_or_create_a_new_hole(self):
        plate = piece("mount", (30, 222, 20), (370, 225, 550))
        pts = plate["solids"][0]["vertices"]
        pts.extend([[x, 222, z] for x, z in [(36, 550), (45, 550), (55, 550), (370, 550),
                                           (45, 537), (50, 532), (55, 537)]])
        ctx = fixture(plate, piece("stud", (46, 217, 535), (54, 248.5, 543)))
        ctx.schema["structurePlan"] = dict(studs=[[50, 539]], mountPlateRule=dict(slotWidth=10, arcInset=2))
        _plate(self.g, ctx)
        self.assertIn("槽宽 10，柱心距板端 11，弧心距板端 13", self.text())
        ctx.schema["structurePlan"]["studs"][0][1] += 1
        _plate(self.g, ctx)
        self.assertIn("柱位与本版装配规则不符，待核", self.text())

    def test_earth_pair_uses_return_datum_on_either_wall(self):
        for right in (False, True):
            self.g.items.clear()
            start = 384.5 if right else 1.5
            ctx = fixture(*(piece("earth", (start, y-3, 16), (start+14, y+3, 22)) for y in (43, 113)),
                          right=right)
            points = [["right" if right else "left", y, 19] for y in (43, 113)]
            ctx.schema["structurePlan"] = dict(earthRule=dict(frontPlane=22, pitch=70), wrap=1.5,
                                               earthPoints=points)
            _earth(self.g, ctx)
            self.assertIn("右内壁" if right else "左内壁", self.text())
            self.assertIn("向后量 21、91，距柜底 19", self.text())
            ctx.schema["structurePlan"]["earthRule"]["pitch"] = 66
            _earth(self.g, ctx)
            self.assertIn("接地螺柱位置与铰链侧定位规则不符，待核", self.text())

    def test_lock_notes_and_leader_follow_the_actual_door_and_cut_state(self):
        lock = piece("lock", (318, 0, 290), (386, 28, 320), triangles=[[0, 1, 2], [0, 2, 3]])
        lock["solids"][0]["vertices"] = [[318, 2, 305], [386, 2, 305], [386, 28, 305], [318, 28, 305]]
        lock["point"] = [337, 0, 305]
        ctx = fixture(lock, piece("door", (3, 0, 4), (397, 15, 566)),
                      piece("wrap", (0, 20, 0), (400, 250, 570)))
        ctx.schema["lockPlan"] = [dict(kind="MS813", edge=60, y=301, holes=[], overlap=8)]
        with patch("ae_installation_joint._section", side_effect=[box(378, 20, 400, 22), box(3, 4, 397, 566)]):
            site, target = _lock(self.g, ctx)["lock"]
        self.assertIn("60 301", self.text())
        self.assertIn("未开锁孔", self.text())
        hit = _leader(self.g, "08", site, target, "lock", compact=True)
        self.assertEqual(hit["no"], "08")
        self.assertAlmostEqual(hit["u"]*4.2, target[0], places=3)
        self.assertAlmostEqual(hit["v"]*2.97, target[1], places=3)
        ctx.schema["lockPlan"][0]["holes"] = [dict(id="opening")]
        with patch("ae_installation_joint._section", side_effect=[box(378, 20, 400, 22), box(3, 4, 397, 566)]):
            _lock(self.g, ctx)
        self.assertIn("锁孔与定位不符", self.text())
        ctx.schema["lockPlan"][0].update(holes=[], reused=["H1"])
        for cut in (True, False):
            self.g.items.clear()
            panel = box(3, 4, 397, 566)
            if cut:
                panel = panel.difference(box(330, 298, 344, 312))
            with patch("ae_installation_joint._section", side_effect=[box(378, 20, 400, 22), panel]):
                _lock(self.g, ctx)
            self.assertIn("锁孔见本版门板图" if cut else "锁孔与定位不符", self.text())
            self.assertNotIn("未开锁孔", self.text())

    def test_register_checks_each_lock_on_the_leaf(self):
        def hint(*modes):
            return _hint(dict(points=[dict(mode=m) for m in modes]), "lock")
        self.assertEqual(hint("沿用原孔 H1", "开孔 H2"), "锁孔见门板图")
        self.assertEqual(hint("沿用原孔 H1", "仅定位 · 未开锁孔"), "分处核对定位表")
        self.assertEqual(hint("沿用原孔 H1 · 锁孔与定位待核"), "锁孔及锁扣待核")
