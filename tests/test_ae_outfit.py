"""Exercise the same BOM, technical draft and opening paths without any real jobs."""
from copy import deepcopy
import json
import unittest

import test_ae_linkage as lib
import ae_fixings as fix
import ae_outfit as kit
import ae_lockcuts
import quote_bom
from workspace_common import Problem

SPEC = dict(lib.SPEC, width=600, height=800, depth=300, hinge="right")


def add(key, qty=1):
    return dict(type="add", id=key, qty=qty)


def config():
    return dict(deepcopy(fix.DEFAULT), outfit=deepcopy(kit.DEFAULT))


def confirm(sheet, manual=(), stock=None):
    plan = fix.plan(sheet, manual, stock=stock)
    result = plan["settings"]
    result["outfit"]["approved"] = plan["outfit"]["token"]
    return result


def geometry(sheet):
    return sheet["fixingPlan"]["outfit"]


class OutfitTests(unittest.TestCase):
    def setUp(self):
        self.source = lib.LinkageTests()
        self.addCleanup(self.source.doCleanups)
        self.source.setUp()
        self.sheet = self.source.sheet
        db = self.source.db
        with db:
            for key, code in kit.CODES.items():
                item = dict(code=code, name=key, category="test", specification="test", modelCode=code,
                            unit="件", measure="piece", selectable=True, mesh=True, version=1, asset=key)
                db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                           (lib.COMPANY, key, "accessory", json.dumps(item), "8.25", "参考价", "", 1, 0))
                db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)", (lib.COMPANY, key, '["AE"]'))

    def test_independent_lines_and_sizes(self):
        for key, w, d, dims, pitch in [
            ("base",500,250,(499,230,100),(378,160)),
            ("weld",400,250,(410,270,50),(359,120)),
            ("slope",600,300,(660,330.1,60),(570,210)),
        ]:
            data = self.sheet(add(key), spec=dict(SPEC, width=w, depth=d))
            p = geometry(data)["parts"][0]
            self.assertEqual((p["width"],p["depth"],p["height"]), dims)
            self.assertEqual((p["pitchX"],p["pitchY"]), pitch)
            self.assertEqual(len(p["points"]), 4)
            self.assertFalse(data["warnings"])
            self.assertEqual(geometry(data)["kits"][0]["perUnit"],4)
        data = self.sheet(add("base"),add("cover",3),add("slope"),spec=SPEC,units=2,save=True)
        self.assertEqual(geometry(data)["totalHeight"],960)
        self.assertEqual([p["side"] for p in geometry(data)["parts"] if p.get("side")],["front","back","left"])
        self.assertEqual(lib.by_code(data,kit.CODES["cover"])["quantity"],6)
        self.assertEqual(lib.by_code(data,kit.CODES["cover"])["total"],"49.5000")
        self.assertIsNone(data["total"])
        self.assertNotIn("price",quote_bom.for_technical(data)["rows"][0])
        self.assertEqual(self.sheet(add("base"),spec=dict(SPEC,baseHeight=140))["fixingPlan"]["outfit"]["totalHeight"],940)

    def test_hardware_follows_host_and_preserves_approval(self):
        template = kit.AE_PROFILE["outfitFastenerRule"]
        for key in ("weld", "slope"):
            sheet = self.sheet(add("base"), add(key), spec=SPEC)
            old = geometry(sheet)
            settings = confirm(sheet)
            self.assertTrue(all("hardware" not in p for p in old["parts"]))
            sheet["outfitFastenerRule"] = template
            approved = fix.plan(sheet, override=settings)["outfit"]
            self.assertTrue(approved["approved"])
            self.assertEqual(approved["token"], old["token"])
            self.assertEqual([k["perUnit"] for k in approved["kits"]], [4, 4])
            self.assertEqual(len({k["owner"] for k in approved["kits"]}), 2)
            for part in approved["parts"]:
                fit = part["hardware"]
                self.assertTrue(fit["pending"])
                self.assertEqual(fit["clearance"], .5)
                self.assertEqual(len(fit["local"]), 4)
                if part["kind"] == "base":
                    self.assertEqual(fit["neckGap"], .7)
                    self.assertEqual(part["baseDrop"], .6)
                    self.assertEqual((fit["tabOverlap"], fit["seatGap"]), (0, 0))
                    self.assertEqual(fit["threadOut"], 7.8)
                    self.assertEqual(fit["model"]["cage"]["installedHeight"], 10.4)
                else:
                    self.assertEqual(fit["model"]["seal"]["seat"], 2.9)
            self.assertTrue(any("实际压缩量待核" in msg for msg in approved["notes"]))
            payload = dict(parameters=dict(holes=[]))
            fix.apply(payload, sheet, settings)
            self.assertEqual(geometry(sheet), payload["fixingPlan"]["outfit"])
            self.assertEqual(len(payload["parameters"]["holes"]), 8)

    def test_base_seat_tracks_covers_and_detects_both_fit_errors(self):
        sheet = self.sheet(add("base"), add("cover", 4), spec=SPEC)
        old = geometry(sheet)
        rule = sheet["outfitFastenerRule"] = deepcopy(kit.AE_PROFILE["outfitFastenerRule"])
        result = fix.plan(sheet)
        self.assertFalse(result["issues"])
        outfit = result["outfit"]
        self.assertEqual(outfit["totalHeight"], 900.6)
        self.assertEqual(outfit["token"], old["token"])
        self.assertEqual([p["baseDrop"] for p in outfit["parts"]], [.6]*5)
        self.assertEqual(outfit["parts"][0]["height"], 100)
        self.assertEqual(outfit["parts"][0]["points"], old["parts"][0]["points"])
        for drop, message, overlap in [(0, "重叠 0.6", .6), (.4, "重叠 0.2", .2), (.8, "未贴合", 0)]:
            rule["base"]["seatDrop"] = drop
            check = fix.plan(sheet)
            self.assertTrue(any(message in msg for msg in check["issues"]))
            self.assertEqual(check["outfit"]["parts"][0]["hardware"]["tabOverlap"], overlap)

    def test_fastener_collision_and_pending_bores(self):
        sheet = self.sheet(add("weld"), spec=SPEC)
        rule = sheet["outfitFastenerRule"] = deepcopy(kit.AE_PROFILE["outfitFastenerRule"])
        cfg = config()
        cfg["outfit"]["weld"]["drill"] = False
        first = fix.plan(sheet, override=cfg)
        self.assertEqual(first["holes"], [])
        self.assertTrue(any("安装孔未开" in n for n in first["outfit"]["notes"]))
        self.assertEqual(len(first["outfit"]["kits"]), 1)
        rule["roof"]["bolt"]["length"] = 50
        self.assertTrue(any("坡面" in n for n in fix.plan(sheet, override=cfg)["issues"]))

    def test_review_invalidation_and_position(self):
        sheet = self.sheet(add("base"),add("weld"),spec=SPEC)
        self.assertEqual(sheet["fixingPlan"]["holes"],[])
        initial = dict(parameters=dict(holes=[]))
        fix.apply(initial,sheet,initial=True)
        with self.assertRaises(Problem):
            ae_lockcuts.ensure_resolved(initial)
        with self.assertRaises(Problem):
            fix.apply(dict(parameters=dict(holes=[])),sheet)
        approved = confirm(sheet)
        payload = dict(parameters=dict(holes=[]))
        fix.apply(payload,sheet,approved)
        ae_lockcuts.ensure_resolved(payload)
        self.assertEqual(len(payload["parameters"]["fixingHoleIds"]),8)
        for p in payload["fixingPlan"]["outfit"]["parts"]:
            for a in p["points"]:
                self.assertAlmostEqual(a["u"],600-1.5-a["x"])
                self.assertAlmostEqual(a["v"],300-1.6-a["y"])
        for edit in [dict(width=630),dict(depth=310),dict(hinge="left"),dict(height=810)]:
            changed = self.sheet(add("base"),add("weld"),spec=dict(SPEC,**edit))
            self.assertTrue(fix.plan(changed,override=approved)["outfit"]["pending"])
        self.assertFalse(fix.plan(sheet,override=approved,stock={"bottom":{"thickness":2}})["holes"])
        edit = dict(type="linkage",id="AE-101",settings={"fixing":approved})
        self.assertTrue(geometry(self.sheet(add("base"),add("weld"),edit,spec=SPEC))["pending"])
        approved["outfit"]["base"]["across"] = 10
        self.assertTrue(fix.plan(sheet,override=approved)["outfit"]["pending"])

    def test_eave_faces_door_and_tracks_rear_projection(self):
        sheet = self.sheet(add("slope"),spec=SPEC)
        roof = geometry(sheet)["parts"][0]
        self.assertEqual(roof["front"],-30.1)
        self.assertEqual([a["y"] for a in roof["points"]],[50,50,260,260])
        override = confirm(sheet)
        override["outfit"]["slopeRear"] = 10
        changed = fix.plan(sheet,override=override)["outfit"]
        self.assertTrue(changed["pending"])
        self.assertEqual([a["y"] for a in changed["parts"][0]["points"]],[60,60,270,270])

    def test_manual_holes_and_access(self):
        sheet = self.sheet(add("base"),spec=SPEC)
        p = geometry(sheet)["parts"][0]["points"][0]
        hole = dict(id="H8001", face="bottom", type="circle", u=p["u"],v=p["v"],diameter=p["diameter"])
        hand = deepcopy(hole)
        layout = fix.plan(sheet,[hole],confirm(sheet,[hole]))
        self.assertEqual(len(layout["holes"]),3)
        self.assertNotIn(hole["id"],[a["id"] for a in layout["holes"]])
        self.assertEqual(hole,hand)
        self.assertTrue(fix.plan(sheet,[dict(hole,diameter=11)])["issues"])
        port = dict(id="H21", face="bottom", type="rectangle",u=270,v=130,width=160,height=100)
        self.assertFalse(fix.plan(sheet,[port])["issues"])
        self.assertTrue(fix.plan(sheet,[dict(port,v=80)])["issues"])

    def test_wall_clearance_and_archive(self):
        data = self.sheet(add("weld"),spec=SPEC)
        data["rows"].append(dict(id="mount",depth=0,code=fix.WALL[0],modelCode=fix.WALL[0],modelVersion=1,perUnit=4))
        plan = fix.plan(data)
        self.assertIn("5 mm",plan["outfit"]["notes"][0])
        config = plan["settings"]
        config["outfit"]["weldRear"] = 0
        self.assertEqual(fix.plan(data,override=config)["outfit"]["notes"],[])
        fix.read_archive(data,dict(fixingRows=[data["rows"][-1]],fixingPlan={"stations":[]},assembly=[{"id":"weld"}]))
        self.assertEqual(sum(r["id"]=="weld" for r in data["rows"]),1)

    def test_quantities_conflicts_and_legacy(self):
        for cmd in [(add("base",2),),(add("weld"),add("slope")),(add("cover"),),(add("base"),add("cover",5))]:
            data = self.sheet(*cmd,spec=SPEC)
            self.assertTrue(data["fixingPlan"]["issues"])
            self.assertTrue(data["warnings"])
        with self.assertRaises(Problem):
            self.sheet(add("weld"),spec=lib.DOUBLE)
        high = self.sheet(add("weld"),spec=dict(SPEC,height=1000))
        self.assertIn("吊环",high["fixingPlan"]["issues"][0])
        self.assertFalse(high["fixingPlan"]["holes"])
        sheet = self.sheet(add("base"),spec=SPEC)
        frozen = deepcopy(sheet)
        fix.read_archive(sheet, {"assembly":[]})
        self.assertNotIn("fixingPlan",sheet)
        self.assertFalse(any(r["code"] in kit.KINDS for r in sheet["rows"]))
        self.assertTrue(geometry(frozen)["pending"])

    def test_custom_covers_removal_and_off(self):
        c = config()
        c["outfit"].update(sides=["left","right","front","back"],height=120)
        c["outfit"]["base"]["drill"] = False
        edit = dict(type="linkage",id="AE-101",settings={"fixing":c})
        sheet = self.sheet(add("base"),add("cover",2),edit,spec=SPEC)
        self.assertEqual(geometry(sheet)["totalHeight"],920)
        self.assertEqual(geometry(sheet)["parts"][1]["side"],"left")
        self.assertFalse(geometry(sheet)["pending"])
        self.assertFalse(sheet["fixingPlan"]["holes"])
        changed = self.sheet(add("base"),add("slope"),dict(type="remove",id="slope"),spec=SPEC)
        self.assertEqual(len(geometry(changed)["kits"]),1)
        self.assertTrue(all(a["face"]=="bottom" for a in fix.plan(changed,override=confirm(changed))["holes"]))
        resized = fix.options(dict(c, outfit=dict(c["outfit"], height=84)))
        self.assertEqual(resized["outfit"]["height"], 84)
        for bad in [dict(height=True),dict(height=0),dict(sides=["left"]*4),dict(base={})]:
            with self.assertRaises(Problem):
                fix.options(dict(c,outfit=dict(c["outfit"],**bad)))
