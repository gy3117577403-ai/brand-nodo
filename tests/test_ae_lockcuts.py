"""AE cuts and sales/engineering ownership. All price records created in temporary fixtures."""
import copy
import json
import unittest

import test_ae_linkage as fixtures
import test_quote_bom as sales
import ae_lockcuts as locks
import engineering_openings as openings
import material_fittings
import mount_directory
import mount_stud_rule
import quote_bom
from workspace_common import Problem


def enable_models(db):
    for row in db.execute("SELECT * FROM price_catalog WHERE kind='auxiliary'").fetchall():
        meta = json.loads(row["metadata"])
        code = meta["code"]
        model = {"30104000002": "JN-MS821-PLASTIC", "30102000002": "JN-MS813-ZINC"}.get(code)
        if model:
            meta.update(mesh=True, version=1, modelCode=model, asset="sample-"+code)
            db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), row["id"]))


def request(*manual):
    return dict(assembly=[], parameters=dict(holes=list(manual)))


class LockTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.LinkageTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.db = self.fixture.db
        with self.db:
            enable_models(self.db)

    def register_link(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            mount_stud_rule.register_door_brace(self.db, fixtures.COMPANY, "test", "2026")
            rule = mount_stud_rule.register_lock_brace(self.db, fixtures.COMPANY, "test", "2026")
            self.assertEqual(mount_stud_rule.register_lock_brace(self.db, fixtures.COMPANY, "test", "2026"), rule)
        self.assertEqual(mount_directory.directory(self.db, fixtures.COMPANY)["lockBraceRule"], rule)
        return rule

    def test_lock_brace_registration_switch_and_reversion(self):
        from test_ae_panels import choose
        rule = self.register_link()
        for spec in (fixtures.SPEC, dict(fixtures.SPEC, hinge="right"), dict(fixtures.DOUBLE,height=800)):
            model = spec["model"]
            double = model == "AE-202"
            steps = []
            for mode in ("stock", "MS821", "MS813"):
                if mode != "stock":
                    edit = choose(mode, count=2 if mode=="MS813" else 1, followAssembly=True, cut=False)
                    edit["id"] = model
                    steps.append(edit)
                sheet = self.fixture.sheet(*steps,spec=spec)
                groups = sheet["lockPlan"]
                structure = sheet["structurePlan"]
                self.assertEqual(structure["lockBraceRule"],rule)
                brace = structure["panels"]["brace"]
                self.assertNotIn("seam", structure["panels"]["config"]["brace"])
                self.assertFalse(structure["panels"]["issues"] or any(g["issue"] for g in groups))
                self.assertEqual(brace["perUnit"],4 if double else 2)
                actual = (brace["inset"],brace["seam"])
                if mode=="MS821":
                    large, = groups
                    self.assertEqual(actual,(31,66))
                    self.assertEqual((large["edge"],large["y"]),(35,397))
                    self.assertEqual(sheet["linkage"]["drive"]["x"],large["x"])
                    self.assertEqual(len(fixtures.rod_lengths(sheet)),2)
                else:
                    upper,lower = groups
                    self.assertFalse(sheet["linkage"]["drive"])
                    self.assertEqual(actual,(31,31))
                    self.assertEqual([g["edge"] for g in groups],[55,55])
                    # The finished leaf is 794 mm high. The double-door pair
                    # sits 55 mm below its top and 50 mm above its bottom.
                    self.assertEqual([g["y"] for g in groups],[794-55,50] if double else [694,100])
                    self.assertEqual([g.get("frame") for g in groups],["top","bottom"] if double else [None,None])
                    self.assertEqual([upper["overlap"], lower["overlap"]], [8,13] if double else [8.5,8.5])
        small, = self.fixture.sheet(spec=dict(fixtures.SPEC,height=600))["lockPlan"]
        self.assertEqual((small["edge"],small["y"]),(55,297))

    def test_frame_cuts_need_new_confirmation_and_keep_custom_braces(self):
        spec=dict(fixtures.DOUBLE,height=800)
        old = self.fixture.sheet(spec=spec)
        self.register_link()
        sheet = self.fixture.sheet(spec=spec)
        group = sheet["lockPlan"][0]
        def approved(source):
            return {g["id"]:dict(rule=g["rule"],confirmed=g["check"]) for g in source["lockPlan"]}
        payload = request()
        self.assertRaisesRegex(Problem,"上下框",locks.apply,payload,sheet)
        locks.apply(payload,sheet,approved(sheet))
        self.assertEqual([h["v"] for h in payload["parameters"]["holes"]],[794-55,50])
        self.assertEqual([g["y"] for g in old["lockPlan"]],[595.5,198.5])
        self.assertNotIn("frame",locks.plan(old)[0])
        moved = approved(sheet)
        moved[group["id"]]["rule"] = dict(group["rule"],y=80)
        self.assertRaisesRegex(Problem,"未搭接上框",locks.apply,request(),sheet,moved)
        config=locks.ae_panels.options(dict(locks.ae_panels.DEFAULT,braceRevision=1,brace=dict(inset=31,end=32)))
        self.assertEqual(locks.ae_panels.brace_position(sheet,config),dict(inset=31,seam=31,end=32))
        config["brace"].update(seam=64)
        self.assertEqual(locks.ae_panels.brace_position(sheet,config),dict(inset=31,seam=64,end=32))

    def test_rail_may_clear_closed_tongue_but_block_release(self):
        for hand, face, x, left, right in (("right", "left", 52.5, 1.5, 26.12),
                                           ("left", "right", 542.5, 573.88, 598.5)):
            part = dict(position={"face": face}, name="测试轨")
            group = dict(kind="MS813", hand=hand, x=x, y=397)
            sheet = dict(spec=dict(model="AE-101", thickness=1.5),
                         fixingPlan=dict(interior=dict(parts=[part])))
            for offset, issue in ((0, "关门"), (50, "解锁"), (55, ""), (-30, "")):
                with self.subTest(hand=hand, offset=offset):
                    part["bounds"] = [left, 21.5, 382.5 + offset, right, 298.5, 417.5 + offset]
                    warning = locks.tongue_clearance(sheet, group)
                    if issue:
                        self.assertIn(issue, warning)
                    else:
                        self.assertEqual("", warning)

    def test_trial_and_linked_cut_share_one_source_without_mutation(self):
        for spec in (dict(fixtures.SPEC, height=605), fixtures.DOUBLE):
            sheet = self.fixture.sheet(spec=spec)
            before = copy.deepcopy(sheet)
            self.assertTrue(sheet["lockPlan"][0]["holes"])
            sheet["hingePlan"]["version"] = 2
            group, = locks.plan(sheet)
            self.assertEqual(group["holes"], [])
            rule = {group["id"]: {"rule": {**group["rule"], "cut": True}}}
            group, = locks.plan(sheet, overrides=rule)
            manual = [dict(h, id=f"H{i}") for i, h in enumerate(group["holes"], 1)]
            saved = copy.deepcopy(manual)
            reused, = locks.plan(sheet, overrides=rule, manual=manual)
            self.assertFalse(reused["issue"] or reused["holes"])
            self.assertEqual(reused["reused"], [h["id"] for h in manual])
            payload = request(*manual)
            payload["holeSources"] = {h["id"]: "existing" for h in manual}
            locks.apply(payload, sheet, rule)
            self.assertFalse(payload["parameters"]["lockHoleIds"])
            self.assertEqual(openings.with_sources(payload), [dict(h,sourceId="existing") for h in saved])
            self.assertEqual(manual, saved)
            manual[0]["v"] += .02
            clash, = locks.plan(sheet, overrides=rule, manual=manual)
            self.assertIn("H1", clash["issue"])
            self.assertEqual(before["rows"], sheet["rows"])

    def test_profile_matching_checks_face_and_arc_not_just_envelope(self):
        a = locks.pattern("MS821", "door", 542, 372)[0]
        other = copy.deepcopy(a)
        other["contour"].append(other["contour"].pop(0))
        self.assertTrue(openings.same_cut(a, other))
        self.assertFalse(openings.same_cut(a, dict(other, face="door_right")))
        other["contour"][3][-1] *= -1
        self.assertFalse(openings.same_cut(a, other))

    def test_single_mirror_and_unchanged_manual(self):
        for hinge in ("left", "right"):
            sheet = self.fixture.sheet(spec=dict(fixtures.SPEC, hinge=hinge))
            untouched = copy.deepcopy(sheet)
            group, lower = sheet["lockPlan"]
            self.assertEqual((lower["x"], lower["y"], group["y"]), (group["x"], 198.5, 595.5))
            self.assertEqual((group["kind"], group["overlap"], group["x"]),
                             ("MS813", 11, 52.5 if hinge == "right" else 542.5))
            self.assertEqual(group["issue"], "")
            self.assertEqual(group["u"], 542.5)
            user = openings.normalize([dict(id="H9001", face="door", u=140, v=80, diameter=6, type="circle")])[0]
            payload = request(user)
            locks.apply(payload, sheet)
            self.assertEqual(openings.with_sources(payload), [user])
            self.assertEqual(payload["parameters"]["lockHoleIds"], ["H9002", "H9003"])
            self.assertEqual(payload["parameters"]["holes"][2]["v"], 198.5)
            hole = payload["parameters"]["holes"][1]
            self.assertEqual((hole["u"], hole["v"], hole["width"], hole["height"]), (542.5, 595.5, 21.2, 21.2))
            self.assertEqual(sheet, untouched)
            # H9001 has no special treatment on its own, including in pre-feature archives.
            self.assertEqual(openings.with_sources(request(user)), [user])

    def test_shaped_pair_and_rod_station_follow_the_same_lift(self):
        sheet = self.fixture.sheet(fixtures.step(lift=30))
        group, = sheet["lockPlan"]
        top, bottom, middle = group["holes"]
        self.assertEqual((group["face"], group["edge"], group["y"]), ("door_right", 38, 577))
        self.assertEqual((top["v"], bottom["v"], middle["v"]), (605.5, 548.5, 577))
        self.assertEqual((middle["diameter"], top["width"], top["height"]), (5.2, 18.5, 49))
        self.assertEqual(top["contour"][4:6], [[3, 21.5, 1], [-3, 21.5, 0]])
        self.assertEqual(bottom["contour"], [[-x, -y, b] for x, y, b in top["contour"]])
        self.assertEqual(sheet["linkage"]["drive"]["shaft"], group["y"]-15)
        self.assertEqual(sheet["linkage"]["drive"]["x"], 38)
        self.assertEqual([h["u"] for h in group["holes"]], [457, 457, 457])
        changed = request()
        custom = {group["id"]: dict(rule=dict(group["rule"], y=-48, x=36, allowance=.1))}
        locks.apply(changed, sheet, locks.options(custom))
        a, b, c = changed["parameters"]["holes"]
        self.assertEqual((a["width"], b["height"], c["diameter"], c["v"], c["u"]), (18.7, 49.2, 5.4, 529, 459))
        self.assertRaises(Problem, locks.options, {group["id"]: dict(rule=dict(group["rule"], allowance=.501))})

    def test_ms821_shift_changes_only_active_door_bores_and_drive_axis(self):
        # A saved rule (including the old default) keeps its own station.
        for reverse in (True, False):
            fresh = self.fixture.sheet(fixtures.step(reverse=reverse))
            old = copy.deepcopy(fresh)
            row = fixtures.by_code(old, "30104000002")
            row["fitting"]["rules"]["AE-202"]["x"] = 35
            fixtures.link.attach(old, old["linkage"])
            old["lockPlan"] = locks.plan(old)
            snapshot = copy.deepcopy(old)
            for data, edge in [(old, 35), (fresh, 38)]:
                drive = data["linkage"]["drive"]
                self.assertEqual((drive["x"], drive["shaft"]), (edge, 532))
                payload = request()
                locks.apply(payload, data)
                cuts = payload["parameters"]["holes"]
                self.assertEqual([(c["face"], c["u"]) for c in cuts], [("door_right", 495-edge)]*3)
                self.assertEqual([c["v"] for c in cuts], [575.5, 518.5, 547])
                self.assertEqual(len(payload["parameters"]["lockHoleIds"]), 3)
            self.assertEqual(old, snapshot)
            self.assertEqual(fixtures.rod_lengths(fresh), fixtures.rod_lengths(old))
            self.assertEqual(fresh["total"], old["total"])
        # The old native blank still needs its original cut locations for restoration.
        blank = dict(configuration=dict(version=2, kind="double"), width=1000, height=1100)
        self.assertEqual([h["u"] for h in locks.template_holes(blank)], [460]*3)
        self.assertEqual(locks.template_holes(dict(blank, lockMachining=1)), [])

    def test_keeper_confirm_is_per_position_no_old_hole_on_removal(self):
        sheet = self.fixture.sheet(spec=dict(fixtures.DOUBLE, height=750))
        group, other = sheet["lockPlan"]
        self.assertEqual((other["face"], other["edge"]), ("door_right", 35))
        self.assertEqual((group["kind"], group["edge"]), ("MS813", 35))
        self.assertFalse(group["confirmed"])
        self.assertRaisesRegex(Problem, "锁扣", locks.apply, request(), sheet)
        initial = request()
        locks.apply(initial, sheet, initial=True)
        self.assertEqual(initial["parameters"]["holes"], [])
        self.assertTrue(initial["parameters"]["_blankDoor"])
        self.assertRaises(Problem, locks.ensure_resolved, initial)
        config = {g["id"]: dict(rule=g["rule"], confirmed=g["check"]) for g in sheet["lockPlan"]}
        self.assertRaisesRegex(Problem, "锁扣", locks.apply, request(), sheet, {group["id"]:config[group["id"]]})
        payload = request()
        locks.apply(payload, sheet, config)
        locks.ensure_resolved(payload)
        self.assertEqual([h["face"] for h in payload["parameters"]["holes"]], ["door_right"] * 2)
        changed = {**config, group["id"]:dict(rule=dict(group["rule"],y=65),confirmed=group["check"])}
        self.assertRaisesRegex(Problem, "锁扣", locks.apply, request(), sheet, changed)
        off = {g["id"]: dict(rule=dict(g["rule"], cut=False)) for g in sheet["lockPlan"]}
        for output,project in ((sheet,off),(dict(sheet,rows=[]),{})):
            blank = request()
            locks.apply(blank, output, project, managed=True)
            self.assertEqual(blank["parameters"]["holes"], [])
            self.assertTrue(blank["parameters"]["_blankDoor"])
            self.assertNotIn("lockMachining", request()["parameters"])

    def test_conflicts_cannot_replace_drawings_or_bypass_latch_checks(self):
        original = self.fixture.sheet(spec=dict(fixtures.SPEC, height=600))
        group, = original["lockPlan"]
        for values, text in [({"x":31}, "加强件"), ({"x":70},"搭接"), ({"turn":2},"朝锁边"), ({"y":500},"超出")]:
            self.assertRaisesRegex(Problem,text,locks.apply,request(),original,
                                   {group["id"]:dict(rule=dict(group["rule"],**values))})
        for source in (dict(sourceId="d"*32),dict(manualPlacement={})):
            user = dict(id="H1", type="circle", diameter=3, face="door", u=542, v=297, **source)
            payload = request(user)
            self.assertRaisesRegex(Problem, "H1", locks.apply, payload, original)
            self.assertEqual(payload["parameters"]["holes"],[user])
        moved = request()
        locks.apply(moved,original,{group["id"]:dict(rule=dict(group["rule"],y=130))})
        self.assertEqual([h["v"] for h in moved["parameters"]["holes"]],[427])
        self.assertRaises(Problem,material_fittings.rule,dict(group["rule"],side="inside"),"lock")

    def test_engineering_move_only_no_reprice(self):
        first = self.fixture.sheet()
        lock = first["lockPlan"][0]
        dimensions = dict(fixtures.DOUBLE,material="SPCC",quantity="1",unit="台",kind="cabinet")
        original = dict(materialBom=first,catalogParts=quote_bom.picks(first))
        parts = quote_bom.selected(original)
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='79' WHERE id=?", (first["linkage"]["drive"]["id"],))
        updated = quote_bom.engineering_revision(self.db, fixtures.COMPANY,self.fixture.key,dimensions,
                                                original,parts,"T",None,lock_rules={
                                                    lock["id"]:dict(rule=dict(lock["rule"], y=18))})
        self.assertEqual(updated["lockPlan"][0]["y"], lock["y"]+18)
        self.assertEqual(updated["linkage"]["drive"]["shaft"],lock["y"]+3)
        self.assertEqual([(r["id"],r["perUnit"],r["price"]) for r in updated["rows"]],
                         [(r["id"],r["perUnit"],r["price"]) for r in first["rows"]])
        self.assertEqual(fixtures.rod_lengths(updated),
                         [n+d for n,d in zip(fixtures.rod_lengths(first),(-18,18))])
        self.assertTrue(all("price" not in r for r in quote_bom.for_technical(updated)["rows"]))

    def test_sales_move_stays_pending_until_approval(self):
        case = sales.QuoteBomTests()
        case.setUp()
        self.addCleanup(case.doCleanups)
        with case.db:
            enable_models(case.db)
        before = case.save([])
        case.assign()
        g, lower = before["lockPlan"]
        position = {g["id"]:dict(rule=dict(g["rule"], y=68)),
                    lower["id"]:dict(rule=lower["rule"], confirmed=lower.get("check",""))}
        new, other = locks.plan(before, overrides=position)
        self.assertEqual(lower["y"], other["y"])
        position[g["id"]]["confirmed"] = new.get("check","")
        task = case.task()
        api = sales.wb.engineering_changes
        with case.db:
            api.submit(case.db,task,"zhou",dict(version=task["version"],baseRevision=None,lockRules=position,
                                               reason="试装检查"),sales.wb.standard_parts)
        change = sales.engine.latest_change(case.db,task["id"])
        preview = json.loads(change["proposal"])["preview"]
        self.assertTrue(preview["parameters"]["lockHoleIds"])
        self.assertTrue(all(h["face"]=="door_right" for h in preview["parameters"]["holes"]))
        self.assertEqual(change["state"],"pending")
        self.assertEqual(case.line()["fields"]["materialBom"], before)
        self.assertTrue(any(r["label"].startswith("联动锁孔") for r in json.loads(change["differences"])))
        self.assertEqual(api.cabinet.previews(case.db,task["id"]),[])
