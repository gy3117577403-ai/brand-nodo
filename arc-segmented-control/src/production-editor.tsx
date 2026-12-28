import { memo, useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "./arc/button/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import {
  columns, formTitles, formTotals, isInput, maxFormRows, maxRevisionRows, numeric, pageRows, quantityLabel,
  type Field, type FormKind, type ProductionForm, type ProductionRow,
} from "./production-data";
import { applyEdit, detail, draftRows, fromRow, type CellKey, type DraftRow, type LocalBook } from "./production-edit";
import { decimal, rowText } from "./production-paper";
import { revisionName } from "./production-revision";

type Props = {
  form: ProductionForm;
  page: number;
  source?: LocalBook;
  origin: string;
  disabled: boolean;
  automatic?: ProductionForm;
  onApply: (next: LocalBook) => Promise<void>;
};

type Cell = HTMLInputElement | HTMLTextAreaElement;
const units: Record<string, string> = {
  unitKg: "kg", kg: "kg", unitArea: "㎡", area: "㎡", length: "mm", width: "mm", thickness: "mm",
};
const headers = [["order", "订单号"], ["cabinet", "柜型"], ["size", "规格尺寸"]] as const;

type DisplayColumn = [label: string, key: Field | "unit" | "theory" | "reuse"];
function editorColumns(kind: FormKind, linked: boolean): DisplayColumn[] {
  return columns[kind].flatMap<DisplayColumn>(([, label, key]) => {
    if (linked && key === "per") return [["单位", "unit"], ["单台量", "per"], ["理论量", "theory"], ["利旧量", "reuse"]];
    return [[linked && key === "qty" ? "实际量" : label, key]];
  });
}

const DetailRow = memo(function DetailRow({ fields, row, index, change, remove, reset, initial, focus }: {
  fields: DisplayColumn[]; row: DraftRow; index: number;
  change: (id: number, key: CellKey, value: string, automatic?: boolean) => void;
  remove: (index: number) => void;
  initial?: ProductionRow; reset: (id: number, original: ProductionRow) => void; focus: (id: number) => void;
}) {
  const line = "第 " + (index + 1) + " 行";
  return <tr onFocus={() => focus(row.id)}>
    {fields.map(([label, key]) => {
      if (key === "no") return <th key={key} scope="row">{index + 1}
        {!!row.source?.review?.length && <small className="eng-prod-pending">待核</small>}</th>;
      if (key === "theory") return <td key={key} className="eng-prod-derived">{row.theory ?? "—"}</td>;
      if (key !== "unit" && key !== "reuse" && !isInput(key)) return <td key={key} className="eng-prod-derived">
        {rowText(row.data ?? undefined, key, index) || "—"}
      </td>;
      const props = {
        "aria-label": line + label, "aria-invalid": row.invalid === key || undefined,
        value: row.values[key] ?? "", onChange: (e: React.ChangeEvent<Cell>) => change(row.id, key, e.target.value),
      };
      return <td key={key} data-adjusted={key === "qty" && row.manualQty || undefined}>
        {key === "reuse" || (key !== "unit" && numeric.has(key))
        ? <input {...props} type="text" inputMode="decimal" />
        : <textarea {...props} rows={1} spellCheck={false} />}
        {key === "qty" && row.manualQty && <button className="eng-prod-auto" type="button"
          aria-label={line + "恢复自动计算"} onClick={() => change(row.id, key, "", true)}>恢复联算</button>}
      </td>;
    })}
    <td>{initial && <button type="button" className="eng-prod-remove" title="恢复本版自动值" aria-label={line + "恢复本版自动值"}
      onClick={() => reset(row.id, initial)}><RotateCcw size={15} aria-hidden="true" /></button>}
      <button type="button" className="eng-prod-remove" aria-label={"删除" + line} title="删除此行"
      onClick={() => remove(index)}><Trash2 size={15} aria-hidden="true" /></button></td>
  </tr>;
});

