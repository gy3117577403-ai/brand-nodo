import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import release_registry as registry
import releases
from workspace_common import Problem


class Releases(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        home = Path(temp.name).resolve()
        self.old = home / "old"
        self.new = home / "new"
        for index, folder in enumerate((self.old, self.new)):
            folder.mkdir()
            (folder / "REVISION").write_text(("a" if not index else "b") * 40)
            (folder / "sales.js").write_text("old" if not index else "new")
            (folder / "shared.js").write_text("keep")
        self.args = SimpleNamespace(journal=home / "journal.json", active=self.old,
                                    service=None, candidate=self.new, command=["switch"], op="init",
                                    baseline="a"*40)
        remote = patch.object(registry, "main_trees", side_effect=self.remote_trees)
        remote.start()
        self.addCleanup(remote.stop)
        session = patch.dict("os.environ", SSH_CONNECTION="192.0.2.7 111 192.0.2.9 22",
                             SSH_CLIENT="192.0.2.7 111 22")
        session.start()
        self.addCleanup(session.stop)
        self.config = self.args.journal.with_name("publishers.json")
        registry.save(self.config, {"192.0.2.7": {"name": "甲", "tone": "green"},
                                    "192.0.2.8": {"name": "乙", "tone": "blue"}})
        registry.execute(self.args, None, "ops")
        self.plan = dict(author="开发", title="报价单", detail="显示审批进度", source="sales",
                         module="销售端", kind="新增", action="刷新", impact="销售", base="a"*40, commit="b"*40,
                         files={"sales.js":[registry.digest(b"old"), registry.digest(b"new")]})

    def remote_trees(self, base, tip, review):
        # This fixture has synthetic revisions. Exercise the real Git path in test_release_main.
        import hashlib
        def index(sales):
            shared = b"other team" if base == "d" * 40 else b"keep"
            return {name: hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()
                    for name, data in (("sales.js", sales), ("shared.js", shared))}
        return index(b"old"), index(b"new")

    def run_op(self, op, plan=None):
        self.args.op = op
        return registry.execute(self.args, plan or self.plan, "ops")

    def state(self):
        return json.loads(self.args.journal.read_bytes())

    def switch(self, *_args, **_kwargs):
        self.args.active = self.new

    def test_data_release_only_changes_feed(self):
        import sqlite3
        path = self.old.parent / "data.sqlite3"
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE parts(company TEXT, sku TEXT)")
            db.execute("INSERT INTO parts VALUES('nodo','x')")
            receipt = registry.table_receipt(db, "parts")
            with self.assertRaises(ValueError):
                registry.table_receipt(db, "parts;DELETE")
        db.close()
        plan = dict(self.plan, files={}, tables={"parts": receipt}, title="更新价格库")
        self.args.service = "test"
        with patch.object(registry, "active_root", return_value=self.old), \
             patch.object(registry, "service_database", return_value=path):
            self.run_op("report", self.plan)
            initial = self.state()
            self.assertEqual(self.run_op("data-check", plan), "数据核验通过")
            self.assertEqual(self.state(), initial)
            with self.assertRaises(ValueError):
                self.run_op("data-publish", dict(plan, tables={"parts": dict(receipt, rows=2)}))
            with self.assertRaises(ValueError):
                self.run_op("data-publish", dict(plan, files=self.plan["files"]))
            self.assertEqual(self.state(), initial)
            version = self.run_op("data-publish", plan)
            self.assertEqual(self.run_op("data-publish", plan), version)
            saved = self.state()
            public = releases.feed(saved, set(), False, self.old)["items"]
            self.assertEqual(len(public), 1)
            self.assertEqual(public[0]["title"], "更新价格库")
            self.assertFalse(public[0]["read"])
            self.assertNotIn("dataDigest", public[0])
            self.assertNotEqual(saved["history"][0]["commit"], saved["revision"])
            self.assertEqual(saved["history"][0]["publisher"], "甲")
            self.assertEqual(dict(saved, history=[]), initial)
            with self.assertRaises(ValueError):
                self.run_op("adopt", plan)


    def test_parallel_reports_and_visibility(self):
        self.assertEqual(self.run_op("report")["status"], "待同步")
        other = dict(self.plan, author="乙", commit="c"*40, files={"sales.js":[registry.digest(b"old"),"f"*64]})
        self.assertEqual(self.run_op("report", other)["conflicts"], ["sales.js"])
        with self.assertRaisesRegex(ValueError, "其他待发布计划冲突"):
            self.run_op("check")
        self.assertEqual(len(self.state()["plans"]), 2)
        self.run_op("withdraw", other)
        # An already divergent plan stays visible, but cannot roll back the current file.
        other["files"]["sales.js"][0] = registry.digest(b"superseded")
        self.run_op("report", other)
        self.run_op("check")
        with patch.object(subprocess, "run", self.switch):
            self.run_op("publish")
        state = self.state()
        self.assertEqual(len(state["history"]), 1)
        feed = releases.feed(state, set(), True, self.new)
        self.assertEqual(feed["management"]["plans"][0]["conflicts"], ["sales.js"])
        self.assertEqual(feed["items"][0]["publisher"], "甲")
        self.assertEqual(feed["items"][0]["tone"], "green")
        self.assertEqual(state["history"][0]["operator"], "ops")
        viewer = releases.feed(state, set(), False, self.new)
        self.assertNotIn("management", viewer)
        for key in ("files", "commit", "source"):
            self.assertNotIn(key, viewer["items"][0])
        with self.assertRaisesRegex(ValueError, "冲突"):
            self.run_op("publish", other)
        self.assertEqual(len(self.state()["history"]), 1)

    def test_origin_comes_from_ssh_not_plan(self):
        self.plan.update(publisher="甲", tone="green", ip="192.0.2.7")
        self.run_op("check")
        with patch.dict("os.environ", SSH_CONNECTION="192.0.2.8 112 192.0.2.9 22", SSH_CLIENT=""), \
                patch.object(subprocess, "run", self.switch):
            self.run_op("publish")
        row = self.state()["history"][0]
        self.assertEqual((row["publisher"], row["tone"], row["operator"]), ("乙", "blue", "ops"))
        self.assertNotIn("192.0.2.", self.args.journal.read_text("utf-8"))

    def test_bad_origin_cannot_switch_or_record_history(self):
        self.run_op("report")
        self.run_op("check")
        before = self.args.journal.read_bytes()
        for connection, client, reason in (
                ("", "", "缺少完整"),
                ("192.0.2.7", "", "缺少完整"),
                ("bogus 111 192.0.2.9 22", "", "IP 无效"),
                ("192.0.2.7 0 192.0.2.9 22", "", "端口无效"),
                ("192.0.2.7 111 192.0.2.9 22", "192.0.2.8 111 22", "来源信息不一致"),
                ("192.0.2.6 111 192.0.2.9 22", "", "未登记")):
            with self.subTest(connection=connection), patch.dict(
                    "os.environ", SSH_CONNECTION=connection, SSH_CLIENT=client), patch.object(subprocess, "run") as run:
                for op in ("check", "publish", "adopt"):
                    with self.assertRaisesRegex(ValueError, reason):
                        self.run_op(op)
                run.assert_not_called()
                self.assertEqual(self.args.journal.read_bytes(), before)

    def test_missing_or_invalid_people_do_not_fall_back_to_operator(self):
        self.config.unlink()
        with self.assertRaisesRegex(ValueError, "无法读取"):
            self.run_op("check")
        for person in ({"name": " ", "tone": "green"}, {"name": "甲", "tone": "gray"}, {}):
            registry.save(self.config, {"192.0.2.7": person})
            with self.assertRaisesRegex(ValueError, "配置不完整"):
                self.run_op("check")

    def test_inherited_files_and_drift(self):
        (self.new / "shared.js").write_text("stale")
        with self.assertRaisesRegex(ValueError, "覆盖"):
            self.run_op("publish")
        (self.old / "extra.js").write_text("unregistered")
        with self.assertRaisesRegex(ValueError, "未登记"):
            self.run_op("check")
        state = self.state()
        self.assertEqual(releases.feed(state, set(), True, self.old)["management"]["drift"], ["extra.js"])
        with self.assertRaisesRegex(ValueError, "补录"):
            self.run_op("adopt")
        with self.assertRaisesRegex(ValueError, "旧版本"):
            self.run_op("adopt", dict(self.plan, commit="a"*40, files={"extra.js":[None, registry.digest(b"unregistered")]}))
        self.assertFalse(self.state()["history"])

    def test_command_failure_or_no_switch(self):
        with patch.object(subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["switch"])):
            with self.assertRaises(subprocess.CalledProcessError):
                self.run_op("publish")
        with patch.object(subprocess, "run"):
            with self.assertRaisesRegex(ValueError, "切换结果"):
                self.run_op("publish")
        self.assertFalse(self.state()["history"])
        self.assertEqual(len(self.state()["failures"]), 2)

    def test_disjoint_change_survives(self):
        previous = self.state()
        for root in (self.old, self.new):
            (root / "shared.js").write_text("other team")
        previous["manifest"] = registry.inventory(self.old)
        previous["revision"] = "d"*40
        (self.old / "REVISION").write_text("d"*40)
        registry.save(self.args.journal, previous)
        self.assertEqual(self.run_op("report")["status"], "基线已过期")
        with self.assertRaisesRegex(ValueError, "过期"):
            self.run_op("check")
        self.run_op("check", dict(self.plan, base="d"*40))
        self.assertNotIn("shared.js", self.plan["files"])

    def test_verified_snapshot_and_reused_commit(self):
        self.assertEqual(set(self.run_op("snapshot")), {"revision", "manifest"})
        state = self.state()
        state["history"].append({"commit": self.plan["commit"]})
        registry.save(self.args.journal, state)
        with self.assertRaisesRegex(ValueError, "旧版本"):
            self.run_op("check")
        (self.old / "unexpected.js").write_text("unexpected")
        with self.assertRaisesRegex(ValueError, "登记"):
            self.run_op("snapshot")

    def test_change_during_main_verification_aborts_before_switch(self):
        def change_during_fetch(*args):
            (self.new / "sales.js").write_bytes(b"late")
        with patch.object(registry, "verify_main", side_effect=change_during_fetch), \
                patch.object(subprocess, "run") as switch:
            with self.assertRaisesRegex(ValueError, "候选版本"):
                self.run_op("publish")
            switch.assert_not_called()
        self.assertFalse(self.state()["history"])

    def test_digest_matching_plan_but_not_main_is_rejected_before_switch(self):
        (self.new / "sales.js").write_text("old build")
        self.plan["files"]["sales.js"][1] = registry.digest(b"old build")
        with patch.object(subprocess, "run") as switch:
            with self.assertRaisesRegex(ValueError, "主支不一致.*sales.js"):
                self.run_op("publish")
            switch.assert_not_called()
        self.assertFalse(self.state()["history"])

    def test_receipts_isolated_and_checked(self):
        db = self.args.journal.with_suffix(".reads")
        self.assertEqual(releases.receipts(db, "a", ["one", "one"], {"one"}), {"one"})
        self.assertFalse(releases.receipts(db, "b", [], {"one"}))
        with self.assertRaises(Problem):
            releases.receipts(db, "b", ["one", "unknown"], {"one"})
        self.assertFalse(releases.receipts(db, "b", [], {"one"}))
        with self.assertRaises(ValueError):
            self.run_op("report", dict(self.plan, files={"../sales.js":[None,"d"*64]}))



    def test_retired_bytes_cannot_be_replayed_by_new_commit_or_adoption(self):
        with patch.object(subprocess, "run", self.switch):
            self.run_op("publish")
        state = self.state()
        self.assertEqual(state["retiredDigests"], {"sales.js": [registry.digest(b"old")]})
        self.assertNotIn("retiredDigests", releases.feed(state, set(), False, self.new)["items"][0])
        replay = dict(self.plan, commit="c"*40, base="b"*40,
                      files={"sales.js": list(reversed(self.plan["files"]["sales.js"]))})
        self.args.candidate = self.old
        (self.old / "REVISION").write_text(replay["commit"])
        for op in ("check", "publish", "adopt"):
            if op == "adopt":
                self.args.active = self.old
            with self.subTest(op=op), self.assertRaisesRegex(ValueError, "历史运行文件"):
                self.run_op(op, replay)
        self.assertEqual(self.state()["revision"], "b"*40)
        self.assertEqual(len(self.state()["history"]), 1)

    def test_divergent_plan_does_not_supply_either_old_or_unreleased_bytes(self):
        versions = [registry.digest(b"obsolete"), registry.digest(b"unreleased")]
        self.run_op("report", dict(self.plan, commit="f"*40, base="d"*40,
                                   files={"sales.js": versions}))
        self.run_op("check")
        for value in versions:
            revived = dict(self.plan, files={"sales.js": [registry.digest(b"old"), value]})
            with self.assertRaisesRegex(ValueError, "其他待发布计划冲突"):
                self.run_op("check", revived)
        self.assertEqual(len(self.state()["plans"]), 1)


if __name__ == "__main__":
    unittest.main()
