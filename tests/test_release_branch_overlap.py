"""Exercise Git's real conflict output without touching a developer checkout."""
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "release_plan", Path(__file__).resolve().parents[1] / "local-tools/release_plan.py")
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)


class BranchOverlap(unittest.TestCase):
    source = "src/a file.ts"
    output = "arc-segmented-control/dist/project-scope.js"
    extra = "sales-workbench/arc-segmented-control/dist/project-scope.js"

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo).decode().strip()

    def commit(self, files):
        for path, contents in files.items():
            target = self.repo / path
            target.parent.mkdir(exist_ok=True, parents=True)
            target.write_bytes(contents)
        self.git("add", "-A")
        self.git("commit", "-qm", "test")
        return self.git("rev-parse", "HEAD")

    @staticmethod
    def body(first, last, tail="tail"):
        return (first + "\n" + "".join(f"line {i}\n" for i in range(12)) +
                last + "\nseparator\n" + tail + "\n").encode()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name).resolve()
        self.git("init", "-q", "-b", "main")
        for key, value in [("user.name", "test"), ("user.email", "test@example.org"),
                           ("core.autocrlf", "false"), ("commit.gpgsign", "false"),
                           ("merge.conflictStyle", "diff3")]:
            self.git("config", key, value)
        for module, key, value in [(planner, "ROOT", self.repo),
                                   (planner.registry, "MAIN_URL", self.repo.as_uri())]:
            scope = patch.object(module, key, value)
            scope.start()
            self.addCleanup(scope.stop)
        self.commit({self.source: self.body("old", "old"), self.output: b"old", self.extra: b"old",
                     "binary": b"old\0"})
        self.git("checkout", "-qb", "technical")
        self.other = self.commit({self.source: self.body("tech", "tech"),
                                  self.output: b"tech", self.extra: b"tech", "binary": b"tech\0"})
        self.git("checkout", "-q", "main")
        self.base = self.commit({self.source: self.body("main", "old"),
                                 self.output: b"main", "binary": b"main\0"})

    def test_same_path_new_identical_conflict_block_and_rewritten_block_stop_release(self):
        for contents in [self.body("main", "main"), self.body("different", "old")]:
            with self.subTest(contents=contents):
                head = self.commit({self.source: contents})
                with self.assertRaisesRegex(ValueError, "新增冲突.*technical.*a file"):
                    planner.check_remote_branches(self.base, head, [self.source])

    def test_edit_outside_existing_blocks_and_resolution_keep_checkout_unchanged(self):
        for first in ("main", "tech"):
            head = self.commit({self.source: self.body(first, "old", "new tail")})
            refs = planner.check_remote_branches(self.base, head)
            self.assertEqual(refs, {"refs/heads/technical": self.other})
            self.assertEqual(self.git("rev-parse", "technical"), self.other)
            self.assertEqual(self.git("branch", "--show-current"), "main")
            self.assertEqual(self.git("status", "--porcelain"), "")

    def test_only_verified_output_may_change_existing_generated_overlap(self):
        head = self.commit({self.output: b"rebuilt"})
        with self.assertRaisesRegex(ValueError, "新增冲突.*project-scope"):
            planner.check_remote_branches(self.base, head)
        planner.check_remote_branches(self.base, head, {self.output})
        head = self.commit({self.extra: b"new sales"})
        with self.assertRaisesRegex(ValueError, "新增冲突.*sales-workbench"):
            planner.check_remote_branches(self.base, head, {self.output, self.extra})

    def test_changed_binary_conflict_stops_release(self):
        head = self.commit({"binary": b"changed\0"})
        with self.assertRaisesRegex(ValueError, "新增冲突.*binary"):
            planner.check_remote_branches(self.base, head)

    def test_new_branch_during_preview_invalidates_results(self):
        start = planner._remote_heads(planner.registry.MAIN_URL)
        with patch.object(planner, "_remote_heads",
                          side_effect=[start, {**start, "refs/heads/new": self.other}]):
            with self.assertRaisesRegex(ValueError, "预演期间 GitHub 分支已变化"):
                planner.check_remote_branches(self.base, self.base)
