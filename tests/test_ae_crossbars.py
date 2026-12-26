"""Fixed AE rows. Work only against a temporary test catalogue."""
import json
import unittest
from copy import deepcopy

import ae_crossbars as bars
import ae_fixings as fixing
import ae_linkage
import material_bom
import quote_bom
import test_ae_linkage as lib
from workspace_common import Problem

SPEC = dict(lib.SPEC, width=600, height=800, depth=250, thickness=1.5, hinge="right")
A, B = bars.CODES


def add(code, qty=1):
    return dict(type="add", id=code, qty=qty)


def position(lift, offset=0):
    return dict(lift=lift, offset=offset)


def set_rows(positions):
    return dict(type="linkage", id="AE-101", settings=dict(fixing=dict(fixing.DEFAULT, crossbars=positions)))


def layout(sheet):
    return sheet["fixingPlan"]["crossbars"]


class CrossbarTests(unittest.TestCase):
    def setUp(self):
        fixture = lib.LinkageTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        self.sheet = fixture.sheet
        self.key = fixture.key
        self.db = fixture.db
        with self.db:
            for code, price in [(A, "15.5"), (B, "12")]:
                item = dict(code=code, name=code, category="test", specification="test", modelCode=code,
                            unit="件", measure="piece", selectable=True, mesh=True, version=1, asset=code)
                self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                                (lib.COMPANY, code, "accessory", json.dumps(item), price, "业务价", "", 1, 0))
                self.db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)",
                                (lib.COMPANY, code, '["AE-101","AE-202"]'))

    def upgrade(self, code):
        meta = json.loads(self.db.execute("SELECT metadata FROM price_catalog WHERE id=?", (code,)).fetchone()[0])
        meta.update(version=2, asset="panel-11" if code == A else "bracket-recess",
                    modelArchive=[dict(version=1, asset=code, format="step")])
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), code))

    def test_recessed_bracket_seats_ear_and_recesses_towards_back(self):
        self.upgrade(A)
        self.upgrade(B)
        for spec in (SPEC, dict(SPEC, hinge="left", height=1000, depth=200),
                     dict(lib.DOUBLE, height=800), dict(lib.DOUBLE, height=1000)):
            x, d = spec["width"]/2, spec["depth"]
            panel_only = self.sheet(add(A, None), spec=spec)
            self.assertTrue(all(p["code"] == A for p in layout(panel_only)["parts"]))
            alone = self.sheet(add(B, None), spec=spec, units=2)
            self.assertEqual(lib.by_code(alone, B)["quantity"], 2)
            bracket, = layout(alone)["parts"]
            self.assertEqual(bracket["modelVersion"], 2)
            self.assertEqual(bracket["centre"], [x,d-75,125])
            self.assertEqual(bracket["bounds"], [x-249,d-76.5,90.5,x+249,d-30,159.5])
            self.assertEqual(bracket["points"], [[x+a,d-75,b] for a in (-238,238) for b in (112.5,137.5)])
            self.assertEqual(bracket["gauge"], 1.5)
            mixed = self.sheet(add(B, None), add(A, None), spec=spec)
            self.assertFalse(layout(mixed)["issues"])
            self.assertEqual([p for p in layout(mixed)["parts"] if p["code"] == B], [bracket])
            self.assertEqual([p for p in layout(mixed)["parts"] if p["code"] == A], layout(panel_only)["parts"])
            self.assertEqual(mixed["fixingPlan"]["holes"], panel_only["fixingPlan"]["holes"])
            self.assertNotIn("kits", layout(mixed))
            self.assertEqual(layout(quote_bom.for_technical(mixed)), layout(mixed))

    def test_recessed_extra_rows_height_changes_and_manual_positions(self):
        self.upgrade(A)
        self.upgrade(B)
        for h in (800, 1000):
            sheet = self.sheet(add(A, None), add(B, 2), spec=dict(SPEC, height=h))
            self.assertFalse(layout(sheet)["issues"])
            rows = [p for p in layout(sheet)["parts"] if p["code"] == B]
            self.assertEqual(rows[0]["centre"], [300,175,125])
            self.assertEqual(rows[1]["centre"][:2], [300,175])
            self.assertGreaterEqual(abs(rows[1]["centre"][2]-125), 69)
        old = self.sheet(add(B), spec=SPEC)
        for h, centre in [(900,[300,122.5,450]), (1000,[300,175,125])]:
            spec = dict(SPEC, height=h)
            old = material_bom.compose(self.db, lib.COMPANY, "a", self.key, 1, dict(spec=spec, units=1), old, True)
            part, = layout(old)["parts"]
            self.assertEqual(part["centre"], centre)
            self.assertEqual(part["bounds"][1::3], [centre[1]-1.5, centre[1]+45])
        custom = {A:[position(180)], B:[position(-95, 12)]}
        steps = [add(A), add(B), set_rows(custom)]
        moved = self.sheet(*steps, spec=SPEC)
        self.assertEqual(next(p for p in layout(moved)["parts"] if p["code"] == B)["centre"], [300,134.5,305])
        steps.append(dict(type="remove", id=B))
        removed = self.sheet(*steps, spec=SPEC)
        self.assertEqual(removed["fixingPlan"]["settings"]["crossbars"], {A:custom[A]})
        restored = self.sheet(*steps, add(B), spec=SPEC)
        self.assertEqual(next(p for p in layout(restored)["parts"] if p["code"] == B)["centre"], [300,175,125])
        invalid = self.sheet(add(B), set_rows({B:[position(0, 60)]}), spec=SPEC)
        self.assertIn("进深", layout(invalid)["issues"][0])

    def test_panel_schedule_and_support_plane_follow_cabinet(self):
        self.upgrade(A)
        for spec, levels in [(SPEC, [700, 550, 400, 250]),
                             (dict(SPEC, height=1000, depth=200, hinge="left"), [900, 750, 600, 450, 300]),
                             (dict(lib.DOUBLE, height=1000), [900, 750, 600, 450, 300]),
                             (dict(SPEC, height=900), [800])]:
            before = self.sheet(spec=spec).get("fixingPlan", {})
            self.assertNotIn("crossbars", before)
            result = self.sheet(add(B), add(A, None), spec=spec, units=2)
            row = lib.by_code(result, A)
            self.assertEqual((row["modelVersion"], row["modelAsset"]), (2, "panel-11"))
            self.assertEqual((row["perUnit"], row["quantity"]), (len(levels), 2*len(levels)))
            plan = layout(result)
            self.assertFalse(plan["issues"])
            self.assertNotIn("kits", plan)
            self.assertEqual(result["fixingPlan"]["holes"], before.get("holes", []))
            parts = [p for p in plan["parts"] if p["code"] == A]
            x, y = spec["width"]/2, spec["depth"]-75
            self.assertEqual([p["centre"] for p in parts], [[x,y,z] for z in levels])
            for p, z in zip(parts, levels):
                self.assertEqual(p["points"], [[x+a,y,z+b] for a in (-238,238) for b in (-12.5,12.5)])
                self.assertEqual(p["bounds"][1::3], [y-2,y+8])
            self.assertEqual(lib.by_code(result, B)["perUnit"], 1)
            self.assertEqual(layout(quote_bom.for_technical(result)), plan)

    def test_panel_resize_preserves_custom_counts_and_positions(self):
        self.upgrade(A)
        tall = dict(SPEC, height=1000)
        picked = dict(add(A, 4), spec=SPEC)
        self.assertEqual(lib.by_code(self.sheet(picked, spec=tall), A)["perUnit"], 5)
        self.assertEqual(lib.by_code(self.sheet(dict(picked, qty=3), spec=tall), A)["perUnit"], 3)
        old = self.sheet(add(A, None), spec=SPEC)
        new = material_bom.compose(self.db, lib.COMPANY, "a", self.key, 1, dict(spec=tall, units=1), old, True)
        self.assertEqual(lib.by_code(new, A)["perUnit"], 5)
        self.assertEqual(lib.by_code(old, A)["perUnit"], 4)
        custom = {A:[position(230, 12)], B:[position(-300)]}
        steps = [picked, add(B), dict(set_rows(custom), spec=SPEC)]
        steps[1].update(spec=SPEC)
        changed = self.sheet(*steps, spec=tall)
        self.assertEqual(lib.by_code(changed, A)["perUnit"], 4)
        self.assertEqual(next(p for p in layout(changed)["parts"] if p["code"] == A)["position"], custom[A][0])
        removed = self.sheet(*steps, dict(type="remove", id=A), spec=SPEC)
        self.assertEqual(removed["fixingPlan"]["settings"]["crossbars"], {B: custom[B]})
        restored = self.sheet(*steps, dict(type="remove", id=A), add(A, None), spec=SPEC)
        self.assertEqual([p["centre"][2] for p in layout(restored)["parts"] if p["code"] == A],
                         [700, 550, 400, 250])

    def test_archive_and_engineering_reselection_with_same_sku_and_quantity(self):
        old = self.sheet(add(A), add(B), spec=SPEC)
        self.upgrade(A)
        self.upgrade(B)
        reopened = material_bom.compose(self.db, lib.COMPANY, "a", self.key, 1, dict(spec=SPEC, units=1), old, True)
        self.assertEqual(layout(reopened), layout(old))
        for code in (A, B):
            self.assertEqual(lib.by_code(reopened, code)["modelAsset"], code)
        fields = dict(SPEC, material="SPCC", quantity="1", unit="台", kind="cabinet", doorHinge="right")
        orig = dict(materialBom=old, catalogParts=quote_bom.picks(old))
        parts = quote_bom.selected(orig)
        pinned = list(fixing.explicit_rows(self.db, lib.COMPANY, [dict(p, asset=p["id"]) for p in parts]))
        self.assertEqual({p["code"]:p["modelVersion"] for p in pinned}, {A:1,B:1})
        chosen = [dict(p, version=2) if p["id"] in (A,B) else p for p in parts]
        new = quote_bom.engineering_revision(self.db, lib.COMPANY, self.key, fields, orig, chosen, "a", None)
        for code in (A, B):
            self.assertEqual(lib.by_code(new, code)["modelVersion"], 2)
        updated = {p["code"]:p for p in layout(new)["parts"]}
        self.assertEqual(updated[A]["centre"], [300, 175, 700])
        self.assertEqual(updated[B]["centre"], [300, 175, 125])
        self.assertNotIn("modelVersion", updated[A])
        prior = next(p for p in layout(old)["parts"] if p["code"] == B)
        self.assertEqual(prior["bounds"][1::3], [76, 122.5])
        self.assertNotIn("modelVersion", prior)

    def test_optional_two_skus_per_unit_and_prices(self):
        for spec in (SPEC, lib.DOUBLE):
            self.assertNotIn("crossbars", self.sheet(spec=spec).get("fixingPlan", {}))
            result = self.sheet(add(A, 2), add(B), spec=spec, units=3)
            rows = [lib.by_code(result, code) for code in (A, B)]
            self.assertEqual([r["quantity"] for r in rows], [6, 3])
            self.assertEqual([r["total"] for r in rows], ["93.0000", "36.0000"])
            plan = layout(result)
            self.assertFalse(plan["issues"])
            self.assertEqual(len({p["centre"][2] for p in plan["parts"]}), 3)
            self.assertNotIn("kits", plan)
            self.assertEqual(result["fixingPlan"]["holes"], [])
        with self.db:
            self.db.execute("UPDATE price_catalog SET price=NULL WHERE id=?", (B,))
        self.assertIsNone(lib.by_code(self.sheet(add(B), spec=SPEC), B)["price"])

    def test_swap_keeps_mounts_resize_preserves_offsets_and_manual_holes(self):
        def sample(code, spec=SPEC):
            picked = self.sheet(add(code), set_rows({code: [position(40, 18)]}), spec=spec)
            self.assertFalse(layout(picked)["issues"])
            original = [dict(type="circle", face="left", u=50, v=300, diameter=6, id="H21")]
            job = dict(parameters=dict(holes=deepcopy(original)))
            fixing.apply(job, picked)
            baseline = dict(parameters=dict(holes=deepcopy(original)))
            fixing.apply(baseline, self.sheet(spec=spec))
            self.assertEqual(job["parameters"], baseline["parameters"])
            self.assertTrue(any(h["id"] == "H21" for h in job["parameters"]["holes"]))
            return layout(picked)["parts"][0]
        panel, bracket = sample(A), sample(B)
        self.assertEqual(panel["points"], bracket["points"])
        self.assertEqual(panel["points"], [[x, 140.5, z] for x in (62, 538) for z in (427.5, 452.5)])
        self.assertEqual(panel["size"], [498, 69, 10])
        self.assertEqual(bracket["size"], [498, 69, 46.5])
        self.assertEqual([panel["bounds"][1], bracket["bounds"][1]], [138.5, 94])
        bigger = sample(B, dict(SPEC, width=800, height=1000, depth=300, hinge="left"))
        self.assertEqual(bigger["centre"], [400, 165.5, 540])
        self.assertEqual(bracket["size"], bigger["size"])

    def test_collision_and_envelope_block_application(self):
        for spec, pos, issue in [
                (SPEC, position(68.9), "同排"), (dict(SPEC, width=500), position(-150), "净宽"),
                (SPEC, position(395), "排高"), (SPEC, position(-150, -60), "进深")]:
            selected = self.sheet(add(A), add(B), set_rows({A:[position(0)], B:[pos]}), spec=spec)
            self.assertTrue(any(issue in s for s in selected["warnings"]))
            with self.assertRaises(Problem):
                fixing.apply({"parameters":{"holes":[]}}, selected)
        touching = self.sheet(add(A), add(B), set_rows({A:[position(0)], B:[position(69)]}), spec=SPEC)
        self.assertFalse(layout(touching)["issues"])
        row = dict(code=A, id=A, perUnit=1)
        for kind, y, issue in [("innerDoor", 150, "开合"), ("innerDoor", 120, "内门"), ("interior", 120, "扩展轨")]:
            obstacle = dict(kind="leaf", name="扩展轨", bounds=[10, y, 50, 590, y+10, 680])
            plan = bars.arrange([row], SPEC, {}, {}, 1.5, {kind:dict(parts=[obstacle])})
            self.assertIn(issue, plan["issues"][0])
        self.assertTrue(bars.arrange([dict(row, perUnit=13)], SPEC, {}, {}, 1.5, {})["issues"])

    def test_defaults_do_not_change_selection_or_previous_versions(self):
        old = self.sheet(add(A), spec=SPEC, save=True)
        settings = deepcopy(old["linkage"]["settings"])
        positions = {A:[position(0), position(-125)], B:[position(125, 8)]}
        settings["fixing"] = dict(old["fixingPlan"]["settings"], crossbars=positions)
        request = dict(action="linkage", model="AE-101", revision=old["linkage"]["revision"], settings=settings)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            self.assertEqual(ae_linkage.save(self.db, lib.COMPANY, request, "test", "t")["settings"], settings)
            with self.assertRaises(Problem):
                ae_linkage.save(self.db, lib.COMPANY, request, "test", "t")
        self.assertNotIn("crossbars", self.sheet(spec=SPEC).get("fixingPlan", {}))
        fresh = self.sheet(add(A, 2), spec=SPEC)
        self.assertEqual([p["position"] for p in layout(fresh)["parts"]], positions[A])
        self.assertEqual(len(layout(old)["parts"]), 1)
        technical = quote_bom.for_technical(fresh)
        self.assertEqual(layout(technical), layout(fresh))
        self.assertNotIn("price", lib.by_code(technical, A))
        fixing.read_archive(old, {"fixingRows":[], "fixingPlan":{"stations":[]}, "assembly":[{"id":A}]})
        self.assertNotIn("crossbars", old["fixingPlan"])
        self.assertEqual(lib.by_code(old, A)["perUnit"], 1)

    def test_position_revision_uses_the_frozen_bom_even_after_price_change(self):
        prior = self.sheet(add(A), add(B), spec=lib.DOUBLE)
        fields = dict(lib.DOUBLE, material="SPCC", quantity="1", unit="台", kind="cabinet")
        parts = [dict(id=r["id"], perUnit=r["perUnit"], name=r["name"], version=r["modelVersion"])
                 for r in quote_bom.roots(prior)]
        original = dict(materialBom=prior, catalogParts={"accessory":parts})
        old = deepcopy(prior)
        with self.db:
            self.db.execute("UPDATE price_catalog SET price='94.5' WHERE id=?", (A,))
        settings = dict(prior["fixingPlan"]["settings"], crossbars={A:[position(120, 42)], B:[position(-140)]})
        moved = quote_bom.engineering_revision(self.db, lib.COMPANY, self.key, fields, original, parts, "A", None,
                                              fixing_settings=settings)
        self.assertEqual(moved["events"][0]["label"], "1U 面板与支架")
        self.assertEqual(sorted(p["position"]["lift"] for p in layout(moved)["parts"]), [-140, 120])
        self.assertEqual(moved["fixingPlan"]["holes"], prior["fixingPlan"]["holes"])
        self.assertEqual(lib.by_code(moved, A)["price"], lib.by_code(old, A)["price"])
        self.assertEqual(float(lib.by_code(moved, A)["price"]), 15.5)
        self.assertEqual(prior, old)

    def test_strict_position_format_and_model_revision(self):
        for config in [{B:[position(True)]}, {B:[position(1)]*13}, {A:[dict(lift=0)]},
                       {A:[position(0, float("nan"))]}, {"other":[]}, {A:[dict(position(0), drill=True)]}]:
            with self.assertRaises(Problem):
                bars.options(config)
        row = dict(code=A, modelVersion=1, modelCode=A)
        self.assertEqual(fixing.kind(row), "crossbars")
        self.assertEqual(fixing.kind(dict(row, modelVersion=2)), "crossbars")
        self.assertEqual(fixing.kind(dict(code=B, modelCode=B, modelVersion=2)), "crossbars")
        for patch in [dict(modelVersion=3), dict(modelCode=B), dict(fitting=dict(revision=1)),
                      dict(code=B, modelCode=B, modelVersion=3)]:
            self.assertIsNone(fixing.kind(dict(row, **patch)))
