"""Exercise the resolver on an isolated library and synthetic AE jobs."""
import json
import unittest

import ae_fastening as fixing
import ae_fixings
import ae_structure
import ae_panels
import ae_inner_door
import material_fittings
from test_ae_inner_door import SPEC, LEAF, add
from test_ae_linkage import COMPANY, DOUBLE, step
from test_ae_lockcuts import enable_models
from test_ae_panels import job
from workspace_common import Problem

A4, A3 = "accessory-model-991", "accessory-model-992"


def library(db):
    for key,code in [(A4,"FJ.A4"),(A3,"JN-ATT-010")]:
        item = dict(code=code,name=code,category="test",specification="test",modelCode=code,
                    unit="件",measure="piece",selectable=True,mesh=True,version=1,asset="a"*64)
        db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                   (COMPANY,key,"accessory",json.dumps(item),"15.36","业务价","",1,0))
        db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)", (COMPANY,key,'["AE-101","AE-202"]'))


def box(key=A4,mode="screw",index=0,side="right",x=0,y=60,**kw):
    code="FJ.A4" if key==A4 else "JN-ATT-010"
    b=dict(id=key,index=index,version=1,mode=mode,rule=dict(material_fittings.initial("box"),face=side,x=x,y=y),
           count=4,bore=5.5,**fixing.P["patterns"][code])
    return dict(b,**kw)


def config(*boxes,mark=False,hand="left",recess=80,**g):
    opts=dict(mark=mark,boxes=list(boxes),ground=dict(fixing.P["ground"],**g))
    return dict(ae_fixings.DEFAULT,structure=dict(ae_structure.DEFAULT,fastening=opts),
                innerDoor=dict(ae_inner_door.DEFAULT,hand=hand,recess=recess))


def points(s):
    return s["structurePlan"]["fastening"]


