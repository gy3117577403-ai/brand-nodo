import ExcelJS from "exceljs";
import type { Cell, CellValue, Worksheet } from "exceljs";
import {
  columns, extraColumns, extraLabels, extraValues, formKinds, formLayout, formPages, formTitles, formTotals,
  isInput, maxFormRows, maxRevisionRows, numeric, pageRows, printedQuantity, readNumber, sheetValue, versioned, versionLabel,
  type FormKind, type ProductionForm, type ProductionRow,
} from "./production-data";

const authorColumn = { spray: "N", cut: "K", parts: "I" };
const rowLimit = (revision?: number) => revision == null ? maxFormRows : maxRevisionRows;
const isSubhead = (kind: FormKind, span: string) => kind === "spray" && ["J", "K", "L", "M"].includes(span);
const edge = { style: "thin" as const, color: { argb: "FF000000" } };
const mm = 72 / 25.4;

// Excel cannot auto-fit a wrapped merged cell on a fixed-height printed row.
// Keep the original value editable and reserve space for a second line only when needed.
function printedSize(sheet: Worksheet, span: string, row: number, value: string, size: number) {
  let width = 0;
  for (let i = span.charCodeAt(0) - 64; i <= span.charCodeAt(span.length - 1) - 64; i++) {
    width += (sheet.getColumn(i).width ?? 0) * 7 * 72 / 96;
  }
  const available = (width - 5) * .94;
  const lines = value.split(/\r\n?|\n/).map(s => Array.from(s).reduce((n, c) => n + (c.charCodeAt(0) < 128 ? .5 : 1), 0));
  if (lines.length === 1 && lines[0] * size <= available) return size;
  const longest = lines.length === 1 ? Math.ceil(lines[0] / 2) : Math.max(...lines);
  const fit = Math.min(size, available / longest, sheet.getRow(row).height / 2.6);
  return Math.max(6, Math.floor(fit * 2) / 2);
}

function cell(sheet: Worksheet, span: string, row: number, value: CellValue, size: number,
              format = "General", end = row, heading = false) {
  const start = span[0] + row;
  const c = sheet.getCell(start);
  const text = typeof value === "string" || format === "@";
  if (format === "@" && value) {
    const raw = typeof value === "object" && "result" in value ? value.result : value;
    if (typeof raw === "string") size = printedSize(sheet, span, row, raw, size);
  }
  c.value = value === "" ? null : value;
  c.font = { name: heading || size >= 16 ? "宋体" : "仿宋", size, bold: true, color: { argb: "FF000000" } };
  c.alignment = { horizontal: "center", vertical: "middle", wrapText: text, shrinkToFit: !text };
  c.numFmt = format;
  if (!heading) c.border = { top: edge, left: edge, bottom: edge, right: edge };
  if (span.length > 1 || end !== row) sheet.mergeCells(start + ":" + span.at(-1) + end);
}

const formula = (expression: string, result: number | string | null) => ({ formula: expression, result: result ?? "" });
const mirrorFormula = (ref: string) => `IF(${ref}="","",${ref})`;

function product(row: ProductionRow | undefined, at: number, kg: boolean) {
  const unit = kg ? row?.unitKg : row?.unitArea;
  const col = kg ? "J" : "L";
  return formula(`IF(COUNT(I${at},${col}${at})=2,I${at}*${col}${at},"")`,
    row?.qty == null || unit == null ? null : sheetValue(row.qty * unit));
}

