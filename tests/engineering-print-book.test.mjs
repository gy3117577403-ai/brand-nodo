import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { test } from "node:test";
import { blankForm, formKinds } from "../arc-segmented-control/src/production-data.ts";

const require = createRequire(new URL("../arc-segmented-control/package.json", import.meta.url));
const { PDFDocument } = require("pdf-lib");
const hook = registerHooks({ resolve(name, context, next) {
  return next(/^\.\/production-[a-z]+$/.test(name) ? name + ".ts" : name, context);
} });
const { hasPrintBook, printBook } = await import("../arc-segmented-control/src/engineering-print-book.ts");
const { writePrintBookPdf } = await import("../arc-segmented-control/src/production-output.ts");
hook.deregister();

const folder = "/api/engineering/model-projects/demo/previews/7/drawings";
function archive() {
  const engineering = ["assembly", "weld", "formed", "formed", "formed", "formed", "weld", "formed", "formed"];
  const sheets = engineering.map((category, i) => ({ key: "d" + i, name: "图" + i, category,
    paper: "A3", preview: folder + "/d" + i + ".svg", pdf: folder + "/d" + i + ".pdf" }));
  const downloads = [{ url: folder + "/sheets.pdf" }];
  for (let i = 1; i <= 3; i++) {
    sheets.push({ key: "e" + i, name: "装配" + i, code: "AZ-0" + i, category: "installation", paper: "A3",
      preview: folder + "/e" + i + ".svg" });
    downloads.push({ url: folder + "/e" + i + ".pdf" });
  }
  return { state: "ready", revision: 7, delivery: { revision: "V07" }, sheets, downloads };
}
function forms() {
  const book = Object.fromEntries(formKinds.map(kind => [kind, {
    ...blankForm(kind), order: "P7", units: 2, revision: 7, cabinet: "AE", size: "400.570.250",
    rows: [{ name: "箱体", per: 1, qty: 2, note: "", material: "板材", code: "01", unit: "件" }],
  }]));
  return { version: 0, units: 2, book, automatic: structuredClone(book), stale: false };
}

test("the revision set starts with the three current forms and follows the archive order", () => {
  const view = archive();
  assert.ok(hasPrintBook(view));
  const set = printBook(view, forms(), folder);
  assert.deepEqual(set.forms.map(form => form.name), ["外协喷塑清单", "下料清单", "物料清单"]);
  assert.deepEqual(set.groups.map(g => g.items.length), [3, 9, 3]);
  assert.deepEqual(set.files, view.downloads.map(item => item.url));
  assert.deepEqual(set.drawings, view.sheets);
  assert.match(set.title, /V07/);
  view.sheets.splice(4, 5);
  assert.equal(hasPrintBook(view), false); // existing four-sheet editions keep their own downloads
});

test("multi-page manual changes and reuse come from the saved view, not the automatic rows", () => {
  const snapshot = forms();
  snapshot.version = 2;
  const rows = snapshot.book.cut.rows;
  rows.push(...Array(19).fill(rows[0]), { ...rows[0], name: "手改材料", qty: 1, reuse: 1, manual: ["qty"] });
  const set = printBook(archive(), snapshot, folder);
  assert.equal(set.forms.length, 4);
  assert.match(set.forms[2].name, /2\/2/);
  const values = set.forms[2].page.texts.map(t => t.value);
  assert.ok(values.includes("手改材料"));
  assert.ok(values.includes("手调量"));
  assert.ok(values.includes("41 件"));
});

test("never merge a different job, missing file, reordered section or stale revision", () => {
  for (const change of [
    (v, s) => { s.stale = true; }, (v, s) => { delete s.book.spray; },
    (v, s) => { s.book.parts.revision--; }, (v, s) => { s.book.cut.units++; },
    (v, s) => { s.book.cut.rows[0].reuse = 3; }, (v, s) => { s.book.cut.order = "P5"; },
    v => { v.delivery.revision = "V06"; }, v => { v.sheets[1].preview = "/mismatch/d1.svg"; },
    v => { v.downloads.pop(); }, v => { v.downloads[0].url = "/different-job/sheets.pdf"; },
    v => { v.sheets[0].pdf = folder + "/d1.pdf"; }, v => { v.sheets.reverse(); },
    v => { v.sheets[11].code = "AZ-02"; }, v => { v.sheets[2].paper = "A4"; },
  ]) {
    const view = archive(), snapshot = forms();
    change(view, snapshot);
    assert.throws(() => printBook(view, snapshot, folder), /修订|清单|利旧/);
  }
});

