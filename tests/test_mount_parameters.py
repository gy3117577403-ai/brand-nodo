"""Only temporary catalogs. Rule changes must not mutate the original installation or old editions."""
import copy
import unittest
import test_roof_trial as fixture
import mount_parameters as parameters
from test_mount_reviews import COMPANY, LEFT, RIGHT, reviews, editions
from workspace_common import Problem

ID = fixture.ROOF


class ParameterTests(unittest.TestCase):
    def setUp(self):
        self.fx = fixture.RoofTrialTests()
        self.addCleanup(self.fx.doCleanups)
        self.fx.setUp()
        self.db, self.save = self.fx.db, self.fx.sample.save

    def data(self, scope=LEFT):
        req = dict(id=ID, scope=scope, tryScope=True, managementVersion=1)
        entry = reviews.prepare(self.db, COMPANY, req)["entry"]
        d = dict(width=600, height=800, depth=250)
        return dict(req, stamp=entry["stamp"], revision=entry["revision"], dims=d, note="规则样例",
                    operation="parameters", state="confirmed", moves={"0":[0,0,0,0,0,2]}, acknowledged=True,
                    selected=list(entry["template"]["items"]), syncScope=True,
                    samples=[d, dict(width=1268, height=1536, depth=368)],
                    parameters=copy.deepcopy(entry["template"]["defaults"]))

    def check(self, data):
        return reviews.trial(self.db, COMPANY, dict(data, operation="parameterCheck"))

    def test_only_direction_then_one_formula_on_real_bom(self):
        import test_ae_outfit as kit
        def compose(policy=None, hinge="right"):
            return reviews.bom.compose(self.db, COMPANY, "engineer", "trial", 0,
                dict(units=1, spec=dict(kit.SPEC, hinge=hinge, depth=250), steps=[kit.add(ID)]),
                None, True, sales_trial=True, mount_policy=policy)
        before = compose()
        self.save(dict(self.fx.sample.request(ID, RIGHT), state="issue", note="保留旧核对"))
        req = dict(self.data(RIGHT), selected=["direction"], moves={"0": [2, 3, 0, 0, 0, 2]})
        draft = req["parameters"]
        draft["formulas"].update(spanX=parameters.formula("width", 16), pitchY=parameters.fixed(800))
        draft.update(gauge=3, diameter=9, quantity=7)
        self.save(dict(req, state="draft"))
        req["revision"] += 1
        checked = self.check(req)
        self.assertFalse(checked["results"][0]["issues"])
        self.assertEqual(checked["results"][0]["width"], 610)
        published = self.save(dict(req, check=checked["check"]))
        edition = published["edition"]
        self.assertNotIn("parameters", edition)
        self.assertEqual(edition["moves"], {"0": [0, 0, 0, 0, 0, 2]})
        self.assertEqual(edition["fieldVersions"], {"direction": 2})
        released = compose()
        self.assertEqual(compose({}), before)
        self.assertNotIn("mountEdition", next(r for r in compose(hinge="left")["rows"] if r["id"] == ID))
        part = kit.geometry(released)["parts"][0]
        self.assertEqual(part["points"], checked["results"][0]["points"])
        self.assertEqual(part["points"][0]["y"], 195)
        self.assertEqual(kit.geometry(released)["kits"], kit.geometry(before)["kits"])
        self.assertFalse(kit.geometry(released)["approved"])
        self.assertFalse(released["fixingPlan"]["holes"])
        case = reviews.index(self.db, COMPANY)[ID][RIGHT]
        self.assertEqual(case["parameterDraft"]["parameters"], draft)
        self.assertEqual(case["parameterDraft"]["moves"], req["moves"])
        self.assertEqual(case["parameterDraft"]["note"], "")
        self.assertEqual(case["history"][1]["note"], "保留旧核对")
        req.update(revision=case["revision"], selected=["spanX"], moves={})
        req["check"] = self.check(req)["check"]
        next_release = self.save(req)["edition"]
        self.assertEqual(next_release["fieldVersions"], {"direction": 2, "spanX": 3})
        self.assertEqual(next_release["moves"], edition["moves"])
        roof = kit.geometry(compose())["parts"][0]
        self.assertEqual((roof["width"], roof["pitchY"], roof["skin"]), (616, 120, 1.5))
        self.assertEqual(compose(released["mountPolicy"]), released)
        restored = self.save(dict(self.fx.sample.request(ID, RIGHT), restore=2, moves=edition["moves"]))
        self.assertEqual(restored["edition"]["fieldVersions"], {"direction": 2})
        self.assertNotIn("parameters", restored["edition"])
        self.assertEqual(reviews.index(self.db, COMPANY)[ID][RIGHT]["parameterDraft"]["parameters"], draft)

    def test_accept_current_release_pins_only_verified_hand_on_new_pick(self):
        import json
        import uuid
        import engineering_projects as projects

        def project():
            ref = projects.create(self.db, COMPANY, "zhou", dict(id=str(uuid.uuid4()), name="Sample",
                model="AE-101", doorHinge="left", material="SECC", thickness="1.5",
                dimensions=dict(width="700", height="800", depth="250")))
            row = self.db.execute("SELECT draft FROM engineering_model_projects WHERE id=?", (ref,)).fetchone()
            self.db.commit()
            return ref, json.loads(row["draft"])

        def picker():
            item = dict(reviews.standards.inventory(self.db, COMPANY)[ID])
            reviews.confirmed_picks(self.db, COMPANY, "AE-101", [item])
            return item

        old, original = project()
        req = dict(self.data(), selected=["direction", "spanX"])
        req["parameters"]["formulas"]["spanX"] = parameters.formula("width", 16)
        saved = self.save(dict(req, check=self.check(req)["check"]))
        current = reviews.index(self.db, COMPANY)[ID]
        self.assertNotIn("confirmedMounts", picker())
        confirm = dict(self.fx.sample.request(ID, LEFT), moves=saved["moves"], confirmRelease=saved["revision"])
        for changes in (dict(confirmRelease=0), dict(moves={}), dict(state="draft")):
            with self.assertRaises(Problem):
                self.save(dict(confirm, **changes))
        log = self.save(confirm)
        self.assertEqual(log["confirmedRelease"], saved["revision"])
        self.assertNotIn("edition", log)
        with self.assertRaises(Problem):
            self.save(confirm)
        after = reviews.index(self.db, COMPANY)[ID]
        self.assertEqual(after[RIGHT], current[RIGHT])
        self.assertEqual(after[LEFT]["history"][1:], current[LEFT]["history"])
        self.assertEqual(after[LEFT]["active"], current[LEFT]["active"])
        roof = picker()
        self.assertEqual(roof["confirmedMounts"], {LEFT:saved["revision"]})
        new, draft = project()
        part = {k:roof[k] for k in ("id","kind","code","name","version","specification","unit")}
        updates = {editions.key_of(scope, ID):rev for scope,rev in roof["confirmedMounts"].items()}
        for ref, base in ((new, draft), (old, dict(original, mountUpdates=updates))):
            sheet = projects.preview_assembly(self.db, COMPANY, "zhou", ref, dict(base, parts=[dict(part, perUnit=1)]))
            row = next(r for r in sheet["rows"] if r["id"] == ID)
            self.assertEqual(row["mountEdition"]["number"], saved["edition"]["number"])
            self.assertEqual(row["mountEdition"]["moves"], saved["moves"])
            cover = next(p for p in sheet["fixingPlan"]["outfit"]["parts"] if p["item"] == ID)
            self.assertEqual(cover["width"], 716)
            self.assertEqual(len(cover["points"]), 4)
        self.assertEqual(json.loads(self.db.execute("SELECT draft FROM engineering_model_projects WHERE id=?",
                                                  (old,)).fetchone()[0]), original)

    def test_direction_preserves_legacy_parameters_and_offsets(self):
        # Simulate an existing pre-selection edition with custom geometry and offset.
        import json
        req = self.data(RIGHT)
        old = copy.deepcopy(req["parameters"])
        old["formulas"].update(spanX=parameters.formula("width", 18), pitchY=parameters.formula("depth", -127))
        old.update(gauge=2, diameter=8, quantity=6)
        prior = dict(moves={"0": [1, 2, 0, 0, 0, 0]}, number=3, version=1, count=1, parameters=old)
        detail = dict(edition=prior, state="confirmed", note="legacy", moves=prior["moves"], dims=req["dims"])
        with self.db:
            self.db.execute("INSERT INTO material_mount_reviews VALUES (?,?,?,?,?,?,?,?)",
                (COMPANY, ID, RIGHT, 3, req["stamp"], "Tester", "2026-01-01", json.dumps(detail)))
        req.update(revision=3, selected=["direction"])
        report = self.check(req)
        self.assertEqual(report["results"][0]["width"], 618)
        released = self.save(dict(req, check=report["check"]))
        new = released["edition"]
        self.assertEqual(new["parameters"], old)
        self.assertEqual(new["moves"], {"0":[1, 2, 0, 0, 0, 2]})
        self.assertEqual(new["fieldVersions"], {"direction": 4})
        self.assertEqual(reviews.index(self.db, COMPANY)[ID][RIGHT]["history"][1]["edition"], prior)

    def test_preview_cannot_publish_and_selection_preserves_opposite_edges(self):
        req = dict(self.data(RIGHT), selected=[], previewOnly=True)
        req["parameters"]["formulas"].update(spanX=parameters.formula("width", 15), x=parameters.fixed(-1.5),
                                            spanY=parameters.formula("depth", 28), y=parameters.fixed(-3))
        req["parameters"]["gauge"] = 2
        before = self.db.total_changes
        full = self.check(req)
        self.assertEqual([x["edges"] for x in full["results"]], [[9, 6, 3, 25]] * 2)
        self.assertFalse(full["check"])
        self.assertEqual(before, self.db.total_changes)
        with self.assertRaises(Problem):
            self.save(dict(req, check=""))
        req.update(selected=["left", "back"], previewOnly=False)
        report = self.check(req)
        self.assertEqual([x["edges"] for x in report["results"]], [[9, 5, 0, 25]] * 2)
        release = self.save(dict(req, check=report["check"]))["edition"]
        self.assertEqual(release["fieldVersions"], {"left": 2, "back": 2})
        self.assertEqual(release["parameters"]["gauge"], 1.5)
        self.assertFalse(release["moves"])
        case = reviews.index(self.db, COMPANY)[ID][RIGHT]
        self.assertEqual(case["parameterDraft"]["parameters"], req["parameters"])
        req.update(revision=case["revision"], selected=["right", "direction"])
        next_report = self.check(req)
        self.assertEqual([x["edges"] for x in next_report["results"]], [[9, 6, 0, 25]] * 2)
        self.assertEqual(next_report["candidate"]["fieldVersions"],
                         {"left": 2, "back": 2, "direction": 3, "right": 3})
        for bad in (["left"], ["right", "spanX"], ["front", "dy"]):
            with self.assertRaises(Problem):
                self.check(dict(req, selected=bad))

    def test_signed_edges_with_correction_and_custom_geometry(self):
        old = copy.deepcopy(parameters.DEFAULT)
        old["formulas"]["spanY"] = parameters.fixed(280)
        old["formulas"]["spanX"] = parameters.formula("width", 16)
        pose = [2, 3, 0, 0, 0, 2]
        active = dict(number=7, moves={"0":pose}, parameters=old, fieldVersions={"right": 6})
        case = dict(active=active, version=1, template=parameters.TEMPLATE)
        draft = copy.deepcopy(parameters.DEFAULT)
        draft["formulas"].update(spanX=parameters.formula("width", 6.01), x=parameters.fixed(1.005))
        with self.assertRaises(Problem):
            parameters.merge_selection(case, ["front"], draft, {})
        edition, _, _ = parameters.merge_selection(case, ["left","front","back"], draft, {})
        self.assertEqual(edition["moves"], active["moves"])
        self.assertEqual(edition["fieldVersions"]["right"], 6)
        for d in self.data()["samples"]:
            roof, _, _ = parameters.roof(edition["parameters"], d, reviews.ae_outfit.mm)
            self.assertAlmostEqual(-roof["left"] - pose[0], 2)
            self.assertAlmostEqual(roof["left"]+pose[0]+roof["width"]-d["width"], 10)
            self.assertAlmostEqual(roof["front"]+pose[1], 0)
            self.assertAlmostEqual(roof["depth"]-d["depth"], 20)
        self.assertFalse(parameters.pose_kept("left",pose,[0,3,0,0,0,2]))
        self.assertTrue(parameters.pose_kept("back",pose,[0,3,0,0,0,2]))

    def test_selection_and_verification_are_bound(self):
        req = dict(self.data(RIGHT), selected=["direction"])
        missing = dict(req)
        missing.pop("parameters")
        with self.assertRaises(Problem):
            self.check(missing)
        for invalid in (None, [], ["direction"]*2, ["turn"], [{}], "direction"):
            with self.subTest(invalid=invalid), self.assertRaises(Problem):
                self.check(dict(req, selected=invalid))
        req["check"] = self.check(req)["check"]
        for extra in (dict(selected=["direction", "pitchX"]), dict(moves={}),
                      dict(parameters=dict(req["parameters"], diameter=8)), dict(selected=None)):
            with self.assertRaises(Problem):
                self.save(dict(req, **extra))
        saved = self.save(req)
        self.assertNotIn("remainingDraft", saved)
        self.assertNotIn("parameterDraft", reviews.index(self.db, COMPANY)[ID][RIGHT])
        with self.assertRaises(Problem):
            self.check(dict(req, revision=saved["revision"]))
        with self.assertRaises(Problem):
            self.save(req)
        another = dict(self.data("AE-202"), selected=["direction"], syncScope=False)
        with self.assertRaises(Problem):
            self.save(dict(another, check=self.check(another)["check"]))
        self.assertEqual(self.fx.targets(), ["AE-101"])

    def test_branch_coverage_and_limits_follow_only_the_selected_values(self):
        req = dict(self.data(), selected=["direction"])
        req["parameters"]["formulas"]["spanX"]["when"] = dict(
            by="width", op="gte", cut=1400, use=parameters.formula("width", 30))
        self.assertFalse(self.check(req)["missing"])
        self.assertTrue(self.check(dict(req, selected=["spanX"]))["missing"])
        req["parameters"]["limits"]["width"] = [550, 800]
        req["selected"] = ["widthMin"]
        log = self.save(dict(req, check=self.check(req)["check"]))
        self.assertEqual(log["edition"]["parameters"]["limits"]["width"], [550, 0])
        self.assertEqual(log["edition"]["moves"], {})
        self.assertEqual(log["remainingDraft"]["parameters"]["limits"]["width"], [550, 800])
        other = dict(self.data(), selected=["widthMax"])
        other["parameters"]["limits"]["width"] = [330, 400]
        with self.assertRaises(Problem):
            self.check(other)

    def test_active_draft_and_geometry(self):
        self.save(dict(self.fx.sample.request(ID, LEFT), state="draft", moves=fixture.POSE))
        req = self.data()
        req["parameters"]["formulas"].update(spanX=parameters.formula("width", 18),
                                            pitchY=parameters.formula("depth", -125),
                                            rise=parameters.fixed(31), x=parameters.fixed(2))
        req["parameters"].update(diameter=8, supportGauge=2, quantity=6)
        before = self.db.total_changes
        report = self.check(req)
        self.assertEqual(before, self.db.total_changes)
        self.assertEqual([r["issues"] for r in report["results"]], [[], []])
        head, tail = report["results"]
        self.assertEqual([head[k] for k in ("width","depth","pitchX","pitchY","height")], [618,270,559,125,56])
        self.assertEqual([tail[k] for k in ("width","depth","pitchX","pitchY")], [1286,388,1227,243])
        self.assertEqual(head["points"][0]["x"], 581.5)
        self.assertEqual(head["points"][0]["diameter"], 8)
        self.save(dict(req, state="draft"))
        case = reviews.index(self.db, COMPANY)[ID][LEFT]
        self.assertEqual(case["parameterDraft"]["parameters"], req["parameters"])
        self.assertEqual(case["history"][0]["moves"], fixture.POSE)
        self.assertNotIn("active", case)
        with self.assertRaises(Problem):
            self.save(dict(req, check=report["check"]))
        req["revision"] += 1
        req["check"] = self.check(req)["check"]
        self.save(req)
        self.assertEqual(self.fx.targets(), ["AE-101"])
        new = reviews.index(self.db, COMPANY)[ID]
        self.assertNotIn("active", new[RIGHT])
        self.assertNotIn("parameterDraft", new[LEFT])
        active = new[LEFT]["active"]
        sheet = reviews.trial(self.db, COMPANY, dict(self.fx.sample.request(ID, LEFT),previewMoves=active["moves"]))
        fit = sheet["fixingPlan"]["outfit"]
        self.assertEqual(fit["parts"][0]["width"], 618)
        self.assertEqual(fit["kits"][0]["perUnit"], 6)
        self.assertFalse(fit["approved"])
        self.assertFalse(sheet["fixingPlan"]["holes"])
        self.save(dict(self.fx.sample.request(ID, LEFT),moves=fixture.POSE))
        self.assertEqual(reviews.index(self.db, COMPANY)[ID][LEFT]["active"]["parameters"],req["parameters"])
        self.save(dict(self.fx.sample.request(ID, LEFT),restore=1))
        self.assertNotIn("parameters",reviews.index(self.db, COMPANY)[ID][LEFT]["active"])
        self.assertEqual(reviews.build(self.db, COMPANY, ID, LEFT, req["dims"],active)["fixingPlan"]["outfit"]["parts"][0]["width"],618)

    def test_matrix_and_publication(self):
        req = self.data("AE-202")
        req["samples"].append(dict(width=1000, height=800, depth=220))
        report = self.check(req)
        self.assertTrue(report["results"][-1]["issues"])
        with self.assertRaises(Problem):
            self.save(dict(req,check=report["check"]))
        req["samples"].pop()
        req["check"] = self.check(req)["check"]
        for change in [dict(moves={}),dict(parameters=dict(req["parameters"],quantity=5)),
                       dict(acknowledged=False),dict(note=" ")]:
            with self.assertRaises(Problem):
                self.save(dict(req,**change))
        self.assertEqual(self.fx.targets(), ["AE-101"])
        self.save(req)
        self.assertEqual(self.fx.targets(), ["AE-101","AE-202"])
        self.assertIn(editions.key_of("AE-202",ID), editions.current(self.db, COMPANY))

    def test_piecewise_and_boundary(self):
        req = self.data()
        f = req["parameters"]["formulas"]["spanX"]
        f["when"] = dict(by="width", op="gte", cut=650, use=parameters.formula("width", 20))
        req["samples"].append(dict(width=650, height=800, depth=250))
        report = self.check(req)
        self.assertFalse(report["missing"])
        limited = dict(req, samples=[req["dims"],dict(req["dims"], width=630)])
        partial = self.check(limited)
        self.assertIn("柜宽≥650",partial["missing"][0])
        with self.assertRaises(Problem):
            self.save(dict(limited,check=partial["check"]))
        rows = report["results"]
        self.assertEqual([r["width"] for r in rows], [610,1288,670])
        self.assertEqual(rows[-1]["edges"], [10,10,0,20])
        f["when"]["op"] = "lte"
        self.assertEqual([r["width"] for r in self.check(req)["results"]], [620,1278,670])
        with self.assertRaises(Problem):
            self.check(dict(req, samples=[req["dims"]]*2))
        for patch in (dict(by="spanX"),dict(cut=False),dict(op="gt"),dict(use=parameters.formula("spanY")),
                      dict(use=parameters.formula("depth",over=0))):
            original = f["when"]
            f["when"] = dict(original, **patch)
            with self.assertRaises(Problem):
                self.check(req)
            f["when"] = original

    def test_invalid_inputs_and_right_door(self):
        req = self.data(RIGHT)
        req["parameters"]["formulas"]["y"] = parameters.fixed(3)
        row = self.check(req)["results"][0]
        self.assertEqual(row["front"], 3)
        self.assertLess(row["points"][0]["u"],row["points"][1]["u"])
        req["parameters"]["limits"]["width"] = [500, 800]
        report = self.check(req)
        self.assertFalse(report["results"][0]["issues"])
        self.assertIn("柜宽超过上限 800 mm",report["results"][1]["issues"])
        req["parameters"]["formulas"]["pitchX"] = parameters.formula("width",-10)
        self.assertTrue(self.check(req)["results"][0]["issues"])
        for expression in [parameters.formula("height",over=0), parameters.formula("spanX"),
                           parameters.fixed(float("nan")), "500+10"]:
            req["parameters"]["formulas"]["spanX"] = expression
            with self.assertRaises(Problem):
                self.check(req)
