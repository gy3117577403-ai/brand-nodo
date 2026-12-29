"""Check the drawing notes and production links against the frozen revision."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import ae_linkage
from ae_delivery import build_bill, door_cut_ids, equipment_mode
from ae_sheet_info import assembly_info
from ae_sheet_marks import label_width
from ae_sheet_reviews import part_reviews
from test_ae_delivery import fixture
from test_ae_sheet_reviews import forms, sample


class SheetConsistencyTest(unittest.TestCase):
    def notes(self, bom, pieces):
        args = {}, dict(parameters={}), pieces, dict(materialBom=bom, quantity=3), 0
        before = deepcopy(args)
        _, lines = assembly_info(*args)
        self.assertEqual(args, before)
        for i, line in enumerate(lines, 1):
            self.assertLessEqual(label_width(f"{i}. {line}", 3.35), 87)
        return "\n".join(lines)

    def test_double_door_seals_follow_each_revision_and_include_strip_once(self):
        profile = ae_linkage.PROFILE
        parts = dict(door={}, door_right={}, wrap={}, brace_left={}, brace_right={})
        for revision, paths, length in ((1, "2 圈", "5620.39"), (2, "1 圈、开口 1 条", "4874.12"),
                                        (3, "开口 2 条", "4131.86")):
            with self.subTest(revision=revision):
                seam = dict(profile["foamSeamRule"], revision=revision, leftOpen=revision == 3,
                            rightOpen=revision >= 2)
                rule = dict(profile["foamRule"], meeting=seam)
                settings = dict(profile["defaults"], foamRule=rule)
                usage = ae_linkage.perimeter(495, 794, 2, 3, settings)
                bom = dict(foamRule=rule, linkage=dict(settings=settings, foam=usage))
                text = self.notes(bom, parts)
                self.assertIn("PU 发泡密封条 " + paths + "、左门搭边纵条 1 条", text)
                self.assertEqual(text.count("搭边纵条"), 1)
                self.assertIn(f"每台发泡总长 {length} mm", text)
                self.assertNotIn(f"{usage['totalLength']:.2f}", text)
                settings["foam"] = False
                self.assertNotIn("发泡", self.notes(bom, parts))

    def test_single_door_preserves_note_space_and_uses_stored_length(self):
        pieces = dict(door={}, wrap={}, brace_left={}, brace_right={}, strip_0={}, strip_1={})
        usage = dict(loops=1, perUnit=1652.75, totalLength=4958.25)
        bom = dict(foamRule=dict(name="PU"), linkage=dict(settings=dict(foam=True), foam=usage))
        text = self.notes(bom, pieces)
        self.assertIn("PU 发泡密封条 1 圈 1652.75 mm", text)
        self.assertNotIn("纵条", text)

    def test_lock_note_uses_only_its_leaf_for_fresh_reused_and_flagged_holes(self):
        for face, other in (("door", "door_right"), ("door_right", "door")):
            lock = dict(kind="MS821", id="lock/0", face=face, holes=[dict(id="H9")], reused=["H1"])
            bom = dict(lockPlan=[lock])
            placement = dict(type="lock", id=lock["id"], item="MS821")
            for missing, outside, issue in (("", False, False), ("H1", False, False),
                                             ("H9", False, False), ("", True, False), ("", False, True)):
                with self.subTest(face=face, missing=missing, outside=outside, issue=issue):
                    lock["issue"] = issue
                    parts = {"wrap": {}, other: dict(holes=[dict(id="H1"), dict(id="H9")]),
                             face: dict(holes=[dict(id=k, cutStatus="outside" if outside else "through")
                                               for k in ("H1", "H9") if k != missing])}
                    mode = equipment_mode(bom, placement, door_cut_ids(parts))
                    for text in (self.notes(bom, parts), mode):
                        self.assertEqual("锁孔与定位待核" in text, bool(missing or outside or issue))
                    self.assertEqual(mode.count("H1"), 1)

    def test_same_code_hinge_findings_only_reach_the_outer_door(self):
        request, mesh, bill, drawings = sample()
        base = deepcopy(bill)
        part_reviews(base, request, mesh, drawings)
        outer = next(r for r in bill["rows"] if r["key"] == "item/P")
        inner = dict(outer, key="kit/innerDoor/内门静铰链", name="内门静铰链", no="01",
                     kind="配套", area="内门", points=[])
        child = dict(outer, key="item/other/child", depth=1, no="02", points=[])
        bill["rows"][:0] = [inner, child]
        original = deepcopy(bill["rows"])
        part_reviews(bill, request, mesh, drawings)
        self.assertEqual(bill["rows"], original)
        self.assertEqual(bill["issues"], base["issues"])
        findings = {i["reviewKey"]: i for i in bill["issues"]}
        self.assertEqual(findings["hinge"]["no"], outer["no"])
        rows = {r["key"]: r for sheet in forms(request, mesh, bill)["book"].values() for r in sheet["rows"]}
        for key in ("hinge", "tube"):
            text = findings[key]["text"]
            self.assertEqual(rows[outer["key"]]["review"].count(text), 1)
            self.assertNotIn(text, rows[inner["key"]]["review"])

    def test_studs_remain_quantity_only(self):
        bill = build_bill(*fixture())
        studs = [r for r in bill["rows"] if r.get("part") == "stud"]
        self.assertEqual([(r["note"], r["per"], r["total"]) for r in studs], [("仅列用量", 2, 6)])


if __name__ == "__main__":
    unittest.main()
