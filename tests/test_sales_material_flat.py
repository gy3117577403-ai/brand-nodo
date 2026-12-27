"""Run the CAD integration cases by setting NODO_TEST_CAD_ROOT to the engineering resource root."""
from copy import deepcopy
import gzip
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import sales_material_flat as flat


def specimen(**updates):
    return {**dict(width=1000, height=1800, depth=600, model="AE-101", doorHinge="left",
                   cabinetMaterial="stainless", material="SUS304", mountMaterial="galvanized",
                   thickness=1.5), **updates}


class SalesBlankTest(unittest.TestCase):
    def test_slow_engine_has_a_bounded_budget_and_does_not_leave_a_second_job(self):
        with patch.object(subprocess, "Popen") as start, patch.object(os, "killpg", create=True) as stop:
            process = start.return_value.__enter__.return_value
            process.pid = 42
            process.communicate.side_effect = subprocess.TimeoutExpired("cad", 240)
            with self.assertRaises(subprocess.TimeoutExpired):
                flat._run_engine(["cad"], "{}")
            self.assertEqual(start.call_args.kwargs["start_new_session"], os.name == "posix")
            process.communicate.assert_called_once_with("{}", timeout=240)
            if os.name == "posix":
                stop.assert_called_once_with(42, flat.signal.SIGKILL)
            else:
                process.kill.assert_called_once()
            process.wait.assert_called_once()

    def test_form_plate_and_retain_independent_stock(self):
        spec = specimen(sheetStock={"door": {"category": "cold_rolled", "thickness": 1.8},
                                    "bottom": {"category": "stainless", "thickness": 1.2}})
        before = deepcopy(spec)
        p = flat._parameters(spec)
        self.assertEqual(before, spec)
        self.assertEqual(p["configuration"]["templateId"], "AE-SINGLE-02")
        self.assertEqual(p["materials"]["body"]["grade"], "SUS304")
        self.assertEqual(p["materials"]["mount"]["category"], "galvanized")
        self.assertEqual(p["thickness"], {"body": 1.5, "door": 1.8, "mount": 2.5, "parts": {"bottom": 1.2}})
        self.assertEqual(p["structureMachining"]["lip"], 15)
        self.assertEqual(len(p["structureMachining"]["studs"]), 6)

    def test_same_revision_preserves_structure_and_excludes_piercing(self):
        saved = flat._parameters(specimen())
        saved["structureMachining"]["braceDisabled"] = True
        saved["holes"] = [{"face": "door", "type": "circle", "diameter": 100, "u": 300, "v": 400}]
        saved["holeArrays"] = [{"id": "array"}]
        saved["accessories"] = [{"id": "one"}]
        p = flat._parameters(specimen(parameters=saved))
        self.assertTrue(p["structureMachining"]["braceDisabled"])
        self.assertTrue(all(not p[k] for k in ("holes", "holeArrays", "accessories")))
        self.assertEqual(len(saved["holes"]), 1)

    def test_rejects_a_similar_cabinet_and_missing_resources(self):
        saved = flat._parameters(specimen())
        for updates in ({"height": 1799}, {"model": "AE-202", "doorHinge": "both"}):
            with self.assertRaisesRegex(ValueError, "不一致"):
                flat._parameters(specimen(parameters=saved, **updates))
        with self.assertRaisesRegex(ValueError, "资源"):
            flat.measure(specimen(), None)


