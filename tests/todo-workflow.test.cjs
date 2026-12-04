const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { projectTasks } = require("./fixtures/workbench-data.js");

function setup() {
  const records = new Map();
  const context = vm.createContext({
    URL, location: new URL("http://127.0.0.1/project-workbench.html"),
    localStorage: {
      getItem: key => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value)
    }
  });
  for (const file of ["workbench-queue.js", "workbench-sales.js", "workbench-home.js"]) {
    vm.runInContext(readFileSync(path.join(__dirname, "..", file), "utf8"), context);
  }
  return { api: context, quote: vm.runInContext("({ ...approvedQuoteExample })", context), records };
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

test("原单、版本、批准状态和登记时间均经校验", () => {
  const { api, quote, records } = setup();
  const result = { id: quote.id, version: quote.version, stage: "sent", updated: "2026-12-03T12:00:00Z" };
  for (const changes of [{ id: "S00042" }, { version: "V1" }, { stage: "unknown" }, { updated: "invalid" }]) {
    assert.equal(api.recordQuoteResult(quote, { ...result, ...changes }), false);
  }
  assert.equal(api.recordQuoteResult({ ...quote, stage: "approval" }, result), false);
  assert.equal(records.size, 0);
});

test("重复登记和迟到的旧环节不会覆盖已发出结果", () => {
  const { api, quote, records } = setup();
  const original = { id: quote.id, version: quote.version, stage: "sent", updated: "2026-12-03T12:00:00Z" };
  assert.equal(api.recordQuoteResult(quote, original), true);
  api.recordQuoteResult(quote, { ...original, updated: "2026-12-03T12:01:00Z" });
  assert.equal(records.size, 1);
  api.recordQuoteResult(quote, { ...original, stage: "approved", updated: "2026-12-03T12:02:00Z" });
  assert.equal(api.readQuoteResult(quote, "approved").updated, original.updated);
  assert.equal(api.readQuoteResult(quote, "approval").stage, "sent");
  assert.equal(api.readQuoteResult({ ...quote, version: "V3" }, "approved"), null);
});

test("存储写入失败不改变原单", () => {
  const { api, quote } = setup();
  api.localStorage.setItem = () => { throw new Error("Storage unavailable"); };
  assert.throws(() => api.recordQuoteResult(quote, { id: quote.id, version: quote.version, stage: "sent", updated: new Date().toISOString() }));
  assert.equal(quote.stage, "approved");
  assert.equal(api.readQuoteResult(quote, "approved"), null);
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
