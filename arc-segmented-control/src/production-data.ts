/** Printable production forms. Quantities are the actual work for each operation.
 * A reused part may need coating without needing a new blank. */
export type FormKind = "spray" | "cut" | "parts";
export const formTitles: Record<FormKind, string> = {
  spray: "外协喷塑清单", cut: "下料清单", parts: "物料清单",
};
export const formKinds = Object.keys(formTitles) as FormKind[];
export const pageRows = 20;
export const maxFormRows = 500;
// A revision can include a 1,500-line BOM plus model parts and linked hardware.
export const maxRevisionRows = 2000;

// Physical columns in the source workbooks, including the merged name and drawing cells, in mm.
export const formWidths: Record<FormKind, number[]> = {
  spray: [12, 31, 9, 26, 17, 16, 20, 14, 15, 16, 16, 17, 17, 27, 32],
  cut: [14, 46, 14, 40, 22, 18, 18, 18, 20, 33, 39],
  parts: [14, 46, 14, 41, 42, 38, 20, 20, 35],
};

export type ProductionCells = {
  code: string; name: string; material: string; per: number | null; qty: number | null; note: string;
  unitKg?: number | null; unitArea?: number | null; finish?: string;
  length?: number | null; width?: number | null; thickness?: number | null; spec?: string;
};

export type ProductionRow = ProductionCells & {
  key?: string; unit?: string; reuse?: number; review?: string[]; origin?: string; manual?: string[];
};

export type ProductionForm = {
  kind: FormKind; order: string; cabinet: string; size: string; author: string; rows: ProductionRow[];
  units?: number; revision?: number;
};

// The same column spans drive the editable workbooks, import and both paper renderers.
export type Field = keyof ProductionCells | "no" | "kg" | "area";
export type Column = [span: string, label: string, field: Field];
export const numeric = new Set<Field>(["per", "qty", "unitKg", "unitArea", "length", "width", "thickness"]);
export const isInput = (field: Field): field is keyof ProductionCells =>
  field !== "no" && field !== "kg" && field !== "area";

// Both a spreadsheet cell and an editor cell can be empty. A missing value is never a measured zero.
export function readNumber(value: string) {
  if (!value) return null;
  const n = Number(value);
  if (!/^\+?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(n)) {
    return undefined;
  }
  return n;
}

export const columns: Record<FormKind, Column[]> = {
  spray: [
    ["A", "序号", "no"], ["BC", "图号", "code"], ["DEF", "名称", "name"], ["G", "材料", "material"],
    ["H", "件/台", "per"], ["I", "数量", "qty"], ["J", "单重", "unitKg"], ["K", "总重", "kg"],
    ["L", "单面积", "unitArea"], ["M", "总面积", "area"], ["N", "表面处理", "finish"], ["O", "备注", "note"],
  ],
  cut: [
    ["A", "序号", "no"], ["B", "图号", "code"], ["CD", "名称", "name"], ["E", "长", "length"],
    ["F", "宽", "width"], ["G", "厚", "thickness"], ["H", "件/台", "per"], ["I", "数量", "qty"],
    ["J", "材料", "material"], ["K", "备注", "note"],
  ],
  parts: [
    ["A", "序号", "no"], ["B", "物料编码", "code"], ["CD", "物料名称", "name"], ["E", "规格及型号", "spec"],
    ["F", "材料", "material"], ["G", "件/台", "per"], ["H", "数量", "qty"], ["I", "备注", "note"],
  ],
};

// Keep every original cell address. Only versioned lists have three extra columns, still on one A4 landscape page.
const versionWidths: Record<FormKind, number[]> = {
  spray: [12, 29, 9, 20, 17, 14, 20, 12, 14, 13, 14, 14, 14, 22, 26, 10, 12, 13],
  cut: [14, 40, 14, 29, 20, 18, 16, 15, 18, 29, 34, 10, 15, 13],
  parts: [14, 39, 14, 36, 42, 29, 19, 19, 32, 10, 15, 15],
};
export const extraColumns = { spray: "PQR", cut: "LMN", parts: "JKL" };
export const extraLabels = ["单位", "利旧", "标记"];

