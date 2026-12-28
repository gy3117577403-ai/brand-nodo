import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, RotateCw } from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import RadioCards from "./arc/radio-cards/radio-cards";
import { confirmLabor, type LaborMethod, type LaborRequest, type LaborResult, type LaborSetting,
  type SelectionLine, type Specs } from "./selection-api";
import { CostProgress, reportCostTask, TimedLoad, type CostTiming } from "./quote-cost-progress";
import { loadLabor } from "./quote-cost-reader";
import { revisedSelection, type MaterialBook } from "./quote-material-book";
import { money } from "./quote-material-cost";
import "./quote-labor-cost.css";

export interface LaborProps {
  laborEditable: boolean;
  book: MaterialBook;
  onLaborSaved: (setting: LaborSetting, result: LaborResult, grade: string) => void;
}
type Context = LaborProps & {
  quote: string; line: SelectionLine; fields: Specs; grade: string; draft: boolean;
};
const methods = ["JA", "JE"].map(value => ({ value, label: value }));
const kg = (value: number) => Number(value.toFixed(6)) + " kg";

function issue({ line, fields, draft }: Context) {
  if (draft && revisedSelection(line, fields)) return "选型已变更，请先核对技术版本。";
  if (!fields.model || !fields.frontDoor || !fields.cabinetMaterial ||
      ![fields.width, fields.height, fields.depth, fields.thickness, fields.quantity].every(n => Number(n) > 0)) {
    return "请先填写门型、柜体材质、尺寸、料厚和数量。";
  }
}

function useTrial(context: Context, setting?: LaborSetting, persistView = false) {
  const { quote, line, draft, fields, grade, book } = context;
  const [attempt, retry] = useState(0);
  const message = issue(context) || (!book.eligible(line.key) ? "请先完成选型。" : undefined);
  const input: LaborRequest | undefined = setting && !message ? {
    ...setting, revision: line.revision, grade, fields: draft ? fields : undefined,
  } : undefined;
  const body = input && JSON.stringify(input);
  const measured = book.job(line.key).labor;
  const blocked = measured?.timing?.state === "failed" || measured?.key === "unverified";
  const key = JSON.stringify([quote, line.key, body, attempt, measured?.key, blocked]);
  const [state, setState] = useState<{ key: string; data?: LaborResult; error?: string; timing?: CostTiming }>();
  useEffect(() => {
    if (!body || persistView || blocked) return;
    const controller = new AbortController();
    const { signal } = controller;
    const taskId = quote + ":" + line.key + ":labor:trial";
    const update = (timing?: CostTiming) => {
      if (signal.aborted) return;
      reportCostTask(taskId, line.name, timing);
      setState({ key, timing });
    };
    const timer = window.setTimeout(() => {
      update({ state: "running", stage: "核对计工净重", started: Date.now() });
      loadLabor(quote, line.key, JSON.parse(body), signal, update).then(result => {
        if (!signal.aborted) setState({ key, data: result });
      }).catch(reason => {
        if (!signal.aborted) setState({ key, error: reason instanceof Error ? reason.message : "人工成本读取失败。" });
      }).finally(() => { if (!signal.aborted) reportCostTask(taskId, line.name); });
    }, 160);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      reportCostTask(taskId, line.name);
    };
  }, [key, body, quote, line.key, line.name, persistView, blocked]);
  const saved = persistView && input ? measured : undefined;
  const trial = state?.key === key ? state : undefined;
  const data = saved?.data && "subtotal" in saved.data ? saved.data : trial?.data;
  const timing = blocked ? measured?.timing : saved?.timing ?? trial?.timing;
  const error = message || (timing?.state === "failed" ? timing.issue : trial?.error);
  return { input, data, error, timing, loading: Boolean(input && !data && !error),
    retry: () => persistView || blocked ? book.retry(line.key, "labor") : retry(count => count + 1) };
}

export function useSavedLabor(context: Context, enabled: boolean) {
  return useTrial(context, enabled ? context.line.laborSetting : undefined, true);
}

function LaborPieces({ result }: { result: LaborResult }) {
  const counted = result.parts.filter(part => !part.excluded);
  const excluded = result.parts.filter(part => part.excluded);
  const provisional = result.parts.find(part => part.assumed && !part.excluded);
  return <>
    <div className="labor-origin">
      <span>{result.source}</span>
      {provisional && <span>未指定牌号，按 {provisional.grade} 试算</span>}
    </div>
    <div className="labor-columns" aria-hidden>
      <span>计工零件 · {counted.length} 件</span><span>材质</span><span>厚度 (mm)</span><span>净重 (kg)</span>
    </div>
    {counted.map(part => <details className="labor-part" key={part.id}>
      <summary>
        <span>{part.name}</span><span>{part.grade}</span><span>{part.thickness}</span>
        <strong>{part.weight!.toFixed(4)}</strong><ChevronDown size={14} aria-hidden />
      </summary>
      <div>{part.source} {Number(part.volume.toFixed(3))} mm³ × 密度 {part.density} g/cm³ ÷ 1,000,000 ≈ {kg(part.weight!)}</div>
    </details>)}
    {excluded.length > 0 && <div className="labor-excluded">
      {excluded.map(part => <span key={part.id}>{part.name}{part.weight != null && " " + kg(part.weight)} · 不锈钢柜体不计入人工</span>)}
    </div>}
  </>;
}

