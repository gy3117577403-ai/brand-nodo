import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { test } from "node:test";
import { blankForm, formKinds, formTotals, maxFormRows } from "../arc-segmented-control/src/production-data.ts";

const requireUI = createRequire(new URL("../arc-segmented-control/package.json", import.meta.url));
const ExcelJS = requireUI("exceljs");
const hook = registerHooks({ resolve(name, context, next) {
  return next(name === "./production-data" ? name + ".ts" : name, context);
} });
const { readProductionExcel, writeProductionExcel } = await import("../arc-segmented-control/src/production-excel.ts");
hook.deregister();

const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sMrkAAAAASUVORK5CYII=";
const common = { code: "001", name: "示例", material: "钢", per: 1, qty: 5, note: "利旧后重喷" };
const spray = { ...common, unitKg: 0, unitArea: 0.175, finish: "平光" };
const forms = [
  { ...blankForm("spray"), rows: [spray] },
  { ...blankForm("cut"), rows: [{ ...common, qty: 1, length: 223.4, width: 122.5, thickness: 2, note: "利旧 4 件" }] },
  { ...blankForm("parts"), rows: [{ ...common, qty: 10, per: 2, spec: "=1+1", note: "" }] },
].map(f => ({ ...f, order: "007+08", cabinet: "AE", size: "300.400.200" }));

async function exportBook(input) {
  const data = await writeProductionExcel(input, logo);
  assert.deepEqual(await readProductionExcel(data), input);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(data);
  return book;
}

test("the three editable forms retain their own quantities, merged fields and A4 print areas", async () => {
  const book = await exportBook(forms);
  const [s, c, p] = book.worksheets;
  for (const sheet of book.worksheets) {
    assert.equal(sheet.pageSetup.orientation, "landscape");
    assert.equal(sheet.pageSetup.paperSize, 9);
    assert.equal(sheet.pageSetup.fitToPage, true);
    assert.equal(sheet.getImages().length, 1);
    assert.equal(sheet.getCell("G2").master.address, "F2");
    assert.equal(sheet.getCell("B2").value, "007+08");
  }
  assert.deepEqual(book.worksheets.map(sheet => sheet.pageSetup.printArea), ["A1:O24", "A1:K23", "A1:I23"]);
  assert.equal(c.getCell("H2").master.address, "F2");
  assert.equal(c.getCell("G4").numFmt, "0.0##");
  assert.equal(s.getCell("O4").master.value, "备注");
  assert.equal(s.getCell("O5").alignment.wrapText, true);
  assert.equal(s.getCell("O5").border.right.style, "thin");
  assert.equal(s.getCell("K2").result, 0);
  assert.equal(s.getCell("M2").result, 0.875);
  assert.match(s.getCell("M5").formula, /I5\*L5/);
  assert.deepEqual([s.getCell("I2").result, c.getCell("J2").result, p.getCell("I2").result], [5, 1, 10]);
  assert.equal(p.getCell("E4").type, ExcelJS.ValueType.String);
  assert.equal(p.getCell("B4").value, "001");
});

test("empty templates and incomplete figures never silently total to zero", async () => {
  const blank = await exportBook(formKinds.map(blankForm));
  const first = blank.worksheets[0];
  assert.equal(first.getCell("A24").value, 20);
  assert.equal(first.getCell("M2").result, undefined);
  assert.equal(first.getCell("M5").result, undefined);
  const partial = await exportBook([{ ...forms[0], rows: [spray, { ...spray, unitKg: null }] }]);
  assert.equal(partial.worksheets[0].getCell("K2").result, undefined);
  assert.equal(partial.worksheets[0].getCell("M2").result, 1.75);
  const noQty = await exportBook([{ ...forms[0], rows: [spray, { ...spray, qty: null }] }]);
  for (const ref of ["I2", "K2", "M2"]) assert.equal(noQty.worksheets[0].getCell(ref).result, undefined);
});

test("a long part name stays editable without increasing the physical row height", async () => {
  const name = "长名称测试".repeat(7);
  const part = forms[2].rows[0];
  const book = await exportBook([{ ...forms[2], rows: [part, { ...part, name }] }]);
  const sheet = book.worksheets[0];
  assert.equal(sheet.getCell("C5").value, name);
  assert.ok(sheet.getCell("C5").font.size < sheet.getCell("C4").font.size);
  assert.equal(sheet.getRow(5).height, sheet.getRow(4).height);
});

test("overflow repeats the physical header and logo with continuous numbering and one aggregate", async () => {
  const pages = await exportBook(forms.map(f => ({ ...f, rows: Array(21).fill(f.rows[0]) })));
  for (const sheet of pages.worksheets) {
    const spraySheet = sheet.getCell("A1").value === "外协喷塑清单";
    const height = spraySheet ? 24 : 23;
    assert.equal(sheet.getCell("A" + (height + 1)).value, sheet.getCell("A1").value);
    assert.equal(sheet.getCell("A" + (height * 2 - 19)).value, 21);
    assert.equal(sheet.getImages().length, 2);
  }
  const first = pages.worksheets[0];
  assert.equal(first.getCell("I2").result, 105);
  assert.match(first.getCell("I2").formula, /SUM\(I5:I24,I29:I48\)/);
  first.getCell("B26").value = "other";
  await assert.rejects(readProductionExcel(await pages.xlsx.writeBuffer()), /续页信息/);
});

test("an imported signature never becomes a technical sign-off, even on later pages", async () => {
  const input = forms.map(f => ({ ...f, rows: Array(21).fill(f.rows[0]) }));
  const book = await exportBook(input);
  const refs = [["N1", "N25"], ["K1", "K24"], ["I1", "I24"]];
  book.worksheets.forEach((sheet, i) => {
    const [first, repeat] = refs[i];
    sheet.getCell(first).value = i ? "旧版制单人" : { formula: "A1" };
    sheet.getCell(repeat).value = "另一个名字";
  });
  const clean = await readProductionExcel(await book.xlsx.writeBuffer());
  assert.deepEqual(clean, input);
  const out = await exportBook(clean);
  out.worksheets.forEach((sheet, i) => {
    for (const ref of refs[i]) assert.equal(sheet.getCell(ref).text, "");
  });
  book.worksheets[2].getCell("F25").value = "999.999.999";
  await assert.rejects(readProductionExcel(await book.xlsx.writeBuffer()), /续页信息/);
});

test("legacy spray notes, cached formula results, trailing detail and invalid values", async () => {
  const book = await exportBook([forms[0]]);
  const s = book.worksheets[0];
  s.getCell("O3").value = null;
  s.getCell("H25").value = ".";
  s.getCell("I2").value = 999;
  s.getCell("J5").value = { formula: "0*2", result: 0 };
  s.getCell("D26").value = "续行";
  s.getCell("I26").value = 2;
  const read = async () => readProductionExcel(await book.xlsx.writeBuffer());
  const [form] = await read();
  assert.equal(form.rows.length, 2);
  assert.equal(form.rows[0].unitKg, 0);
  assert.equal(formTotals(form).qty, 7);
  s.getCell("I26").value = "待核";
  await assert.rejects(read(), /I26/);
  s.getCell("I26").value = { formula: "1+1" };
  await assert.rejects(read(), /缺少公式结果/);
  s.getCell("I3").value = "改列";
  await assert.rejects(read(), /表头/);
  await assert.rejects(writeProductionExcel([{ ...forms[0], rows: Array(maxFormRows + 1).fill(spray) }], logo), /拆分/);
});
