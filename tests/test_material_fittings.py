"""All trial fitting writes use a private, synthetic catalog and synthetic mesh files."""
import copy
import json
import tempfile
import unittest
from pathlib import Path

from test_material_catalog import A, B, C, D, seed, wb, prices
from workspace_common import Problem
import engineering_assembly as assembly
import material_fittings as fitting


class FittingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        path = self.root / "sample.sqlite3"
        seed(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.company = wb.COMPANY
        directory = self.root / "meshes"
        directory.mkdir()
        with self.db:
            for key, model in [(A, "JN-ATT-010"), (B, "JN-ATT-011"),
                               (C, "JN-MS813-ZINC"), (D, "JN-MS813-STAINLESS")]:
                meta = json.loads(prices.find(self.db, self.company, key)["metadata"])
                meta.update(modelCode=model, asset=model.lower()+"-v1", version=1, mesh=True, selectable=True)
                if key in (C, D):
                    meta.update(code="30102000002", name="MS813 小方锁")
                self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), key))
                w, h, d = fitting.defaults(meta)["size"]
                pts = [[0, 0, 0], [w, 0, 0], [0, h, d]] if key in (A, B) else [[0, 0, 0], [1, 0, 0], [0, 1, 1]]
                mesh = dict(parts=[dict(vertices=pts, triangles=[[0, 1, 2]])])
                (directory / (meta["asset"]+".json")).write_text(json.dumps(mesh), encoding="utf-8")

    def save(self, rules, key=A, revision=0, version=1):
        payload = dict(action="rules", id=key, version=version, revision=revision, rules=rules)
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return fitting.save(self.db, self.company, payload, "test", wb.now(), self.root)

    def part(self, key, count=1, **more):
        return dict(id=key, kind=key.split("-")[0], version=1, perUnit=count, **more)

    def bind(self, items, model="AE-101", side="right", width=600, height=800, depth=250):
        task = dict(company=self.company)
        rows = assembly.selections(self.db, task, [], None, items)
        spec = dict(model=model, doorHinge=side, material="SECC", thickness=1.5)
        return assembly.placement(task, spec, dict(width=width, height=height, depth=depth),
                                  rows, db=self.db, local=True)

    @staticmethod
    def cabinet(double, hand="right", width=600, height=800):
        span = (width - 10)/2 if double else width - 5
        faces = [dict(id="door_right" if double and right else "door",
                      width=span, height=height-6, thickness=2, origin=[width-2.5 if right else 2.5, 0, 3],
                      uAxis=[-1 if right else 1, 0, 0]) for right in ([False, True] if double else [hand == "right"])]
        return dict(parts=[], faces=faces, dimensions=dict(width=width, height=height, depth=250), doorHinge=hand)

    def test_assembly_freezes_root_rules_without_children_or_prices(self):
        record = json.loads(prices.find(self.db, self.company, A)["metadata"])
        self.save({"AE-101": dict(fitting.initial("box"), y=93)})
        sheet = dict(spec={"model": "AE-101"}, rows=[dict(id=A, depth=0), dict(id=A, depth=1)])
        fitting.attach_assembly(self.db, self.company, sheet, {A: dict(record, price="120")})
        self.save({}, revision=1)
        root, child = sheet["rows"]
        self.assertEqual(root["fitting"]["rules"]["AE-101"]["y"], 93)
        self.assertEqual(root["fitting"]["revision"], 1)
        self.assertNotIn("price", root["fitting"])
        self.assertNotIn("fitting", child)
        self.assertEqual(fitting.latest(self.db, self.company)[(A, 1)]["revision"], 2)

    def test_drawing_box_uses_back_face_and_large_lock_stays_upright(self):
        for key, code, model, size in [(A, "FJ.A4", "FJ.A4", [270, 230, 30]),
                                       (C, "30104000002", "JN-MS821-PLASTIC", [28, 117, 28])]:
            meta = json.loads(prices.find(self.db, self.company, key)["metadata"])
            meta.update(code=code, modelCode=model)
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), key))
            self.assertEqual(fitting.defaults(meta)["size"], size)
        for hand in ["left", "right"]:
            parts = self.bind([self.part(A), self.part(C)], side=hand)
            mesh = fitting.preview_mesh(self.cabinet(False, hand), parts, self.root)
            box, lock = mesh["parts"]
            self.assertGreater(box["vertices"][0][1], box["vertices"][2][1])
            self.assertGreater(lock["vertices"][2][2], lock["vertices"][0][2])
            self.assertAlmostEqual(lock["vertices"][0][0], 541.5 if hand == "left" else 58.5)

    def test_large_lock_width_reference_and_saved_rule_priority(self):
        for key, suffix in [(C, "PLASTIC"), (D, "STAINLESS")]:
            meta = json.loads(prices.find(self.db, self.company, key)["metadata"])
            meta.update(code="30104000002", modelCode="JN-MS821-"+suffix)
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), key))
            definition = fitting.defaults(meta)
            self.assertEqual({k:r["x"] for k,r in definition["rules"].items()}, {"AE-101":56,"AE-202":38})
            parts = self.bind([self.part(key)], "AE-202", "", 1000, 1100)
            mesh = fitting.preview_mesh(self.cabinet(True, "", 1000, 1100), parts, self.root)
            self.assertAlmostEqual(mesh["parts"][0]["vertices"][0][0], 500+2.5+38)
            saved = copy.deepcopy(definition)
            saved["rules"]["AE-202"]["x"] = 35
            saved["revision"] = 1
            item = dict(meta, id=key, meshUrl="sample")
            self.assertEqual(fitting.describe(item, {(key, 1):saved})["fitting"]["rules"]["AE-202"]["x"], 35)

    def test_pair_on_same_latch_side_for_each_cabinet(self):
        for model, hand, width, x in [("AE-101", "left", 600, 545), ("AE-101", "right", 600, 55),
                                      ("AE-202", "", 1000, 537.5)]:
            for article in (C, D):
                with self.subTest(hand=hand, article=article):
                    rows = self.bind([self.part(article, 2)], model, hand, width, 800)
                    mesh = self.cabinet(model == "AE-202", hand, width, 800)
                    locks = fitting.preview_mesh(mesh, rows, self.root)["parts"]
                    self.assertEqual([r["group"] for r in locks], ["door" if hand == "left" else "door_right"] * 2)
                    self.assertEqual([r["vertices"][0] for r in locks], [[x, 0, 598.5], [x, 0, 201.5]])

    def test_pair_turns_only_the_cam_into_the_top_and_bottom_frame(self):
        import mount_stud_rule
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            mount_stud_rule.register_door_brace(self.db,self.company,"test","t")
            mount_stud_rule.register_lock_brace(self.db,self.company,"test","t")
        parts = self.bind([self.part(C, 2)], "AE-202", "", 1000, 800)
        definition = parts[0]["trialFit"]
        rules = definition["instances"]
        self.assertEqual([(p["vertical"],p["y"]) for p in rules],[("top",50),("bottom",50)])
        source = self.root / "meshes" / (parts[0]["asset"]+".json")
        source.write_text(json.dumps(dict(parts=[
            dict(name="R_面板",vertices=[[0,0,0],[15,0,0],[0,17,0]],triangles=[[0,1,2]]),
            dict(name="R_锁舌",vertices=[[-44,0,-21],[-44,10,-21],[0,0,-21]],triangles=[[0,1,2]])])))
        self.assertEqual([p["x"] for p in rules], [55,55])
        groups = [dict(id=C+"/"+str(i),kind="MS813",face="door_right",rule=rule,
                       x=rule["x"],y=50 if i else 744,frame=rule["vertical"]) for i,rule in enumerate(rules)]
        mesh = fitting.preview_mesh(self.cabinet(True, "", 1000), parts, self.root, groups)
        upper,lower = [item["vertices"] for item in mesh["parts"]]
        self.assertEqual([upper[3],lower[3]],[[557.5,22,791],[557.5,22,9]])
        self.assertEqual([upper[1],lower[1]],[[572.5,0,747],[572.5,0,53]])

    def test_single_handedness_dual_door_seam_and_resizing(self):
        for model, hand in [("AE-101", "right"), ("AE-101", "left"), ("AE-202", "")]:
            double = model == "AE-202"
            for delta in [0, 100]:
                width = (1000 if double else 600) + delta
                height = 800 + delta
                for item in [A, B]:
                    for lock in [C, D]:
                        with self.subTest(model=model, hand=hand, item=item, lock=lock, height=height):
                            rows = self.bind([self.part(item), self.part(lock)], model, hand, width, height)
                            self.assertEqual(assembly.cad_accessories(rows), [])
                            mesh = self.cabinet(double, hand, width, height)
                            box, latch = fitting.preview_mesh(mesh, rows, self.root)["parts"]
                            self.assertEqual(box["group"], "door" if hand == "left" else "door_right")
                            self.assertEqual(box["group"], latch["group"])
                            lo, hi = box["bounds"]
                            self.assertEqual(lo[1:], [2, 63])
                            self.assertAlmostEqual((lo[0]+hi[0])/2, width*(.75 if double else .5))
                            x = width/2+37.5 if double else width-55 if hand == "left" else 55
                            self.assertEqual(latch["vertices"][0], [x, 0, height/2])
                            self.assertEqual(latch["vertices"][1][0]-x, -1 if hand == "left" else 1)
        self.assertFalse(fitting.latest(self.db, self.company))

    def test_saved_revision_is_independent_of_price_and_previous_display(self):
        original = [tuple(row) for row in self.db.execute("SELECT * FROM price_catalog")]
        rules = {"AE-101": dict(fitting.initial("box"), y=72.5),
                 "AE-101:left": dict(fitting.initial("box"), y=100)}
        saved = self.save(rules)
        self.assertEqual(saved["revision"], 1)
        first = self.bind([self.part(A)])
        self.assertEqual(first[0]["trialFit"]["instances"][0]["y"], 72.5)
        self.assertEqual(self.bind([self.part(A)], side="left")[0]["trialFit"]["instances"][0]["y"], 100)
        self.assertFalse(fitting.latest(self.db, "other-company"))
        with self.assertRaises(Problem):
            self.save({}, revision=0)
        with self.assertRaises(Problem):
            self.save({}, revision=1, version=2)
        self.save({}, revision=1)
        versions = fitting.history(self.db, self.company, A)["items"]
        self.assertEqual([r["revision"] for r in versions], [2, 1, 0])
        self.assertEqual(versions[1]["rules"], rules)
        self.assertNotIn("trialFit", self.bind([self.part(A)])[0])
        self.assertAlmostEqual(fitting.preview_mesh(self.cabinet(False), first, self.root)["parts"][0]["bounds"][0][2], 75.5)
        self.assertEqual(original, [tuple(row) for row in self.db.execute("SELECT * FROM price_catalog")])
        (self.root / "meshes/jn-att-010-v1.json").write_text("{}", encoding="utf-8")
        with self.assertRaises(Problem):
            self.save(rules, revision=2)

    def test_multiple_instances_and_per_project_override(self):
        local = dict(fitting.initial("box"), face="left", vertical="top", y=10)
        choices = [self.part(A), self.part(B, fitOverrides={"AE-202": [local]}), self.part(C)]
        before = copy.deepcopy(choices)
        rows = self.bind(choices, "AE-202", "", 1000)
        a, b, c = fitting.preview_mesh(self.cabinet(True, "", 1000), rows, self.root)["parts"]
        self.assertEqual([a["group"], b["group"], c["group"]], ["door_right", "door", "door_right"])
        self.assertAlmostEqual(b["bounds"][1][2], 787)
        self.assertEqual(choices, before)
        self.assertEqual(self.bind([self.part(B)])[0]["trialFit"]["instances"][0]["y"], 60)
        both = self.bind([self.part(B, 2)], "AE-202", "", 1000)
        self.assertEqual([r["face"] for r in both[0]["trialFit"]["instances"]], ["right", "left"])
        single = self.bind([self.part(B, 2, fitOverrides={"AE-101:right": [None, local]})])
        self.assertEqual(len(single[0]["trialFit"]["instances"]), 2)

    def test_limits_collision_and_invalid_inputs(self):
        for rows in [[self.part(A), self.part(B)], [self.part(B, 2)], [self.part(C), self.part(D)]]:
            with self.assertRaises(Problem):
                self.bind(rows)
        for invalid in [dict(width=200), dict(depth=70), dict(height=450)]:
            with self.assertRaises(Problem):
                self.bind([self.part(A)], **invalid)
        for bad in [dict(side="other"), dict(across="ratio", x=101), dict(turn=4),
                    dict(minWidth=800, maxWidth=300), dict(y=float("inf"))]:
            with self.assertRaises(Problem):
                self.save({"AE-101": {**fitting.initial("box"), **bad}})
        with self.assertRaises(Problem):
            self.save({"AE-101": fitting.initial("box")}, key=C)
        self.save({"AE-101": dict(fitting.initial("box"), minWidth=700),
                   "AE-202": dict(fitting.initial("box"), enabled=False)})
        self.assertNotIn("trialFit", self.bind([self.part(A)])[0])
        self.assertNotIn("trialFit", self.bind([self.part(A)], "AE-202", "", 1000)[0])
        self.assertIn("trialFit", self.bind([self.part(A)], width=700)[0])

    def test_stainless_document_boxes_have_independent_trial_rules(self):
        import ae_fastening
        for original, size in (("JN-ATT-010", [342.1, 430.8, 90]), ("JN-ATT-011", [255.1, 307.8, 90])):
            code = original + "-SS"
            meta = dict(code=code, modelCode=code, measure="piece", version=1, asset="sample", mesh=True)
            trial = fitting.defaults(meta)
            self.assertEqual((trial["template"], trial["size"]), ("box", size))
            row = dict(id=code, code=code, modelCode=code, name=code, modelVersion=1, fitting=trial, perUnit=1)
            for model, width in (("AE-101", 600), ("AE-202", 1200)):
                spec = dict(model=model, width=width, height=800, depth=250, hinge="right")
                box, = ae_fastening.boxes(dict(rows=[row], spec=spec), [], {})
                self.assertEqual(box["size"], size)
                self.assertIsNone(box["option"])
                self.assertEqual(box["points"], [])
            trial["rules"]["AE-101"]["y"] = 123
            carbon = fitting.defaults(dict(meta, code=original, modelCode=original))
            self.assertEqual(carbon["rules"]["AE-101"]["y"], 60)
            self.assertEqual(fitting.defaults(dict(meta, version=2))["rules"], {})
            self.assertEqual(fitting.defaults(dict(meta, modelCode=original))["rules"], {})

    def test_position_only_locks_keep_the_drawing_origin_and_do_not_cut(self):
        import ae_lockcuts
        for model, face in (("MS705-1", [28, 28]), ("MS713-3A", [33.5, 92]), ("MS830", [32, 201])):
            for finish in ("STEEL", "STAINLESS"):
                code = f"JN-{model}-{finish}"
                meta = json.loads(prices.find(self.db, self.company, C)["metadata"])
                meta.update(code=code, modelCode=code)
                self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), C))
                definition = fitting.defaults(meta)
                self.assertEqual(definition["trialLock"], model)
                self.assertEqual(definition["size"][:2], face)
                self.assertEqual(fitting.defaults(dict(meta, version=2))["rules"], {})
                self.assertEqual(fitting.defaults(dict(meta, modelCode="MS713-C"))["rules"], {})
                row = dict(code=code, modelCode=code, modelVersion=1, depth=0, fitting=definition)
                self.assertEqual(ae_lockcuts.resolve(dict(spec=dict(model="AE-101"), rows=[row]), [], {}), [])
                for cabinet, hand, width in (("AE-101", "left", 600), ("AE-101", "right", 600),
                                             ("AE-202", "right", 1000)):
                    part, = self.bind([self.part(C)], cabinet, hand, width)
                    placement = part["trialFit"]
                    self.assertEqual(placement["trialLock"], model)
                    position, = placement["instances"]
                    self.assertFalse(position["cut"])
                    self.assertEqual(position["side"], "outside")
                    double = cabinet == "AE-202"
                    mesh = fitting.preview_mesh(self.cabinet(double, hand, width), [part], self.root)
                    lock, = mesh["parts"]
                    origin, edge, top = lock["vertices"]
                    # The synthetic mesh is not centred. Its first vertex is the door datum.
                    self.assertEqual(origin[1:], [0, 400])
                    self.assertEqual(origin[0], 538.5 if double else (60.5 if hand == "right" else 539.5))
                    sign = -1 if model == "MS705-1" and hand == "right" else 1
                    self.assertEqual(edge[0] - origin[0], sign)
                    self.assertEqual(top[2] - origin[2], sign)

    def test_position_trial_rule_edit_is_isolated_and_cannot_request_machining(self):
        for key, finish in ((C, "STEEL"), (D, "STAINLESS")):
            code = "JN-MS713-3A-" + finish
            meta = json.loads(prices.find(self.db, self.company, key)["metadata"])
            meta.update(code=code, modelCode=code)
            self.db.execute("UPDATE price_catalog SET metadata=? WHERE id=?", (json.dumps(meta), key))
        self.db.commit()
        rules = fitting.defaults(meta)["rules"]
        rules["AE-101"].update(cut=True)
        with self.assertRaises(Problem):
            self.save(rules, C)
        rules["AE-101"].update(cut=False, x=63)
        saved = self.save(rules, C)
        self.assertEqual(saved["trialLock"], "MS713-3A")
        for key, expected in ((C, 63), (D, 58)):
            trial = self.bind([self.part(key)])[0]["trialFit"]
            self.assertEqual(trial["instances"][0]["x"], expected)
        with self.assertRaises(Problem):
            self.bind([self.part(D, fitOverrides={"AE-101": [dict(rules["AE-101"], cut=True)]})])

    def test_catalog_hides_prices_and_exposes_only_matching_models(self):
        def directory(role):
            return prices.directory(self.db, self.company, "accessory", role, self.root, None,
                                    quote="test", line="sample", office=True, picking={"model":"AE-101"})
        for role in ("engineering", "sales"):
            result = directory(role)
            self.assertFalse(result["canManage"])
            self.assertTrue(all(not r["price"] and r["fitting"]["template"] == "box" for r in result["items"]))
        self.assertIsNone(fitting.defaults(dict(code="JN-ATT-010", measure="metre", asset="sample", mesh=True, version=1)))
        self.assertEqual(fitting.defaults(dict(code="JN-ATT-010", modelCode="JN-ATT-010",
                                                measure="piece", asset="sample", mesh=True, version=2))["rules"], {})
