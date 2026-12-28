"""AE labour must use machined solids of the exact current cabinet."""
from collections import OrderedDict
from concurrent.futures import Future
from contextlib import closing
from copy import deepcopy
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from selection_fixture import wb
from sales_engineering_fixture import match_part
from test_sales_material import sample
import mount_stud_rule
import sales_assembly
import sales_labor
import sales_labor_cad as cad
import sales_mount


def archived(*, double=False, braces=True):
    dims = dict(width=1000, height=1800, depth=600)
    params = dict(**dims, revision="V03", configuration=dict(kind="double" if double else "single", version=2),
                  materials=dict(body=dict(category="stainless"), mount=dict(category="galvanized"),
                                 parts={"brace": dict(category="stainless", grade="SUS316")}),
                  thickness=dict(body=1.5, mount=2.5, door=2),
                  structureMachining=dict(braceDisabled=not braces))
    ids = dict(wrap=1.5, top=1.5, bottom=1.5, mount=2.5, door=2)
    if double:
        ids.update(door_right=2)
    if braces:
        ids.update(brace_left=1.5, brace_right=1.5)
        if double:
            ids.update(brace_left_right=1.5, brace_right_right=1.5)
    parts = [dict(id=k, name=k, thickness=t, valid=True, solids=1, volume=(i+1)*1000)
             for i, (k, t) in enumerate(ids.items())]
    parts.extend([dict(id="stud_0"), dict(id="hinge_top"), dict(id="strip_0")])
    return (dict(**dims, model="AE-202" if double else "AE-101", parameters=params),
            dict(dimensions=dims, parameters=deepcopy(params), parts=parts))