// Count populated input rows, excluding the serials and calculated totals on unused lines.
// Editing a template in Excel must never produce a partial total when a value is missing.
function totals(form: ProductionForm, starts: number[], extra: string, sheet: Worksheet, lastColumn: number) {
  const sums = formTotals(form);
  const qty = form.kind === "parts" ? "H" : "I";
  const inputs = columns[form.kind].filter(([, , key]) => isInput(key)).map(([span]) => span[0]);
  inputs.push(...extra);
  const range = (col: string, start: number) => `${col}${start}:${col}${start + pageRows - 1}`;
  const ranges = (col: string) => starts.map(start => range(col, start)).join(",");
  // Long revisions can span 100 pages. Keep their per-page calculations on hidden header
  // cells outside the print area, so a single formula never has to expand all input ranges.
  const pageSum = (expression: (start: number) => string) => {
    if (form.rows.length <= maxFormRows) return starts.map(expression).join("+");
    const column = sheet.getColumn(++lastColumn);
    column.hidden = true;
    const top = (start: number) => start - starts[0] + 1;
    for (const start of starts) sheet.getCell(top(start), column.number).value = { formula: expression(start) };
    return `SUM(${column.letter}1:${column.letter}${top(starts.at(-1)!)})`;
  };
  const filled = pageSum(start => {
    const present = inputs.map(col => `(${range(col, start)}<>"")`).join("+");
    return "SUMPRODUCT(--((" + present + ")>0))";
  });
  const count = "COUNT(" + ranges(qty) + ")";
  const ready = `${count}>0,${count}=${filled}`;
  const amount = (col: string, total: number | null) =>
    formula(`IF(AND(${extra ? ready : "ISNUMBER(I2)"},COUNT(${ranges(col)})=${count}),SUM(${ranges(col)}),"")`, total);
  const result = {
    qty: formula(`IF(AND(${ready}),SUM(${ranges(qty)}),"")`, sums.qty),
    format: "General", summary: null as ReturnType<typeof formula> | null,
    kg: amount("K", sums.kg), area: amount("M", sums.area),
  };
  if (!extra) return result;

  // Changes to a unit in Excel must never turn a mixed list into a numeric SUM.
  // Match literal unit names (no wildcard criteria), and require every populated row to be covered.
  const distinct = [...new Set(form.rows.map(row => row.unit?.trim()).filter((u): u is string => !!u))];
  // Bound the number of helper columns even if every row has a different unit.
  const units = distinct.join(" · ").length <= 60 ? distinct : [];
  const literal = (text: string) => '"' + text.replaceAll('"', '""') + '"';
  const match = (start: number, unit: string) => `--(${range(extra[0], start)}=${literal(unit)})`;
  const covered = units.length ? pageSum(start =>
    `SUMPRODUCT(${units.map(unit => match(start, unit)).join("+")})`) : "0";
  const check = `AND(${ready},${count}=${covered})`;
  const value = printedQuantity(form);
  const single = `IF(${check},SUM(${ranges(qty)}),"")`;
  if (units.length === 1 && single.length <= 8192) {
    result.qty = formula(single, sums.qty);
    result.format = "General" + literal(" " + units[0]);
    return result;
  }
  const grouped = units.map(unit => {
    const sum = pageSum(start => `SUMPRODUCT(${match(start, unit)},${range(qty, start)})`);
    return `(${sum})&${literal(" " + unit)}`;
  }).join('&" · "&');
  // Respect Excel's 8192-character formula limit on large multi-page orders.
  const expression = `IF(${check},${grouped},"")`;
  const long = !grouped || expression.length > 8192 || value === "按单位见明细";
  const breakdown = long
    ? formula(`IF(AND(${ready},${count}=COUNTA(${ranges(extra[0])})),"按单位见明细","")`, value ? "按单位见明细" : "")
    : formula(expression, value);
  if (form.kind === "parts") result.qty = breakdown;
  else {
    result.qty = formula('IF(' + (form.kind === "cut" ? "K2" : "N2") + '<>"","按单位","")', value ? "按单位" : "");
    result.summary = breakdown;
  }
  result.format = "@";
  return result;
}

