import ExcelJS from "exceljs";
import type { Border, CellValue, Style, Worksheet } from "exceljs";

import { quoteDeliveredUnitCents, quotePriceAuditTable, type QuotePriceAudit } from "./quote-price-audit";

interface QuoteExcelLine {
  key?: string;
  lineId?: string;
  name: string;
  specification?: string;
  quantity: number;
  unit: string;
  unitPriceCents: number;
  amountCents: number;
  note?: string;
  componentPrices?: Record<string, number>;
}

interface QuoteExcel {
  salesSizeOrder?: "WHD";
  code: string;
  customer: string;
  date?: string;
  amountCents: number;
  lines: QuoteExcelLine[];
  priceAudit?: Record<string, QuotePriceAudit>;
  freightCents?: number;
  productFreightCents?: Record<string, number>;
  productDiscountFactors?: Record<string, number>;
  discountFactor?: number;
}

// Fixed worksheet geometry from the dual quotation exporter (4a9f54e).
const quoteWidths = [5, 18, 24, 7, 7, 11, 12, 58];
const publicWidths = [4, 12, 18, 5, 5, 11, 12, 42];
const rowHeights = [20.1, 20.1, 22.5, 16.5, 16.5, 16.5, 16.5, 16.5, 24.9, 33];
const itemHeights = [81, 101, 80, 76, 77, 74, 118];
const money = "#,##0.00";
const color = (hex: string) => ({ argb: "FF" + hex });
const fill = (hex: string) => ({ type: "pattern", pattern: "solid", fgColor: color(hex) } as const);
const edge = (style: Border["style"], hex: string) => ({ style, color: color(hex) });
const grid = (line: Border) => ({ top: line, right: line, bottom: line, left: line });
const font = (hex = "1F2937", size = 10, bold = false) => ({ name: "Microsoft YaHei", size, bold, color: color(hex) });
const center = { horizontal: "center", vertical: "middle", wrapText: true } as const;
const header: Partial<Style> = { font: font("1F3A5F", 10, true), fill: fill("E9EEF5"), alignment: center,
  border: grid(edge("thin", "4B5563")) };
const body: Partial<Style> = { font: font(), alignment: center, border: grid(edge("thin", "6B7280")) };
const auditHeader: Partial<Style> = { ...header, font: font("40566F", 10, true), fill: fill("EEF3F8"),
  border: grid(edge("thin", "CBD5E1")) };
const auditBody: Partial<Style> = { ...body, border: auditHeader.border };
const total: Partial<Style> = { ...header, fill: fill("F3F6FA") };

function write(sheet: Worksheet, row: number, col: number, value: CellValue, style: Partial<Style>) {
  const cell = sheet.getCell(row, col);
  cell.style = style;
  cell.value = value;
}

function band(sheet: Worksheet, first: number, last: number, col: number, value: CellValue, style: Partial<Style>) {
  if (first !== last) sheet.mergeCells(first, col, last, col);
  for (let row = first; row <= last; row++) sheet.getCell(row, col).style = style;
  sheet.getCell(first, col).value = value;
}

function widths(sheet: Worksheet, values: number[]) {
  values.forEach((value, index) => { sheet.getColumn(index + 1).width = value; });
}

function lineCount(text: string, width: number) {
  return text.split(/\r\n|[\r\n]/).reduce((sum, line) => {
    const characters = [...line].reduce((length, character) => length + (character.charCodeAt(0) < 128 ? 1 : 2), 0);
    return sum + Math.max(1, Math.ceil(characters / width));
  }, 0);
}

function wrapHeight(text: string, width: number) {
  return lineCount(text, Math.max(1, width - 2)) * 13.5 + 6;
}

