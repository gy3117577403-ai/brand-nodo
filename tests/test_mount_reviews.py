"""Independent technical review records. Synthetic catalog and empty project store."""
import json
import unittest

import test_ae_outfit as kit
import mount_reviews as reviews
import mount_editions as editions
from workspace_common import Problem

COMPANY = kit.lib.COMPANY
LEFT, RIGHT = "AE-101:left", "AE-101:right"


class ReviewTests(unittest.TestCase):
    def setUp(self):
        source = kit.OutfitTests()
        self.addCleanup(source.doCleanups)
        source.setUp()
        self.db = source.source.db
        self.db.executescript(reviews.SCHEMA)
        self.data = self.request("weld", LEFT)

    def request(self, key, scope):
        index = reviews.index(self.db, COMPANY)[key][scope]
        return dict(id=key, scope=scope, stamp=index["stamp"], revision=index["revision"],
                    dims=dict(width=600, height=800, depth=250), state="confirmed", note="", moves={})

    def save(self, data):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return reviews.save(self.db, COMPANY, data, "Tester", "2026-01-01T01:23:45+00:00")

    def test_versioned_review_never_rewrites_the_trial_or_commercial_data(self):
        def snapshot():
            return [line for line in self.db.iterdump() if "material_mount_reviews" not in line]
        before = snapshot()
        original = reviews.trial(self.db, COMPANY, self.data)
        self.assertTrue(all("price" not in row and "total" not in row for row in original["rows"]))
        moves = {"0": [0, 5, 0, 0, 0, 2]}
        self.save(dict(self.data, state="draft", moves=moves))
        self.save(dict(self.data, revision=1, moves=moves))
        index = reviews.index(self.db, COMPANY)["weld"]
        self.assertEqual(index[RIGHT]["history"], [])
        self.assertEqual([r["state"] for r in index[LEFT]["history"]], ["confirmed", "draft"])
        self.assertEqual(index[LEFT]["history"][0]["moves"], moves)
        self.assertEqual(original, reviews.trial(self.db, COMPANY, self.data))
        self.assertEqual(before, snapshot())

    def test_stale_reviewer_and_replaced_model(self):
        self.save(self.data)
        with self.assertRaises(Problem) as exc:
            self.save(dict(self.data, state="missing", note="核对坡向"))
        self.assertEqual(exc.exception.status, 409)
        with self.db:
            meta = json.loads(self.db.execute("SELECT metadata FROM price_catalog WHERE id='weld'").fetchone()[0])
            meta.update(version=2)
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id='weld'", (json.dumps(meta),))
        history = reviews.index(self.db, COMPANY)["weld"][LEFT]["history"]
        self.assertEqual(len(history), 1)
        self.assertFalse(history[0]["matches"])
        with self.assertRaises(Problem) as exc:
            self.save(dict(self.data, revision=1))
        self.assertEqual(exc.exception.status, 409)

    def test_application_rollback_and_company_bound_pins(self):
        key = editions.key_of(LEFT, "weld")
        spec = dict(kit.SPEC, hinge="left", **self.data["dims"])
        def compose(policy=None, config=None, hand=spec):
            return reviews.bom.compose(self.db, COMPANY, "engineer", "trial", 0,
                dict(units=1, spec=hand, steps=[kit.add("weld")]), None, True,
                mount_policy=policy, fixing_settings=config, sales_trial=config is None)
        def roof(sheet):
            return kit.geometry(sheet)["parts"][0]
        raw = compose()
        self.assertNotIn("mountPolicy", raw)
        self.save(self.data)
        self.assertFalse(editions.current(self.db, COMPANY))
        patch = {"0":[0, 5, 0, 0, 0, 2]}
        change = dict(self.data, moves=patch, revision=1)
        trial = reviews.trial(self.db, COMPANY, dict(change, previewMoves=patch))
        self.assertFalse(editions.current(self.db, COMPANY))
        log = self.save(change)
        self.assertEqual(log["edition"]["number"], 2)
        released = compose()
        self.assertEqual(roof(released), roof(trial))
        self.assertEqual(released["total"], raw["total"])
        self.assertEqual(released["mountPolicy"], {key:2})
        self.assertNotIn("mountEdition", next(r for r in compose(hand=kit.SPEC)["rows"] if r["id"]=="weld"))
        self.assertEqual(compose({}),raw)
        self.assertFalse(released["fixingPlan"]["holes"])
        first, last = roof(raw), roof(released)
        for a,b in zip(first["points"],last["points"]):
            self.assertAlmostEqual(a["x"]+b["x"],spec["width"])
            self.assertAlmostEqual(a["y"]+b["y"],2*first["front"]+first["depth"]+5)
        cfg = kit.config()
        pending = compose(config=cfg)
        self.assertTrue(kit.geometry(pending)["pending"])
        self.assertEqual(pending["fixingPlan"]["holes"],[])
        ready = compose(config=kit.confirm(pending))
        self.assertEqual(len(ready["fixingPlan"]["holes"]),4)
        self.assertNotIn("edition", self.save(dict(change, revision=2)))
        self.save(dict(change, state="draft", moves={}, revision=3))
        self.assertEqual(editions.current(self.db, COMPANY), {key:2})
        self.assertEqual(reviews.index(self.db,COMPANY)["weld"][LEFT]["active"]["number"],2)
        self.assertEqual(editions.offers(self.db, COMPANY, raw)[0]["after"],2)
        with self.assertRaises(Problem):
            editions.project(self.db, "different", {}, {key:2})
        with self.assertRaises(Problem):
            editions.project(self.db, COMPANY, {}, {key:4})
        with self.assertRaises(Problem):
            self.save(dict(change,revision=4,restore=1))
        rollback = self.save(dict(self.data,revision=4,restore=1))
        self.assertEqual(rollback["edition"]["number"],3)
        self.assertEqual(roof(compose()),first)
        self.assertEqual(compose(released["mountPolicy"]),released)
        prior = editions.previous(self.db,COMPANY,compose())[0]
        self.assertEqual(prior["after"],2)
        self.assertEqual(compose(editions.project(self.db,COMPANY,editions.current(self.db,COMPANY),
                                                 {prior["key"]:prior["revision"]})),released)
        self.assertEqual(editions.project(self.db,COMPANY,released["mountPolicy"],{key:0}),{})
        self.assertEqual(editions.current(self.db,COMPANY),{key:5})
        self.assertEqual(editions.offers(self.db, COMPANY, released)[0]["before"],2)
        self.assertEqual(editions.differences({"materialBom":raw},{"materialBom":released})[0]["after"],"V2")

    def test_archived_model_is_pinned_only_for_its_original_policy(self):
        self.save(dict(self.data, moves={"0":[0, 4, 0, 0, 0, 2]}))
        pins = editions.current(self.db, COMPANY)
        def calculate(policy=None):
            spec = dict(kit.SPEC, hinge="left", **self.data["dims"])
            data = dict(units=1, spec=spec, steps=[kit.add("weld")])
            return reviews.bom.compose(self.db, COMPANY, "tester", "old", 0, data,
                                       None, True, sales_trial=True, mount_policy=policy)
        def model(sheet):
            row = next(r for r in sheet["rows"] if r["id"] == "weld")
            return row["modelVersion"], row["modelAsset"], row.get("mountEdition", {}).get("number", 1)
        before = calculate()
        with self.db:
            meta = json.loads(self.db.execute("SELECT metadata FROM price_catalog WHERE id='weld'").fetchone()[0])
            meta.update(version=2, asset="new", modelArchive=[dict(version=1, asset="weld", format="stl")])
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id='weld'", (json.dumps(meta),))
        self.assertEqual(editions.current(self.db, COMPANY), {})
        after = calculate(pins)
        self.assertEqual(model(after), (1, "weld", 2))
        self.assertEqual(kit.geometry(after), kit.geometry(before))
        self.assertEqual(model(calculate()), (2, "new", 1))

    def test_large_lock_moves_both_rods_and_only_enabled_openings(self):
        spec = dict(kit.lib.DOUBLE, hinge="both")
        def calculate(policy=None):
            return reviews.bom.compose(self.db, COMPANY, "tester", "example", 0, dict(units=1,spec=spec,steps=[]),
                                       None, True, sales_trial=True, mount_policy=policy)
        before = calculate()
        lock = kit.lib.by_code(before, "30104000002")
        req = self.request(lock["id"], "AE-202")
        req.update(dims=dict(width=1000,height=1100,depth=300),moves={"0":[0,0,12,0,0,0]})
        self.save(req)
        after = calculate()
        self.assertEqual(before,calculate({}))
        self.assertEqual(after["total"],before["total"])
        self.assertEqual([b-a for a,b in zip(kit.lib.rod_lengths(before),kit.lib.rod_lengths(after))],[-12,12])
        a,b=[s["lockPlan"][0] for s in (before,after)]
        self.assertEqual(b["y"]-a["y"],12)
        self.assertEqual(b["holes"],[])
        def cuts(s,g):
            return kit.ae_lockcuts.plan(s,(),{g["id"]:dict(rule=dict(g["rule"],cut=True))})[0]["holes"]
        self.assertEqual([y["v"]-x["v"] for x,y in zip(cuts(before,a),cuts(after,b))],[12,12,12])
        manual=kit.ae_lockcuts.plan(after,(),{b["id"]:dict(rule=a["rule"])})[0]
        self.assertEqual(manual["y"],a["y"])

    def test_pair_offsets_do_not_move_an_end_hinge_to_the_middle(self):
        source = dict(mountEdition={"count":6, "moves":{"4":[0,0,-4,0,0,0]}})
        self.assertEqual(editions.hinge_levels([source],[],[60,300,540,780],True,840),([60,300,540,776],""))
        other = dict(mountEdition={"count":6, "moves":{"5":[0,0,5,0,0,0]}})
        self.assertIn("共轴",editions.hinge_levels([source],[other],[60,300,540],True,600)[1])

    def test_invalid_pose_or_incomplete_report(self):
        for patch in [dict(state="issue"), dict(state="missing", note=" "), dict(dims={}),
                      dict(moves={"0": [0, 0, 0, 0, 0, 4]}), dict(moves={"0": [0, None, 0, 0, 0, 0]}),
                      dict(moves={"1": [0, 0, 0, 0, 0, 1]})]:
            with self.subTest(patch=patch), self.assertRaises(Problem):
                self.save(dict(self.data, **patch))
        self.assertEqual(reviews.index(self.db, COMPANY)["weld"][LEFT]["revision"], 0)

    def test_references_can_be_flagged_but_not_signed_off(self):
        with self.db:
            meta = dict(code="JN-ATT-033", name="example", category="test", specification="sample", selectable=False)
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                            (COMPANY, "ref", "accessory", json.dumps(meta), None, "参考价", "", 1, 0))
        data = self.request("ref", "reference")
        with self.assertRaises(Problem):
            self.save(data)
        self.assertEqual(self.save(dict(data, state="issue", note="待核对"))["revision"], 1)
