"""Only isolated catalogs. A generated hole group is never a machining approval."""
import json
import unittest

import ae_linkage
import mount_profiles as profiles
import mount_surfaces
import test_mount_parameters as canopy
import test_mount_supports as fixture
from test_mount_reviews import COMPANY, LEFT, RIGHT, reviews, editions
from workspace_common import Problem


def hole(**change):
    return dict(dict(type="circle",width=6,height=6,x=0,y=0,across="center",vertical="center",
                     nx=2,ny=1,dx=50,dy=0,points=[]),**change)


class ProfileTests(unittest.TestCase):
    def setUp(self):
        f=self.fx=fixture.SupportTests()
        self.addCleanup(f.doCleanups)
        f.setUp()
        self.db=f.db
        item=dict(code="SCREW",modelCode="SCREW",name="pin",category="test",specification="test",unit="件",
                  measure="piece",selectable=True,version=None)
        with self.db:
            self.db.execute("insert into price_catalog values(?,?,?,?,?,?,?,?,?)",
                            (COMPANY,"pin","auxiliary",json.dumps(item),"0.5","参考价","",1,0))
            self.db.execute("insert into material_assignments values(?,?,NULL,?,1)",(COMPANY,"pin",'["AE"]'))
        req=f.request()
        self.release=f.save(req)
        self.sample=req["dims"]
        self.rule=dict(sizes=[dict(axis=0,source="width",value=-330,ends=20,step=None)],
                       links=[dict(id="pin",mode="fastener",qty=1,version=None)],holes=[hole()])
        self.p=dict(f.source.request("box",LEFT),operation="profile",dims=self.sample,
                    samples=[self.sample,dict(width=700,height=900,depth=400)],profile=self.rule)

    def test_steps_quantity_save_and_replay(self):
        self.rule["sizes"][0]["step"]=dict(by="width",cut=650,value=-300)
        result=self.fx.trial(self.p)
        group=result["profileCheck"]
        self.assertEqual([r["issues"] for r in group["results"]],[[]]*4)
        self.assertEqual([r["instances"][0]["spans"][0] for r in group["results"]],[270,400,319,350])
        pin=next(r for r in result["rows"] if r["id"]=="pin")
        self.assertEqual(pin["perUnit"],2)
        self.assertEqual(pin["companions"],[dict(id="box",count=2)])
        with self.assertRaises(Problem):
            self.fx.save(dict(self.p,token="old"))
        saved=self.fx.save(dict(self.p,token=group["token"]))
        self.assertEqual(saved["state"],"pending")
        self.assertEqual(saved["edition"]["profile"],self.rule)
        self.assertEqual(saved["edition"]["placement"],self.release["edition"]["placement"])
        new=self.fx.trial(dict(self.fx.source.request("box",LEFT),dims=self.sample))
        self.assertEqual(next(r["perUnit"] for r in new["rows"] if r["id"]=="pin"),2)
        with self.assertRaises(Problem):
            mount_surfaces.guard_machining(new)
        old=reviews.build(self.db,COMPANY,"box",LEFT,self.sample,self.release["edition"])
        self.assertNotIn("pin",[r["id"] for r in old["rows"]])
        self.assertNotIn("active",reviews.index(self.db,COMPANY)["box"][RIGHT])
        with self.assertRaises(Problem):
            self.fx.save(dict(self.p,token=group["token"]))

    def test_invalid_and_intersecting_groups(self):
        for h in (hole(type="polygon",points=[[0,0],[3,4],[0,4],[2,0]]),hole(nx=65),hole(dx=0)):
            with self.assertRaises(Problem):
                profiles.validate(dict(self.rule,holes=[h]))
        for h in (hole(x=600),hole(dx=2)):
            self.rule["holes"]=[h]
            group=self.fx.trial(self.p)["profileCheck"]
            self.assertTrue(group["results"][0]["issues"])
            with self.assertRaises(Problem):
                self.fx.save(dict(self.p,token=group["token"]))
        self.assertEqual(reviews.index(self.db,COMPANY)["box"][LEFT]["revision"],self.release["revision"])

    def test_issue_cannot_supply_new_work_or_destroy_history(self):
        key=editions.key_of(LEFT,"box")
        policy=editions.current(self.db,COMPANY)
        self.assertEqual(policy[key],self.release["revision"])
        with self.db:
            self.db.execute("begin")
            ae_linkage.save(self.db,COMPANY,dict(action="linkage",model="AE-101",revision=0,
                            settings=dict(sealX=1)),"tester","now")
        self.assertEqual(editions.current(self.db,COMPANY)[key],policy[key])
        self.fx.save(dict(self.fx.source.request("box",LEFT),state="issue",note="no"))
        self.assertNotIn(key,editions.current(self.db,COMPANY))
        self.assertEqual(editions.project(self.db,COMPANY,policy),policy)
        with self.assertRaises(Problem):
            editions.project(self.db,COMPANY,{},policy)
        item=dict(id="box",version=1)
        reviews.confirmed_picks(self.db,COMPANY,"AE-101",[item])
        self.assertNotIn("confirmedMounts",item)
        self.assertTrue(reviews.index(self.db,COMPANY)["box"][LEFT]["blocked"])

    def test_library_audit_keeps_box_placements_without_a_fastening_pattern(self):
        # A3 304 and both standard A4 boxes have a position but no drilling pattern.
        codes = ("JN-ATT-010-SS", "JN-ATT-011", "JN-ATT-011-SS")
        with self.db:
            for code in codes:
                item = dict(code=code, modelCode=code, name=code, category="test", specification="test",
                            unit="件", measure="piece", selectable=True, mesh=True, version=1, asset="box-v1")
                self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                                (COMPANY, code, "accessory", json.dumps(item), "8", "参考价", "", 1, 0))
                self.db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)", (COMPANY, code, '["AE"]'))
        before = self.db.total_changes
        report = self.fx.trial(dict(operation="libraryAudit"))
        for code in codes:
            for scope in (LEFT, RIGHT):
                row = next(r for r in report["rows"] if r["id"] == code and r["scope"] == scope)
                self.assertEqual(row["status"], "规则一致")
                self.assertEqual(len(row["samples"]), 2)
                self.assertTrue(all(len(s["instances"]) == s["qty"] == 1 for s in row["samples"]))
                sheet = self.fx.trial(self.fx.source.request(code, scope))
                self.assertFalse(sheet.get("reviewView"))
                self.assertNotIn("fixingPlan", sheet)
        self.assertEqual(self.db.total_changes, before)

    def test_read_only_report_and_unmodeled(self):
        before=self.db.total_changes
        report=self.fx.trial(dict(operation="libraryAudit"))
        self.assertEqual(before,self.db.total_changes)
        row=next(r for r in report["rows"] if r["id"]=="box" and r["scope"]==LEFT)
        self.assertEqual(row["status"],"规则一致")
        self.assertEqual(len(row["samples"]),2)
        self.assertTrue(all(r["status"]=="缺模型" for r in report["rows"] if r["id"]=="pin"))
        self.assertNotIn("price",json.dumps(report))


    def test_exclusions_overrides_and_cycles(self):
        links=lambda mode:[dict(id="pin",mode=mode,qty=2,version=None)]
        spec=dict(model="AE-101",hinge="left",material="steel")
        info=reviews.catalog.catalog(self.db,COMPANY)
        items=reviews.standards.inventory(self.db,COMPANY)
        def evaluate(mode,qty=None):
            items["box"]["_profiles"]={LEFT:dict(self.rule,links=links(mode))}
            case=dict(spec,**self.sample,selected=["box","pin"],thickness=1.5,baseHeight=0)
            change=dict(quantities={"box":2,**({"pin":qty} if qty else {})})
            return reviews.standards.resolve(info,items,case,True,changes=change)
        def n(mode):
            return next(r["perUnit"] for r in evaluate(mode)["items"] if r["id"]=="pin")
        self.assertEqual((n("optional"),n("follow"),n("required"),n("fastener")),(1,4,2,8))
        self.assertTrue(any("互斥" in x for x in evaluate("exclude")["warnings"]))
        result=evaluate("follow",3)
        self.assertEqual(next(r["perUnit"] for r in result["items"] if r["id"]=="pin"),3)
        self.assertTrue(any("配套需" in x for x in result["warnings"]))
        with self.assertRaises(Problem):
            profiles.verify_links(self.db,COMPANY,"pin",LEFT,dict(self.rule,links=links("optional")),spec)


