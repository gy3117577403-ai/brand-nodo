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
        for w,h,door,t,folded,count in [(599,599,1.5,2,False,4), (600,600,1.5,2.5,False,6),
                                        (601,500,2,2,False,6), (500,800,2,2.5,False,4),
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
        for face,u,v in (("back",500,27.5), ("left",fx.DOUBLE["depth"]-62,30),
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
                 dict(name="导轨",bounds=[2,55,23,12,75,40])]
        args = (dict(crossbars=dict(parts=parts)),1.5)
        self.assertEqual(len(list(core.clearance(fx.DOUBLE,core.DEFAULT,p["gauge"],*args))),2)
        moved = dict(core.DEFAULT,fold=1,earthBase=75)
        self.assertFalse(list(core.clearance(fx.DOUBLE,moved,p["gauge"],*args)))
