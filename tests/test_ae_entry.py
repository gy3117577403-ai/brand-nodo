"""Bottom entries use temporary standards. Machining is always opt-in and revision specific."""
from copy import deepcopy
import json
import unittest

import ae_entry as entry
import ae_fixings as fixing
import ae_structure as structure
import quote_bom
import test_ae_linkage as fx
import test_ae_lockcuts as examples
from test_ae_panels import job
from workspace_common import Problem


def config(pair=True, cut=True, **changes):
    p={**entry.PROFILE["plate"],"inner":20 if pair else 80,**changes}
    data=dict(plates=[p.copy() for _ in range(2 if pair else 1)],sync=True,cut=cut)
    return dict(fixing.DEFAULT,structure=dict(structure.DEFAULT,entry=data))


def work(s):
    return s["structurePlan"]["entry"]


class EntryTests(unittest.TestCase):
    def setUp(self):
        self.lib=fx.LinkageTests()
        self.addCleanup(self.lib.doCleanups)
        self.lib.setUp()
        self.sheet=self.lib.sheet
        with self.lib.db:
            examples.enable_models(self.lib.db)

    def sample(self,cfg,spec=fx.DOUBLE):
        return self.sheet(dict(fx.step(fixing=cfg),id=spec["model"]),spec=spec)

    def test_bom_rollback_prices_and_units(self):
        before=self.sheet(units=3)
        self.assertNotIn("entry",before["structurePlan"])
        step=fx.step(fixing=config(boss=24))
        s=self.sheet(step,units=3)
        self.assertFalse(work(s)["issues"])
        self.assertTrue(work(s)["pending"])
        self.assertEqual([k["perUnit"] for k in work(s)["kits"]],[2,2,12])
        self.assertIn("凸台底盖",work(s)["kits"][0]["name"])
        self.assertIsNone(s["total"])
        self.assertEqual([(v["code"],v["price"],v["total"]) for v in s["rows"]],
                         [(v["code"],v["price"],v["total"]) for v in before["rows"]])
        after=self.sheet(step,fx.step(fixing=fixing.DEFAULT),units=3)
        self.assertNotIn("entry",after["structurePlan"])
        self.assertEqual(after["total"],before["total"])
        self.assertEqual(after["lockPlan"],before["lockPlan"])

    def test_pair_resize_and_independent_drilling(self):
        c=config()
        a,b=[work(self.sample(c,dict(fx.DOUBLE,width=w,depth=d))) for w,d in ((1000,300),(1200,350))]
        self.assertEqual([(p["width"],p["depth"],p["x"],p["y"]) for p in a["plates"]],
                         [(400,160,280,160),(400,160,720,160)])
        self.assertEqual([p["clearWidth"] for p in b["plates"]],[452,452])
        self.assertNotEqual(a["check"],b["check"])
        spec=c["structure"]["entry"]
        spec["sync"]=False
        spec["plates"][1].update(front=90,boss=24,stud=True)
        s=self.sample(c)
        data=work(s)
        self.assertEqual(len(data["marks"]),6)
        self.assertEqual(len(data["holes"]),8)
        spec["approved"]=data["check"]
        out=job()
        fixing.apply(out,s,c)
        p=out["parameters"]
        self.assertEqual(p["structureMachining"]["bottomMarks"],[[v["u"],v["v"]] for v in data["marks"]])
        self.assertEqual(data["holes"],p["holes"])
        self.assertTrue(all(h["face"]=="bottom" for h in p["holes"]))
        self.assertEqual(set(p["fixingHoleIds"]),{h["id"] for h in p["holes"]})

    def test_equal_size_different_patterns_are_distinct_kits(self):
        c=config()
        v=c["structure"]["entry"]
        v["sync"]=False
        v["plates"][1]["edge"]=10
        data=work(self.sample(c))
        self.assertFalse(data["issues"])
        self.assertEqual([kit["perUnit"] for kit in data["kits"] if kit["unit"]=="块"],[1,1])
        v["plates"][1]["edge"]=9
        v["plates"][1].update(front=86,rear=54)
        kits=work(self.sample(c))["kits"]
        self.assertEqual([kit["perUnit"] for kit in kits if kit["unit"]=="块"],[2])

    def test_hinge_flip_preserves_physical_offset(self):
        L,R=[work(self.sample(config(False,side=94),dict(fx.SPEC,hinge=h,width=600,depth=300))) for h in ("left","right")]
        self.assertEqual([k["plates"][0]["x"] for k in (L,R)],[307,307])
        self.assertEqual(L["holes"][0]["u"]-R["holes"][0]["u"],14)
        self.assertEqual(L["holes"][0]["v"],R["holes"][0]["v"])
        self.assertNotEqual(L["check"],R["check"])

    def test_reuse_bottom_pattern_without_bypassing_approval(self):
        s=self.sample(config())
        holes=[dict(h,id=f"H{i+1}") for i,h in enumerate(work(s)["holes"])]
        self.assertGreater(len(holes),2)
        group=entry.plan(s,s["structurePlan"],holes,None)
        self.assertFalse(group["holes"] or group["issues"])
        self.assertTrue(group["pending"])
        self.assertEqual(sum(len(v["reused"]) for v in group["plates"]),len(holes))

    def test_manual_and_imported_plate_ownership(self):
        s=self.sample(config())
        other=dict(id="H6001",face="bottom",type="circle",u=27,v=40,diameter=8)
        k=entry.plan(s,s["structurePlan"],[other],None)
        self.assertFalse(k["issues"])
        self.assertNotEqual(k["check"],work(s)["check"])
        self.assertNotIn("H6001",[h["id"] for h in k["holes"]])
        c=config()
        c["structure"]["entry"]["approved"]=k["check"]
        out=job(other)
        fixing.apply(out,s,c)
        self.assertEqual(out["parameters"]["holes"][0]["id"],"H6001")
        self.assertNotIn("H6001",out["parameters"]["fixingHoleIds"])
        for h in (dict(other,u=150,v=110),dict(id="H4",face="bottom",type="profile",u=174,v=120,width=14,height=18)):
            blocked=entry.plan(s,s["structurePlan"],[other,h],None)
            self.assertIn("已有孔"," ".join(blocked["issues"]))
            self.assertFalse(blocked["holes"] or blocked["marks"] or blocked["check"])
        off=job(other)
        fixing.apply(off,s,config(cut=False))
        self.assertEqual(off["parameters"]["holes"],[other])
        self.assertFalse(work(off)["pending"] or work(off)["marks"])

    def test_pending_cut_can_generate_solid_model_without_approval(self):
        import engineering_hole_checks as checks
        import ae_lockcuts
        c = config()
        source = self.sample(c)
        out = job()
        with checks.checking(source["spec"], {"holes":[]}, model=True):
            fixing.apply(out,source,c)
        self.assertTrue(work(out)["pending"])
        self.assertFalse(out["parameters"]["holes"])
        self.assertNotIn("approved", work(out)["config"])
        with self.assertRaises(Problem):
            ae_lockcuts.ensure_resolved(out)
        with self.assertRaises(Problem):
            fixing.apply(job(),source,c)

    def test_guards_and_revoked_approval(self):
        c=config()
        s=self.sample(c)
        with self.assertRaises(Problem):
            fixing.apply(job(),s)
        out=job()
        fixing.apply(out,s,initial=True)
        self.assertFalse(out["parameters"]["holes"])
        self.assertTrue(work(out)["pending"])
        c["structure"]["entry"]["approved"]=work(s)["check"]
        self.assertNotIn("approved",work(self.sample(c))["config"])
        for key in ("stock","resize","move","token"):
            raw=deepcopy(c)
            out=job()
            source=s
            if key=="stock":
                out["sheetStock"]={"bottom":{"thickness":2.5}}
            elif key=="resize":
                source=self.sample(c,dict(fx.DOUBLE,width=1200))
            elif key=="move":
                for p in raw["structure"]["entry"]["plates"]:
                    p["side"]+=5
            else:
                raw["structure"]["entry"]["approved"]="f"*64
            with self.subTest(key),self.assertRaises(Problem):
                fixing.apply(out,source,raw)

    def test_edge_seal_frame_and_interior_clearances(self):
        for changes,text in ((dict(front=25),"折边"),(dict(inner=3),"中缝"),(dict(lap=16),"密封带"),
                             (dict(boss=1),"板厚"),(dict(rear=130),"开口过小")):
            with self.subTest(changes):
                data=work(self.sample(config(**changes)))
                self.assertIn(text," ".join(data["issues"]))
                self.assertFalse(data["holes"] or data["marks"])
        s=self.sample(config(side=40,boss=100))
        fixture=dict(outfit=dict(parts=[dict(kind="base",height=100,points=[])]),
                     interior=dict(parts=[dict(name="安装条",bounds=[25,100,2,500,120,14])]))
        data=entry.plan(s,s["structurePlan"],[],fixture)
        for msg in ("安装条","底座翻边","凸台超出底座"):
            self.assertIn(msg," ".join(data["issues"]))
        self.assertFalse(data["check"] or data["holes"])

    def test_no_price_or_forged_geometry(self):
        c=config()["structure"]["entry"]
        for bad in (dict(c,price=1),dict(c,plates=[]),dict(c,cut="yes"),dict(c,approved=True),
                    dict(c,plates=[dict(c["plates"][0],edge=float("nan"))]),
                    dict(c,plates=[c["plates"][0],dict(c["plates"][0],side=90)])):
            with self.assertRaises(Problem):
                entry.options(bad)

    def test_engineering_revisions_do_not_reprice_original_lines(self):
        fields=dict(fx.DOUBLE,kind="cabinet",unit="台",quantity="1",material="SECC",doorHinge="")
        before=self.sheet()
        old=deepcopy(before)
        result=quote_bom.engineering_revision(self.lib.db,fx.COMPANY,"draft",fields,{"materialBom":before},
                                               [],"tech",None,fixing_settings=config())
        self.assertEqual(before,old)
        self.assertIsNone(result["total"])
        self.assertNotIn('"price":',json.dumps(quote_bom.for_technical(result)))
        self.assertEqual(result["events"][0]["label"],"底部进线")
        self.assertEqual(len(work(result)["holes"]),14)