class ParentProfileTests(unittest.TestCase):
    def test_follow_actual_resized_face_without_duplicate_bom(self):
        import test_mount_parents as parents
        f=parents.ParentTests()
        self.addCleanup(f.doCleanups)
        f.setUp()
        f.base.save(f.link("bracket","stand"))
        def publish(key,source,delta,links):
            req=f.request(key)
            samples=[req["dims"],dict(width=880,height=960,depth=400)]
            p=dict(sizes=[dict(axis=0,source=source,value=delta,ends=1,step=None)],links=links,holes=[])
            req.update(operation="profile",samples=samples,profile=p)
            result=f.base.trial(req)["profileCheck"]
            self.assertFalse([x["issues"] for x in result["results"] if x["issues"]])
            f.base.save(dict(req,token=result["token"]))
            return result["results"]
        publish("stand","width",-570,[dict(id="bracket",mode="follow",version=1,qty=1)])
        readings=publish("bracket","faceWidth",-30,[])
        for row in readings:
            inst=row["instances"][0]
            self.assertEqual(inst["spans"][0],inst["face"][0]-30)
        self.assertNotEqual(readings[0]["instances"][0]["spans"],readings[1]["instances"][0]["spans"])
        trial=f.base.trial(f.request("stand"))
        self.assertEqual(sum(r["perUnit"] for r in trial["rows"] if r["id"]=="bracket"),1)


