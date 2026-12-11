const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const context = vm.createContext({ salesRecordUrl: quote => ({ href: "?quote=" + quote.id }) });
vm.runInContext(readFileSync(path.join(__dirname, "..", "workbench-home.js"), "utf8"), context);
const metricInputs = {
  now: new Date("2026-12-01T01:00:00+08:00"),
  formatAmount: String, quotes: []
};

test("已有来源的数据为空时归零，未接入的指标显示缺失", () => {
  const metrics = context.getHomeWorkbenchMetrics(metricInputs);
  assert.equal(metrics[0].value, "0");
  assert.equal(metrics[0].note, "");
  for (const metric of metrics.slice(1)) {
    assert.equal(metric.value, "—");
    assert.match(metric.note, /待接入/);
    assert.equal(metric.rows.length, 0);
    assert.equal(metric.progress, undefined);
    assert.equal(metric.badge, undefined);
  }
});

test("按记录来源排除示例；按北京时间分别汇总待响应询价和当月签约", () => {
  const received = { id: "Q1", stage: "selection", inquiryReceivedAt: "2026-11-30T16:30:00Z", customer: "客户", subject: "项目" };
  const quotes = context.workbenchRecords([
    { ...received, id: "Q0", isExample: true }, received, { ...received, id: "Q2", inquiryReceivedAt: null }
  ]);
  const [inquiries, signing, reviews, deliveries] = context.getHomeWorkbenchMetrics({
    ...metricInputs, quotes,
    data: {
      contracts: [{ signedOn: "2026-11-30", amount: 60000 }, { signedOn: "2026-12-01", amount: 20000 }],
      monthlySigningGoal: 40000, engineeringReviews: [{ minutes: 90 }], deliveryRisks: [{ coatingDelay: true }]
    }
  });
  assert.equal(inquiries.value, "1");
  assert.equal(inquiries.rows[0].href, "?quote=Q1");
  assert.equal(inquiries.note, "今日新增 1 笔");
  assert.equal(signing.value, "2");
  assert.equal(signing.progress.value, 20000);
  assert.equal(signing.progress.target, 40000);
  assert.equal(reviews.note, "平均等待 1.5 小时");
  assert.equal(deliveries.note, "外协喷涂延期 1 单");
});

test("销售提醒和明细引用同一条待办或实际订单", () => {
  const tasks = [
    { id: "revise", activity: "revision", title: "退回报价", label: "待修改", stageHref: "?quote=Q1&task=current" },
    { id: "followup:V2", activity: "followup", title: "确认反馈", label: "跟进逾期",
      href: "?quote=Q2#customer-followup", dueAt: Date.parse("2026-11-30T16:59:59Z") },
    { id: "followup:V3", activity: "followup", title: "到点跟进", label: "今日跟进",
      href: "?quote=Q3#customer-followup", dueAt: metricInputs.now.getTime() },
    { id: "demo", activity: "revision", isExample: true },
  ];
  const salesOrders = [
    { id: "SO-1", name: "逾期订单", due: "2026-11-30", stage: "production" },
    { id: "SO-2", name: "当日到期", due: "2026-12-01", stage: "delivery" },
    { id: "SO-3", name: "已完成订单", due: "2026-11-30", stage: "closed" },
  ];
  const results = context.getHomeWorkbenchMetrics({
    ...metricInputs, tasks, quotesAvailable: true, data: { salesOrders },
    orderHref: order => "?view=orders&order=" + order.id,
  });
  const byId = id => results.find(metric => metric.id === id);
  assert.equal(byId("revise").value, "1");
  assert.equal(byId("revise").rows[0].href, "?quote=Q1&task=current");
  assert.equal(byId("followup").value, "2");
  assert.equal(byId("overdue").value, "2");
  assert.deepEqual(Array.from(byId("overdue").rows, row => row.href),
    ["?quote=Q2#customer-followup", "?view=orders&order=SO-1"]);
});