const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+sMrkAAAAASUVORK5CYII=";
const pt = 72 / 25.4;
async function sheets(count, start, width = 420) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) {
    const page = doc.addPage([width * pt, 297 * pt]);
    page.drawLine({ start: { x: 1, y: 1 }, end: { x: 31, y: 31 } });
    page.setTrimBox(start + i, 0, 100, 100);
  }
  return (await doc.save()).buffer;
}

test("the full PDF preserves original A3 page order and geometry after every A4 sheet", async t => {
  // Empty text avoids a browser font dependency in this geometric check.
  const original = globalThis.document;
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  globalThis.document = { createElement: () => ({ getContext: () => ({}) }) };
  const pages = Array(4).fill({ texts: [], grid: [], logo: { x: 1, y: 1, width: 3, height: 3 } });
  const files = await Promise.all([sheets(9, 1), sheets(1, 10), sheets(1, 11), sheets(1, 12)]);
  const result = await PDFDocument.load(await writePrintBookPdf(pages, logo, "图纸 V07", files));
  assert.equal(result.getPageCount(), 16);
  for (const [i, page] of result.getPages().entries()) {
    assert.deepEqual([page.getWidth(), page.getHeight()].map(x => Math.round(x / pt)),
      i < 4 ? [297, 210] : [420, 297]);
    if (i >= 4) assert.equal(page.getTrimBox().x, i - 3);
  }
  await assert.rejects(writePrintBookPdf(pages, logo, "", files.slice(1)), /不完整/);
  await assert.rejects(writePrintBookPdf(pages, logo, "", [await sheets(4, 1), ...files.slice(1)]), /页数/);
  await assert.rejects(writePrintBookPdf(pages, logo, "", [...files.slice(0, 3), await sheets(1, 12, 210)]), /纸张/);
  await assert.rejects(writePrintBookPdf(pages, logo, "", [new ArrayBuffer(8), ...files.slice(1)]), /读取失败/);
  const blank = await PDFDocument.create();
  blank.addPage([420 * pt, 297 * pt]);
  await assert.rejects(writePrintBookPdf(pages, logo, "", [...files.slice(0, 3), await blank.save()]), /页数/);
});

test("AE double doors, optional braces and AZ continuation sheets retain the archive order",()=>{
  const double=archive();
  double.delivery.cabinet="AE-202";
  const extra=(key,category)=>({key,name:key,category,paper:"A3",
    preview:folder+"/"+key+".svg",pdf:folder+"/"+key+".pdf"});
  double.sheets.splice(8,0,extra("right-weld","weld"),extra("right-formed","formed"));
  double.sheets.splice(13,0,{...extra("extra","installation"),code:"AZ-02-2"});
  double.downloads.push({url:folder+"/extra.pdf"});
  assert.ok(hasPrintBook(double));
  const complete=printBook(double,forms(),folder);
  assert.deepEqual(complete.groups.map(group=>group.items.length),[3,11,4]);
  assert.equal(complete.engineeringCount,11);
  assert.deepEqual(complete.files,["sheets","e1","e2","extra","e3"].map(key=>folder+"/"+key+".pdf"));
  double.sheets.splice(10,1);
  assert.equal(printBook(double,forms(),folder).engineeringCount,10);
  double.sheets.find(sheet=>sheet.code==="AZ-02-2").code="AZ-02-3";
  assert.throws(()=>printBook(double,forms(),folder),/不全/);
});

test("double door PDF assembly checks the actual engineering count and preserves extra sheets",async t=>{
  const original=globalThis.document;
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document;});
  globalThis.document={createElement:()=>({getContext:()=>({})})};
  const pages=Array(3).fill({texts:[],grid:[],logo:{x:1,y:1,width:3,height:3}});
  const files=await Promise.all([sheets(11,1),sheets(1,12),sheets(1,13),sheets(1,14),sheets(1,15)]);
  const result=await PDFDocument.load(await writePrintBookPdf(pages,logo,"AE-202",files,11));
  assert.equal(result.getPageCount(),18);
  await assert.rejects(writePrintBookPdf(pages,logo,"AE-202",files,10),/页数/);
});
