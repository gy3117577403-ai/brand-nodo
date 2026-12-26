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

    def upgrade_panel(self):
        meta = json.loads(self.db.execute("SELECT metadata FROM price_catalog WHERE id=?", (A,)).fetchone()[0])
        meta.update(version=2, asset="panel-11", modelArchive=[dict(version=1, asset=A, format="step")])
        with self.db:
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), A))

    def test_panel_schedule_and_support_plane_follow_cabinet(self):
        self.upgrade_panel()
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
        self.upgrade_panel()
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
        old = self.sheet(add(A), spec=SPEC)
        self.upgrade_panel()
        reopened = material_bom.compose(self.db, lib.COMPANY, "a", self.key, 1, dict(spec=SPEC, units=1), old, True)
        self.assertEqual(layout(reopened), layout(old))
        self.assertEqual(lib.by_code(reopened, A)["modelAsset"], A)
        fields = dict(SPEC, material="SPCC", quantity="1", unit="台", kind="cabinet", doorHinge="right")
        orig = dict(materialBom=old, catalogParts=quote_bom.picks(old))
        parts = quote_bom.selected(orig)
        pinned = list(fixing.explicit_rows(self.db, lib.COMPANY, [dict(parts[0], asset=A)]))
        self.assertEqual(pinned[0]["modelVersion"], 1)
        chosen = [dict(p, version=2) if p["id"] == A else p for p in parts]
        new = quote_bom.engineering_revision(self.db, lib.COMPANY, self.key, fields, orig, chosen, "a", None)
        self.assertEqual(lib.by_code(new, A)["modelVersion"], 2)
        self.assertEqual(layout(new)["parts"][0]["centre"], [300, 175, 700])
        self.assertEqual(layout(old)["parts"][0]["centre"], [300, 122.5, 400])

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
        for patch in [dict(modelVersion=3), dict(modelCode=B), dict(fitting=dict(revision=1)),
                      dict(code=B, modelCode=B, modelVersion=2)]:
            self.assertIsNone(fixing.kind(dict(row, **patch)))
