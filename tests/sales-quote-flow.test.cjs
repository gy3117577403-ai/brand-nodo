const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { projectCost, margin, projectCategories } = require("../arc-segmented-control/src/quote-project-cost.ts");

function setup() {
  const api = vm.createContext({ URL, document: { getElementById: () => ({ addEventListener() {} }) }, location: new URL("http://127.0.0.1/") });
  for (const file of ["workbench-sales.js", "workbench-home.js"]) {
    vm.runInContext(readFileSync(path.join(__dirname, "..", "sales-workbench", file), "utf8"), api);
  }
  return api;
}
test("仅完成选型时先核对数据，只有有效报价单可以进入待送审", () => {
  const api = setup();
  const lines = [{ key: "a", status: "confirmed", revision: 1 }, { key: "b", status: "draft", revision: 2 }];
  const quote = { id: "Q1", stage: "selection", intake: { kind: "quote", requestId: "q", lines }, selection: { lines } };
  const tasks = () => api.quoteLineTasks(quote, "sales");
  assert.equal(tasks().length, 1);
  assert.equal(tasks()[0].lineKey, "b");
  lines[1].status = "confirmed";
  assert.equal(tasks()[0].label, "待数据核对");
  assert.equal(tasks()[0].flow.current, 1);
  assert.equal(tasks()[0].approvalStep, undefined);
  quote.selection.draftQuoteGenerated = { lines: lines.map(({ key, revision }) => ({ key, revision })) };
  assert.equal(tasks()[0].approvalStep, "submit");
  assert.equal(tasks()[0].flow.current, 2);
  assert.equal(new URL(tasks()[0].href).searchParams.get("quoteStep"), "sheet");
  assert.equal(api.salesRecordUrl(quote, "a").searchParams.has("quoteStep"), false);
  quote.selection.draftQuoteOutput = { revision: 1 };
  assert.equal(tasks()[0].flow.current, 1);
  quote.selection.draftQuoteGenerated.outputRevision = 1;
  lines[0].revision++;
  assert.equal(tasks()[0].flow.current, 1);
});

test("退回重走选型、数据核对与报价单，审核后的合同及订单按关联单据定位", () => {
  const { getSalesQuoteFlow: flow } = setup();
  assert.deepEqual(Array.from(flow("selection").steps), ["选型","数据核对","报价单","审核","报价中","合同","订单"]);
  for (const page of [0, 1, 2]) assert.equal(flow("revision", {}, page).current, page);
  assert.equal(flow("approval", {}, 2).current, 3);
  assert.equal(flow("approved", { approved: {} }).current, 4);
  assert.equal(flow("sent", { approved: { dispatch: {} } }).current, 4);
  assert.equal(flow("sent", { approved: { contractId: "c" } }).current, 5);
  assert.equal(flow("sent", { approved: { contractId: "c", salesOrderId: "o" } }).current, 6);
  assert.equal(flow("sent", {}, undefined, true).current, 6);
});

test("整单按数量汇总单台费用，附件不重复计入，负税费和两种运费分别核算", () => {
  const items = projectCategories.map((category, i) => ({
    lineId: "a", id: String(i), category: category === "成本运费" ? "运费" : category,
    amount: [10, 2, 4, 5, 12, 3, 5, -1, 2][i],
  }));
  const audit = { a: { attachments: [{ costCents: 1200 }] }, b: { standalone: true, costCents: 350, attachments: [] } };
  const data = projectCost([{ id: "a", quantity: 2, amount: 160 }, { id: "b", quantity: 3, amount: 25 }], items, audit, { a: 1500 });
  assert.equal(data.rows[0].unit, 4200);
  assert.equal(data.rows[0].grossCost, 7600);
  assert.equal(data.rows[1].cost, 1050);
  assert.equal(data.revenue, 20000);
  assert.equal(data.cost, 9450);
  assert.equal(margin(data.revenue, data.cost), "52.75%");
  assert.equal(data.rows[0].totals[7], -200);
  assert.equal(data.totals[8], undefined);
});
test("缺少柜体、分项或数量时保留已知费用，不用销售价代替成本", () => {
  const data = projectCost([{ id: "a", quantity: 5, amount: 600 }, { id: "b", quantity: 2, costUnit: 0 }],
    [], { a: { attachments: [{ costCents: 10400 }, { costCents: null }] } }, {});
  assert.equal(data.rows[0].cost, undefined);
  assert.equal(data.rows[1].cost, 0);
  assert.equal(data.cost, undefined);
  assert.equal(data.missing, 1);
  assert.equal(margin(100, data.cost), "—");
  assert.equal(projectCost([{ id: "a", quantity: 2, costUnit: 3, costTotal: 5 }], [], {}, {}).cost, undefined);
});

test("绑线条从价格库按柜宽取成本，按根数及台数各乘一次，保留历史金额", () => {
  const { withCableTrials } = require("../sales-workbench/arc-segmented-control/src/attachment-trial.ts");
  const sql = readFileSync(path.join(__dirname, "..", "data/price-library/catalog.sql"), "utf8");
  const library = JSON.parse(sql.split("INSERT OR ROLLBACK INTO material_cost_library")[1]
    .split("('nodo', '")[1].split("');")[0].replaceAll("''", "'"));
  for (const id of ["accessory-model-25", "accessory-rate-82100410"]) {
    const { identity: [code, name, specification, unit], selection } = library.bindings[id];
    const part = { id, code, name, specification, unit, perUnit: 2 };
    const prices = { items: [{ ...part, costRule: selection }], costLibrary: library };
    const fields = { width: "300", catalogParts: { accessory: [part] } };
    const audit = { a: { attachments: [{ id, name, specification, amountCents: 4000, costCents: null }] } };
    const trial = () => withCableTrials(audit, [{ key: "a", fields }], prices);
    const amount = () => trial().a.attachments[0].costCents;
    assert.equal(amount(), 694);
    assert.equal(projectCost([{ id: "a", quantity: 3 }], [], trial(), {}).knownAttachments, 2082);
    assert.equal(audit.a.attachments[0].costCents, null);
    fields.width = "113";
    assert.equal(amount(), null);
    fields.width = "1200";
    assert.equal(amount(), 1150);
    prices.items[0].priceHidden = true;
    assert.equal(amount(), null);
    prices.items[0].priceHidden = false;
    audit.a.attachments[0].costCents = 999;
    assert.equal(amount(), 999);
  }
});
