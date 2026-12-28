const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { projectCost, quoteWeight, margin, projectCategories, productCostSections, quoteCostRows } = require("../arc-segmented-control/src/quote-project-cost.ts");

test("采购件只汇总本次另计用量，空柜、已归辅材的标配和旧价均不叠加", () => {
  const line = (id, quantity) => ({ id, quantity, unit: id === "loose" ? "件" : "台" });
  const lines = [line("cab", 1), line("lamp", 2), line("loose", 3)];
  const audit = {
    cab: { attachments: [{ id: "lock", costCents: 2300 }] },
    lamp: { attachments: [{ id: "light", costCents: 2500 }] },
    loose: { standalone: true, costCents: 2500, attachments: [] },
  };
  const input = { partIds: [], weightKg: 91, subtotal: 100, trial: false, complete: true,
    supplies: { subtotal: 76.60, complete: true, trial: true } };
  const empty = { ...input, purchases: { subtotal: null, complete: false, trial: false,
    rows: [], excluded: [{ id: "lock", amount: 23 }] } };
  const lamp = { ...input, purchases: { subtotal: 8.5, complete: true, trial: true, rows: [{ amount: 8.5 }] } };
  const loose = { standalone: true, partIds: [], subtotal: null, complete: false, trial: false,
    purchases: { subtotal: 19.06, complete: true, trial: false, rows: [{ amount: 19.06 }] } };
  const estimate = (item, extra = loose) => projectCost(lines, [], audit, {}, undefined, { cab: empty, lamp: item, loose: extra });
  const start = estimate(lamp);
  assert.equal(start.rows[0].amounts.get("附件成本"), undefined);
  assert.deepEqual(start.rows.map(r => r.totals[4]), [undefined, 1700, 5718]);
  assert.equal(start.totals[4], 7418);
  assert.equal(start.totals[0], 30000);
  assert.equal(start.totals[1], 22980);
  assert.equal(start.purchaseTrial, true);
  assert.equal(start.knownPurchases, undefined);
  assert.equal(productCostSections(start.rows[1])[4].amountCents, 850);
  assert.equal(quoteWeight(lines, { cab: empty, lamp, loose }), "273 kg");
  const missing = { ...lamp, purchases: { ...lamp.purchases, complete: false, rows: [{ amount: 8.5 }, { amount: null }] } };
  const partial = estimate(missing);
  assert.equal(partial.knownPurchases, 7418);
  assert.equal(partial.totals[4], undefined);
  assert.equal(productCostSections(partial.rows[1])[4].partial, true);
  assert.equal(estimate({ ...empty, partIds: ["light"] }).totals[4], 5718);
  for (const item of [{ ...input, lookup: "failed" }, { ...input, purchases: undefined },
    { ...empty, purchases: { ...empty.purchases, rows: [{ amount: null }] } }]) {
    const pending = estimate(item);
    assert.equal(pending.totals[4], undefined);
    assert.equal(pending.knownPurchases, 5718);
    assert.equal(pending.rows[1].amounts.get("附件成本"), undefined);
  }
  const none = estimate(empty, { ...empty, standalone: true });
  assert.equal(none.totals[4], undefined);
  assert.equal(none.knownAttachments, undefined);
  assert.equal(projectCost(lines, [], audit, {}).rows[1].amounts.get("附件成本"), 2500);
});

test("自制件重量按行数量汇总，损耗只计一次，缺少记录时标明范围", () => {
  const lines = [{ id: "a", quantity: 2 }, { id: "b", quantity: 3 }];
  const a = { weightKg: 10.215 };
  assert.equal(quoteWeight(lines), "待核算");
  assert.equal(quoteWeight(lines, { a }), "已知 20.43 kg");
  assert.equal(quoteWeight(lines, { a, b: { weightKg: 1.5, partialWeight: true } }), "已知 24.93 kg");
  assert.equal(quoteWeight(lines, { a, b: { weightKg: 1.5 } }), "24.93 kg");
});

