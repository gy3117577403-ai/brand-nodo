"""Rate selection, part exclusions and rounding for the AE labor ledger."""
from decimal import Decimal, ROUND_HALF_UP
import unittest

from selection_fixture import wb
from sales_labor import calculate
from workspace_common import Problem


def plate(key, category, grade=None):
    return dict(key=key, id=key, name=key, thickness=2, source="model", volume=1000000,
                board=dict(material=category, category=category, grade=grade), quantity=1)


def estimate(parts, family="stainless", grade="SUS304", method="JA", discount=1, quantity=1):
    return calculate(parts, family, grade, quantity, method, discount, "model")


class LaborRateTests(unittest.TestCase):
    def test_stainless_counts_actual_whole_solids_and_excludes_mount(self):
        parts = [plate("wrap", "stainless"), plate("door", "stainless", "SUS316"),
                 plate("mount", "galvanized")]
        for method, fixed, coefficient in (("JA", "172.3497", "4.771904"), ("JE", "217.5626", "2.898569")):
            with self.subTest(method=method):
                result = estimate(parts, method=method, discount=0.935, quantity=3)
                self.assertTrue(result["trial"])
                self.assertEqual(result["netWeight"], 15.91)
                self.assertEqual([row["excluded"] for row in result["parts"]], [False, False, True])
                self.assertEqual(result["parts"][-1]["weight"], 7.85)
                value = (Decimal(fixed) + Decimal(coefficient) * Decimal("15.91")) * Decimal("0.935")
                unit = value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                self.assertEqual((result["subtotal"], result["total"]), (float(unit), float(3 * unit)))
        self.assertEqual(estimate(parts, grade="SUS316")["netWeight"], 15.96)
        self.assertFalse(estimate(parts[1:])["trial"])

    def test_steel_uses_own_rates_including_mount(self):
        parts = [plate("wrap", "cold_rolled"), plate("mount", "galvanized")]
        for method, expected in (("JA", 137.05), ("JE", 187.22)):
            result = estimate(parts, family="steel", method=method)
            self.assertEqual(result["netWeight"], 15.7)
            self.assertEqual(result["subtotal"], expected)
            self.assertFalse(result["trial"])

    def test_zero_discount_is_explicit_and_missing_or_invalid_inputs_fail_closed(self):
        part = plate("door", "stainless")
        self.assertEqual(estimate([part], discount=0)["subtotal"], 0)
        for args in (dict(method=None), dict(method="AE"), dict(discount=None), dict(discount=-1),
                     dict(discount=float("nan")), dict(discount=float("inf")), dict(discount=True),
                     dict(quantity=0), dict(grade="unknown")):
            with self.subTest(args=args), self.assertRaises(Problem):
                estimate([part], **args)
        for parts in ([], [part, part], [dict(part, volume=0)], [dict(part, quantity=2)],
                      [plate("mount", "galvanized")]):
            with self.subTest(parts=parts), self.assertRaises(Problem):
                estimate(parts)