class SourceTests(unittest.TestCase):
    def test_generic_confirmation_cannot_certify_unmatched_base(self):
        from test_mount_reviews import ReviewTests
        f=ReviewTests()
        self.addCleanup(f.doCleanups)
        f.setUp()
        req=f.request("base", LEFT)
        req["dims"]["width"]=500
        with self.assertRaisesRegex(Problem, "底座规则编辑器"):
            f.save(req)
        self.assertEqual(reviews.index(f.db,COMPANY)["base"][LEFT]["revision"],0)

    def test_sharing_cannot_replace_earlier_width_rule(self):
        f=canopy.ParameterTests()
        self.addCleanup(f.doCleanups)
        f.setUp()
        source=dict(f.data(LEFT),selected=["left","right"])
        log=f.save(dict(source,check=f.check(source)["check"]))
        proof=dict(scope=LEFT,stamp=source["stamp"],revision=log["revision"])
        other=dict(f.data(RIGHT),selected=["spanX"])
        other["parameters"]["formulas"]["spanX"]=canopy.parameters.formula("width",16)
        f.save(dict(other,check=f.check(other)["check"]))
        with self.assertRaisesRegex(Problem,"独立门向"):
            f.check(dict(f.data(RIGHT),selected=["left","right"],inherit=proof))

    def test_only_unset_fields_with_same_origin(self):
        f=canopy.ParameterTests()
        self.addCleanup(f.doCleanups)
        f.setUp()
        source=dict(f.data(LEFT),selected=["direction","left","right"])
        log=f.save(dict(source,check=f.check(source)["check"]))
        proof=dict(scope=LEFT,stamp=source["stamp"],revision=log["revision"])
        request=dict(f.data(RIGHT),selected=source["selected"],inherit=proof)
        with self.assertRaises(Problem):
            f.check(dict(request,inherit=dict(proof,revision=0)))
        release=f.save(dict(request,check=f.check(request)["check"]))
        self.assertEqual(release["edition"]["inherited"]["direction"]["scope"],LEFT)
        self.assertEqual(release["edition"]["moves"],log["edition"]["moves"])
        self.assertNotEqual(release["state"],"confirmed")
        own=dict(f.data(RIGHT),selected=["direction"],moves={})
        own=f.save(dict(own,check=f.check(own)["check"]))
        self.assertEqual(set(own["edition"]["inherited"]),{"left","right"})
        with self.assertRaises(Problem):
            f.check(dict(f.data(RIGHT),selected=["direction"],inherit=proof))
