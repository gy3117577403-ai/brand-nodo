"""No network or service operations. Exercise the compatible web release sequence."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, call, patch

spec = importlib.util.spec_from_file_location(
    "rolling_workbench", Path(__file__).resolve().parents[1] / "local-tools/rolling_workbench.py")
roll = importlib.util.module_from_spec(spec)
spec.loader.exec_module(roll)


class RollingTests(unittest.TestCase):
    def test_all_routes_and_upstream_host_switch_together(self):
        block = 'reverse_proxy 127.0.0.1:53252 {\n header_up Host 127.0.0.1:53252\n}\n'
        new = roll.routed(block * 2)
        self.assertEqual(new.count('127.0.0.1:53253'), 4)
        self.assertNotIn(':53252', new)
        self.assertEqual(new.count('header_down X-Nodo-Rollout active'), 2)
        with self.assertRaises(RuntimeError):
            roll.routed(block + 'reverse_proxy other\n')

    def test_repeated_service_upgrade(self):
        unit = '[Service]\nWorkingDirectory=/old\nExecStart=/old/run --port 53252 --office-origin example\n'
        # Use a POSIX path even on a Windows development machine.
        from pathlib import PurePosixPath
        folder = PurePosixPath('/archive')
        mid = roll.service_text(unit, '/old', '/mid', folder, '0' * 24)
        new = roll.service_text(mid, '/mid', '/new', folder, '0' * 24)
        self.assertEqual(new.count('/new'), 2)
        self.assertEqual(new.count('Environment=NODO_UI_'), 2)
        with self.assertRaises(RuntimeError):
            roll.service_text(unit + ' --preview-local', '/old', '/mid', folder, '0' * 24)

    @patch.object(roll, 'ready', return_value=True)
    @patch.object(roll, 'drain')
    def test_rollback_preserves_serving_process(self, drain, ready):
        for changed, forwarded in ((False, True), (True, True), (True, False)):
            with self.subTest(changed=changed, forwarded=forwarded):
                s = roll.Switch.__new__(roll.Switch)
                s.changed, s.forwarded = changed, forwarded
                s.host, s.port, s.old = 'example', 8080, 'original'
                ops = Mock()
                s.route = ops.route
                s.route.side_effect = lambda state: setattr(s, 'forwarded', state)
                s.switch, s.restore_edge = ops.switch, ops.restore_edge
                roll.Switch.rollback(s)
                expect = [] if forwarded else [call.route(True)]
                if changed:
                    expect.append(call.switch('original'))
                self.assertEqual(ops.mock_calls, expect + [call.route(False), call.restore_edge()])
        drain.assert_called_once_with(roll.APP, roll.MAIN_PORT)

    @patch.object(roll, 'ctl')
    def test_never_stop_current_ingress(self, ctl):
        s = roll.Switch.__new__(roll.Switch)
        s.prepared = s.forwarded = True
        s.close()
        ctl.assert_not_called()
