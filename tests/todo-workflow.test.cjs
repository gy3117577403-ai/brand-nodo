const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { projectTasks } = require("./fixtures/workbench-data.js");

function setup() {
  const context = vm.createContext({
    URL, location: new URL("http://127.0.0.1/project-workbench.html")
  });
  for (const file of ["workbench-queue.js", "workbench-sales.js", "workbench-home.js"]) {
    vm.runInContext(readFileSync(path.join(__dirname, "..", file), "utf8"), context);
  }
  return { api: context, quote: vm.runInContext("({ ...approvedQuoteExample })", context) };
}

test("报价百分比按四个节点的已完成数计算", () => {
  const { api } = setup();
  for (const [i, stage] of ["selection", "costing", "approval", "approved", "sent"].entries()) {
    const { steps, current, completed } = api.getSalesQuoteFlow(stage);
    assert.equal(steps.length, 4);
    assert.equal(current, Math.min(i, 3));
    assert.equal(completed / steps.length, i / 4);
  }
  assert.equal(api.getSalesQuoteFlow("other"), null);
});

test("审批过程保留报价业务类型并更新处理岗位", () => {
  const { api, quote } = setup();
  quote.stage = "approval";
  const waiting = api.getQuoteTask(quote, "lin");
  assert.equal(waiting.category, "报价");
  assert.equal(waiting.activity, "approval");
  assert.equal(api.getQuoteTask({ ...quote, intake: { kind: "inquiry" } }, "lin").category, "报价");
  assert.equal(waiting.assignee, "approval");
  quote.stage = "approved";
  const ready = api.getQuoteTask(quote, "lin");
  assert.equal(ready.category, "报价");
  assert.equal(ready.assignee, "lin");
  assert.equal(ready.customer, waiting.customer);
  assert.equal(ready.href, waiting.href);
});

test("报价的发出状态、版本与时间取自服务返回的记录", () => {
  const { api } = setup();
  const approvedAt = "2026-12-03T10:42:00+08:00";
  const occurredAt = "2026-12-03T12:00:00Z";
  const version = {
    id: "version-2", quoteId: "quote-43", code: "S00043", version: "V2", lineCount: 1, approvedAt,
    firstLine: {name: "配电柜", quantity: 1, unit: "台", unitPriceCents: 50000}
  };
  const ready = api.projectApprovedQuote(version);
  const sent = api.projectApprovedQuote({ ...version, dispatch: { occurredAt } });
  assert.equal(ready.stage, "approved");
  assert.equal(ready.updated, approvedAt);
  assert.equal(sent.stage, "sent");
  assert.equal(sent.updated, occurredAt);
  assert.equal(sent.lastPendingUpdate, approvedAt);
  const link = api.salesRecordUrl(sent);
  assert.equal(link.searchParams.get("rid"), version.quoteId);
  assert.equal(link.searchParams.get("version"), version.version);
});

test("完成行按上次待办时间原位收起，显示时间使用发出记录", () => {
  const { api, quote } = setup();
  const lastPendingUpdate = "2026-12-03T10:42:00+08:00";
  const dispatchedAt = "2026-12-03T08:40:00Z";
  const items = api.getHomeWorkbenchTasks({
    projectTasks,
    projects: [{ id: "PRJ-0025", owner: "zhou" }, { id: "PRJ-0012", owner: "lin" }],
    people: { zhou: { name: "周临" }, lin: { name: "林予安" }, xu: { name: "许棠" } },
    currentOwner: "lin", quotes: [{ ...quote, stage: "sent", updated: dispatchedAt, lastPendingUpdate }]
  });
  assert.equal(items[0].updatedAt, Date.parse(lastPendingUpdate));
  assert.equal(items[0].updated, dispatchedAt);
  for (const projectTask of items.slice(1)) assert.equal(projectTask.updatedAt, Date.parse(projectTask.updated));
});

