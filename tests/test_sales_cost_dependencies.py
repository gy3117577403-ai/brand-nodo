"""Read-only ledger invalidation against a local fixture (never the office database)."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from selection_fixture import KEYS, QUOTE, fixture, wb
from test_sales_material import sample
import mount_adaptations
import sales_cost_dependencies as costs


COMPANY = wb.COMPANY
ROOT = Path(__file__).resolve().parents[1]


class CostDependencyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        path = Path(directory.name) / "cost.sqlite3"
        wb.init(path)
        cls.db = wb.connect(path)
        cls.addClassCleanup(cls.db.close)
        cls.db.executescript((ROOT / "data/price-library/catalog.sql").read_text(encoding="utf8"))
        with cls.db:
            wb.register(cls.db, *fixture())

    def setUp(self):
        self.addCleanup(self.db.rollback)
        self.db.execute("BEGIN")
        self.doc = wb.documents(self.db, QUOTE)
        self.a, self.b, self.c = self.doc["lines"][:3]
        self.a["fields"] = sample()
        self.b["fields"] = sample(finish="平光", cabinetMaterial="cold_rolled")
        self.c["fields"] = sample(finish="不喷塑")
        self.c["coatingSetting"] = {"mode": "橘纹"}

    def read(self):
        return costs.dependencies(self.db, COMPANY, QUOTE, self.doc)

    def update_price(self, key):
        self.assertEqual(1, self.db.execute(
            "UPDATE price_catalog SET price='99',revision=revision+1 WHERE company=? AND id=?",
            (COMPANY, key)).rowcount)

    def changed(self, before):
        after = self.read()
        return [{field for field, value in before[key].items() if after[key][field] != value} for key in KEYS]

    def test_read_only_deterministic_and_no_optional_tables(self):
        with closing(sqlite3.connect(":memory:")) as empty:
            empty.execute("PRAGMA query_only = ON")
            values = costs.dependencies(empty, COMPANY, QUOTE, self.doc)
            self.assertEqual(set(KEYS), set(values))
            self.assertEqual({"coating", "sheets", "structure", "supplies"}, set(values[KEYS[0]]))
        total = self.db.total_changes
        before, broad = costs.dependencies_with_broad(self.db, COMPANY, QUOTE, self.doc)
        self.assertEqual(broad, costs.broad_stamp(self.db, COMPANY))
        self.a["fields"].update(quantity="9", color="RAL7035", quoteRemark="备注")
        self.a["revision"] += 1
        self.doc["lines"].reverse()
        self.assertEqual(before, self.read())
        self.assertEqual(total, self.db.total_changes)

    def test_finish_includes_mount_only_and_excludes_unused_rates(self):
        before = self.read()
        broad = costs.broad_stamp(self.db, COMPANY)
        self.update_price("coating-2")
        self.assertEqual([{"coating"}, set(), {"coating"}], self.changed(before))
        self.assertNotEqual(broad, costs.broad_stamp(self.db, COMPANY))
        self.a["fields"]["finish"] = "桔纹"
        self.assertEqual([{"coating"}, set(), {"coating"}], self.changed(before))

    def test_sheet_rate_and_density_never_change_structure_or_coating(self):
        before = self.read()
        self.assertEqual(1, self.db.execute(
            """UPDATE price_catalog SET metadata=json_set(metadata,'$.density',7.89)
               WHERE company=? AND kind='sheet' AND json_extract(metadata,'$.code')='SUS304'""",
            (COMPANY,)).rowcount)
        changes = self.changed(before)
        self.assertIn("sheets", changes[0])
        self.assertNotIn("sheets", changes[1])
        self.assertTrue(all(value <= {"sheets", "supplies"} for value in changes))
        before = self.read()
        self.update_price("sheet-3")
        self.assertEqual([{"sheets"}] * 3, self.changed(before))

    def test_price_and_formula_revisions_are_separate_from_fitting_revisions(self):
        before = self.read()
        self.update_price("auxiliary-rate-6")
        self.db.execute("""UPDATE price_catalog SET metadata=json_set(metadata,'$.salesPrice','18.75')
                           WHERE company=? AND id='auxiliary-rate-6'""", (COMPANY,))
        self.assertEqual([{"supplies"}] * 3, self.changed(before))
        before = self.read()
        payload = json.loads(self.db.execute(
            "SELECT payload FROM material_cost_library WHERE company=?", (COMPANY,)).fetchone()[0])
        payload["bindings"]["accessory-rate-1"]["selection"]["material"] = "SUS316"
        self.db.execute("UPDATE material_cost_library SET payload=? WHERE company=?", (json.dumps(payload), COMPANY))
        self.assertEqual([{"supplies"}] * 3, self.changed(before))
        self.db.execute(mount_adaptations.MATCH_SCHEMA)
        before = self.read()
        self.db.execute("INSERT INTO material_ae_matches VALUES(?,?,?,?,?,?)",
                        (COMPANY, "auxiliary-rate-6", "left", 1, "fixture", wb.now()))
        self.assertEqual([{"structure"}] * 3, self.changed(before))
        before = self.read()
        self.db.execute("UPDATE material_ae_matches SET revision=revision+1 WHERE company=?", (COMPANY,))
        self.assertEqual([{"structure"}] * 3, self.changed(before))

    def test_new_supply_and_price_activation_without_reading_geometry(self):
        before = self.read()
        meta = dict(supplySource="fixture", name="PU 发泡密封条", measure="metre", specification="R6",
                    effectiveFrom="2999-01-01")
        self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,0)",
                        (COMPANY, "foam", "auxiliary", json.dumps(meta), "2", "业务价", "", 1))
        self.assertEqual([{"supplies"}] * 3, self.changed(before))
        future = self.read()
        self.db.execute("""UPDATE price_catalog SET metadata=json_set(metadata,'$.effectiveFrom','2000-01-01')
                           WHERE company=? AND id='foam'""", (COMPANY,))
        self.assertEqual([{"supplies"}] * 3, self.changed(future))

    def test_former_series_remains_a_candidate_for_matching_door_type(self):
        self.b["fields"]["model"] = "AE_DOUBLE"
        self.db.execute("""UPDATE material_assignments SET targets='["JA_SINGLE"]'
                           WHERE company=? AND item='accessory-rate-1'""", (COMPANY,))
        before = self.read()
        self.update_price("accessory-rate-1")
        self.assertEqual([{"supplies"}, set(), {"supplies"}], self.changed(before))

    def test_publication_only_invalidates_drafts_on_the_affected_cabinet(self):
        self.b["fields"]["model"] = "AE_DOUBLE"
        self.c["fields"]["salesAssembly"] = dict(configuration=dict(target="AE-101", revision=0))

        def save(target, revision, published=True, company=COMPANY):
            self.db.execute("INSERT INTO cabinet_configurations VALUES (?,?,?,?,?,?,?)",
                            (company, target, revision, "test", wb.now(), published, "[]"))

        initial = self.read()
        broad = costs.broad_stamp(self.db, COMPANY)
        save("AE-101", 1, False)
        save("AE-101", 1, company="other")
        save("JP", 1)
        self.assertEqual(initial, self.read())
        self.assertEqual(broad, costs.broad_stamp(self.db, COMPANY))
        save("AE-101", 2)
        self.assertEqual(self.changed(initial), [{"structure"}, set(), set()])
        self.assertNotEqual(broad, costs.broad_stamp(self.db, COMPANY))
        single = self.read()
        save("AE", 3)
        self.assertEqual(self.changed(single), [set(), {"structure"}, set()])

    def test_unrelated_product_and_foreign_price_excluded_from_saved_lines(self):
        before = self.read()
        key = self.db.execute("""SELECT item FROM material_assignments WHERE company=?
                                 AND targets='["JP"]' LIMIT 1""", (COMPANY,)).fetchone()[0]
        broad = costs.broad_stamp(self.db, COMPANY)
        self.update_price(key)
        self.assertNotEqual(broad, costs.broad_stamp(self.db, COMPANY))
        self.db.execute("""INSERT INTO price_catalog SELECT 'other',id,kind,metadata,'1',basis,note,revision,archived
                           FROM price_catalog WHERE company=?""", (COMPANY,))
        self.assertEqual(before, self.read())

    def test_independent_fitting_follows_its_cabinet_only(self):
        before = self.read()
        self.doc["lines"].append(dict(key="loose", fields=dict(accessorySource=KEYS[0], quantity="3",
                                      catalogParts={"accessory": [{"id": "accessory-rate-1"}]})))
        self.assertEqual([{"structure"}, set(), set()], self.changed(before))
        after = self.read()
        self.doc["lines"][-1]["fields"]["quantity"] = "5"
        self.assertEqual(after, self.read())

    def test_kit_drawing_code_can_match_another_series_despite_a_different_name(self):
        probes = [dict(code="AE-KIT", name="安装套件", specification="", measure="piece", unit="件")]

        def stamp():
            return costs._Catalogue(self.db, COMPANY).kit_stamp("AE-101", probes)

        initial = stamp()
        for key in ("a", "b"):
            meta = dict(code="AE-KIT", name="其他系列配套件", unit="件", measure="piece")
            self.db.execute("INSERT INTO price_catalog VALUES(?,?,?,?,?,?,?,?,0)",
                            (COMPANY, key, "auxiliary", json.dumps(meta), "2", "业务价", "", 1))
            self.db.execute("INSERT INTO material_assignments VALUES(?,?,NULL,?,1)", (COMPANY, key, '["JP"]'))
            current = stamp()
            self.assertNotEqual(current, initial)
            self.update_price(key)
            initial = stamp()
            self.assertNotEqual(current, initial)

    def test_only_effective_ready_engineering_revision_without_mesh_or_payload(self):
        self.db.execute("""INSERT INTO engineering_tasks(id,company,quote_id,line_id,input_revision,state,packet,updated)
                           VALUES('t',?,?,?,1,'working','{}',?)""", (COMPANY, QUOTE, KEYS[0], wb.now()))
        self.db.execute("""INSERT INTO engineering_cabinet_previews(task_id,revision,token,payload,state,mesh,created)
                           VALUES('t',1,'v1','{}','ready',zeroblob(1024),?)""", (wb.now(),))
        self.db.execute("""INSERT INTO engineering_configuration_changes
                           (id,task_id,company,base_version,base_input_revision,author,reason,differences,proposal,
                            state,candidate_revision,created) VALUES('change','t',?,1,0,'a','','[]','{}','pending',1,?)""",
                        (COMPANY, wb.now()))
        statements = []
        self.db.set_trace_callback(statements.append)
        self.addCleanup(self.db.set_trace_callback, None)
        before = self.read()
        self.db.execute("UPDATE engineering_tasks SET assignee='b', version=version+1")
        self.db.execute("UPDATE engineering_cabinet_previews SET token='candidate'")
        self.assertEqual(before, self.read())
        self.db.execute("UPDATE engineering_configuration_changes SET state='applied'")
        self.assertEqual([{"structure"}, set(), set()], self.changed(before))
        self.db.execute("""UPDATE engineering_tasks SET effective_packet='{"cabinetRevision":1}'""")
        before = self.read()
        self.db.execute("""INSERT INTO engineering_cabinet_previews(task_id,revision,token,payload,state,created)
                           VALUES('t',2,'v2','{}','ready',?)""", (wb.now(),))
        self.assertEqual(before, self.read())
        previews = [s.lower() for s in statements if "FROM engineering_cabinet_previews" in s]
        self.assertTrue(previews)
        self.assertFalse(any("payload" in s or "mesh" in s or "*" in s for s in previews))


if __name__ == "__main__":
    unittest.main()
