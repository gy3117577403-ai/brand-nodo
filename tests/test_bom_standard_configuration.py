"""A personal engineering bill uses only the active company configuration."""
from pathlib import Path
import tempfile
import unittest
import uuid

from test_material_catalog import A, B, D, seed, wb
from test_material_standards import COMPANY, SPEC, rule
import material_bom as bom
import quote_bom
import standard_library
from workspace_common import Problem


def node(key, item, mode, *, parent="", count=1, source="fixed"):
    return dict(id=key, itemId=item, mode=mode, name=key, parent=parent, enabled=True,
                replaceable=False, rules=[], qty=dict(type=source, value=count))


class ConfiguredBillTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / "bill.sqlite3"
        seed(path)
        self.db = wb.connect(path)
        self.addCleanup(self.db.close)
        self.doc = str(uuid.uuid4())
        self.spec = dict(SPEC, model="JA", door="single")
        self.db.execute("BEGIN IMMEDIATE")
        self.db.executemany("INSERT INTO material_assignments VALUES (?,?,NULL,?,1)",
                            [(COMPANY, key, '["JA"]') for key in (A, B, D)])
        self.nodes = [node("parent", A, "optional", count=2),
                      node("child", B, "optional", parent="parent", source="follow", count=3)]

    def publish(self, revision=0):
        body = dict(target="JA", revision=revision, nodes=self.nodes, publish=True, spec=self.spec)
        standard_library.save(self.db, COMPANY, body, "test", wb.now())

    def bill(self, *keys, token="", save=False):
        data = dict(document=self.doc, revision=0, spec=self.spec, units=3, check=token,
                    steps=[dict(type="add", id=k) for k in keys])
        return bom.configure(self.db, COMPANY, "test", "技术", data, True, wb.now(), save)

    def test_nested_picks_default_quantity_and_no_old_line(self):
        wb.material_standards.save(self.db, COMPANY, dict(id=D, revision=0, priceVersion=1,
                                   managementVersion=1, rules=[rule(1, target="JA")]), "test", wb.now())
        self.publish()
        sheet = self.bill(B, A)
        self.assertEqual(sheet["warnings"], [])
        self.assertEqual([(r["id"], r["perUnit"], r["quantity"]) for r in sheet["rows"]],
                         [(A, 2, 6), (B, 6, 18)])
        self.assertEqual("262.8738", sheet["total"])
        safe = quote_bom.for_technical(sheet)
        self.assertEqual(safe["configuration"]["revision"], 1)
        self.assertNotIn("total", safe)
        self.assertFalse(any("price" in r for r in safe["rows"]))

    def test_changed_publication_rejects_old_check_and_keeps_frozen_version(self):
        self.publish()
        original = self.bill(A)
        self.nodes[0]["qty"]["value"] = 3
        self.publish(1)
        with self.assertRaises(Problem):
            self.bill(A, token=original["check"], save=True)
        saved = self.bill(A, token=self.bill(A)["check"], save=True)
        self.nodes[0]["qty"]["value"] = 4
        self.publish(2)
        archived = bom.read(self.db, COMPANY, "test", dict(id=[self.doc], revision=["1"]), True)
        self.assertEqual(saved, archived)
        self.assertEqual(archived["rows"][0]["perUnit"], 3)
        self.assertEqual(archived["configuration"]["revision"], 2)
