"""Generic placement contracts. All catalogs and geometry are temporary and synthetic."""
import base64
import json
from pathlib import Path
import tempfile
import unittest

from test_material_catalog import seed, wb, prices
from workspace_common import Problem
import fitting_models as models
import material_fittings as fit
import engineering_assembly as assembly
import engineering_hole_checks as checks


def shape(length):
    return dict(vertices=[[0,0,0], [length,0,0], [0,5,0], [0,0,3]],
                triangles=[[0,2,1], [0,1,3], [1,2,3], [2,0,3]])


class MountTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        db = self.root / "sample.sqlite3"
        seed(db)
        self.db = wb.connect(db)
        self.addCleanup(self.db.close)
        self.company = wb.COMPANY
        self.rule = dict(across="center", vertical="center", face="right", side="outside",
                         x=0, y=0, turn=0, enabled=True)
        self.datum = dict(mode="fixed", surface="mount", pin=[0,0,0], normal=[0,0,1], offset=0)
        self.new = dict(name="Test component", code="TEST-1", specification="fixture",
                        kind="auxiliary", format="json", datum=self.datum, geometry=shape(20),
                        rules={"AE-101":self.rule, "AE-202":self.rule})

    def write(self, **changes):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return models.save(self.db, self.company, dict(self.new, **changes), "qa",
                               "2026-01-01T00:00:00Z", (None,self.root))

    def test_archive_keeps_both_meshes_rules_and_price(self):
        old = self.write()
        key = old["id"]
        first = assembly.catalog_part(self.db, self.company, "auxiliary", key, 1)
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='13.2000' WHERE id=?", (key,))
        pins = fit.pin_rules(self.db, self.company, [first])
        updated = self.write(id=key, version=1, revision=1, priceRevision=1, geometry=None,
                             rules={"AE-101":dict(self.rule, x=12)})
        self.assertEqual(updated["revision"],2)
        self.assertEqual(fit.pin_rules(self.db, self.company,[first],saved=pins),[[key,1,1]])
        latest = fit.latest(self.db,self.company)[key,1]
        old_rules = fit.pinned(self.db,self.company,dict(first,mountRevision=1),latest)
        self.assertEqual(old_rules["rules"]["AE-101"]["x"],0)
        self.assertEqual(latest["rules"]["AE-101"]["x"],12)
        new = self.write(id=key,version=1,revision=2,priceRevision=1,geometry=shape(35))
        self.assertEqual(new["version"],2)
        row = prices.find(self.db,self.company,key)
        self.assertEqual(row["price"],"13.2000")
        for version,length in ((1,20),(2,35)):
            part = assembly.catalog_part(self.db, self.company, "auxiliary",key,version,saved_draft=True)
            _,_,bounds,digest = fit.read_asset((None,self.root),part["asset"])
            self.assertEqual(bounds[1][0],length)
            self.assertEqual(digest,fit.latest(self.db,self.company)[key,version]["digest"])
        with self.assertRaises(Problem):
            self.write(id=key,version=1,revision=2,priceRevision=1,geometry=shape(21))
        with self.assertRaises(Problem):
            assembly.catalog_part(self.db, self.company,"auxiliary",key,42,saved_draft=True)

    def test_invalid_geometry_and_datums_never_install_assets(self):
        for invalid in (dict(geometry=shape(0)),dict(datum=dict(self.datum,pin=[21,0,0])),
                        dict(datum=dict(self.datum,normal=[0,0,0])),
                        dict(datum=dict(self.datum,mode="pair",end=[0,0,0],to=self.rule)),
                        dict(datum=dict(self.datum,mode="axis",diameter=1,bore=-1)),
                        dict(geometry=dict(shape(10),triangles=[[0,1,9]]))):
            with self.subTest(invalid=invalid), self.assertRaises(Problem):
                self.write(**invalid)
        self.assertFalse((self.root/"meshes").exists())

    def test_preview_does_not_persist_and_rejects_duplicate_codes(self):
        raw = base64.b64encode(json.dumps(shape(14)).encode()).decode()
        self.assertEqual(models.convert(dict(format="json",file=raw))["size"],[14,5,3])
        self.assertFalse((self.root/"meshes").exists())
        self.write()
        with self.assertRaises(Problem):
            self.write(code="test-1")
        self.assertEqual(len(list((self.root/"meshes").glob("*.json"))),1)

    def test_server_evaluates_length_fit_and_instance_identity(self):
        spec = dict(model="AE-101",width=600,height=800,depth=250,hinge="right",thickness=1.5)
        for change,expected in [
            (dict(mode="pair",end=[20,0,0],to=dict(self.rule,y=45)), "25 mm"),
            (dict(mode="through",depth=1,diameter=5,bore=5.2), "穿入深度不足"),
            (dict(mode="axis",diameter=8,bore=7.5),"小于轴径"),
            (dict(mode="fixed"),None),
        ]:
            with self.subTest(change=change):
                data = models.mesh(shape(20))
                datum = models.definition(dict(self.datum,**change),data["bounds"])
                definition = dict(datum=datum,template="panel",size=data["size"],bounds=data["bounds"],
                                  revision=1,rules={"AE-101":self.rule})
                row = dict(id="auxiliary-model-1",code="GEN",modelCode="GEN",modelVersion=1,
                           measure="piece",perUnit=1,name="fixture",fitting=definition,modelAsset="test-v1")
                sheet = dict(rows=[row],spec=spec)
                parts = [dict(id=row["id"],version=1,perUnit=1)]
                with checks.checking(spec,dict(holes=[]),preview=True) as audit:
                    models.review(sheet,parts,audit=audit)
                    if not expected:
                        self.assertEqual(audit.gaps,{})
                        continue
                    issue,=audit.gaps.values()
                    self.assertIn(expected,issue["title"])
                    self.assertEqual(issue["target"],row["id"]+"/0")
                with checks.checking(spec,dict(holes=[])) as audit, self.assertRaises(Problem):
                    models.review(sheet,parts,audit=audit)
                draft = dict(holes=[],fitReview={issue["key"]:"ignore"})
                with checks.checking(spec,draft) as audit:
                    models.review(sheet,parts,audit=audit)
                    self.assertEqual(parts[0]["state"],"review")
                    self.assertFalse(draft["holes"])
