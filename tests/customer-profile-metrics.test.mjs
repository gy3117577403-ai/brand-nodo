import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hook = registerHooks({
  resolve(specifier, context, next) {
    const typescript = context.parentURL?.endsWith(".ts") && /^\.{1,2}\/[^.]+$/.test(specifier);
    return next(typescript ? specifier + ".ts" : specifier, context);
  },
});
const { customerProfileMetrics } = await import("../arc-segmented-control/src/customer-profile-metrics.ts");
hook.deregister();

test("客户订单按北京确认日期统计，作废、未确认和未来订单不计入", () => {
  const orders = [
    { confirmedOn: "2026-01-31T16:00:00Z", amount: 100.1 },
    { confirmedOn: "2026-02-28", amount: 50.2 },
    { confirmedOn: "2026-01-31", amount: 24.7 },
    { confirmedOn: "2025-02-28", amount: 100 },
    { confirmedOn: "2026-02-28T16:00:00Z", amount: 25 },
    { confirmedOn: "2026-02-20", amount: 400, cancelled: true },
    { amount: 50 },
  ];
  const [annualAmount, annualCount, monthlyCount] = customerProfileMetrics(orders, [], "2026-02-28");
  assert.match(annualAmount.value, /175\.00$/);
  assert.equal(annualAmount.detail, "同比 +75%");
  assert.deepEqual([annualCount.value, annualCount.detail], ["3 单", "同比 +200%"]);
  assert.deepEqual([monthlyCount.value, monthlyCount.detail], ["2 单", "环比 +1 单 · 月均 1.5"]);
});

test("成交率以首发报价为分母，按各统计期内的真实签章计入成交", () => {
  const quotes = [
    { firstSentAt: "2026-01-02", signedAt: "2026-02-01" },
    { firstSentAt: "2026-02-04", signedAt: "2026-02-28" },
    { firstSentAt: "2026-02-05", signedAt: "2026-03-01", status: "赢单" },
    { firstSentAt: "2025-02-24", signedAt: "2025-03-01", status: "赢单" },
    { signedAt: "2026-02-03", status: "赢单" },
  ];
  const [, , , yearly, monthly] = customerProfileMetrics(null, quotes, "2026-02-28");
  assert.deepEqual([yearly.value, yearly.detail], ["66.7%", "同比 +66.7 个百分点 · 2 / 3 张已发报价"]);
  assert.deepEqual([monthly.value, monthly.detail], ["50.0%", "分母 2 张已发报价"]);
  assert.equal(customerProfileMetrics([], [], "2026-02-28")[1].value, "0 单");
  assert.equal(customerProfileMetrics(null, null, "2026-02-28")[1].value, "—");
});
