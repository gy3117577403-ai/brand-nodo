import { useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import Button from "./arc/button/button";
import { Input } from "./arc/input/input";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import { TimedLoad } from "./quote-cost-progress";
import { money } from "./quote-material-cost";
import { aeKitPartName, kitEntries } from "./quote-kits";
import { calculateFreight, freightMode, inputCents, type FreightBasis, type FreightMode,
  type FreightSetting } from "./quote-cost-freight";
import "./quote-freight-details.css";

export type FreightControl = {
  bases: FreightBasis[];
  setting?: FreightSetting;
  partial: boolean;
  quotedCents: number;
  editable: boolean;
  frozenProject: boolean;
  save: (mode: FreightMode, cents?: number) => Promise<void>;
};

const modes = [
  { value: "auto", label: "自动计算" }, { value: "unit", label: "手填单台" }, { value: "project", label: "整单实际" },
];
const kg = (value: number | null, digits = 3) => value == null ? "待补" : Number(value.toFixed(digits)) + " kg";
const field = (value?: number) => value == null ? "" : (value / 100).toFixed(2);
const yuan = (value?: number) => value == null ? "—" : money(value / 100);

function Group({ name, value, children }: { name: string; value: string; children: ReactNode }) {
  return <details className="freight-group">
    <summary><span>{name}</span><strong>{value}</strong><ChevronDown size={16} aria-hidden /></summary>
    <div>{children}</div>
  </details>;
}

function Weights({ basis }: { basis: FreightBasis }) {
  const { plates, parts, partKg } = basis;
  const entries = kitEntries(parts);
  type Part = FreightBasis["parts"][number];
  const missing = (row: Part) => row.status !== "exempt" && (row.status !== "include" ||
    row.weight == null || !Number.isFinite(row.weight) || row.weight <= 0);
  const pending = entries.filter(entry => entry.kit ? entry.members.some(missing) : missing(entry.first)).length;
  const item = (row: Part) => <div className="freight-item" key={row.key}>
    <span title={row.code}>{aeKitPartName(row.code,row.name)}<small>{row.status === "include" && kg(row.unitKg, 6) + " × "}
      {row.quantity > 0 && row.quantity + " " + row.unit + " · "}{row.issue || row.source}</small></span>
    <span data-pending={missing(row) || undefined}>{row.status === "exempt" ? "免计" : kg(row.weight, 6)}</span>
  </div>;
  return <>
    {!!plates.length && <Group name="柜体计价重量" value={kg(basis.plateKg)}>
      {plates.map(row => <div className="freight-item" key={row.key}>
        <span>{row.name}{row.quantity > 1 && " × " + row.quantity + row.unit}
          <small>{row.grade}{row.source && " · " + row.source}</small></span>
        <span>{kg(row.weight, 6)}</span>
      </div>)}
      <p>技术工作台 · 按板件展开最大长宽计算，计价重量已含 {basis.loss}% 损耗。</p>
    </Group>}
    {!!parts.length && <Group name={"附件计价重量" + (pending && partKg ? " · 待补 " + pending + " 项" : "")}
      value={pending && !partKg ? "待补 " + pending + " 项" : kg(partKg)}>
      {entries.map(entry => {
        if (!entry.kit) return item(entry.first);
        const counted = entry.members.filter(row => row.status === "include");
        const value = entry.members.some(missing) ? "待补" : !counted.length ? "免计"
          : kg(counted.reduce((sum, row) => sum + row.weight!, 0), 6);
        return <Group key={entry.first.key} name={entry.kit.name + " × " + entry.quantity + " 套"} value={value}>
          {entry.members.map(item)}
        </Group>;
      })}
    </Group>}
  </>;
}

export function FreightDetails({ control, lineId, unit, loading, saving, setSaving, close }: {
  control: FreightControl; lineId: string; unit: string; loading: ReactNode;
  saving: boolean; setSaving: (value: boolean) => void; close: () => void;
}) {
  const { bases, setting, partial, quotedCents, editable, frozenProject } = control;
  const basis = bases.find(b => b.id === lineId)!;
  const original = freightMode(setting, lineId);
  const [mode, setMode] = useState(original);
  const [single, setSingle] = useState(field(setting?.unitCents[lineId]));
  const [project, setProject] = useState(field(setting?.projectCents));
  const [error, setError] = useState("");
  const request = useRef(false);
  const whole = mode === "project";
  const auto = mode === "auto";
  const canEdit = editable && !(original === "project" && frozenProject);
  const text = whole ? project : single;
  const cents = auto ? undefined : inputCents(text);
  const valid = auto || cents != null;
  const draft = { version: setting?.version ?? 0, unitCents: { ...setting?.unitCents }, projectCents: whole ? cents : undefined };
  if (mode === "unit" && cents != null) draft.unitCents[lineId] = cents;
  else delete draft.unitCents[lineId];
  const amounts = valid ? calculateFreight(bases, draft, partial) : undefined;
  const result = amounts?.get(lineId);
  const qty = basis.count;
  const changed = original !== mode || (whole ? cents !== setting?.projectCents : !auto && cents !== setting?.unitCents[lineId]);
  const exitProject = original === "project" && !whole;
  const save = async () => {
    if (!canEdit || !valid || !changed || request.current) return;
    request.current = true;
    setSaving(true);
    setError("");
    try {
      await control.save(mode, cents);
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存失败，请重试。");
    } finally {
      request.current = false;
      setSaving(false);
    }
  };
  return <form className="freight-form" onSubmit={event => { event.preventDefault(); void save(); }}>
    <SegmentedControl variant="workbench" fullWidth label="成本运费方式" value={mode}
      options={modes.map(m => ({ ...m, disabled: saving || !canEdit || (m.value === "project" && frozenProject) }))}
      onValueChange={value => { setMode(value as FreightMode); setError(""); }} />
    <div className="freight-scroll">
      {!auto && <Input label={whole ? "整单实际运费（元）" : "单台成本运费（元）"} inputMode="decimal"
        placeholder="请输入金额" value={text} disabled={saving || !canEdit} aria-invalid={!!text && !valid}
        onChange={event => { (whole ? setProject : setSingle)(event.target.value); setError(""); }} />}
      {!valid && text && <p role="alert">请填写 0 至 10 亿元的金额，最多两位小数。</p>}
      <div className="freight-outcome" aria-live="polite">
        <div>
          {result?.trial && result.subtotal != null && <span className="mat-trial">{result.complete ? "试算" : "试算小计"}</span>}
          <strong>{money(result?.subtotal) || "—"}<small> / {unit}</small></strong>
        </div>
        {qty > 1 && result?.lineCents != null && <span>本行 {qty} {unit}　{yuan(result.lineCents)}</span>}
        {auto && result?.subtotal != null && <span>{kg(basis.weight, 6)} × {basis.rate} 元/kg</span>}
      </div>
      {exitProject && <p>确认后退出整单分摊，其他产品恢复原来的运费方式。</p>}
      {whole && <p>{result?.issue || (result && !result.complete
        ? "部分重量待补，暂按已知重量分摊。补齐后自动更新。" : "按各产品计价重量和数量分摊，整单金额只计一次。")}</p>}
      {whole && result?.lineCents != null && result.lineCents % qty !== 0 &&
        <p>单台金额四舍五入到分，整单合计按实际分摊金额计算。</p>}
      {whole && amounts && <Group name="整单分摊" value={yuan(cents)}>
        {bases.map(b => <div key={b.id} className="freight-item" aria-current={b.id === lineId || undefined}>
          <span>{b.name}<small>{b.count} × {b.weight || b.complete ? kg(b.weight) : "待补"}{!b.complete && b.weight > 0 && " · 重量待补"}</small></span>
          <span>{yuan(amounts.get(b.id)?.lineCents)}</span>
        </div>)}
      </Group>}
      {mode !== "unit" && (loading || <>
        {auto && result?.issue && <p role="status">{result.issue}</p>}
        <Weights basis={basis} />
        {auto && <div className="freight-pair"><span>运费单价<small>{basis.source}</small></span>
          <strong>{basis.rate == null ? "待补" : basis.rate + " 元/kg"}</strong></div>}
      </>)}
      <div className="freight-pair freight-quoted"><span>报价运费{qty > 1 && "（本行）"}</span>
        <strong>{yuan(quotedCents)}</strong></div>
      {error && <p role="alert">{error}</p>}
    </div>
    <footer>
      <Button variant="secondary" type="button" disabled={saving} onClick={close}>{changed ? "取消" : "关闭"}</Button>
      {canEdit && <Button type="submit" disabled={saving || !valid || !changed}>
        {saving ? <TimedLoad label="保存" compact /> : "确认"}
      </Button>}
    </footer>
  </form>;
}