function EditFields({ form, source, automatic, onApply, saving }: Pick<Props, "form" | "source" | "automatic" | "onApply"> & { saving: boolean }) {
  const { kind } = form;
  const linked = !!automatic;
  const limit = form.revision ? maxRevisionRows : maxFormRows;
  const [count, setCount] = useState(String(form.units ?? 1));
  const productionUnits = linked ? Number(count) : undefined;
  const [fieldsShown] = useState(() => editorColumns(kind, linked));
  const [header, setHeader] = useState({ order: form.order, cabinet: form.cabinet, size: form.size });
  const [rows, setRows] = useState(() => draftRows(form, productionUnits));
  const [focused, focus] = useState(0);
  const selected = rows.find(r => r.id === focused);
  const originals = useMemo(() => new Map(automatic?.rows.map(row => [row.key, row])), [automatic]);
  const keys = new Set(rows.map(r => r.source?.key));
  const missing = automatic?.rows.filter(row => !keys.has(row.key)) ?? [];
  const [error, setError] = useState("");
  const nextId = useRef(rows.length);
  const fields = useRef<HTMLDivElement>(null);
  const data = rows.flatMap(r => r.data ? [r.data] : []);
  const total = formTotals({ ...form, rows: data });
  const change = useCallback((id: number, key: CellKey, value: string, auto = false) => {
    setError("");
    setRows(old => old.map(r => r.id === id ? detail(kind, id, { ...r.values, [key]: value }, r.source,
      productionUnits, key === "qty" ? !auto : r.manualQty) : r));
  }, [kind, productionUnits]);
  const reset = useCallback((id: number, original: ProductionRow) => {
    setError("");
    setRows(old => old.map(r => r.id === id ? fromRow(kind, id, original, productionUnits) : r));
  }, [kind, productionUnits]);

  function resize(value: string) {
    setCount(value);
    setError("");
    setRows(old => old.map(r => detail(kind, r.id, r.values, r.source, Number(value), r.manualQty)));
  }

  function focusRow(index: number) {
    requestAnimationFrame(() => {
      const row = fields.current?.querySelectorAll("tbody tr")[index];
      (row?.querySelector<Cell>("textarea") ?? fields.current?.querySelector<HTMLElement>(".eng-prod-add"))?.focus();
    });
  }
  const remove = useCallback((index: number) => {
    setError("");
    setRows(old => old.filter((_, i) => i !== index));
    focusRow(Math.max(0, index - 1));
  }, []);
  function add() {
    if (rows.length >= limit) return;
    setError("");
    const manual: ProductionRow | undefined = linked ? {
      key: "manual/" + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join(""),
      name: "", code: "", material: "", qty: null, per: null, note: "", origin: "手工新增",
    } : undefined;
    setRows([...rows, detail(kind, nextId.current++, linked ? { unit: "件", reuse: "0" } : {}, manual, productionUnits)]);
    focusRow(rows.length);
  }
  function move(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "Enter" || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 ||
      !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) return;
    e.preventDefault();
    const cells = Array.from(e.currentTarget.querySelectorAll<Cell>("input:not([readonly]), textarea"));
    const index = cells.indexOf(e.target);
    const next = cells[index + (e.shiftKey ? -1 : 1)];
    if (next) {
      next.focus();
      next.select();
    } else if (!e.shiftKey) add();
  }
  async function apply() {
    try {
      if (linked && !/^[0-9]{1,6}$/.test(count)) throw new Error("生产台数应为 1 至 999999 的整数。");
      await onApply(applyEdit(source, kind, header, rows, productionUnits));
    } catch (e) {
      const message = e instanceof Error ? e.message : "请检查清单内容。";
      setError(message);
      const invalid = fields.current?.querySelector<Cell>('[aria-invalid="true"]');
      const match = Array.from(fields.current?.querySelectorAll<Cell>("textarea, input") ?? [])
        .find(cell => {
          const label = cell.getAttribute("aria-label") || cell.labels?.[0]?.textContent;
          return label && message.includes(label);
        });
      (invalid ?? match)?.focus();
    }
  }
  return <div className="eng-prod-fields" ref={fields} data-linked={linked} onKeyDown={move} aria-busy={saving}>
    <div className="eng-prod-header">
      {headers.map(([key, label]) => <Input key={key} label={label} value={header[key]} autoComplete="off"
        readOnly={linked && key !== "order"}
        onChange={e => { setError(""); setHeader({ ...header, [key]: e.target.value }); }} />)}
      {linked && <Input label="生产台数" inputMode="numeric" value={count} onChange={e => resize(e.target.value)} />}
      <Input label="制单" readOnly value={form.author} tabIndex={-1} title="关联技术任务完成后按实际完成人填写" />
    </div>
    <div className="eng-prod-linebar">
      <strong>清单明细</strong><span>{linked ? "实际量 = 单台量 × 生产台数 − 本工序利旧量，可手调" : "回车进入下一格"}</span>
      {!!missing.length && <Button type="button" size="sm" variant="ghost"
        onClick={() => {
          setRows([...rows, ...missing.map(row => fromRow(kind, nextId.current++, row, productionUnits))]);
          setError(""); focusRow(rows.length);
        }}>恢复已删 {missing.length} 行</Button>}
      <Button className="eng-prod-add" type="button" variant="secondary" size="sm" onClick={add}
        disabled={rows.length >= limit}><Plus size={15} aria-hidden="true" />添加一行</Button>
    </div>
    <div className="eng-prod-scroll">
      <table data-workbench-table-off="" aria-label={formTitles[kind] + "明细"} data-kind={kind}>
        <colgroup>{fieldsShown.map(([, key]) => <col key={key} data-field={key}/>)}<col data-field="remove"/></colgroup>
        <thead><tr>{fieldsShown.map(([label, key]) =>
          <th key={key} scope="col">{label}{units[key] && <small>{units[key]}</small>}</th>)}
          <th scope="col">操作</th></tr></thead>
        <tbody>{rows.map((row, i) => <DetailRow fields={fieldsShown} row={row} index={i} key={row.id}
          change={change} remove={remove} focus={focus} initial={originals.get(row.source?.key)} reset={reset}/>)}</tbody>
      </table>
      {!rows.length && <p>暂无明细，点击“添加一行”开始填写。</p>}
    </div>
    {linked && selected?.source && <div className="eng-prod-row-info">
      <strong>{selected.source.origin}</strong>
      {!!selected.source.review?.length && <span>{selected.source.review.join("，")}</span>}
    </div>}
    {error && <div className="eng-prod-error" role="alert">{error}</div>}
    <div className="eng-prod-footer">
      <div className="eng-prod-sums" aria-live="polite">
        <span>合计数量 <b>{linked ? quantityLabel({ ...form, rows: data }) || "—" : total.qty ?? "—"}</b></span>
        {kind === "spray" && <>
          <span>重量 <b>{decimal(total.kg) || "—"}</b> kg</span>
          <span>面积 <b>{decimal(total.area) || "—"}</b> ㎡</span>
          {data.some(r => !r.unitKg) && <span>重量待核</span>}
        </>}
      </div>
      <div className="eng-prod-buttons">
        <DialogClose asChild><Button type="button" variant="secondary" disabled={saving}>取消</Button></DialogClose>
        <Button type="button" className="eng-primary-action" disabled={saving} onClick={() => void apply()}>
          {saving ? "正在保存…" : linked ? "保存到 " + revisionName(form.revision!) : "应用"}</Button>
      </div>
    </div>
  </div>;
}

