import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { History, RefreshCw } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Input } from "./arc/input/input";
import { TimedLoad } from "./quote-cost-progress";
import { aeKitPartName, kitEntries } from "./quote-kits";
import { explain, type AccessoryPriceDetail, type SelectionLine } from "./selection-api";
import { discountedCents, type quoteComponentPricing, type QuotePriceAudit } from "./quote-price-audit";
import { rateHint } from "./quote-adjustment";
import "./quote-accessory-prices.css";

type LiveTerms = {
  rates: Map<string, { factor: number; valid: boolean; fixed: boolean }>;
  components: Map<string, ReturnType<typeof quoteComponentPricing>>;
  audits?: Record<string, QuotePriceAudit>;
  onDirty: (dirty: boolean) => void;
  pendingFocus: number;
};

// The server charges outer lock substitutions inside the cabinet and groups inner hardware by position.
function appliedPrice(terms: LiveTerms, id: string, row: AccessoryPriceDetail) {
  const rate = terms.rates.get(id);
  const audit = terms.audits?.[id];
  const line = terms.components.get(id);
  if (row.key.startsWith("outer:")) return { label: "随柜体", unit: null, amount: null };
  const part = line?.attachments.find(item => item.id === row.key) ?? audit?.attachments.find(item => item.id === row.key);
  const fixed = rate?.fixed || part?.discountable === false || row.key.startsWith("inner:");
  const available = fixed || (rate?.valid && (part || audit?.standalone));
  const label = fixed ? "原价" : available ? rateHint(rate!.factor) : "—";
  if (!available || row.unitCents == null || row.amountCents == null) return { label, unit: null, amount: null };
  const unit = fixed ? row.unitCents : discountedCents(row.unitCents, rate!.factor);
  const changed = part && part.amountCents !== row.amountCents;
  const amount = audit?.standalone ? line?.finalUnitCents ?? unit
    : line && part ? part.discountedCents : fixed ? row.amountCents : discountedCents(unit, row.perUnit);
  return { label, unit: changed && row.perUnit > 0 ? Math.round(amount / row.perUnit) : unit, amount };
}

export type PriceGroup = {
  line: SelectionLine;
  details: AccessoryPriceDetail[];
};
export type PriceChanges = Map<string, Record<string, number>>;

const sources = { temporary: "临时价", catalog: "价格库", reference: "参考价", pending: "待补价", manual: "手填价" };
const restoreLabel = (key: string) => key.startsWith("manual:") ? "恢复原价" : "恢复库价";
const price = (value: number) => (value / 100).toFixed(2);
const yuan = (value: number | null) => value == null ? "—" : "¥" + price(value);
const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 6 });
const when = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "medium" });
const timestamp = (value: string) => Number.isFinite(Date.parse(value)) ? when.format(new Date(value)) : value;
const keyFor = (group: PriceGroup, row: AccessoryPriceDetail) => JSON.stringify([group.line.key, row.key]);
const parse = (value: string) => {
  const cleaned = value.trim();
  if (!cleaned) return null;
  if (!/^(?:\d{1,10}(?:\.\d{0,2})?|\.\d{1,2})$/.test(cleaned) || Number(cleaned) > 1_000_000_000) return undefined;
  return Math.round(Number(cleaned) * 100);
};

