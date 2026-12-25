"""AE door control examples use temporary catalogs, never real drawing requests."""
from copy import deepcopy
import json
import unittest

import ae_controls as ctl
import ae_fixings as fixing
import ae_rails
import ae_structure as structure
import quote_bom
import test_ae_linkage as fx
import test_ae_lockcuts as examples
from test_ae_panels import job
from workspace_common import Problem


def config(single=False,mark=True,light=None,**extra):
    leaf={**ctl.PROFILE["leaf"],"stop":True,"lift":True,"sensor":True,**extra}
    lights={**ctl.PROFILE["light"],"enabled":True,**(light or {})}
    devices=dict(leaves=[dict(leaf) for _ in range(1 if single else 2)],light=lights,mark=mark)
    return dict(fixing.DEFAULT,structure=dict(structure.DEFAULT,controls=devices))


def work(sheet):
    return sheet["structurePlan"]["controls"]


class ControlsTests(unittest.TestCase):
    def setUp(self):
        self.lib=fx.LinkageTests()
        self.addCleanup(self.lib.doCleanups)
        self.lib.setUp()
        self.sheet=self.lib.sheet
        with self.lib.db:
            examples.enable_models(self.lib.db)

    def sample(self,spec=fx.DOUBLE,**kwargs):
        c=config(single=spec["model"]=="AE-101",**kwargs)
        return self.sheet(dict(fx.step(fixing=c),id=spec["model"]),spec=spec)

    def test_ts015_selection_limits_and_linkage(self):
        self.assertFalse(ctl.lift_available(dict(width=799,height=1199)))
        for spec,count in ((dict(fx.SPEC,width=600,height=800,hinge="left"),1),
                           (dict(fx.SPEC,width=800,height=800,hinge="left"),1),
                           (dict(fx.SPEC,width=600,height=1200,hinge="right"),1),
                           (dict(fx.DOUBLE,width=1000,height=800),2)):
            self.assertEqual(ctl.lift_available(spec), spec["width"]>=800 or spec["height"]>=1200)
            sheet=self.sample(spec,sensor=False,lift=False,stop=False,light={"enabled":False})
            sheet["liftRule"]=ctl.LIFT
            core=sheet["structurePlan"]
            cfg=core["config"]["controls"]
            for q in cfg["leaves"]:
                q.update(lift=True,liftR1=True,rise=63.5,liftX=112.5,gap=0,compact=False)
            result=ctl.plan(sheet,core,[],[],[])
            self.assertEqual([k["perUnit"] for k in result["kits"] if k["name"]==ctl.LIFT["name"]],[count])
            self.assertFalse(any("需柜宽" in x for x in result["issues"]))
            for k in ("stud","sleeve","nut"):
                self.assertEqual([v["perUnit"] for v in result["kits"] if v["name"]==ctl.LIFT["hardware"][k]],[2*count])
            self.assertEqual((ctl.LIFT["pitch"],ctl.LIFT["bore"],ctl.LIFT["slot"]),(50,7,14))
            self.assertTrue(any("TS015" in x and "待核" in x for x in result["notes"]))
            for prop,bad in (("lift",False),("compact",True),("rise",60),("roller",30)):
                with self.assertRaises(Problem):
                    ctl.options(dict(cfg,leaves=[dict(q,**{prop:bad}) for q in cfg["leaves"]]))
            del sheet["liftRule"]
            with self.assertRaises(Problem):
                ctl.plan(sheet,core,[],[],[])

    def test_2519_reference_slot_and_side_offset(self):
        cfg=config(single=True,stopR1=True,pinStop=True,low=False,**ctl.stay_coordinates(ctl.STAY))
        raw=cfg["structure"]["controls"]
        q=ctl.options(raw)["leaves"][0]
        self.assertAlmostEqual(q["seat"]+9.05,150.6)
        self.assertEqual(ctl.reach(q,2,7.90),90)
        self.assertAlmostEqual(ctl.arm(q,2,90,7.90),133.97,places=2)
        self.assertFalse(ctl.sweep(q,2,90,495,250,1.5,[],(9.05,7.90)))
        self.assertIn("占位",ctl.sweep(q,2,90,495,250,1.5,[("占位",152,24,180,220)],(9.05,7.90)))
        for k,value in (("angle",110),("seat",150.6),("pinStop",False),("low",True)):
            with self.assertRaises(Problem):
                ctl.options(dict(raw,leaves=[dict(q,**{k:value})]))

    def test_2519_inner_door_reuses_one_low_guide_and_checks_the_moving_clevis(self):
        for hand in ("left", "right"):
            spec = dict(fx.SPEC, width=600, height=800, depth=250, hinge=hand)
            sheet = self.sample(spec, sensor=False, lift=False, light={"enabled": False})
            sheet["stayRule"] = ctl.STAY
            sheet["hingePlan"] = {"axis": {"edge": 9.05, "front": 7.9, "previewLimit": 90}}
            core = sheet["structurePlan"]
            core["config"]["controls"]["leaves"][0].update(
                stopR1=True, pinStop=True, low=False, **ctl.stay_coordinates(ctl.STAY))
            core["panels"]["brace"]["inset"] = ctl.STAY["braceInset"]
            original = deepcopy(core["config"]["controls"])
            self.assertNotIn("innerGuide", ctl.plan(sheet, core, [], [], []))
            def trial(side):
                sheet.setdefault("fixingPlan", {})["innerDoor"] = dict(
                    complete=True, fits=True, postRule={"revision": 1},
                    pivot=[35 if side == "left" else 565, 87],
                    parts=[dict(kind="leaf", hand=side, bounds=[30,80,30,570,95,770])])
                return ctl.plan(sheet, core, [], [], [])
            allowed = trial("right" if hand == "left" else "left")
            self.assertEqual(allowed["issues"], [])
            self.assertEqual(allowed["sequence"]["outer"], 90)
            self.assertEqual(allowed["innerGuide"], ctl.INNER_GUIDE)
            self.assertEqual([(k["name"], k["perUnit"]) for k in allowed["kits"]],
                             [(ctl.INNER_GUIDE["link"], 1), (ctl.INNER_GUIDE["name"], 1)])
            blocked = trial(hand)["sequence"]
            self.assertIn("限位器门座", blocked["issue"])
            # Real tapered V2 clevis still blocks a same-hand leaf.
            self.assertEqual(blocked["blockedAt"], 85)
            self.assertEqual(original, core["config"]["controls"])
            core["config"]["controls"]["leaves"][0].update(stopTop=True,stopBottom=True)
            both = trial("right" if hand == "left" else "left")
            self.assertEqual(both["issues"], [])
            self.assertEqual([k["perUnit"] for k in both["kits"]], [2,2])
            self.assertEqual([p["bounds"][2] for p in both["seats"]], [773.2,1.5])

    def test_2519_independent_endpoints_and_lifter(self):
        for spec in (dict(fx.SPEC, width=800, height=800, hinge="left"),
                     dict(fx.SPEC, width=600, height=1200, hinge="right"),
                     dict(fx.DOUBLE, width=1000, height=800)):
            sheet=self.sample(spec,sensor=False,lift=False,stop=False,light={"enabled":False})
            sheet.update(stayRule=ctl.STAY,liftRule=ctl.LIFT,
                         hingePlan={"axis":{"edge":9.05,"front":7.9,"previewLimit":90}})
            core=sheet["structurePlan"]
            core["panels"]["brace"]["inset"]=ctl.STAY["braceInset"]
            opts=core["config"]["controls"]
            for q in opts["leaves"]:
                q.update(stop=True,stopTop=True,stopBottom=True,stopR1=True,pinStop=True,
                         lift=True,liftR1=True,liftX=112.5,rise=63.5,gap=0,**ctl.stay_coordinates(ctl.STAY))
            size=len(opts["leaves"])
            for upper,lower in ((True,True),(False,True),(True,False),(False,False),(True,True)):
                enabled=upper or lower
                coords=ctl.stay_coordinates(ctl.STAY)
                if not enabled:
                    coords={k:ctl.PROFILE["leaf"][k] for k in coords}
                opts["leaves"][0].update(stopTop=upper,stopBottom=lower,stop=enabled,
                                         stopR1=enabled,pinStop=enabled,**coords)
                self.assertEqual(ctl.options(opts),opts)
                data=ctl.plan(sheet,core,[],[],[])
                self.assertEqual(data["issues"],[])
                n=2*(size-1)+upper+lower
                self.assertEqual(len(data["seats"]),n)
                without_brace = dict(core, panels=dict(core["panels"], brace=dict(core["panels"]["brace"], perUnit=0)))
                uncovered = ctl.plan(sheet, without_brace, [], [], [])
                self.assertEqual(any("门限位器需要弯角件" in msg for msg in uncovered["issues"]), bool(n))
                self.assertEqual(sum(k["perUnit"] for k in data["kits"] if k["name"]==ctl.STAY["name"]),n)
                self.assertEqual(sum(k["perUnit"] for k in data["kits"] if k["name"]==ctl.LIFT["name"]),size)
                self.assertEqual(sum(p["bounds"][2]<50 for p in data["seats"]),size-1+lower)
                self.assertEqual([v["limit"] for v in data["leaves"]][1:],[90]*(size-1))
            sheet["stayRule"]=ctl.LEGACY_STAY
            with self.assertRaises(Problem):
                ctl.plan(sheet,core,[],[],[])
            for q in opts["leaves"]:
                del q["stopTop"],q["stopBottom"]
            self.assertEqual(len(ctl.plan(sheet,core,[],[],[])["seats"]),size)

    def test_2519_tapered_seat_clears_wide_opposite_inner_leaf(self):
        # The old bounding box reported contact at 7 degrees on the 800 mm cabinet.
        spec=dict(fx.SPEC,width=800,height=800,depth=250,hinge="left")
        sheet=self.sample(spec,sensor=False,lift=False,stop=False,light={"enabled":False})
        sheet.update(stayRule=ctl.STAY,liftRule=ctl.LIFT,
                     hingePlan={"axis":{"edge":9.05,"front":7.9,"previewLimit":90}})
        core=sheet["structurePlan"]
        core["panels"]["brace"]["inset"]=ctl.STAY["braceInset"]
        q=core["config"]["controls"]["leaves"][0]
        q.update(stop=True,stopTop=True,stopBottom=True,stopR1=True,pinStop=True,
                 lift=True,liftR1=True,liftX=112.5,rise=63.5,gap=0,**ctl.stay_coordinates(ctl.STAY))
        sheet.setdefault("fixingPlan",{})["innerDoor"]=dict(complete=True,fits=True,postRule={"revision":1},
            pivot=[765,87],parts=[dict(kind="leaf",hand="right",bounds=[30,80,30,770,95,770])])
        data=ctl.plan(sheet,core,[],[],[])
        self.assertEqual(data["issues"],[])
        self.assertEqual(data["sequence"],dict(outer=90,minimum=89.5,inner=90,gap=3,issue=""))

    def test_2519_lower_fold_is_checked_only_when_mounted(self):
        leaf=dict(stop=True,stopR1=True,stopTop=False,stopBottom=True,**ctl.stay_coordinates(ctl.STAY))
        request=dict(structurePlan=dict(controls=dict(config=dict(leaves=[leaf])),panel=dict(top=1.5,bottom=1.5)))
        bottom=dict(id="bottom",vertices=[22,11,22,578,21.5,20])
        model=dict(parts=[bottom],dimensions=dict(height=800))
        ctl.verify_stay_header(model,request)
        bottom["vertices"].extend([22,11,24])
        with self.assertRaisesRegex(ctl.StayInterference,"下框折边"):
            ctl.verify_stay_header(model,request)
        leaf.update(stopTop=True,stopBottom=False)
        model["parts"].append(dict(id="top",vertices=[[22,11,778],[578,21.5,780]]))
        ctl.verify_stay_header(model,request)

    def test_2519_generated_header_checks_real_fold_and_seat(self):
        leaf = dict(stop=True, stopR1=True, **ctl.stay_coordinates(ctl.STAY))
        for count in (1, 2):
            core = dict(controls=dict(config=dict(leaves=[leaf]*count)), panel=dict(top=1.5))
            request = dict(structurePlan=core)
            top = dict(id="top", vertices=[[22, 11, 778], [578, 21.5, 780]])
            cabinet = dict(parts=[top], dimensions=dict(height=800))
            ctl.verify_stay_header(cabinet, request)
            for bad, reason in (([22, 11, 769.5], "上框折边"), ([150, 22, 793], "上座")):
                top["vertices"].append(bad)
                with self.assertRaisesRegex(ctl.StayInterference, reason):
                    ctl.verify_stay_header(cabinet, request)
                top["vertices"].pop()
            with self.assertRaisesRegex(ctl.StayInterference, "缺少顶板"):
                ctl.verify_stay_header(dict(parts=[]), request)
        ctl.verify_stay_header(dict(parts=[]), {})
        self.assertFalse(ctl.header_issue(False, 1.5, leaf))
        self.assertIn("上座", ctl.header_issue(False, 2, leaf))
        self.assertIn("折边", ctl.header_issue(False, 1.5, dict(leaf, down=24)))

    def test_clear_at_rest_does_not_imply_clear_swing(self):
        part=dict(kind="leaf",hand="left",bounds=[30,100,30,770,115,1170])
        door=dict(complete=True,fits=True,pivot=[35,100],parts=[part])
        switch=dict(name="行程开关",bounds=[125.5,39.8,1134.5,186.5,93.8,1198.5])
        self.assertIn("2.5°",ctl.inner_sweep(door,[switch]))
        self.assertFalse(ctl.inner_sweep(door,[dict(name="灯",bounds=[235,224,1145,565,256,1198])]))

    def test_compact_trial_shoe_does_not_copy_original_kit_or_add_bores(self):
        old = work(self.sample(fx.SPEC))
        trial = work(self.sample(fx.SPEC,compact=True))
        def height(w):
            return next(s["bounds"][5] for s in w["seats"] if "提升座" in s["name"])
        self.assertEqual((height(old),height(trial)),(53,27))
        self.assertEqual(trial["marks"],old["marks"])
        self.assertEqual(trial["pilots"],old["pilots"])
        names = [v["name"] for v in trial["kits"]]
        self.assertIn("低矮提升座（试装待核价）",names)
        self.assertNotIn("提升斜座（试装）",names)
        with self.assertRaises(Problem):
            ctl.options(config(single=True,compact="yes")["structure"]["controls"])

    def test_inner_guides_keep_original_angle_and_separate_weld_points(self):
        spec=dict(fx.SPEC,width=800,height=1200,depth=400,hinge="left")
        sheet=self.sample(spec,low=True,fit="bridge",sense=234,lift=False)
        core=sheet["structurePlan"]
        fixture=sheet.setdefault("fixingPlan",{})
        fixture["innerDoor"]=dict(fits=True,complete=True,pivot=[35,80],parts=[
            dict(kind="leaf",hand="left",bounds=[30,80,30,770,95,1170])])
        def run(**patch):
            changed=deepcopy(core)
            changed["config"]["controls"]["leaves"][0].update(patch)
            return ctl.plan(sheet,changed,[],[],[])
        # The 90° trial must not offer the 93°+ sequence of the old axis.
        trial=run()
        self.assertEqual(trial["sequence"]["outer"],90)
        self.assertIsNone(trial["sequence"]["minimum"])
        self.assertIn("受阻", trial["sequence"]["issue"])
        self.assertEqual(trial["issues"], [trial["sequence"]["issue"]])
        self.assertFalse(trial["check"])
        # Keep the original assertions for existing jobs with no stored axis.
        sheet["hingePlan"].pop("axis")
        ok=run()
        self.assertFalse(ok["issues"])
        self.assertEqual((ok["sequence"]["minimum"],ok["sequence"]["outer"]),(93,110))
        self.assertEqual(len(ok["pilots"]),3)
        self.assertTrue(all(m["owner"]=="灯支架" for m in ok["marks"]))
        self.assertTrue(any("低矮" in r["name"] for r in ok["kits"]))
        self.assertFalse(any("JP." in r["name"] for r in ok["kits"]))
        for patch in (dict(angle=90),dict(guideDrop=28),dict(sense=156),dict(press=.2),dict(fit="jp")):
            bad=run(**patch)
            self.assertTrue(bad["issues"],patch)
            self.assertFalse(bad["check"])

    def test_pocket_rotates_with_outer_leaf_and_blocks_starting_angle(self):
        door=dict(fits=True,complete=True,pivot=[35,80],parts=[
            dict(kind="leaf",hand="left",bounds=[30,80,30,770,95,1170])])
        spec=dict(fx.SPEC,width=800,height=1200,depth=400,hinge="left")
        q=dict(ctl.PROFILE["leaf"],stop=True,angle=110,low=True)
        def trial(depth):
            return ctl.motion.sequence(door,spec,2,q,110,ctl.joint,[(100,400,100,400,depth,"资料盒")])
        self.assertIn("资料盒",trial(78)["issue"])
        self.assertGreaterEqual(trial(30)["minimum"],93)

    def test_fixed_switch_stays_put_when_inner_recess_changes(self):
        def at(depth, pinned):
            part = dict(kind="leaf", hand="left", bounds=[30,depth,30,770,depth+15,1170])
            inner = dict(pivot=[35,depth], parts=[part])
            return ctl.motion.bridge(inner, dict(press=2, pinSwitch=pinned, fixedStroke=100), 2)
        self.assertEqual(at(80, True), at(120, True))
        self.assertEqual(at(120, False)[1] - at(80, False)[1], 40)

    def test_trial_fixture_validation(self):
        for args in (dict(fit="fake"),dict(guideDrop=32),dict(low=1),dict(offsetY=-5),dict(pinSwitch="yes")):
            with self.assertRaises(Problem):
                ctl.options(config(True,**args)["structure"]["controls"])
        with self.assertRaises(Problem):
            self.sample(low=True)

    def test_price_control_seats_and_dependent_kits(self):
        for spec,n in ((dict(fx.SPEC,hinge="left"),1),(dict(fx.SPEC,hinge="right"),1),(dict(fx.DOUBLE,width=1000,depth=300),2)):
            result=work(self.sample(spec,stop=False,lift=False,light=dict(enabled=n==2,original=True)))
            self.assertEqual(result["issues"],[])
            counts={r["code"]:r["perUnit"] for r in result["kits"] if "code" in r}
            expected={ctl.CATALOG["sensor"]:n,ctl.CATALOG["bracket"]:n}
            seats={(role,i) for role in ("sensor","bracket") for i in range(n)}
            if n==2:
                expected.update({ctl.CATALOG["lamp"]:1,ctl.LAMP:1})
                seats.update({("lamp",0),("holder",0)})
            self.assertEqual(counts,expected)
            self.assertEqual(ctl.catalog_uses(result["config"]),seats)

    def test_lamp_with_switch_keeps_the_original_setting(self):
        for depth,sensor,at in ((250,True,65),(250,False,60),(300,True,60)):
            sheet=self.sample(dict(fx.DOUBLE,width=1000,depth=depth),stop=False,lift=False,
                              sensor=sensor,light=dict(original=True,at=60))
            self.assertEqual(sheet["structurePlan"]["config"]["controls"]["light"]["at"],60)
            self.assertEqual(work(sheet)["config"]["light"]["at"],at)
            self.assertEqual(work(sheet)["support"]["y"],depth*at/100)
            self.assertEqual(work(sheet)["issues"],[])
        paired=self.sample(dict(fx.DOUBLE,width=1000,depth=250),stop=False,lift=False,
                           light=dict(original=True,mount="rail"))
        self.assertEqual(work(paired)["support"]["y"],162.5)
        self.assertEqual(work(paired)["issues"],[])

    def test_only_an_actual_ms813_sweep_into_a_top_rail_switches_the_lamp(self):
        light=dict(enabled=True,mount="rail")
        lock=dict(kind="MS813",hand="right",frame="top",x=55,y=739,rule=dict(turn=0))
        rail=dict(code="FJ.AE.KZG.277",position=dict(face="top"),
                  bounds=[572.5,21.5,767.86,607.5,298.5,798.5])
        sheet=dict(spec=dict(model="AE-202",width=1000),lockPlan=[lock],
                   structurePlan=dict(wrap=1.5,config=dict(controls=dict(light=light))),
                   fixingPlan=dict(interior=dict(parts=[rail])))
        self.assertTrue(ae_rails.lamp_tongue_contact(sheet))
        for item,key,value in ((light,"enabled",False),(light,"mount","weld"),(lock,"kind","MS821"),
                               (lock,"y",660),(lock,"x",160),(rail["position"],"face","left")):
            original=item[key]
            item[key]=value
            self.assertFalse(ae_rails.lamp_tongue_contact(sheet),key)
            item[key]=original

    def test_kits_do_not_borrow_prices_or_mutate_the_catalog(self):
        before=self.sheet(units=3)
        cmd=fx.step(fixing=config())
        s=self.sheet(cmd,units=3)
        self.assertEqual(s["warnings"],[])
        self.assertEqual([(x["code"],x["price"],x["total"]) for x in s["rows"]],
                         [(x["code"],x["price"],x["total"]) for x in before["rows"]])
        self.assertIsNone(s["total"])
        kits=work(s)["kits"]
        for item in kits:
            fields = {"name", "perUnit", "unit"}
            if item["name"] in ctl.CONTROL_KITS:
                self.assertEqual((item["code"], item["modelVersion"]), (ctl.CONTROL_KITS[item["name"]], 1))
                fields.update(("code", "modelVersion"))
            self.assertEqual(set(item), fields)
        self.assertEqual(next(v["perUnit"] for v in kits if "种焊" in v["name"]),6)
        self.assertEqual(next(v["perUnit"] for v in kits if "短灯" in v["name"]),1)
        self.assertEqual(next(v["perUnit"] for v in kits if "2519" in v["name"]),2)
        self.assertNotIn("controls",before["structurePlan"])
        again=self.sheet(cmd,fx.step(fixing=fixing.DEFAULT),units=3)
        self.assertNotIn("controls",again["structurePlan"])
        self.assertEqual(again["total"],before["total"])
        self.assertEqual(again["lockPlan"],before["lockPlan"])

    def test_single_mirror_double_independence_and_resize(self):
        L,R=[work(self.sample(dict(fx.SPEC,hinge=h))) for h in ("left","right")]
        self.assertEqual([L["issues"],R["issues"]],[[],[]])
        self.assertEqual([m["u"] for m in L["marks"][:2]],list(reversed([m["u"] for m in R["marks"][:2]])))
        self.assertEqual(len(R["marks"]),4)
        cfg=config()
        cfg["structure"]["controls"]["leaves"][1].update(sensor=False,angle=90)
        step=fx.step(fixing=cfg)
        a,b=(work(self.sheet(step,spec=dict(fx.DOUBLE,width=w,depth=d))) for w,d in ((1000,250),(1200,350)))
        self.assertEqual((len(a["marks"]),len(b["marks"])),(4,4))
        self.assertEqual(b["marks"][0]["x"]-a["marks"][0]["x"],200)
        self.assertEqual(b["support"],dict(x=600,y=210,reuse=False))
        self.assertEqual([v["angle"] for v in b["config"]["leaves"]],[110,90])
        self.assertNotEqual(b["check"],a["check"])

    def test_travel_sweep_and_contact_guard(self):
        for args,msg in ((dict(angle=120),"行程不足"),(dict(down=60),"摆动"),(dict(gap=5),"未搭接"),
                         (dict(press=.5),"未触发"),(dict(press=5),"压入过量"),(dict(liftX=38),"锁"),(dict(liftX=66),"弯角件"),
                         (dict(sense=86),"支座"),(dict(seat=34),"超出柜内")):
            with self.subTest(args):
                s=self.sample(**args)
                self.assertIn(msg," ".join(work(s)["issues"]))
                with self.assertRaises(Problem):
                    fixing.apply(job(),s)
        for leaf in work(self.sample())["leaves"]:
            self.assertTrue(110<leaf["limit"]<120)

    def test_support_and_reference_length(self):
        raw=work(self.sample(fx.SPEC,light=dict(original=True)))
        self.assertIn("净空"," ".join(raw["issues"]))
        for mode in ("rail","strip"):
            p=work(self.sample(light=dict(mount=mode),sensor=False))
            self.assertFalse(p["marks"] or p["pending"] or p["issues"])
            self.assertFalse(any("种焊" in x["name"] for x in p["kits"]))
        pair=work(self.sample(fx.SPEC,light=dict(mount="rail")))
        self.assertEqual([v["length"] for v in pair["support"]["rails"]],[227,227])
        self.assertEqual(pair["issues"],[])
        shifted=work(self.sample(fx.SPEC,light=dict(mount="rail",offset=-55)))
        self.assertIn("扩展轨与门板行程开关重叠"," ".join(shifted["issues"]))
        shallow=work(self.sample(dict(fx.SPEC,depth=220),light=dict(mount="rail")))
        self.assertIn("无 D−23 标准扩展轨"," ".join(shallow["issues"]))
        p=work(self.sample(light=dict(offset=25,length=428)))
        self.assertEqual(p["support"]["x"],525)
        self.assertIn("428"," ".join(x["name"] for x in p["kits"]))

    def test_weld_review_is_bound_to_current_geometry_and_never_drills(self):
        s=self.sample()
        cfg=config()
        p=cfg["structure"]["controls"]
        first=job()
        fixing.apply(first,s,initial=True)
        self.assertNotIn("topMarks",first["parameters"]["structureMachining"])
        with self.assertRaises(Problem):
            fixing.apply(job(),s)
        p["approved"]=work(s)["check"]
        self.assertNotIn("approved",work(self.sheet(fx.step(fixing=cfg)))["config"])
        r=job()
        fixing.apply(r,s,deepcopy(cfg))
        self.assertEqual(r["parameters"]["holes"],[])
        self.assertEqual(r["parameters"]["structureMachining"]["topMarks"],[[m["u"],m["v"]] for m in work(s)["marks"]])
        for key in ("stock","move","tamper","top"):
            with self.subTest(key=key),self.assertRaises(Problem):
                task=job()
                payload=deepcopy(cfg)
                local=payload["structure"]["controls"]
                if key=="stock":
                    task["sheetStock"]={"door":{"thickness":2.5}}
                elif key=="move":
                    local["leaves"][1]["sense"]+=10
                elif key=="tamper":
                    local["approved"]="f"*64
                else:
                    m=work(s)["marks"][0]
                    task=job(dict(face="top",id="H1001",u=m["u"],v=m["v"],type="circle",diameter=6))
                fixing.apply(task,s,payload)
        off=job()
        fixing.apply(off,s,config(mark=False))
        self.assertNotIn("topMarks",off["parameters"]["structureMachining"])
        self.assertFalse(any("种焊" in k["name"] for k in off["structurePlan"]["controls"]["kits"]))

    def test_forged_prices_and_invalid_payloads_rejected(self):
        c=config()["structure"]["controls"]
        for bad in (dict(c,price=9),dict(c,light=dict(c["light"],mount="floor")),
                    dict(c,mark=1),dict(c,leaves=[]),dict(c,approved=True),
                    dict(c,leaves=[dict(c["leaves"][0],pivot=float("nan"))])):
            with self.assertRaises(Problem):
                ctl.options(bad)
        with self.assertRaises(Problem):
            self.sheet(fx.step(fixing=config(single=True)))

    def test_technical_revision_preserves_existing_lines(self):
        fields=dict(fx.DOUBLE,kind="cabinet",unit="台",quantity="1",material="SECC",doorHinge="")
        before=self.sheet()
        old=deepcopy(before)
        result=quote_bom.engineering_revision(self.lib.db,fx.COMPANY,"draft",fields,{"materialBom":before},
                                              [],"tech",None,fixing_settings=config())
        self.assertEqual(before,old)
        self.assertIsNone(result["total"])
        self.assertNotIn('"price":',json.dumps(quote_bom.for_technical(result)))
        self.assertEqual(len(work(result)["marks"]),6)