test("预览待办清理仅匹配指定账号、客户、时间和数量，保留正式报价及其他草稿", () => {
  const { previewDraftTodos } = setup();
  const task = {id:"待同步",stage:"selection",intake:{ownerId:"me",kind:"quote",customer:"A",createdAt:"2026-05-04"}};
  const archive = {customer:"A",from:"2026-05-01",until:"2026-05-05",count:2};
  const keep = [{...task,id:"S001"}, {...task,selection:{}}, ...[{ownerId:"other"},{customer:"B"},
    {createdAt:"2026-05-06"},{officialCode:"S002"},{kind:"inquiry"}].map(fields=>({...task,intake:{...task.intake,...fields}}))];
  const tasks = [task, {...task}, ...keep];
  assert.deepEqual(previewDraftTodos(tasks, "me", archive), keep);
  assert.equal(previewDraftTodos(tasks, "me"), tasks);
  for (const [ownerId, customer] of [[undefined, "A"], ["me", ""]]) {
    const incomplete = [{...task, intake:{...task.intake, ownerId, customer}}];
    assert.equal(previewDraftTodos(incomplete, ownerId, {...archive, customer, count:1}), incomplete);
  }
  assert.equal(previewDraftTodos(tasks, "me", {...archive,count:1}), tasks);
});

test("直签合同省略报价环节，报价和订单形成的合同保留前五步", () => {
  const { contractHistoryLabels } = setup();
  assert.deepEqual([...contractHistoryLabels({ origin: "direct" })], []);
  for (const record of [{ sourceQuote: { version: "V1" } }, { origin: "orders" }]) {
    assert.deepEqual([...contractHistoryLabels(record)], ["选型配置", "调价", "报价单", "审核", "报价中"]);
  }
});

