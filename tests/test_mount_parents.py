"""Real assembly solver, synthetic local meshes, in-memory catalog only."""
import json
import unittest
import test_mount_supports as fx
import material_bom as bom
from workspace_common import Problem

COMPANY, LEFT = fx.kit.COMPANY, fx.kit.LEFT


class ParentTests(unittest.TestCase):
    def setUp(self):
        self.base = fx.SupportTests()
        self.addCleanup(self.base.doCleanups)
        self.base.setUp()
        self.db = self.base.db
        self.add_model("stand", 230, 180)
        self.add_model("bracket", 100, 60)
        self.add_model("label", 20, 12)

    def add_model(self, key, w, h):
        mesh = dict(vertices=[[x,y,z] for z in (0,8) for x,y in ((0,0),(w,0),(w,h),(0,h))],
                    triangles=[[4,5,6],[4,6,7],[0,2,1],[0,3,2],[0,1,5],[0,5,4]])
        asset = key+"-v1"
        (self.base.root/"meshes"/(asset+".json")).write_text(json.dumps(dict(parts=[mesh])), encoding="utf-8")
        code = "CUSTOM-"+key.upper()
        item = dict(code=code, modelCode=code, name=key, category="test", specification="test",
                    unit="件",measure="piece",selectable=True,mesh=True,version=1,asset=asset,
                    customModel=True,modelFormat="json")
        _,_,bounds,digest = fx.fit.read_asset(self.base.root, asset)
        datum = dict(mode="fixed", surface="door", pin=[w/2,h/2,0], normal=[0,0,1], offset=0,twist=0,pitch=0)
        rule = dict(enabled=True,face="right",side="inside",turn=0,across="center",vertical="center",x=0,y=0)
        definition = dict(template="panel",size=[w,h,8],bounds=bounds,digest=digest,datum=datum,
                          rules={"AE-101":rule,"AE-202":rule},revision=1)
        with self.db:
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                            (COMPANY,key,"accessory",json.dumps(item),"1","参考价","",1,0))
            self.db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)", (COMPANY,key,'["AE"]'))
            self.db.execute("INSERT INTO material_fitting_rules VALUES(?,?,?,?,?,?,?)",
                            (COMPANY,key,1,1,"Tester","2026-01-01",json.dumps(definition)))

    def request(self, key, scope=LEFT):
        return dict(self.base.source.request(key, scope), dims=dict(width=800,height=800,depth=350))

    def link(self, child, parent, scope=LEFT, count=1, mode="single"):
        data = dict(self.request(child,scope),sampleParent=dict(id=parent,count=count))
        support = self.base.trial(data)["support"]
        source = support["parent"]
        plane = next(f for f in source["faces"] if f["n"][2] > 0)
        self.assertEqual(len(plane["triangles"]),2)
        host = dict(id=parent,version=1,digest=source["digest"],face=plane["id"],label="安装面",
                    mode=mode,index=0,count=count,reverse=False,name=source["name"],point=[.5,.5])
        layout = dict(across="center",vertical="center",measure="edge",fit="strict",gap=0,clearance=0,seat="model")
        choice = dict(kind="panel",board="mount",inside=False,x=0,y=0,turn=0,layout=layout,host=host)
        return dict(data,operation="place",supportToken=support["token"],placement=choice)

    def chain(self):
        self.base.save(self.link("bracket","stand"))
        self.base.save(self.link("label","bracket"))
        return self.base.trial(self.request("label"))

    def frame(self, sheet):
        return fx.supports.row_of(sheet,"label")["mountLink"]["instances"][0]["frame"]

    def test_follow_and_cycle(self):
        sheet = self.chain()
        frame = self.frame(sheet)
        self.assertEqual(frame["depth"],2)
        self.assertEqual(frame["path"],["stand/0","bracket/0"])
        with self.assertRaises(Problem):
            self.link("stand","label")
        stale = self.link("label","stand")
        self.base.save(self.base.request("stand"))
        other = self.frame(self.base.trial(self.request("label")))
        self.assertNotEqual(other["origin"],frame["origin"])
        self.assertNotEqual(other["u"],frame["u"])
        with self.assertRaises(Problem):
            self.base.save(stale)

    def test_double_doors(self):
        data = self.link("bracket","stand","AE-202",2,"top")
        with self.assertRaisesRegex(Problem,"同高"):
            self.base.save(data)
        data["placement"]["host"]["mode"] = "each"
        self.base.save(data)
        sheet = self.base.trial(self.request("bracket","AE-202"))
        links = fx.supports.row_of(sheet,"bracket")["mountLink"]["instances"]
        self.assertEqual({x["hand"] for x in links},{"left","right"})
        self.assertEqual([x["frame"]["parent"] for x in links],["stand/0","stand/1"])

    def test_evidence_and_repair(self):
        sheet = self.chain()
        approval = dict(self.request("label"),supportToken=sheet["support"]["token"])
        saved = self.base.save(approval)
        self.assertEqual([r["id"] for r in saved["parents"]],["bracket","stand"])
        self.base.save(self.base.request("stand"))
        entry = fx.reviews.index(self.db,COMPANY)["label"][LEFT]
        self.assertFalse(entry["history"][0]["matches"])
        self.assertEqual(entry["history"][0]["state"],"confirmed")
        with self.assertRaises(Problem):
            self.base.save(dict(approval,revision=entry["revision"]))
        with self.db:
            self.db.execute("UPDATE price_catalog SET archived=1 WHERE id='bracket'")
        repair = self.base.trial(self.request("label"))
        self.assertIn("repair",repair)
        self.assertNotIn("parent",repair["support"])
        recovery = dict(self.request("label"),operation="place",repair=True,supportToken=repair["support"]["token"],
                        placement=dict(kind="panel",board="mount",inside=False,x=0,y=0,turn=0))
        self.assertEqual(self.base.save(recovery)["edition"]["number"],3)

    def test_missing_parent(self):
        self.base.save(self.link("bracket","stand"))
        spec = self.base.trial(self.request("stand"))["spec"]
        data = dict(units=1,spec=spec,steps=[dict(type="add",id="bracket",qty=1)])
        result = bom.compose(self.db,COMPANY,"","project",0,data,None,False,sales_trial=True,
                             mount_policy=fx.editions.current(self.db,COMPANY))
        self.assertIsNone(fx.supports.row_of(result,"stand"))
        self.assertIn("缺少父部件",fx.supports.row_of(result,"bracket")["mountLink"]["issue"])
