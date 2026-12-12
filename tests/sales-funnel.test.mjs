import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// The source uses Vite's extensionless TypeScript imports. Limit resolution to
// the imports in this test, and release the hook before running any cases.
const hook = registerHooks({
  resolve(specifier, context, next) {
    const typescript = context.parentURL?.endsWith(".ts") && /^\.{1,2}\/[^.]+$/.test(specifier);
    return next(typescript ? specifier + ".ts" : specifier, context);
  },
});
const { funnelEntries, funnelPeriod, summarize, stats, bandPath, matchingRows, pageRows, detailFilters } =
  await import("../arc-segmented-control/src/sales-funnel/data.ts");
hook.deregister();

const now = Date.parse("2026-12-11T17:00:00Z");
const owner = { id: "sales", name: "销售一" };
const first = { name: "配电柜", specification: "AE", unit: "台", quantity: 4 };
const quote = (n, fields = {}) => ({
  id: "S" + n, version: "V1", versionId: "v" + n, requestId: "r" + n, ownerId: owner.id, owner: owner.name,
  customer: n % 2 ? "青榆装配" : "榕影机柜", issuedAt: "2026-12-10T04:00:00Z",
  amountCents: n * 12345, approved: { firstLine: first, lineCount: 1 }, ...fields,
});
const order = (n, id, quantity, fields = {}) => ({
  id, owner: owner.id, sourceQuote: { quoteId: "r" + n, code: "S" + n, versionId: "v" + n },
  lines: [{ ...first, quantity }], ...fields,
});
const collect = (quotes, orders = [], contracts = null) => funnelEntries(quotes, orders, contracts, now, owner);

test("近 30 个北京时间自然日按首次正式发出入组，后续版本不会重置起点", () => {
  assert.deepEqual(funnelPeriod(now), { from: "2026-11-13", through: "2026-12-12" });
  const rows = collect([
    quote(1, { versionId: "v1b", version: "V2" }),
    quote(1, { issuedAt: "2026-11-12T15:59:59Z" }),
    quote(2, { issuedAt: "2026-11-12T16:00:00Z" }),
    quote(2, { versionId: "v2b", version: "V2" }),
    quote(3, { issuedAt: "2026-12-12T16:00:00Z" }),
    quote(4, { issuedAt: "无日期" }),
  ]);
  assert.deepEqual(rows.map(row => [row.code, row.day]), [["S2 / V1", "2026-11-13"]]);
});

test("部分转单计一份，多个订单累加数量，重复订单号只保留一次", () => {
  const a = order(1, "PO1", 1);
  const b = order(1, "PO2", 2);
  const rows = collect([quote(1)], [a, b, a]);
  assert.deepEqual(rows[0].orders, [{ id: "PO1" }, { id: "PO2" }]);
  assert.ok(rows[0].partial);
  assert.equal(summarize(rows).partial.length, 1);
  assert.equal(stats(summarize(rows), "conversion").numerator, 1);
  const complete = collect([quote(1)], [a, b, order(1, "PO3", 1)]);
  assert.equal(complete[0].partial, false);
  assert.equal(summarize(complete).partial.length, 0);
  assert.deepEqual(matchingRows(rows, "partial", "青榆 po2"), rows);
});

test("跨版本、资料不完整或单位冲突不虚报部分转单，不通过金额估算", () => {
  const row = quote(1);
  const different = order(1, "B", 1, { sourceQuote: { quoteId: "r1", versionId: "other" } });
  for (const orders of [[different], [order(1, "A", 1), different], [order(1, "C", 1, { lines: [], amount: 0.01 })],
    [order(1, "D", 1, { lines: [{ ...first, unit: "套", quantity: 1 }] })]]) {
    const [entry] = collect([row], orders);
    assert.ok(entry.orders.length);
    assert.equal(entry.partial, false);
  }
  const later = quote(1, { version: "V2", versionId: "other", issuedAt: "2026-12-11T01:00:00Z" });
  const [matched] = collect([row, later], [different]);
  assert.equal(matched.partial, true);
  assert.equal(matched.code, "S1 / V1");
  assert.deepEqual(matched.orders, [{ id: "B", version: "V2" }]);
  assert.deepEqual(matchingRows([matched], "partial", "S1 V2"), [matched]);
});

test("相同的显示单号按报价标识和负责人区分", () => {
  const rows = collect([quote(1), quote(1, { requestId: "another", ownerId: "second", versionId: "another" })],
    [order(1, "A", 2), order(1, "B", 1, { owner: "different" })]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.orders), [[{ id: "A" }], []]);
});

test("转单与中标分母不同，合同状态独立，待反馈不计入中标率", () => {
  const rows = collect([quote(1, { customerOutcome: "won" }), quote(2, { customerOutcome: "lost" }), quote(3)],
    [order(1, "A", 4)], [{ signedOn: "2026-12-11", sourceQuote: { quoteId: "r3" } }]);
  const totals = summarize(rows);
  assert.equal(stats(totals, "win").percent, "50%");
  assert.equal(stats(totals, "conversion").percent, "33.3%");
  assert.equal(stats(totals, "won").denominator, 3);
  assert.equal(totals.signed[0].key, "r3");
  assert.equal(totals.converted[0].key, "r1");
  assert.equal(matchingRows(rows, "pending", "").length, 1);
  assert.equal(matchingRows(rows, "unconverted", "").length, 2);
  assert.deepEqual(detailFilters("conversion", rows), ["all", "converted", "unconverted"]);
});

test("无结论、无关联、金额缺失与真实零值相互独立", () => {
  const rows = collect([quote(1, { amountCents: undefined, unitPrice: null }), quote(2, { amountCents: 0 })], null);
  assert.deepEqual(rows.map(r => r.amount), [null, 0]);
  assert.equal(stats(summarize(rows), "win").percent, "—");
  assert.equal(stats(summarize(rows), "conversion").percent, "0%");
  assert.equal(stats(summarize([]), "conversion").ratio, null);
  assert.deepEqual(detailFilters("converted", rows), ["all"]);
});

test("等量不收窄，零值不占面积，阶段比例变化时保持水平居中", () => {
  assert.equal(bandPath(null, 1, 1), bandPath(1, 1, null));
  assert.equal(bandPath(null, .5, null), bandPath(0, .5, 0));
  const path = bandPath(1, .5, .2);
  assert.match(path, /149 20 C/);
  assert.match(path, /51 20 C/);
  assert.doesNotMatch(path, /NaN|Infinity/);
});

test("100 行先筛选排序后分页，订单号与负责人可联合搜索，页码不越界", () => {
  const rows = collect(Array.from({ length: 100 }, (_, i) => quote(100 - i)), [order(11, "ABC01", 2)]);
  const asc = { key: "code", direction: "asc" };
  assert.equal(pageRows(rows, asc, 2).items[0].code, "S11 / V1");
  assert.equal(pageRows(rows, { key: "amount", direction: "desc" }, 10).items.at(-1).amount, 123.45);
  const result = pageRows(matchingRows(rows, "all", "abc01 销售一"), asc, 10);
  assert.equal(result.current, 1);
  assert.equal(result.items[0].key, "r11");
  assert.equal(rows[0].key, "r100");
  assert.equal(matchingRows(rows, "lost", "").length, 0);
});
