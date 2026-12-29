"""Release gate for sales defaults and frozen AE handoffs. No database or CAD jobs."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
import ae_controls
import ae_sales
import mount_choices


RULE = ae_controls.STAY
SCOPES = ("AE-101:left", "AE-101:right", "AE-202")


class ReleaseStayTests(unittest.TestCase):
    def check_handoff(self, scope, saved, expected, count):
        model, _, hinge = scope.partition(":")
        spec = dict(model=model, hinge=hinge or "both", width=1000, height=1800, depth=600)
        item = dict(id="stay", code=RULE["code"], version=RULE["modelVersion"])
        match = dict(scopes=[scope], version=item["version"])
        book = dict(adaptations={"stay": match}, stayPosition=saved)
        # The matched record is already in memory. No extra catalogue rows.
        catalogue = Mock()
        catalogue.execute.return_value = ()
        items = {"stay": item}
        ae_sales.selection(items, catalogue, "test", spec, book, None)
        self.assertEqual((item["assemblyChoice"], item["assemblyCount"]), (expected, count))
        row = dict(id=item["id"], code=item["code"], depth=0, perUnit=count)
        core = ae_sales.settings([row], items, spec, {}, None)["structure"]
        self.assertEqual(ae_sales.stay_position(core), expected)
        self.assertEqual(ae_sales._installed("stay", core), count)

    def test_new_sales_and_technical_defaults(self):
        for scope in SCOPES:
            with self.subTest(scope=scope):
                pref = mount_choices.descriptor(RULE["code"], {}, scope, {"stayRule": RULE}, {})
                self.assertEqual(pref["base"], "top")
                self.check_handoff(scope, None, "top", 2 if scope == "AE-202" else 1)

    def test_saved_positions_and_pre_position_counts_survive_handoff(self):
        for scope, position, count in (("AE-101:left", None, 2), ("AE-202", None, 4),
                                       ("AE-101:right", "bottom", 1), ("AE-202", "bottom:top", 2),
                                       ("AE-202", "none:bottom", 1)):
            with self.subTest(scope=scope, position=position):
                part = dict(code=RULE["code"], perUnit=count)
                frozen = dict(scope=scope)
                if position:
                    frozen["stayPosition"] = position
                fields = dict(salesAssembly=frozen, catalogParts=dict(auxiliary=[part]))
                before = deepcopy(fields)
                saved = ae_sales.saved_stay(fields, scope)
                self.check_handoff(scope, saved, position or "both", count)
                self.assertEqual(fields, before)


if __name__ == "__main__":
    unittest.main()
