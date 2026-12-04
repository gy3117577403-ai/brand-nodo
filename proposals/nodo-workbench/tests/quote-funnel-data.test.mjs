import assert from "node:assert/strict";
import test from "node:test";
import { exampleOrdersThisMonth, funnelExamples, funnelFeedbackRate, funnelPercent, funnelRate } from "../arc-segmented-control/src/quote-funnel-data.ts";

test("示例漏斗各阶段使用同一批 24 份报价，两项比率使用各自分母", () => {
  const [team] = funnelExamples;
  const { sent, won, signed, converted } = team.byStage;
  assert.deepEqual([sent.length, won.length, signed.length, converted.length, team.reviewed], [24, 15, 10, 9, 20]);
  assert.deepEqual([sent, won, signed, converted].map(rows => funnelPercent(rows.length, sent.length)), ["100.0%", "62.5%", "41.7%", "37.5%"]);
  assert.deepEqual(funnelRate(team, "conversion"), { numerator: 9, denominator: 24, basis: "已发送" });
  assert.deepEqual(funnelRate(team, "win"), { numerator: 15, denominator: 20, basis: "已反馈" });
  assert.equal(funnelPercent(0, 0), "—");
  assert.equal(signed.filter(quote => !quote.order).length, 1);
});

test("切换四位销售时，各人明细与团队批次一一对应", () => {
  const [team, ...salespeople] = funnelExamples;
  const ownerQuotes = salespeople.flatMap(salesperson => salesperson.byStage.sent);
  for (const salesperson of salespeople) {
    assert.equal(salesperson.byStage.sent.length, 6);
    assert.ok(salesperson.byStage.sent.every(quote => quote.owner === salesperson.owner));
  }
  assert.deepEqual(ownerQuotes.map(quote => quote.id).sort(), team.byStage.sent.map(quote => quote.id).sort());
  assert.deepEqual(funnelRate(salespeople[0], "conversion"), { numerator: 3, denominator: 6, basis: "已发送" });
});

test("按订单确认月份统计，保留此前月份报价形成的当月订单", () => {
  const orders = exampleOrdersThisMonth("2026-12-04");
  assert.equal(new Set(orders.map(quote => quote.order)).size, 12);
  assert.equal(orders.filter(quote => quote.sent.startsWith("2026-10")).length, 3);
  assert.equal(exampleOrdersThisMonth("2026-12-01").length, 7);
  assert.equal(exampleOrdersThisMonth("2027-01-01"), null);
});

test("中标率与失标率共用已反馈数，失标明细只列出已失标报价", () => {
  const [team] = funnelExamples;
  const won = funnelFeedbackRate(team, "won");
  const lost = funnelFeedbackRate(team, "lost");
  assert.equal(won.denominator, 20);
  assert.equal(lost.denominator, won.denominator);
  assert.equal(funnelPercent(won.numerator, won.denominator), "75.0%");
  assert.equal(funnelPercent(lost.numerator, lost.denominator), "25.0%");
  assert.equal(lost.rows.length, 5);
  assert.ok(lost.rows.every(quote => quote.feedback === "lost"));
});
