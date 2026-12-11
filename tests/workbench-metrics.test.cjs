const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const fixedNow = "2026-11-30T17:00:00Z";
class FixedDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [fixedNow]));
  }

  static now() { return Date.parse(fixedNow); }
}
const context = vm.createContext({ Date: FixedDate });
for (const file of ["workbench-queue.js", "workbench-home.js"]) {
  vm.runInContext(readFileSync(path.join(__dirname, "..", file), "utf8"), context);
}
const metricInputs = {
  available: true, quotes: [], sentQuotes: [],
  quoteHref: quote => "?quote=" + quote.id, formatAmount: String
};

test("已有来源的空统计归零，未接入的统计显示缺失", () => {
  const metrics = context.getHomeWorkbenchMetrics(metricInputs);
  assert.deepEqual(Array.from(metrics, metric => metric.value), ["0", "0", "—", "—", "0"]);
  for (const metric of metrics.filter(metric => metric.value === "—")) {
    assert.match(metric.note, /待接入/);
    assert.equal(metric.rows.length, 0);
  }
  const connected = context.getHomeWorkbenchMetrics({ ...metricInputs, contracts: [], orders: [] });
  assert.deepEqual(Array.from(connected, metric => metric.value), ["0", "0", "0", "0", "0"]);
});

test("工作台待跟进汇总和明细引用同一条例单", () => {
  const task = {
    id: "followup:demo", activity: "followup", title: "跟进示例",
    next: "确认反馈", label: "今日跟进", stageHref: "?quote=DEMO#customer-followup"
  };
  const metrics = context.getHomeWorkbenchMetrics({ ...metricInputs, todoExamples: [task] });
  const followup = metrics.find(metric => metric.id === "followup");
  assert.equal(followup.value, "1");
  assert.equal(followup.rows.length, 0);
  assert.equal(followup.exampleRows[0].href, task.stageHref);
  assert.equal(metrics.find(metric => metric.id === "overdue").value, "0");
});

test("待办排除示例，跟进提醒和当月签单采用北京时间", () => {
  const revision = { id: "Q1", stage: "revision", customer: "客户", subject: "项目" };
  const quotes = context.workbenchRecords([{ ...revision, id: "Q0", isExample: true }, revision]);
  const [toRevise, followup, signing, deliveries] = context.getHomeWorkbenchMetrics({
    ...metricInputs, quotes,
    sentQuotes: [
      { id: "Q2", nextFollowup: { nextAt: "2026-11-30T16:30:00Z" } },
      { id: "Q3", nextFollowup: { nextAt: "2026-12-01T16:00:00Z" } }
    ],
    contracts: [{ signedOn: "2026-11-30", amount: 60000 }, { signedOn: "2026-12-01", amount: 20000 }],
    orders: [{ id: "SO1", due: "2026-12-04" }, { id: "SO2", due: "2026-12-05" }]
  });
  assert.equal(toRevise.value, "1");
  assert.equal(toRevise.rows[0].href, "?quote=Q1");
  assert.equal(followup.value, "1");
  assert.equal(followup.rows[0].href, "?quote=Q2");
  assert.equal(signing.value, "2");
  assert.equal(deliveries.value, "1");
  assert.equal(deliveries.rows[0].id, "SO1");
});