function setup() {
  const api = vm.createContext({ window: { WorkbenchArcScope: require("../arc-segmented-control/src/contract-code.ts") }, URL, document: { getElementById: () => ({ addEventListener() {} }) }, location: new URL("http://127.0.0.1/") });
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
  assert.equal(tasks()[0].label, "待调价");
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

test("退回重走选型、调价与报价单，审核后的合同及订单按关联单据定位", () => {
  const { getSalesQuoteFlow: flow } = setup();
  assert.deepEqual(Array.from(flow("selection").steps), ["选型配置","调价","报价单","审核","报价中","合同单","订单"]);
  for (const page of [0, 1, 2]) assert.equal(flow("revision", {}, page).current, page);
  assert.equal(flow("approval", {}, 2).current, 3);
  assert.equal(flow("approved", { approved: {} }).current, 4);
  assert.equal(flow("sent", { approved: { dispatch: {} } }).current, 4);
  assert.equal(flow("sent", { approved: { contractId: "c" } }).current, 5);
  assert.equal(flow("sent", { approved: { contractId: "c", salesOrderId: "o" } }).current, 6);
  assert.equal(flow("sent", {}, undefined, true).current, 6);
});

test("合同和订单复用选型调价，跳过报价单、审核和报价跟进", () => {
  const { getSalesQuoteFlow: flow, orderStageLabels } = setup();
  for (const kind of ["contract", "order"]) {
    const quote = { selection: { directFlow: { kind } } };
    const expected = ["选型配置", "调价", ...(kind === "contract" ? ["合同单"] : []), "订单"];
    for (const index of [0, 1]) {
      const progress = flow("selection", quote, index);
      assert.equal(progress.current, index);
      assert.deepEqual(Array.from(progress.steps), expected);
    }
    assert.deepEqual(Array.from(orderStageLabels({ origin: "direct-" + kind, selectionId: "draft" })), expected);
  }
});

test("订单详情环节行按新建来源展示，订单本身始终排在最后", () => {
  const { orderStageLabels } = setup();
  const labels = order => Array.from(orderStageLabels(order));
  const sourceQuote = { code: "S10001", version: "V1" };
  assert.deepEqual(labels({ origin: "direct-order" }), ["订单"]);
  assert.deepEqual(labels({ origin: "direct-contract" }), ["合同单", "订单"]);
  assert.deepEqual(labels({ sourceQuote }), ["选型配置", "调价", "报价单", "审核", "报价中", "合同单", "订单"]);
  assert.deepEqual(labels({ sourceQuote: {} }), []);
  assert.deepEqual(labels({ sourceQuote, isDemo: true }), []);
});

test("面包屑按正在回看的单据取编号，合同短号不改关联键", () => {
  const { salesDocumentPath: path, salesContractCode } = setup();
  const contractId = "HT-0000ABCD-1234-4432-8123-000000000001";
  const version = { contractId, salesOrderId: "PO-10" };
  for (let step = 0; step < 5; step++) {
    assert.deepEqual({ ...path(step, "S10", version) }, { kind: "销售报价", code: "S10" });
  }
  assert.deepEqual({ ...path(5, "S10", version) }, { kind: "合同", code: "HT-0000ABCD", full: contractId });
  assert.deepEqual({ ...path(6, "S10", version) }, { kind: "订单", code: "PO-10" });
  assert.equal(path(6, "S10", { contractId }, { id: "PO-11" }).code, "PO-11");
  assert.equal(salesContractCode("HT-20261228-ABCDEF12"), "HT-20261228-ABCDEF12");
  assert.equal(version.contractId, contractId);
});

test("未到达的环节提示下一步操作，已到达的环节不报错", () => {
  const { blockedSalesStep } = setup();
  assert.match(blockedSalesStep(1, 0, false), /添加产品/);
  assert.match(blockedSalesStep(1, 0, true), /保存并计算/);
  assert.match(blockedSalesStep(3, 1, true), /生成报价单/);
  assert.match(blockedSalesStep(6, 5, true), /生成销售订单/);
  assert.equal(blockedSalesStep(4, 5, true), "");
  assert.equal(blockedSalesStep(6, 6, true), "");
});

test("回看选型保留已达到的调价、报价单和后续环节，未计算的草稿不提前点亮", () => {
  const { reachedQuoteStep: reached } = setup();
  assert.match(setup().blockedSalesStep(1, 0, true), /至少一个产品/);
  assert.equal(reached(0, { canCheck: false }), 0);
  assert.equal(reached(0, { canCheck: true }), 1);
  assert.equal(reached(0, { draftOutput: { currentSheet: true } }), 2);
  assert.equal(reached(1, { revisionSheet: true }), 2);
  assert.equal(reached(0, { canCheck: true }, true), 2);
  assert.equal(reached(1, { canCheck: true }, true), 2);
  assert.equal(reached(0, { canCheck: true }, false), 1);
  for (const stage of [3, 4, 5, 6]) assert.equal(reached(stage, { canCheck: true }), stage);
});

const costOrder = ["材料成本", "辅材成本", "人工成本", "喷涂费用", "附件成本", "制造成本", "管理费用", "税费", "成本运费"];

test("制造与管理分别按折后单价计费，逐台舍入再按数量汇总，销售运费不参与", () => {
  const lines = [
    { id: "a", quantity: 3, unitPrice: 326.70, amount: 980.10, discountFactor: 0.9 },
    { id: "b", quantity: 2, unitPrice: 147.02, amount: 294.04 },
    { id: "c", quantity: 5, unitPrice: 0, amount: 0 },
  ];
  const data = projectCost(lines, [], {}, { a: 100001, b: 30 });
  assert.deepEqual(data.rows.map(row => productCostSections(row).slice(5, 7).map(item => item.amountCents)),
    [[1307, 1634], [588, 735], [0, 0]]);
  assert.deepEqual(data.totals.slice(5, 7), [5097, 6372]);
  assert.equal(data.cost, undefined);
  const sheet = lines.map(line => ({ key: line.id, quantity: line.quantity, unitPriceCents: Math.round(line.unitPrice * 100) }));
  const rows = quoteCostRows(undefined, [], sheet).slice(5, 7);
  assert.deepEqual(rows.map(r => r.amount), [50.97, 63.72]);
  assert.match(rows[0].details[0].formula, /326\.70 × 4% × 3/);
  assert.match(rows[1].details[1].formula, /147\.02 × 5% × 2/);
  assert.equal(quoteCostRows(undefined, [], [...sheet, { quantity: 1 }])[5].amount, undefined);
});

test("费用公式不挤掉材料或附件明细，已记录的制造和管理项不重复计费", () => {
  const line = { id: "a", quantity: 2, unitPrice: 100 };
  const audit = { a: { attachments: [{ id: "p", name: "锁", costCents: 123 }] } };
  const row = projectCost([line], [], audit, {}, undefined,
    { a: { subtotal: 12, complete: true, trial: true, partIds: [] } }).rows[0];
  const sections = productCostSections(row);
  assert.equal(sections[0].amountCents, 1200);
  assert.equal(sections[4].details[0].name, "锁");
  const saved = projectCategories.map(category => ({ lineId: "a", category, amount: 1 }));
  const complete = projectCost([line], saved, {}, {}).rows[0];
  assert.equal(complete.details.length, 9);
  assert.equal(complete.unit, 1600);
  assert.equal(complete.cost, 3200);
  assert.equal(complete.grossCost, 2000);
  assert.equal(saved[5].amount, 1);
});

test("价格九项始终保留，只有当前产品的有效单台明细可以填入金额", () => {
  const item = { id: "a", name: "样柜", quantity: 3, amount: 9999 };
  const view = costs => productCostSections(projectCost([item], costs, {}, { a: 8800 }).rows[0]);
  const empty = view([]);
  assert.deepEqual(empty.map(group => group.category), costOrder);
  assert(empty.every(group => group.amountCents === undefined && !group.details.length));
  const rows = view([
    { id: "b:1", category: "材料成本", name: "其他产品", amount: 42 },
    { id: "a:1", category: "辅材成本", name: "一", amount: 0.1 },
    { id: "a:2", category: "辅材成本", name: "二", amount: 0.2 },
    { id: "a:3", category: "税费", name: "冲减", amount: -3.16 },
    { id: "a:4", category: "运费", name: "运费", amount: 0 },
    { id: "a:5", category: "人工成本", name: "缺价", amount: null },
  ]);
  assert.deepEqual(rows.map(group => group.amountCents), [undefined, 30, undefined, undefined,
    undefined, undefined, undefined, -316, 0]);
  assert.deepEqual(rows[1].details.map(entry => entry.amountCents), [10, 20]);
  assert.equal(rows[2].details[0].amountCents, undefined);
});

test("二级附件沿用核算记录，未定价单列，已归材料的自制件和整项审计不重复相加", () => {
  const line = { id: "a", name: "样柜", quantity: 2 };
  const audit = { a: { attachments: [
    { id: "self", name: "自制件", costCents: 1300 },
    { id: "one", name: "外购甲", costCents: 230 },
    { id: "two", name: "外购乙", costCents: null },
  ] }};
  const view = (costs, source = audit, materials) => productCostSections(
    projectCost([line], costs, source, {}, undefined, materials).rows[0])[4];
  const partial = view([], audit, { a: { complete: false, trial: true, subtotal: 22, partIds: ["self"] } });
  assert.deepEqual(partial.details.map(entry => entry.name), ["外购甲", "外购乙"]);
  assert.equal(partial.amountCents, 230);
  assert.equal(partial.partial, true);
  const saved = view([{ id: "a:0", name: "原记录", category: "自制件成本", amount: 0 }]);
  assert.equal(saved.amountCents, 0);
  assert.equal(saved.partial, false);
  assert.deepEqual(saved.details.map(entry => entry.name), ["原记录"]);
  const independent = view([], { a: { standalone: true, costCents: 345, attachments: [] } });
  assert.equal(independent.details[0].amountCents, 345);
  assert.equal(independent.amountCents, 345);
});

test("已选物料转自制、补公式及转回采购时只在一个成本分类中出现", () => {
  const lines = [{ id: "cab", quantity: 2 }, { id: "loose", quantity: 3 }];
  const audit = {
    cab: { attachments: [{ id: "first", name: "资料盒", costCents: 500 },
      { id: "second", name: "资料盒", costCents: 700 }] },
    loose: { standalone: true, costCents: 900, attachments: [] },
  };
  const ledger = (made, value) => {
    const estimate = { complete: value != null, trial: true, subtotal: value, partIds: ["first"] };
    return projectCost(lines, [], audit, {}, undefined, made ? { cab: estimate, loose: estimate } : undefined);
  };
  const original = ledger(false);
  assert.equal(original.knownAttachments, 5100);
  for (const amount of [null, 6.79, 0]) {
    const current = ledger(true, amount);
    assert.equal(current.knownAttachments, 1400);
    assert.equal(current.totals[0], amount == null ? undefined : Math.round(amount * 100) * 5);
    assert.deepEqual(productCostSections(current.rows[0])[4].details.map(row => row.id), ["second"]);
    assert.deepEqual(productCostSections(current.rows[1])[4].details, []);
  }
  assert.deepEqual(ledger(false), original);
});

test("成本栏和整单成本共用九项，旧名称兼容，零值优先，不带入报价运费和汇总指标", () => {
  assert.deepEqual(projectCategories, costOrder);
  assert.deepEqual(quoteCostRows().map(row => row.label), costOrder);
  assert(quoteCostRows().every(row => row.amount === undefined));
  const saved = Object.freeze({ 自制件成本: 12, 运费: 3, 税费: -1, 成本总价: 77, 报价运费: 45, 毛利率: 0.7 });
  const rows = quoteCostRows(saved, [{ category: "自制件成本", id: "a" }, { category: "运费", id: "b" }]);
  assert.deepEqual(rows.map(row => row.amount), [undefined, undefined, undefined, undefined, 12, undefined, undefined, -1, 3]);
  assert.deepEqual(rows.find(row => row.label === "附件成本").details.map(item => item.id), ["a"]);
  assert.deepEqual(rows.find(row => row.label === "成本运费").details.map(item => item.id), ["b"]);
  const current = quoteCostRows({ ...saved, 附件成本: 0, 成本运费: 2, 材料成本: null, 辅材成本: "" });
  assert.deepEqual(current.map(row => row.amount), [undefined, undefined, undefined, undefined, 0, undefined, undefined, -1, 2]);
  assert.equal(quoteCostRows({ 报价运费: 45 }).find(row => row.label === "成本运费").amount, undefined);
});

test("旧明细以新费用名称和顺序显示，不重写原始记录", () => {
  const items = ["运费", "制造成本", "自制件成本", "人工成本"].map((category, i) =>
    Object.freeze({ lineId: "a", id: String(i), category, amount: i + 1 }));
  const { rows: [row] } = projectCost([{ id: "a", quantity: 3 }], items, {}, {});
  assert.deepEqual(row.items.map(item => item.category), ["人工成本", "附件成本", "制造成本", "成本运费"]);
  assert.deepEqual(row.items.map(item => item.amount), [4, 3, 2, 1]);
  assert.deepEqual(items.map(item => item.category), ["运费", "制造成本", "自制件成本", "人工成本"]);
  assert.equal(row.amounts.get("附件成本"), 300);
  assert.equal(row.amounts.get("成本运费"), 100);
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

test("材料试算按台汇总，旧绑线条试算和自制件不再出现在附件明细，采购件按原价保留", () => {
  const attachments = Object.freeze([
    { id: "cable", costCents: 694, trial: { usage: 2, unitPrice: 3.47 } },
    { id: "box", costCents: 4300 }, { id: "lock", costCents: 720 },
  ]);
  const materials = { a: { subtotal: 12.34, complete: true, trial: true, partIds: ["box", "cable"] } };
  const data = projectCost([{ id: "a", quantity: "3", amount: 180 }], [], { a: { attachments } }, {}, 180, materials);
  const [row] = data.rows;
  assert.deepEqual(row.parts.map(p => p.id), ["lock"]);
  assert.equal(row.amounts.get("材料成本"), 1234);
  assert.equal(row.amounts.get("附件成本"), 720);
  assert.equal(data.totals[0], 3702);
  assert.equal(data.knownAttachments, 2160);
  assert.equal(data.materialTrial, true);
  assert.equal(data.knownMaterials, undefined);
  assert.equal(data.cost, undefined);
  assert.equal(data.grossCost, undefined);
  assert.equal(margin(data.revenue, data.cost), "—");
  assert.equal(attachments.length, 3);
});

test("人工折后单价只乘一次台数，未选择的产品留空，已存成本保持原值", () => {
  const lines = [{ id: "ae", quantity: 2 }];
  const price = subtotal => ({ ae: { subtotal: null, complete: false, trial: false, partIds: [],
    labor: { subtotal, complete: true, trial: true } } });
  const estimate = price(585.62);
  const result = projectCost(lines, [], {}, {}, undefined, estimate);
  assert.equal(result.rows[0].amounts.get("人工成本"), 58562);
  assert.equal(result.totals[2], 117124);
  assert.equal(result.laborTrial, true);
  assert.equal(result.knownLabor, undefined);
  assert.equal(result.cost, undefined);
  assert.equal(projectCost(lines, [], {}, {}, undefined, price(0)).totals[2], 0);
  const partial = projectCost([...lines, { id: "other", quantity: 1 }], [], {}, {}, undefined, estimate);
  assert.equal(partial.rows[1].amounts.get("人工成本"), undefined);
  assert.equal(partial.totals[2], undefined);
  assert.equal(partial.knownLabor, 117124);
  const saved = [{ lineId: "ae", id: "history", category: "人工成本", amount: 65 }];
  assert.deepEqual(projectCost(lines, saved, {}, {}, undefined, estimate), projectCost(lines, saved, {}, {}));
});

test("柜体喷涂按单台小计乘一次数量，辅材喷塑独立，明确不喷保留零价", () => {
  const lines = [{ id: "ae", quantity: 3 }, { id: "bare", quantity: 2 }];
  const sheet = (subtotal, trial) => ({ subtotal: 1000, complete: true, trial: false, partIds: [],
    supplies: { subtotal: 9.32, complete: true, trial: false },
    coating: { subtotal, trial, complete: true } });
  const data = projectCost(lines, [], {}, {}, undefined, { ae: sheet(219.47, true), bare: sheet(0, false) });
  const sections = data.rows.map(row => productCostSections(row)[3]);
  assert.deepEqual(sections.map(item => [item.category, item.amountCents, item.trial, item.partial]),
    [["喷涂费用", 21947, true, false], ["喷涂费用", 0, false, false]]);
  assert.equal(data.totals[3], 65841);
  assert.equal(data.totals[1], 4660);
  assert.equal(data.knownCoating, undefined);
  assert.equal(data.coatingTrial, true);
  assert.equal(data.cost, undefined);
});

test("喷涂缺价只列已知小计，未查价、缺数量不补零，保存的历史费用不被替换", () => {
  const lines = [{ id: "ae", quantity: 2 }];
  const sheet = subtotal => ({ ae: { subtotal: null, complete: false, trial: false, partIds: [],
    coating: { subtotal, complete: false, trial: true } } });
  const partial = projectCost(lines, [], {}, {}, undefined, sheet(82.46));
  assert.equal(partial.totals[3], undefined);
  assert.equal(partial.knownCoating, 16492);
  assert.equal(productCostSections(partial.rows[0])[3].partial, true);
  const missing = projectCost(lines, [], {}, {}, undefined, sheet(null));
  assert.equal(missing.rows[0].amounts.get("喷涂费用"), undefined);
  assert.equal(missing.knownCoating, undefined);
  assert.equal(missing.coatingTrial, false);
  assert.equal(projectCost([{ id: "ae" }], [], {}, {}, undefined, sheet(82.46)).knownCoating, undefined);
  const saved = [{ lineId: "ae", id: "history", category: "喷涂费用", amount: 51 }];
  assert.deepEqual(projectCost(lines, saved, {}, {}, undefined, sheet(82.46)), projectCost(lines, saved, {}, {}));
});

test("辅材按当前锁组每台金额汇总一次，待补不补零，历史成本保留", () => {
  const lines = [{ id: "ae", quantity: 2 }];
  const audit = { ae: { attachments: [{ id: "lock", costCents: 2300 }, { id: "option", costCents: 170 }] } };
  const price = (subtotal, complete = false) => ({ ae: { subtotal: 1985.68, trial: true, complete: false,
    partIds: ["lock"], supplies: { subtotal, complete, trial: true } } });
  const result = projectCost(lines, [], audit, {}, undefined, price(76.60));
  assert.equal(result.rows[0].amounts.get("辅材成本"), 7660);
  assert.equal(result.rows[0].amounts.get("附件成本"), 170);
  assert.equal(result.rows[0].amounts.get("喷涂费用"), undefined);
  assert.equal(result.totals[1], undefined);
  assert.equal(result.knownSupplies, 15320);
  assert.equal(result.supplyTrial, true);
  const section = productCostSections(result.rows[0])[1];
  assert.deepEqual([section.category, section.amountCents, section.trial, section.partial], ["辅材成本", 7660, true, true]);
  const zero = productCostSections(projectCost(lines, [], audit, {}, undefined, price(0, true)).rows[0])[1];
  assert.deepEqual([zero.amountCents, zero.partial], [0, false]);
  assert.equal(result.cost, undefined);
  assert.equal(projectCost(lines, [], audit, {}, undefined, price(65, true)).totals[1], 13000);
  assert.equal(projectCost(lines, [], audit, {}, undefined, price(42)).knownSupplies, 8400);
  assert.equal(projectCost(lines, [], audit, {}, undefined, price(0, true)).totals[1], 0);
  assert.equal(projectCost(lines, [], audit, {}, undefined, price(null)).knownSupplies, undefined);
  const saved = [{ lineId: "ae", id: "history", category: "辅材成本", amount: 30 }];
  assert.deepEqual(projectCost(lines, saved, audit, {}, undefined, price(76.6)), projectCost(lines, saved, audit, {}));
});

test("材料试算未查、全缺、部分缺失和缺数量分开处理，零金额保留，独立自制件不借用旧附件总额", () => {
  const audit = { a: { standalone: true, costCents: 700, attachments: [] } };
  const estimate = { subtotal: 5.15, complete: false, trial: false, partIds: ["part"] };
  const line = { id: "a", quantity: 3, amount: 50 };
  const partial = projectCost([line], [], audit, {}, undefined, { a: estimate });
  assert.equal(partial.knownMaterials, 1545);
  assert.equal(partial.totals[0], undefined);
  assert.equal(partial.rows[0].unit, undefined);
  assert.equal(partial.knownAttachments, undefined);
  assert.equal(partial.cost, undefined);
  const missing = projectCost([line], [], audit, {}, undefined, { a: { ...estimate, subtotal: null } });
  assert.equal(missing.rows[0].amounts.get("材料成本"), undefined);
  assert.equal(missing.rows[0].material.subtotal, null);
  assert.equal(missing.knownMaterials, undefined);
  assert.equal(missing.cost, undefined);
  const zero = { ...estimate, subtotal: 0, complete: true };
  const mixed = projectCost([line, { id: "b", quantity: 2 }], [], audit, {}, undefined, { a: zero });
  assert.equal(mixed.rows[0].amounts.get("材料成本"), 0);
  assert.equal(mixed.rows[1].material, undefined);
  assert.equal(mixed.knownMaterials, 0);
  assert.equal(mixed.totals[0], undefined);
  const invalid = projectCost([{ id: "a", quantity: 0 }], [], audit, {}, undefined, { a: estimate });
  assert.equal(invalid.knownMaterials, undefined);
  assert.equal(invalid.totals[0], undefined);
});

test("材料试算不覆盖历史成本及明细，未指定的独立采购件延用原成本", () => {
  const lines = [{ id: "a", quantity: 2, costUnit: 0 }, { id: "b", quantity: 3, costTotal: 6 },
    { id: "c", quantity: 1 }, { id: "d", quantity: 4 }];
  const items = [{ lineId: "c", id: "old", category: "材料成本", amount: 9 }];
  const audit = { d: { standalone: true, costCents: 150, attachments: [] } };
  const estimate = { subtotal: 11, complete: true, trial: true, partIds: [] };
  const data = projectCost(lines, items, audit, {}, undefined, { a: estimate, b: estimate, c: estimate });
  assert.deepEqual(data, projectCost(lines, items, audit, {}));
  assert.equal(data.rows[2].amounts.get("材料成本"), 900);
  assert.equal(data.rows[3].cost, 600);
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

const { matchOrder } = require("../sales-workbench/arc-segmented-control/src/quote-history-match.ts");
const target = { series: "AE", width: "300", height: "400", depth: "200", customerId: "A", customer: "客户甲", quoteId: "now" };
const line = { name: "同名", series: "AE", specification: "300x400x200 mm" };
const order = { id: "old", customerId: "A", confirmedOn: "2026-02-01", customer: "客户甲", lines: [line] };

test("同客户同系列完整规格只取最近有效订单", async () => {
  const recent = { ...order, id: "recent", confirmedOn: "2026-02-02" };
  const later = { ...order, confirmedOn: "2026-02-03" };
  const invalid = [{ cancelled: true }, { isDemo: true }, { confirmedOn: "" }, { customerId: "B" },
    { sourceQuote: { quoteId: "now" } }, { lines: [{ ...line, series: "XX" }] },
    { lines: [{ ...line, specification: "300x200x400" }] }, { lines: [{ ...line, series: "" }] }];
  const orders = [order, ...invalid.map(item => ({ ...later, ...item })), recent];
  const find = input => matchOrder(input, orders, assert.fail, new AbortController().signal);
  assert.equal((await find(target)).order.id, "recent");
  assert.equal(await find({ ...target, depth: "" }), undefined);
  assert.equal(await find({ ...target, series: "" }), undefined);
});

test("无客户编号时要求全名一致，按来源明细读取选型并复用版本", async () => {
  let calls = 0;
  const load = async id => {
    assert.equal(id, "v");
    calls++;
    return { selection: [{ key: "b", fields: { kind: "cabinet", model: "AE_SINGLE", width: 300, height: 400, depth: 200 } }] };
  };
  const fromQuote = { ...order, customerId: null, sourceQuote: { versionId: "v" },
    lines: ["a", "b"].map(sourceQuoteLineId => ({ sourceQuoteLineId, name: "产品" })) };
  const find = customer => matchOrder({ ...target, customer }, [fromQuote], load, new AbortController().signal);
  assert.equal(await find("客户"), undefined);
  assert.equal((await find("客户甲")).line.sourceQuoteLineId, "b");
  assert.equal(calls, 1);
});