function addQuoteHeader(sheet: Worksheet, quote: QuoteExcel, cost: boolean, isPublic: boolean) {
  const columnWidths = isPublic ? publicWidths : quoteWidths;
  widths(sheet, columnWidths);
  rowHeights.forEach((height, index) => { sheet.getRow(index + 1).height = height; });
  sheet.mergeCells("A1:C2");
  sheet.mergeCells("E1:G1");
  sheet.mergeCells("E2:G2");
  const box = { ...body, border: grid(edge("medium", "1F2937")) };
  write(sheet, 1, 1, "报价单", { ...box, font: font("111827", 22, true) });
  write(sheet, 1, 4, isPublic ? "编号" : quote.code, { ...box, font: font("374151", 10, true) });
  write(sheet, 1, 5, isPublic ? quote.code : null, box);
  write(sheet, 2, 4, "日期", { ...box, font: font("374151", 10, true) });
  write(sheet, 2, 5, quote.date || null, box);

  const parties = [
    ["买方", quote.customer, "卖方", "浙江京能电力设备有限公司"],
    ["地址", "", "地址", "杭州临安横畈工业功能区桑园路18号"],
    ["电话", "", "电话", "0571-88520091"],
    ["传真", "", "传真", "0571-88520077"],
    ["邮箱", "", "邮箱", ""],
  ];
  parties.forEach((values, index) => {
    const row = index + 4;
    sheet.mergeCells(row, 2, row, 4);
    sheet.mergeCells(row, 6, row, 8);
    [1, 2, 5, 6].forEach((col, index) => write(sheet, row, col, values[index],
      { font: index % 2 ? font() : font("374151", 10, true), alignment: center, border: { bottom: edge("thin", "374151") } }));
    sheet.getRow(row).height = Math.max(16.5, ...[1, 3].map(index =>
      wrapHeight(values[index], columnWidths.slice(index === 1 ? 1 : 5, index === 1 ? 4 : 8).reduce((a, b) => a + b, 0))));
  });
  ["序号", "名称", quote.salesSizeOrder ? "宽×高×深（mm）" : "规格型号（W×D×H）", "报价数量", "单位",
    cost ? "单价" : quote.salesSizeOrder ? "含运费单价" : "折后单价", cost ? "总价" : quote.salesSizeOrder ? "含运费总价" : "折后总价", "备注"]
    .forEach((label, index) => write(sheet, 10, index + 1, label, header));
}

const lineFreight = (quote: QuoteExcel, line: QuoteExcelLine) =>
  quote.productFreightCents?.[line.lineId ?? line.key ?? ""] ?? 0;

function quoteRowValues(line: QuoteExcelLine, index: number, cost: boolean, row: number, freight: number): CellValue[] {
  const unit = quoteDeliveredUnitCents(line.unitPriceCents, line.quantity, line.amountCents, freight);
  const price = unit / 100;
  const amount = (line.amountCents + freight) / 100;
  // Some frozen snapshots own a line amount with residual cents that a two-decimal unit price cannot express.
  const lineAmount = Math.round(line.quantity * unit) === line.amountCents + freight
    ? { formula: `ROUND(F${row}*D${row},2)`, result: amount } : amount;
  return [index + 1, line.name, line.specification ?? "", line.quantity, line.unit, cost ? null : price,
    cost ? null : lineAmount];
}

function quoteRowStyle(col: number, isPublic = false): Partial<Style> {
  if (col === 8) return { ...body, font: font("1F2937", isPublic ? 9 : 10), alignment: { ...center, horizontal: "left" } };
  return col === 6 || col === 7 ? { ...body, numFmt: money } : body;
}

const inYuan = (value?: number) => value === undefined ? null : value / 100;

