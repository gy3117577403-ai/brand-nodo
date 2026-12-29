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

    def test_reviewed_customer_labels_require_both_exact_edits_and_unchanged_incoming(self):
        base = "3bb8df1a5bcabcb9def534d5a3dd356e91b429ef"
        ref = "refs/heads/work"
        tip = "70f91cf4abe35c85a43563d969b5fb41b4d2d046"
        path = "arc-segmented-control/src/customer-directory.tsx"
        old = {"1": ("100644", "6b84a661cdfdf08866ce7d8fa9e126bb16c950a4"),
               "2": ("100644", "a81ca2ddea976bcbfd85633792b01952714e1d40"),
               "3": ("100644", "4c12962ea47ccaa8c12dca4bced1baa392b9462f")}
        new = {**old, "2": ("100644", "0578e95ef938b89e632fd38ecba0dd840eebc784")}
        before, after = ("prev", {path: old}), ("next", {path: new})
        label = ">新建报价\n".encode()
        renamed = ">发起报价\n".encode()
        buttons = b"one" + label + b"two" + label
        block = b"<<<<<<< ours\n" + buttons + b"=======\ntheirs\n>>>>>>> work\n"
        data = {old["2"][1]: buttons, new["2"][1]: buttons.replace(label, renamed),
                "prev:" + path: block, "next:" + path: block.replace(label, renamed)}
        check = planner._reviewed_quote_labels
        with patch.object(planner, "git", side_effect=lambda *args: data[args[-1]]):
            self.assertTrue(check(base, ref, tip, path, before, after))
            for args in [(self.base, ref, tip, path), (base, "refs/heads/technical", tip, path),
                         (base, ref, self.other, path), (base, ref, tip, self.source)]:
                self.assertFalse(check(*args, before, after))
            for stage in (("100755", new["2"][1]), ("100644", self.other)):
                self.assertFalse(check(base, ref, tip, path, before, ("next", {path: {**new, "2": stage}})))
            for key, wrong in [(new["2"][1], buttons.replace(label, renamed, 1)),
                               (new["2"][1], data[new["2"][1]] + b"extra"),
                               ("next:" + path, data["next:" + path].replace(b"theirs", b"changed")),
                               ("next:" + path, data["next:" + path] * 2)]:
                with patch.dict(data, {key: wrong}):
                    self.assertFalse(check(base, ref, tip, path, before, after))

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