export function AccessoryPrices({ groups: stored, busy, apply, blocked, compact, adjustment }: {
  adjustment?: LiveTerms;
  groups: PriceGroup[];
  busy: boolean;
  apply?: (changes?: PriceChanges) => Promise<PriceGroup[]>;
  blocked?: string;
  compact?: boolean;
}) {
  const [preview, setPreview] = useState<PriceGroup[]>();
  const groups = adjustment ? stored : preview ?? stored;
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(false);
  const [onlyPending, setOnlyPending] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState("");
  const inFlight = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const editable = !!apply && !blocked;
  const disabled = busy || !!working;
  const dirty = Object.keys(draft).length > 0;
  const onDirty = adjustment?.onDirty;
  const pendingFocus = adjustment?.pendingFocus;
  useLayoutEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  useLayoutEffect(() => {
    if (pendingFocus) { setHistory(false); setOnlyPending(true); }
  }, [pendingFocus]);
  const rows = groups.flatMap(group => group.details.map(row => ({ group, row })));
  const pending = rows.filter(({ row }) => row.source === "pending").length;
  const priced = rows.filter(({ row }) => row.amountCents != null && row.source !== "pending");
  const subtotal = priced.reduce((sum, { row, group }) => sum + row.amountCents! * Number(group.line.fields.quantity), 0);
  const events = groups.flatMap(({ line }) => (line.fields.temporaryPriceHistory ?? []).map(entry => ({ line, entry })))
    .sort((a, b) => Date.parse(b.entry.at) - Date.parse(a.entry.at));

  function change(group: PriceGroup, row: AccessoryPriceDetail, value: string) {
    const id = keyFor(group, row);
    const was = group.line.fields.temporaryPrices?.[row.key] ?? null;
    setDraft(old => {
      const next = { ...old };
      if (!value.trim() && was == null && row.unitCents == null) delete next[id];
      else next[id] = value;
      return next;
    });
    setError("");
    setStatus("");
  }
  async function save(event?: FormEvent, refresh = false) {
    event?.preventDefault();
    event?.stopPropagation();
    if (!apply || disabled || blocked || inFlight.current) return;
    const changes: PriceChanges = new Map();
    if (event) for (const { group, row } of rows) {
      const id = keyFor(group, row);
      if (!Object.hasOwn(draft, id)) continue;
      const cents = parse(draft[id]);
      if (cents === undefined) {
        setOnlyPending(false);
        setError(row.name + "单价须为 0 至 10 亿元，最多两位小数。");
        return;
      }
      const { key, fields } = group.line;
      const prices = changes.get(key) ?? { ...fields.temporaryPrices };
      if (cents === null) delete prices[row.key];
      else prices[row.key] = cents;
      changes.set(key, prices);
    }
    if (event && !changes.size) return;
    inFlight.current = true;
    setWorking(event ? "正在应用" : "重新取价");
    setError("");
    setStatus("");
    try {
      setPreview(await apply(event || (refresh && !compact) ? changes : undefined));
      setDraft({});
      if (event) setOnlyPending(false);
      setStatus(event ? "已应用" : refresh ? "已重新取价" : "");
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setWorking("");
      inFlight.current = false;
    }
  }
  // The adjustment tab is mounted lazily and keeps unapplied edits while switching tabs.
  const initialPreview = useRef(true);
  useEffect(() => {
    if (adjustment || compact || !initialPreview.current || disabled || !editable) return;
    initialPreview.current = false;
    if (!stored.some(group => group.details.length)) void save();
  });
  const form = (
    <form className="accessory-prices" data-adjustment={!!adjustment || undefined} onSubmit={save} noValidate>
      <div className="accessory-price-tools">
        {!history && <>
          <Button type="button" variant="secondary" size="sm" aria-pressed={onlyPending}
            onClick={() => setOnlyPending(value => !value)}>只看待补价</Button>
          {editable && <Button type="button" variant="ghost" size="sm" disabled={disabled || dirty}
            onClick={() => void save(undefined, true)}><RefreshCw size={14} aria-hidden />重新取价</Button>}
        </>}
        <Button type="button" variant="ghost" size="sm" aria-pressed={history} disabled={disabled}
          onClick={() => setHistory(value => !value)}><History size={15} aria-hidden />{history ? "返回明细" : "修改记录"}</Button>
      </div>
      <div className="accessory-price-scroll" key={String(history)}>
        {history ? <>
          {!events.length && <p>暂无临时价格修改记录</p>}
          {events.map(({ line, entry }, i) => <div className="accessory-price-record" key={i}>
            <span>{entry.name}<small>第 {line.number} 项 · {line.name}</small></span>
            <span>{entry.fromCents == null ? "原价" : yuan(entry.fromCents)} → {entry.toCents == null ? restoreLabel(entry.key) : yuan(entry.toCents)}</span>
            <span>{entry.actor}<small>{timestamp(entry.at)}</small></span>
          </div>)}
        </> : <>
          {!working && !error && (!rows.length || onlyPending && !pending) && <p>{onlyPending ? "没有待补价的附件" : "暂无附件价格明细"}</p>}
          {groups.map(group => {
            const { line, details } = group;
            const visible = kitEntries(details).filter(entry => !onlyPending ||
              (entry.kit ? entry.members : [entry.first]).some(row => row.source === "pending"));
            if (!visible.length) return null;
            return <section key={line.key} data-price-product={line.key} tabIndex={-1} aria-label={line.name}>
              <h3>第 {line.number} 项 · {line.name}<small>{line.fields.quantity} {line.fields.unit}</small></h3>
              <div className="accessory-price-grid accessory-price-head" aria-hidden="true">
                <span>附件</span><span>整单用量</span><span>{adjustment ? "折前单价" : "单价（元）"}</span><span>来源</span>
                {adjustment && <><span>折扣</span><span>折后单价</span></>}<span>{adjustment ? "折后金额" : "金额（元）"}</span>
              </div>
              {visible.map(entry => {
                const renderRow = (row: AccessoryPriceDetail) => {
                const sale = adjustment && appliedPrice(adjustment, line.key, row);
                const id = keyFor(group, row);
                const raw = draft[id] ?? (row.unitCents == null ? "" : price(row.unitCents));
                const count = Number(line.fields.quantity);
                const changing = Object.hasOwn(draft, id);
                const temporary = row.source === "temporary";
                const label = aeKitPartName(row.code,row.name);
                const name = [line.name, row.position, label].filter(Boolean).join(" ");
                return <div className="accessory-price-grid accessory-price-row" key={row.key} data-source={row.source}>
                  <span title={row.code}>{label}<small>{entry.kit ? row.position : [row.position, row.code].filter(Boolean).join(" · ")}</small></span>
                  <span>{numberFormat.format(row.perUnit * count)} {row.unit}
                    {count > 1 && <small>{numberFormat.format(row.perUnit)} × {count}</small>}</span>
                  {editable ? <div>
                    <Input label="" aria-label={name + " 临时单价"} inputMode="decimal" disabled={disabled}
                      placeholder={changing && temporary ? restoreLabel(row.key) : "—"} value={raw}
                      aria-invalid={parse(raw) === undefined}
                      onFocus={event => event.currentTarget.select()}
                      onChange={event => change(group, row, event.currentTarget.value)}
                      onKeyDown={event => {
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) void save(event);
                      }} />
                    {temporary && <Button type="button" variant="ghost" size="sm" disabled={disabled}
                      aria-label={name + " " + restoreLabel(row.key)} onClick={() => change(group, row, "")}>{restoreLabel(row.key)}</Button>}
                  </div> : <span>{yuan(row.unitCents)}</span>}
                  <span className="accessory-price-source">{changing ? raw.trim() ? "待应用" : restoreLabel(row.key) : sources[row.source]}</span>
                  {sale && <><span data-label="折扣">{sale.label}</span><span data-label="折后单价">{changing ? "—" : yuan(sale.unit)}</span></>}
                  <strong data-label="金额">{sale ? changing ? "待应用" : sale.amount == null ? sale.label === "随柜体" ? "已含" : "—" : yuan(sale.amount * count)
                    : row.amountCents == null ? "—" : yuan(row.amountCents * count)}</strong>
                </div>;
                };
                if (!entry.kit) return renderRow(entry.first);
                const [a,b] = entry.members;
                const total = entry.quantity * Number(line.fields.quantity);
                const pending = a.amountCents == null || b.amountCents == null;
                const pair = adjustment && [a,b].map(row => appliedPrice(adjustment, line.key, row));
                const changing = [a,b].some(row => Object.hasOwn(draft, keyFor(group, row)));
                const amount = pair && pair[0].amount != null && pair[1].amount != null ? pair[0].amount + pair[1].amount : null;
                return <details className="accessory-price-kit" key={a.key} open={onlyPending}>
                  <summary className="accessory-price-grid accessory-price-row">
                    <span>{entry.kit.name}<small>{a.position}</small></span>
                    <span>{numberFormat.format(total)} 套</span>
                    <span>{a.unitCents == null || b.unitCents == null ? "—" : yuan(a.unitCents+b.unitCents)}</span>
                    <span>{pending ? "待补价" : "查看分件"}</span>
                    {pair && <><span data-label="折扣">{pair[0].label === pair[1].label ? pair[0].label : "按分件"}</span>
                      <span data-label="折后单价">{changing || amount == null || !entry.quantity ? "—" : yuan(Math.round(amount / entry.quantity))}</span></>}
                    <strong data-label="金额">{pair ? changing ? "待应用" : amount == null ? pair[0].label === "随柜体" ? "已含" : "—"
                      : yuan(amount * Number(line.fields.quantity)) : pending ? "—" : yuan((a.amountCents!+b.amountCents!)*Number(line.fields.quantity))}</strong>
                  </summary>
                  {entry.members.map(renderRow)}
                </details>;
              })}
            </section>;
          })}
        </>}
      </div>
      {error && <p role="alert">{error}</p>}
      {!history && blocked && <p role="status">{blocked}</p>}
      {!history && compact && dirty && <p>应用将保存当前产品选型并计算。</p>}
      <div className="accessory-price-footer">
        <div aria-live="polite">{!history && <>{adjustment ? <span>附件金额已计入产品，临时价仅用于本单</span> : <>已计价小计（折前） <strong>{priced.length ? yuan(subtotal) : "—"}</strong></>}
          {pending > 0 && <small>待补价 {pending} 项</small>}</>}</div>
        {working ? <TimedLoad compact label={working} /> : status && <span role="status">{status}</span>}
        {(compact || dirty) && <Button type="button" size="sm" variant="secondary" disabled={!!working} onClick={() => {
          if (compact) setOpen(false);
          else { setDraft({}); setError(""); setStatus(""); }
        }}>
          {editable && dirty ? "取消" : "关闭"}
        </Button>}
        {!history && editable && <Button type="submit" size="sm" disabled={disabled || !dirty}>应用</Button>}
      </div>
    </form>
  );
  if (!compact) return form;
  return <>
    <Button ref={trigger} type="button" size="sm" variant="ghost" disabled={busy}
      aria-haspopup="dialog" onClick={() => {
        setHistory(false);
        setOnlyPending(false);
        setError("");
        setStatus("");
        setDraft({});
        setPreview(undefined);
        setOpen(true);
        if (editable) void save();
      }}>价格明细</Button>
    <Dialog open={open} onOpenChange={value => { if (!inFlight.current) setOpen(value); }}>
      <DialogContent title="附件价格明细" closeLabel="关闭附件价格明细"
        aria-describedby={undefined} className="arc-workbench-theme accessory-prices-dialog"
        onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus({ preventScroll: true }); }}>
        {form}
      </DialogContent>
    </Dialog>
  </>;
}
