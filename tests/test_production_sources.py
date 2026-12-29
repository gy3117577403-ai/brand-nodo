"""Synthetic snapshots only. No CAD service, order file or catalogue is needed."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from production_sources import generate


def plate(key, name, count=1):
    return dict(key="cad/" + key, part=key, name=name, kind="自制", per=count, total=3 * count, unit="件",
                code="D-" + key, material="冷轧板", gauge="1.5 mm", cabinetKg=count * .5,
                massSource="CAD 净体积", installedSize="500 × 300 × 12 mm", spec="500 × 300 × 12 mm")


def part(key, name, count, **kwargs):
    return dict(key="item/" + key, kind="采购", name=name, per=count, code=key, **kwargs)


def fixture():
    panels = {"wrap": "围板", "top": "顶板", "bottom": "底板", "door": "门板", "brace": "加强件", "mount": "安装板"}
    rows = [plate(k, v, 2 if k == "brace" else 1) for k, v in panels.items()]
    rows.extend([
        part("set", "锁组", 2, unit="套", note="试装", charge=False),
        part("set/pin", "随锁插销", 4, unit="根", charge=True, depth=1),
        part("strip", "压条", 1.25, unit="米", spec="黑色"),
        dict(key="cad/stud_0", kind="采购", part="stud", code="M5×10", name="螺柱", per=3, unit="根"),
        dict(key="kit/link", kind="配套", name="插销", per=2, unit="根", charge=False),
        dict(key="foam", kind="工艺", name="发泡", per=1, unit="圈"),
    ])
    payload = dict(quantity=3, assembly=[dict(id="extra", name="未归档选项", perUnit=9)])
    delivery = dict(cabinet="AE-101", size=[500, 700, 300], qty=3, rows=rows)
    docs = [dict(category="weld", name="门板焊接图", code="DOOR"),
            dict(category="weld", name="箱体焊接图", code="BODY")]
    sizes = {"top": dict(length=313.5, width=497), "brace": dict(length=552, width=39, review="展开系数待核")}
    return dict(payload=payload, mesh={}, delivery=delivery, manifest=docs, sizes=sizes, takeoff=None, specs={})


class ProductionSourcesTest(unittest.TestCase):
    def test_confirmed_disabled_brace_is_not_missing_and_target_count_wins(self):
        data = fixture()
        data["delivery"]["rows"] = [r for r in data["delivery"]["rows"] if r.get("part") != "brace"]
        self.assertIsNone(generate(**data)["book"]["spray"]["rows"][1]["qty"])
        data["payload"].update(quantity=7, parameters={"structureMachining": {"braceDisabled": True}})
        result = generate(**data)
        door = result["book"]["spray"]["rows"][1]
        self.assertEqual((7, .5), (door["qty"], door["unitKg"]))
        self.assertEqual(7, result["book"]["cut"]["rows"][0]["qty"])
        self.assertIn("台数不一致", "".join(result["issues"]))

    def test_archive_precedence_per_unit_and_privacy(self):
        data = fixture()
        data["delivery"]["rows"][0].update(price=81726, operator="private", note="private", cost=81726)
        data["specs"].update(price=81726, actor="private")
        before = deepcopy(data)
        result = generate(**data)
        self.assertEqual(before, data)
        encoded = json.dumps(result, ensure_ascii=False)
        for token in ("private", "81726", "未归档选项", "随锁插销"):
            self.assertNotIn(token, encoded)
        for kind, form in result["book"].items():
            self.assertEqual((kind, "", "AE", "500.700.300", ""),
                             tuple(form[k] for k in ("kind", "order", "cabinet", "size", "author")))
            self.assertEqual(len({r["key"] for r in form["rows"]}), len(form["rows"]))
            self.assertTrue(all(r["origin"] and isinstance(r["review"], list) and r["note"] == "" for r in form["rows"]))
        rows = {r["name"]: r for r in result["book"]["parts"]["rows"]}
        self.assertEqual(set(rows), {"锁组", "压条", "螺柱", "插销"})
        self.assertEqual((6, "套"), (rows["锁组"]["qty"], rows["锁组"]["unit"]))
        self.assertEqual((3.75, "米"), (rows["压条"]["qty"], rows["压条"]["unit"]))
        self.assertEqual(("", "M5×10"), (rows["螺柱"]["code"], rows["螺柱"]["spec"]))
        self.assertIn("成套", "".join(rows["锁组"]["review"]))
        self.assertIn("供货", "".join(rows["插销"]["review"]))

    def test_flat_dimensions_only_and_no_partial_masses(self):
        data = fixture()
        data["delivery"]["rows"][0].pop("cabinetKg")
        data["takeoff"] = dict(sheet=dict(rows=[dict(key="top", weight=8, area=.99, needsReview=True)]))
        book = generate(**data)["book"]
        rows = {r["name"]: r for r in book["cut"]["rows"]}
        self.assertEqual((313.5, 497, 1.5), tuple(rows["顶板"][k] for k in ("length", "width", "thickness")))
        self.assertTrue(rows["顶板"]["review"])
        self.assertIsNone(rows["围板"]["length"])
        self.assertIsNone(rows["围板"]["width"])
        self.assertIn("展开系数待核", rows["加强件"]["review"])
        self.assertEqual(6, rows["加强件"]["qty"])
        body, door = book["spray"]["rows"]
        self.assertEqual(("BODY", "DOOR"), (body["code"], door["code"]))
        self.assertIsNone(body["unitKg"])
        self.assertIsNone(body["unitArea"])
        self.assertEqual(1.5, door["unitKg"])

    def test_surface_estimate_is_not_a_spray_order(self):
        data = fixture()
        data["specs"] = dict(finish="桔纹", color="RAL7001")
        data["takeoff"] = dict(coating=dict(rows=[dict(key="brace", area=.125), dict(key="door", area=.5)]))
        for estimated, source in ((True, "网格"), (False, "取量")):
            data["takeoff"]["coating"]["estimated"] = estimated
            result = generate(**data)
            body, door = result["book"]["spray"]["rows"]
            detail = "".join(door["review"])
            self.assertIn(source, detail)
            self.assertIn("0.625", detail)  # The takeoff already includes both braces.
            self.assertIsNone(door["unitArea"])
            self.assertIn("桔纹", body["finish"])
            self.assertIn("螺柱", "".join(body["review"]))
            self.assertIn("安装板", "".join(result["issues"]))
        data["specs"]["finish"] = "无"
        self.assertEqual([], generate(**data)["book"]["spray"]["rows"])

    def test_no_drawing_fallback_owns_each_quantity_once(self):
        lock = dict(id="lock", code="L", name="门锁", unit="件", perUnit=2, kind="auxiliary", quantity=4)
        extra = dict(id="lift", code="X", name="提升器", unit="套", perUnit=1, kind="auxiliary")
        kit = dict(name="安装板种焊螺柱 M6×16", perUnit=2, unit="根")
        core = dict(kits=[kit], panels=dict(kits=[dict(name="挂件", code="A", perUnit=2, unit="套")]))
        sheet = dict(units=2, rows=[lock, dict(id="managed", code="A", name="挂件", assemblyRole="kit")],
                     spec=dict(model="AE-101"), structurePlan=core)
        payload = dict(materialBom=sheet, assembly=[lock, extra], standardParts=[lock, extra],
                       parameters=dict(width=500, height=700, depth=300, materials=dict(body=dict(category="cold_rolled"))))
        parts = [dict(id="stud_" + i, name="安装板种焊螺柱", code="M6×16") for i in ("0", "1")]
        parts.extend([dict(id="top", code="D", name="顶板", thickness=1.2),
                      dict(id="m", name="提升器", accessoryId="lift")])
        result = generate(payload, dict(parts=parts), None, [], {}, None, {})
        rows = result["book"]["parts"]["rows"]
        self.assertEqual(4, len(rows))
        self.assertEqual({"门锁": 4, "提升器": 2, "安装板种焊螺柱": 4, "挂件": 4},
                         {r["name"]: r["qty"] for r in rows})
        top, = result["book"]["cut"]["rows"]
        self.assertEqual(("冷轧板", 1.2), (top["material"], top["thickness"]))
        self.assertTrue(result["issues"])

    def test_inner_door_has_its_own_demand_even_with_the_same_outer_skus(self):
        outer = [dict(id=code, path=code, code=code, name="外门" + code,
                      perUnit=n, unit="件") for code, n in (("L", 1), ("H", 4), ("U", 1))]
        inner = [dict(code=r["code"], name="内门" + r["code"], unit="件", perUnit=r["perUnit"])
                 for r in outer]
        inner[-1].update(length=888.5)
        sheet = dict(rows=outer, fixingPlan=dict(innerDoor=dict(kits=inner)))
        payload = dict(quantity=2, materialBom=sheet, assembly=outer, standardParts=outer)
        before = deepcopy(payload)
        result = generate(payload, {}, None, [], {}, None, {})
        rows = result["book"]["parts"]["rows"]
        self.assertEqual(6, len(rows))
        self.assertEqual({side + k: n for side in ("内门", "外门") for k, n in (("L", 2), ("H", 8), ("U", 2))},
                         {r["name"]: r["qty"] for r in rows})
        self.assertIn("888.5 mm", next(r["spec"] for r in rows if r["name"] == "内门U"))
        self.assertNotIn("已列入选料", "".join(result["issues"]))
        self.assertEqual(before, payload)

    def test_missing_control_keeps_selection_once_and_installed_seat_wins(self):
        stay = dict(id="stay", assemblyRole="stay", name="门限位", code="2519.000", unit="件", perUnit=2)
        rule = dict(code=stay["code"], name="门限位器")
        sheet = dict(rows=[stay], stayRule=rule)
        payload = dict(quantity=2, materialBom=sheet, assembly=[stay])
        for fitted, expected in ((False, 4), (True, 2)):
            if fitted:
                sheet["structurePlan"] = dict(controls=dict(kits=[dict(name=rule["name"], perUnit=1, unit="套")]))
            result = generate(payload, {}, None, [], {}, None, {})
            row, = result["book"]["parts"]["rows"]
            self.assertEqual((stay["code"], "件", expected), (row["code"], row["unit"], row["qty"]))
            self.assertEqual(not fitted, "未找到对应装配" in "".join(result["issues"]))

    def test_no_unverified_gauge_or_assumed_child_factor(self):
        data = fixture()
        data["mesh"] = dict(parts=[dict(id="top", thickness=2, code="MISMATCH")])
        data["delivery"]["rows"].extend([
            dict(key="item/base", kind="自制", name="底座", unit="件", per=2),
            dict(key="item/base/panel", kind="自制", name="底座板", unit="块", per=4, depth=1, drawing="BASE"),
            part("base/link", "底座附件", 3, unit="套", depth=1),
        ])
        book = generate(**data)["book"]
        cut = {r["name"]: r for r in book["cut"]["rows"]}
        self.assertIsNone(cut["顶板"]["thickness"])
        self.assertIsNone(cut["顶板"]["length"])
        self.assertNotIn("底座", cut)
        self.assertEqual((12, "BASE"), (cut["底座板"]["qty"], cut["底座板"]["code"]))
        link = next(r for r in book["parts"]["rows"] if r["name"] == "底座附件")
        self.assertEqual(9, link["qty"])

    def test_independent_finish_and_ambiguous_supply(self):
        data = fixture()
        data["payload"]["sheetStock"] = dict(mount=dict(finish="喷塑"))
        result = generate(**data)
        row, = [r for r in result["book"]["spray"]["rows"] if r["key"] == "paint/cad/mount"]
        self.assertEqual((.5, 3), (row["unitKg"], row["qty"]))
        self.assertIsNone(row["unitArea"])
        data["specs"]["finish"] = "无"
        result = generate(**data)
        self.assertFalse(result["book"]["spray"]["rows"])
        self.assertIn("喷塑要求与整柜不符", "".join(result["issues"]))

    def test_like_named_kits_keep_variant_keys_and_partial_group_is_not_ordered(self):
        kits = [dict(name="紧固件", unit="套", specification=spec, perUnit=1) for spec in ("S", "S", "M")]
        payload = dict(materialBom=dict(rows=[], fixingPlan=dict(kits=kits)))
        mesh = dict(parts=[dict(id="top", name="顶板", thickness=1.5)])
        book = generate(payload, mesh, None, [], {}, None, {})["book"]
        rows = book["parts"]["rows"]
        self.assertEqual({"S": 2, "M": 1}, {r["spec"]: r["qty"] for r in rows})
        self.assertEqual(2, len({r["key"] for r in rows}))
        body, = book["spray"]["rows"]
        self.assertIsNone(body["qty"])
        self.assertIsNone(body["unitKg"])

    def test_special_material_or_masked_member_requires_confirmation(self):
        data = fixture()
        data["delivery"]["rows"][0]["material"] = "不锈钢板"
        body, door = generate(**data)["book"]["spray"]["rows"]
        self.assertIsNone(body["qty"])
        self.assertEqual(3, door["qty"])
        data["specs"] = dict(finish="喷塑", color="红")
        data["payload"]["sheetStock"] = dict(top=dict(finish="不喷塑"))
        body, door = generate(**data)["book"]["spray"]["rows"]
        self.assertIsNone(body["qty"])
        self.assertIn("部分板件", "".join(body["review"]))


if __name__ == "__main__":
    unittest.main()
