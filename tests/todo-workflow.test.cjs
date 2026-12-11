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

test("批准结果变更待办类型和处理岗位", () => {
  const { api, quote } = setup();
  quote.stage = "approval";
  const waiting = api.getQuoteTask(quote, "lin");
  assert.equal(waiting.category, "审批");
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
    source.searchParams.set("task", "current");
    assert.equal(stage.href, source.href);
  }
});