function addInternalQuote(sheet: Worksheet, quote: QuoteExcel, lines: QuoteExcelLine[], cost: boolean) {
  addQuoteHeader(sheet, quote, cost, false);
  const auditStart = cost ? 12 : 10;
  const pricing = quotePriceAuditTable(quote);
  const fields = cost ? [
    ...["材料成本", "辅材成本", "人工成本", "喷塑费用", "管理费用", ...pricing.attachmentNames, "运费"]
      .map(label => ({ label, kind: "amount" as const, values: [] })),
    { label: "折扣", kind: "factor" as const, values: [] },
  ] : pricing.rows;
  sheet.getColumn(9).width = 3;
  sheet.getColumn(auditStart).width = 38;
  if (cost) write(sheet, 3, auditStart, "成本未核算", { font: font("8A5A00", 10, true) });
  else if (pricing.incomplete) write(sheet, 3, auditStart, "当前版本未保存核价分项", { font: font("8A5A00") });
  write(sheet, 10, auditStart, "项目", auditHeader);
  pricing.headings.forEach((heading, index) => {
    const col = auditStart + index + 1;
    sheet.getColumn(col).width = 18;
    write(sheet, 10, col, heading, auditHeader);
  });

  // Share only the row boundaries. Each product can occupy a tall block on the left
  // while the audit on the right keeps one compact row per field.
  const itemEdges = [0];
  const remarks = lines.map(line => remarkChunks(line.note ?? ""));
  const noteEdges = lines.map((line, index) => {
    let top = itemEdges[index];
    const edges = remarks[index].map((chunk, part) => {
      const start = top;
      const minimum = part === 0 ? Math.max(itemHeights[Math.min(index, itemHeights.length - 1)],
        wrapHeight(line.name, 18), wrapHeight(line.specification ?? "", 24)) : 0;
      top += Math.max(minimum, wrapHeight(chunk, 58));
      return start;
    });
    itemEdges.push(top);
    return edges;
  });
  itemEdges.push(itemEdges.at(-1)! + 90);
  const fieldEdges = Array.from({ length: fields.length + 1 }, (_, index) => index * 33);
  const boundaries = [...new Set([...itemEdges, ...noteEdges.flat(), ...fieldEdges])].sort((a, b) => a - b);
  const cuts = boundaries.flatMap((top, index) => {
    const sections = Math.ceil(((boundaries[index + 1] ?? top) - top) / 400);
    return Array.from({ length: Math.max(1, sections) }, (_, i) => top + i * 400);
  });
  const rowAt = new Map(cuts.map((top, index) => [top, index + 11]));
  for (let i = 0; i < cuts.length - 1; i++) sheet.getRow(i + 11).height = cuts[i + 1] - cuts[i];
  const sourceRows = lines.map((line, index) => {
    const first = rowAt.get(itemEdges[index])!;
    const last = rowAt.get(itemEdges[index + 1])! - 1;
    quoteRowValues(line, index, cost, first, lineFreight(quote, line)).forEach((value, index) =>
      band(sheet, first, last, index + 1, value, quoteRowStyle(index + 1)));
    remarks[index].forEach((chunk, part) => {
      const noteRow = rowAt.get(noteEdges[index][part])!;
      const bottom = noteEdges[index][part + 1] ?? itemEdges[index + 1];
      band(sheet, noteRow, rowAt.get(bottom)! - 1, 8, chunk, quoteRowStyle(8));
    });
    return first;
  });
  const subtotal = rowAt.get(itemEdges.at(-2)!)!;
  const end = rowAt.get(itemEdges.at(-1)!)! - 1;
  const summed = { formula: `SUM(G11:G${subtotal - 1})`, result: quote.amountCents / 100 };
  for (let col = 1; col <= 8; col++) band(sheet, subtotal, end, col,
    col === 2 ? "合计" : col === 7 && !cost ? summed : null, { ...total, numFmt: col === 7 ? money : undefined });

  fields.forEach(({ label, kind, values }, index) => {
    const first = rowAt.get(fieldEdges[index])!;
    const last = rowAt.get(fieldEdges[index + 1])! - 1;
    band(sheet, first, last, auditStart, label, { ...auditBody, alignment: { ...center, horizontal: "left" } });
    quote.lines.forEach((_, itemIndex) => {
      const sourceRow = sourceRows[itemIndex];
      const number = values[itemIndex];
      const value: CellValue = kind === "sale-unit" && number !== undefined ? { formula: `F${sourceRow}`, result: number / 100 }
        : kind === "factor" ? number ?? null : inYuan(number);
      band(sheet, first, last, auditStart + itemIndex + 1, value, { ...auditBody,
        alignment: { ...center, horizontal: "right" }, numFmt: kind === "factor" ? "0.00" : money });
    });
  });
  return { sourceRows, remarks, noteRows: noteEdges.map(edges => edges.map(edge => rowAt.get(edge)!)), subtotal };
}

function publicLink(address: string, value: string | number): CellValue {
  const ref = `'报价'!${address}`;
  const formula = typeof value === "number" ? ref : `IF(${ref}="","",${ref})`;
  return { formula, result: value };
}

