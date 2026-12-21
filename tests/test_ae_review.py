"""Cabinet integration tests. Use only temporary price catalogues and generated AE drafts."""
from copy import deepcopy
import unittest

import ae_controls as controls
import ae_crossbars as bars
import ae_fixings as fixing
import ae_panels as panels
import ae_structure as core
import test_ae_linkage as fx
import test_ae_lockcuts as models
import test_ae_panels as drawing
import test_ae_crossbars as cross
import test_ae_controls as devices
from workspace_common import Problem


class ReviewTests(unittest.TestCase):
    def setUp(self):
        fixture = cross.CrossbarTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        self.sheet = fixture.sheet
        with fixture.db:
            models.enable_models(fixture.db)

    def test_border_ranges_keep_selected_model_and_sheet_stock(self):
        for width,model in ((800,"AE-101"),(801,""),(999,""),(1000,"AE-202")):
            s = dict(fx.DOUBLE,width=width,height=550,depth=249)
            p = core.plan(self.sheet(spec=s),{},stock=dict(top=dict(thickness=1.8),door=dict(thickness=2.2)))
            self.assertEqual(p["sizing"]["model"],model)
            self.assertEqual(p["sizing"]["leaf"],[width/2-5,544])
            self.assertEqual(p["panel"],dict(top=1.8,bottom=1.5))
            for part in ("top","bottom"):
                self.assertEqual(p["sizing"][part],[width-3,227.4])
            self.assertEqual(p["gauge"],dict(door=2.2,mount=2))
            self.assertIn("分界待核"," ".join(p["sizing"]["notes"]))
        for depth,minimum in ((249,1.2),(250,1.5)):
            self.assertEqual(core.sizing(dict(fx.SPEC,width=600,height=600,depth=depth),1.2,{})["minimum"],minimum)

    def test_top_and_bottom_match_formed_drawing_dimensions(self):
        for spec, expected in (
            (dict(fx.SPEC, width=380, height=300, depth=210), [377,188.4]),
            (dict(fx.SPEC, hinge="left"), [597,228.4]),
            (dict(fx.SPEC, hinge="right"), [597,228.4]),
            (dict(fx.DOUBLE, height=800, depth=300), [997,278.4]),
        ):
            with self.subTest(spec=spec):
                dims = core.sizing(spec, 1.5, dict(top=1.5,bottom=1.5))
                self.assertEqual(dims["top"], expected)
                self.assertEqual(dims["bottom"], expected)
        thin = core.sizing(fx.SPEC, 1.2, dict(top=1.5,bottom=1.8))
        self.assertEqual(thin["top"], [597.6,228.7])
        self.assertEqual(thin["bottom"], thin["top"])

    def test_copy_support_counts_and_old_row_has_no_automatic_kits(self):
        settings={cross.A:[dict(lift=0,offset=0,support=38),dict(lift=110,offset=12,support=38)]}
        result=self.sheet(cross.add(cross.A,2),cross.set_rows(settings),spec=cross.SPEC,units=3)
        work=cross.layout(result)
        self.assertFalse(work["issues"])
        self.assertEqual(work["kits"][0]["perUnit"],4)
        self.assertEqual(fx.by_code(result,cross.A)["total"],"93.0000")
        self.assertIsNone(result["total"])
        self.assertFalse(result["fixingPlan"]["holes"])
        for row in work["parts"]:
            self.assertEqual(len(row["supports"]),2)
            for x,y,z in row["points"]:
                self.assertTrue(any(a<=x<=b and u==y and v<=z<=w for a,u,v,b,_,w in row["supports"]))
        before=self.sheet(cross.add(cross.A,2),spec=cross.SPEC)
        self.assertNotIn("kits",cross.layout(before))
        self.assertFalse(any("supports" in p for p in cross.layout(before)["parts"]))

    def test_support_reach_controls_and_invalid_values(self):
        seats=bars.arrange([dict(id="1",code=bars.BRACKET,perUnit=1)],cross.SPEC,
                           {bars.BRACKET:[dict(lift=0,offset=20,support=90)]},{},1.5,{})
        self.assertIn("进深",str(seats["issues"]))
        for x in (True,-1,"32",5,121):
            with self.assertRaises(Problem):
                bars.options({cross.B:[dict(lift=0,offset=0,support=x)]})

    def test_supports_reserve_side_clearance_against_manual_and_vent_cuts(self):
        raw={cross.B:[dict(lift=0,offset=0,support=30)]}
        cmd=cross.set_rows(raw)
        s=self.sheet(cross.add(cross.B),cmd,spec=cross.SPEC)
        manual=[dict(id="H1",face="left",u=116,v=400,type="circle",diameter=8)]
        layout=fixing.plan(s,manual)
        self.assertIn("横装侧支承与孔 H1",str(layout["issues"]))
        cfg=cmd["settings"]["fixing"]
        cfg["structure"]=drawing.config("stock",[drawing.vent(0,"left")])["structure"]
        s=self.sheet(cross.add(cross.B),cmd,spec=cross.SPEC)
        self.assertIn("横装侧支承",str(drawing.work(s)["issues"]))

    def test_ms830_has_own_rods_and_drills_only_drawing_holes(self):
        drive=deepcopy(panels.RULE["transmission"])
        cmd=drawing.choose("MS830",edge=36,drive=drive)
        for h in (800,1100):
            spec=dict(fx.DOUBLE,height=h)
            s=self.sheet(cmd,spec=spec)
            work=drawing.work(s)
            self.assertFalse(work["issues"])
            self.assertEqual(work["pending"],["MS830"])
            self.assertEqual(len(work["holes"]),4)
            self.assertEqual(work["drive"]["upper"]["length"],(h-6)/2-52)
            self.assertEqual(work["drive"]["lower"]["length"],(h-6)/2-116)
            self.assertEqual(work["drive"]["u"],459)
            self.assertNotIn(fx.SHORT,{r["code"] for r in s["rows"]})
            self.assertNotIn(fx.LONG,{r["code"] for r in s["rows"]})
            self.assertIsNone(s["total"])
            with self.assertRaises(Problem):
                fixing.apply(drawing.job(),s)
            approved=deepcopy(s["fixingPlan"]["settings"] if s.get("fixingPlan") else s["linkage"]["settings"]["fixing"])
            cfg=approved["structure"]["panels"]
            cfg["approved"]=work["check"]
            out=drawing.job()
            fixing.apply(out,s,approved)
            self.assertEqual(len(out["parameters"]["holes"]),4)
            cfg["lock"]["drive"]["guide"]+=2
            with self.assertRaises(Problem):
                fixing.apply(drawing.job(),s,approved)
        self.assertNotIn("drive",drawing.work(self.sheet(drawing.choose("MS830",edge=36))))

    def test_drive_only_on_correct_series_and_clearance_to_other_groups(self):
        d=panels.RULE["transmission"]
        for k,opt in [("MS813",d),("MS830",dict(d,stroke=0)),("MS830",dict(d,lower=True))]:
            with self.assertRaises(Problem):
                panels.options(drawing.config(k,drive=opt)["structure"]["panels"])
        msg=drawing.work(self.sheet(drawing.choose("MS830",edge=36,drive=dict(d,guide=24,stroke=22))))["issues"]
        self.assertIn("导向座",str(msg))
        s=self.sheet(drawing.choose("MS830",[drawing.vent(0,"door_right",x=84,z=75)],edge=90,drive=d))
        self.assertIn("MS830 传动重叠",str(drawing.work(s)["issues"]))

    def test_controls_change_contact_without_creating_new_machining(self):
        cfg=devices.config(light={"clip":190,"drop":6},roller=8,saddle=26,pad=1,press=0)
        sample=self.sheet(fx.step(fixing=cfg))
        work=devices.work(sample)
        self.assertFalse(work["issues"])
        self.assertEqual(len(work["seats"]),7)
        self.assertEqual(len(work["marks"]),6)
        self.assertEqual(len(drawing.work(sample)["holes"]),0)
        self.assertTrue(all("price" not in row for row in work["kits"]))
        new=deepcopy(cfg)
        new["structure"]["controls"]["leaves"][0].update(pad=6)
        new["structure"]["controls"]["light"].update(clip=500)
        changed=devices.work(self.sheet(fx.step(fixing=new)))
        self.assertNotEqual(work["check"],changed["check"])
        self.assertIn("压入过量",str(changed["issues"]))
        self.assertIn("灯夹间距",str(changed["issues"]))
        with self.assertRaises(Problem):
            controls.options(devices.config(roller=50)["structure"]["controls"])