type Status = ReturnType<typeof useTrial>;
export function LaborDetails({ context, saved, close, saving, setSaving }: {
  context: Context; saved: Status; close: () => void; saving: boolean; setSaving: (value: boolean) => void;
}) {
  const { quote, line, laborEditable, grade, onLaborSaved } = context;
  const initial = line.laborSetting;
  const [method, setMethod] = useState(initial?.method);
  const [text, setText] = useState(String(initial?.discount ?? 1));
  const [saveError, setSaveError] = useState("");
  const inFlight = useRef(false);
  const discount = Number(text);
  const invalid = !text.trim() || !Number.isFinite(discount) || discount < 0;
  const unchanged = Boolean(initial && initial.method === method && initial.discount === discount && !invalid);
  const trial = useTrial(context, method && !invalid && !unchanged ? {
    method, discount, version: initial?.version ?? 0,
  } : undefined);
  const current = unchanged ? saved : trial;
  const { data, input, loading, error } = current;
  // A rate change only affects the amount. Keep expanded part rows and the dialog
  // position while the server recalculates, without showing a previous amount.
  const outcome = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ parts: LaborResult; height: number }>();
  useLayoutEffect(() => {
    if (data && outcome.current) setMeasured({ parts: data, height: outcome.current.offsetHeight });
  }, [data]);
  const pieces = error ? undefined : data ?? measured?.parts;
  const active = Boolean(data && input && laborEditable && !saving && !invalid);
  async function save() {
    if (!input || !active || inFlight.current) return;
    if (unchanged) { close(); return; }
    inFlight.current = true;
    setSaving(true);
    setSaveError("");
    try {
      const response = await confirmLabor(quote, line.key, input);
      onLaborSaved(response.setting, response.result, grade);
      close();
    } catch (reason) {
      setSaveError("保存失败，" + (reason instanceof Error ? reason.message : "请重试。"));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <form className="labor-form" noValidate onSubmit={event => { event.preventDefault(); void save(); }}
    onKeyDown={event => { if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault(); }}>
    <div className="labor-scroll">
      <div className="labor-settings">
        <div className="labor-choice">
          <span>人工计算方式</span>
          <RadioCards aria-label="人工计算方式" className="labor-methods" options={methods} value={method ?? null}
            disabled={saving} onValueChange={value => { setMethod(value as LaborMethod); setSaveError(""); }} />
        </div>
        <Input label="人工折扣" type="number" min="0" step="any" inputMode="decimal"
          value={text} disabled={saving} aria-invalid={invalid}
          onChange={event => { setText(event.target.value); setSaveError(""); }} />
      </div>
      <div className="labor-outcome" aria-live="polite" ref={outcome}
        style={{ minHeight: !data && pieces ? measured?.height : undefined }}>
        {data ? <>
          <div className="labor-unit">
            <span>计工净重 <b>{kg(data.netWeight)}</b></span>
            <span>{data.trial && <small className="mat-trial">试算</small>}
              <strong>{money(data.subtotal)}</strong> / 台</span>
          </div>
          <div className="labor-equation">
            <span>{data.method} · {data.family === "stainless" ? "不锈钢" : "普钢"}</span>
            <span>（{data.fixed} + {data.coefficient} × {Number(data.netWeight.toFixed(6))}）× {data.discount}</span>
          </div>
          {data.quantity > 1 && <div className="labor-line-total">{data.quantity} 台合计　{money(data.total)}</div>}
        </> : error ? <div className="labor-note" role="alert"><span>{error}</span>
          {input && <Button type="button" variant="ghost" size="sm" onClick={current.retry}>
            <RotateCw size={14} aria-hidden />重试</Button>}</div>
        : loading ? <div className="labor-note" role="status">
          {current.timing ? <CostProgress timing={current.timing} /> : <TimedLoad label="核对计工净重" />}</div>
        : <div className="labor-note">{invalid ? "人工折扣请填写大于或等于 0 的数字" : "选择 JA 或 JE 查看人工成本"}</div>}
      </div>
      {pieces && <LaborPieces result={pieces} />}
    </div>
    <div className="labor-actions">
      {saveError && <span role="alert">{saveError}</span>}
      {!laborEditable && <span>仅报价负责人可确认</span>}
      <Button type="button" variant="secondary" disabled={saving} onClick={close}>{laborEditable ? "取消" : "关闭"}</Button>
      {laborEditable && <Button type="submit" disabled={!active}>{saving ? <TimedLoad label="保存" compact /> : "确认"}</Button>}
    </div>
  </form>;
}