test("三条待办各自保留原单地址，并能直接打开同一原单的当前环节", () => {
  const { api, quote } = setup();
  const tasks = api.getHomeWorkbenchTasks({
    projectTasks,
    projects: [{ id: "PRJ-0025", owner: "zhou" }, { id: "PRJ-0012", owner: "lin" }],
    people: { zhou: { name: "周临" }, lin: { name: "林予安" }, xu: { name: "许棠" } },
    quotes: [quote], currentOwner: "lin", framePreview: false
  });
  assert.equal(tasks.length, 3);
  for (const task of tasks) {
    const source = new URL(task.href);
    const stage = new URL(task.stageHref);
    assert.equal(stage.searchParams.get("quote") ?? stage.searchParams.get("project"), task.id);
    assert.equal(stage.searchParams.get("task"), "current");
    stage.searchParams.delete("task");
    assert.equal(stage.href, source.href);
  }
});


test("待发货切到下一批，发货排期只列未发的产品和数量", () => {
  const api = vm.createContext({
    URLSearchParams, location: { search: "" }, window: {}, document: { addEventListener() {} },
    formatQueueDate: value => value.slice(0, 10)
  });
  for (const file of ["sales-workbench/workbench-home.js", "order-fulfillment.js"]) {
    vm.runInContext(readFileSync(path.join(__dirname, "..", file), "utf8"), api);
  }
  const date = "2026-12-17";
  const unit = 1_000_000;
  const order = {
    id: "PO-VERIFY", name: "设备配套", owner: "seller", stage: "quality", due: date,
    work: { production: { state: "quality" } },
    lines: [{ name: "控制柜", unit: "台" }, { name: "安装板", unit: "件" }],
    delivery: { batches: [], items: [{ ordered: 2 * unit, planned: 0 }, { ordered: 4 * unit, planned: 0 }] }
  };
  const todo = () => api.salesOrderTodos({
    orders: [order], orderTasks: [], complaints: [], deliveryRisks: [], complaintVerifications: [],
    now: Date.parse(date + "T12:00:00+08:00")
  }).find(task => task.activity === "shipment");
  assert.equal(todo(), undefined);
  order.stage = "delivery";
  order.work.production.state = "qualified";
  assert.match(todo().href, /execution\.promise/);

  order.delivery.batches = [
    { id: "PC-01", due: date, complete: true, parts: { 0: unit }, items: { 0: { planned: unit, sent: unit } } },
    { id: "PC-02", due: date, complete: false, parts: { 0: unit, 1: 4 * unit },
      items: { 0: { planned: unit, sent: unit }, 1: { planned: 4 * unit, sent: 2 * unit } } }
  ];
  order.delivery.items[0].planned = 2 * unit;
  order.delivery.items[1].planned = 4 * unit;
  const task = todo();
  assert.match(task.href, /execution\.PC-02/);
  assert.match(task.context, /1 批待发货/);

  const host = { innerHTML: "" };
  const calendar = api.window.NodoFulfillment({ today: () => date, esc: String });
  calendar.shipmentSchedule(host, [order], "ready", api.shipmentTaskHref);
  assert.doesNotMatch(host.innerHTML, /PC-01|控制柜|安装板 4 件/);
  assert.match(host.innerHTML, /PC-02 · 安装板 2 件/);

  order.shipmentAssignment = true;
  assert.match(todo().href, /project=PO-VERIFY&workQueue=shipment&orderTask=execution\.PC-02/);

  order.stage = "closed";
  order.delivery.complete = true;
  assert.equal(todo(), undefined);
  calendar.shipmentSchedule(host, [], "ready", api.shipmentTaskHref);
  assert.match(host.innerHTML, /暂无待发货订单/);
});