function addSheet(book: ExcelJS.Workbook, logo: number, form: ProductionForm) {
  const { kind } = form;
  const spray = kind === "spray";
  const parts = kind === "parts";
  const pages = formPages(form);
  const height = spray ? 4 : 3;
  const starts = Array.from({ length: pages }, (_, p) => p * (height + pageRows) + height + 1);
  const last = starts[pages - 1] + pageRows - 1;
  const { widths, fields, extra, quantity, summary } = formLayout(kind, versioned(form));
  const sheet = book.addWorksheet(formTitles[kind], {
    views: [{ showGridLines: false }],
    pageSetup: {
      orientation: "landscape", paperSize: 9, blackAndWhite: true,
      horizontalCentered: true, verticalCentered: true,
      margins: { top: 5 / 25.4, bottom: 5 / 25.4, left: 5 / 25.4, right: 5 / 25.4, header: 0, footer: 0 },
      printArea: "A$1:" + (extra.at(-1) || fields.at(-1)![0]) + "$" + last,
      // Excel ignores manual page breaks in fit-to-page mode.
      fitToPage: pages === 1, fitToWidth: 1, fitToHeight: pages === 1 ? 1 : 0, scale: pages === 1 ? 100 : 96,
    },
  });
  // The default ExcelJS workbook uses Calibri 11 (7 px per digit at 96 dpi).
  widths.forEach((w, i) => { sheet.getColumn(i + 1).width = Math.round(w * 96 / 25.4) / 7; });
  const totalsRow = totals(form, starts, extra, sheet, widths.length);
  starts.forEach((first, page) => {
    const top = first - height;
    const info = top + 1;
    const labels = top + 2;
    if (page) sheet.getRow(top - 1).addPageBreak(1, 16384);
    sheet.getRow(top).height = 13.5 * mm;
    sheet.getRow(info).height = (spray ? 11 : 8.35) * mm;
    sheet.getRow(labels).height = (spray ? 5.5 : 8.35) * mm;
    if (spray) sheet.getRow(labels + 1).height = 5.5 * mm;
    // Physical headers repeat the logo as well. Subsequent headers follow edits on page 1.
    const mirror = (ref: string, val: string) => page ? formula(mirrorFormula(ref), val) : val;
    const total = (ref: string, val: ReturnType<typeof formula>) =>
      page ? formula(`IF(ISNUMBER(${ref}),${ref},"")`, val.result) : val;
    cell(sheet, spray ? "AL" : parts ? "AG" : "AI", top, formTitles[kind], 17.5, "General", top, true);
    cell(sheet, spray ? "M" : parts ? "H" : "J", top, "制单：", 10.5, "General", top, true);
    cell(sheet, spray ? "NO" : authorColumn[kind], top, mirror(authorColumn[kind] + "1", form.author), 10.5, "@", top, true);
    if (extra) cell(sheet, extra, top, mirror(extra[0] + "1", versionLabel(form)), 10, "@", top, true);
    sheet.addImage(logo, { tl: { col: 0, row: top - 1 + 0.075 }, ext: { width: 29.8 * 96 / 25.4, height: 12 * 96 / 25.4 } });
    for (const [span, label] of [["A", "订单号"], ["C", "柜型"], ["E", "规格尺寸"]]) {
      cell(sheet, span, info, label, spray ? 9.5 : extra && span === "A" ? 10.5 : 11);
    }
    cell(sheet, "B", info, mirror("B2", form.order), 9, "@");
    cell(sheet, "D", info, mirror("D2", form.cabinet), 11, "@");
    cell(sheet, kind === "cut" ? "FH" : "FG", info, mirror("F2", form.size), 11, "@");
    cell(sheet, kind === "cut" ? "I" : "H", info, spray ? "合计\n数量" : "合计数量", 10.5);
    const repeated = (span: string, value: ReturnType<typeof formula>) => page
      ? formula(mirrorFormula(span[0] + "2"), value.result) : value;
    cell(sheet, quantity, info, repeated(quantity, totalsRow.qty), 11, totalsRow.format);
    if (summary) cell(sheet, summary, info, totalsRow.summary ? repeated(summary, totalsRow.summary) : null, 10, "@");
    if (spray) {
      cell(sheet, "J", info, "合计\n重量", 10.5);
      cell(sheet, "K", info, total("K2", totalsRow.kg), 10, "0.00");
      cell(sheet, "L", info, "合计\n面积", 10.5);
      cell(sheet, "M", info, total("M2", totalsRow.area), 10, "0.00");
      cell(sheet, "JK", labels, "重量(KG)", 10);
      cell(sheet, "LM", labels, "面积(㎡)", 10);
    }
    for (const [span, title] of fields) {
      const sub = isSubhead(kind, span);
      cell(sheet, span, sub ? labels + 1 : labels, title, spray ? 10 : 11, "General", first - 1);
    }
    Array.from(extra).forEach((col, j) => cell(sheet, col, labels, extraLabels[j], 9, "General", first - 1));
    for (let line = 0; line < pageRows; line++) {
      const index = page * pageRows + line;
      const row = form.rows[index];
      const at = first + line;
      sheet.getRow(at).height = (spray ? 7.8 : 8.35) * mm;
      for (const [span, , field] of fields) {
        const derived = field === "kg" || field === "area";
        const value = field === "no" ? index + 1 : derived ? product(row, at, field === "kg") : row?.[field] ?? null;
        const fmt = derived || field === "unitKg" || field === "unitArea" ? "0.00"
          : field === "thickness" ? "0.0##" : !numeric.has(field) && field !== "no" ? "@" : "General";
        // Reserve two full lines for drawing suffixes and reuse notes, even on the shorter spray rows.
        const size = field === "code" || field === "note" ? (spray ? 8 : 8.5) : spray ? 10 : 11;
        cell(sheet, span, at, value, size, fmt);
      }
      const values = extra && row ? extraValues(row) : [];
      Array.from(extra).forEach((col, j) => cell(sheet, col, at, values[j] ?? null, 8.5, j === 1 ? "General" : "@"));
    }
  });
}

