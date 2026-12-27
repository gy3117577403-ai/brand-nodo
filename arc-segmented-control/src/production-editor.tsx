import { memo, useCallback, useRef, useState, type KeyboardEvent } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "./arc/button/button";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import {
  columns, formTitles, formTotals, isInput, maxFormRows, numeric, pageRows, type FormKind, type ProductionForm,
} from "./production-data";
import { applyEdit, draftRow, draftRows, type CellKey, type DraftRow, type LocalBook } from "./production-edit";
import { decimal, rowText } from "./production-paper";

type Props = {
  form: ProductionForm;
  page: number;
  source?: LocalBook;
  origin: string;
  disabled: boolean;
  onApply: (next: LocalBook) => void;
};

type Cell = HTMLInputElement | HTMLTextAreaElement;
const units: Record<string, string> = {
  unitKg: "kg", kg: "kg", unitArea: "㎡", area: "㎡", length: "mm", width: "mm", thickness: "mm",
};
const headers = [["order", "订单号"], ["cabinet", "柜型"], ["size", "规格尺寸"]] as const;

const DetailRow = memo(function DetailRow({ kind, row, index, change, remove }: {
  kind: FormKind; row: DraftRow; index: number;
  change: (id: number, key: CellKey, value: string) => void;
  remove: (index: number) => void;
}) {
  const line = "第 " + (index + 1) + " 行";
  return <tr>
    {columns[kind].map(([, label, key]) => {
      if (key === "no") return <th key={key} scope="row">{index + 1}</th>;
      if (!isInput(key)) return <td key={key} className="eng-prod-derived">
        {rowText(row.data ?? undefined, key, index) || "—"}
      </td>;
      const props = {
        "aria-label": line + label, "aria-invalid": row.invalid === key || undefined,
        value: row.values[key] ?? "", onChange: (e: React.ChangeEvent<Cell>) => change(row.id, key, e.target.value),
      };
      return <td key={key}>{numeric.has(key)
        ? <input {...props} type="text" inputMode="decimal" />
        : <textarea {...props} rows={1} spellCheck={false} />}</td>;
    })}
    <td><button type="button" className="eng-prod-remove" aria-label={"删除" + line} title="删除此行"
      onClick={() => remove(index)}><Trash2 size={15} aria-hidden="true" /></button></td>
  </tr>;
});

function EditFields({ form, source, onApply }: Pick<Props, "form" | "source" | "onApply">) {
  const { kind } = form;
  const [header, setHeader] = useState({ order: form.order, cabinet: form.cabinet, size: form.size });
  const [rows, setRows] = useState(() => draftRows(form));
  const [error, setError] = useState("");
  const nextId = useRef(rows.length);
  const fields = useRef<HTMLDivElement>(null);
  const data = rows.flatMap(r => r.data ? [r.data] : []);
  const total = formTotals({ ...form, rows: data });
  const change = useCallback((id: number, key: CellKey, value: string) => {
    setError("");
    setRows(old => old.map(r => r.id === id ? draftRow(kind, id, { ...r.values, [key]: value }) : r));
  }, [kind]);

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
    if (rows.length >= maxFormRows) return;
    setError("");
    setRows([...rows, draftRow(kind, nextId.current++)]);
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
  function apply() {
    try {
      onApply(applyEdit(source, kind, header, rows));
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
  return <div className="eng-prod-fields" ref={fields} onKeyDown={move}>
    <div className="eng-prod-header">
      {headers.map(([key, label]) => <Input key={key} label={label} value={header[key]} autoComplete="off"
        onChange={e => { setError(""); setHeader({ ...header, [key]: e.target.value }); }} />)}
      <Input label="制单" readOnly value="" tabIndex={-1} title="关联技术任务完成后按实际完成人填写" />
    </div>
    <div className="eng-prod-linebar">
      <strong>清单明细</strong><span>回车进入下一格</span>
      <Button className="eng-prod-add" type="button" variant="secondary" size="sm" onClick={add}
        disabled={rows.length >= maxFormRows}><Plus size={15} aria-hidden="true" />添加一行</Button>
    </div>
    <div className="eng-prod-scroll">
      <table data-workbench-table-off="" aria-label={formTitles[kind] + "明细"} data-kind={kind}>
        <colgroup>{columns[kind].map(([, , key]) => <col key={key} data-field={key}/>)}<col data-field="remove"/></colgroup>
        <thead><tr>{columns[kind].map(([, label, key]) =>
          <th key={key} scope="col">{label}{units[key] && <small>{units[key]}</small>}</th>)}
          <th scope="col">操作</th></tr></thead>
        <tbody>{rows.map((row, i) => <DetailRow kind={kind} row={row} index={i} key={row.id}
          change={change} remove={remove} />)}</tbody>
      </table>
      {!rows.length && <p>暂无明细，点击“添加一行”开始填写。</p>}
    </div>
    {error && <div className="eng-prod-error" role="alert">{error}</div>}
    <div className="eng-prod-footer">
      <div className="eng-prod-sums" aria-live="polite">
        <span>合计数量 <b>{total.qty ?? "—"}</b></span>
        {kind === "spray" && <>
          <span>重量 <b>{decimal(total.kg) || "—"}</b> kg</span>
          <span>面积 <b>{decimal(total.area) || "—"}</b> ㎡</span>
          {data.some(r => !r.unitKg) && <span>重量待核</span>}
        </>}
      </div>
      <div className="eng-prod-buttons">
        <DialogClose asChild><Button type="button" variant="secondary">取消</Button></DialogClose>
        <Button type="button" className="eng-primary-action" onClick={apply}>应用</Button>
      </div>
    </div>
  </div>;
}

export function ProductionEditor({ form, page, source, origin, disabled, onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  return <Dialog open={open} onOpenChange={next => { if (next) setSession(s => s + 1); setOpen(next); }}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" disabled={disabled} className="eng-primary-action">
        <Pencil size={14} aria-hidden="true" />编辑
      </Button>
    </DialogTrigger>
    <DialogContent className="arc-workbench-theme eng-theme eng-production-editor" title={"编辑" + formTitles[form.kind]}
      description={origin + " · 本组清单共用表头，仅在本页修改，离开前请导出 Excel 留存。"} closeLabel="关闭编辑"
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
      <EditFields key={session} form={form} source={source} onApply={next => { onApply(next); setOpen(false); }} />
    </DialogContent>
  </Dialog>;
}