test("承诺交期改期后继续提示逾期发货批次，并定位到待发批次", () => {
  const api = vm.createContext({ URLSearchParams, formatQueueDate: value => value.slice(0, 10) });
  vm.runInContext(readFileSync(path.join(__dirname, "..", "sales-workbench/workbench-home.js"), "utf8"), api);
  const now = Date.parse("2026-12-17T12:00:00+08:00");
  const order = {
    id: "PO-LATE-BATCH", name: "分批发货单", owner: "seller", stage: "delivery", due: "2026-12-31",
    work: { production: { state: "qualified" } },
    delivery: {
      batches: [
        { id: "PC-01", due: "2026-12-10", complete: true, items: {0: {planned: 1, sent: 1}} },
        { id: "PC-02", due: "2026-12-15", complete: false, items: {0: {planned: 2, sent: 1}} },
        { id: "PC-03", due: "2026-12-16", complete: false, items: {0: {planned: 1, sent: 0}} },
        { id: "PC-04", due: "2026-12-20", complete: false, items: {0: {planned: 1, sent: 0}} }
      ],
      items: [{ ordered: 5, planned: 5, sent: 2 }]
    }
  };
  const getRow = () => api.salesOrderTodos({
    orders: [order], orderTasks: [], complaints: [], deliveryRisks: [], complaintVerifications: [], now
  }).find(task => task.id === "order:PO-LATE-BATCH:execution.promise");
  let row = getRow();
  assert.equal(row.alert.bucket, "overdue");
  assert.match(row.context, /逾期批次 PC-02、PC-03/);
  assert.doesNotMatch(row.context, /PC-01|PC-04/);
  assert.match(row.href, /execution\.PC-02$/);
  order.delivery.batches[1].complete = true;
  order.delivery.batches[2].complete = true;
  row = getRow();
  assert.notEqual(row.alert?.bucket, "overdue");
  assert.doesNotMatch(row.context, /逾期批次/);
  assert.match(row.href, /execution\.PC-04$/);
});

test("首批发货后等待审批，审批通过后可登记，开票完成后移除待办", () => {
  const api = vm.createContext({ URLSearchParams, formatQueueDate: value => value.slice(0, 10) });
  vm.runInContext(readFileSync(path.join(__dirname, "..", "sales-workbench/workbench-home.js"), "utf8"), api);
  const now = Date.parse("2026-12-17T12:00:00+08:00");
  const partial = {
    id: "PO-INVOICE", name: "分批发货单", owner: "owner", stage: "delivery",
    work: { active: true, ops: ["ship"], assignee: "sales", settlementActions: ["submitInvoiceApproval"] },
    delivery: { complete: false, shipped: 1, shipments: [{ id: "FH-01" }] },
    finance: { total: 200_000, billed: 50_000 }
  };
  const todo = order => api.salesOrderTodos({
    orders: [order], orderTasks: [], complaints: [], deliveryRisks: [], complaintVerifications: [], now
  }).find(task => task.activity === "invoice");
  assert.match(todo(partial).href, /view=dashboard&settlement=invoice$/);
  assert.equal(todo(partial).next, "提交开票审批");
  assert.equal(todo({ ...partial, delivery: { complete: false, shipments: [] } }), undefined);

  const approved = { ...partial, work: { ...partial.work, settlementActions: [], ops: ["ship", "invoice"],
    invoiceApproval: { state: "approved" } } };
  assert.match(todo(approved).href, /view=order-finance&order=PO-INVOICE$/);
  assert.equal(todo(approved).assignee, "sales");
  const invoiced = { ...approved, finance: { ...approved.finance, billed: 200_000 } };
  assert.equal(todo(invoiced), undefined);
  assert.equal(todo({ ...approved, work: { ...approved.work, ops: [] } }), undefined);
  assert.equal(todo({ ...approved, cancelled: true }), undefined);

  const archived = {
    ...partial, stage: "closed", delivery: { complete: false, shipments: [] },
    work: { ...approved.work, active: false, assignee: "historical-sales" }
  };
  assert.equal(todo(archived), undefined);
  assert.equal(todo({ ...archived, work: { ...archived.work, delivered: true } }).assignee, "owner");
});
