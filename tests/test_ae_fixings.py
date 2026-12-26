"""AE bracket / eye assembly. The catalog and all archived rows live in a temporary database."""
from copy import deepcopy
from decimal import Decimal
import json
import unittest

import test_ae_linkage as fx
import ae_fixings as fixing
import engineering_openings as openings
from workspace_common import Problem


SINGLE = dict(fx.SPEC, height=1000, hinge="right", depth=300)
WALL = {"type": "add", "id": "bracket"}


def offset():
    config = deepcopy(fixing.DEFAULT)
    config["wall"]["sync"] = False
    config["wall"]["points"][0].update(a=75, b=45, turn=1)
    config["ring"]["points"][0].update(a=60, b=15)
    return config


class FixingTests(unittest.TestCase):
    def setUp(self):
        self.lib = fx.LinkageTests()
        self.addCleanup(self.lib.doCleanups)
        self.lib.setUp()
        self.sheet = self.lib.sheet
        db = self.lib.db
        with db:
            for key, code in zip(("bracket", "tall", "lug", "plate"), (*fixing.WALL, fixing.PLATE)):
                item = dict(code=code, name=key, category="test", specification="test", modelCode=code,
                            unit="件", measure="piece", selectable=True, mesh=True, version=1, asset=key)
                db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                           (fx.COMPANY, key, "accessory", json.dumps(item), "8.25", "参考价", "", 1, 0))
                db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)",
                           (fx.COMPANY, key, '["AE-101"]' if key == "plate" else '["AE"]'))

    def test_height_boundary_independent_prices_and_quantities(self):
        for h, has_kit in ((999, False), (1000, True), (1001, True)):
            sheet = self.sheet(spec=dict(SINGLE, height=h), units=3)
            for code in (fixing.RING, fixing.PLATE):
                self.assertEqual([r["quantity"] for r in sheet["rows"] if r["code"] == code], [6] if has_kit else [])
            self.assertEqual(len(sheet.get("fixingPlan", {}).get("holes", [])), 2 if has_kit else 0)
        ring = fx.by_code(sheet, fixing.RING)
        plate = fx.by_code(sheet, fixing.PLATE)
        self.assertEqual(Decimal(plate["price"]), Decimal("8.25"))
        self.assertNotEqual(ring["price"], plate["price"])
        self.assertTrue(plate["charged"] and ring["charged"])
        change = dict(type="quantity", id=ring["id"], qty=1)
        single = self.sheet(change, spec=SINGLE)
        self.assertEqual(fx.by_code(single, fixing.PLATE)["perUnit"], 1)
        self.assertEqual(single["fixingPlan"]["stations"][0]["x"], 300)
        removed = self.sheet(dict(change, type="remove"), spec=SINGLE)
        self.assertNotIn("fixingPlan", removed)
        self.assertTrue({fixing.PLATE, fixing.RING}.isdisjoint(r["code"] for r in removed["rows"]))
        manual = self.sheet(dict(type="add", id=ring["id"]), spec=fx.SPEC)
        self.assertEqual(fx.by_code(manual, fixing.PLATE)["perUnit"], 2)
        self.assertEqual(fx.by_code(manual, fixing.RING)["perUnit"], 2)

    def test_both_brackets_four_factory_holes_per_cabinet_and_removal(self):
        for spec in (fx.SPEC, fx.DOUBLE):
            for key in ("bracket", "tall"):
                data = self.sheet(dict(WALL, id=key), spec=spec, units=2)
                plan = data["fixingPlan"]
                self.assertEqual(plan["issues"], [])
                self.assertEqual([p["source"] for p in plan["stations"]], ["native"]*4)
                self.assertFalse(plan["holes"])
                self.assertEqual(next(r["quantity"] for r in data["rows"] if r["id"] == key), 8)
        changed = self.sheet(WALL, dict(type="replace", id="bracket", target="tall", qty=4), spec=fx.DOUBLE)
        self.assertEqual([r["id"] for r in changed["rows"] if r["code"] in fixing.WALL], ["tall"])
        self.assertNotIn("fixingPlan", self.sheet(WALL, dict(type="remove", id="bracket"), spec=fx.DOUBLE))

    def test_handedness_stock_and_resizing_keep_world_datums(self):
        for spec in (SINGLE, dict(SINGLE, hinge="left"), fx.DOUBLE):
            sheet = self.sheet(WALL, spec=spec)
            plan = fixing.plan(sheet, override=offset(), stock={"wrap": {"thickness": 2}, "top": {"thickness": 2.5}})
            self.assertFalse(plan["issues"])
            at = plan["stations"][0]
            mirror = spec["model"] == "AE-101" and spec["hinge"] == "right"
            self.assertEqual((at["x"], at["z"]), (spec["width"]-75, spec["height"]-45))
            self.assertEqual(at["u"], 75 if mirror else spec["width"]-75)
            self.assertEqual(len(plan["holes"]), 3 if spec["model"] == "AE-101" else 1)
            if spec["model"] == "AE-101":
                self.assertEqual(plan["top"], 2.5)
                eye = plan["stations"][4]
                self.assertEqual((eye["x"], eye["y"], eye["u"], eye["v"]),
                                 (60, 175, 538 if mirror else 58, 122.9))
                self.assertEqual(plan["stations"][5]["x"], 540)
                enlarged = dict(sheet, spec=dict(spec, width=700, height=1150, depth=400))
                pts = fixing.plan(enlarged, override=offset())["stations"]
                self.assertEqual((pts[0]["x"], pts[0]["z"], pts[5]["x"], pts[5]["y"]), (625, 1105, 640, 225))

    def test_manual_holes_survive_reuse_move_disable_and_regeneration(self):
        sheet = self.sheet(WALL, spec=SINGLE)
        config = offset()
        back = fixing.plan(sheet, override=config)["holes"][0]
        manual = [dict(back, id="H8001")]
        payload = {"parameters": {"holes": deepcopy(manual)}}
        fixing.apply(payload, sheet, config)
        self.assertEqual(payload["fixingPlan"]["stations"][0]["source"], "manual")
        self.assertEqual(len(payload["parameters"]["holes"]), 3)
        self.assertNotIn("H8001", payload["parameters"]["fixingHoleIds"])
        self.assertEqual(openings.with_sources(payload), manual)
        config["ring"]["drill"] = False
        config["wall"]["points"][0]["a"] = 100
        next_payload = {"parameters": {"holes": openings.with_sources(payload)}}
        fixing.apply(next_payload, sheet, config)
        self.assertEqual(next_payload["parameters"]["fixingHoleIds"], ["H8002"])
        self.assertEqual(openings.with_sources(next_payload), manual)
        self.assertEqual(next_payload["fixingPlan"]["holes"][0]["u"], 100)
        self.assertFalse(fixing.plan(sheet, override=config)["stations"][4]["issue"])

    def test_conflicts_do_not_release_partial_hole_sets(self):
        sheet = self.sheet(WALL, spec=SINGLE)
        config = offset()
        manual = [dict(fixing.plan(sheet, override=config)["holes"][0], diameter=9)]
        with self.assertRaises(Problem):
            fixing.apply({"parameters": {"holes": manual}}, sheet, config)
        for kind, patch in (("wall", dict(a=22,b=20)), ("wall", dict(a=50,b=27.5)),
                            ("ring", dict(a=10)), ("ring", dict(a=300))):
            setup = offset()
            setup[kind]["points"][0].update(patch)
            plan = fixing.plan(sheet, override=setup)
            self.assertTrue(plan["issues"])
            self.assertEqual(plan["holes"], [])
        for invalid in (True, None, -1, 12, float("nan")):
            config["wall"]["diameter"] = invalid
            with self.assertRaises(Problem):
                fixing.options(config)

    def test_saved_bom_position_only_changes_and_history(self):
        original = self.sheet(WALL, spec=SINGLE, save=True)
        snapshot = deepcopy(original)
        fields = dict(SINGLE, material="SECC", doorHinge=SINGLE["hinge"], kind="cabinet", quantity=1, unit="台",
                      materialBom=original, catalogParts=fx.quotes.picks(original))
        parts = fx.quotes.selected(fields)
        next_sheet = fx.quotes.engineering_revision(self.lib.db, fx.COMPANY, self.lib.key, fields,
                                                    fields, parts, "a", None, fixing_settings=offset())
        self.assertEqual(next_sheet["total"], original["total"])
        self.assertEqual(original, snapshot)
        self.assertEqual(next_sheet["fixingPlan"]["stations"][0]["turn"], 1)
        self.assertNotIn("price", fx.quotes.for_technical(next_sheet)["rows"][0])
        self.assertNotIn("total", fx.quotes.for_technical(next_sheet))
        self.assertEqual(next_sheet["events"][0]["label"], "壁挂与吊装")
        old = dict(original)
        old.pop("fixingPlan")
        payload = {"parameters": {"holes": []}}
        fixing.apply(payload, old)
        self.assertEqual(payload, {"parameters": {"holes": []}})
        today = self.sheet(spec=SINGLE)
        fixing.read_archive(today, {"standardParts": []})
        self.assertNotIn("fixingPlan", today)
        self.assertFalse(any(fixing.kind(r) for r in today["rows"]))
        legacy = self.sheet(spec=SINGLE)
        fixing.read_archive(legacy, {"standardParts": [{"code": fixing.RING}]})
        self.assertEqual([fixing.kind(r) for r in legacy["rows"] if fixing.kind(r)], ["ring"])

    def test_explicit_rule_overrides_and_invalid_groups(self):
        self.lib.install(fixing=offset())
        sheet = self.sheet(WALL)
        self.assertEqual(sheet["fixingPlan"]["holes"][0]["u"], 925)
        override = self.sheet(WALL, fx.step(fixing=fixing.DEFAULT))
        self.assertFalse(override["fixingPlan"]["holes"])
        over = self.sheet(dict(WALL, qty=5))
        self.assertTrue(over["fixingPlan"]["issues"])
        with self.assertRaises(Problem):
            fixing.apply({"parameters": {"holes": []}}, over)

    def test_old_sales_handoff_uses_only_explicit_verified_models(self):
        import ae_lockcuts
        part = dict(id="bracket", code=fixing.WALL[0], perUnit=4, version=1, asset="bracket")
        payload = dict(assembly=[part], doorHinge="right",
                       parameters=dict(width=600, height=1000, depth=300, configuration=dict(kind="single"), holes=[]))
        request = ae_lockcuts.explicit(self.lib.db, fx.COMPANY, payload)
        fixing.apply(payload, request, offset())
        self.assertEqual(len(payload["fixingPlan"]["stations"]), 4)
        self.assertEqual(len(payload["fixingPlan"]["holes"]), 1)
        part["asset"] = "unverified"
        self.assertNotIn("fixingPlan", ae_lockcuts.explicit(self.lib.db, fx.COMPANY, payload))

    def test_engineering_preview_draft_and_cad_queue_share_exact_holes(self):
        import test_engineering_projects as engineering
        import mount_directory
        import mount_stud_rule

        local = engineering.ModelProjectTest()
        self.addCleanup(local.doCleanups)
        local.setUp()
        key = "accessory-model-9001"
        with local.db:
            for row in self.lib.db.execute("SELECT * FROM price_catalog"):
                item = list(row)
                if item[1] == "bracket":
                    item[1] = key
                local.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)", item)
                local.db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)",
                                 (fx.COMPANY, item[1], '["AE"]'))
            mount_stud_rule.register_wall(local.db, fx.COMPANY, "test", fx.wb.now())
            directory = mount_directory.directory(local.db, fx.COMPANY)
            match = dict(id=key, scope="AE-101:right", kind="material", task="match",
                         revision=directory["revision"], matchToken=directory["adaptations"][key]["matchToken"])
            mount_directory.update(local.db, fx.COMPANY, match, "test", fx.wb.now())
        created = local.request("/model-projects", local.local_project(
            model="AE-101", doorHinge="right", dimensions=dict(width="600", height="1000", depth="300")))
        ref = created["project"]["id"]
        draft = created["workingDraft"]
        value = dict(draft["value"], fixingSettings=offset(),
                     parts=[dict(id=key, kind="accessory", version=1, perUnit=4, name="bracket",
                                 code=fixing.WALL[0], specification="test", unit="件")])
        local.denied(409, lambda: local.project(ref, "/assembly", dict(value, doorHinge="left")))
        trial = local.project(ref, "/assembly", value)
        self.assertNotIn("price", trial["rows"][0])
        self.assertEqual([(p["kind"], p["source"]) for p in trial["fixingPlan"]["stations"]],
                         [("wall", "native")] * 4 + [("ring", "new")] * 2)
        self.assertEqual(len(trial["fixingPlan"]["holes"]), 2)
        self.assertFalse(fx.wb.engineering_cabinet.previews(local.db, ref, workspace=True))
        saved = local.project(ref, "/draft", dict(value=value, version=draft["version"], base=draft["base"]))
        self.assertEqual(saved["value"]["fixingSettings"], fixing.options(offset()))
        output = local.project(ref, "/generate", dict(version=saved["version"]))
        revision = output["workingPreview"]
        self.assertEqual(revision["fixingPlan"], trial["fixingPlan"])
        self.assertEqual(revision["holes"], [])
        queued, = fx.wb.engineering_cabinet.previews(local.db, ref, workspace=True)
        job = json.loads(queued["payload"])
        self.assertTrue(all("price" not in row for row in job["fixingRows"]))
        archived = self.sheet(spec=fx.SPEC)
        fixing.read_archive(archived, job)
        self.assertEqual({r["code"] for r in archived["rows"] if fixing.kind(r)},
                         {fixing.WALL[0], fixing.PLATE, fixing.RING})
        ids = job["parameters"]["fixingHoleIds"]
        self.assertEqual([h for h in job["parameters"]["holes"] if h["id"] in ids], trial["fixingPlan"]["holes"])
