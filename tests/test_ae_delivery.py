"""Versioned AE production handoff: geometry, quantities, private data and exports."""
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from ae_delivery import build_bill, attach_measurements
from ae_bom_integrity import catalog_kits
import ae_inner_door as inner
from ae_delivery_cad import reference_placements
from ae_delivery_excel import costing, exports, mass_values, workbook
import engineering_drawings as drawings


def fixture():
    spec = dict(width=600, height=800, depth=250, model="AE-101", doors=1, hinge="right")
    row = dict(id="sample", code="A4", name="=test", kind="accessory", perUnit=2, quantity=6,
               path="root", unit="件", source="选配", depth=0, measure="piece", price=12345678)
    structure = dict(width=520, height=715, origin=[30, 42], studs=[[50, 62], [530, 62]],
                     kits=[dict(name="安装板种焊螺柱", perUnit=2)])
    material = dict(spec=spec, revision=1, units=3, rows=[row], structurePlan=structure)
    request = dict(quantity=3, parameters=dict(revision="V03"), materialBom=material)
    mount = dict(id="mount", name="安装板", code="M", bounds=[[30, 10, 42], [550, 12, 757]],
                 vertices=[[31, 10, 42]], thickness=2)
    studs = [dict(id="stud_"+str(i), name="安装板种焊螺柱", code="M8", bounds=[[x, 10, 62], [x+8, 42, 70]])
             for i, x in enumerate([50, 530])]
    scene = dict(issues=[], placements=[
        dict(id=f"sample/{i}", item="sample", index=i, type="box", point=[30, 15, 50+i*300], side="右门")
        for i in range(2)])
    return request, dict(parts=[mount, *studs]), scene


def cells(data):
    with ZipFile(BytesIO(data)) as book:
        assert not book.testzip()
        doc = ElementTree.fromstring(book.read("xl/worksheets/sheet1.xml"))
        assert not doc.findall(".//{*}f")
        return [[("".join(c.itertext())) for c in row] for row in doc.findall(".//{*}row")]