function remarkChunks(text: string) {
  if (wrapHeight(text, publicWidths[7]) <= 409.5) return [text];
  const characters = [...text];
  const chunks: string[] = [];
  let start = 0;
  while (start < characters.length) {
    const maxCharacters = (publicWidths[7] - 2) * Math.floor((300 - 6) / 13.5);
    let low = start + 1, high = Math.min(start + maxCharacters, characters.length), end = low;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      if (wrapHeight(characters.slice(start, middle).join(""), publicWidths[7]) <= 300) {
        end = middle;
        low = middle + 1;
      } else high = middle - 1;
    }
    chunks.push(characters.slice(start, end).join(""));
    start = end;
  }
  return chunks;
}

function addPublicQuote(sheet: Worksheet, quote: QuoteExcel, lines: QuoteExcelLine[], source: Worksheet, rows: ReturnType<typeof addInternalQuote>) {
  addQuoteHeader(sheet, quote, false, true);
  sheet.getCell("E1").value = publicLink("D1", quote.code);
  for (const address of ["A1", "D2", "E2", "A4", "A5", "A6", "A7", "A8", "B4", "B5", "B6", "B7", "B8",
    "E4", "E5", "E6", "E7", "E8", "F4", "F5", "F6", "F7", "F8"]) {
    sheet.getCell(address).value = publicLink(address, source.getCell(address).text);
  }
  for (let col = 1; col <= 8; col++) {
    const cell = sheet.getCell(10, col);
    cell.value = publicLink(cell.address, source.getCell(cell.address).text);
  }
  let row = 11;
  for (const [index, line] of lines.entries()) {
    const sourceRow = rows.sourceRows[index];
    const chunks = rows.remarks[index];
    for (const [i, value] of [index + 1, line.name, line.specification ?? "", line.quantity, line.unit,
      quoteDeliveredUnitCents(line.unitPriceCents, line.quantity, line.amountCents, lineFreight(quote, line)) / 100,
      (line.amountCents + lineFreight(quote, line)) / 100].entries()) {
      band(sheet, row, row + chunks.length - 1, i + 1, publicLink(String.fromCharCode(65 + i) + sourceRow, value), quoteRowStyle(i + 1, true));
    }
    const minimum = chunks.length === 1 ? itemHeights[Math.min(index, itemHeights.length - 1)] : 0;
    for (const [chunkIndex, chunk] of chunks.entries()) {
      const height = chunkIndex ? 0 : Math.max(wrapHeight(line.name, 12), wrapHeight(line.specification ?? "", 18));
      sheet.getRow(row).height = Math.max(minimum, height, wrapHeight(chunk, publicWidths[7]));
      write(sheet, row++, 8, publicLink("H" + rows.noteRows[index][chunkIndex], chunk), quoteRowStyle(8, true));
    }
  }
  sheet.getRow(row).height = 36;
  for (let col = 1; col <= 8; col++) write(sheet, row, col,
    col === 2 ? publicLink("B" + rows.subtotal, "合计")
      : col === 7 ? publicLink("G" + rows.subtotal, quote.amountCents / 100) : null, { ...total, numFmt: col === 7 ? money : undefined });
  setPublicPrintLayout(sheet, row);
}

function setPublicPrintLayout(sheet: Worksheet, row: number) {
  const scale = Math.min(1, (595.28 - 36) / publicWidths.reduce((sum, width) => sum + (width * 7 + 5) * .75, 0));
  const available = (841.89 - 36) / scale - 6;
  let used = Array.from({ length: 10 }, (_, index) => sheet.getRow(index + 1).height ?? 15).reduce((a, b) => a + b, 0);
  for (let current = 11; current <= row; current++) {
    const height = sheet.getRow(current).height ?? 15;
    if (used + height > available) {
      sheet.getRow(current - 1).addPageBreak();
      used = 33;
    }
    used += height;
  }
  sheet.pageSetup = {
    paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    horizontalCentered: true, verticalCentered: false, showGridLines: false, showRowColHeaders: false,
    margins: { left: .25, right: .25, top: .25, bottom: .25, header: .1, footer: .1 },
    printArea: `A1:H${row}`, printTitlesRow: "10:10",
  };
}