class FasteningTests(unittest.TestCase):
    def test_box_access_is_optional_and_bounded(self):
        self.assertNotIn("access",fixing.options(fixing.DEFAULT))
        self.assertEqual(fixing.options(dict(fixing.DEFAULT,access=25.5))["access"],25.5)
        for n in [-1,301]:
            with self.assertRaises(Problem):
                fixing.options(dict(fixing.DEFAULT,access=n))

    def setUp(self):
        import test_ae_inner_door
        fixture=test_ae_inner_door.InnerDoorTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        self.sheet=fixture.sheet
        self.db=fixture.db
        with fixture.db:
            enable_models(fixture.db)
            library(fixture.db)

    def sample(self,cfg,*commands,spec=SPEC):
        return self.sheet(*commands,dict(step(fixing=cfg),id=spec["model"]),units=3,spec=spec)

    def test_inner_mirrors_only_the_stud_and_preserves_six_existing_kits(self):
        for hand,x in [("left",45),("right",495)]:
            cfg=config(mark=True,hand=hand,recess=100)
            s=self.sample(cfg,add(LEAF),spec=dict(SPEC,height=900))
            p=points(s)
            self.assertEqual(p["issues"],[])
            g=p["ground"]
            self.assertEqual((g["x"],g["y"],g["length"]),(x,35,14))
            self.assertEqual([(m["depth"],m["v"]) for m in g["marks"]],[(129,80),(129,450),(129,820)]*2)
            self.assertEqual([k["perUnit"] for k in s["fixingPlan"]["innerDoor"]["kits"]],[6,6])
            self.assertEqual([k["perUnit"] for k in p["kits"]],[1])
            self.assertIsNone(s["total"])
            self.assertTrue(p["pending"])
            cfg["structure"]["fastening"]["approved"]=p["check"]
            out=job()
            ae_fixings.apply(out,s,cfg)
            work=out["parameters"]["structureMachining"]
            self.assertEqual(len(work["wrapMarks"]),6)
            self.assertEqual(work["innerGround"]["x"],x)
            self.assertFalse(out["parameters"]["holes"])
            self.assertEqual(len(work["earth"]),2)
        s=self.sample(config(hand="right",side="left",edge=65),add(LEAF))
        self.assertEqual(points(s)["ground"]["x"],65)
        self.assertFalse(points(s)["pending"])

    def test_windows_fold_post_and_inner_depth(self):
        for args,text in [({"edge":220,"bottom":655},"窗口"),({"bottom":4},"折边"),
                          ({"edge":15,"length":28},"立柱"),({"edge":490,"bottom":370},"锁孔")]:
            s=self.sample(config(mark=True,**args),add(LEAF))
            self.assertIn(text,points(s)["ground"]["issue"])
            self.assertFalse(points(s)["check"])
        for recess,blocked in [(80,True),(110,False)]:
            s=self.sample(config(box(A3),recess=recess),add(LEAF),add(A3))
            self.assertEqual(bool(points(s)["issues"]),blocked)

    def test_pattern_mirror_and_resize(self):
        for hinge,center in [("right",275.5),("left",319.5)]:
            s=self.sample(config(box(x=22)),add(A4),spec=dict(SPEC,hinge=hinge))
            p=points(s)
            self.assertEqual(p["issues"],[])
            self.assertEqual({(h["u"],h["v"]) for h in p["holes"]},
                             {(u,v) for v in [90,260] for u in [center-126.5,center+126.5]})
            self.assertEqual(p["kits"][0]["perUnit"],4)
            self.assertEqual(s["units"],3)
        q=points(self.sample(config(box(x=22)),add(A4),spec=dict(SPEC,width=700)))
        self.assertNotEqual(q["check"],p["check"])
        self.assertEqual(max(h["u"] for h in q["holes"]),452)
        self.assertEqual(set(p["boxes"][0]["option"]["rule"]),set(material_fittings.initial("box")))

    def test_a3_distinct_pattern_and_only_locate(self):
        s=self.sheet(add(A3),spec=SPEC)
        b=points(s)
        self.assertFalse(b["holes"] or b["marks"] or b["pending"] or b["kits"])
        opts=b["boxes"][0]["option"]
        self.assertNotEqual((opts["dx"],opts["dy"]),(253,170))
        c=points(self.sample(config(box(A3,"weld",dx=290,dy=310,count=2)),add(A3)))
        self.assertEqual(len(c["marks"]),2)
        self.assertFalse(c["holes"])
        self.assertEqual([k["perUnit"] for k in c["kits"]],[2,2])
        self.assertEqual(len({h["v"] for h in c["marks"]}),1)

    def test_fj_a4_v2_slots_only_locate_the_box(self):
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.version',2) "
                            "WHERE company=? AND id=?", (COMPANY,A4))
        opt=box(mode="locate",version=2,x=22)
        result=points(self.sample(config(opt),add(A4)))
        self.assertFalse(result["issues"] or result["pending"] or result["check"])
        self.assertFalse(result["holes"] or result["marks"] or result["kits"])
        self.assertEqual({(p["u"],p["v"]) for p in result["boxes"][0]["points"]},
                         {(u,v) for u in (149,402) for v in (90,260)})
        for patch in (dict(mode="screw"),dict(mode="weld"),dict(count=2),dict(dx=250),dict(dy=175)):
            with self.subTest(patch=patch), self.assertRaisesRegex(Problem,"仅支持原图四点定位"):
                self.sample(config(dict(opt,**patch)),add(A4))

    def test_dual_mixed_mode_and_removed_instances(self):
        cfg=config(box(),box(mode="weld",side="left",index=1))
        s=self.sample(cfg,dict(add(A4),qty=2),spec=DOUBLE)
        p=points(s)
        self.assertEqual(p["issues"],[])
        self.assertEqual({h["face"] for h in p["holes"]},{"door_right"})
        self.assertEqual({h["face"] for h in p["marks"]},{"door"})
        self.assertEqual([k["perUnit"] for k in p["kits"]],[4,4,4])
        steps=[dict(add(A4),qty=2),step(fixing=cfg),dict(type="quantity",id=A4,qty=1)]
        one=points(self.sheet(*steps))
        self.assertEqual(len(one["holes"]),4)
        self.assertFalse(one["marks"])
        restored=points(self.sheet(*steps,dict(type="quantity",id=A4,qty=2)))
        self.assertEqual(restored["boxes"][1]["option"]["mode"],"locate")
        self.assertNotIn("fastening",self.sheet(*steps,dict(type="remove",id=A4))["structurePlan"])

    def test_reuse_box_holes_retains_technical_review(self):
        s=self.sample(config(box(x=22)),add(A4))
        holes=[dict(h,id=f"H{i+1}") for i,h in enumerate(points(s)["holes"])]
        self.assertEqual(len(holes),4)
        ae_panels.attach(s,holes)
        result=points(s)
        self.assertTrue(result["pending"])
        self.assertFalse(result["holes"] or result["issues"])

    def test_existing_hole_and_technical_review(self):
        cfg=config(box(x=22))
        s=self.sample(cfg,add(A4))
        h=dict(id="H5001",face="door",type="circle",u=200,v=540,diameter=8)
        ae_panels.attach(s,[h])
        p=points(s)
        self.assertTrue(p["pending"])
        self.assertNotIn("H5001",[v["id"] for v in p["holes"]])
        with self.assertRaises(Problem):
            ae_fixings.apply(job(h),s,cfg)
        out=job(h)
        ae_fixings.apply(out,s,cfg,initial=True)
        self.assertEqual(out["parameters"]["holes"],[h])
        cfg["structure"]["fastening"]["approved"]=p["check"]
        out=job(h)
        out["assembly"]=[dict(id=A4,code="FJ.A4",version=1,perUnit=1)]
        ae_fixings.apply(out,s,cfg)
        self.assertEqual(out["assembly"][0]["trialFit"]["instances"][0]["x"],22)
        self.assertEqual(len(out["parameters"]["holes"]),5)
        self.assertNotIn("H5001",out["parameters"]["fixingHoleIds"])
        with self.assertRaises(Problem):
            ae_fixings.apply(job(dict(h,u=201)),s,cfg)
        with self.assertRaises(Problem):
            ae_fixings.apply(job(h),s,config(box(x=-13)))
        self.assertTrue(points(self.sample(cfg,add(A4)))["pending"])
        ae_panels.attach(s,[dict(h,v=120)])
        self.assertIn("H5001",str(points(s)["issues"]))
        self.assertFalse(points(s)["holes"] or points(s)["check"])

    def test_resolved_copy_positions_are_used_before_overlap_validation(self):
        import engineering_assembly as assembly
        from workspace_common import Problem
        task = dict(company=COMPANY)
        spec = dict(model="AE-101", doorHinge="left", material="SECC", thickness=1.5)
        dims = dict(width=600, height=800, depth=300)
        part = dict(id=A4, version=1, kind="accessory", perUnit=2)
        def resolve(options):
            rows = assembly.selections(self.db, task, [], None, [part])
            return assembly.placement(task, spec, dims, rows, db=self.db, local=True, boxes=options)
        upper = box(index=1, y=430, mode="locate")
        pair = [box(y=38, mode="locate"), upper]
        resolved, = resolve(pair)
        self.assertEqual([(p["face"], p["y"]) for p in resolved["trialFit"]["instances"]],
                         [("left", 38), ("left", 430)])
        with self.assertRaises(Problem):
            resolve([pair[0], box(index=1, y=90)])
        with self.assertRaises(Problem):
            resolve([pair[0], dict(upper, version=2)])

    def test_reject_duplicates_invalid_patterns_and_bypass(self):
        o=box()
        for cfg in [config(o,o),config(box(count=3)),config(box(bore=-1)),config(box(mode="hole")),config(mark=1),
                    config(side="front"),config(box(rule=dict(o["rule"],side="outside")))]:
            with self.assertRaises(Problem):
                ae_fixings.options(cfg)
        for b in [box(dx=272),box(x=139),box(x=151,y=285)]:
            p=points(self.sample(config(b),add(A4)))
            self.assertTrue(p["issues"])
            self.assertFalse(p["check"] or p["holes"])
        p=points(self.sample(config(box(),box(index=1)),dict(add(A4),qty=2)))
        self.assertIn("其他资料盒",str(p["issues"]))

    def test_removed_technical_copy_never_recovers_approval(self):
        value=config(box(),box(mode="weld",index=1,side="left"))
        value["structure"]["fastening"]["approved"]="a"*64
        items=[dict(id=A4,code="FJ.A4",perUnit=1)]
        kept=fixing.retained(value,items)["structure"]["fastening"]
        self.assertNotIn("approved",kept)
        self.assertEqual(kept["boxes"],[box()])
        self.assertFalse(fixing.retained(value,[])["structure"]["fastening"]["boxes"])
        self.assertEqual(len(value["structure"]["fastening"]["boxes"]),2)

    def test_side_vent_between_studs_and_reapproval_on_pivot(self):
        cfg=config(mark=True)
        s=self.sample(cfg,add(LEAF))
        token=points(s)["check"]
        cfg["innerDoor"]["pivot"]=3
        self.assertNotEqual(points(self.sample(cfg,add(LEAF)))["check"],token)
        core=s["structurePlan"]
        core["panels"]["groups"]=[dict(name="侧面风机",face="right",bounds=[120,180,168,240])]
        fixing.attach(s)
        self.assertIn("内门立柱与侧面风机重叠",points(s)["issues"])
        self.assertFalse(points(s)["check"])
