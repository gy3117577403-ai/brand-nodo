"""Seventh-batch AE cases run against disposable standards, no installed CAD service."""
from copy import deepcopy
import json
import unittest

import ae_fixings as fixing
import ae_lockcuts as locks
import ae_panels as panels
import ae_structure as structure
import engineering_openings as openings
import quote_bom
import test_ae_linkage as fx
import test_ae_lockcuts as examples
from workspace_common import Problem


def vent(i=0,face="door",**changes):
    t=panels.RULE["vents"][i]
    return {**dict(model=i,face=face,kit="pair" if t["fan"] else "filter",
                   x=50,z=50,cut=True,bore=t["bore"]),**changes}


def config(kind="stock",vents=(),brace=None,**lock):
    p=dict(brace=brace or panels.DEFAULT["brace"], lock=dict(panels.DEFAULT["lock"],kind=kind,**lock),
           vents=list(vents))
    return dict(fixing.DEFAULT,structure=dict(structure.DEFAULT,panels=p))


def choose(*args,**kwargs):
    return dict(fx.step(fixing=config(*args,**kwargs)),panelLock=True)


def work(sheet):
    return sheet["structurePlan"]["panels"]


def job(*manual):
    return dict(assembly=[],parameters=dict(configuration=dict(kind="double"),holes=list(manual)))


