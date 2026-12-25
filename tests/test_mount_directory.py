"""Assembly directory labels must be independent of price records and review validity."""
import json
import unittest
import uuid

import test_ae_outfit as kit
import mount_adaptations as adaptations
import mount_directory as directory
import mount_reviews as reviews
import engineering_projects as projects
from workspace_common import Problem

COMPANY = kit.lib.COMPANY
LEFT = "AE-101:left"
RIGHT = "AE-101:right"


class DirectoryTests(unittest.TestCase):
    def setUp(self):
        source = kit.OutfitTests()
        self.addCleanup(source.doCleanups)
        source.setUp()
        self.db = source.source.db
        self.db.executescript(reviews.SCHEMA)

    def current(self):
        return directory.directory(self.db, COMPANY)

    def edit(self, task, key="", kind="groups", **fields):
        body = dict(id=key, kind=kind, task=task, revision=self.current()["revision"])
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return directory.update(self.db, COMPANY, {**body, **fields}, "test", "2026-01-01")

    def test_read_only_and_evidence(self):
        changes = self.db.total_changes
        data = self.current()
        self.assertEqual(data["links"]["groups"]["weld"], "roof")
        self.assertEqual(data["links"]["places"]["weld@" + LEFT], "top")
        stamp = reviews.index(self.db, COMPANY)["weld"][LEFT]["stamp"]
        row = dict(id="weld", scope=LEFT, stamp=stamp, dims=dict(width=600, height=800, depth=250))
        facts = directory.features(self.db, COMPANY, dict(cases=[row]))
        self.assertTrue(facts["weld@" + LEFT]["holes"])
        with self.assertRaises(Problem):
            directory.features(self.db, COMPANY, dict(cases=[dict(row, stamp="old")]))
        self.assertEqual(changes, self.db.total_changes)
        self.assertIsNone(self.db.execute("SELECT 1 FROM sqlite_master WHERE name='mount_review_directory'").fetchone())

    def test_adaptation_is_scoped_and_does_not_sign_a_review(self):
        code = "JN-ATT-010-SS"
        article = dict(code=code, modelCode=code, asset="body", mesh="mesh", version=1, selectable=True)
        rule = dict(template="box", revision=1, size=[310, 280, 30],
                    rules={"AE-101": dict(enabled=True)})
        stamp = adaptations.SAMPLES[code]["stamps"][LEFT]
        case = dict(version=1, rule=1, stamp=stamp, history=[])
        self.assertTrue(adaptations.ready(article, rule, LEFT, case, {}))
        self.assertFalse(adaptations.ready(article, rule, RIGHT, case, {}))
        self.assertEqual(case["history"], [])
        for change in (dict(rule=2), dict(version=2), dict(blocked=True), dict(stamp="old"),
                       dict(history=[dict(matches=True, state="issue")])):
            self.assertFalse(adaptations.ready(article, rule, LEFT, dict(case, **change), {}))

    def test_matching_preview_uses_registered_plinth_without_writes(self):
        import mount_stud_rule
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets=? WHERE company=? AND item IN ('base','cover')",
                            ('["AE-101","AE-202"]', COMPANY))
            mount_stud_rule.register_base_window(self.db, COMPANY, "test", "2026-01-01")
        changes = self.db.total_changes
        cases = reviews.index(self.db, COMPANY)
        for scope in (LEFT, RIGHT, "AE-202"):
            for key, openings in (("base", 0), ("cover", 1)):
                case = cases[key][scope]
                req = dict(id=key, scope=scope, operation="matchPreview", stamp=case["stamp"],
                           revision=case["revision"], dims=dict(width=1000 if scope=="AE-202" else 600,
                                                                height=800, depth=300))
                snapshot = reviews.trial(self.db, COMPANY, req)
                frame = kit.geometry(snapshot)["parts"][0]
                self.assertEqual((frame["height"], frame["pitchY"], len(frame["windows"])), (100, 210, openings))
                self.assertTrue(any(row["id"] == key and row["perUnit"] == 1 for row in snapshot["rows"]))
                self.assertFalse(any("price" in row for row in snapshot["rows"]))
                self.assertFalse(frame["issue"])
        for change in (dict(revision=-1), dict(tryScope=True), dict(stamp="stale")):
            with self.assertRaises(Problem):
                reviews.trial(self.db, COMPANY, {**req, **change})
        self.assertEqual(self.db.total_changes, changes)

    def test_face_default_is_independent_scoped_and_optimistic(self):
        import mount_stud_rule
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets=? WHERE company=? AND item IN ('base','cover')",
                            ('["AE-101","AE-202"]', COMPANY))
            mount_stud_rule.register_base_window(self.db, COMPANY, "test", "2026-01-01")
        original = self.current()
        record = original["adaptations"]["cover"]
        case = reviews.index(self.db, COMPANY)["cover"][LEFT]
        req = dict(id="cover", scope=LEFT, stamp=case["stamp"], dims=dict(width=600, height=800, depth=300))
        q = record["quick"][LEFT]
        self.assertEqual(q["value"], "front")
        preview = dict(req, operation="matchPreview", revision=case["revision"])
        changes = self.db.total_changes
        for face in ("back", "left", "right"):
            plan = reviews.trial(self.db, COMPANY, dict(preview, choice=face))
            windows = plan["fixingPlan"]["settings"]["outfit"]["windows"]
            self.assertEqual(len(windows), 1)
            self.assertEqual((windows[0]["side"], windows[0]["u"]), (face, 299.5 if face == "back" else 140))
        self.assertEqual(changes, self.db.total_changes)
        self.assertEqual(self.current()["adaptations"]["cover"], record)
        body = dict(req, kind="default", task="set", choice="right", token=q["token"],
                    ruleRevision=case["revision"], revision=original["revision"])

        def submit(**edits):
            with self.db:
                self.db.execute("BEGIN IMMEDIATE")
                directory.update(self.db, COMPANY, dict(body, **edits), "test", "2026-01-01")

        for invalid in (dict(choice="top"), dict(scope=RIGHT), dict(task="unmatch"), dict(id="base")):
            with self.assertRaises(Problem):
                submit(**invalid)
        submit()
        after = self.current()["adaptations"]["cover"]
        self.assertEqual(after["matchToken"], record["matchToken"])
        self.assertEqual(after["scopes"], [])
        self.assertEqual([after["quick"][s]["value"] for s in (LEFT, RIGHT, "AE-202")],
                         ["right", "front", "front"])
        self.assertEqual(reviews.trial(self.db, COMPANY, preview)["fixingPlan"]["settings"]
                         ["outfit"]["windows"][0]["side"], "right")
        with self.assertRaises(Problem):
            submit(choice="back")
        self.edit("match", "cover", "material", matchToken=record["matchToken"])
        self.assertEqual(self.current()["adaptations"]["cover"]["quick"], after["quick"])
        submit(token=after["quick"][LEFT]["token"], choice="front")
        self.assertEqual(self.current()["adaptations"]["cover"]["scopes"], record["available"])

    def test_match_is_one_material_and_separate_from_technical_history(self):
        import mount_stud_rule
        with self.db:
            self.db.execute("UPDATE material_assignments SET targets=? WHERE company=? AND item IN ('base','cover')",
                            ('["AE-101","AE-202"]', COMPANY))
            mount_stud_rule.register_base_window(self.db, COMPANY, "test", "2026-01-01")
        before = reviews.index(self.db, COMPANY)
        first = self.current()["adaptations"]
        self.assertTrue(all(not a["scopes"] for a in first.values()))
        self.assertEqual(set(first["base"]["available"]), {LEFT, RIGHT, "AE-202"})
        token = first["base"]["matchToken"]
        with self.assertRaises(Problem):
            self.edit("match", "cover", "material", matchToken=token)
        self.edit("match", "base", "material", matchToken=token)
        after = self.current()["adaptations"]
        self.assertEqual(after["base"]["scopes"], first["base"]["available"])
        self.assertEqual(after["cover"]["scopes"], [])
        self.assertEqual(after["cover"]["matchToken"], first["cover"]["matchToken"])
        self.edit("unmatch", "base", "material", matchToken=after["base"]["matchToken"])
        self.assertEqual(self.current()["adaptations"]["base"]["scopes"], [])
        self.assertEqual(reviews.index(self.db, COMPANY), before)

    def test_legacy_roof_is_retained_but_autosave_cannot_create_a_match(self):
        key = "accessory-model-902"
        self.db.execute("PRAGMA defer_foreign_keys=ON")
        self.db.execute("UPDATE price_catalog SET id=? WHERE id='weld'", (key,))
        self.db.execute("UPDATE material_assignments SET item=? WHERE item='weld'", (key,))
        ref = str(uuid.uuid4())
        projects.create(self.db, COMPANY, "test", dict(id=ref, name="旧工程", model="AE-101", doorHinge="right",
                        dimensions=dict(width=600, height=800, depth=250), material="SPCC", thickness=1.5))

        def row():
            return self.db.execute("SELECT * FROM engineering_model_projects WHERE id=?", (ref,)).fetchone()

        current = row()
        draft = json.loads(current["draft"])
        roof = dict(id=key, code=reviews.ae_outfit.CODES["weld"], kind="accessory", name="防雨顶焊接总成",
                    specification="test", unit="件", version=1, perUnit=1)
        draft["parts"] = [roof]
        self.db.execute("UPDATE engineering_model_projects SET draft=? WHERE id=?", (json.dumps(draft), ref))
        self.assertFalse(self.current()["adaptations"][key]["scopes"])

        def save(**changes):
            r = row()
            result = projects.save_draft(self.db, r, None, dict(version=r["draft_version"],
                                         base=json.loads(r["draft_base"]), value=dict(draft, **changes)))
            self.assertNotIn("_aeLimits", result["value"])
            return result["value"]

        def inputs(value):
            return projects.draft_inputs(self.db, row(), None, None, value)[-1]

        self.assertEqual(inputs(draft)[0]["id"], key)
        edited = save(reason="调整尺寸", dimensions=dict(draft["dimensions"], height="850"))
        self.assertEqual(inputs(edited)[0]["perUnit"], 1)
        for change in (dict(doorHinge="left"), dict(parts=[dict(roof, perUnit=2)])):
            with self.subTest(change=change), self.assertRaises(Problem):
                inputs(dict(edited, **change))
        save(parts=[])
        readded = save(_aeLimits=[[["part", key, 1], 1]])
        for value in (readded, json.loads(row()["draft"]), save(reason="继续编辑")):
            with self.assertRaises(Problem) as error:
                inputs(value)
            self.assertEqual(error.exception.status, 409)
        self.assertFalse(self.current()["adaptations"][key]["scopes"])

    def test_old_replacement_and_controls_are_scoped_to_the_original_slot(self):
        def draft(source="a", qty=1, seat=0):
            leaves = [dict(sensor=i == seat) for i in range(2)]
            controls = dict(light=dict(enabled=False), leaves=leaves)
            return dict(model="AE-202", doorHinge="", parts=[],
                        assemblyOptions=dict(actions=[dict(type="replace", id=source, target="weld", qty=qty)]),
                        fixingSettings=dict(structure=dict(controls=controls)))

        original = draft()
        for changed in (draft(source="b"), draft(qty=2), draft(seat=1)):
            with self.subTest(changed=changed):
                adaptations.pin_draft(self.db, COMPANY, original, changed)
                limits = adaptations.saved_limits(changed, changed)
                with self.assertRaises(Problem):
                    adaptations.check_draft(self.db, COMPANY, changed, [], changed, limits)
        adaptations.check_draft(self.db, COMPANY, original, [], original, adaptations.saved_limits(original, original))

    def test_reference_does_not_become_a_choice_by_label_or_model(self):
        item = dict(code="OTHER", name="门提升器", modelCode="OTHER", version=1,
                    category="柜门及配件", asset="body", mesh="mesh", selectable=True)
        self.assertEqual(directory.unassigned_group(item), "door")
        case = dict(version=1, rule=0, history=[], newPanel=True)
        self.assertFalse(adaptations.ready(item, {}, LEFT, case, {}))
        case["active"] = dict(placement=dict(kind="panel"))
        self.assertTrue(adaptations.ready(item, {}, LEFT, case, {}))
        self.assertFalse(adaptations.ready(dict(item, mesh=None), {}, LEFT, case, {}))

    def test_management_preserves_prices_review_stamps_and_assignments(self):
        prices = self.db.execute("SELECT * FROM price_catalog ORDER BY id").fetchall()
        before = reviews.index(self.db, COMPANY)
        original = reviews.catalog.assignments(self.db, COMPANY)
        added = self.edit("add", name="上部总成")
        key = next(r["id"] for r in added["groups"] if r["name"] == "上部总成")
        self.edit("up", key)
        self.edit("down", key)
        self.edit("edit", key, name="防护件")
        assigned = self.edit("assign", key, keys=["weld", "base"])
        self.assertEqual(assigned["links"]["groups"]["weld"], key)
        with self.assertRaises(Problem):
            self.edit("delete", key)
        self.edit("toggle", key)
        self.assertEqual(self.current()["links"]["groups"]["base"], key)
        with self.assertRaises(Problem):
            self.edit("assign", key, keys=["weld"])
        self.edit("toggle", key)
        self.edit("merge", key, to="roof")
        self.assertEqual(self.current()["links"]["groups"]["base"], "roof")
        self.edit("reset", "roof", keys=["base"])
        self.assertEqual(self.current()["links"]["groups"]["base"], "base")
        self.assertEqual(prices, self.db.execute("SELECT * FROM price_catalog ORDER BY id").fetchall())
        self.assertEqual(before, reviews.index(self.db, COMPANY))
        self.assertEqual(original, reviews.catalog.assignments(self.db, COMPANY))

    def test_position_is_scoped_to_cabinet_and_hand(self):
        added = self.edit("add", kind="places", name="前上方", targets=["AE-101"], color="rose")
        key = next(r["id"] for r in added["places"] if r["name"] == "前上方")
        updated = self.edit("assign", key, "places", keys=["weld@" + RIGHT])
        self.assertEqual(updated["links"]["places"]["weld@" + LEFT], "top")
        self.assertEqual(updated["links"]["places"]["weld@" + RIGHT], key)
        with self.assertRaises(Problem):
            self.edit("edit", key, "places", name="前上方", targets=["AE-202"], color="sky")
        self.assertEqual(updated, self.current())
        self.edit("merge", key, "places", to="back")
        self.assertEqual(self.current()["links"]["places"]["weld@" + RIGHT], "back")
        self.assertEqual(self.current()["links"]["places"]["weld@" + LEFT], "top")

    def test_panel_links_and_previous_assignments(self):
        from json import dumps
        old = directory.defaults()
        del old["placeVersion"]
        old["places"] = [dict(id=k, name=n, color=c, targets=[], active=True)
                         for k, n, c in directory.LEGACY_PLACES]
        old["overrides"]["places"] = {"weld@" + RIGHT: "frame", "weld@" + LEFT: "seam"}
        with self.db:
            self.db.execute(directory.SCHEMA)
            self.db.execute("INSERT INTO mount_review_directory VALUES(?,?,?,?)",
                            (COMPANY, dumps(old), "test", "2026-01-01"))
        before = reviews.index(self.db, COMPANY)
        changes = self.db.total_changes
        data = self.current()
        self.assertEqual(self.db.total_changes, changes)
        self.assertFalse({"柜顶", "柜底", "柜内", "侧板", "门板内侧", "顶板外侧"} &
                         {r["name"] for r in data["places"]})
        self.assertEqual(data["links"]["boards"]["weld@" + RIGHT], ["right"])
        self.assertEqual(data["links"]["boards"]["weld@" + LEFT], ["top", "bottom"])
        self.assertEqual(directory.supports("frame", "AE-202"), ["left", "right"])
        with self.assertRaises(Problem):
            self.edit("delete", "bottom", "places")
        data = self.edit("reset", "top", "places", keys=["weld@" + LEFT])
        self.assertEqual(data["links"]["boards"]["weld@" + LEFT], ["top"])
        self.assertEqual(data["links"]["boards"]["weld@" + RIGHT], ["right"])
        self.assertEqual(reviews.index(self.db, COMPANY), before)

    def test_stale_invalid_and_empty_group(self):
        initial = self.current()
        added = self.edit("add", name="预留")
        key = next(r["id"] for r in added["groups"] if r["name"] == "预留")
        for fun in (lambda: self.edit("edit", key, revision=initial["revision"], name="失效"),
                    lambda: self.edit("add", name="预留"), lambda: self.edit("assign", key, keys=["weld","unknown"]),
                    lambda: self.edit("delete", "other"), lambda: self.edit("merge", "unset", "places", to="top"),
                    lambda: self.edit("add", kind="places", name="上方", color="invalid", targets=[])):
            with self.assertRaises(Problem):
                fun()
            self.assertEqual(added, self.current())
        self.edit("delete", key)
        self.assertEqual(initial["groups"], self.current()["groups"])

    def test_user_defined_mount_surface(self):
        rule = {"datum": {"surface": "top"}, "rules": {"AE-101": {"side": "inside"}}}
        self.assertEqual(directory.rule_place(rule, LEFT), "top")
        rule["datum"]["surface"] = "mount"
        self.assertEqual(directory.rule_place(rule, RIGHT), "mount")