export async function writeProductionExcel(forms: ProductionForm[], logo: string): Promise<Uint8Array> {
  if (!forms.length) throw new Error("请先选择要导出的清单。");
  const book = new ExcelJS.Workbook();
  book.calcProperties.fullCalcOnLoad = true;
  const image = book.addImage({ base64: logo, extension: "png" });
  for (const form of forms) {
    const limit = rowLimit(form.revision);
    if (form.rows.length > limit) throw new Error(`每张清单最多支持 ${limit} 行，请拆分后导出。`);
    addSheet(book, image, form);
  }
  return new Uint8Array(await book.xlsx.writeBuffer());
}

// Read scalar data only. No source formulas, external links, macros or styles are copied.
function scalar(c: Cell): string {
  const value = c.type === ExcelJS.ValueType.Formula ? c.result : c.value;
  if (value === null || value === undefined) {
    if (c.type === ExcelJS.ValueType.Formula) throw new Error(`${c.address} 缺少公式结果，请在 Excel 重算并保存。`);
    return "";
  }
  if (typeof value === "number") {
    return /^0+$/.test(c.numFmt) ? String(value).padStart(c.numFmt.length, "0") : String(value);
  }
  if (typeof value === "string") return value.trim();
  if (typeof value === "object" && "richText" in value) return value.richText.map(part => part.text).join("").trim();
  if (typeof value === "object" && "hyperlink" in value) return value.text.trim();
  throw new Error(`${c.address} 的内容无法识别，请填写文字或数字。`);
}

