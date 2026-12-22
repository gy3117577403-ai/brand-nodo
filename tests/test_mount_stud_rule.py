"""Isolated assembly-rule registration, BOM and welding coordinates for all three AE cases."""
import json
import unittest

import ae_structure
import mount_directory
import mount_reviews
import mount_stud_rule as rules
import test_ae_linkage as fixture
from workspace_common import Problem


class StudRuleTests(unittest.TestCase):
    def setUp(self):
        lib = self.lib = fixture.LinkageTests()
        self.addCleanup(lib.doCleanups)
        lib.setUp()
        self.db = lib.db
        self.db.executescript(mount_reviews.SCHEMA)
        self.company = fixture.COMPANY
        plate = dict(code="JN-ATT-002", name="安装板", modelCode="JN-ATT-002", version=1,
                     specification="标准", category="安装板组件", selectable=False, measure="piece", unit="件")
        with self.db:
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,'0','','',1,0)",
                            (self.company,"plate","accessory",json.dumps(plate)))

    def register(self):
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            return rules.register(self.db,self.company,"test","2026-12-22")

    def test_registration_never_approves_reviews_or_changes_legacy_materials(self):
        db = self.db
        before = db.total_changes
        self.assertIsNone(rules.registered(db,self.company))
        rule = self.register()
        self.assertEqual(rule,self.register())
        self.assertEqual(rule,mount_directory.directory(db,self.company)["studRule"])
        self.assertEqual(db.total_changes,before+1)
        self.assertEqual(db.execute("SELECT count(*) FROM material_mount_reviews").fetchone()[0],0)
        self.assertIsNone(rules.registered(db,"another-company"))
        self.assertEqual((rule["widthBasis"],rule["designSpec"]["widthBasis"]),("cabinet","plate"))
        with db:
            db.execute("UPDATE material_mount_trials SET detail='{}'")
        with self.assertRaises(Problem):
            self.register()

    def test_matching_rule_is_in_bom_and_machining_for_both_hands_and_double(self):
        rule = self.register()
        for spec in (dict(fixture.SPEC,hinge="left"),dict(fixture.SPEC,hinge="right"),
                     dict(fixture.DOUBLE,height=800,depth=300)):
            with self.subTest(spec=spec):
                sheet = self.lib.sheet(spec=spec,price=False)
                plan = sheet["structurePlan"]
                self.assertEqual(plan["studRule"],rule)
                w,h = spec["width"],spec["height"]
                expected = [[x,z] for x in (50,w-50,w/2) for z in (27.5,h-27.5)]
                self.assertEqual(plan["studs"],expected)
                self.assertEqual([k["perUnit"] for k in plan["kits"]],[6,2])
                payload = dict(parameters=dict(holes=[],width=w),materialBom=sheet)
                ae_structure.apply(payload,sheet,{},False)
                self.assertEqual(payload["parameters"]["structureMachining"]["studs"],expected)
                self.assertEqual(payload["parameters"]["holes"],[])