export function ProductionEditor({ form, page, source, origin, disabled, automatic, onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [saving, setSaving] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (saving) return; if (next) setSession(s => s + 1); setOpen(next); }}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" disabled={disabled} className="eng-primary-action">
        <Pencil size={14} aria-hidden="true" />编辑
      </Button>
    </DialogTrigger>
    <DialogContent className="arc-workbench-theme eng-theme eng-production-editor" title={"编辑" + formTitles[form.kind]}
      description={automatic ? origin + " · 订单号和台数用于三张清单，其他调整只影响本张，不改模型、BOM 或成本。"
        : origin + " · 本组清单共用表头，仅在本页修改，离开前请导出 Excel 留存。"} closeLabel="关闭编辑"
      onPointerDownOutside={event => event.preventDefault()}
      onEscapeKeyDown={event => {
        if (event.isComposing || event.keyCode === 229) event.preventDefault();
        event.stopPropagation();
      }}
      onOpenAutoFocus={event => {
        event.preventDefault();
        const row = (event.target as HTMLElement).querySelectorAll("tbody tr")[page * pageRows];
        const first = row?.querySelector<HTMLElement>("textarea");
        first?.focus({ preventScroll: true });
        if (page) first?.scrollIntoView({ block: "start" });
      }}>
      <EditFields key={session} form={form} source={source} automatic={automatic} saving={saving}
        onApply={async next => {
          setSaving(true);
          try { await onApply(next); setOpen(false); } finally { setSaving(false); }
        }} />
    </DialogContent>
  </Dialog>;
}
