import {
  extraLabels, extraValues, formLayout, formPages, formTitles, formTotals, pageRows, printedQuantity,
  sheetValue, versioned, versionLabel,
  type Field, type ProductionForm, type ProductionRow,
} from "./production-data";

// All positions use millimetres from the upper left corner of the physical page.
export const paperSize = { width: 297, height: 210 };
export const lineWidth = 0.25;
export type PaperText = { value: string; x: number; y: number; size: number; width: number; bold: boolean };
export type ProductionPage = {
  logo: { x: number; y: number; width: number; height: number };
  grid: [number, number, number, number][];
  texts: PaperText[];
};

const halfUnits = (c: string) => c.charCodeAt(0) < 128 ? 1 : 2;
const units = (s: string) => Array.from(s).reduce((sum, c) => sum + halfUnits(c), 0);
const fixed = new Intl.NumberFormat("en-US", { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const decimal = (n: number | null | undefined) => n == null ? "" : fixed.format(sheetValue(n));
const plain = (n: number | null | undefined) => n == null ? "" : String(n);

export function rowText(row: ProductionRow | undefined, field: Field, index: number) {
  if (field === "no") return String(index + 1);
  if (!row) return "";
  if (field === "unitArea" || field === "unitKg") return decimal(row[field]);
  if (field === "kg" || field === "area") {
    const unit = field === "kg" ? row.unitKg : row.unitArea;
    return unit == null || row.qty == null ? "" : decimal(unit * row.qty);
  }
  const value = row[field];
  if (typeof value !== "number") return value || "";
  return field === "thickness" && Number.isInteger(value) ? value.toFixed(1) : plain(value);
}

// Prefer breaking drawing codes before the order suffix, then balance the two lines.
// Keep the original characters, including literal '<', '&' and leading zeros.
function wrap(value: string, max: number) {
  if (value.includes("\n")) return value.split("\n");
  const chars = Array.from(value);
  const count = units(value);
  let best = Infinity, split = 0, left = 0;
  for (let i = 1; i < chars.length; i++) {
    left += halfUnits(chars[i - 1]);
    const right = count - left;
    if (Math.max(left, right) > max) continue;
    const score = Math.abs(left - right) - (chars[i] === "(" ? max : chars[i - 1] === "+" ? 4 : 0);
    if (score < best) { best = score; split = i; }
  }
  return split ? [chars.slice(0, split).join(""), chars.slice(split).join("")] : [value];
}

function fitText(texts: PaperText[], value: string, x: number, y: number, width: number, height: number,
                 em: number, bold: boolean, field: string) {
  if (!value) return;
  const space = width - 1.4;
  const normalized = value.replace(/\r\n?/g, "\n").replace(/\t/g, " ");
  const lines = !normalized.includes("\n") && units(normalized) * em * (normalized.includes("(") ? .5 : .45) <= space
    ? [normalized] : wrap(normalized, Math.floor(space / 1.14));
  const longest = Math.max(1, ...lines.map(units));
  const size = Math.min(em, (height - .65) / (lines.length * 1.06), space * 2 / (longest * .86));
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(normalized)) {
    throw new Error(field + "含有无法打印的控制字符，请清理后重试。");
  }
  if (size < 2.6 || lines.length > 2) {
    throw new Error(field + "超出两行打印范围，请缩短内容后重试。");
  }
  lines.forEach((line, i) => {
    if (!line) return;
    texts.push({ value: line, x: x + width / 2,
      y: y + height / 2 + (i - (lines.length - 1) / 2) * size * 1.07,
      size, width: Math.min(space, units(line) * size / 2), bold });
  });
}

export function productionPage(form: ProductionForm, page: number, inputLines?: number[]): ProductionPage {
  const { kind } = form;
  const spray = kind === "spray";
  const cut = kind === "cut";
  const total = formTotals(form);
  if (Object.values(total).some(n => n != null && !Number.isFinite(n))) {
    throw new Error(formTitles[kind] + "合计超出数值范围，请核对数量和单件数据。");
  }
  const pages = formPages(form);
  const { widths, fields, extra, quantity, summary } = formLayout(kind, versioned(form));
  const rowHeight = spray ? 7.8 : 8.35;
  const headerHeight = spray ? 11 : rowHeight;
  const left = (paperSize.width - widths.reduce((a, b) => a + b, 0)) / 2;
  const top = (paperSize.height - 13.5 - headerHeight * 2 - pageRows * rowHeight) / 2;
  const logo = { x: left, y: top + .75, width: 29.8, height: 12 };
  const texts: PaperText[] = [], grid: ProductionPage["grid"] = [];
  const xs = [left];
  for (const w of widths) xs.push(xs[xs.length - 1] + w);
  const x = (c: string) => xs[c.charCodeAt(0) - 65];
  const end = (span: string) => xs[span.charCodeAt(span.length - 1) - 64];
  const title = formTitles[kind];
  const titleEnd = spray ? "L" : cut ? "I" : "G";
  const by = spray ? "M" : cut ? "J" : "H";
  fitText(texts, title, left, top, end(titleEnd) - left, 13.5, 6, true, title);
  fitText(texts, "制单：", x(by), top, end(by) - x(by), 13.5, 3.6, true, "制单");
  const authorEnd = extra ? x(extra) : xs.at(-1)!;
  fitText(texts, form.author, end(by), top, authorEnd - end(by), 13.5, 3.6, false, "制单人");
  if (extra) fitText(texts, versionLabel(form), x(extra), top, end(extra) - x(extra), 13.5, 3.4, true, "工程版本");
  const info = top + 13.5, labels = info + headerHeight, first = labels + headerHeight;
  const bottom = first + pageRows * rowHeight;
  const horizontal = (y: number) => grid.push([left, y, xs.at(-1)!, y]);
  horizontal(info);
  horizontal(labels);
  grid.push([left, info, left, bottom]);
  const amount = extra ? printedQuantity(form) : plain(total.qty);
  const separate = summary && amount && total.qty == null;
  const header: [string, string][] = [
    ["A", "订单号"], ["B", form.order], ["C", "柜型"], ["D", form.cabinet],
    ["E", "规格尺寸"], [cut ? "FH" : "FG", form.size],
    [cut ? "I" : "H", spray ? "合计\n数量" : "合计数量"], [quantity, separate ? "按单位" : amount],
  ];
  if (spray) header.push(["J", "合计\n重量"], ["K", decimal(total.kg)],
    ["L", "合计\n面积"], ["M", decimal(total.area)]);
  if (summary) header.push([summary, separate ? amount : ""]);
  header.forEach(([span, value], index) => {
    grid.push([end(span), info, end(span), labels]);
    fitText(texts, value, x(span), info, end(span) - x(span), headerHeight,
      span === "B" ? 3.45 : spray ? 3.4 : 3.85, true, title + "表头" + (index % 2 ? header[index - 1][1] : value));
  });
  if (spray) {
    grid.push([x("J"), labels + 5.5, end("M"), labels + 5.5]);
    fitText(texts, "重量(KG)", x("J"), labels, end("K") - x("J"), 5.5, 3.4, true, "重量");
    fitText(texts, "面积(㎡)", x("L"), labels, end("M") - x("L"), 5.5, 3.4, true, "面积");
  }
  for (let i = 0; i <= pageRows; i++) horizontal(first + rowHeight * i);
  const detail: [string, string, Field | number][] = [...fields];
  Array.from(extra).forEach((span, j) => detail.push([span, extraLabels[j], j]));
  for (const [span, label] of detail) {
    const mid = spray && ["J", "K", "L", "M"].includes(span);
    grid.push([end(span), labels + (spray && (span === "J" || span === "L") ? 5.5 : 0), end(span), bottom]);
    fitText(texts, label, x(span), labels + (mid ? 5.5 : 0), end(span) - x(span),
      mid ? 5.5 : headerHeight, spray ? 3.35 : 3.85, true, label);
  }
  for (let i = 0; i < pageRows; i++) {
    const index = page * pageRows + i;
    const row = form.rows[index];
    const extraData = row && extra ? extraValues(row) : [];
    for (const [span, label, field] of detail) {
      const value = typeof field === "number" ? String(extraData[field] ?? "") : rowText(row, field, index);
      const em = field === "code" ? 3.35 : spray ? 3.4 : 3.8;
      fitText(texts, value, x(span), first + i * rowHeight, end(span) - x(span), rowHeight, em,
        true, title + "第 " + (inputLines?.[index] ?? index + 1) + " 行" + label);
    }
  }
  if (pages > 1) fitText(texts, String(page + 1) + " / " + pages, left + 33, top, 25, 13.5, 3.35, false, "页码");
  return { logo, texts, grid };
}

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const n = (v: number) => +v.toFixed(3);

export function pageSvg({ logo, grid, texts }: ProductionPage, image: string) {
  const path = grid.map(([a,b,c,d]) => "M" + n(a) + " " + n(b) + "L" + n(c) + " " + n(d)).join("");
  const labels = texts.map(t => '<text x="' + n(t.x) + '" y="' + n(t.y + .34 * t.size) + '" font-size="' +
    n(t.size) + '" font-weight="' + (t.bold ? 700 : 400) + '" textLength="' + n(t.width) +
    '" lengthAdjust="spacingAndGlyphs">' + escape(t.value) + '</text>').join("");
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210" width="297mm" height="210mm">' +
    '<rect width="297" height="210" fill="white"/><image href="' + image + '" x="' + logo.x + '" y="' + logo.y +
    '" width="' + logo.width + '" height="' + logo.height + '" preserveAspectRatio="none"/>' +
    '<path fill="none" stroke="black" stroke-width="' + lineWidth + '" d="' + path + '"/>' +
    '<g fill="black" font-family="SimSun, Songti SC, serif" text-anchor="middle" xml:space="preserve">' + labels + '</g></svg>';
}
