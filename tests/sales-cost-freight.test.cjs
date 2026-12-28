const test = require("node:test");
const assert = require("node:assert/strict");
const { freightBasis, freightMode, calculateFreight, inputCents } =
  require("../sales-workbench/arc-segmented-control/src/quote-cost-freight.ts");
const { projectCost, productCostSections } = require("../arc-segmented-control/src/quote-project-cost.ts");

const weights = [57.167510413338, 8.729728102569474, 8.729443479009474, 35.22518992512, 40.20585104691375, 1.68889968];
const make = (id, count, plates, rows = [], rate = 1) => freightBasis(id, id, count, !plates.length, {
  plates: plates.map(weight => ({ weight })), parts: [{ weight: 999 }], freight: { rate, rows },
});
const pending = { status: "pending", weight: null };
const included = { status: "include", weight: 0.85 };
const exempt = { status: "exempt", weight: 0 };
const first = make("a", 1, weights, Array(6).fill(pending));
const quote = (b, costFreight, sales = 0) => {
  const ledger = { subtotal: 1985.68, partIds: [], complete: false, trial: true, supplies: { subtotal: 76.60 },
    coating: { subtotal: 215.93 }, purchases: { rows: [] }, costFreight };
  return projectCost([{ id: b.id, quantity: b.count, unitPrice: 3737.97, amount: 3737.97 * b.count }],
    [], {}, { [b.id]: sales }, undefined, { [b.id]: ledger });
};
const actual = projectCents => ({ version: 1, unitCents: { a: 812 }, projectCents });

test("AE shipping uses the six priced blanks once, charges known mass provisionally and deducts it once", () => {
  assert.equal(first.pending, 6);
  assert.equal(first.weight.toFixed(6), "151.746623");
  const charge = calculateFreight([first]).get("a");
  assert.equal(charge.subtotal, 151.75);
  assert.equal(charge.complete, false);
  const result = quote(first, charge, 32667);
  assert.equal(result.knownCostFreight, 15175);
  assert.equal(result.totals[8], undefined);
  assert.equal(result.revenue, 406464);
  assert.equal(result.knownTax, 24520);
  const tax = result.rows[0].material.tax;
  assert.equal(tax.rows.filter(r => r.category === "成本运费").length, 1);
  assert.equal(tax.baseCents, 163468);
  assert.equal(tax.rows[4].pending, true);
  assert.equal(productCostSections(result.rows[0])[8].amountCents, 15175);
});

test("known accessory weight, confirmed exemption, unavailable plate and per-unit rate", () => {
  const a = make("a", 2, weights, [included, exempt], 1.25);
  const b = make("b", 3, [], [exempt]);
  const c = make("c", 1, [], [pending]);
  const d = make("d", 1, [null, 0.5]);
  const result = calculateFreight([a, b, c, d]);
  assert.equal(result.get("a").lineCents, 19075 * 2);
  assert.equal(result.get("a").complete, true);
  assert.equal(result.get("b").subtotal, 0);
  assert.equal(result.get("b").complete, true);
  assert.equal(result.get("c").subtotal, null);
  assert.equal(result.get("d").subtotal, 0.5);
  assert.equal(result.get("d").complete, false);
  assert.equal(calculateFreight([make("e", 3, [150.015])]).get("e").lineCents, 15002 * 3);
});

test("unit override and explicit zero do not alter sale, other rows or historical freight", () => {
  const settings = { version: 2, unitCents: { a: 0 } };
  const other = make("b", 2, [52]);
  const result = calculateFreight([first, other], settings);
  assert.equal(freightMode(settings, "a"), "unit");
  assert.equal(result.get("a").subtotal, 0);
  assert.equal(result.get("b").subtotal, 52);
  assert.equal(quote(first, result.get("a"), 32667).knownTax, 26796);
  const old = projectCost([{ id: "a", quantity: 1, unitPrice: 100, amount: 100 }],
    [{ id: "a:1", lineId: "a", category: "运费", amount: 9.12 }], {}, {}, undefined,
    { a: { costFreight: result.get("a") } });
  assert.equal(old.totals[8], 912);
});

test("whole cost replaces per-unit modes, allocation by kg × units conserves cents including a non-divisible line", () => {
  const bases = [make("a", 2, [5]), make("b", 1, [10]), make("c", 1, [10])];
  const saved = actual(10000);
  const result = calculateFreight(bases, saved);
  assert.deepEqual([...result.values()].map(r => r.lineCents), [3334, 3333, 3333]);
  assert.equal(result.get("a").subtotal, 16.67);
  assert.equal(saved.unitCents.a, 812);
  const three = make("a", 3, weights, [pending]);
  const line = calculateFreight([three], actual(10000)).get("a");
  assert.equal(line.subtotal, 33.33);
  assert.equal(quote(three, line).totals[8], 10000);
  assert.equal(quote(three, line).rows[0].material.tax.rows[4].cents, 3333);
  const r = calculateFreight([make("a", 2, [5]), make("b", 5, [4])], actual(60000));
  assert.equal(r.get("a").lineCents, 20000);
  assert.equal(r.get("b").lineCents, 40000);
});

test("unconfirmed distribution never turns an unknown share into zero or a final cost", () => {
  const b = make("b", 1, [], [pending]);
  const waiting = calculateFreight([first, b], actual(90));
  assert.equal(waiting.get("a").subtotal, null);
  const report = projectCost([{ id: "a", quantity: 1 }, { id: "b", quantity: 1 }], [], {}, {}, undefined,
    { a: { partIds: [], costFreight: waiting.get("a") }, b: { partIds: [], costFreight: waiting.get("b") } });
  assert.equal(report.totals[8], 90);
  assert.equal(report.rows[0].amounts.get("成本运费"), undefined);
  assert.equal(calculateFreight([first, b], actual(0)).get("b").subtotal, 0);
  assert.equal(calculateFreight([first], actual(90), true).get("a").subtotal, null);
  const draft = calculateFreight([first, make("c", 2, [100])], actual(60000));
  assert.equal(draft.get("a").lineCents + draft.get("c").lineCents, 60000);
  assert.equal(draft.get("c").complete, false);
});

test("zero is a valid manual entry, blank, negative and sub-cent charges are not", () => {
  for (const value of ["", " ", "0.001", "-1", "1e5", "NaN", "1000000000.01"]) assert.equal(inputCents(value), undefined);
  assert.equal(inputCents("0"), 0);
  assert.equal(inputCents("80.01"), 8001);
});
