"""Internal AE fixtures, on disposable catalogs and technical drafts only."""
import json
import unittest
from copy import deepcopy

import ae_fixings as fixing
import ae_interior as kit
import quote_bom
import test_ae_linkage as lib
from workspace_common import Problem

RAIL = {v: k for k, v in kit.RAILS.items()}
SPEC = dict(lib.SPEC, width=600, height=800, depth=300, thickness=1.5, hinge="right")


def add(code, qty=1):
    return dict(type="add", id=code, qty=qty)


def position(face, a=0, y=0, pair=0):
    return dict(face=face, across=a, along=y, pair=pair)


def config(code, *points):
    return dict(deepcopy(fixing.DEFAULT), interior={code: list(points)})


def change(code, *points):
    return dict(type="linkage", id="AE-101", settings=dict(fixing=config(code, *points)))


def interior(sheet):
    return sheet["fixingPlan"]["interior"]


class InsideTests(unittest.TestCase):
    def setUp(self):
        self.source = lib.LinkageTests()
        self.addCleanup(self.source.doCleanups)
        self.source.setUp()
        self.sheet = self.source.sheet
        db = self.source.db
        with db:
            for code in kit.CODES:
                item = dict(code=code, name=code, category="test", specification="test", modelCode=code,
                            unit="件", measure="piece", selectable=True, mesh=True, version=1, asset=code)
                db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                           (lib.COMPANY, code, "accessory", json.dumps(item), "8.25", "参考价", "", 1, 0))
                db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)", (lib.COMPANY, code, '["AE"]'))

    def test_side_rail_datum_reverses_about_the_adjusted_centre(self):
        for code in RAIL.values():
            def position_at(turn):
                row = dict(id=code, code=code, name=code, perUnit=1,
                           mountEdition={"moves":{"0":[0,4,2,turn,0,0]}})
                data, _ = kit.arrange([row], dict(SPEC,depth=450), {}, {}, 1.5, [], [], None)
                return data["parts"][0]
            original, rotated = position_at(0), position_at(2)
            self.assertEqual(original["bounds"], rotated["bounds"])
            for a, b in zip(original["points"], rotated["points"]):
                self.assertNotEqual(a[1], b[1])
                self.assertAlmostEqual(a[1]+b[1], 2*rotated["y"])
                self.assertAlmostEqual(a[0]+b[0], 2*rotated["u"])

    def test_close_fit_avoids_lock_or_axle_without_moving_saved_rails(self):
        for hand in ("left", "right"):
            for length, code in RAIL.items():
                spec = dict(SPEC, hinge=hand, depth=length+23)
                parts = interior(self.sheet(add(code, 2), spec=spec))["parts"]
                self.assertEqual([p["position"] for p in parts], [position("left",75), position("right",75)])
                manual = change(code, position("left",0))
                self.assertEqual(interior(self.sheet(add(code),manual,spec=spec))["parts"][0]["u"],400)
                deep = interior(self.sheet(add(code),spec=dict(spec,depth=length+73)))
                self.assertEqual(deep["parts"][0]["u"],400)

    def test_depth_match_does_not_change_sku_or_price(self):
        for d, length in [(200, 0), (210, 187), (249, 187), (250, 227), (300, 277), (350, 327), (420, 327)]:
            data = self.sheet(add(RAIL[227], 2), spec=dict(SPEC, depth=d), units=3)
            self.assertEqual(interior(data)["zones"]["right"]["recommended"], length)
            self.assertEqual(bool(data["warnings"]), d < 250)
            row = lib.by_code(data, RAIL[227])
            self.assertEqual((row["quantity"], row["total"]), (6, "49.5000"))
            self.assertEqual(len(interior(data)["parts"]), 2)
        self.assertEqual(kit.limits(SPEC, {}, 2)["left"]["recommended"], 227)
        self.assertEqual(kit.limits(SPEC, {}, 1.5)["top"]["recommended"], 227)

    def test_two_models_and_four_rails_no_machining(self):
        for spec in (SPEC, dict(lib.DOUBLE, height=800)):
            for length in RAIL:
                data = self.sheet(add(kit.STRIP), add(kit.LAMP), add(RAIL[length],2),
                                  spec=dict(spec, depth=length+23, thickness=1.5))
                layout = data["fixingPlan"]
                self.assertFalse(layout["issues"])
                self.assertFalse(layout["holes"])
                self.assertEqual({p["position"]["face"] for p in interior(data)["parts"]}, set(kit.FACES))
                original = {"parameters": {"holes":[]}}
                fixing.apply(original, data)
                self.assertEqual(original["parameters"], {"holes":[]})
                self.assertIn("顶部", fixing.describe(layout))

    def test_lamp_points_and_strip_holes_follow_faces(self):
        for face in kit.FACES:
            for code, pitch in [(kit.LAMP,366.98), (kit.STRIP,461)]:
                data = self.sheet(add(code), change(code, position(face, 12, -30)), spec=SPEC)
                p = interior(data)["parts"][0]
                first, second = p["points"]
                self.assertAlmostEqual(second[0]-first[0],pitch)
                self.assertEqual(first[1],second[1])
                self.assertEqual(p["u"],412 if face in kit.OPPOSITE else 312)
                self.assertFalse(data["warnings"])
                self.assertFalse(data["fixingPlan"]["holes"])

    def test_pairs_follow_height_and_quantity(self):
        rail = RAIL[227]
        step = change(rail,position("left",25,0,1),position("right",25,0,1))
        for height in (800,900):
            result=self.sheet(add(rail,2),step,spec=dict(SPEC,height=height))
            self.assertEqual([p["u"] for p in interior(result)["parts"]],[height/2+25]*2)
        reduced=self.sheet(add(rail,2),step,dict(type="quantity",id=rail,qty=1),spec=SPEC)
        self.assertEqual(interior(reduced)["parts"][0]["position"]["pair"],0)
        cleared=self.sheet(add(rail,2),step,dict(type="remove",id=rail),spec=SPEC)
        self.assertNotIn("interior",cleared.get("fixingPlan",{}))

    def test_interference_and_server_guard(self):
        for cmd in [change(kit.LAMP,position("top"),position("top",20)),
                    change(kit.LAMP,position("left",300)),change(kit.LAMP,position("top",0,-200))]:
            total=len(cmd["settings"]["fixing"]["interior"][kit.LAMP])
            s=self.sheet(add(kit.LAMP,total),cmd,spec=SPEC)
            self.assertTrue(s["warnings"])
            with self.assertRaises(Problem):
                fixing.apply({"parameters":{"holes":[]}},s)
        self.assertTrue(self.sheet(add(kit.LAMP,13),spec=SPEC)["warnings"])
        with self.assertRaises(Problem):
            fixing.options(config(kit.LAMP,position("back")))
        for x in [True, float("inf"), "4"]:
            with self.assertRaises(Problem):
                fixing.options(config(kit.LAMP,position("top",x)))
        with self.assertRaises(Problem):
            fixing.options(config(kit.LAMP,position("left",pair=1),position("right",4,pair=1)))

    def test_manual_openings_and_archived_bom(self):
        data=self.sheet(add(kit.LAMP),spec=SPEC,save=True)
        x,y=interior(data)["parts"][0]["points"][0]
        hole=dict(face="top",type="circle",u=600-x-1.5,v=300-y-1.6,diameter=9,id="H92")
        self.assertTrue(fixing.plan(data,[hole])["issues"])
        payload={"parameters":{"holes":[dict(hole,u=125,v=60)]}}
        original=deepcopy(payload)
        fixing.apply(payload,data)
        self.assertEqual(original["parameters"],payload["parameters"])
        old=deepcopy(data)
        fixing.read_archive(old,{"fixingRows":[],"fixingPlan":{"stations":[]},"assembly":[{"id":kit.LAMP}]})
        self.assertNotIn("interior",old["fixingPlan"])
        self.assertEqual(len([r for r in old["rows"] if r["code"]==kit.LAMP]),1)
        self.assertEqual(interior(data),interior(quote_bom.for_technical(data)))
        self.assertNotIn("price",quote_bom.for_technical(data)["rows"][0])
