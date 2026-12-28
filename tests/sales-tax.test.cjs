const test = require("node:test");
const assert = require("node:assert/strict");
const { projectCost, productCostSections } = require("../arc-segmented-control/src/quote-project-cost.ts");

const value = (subtotal, complete = true, trial = false) => ({ subtotal, complete, trial });
const ledger = {
  ...value(1985.68, false, true), partIds: ["plate"], supplies: value(76.6, false, true),
  labor: value(250), coating: value(215.93), purchases: { ...value(0), rows: [] },
};
const cabinet = { id: "a", name: "AE", unit: "台", unitPrice: 3737.97, quantity: 1, amount: 3737.97 };
function report(overrides = {}, costs = {}, freight = 0) {
  return projectCost([{ ...cabinet, ...overrides }], [], {
    a: { standalone: false, attachments: [{ id: "lock", costCents: 9800 }, { id: "plate", costCents: 700 }] },
  }, { a: freight }, undefined, { a: { ...ledger, ...costs } });
}
const tax = report => report.rows[0].material.tax;

test("AE uses five per-cabinet ledgers once, including only known deductions in the provisional tax", () => {
  const result = report();
  const row = result.rows[0];
  const t = tax(result);
  assert.deepEqual(t.rows.map(item => [item.category, item.cents, item.pending]), [
    ["材料成本", 198568, true], ["辅材成本", 7660, true], ["附件成本", 0, false],
    ["喷涂费用", 21593, false], ["成本运费", undefined, true],
  ]);
  assert.equal(t.baseCents, 145976);
  assert.equal(t.subtotal, 218.96);
  assert.equal(t.trial, true);
  assert.equal(t.complete, false);
  assert.equal(row.amounts.get("税费"), 21896);
  assert.equal(result.knownTax, 21896);
  assert.equal(result.totals[7], undefined);
  assert.equal(result.grossCost, undefined);
  assert.equal(result.cost, undefined);
  const section = productCostSections(row)[7];
  assert.equal(section.tax, t);
  assert.equal(section.amountCents, 21896);
  assert.equal(section.partial && section.trial, true);
  assert.equal(ledger.tax, undefined);
});

test("discounted unit price, allocated sales freight and actual cost freight enter only once", () => {
  const extra = { ...value(8.50), rows: [{ amount: 8.50 }] };
  const result = report({ quantity: 2, unitPrice: 3500, amount: 7000 },
    { purchases: extra, costFreight: value(12), labor: value(999) }, 4000);
  const t = tax(result);
  assert.equal(t.deliveredCents, 352000);
  assert.equal(t.baseCents, 352000 - 198568 - 7660 - 850 - 21593 - 1200);
  assert.equal(t.subtotal, 183.19);
  assert.equal(result.knownTax, 36638);
  assert.equal(result.totals[8], 2400);
  assert.equal(result.totals[5], 28000);
  assert.equal(result.totals[6], 35000);
  assert.equal(tax(report({}, {}, 2000)).subtotal, 221.96);
  assert.equal(tax(report({}, { costFreight: value(20) }, 2000)).subtotal, 218.96);
});

const priced = {
  ...value(0), supplies: value(0), coating: value(0), costFreight: value(0),
};
test("explicit zero is complete; both delivered price and tax round per unit, before multiplication", () => {
  const result = report({ quantity: 2, unitPrice: 100.09, amount: 200.18 }, priced, 1);
  assert.equal(tax(result).deliveredCents, 10010);
  assert.equal(tax(result).subtotal, 15.02);
  assert.equal(result.totals[7], 3004);
  assert.equal(result.taxTrial, false);
  assert.equal(result.knownTax, undefined);
  const reference = report({}, { ...priced, coating: value(100, true, true) });
  assert.equal(tax(reference).complete, true);
  assert.equal(reference.taxTrial, true);
  assert.equal(tax(reference).baseCents, 363797);
});

test("purchased components transferred to material or supplies are not discounted a second time", () => {
  const part = { ...value(8.50), rows: [{ amount: 8.50 }] };
  const bought = tax(report({}, { purchases: part }));
  assert.equal(bought.baseCents, 145126);
  assert.equal(tax(report({}, { ...value(1985.68 + 8.50) })).baseCents, bought.baseCents);
  assert.equal(tax(report({}, { supplies: value(76.6 + 8.50) })).baseCents, bought.baseCents);
  const missing = tax(report({}, { purchases: { ...value(null, false), rows: [{ amount: null }] } }));
  assert.equal(missing.rows[2].pending, true);
  assert.equal(missing.rows[2].exempt, false);
  assert.equal(missing.baseCents, 145976);
});

test("a standalone purchase exempts cabinet ledgers and uses its real cost, not its sale price", () => {
  const result = report({ unitPrice: 25, quantity: 3, amount: 75 },
    { standalone: true, purchases: { ...value(19.06), rows: [{ amount: 19.06 }] } });
  assert.deepEqual(tax(result).rows.map(item => item.cents), [0, 0, 1906, 0, undefined]);
  assert.equal(tax(result).subtotal, 0.89);
  assert.equal(result.knownTax, 267);
});

test("zero base is valid; a negative base flags the affected product without a fictitious credit", () => {
  const zero = report({ unitPrice: 2278.21 });
  assert.equal(tax(zero).subtotal, 0);
  assert.equal(zero.knownTax, 0);
  assert.equal(zero.taxIssue, "");
  const negative = report({ unitPrice: 2278.20 });
  assert.equal(tax(negative).baseCents, -1);
  assert.equal(tax(negative).subtotal, null);
  assert.equal(negative.knownTax, undefined);
  assert.match(negative.taxIssue, /AE.*税基为负/);
});

test("incomplete reads and invalid quote inputs never produce a full-price tax", () => {
  for (const invalid of [{ lookup: "checking" }, { lookup: "failed" }, { partsOnly: true }, { purchases: undefined }]) {
    assert.equal(tax(report({}, invalid)).subtotal, null);
  }
  for (const invalid of [{ quantity: 0 }, { quantity: 1.5 }, { unitPrice: undefined }, { unitPrice: -1 }]) {
    assert.equal(tax(report(invalid)).subtotal, null);
  }
  assert.equal(tax(report({}, {}, -1)).subtotal, null);
});

test("issued tax and legacy cost snapshots survive live inputs and later price changes", () => {
  const old = projectCost([cabinet], [{ id: "a:7", lineId: "a", category: "税费", amount: -12.31 }],
    {}, { a: 2000 }, undefined, { a: ledger });
  assert.equal(old.totals[7], -1231);
  assert.equal(old.taxIssue, "");
  assert.equal(productCostSections(old.rows[0])[7].tax, undefined);
  assert.equal(tax(projectCost([cabinet], [], {}, {}, undefined, { a: { ...value(20), partIds: [] } })), undefined);
  const saved = report({ costUnit: 1250 });
  assert.equal(saved.cost, 125000);
  assert.equal(saved.rows[0].material, undefined);
});
