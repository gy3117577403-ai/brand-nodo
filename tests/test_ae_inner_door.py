"""AE inner-door trial. All price entries and engineering drafts are temporary."""
import json
import unittest
from copy import deepcopy

import ae_fixings as fixing
import ae_inner_door as inner
import ae_linkage
import quote_bom
import test_ae_linkage as lib
from workspace_common import Problem

SPEC = dict(lib.SPEC, width=600, height=800, depth=250, thickness=1.5, hinge="right")
LEAF = inner.CODES["leaf"]
LEFT, RIGHT = inner.POSTS


def add(code):
    return dict(type="add", id=code, qty=1)


def change(**patch):
    settings = dict(fixing=dict(fixing.DEFAULT, innerDoor=dict(inner.DEFAULT, **patch)))
    return dict(type="linkage", id="AE-101", settings=settings)


def door(sheet):
    return sheet["fixingPlan"]["innerDoor"]


class InnerDoorTests(unittest.TestCase):
    def setUp(self):
        fixture = lib.LinkageTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        self.sheet = fixture.sheet
        self.db = fixture.db
        db = fixture.db
        with db:
            for code, price in [(LEAF,"23"), (LEFT,"12.25"), (RIGHT,"16")]:
                item = dict(code=code, name=code, category="test", specification="test", modelCode=code,
                            unit="件", measure="piece", selectable=True, mesh=True, version=1, asset=code)
                db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                           (lib.COMPANY, code, "accessory", json.dumps(item), price, "业务价", "", 1, 0))
                db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)", (lib.COMPANY, code, '["AE-101"]'))

    def test_registered_z_posts_and_side_studs(self):
        import mount_stud_rule as rules
        legacy = door(self.sheet(add(LEAF), spec=SPEC))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rule = rules.register_inner(self.db, lib.COMPANY, "a", "t")
            self.assertEqual(rules.register_inner(self.db, lib.COMPANY, "a", "t"), rule)
        self.assertNotIn("postRule", legacy)
        self.assertTrue(rule["pending"])
        self.assertEqual(rule["slot"], [16, 8])
        for side, sizes in [("left", [(600,800,250),(550,700,180),(800,1100,350)]),
                            ("right", [(600,800,250),(520,720,200),(750,1000,350)])]:
            for w,h,d in sizes:
                spec = dict(SPEC, hinge=side, width=w, height=h, depth=d)
                for hand in ("left", "right"):
                    for recess in (80, 90):
                        result = self.sheet(add(LEAF), change(hand=hand, recess=recess), spec=spec)
                        plan = door(result)
                        self.assertEqual(plan["postRule"], rule)
                        self.assertEqual(quote_bom.for_technical(result)["innerPostRule"], rule)
                        self.assertFalse(plan["issues"])
                        self.assertTrue(plan["complete"] and plan["fits"])
                        self.assertEqual([k["perUnit"] for k in plan["kits"][:2]], [6, 6])
                        for post in plan["parts"][1:]:
                            self.assertEqual(plan["config"]["hand"], side)
                            self.assertEqual(post["hand"] == side, post["kind"] == "post03")
                            self.assertEqual(post["section"], "Z")
                            self.assertEqual(post["size"], [50 if post["kind"]=="post03" else 45,h-60,30])
                            self.assertEqual(post["supports"][0][1::3], [recess+3, recess+17])
                            x = 1.5 if post["hand"] == "left" else w-1.5
                            self.assertEqual(post["studs"], [[x,recess+29,z] for z in (80,h/2,h-80)])
        self.assertNotIn("innerDoor", self.sheet(spec=SPEC).get("fixingPlan", {}))
        double = self.sheet(spec=lib.DOUBLE)
        self.assertEqual(double["innerSpaceRule"], rule)
        self.assertEqual(quote_bom.for_technical(double)["innerSpaceRule"], rule)
        self.assertNotIn("innerPostRule", double)
        self.assertNotIn("innerDoor", double.get("fixingPlan", {}))

    def test_trial_hinge_follows_centered_leaf_and_post_datum(self):
        import mount_stud_rule as rules
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rules.register_inner(self.db, lib.COMPANY, "a", "t")
        for side in ("left","right"):
            spec = dict(SPEC,hinge=side)
            for height, n in [(600,2),(800,3),(1300,4)]:
                sheet = self.sheet(add(LEAF),spec=dict(spec,height=height))
                plan = door(sheet)
                p = {r["kind"]:r for r in plan["parts"]}
                self.assertEqual(plan["pivot"],[38.05 if side=="left" else 561.95,57.9])
                self.assertEqual(p["leaf"]["bounds"],[30,48.1,30,570,63.1,height-30])
                self.assertEqual(lib.by_code(sheet,LEFT)["specification"],f"50 × {height-60} × 30 mm")
                self.assertEqual(lib.by_code(sheet,RIGHT)["specification"],f"45 × {height-60} × 30 mm")
                j = p["post03"]["joint"]
                self.assertEqual((j["holeX"],j["depth"],j["backShift"]),(38,-12.1,.5))
                self.assertEqual((j["pitch"],j["slot"]),(17.5,[9.8,4.8]))
                self.assertEqual(len(j["levels"]),n)
                self.assertEqual(j["levels"],[z for _,z in plan["kits"][2]["points"]])
                self.assertNotIn("joint",p["post0301"])
            saved = dict(hand=side,axis=5,pivot=7,recess=63)
            cfg = inner.joint_config(saved,plan["postRule"])
            self.assertEqual(cfg["recess"],58.1)
            self.assertEqual(inner.joint_config(cfg,plan["postRule"]),cfg)
            self.assertEqual(saved["recess"],63)

    def test_own_height_default_and_switchable_hardware(self):
        import mount_stud_rule as rules
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rules.register_inner(self.db,lib.COMPANY,"a","t")
        for side in ("left","right"):
            def build(height=800, **equipment):
                cfg = change(equipment=equipment)
                plan = door(self.sheet(add(LEAF),cfg,spec=dict(SPEC,hinge=side,height=height)))
                parts = {p["kind"]:p for p in plan["parts"]}
                kits = {k["kind"]:k for k in plan["kits"] if k.get("kind")}
                self.assertEqual(parts["leaf"].get("equipment",[]),list(kits.values()))
                self.assertEqual(parts["post03"]["hand"],side)
                return parts["leaf"],kits
            blank,kits = build()
            self.assertEqual(blank["cuts"],[])
            self.assertEqual({k:v["perUnit"] for k,v in kits.items()},dict(hinge=3,tube=3,pin=3))
            self.assertEqual(kits["hinge"]["modelAsset"],"ae-pur-30209000001-v1")
            self.assertEqual(build(hinges=False)[1],{})
            self.assertEqual(build(659,lock="auto")[1]["lock"]["perUnit"],1)
            self.assertEqual(build(660,lock="auto")[1]["lock"]["perUnit"],2)
            leaf,kits = build(lock="auto")
            self.assertEqual((kits["lock"]["tongueDepth"],kits["lock"]["tongueClearance"]),(24.4,.5))
            self.assertTrue(kits["lock"]["latchPending"])
            x = 485 if side=="left" else 55
            self.assertEqual(kits["lock"]["points"],[[x,640],[x,100]])
            self.assertTrue(leaf["cuts"] and all(h["face"]=="inner" for h in leaf["cuts"]))
            self.assertEqual(build(860,lock="auto")[1]["lock"]["code"],"30102000002")
            for height,lock in ((800,"MS821"),(861,"auto")):
                leaf,kits = build(height,lock=lock,strip=True,lift=True,foam=True)
                self.assertEqual(kits["lock"]["points"][0][1],(height-60)/2)
                self.assertEqual(kits["lock"]["code"],"30104000002")
                for kind,n in dict(guide=2,upper=1,lower=1,brace=2,strip=1,foam=1,lift=1,nut=2,stud=2,sleeve=2).items():
                    self.assertEqual(kits[kind]["perUnit"],n)
                self.assertTrue(leaf["cuts"])
            self.assertEqual(build()[0]["cuts"],[])

    def test_post_root_and_socket_withdrawal(self):
        import mount_stud_rule as rules
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rule = rules.register_inner(self.db, lib.COMPANY, "a", "t")
        for side in ("left", "right"):
            plan = door(self.sheet(add(LEAF), spec=dict(SPEC, hinge=side)))
            for part in plan["parts"]:
                if not part["studs"]:
                    self.assertNotIn("clamp", part)
                    continue
                self.assertTrue(part["clamp"]["pending"])
                self.assertEqual(part["clamp"]["slot"], [16, 8])
                self.assertEqual(inner.clamp_check(part, rule, None), "")
                x = 58 if part["hand"] == "left" else 540
                y = part["studs"][1][1]
                self.assertEqual((rule["doorFaceGap"], part["bounds"][1], y), (70, 70, 82))
                self.assertFalse(any("接地螺柱" in issue for issue in plan["issues"]))
                other = dict(name="支座", bounds=[x, y+7, 399, x+2, y+9, 401])
                self.assertIn("第2处锁紧套筒", inner.clamp_check(part, rule, dict(parts=[other])))
                other["bounds"][1] = y+7.5
                self.assertEqual(inner.clamp_check(part, rule, dict(parts=[other])), "")
                self.assertIn("根部", inner.clamp_check(part, dict(rule, slot=[15,8], sideDatum=14), None))
                self.assertIn("螺纹", inner.clamp_check(part, dict(rule, studLength=7), None))

    def test_priced_rows_once_unbound_studs_and_nuts(self):
        for steps in [(add(LEAF),), (add(LEFT), add(LEAF)), (add(LEAF), add(LEFT), add(RIGHT))]:
            result = self.sheet(*steps, spec=SPEC, units=3)
            self.assertFalse(result["warnings"])
            rows = [lib.by_code(result, code) for code in (LEAF, LEFT, RIGHT)]
            self.assertEqual([r["quantity"] for r in rows], [3, 3, 3])
            self.assertEqual([r["total"] for r in rows], ["69.0000", "36.7500", "48.0000"])
            self.assertEqual([(k["perUnit"], k["unit"]) for k in door(result)["kits"]], [(6, "件"), (6, "套")])
            self.assertIsNone(result["cost"])
            self.assertIsNone(result["total"])
        self.assertNotIn("innerDoor", self.sheet(spec=lib.DOUBLE).get("fixingPlan", {}))
        with self.assertRaises(Problem):
            self.sheet(add(LEAF), spec=lib.DOUBLE)

    def test_followers_remove_restore_and_explicit_shortage(self):
        result = self.sheet(add(LEAF), spec=SPEC)
        self.assertTrue(lib.by_code(result, RIGHT)["innerFollower"])
        chosen = [lib.by_code(result, code) for code in (LEFT, LEAF, RIGHT)]
        moves = quote_bom.reconcile(result["rows"], chosen, [], "移除")
        self.assertEqual([m["id"] for m in moves], [LEAF])
        gone = self.sheet(add(LEAF), *moves, spec=SPEC)
        self.assertNotIn("innerDoor", gone.get("fixingPlan", {}))
        drop = dict(type="remove", id=RIGHT)
        partial = self.sheet(add(LEAF), drop, spec=SPEC)
        self.assertFalse(door(partial)["complete"])
        self.assertTrue(partial["warnings"])
        slot = next(k for k, v in partial["edits"].items() if v["id"] == RIGHT)
        restored = self.sheet(add(LEAF), drop, dict(type="restore", id=slot), spec=SPEC)
        self.assertTrue(door(restored)["complete"])
        self.assertTrue(self.sheet(add(LEAF), dict(type="quantity", id=LEFT, qty=2), spec=SPEC)["warnings"])

    def test_pivot_mirror_size_and_gauge(self):
        standard = door(self.sheet(add(LEAF), spec=SPEC))
        self.assertEqual(standard["pivot"], [565, 87])
        self.assertEqual(door(self.sheet(add(LEAF), change(pivot=0), spec=SPEC))["pivot"], [565, 80])
        self.assertEqual(standard["windows"], [])
        self.assertEqual({p["code"]: p["hand"] for p in standard["parts"]}, {LEAF:"right", LEFT:"right", RIGHT:"left"})
        result = self.sheet(add(LEAF), change(hand="right", axis=7, recess=90, pivot=2),
                            spec=dict(SPEC, width=700, height=950, hinge="right"))
        self.assertFalse(result["warnings"])
        for thickness in (1.5, 2.5):
            layout = fixing.plan(result, stock={"door":{"thickness":thickness}, "wrap":{"thickness":2}})
            self.assertFalse(layout["holes"])
            plan = layout["innerDoor"]
            self.assertEqual(plan["pivot"], [663, 92])
            self.assertEqual(plan["windows"], [])
            parts = {p["code"]: p for p in plan["parts"]}
            self.assertEqual(parts[LEAF]["size"], [640, 890, 15])
            self.assertEqual(parts[LEAF]["gauge"], thickness)
            for code, x in [(LEFT, 698), (RIGHT, 2)]:
                self.assertEqual(parts[code]["gauge"], 2)
                self.assertEqual(parts[code]["studs"], [[x, 119, z] for z in (80, 475, 870)])

    def test_no_bores_side_holes_space_and_input_guards(self):
        s = self.sheet(add(LEAF), spec=SPEC)
        hole = dict(face="left", type="circle", u=141, v=400, diameter=7, id="H11")
        self.assertIn("H11", fixing.plan(s, [hole])["issues"][0])
        payload = {"parameters":{"holes":[dict(hole, u=20)]}}
        original = deepcopy(payload)
        fixing.apply(payload, s)
        self.assertEqual(payload["parameters"], original["parameters"])
        for dims in [dict(height=500), dict(width=490), dict(width=530)]:
            self.assertTrue(door(self.sheet(add(LEAF), spec=dict(SPEC, **dims)))["fits"])
        for dims in [dict(depth=130)]:
            narrow = self.sheet(add(LEAF), spec=dict(SPEC, **dims))
            self.assertTrue(narrow["warnings"])
            with self.assertRaises(Problem):
                fixing.apply({"parameters":{"holes":[]}}, narrow)
        for patch in [dict(hand="both"), dict(recess=True), dict(axis=31), dict(pivot=-16), dict(depth=10)]:
            with self.assertRaises(Problem):
                inner.options(dict(inner.DEFAULT, **patch))

    def test_explicit_technical_rows_do_not_require_commercial_metadata(self):
        selected = [dict(id=code, code=code, perUnit=1) for code in (LEAF, LEFT, RIGHT)]
        rail = dict(name="扩展轨", bounds=[2, 65, 200, 22, 205, 230])
        layout = inner.arrange(selected, SPEC, inner.DEFAULT, {}, 1.5, [], {"parts":[rail]})
        self.assertIn("扩展轨", layout["issues"][0])

    def test_default_save_affects_new_trials_only_and_preserves_other_linkage(self):
        old = self.sheet(add(LEAF), spec=SPEC, save=True)
        settings = deepcopy(old["linkage"]["settings"])
        layout = old["fixingPlan"]["settings"]
        cfg = dict(inner.DEFAULT, recess=94, axis=6, hand="right")
        settings["fixing"] = dict(layout, innerDoor=cfg)
        request = dict(action="linkage", model="AE-101", revision=old["linkage"]["revision"], settings=settings)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            saved = ae_linkage.save(self.db, lib.COMPANY, request, "test", "t")
            self.assertEqual(saved["settings"], settings)
            with self.assertRaises(Problem):
                ae_linkage.save(self.db, lib.COMPANY, request, "test", "t")
        fresh = self.sheet(add(LEAF), spec=SPEC)
        self.assertEqual(door(fresh)["config"], cfg)
        self.assertEqual(door(old)["config"], dict(inner.DEFAULT,hand=SPEC["hinge"]))
        self.assertNotIn("innerDoor", self.sheet(spec=SPEC).get("fixingPlan", {}))
        self.assertEqual(lib.by_code(fresh, LEAF)["total"], lib.by_code(old, LEAF)["total"])

    def test_preserve_archived_and_technical_scope(self):
        data = self.sheet(add(LEAF), change(hand="right"), spec=SPEC, save=True)
        technical = quote_bom.for_technical(data)
        self.assertNotIn("price", lib.by_code(technical, LEAF))
        self.assertEqual(door(data), door(technical))
        old = deepcopy(data)
        fixing.read_archive(old, {"fixingRows":[], "fixingPlan":{"stations":[]}, "assembly":[{"id":LEAF}]})
        self.assertNotIn("innerDoor", old["fixingPlan"])
        self.assertEqual([r["id"] for r in old["rows"] if r["code"] in inner.KINDS], [LEAF])
