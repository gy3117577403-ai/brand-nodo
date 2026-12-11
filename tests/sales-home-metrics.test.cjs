const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const home = vm.createContext({ formatQueueDate: value => value });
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