class PanelTests(unittest.TestCase):
    def setUp(self):
        self.lib=fx.LinkageTests()
        self.addCleanup(self.lib.doCleanups)
        self.lib.setUp()
        self.sheet=self.lib.sheet
        with self.lib.db:
            examples.enable_models(self.lib.db)

    def test_conflicting_vent_groups_never_emit_partial_cuts(self):
        sheet=self.sheet(choose("stock",[vent(),vent()]))
        value=work(sheet)
        self.assertTrue(any("重叠" in m for m in sheet["warnings"]))
        self.assertEqual((value["holes"],value["pending"],value["check"]),([],[],""))
        self.assertTrue(all(not g["ids"] for g in value["groups"]))
        corrected=self.sheet(choose("stock",[vent(),vent(z=75)]))
        self.assertEqual(len(work(corrected)["holes"]),10)

    def test_wide_end_of_rod_switches_side_with_the_hinge(self):
        data=dict(linkage=dict(drive=dict(shaft=272)),rows=[
            dict(rod=dict(side="top",length=230.5)),dict(rod=dict(side="bottom",length=230.5))])
        lock=dict(kind="MS821",u=439,hand="left")
        top=(76,450,418.55,490)
        self.assertTrue(panels.hits_rod_end(data,lock,top))
        self.assertFalse(panels.hits_rod_end(data,dict(lock,hand="right"),top))
        self.assertTrue(panels.hits_rod_end(data,dict(lock,hand="right"),(76,60,418.55,88)))
        self.assertFalse(panels.hits_rod_end(data,lock,(76,450,408,490)))

    def test_double_lock_one_price_two_units_and_no_rod_after_resize(self):
        cmd=choose("MS813",edge=35,count=2,top=75)
        cmd["spec"]=dict(fx.DOUBLE,height=800)
        for height in (800,1100):
            s=self.sheet(cmd,spec=dict(fx.DOUBLE,height=height),units=3)
            self.assertEqual(s["warnings"],[])
            item=fx.by_code(s,"30102000002")
            self.assertEqual(item["quantity"],6)
            self.assertEqual(float(item["total"]),round(float(item["price"])*6,4))
            self.assertFalse({r["code"] for r in s["rows"]}&{fx.LONG,fx.SHORT,"30104000002"})
            self.assertEqual([(g["face"],g["y"]) for g in s["lockPlan"]],
                             [("door_right",(height-6)*i) for i in (.75,.25)])
        old=self.sheet()
        self.assertEqual([g["kind"] for g in old["lockPlan"]],["MS821"])
        restored=self.sheet(cmd,choose("stock"))
        self.assertEqual(restored["lockPlan"],old["lockPlan"])
        self.assertEqual(restored["total"],old["total"])

    def test_native_picker_can_remove_both_locks_without_removing_other_panel_edits(self):
        cmd=choose("MS813",[vent()],edge=35,count=2,top=75)
        item=fx.by_code(self.sheet(cmd),"30102000002")
        s=self.sheet(cmd,dict(type="remove",id=item["id"]))
        self.assertEqual(s["warnings"],[])
        self.assertFalse(s["lockPlan"])
        self.assertEqual(len(work(s)["holes"]),5)
        self.assertEqual(work(s)["config"]["lock"]["kind"],"stock")

    def test_trial_keepers_move_with_each_lock_and_revoke_the_old_check(self):
        def order(width):
            return self.sheet(choose("MS813",edge=40,count=2,top=75,keeper=width))
        a,b=order(15),order(8)
        self.assertEqual(a["warnings"],[])
        self.assertEqual([k["overlap"] for k in a["lockPlan"]],[14,14])
        self.assertEqual([k["overlap"] for k in b["lockPlan"]],[7,7])
        self.assertTrue(all(x["check"]!=y["check"] for x,y in zip(a["lockPlan"],b["lockPlan"])))
        self.assertTrue(any(k["perUnit"]==2 and "中缝锁扣" in k["name"] for k in work(a)["kits"]))
        self.assertFalse(work(a)["holes"])
        invalid=order(1)
        self.assertTrue(any("搭接" in m for m in invalid["warnings"]))
        self.assertTrue(all(not k["holes"] and "check" not in k for k in invalid["lockPlan"]))

    def test_independent_centres_and_each_keeper_requires_confirmation(self):
        s=self.sheet(choose("MS813",edge=35,count=2,top=80,bottom=28,sync=False))
        top,low=s["lockPlan"]
        self.assertAlmostEqual(low["holes"][0]["v"],1094*.28,places=2)
        approvals={g["id"]:dict(rule=g["rule"],confirmed=g["check"]) for g in (top,low)}
        with self.assertRaises(Problem):
            locks.apply(job(),s,locks.options({top["id"]:approvals[top["id"]]}))
        r=job()
        locks.apply(r,s,locks.options(approvals))
        self.assertEqual(len(r["parameters"]["holes"]),2)
        moved=self.sheet(choose("MS813",edge=35,count=2,top=80,bottom=28,sync=False),
                         spec=dict(fx.DOUBLE,height=1130))
        with self.assertRaises(Problem):
            locks.apply(job(),moved,locks.options(approvals))

    def test_real_big_lock_station_drives_both_rods_and_the_cut(self):
        a=self.sheet(choose("MS821",edge=38,top=50))
        b=self.sheet(choose("MS821",edge=38,top=60))
        step=choose("MS821",edge=38,top=50)
        step["settings"]["lift"]=20
        shifted=self.sheet(step)
        self.assertEqual(shifted["lockPlan"][0]["y"],a["lockPlan"][0]["y"]+20)
        self.assertEqual(shifted["linkage"]["drive"]["y"],shifted["lockPlan"][0]["y"])
        self.assertEqual(len(b["lockPlan"][0]["holes"]),3)
        self.assertEqual(b["lockPlan"][0]["y"],b["linkage"]["drive"]["y"])
        self.assertEqual(b["lockPlan"][0]["edge"],38)
        self.assertAlmostEqual(fx.rod_lengths(a)[0]-fx.rod_lengths(b)[0],109.4)
        self.assertAlmostEqual(fx.rod_lengths(b)[1]-fx.rod_lengths(a)[1],109.4)
        c=self.sheet(choose("MS821",edge=38,cut=False))
        self.assertEqual(c["lockPlan"][0]["holes"],[])
        self.assertEqual(c["total"],a["total"])

    def test_drawing_locks_have_exact_profiles_and_no_assumed_sku_or_charge(self):
        for name,types in (("MS705",["profile"]),("MS713-C",["rectangle"]),("MS830",["circle","rectangle","profile","circle"])):
            with self.subTest(name=name):
                s=self.sheet(choose(name,edge=38))
                p=work(s)
                self.assertEqual(p["issues"],[])
                self.assertEqual(p["pending"],[name])
                self.assertEqual([h["type"] for h in p["holes"]],types)
                self.assertEqual(len(p["kits"]),1)
                self.assertIsNone(s["total"])
                self.assertFalse(set(panels.KNOWN).intersection(r["code"] for r in s["rows"]))
                self.assertFalse(s["lockPlan"])
                with self.assertRaises(Problem):
                    fixing.apply(job(),s)
                handed=job()
                fixing.apply(handed,s,initial=True)
                self.assertFalse(handed["parameters"]["holes"])
                with self.assertRaises(Problem):
                    locks.ensure_resolved(handed)

    def test_all_vent_patterns_and_filter_quantity(self):
        for idx,side,pitch,dia in [(0,82.5,92,6),(1,94.5,103.5,6),(2,122,131,5),
                                   (3,175,184,5),(4,223,233,6),(5,92,101.5,6)]:
            p=work(self.sheet(choose(vents=[vent(idx)])))
            square,*bores=p["holes"]
            self.assertEqual(len(bores),4)
            self.assertEqual((square["width"],square["height"]),(side,side))
            self.assertEqual(bores[3]["v"]-bores[0]["v"],pitch)
            self.assertEqual({r["diameter"] for r in bores},{dia})
            self.assertEqual(bool(p["pending"]),idx in (2,5))
            self.assertEqual(sum(x["perUnit"] for x in p["kits"]),1 if idx==1 else 3 if idx==5 else 2)
        off=work(self.sheet(choose(vents=[vent(5,kit="filter",cut=False)])))
        self.assertEqual((off["holes"],off["pending"]),([],[]))
        self.assertEqual(off["kits"][0]["perUnit"],1)

    def test_approval_recomputed_for_hole_position_gauge_and_manual_id(self):
        cfg=config("MS830",[vent(2,face="left")],edge=38)
        s=self.sheet(choose("MS830",[vent(2,face="left")],edge=38))
        p=cfg["structure"]["panels"]
        p["approved"]=work(s)["check"]
        r=job()
        fixing.apply(r,s,deepcopy(cfg))
        self.assertEqual(len(r["parameters"]["fixingHoleIds"]),9)
        self.assertEqual(openings.with_sources(r),[])
        self.assertNotIn("approved",work(self.sheet(dict(fx.step(fixing=cfg),panelLock=True)))["config"])
        for key in ("move","stock","manual"):
            with self.subTest(key=key), self.assertRaises(Problem):
                copy=deepcopy(cfg)
                r=job()
                if key=="move":
                    copy["structure"]["panels"]["vents"][0]["x"]=45
                elif key=="stock":
                    r["sheetStock"]={"door":{"thickness":2.5}}
                else:
                    r["parameters"]["holes"]=[dict(id="H7001",type="circle",face="back",diameter=8,u=200,v=200)]
                fixing.apply(r,s,copy)

    def test_existing_fan_pattern_only_creates_missing_cuts(self):
        s=self.sheet(choose(vents=[vent()]))
        existing=[dict(h,id=f"H{i+1}") for i,h in enumerate(work(s)["holes"])]
        self.assertEqual(len(existing),5)
        for n in (1,5):
            checked=panels.plan(s,s["structurePlan"],existing[:n])
            self.assertFalse(checked["issues"])
            self.assertEqual(len(checked["holes"]),5-n)
            self.assertEqual(checked["groups"][0]["reused"],[h["id"] for h in existing[:n]])
        existing[1]["diameter"]+=.5
        self.assertTrue(panels.plan(s,s["structurePlan"],existing)["issues"])

    def test_manual_import_and_legacy_ids_are_never_owned_by_a_vent(self):
        hole,=openings.normalize([dict(id="H7001",type="circle",face="back",diameter=8,u=200,v=200)])
        both=choose(vents=[vent(),vent(3,"right")],brace=dict(inset=32,end=34))
        shallow=work(self.sheet(both))
        self.assertTrue(any("安装板或折边" in m for m in shallow["issues"]))
        self.assertFalse(shallow["holes"])
        s=self.sheet(both,spec=dict(fx.DOUBLE,depth=300))
        r=job(hole)
        r["holeSources"]={"H7001":"import-A"}
        locks.apply(r,s,managed=True)
        fixing.apply(r,s)
        self.assertEqual(openings.with_sources(r),[dict(hole,sourceId="import-A")])
        self.assertEqual(r["parameters"]["fixingHoleIds"][0],"H7002")
        self.assertEqual(work(s)["brace"],dict(inset=32,end=34,length=1032,count=39,endBore=6))
        self.assertEqual(len(r["parameters"]["holes"]),14)
        self.assertEqual(s["structurePlan"]["config"]["panels"],work(s)["config"])

    def test_change_record_tracks_filter_and_fan_when_their_cut_is_identical(self):
        a=self.sheet(choose(vents=[vent(0,kit="filter")]))
        b=self.sheet(choose(vents=[vent(0,kit="fan")]))
        self.assertEqual(work(a)["holes"],work(b)["holes"])
        self.assertNotEqual(panels.describe(work(a)),panels.describe(work(b)))

    def test_no_double_punch_or_overlapping_groups(self):
        for rows in ([vent(),vent()],[vent(0,"door",x=7)],[vent(4,"left",x=5)],[vent(0,"back",x=5,z=4)]):
            s=self.sheet(choose(vents=rows))
            self.assertTrue(work(s)["issues"])
            with self.assertRaises(Problem):
                fixing.apply(job(),s)
        s=self.sheet(choose(vents=[vent()]))
        with self.assertRaises(Problem):
            fixing.apply(job(dict(id="H12",type="circle",face="door",diameter=8,u=247.5,v=547)),s)

    def test_reject_invalid_drawings_numeric_overflow_or_forged_prices(self):
        for row in (vent(1,kit="pair"),vent(5,kit="filter"),vent(bore=7),vent(x=float("nan")),vent(price=2),vent(face="top")):
            with self.assertRaises(Problem):
                fixing.options(config(vents=[row]))
        with self.assertRaises(Problem):
            fixing.options(config("MS821",count=2))

    def test_technical_preview_reuses_frozen_rows_and_never_sends_cad_a_price(self):
        fields=dict(fx.DOUBLE,kind="cabinet",unit="台",quantity="1",material="SECC",doorHinge="")
        before=self.sheet()
        orig=deepcopy(before)
        cfg=config("MS813",[vent(0,"left")],edge=35,count=2,top=75)
        result=quote_bom.engineering_revision(self.lib.db,fx.COMPANY,"draft",fields,{"materialBom":before},
                                              [],"tech",None,fixing_settings=cfg)
        self.assertEqual(len(result["lockPlan"]),2)
        self.assertIsNone(result["total"])
        self.assertEqual(before,orig)
        self.assertNotIn('"price":',json.dumps(quote_bom.for_technical(result)))
        self.assertEqual(len(work(result)["holes"]),5)
