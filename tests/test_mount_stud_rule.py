"""Isolated assembly-rule registration, BOM and welding coordinates for all three AE cases."""
import json
import unittest

import ae_structure
import ae_fixings
import ae_linkage
import mount_directory
import mount_reviews
import mount_stud_rule as rules
import test_ae_linkage as fixture
from workspace_common import Problem


class StudRuleTests(unittest.TestCase):
    def setUp(self):
        lib = self.lib = fixture.LinkageTests()
        self.addCleanup(lib.doCleanups)
        lib.setUp()
        self.db = lib.db
        self.db.executescript(mount_reviews.SCHEMA)
        self.company = fixture.COMPANY
        plate = dict(code="JN-ATT-002", name="安装板", modelCode="JN-ATT-002", version=1,
                     specification="标准", category="安装板组件", selectable=False, measure="piece", unit="件")
        with self.db:
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,'0','','',1,0)",
                            (self.company,"plate","accessory",json.dumps(plate)))

    def test_suspending_braces_keeps_strip_rows_but_emits_no_metal(self):
        import ae_panels
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rules.register_door_brace(self.db, self.company, "test", "2026-12-23")
            rule = rules.register_door_strip(self.db, self.company, "test", "2026-12-23")
        for hand in ("left", "right", "both"):
            dual = hand == "both"
            spec = dict(fixture.SPEC, model="AE-202" if dual else "AE-101", hinge=hand,
                        width=1000 if dual else 600, height=800, door="double" if dual else "single")
            sheet = self.lib.sheet(spec=spec, price=False)
            core = sheet["structurePlan"]
            rows = [[-3, 5], [6]] if dual else [[-3, 5]]
            saved = dict(ae_panels.DEFAULT, braceDisabled=True,
                         strips=dict(revision=rule["revision"], rows=rows))
            core["config"]["panels"] = ae_panels.options(saved)
            original = ae_panels.plan(sheet, core)
            self.assertNotIn("strips", original)
            self.assertEqual(original["brace"]["perUnit"], 0)
            self.assertEqual(original["config"]["strips"]["rows"], rows)
            payload = dict(parameters=dict(holes=[], structureMachining={}))
            ae_panels.apply(payload, sheet, core, True)
            machining = payload["parameters"]["structureMachining"]
            self.assertTrue(machining["braceDisabled"])
            self.assertNotIn("strips", machining)
            self.assertNotIn("brace", machining)
            core["config"]["panels"].pop("braceDisabled")
            restored = ae_panels.plan(sheet, core)
            self.assertEqual(restored["brace"]["perUnit"], 4 if dual else 2)
            self.assertEqual([p["step"] for p in restored["strips"]["points"]], sum(rows, []))
            self.assertEqual([p["row"] for p in restored["strips"]["points"]], [14+i for i in sum(rows, [])])
            with self.assertRaises(Problem):
                ae_panels.options(dict(saved, braceDisabled=1))

    def test_horizontal_strip_uses_real_brace_columns_and_one_row_per_leaf(self):
        import ae_panels
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rules.register_door_brace(self.db, self.company, "test", "2026-12-23")
            rule = rules.register_door_strip(self.db, self.company, "test", "2026-12-23")
            self.assertEqual(rule, rules.door_strip_registered(self.db, self.company))
        for hand in ("left", "right", "both"):
            dual = hand == "both"
            spec = dict(fixture.SPEC, model="AE-202" if dual else "AE-101", hinge=hand,
                        width=1000 if dual else 600, height=800, door="double" if dual else "single")
            sheet = self.lib.sheet(spec=spec, price=False)
            core = sheet["structurePlan"]
            self.assertEqual(core["doorStripRule"], rule)
            self.assertNotIn("strips", core["panels"])
            def layout(rows, seam=31, cuts=()):
                problems = []
                req = dict(revision=1, rows=rows)
                brace = dict(inset=31, seam=seam, count=28)
                value = ae_panels.strip_layout(sheet, core, req, brace, cuts, (), (), (), None, problems)
                return value, problems
            initial = [rule["defaultRows"] for i in range(2 if dual else 1)]
            strip, issues = layout(initial)
            self.assertFalse(issues)
            self.assertEqual(strip["perUnit"], len(initial))
            self.assertEqual(strip["length"], 447 if dual else 547)
            self.assertEqual(strip["span"], strip["length"] - 16)
            self.assertEqual(strip["points"][0]["z"], 384.5)
            moved = [[0, 1]] + initial[1:]
            long_lock, issues = layout(moved, seam=66)
            self.assertFalse(issues)
            self.assertEqual(long_lock["points"][1]["z"], 409.5)
            self.assertEqual(long_lock["length"], strip["length"] - 35)
            self.assertEqual(long_lock["perUnit"], 1 + len(initial))
            self.assertTrue(layout([[0, 0]] + initial[1:])[1])
            self.assertTrue(layout([[15]] + initial[1:])[1])
            cut = dict(face="door", u=180, v=384.5, diameter=10)
            self.assertTrue(layout(initial, cuts=[cut])[1])
            self.assertFalse(layout([[1]] + initial[1:], cuts=[cut])[1])

    def test_manual_brace_uses_the_same_panel_and_rejects_stale_or_extra_parts(self):
        import ae_panels
        raw=dict(ae_panels.DEFAULT,braceRevision=1,brace=dict(inset=30,end=32))
        for invalid in [dict(braceRevision=True),dict(braceRevision=2),dict(perUnit=4),
                        dict(brace=dict(inset=31,end=30,quantity=4))]:
            with self.assertRaises(Problem):
                ae_panels.options(dict(raw,**invalid))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            rules.register_door_brace(self.db,self.company,"test","2026-12-23")
        for model,side,w,n in [("AE-101","left",600,2),("AE-101","right",600,2),("AE-202","both",1000,4)]:
            spec=dict(fixture.SPEC,model=model,width=w,height=800,hinge=side,door="double" if n==4 else "single")
            sheet=self.lib.sheet(spec=spec,price=False)
            core=sheet["structurePlan"]
            def trial(config):
                return ae_panels.plan(sheet,dict(core,config=dict(core["config"],panels=ae_panels.options(config))))
            moved=trial(raw)
            self.assertEqual(moved["config"]["braceRevision"],1)
            self.assertEqual([moved["brace"][k]for k in ("perUnit","length","inset","count","first")],[n,736,30,27,43])
            self.assertTrue(any("密封带"in s for s in trial(dict(raw,brace=dict(inset=26,end=20)))["issues"]))
            self.assertTrue(any("转角"in s for s in trial(dict(raw,brace=dict(inset=30,end=31)))["issues"]))
            self.assertFalse(any("转角"in s for s in moved["issues"]))
            self.assertFalse(any("转角"in s for s in trial(dict(raw,brace=dict(inset=31,end=30)))["issues"]))
            self.assertNotIn("braceRevision",trial(ae_panels.DEFAULT)["config"])
            self.assertEqual(trial(ae_panels.DEFAULT)["brace"],core["panels"]["brace"])

    def test_door_brace_trial_is_versioned_and_does_not_duplicate_a_sku(self):
        db = self.db
        self.assertIsNone(rules.door_brace_registered(db, self.company))
        with db:
            db.execute("BEGIN IMMEDIATE")
            rule = rules.register_door_brace(db, self.company, "test", "2026-12-23")
            self.assertEqual(rules.register_door_brace(db, self.company, "test", "2026-12-23"), rule)
        self.assertEqual(mount_directory.directory(db, self.company)["doorBraceRule"], rule)
        self.assertEqual(db.execute("SELECT count(*) FROM material_mount_structure WHERE family=?",
                                    (rule["family"],)).fetchone()[0], 1)
        for model, side, w, h, rows, margin in (
            ("AE-101", "left", 380, 300, 8, 32.5), ("AE-101", "right", 600, 700, 24, 32.5),
            ("AE-101", "left", 600, 812, 28, 38.5), ("AE-202", "both", 1000, 800, 28, 32.5),
            ("AE-202", "both", 1200, 1200, 44, 32.5)
        ):
            dual = model == "AE-202"
            spec = dict(fixture.SPEC,model=model,width=w,height=h,hinge=side,door="double" if dual else "single")
            sheet = self.lib.sheet(spec=spec, price=False)
            core = sheet["structurePlan"]
            self.assertEqual(core["doorBraceRule"], rule)
            self.assertFalse(any(r.get("code","").startswith("FJ.WJJ") for r in sheet["rows"]))
            brace = core["panels"]["brace"]
            self.assertEqual((brace["length"], brace["count"], brace["first"]), (h-60, rows, margin))
            self.assertEqual((brace["end"], brace["inset"], brace["perUnit"]), (30, 31, 4 if dual else 2))
            self.assertEqual((brace["endBore"], brace["endPending"]), (6, True))
        with db:
            db.execute("UPDATE material_mount_structure SET fingerprint='wrong' WHERE family=?", (rule["family"],))
        with self.assertRaises(Problem):
            rules.door_brace_registered(db, self.company)

    def test_outer_leaf_rule_gaps_handover_and_project_stock(self):
        db = self.db
        self.assertIsNone(rules.outer_door_registered(db, self.company))
        with db:
            db.execute("BEGIN IMMEDIATE")
            rule = rules.register_outer_door(db, self.company, "test", "2026-12-23")
            self.assertEqual(rules.register_outer_door(db, self.company, "test", "2026-12-23"), rule)
        self.assertEqual(mount_directory.directory(db, self.company)["outerDoorRule"], rule)
        self.assertEqual((rule["active"],rule["lead"],rule["limit"]), ("right",16,90))
        for model,side,w,h in (("AE-101","left",380,300),("AE-101","right",600,600),
                               ("AE-101","right",800,800),("AE-202","both",800,800),
                               ("AE-202","both",1000,700),("AE-202","both",1200,1000)):
            dual = model=="AE-202"
            spec = dict(fixture.SPEC,model=model,width=w,height=h,hinge=side,door="double" if dual else "single")
            plan = self.lib.sheet(spec=spec,price=False)["structurePlan"]
            self.assertEqual(plan["outerDoorRule"], rule)
            self.assertEqual(plan["gauge"]["door"], 2)
            width,height = plan["sizing"]["leaf"]
            self.assertEqual((width * (2 if dual else 1) + (10 if dual else 5), height + 6), (w,h))
            if w == 800:
                self.assertFalse(plan["sizing"]["model"])
        for custom,stock,target in ((1.5,{},1.5),(2,{"door":{"thickness":1.5}},1.5)):
            auto,chosen = ae_structure.gauges(spec,dict(ae_structure.DEFAULT,door=custom),stock,rule)
            self.assertEqual((auto["door"],chosen["door"]), (2,target))

    def register(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return rules.register(self.db,self.company,"test","2026-12-22")

    def earth(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return rules.register_earth(self.db,self.company,"test","2026-12-22")

    def test_earth_registration_is_structural_and_does_not_revise_m8(self):
        db=self.db
        m8=self.register()
        before=db.total_changes
        self.assertIsNone(rules.earth_registered(db,self.company))
        earth=self.earth()
        self.assertEqual(earth,self.earth())
        self.assertEqual(db.total_changes,before+1)
        library=mount_directory.directory(db,self.company)
        self.assertEqual(library["earthRule"],earth)
        self.assertEqual(library["studRule"],m8)
        self.assertIsNone(rules.earth_registered(db,"other"))
        self.assertEqual(db.execute("SELECT count(*) FROM material_mount_reviews").fetchone()[0],0)
        with db:
            db.execute("UPDATE material_mount_structure SET detail='{}'")
        with self.assertRaises(Problem):
            self.earth()

    def test_earth_datums_follow_both_sidewalls_through_independent_size_changes(self):
        rule=self.earth()
        for cabinet in [dict(fixture.SPEC,hinge="left"),dict(fixture.SPEC,hinge="right"),fixture.DOUBLE]:
            for delta in [dict(width=1200 if cabinet["model"]=="AE-202" else 450),
                          dict(height=600),dict(height=1100),dict(depth=150),dict(depth=350)]:
                spec={**cabinet,**delta}
                with self.subTest(spec=spec):
                    s=self.lib.sheet(spec=spec,price=False)
                    plan=s["structurePlan"]
                    self.assertEqual(plan["earthRule"],rule)
                    self.assertEqual(plan["issues"],[])
                    self.assertEqual(plan["earth"],[40,20])
                    sides=["left","right"] if spec["model"]=="AE-202" else [spec["hinge"]]
                    self.assertEqual(plan["earthPoints"],[[k,y,20] for k in sides for y in [40,110]])
                    self.assertEqual(plan["kits"][1],dict(name="接地种焊螺柱 M6×14",perUnit=2*len(sides),unit="根"))
                    payload=dict(parameters=dict(width=spec["width"],holes=[]))
                    ae_structure.apply(payload,s,{},False)
                    self.assertEqual(payload["parameters"]["structureMachining"]["earth"],[40,20])
                    self.assertEqual(payload["parameters"]["holes"],[])

    def test_custom_ground_is_project_scoped_and_conflicts_are_blocked(self):
        self.earth()
        spec=dict(fixture.DOUBLE,height=800,depth=250)
        for bottom in (25,35):
            cfg=dict(ae_fixings.DEFAULT,structure=dict(ae_structure.DEFAULT,earthBase=bottom))
            s=self.lib.sheet(fixture.step(fixing=cfg),spec=spec)
            self.assertEqual(s["structurePlan"]["earth"],[40,bottom])
            self.assertEqual(s["structurePlan"]["earthRule"]["bottom"],20)
            with self.assertRaisesRegex(Problem,"特殊订单"),self.db:
                self.db.execute("BEGIN IMMEDIATE")
                ae_linkage.save(self.db,self.company,dict(action="linkage",model="AE-202",revision=0,
                    settings=dict(fixing=cfg)),"test","now")
            for face in ("left","right"):
                hole=dict(id="H90",type="circle",face=face,u=140,v=bottom,diameter=4)
                with self.assertRaisesRegex(Problem,"接地螺柱靠近孔位 H90"):
                    ae_structure.apply(dict(parameters=dict(width=1000,holes=[hole])),s,cfg,False)
        s=self.lib.sheet(spec=spec)
        self.assertEqual(s["structurePlan"]["earth"],[40,20])
        plate=dict(width=980,height=765,anchor=4,dx=0,dz=0,count=0)
        cfg=dict(structure=dict(ae_structure.DEFAULT,earthFront=134,mounting=plate))
        self.assertIn("接地螺柱与安装板或折边重叠",ae_structure.plan(s,cfg)["issues"])
        cfg["structure"]["earthFront"]=42
        self.assertEqual(ae_structure.plan(s,cfg)["issues"],[])

    def test_registration_never_approves_reviews_or_changes_legacy_materials(self):
        db = self.db
        before = db.total_changes
        self.assertIsNone(rules.registered(db,self.company))
        rule = self.register()
        self.assertEqual(rule,self.register())
        self.assertEqual(rule,mount_directory.directory(db,self.company)["studRule"])
        self.assertEqual(db.total_changes,before+1)
        self.assertEqual(db.execute("SELECT count(*) FROM material_mount_reviews").fetchone()[0],0)
        self.assertIsNone(rules.registered(db,"another-company"))
        self.assertEqual((rule["widthBasis"],rule["designSpec"]["widthBasis"]),("cabinet","plate"))
        with db:
            db.execute("UPDATE material_mount_trials SET detail='{}'")
        with self.assertRaises(Problem):
            self.register()

    def test_matching_rule_is_in_bom_and_machining_for_both_hands_and_double(self):
        rule = self.register()
        for spec in (dict(fixture.SPEC,hinge="left"),dict(fixture.SPEC,hinge="right"),
                     dict(fixture.DOUBLE,height=800,depth=300)):
            with self.subTest(spec=spec):
                sheet = self.lib.sheet(spec=spec,price=False)
                plan = sheet["structurePlan"]
                self.assertEqual(plan["studRule"],rule)
                w,h = spec["width"],spec["height"]
                expected = [[x,z] for x in (50,w-50,w/2) for z in (27.5,h-27.5)]
                self.assertEqual(plan["studs"],expected)
                self.assertEqual([k["perUnit"] for k in plan["kits"]],[6,4 if spec["model"]=="AE-202" else 2])
                payload = dict(parameters=dict(holes=[],width=w),materialBom=sheet)
                ae_structure.apply(payload,sheet,{},False)
                self.assertEqual(payload["parameters"]["structureMachining"]["studs"],expected)
                self.assertEqual(payload["parameters"]["holes"],[])
