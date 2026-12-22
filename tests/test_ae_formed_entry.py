"""AE02 selection is a versioned structural kit, separate from legacy hand-drawn entries."""
from copy import deepcopy
import unittest

import ae_entry
import ae_fixings
import ae_formed_entry as formed
import ae_structure
import mount_stud_rule as registry
import test_ae_linkage as fx
from test_ae_panels import job
from workspace_common import Problem


def choice(no):
    cfg = dict(standard=formed.STANDARD["templates"][no-1]["code"],revision=1,plates=[],sync=True,cut=False)
    return dict(ae_fixings.DEFAULT,structure=dict(ae_structure.DEFAULT,entry=cfg))


class FormedEntry(unittest.TestCase):
    def setUp(self):
        self.lib=fx.LinkageTests()
        self.addCleanup(self.lib.doCleanups)
        self.lib.setUp()
        db=self.lib.db
        with db:
            db.execute("BEGIN IMMEDIATE")
            registry.register_entry(db,fx.COMPANY,"test","t")
            self.assertEqual(registry.register_entry(db,fx.COMPANY,"test","t"),formed.STANDARD)
            self.assertIsNone(registry.entry_registered(db,"another company"))

    def sheet(self,no,spec):
        return self.lib.sheet(dict(fx.step(fixing=choice(no)),id=spec["model"]),spec=spec,price=False)

    def test_drawings_and_mirror(self):
        for spec in (fx.SPEC,dict(fx.SPEC,hinge="right"),dict(fx.DOUBLE,depth=300)):
            for no,(a,b,u,v,m) in enumerate([(204,84,178,58,6),(310,110,279,79,8),(410,130,380,100,8)],1):
                with self.subTest(hand=spec.get("hinge"),model=spec["model"],size=no):
                    sheet=self.sheet(no,spec)
                    entry=sheet["structurePlan"]["entry"]
                    self.assertFalse(entry["issues"])
                    self.assertIn("6.6",entry["hold"])
                    self.assertEqual(entry["rule"]["formedHeight"],5)
                    n=2 if spec["model"]=="AE-202" else 1
                    self.assertEqual([k["perUnit"] for k in entry["kits"]],[n,n,m*n])
                    self.assertEqual(len(entry["plates"]),n)
                    for i,p in enumerate(entry["plates"]):
                        self.assertEqual((p["width"],p["depth"],p["clearWidth"],p["clearDepth"]),(a,b,u,v))
                        self.assertAlmostEqual(p["v"]-v/2,45)
                        self.assertAlmostEqual(p["x"],spec["width"]*(i+.5)/n)
                        self.assertEqual(len(p["points"]),m)
                        if no==3:
                            self.assertAlmostEqual(p["points"][-1]["y"],p["y"]-.25)
                    self.assertFalse(entry["holes"] or entry["config"]["cut"])
                    payload=job()
                    payload["parameters"]["width"]=spec["width"]
                    ae_fixings.apply(payload,sheet,choice(no))
                    machine=payload["parameters"]["structureMachining"]["formedEntry"]
                    self.assertEqual(machine["total"],5)
                    self.assertEqual([len(k["points"]) for k in machine["plates"]],[m]*n)
                    x=entry["plates"][0]["points"][0]["x"]
                    if n==1 and spec["hinge"]=="right":
                        x=spec["width"]-x
                    self.assertEqual(machine["plates"][0]["points"][0][0],x)

    def test_clearance_pair_threshold_and_legacy(self):
        self.assertEqual(len(self.sheet(2,dict(fx.DOUBLE,width=999))["structurePlan"]["entry"]["plates"]),1)
        d=self.sheet(3,fx.SPEC)
        core=d["structurePlan"]
        self.assertTrue(ae_entry.plan(d,core,[dict(face="bottom",type="circle",id="H12",u=300,v=95,diameter=18)],None)["issues"])
        self.assertTrue(ae_entry.plan(d,core,[],{"outfit":{"parts":[dict(kind="base",points=[])]}})["issues"])
        self.assertTrue(self.sheet(3,dict(fx.SPEC,depth=150))["structurePlan"]["entry"]["issues"])
        # At D150 even the smallest panel leaves 9.9 mm, below the 10 mm bend allowance.
        self.assertTrue(self.sheet(1,dict(fx.SPEC,depth=150))["structurePlan"]["entry"]["issues"])
        self.assertFalse(self.sheet(1,dict(fx.SPEC,depth=151))["structurePlan"]["entry"]["issues"])
        self.assertNotIn("entry",self.lib.sheet(spec=fx.SPEC)["structurePlan"])

    def test_bad_or_unregistered_selection(self):
        cfg=choice(2)["structure"]["entry"]
        for values in (dict(standard="other"),dict(plates=[{}]),dict(cut=True),dict(revision=2),dict(approved="yes")):
            with self.assertRaises(Problem):
                ae_entry.options(dict(cfg,**values))
        d=deepcopy(self.sheet(2,fx.SPEC))
        del d["entryRule"]
        with self.assertRaises(Problem):
            ae_entry.plan(d,d["structurePlan"],[],None)
