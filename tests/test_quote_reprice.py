from unittest import TestCase
from selection_fixture import wb


class RevisionPricingTests(TestCase):
    def setUp(self):
        self.base = dict(id="original", code="S1", customer="customer", lines=[
            dict(lineId=key, name=key, specification="", unit="台", quantity=qty,
                 unitPriceCents=price, fileId=None, revision="")
            for key, qty, price in (("A", 2, 525000), ("B", 4, 10000))
        ])
        self.data = dict(factors={"A": .9, "B": 1}, freightCents=10001)

    def test_revision_uses_original_price_and_allocates_once(self):
        result = wb.revised_prices(self.base, self.data)
        self.assertEqual(result["productFreightCents"], {"A": 3334, "B": 6667})
        self.assertEqual(wb.quote_flow.review_total(result["lines"], result["freightCents"]), 995001)
        self.assertEqual(self.base["lines"][0]["unitPriceCents"], 525000)

    def test_frozen_prices_and_fixed_accessories(self):
        self.base["priceAudit"] = {"A": dict(factor=1, cabinetCents=500000, attachments=[
            dict(id="fixed", amountCents=25000, discountable=False)])}
        result = wb.revised_prices(self.base, self.data)
        self.assertEqual(result["lines"][0]["unitPriceCents"], 475000)
        self.assertEqual(self.base["priceAudit"]["A"]["factor"], 1)

    def test_incomplete_unchanged_and_out_of_range(self):
        for factors in ({"A": .9}, {"A": 1, "B": 1}, {"A": 1, "B": -1}):
            with self.assertRaises(wb.Problem):
                wb.revised_prices(self.base, dict(factors=factors, freightCents=0))
