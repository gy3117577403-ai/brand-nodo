"""Physical panel and component registry. Synthetic catalog, no production records."""
from copy import deepcopy
import json
import unittest

import test_mount_reviews as fixture
import mount_directory as directory
import mount_registry as registry
import mount_reviews as reviews
import mount_supports as supports
from workspace_common import Problem


class RegistryTests(unittest.TestCase):
    def test_cabinet_profiles_keep_physical_identities(self):
        single = {b["id"]: b for b in registry.boards("AE-101")}
        double = {b["id"]: b for b in registry.boards("AE-202")}
        self.assertIn("door", single)
        self.assertNotIn("door", double)
        self.assertEqual(double["door:left"]["hand"], "left")
        self.assertEqual(double["door:right"]["hand"], "right")
        self.assertEqual(single["mount"]["faces"], ["front"])
        self.assertNotIn("inner", single)
        plan = {"innerDoor": {"parts": [{"kind": "leaf"}]}}
        for model, expected in [("AE-101", True), ("AE-202", False)]:
            available = registry.trial_boards(dict(fixingPlan=plan, spec=dict(model=model)))
            self.assertEqual(any(b["id"] == "inner" for b in available), expected)
        # A new profile inherits only its own declared planes, not the union.
        design = deepcopy(registry.SOURCE)
        design["cabinets"]["sample"] = dict(profile="sample", leaves=1)
        design["profiles"]["sample"] = dict(back=dict(design["profiles"]["ae"]["back"], faces=["inside"]))
        result = registry.boards("sample", source=design)
        self.assertEqual([(b["id"], b["faces"]) for b in result], [("back", ["inside"])])
        self.assertFalse(registry.boards("unknown"))

    def test_models_follow_versions_without_creating_positions_or_changing_reviews(self):
        setup = fixture.ReviewTests()
        self.addCleanup(setup.doCleanups)
        setup.setUp()
        db, company = setup.db, fixture.COMPANY
        setup.save(setup.data)
        before = reviews.index(db, company)
        def read():
            count = db.total_changes
            result = directory.directory(db, company)
            self.assertEqual(db.total_changes, count)
            return result
        old = read()
        with db:
            for key, code in [("external", "JN-ATT-024"), ("custom", "SPECIAL")]:
                meta = dict(code=code, modelCode=code, name="安装板", mesh=True, version=1, asset=key,
                            specification="test", measure="piece", unit="件", selectable=True, category="test")
                db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,?)",
                           (company, key, "accessory", json.dumps(meta), "1.00", "参考价", "", 1, 0))
        result = read()
        index = result["registry"]
        self.assertEqual(index["planes"]["ae"]["mount"]["n"], "-y")
        self.assertEqual(index["models"]["external"]["family"], "安装板")
        self.assertEqual(index["models"]["custom"]["role"], "part")
        self.assertFalse(index["models"]["external"]["cabinets"])
        self.assertEqual(index["models"]["cover"]["parent"], "baseKit")
        self.assertEqual(index["cabinets"]["AE-101"]["hosts"]["baseKit"], ["base"])
        self.assertEqual(set(index["models"]["base"]["windows"]), {"front","back","left","right"})
        self.assertEqual(result["links"], old["links"])
        with db:
            db.execute("UPDATE price_catalog SET metadata=json_set(metadata, '$.version', 2) WHERE id='custom'")
            db.execute("UPDATE price_catalog SET archived=1 WHERE id='external'")
        new = read()["registry"]
        self.assertNotIn("external", new["models"])
        self.assertEqual(new["models"]["custom"]["version"], 2)
        self.assertEqual(reviews.index(db, company), before)
        with db:
            db.execute("UPDATE price_catalog SET metadata=json_set(metadata, '$.version', 2) WHERE id='base'")
        revised = read()["registry"]
        self.assertNotIn("baseKit", revised["cabinets"]["AE-101"]["hosts"])
        self.assertNotIn("windows", revised["models"]["base"])

    def test_saved_directory_resolves_added_boards_but_keeps_redirects(self):
        data = directory.defaults()
        data["places"] = [r for r in data["places"] if r["id"] not in ("mount", "back")]
        data["aliases"]["places"]["back"] = "unset"
        data["places"][0].update(name="自定门板", active=False)
        rows = directory.panel_directory(data)["places"]
        self.assertEqual([r["id"] for r in rows].count("mount"), 1)
        self.assertNotIn("back", [r["id"] for r in rows])
        self.assertEqual((rows[0]["name"], rows[0]["active"]), ("自定门板", False))

    def test_reject_non_board_and_mismatched_faces(self):
        spec = dict(model="AE-101", hinge="left")
        for board, inside in [("door:left", False), ("inner", True), ("baseKit", False),
                              ("mount", True), ("legacy", False)]:
            with self.subTest(board=board), self.assertRaises(Problem):
                supports.panel_rule({}, dict(kind="panel", board=board, inside=inside,
                                            x=0, y=0, turn=0), {}, spec)
