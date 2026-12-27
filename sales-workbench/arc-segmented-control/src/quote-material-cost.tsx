import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, LoaderCircle, RotateCw } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent, DialogTrigger } from "./arc/dialog/dialog";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { loadMaterial } from "./quote-material-book";
import { type MaterialBreakdown, type MaterialCostRow, type SelectionLine, type Specs } from "./selection-api";
import "./quote-material-cost.css";

type Props = {
  quote: string; line: SelectionLine; fields: Specs; draft: boolean; cabinet?: SelectionLine; cabinetDraft?: boolean;
  remember: (line: SelectionLine, fields: Specs, cabinet?: SelectionLine, data?: MaterialBreakdown) => void;
  grades: Map<string, string>; onConfigure: () => void; onInspect: (open: boolean) => void;
};
const steelOptions = ["SUS304", "SUS316"].map(value => ({ value, label: value }));
const yuan = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (value: number | null) => value == null ? "待核算" : "¥" + yuan.format(value);
const kg = (weight: number) => Number(weight.toFixed(6)) + " kg";
const label = (result: MaterialBreakdown) => result.complete ? "材料成本" : "已核算小计";
const concise = (value: number) => Number(value.toFixed(3));
const quantity = (row: MaterialCostRow) => row.quantity + " " + row.unit;

function operands(row: MaterialCostRow, loss: number) {
  if (row.weightFormula) return row.weightFormula;
  if (row.length == null || row.width == null || row.density == null || row.weight == null) return null;
  return [row.length, row.width, row.thickness, row.density, row.quantity, 1 + loss / 100].join(" × ")
    + " ÷ 1,000,000 ≈ " + kg(row.weight);
}

function CostItem({ row, loss }: { row: MaterialCostRow; loss: number }) {
  const weight = operands(row, loss);
  const price = row.formula || (row.weight != null && row.unitPrice != null
    ? kg(row.weight) + " × " + row.unitPrice + " 元/kg ≈ " + money(row.amount) : null);
  const blank = row.length != null && row.width != null;
  return <details className="mat-item">
    <summary>
      <span><strong>{row.name}</strong><small>{[row.grade, row.thickness && row.thickness + " mm"].filter(Boolean).join(" · ")}</small></span>
      <span>{blank ? concise(row.length!) + " × " + concise(row.width!) : row.code}</span>
      <span>{quantity(row)}</span>
      <span>{row.weight != null ? concise(row.weight) + " kg" : "—"}</span>
      <span>{row.unitPrice != null ? row.unitPrice + " 元/kg" : "—"}</span>
      <strong>{money(row.amount)}</strong><ChevronDown size={15} aria-hidden />
    </summary>
    <dl>
      <dt>取值来源</dt><dd>{[row.source, row.materialSource, row.assumed && "未指定牌号，按 " + row.grade + " 试算"].filter(Boolean).join(" · ")}</dd>
      {row.priceSource && <><dt>单价来源</dt><dd>{row.priceSource}{row.priceRevision ? " · 第 " + row.priceRevision + " 版" : ""}</dd></>}
      {blank && row.density != null && <><dt>计算依据</dt><dd>展开最大长 × 宽 × 板厚（mm）× 密度（{row.density} g/cm³）× 件数 × {1 + loss / 100} ÷ 1,000,000</dd></>}
      {weight && <><dt>计料重量</dt><dd>{weight}</dd></>}
      {price && <><dt>材料金额</dt><dd>{price}</dd></>}
    </dl>
  </details>;
}

function Breakdown({ result }: { result: MaterialBreakdown }) {
  const groups = [
    { name: "柜体板件", rows: result.plates, cost: result.plateSubtotal },
    { name: "自制件", rows: result.parts, cost: result.partSubtotal },
  ];
  const missing = [...result.plates, ...result.parts].filter(row => row.issue);
  return <>
    {missing.length > 0 && <section className="mat-missing" aria-label="待补项">
      <strong>待补 {missing.length} 项</strong>
      <ul>{missing.map(row => <li key={row.key}>
        <span>{row.name} × {quantity(row)}{row.code ? " · " + row.code : ""}
          {row.thickness && " · " + row.grade + " " + row.thickness + " mm"}</span>
        <span>{row.issue}</span>
      </li>)}</ul>
    </section>}
    {groups.map(({ name, rows, cost }) => {
      const known = rows.filter(row => !row.issue);
      return known.length > 0 && <section className="mat-group" key={name}>
        <h3><span>{name}{known.length < rows.length && " · 已核算"}</span><strong>{money(cost)}</strong></h3>
        <div className="mat-columns" aria-hidden>
          <span>名称 / 材质</span><span>{name === "柜体板件" ? "展开长 × 宽（mm）" : "物料编码"}</span>
          <span>用量</span><span>计料重量</span><span>单价</span><span>金额</span>
        </div>
        {known.map(row => <CostItem key={row.key} row={row} loss={result.lossPercent} />)}
      </section>;
    })}
    <div className="mat-basis">
      <span>{result.source}</span>
      {result.plates.length > 0 && <span>板件按最大展开长宽计料，保留开孔面积，另加 {result.lossPercent}% 损耗。</span>}
      {result.parts.some(row => row.amount != null) && <span>自制件只取绑定公式中的材料成本。</span>}
    </div>
  </>;
}

function prompt(fields: Specs) {
  if (fields.kind === "accessory") return "";
  if (!fields.model || !fields.frontDoor) return "请选择门型。";
  if (!fields.cabinetMaterial) return "请选择柜体材质。";
  if (![fields.width, fields.height, fields.depth, fields.thickness].every(n => Number(n) > 0)) {
    return "请填写宽、高、深和箱体料厚。";
  }
  return "";
}

