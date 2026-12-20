"""Placement releases use only a temporary mesh and an in-memory synthetic catalog."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import test_mount_reviews as kit
import fitting_models
import material_fittings as fit
import mount_editions as editions
import mount_reviews as reviews
import mount_supports as supports
from workspace_common import Problem


class SupportTests(unittest.TestCase):
    def setUp(self):
        self.source = kit.ReviewTests()
        self.addCleanup(self.source.doCleanups)
        self.source.setUp()
        self.db = self.source.db
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root/"meshes").mkdir()
        mesh = dict(vertices=[[0,0,0],[270,0,0],[270,230,30],[0,230,30]], triangles=[[0,1,2],[0,2,3]])
        (self.root/"meshes"/"box-v1.json").write_text(json.dumps(dict(parts=[mesh])), encoding="utf-8")
        item = dict(code="FJ.A4", modelCode="FJ.A4", name="box", category="test", specification="test",
                    unit="件", measure="piece", selectable=True, mesh=True, version=1, asset="box-v1")
        with self.db:
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                            (kit.COMPANY, "box", "accessory", json.dumps(item), "8.25", "参考价", "", 1, 0))
            self.db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)",
                            (kit.COMPANY, "box", '["AE"]'))

    def trial(self, data):
        return reviews.trial(self.db, kit.COMPANY, dict(data, placementTools=True), self.root)

    def request(self, key="box", scope=kit.LEFT):
        data = dict(self.source.request(key, scope), dims=dict(width=600, height=800, depth=350))
        support = self.trial(data)["support"]
        choice = (dict(kind="window", side="right", parent=support["parent"], version=support["version"])
                  if key == "cover" else dict(kind="panel", board="mount", inside=False, x=11.5, y=23, turn=1))
        return dict(data, operation="place", placement=choice, supportToken=support["token"])

    def save(self, data):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return reviews.save(self.db, kit.COMPANY, data, "Tester", "2026-01-01T01:23:45+00:00", self.root)

    def test_first_panel_is_explicit_and_scoped(self):
        meta = dict(code="CUSTOM-NEW", modelCode="CUSTOM-NEW", name="bracket", category="test",
                    specification="test", unit="件", measure="piece", selectable=True,
                    mesh=True, version=1, asset="box-v1", customModel=True)
        with self.db:
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                            (kit.COMPANY, "new", "accessory", json.dumps(meta), "0", "", "", 1, 0))
            self.db.execute("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)",
                            (kit.COMPANY, "new", '["AE-101"]'))
        before = reviews.index(self.db, kit.COMPANY)["new"]
        self.assertTrue(before[kit.LEFT]["newPanel"])
        self.assertNotIn("AE-202", before)
        with self.assertRaises(Problem):
            self.save(self.source.request("new", kit.LEFT))
        request = dict(self.request("new"), directRelease=True)
        with self.assertRaises(Problem):
            self.save(request)  # No layout selected yet.
        self.assertEqual(before, reviews.index(self.db, kit.COMPANY)["new"])
        request["placement"]["layout"] = dict(across="right", vertical="ratio", seat="model", gap=3,
                                              measure="edge", fit="strict", clearance=4)
        request["placement"].update(x=24, y=40)
        result = self.save(request)
        self.assertEqual(result["state"], "pending")
        after = reviews.index(self.db, kit.COMPANY)["new"]
        self.assertEqual(after[kit.RIGHT], before[kit.RIGHT])
        self.assertEqual(after[kit.LEFT]["active"]["placement"], request["placement"])
        item = dict(id="new", version=1)
        reviews.confirmed_picks(self.db, kit.COMPANY, "AE-101", [item])
        self.assertEqual(item["confirmedMounts"], {kit.LEFT: result["revision"]})
        with self.assertRaises(Problem):
            self.save(dict(self.source.request("new", kit.LEFT), restore=1))

    def test_scope_evidence_and_manual_position(self):
        original = self.source.save(self.source.request("box", kit.LEFT))
        data = self.request()
        saved = self.save(data)
        self.assertEqual(saved["state"], "pending")
        index = reviews.index(self.db, kit.COMPANY)["box"]
        self.assertEqual(index[kit.LEFT]["history"][1]["revision"], original["revision"])
        self.assertEqual(index[kit.LEFT]["history"][1]["state"], "confirmed")
        self.assertNotIn("active", index[kit.RIGHT])
        with self.assertRaises(Problem):
            self.save(data)
        current = editions.current(self.db, kit.COMPANY)
        sheet = self.trial(self.source.request("box", kit.LEFT))
        row = supports.row_of(sheet, "box")
        self.assertEqual(row["fitting"]["datum"]["surface"], "mount")
        part = dict(id="box", version=1)
        editions.sync_instances(dict(assembly=[part]), sheet)
        self.assertEqual(part["trialFit"]["instances"][0]["x"], 11.5)
        old = reviews.build(self.db, kit.COMPANY, "box", kit.LEFT, data["dims"])
        manual = dict(id="box", version=1, fitOverrides={kit.LEFT: [dict(x=55)]})
        editions.attach(self.db, kit.COMPANY, old, current, project_parts=[manual])
        self.assertEqual(supports.row_of(old, "box")["fitting"]["template"], "box")
        self.assertTrue(supports.row_of(old, "box")["mountEdition"]["local"])
        reverted = self.save(dict(self.source.request("box", kit.LEFT), restore=1))
        self.assertEqual(reverted["edition"]["restore"], 1)
        self.assertEqual(reverted["state"], "pending")
        pinned = reviews.build(self.db, kit.COMPANY, "box", kit.LEFT, data["dims"])
        editions.attach(self.db, kit.COMPANY, pinned, current)
        self.assertEqual(supports.row_of(pinned, "box")["fitting"]["datum"]["surface"], "mount")

    def test_invalid_or_stale_support_cannot_publish(self):
        data = self.request()
        for change in [dict(x=800), dict(inside=True), dict(board="door:left"),
                       dict(board="back", inside=True), dict(turn=4)]:
            with self.subTest(change=change), self.assertRaises(Problem):
                self.save(dict(data, placement={**data["placement"], **change}))
        with self.assertRaises(Problem):
            self.save(dict(data, supportToken="stale"))
        self.assertEqual(editions.current(self.db, kit.COMPANY), {})

    def test_editable_layout_uses_rotated_edges_across_sizes(self):
        data = self.request()
        layout = dict(across="right", vertical="ratio", seat="model", gap=3, measure="edge",
                      fit="strict", clearance=12)
        choice = dict(data["placement"], layout=layout, x=24, y=40)
        for change in (dict(across="hinge"), dict(measure="guess"), dict(seat="free"),
                       dict(gap=False), dict(clearance=25), dict(fit="stretch"), dict(pin=[0,0,0])):
            with self.subTest(change=change), self.assertRaises(Problem):
                self.save(dict(data, placement=dict(choice, layout=dict(layout, **change))))
        with self.assertRaises(Problem):
            self.save(dict(data, placement=dict(choice, y=110)))
        result = self.save(dict(data, placement=choice))
        self.assertEqual(result["state"], "pending")
        # Assert output coordinates of the compiled CAD transform, independent
        # of the editing UI and not just the JSON rule representation.
        for w, h in ((600, 800), (720, 960)):
            spec = dict(width=w, height=h, depth=350)
            sheet = self.trial(dict(self.source.request("box", kit.LEFT), dims=spec))
            board = sheet["structurePlan"]
            part = dict(id="box", version=1)
            editions.sync_instances(dict(assembly=[part]), sheet)
            matrix, = fitting_models.matrices(dict(dimensions=spec, doorHinge="left"), [part],
                                               {"door":{"thickness":2}}, board)
            def world(k, point):
                return sum(matrix[4*i+k]*v for i,v in enumerate((*point, 1)))
            bounds = part["trialFit"]["bounds"]
            corners = [(x,y,z) for x in (bounds[0][0], bounds[1][0])
                       for y in (bounds[0][1], bounds[1][1]) for z in (bounds[0][2], bounds[1][2])]
            left, bottom = board.get("origin") or (27.5, 17.5)
            self.assertAlmostEqual(max(world(0,p) for p in corners), left+board["width"]-24)
            self.assertAlmostEqual(sum(world(2,p) for p in corners)/8, bottom+board["height"]*.4)
            self.assertAlmostEqual(max(world(1,p) for p in corners), 350-25-board["gauge"]["mount"]-3)
            self.assertEqual(supports.row_of(sheet, "box")["mountEdition"]["placement"], choice)

    def test_fixed_nonstandard_keeps_original_pin_and_range(self):
        # Imported, asymmetric mounting point, known bounds and model digest.
        _, _, bounds, digest = fit.read_asset(self.root, "box-v1")
        datum = dict(mode="fixed", surface="mount", pin=[25,30,0], normal=[0,0,1], offset=2, twist=0, pitch=0)
        rule = dict(enabled=True, face="right", side="outside", turn=0, across="center",
                    vertical="center", x=0, y=0, minWidth=500)
        definition = dict(template="panel", size=[270,230,30], bounds=bounds, digest=digest,
                          datum=datum, rules={"AE-101":rule}, revision=1)
        with self.db:
            meta = json.loads(self.db.execute("SELECT metadata FROM price_catalog WHERE id='box'").fetchone()[0])
            meta.update(customModel=True, code="CUSTOM-01", modelCode="CUSTOM-01", modelFormat="json")
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id='box'", (json.dumps(meta),))
            self.db.execute("INSERT INTO material_fitting_rules VALUES(?,?,?,?,?,?,?)",
                            (kit.COMPANY,"box",1,1,"Tester","2026-01-01",json.dumps(definition)))
        data = self.request()
        layout = dict(across="left", vertical="bottom", seat="+x", gap=4, measure="edge",
                      fit="contain", clearance=20)
        choice = dict(data["placement"], layout=layout, x=0, y=32)
        result = self.save(dict(data, placement=choice))
        active = result["edition"]["baseRule"]
        self.assertEqual(active["datum"]["normal"], [-1,0,0])
        self.assertEqual(active["rules"]["AE-101"]["minWidth"], 500)
        self.assertEqual(self.trial(self.source.request("box", kit.LEFT))["support"]["datum"], datum)
        data = self.request()
        choice.update(x=60, y=60, turn=0, layout=dict(layout, seat="model", measure="pin", gap=2))
        restored = self.save(dict(data, placement=choice))["edition"]["baseRule"]
        self.assertEqual(restored["datum"]["pin"], datum["pin"])
        self.assertEqual(fit.latest(self.db, kit.COMPANY)["box",1], definition)

    def test_window_requires_matching_parent(self):
        data = self.request("cover")
        for change in [dict(parent="cover"), dict(version=2), dict(clearance=500)]:
            with self.subTest(change=change), self.assertRaises(Problem):
                self.save(dict(data, placement={**data["placement"], **change}))
        saved = self.save(dict(data, placement=dict(data["placement"], clearance=1)))
        self.assertEqual(saved["edition"]["placement"]["parent"], "base")
        sheet = self.trial(self.source.request("cover", kit.LEFT))
        child = next(x for x in sheet["fixingPlan"]["outfit"]["parts"] if x["kind"] == "cover")
        self.assertEqual((child["side"], child["parent"]), ("right", "base"))
