import {
  blankForm, columns, formKinds, formPages, formTitles, isInput, maxFormRows, numeric, readNumber,
  maxRevisionRows, sheetValue, type FormKind, type ProductionCells, type ProductionForm, type ProductionRow,
} from "./production-data";
import { productionPage } from "./production-paper";

export type Workbook = Partial<Record<FormKind, ProductionForm>>;
export type LocalBook = { book: Workbook; edited: FormKind[]; fromExcel?: FormKind[] };
export type Header = Pick<ProductionForm, "order" | "cabinet" | "size">;
export type CellKey = keyof ProductionCells | "unit" | "reuse";
type Values = Partial<Record<CellKey, string>>;
export type DraftRow = {
  id: number; values: Values; data: ProductionRow | null; invalid?: CellKey; source?: ProductionRow;
  manualQty?: boolean; theory?: number | null;
};

export function draftRow(kind: FormKind, id: number, values: Values = {}): DraftRow {
  const fields: [string, string | number | null][] = [];
  let invalid: CellKey | undefined;
  let filled = false;
  for (const [, , key] of columns[kind]) {
    if (!isInput(key)) continue;
    const text = (values[key] ?? "").trim();
    if (text) filled = true;
    const value = numeric.has(key) ? readNumber(text) : text;
    if (value === undefined) invalid ??= key;
    fields.push([key, value ?? null]);
  }
  return { id, values, data: filled ? Object.fromEntries(fields) as ProductionCells : null, invalid };
}

export function planned(per: number | null, units: number, reuse = 0) {
  if (per == null || !Number.isSafeInteger(units) || units < 1) return null;
  const amount = sheetValue(sheetValue(per * units) - reuse);
  return amount < 0 ? null : amount;
}

export function detail(kind: FormKind, id: number, values: Values, source?: ProductionRow,
  units?: number, manualQty = !!source?.manual?.includes("qty")): DraftRow {
  const draft = draftRow(kind, id, values);
  draft.source = source;
  if (units === undefined) {
    // A re-imported worksheet retains its printed information, never a project identity.
    if (draft.data && source) draft.data = { ...source, ...draft.data };
    return draft;
  }
  const reuse = readNumber(values.reuse?.trim() || "0");
  const theory = planned(draft.data?.per ?? null, units);
  if (reuse == null || (reuse > 0 && (theory == null || reuse > theory))) draft.invalid ??= "reuse";
  if (draft.data) {
    const row = { ...source, ...draft.data, unit: (values.unit ?? "").trim(), reuse: reuse ?? 0 };
    row.manual = (source?.manual ?? []).filter(key => key !== "qty");
    if (manualQty) row.manual.push("qty");
    else {
      row.qty = planned(row.per, units, row.reuse);
      draft.values = { ...values, qty: String(row.qty ?? "") };
    }
    draft.data = row;
  }
  return { ...draft, theory, manualQty };
}

export function fromRow(kind: FormKind, id: number, row: ProductionRow, units?: number) {
  return detail(kind, id, Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, String(value ?? "")])), row, units);
}

export function draftRows(form: ProductionForm, units?: number) {
  if (!form.rows.length && units === undefined) return [draftRow(form.kind, 0)];
  return form.rows.map((row, index) => fromRow(form.kind, index, row, units));
}

export function saveRows(form: ProductionForm) {
  return form.rows.map(row => {
    const fields = columns[form.kind].flatMap(([, , field]) => isInput(field) ? [[field, row[field]]] : []);
    return { ...Object.fromEntries(fields), key: row.key, reuse: row.reuse ?? 0, unit: row.unit ?? "",
      manualQty: !!row.manual?.includes("qty") };
  });
}

// Offer the existing header in the editor only. Missing worksheets still preview and export as blank.
export function sheetForEdit(book: Workbook | undefined, kind: FormKind): ProductionForm {
  if (book?.[kind]) return book[kind];
  const first = book && Object.values(book)[0];
  const blank = blankForm(kind);
  return first ? { ...blank, order: first.order, cabinet: first.cabinet, size: first.size } : blank;
}

// Validate the whole change before replacing the preview. Only the order header is shared.
// A missing worksheet in a partial import stays missing until it is explicitly filled in.
export function applyEdit(source: LocalBook | undefined, kind: FormKind, header: Header, draft: DraftRow[], units?: number): LocalBook {
  if (units !== undefined && (!Number.isSafeInteger(units) || units < 1 || units > 999999)) {
    throw new Error("生产台数应为 1 至 999999 的整数。");
  }
  const limit = source?.book[kind]?.revision ? maxRevisionRows : maxFormRows;
  if (draft.length > limit) throw new Error("每张清单最多支持 " + limit + " 行。");
  const rows: ProductionRow[] = [];
  const lineNumbers: number[] = [];
  for (const [index, entry] of draft.entries()) {
    if (entry.invalid) {
      if (entry.invalid === "reuse") throw new Error("第 " + (index + 1) + " 行利旧量应在 0 和理论量之间。");
      const label = columns[kind].find(([, , key]) => key === entry.invalid)![1];
      throw new Error("第 " + (index + 1) + " 行" + label + "应为非负数字。");
    }
    if (entry.data) {
      if (units !== undefined && !entry.data.name) throw new Error("第 " + (index + 1) + " 行请填写名称。");
      rows.push(entry.data);
      lineNumbers.push(index + 1);
    } else if (units !== undefined && entry.source && !entry.source.key?.startsWith("manual/")) {
      throw new Error("第 " + (index + 1) + " 行已清空，如需删除请点行末删除。");
    }
  }
  const info = { order: header.order.trim(), cabinet: header.cabinet.trim(), size: header.size.trim() };
  const book: Workbook = {};
  const edited = new Set(source?.edited);
  for (const k of formKinds) {
    const old = source?.book[k];
    if (source && !old && k !== kind) continue;
    const current = { ...blankForm(k), ...old, ...info, author: "", rows: k === kind ? rows : old?.rows ?? [] };
    if (units !== undefined) {
      current.units = units;
      current.author = old?.author ?? "";
      if (k !== kind) current.rows = current.rows.map(row => {
        const auto = planned(row.per, units, row.reuse);
        if (auto == null && row.reuse && planned(row.per, old?.units ?? units, row.reuse) != null) {
          throw new Error(formTitles[k] + "的「" + row.name + "」利旧超出理论量，请先调整。");
        }
        return row.manual?.includes("qty") ? row : { ...row, qty: auto };
      });
    }
    // Check each present layout. Print errors refer to the editor's row numbers, including empty lines.
    for (let i = 0; i < formPages(current); i++) productionPage(current, i, k === kind ? lineNumbers : undefined);
    book[k] = current;
    if (k === kind || (old && (old.order !== info.order || old.cabinet !== info.cabinet || old.size !== info.size))) {
      edited.add(k);
    }
  }
  return { ...source, book, edited: [...edited] };
}
