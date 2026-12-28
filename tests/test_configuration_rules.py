"""Tree validation and dry runs only. No quotes, CAD or database writes."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))
from configuration_rules import evaluate
from workspace_common import Problem


ITEMS = {key: dict(id=key, name=key, code=code, priced=key != "plate",
                   measure="metre" if key == "foam" else "piece", unit="米" if key == "foam" else "件")
         for key, code in (("small", "30102000002"), ("large", "30104000002"), ("rod", "R"),
                           ("ring", "M12"), ("plate", "P"), ("hinge", "H"), ("foam", "R6"))}
SPEC = dict(height=1800, width=1000, depth=600, thickness=1.5, door="single", doors=1, hinge="left", material="steel")


def condition(field, op, value):
    return dict(field=field, op=op, value=value)


def rule(item, amount, *conditions):
    return dict(groups=[list(conditions)], itemId=item, qty=dict(type="fixed", value=amount))


def node(key, item="", mode="standard", parent="", source="fixed", rules=None):
    return dict(id=key, parent=parent, name=key, mode=mode, enabled=True, replaceable=False,
                itemId=item, qty=dict(type=source, value=1), rules=rules or [])


class ConfigurationRuleTests(unittest.TestCase):
    def preview(self, nodes, **changes):
        return evaluate(nodes, {**SPEC, **changes}, ITEMS)

    def result(self, nodes, **changes):
        response = self.preview(nodes, **changes)
        self.assertEqual([], response["errors"])
        return [(row["itemId"], row["quantity"]) for row in response["rows"]]

    def test_exact_leaf_boundaries_and_case_height_are_separate(self):
        locks = node("lock", mode="conditional", rules=[
            rule("small", 1, condition("doorHeight", "<", 600)),
            rule("small", 2, condition("doorHeight", ">=", 600), condition("doorHeight", "<=", 800)),
            rule("large", 1, condition("doorHeight", ">", 800)),
        ])
        hinge = node("hinges", mode="conditional", rules=[
            rule("hinge", 2, condition("height", "<", 600)),
            rule("hinge", 3, condition("height", ">=", 600), condition("height", "<=", 1200)),
            rule("hinge", 4, condition("height", ">", 1200)),
        ])
        for h, lock, count in [(599, ("small", 1), 2), (600, ("small", 1), 3), (606, ("small", 2), 3),
                               (806, ("small", 2), 3), (807, ("large", 1), 3), (1200, ("large", 1), 3),
                               (1800, ("large", 1), 4)]:
            with self.subTest(height=h):
                self.assertEqual([lock, ("hinge", count)], self.result([locks, hinge], height=h))

    def test_single_and_multi_condition_branches(self):
        branch = rule("hinge", 3, condition("material", "=", "steel"), condition("height", ">=", 900))
        branch["groups"].append([condition("door", "=", "double")])
        hinges = node("hinges", mode="conditional", rules=[branch])
        self.assertEqual([], self.result([hinges], height=899))
        self.assertEqual([("hinge", 3)], self.result([hinges], height=900))
        self.assertEqual([("hinge", 3)], self.result([hinges], door="double", doors=2, hinge="both"))
        self.assertEqual([("hinge", 3)], self.result([hinges], material="stainless", door="double", doors=2, hinge="both"))

    def test_optional_depth_rules_and_parent_quantity(self):
        ring = node("吊环", mode="optional", rules=[
            rule("ring", 2, condition("depth", "<", 500)), rule("ring", 4, condition("depth", ">=", 500))])
        plate = node("加强板", "plate", "linked", "吊环", "follow")
        self.assertEqual([], self.result([ring, plate]))
        for d, expected in ((499.9, 2), (500, 4)):
            self.assertEqual([("ring", expected), ("plate", expected)],
                             self.result([ring, plate], depth=d, selected=["吊环"]))
        self.assertIn("待补价", str(self.preview([ring, plate], selected=["吊环"])["warnings"]))

    def test_has_and_not_has_with_late_source(self):
        choice = node("linked", mode="conditional", rules=[
            rule("large", 1, condition("has", "=", "panel")), rule("small", 2, condition("has", "!=", "panel"))])
        panel = node("panel", "plate", "optional")
        self.assertEqual([("small", 2)], self.result([choice, panel]))
        self.assertEqual([("large", 1), ("plate", 1)], self.result([choice, panel], selected=["panel"]))

    def test_one_point_conflicts_and_gaps_even_away_from_trial(self):
        left = rule("small", 1, condition("height", "<", 800))
        right = rule("large", 1, condition("height", ">", 800))
        locks = node("lock", mode="conditional", rules=[left, right])
        self.assertIn("遗漏", str(self.preview([locks])["errors"]))
        left["groups"][0][0]["op"] = "<="
        right["groups"][0][0]["op"] = ">="
        self.assertIn("重叠", str(self.preview([locks])["errors"]))

    def test_cycles_or_broken_links(self):
        panel = node("panel", "plate", "optional", "lock")
        lock = node("lock", mode="conditional", rules=[rule("large", 1, condition("has", "=", "panel"))])
        self.assertIn("循环", str(self.preview([panel, lock])["errors"]))
        self.assertIn("不存在", str(self.preview([panel])["errors"]))

    def test_conflicting_lock_and_duplicate_only_under_same_parent(self):
        first = node("A", "large")
        self.assertIn("互斥", str(self.preview([first, node("B", "small")])["errors"]))
        duplicate = self.preview([first, node("C", "large")])
        self.assertIn("重复", str(duplicate["errors"]))
        self.assertEqual(1, len(duplicate["rows"]))
        second = node("B", "large", parent="inside")
        self.assertEqual([("large", 1), ("large", 1)], self.result([first, node("inside", mode="group"), second]))

    def test_exclusive_material_choices_and_disabled_parent(self):
        small = node("small", mode="conditional", rules=[rule("small", 1, condition("material", "=", "steel"))])
        large = node("large", mode="conditional", rules=[rule("large", 1, condition("material", "!=", "steel"))])
        rod = node("rod", "rod", "linked", "large", "follow")
        self.assertEqual([("small", 1)], self.result([small, large, rod]))
        self.assertEqual([("large", 1), ("rod", 1)], self.result([small, large, rod], material="stainless"))
        large["enabled"] = False
        self.assertEqual([], self.result([small, large, rod], material="stainless"))

    def test_no_estimated_quantities_for_missing_model_measurements(self):
        nodes = [node("strip", "foam", source="length"), node("fasteners", "hinge", source="model")]
        self.assertEqual([("foam", None), ("hinge", None)], self.result(nodes))
        self.assertEqual([("foam", 5.45441), ("hinge", 4)], self.result(nodes, measurements=dict(strip=5.45441, fasteners=4)))
        nodes[1]["qty"]["type"] = "door"
        self.assertEqual([("foam", None), ("hinge", 2)], self.result(nodes, door="double", doors=2, hinge="both"))

    def test_invalid_partial_conditions_and_invalid_data_types(self):
        branch = rule("ring", 1, condition("depth", ">=", False))
        self.assertTrue(self.preview([node("吊环", mode="conditional", rules=[branch])])["errors"])
        with self.assertRaises(Problem):
            self.preview([node("X", "ring"), node("X", "plate")])
        with self.assertRaises(Problem):
            self.preview([], height=float("nan"))