function addCostDetails(sheet: Worksheet, quote: QuoteExcel) {
  widths(sheet, [7, 22, 18, 13, 22, 22, 46, 12, 9, 13, 15, 11, 15, 25, 28]);
  sheet.mergeCells("A1:O1");
  sheet.mergeCells("H2:O2");
  sheet.mergeCells("A3:O3");
  write(sheet, 1, 1, "公式法报价成本明细", { font: font("FFFFFF", 16, true), fill: fill("173F67"), alignment: center });
  sheet.getRow(1).height = 32;
  for (const [column, value] of [[1, "报价编号"], [2, quote.code], [4, "报价日期"], [5, quote.date ?? ""],
    [7, "客户"], [8, quote.customer]] as const) {
    write(sheet, 2, column, value, { font: font("173F67", 10, true), fill: fill("EAF2F8") });
  }
  write(sheet, 3, 1, "成本未核算", { font: font("8A5A00"), fill: fill("FFF7E6"), alignment: { ...center, horizontal: "left" } });
  sheet.getRow(3).height = 34;
  ["柜号", "名称", "规格型号", "成本类别", "明细项目", "规格/说明", "计算公式/计价依据", "物料用量", "单位", "单价（元）",
    "本项金额（元）", "柜体数量/倍率", "行金额（元）", "数据来源", "备注"].forEach((value, index) =>
    write(sheet, 5, index + 1, value, { ...auditHeader, font: font("FFFFFF", 10, true), fill: fill("2F7DC5") }));
  sheet.getRow(5).height = 30;
}

export async function buildQuoteTemplate() {
  const workbook = new ExcelJS.Workbook();
  workbook.calcProperties.fullCalcOnLoad = true;
  const sheet = workbook.addWorksheet("报价单", { views: [{ showGridLines: false }] });
  addQuoteHeader(sheet, { code: "", customer: "", amountCents: 0, lines: [] }, false, true);

  const first = 11;
  const last = 16;
  for (let row = first; row <= last; row++) {
    sheet.getRow(row).height = 27;
    for (let col = 1; col <= 8; col++) {
      const value = col === 1 ? row - first + 1
        : col === 7 ? { formula: `IF(COUNT(D${row},F${row})=2,ROUND(D${row}*F${row},2),"")`, result: "" }
        : null;
      write(sheet, row, col, value, quoteRowStyle(col, true));
    }
  }
  const totalRow = last + 1;
  sheet.getRow(totalRow).height = 32;
  for (let col = 1; col <= 8; col++) {
    const value = col === 2 ? "合计"
      : col === 7 ? { formula: `IF(COUNT(G${first}:G${last})>0,SUM(G${first}:G${last}),"")`, result: "" }
      : null;
    write(sheet, totalRow, col, value, { ...total, numFmt: col === 7 ? money : undefined });
  }
  setPublicPrintLayout(sheet, totalRow);
  return workbook.xlsx.writeBuffer();
}

export async function buildQuoteExcel(quote: QuoteExcel) {
  const workbook = new ExcelJS.Workbook();
  workbook.calcProperties.fullCalcOnLoad = true;
  const options = { views: [{ showGridLines: false }] };
  const unallocated = (quote.freightCents ?? 0) - quote.lines.reduce((sum, line) => sum + lineFreight(quote, line), 0);
  const lines = unallocated > 0 ? [...quote.lines, { name: "运费", quantity: 1, unit: "项",
    unitPriceCents: unallocated, amountCents: unallocated }] : quote.lines;

  addInternalQuote(workbook.addWorksheet("成本", options), quote, lines, true);
  const sales = workbook.addWorksheet("报价", options);
  const rows = addInternalQuote(sales, quote, lines, false);
  addPublicQuote(workbook.addWorksheet("报价2", options), quote, lines, sales, rows);
  addCostDetails(workbook.addWorksheet("成本明细", options), quote);
  return workbook.xlsx.writeBuffer();
}

export function quoteExcelFilename(quote: Pick<QuoteExcel, "code" | "customer">) {
  const safe = (value: string) => value.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim().replace(/[. ]+$/g, "");
  return `${safe(quote.code)}_${safe(quote.customer).slice(0, 90) || "客户"}_双报价单.xlsx`;
}

export { readQuoteGridWorkbook, writeQuoteGridWorkbook } from "./quote-grid-workbook";
