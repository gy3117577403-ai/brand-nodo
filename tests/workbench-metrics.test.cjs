const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const context = vm.createContext({});
vm.runInContext(readFileSync(path.join(__dirname, "..", "workbench-home.js"), "utf8"), context);
const metricInputs = {
  now: new Date("2026-12-01T01:00:00+08:00"), destination: ({ quote }) => "?quote=" + quote,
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