export function QuoteMaterialCost({ quote, line, fields, draft, cabinet, cabinetDraft, grades, remember, onConfigure, onInspect }: Props) {
  const message = prompt(fields);
  const [grade, setGrade] = useState(() => grades.get(line.key) ?? "SUS304");
  const [open, setOpen] = useState(false);
  const [attempt, retry] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MaterialBreakdown>();
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) {
      onInspect(true);
      return () => onInspect(false);
    }
  }, [open, onInspect]);
  // Only a local draft needs to be sent. The server rebinds all parts and takes
  // prices, stock and the effective CAD revision from its own records.
  const source = cabinet && JSON.stringify({
    key: cabinet.key, revision: cabinet.revision,
    fields: cabinetDraft && cabinet.status !== "submitted" && !cabinet.receipt ? cabinet.fields : undefined,
  });
  const body = draft && line.status !== "submitted" && !line.receipt ? JSON.stringify(fields) : "";
  useEffect(() => {
    if (message) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const input: Specs | undefined = body ? JSON.parse(body) : undefined;
    setError("");
    setWaiting(false);
    const timer = window.setTimeout(() => setWaiting(true), 15000);
    grades.set(line.key, grade);
    loadMaterial(quote, line.key, line.revision, input, grade, signal, source ? JSON.parse(source) : undefined).then(next => {
      if (signal.aborted) return;
      setResult(next);
      remember(line, fields, cabinet, next);
    }).catch(err => {
      if (!signal.aborted) {
        setError(err instanceof Error ? err.message : "材料成本读取失败。");
        setResult(undefined);
        remember(line, fields);
        setOpen(false);
      }
    }).finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [quote, line, body, source, message, grade, attempt, grades, remember]);

  useEffect(() => {
    if (!result || open) return;
    function show(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey ||
          event.altKey || event.shiftKey || event.key.toLowerCase() !== "m" ||
          (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable=true], [role=textbox], [role=combobox]")) ||
          !trigger.current?.getClientRects().length) return;
      const overlays = document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]');
      if (Array.from(overlays).some(node => node.getClientRects().length > 0)) return;
      event.preventDefault();
      trigger.current?.click();
    }
    document.addEventListener("keydown", show);
    return () => document.removeEventListener("keydown", show);
  }, [open, result]);

  if (message || error) return <div className="mat-status">
    <p role={error ? "alert" : "status"}>{message || error}</p>
    <div><Button variant="secondary" type="button" size="sm" onClick={onConfigure}>返回选型</Button>
      {error && <Button type="button" size="sm" variant="secondary" onClick={() => retry(attempt + 1)}>
        <RotateCw size={14} aria-hidden />重试</Button>}</div>
  </div>;
  if (!result) return <div className="mat-status" role="status">
    <LoaderCircle size={18} aria-hidden />
    {fields.kind !== "cabinet" ? "正在计算材料成本…" : waiting
      ? "板件仍在展开，可先查看其他产品。" : "正在展开本柜板件…"}
  </div>;

  const missing = [...result.plates, ...result.parts].filter(row => row.issue);
  const updating = Boolean(result.grade && result.grade !== grade);
  const cost = updating ? "计算中…" : money(result.subtotal);
  const options = result.grade && <div className="mat-grade">
    <span>试算牌号</span>
    <SegmentedControl variant="workbench" options={steelOptions} value={grade} label="试算不锈钢牌号"
      onValueChange={value => {
        if (value === grade) return;
        remember(line, fields);
        grades.set(line.key, value);
        setGrade(value);
      }} />
  </div>;
  const badge = result.trial && <span className="mat-trial">试算</span>;
  const order = result.quantity > 1 && <span>{result.quantity} {result.unit}合计　{updating ? "…" : money(result.total)}</span>;
  const spec = [result.model, result.size && result.size + " mm"].filter(Boolean).join(" · ");
  return <section className="mat-panel" aria-label="材料成本">
    <div><h3>{line.name}</h3>{spec && <span>{spec}</span>}</div>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className="mat-price" ref={trigger} aria-keyshortcuts="M" disabled={updating}
          title="查看材料成本明细（M）">
          <span>材料成本 {badge}</span>
          <span>明细 <kbd>M</kbd><ChevronRight size={15} aria-hidden /></span>
          <strong aria-live="polite">{cost}<small> / {result.unit}</small></strong>
          {!result.complete && <span>{label(result)} · 待补 {missing.length} 项</span>}
          {order}
        </button>
      </DialogTrigger>
      <DialogContent className="arc-workbench-theme sel-dialog mat-dialog" title="材料成本明细"
        description={[line.name, spec].filter(Boolean).join(" · ")} closeLabel="关闭材料成本明细">
        <div className="mat-summary">
          <div aria-live="polite">{label(result)} {badge}<strong>{cost}<small> / {result.unit}</small></strong>{order}</div>
          {options}
        </div>
        <div className="mat-body" aria-busy={updating}>
          <Breakdown result={result} />
        </div>
      </DialogContent>
    </Dialog>
    {options}
    <dl className="mat-lines">
      {result.plates.length > 0 && <><dt>柜体板件</dt><dd>{updating ? "…" : money(result.plateSubtotal)}</dd></>}
      {result.parts.length > 0 && <><dt>自制件</dt><dd>{updating ? "…" : money(result.partSubtotal)}</dd></>}
    </dl>
  </section>;
}
