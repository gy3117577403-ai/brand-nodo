"""Occurrence-specific installation faces, using generated geometry and a temporary catalog."""
from shutil import copyfile
import unittest

import test_mount_supports as fx
import mount_reviews as reviews
import mount_surfaces as surfaces
from workspace_common import Problem


class SurfaceTests(unittest.TestCase):
    def setUp(self):
        self.fx = fx.SupportTests()
        self.fx.setUp()
        self.addCleanup(self.fx.doCleanups)
        self.db = self.fx.db
        meshes = self.fx.root / "meshes"
        for key in ("base", "cover"):
            # Deliberately unrelated stock dimensions. The assembly generator
            # must use the actual folded part for the target specification.
            with self.db:
                self.db.execute("UPDATE price_catalog SET metadata=json_set(metadata,'$.asset',?) WHERE id=?",
                                (key+"-v1",key))
            copyfile(meshes / "box-v1.json", meshes / (key + "-v1.json"))

    def request(self, role="", key="base"):
        data = self.fx.source.request(key, fx.kit.LEFT)
        return dict(id=key, scope=data["scope"], stamp=data["stamp"], revision=data["revision"],
                    operation="surface", target=dict(role=role,index=0), bare=True, dims=data["dims"])

    def submit(self, role="", key="base", **changes):
        data = self.request(role, key)
        offered = self.fx.trial(data)["support"]
        layout = dict(seat="+z", measure="edge", across="center", vertical="ratio",
                      gap=0, clearance=0, fit="strict")
        position = dict(kind="panel", board="back", inside=False, x=0, y=50, turn=0, layout=layout)
        payload = dict(data, supportToken=offered["token"], placement=position)
        payload.update(changes)
        return self.fx.save(payload)

    def test_size_scope_and_restore(self):
        first = self.submit()
        self.assertTrue(first["directRelease"])
        self.assertEqual(first["state"], "pending")
        self.assertNotIn("active", reviews.index(self.db,fx.kit.COMPANY)["base"][fx.kit.RIGHT])
        for width,height in ((600,800),(700,1000)):
            sheet = reviews.build(self.db,fx.kit.COMPANY,"base",fx.kit.LEFT,
                                  dict(width=width,height=height,depth=250),first["edition"])
            row = next(r for r in sheet["rows"] if r["id"]=="base")
            seat = row["mountLink"]["seats"]["0"]
            l,b,r,t = seat["rect"]
            self.assertAlmostEqual(r-l,width-1)
            self.assertAlmostEqual((t+b)/2,height/2)
            self.assertTrue(all(p["source"]=="off" for p in sheet["fixingPlan"]["outfit"]["parts"][0]["points"]))
            with self.assertRaises(Problem):
                surfaces.guard_machining(sheet)
        member = self.submit("two")
        self.assertEqual(set(member["edition"]["sites"]), {"0","two"})
        reset = self.submit("two",restoreSite=True,placement=None)
        self.assertEqual(reset["edition"]["sites"],first["edition"]["sites"])
        self.assertEqual(len(first["edition"]["sites"]),1)

    def test_reject_stale_unknown_and_invalid_position(self):
        self.assertRaises(Problem,self.submit,supportToken="stale")
        self.assertRaises(Problem,self.submit,role="left")
        self.assertRaises(Problem,self.submit,placement=dict(kind="panel",layout=[]))
        self.assertRaises(Problem,self.submit,sampleParent=dict(id="base",count=1))
        self.assertNotIn("active",reviews.index(self.db,fx.kit.COMPANY)["base"][fx.kit.LEFT])

    def test_optional_window_is_not_an_order(self):
        log = self.submit("window/left","cover")
        self.assertEqual(list(log["edition"]["sites"]),["window/left"])
        self.assertNotIn("_previewSeat",log["edition"])
        self.assertNotIn("active",reviews.index(self.db,fx.kit.COMPANY)["base"][fx.kit.LEFT])
        sheet = reviews.build(self.db,fx.kit.COMPANY,"cover",fx.kit.LEFT,log["dims"],log["edition"])
        row = next(r for r in sheet["rows"] if r["id"]=="cover")
        self.assertFalse(row["mountLink"]["sites"])
        self.assertEqual(row["perUnit"],1)
