const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const home = vm.createContext({
  URL,
  location: { href: "http://127.0.0.1/" },
  salesRecordUrl: quote => new URL("?quote=" + quote.id, "http://127.0.0.1/"),
  formatQueueDate: value => value,
});
vm.runInContext(readFileSync(join(__dirname, "../sales-workbench/workbench-home.js"), "utf8"), home);

const now = Date.parse("2026-12-10T18:00:00Z");
const ownTask = { id: "Q1", assignee: "lin", stageHref: "?quote=Q1" };
const otherTask = { id: "Q2", assignee: "chen", stageHref: "?quote=Q2" };
const seed = {
  now,
  currentOwner: "lin",
  todoScope: "all",
  todoTasks: [],
  todoExamples: [],
  sentQuotes: [],
  available: true,
  quoteHref: (quote, followup) => "?" + (followup ? "followup" : "quote") + "=" + quote.id,
};

test("销售待办指标随处理人范围变化，并排除已办结事项", () => {
  const todoTasks = [ownTask, otherTask, { ...ownTask, id: "Q3", flow: { completed: 1, steps: ["批准"] } }];
  for (const [todoScope, count] of [["all", "2"], ["mine", "1"], ["waiting", "1"]]) {
    const [metric] = home.getSalesHomeMetrics({ ...seed, todoScope, todoTasks });
    assert.equal(metric.value, count);
    assert.equal(metric.rows[0].href, todoScope === "waiting" ? "?quote=Q2" : "?quote=Q1");
  }
});

test("逾期跟进只统计已到约定时间的有效报价", () => {
  const sentQuotes = [
    { id: "Q1", versionId: "V1", nextFollowup: { nextAt: "2026-12-10T17:59:00Z" } },
    { id: "Q2", nextFollowup: { nextAt: "2026-12-10T18:00:00Z" } },
    { id: "Q3", nextFollowup: { nextAt: "2026-12-10T19:01:00Z" } },
    { id: "Q4", nextFollowup: { nextAt: "未知" } }
  ];
  const [, followups] = home.getSalesHomeMetrics({ ...seed, sentQuotes });
  assert.equal(followups.value, "1");
  assert.equal(followups.rows[0].href, "?followup=Q1");
});

test("报价与交付记录区分已接入的零与暂不可用", () => {
  assert.equal(home.getSalesHomeMetrics(seed).every(metric => metric.value === "0"), true);
  assert.equal(home.getSalesHomeMetrics({ ...seed, available: false }).every(metric => metric.value === "—"), true);
  const makeAlerts = (orders, deliveryRisks = null) =>
    home.getSalesDeliveryAlerts({ now, orders, deliveryRisks, orderHref: order => "?project=" + order.id });
  assert.equal(makeAlerts(null).available, false);
  assert.equal(makeAlerts([]).available, true);
  const alerts = makeAlerts([
    { id: "SO1", name: "机柜", stage: "production", due: "2026-12-10" },
    { id: "SO2", name: "箱体", stage: "technical", due: "2026-12-14" },
    { id: "SO3", name: "门板", stage: "closed", due: "2026-12-10" },
    { id: "SO4", name: "装配", stage: "technical", due: "2026-12-15" },
  ], [{ orderId: "SO1", status: "待补资料" }]);
  assert.equal(alerts.rows.length, 2);
  assert.equal(alerts.rows[0].value, "待补资料");
  assert.equal(alerts.rows[0].href, "?project=SO1");
  assert.equal(alerts.rows[1].value, "3 天内到期");
});

test("待办责任区分本人、协作，明细以最近更新时间为准", () => {
  const todoTasks = [{ ...ownTask, updatedAt: 1 }, { ...otherTask, updatedAt: 2, owner: "销售二" }];
  const [pending] = home.getSalesHomeMetrics({ ...seed, todoTasks });
  assert.equal(pending.value, "2");
  assert.equal(pending.context, "本人 1");
  assert.equal(pending.note, "待我处理 1 项，等待协作 1 项");
  assert.equal(pending.rows[0].id, otherTask.id);
  assert.match(pending.rows[0].description, /销售二/);
  assert.match(pending.rows[1].description, /待我处理/);
  const [waiting] = home.getSalesHomeMetrics({ ...seed, todoTasks, todoScope: "waiting" });
  assert.equal(waiting.context, "协作 1");
  assert.equal(waiting.note, "待我处理 0 项，等待协作 1 项");
});

test("待跟进按北京时间取当天和逾期的约定时刻，保留期限和实际更新时间", () => {
  const recordedAt = "2026-12-09T10:35:00+08:00";
  const sentQuotes = ["2026-12-10T17:59:00Z", "2026-12-10T18:00:00Z", "2026-12-11T15:59:00Z",
    "2026-12-11T16:00:00Z", "无"].map((nextAt, i) => ({
    id: "Q" + i, versionId: "V" + i, nextFollowup: { nextAt, recordedAt },
  }));
  const tasks = home.getHomeWorkbenchTasks({
    now, projects: [], quotes: [], people: {}, currentOwner: "lin", sentQuotes,
  });
  assert.deepEqual(Array.from(tasks, task => [task.docCode, task.urgency, task.label]), [
    ["Q0", "overdue", "跟进逾期"], ["Q1", "today", "今日跟进"], ["Q2", "today", "今日跟进"],
  ]);
  for (const [index, task] of tasks.entries()) {
    assert.equal(task.deadlineAt, Date.parse(sentQuotes[index].nextFollowup.nextAt));
    assert.equal(task.updatedAt, Date.parse(recordedAt));
  }
});