class SalesArchiveTest(unittest.TestCase):
    def setUp(self):
        import engineering_cabinet as cabinet
        import engineering_handoff as handoff

        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(handoff.SCHEMA + cabinet.SCHEMA)
        handoff.ensure_schema(self.db)
        self.spec = specimen()
        self.spec["hinge"] = self.spec.pop("doorHinge")
        self.line = dict(key="product", revision=7, engineering=dict(id="task", inputRevision=7, state="working"))
        self.packet = dict(specs=handoff.specs(dict(self.spec, kind="cabinet", doorHinge="left")), parts={})
        self.db.execute("""INSERT INTO engineering_tasks
            (id,company,quote_id,line_id,input_revision,state,packet,updated)
            VALUES ('task','company','quote','product',7,'working',?,'')""", (json.dumps(self.packet),))

    def save(self, revision, *, source="brand-nodo/task", version="7", corrupt=False, bom=None):
        p = flat._parameters(self.spec)
        p["revision"] = f"V{revision:02}"
        payload = dict(source=source, source_version=version, doorHinge="left", parameters=p,
                       sheetStock=self.packet["specs"]["sheetStock"], structurePlan={"gauge": {"door": 2, "mount": 2.5}})
        if bom is not None:
            payload["materialBom"] = bom
        mesh = dict(parameters=deepcopy(p), dimensions={key: p[key] for key in ("width", "height", "depth")})
        if corrupt:
            mesh["parameters"]["structureMachining"]["lip"] = 0
        self.db.execute("""INSERT INTO engineering_cabinet_previews
            (task_id,revision,token,payload,state,mesh,created) VALUES('task',?,?,?,'ready',?,'')""",
            (revision, f"token-{revision}", json.dumps(payload), gzip.compress(json.dumps(mesh).encode())))

    def change(self, revision, state):
        self.db.execute("""INSERT INTO engineering_configuration_changes
            (id,task_id,company,base_version,base_input_revision,author,reason,differences,proposal,
             state,candidate_revision,created)
            VALUES (?,'task','company',1,6,'','','[]','{}',?,?,'')""", (str(revision), state, revision))

    def read(self, **overrides):
        return flat.archive(self.db, "quote", self.line, dict(self.spec, **overrides))

    def test_ordinary_and_unmodeled_lines_create_no_job(self):
        self.db.execute("PRAGMA query_only=ON")
        self.assertIsNone(flat.archive(self.db, "quote", dict(key="other", revision=1), self.spec))
        self.assertIsNone(self.read())
        with self.assertRaisesRegex(ValueError, "交接"):
            flat.archive(self.db, "other", self.line, self.spec)

    def test_only_effective_sales_revision_can_supply_parameters(self):
        self.save(1)
        self.save(2)
        self.save(3)
        self.change(3, "applying")
        self.db.execute("PRAGMA query_only=ON")
        source = {}
        self.assertEqual(flat.archive(self.db, "quote", self.line, self.spec, source=source)["revision"], "V02")
        self.assertEqual(source, {"revision": 2})
        for override in (dict(height=1801), dict(hinge="right"), dict(thickness=1.2),
                         dict(cabinetMaterial="cold_rolled", material="SPCC"),
                         dict(sheetStock=self.packet["specs"]["sheetStock"], thickness=1.2)):
            with self.assertRaisesRegex(ValueError, "不一致"):
                self.read(**override)
        self.line["revision"] += 1
        with self.assertRaisesRegex(ValueError, "版本"):
            self.read()

    def test_only_effective_installed_bill_is_used_and_not_sent_to_cad(self):
        bill = {"rows": [{"code": "MS821", "perUnit": 1}]}
        self.save(1, bom=bill)
        self.save(2, bom={"rows": [{"code": "MS813", "perUnit": 2}]})
        self.change(2, "applying")
        self.db.execute("PRAGMA query_only=ON")
        source = {}
        parameters = flat.archive(self.db, "quote", self.line, self.spec, source=source)
        self.assertEqual(source, {"revision": 1, "assembly": bill})
        self.assertNotIn("materialBom", parameters)
        flat.archive(self.db, "quote", self.line, self.spec, source=source, include_mesh=True)
        self.assertEqual(source["mesh"]["parameters"]["revision"], "V01")
        self.assertNotIn("mesh", parameters)

    def test_approved_candidate_bridges_exactly_one_sales_revision(self):
        self.save(2, version="6")
        self.save(3)
        self.db.execute("UPDATE engineering_tasks SET effective_packet=?",
                        (json.dumps(dict(self.packet, cabinetRevision=2)),))
        with self.assertRaisesRegex(ValueError, "来源"):
            self.read()
        self.change(2, "applied")
        self.assertEqual(self.read()["revision"], "V02")

    def test_wrong_source_or_inconsistent_mesh_is_not_substituted(self):
        self.save(1, source="brand-nodo/other")
        with self.assertRaisesRegex(ValueError, "来源"):
            self.read()
        self.save(2, corrupt=True)
        with self.assertRaisesRegex(ValueError, "归档"):
            self.read()


@unittest.skipUnless(os.environ.get("NODO_TEST_CAD_ROOT"), "requires the AE development engine")
class NativeBlanksTest(unittest.TestCase):
    def blanks(self, spec):
        rows = flat.measure(spec, Path(os.environ["NODO_TEST_CAD_ROOT"]))
        self.assertEqual(len(rows), len(set(r["key"] for r in rows)))
        return {r["key"]: r for r in rows}

    def test_tall_single_includes_returns_and_two_rails(self):
        rows = self.blanks(specimen())
        expected = {"wrap": (2225.005465, 1800), "top": (997, 613.422733), "bottom": (997, 613.402733),
                    "door": (1817.4, 1018.4), "mount": (1765, 967.283185), "brace": (1740, 34)}
        self.assertEqual(rows.keys(), expected.keys())
        for key, (length, width) in expected.items():
            with self.subTest(part=key):
                self.assertAlmostEqual(rows[key]["length"], length, places=3)
                self.assertAlmostEqual(rows[key]["width"], width, places=3)
                self.assertEqual(rows[key]["quantity"], 2 if key == "brace" else 1)
        self.assertEqual(rows["mount"]["thickness"], 2.5)

    def test_double_measures_each_leaf_from_the_saved_template(self):
        sample = specimen(model="AE-202", doorHinge="both", height=700, depth=300)
        saved = flat._parameters(sample)
        saved["holes"] = [{"id": "H1", "type": "circle", "face": "door", "u": 200, "v": 200, "diameter": 120}]
        rows = self.blanks(dict(sample, parameters=saved))
        self.assertAlmostEqual(rows["door"]["width"], 538.6, places=3)
        self.assertAlmostEqual(rows["door_right"]["width"], 518.4, places=3)
        self.assertAlmostEqual(rows["mount"]["length"], 945, places=3)
        self.assertEqual(rows["brace"]["quantity"], 4)


if __name__ == "__main__":
    unittest.main()
