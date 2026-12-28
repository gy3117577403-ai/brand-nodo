import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { blankForm, formKinds, formPages, formTitles, formTotals, quantityLabel } from "../arc-segmented-control/src/production-data.ts";

const hook = registerHooks({ resolve(name, context, next) {
  return next(name === "./production-data" ? name + ".ts" : name, context);
} });
const { decimal, pageSvg, paperSize, productionPage } = await import("../arc-segmented-control/src/production-paper.ts");
hook.deregister();

const row = { code: "001", name: "箱体", qty: 3, per: 1, material: "板材", unitKg: 0, unitArea: 0.145, note: "利旧" };

test("large batches retain fractional lengths and areas without accumulated rounding", () => {
  const form = { ...blankForm("spray"), revision: 2, units: 1,
    rows: Array(2000).fill({ ...row, qty: .1, unit: "米", unitArea: .1 }) };
  assert.equal(quantityLabel(form), "200 米");
  assert.equal(formTotals(form).area, 20);
});

test("the displayed totals use actual quantities and round only at display time", () => {
  const f = { ...blankForm("spray"), rows: [row] };
  assert.deepEqual(formTotals(f), { qty: 3, kg: 0, area: 0.435 });
  assert.equal(decimal(formTotals(f).area), "0.44");
  assert.equal(decimal(formTotals(f).kg), "0.00");
  f.rows.push({ ...row, unitKg: null });
  assert.equal(decimal(formTotals(f).area), "0.87");
  assert.equal(decimal(formTotals(f).kg), "");
  f.rows[1].qty = null;
  assert.deepEqual(formTotals(f), { qty: null, kg: null, area: null });
  assert.equal(decimal(.1 + .2), "0.30");
});

test("actual quantities are grouped by unit without deducting reuse again or counting missing figures", () => {
  const f = blankForm("parts");
  assert.equal(quantityLabel(f), "");
  f.rows.push({ ...row, qty: 50 });
  assert.equal(quantityLabel(f), "50 件");
  f.revision = 3;
  f.rows = [{ ...row, qty: 3, unit: "件", reuse: 7 }, { ...row, qty: 8, unit: "根" }];
  assert.equal(quantityLabel(f), "3 件 · 8 根");
  assert.equal(formTotals(f).qty, null);
  f.rows.push({ ...row, qty: .1, unit: "米" }, { ...row, qty: .2, unit: "米" }, { ...row, qty: 0, unit: "套" });
  assert.equal(quantityLabel(f), "3 件 · 8 根 · 0.3 米 · 0 套");
  f.rows[1].qty = null;
  assert.equal(quantityLabel(f), "");
  f.rows[1].qty = 8;
  f.rows[1].unit = "";
  assert.equal(quantityLabel(f), "");
});

test("engineering pages retain their notes and identify revision, units, reuse, review and adjusted quantities", () => {
  for (const kind of formKinds) {
    const detail = { ...row, note: "原备注", unit: "件", reuse: 7, manual: ["qty"], review: ["请核对"] };
    const f = { ...blankForm(kind), revision: 3, units: 10, rows: Array(20).fill(detail) };
    f.rows.push({ ...detail, unit: "圈", qty: 1 });
    for (let i = 0; i < 2; i++) {
      const page = productionPage(f, i);
      const labels = page.texts.map(t => t.value);
      for (const label of ["V03 · 10 台", "60 件 · 1 圈", "原备注", "单位", "利旧", "7", "待核", "手调量", i ? "圈" : "件"]) {
        assert.ok(labels.includes(label), kind + " " + label);
      }
      assert.ok(!labels.includes("件/台") && !labels.includes("61"));
      for (const t of page.texts) {
        assert.ok(t.x - t.width / 2 >= 5 && t.x + t.width / 2 <= 292);
        assert.ok(t.y - t.size / 2 >= 5 && t.y + t.size / 2 <= 205);
      }
    }
    f.rows = [{ ...detail, unit: "套" }];
    assert.ok(productionPage(f, 0).texts.some(t => t.value === "3 套"));
    f.rows = [{ ...detail, qty: null, review: [] }];
    assert.ok(productionPage(f, 0).texts.some(t => t.value === "待核"));
  }
});

test("each 20-line landscape page repeats its identity and stays inside the paper", () => {
  assert.deepEqual(paperSize, { width: 297, height: 210 });
  for (const kind of formKinds) {
    const f = { ...blankForm(kind), order: "001+2", rows: [] };
    assert.equal(formPages(f), 1);
    f.rows = Array(20).fill(row);
    assert.equal(formPages(f), 1);
    f.rows.push({ ...row, name: "第廿一行" });
    assert.equal(formPages(f), 2);
    for (let i = 0; i < 2; i++) {
      const page = productionPage(f, i);
      const labels = page.texts.map(t => t.value);
      for (const s of [formTitles[kind], f.order, "63", (i + 1) + " / 2", String(20 * i + 1), String(20 * i + 20)]) {
        assert.ok(labels.includes(s), kind + " " + s);
      }
      assert.equal(labels.includes("第廿一行"), i === 1);
      for (const [x1, y1, x2, y2] of page.grid) {
        assert.ok(x1 >= 5 && y1 >= 5 && x2 <= 292 && y2 <= 205);
      }
      for (const t of page.texts) {
        assert.ok(t.x - t.width / 2 >= 5 && t.x + t.width / 2 <= 292);
        assert.ok(t.y - t.size / 2 >= 5 && t.y + t.size / 2 <= 205);
      }
    }
  }
});

test("drawing suffixes wrap without data loss and imported text never becomes SVG markup", () => {
  const f = { ...blankForm("cut"), rows: [{ ...row, code: "AE00.000.000.01(100001+100002)", name: "<a>&" }] };
  const page = productionPage(f, 0);
  assert.ok(page.texts.some(t => t.value === "(100001+100002)"));
  const svg = pageSvg(page, "data:image/png;base64,");
  assert.ok(svg.includes("&lt;a&gt;&amp;") && !svg.includes("<a>"));
  f.rows[0].note = "长".repeat(80);
  assert.throws(() => productionPage(f, 0), /第 1 行备注超出两行/);
  f.rows[0].note = "甲\n乙\n丙";
  assert.throws(() => productionPage(f, 0), /两行/);
});
