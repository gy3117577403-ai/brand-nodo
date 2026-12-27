import {
  blankForm, columns, formKinds, formPages, formTitles, isInput, maxFormRows, numeric, readNumber,
  type FormKind, type ProductionForm, type ProductionRow,
} from "./production-data";
import { productionPage } from "./production-paper";

export type Workbook = Partial<Record<FormKind, ProductionForm>>;
export type LocalBook = { book: Workbook; edited: FormKind[]; fromExcel?: FormKind[] };
export type Header = Pick<ProductionForm, "order" | "cabinet" | "size">;
export type CellKey = keyof ProductionRow;
type Values = Partial<Record<CellKey, string>>;
export type DraftRow = { id: number; values: Values; data: ProductionRow | null; invalid?: CellKey };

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
  return { id, values, data: filled ? Object.fromEntries(fields) as ProductionRow : null, invalid };
}

export function draftRows(form: ProductionForm) {
  if (!form.rows.length) return [draftRow(form.kind, 0)];
  return form.rows.map((row, index) => draftRow(form.kind, index,
    Object.fromEntries(Object.entries(row).map(([key, value]) => [key, String(value ?? "")]))));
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
export function applyEdit(source: LocalBook | undefined, kind: FormKind, header: Header, draft: DraftRow[]): LocalBook {
  if (draft.length > maxFormRows) throw new Error("每张清单最多支持 " + maxFormRows + " 行。");
  const rows: ProductionRow[] = [];
  const lineNumbers: number[] = [];
  for (const [index, entry] of draft.entries()) {
    if (entry.invalid) {
      const label = columns[kind].find(([, , key]) => key === entry.invalid)![1];
      throw new Error("第 " + (index + 1) + " 行" + label + "应为非负数字。");
    }
    if (entry.data) {
      rows.push(entry.data);
      lineNumbers.push(index + 1);
    }
  }
  const info = { order: header.order.trim(), cabinet: header.cabinet.trim(), size: header.size.trim() };
  const book: Workbook = {};
  const edited = new Set(source?.edited);
  for (const k of formKinds) {
    const old = source?.book[k];
    if (source && !old && k !== kind) continue;
    const current = { ...blankForm(k), ...info, rows: k === kind ? rows : old?.rows ?? [] };
    // Check each present layout. Print errors refer to the editor's row numbers, including empty lines.
    for (let i = 0; i < formPages(current); i++) productionPage(current, i, k === kind ? lineNumbers : undefined);
    book[k] = current;
    if (k === kind || (old && (old.order !== info.order || old.cabinet !== info.cabinet || old.size !== info.size))) {
      edited.add(k);
    }
  }
  return { ...source, book, edited: [...edited] };
}
