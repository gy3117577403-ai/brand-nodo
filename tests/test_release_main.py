"""Exercise release planning and verification against an isolated Git main."""
import importlib.util
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "release_plan", Path(__file__).resolve().parents[1] / "local-tools/release_plan.py")
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)
registry = planner.registry


class MainRelease(unittest.TestCase):
    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo).decode().strip()

    def commit(self, name, raw):
        f = self.repo / name
        f.parent.mkdir(exist_ok=True, parents=True)
        f.write_bytes(raw)
        self.git("add", "--", name)
        self.git("commit", "-qm", "test")
        return self.git("rev-parse", "HEAD")

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name).resolve()
        self.git("init", "-q", "-b", "main")
        for key, value in [("user.name", "test"), ("user.email", "test@example.org"),
                           ("core.autocrlf", "false"), ("commit.gpgsign", "false"),
                           ("uploadpack.allowfilter", "true")]:
            self.git("config", key, value)
        for module, name, value in [(planner, "ROOT", self.repo),
                                    (registry, "MAIN_URL", self.repo.as_uri())]:
            scope = patch.object(module, name, value)
            scope.start()
            self.addCleanup(scope.stop)
        self.base = self.commit("sales.js", b"original\n")
        self.fresh = self.commit("sales.js", b"changed\n")

    def test_remote_rejects_an_old_tip_or_unrelated_base(self):
        registry.main_trees(self.base, self.fresh)
        with self.assertRaisesRegex(ValueError, "最新主支"):
            registry.main_trees(self.base, self.base)
        with self.assertRaisesRegex(ValueError, "历史"):
            registry.main_trees("f" * 40, self.fresh)
        with patch.object(subprocess, "check_output", side_effect=subprocess.TimeoutExpired("git", 1)):
            with self.assertRaisesRegex(ValueError, "无法核验"):
                registry.main_trees(self.base, self.fresh)

    def test_diverged_source_branches_require_merge_even_before_build(self):
        self.git("checkout", "-q", "-b", "technical", self.base)
        technical = self.commit("sales.js", b"parallel")
        with self.assertRaisesRegex(ValueError, r"双方修改 sales\.js"):
            planner.check_branch(self.fresh, technical)

    def test_snapshot_uses_office_bytes_and_keeps_private_templates(self):
        tip = self.commit("server/other.py", b"a=1")
        scope = {"sales.js": registry.digest(b"onsite"), "server/other.py": registry.digest(b"a=1"),
                 "sales-workbench/templates/company-quote.pdf": registry.digest(b"private")}
        snapshot = dict(revision=self.fresh, manifest=scope)
        files = planner.changes(self.fresh, tip, snapshot)
        self.assertEqual(files, {"sales.js": [scope["sales.js"], registry.digest(b"changed\n")]})
        review = dict(outputs={}, stamp=registry.review_stamp(self.fresh, tip, {}, {}, None))
        registry.verify_main(snapshot, dict(commit=tip, files=files, review=review),
                             self.repo, scope | {"sales.js": files["sales.js"][1]})
        with self.assertRaisesRegex(ValueError, "主支以外"):
            registry.verify_main(snapshot, dict(commit=tip, review=review, files={"sales-workbench/templates/company-quote.pdf": []}),
                                 self.repo, scope)
        with self.assertRaisesRegex(ValueError, "现场快照"):
            planner.changes(self.base, tip, snapshot)

    def test_plan_checks_complete_scope_clean_build_and_report_target(self):
        tip = self.commit("server/order.py", b"new")
        args = SimpleNamespace(base=self.base, snapshot=None, report_to="office", file=["sales.js"],
                               author=None, title=None, kind=None, module=None, detail=None,
                               impact="test", action="test")
        with self.assertRaisesRegex(ValueError, "完整差异"):
            planner.generate(args)
        args.file.append("server/order.py")
        plan = planner.generate(args)
        self.assertEqual(plan["commit"], tip)
        self.assertEqual(set(plan["files"]), set(args.file))
        path = self.repo / "sales.js"
        path.write_bytes(b"local edits")
        with self.assertRaisesRegex(ValueError, "未提交修改"):
            planner.generate(args)
        path.write_bytes(b"changed\n")
        untracked = self.repo / "server/missing.py"
        untracked.write_bytes(b"new")
        with self.assertRaisesRegex(ValueError, "新增文件"):
            planner.generate(args)
        untracked.unlink()
        self.git("checkout", "-q", "-b", "other", tip)
        self.commit("sales.js", b"not yet merged")
        with self.assertRaisesRegex(ValueError, "主支的最新提交"):
            planner.generate(args)

    def test_branch_preview_only_blocks_new_conflicts_and_never_switches(self):
        self.git("checkout", "-qb", "technical", self.base)
        self.commit("sales.js", b"technical")
        self.git("checkout", "-q", "main")
        self.git("branch", "unrelated", self.fresh)
        tip = self.commit("server/order.py", b"next")
        planner.check_remote_branches(self.fresh, tip)
        self.git("checkout", "-q", "unrelated")
        self.commit("server/order.py", b"parallel")
        self.git("checkout", "-q", "main")
        with self.assertRaisesRegex(ValueError, "新增冲突.*unrelated.*server/order.py"):
            planner.check_remote_branches(self.fresh, tip)
        self.assertEqual(self.git("branch", "--show-current"), "main")
        self.assertEqual(self.git("rev-parse", "HEAD"), tip)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_sales_source_only_cannot_ride_backend_or_technical_update(self):
        sales = "sales-workbench/arc-segmented-control/"
        name = sales + "dist/project-scope.js"
        old = self.commit(name, b"same")
        self.commit(sales + "src/quote-selection.tsx", b"edit")
        self.commit("arc-segmented-control/dist/project-scope.js", b"technical")
        tip = self.commit("server/order.py", b"new")
        for root in (None, self.repo):
            with self.assertRaisesRegex(ValueError, "销售端源码变更"):
                planner.check_ui_build(old, tip, root)
        with tempfile.TemporaryDirectory() as tmp:
            replica = Path(tmp)
            (replica / name).parent.mkdir(parents=True)
            (replica / name).write_bytes(b"different")
            with self.assertRaisesRegex(ValueError, "构建结果.*arc-segmented-control/dist/project-scope.js"):
                planner.check_ui_build(old, tip, replica)
            tech = replica / registry.TECH_JS
            tech.parent.mkdir(parents=True)
            tech.write_bytes(b"technical")
            with self.assertRaisesRegex(ValueError, "构建结果与提交不符 sales-workbench"):
                planner.check_ui_build(old, tip, replica)
            (replica / name).write_bytes(b"same")
            planner.check_ui_build(old, tip, replica)
        planner.check_ui_build(old, self.commit(name, b"new sales bundle"), None)

    def test_inconsistent_catalogue_or_symlink_cannot_be_published(self):
        def entry(name, tag, mode="100644"):
            return f"{mode} blob {tag * 40}\t{name}\0".encode()
        old_url = "arc-segmented-control/dist/knowledge.js"
        with self.assertRaisesRegex(ValueError, "价格库旧入口"):
            registry.runtime_tree(entry(old_url, "a") + entry("sales-workbench/" + old_url, "b"))
        with self.assertRaisesRegex(ValueError, "缺少共用价格库入口"):
            registry.runtime_tree(entry(old_url, "a"))
        with self.assertRaisesRegex(ValueError, "链接"):
            registry.runtime_tree(entry("server/order.py", "a", "120000"))

    def test_full_tree_check_rejects_unlisted_stale_files(self):
        tip = self.commit("server/order.py", b"new")
        review = dict(outputs={}, stamp=registry.review_stamp(self.fresh, tip, {}, {}, None))
        plan = dict(commit=tip, files=planner.changes(self.fresh, tip), review=review)
        state = dict(revision=self.fresh)
        (self.repo / "sales.js").write_bytes(b"old")
        current = registry.inventory(self.repo)
        with self.assertRaisesRegex(ValueError, r"漏发.*sales\.js"):
            registry.verify_main(state, plan, self.repo, current)

    def test_price_catalogue_aliases_and_removed_assets_follow_main(self):
        self.git("rm", "-q", "sales.js")
        old_url = "arc-segmented-control/dist/knowledge.js"
        shared = "sales-workbench/" + old_url
        tip = self.commit(shared, b"shared")
        changes = planner.changes(self.fresh, tip)
        self.assertEqual(changes[old_url], changes[shared])
        self.assertIsNone(changes["sales.js"][1])
        self.assertFalse(registry.runtime_path("arc-segmented-control/src/retained/sales.js"))
        self.assertFalse(registry.runtime_path("sales-workbench/templates/company-contract.pdf"))
        self.assertTrue(registry.runtime_path("arc-segmented-control/src/ae-linkage.json"))
        self.assertEqual(set(changes), {"sales.js", old_url, shared})

    def test_new_commit_replaying_old_bytes_is_blocked_on_both_sides(self):
        tip = self.commit("sales.js", b"original\n")
        with self.assertRaisesRegex(ValueError, "旧主支.*sales.js"):
            planner.check_ui_build(self.fresh, tip, None)
        with self.assertRaisesRegex(ValueError, "旧主支.*sales.js"):
            registry.main_trees(self.fresh, tip)
        updated = self.commit("sales.js", b"kept both functions")
        other_path = self.commit("extra.js", b"original\n")
        registry.main_trees(updated, other_path)

    def test_host_requires_preview_for_exact_remote_heads(self):
        current = registry.inventory(self.repo)
        plan = dict(commit=self.fresh, files=planner.changes(self.base, self.fresh))
        state = dict(revision=self.base)
        with self.assertRaisesRegex(ValueError, "缺少发布检查"):
            registry.verify_main(state, plan, self.repo, current)
        plan["review"] = dict(outputs={}, stamp=registry.review_stamp(self.base, self.fresh, {}, {}, None))
        registry.verify_main(state, plan, self.repo, current)
        self.git("branch", "new-technician", self.base)
        with self.assertRaisesRegex(ValueError, "远端分支"):
            registry.verify_main(state, plan, self.repo, current)

    def test_ae_json_requires_scene_both_workbenches_and_both_catalogue_urls(self):
        names = {registry.TECH_JS, registry.SALES_JS, registry.PRICE_JS, registry.SCENE,
                 registry.ARC + "dist/knowledge.js"}
        for name in names:
            self.commit(name, b"bundle")
        profile = registry.ARC + "src/ae-linkage.json"
        old = self.commit(profile, b"{}")
        self.commit(profile, b'{"version":2}')
        tip = self.commit(registry.SCENE, b"scene")
        with self.assertRaisesRegex(ValueError, "project-scope.js"):
            planner.check_ui_build(old, tip, None)
        with tempfile.TemporaryDirectory() as tmp:
            replica = Path(tmp)
            for name in names:
                (replica / name).parent.mkdir(parents=True, exist_ok=True)
                (replica / name).write_bytes((self.repo / name).read_bytes())
            verified = planner.check_ui_build(old, tip, replica, release=True)
            self.assertEqual(set(verified), names)
            (replica / registry.SCENE).write_bytes(b"old")
            with self.assertRaisesRegex(ValueError, "构建结果.*ae-scene.cjs"):
                planner.check_ui_build(old, tip, replica, release=True)
        with self.assertRaisesRegex(ValueError, "独立构建"):
            registry.main_trees(old, tip, {"stamp": "missing outputs", "outputs": {}})

    def test_wrong_entry_css_or_removed_output_does_not_cover_bom(self):
        source = registry.ARC + "src/engineering-bom.tsx"
        self.commit(registry.TECH_JS, b"bundle")
        base = self.commit(registry.ARC + "src/project-scope.tsx", b'import "./engineering-bom"')
        self.commit(source, b"change")
        self.commit(registry.SCENE, b"scene")
        tip = self.commit(registry.ARC + "dist/project-scope.css", b"styles")
        with self.assertRaisesRegex(ValueError, "project-scope.js"):
            planner.check_ui_build(base, tip, None)
        self.git("rm", "-q", registry.TECH_JS)
        self.git("commit", "-qm", "removed")
        with self.assertRaisesRegex(ValueError, "缺少构建入口"):
            planner.check_ui_build(base, self.git("rev-parse", "HEAD"), None)

    def test_removing_an_import_and_sales_shadowing_are_not_missed(self):
        entry = registry.ARC + "src/project-scope.tsx"
        dependency = registry.ARC + "src/example.ts"
        self.commit(entry, b'export { thing } from "./example"')
        self.commit("sales-workbench/" + dependency, b"separate value")
        base = self.commit(dependency, b"one")
        tip = self.commit(dependency, b"two")
        self.assertEqual(planner.build_targets({dependency}, planner.index(base), planner.index(tip)),
                         {registry.TECH_JS})
        removed = self.commit(entry, b"export {}")
        self.assertEqual(planner.build_targets({dependency}, planner.index(base), planner.index(removed)),
                         {registry.TECH_JS})

    def test_release_requires_clean_independent_build_even_if_bundle_changed(self):
        self.commit(registry.SALES_JS, b"bundle")
        base = self.commit(registry.SALES_ARC + "src/quote-selection.tsx", b"selection")
        tip = self.commit(registry.SALES_JS, b"new")
        for replica in (None, self.repo):
            with self.assertRaisesRegex(ValueError, "独立构建"):
                planner.check_ui_build(base, tip, replica, release=True)

    def test_incomplete_stay_suite_stops_preview(self):
        head = self.commit(registry.STAY_SOURCES[0], b"missing other sources")
        with self.assertRaisesRegex(ValueError, "门限位器"):
            planner.check_stay(head)

    def test_removed_stay_gate_and_silent_success_are_both_rejected(self):
        with self.assertRaisesRegex(ValueError, "不能移除门限位器"):
            registry.reject_replays(None, self.fresh, {registry.STAY_TESTS[0]}, {})
        with patch.object(planner, "index", return_value=dict.fromkeys(registry.STAY_SOURCES)), \
                patch.object(subprocess, "run", return_value=subprocess.CompletedProcess(["node"], 0, b"")):
            with self.assertRaisesRegex(ValueError, "数量不足"):
                planner.check_stay(self.fresh)
