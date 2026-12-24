"""AE structure tests use a disposable catalog and no CAD or workspace state."""
import unittest

import ae_fixings as fixing
import ae_structure as core
import test_ae_linkage as fx
from workspace_common import Problem


def setup(**overrides):
    return dict(fixing.DEFAULT, structure=dict(core.DEFAULT, **overrides))


class StructureTests(unittest.TestCase):
    def setUp(self):
        lib = self.lib = fx.LinkageTests()
        self.addCleanup(lib.doCleanups)
        lib.setUp()
        self.sheet = lib.sheet

    def test_width_and_height_switches_are_independent(self):
        for w,h,door,t,folded,count in [(599,599,2,2.5,False,4), (600,600,2,2.5,False,6),
                                        (601,500,2,2.5,False,6), (500,800,2,2.5,False,4),
                                        (600,801,2,2.5,True,6)]:
            with self.subTest(w=w,h=h):
                p = self.sheet(spec=dict(fx.SPEC,width=w,height=h))["structurePlan"]
                self.assertEqual((p["width"],p["height"]),(w-55,h-35))
                self.assertEqual(p["gauge"],dict(door=door,mount=t))
                self.assertEqual((p["folded"],len(p["studs"])),(folded,count))
                self.assertEqual([k["perUnit"] for k in p["kits"]],[count,2])
                self.assertEqual((p["issues"],p["slots"]),([],[]))

    def test_welds_stay_out_of_manual_holes_and_prices(self):
        s = self.sheet(fx.step(fixing=setup(edge=57,end=32,earthBase=43,earthFront=55,lip=16)),units=2)
        self.assertEqual(s["total"],self.sheet(units=2)["total"])
        hole = dict(id="H15",type="circle",face="mount",diameter=10,u=100,v=140)
        params = dict(holes=[hole],configuration=dict(kind="double"))
        job = dict(parameters=params,materialBom=s)
        fixing.apply(job,s)
        data = params["structureMachining"]
        self.assertEqual(params["holes"],[hole])
        self.assertEqual(data["studs"],[[x,z] for x in (57,943,500) for z in (32,1068)])
        self.assertEqual((data["earth"],data["lip"]),([75,43],16))
        self.assertEqual(job["materialBom"]["structurePlan"],job["structurePlan"])
        self.assertFalse(any("price" in k for k in s["structurePlan"]["kits"]))

    def test_custom_mount_kit_preserves_explicit_count_and_separate_earth_pair(self):
        for width,count,expected in ((420,6,6),(620,4,4)):
            m=dict(width=width,height=370,anchor=6,dx=45,dz=70,count=count)
            s=self.sheet(fx.step(fixing=setup(mounting=m)), units=2)
            p=s["structurePlan"]
            self.assertEqual((p["origin"],p["width"],p["height"]),([45,70],width,370))
            self.assertEqual(p["studs"][:2],[[67.5,80],[67.5,430]])
            self.assertEqual([k["perUnit"] for k in p["kits"]],[expected,4])
            self.assertEqual(p["earth"],[40,20])
            self.assertEqual(s["total"],self.sheet(units=2)["total"])
            self.assertFalse(p["issues"])

    def test_plate_weld_modes_and_notches_share_the_same_origin(self):
        sheet = self.sheet(spec=dict(fx.SPEC,width=600,height=800))
        sheet["mountPlateRule"] = core.PROFILE["mountPlateRule"]
        m = dict(width=490,height=710,anchor=4,dx=-4,dz=3,count=0,edition=1,weld="plate")
        def result(**changes):
            return core.plan(sheet,setup(mounting=core.ae_mount.options({**m,**changes})))
        plate = result()
        self.assertEqual((plate["origin"],plate["studs"][0],plate["issues"]),([51,48],[73.5,58],[]))
        self.assertEqual(len(plate["studs"]),6)
        fixed = result(weld="cabinet")
        self.assertEqual(fixed["studs"][0],[50,27.5])
        self.assertIn("无法覆盖",fixed["issues"][0])
        adjust = result(weld="points",stations=[[28,14,0],[35,16,1],[456,10,0],[456,10,1]])
        self.assertEqual(adjust["studs"],[[79,62],[86,742],[507,58],[507,748]])
        self.assertEqual(adjust["issues"],[])
        self.assertEqual(adjust["kits"][0]["perUnit"],4)
        with self.assertRaises(Problem):
            result(weld="points")
        with self.assertRaises(Problem):
            result(weld="cabinet",stations=[[30,10,1]])

    def test_auto_welds_stay_on_cabinet_when_plate_is_custom(self):
        for w, plate, count in ((599,560,4),(600,544,6),(600,600-55,6),(1000,945,6)):
            cfg=setup(mounting=dict(width=plate,height=768,anchor=4,dx=0,dz=1,count=0))
            s=self.sheet(spec=dict(fx.SPEC if w<800 else fx.DOUBLE,width=w,height=800))
            p=core.plan(s,cfg)
            self.assertEqual([k["perUnit"] for k in p["kits"]],[count,4 if w>=800 else 2])
            self.assertEqual(p["studs"],[[x,z] for x in ([50,w-50]+([w/2] if count==6 else []))
                                         for z in [27.5,772.5]])
            self.assertFalse(p["issues"])
        m=dict(width=485,height=520,anchor=4,dx=0,dz=0,count=0)
        s=self.sheet(spec=dict(fx.SPEC,width=600,height=800))
        p=core.plan(s,setup(mounting=m))
        self.assertEqual(len(p["studs"]),6)
        self.assertIn("无法覆盖标准焊点",p["issues"][0])
        with self.assertRaises(Problem):
            core.apply({"parameters":{"holes":[]}},s,setup(mounting=m),False)

    def test_asymmetric_plate_notches_and_right_door_registered_in_front_view(self):
        m=dict(width=390,height=200,anchor=8,dx=63,dz=30,count=4,
               stations=[[21,10,0],[48,16,1],[360,10,0],[360,10,1]])
        s=self.sheet(spec=dict(fx.SPEC,model="AE-101",width=600,height=800,hinge="right",door="single"))
        cfg=setup(mounting=m)
        payload={"parameters":dict(holes=[],width=600)}
        core.apply(payload,s,cfg,False)
        self.assertEqual(payload["structurePlan"]["origin"],[147,30])
        a=payload["parameters"]["structureMachining"]
        self.assertEqual(a["plate"],[63,30,390,200])
        self.assertEqual(a["studs"][:2],[[432,40],[405,214]])
        for u,v,blocked in ((369,10,True),(369,190,False),(342,190,True),(400,110,True),(200,0.5,False),(200,-1,True)):
            hole=dict(type="circle",face="mount",id="H1",diameter=1.5,u=u,v=v)
            self.assertEqual(bool(core.plan(s,cfg,[hole])["issues"]),blocked)

    def test_mount_margin_validation_and_invalid_stations(self):
        m=dict(width=0,height=0,anchor=2,dx=0,dz=0,count=0,margins=[35,55,85,95])
        p=core.plan(self.sheet(),setup(mounting=m))
        self.assertEqual((p["origin"],p["width"],p["height"]),([35,55],880,950))
        for patch in (dict(anchor=9),dict(dx=float("nan")),dict(count=9),dict(stations=[]),
                      dict(stations=[[10,20,2]]),dict(margins=[0,2]),dict(price=0)):
            with self.assertRaises(Problem):
                core.options(dict(core.DEFAULT,mounting={**m,**patch}))
        for patch in (dict(margins=[1000,50,80,50]),dict(stations=[[50,10,0],[54,16,0]])):
            self.assertTrue(core.plan(self.sheet(),setup(mounting={**m,**patch}))["issues"])

    def test_per_plate_gauge_has_priority_and_stays_on_plate(self):
        stock = dict(mount=dict(thickness=3),wrap=dict(thickness=1.2),bottom=dict(thickness=2))
        p = core.plan(self.sheet(),setup(mount=2,door=1.8,fold=1),stock=stock)
        self.assertEqual(p["recommended"],dict(door=2,mount=2.5))
        self.assertEqual(p["gauge"],dict(door=1.8,mount=3))
        self.assertEqual((p["locked"],p["folded"]),(["mount"],False))
        self.assertEqual(p["panel"],dict(top=1.5,bottom=2))
        self.assertEqual([a["y"] for a in p["slots"]],[20,20])
        rows = [dict(key="mount",thickness=3),dict(key="door",thickness=1.5)]
        self.assertEqual([a["thickness"] for a in core.boards(rows,p)],[3,1.8])
        self.assertEqual(rows[1]["thickness"],1.5)

    def test_conflicting_holes_block_processing_without_removing_originals(self):
        s = self.sheet()
        for face,u,v in (("back",500,27.5), ("left",fx.DOUBLE["depth"]-40,20), ("right",fx.DOUBLE["depth"]-110,20),
                         ("mount",22.5,12), ("mount",3,200)):
            with self.subTest(face=face,u=u):
                hole = dict(id="H42",type="circle",face=face,u=u,v=v,diameter=6)
                params = dict(configuration=dict(kind="double"),holes=[hole])
                with self.assertRaisesRegex(Problem,"H42"):
                    fixing.apply(dict(parameters=params),s)
                self.assertEqual(params["holes"],[hole])
                self.assertNotIn("structureMachining",params)

    def test_double_door_original_socket_and_bad_pad(self):
        s = self.sheet()
        p = s["structurePlan"]
        self.assertEqual([r["z"] for r in p["slots"]],[1088.085,11.915])
        self.assertEqual([r["issue"] for r in p["slots"]],["",""])
        for change,text in [(dict(sealX=2),"覆盖"), (dict(sealDepth=9),"贴合"),
                            (dict(sealDepth=11),"穿入"), (dict(sealBottom=15),"下胶")]:
            cfg = setup(pad=dict(p["pad"],**change))
            with self.assertRaisesRegex(Problem,text):
                fixing.apply(dict(parameters=dict(holes=[],configuration=dict(kind="double"))),s,cfg)
        self.assertEqual(fx.by_code(s,core.SEAL)["quantity"],2)
        for bad in (dict(fold=1.2),dict(edge=True),dict(door=0.9),dict(pad={})):
            with self.assertRaises(Problem):
                fixing.options(setup(**bad))

    def test_older_archive_does_not_inherit_new_positions(self):
        self.lib.install(fixing=setup(edge=55))
        saved = self.sheet(fx.step(fixing=setup(edge=57)),save=True)
        self.lib.install(1,fixing=setup(edge=65))
        frozen = fx.wb.material_bom.read(self.lib.db,fx.COMPANY,"a",dict(id=[self.lib.key],revision=["1"]),True)
        self.assertEqual(frozen["structurePlan"],saved["structurePlan"])
        self.assertEqual(frozen["structurePlan"]["studs"][0],[57,27.5])
        self.assertEqual(self.sheet()["structurePlan"]["studs"][0],[65,27.5])
        fixing.read_archive(frozen,{})
        self.assertNotIn("structurePlan",frozen)

    def test_door_gauge_change_requires_rechecking_tube_and_keeper(self):
        import ae_hinges
        import test_ae_lockcuts as cut
        with self.lib.db:
            cut.enable_models(self.lib.db)
        spec = dict(fx.DOUBLE,height=750)
        sheet = self.sheet(spec=spec)
        changed = self.sheet(fx.step(fixing=setup(door=1.5)),spec=spec)
        group, = sheet["lockPlan"]
        approved = {group["id"]:dict(rule=group["rule"],confirmed=group["check"])}
        cut.locks.apply(cut.request(),sheet,approved)
        with self.assertRaisesRegex(Problem,"锁扣"):
            cut.locks.apply(cut.request(),changed,approved)
        plan = dict(sheet["hingePlan"],tubeCount=1)
        before = ae_hinges.review(plan,spec,{},structure=sheet["structurePlan"])
        after = ae_hinges.review(plan,spec,{},dict(confirmed=before["check"]),changed["structurePlan"])
        self.assertFalse(after["confirmed"])

    def test_plate_lips_and_earth_clearance_against_other_parts(self):
        p = self.sheet()["structurePlan"]
        d = fx.DOUBLE["depth"]
        parts = [dict(name="支架",bounds=[28,d-38,50,41,d-35,100]),
                 dict(name="导轨",bounds=[2,106,16,12,115,24])]
        args = (dict(crossbars=dict(parts=parts)),1.5)
        self.assertEqual(len(list(core.clearance(fx.DOUBLE,core.DEFAULT,p["gauge"],*args))),2)
        moved = dict(core.DEFAULT,fold=1,earthBase=75)
        self.assertFalse(list(core.clearance(fx.DOUBLE,moved,p["gauge"],*args)))