export function versioned(form: ProductionForm) {
  return form.revision != null || form.units != null || form.rows.some(r =>
    r.unit != null || r.reuse != null || r.review?.length || r.manual?.length);
}

export function formLayout(kind: FormKind, linked: boolean) {
  const fields = columns[kind];
  const extra = linked ? extraColumns[kind] : "";
  const last = extra.slice(-1);
  return {
    widths: linked ? versionWidths[kind] : formWidths[kind],
    fields: !linked ? fields : fields.map(([span, label, field]): Column =>
      [span, field === "per" ? "单台量" : field === "qty" ? "实际量" : label, field]),
    extra,
    quantity: kind === "parts" ? "I" + last : kind === "cut" ? "J" : "I",
    summary: kind === "parts" ? "" : kind === "cut" ? "K" + last : "N" + (last || "O"),
  };
}

export function versionLabel(form: ProductionForm) {
  return [form.revision == null ? "" : "V" + String(form.revision).padStart(2, "0"),
    form.units == null ? "" : form.units + " 台"].filter(Boolean).join(" · ");
}

export function extraValues(row: ProductionRow) {
  const flags = [];
  if (row.review?.length || !row.unit?.trim() || row.qty == null) flags.push("待核");
  if (row.manual?.includes("qty")) flags.push("手调量");
  return [row.unit?.trim() || "", row.reuse ?? null, flags.join("\n")];
}

export function blankForm(kind: FormKind): ProductionForm {
  return { kind, order: "", cabinet: "", size: "", author: "", rows: [] };
}

// Keep Excel's 15 significant digits. Round to the displayed places only after summing.
export const sheetValue = (n: number) => Number(n.toPrecision(15));

// Keep fractional lengths and areas stable across long production batches.
function sumValues(values: number[]) {
  let sum = 0, lost = 0;
  for (const value of values) {
    const add = value - lost;
    const next = sum + add;
    lost = (next - sum) - add;
    sum = next;
  }
  return sheetValue(sum);
}

// qty is the actual operation quantity. Reuse has already been taken into account by that operation.
function unitTotals(form: ProductionForm) {
  const groups = new Map<string, number[]>();
  const legacy = !versioned(form);
  for (const row of form.rows) {
    const unit = legacy ? "件" : row.unit?.trim();
    if (!unit || row.qty == null) return new Map<string, number>();
    if (!groups.has(unit)) groups.set(unit, []);
    groups.get(unit)!.push(row.qty);
  }
  return new Map(Array.from(groups, ([unit, values]) => [unit, sumValues(values)]));
}

export function quantityLabel(form: ProductionForm): string {
  return Array.from(unitTotals(form), ([unit, sum]) => sum + " " + unit).join(" · ");
}

// A long list of distinct units cannot fit safely into a single fixed-height header.
export function printedQuantity(form: ProductionForm) {
  const value = quantityLabel(form);
  return value.replace(/[^\x00-\x7F]/g, "xx").length > 60 ? "按单位见明细" : value;
}

export function formTotals(form: ProductionForm) {
  const { rows } = form;
  const counts = unitTotals(form);
  function total(key: "unitKg" | "unitArea") {
    if (!rows.length) return null;
    const values: number[] = [];
    for (const row of rows) {
      const factor = row[key];
      if (row.qty == null || factor == null) return null;
      values.push(row.qty * factor);
    }
    return sumValues(values);
  }
  return { qty: counts.size === 1 ? [...counts.values()][0] : null, kg: total("unitKg"), area: total("unitArea") };
}

export function formPages(form: ProductionForm) {
  return Math.max(1, Math.ceil(form.rows.length / pageRows));
}
