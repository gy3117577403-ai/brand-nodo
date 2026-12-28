import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { blankForm, formKinds, formPages, formTotals, maxFormRows } from "../arc-segmented-control/src/production-data.ts";

const hook = registerHooks({ resolve(name, context, next) {
  return next(["./production-data", "./production-paper"].includes(name) ? name + ".ts" : name, context);
} });
const { applyEdit, draftRow, draftRows, sheetForEdit, detail, saveRows, planned } =
  await import("../arc-segmented-control/src/production-edit.ts");
hook.deregister();

const header = { order: "007+09", cabinet: "AE", size: "300.400.200" };
const spray = { code: "001", name: "门板", material: "钢", finish: "喷涂", qty: "8", per: "1",
  unitArea: "0.175", unitKg: "2.1", note: "利旧后重喷" };
const row = draftRow("spray", 0, spray);
const local = applyEdit(undefined, "spray", header, [row]);

test("revision edit recomputes each operation independently and sends editable fields only", () => {
  const base = { ...row.data, key: "cad/door", per: 1, qty: 1, reuse: 0, unit: "件", review: ["待核"] };
  const sprayForm = { ...local.book.spray, revision: 3, units: 1, rows: [base] };
  const manual = { ...base, key: "manual/abc", manual: ["qty"], qty: 4 };
  const book = { spray: sprayForm, cut: { ...sprayForm, kind: "cut", rows: [base, manual] } };
  const [a, b] = draftRows(book.cut, 10);
  const saved = applyEdit({ book, edited: [] }, "cut", header, [
    detail("cut", 0, { ...a.values, reuse: "9" }, a.source, 10), b,
  ], 10);
  assert.equal(saved.book.spray.rows[0].qty, 10);
  assert.equal(saved.book.cut.rows[0].qty, 1);
  assert.equal(saved.book.cut.rows[1].qty, 4);
  const [line, extra] = saveRows(saved.book.cut);
  assert.equal(line.reuse, 9);
  assert.equal(line.manualQty, false);
  assert.equal(extra.manualQty, true);
  assert.equal(line.review, undefined);
  assert.equal(line.unitKg, undefined);
  assert.equal(planned(.1, 3, .3), 0);
  assert.equal(planned(null, 3), null);
  assert.equal(planned(1, 3, 4), null);
  assert.equal(book.spray.rows[0].qty, 1);
  assert.throws(() => applyEdit(saved, "spray", header, draftRows(sprayForm, 1), 1), /下料清单/);
});

test("editing an imported revision cannot add a project identity, lose reuse or copy a signature", () => {
  const form = { ...local.book.spray, revision: 2, units: 12, author: "原签名",
    rows: [{ ...row.data, unit: "件", reuse: 4, manual: ["qty"], review: ["待核"] }] };
  const [a] = draftRows(form);
  const result = applyEdit({ book: { spray: form }, edited: [] }, "spray", header,
    [detail("spray", 0, { ...a.values, note: "补充" }, a.source)]).book.spray;
  assert.deepEqual(result, { ...form, author: "", rows: [{ ...form.rows[0], note: "补充" }] });
  assert.equal(result.rows[0].key, undefined);
});

test("three forms share only the order header, preserve reuse and never copy a signature", () => {
  const before = structuredClone(local);
  const cut = draftRow("cut", 0, { ...spray, qty: "1", thickness: "1.5", length: "224.2", width: "101" });
  const next = applyEdit(local, "cut", { ...header, order: " 009 " }, [cut]);
  assert.deepEqual(local, before);
  for (const k of formKinds) {
    assert.equal(next.book[k].order, "009");
    assert.equal(next.book[k].author, "");
    assert.deepEqual(draftRows(next.book[k]).map(r => r.data).filter(Boolean), next.book[k].rows);
  }
  assert.deepEqual(formTotals(next.book.spray), { qty: 8, kg: 16.8, area: 1.4 });
  assert.equal(formTotals(next.book.cut).qty, 1);
  assert.equal(next.book.cut.rows[0].unitKg, undefined);
  assert.equal(next.book.parts.rows.length, 0);
  assert.deepEqual(applyEdit(local, "cut", header, [cut]).edited, ["spray", "cut"]);
});

test("partial imports stay partial, and drafts can be cancelled without mutating the original", () => {
  const part = { book: { spray: local.book.spray }, edited: [], fromExcel: ["spray"] };
  const sheet = sheetForEdit(part.book, "cut");
  assert.deepEqual(sheet, { ...blankForm("cut"), ...header });
  const copy = draftRows(part.book.spray);
  copy[0].values.name = "取消内容";
  assert.equal(part.book.spray.rows[0].name, spray.name);
  const both = applyEdit(part, "cut", sheet, [draftRow("cut", 0, { qty: "0", name: "顶板" })]);
  assert.equal(both.book.parts, undefined);
  assert.equal(formTotals(both.book.cut).qty, 0);
  assert.deepEqual(both.edited, ["cut"]);
  assert.deepEqual(both.fromExcel, ["spray"]);
});

test("only present worksheets constrain printable headers and errors use the original editor row", () => {
  const cut = { ...blankForm("cut"), ...header, order: "8".repeat(52) };
  const source = { book: { cut }, edited: [], fromExcel: ["cut"] };
  const only = applyEdit(source, "cut", cut, [draftRow("cut", 0, { qty: "2" })]);
  assert.equal(only.book.spray, undefined);
  assert.throws(() => applyEdit(only, "spray", cut, [row]), /表头订单号/);
  assert.throws(() => applyEdit(source, "cut", cut, [
    draftRow("cut", 0), draftRow("cut", 1, { note: "一行\n二行\n三行" }),
  ]), /第 2 行备注/);
});

test("numeric validation, printable fields and incomplete totals protect the prior preview", () => {
  const before = structuredClone(local);
  for (const qty of ["-1", "abc", "0x11", "1e999", "3.4.5", "=1+2"]) {
    assert.throws(() => applyEdit(local, "spray", header, [row, draftRow("spray", 1, { qty })]), /第 2 行数量/);
  }
  assert.throws(() => applyEdit(local, "spray", header,
    [draftRow("spray", 0, { name: "很长".repeat(80) })]), /第 1 行名称超出两行/);
  assert.throws(() => applyEdit(local, "parts", { ...header, order: "字".repeat(90) }, []), /表头订单号/);
  assert.throws(() => applyEdit(local, "spray", header,
    [draftRow("spray", 0, { qty: "1e200", unitKg: "1e200" })]), /数值范围/);
  assert.deepEqual(local, before);
  const mixed = applyEdit(local, "spray", header, [
    draftRow("spray", 0), row, draftRow("spray", 2, { ...spray, qty: "2", unitKg: "", unitArea: ".15" }),
  ]);
  assert.equal(mixed.book.spray.rows.length, 2);
  assert.deepEqual(formTotals(mixed.book.spray), { qty: 10, area: 1.7, kg: null });
});

test("inserting and removing details across page boundaries recomputes totals", () => {
  const two = applyEdit(local, "spray", header, Array(21).fill(row));
  assert.equal(formPages(two.book.spray), 2);
  const one = applyEdit(two, "spray", header, draftRows(two.book.spray).slice(1));
  assert.equal(formPages(one.book.spray), 1);
  assert.equal(formTotals(one.book.spray).qty, 160);
  assert.throws(() => applyEdit(one, "spray", header, Array(maxFormRows + 1).fill(row)), /最多支持/);
  assert.equal(formTotals(applyEdit(one, "spray", header, []).book.spray).qty, null);
});