class LaborGeometryTests(unittest.TestCase):
    def test_archive_uses_each_occurrence_once_and_keeps_component_stock(self):
        spec, mesh = archived(double=True)
        with patch.object(cad, "_lookup", side_effect=AssertionError("must not regenerate archived geometry")):
            rows = cad.get(spec, None, None, mesh=mesh)
        self.assertEqual(len(rows), 10)
        self.assertEqual(sum(r["volume"] for r in rows), 55000)
        self.assertEqual(sum(r["key"] == "brace" and r["board"]["grade"] == "SUS316" for r in rows), 4)
        self.assertEqual({r["quantity"] for r in rows}, {1})
        spec, mesh = archived(braces=False)
        self.assertEqual(len(cad.get(spec, None, None, mesh=mesh)), 5)

    def test_wrong_or_incomplete_archive_has_no_fallback_to_flat_stock(self):
        spec, mesh = archived()
        invalid = [None, dict(mesh, parts=mesh["parts"][1:]), dict(mesh, parts=mesh["parts"]*2),
                   dict(mesh, dimensions=dict(mesh["dimensions"], height=1799)),
                   dict(mesh, parameters=dict(mesh["parameters"], revision="V04"))]
        for correction in (dict(placeholder=True), dict(valid=False), dict(solids=2), dict(thickness=1),
                           dict(volume=0), dict(volume=float("nan")), dict(volume=None)):
            invalid.append(dict(mesh, parts=[dict(mesh["parts"][0], **correction), *mesh["parts"][1:]]))
        for i, bad in enumerate(invalid):
            with self.subTest(i=i), self.assertRaises(ValueError):
                cad.get(spec, None, None, mesh=bad)
        with self.assertRaisesRegex(ValueError, "归档"):
            cad.get(dict(spec, model="AE-202"), None, None, mesh=mesh)
        spec["parameters"]["holes"] = [dict(id="H1", face="top")]
        with self.assertRaisesRegex(ValueError, "开孔"):
            cad.get(spec, None, None, mesh=mesh)

    def test_adapter_matches_resolved_module_in_linked_engine(self):
        from importlib.machinery import ModuleSpec
        from engineering_draw_cad import OrientationImports, OrientedLoader

        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "linked" / "src"
            real = Path(folder).resolve() / "engine" / "src"
            spec = ModuleSpec("features", None, origin=str(real / "features.py"))
            with patch.object(Path, "resolve", return_value=real):
                finder = OrientationImports(source, {"features": lambda module: None})
            self.assertIsInstance(finder.orient_spec("features", spec).loader, OrientedLoader)

    def test_missing_top_panel_reports_resource_instead_of_user_dimensions(self):
        with tempfile.TemporaryDirectory() as root, patch("cad_runtime.problem", return_value=None), \
                patch("sales_material_flat._run_engine") as run:
            with self.assertRaisesRegex(ValueError, "顶板模型缺失"):
                cad._run(root, "{}")
            run.assert_not_called()

    def test_single_flight_failure_retry_and_machining_key(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(cad, "_jobs", OrderedDict()), \
                patch.object(cad, "_pool") as pool:
            src = Path(folder) / ".nodo-draw/engineering/ae-cabinet/src"
            src.mkdir(parents=True)
            for name in ("geometry", "reference_models", "modular"):
                (src / (name + ".py")).touch()
            failed, retried, drilled = Future(), Future(), Future()
            pool.submit.side_effect = [failed, retried, drilled]
            self.assertIsNone(cad._lookup(folder, {}))
            self.assertIsNone(cad._lookup(folder, {}))
            failed.set_exception(ValueError("timeout"))
            with self.assertRaisesRegex(ValueError, "timeout"):
                cad._lookup(folder, {})
            self.assertIsNone(cad._lookup(folder, {}))
            retried.set_result([{"volume": 120}])
            cad._lookup(folder, {})[0]["volume"] = 0
            self.assertEqual(cad._lookup(folder, {})[0]["volume"], 120)
            self.assertIsNone(cad._lookup(folder, {"holes": [{"id": "H1"}]}))
            self.assertEqual(pool.submit.call_count, 3)

    @unittest.skipUnless(os.environ.get("NODO_TEST_CAD_ROOT"), "requires AE solid engine")
    def test_stainless_cabinet_with_actual_hoist_cuts_and_both_rate_cards(self):
        with tempfile.TemporaryDirectory() as folder:
            database = Path(folder) / "labour.sqlite3"
            wb.init(database)
            with closing(wb.connect(database)) as db:
                catalog = Path(__file__).resolve().parents[1] / "data/price-library/catalog.sql"
                db.executescript(catalog.read_text(encoding="utf8"))
                db.execute("BEGIN")
                for register in (mount_stud_rule.register, mount_stud_rule.register_earth,
                                 mount_stud_rule.register_foam, mount_stud_rule.register_lifting,
                                 mount_stud_rule.register_hinge_joint, mount_stud_rule.register_door_brace,
                                 mount_stud_rule.register_lock_brace):
                    register(db, wb.COMPANY, "test", wb.now())
                match_part(db, wb.COMPANY, key="auxiliary-rate-6", scope="AE-101:left")
                eye = "auxiliary-rate-6"
                fields = sample()
                sales_mount.apply(fields)
                assembly = sales_assembly.Assembly(db, wb.COMPANY, fields)
                sheet = assembly.check([dict(assembly.options[eye], perUnit=4)])
                dims, _ = sales_assembly.dimensions(fields)
                spec = dict(dims, cabinetMaterial="stainless", mountMaterial="galvanized",
                            doorHinge="left", sheetStock=fields["sheetStock"])
        original = deepcopy(sheet)
        params = cad._prepare(spec, sheet)
        self.assertEqual(original, sheet)
        self.assertEqual(len(params["fixingHoleIds"]), 4)
        self.assertEqual(params["structureMachining"]["brace"]["seam"], 66)
        self.assertNotIn("materialBom", params)
        with self.assertRaisesRegex(ValueError, "选型"):
            cad.get(dict(spec, height=1799), sheet, None)
        with self.assertRaisesRegex(ValueError, "选型"):
            cad.get(spec, dict(sheet, spec=dict(sheet["spec"], material="steel")), None)
        root = Path(os.environ["NODO_TEST_CAD_ROOT"])
        with patch.object(cad, "_jobs", OrderedDict()) as jobs:
            self.assertIsNone(cad.get(spec, sheet, root))
            job, = jobs.values()
            job.result(timeout=280)
            rows = cad.get(spec, sheet, root)
        pieces = {row["id"]: row["volume"] for row in rows}
        self.assertEqual(len(pieces), 7)
        self.assertAlmostEqual(pieces["top"], 916500.6333, places=2)
        self.assertAlmostEqual(pieces["door"], 3709138.1075, places=2)
        for method, amount in (("JA", 616.44), ("JE", 487.31)):
            result = sales_labor.calculate(rows, "stainless", "SUS304", 1, method, 1, "test")
            self.assertEqual([p["key"] for p in result["parts"] if p["excluded"]], ["mount"])
            self.assertAlmostEqual(result["netWeight"], 93.06336119, places=6)
            self.assertEqual(result["subtotal"], amount)
