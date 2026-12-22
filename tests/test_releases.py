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
        registry.execute(self.args, None, "ops")
        self.plan = dict(author="开发", title="报价单", detail="显示审批进度", source="sales",
                         module="销售端", kind="新增", action="刷新", impact="销售", base="a"*40, commit="b"*40,
                         files={"sales.js":[registry.digest(b"old"), registry.digest(b"new")]})

    def run_op(self, op, plan=None):
        self.args.op = op
        return registry.execute(self.args, plan or self.plan, "ops")

    def state(self):
        return json.loads(self.args.journal.read_bytes())

    def switch(self, *_args, **_kwargs):
        self.args.active = self.new

    def test_parallel_reports_and_visibility(self):
        self.assertEqual(self.run_op("report")["status"], "待同步")
        other = dict(self.plan, author="乙", commit="c"*40, files={"sales.js":[registry.digest(b"old"),"f"*64]})
        self.run_op("report", other)
        self.run_op("check")
        with patch.object(subprocess, "run", self.switch):
            with patch.dict("os.environ", SSH_CONNECTION=""):
                self.run_op("publish")
        state = self.state()
        self.assertEqual(len(state["history"]), 1)
        feed = releases.feed(state, set(), True, self.new)
        self.assertEqual(feed["management"]["plans"][0]["conflicts"], ["sales.js"])
        self.assertEqual(feed["items"][0]["publisher"], "ops")
        viewer = releases.feed(state, set(), False, self.new)
        self.assertNotIn("management", viewer)
        for key in ("files", "commit", "source"):
            self.assertNotIn(key, viewer["items"][0])
        with self.assertRaisesRegex(ValueError, "冲突"):
            self.run_op("publish", other)
        self.assertEqual(len(self.state()["history"]), 1)

    def test_origin_comes_from_ssh_not_plan(self):
        config = self.args.journal.with_name("publishers.json")
        registry.save(config, {"192.0.2.7": {"name": "甲", "tone": "green"}})
        state = self.state()
        def identity(ip):
            with patch.dict("os.environ", SSH_CONNECTION=ip):
                return registry.identity(self.args.journal, state, "operator")
        self.assertEqual(identity("192.0.2.7 111 192.0.2.9 22"), ("甲", "green"))
        self.assertNotEqual(identity("192.0.2.8")[1], identity("192.0.2.9")[1])
        self.assertEqual(identity("192.0.2.8")[1], "blue")
        self.assertEqual(identity("")[1], "gray")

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
        self.run_op("adopt", dict(self.plan, commit="a"*40, files={"extra.js":[None, registry.digest(b"unregistered")]}))
        self.assertEqual(self.state()["history"][0]["mode"], "补录")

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
        self.run_op("check")
        self.assertNotIn("shared.js", self.plan["files"])

    def test_receipts_isolated_and_checked(self):
        db = self.args.journal.with_suffix(".reads")
        self.assertEqual(releases.receipts(db, "a", ["one", "one"], {"one"}), {"one"})
        self.assertFalse(releases.receipts(db, "b", [], {"one"}))
        with self.assertRaises(Problem):
            releases.receipts(db, "b", ["one", "unknown"], {"one"})
        self.assertFalse(releases.receipts(db, "b", [], {"one"}))
        with self.assertRaises(ValueError):
            self.run_op("report", dict(self.plan, files={"../sales.js":[None,"d"*64]}))


if __name__ == "__main__":
    unittest.main()