class DeliveryTest(unittest.TestCase):
    def test_reused_and_new_lock_cuts_follow_the_correct_leaf_and_position_export(self):
        for model, face, doors in (("AE-101", "door", 1), ("AE-202", "door_right", 2)):
            for fresh, reused, pending, outside, expected in (
                ([], ["H1"], False, False, "沿用原孔 H1"),
                (["H9"], ["H1"], False, False, "开孔 H9 · 沿用原孔 H1"),
                ([], ["H1"], True, False, "沿用原孔 H1 · 锁扣待核"),
                ([], ["H1"], False, True, "沿用原孔 H1 · 锁孔与定位待核"),
                ([], [], False, False, "仅定位 · 未开锁孔"),
            ):
                with self.subTest(model=model, expected=expected):
                    request, mesh, scene = fixture()
                    sheet = request["materialBom"]
                    sheet["spec"].update(model=model, doors=doors)
                    sheet["rows"][0].update(name="门锁", kind="auxiliary", code="30104000002",
                                            perUnit=1, quantity=3)
                    scene["placements"] = [dict(scene["placements"][0], type="lock")]
                    sheet["lockPlan"] = [dict(id="sample/0", face=face, holes=[dict(id=i) for i in fresh],
                                              reused=reused, check=pending, confirmed=False)]
                    panel = dict(id=face, name="门板", code=face, vertices=[[0, 0, 0]],
                                 bounds=[[0, 0, 0], [400, 16, 560]],
                                 holes=[dict(id="H1", cutStatus="outside" if outside else "cut"), dict(id="H9")])
                    mesh["parts"].append(panel)
                    if doors == 2:
                        # An opening on the passive leaf cannot validate the active leaf.
                        mesh["parts"].append(dict(panel, id="door", code="door", holes=[dict(id="H1")]))
                    bill = build_bill(request, mesh, scene)
                    row = bill["rows"][-1]
                    self.assertEqual(row["points"][0]["mode"], expected)
                    self.assertEqual(bool(bill["issues"]), outside or pending or not reused)
                    positions = dict(exports(bill))["positions"]
                    self.assertEqual(cells(positions)[-1][7], expected)

    def test_inner_and_outer_lock_rods_remain_two_physical_sets_in_excel(self):
        spec = dict(model="AE-101", doors=1, hinge="left", width=1000, height=1800, depth=600)
        def part(ident, code, **kwargs):
            return dict(id=ident, path=ident, name=ident, code=code, kind="auxiliary", unit="根",
                        perUnit=1, quantity=3, depth=0, source="选配", **kwargs)

        leaf = [part(k, code) for k, code in inner.CODES.items()]
        settings = dict(inner.DEFAULT, equipment=dict(lock="MS821", hinges=True, foam=True))
        door = inner.arrange(leaf, spec, settings, {}, 1.5, [], {}, dict(inner.P, **inner.P["postRule"]))
        self.assertTrue(door["complete"])
        # Hinge post and leaf mirror the same hardware. Only the kit summary owns it.
        external = [part("top", "30199000155", rod=dict(side="top", length=920)),
                    part("bottom", "30199000156", rod=dict(side="bottom", length=890))]
        sheet = dict(spec=spec, units=3, revision=4, rows=[*leaf, *external], fixingPlan=dict(innerDoor=door))
        request = dict(materialBom=sheet, parameters=dict(revision="V02"), bomKits=catalog_kits())
        bill = build_bill(request, dict(parts=[]), dict(issues=[], placements=[]))
        codes = {"30199000155", "30199000156"}
        rods = [r for r in bill["rows"] if r["code"] in codes]
        self.assertEqual([r["name"] for r in rods], ["上锁杆", "下锁杆", "内门上锁杆", "内门下锁杆"])
        self.assertEqual([r["kitKey"] for r in rods], ["kit:ae:rods"]*2 + ["kit:ae:rods/kit/innerDoor"]*2)
        self.assertTrue(all(r["kitCount"] == 1 and r.get("charge") is not False for r in rods))
        self.assertEqual([r["spec"] for r in rods[2:]], ["装配长度 888.5 mm", "装配长度 858.5 mm"])
        files = dict(exports(bill))
        files["costing"] = costing(bill)
        for alias in ("engineering", "purchase", "costing"):
            values = cells(files[alias])
            actual = [r for r in values if r[2] in codes]
            self.assertEqual([r[1] for r in actual], [r["name"] for r in rods])
            self.assertTrue(all("配套锁杆 · 每台 1 套内分件" in str(r) for r in actual))
            self.assertEqual([r[1] for r in values if r[2] == "30104000002"], ["内门 MS821 大锁"])
            self.assertNotIn("配套锁杆", [r[1] for r in values])
            column = 7 if alias == "costing" else 6
            self.assertEqual([float(r[column]) for r in actual], [3]*4)
        methods = {r[1]: r[9] for r in cells(files["costing"])}
        for name in ("内门静铰链", "内门锁杆导向块", "内门 PU 发泡密封条"):
            self.assertEqual(methods[name], "不重复计价")

    def test_inner_hinge_cannot_supply_or_invalidate_outer_hinge_count(self):
        rule = dict(fixedCode="30209000001", pinDiameter=5, pinLength=60)
        hinge = dict(id="hinge", name="外门铰链", kind="auxiliary", code=rule["fixedCode"], path="hinge",
                     perUnit=2, quantity=2, depth=0, source="标配", unit="件")
        inside = dict(kind="hinge", name="内门静铰链", code=rule["fixedCode"], perUnit=2, unit="件")
        joint = dict(rule=rule, length=25, manual=False, endGap=1)
        plan = dict(joint=joint, count=2, levels=[60, 510], axis=dict(front=8, edge=9))
        spec = dict(model="AE-101", doors=1, hinge="left", width=400, height=570, depth=250)
        sheet = dict(spec=spec, units=1, revision=1, rows=[hinge], hingePlan=plan,
                     fixingPlan=dict(innerDoor=dict(kits=[inside])))
        request = dict(materialBom=sheet, parameters=dict(revision="V01"))
        mesh = dict(parts=[dict(id=f"hinge_{i}", name="动铰链管", bounds=[[0,0,z],[8,8,z+25]])
                           for i, z in enumerate(plan["levels"])])
        scene = dict(issues=[], placements=[dict(id=f"pin/{i}", item="@hinge-pin", point=[9,8,z], side="左门")
                                           for i, z in enumerate(plan["levels"])])
        rows = build_bill(request, mesh, scene)["rows"]
        self.assertEqual([(r["name"], r["per"]) for r in rows if r["code"] == rule["fixedCode"]],
                         [("外门铰链", 2), ("内门静铰链", 2)])
        sheet["rows"] = []
        with self.assertRaisesRegex(ValueError, "动静铰链"):
            build_bill(request, mesh, scene)

    def test_unmatched_control_preserves_one_unconfirmed_selection(self):
        for role in ("strip", "sensor", "lift", "lamp", "stay"):
            for rule in (False, True) if role == "stay" else (False,):
                with self.subTest(role=role, rule=rule):
                    request, mesh, scene = fixture()
                    sheet = request["materialBom"]
                    row = sheet["rows"][0]
                    row.update(assemblyRole=role, code="2519.000" if role == "stay" else role, charged=False)
                    if rule:
                        sheet["stayRule"] = dict(name="门限位器", code=row["code"])
                    scene["placements"] = []
                    bill = build_bill(request, mesh, scene)
                    item, = [r for r in bill["rows"] if r.get("item") == row["id"]]
                    self.assertEqual((item["per"], item["total"], item["charge"]), (2, 6, False))
                    self.assertTrue(any("按本版选料核对" in issue["text"] for issue in bill["issues"]))

    def test_only_marked_side_filters_stay_on_body_in_open_door_projection(self):
        vent = dict(face="right", model=2, kit="pair")
        config = dict(vents=[vent, dict(vent, filterRow="top"), dict(vent, face="left", filterRow="bottom")])
        objects = [dict(tag=tag, solid=dict(vertices=[[1, 2, 3]])) for tag in ("v0", "v1", "v2", "v1", "b0")]
        for mirror, top, bottom in [(True, "左上", "右下"), (False, "右上", "左下")]:
            rows = list(reference_placements(objects, dict(config=config, mirror=mirror)))
            self.assertEqual([r["id"] for r in rows], ["aux/v0", "aux/v1", "aux/v2", "aux/b0"])
            self.assertEqual(len(rows[1]["solids"]), 2)
            for r, label in zip(rows[1:3], (top, bottom)):
                self.assertEqual((r["item"], r["face"], r["side"]), ("@reference", "body", label+" 9803+1238（示意）"))
            for r in (rows[0], rows[3]):
                self.assertNotIn("face", r)
                self.assertEqual(r["id"], "aux/"+r["side"])

    def test_empty_mass_cells_and_old_preview_results(self):
        for source in ("装配模型估算", "模型估算 · 图纸待核", "缺实重", None):
            row = dict(massSource=source, unitKg=.2, cabinetKg=.4, totalKg=1.2, massPending="待核")
            self.assertEqual(mass_values(row)[2:], [None]*4)
        cells = mass_values(dict(massSource="CAD 净体积", gauge="1.5 mm", cabinetKg=.4, totalKg=1.2))
        self.assertEqual(cells, ["", "1.5 mm", None, None, None, None])
        with ZipFile(BytesIO(workbook("清单",[("字段",12)]*6,[cells]))) as f:
            data = ElementTree.fromstring(f.read("xl/worksheets/sheet1.xml")).findall(".//{*}row")[1]
            self.assertTrue(all(len(c)==0 and "t" not in c.attrib for c in data[2:]))
        sample = dict(unitKg=.25, cabinetKg=.5, totalKg=1.5, massSource="原始 STEP 净体积")
        self.assertEqual(mass_values(sample)[2:5], [.25,.5,1.5])

    def test_unverified_scene_preserves_dimensions_without_weight_or_pending_labels(self):
        m = dict(kg=1.25, source="装配模型估算", gauge="2 mm", size="140 × 60 mm", material="材料待确认")
        rows = [dict(key="item/A", points=[dict(id="A")], per=1, material="")]
        attach_measurements(rows, dict(placements=[dict(id="A",measure=m)]), dict(parts=[]), 1)
        row = rows[0]
        self.assertEqual((row["gauge"], row["installedSize"], row["material"]), ("2 mm", "140 × 60 mm", ""))
        self.assertFalse(set(row) & {"unitKg", "cabinetKg", "totalKg", "massSource", "massPending"})

    def test_precise_weights_from_distinct_plates_and_incomplete_assemblies(self):
        part = dict(material=dict(category="stainless", grade="SUS304"), thickness=2)
        mesh = dict(parts=[dict(part, id="p1", volume=48694.9464537547), dict(part, id="p2", volume=50000)])
        def row(*ids):
            return dict(points=[dict(id=k) for k in ids], per=len(ids), key="parts", material="")
        rows = [row("p1","p1"), row("p1","p2"), row("p1","p3")]
        attach_measurements(rows, {"placements":[]}, mesh, 3)
        self.assertAlmostEqual(rows[0]["unitKg"], 0.386150925378)
        self.assertAlmostEqual(rows[0]["totalKg"], rows[0]["unitKg"]*6)
        self.assertNotIn("unitKg", rows[1])
        self.assertAlmostEqual(rows[1]["cabinetKg"], rows[0]["unitKg"]+0.3965)
        self.assertNotIn("cabinetKg", rows[2])

    def test_assembly_edition_must_match_bill_for_every_instance(self):
        request, mesh, scene = fixture()
        request["materialBom"]["rows"][0]["mountEdition"] = {"number": 2}
        scene["placements"][0]["edition"] = 2
        with self.assertRaisesRegex(ValueError, "三维装配"):
            build_bill(request, mesh, scene)
        scene["placements"][1]["edition"] = 2
        item = build_bill(request, mesh, scene)["rows"][2]
        self.assertEqual(item["mountEdition"], 2)
        self.assertIn("装配规则 V2", item["note"])

    def test_studs_are_counted_once_and_quantity_follows_project(self):
        bill = build_bill(*fixture())
        self.assertEqual([(r["name"], r["total"]) for r in bill["rows"]],
                         [("安装板", 3), ("安装板种焊螺柱", 6), ("=test", 6)])
        self.assertEqual(len(bill["rows"][2]["points"]), 2)
        self.assertEqual(len(bill["issues"]), 1)
        self.assertEqual(bill["issues"][0]["action"], "holes")
        self.assertNotIn("12345678", json.dumps(bill))
        files = dict(exports(bill))
        self.assertEqual(len(cells(files["engineering"])), 4)
        self.assertEqual(len(cells(files["positions"])), 6)
        self.assertEqual(cells(files["production"])[2][1], "=test")
        self.assertEqual(cells(files["purchase"])[1][1], "安装板种焊螺柱")
        self.assertEqual(len(cells(files["review"])), 2)
        self.assertEqual(cells(costing(bill))[2][9], "仅列用量")
        self.assertEqual(cells(costing(bill))[3][9], "核对原单业务价")
        self.assertNotIn("12345678", str(cells(costing(bill))))

    def test_cost_handoff_ignores_legacy_stud_placeholder_but_keeps_specific_notes(self):
        bill = build_bill(*fixture())
        stud = bill["rows"][1]
        stud["note"] = "配套待核价"
        original = json.dumps(bill)
        exported = cells(costing(bill))[2]
        self.assertEqual(exported[9], "仅列用量")
        self.assertNotIn("配套待核价", exported[10])
        self.assertEqual(json.dumps(bill), original)
        stud["note"] = "供货待核"
        self.assertIn("供货待核", cells(costing(bill))[2][10])
        stud.update(key="kit/innerDoor/安装条", note="规格及价格待核")
        self.assertEqual(cells(costing(bill))[2][10], "规格待核")
        stud.update(note="特殊孔距，规格及价格待核")
        self.assertEqual(cells(costing(bill))[2][10], "特殊孔距，规格及价格待核")

    def test_moved_panel_and_recut_panel(self):
        def mark(request, mesh, scene):
            return build_bill(request, mesh, scene)["rows"][0]["mark"]
        original = mark(*fixture())
        req, model, scene = fixture()
        core = req["materialBom"]["structurePlan"]
        core["origin"][0] += 5
        for stud in core["studs"]:
            stud[0] += 5
        for point in model["parts"][0]["bounds"] + model["parts"][0]["vertices"]:
            point[0] += 5
        self.assertEqual(original, mark(req, model, scene))
        model["parts"][0]["vertices"][0][0] += 1.5
        self.assertNotEqual(original, mark(req, model, scene))

    def test_unavailable_geometry_retains_demand_and_no_made_up_positions(self):
        req, mesh, scene = fixture()
        scene.update(placements=[], issues=[dict(item="sample", reason="模型不可用")])
        bill = build_bill(req, mesh, scene)
        self.assertEqual(bill["rows"][2]["total"], 6)
        self.assertEqual(bill["rows"][2]["points"], [])
        self.assertEqual(bill["issues"][0]["text"], "模型不可用")
        req["quantity"] = 1
        self.assertRaises(ValueError, build_bill, req, mesh, scene)

    def test_orphan_and_stock_shortage(self):
        req, mesh, scene = fixture()
        # A geometric extension is not a supplier limit. Only a confirmed
        # shortfall on this exact rod should reach the handoff.
        record = req["materialBom"]["rows"][0]
        record.update(rod=dict(length=570.5, stock=520.6, extension=49.9))
        self.assertFalse(any(i["action"] == "stock" for i in build_bill(req, mesh, scene)["issues"]))
        record["rod"].update(supplyLimit=520.6, overLimit=49.9)
        bill = build_bill(req, mesh, scene)
        self.assertTrue(any(i["action"] == "stock" and "49.9" in i["text"] for i in bill["issues"]))
        scene["placements"].append(dict(item="unknown", id="other"))
        self.assertRaises(ValueError, build_bill, req, mesh, scene)

    def test_only_saved_models_and_previous_ready_revision(self):
        req, _, _ = fixture()
        req["materialBom"]["rows"][0]["modelAsset"] = "sample-v1"
        with TemporaryDirectory() as name:
            root = Path(name) / "draft.models"
            (root / "meshes").mkdir(parents=True)
            mesh = root / "meshes/sample-v1.json"
            mesh.write_bytes(b"{}")
            saved = json.dumps(req)
            versions = [dict(revision=i, state="failed" if i == 2 else "ready", payload=saved) for i in (1,2,3)]
            drawings.prepare_delivery(req, (None, root), 3, versions)
            self.assertEqual(req["previous"]["revision"], 1)
            self.assertEqual(Path(req["assets"]["sample"]), mesh)
            self.assertEqual(Path(req["referenceLibrary"]), root.with_suffix(".ae-library"))
            self.assertEqual(json.loads(saved), fixture_request_with_asset())


def fixture_request_with_asset():
    req = fixture()[0]
    req["materialBom"]["rows"][0]["modelAsset"] = "sample-v1"
    return req
