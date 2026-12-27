import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { blankForm, formKinds, formPages, formTitles, formTotals } from "../arc-segmented-control/src/production-data.ts";

const hook = registerHooks({ resolve(name, context, next) {
  return next(name === "./production-data" ? name + ".ts" : name, context);
} });
const { decimal, pageSvg, paperSize, productionPage } = await import("../arc-segmented-control/src/production-paper.ts");
hook.deregister();

const row = { code: "001", name: "箱体", qty: 3, per: 1, material: "板材", unitKg: 0, unitArea: 0.145, note: "利旧" };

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
