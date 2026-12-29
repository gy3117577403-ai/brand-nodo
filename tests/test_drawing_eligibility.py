"""Status checks only. Never submit a drawing job or open a CAD session."""
import copy
import unittest
from unittest.mock import patch

import ae_lockcuts
import engineering_drawings as drawings
from workspace_common import Problem


class DrawingEligibility(unittest.TestCase):
    def status(self, payload, *, allowed=True, available=True, job=None):
        with patch.object(drawings, "base_index", return_value=None), \
                patch.object(drawings, "lookup", return_value=job), \
                patch.object(drawings, "engine_ready", return_value=available):
            return drawings.public_drawings(None, "example", 2, True, None, None, payload, allowed, "/drawings")

    def test_pending_checks_do_not_change_signoff_or_prevent_drawing(self):
        for payload in [
            {"holeReview": {"mode": "release"}, "holeFindings": [{"ignored": False}]},
            {"structurePlan": {"entry": {"hold": "待复核"}}},
            *({"structurePlan": {k: {"pending": True}}} for k in ("fastening", "entry", "controls", "panels")),
            {"fixingPlan": {"outfit": {"pending": True}}},
            {"hingePlan": {"tubeCount": 2, "confirmed": False}},
            {"lockPlan": [{"check": True, "confirmed": False}]},
        ]:
            with self.subTest(payload=payload):
                before = copy.deepcopy(payload)
                self.assertTrue(self.status(payload)["canGenerate"])
                self.assertRaises(Problem, ae_lockcuts.ensure_resolved, payload)
                self.assertEqual(payload, before)

    def test_invalid_geometry_readonly_and_missing_resources_keep_a_reason(self):
        for result in (self.status({"structurePlan": {"panels": {"issues": ["冲突"]}}}),
                       self.status({"fixingPlan": {"issues": ["错位"]}}),
                       self.status({"lockPlan": [{"issue": "数量无效"}]}),
                       self.status({}, allowed=False), self.status({}, available=False)):
            self.assertFalse(result["canGenerate"])
            self.assertTrue(result["generationBlock"])

    def test_retry_keeps_actual_error(self):
        result = self.status({"hingePlan": {"tubeCount": 2}},
                             job={"state": "failed", "message": "归档失败", "token": "d" * 32})
        self.assertEqual(result["message"], "归档失败")
        self.assertTrue(result["canGenerate"])
