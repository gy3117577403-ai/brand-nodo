"""No production models, accounts, quotes or prices are used here."""
import json
import math
import tempfile
import unittest
import uuid
from pathlib import Path

from test_quote_bom import COMPANY, library, wb
from test_material_standards import SPEC
from workspace_common import Problem
import ae_linkage as link
import quote_bom as quotes
import mount_reviews as reviews
import mount_editions as editions

DOUBLE = dict(SPEC, model="AE-202", height=1100, width=1000)
SHORT, LONG = "30199000155", "30199000156"


def by_code(output, code):
    return next(r for r in output["rows"] if r["code"] == code)


def rod_lengths(output):
    return [by_code(output, code)["rod"]["length"] for code in (SHORT, LONG)]


def step(**values):
    return dict(type="linkage", id="AE-202", settings=values)


class LinkageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        path = Path(tmp.name)/"assembly.db"
        library(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.key = str(uuid.uuid4())
        with self.db:
            for entry in self.db.execute("SELECT * FROM price_catalog WHERE kind='auxiliary'").fetchall():
                m = json.loads(entry["metadata"])
                code = m["code"]
                model = {"30104000002":"JN-MS821-PLASTIC", link.SEAL:"JN-AE-DOUBLE-SEAL"}.get(code, "AE-PUR-"+code)
                m.update(mesh=True, version=1, modelCode=model, asset="sample-"+code)
                self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(m), entry["id"]))

    def sheet(self, *steps, spec=DOUBLE, units=1, save=False, price=True):
        data = dict(document=self.key if save else str(uuid.uuid4()), revision=0, spec=spec, units=units, steps=list(steps))
        with self.db:
            self.db.execute("BEGIN IMMEDIATE" if save else "BEGIN")
            if save:
                data["check"] = wb.material_bom.configure(self.db, COMPANY, "a", "A", data, price, "t")["check"]
            return wb.material_bom.configure(self.db, COMPANY, "a", "A", data, price, "now", save)

    def install(self, rev=0, **config):
        data = dict(model="AE-202", action="linkage", revision=rev, settings=config)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return link.save(self.db, COMPANY, data, "A", "t")

    def test_follow_height_and_lift_without_changing_commercial_rows(self):
        base = self.sheet()
        self.assertEqual(rod_lengths(base), [520.5,490.5])
        self.assertEqual(rod_lengths(self.sheet(spec=dict(DOUBLE,height=1200))), [570.5,540.5])
        tuned = self.sheet(step(lift=40,topGap=55,bottomExtra=-2))
        self.assertEqual(rod_lengths(tuned), [475.5,528.5])
        flipped = self.sheet(step(reverse=True))
        self.assertEqual(rod_lengths(flipped), [490.5,520.5])
        for changed in (tuned,flipped):
            self.assertEqual(changed["total"],base["total"])
            self.assertEqual(changed["changes"],[])
            for code in [SHORT,LONG,link.SEAL]:
                for k in ("id","quantity","price","unitCost","total","source"):
                    self.assertEqual(by_code(changed,code)[k],by_code(base,code)[k])
        self.assertEqual(by_code(flipped,SHORT)["rod"]["side"],"bottom")
        self.assertFalse(self.sheet(spec=SPEC)["linkage"]["drive"])
        self.assertFalse(any(r.get("rod") for r in self.sheet(spec=SPEC)["rows"]))

    def test_follower_release_is_scoped_pinned_and_does_not_duplicate_priced_rods(self):
        self.db.executescript(reviews.SCHEMA)
        host = by_code(self.sheet(), "30104000002")["id"]
        small = by_code(self.sheet(spec=SPEC), "30102000002")["id"]
        choose = dict(type="replace", id=small, target=host, qty=1)
        plain = self.sheet(choose, spec=SPEC)
        self.assertEqual(rod_lengths(plain), [370.5, 340.5])
        scope = "AE-101:left"
        first = reviews.index(self.db, COMPANY)[host][scope]
        request = dict(id=host, scope=scope, stamp=first["stamp"], revision=first["revision"],
                       dims={k: SPEC[k] for k in ("width", "height", "depth")}, operation="followers",
                       previewMoves={"0": [0, 0, 10, 0, 0, 0]}, followers={"topGap": 60})
        def preview(**args):
            return reviews.trial(self.db, COMPANY, dict(request, **args))
        def publish(data):
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                return reviews.save(self.db, COMPANY, data, "Tester", "2026-12-20T10:00:00Z")
        self.assertEqual(rod_lengths(preview(followers={})), [360.5, 350.5])
        trial = preview()
        self.assertEqual(rod_lengths(trial), [350.5, 350.5])
        with self.assertRaises(Problem):
            publish(dict(request, token=trial["followerCheck"]["token"], followers=dict(topGap=61)))
        invalid = dict(topAutomatic=False, topLength=220)
        problem = preview(followers=invalid)["followerCheck"]
        self.assertIn("直杆段", problem["issue"])
        with self.assertRaises(Problem):
            publish(dict(request, followers=invalid, token=problem["token"]))
        saved = publish(dict(request, token=trial["followerCheck"]["token"]))
        self.assertEqual(saved["state"], "pending")
        self.assertEqual(saved["edition"]["followers"]["settings"], {"topGap": 60})
        pin = editions.current(self.db, COMPANY)
        self.assertEqual(pin, {scope+"|"+host: saved["revision"]})
        article = dict(id=host, version=first["version"])
        reviews.confirmed_picks(self.db, COMPANY, SPEC["model"], [article])
        self.assertEqual(article["confirmedMounts"], {scope: saved["revision"]})
        self.assertEqual(rod_lengths(self.sheet(choose, spec=SPEC)), [350.5, 350.5])
        self.assertEqual(rod_lengths(self.sheet(choose, spec=dict(SPEC, hinge="right"))), [370.5, 340.5])
        self.assertEqual(rod_lengths(self.sheet()), [520.5, 490.5])
        request.update(revision=saved["revision"], followers=dict(reverse=True, topGap=60, bottomAutomatic=False, bottomLength=335))
        swapped = preview()
        self.assertEqual(rod_lengths(swapped), [335, 350.5])
        second = publish(dict(request, token=swapped["followerCheck"]["token"]))
        live = self.sheet(choose, spec=SPEC)
        self.assertEqual(rod_lengths(live), [335, 350.5])
        self.assertEqual(rod_lengths(self.sheet(spec=dict(SPEC,height=1000))), [335,450.5])
        self.assertEqual(rod_lengths(self.sheet(choose, step(topGap=80), spec=SPEC)), [330.5,350.5])
        self.assertEqual([(r["id"], r["quantity"], r["total"]) for r in plain["rows"]],
                         [(r["id"], r["quantity"], r["total"]) for r in live["rows"]])
        self.assertFalse(any(r.get("rod") for r in self.sheet(dict(type="replace", id=host, target=small, qty=1))["rows"]))
        self.assertFalse(any(r.get("rod") for r in self.sheet(dict(type="group", id=host))["rows"]))
        frozen = wb.material_bom.compose(self.db, COMPANY, "", "old", 0, dict(units=1, spec=SPEC, steps=[choose]),
                                         None, False, mount_policy=pin)
        self.assertEqual(rod_lengths(frozen), [350.5, 350.5])
        restored = publish(dict(id=host, scope=scope, stamp=first["stamp"], revision=second["revision"], restore=2,
                                state="confirmed", note="", dims=request["dims"], moves=saved["moves"]))
        self.assertEqual(restored["state"], "pending")
        self.assertEqual(restored["edition"]["followers"], saved["edition"]["followers"])
        self.assertEqual(reviews.index(self.db, COMPANY)[host][scope]["history"][-1]["edition"], saved["edition"])

    def test_engineering_picker_keeps_parent_datum_without_enabling_cuts(self):
        import price_library
        from test_ae_panels import choose
        self.db.executescript(reviews.SCHEMA)
        key = by_code(self.sheet(), "30104000002")["id"]
        scope = "AE-101:left"
        case = reviews.index(self.db, COMPANY)[key][scope]
        request = dict(id=key, scope=scope, stamp=case["stamp"], revision=0,
                       dims=dict(width=600, height=800, depth=250), operation="followers",
                       previewMoves={"0":[0,0,10,0,0,0]}, followers=dict(topGap=60))
        request["token"] = reviews.trial(self.db, COMPANY, request)["followerCheck"]["token"]
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            reviews.save(self.db, COMPANY, request, "Tester", "2026-12-20T10:00:00Z")
        pick = price_library.directory(self.db, COMPANY, "auxiliary", "engineering", None, None,
                                       office=True, picking=dict(model="AE-101"))
        article = next(p for p in pick["items"] if p["id"] == key)
        self.assertEqual(article["confirmedMounts"], {scope:1})
        panel = choose("MS821", edge=56, top=50, cut=False, followAssembly=True)
        sheet = self.sheet(panel, spec=SPEC)
        self.assertEqual(sheet["lockPlan"][0]["y"], 407)
        self.assertEqual(sheet["lockPlan"][0]["holes"], [])
        self.assertEqual(rod_lengths(sheet), [350.5,350.5])
        manual = self.sheet(choose("MS821", edge=56, top=50, cut=False), spec=SPEC)
        self.assertEqual(manual["lockPlan"][0]["y"],397)
        self.assertEqual(rod_lengths(manual),[360.5,340.5])

    def test_fixed_stock_and_invalid_motion(self):
        extension = self.sheet(spec=dict(DOUBLE,height=1200))
        self.assertEqual(by_code(extension,SHORT)["rod"]["extension"],49.9)
        manual = self.sheet(step(automatic=False,topLength=224.18,bottomLength=580))
        self.assertIn("直杆段",by_code(manual,SHORT)["rod"]["issue"])
        self.assertIn("门板",by_code(manual,LONG)["rod"]["issue"])
        self.assertEqual(by_code(manual,LONG)["rod"]["deviation"],89.5)
        off = self.sheet(step(lift=600))
        self.assertIsNone(off["linkage"]["drive"])
        self.assertNotIn("length",by_code(off,SHORT)["rod"])

    def test_trial_seam_is_dual_only_and_sums_unrounded_lengths(self):
        base = dict(link.PROFILE["defaults"], foamRule=link.PROFILE["foamRule"])
        trial = dict(base, foamRule=dict(base["foamRule"], meeting=link.PROFILE["foamSeamRule"]))
        self.assertEqual(link.perimeter(595, 794, 1, 3, trial), link.perimeter(595, 794, 1, 3, base))
        self.assertIsNone(link.perimeter(495, 794, 2, 3, dict(trial, foam=False)))
        self.assertEqual(link.perimeter(495, 794, 2, 3, trial),
                         dict(loops=0, openRuns=2, left=1692.20, right=1692.20, strip=747.45,
                              perUnit=4131.86, totalLength=12395.57))
        v2 = dict(link.PROFILE["foamSeamRule"], leftOpen=False, revision=2)
        prior = dict(base, foamRule=dict(base["foamRule"], meeting=v2))
        self.assertEqual(link.perimeter(495, 794, 2, 1, prior),
                         dict(loops=1, openRuns=1, left=2434.47, right=1692.20, strip=747.45,
                              perUnit=4874.12, totalLength=4874.12))
        v1 = dict(v2, rightOpen=False, revision=1)
        initial = dict(base, foamRule=dict(base["foamRule"], meeting=v1))
        self.assertEqual(link.perimeter(495, 794, 2, 3, initial),
                         dict(loops=2, left=2434.47, right=2438.47, strip=747.45,
                              perUnit=5620.39, totalLength=16861.16))
        self.assertNotIn("strip", link.perimeter(495, 794, 2, 1, base))

    def test_trial_foam_scopes_and_unrounded_lengths(self):
        rule = link.PROFILE["foamRule"]
        settings = dict(link.PROFILE["defaults"], foamRule=rule)
        self.assertEqual((rule["radius"], rule["outer"], rule["blend"], rule["pending"]), (6, 8, 40, True))
        for width, count, length, total in [(595, 1, 2654.41, 2654.41), (495, 2, 2434.47, 4868.94)]:
            self.assertEqual(link.perimeter(width, 794, count, 1, settings),
                             dict(loops=count, perDoor=length, perUnit=total, totalLength=total))
            self.assertIn("issue", link.perimeter(80, 794, count, 1, settings))
            self.assertIsNone(link.perimeter(width, 794, count, 1, dict(settings, foam=False)))
        self.assertEqual(link.perimeter(495, 794, 2, 3, settings)["totalLength"], 14606.81)

    def test_double_seal_and_length_only_foam(self):
        s = self.sheet(units=3)
        seal = by_code(s,link.SEAL)
        self.assertEqual([seal["quantity"],seal["seal"]["size"]],[6,[32,14,10]])
        self.assertTrue(seal["charged"])
        length = 2*(495+1094-4*17-4*16)+2*math.pi*16
        foam = s["linkage"]["foam"]
        self.assertEqual([foam["loops"],foam["perDoor"],foam["perUnit"],foam["totalLength"]],
                         [2,round(length,2),round(length*2,2),round(length*6,2)])
        off = self.sheet(step(foam=False,sealX=495),units=3)
        self.assertIsNone(off["linkage"]["foam"])
        self.assertEqual(off["total"],s["total"])
        self.assertIn("超界",by_code(off,link.SEAL)["seal"]["issue"])
        single = self.sheet(spec=SPEC)
        self.assertEqual(single["linkage"]["foam"]["loops"],1)
        self.assertFalse(any(r.get("seal") for r in single["rows"]))
        hidden = quotes.for_technical(s)
        self.assertEqual(hidden["linkage"]["foam"],foam)
        self.assertNotIn("total",hidden)
        self.assertNotIn("price",by_code(hidden,SHORT))

    def test_defaults_snapshot_local_reset_and_revision(self):
        self.install(topGap=60)
        saved = self.sheet(step(topGap=80),save=True)
        self.assertEqual(rod_lengths(saved),[490.5,490.5])
        self.assertEqual(rod_lengths(self.sheet()),[510.5,490.5])
        self.assertEqual(rod_lengths(self.sheet(spec=dict(SPEC,height=1100))),[520.5,490.5])
        self.install(1,topGap=70)
        self.assertEqual(rod_lengths(self.sheet(step(topGap=90),dict(type="reset"))),[500.5,490.5])
        frozen = wb.material_bom.read(self.db,COMPANY,"a",dict(id=[self.key],revision=["1"]),True)
        self.assertEqual(frozen["linkage"],saved["linkage"])
        self.assertEqual(rod_lengths(frozen),[490.5,490.5])
        with self.assertRaises(Problem):
            self.install(1,topGap=100)
        for bad in [dict(lift=True),dict(inset=5),dict(corner=6),dict(sealHeight=-1),dict(price=42)]:
            with self.assertRaises(Problem):
                self.install(2,**bad)

    def test_engineering_only_lock_move_recomputes_dimensions(self):
        base = self.sheet()
        drive = base["linkage"]["drive"]
        fields = dict(DOUBLE,material="SPCC",quantity="1",unit="台",kind="cabinet")
        parts = [dict(id=r["id"],perUnit=r["perUnit"],name=r["name"],version=r["modelVersion"])
                 for r in quotes.roots(base)]
        original = dict(materialBom=base,catalogParts={"auxiliary":parts})
        def recalc(items):
            return quotes.engineering_revision(self.db,COMPANY,self.key,fields,original,items,"A",None)
        self.assertIs(recalc(parts),base)
        moved = [dict(p,fitOverrides={"AE-202":[dict(drive["rule"],y=25)]}) if p["id"]==drive["id"] else p for p in parts]
        self.install(topGap=140)
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='735' WHERE id=?", (by_code(base, SHORT)["id"],))
        updated = recalc(moved)
        self.assertEqual(by_code(base, SHORT)["price"], by_code(updated, SHORT)["price"])
        self.assertEqual(updated["total"], base["total"])
        self.assertEqual(updated["linkage"]["revision"], 0)
        self.assertEqual(updated["events"][0]["type"], "linkage")
        frozen = quotes.engineering_revision(self.db, COMPANY, self.key, fields, original, moved, "A", "t")
        self.assertEqual(frozen["revision"], 1)
        self.assertEqual(frozen["linkage"], updated["linkage"])
        self.assertEqual(rod_lengths(updated),[495.5,515.5])
        self.assertEqual(rod_lengths(base),[520.5,490.5])
