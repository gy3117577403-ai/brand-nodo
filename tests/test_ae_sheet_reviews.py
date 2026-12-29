"""Synthetic AE print facts and archived form handoff. No order data or CAD jobs."""
from copy import deepcopy
from io import BytesIO
from pathlib import Path
import sys
import unittest
from xml.etree import ElementTree
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_delivery_cad import _part_reviews
from ae_delivery_excel import exports
from ae_sheet_reviews import sheet_notes
import production_edits
from production_sources import generate


def sample():
    spec = dict(model="AE-101", doors=1, hinge="left")
    core = dict(width=345, height=535, panels=dict(brace=dict(length=510, perUnit=2)),
                doorBraceRule=dict(pending=True), lockBraceRule=dict(pending=True),
                earthPoints=[["left", 40, 20], ["left", 110, 20]])
    schema = dict(spec=spec, structurePlan=core, lockPlan=[dict(id="lock/0")],
                  hingePlan=dict(joint=dict(rule=dict(fixedCode="fixed"))))
    config = dict(kind="single", version=2, templateId="AE-SINGLE-02")
    params = dict(width=400, height=570, depth=250, configuration=config, holes=[dict(id="untouched")])
    request = dict(parameters=params, materialBom=schema, drawingProject="AE", quantity=3)
    rows, parts = [], []

    def add(key, part, name, code, ids, kind="自制"):
        rows.append(dict(key=key, part=part, name=name, code=code, no=str(91-len(rows)),
                         kind=kind, per=len(ids), total=3*len(ids), unit="件", note="", spec="S",
                         material="钢", source="标配", area="箱体", docs=[], points=[dict(
                             id=i, side="左", xyz=[1, 2, 3], mode="试装") for i in ids]))
        if key.startswith("cad/"):
            parts.extend(dict(id=i, code=code, thickness=1.5) for i in ids)

    for key in ("top", "bottom", "wrap", "mount", "door"):
        add("cad/"+key, key, key, "AE-"+key, [key])
    add("cad/brace_right", "brace", "弯角件", "FJ.WJJ.510", ["brace_right", "brace_left"])
    add("cad/earth_1", "stud", "接地螺柱", "M6×14", ["earth_1", "earth_0"], "采购")
    add("cad/stud_1", "stud", "安装板螺柱", "M8×32", [f"stud_{i}" for i in (1, 2, 3, 0)], "采购")
    add("cad/hinge_top", "tube", "动铰链管", "tube", ["hinge_top", "hinge_bottom"], "采购")
    add("item/P", "", "铰链", "fixed", ["fixed/0", "fixed/1"], "采购")
    add("hinge-pin", "pin", "插销", "", ["hinge-pin/0", "hinge-pin/1"], "配套")
    add("item/S", "", "MS813 小方锁", "lock", ["lock/0"], "采购")
    issues = [dict(no=rows[-1]["no"], action="holes", text="仅定位 · 未开锁孔，请核对固定方式"),
              dict(no="", action="holes", text="待技术确认固定点或板面加工")]
    bill = dict(rows=rows, issues=issues, revision="V08", cabinet="AE-101", bomRevision=0, qty=3,
                size=[400, 570, 250], changes=[])
    pieces = {p["id"]: p for p in parts}
    pieces["door"]["size"] = [395, 15, 564]
    pieces["mount"]["size"] = [345, 2.5, 535]
    for key, z in (("hinge_bottom", 57.5), ("hinge_top", 512.5)):
        pieces[key]["bounds"] = [[0, 0, z-12.5], [0, 0, z+12.5]]
    for i, (x, z) in enumerate(((50, 27.5), (50, 542.5), (350, 27.5), (350, 542.5))):
        pieces[f"stud_{i}"]["bounds"] = [[x-4, 0, z-4], [x+4, 32, z+4]]
    facts = dict(formed_top=dict(shortEdge=356.204, fold=16.36396), formed_bottom=dict(fold=16.36396),
                 formed_wrap=dict(fold=16.36396, bore=8.5), formed_mount=dict(slotX=300, slotZ=510),
                 door_weld=dict(axis=7.9, inset=6.55), formed_brace=dict(count=18, bore=4.2, endBore=6, pitch=25))
    drawings = [dict(part=part, reviewFacts=values) for part, values in facts.items()]
    return request, dict(parts=parts), bill, drawings


def forms(request, mesh, bill):
    sizes = {key: dict(length=450, width=380) for key in ("top", "bottom", "wrap", "mount", "door", "brace")}
    docs = [dict(category="weld", name=n+"焊接图", code=n) for n in ("门板", "箱体")]
    return dict(generate(request, mesh, bill, docs, sizes, None, {}), units=3)


