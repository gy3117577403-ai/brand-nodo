import assert from "node:assert/strict";
import { test } from "node:test";
import { parseQuoteSentRange, quoteDayStart, recentQuoteData } from "../arc-segmented-control/src/recent-quote-data.ts";

const quote = (id, issuedAt, fields = {}) => ({
  id, issuedAt, version: "V1", customer: "青汀成套", unitPrice: 0.1, quantity: 3, ...fields
});

test("七个北京时间自然日跨月，按发出时间计入，保留空白日期", () => {
  const today = quoteDayStart(Date.parse("2026-12-03T16:00:00Z"));
  const data = recentQuoteData([
    quote("1", "2026-11-27T15:59:59Z"),
    quote("2", "2026-11-27T16:00:00Z"),
    quote("3", "2026-12-04T15:59:59Z"),
    quote("4", "2026-12-04T16:00:00Z"),
    quote("5", "无日期"),
  ], today);
  assert.deepEqual(data.days.map(day => day.key), [
    "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"
  ]);
  assert.deepEqual(data.days.map(day => day.value), [1, 0, 0, 0, 0, 0, 1]);
  assert.equal(data.quantity, 2);
  assert.equal(data.amount, 0.6);
});

test("同单同版本仅计首次发出，新版本单独计入", () => {
  const today = quoteDayStart(Date.parse("2026-12-03T12:00:00+08:00"));
  const data = recentQuoteData([
    quote("1", "2026-12-02T14:00:00+08:00"),
    quote("1", "2026-11-27T11:00:00+08:00"),
    quote("1", "2026-12-03T12:00:00+08:00", { version: "V2" }),
    quote("2", "2026-11-26T19:00:00+08:00"),
    quote("2", "2026-11-29T19:00:00+08:00")
  ], today);
  assert.deepEqual(data.days.map(day => day.value), [1, 0, 0, 0, 0, 0, 1]);
  assert.equal(data.quantity, 2);
});

test("客户视图汇总前四和其他，每日分组相加等于单日数量", () => {
  const dates = ["2026-11-28T12:00:00+08:00", "2026-12-03T12:00:00+08:00"];
  const quotes = ["青汀成套", "森浦工控", "临湾成套", "鹭汀机电", "北岸成套", "空港电气"]
    .flatMap((customer, index) => Array.from({ length: 6 - index }, (_, number) =>
      quote(index + "-" + number, dates[number % 2], { customer })));
  const data = recentQuoteData(quotes, quoteDayStart(Date.parse(dates[1])));
  assert.deepEqual(data.groups.map(group => group.value), [6, 5, 4, 3, 3]);
  assert.equal(data.groups[4].label, "其他客户");
  assert.deepEqual(data.days.map((_, index) => data.groups.reduce((sum, group) => sum + group.byDay[index], 0)),
    data.days.map(day => day.value));
});

test("明细地址保留北京日期两端，拒绝倒置或非法日期", () => {
  const range = parseQuoteSentRange("2026-12-01", "2026-12-01");
  assert.equal(new Date(range.start).toISOString(), "2026-11-30T16:00:00.000Z");
  assert.equal(new Date(range.end).toISOString(), "2026-12-01T16:00:00.000Z");
  assert.equal(parseQuoteSentRange("2026-12-03", "2026-12-02"), null);
  assert.equal(parseQuoteSentRange("2026-02-29", "2026-03-01"), null);
  assert.equal(parseQuoteSentRange("2026-11-27", null), null);
});
