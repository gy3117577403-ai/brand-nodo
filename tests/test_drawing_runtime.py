"""Regression checks for the two Python runtimes and drawing failure stages."""
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

SERVER = Path(__file__).resolve().parents[1] / "server"
sys.path.insert(0, str(SERVER))
import engineering_draw_cad as cad
import engineering_drawings as drawings


class DrawingRuntimeTest(unittest.TestCase):
    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)

    def test_isolated_child_only_imports_web_helpers(self):
        server = self.root / "server"
        server.mkdir()
        for name in ("engineering_draw_cad", "engineering_openings", "workspace_common"):
            shutil.copyfile(SERVER / (name + ".py"), server / (name + ".py"))
        (server / "PIL").mkdir()
        (server / "PIL/__init__.py").write_text("raise ImportError('wrong runtime')")
        (server / "web_only.py").write_text("raise ImportError('leaked server import')")
        native = self.root / "cad-env"
        (native / "PIL").mkdir(parents=True)
        (native / "PIL/__init__.py").write_text("origin = 'cad'")
        check = """
import importlib.util, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import engineering_draw_cad as cad
if sys.argv[3] == "isolated":
    sys.path.pop(0)
cad.runtime_paths(Path(sys.argv[2]))
import engineering_openings, workspace_common
assert importlib.util.find_spec("web_only") is None
assert importlib.util.find_spec("PIL") is None
sys.path.append(sys.argv[2])
import PIL
assert PIL.origin == "cad"
"""
        for mode in ("isolated", "bootstrapped"):
            with self.subTest(mode=mode):
                run = subprocess.run([sys.executable, "-I", "-B", "-S", "-c", check,
                                      str(server), str(native), mode], capture_output=True, text=True)
                self.assertEqual(run.returncode, 0, run.stderr)

    def test_failure_stages_and_incomplete_progress(self):
        self.assertEqual(cad.build_failure(self.root, ValueError()), "build")
        progress = self.root / "progress.json"
        for value, stage in [(8, "model"), (15, "model"), (25, "drawing"), (77, "drawing"),
                             (94, "archive"), (99, "archive"), ("77", "build"), (None, "build")]:
            with self.subTest(value=value):
                progress.write_text(json.dumps({"progress": value}))
                self.assertEqual(cad.build_failure(self.root, ValueError()), stage)
        progress.write_text("{")
        self.assertEqual(cad.build_failure(self.root, ValueError()), "build")

    def test_preview_error_during_dwg_readback(self):
        def render_preview():
            raise ImportError("private dependency location")

        (self.root / "progress.json").write_text('{"progress":77}')
        try:
            render_preview()
        except ImportError as error:
            self.assertEqual(cad.build_failure(self.root, error), "preview")

    def test_missing_codec_fails_before_geometry_and_logs_safe_code(self):
        (self.root / "build.py").touch()
        (self.root / "request.json").write_text('{"parameters":{}}')
        worker = SimpleNamespace(oda_converter_path=lambda: self.root / "build.py")
        with patch.object(cad, "runtime_paths", return_value=self.root), \
                patch.dict(sys.modules, worker=worker), \
                patch.object(cad, "check_preview_runtime", side_effect=ImportError("private path")):
            with self.assertRaises(ImportError):
                cad.run(self.root, self.root)
        status = json.loads((self.root / "status.json").read_text())
        self.assertEqual(status, {"state": "failed", "failure": "preview_runtime"})
        self.assertFalse((self.root / "output/input.json").exists())

    def test_native_chinese_font_needs_no_override(self):
        manager = Mock()
        manager.get_ttf_font.return_value.getBestCmap.return_value = {ord(c): c for c in "总装图门板孔位明细"}
        cad.configure_preview_fonts(manager, self.root)
        manager.scan_folder.assert_not_called()
        manager.add_synonyms.assert_not_called()
        manager.get_ttf_font.assert_called_once_with("msyh.ttc")

    def test_preview_font_maps_missing_styles_in_the_cad_process(self):
        filename = "NotoSansCJKsc-Regular.otf"
        (self.root / filename).touch()
        manager = Mock()
        manager.get_ttf_font.return_value.getBestCmap.return_value = {ord(c): c for c in "总装图门板孔位明细"}
        cad.configure_preview_fonts(manager, self.root)
        manager.scan_folder.assert_called_once_with(self.root)
        manager.add_synonyms.assert_any_call({filename: "msyh.ttc"}, reverse=False)
        manager.add_synonyms.assert_any_call({filename: "msyhbd.ttc"}, reverse=False)
        manager.has_font.return_value = False
        with self.assertRaises(ValueError):
            cad.configure_preview_fonts(manager, self.root)

    def test_missing_chinese_glyphs_stop_before_model_build(self):
        (self.root / "build.py").touch()
        (self.root / "request.json").write_text('{"parameters":{}}')
        worker = SimpleNamespace(oda_converter_path=lambda: self.root / "build.py")
        manager = Mock()
        manager.get_ttf_font.return_value.getBestCmap.return_value = {65: "A"}
        with patch.object(cad, "runtime_paths", return_value=self.root), \
                patch.dict(sys.modules, worker=worker), \
                patch.object(cad, "check_preview_runtime", return_value=manager):
            with self.assertRaisesRegex(ValueError, "中文字形"):
                cad.run(self.root / "legacy", self.root)
        status = json.loads((self.root / "status.json").read_text())
        self.assertEqual(status, {"state": "failed", "failure": "preview_font"})
        self.assertIn("中文字体", drawings.FAILURES[status["failure"]])
        self.assertFalse((self.root / "output/input.json").exists())

    def test_bad_preview_cannot_be_published(self):
        name = "sheet.svg"
        with self.assertRaises(drawings.PreviewError):
            drawings.sheet_preview(self.root, name)
        for data in [b"not XML", b"<pdf/>", b"<!DOCTYPE svg><svg/>"]:
            (self.root / name).write_bytes(data)
            with self.assertRaises(drawings.PreviewError):
                drawings.sheet_preview(self.root, name)
        good = b'<svg xmlns="http://www.w3.org/2000/svg"><path d="M0,0L1,1"/></svg>'
        (self.root / name).write_bytes(good)
        self.assertEqual(drawings.sheet_preview(self.root, name), good)

    def test_preview_and_archive_errors_do_not_publish_partial_downloads(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.row_factory = sqlite3.Row
        db.executescript(drawings.SCHEMA)
        for rev, error, expected in [(1, drawings.PreviewError(), "preview"), (2, ValueError(), "archive")]:
            token = str(rev)
            db.execute("""INSERT INTO engineering_drawing_jobs
                       (workspace,task_id,revision,token,model_hash,state) VALUES(1,'project',?,?,'hash','queued')""",
                       (rev, token))
            folder = self.root / "brand-nodo-drawings" / token
            folder.mkdir(parents=True)
            (folder / "status.json").write_text('{"state":"done"}')
            job = drawings.lookup(db, "project", rev, True)
            with patch.object(drawings, "collect", side_effect=error):
                drawings.settle(db, "project", rev, True, job, self.root, None, {})
            saved = drawings.lookup(db, "project", rev, True)
            self.assertEqual(saved["state"], "failed")
            self.assertEqual(saved["message"], drawings.FAILURES[expected])
            self.assertIsNone(saved["manifest"])
        self.assertEqual(db.execute("SELECT COUNT(*) FROM engineering_drawing_files").fetchone()[0], 0)
