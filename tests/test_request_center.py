from email.message import Message
import os
from pathlib import Path
import sqlite3
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import request_center as rc
import workbench as wb
from workspace_common import Problem


def actor(key, role="sales"):
    return SimpleNamespace(id=key, name=key, team="office", role=role, temporary=False)


class Requests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        rc.initialize(self.db)
        env = patch.dict(os.environ, NODO_REQUEST_GREEN_ID="a", NODO_REQUEST_BLUE_ID="b")
        env.start()
        self.addCleanup(env.stop)
        self.history = []
        self.owner, self.a, self.b = actor("C"), actor("a", "admin"), actor("b", "admin")
        self.send(self.owner, "发布需求", title="调整审批", text="补充审批记录", devs=["green", "blue"],
                  module="系统", priority="普通")

    def send(self, who, action="列表", files=None, **data):
        with self.db:
            out = rc.process(self.db, who, dict(action=action, number=1, version=data.pop("version", self.version), **data),
                             self.history, files or [])
        self.version = out["cards"][0]["version"]
        return out["cards"][0]

    version = 0

    def check_denied(self, status, who, action, **kwargs):
        with self.assertRaises(Problem) as error:
            self.send(who, action, **kwargs)
        self.assertEqual(error.exception.status, status)

    def test_access_receipts_and_conflict(self):
        self.assertTrue(self.send(self.a)["unread"])
        self.send(self.a, "已读")
        self.assertFalse(self.send(self.a)["unread"])
        self.assertTrue(self.send(self.b)["unread"])
        self.check_denied(403, actor("other"), "关注")
        self.check_denied(403, actor("other", "admin"), "接单")
        self.send(self.a, "接单")
        self.check_denied(409, self.b, "接单", version=1)
        self.send(self.a, "讨论", text="@blue 看这里", files=[({"id": "x"}, b"bytes")])
        self.assertTrue(self.send(self.b)["mentioned"])
        self.check_denied(403, actor("other"), "附件", file="x")
        self.assertEqual(rc.process(self.db, self.b, dict(action="附件", number=1, file="x"), [], []), b"bytes")
        with self.assertRaises(Problem):
            rc.uploads([dict(name="image.png", data="ZmFrZQ==")])

    def test_blocking_and_tasks(self):
        self.send(self.a, "要求补充", text="提供示例")
        self.check_denied(403, self.b, "补充资料", text="未授权")
        self.send(self.owner, "补充资料", text="补充")
        self.send(self.a, "接单")
        self.send(self.a, "暂停", text="等待确认")
        self.send(self.a, "恢复")
        self.send(self.a, "添加子任务", text="表单")
        self.check_denied(422, self.a, "提交测试", text="测试")
        self.send(self.a, "切换子任务", index=0)
        self.send(self.a, "提交测试", text="测试")
        self.send(self.a, "测试退回", text="缺少必填提示")
        self.assertEqual(self.send(self.a, "移交主责", text="换班")["lead"], "blue")

    def test_joint_release_rounds(self):
        def ready(dev):
            self.send(dev, "接单")
            self.send(dev, "提交测试", text="通过")
            return self.send(dev, "测试通过")["state"]

        self.assertEqual(ready(self.a), "处理中")
        self.assertEqual(ready(self.b), "待发布")
        self.check_denied(403, self.owner, "确认完成")
        r = dict(id="one", title="审批", time=rc.journal.now(), version="V1", mode="补录",
                 requests=["REQ-000001:1"], publisher="ops")
        self.history.append(r)
        self.assertEqual(self.send(self.a)["state"], "待发布")
        r["mode"] = "发布"
        self.assertEqual(self.send(self.owner)["state"], "待验收")
        self.check_denied(403, self.a, "确认完成")
        c = self.send(self.owner, "继续修改", targets=["blue"], text="重新排版")
        self.assertEqual(c["branches"]["green"]["state"], "已就绪")
        self.assertEqual(ready(self.b), "待发布")
        self.assertEqual(self.send(self.owner)["state"], "待发布")
        self.history.insert(0, dict(r, id="two", time=rc.journal.now(), version="V2", requests=[]))
        self.send(self.a, "关联发布", release="two")
        self.assertEqual(self.send(self.owner, "确认完成")["state"], "已完成")
        self.check_denied(403, self.owner, "继续修改")

    def test_scoped_setup(self):
        h = SimpleNamespace(headers=Message())
        target = SimpleNamespace(id="target", temporary=True)
        h.headers["X-Forwarded-For"] = "192.0.2.8"
        with patch.dict(os.environ, NODO_SETUP_CLIENT_ID="target", NODO_SETUP_CLIENT_IP="192.0.2.8",
                        NODO_LAN_SETUP_ACCOUNT_ID="prior"):
            self.assertFalse(wb.Handler.requires_setup_ip(h, target))
            h.headers["X-Forwarded-For"] = "192.0.2.9"
            self.assertTrue(wb.Handler.requires_setup_ip(h, target))
            target.id = "prior"
            self.assertFalse(wb.Handler.requires_setup_ip(h, target))
            target.id = "other"
            self.assertTrue(wb.Handler.requires_setup_ip(h, target))


if __name__ == "__main__":
    unittest.main()