class SheetReviewsTest(unittest.TestCase):
    def test_real_dimensions_are_shared_by_sheet_issue_and_review_export(self):
        request, mesh, bill, drawings = sample()
        before = deepcopy((request, mesh, bill["rows"], drawings))
        _part_reviews(bill, request, mesh, drawings)
        self.assertEqual((request, mesh, bill["rows"], drawings), before)
        by_key = {i["reviewKey"]: i for i in bill["issues"]}
        self.assertEqual(len(by_key), len(bill["issues"]))
        self.assertIn("MS813", by_key["lock"]["text"])
        self.assertEqual(by_key["lock"]["action"], "holes")
        self.assertIn("固定点", by_key["fixing"]["text"])
        self.assertEqual(by_key["strip"]["production"], [])
        self.assertIn("未选配", by_key["strip"]["text"])
        expected = dict(top=("356.2", "356.6", "16.36", "16.5"), bottom=("16.36", "16.5"),
                        wrap=("16.36", "16.5"), rear=("Ø8.5", "Ø10"), entry=("380×100", "未建模"),
                        tube=("7.9", "6.55", "8.6", "6.6"), hinge=("455", "454"), earth=("归属",),
                        mount=("345×535", "300×510", "305×425"), stud=("300×515", "305×429"),
                        door=("395", "397"), brace=("3 处冲凸点", "Ø4.2", "17×25=425", "18×25=450", "Ø5"))
        for key, numbers in expected.items():
            for value in numbers:
                self.assertIn(value, by_key[key]["text"])
        pieces = {p["id"]: p for p in mesh["parts"]}
        for d in drawings:
            for sentence in sheet_notes(d["part"], request, pieces, d["reviewFacts"]):
                self.assertTrue(any(sentence in issue["text"] for issue in bill["issues"]), sentence)
        books = dict(exports(bill))
        with ZipFile(BytesIO(books["review"])) as archive:
            rows = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml")).findall(".//{*}row")[1:]
            self.assertEqual(["".join(r[2].itertext()) for r in rows], [i["text"] for i in bill["issues"]])
            self.assertTrue(any(float(r.attrib["ht"]) > 38 for r in rows))

    def test_links_follow_actual_keys_and_keep_manual_reuse(self):
        request, mesh, bill, drawings = sample()
        original = forms(request, mesh, bill)
        record = dict(base=original, edits={"cut": {"cad/top": {"fields": {"reuse": 2, "note": "留样"}}}})
        _part_reviews(bill, request, mesh, drawings)
        proposed = forms(request, mesh, bill)
        for kind, sheet in original["book"].items():
            def source(form):
                return [{k: v for k, v in r.items() if k != "review"} for r in form["rows"]]
            self.assertEqual(source(sheet), source(proposed["book"][kind]))
        renewed, _ = production_edits.regenerate(record, proposed)
        data = production_edits.render(renewed)
        rows = {r["key"]: r for form in data["book"].values() for r in form["rows"]}
        top = rows["cad/top"]
        self.assertEqual((top["qty"], top["reuse"], top["note"]), (1, 2, "留样"))
        self.assertTrue(all("FJ.JSAZT.347" not in r["code"] for r in rows.values()))
        for issue in bill["issues"]:
            if not issue["production"]:
                self.assertIn(issue["text"], data["issues"])
            else:
                for key in issue["production"]:
                    self.assertEqual(rows[key]["review"].count(issue["text"]), 1)
        self.assertNotIn("接地", " ".join(rows["cad/stud_1"]["review"]))
        self.assertNotIn("螺柱中心距", " ".join(rows["cad/earth_1"]["review"]))
        self.assertIn("未开锁孔", " ".join(rows["cad/door"]["review"]))
        self.assertIn("遮蔽", " ".join(rows["weld/body"]["review"]))
        self.assertNotIn("手改", str(record["base"]))

    def test_matching_geometry_unrelated_models_and_legacy_snapshots(self):
        request, mesh, bill, drawings = sample()
        pieces = {p["id"]: p for p in mesh["parts"]}
        request["parameters"]["structureMachining"] = dict(formedEntry=dict(version=1))
        self.assertFalse(sheet_notes("formed_bottom", request, pieces, dict(fold=16.5)))
        self.assertFalse(sheet_notes("formed_top", request, pieces, dict(fold=16.5, shortEdge=356.6)))
        self.assertNotIn("原图 8.6", str(sheet_notes("door_weld", request, pieces, dict(axis=8.6, inset=6.6))))
        legacy = forms(request, mesh, bill)
        self.assertNotIn("356.6", str(legacy))
        self.assertIn("装配定位或开孔待核", str(legacy))
        before = deepcopy(bill)
        for change in (dict(height=800), dict(configuration={"kind": "double"})):
            other = dict(request, parameters=dict(request["parameters"], **change))
            _part_reviews(bill, other, mesh, drawings)
            self.assertEqual(bill, before)
            self.assertFalse(sheet_notes("formed_brace", other, pieces))


if __name__ == "__main__":
    unittest.main()
