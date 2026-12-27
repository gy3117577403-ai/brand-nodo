/** Printable production forms. Quantities are the actual work for each operation.
 * A reused part may need coating without needing a new blank. */
export type FormKind = "spray" | "cut" | "parts";
export const formTitles: Record<FormKind, string> = {
  spray: "外协喷塑清单", cut: "下料清单", parts: "物料清单",
};
export const formKinds = Object.keys(formTitles) as FormKind[];
export const pageRows = 20;
export const maxFormRows = 500;

// Physical columns in the source workbooks, including the merged name and drawing cells, in mm.
export const formWidths: Record<FormKind, number[]> = {
  spray: [12, 31, 9, 26, 17, 16, 20, 14, 15, 16, 16, 17, 17, 27, 32],
  cut: [14, 46, 14, 40, 22, 18, 18, 18, 20, 33, 39],
  parts: [14, 46, 14, 41, 42, 38, 20, 20, 35],
};

export type ProductionRow = {
  code: string; name: string; material: string; per: number | null; qty: number | null; note: string;
  unitKg?: number | null; unitArea?: number | null; finish?: string;
  length?: number | null; width?: number | null; thickness?: number | null; spec?: string;
};

export type ProductionForm = {
  kind: FormKind; order: string; cabinet: string; size: string; author: string; rows: ProductionRow[];
};

// The same column spans drive the editable workbooks, import and both paper renderers.
export type Field = keyof ProductionRow | "no" | "kg" | "area";
export type Column = [span: string, label: string, field: Field];
export const numeric = new Set<Field>(["per", "qty", "unitKg", "unitArea", "length", "width", "thickness"]);
export const isInput = (field: Field): field is keyof ProductionRow =>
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

export function blankForm(kind: FormKind): ProductionForm {
  return { kind, order: "", cabinet: "", size: "", author: "", rows: [] };
}

// Keep Excel's 15 significant digits. Round to the displayed places only after summing.
export const sheetValue = (n: number) => Number(n.toPrecision(15));

export function formTotals({ rows }: ProductionForm) {
  function total(key?: "unitKg" | "unitArea") {
    if (!rows.length) return null;
    let sum = 0;
    for (const row of rows) {
      const factor = key ? row[key] : 1;
      if (row.qty == null || factor == null) return null;
      sum += row.qty * factor;
    }
    return sheetValue(sum);
  }
  return { qty: total(), kg: total("unitKg"), area: total("unitArea") };
}

export function formPages(form: ProductionForm) {
  return Math.max(1, Math.ceil(form.rows.length / pageRows));
}