function readSheet(sheet: Worksheet): ProductionForm {
  const text = (address: string) => scalar(sheet.getCell(address));
  const kind = formKinds.find(key => formTitles[key] === text("A1"));
  if (!kind) throw new Error(`“${sheet.name}”不是生产清单，请选择原表或导出的模板。`);
  const spray = kind === "spray";
  const head = spray ? 4 : 3;
  const { fields, extra } = formLayout(kind, text(extraColumns[kind][0] + "3") === extraLabels[0]);
  // A version on a local worksheet is a printed reference only. Never import engineering keys or sign-offs.
  const version: Pick<ProductionForm, "revision" | "units"> = {};
  if (extra) {
    const stamp = text(extra[0] + "1");
    const match = /^(?:V(\d+))?(?:\s*·\s*)?(?:(\d+)\s*台)?$/.exec(stamp);
    if (!match || (stamp && !match[1] && !match[2]) || match.slice(1).some(n => n && !Number.isSafeInteger(Number(n)))) {
      throw new Error(`${formTitles[kind]} 的工程版本或台数无法识别。`);
    }
    if (match[1]) version.revision = Number(match[1]);
    if (match[2]) version.units = Number(match[2]);
  }
  const limit = rowLimit(version.revision);
  const rows: ProductionRow[] = [];
  const header = (top: number) => {
    const expect = (ref: string, value: string, optional = false) => {
      const found = text(ref).replace(/\s/g, "");
      if (found !== value && !(optional && !found)) throw new Error(`${formTitles[kind]} ${ref} 应为“${value}”，请核对表头。`);
    };
    expect("A" + (top + 1), "订单号");
    expect("C" + (top + 1), "柜型");
    expect("E" + (top + 1), "规格尺寸");
    if (spray) {
      expect("J" + (top + 2), "重量(KG)");
      expect("L" + (top + 2), "面积(㎡)");
    }
    if (top !== 1) {
      const refs = ["B2", "D2", "F2"];
      if (extra) refs.push(extra[0] + "1");
      for (const ref of refs) {
        const repeated = sheet.getCell(ref[0] + (top + Number(ref[1]) - 1));
        if (repeated.formula !== mirrorFormula(ref) && text(ref) !== scalar(repeated)) {
          throw new Error(`${formTitles[kind]} 第 ${top} 行的续页信息与首页不符，请核对原表。`);
        }
      }
    }
    for (const [span, label, field] of fields) {
      expect(span[0] + (top + (isSubhead(kind, span) ? 3 : 2)), label, spray && field === "note");
    }
    Array.from(extra).forEach((col, j) => expect(col + (top + 2), extraLabels[j]));
  };
  header(1);
  const inputs = fields.filter(([, , field]) => isInput(field));
  const validColumns = new Set([...fields.map(([span]) => span[0]), ...extra].map(col => col.charCodeAt(0) - 64));
  let detailFrom = head + 1;
  sheet.eachRow((line, i) => {
    if (i < detailFrom) return;
    if ((i - 1) % (head + pageRows) === 0 && text("A" + i) === formTitles[kind]) {
      header(i);
      detailFrom = i + head;
      return;
    }
    line.eachCell((c, index) => {
      if (!validColumns.has(index) && scalar(c)) {
        throw new Error(`${formTitles[kind]} ${c.address} 不在模板列内，请核对原表。`);
      }
    });
    const data = inputs.map(([span, , key]) => ({ key, ref: span[0] + i, value: text(span[0] + i) }));
    const filled = data.filter(c => c.value);
    const info = Array.from(extra, col => text(col + i));
    if (!filled.length && !info.some(Boolean)) return;
    // The original spray workbook has a lone dot after the last numbered line.
    if (!extra && spray && i === head + pageRows + 1 && filled.length === 1 && filled[0].key === "per" && filled[0].value === ".") return;
    if (rows.length >= limit) throw new Error(`${formTitles[kind]} 超过 ${limit} 行，请拆分后再导入。`);
    const row = Object.fromEntries(data.map(({ ref, key, value }) => {
      if (!numeric.has(key)) return [key, value];
      const parsed = readNumber(value);
      if (parsed === undefined) {
        throw new Error(`${formTitles[kind]} ${ref} 应为非负数字，请核对原表。`);
      }
      return [key, parsed];
    })) as ProductionRow;
    if (extra) {
      const [unit, reused, marks] = info;
      const reuse = readNumber(reused);
      if (reuse === undefined) throw new Error(`${formTitles[kind]} ${extra[1]}${i} 利旧量应为非负数字。`);
      if (unit) row.unit = unit;
      if (reuse != null) row.reuse = reuse;
      const flags = marks.split(/\s+/).filter(Boolean);
      if (flags.some(flag => flag !== "待核" && flag !== "手调量")) {
        throw new Error(`${formTitles[kind]} ${extra[2]}${i} 的标记无法识别，请核对原表。`);
      }
      if (flags.includes("待核")) row.review = ["待核"];
      if (flags.includes("手调量")) row.manual = ["qty"];
    }
    rows.push(row);
  });
  // Only a linked technical completion can establish who prepared the list. Ignore every source signature.
  return { kind, order: text("B2"), cabinet: text("D2"), size: text("F2"), author: "", rows, ...version };
}

export async function readProductionExcel(source: ArrayBuffer): Promise<ProductionForm[]> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(source, { ignoreNodes: ["cols", "mergeCells", "drawing", "hyperlinks", "dataValidations", "conditionalFormatting"] });
  } catch {
    throw new Error("无法读取生产清单，请选择未加密的 .xlsx 文件。");
  }
  if (!book.worksheets.length) throw new Error("Excel 中没有工作表。");
  const forms = book.worksheets.map(readSheet);
  if (new Set(forms.map(form => form.kind)).size !== forms.length) throw new Error("工作簿中有重复的清单类型，请分开导入。");
  return forms;
}
