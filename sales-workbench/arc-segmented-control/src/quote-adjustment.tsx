import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, RotateCcw, Undo2 } from "lucide-react";
import type { QuoteDetailLine, QuoteAccessory } from "./quote-detail-tabs";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "./arc/tabs/tabs";
import { projectCategories, productCostSections, liveCost, margin, type Category, type projectCost } from "./quote-project-cost";
import type { CostInspection } from "./quote-detail-tabs";
import { discountedCents, quoteComponentPricing, type QuotePriceAudit } from "./quote-price-audit";
import type { AccessoryPriceAudit } from "./selection-api";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import "./quote-adjustment.css";

// quick_quote rounds an eligible attachment's unit price before multiplying by its per-cabinet use.
// Explicit component overrides instead replace the whole per-cabinet amount.
export function previewComponents(audit: QuotePriceAudit & AccessoryPriceAudit, overrides: Record<string, number> | undefined, factor: number) {
  const result = quoteComponentPricing(audit, overrides, factor);
  if (factor === audit.factor) return result;
  const details = new Map(audit.priceDetails?.map(row => [row.key, row]));
  for (const part of result.attachments) {
    const detail = details.get(part.id);
    if (!part.discountable || detail?.unitCents == null || detail.amountCents !== part.amountCents) continue;
    const cents = discountedCents(discountedCents(detail.unitCents, factor), detail.perUnit);
    result.finalUnitCents += cents - part.discountedCents;
    part.discountedCents = cents;
  }
  return result;
}

export type AdjustmentTab = "quote" | "cost" | "prices";
type Money = (value: number) => string;
type SeriesRate = {
  series: string; label: string; count: number; value: string; mixed: boolean; changed: boolean;
  separate: number;
};

export function factorNumber(raw: string) {
  const value = raw.trim();
  const n = Number(value);
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && n >= 0 && n <= 1 ? n : NaN;
}
const fold = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 10 });
export function rateHint(factor: number) {
  if (!Number.isFinite(factor)) return "填 0～1";
  if (factor === 1) return "原价";
  if (factor === 0) return "零折";
  const tenths = Math.round(factor * 100);
  const digits = "零一二三四五六七八九";
  return tenths >= 10 && tenths < 100 && tenths / 100 === factor
    ? digits[Math.floor(tenths / 10)] + (tenths % 10 ? digits[tenths % 10] : "") + "折"
    : fold.format(factor * 10) + " 折";
}

// Compare integer cents, not rounded display strings. Attachments included in row.amount
// and the allocated freight must each be counted exactly once.
export function checkBatchAmounts(lines: { id: string; amount?: number }[], freight: number | undefined,
    shares: Record<string, number> | undefined) {
  if (!lines.length || freight == null) return {};
  const ids = new Set<string>();
  let products = 0, allocated = 0, sum = 0;
  let complete = true;
  for (const row of lines) {
    if (ids.has(row.id)) return { issue: "报价明细重复，请重新选择本批产品。" };
    ids.add(row.id);
    const share = shares?.[row.id] ?? 0;
    if (!Number.isSafeInteger(share) || share < 0) return { issue: "请核对分摊运费。" };
    allocated += share;
    if (row.amount == null) { complete = false; continue; }
    const cents = Math.round(row.amount * 100);
    if (!Number.isSafeInteger(cents)) return { issue: "请核对产品金额。" };
    products += cents;
    sum += cents + share;
  }
  if (!shares || allocated !== freight) return { issue: "分摊运费与本次运费不一致，请核对产品数量和运费。" };
  if (!complete) return {};
  if (products + freight !== sum || !Number.isSafeInteger(sum)) return { issue: "合计与明细不一致，请核对后再生成。" };
  return { products: products / 100, total: sum / 100 };
}

// Animate the label only, without remounting inputs or changing column widths.
function Figure({ children }: { children: string }) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef(children);
  useEffect(() => {
    const before = previous.current;
    previous.current = children;
    if (before === children || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const flash = element.current?.animate([{ backgroundColor: "color-mix(in srgb,currentColor 16%,transparent)" },
      { backgroundColor: "transparent" }], { duration: 450, easing: "ease-out" });
    return () => flash?.cancel();
  }, [children]);
  return <span className="qa-figure" ref={element}>{children}</span>;
}

export function RateField({ name, value, disabled, mixed, onChange, onReset, separate, resetLabel }: {
  name: string; value: string; disabled: boolean; mixed?: boolean; separate?: boolean;
  onChange: (value: string) => void; onReset?: () => void; resetLabel?: string;
}) {
  // Keep the selected text stable on focus. Changing 1.00 to 1 during focus
  // collapses the selection before the browser processes the first keystroke.
  const [typed, setTyped] = useState<string>();
  const factor = factorNumber(value);
  const display = typed !== value && !mixed && Number.isFinite(factor) && Number(factor.toFixed(2)) === factor
    ? factor.toFixed(2) : value;
  const source = separate == null ? "" : separate ? "单独" : "随系列";
  const invalid = !mixed && !Number.isFinite(factor);
  const label = resetLabel ?? "恢复原价";
  return <div className="qa-rate" data-separate={separate || undefined} data-invalid={invalid || undefined}>
    <input aria-label={name + "折扣系数"} inputMode="decimal" autoComplete="off" disabled={disabled}
      title={mixed ? "单品折扣不同，输入系列系数后可选择全部统一" : "系数范围 0～1，1 为原价，0.85 为八五折"}
      value={display} placeholder={mixed ? "分别设置" : "0～1"} aria-invalid={invalid}
      onChange={event => {
        const next = event.currentTarget.value.trim().replace(/[。．]/g, ".");
        setTyped(next);
        onChange(next);
      }}
      onFocus={event => event.currentTarget.select()}
      onBlur={() => setTyped(undefined)} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          if (!invalid) event.currentTarget.blur();
        }
      }} />
    <small>{source && !invalid ? source : mixed || factor === 1 ? "" : rateHint(factor)}</small>
    {onReset ? <button className="qa-icon" type="button" title={label} aria-label={name + label}
      disabled={disabled} onClick={onReset}><RotateCcw size={14} /></button> : null}
  </div>;
}

export function AdjustmentHeader({ format, total, product, totalVisible, freight, freightText, freightHint, gross, net,
  groups, disabled, partial, batch, scope, history, problem, changed, undo, onFreight, onRate, unify, warning }: {
  format: Money; total?: number; product?: number; totalVisible: (value: boolean) => void; freight?: number; freightText: string; freightHint: string;
  gross: string; net: string; groups: SeriesRate[]; disabled: boolean; partial: boolean;
  batch?: boolean; scope?: ReactNode; history?: ReactNode;
  problem?: ReactNode; warning?: ReactNode; changed: boolean; undo: () => void;
  onFreight: (value: string) => void; onRate: (group: string, value: string) => void;
  unify: (key: string) => void;
}) {
  const [tip, setTip] = useState(false);
  const main = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The embedded workbench can be clipped by its host. Only the quote's
    // own scroll position should move the total into the sticky footer.
    const amount = main.current?.querySelector("dd");
    if (!amount) return;
    const body = amount.closest("#sales-record-body");
    const scroller = body ?? window;
    let previous: boolean | undefined;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = amount.getBoundingClientRect();
      if (!box.height) return;
      const top = Math.max(0, body?.getBoundingClientRect().top ?? 0);
      const visible = box.bottom > top;
      if (visible !== previous) totalVisible(visible);
      previous = visible;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    const resize = new ResizeObserver(schedule);
    resize.observe(amount);
    if (body) resize.observe(body);
    scroller.addEventListener("scroll", schedule, { passive: true, capture: true });
    return () => {
      scroller.removeEventListener("scroll", schedule, true);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [totalVisible]);
  const money = (value?: number) => value == null ? "—" : format(value);
  return <section className="qa-header" tabIndex={-1} aria-label="价格调整">
    <div className="qa-results">
      <dl aria-live="polite">
        <div className="qa-main" ref={main} data-money="total" tabIndex={0}><dt>{batch ? "本批合计" : partial ? "已选型小计" : "报价合计"}<span>（含运费）</span></dt>
          <dd><Figure>{money(total)}</Figure></dd></div>
        <div data-money="product" tabIndex={0}><dt>产品金额<span>（折后）</span></dt><dd><Figure>{money(product)}</Figure></dd></div>
        <div data-money="freight" tabIndex={0}><dt>{batch ? "本批运费" : "项目运费"}</dt><dd><Figure>{money(freight == null ? undefined : freight / 100)}</Figure></dd></div>
        {[["毛利率", gross], ["净利率", net]].map(([label, text]) =>
          <div key={label}><dt>{label}</dt><dd data-loss={text.startsWith("-") || undefined}>
            <Figure>{text}</Figure></dd></div>)}
      </dl>
      {problem}
    </div>
    <div className="qa-controls">
      {history}{scope}
      {groups.map(group => <div className="qa-cluster" key={group.series}>
        <span title={group.count + " 项可调价产品"}>{group.label}折扣</span>
        <RateField name={group.label} value={group.value} mixed={group.mixed && !group.changed}
          disabled={disabled} onChange={value => onRate(group.series, value)}
          onReset={group.value && factorNumber(group.value) !== 1 ? () => onRate(group.series, "1") : undefined} />
        {group.separate > 0 && <span className="qa-separate">{group.separate} 项单独调整
          <button type="button" className="qa-text" disabled={disabled || !Number.isFinite(factorNumber(group.value))}
            title="让本系列所有可折扣产品跟随系列系数" onClick={() => unify(group.series)}>全部统一</button>
        </span>}
      </div>)}
      <div className="qa-cluster qa-shipping" data-money="freight"
        onMouseEnter={() => setTip(true)} onMouseLeave={event => {
          if (!event.currentTarget.contains(document.activeElement)) setTip(false);
        }} onFocus={() => setTip(true)} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTip(false);
      }} onKeyDown={event => { if (event.key === "Escape") setTip(false); }}>
        <label htmlFor="quote-project-freight">{batch ? "本批运费" : "项目总运费"}</label>
        <div className="qa-freight"><span>¥</span>
          <input id="quote-project-freight" inputMode="decimal" value={freightText} placeholder="0.00" onFocus={event => event.currentTarget.select()}
            disabled={disabled} aria-invalid={freight == null} aria-describedby="qa-freight-hint"
            onChange={event => onFreight(event.currentTarget.value.replace(/[。．]/g, "."))}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault(); if (freight != null) event.currentTarget.blur();
            } }} />
        </div>
        <span className="qa-tip" role="tooltip" id="qa-freight-hint" data-open={tip || undefined}>{freightHint}</span>
      </div>
      {changed && <button type="button" className="qa-text qa-undo" disabled={disabled} onClick={undo}
        title="撤销未保存的系列折扣、单品折扣和项目运费"><Undo2 size={14} />撤销调价</button>}
    </div>
    {warning}
  </section>;
}

type Product = QuoteDetailLine & {
  original?: number; share?: number; factorControl: ReactNode; pending?: boolean;
  components?: ReturnType<typeof quoteComponentPricing>; fixed?: boolean;
};
export function ProductPrices({ lines, format, selected, select, accessories, extra, missing, more, loading, memory }: {
  memory?: string;
  lines: Product[]; format: Money; selected?: string; accessories: QuoteAccessory[];
  select: (key?: string) => void; extra?: ReactNode; more?: ReactNode; loading: boolean;
  missing: (key: string) => void;
}) {
  const [expanded, setExpanded] = useState<string>();
  const scroll = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef(0);
  const valid = lines.map(row => row.id).join(",");
  useLayoutEffect(() => () => window.clearTimeout(pendingScroll.current), [memory, valid, expanded]);
  useLayoutEffect(() => {
    setExpanded(undefined);
    const el = scroll.current;
    if (!el || !memory) return;
    const key = memory + ":rows";
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || "null");
      if (saved?.scope !== valid) { el.scrollTo(0, 0); return; }
      if (typeof saved.expanded === "string") setExpanded(saved.expanded);
      const frame = requestAnimationFrame(() => el.scrollTo(saved.left || 0, saved.top || 0));
      return () => cancelAnimationFrame(frame);
    } catch { /* Memory is optional. */ }
  }, [memory, valid]);
  function remember(id?: string) {
    if (!memory || !scroll.current) return;
    try {
      const { scrollTop: top, scrollLeft: left } = scroll.current;
      sessionStorage.setItem(memory + ":rows", JSON.stringify({ scope: valid, expanded: id, top, left }));
    } catch { /* Keep this visit usable without storage. */ }
  }
  const [dialog, setDialog] = useState<string>();
  const product = lines.find(row => row.id === dialog && row.id === selected);
  const money = (n?: number) => n == null ? "—" : format(n);
  return <div className="qa-scroll" ref={scroll} onScroll={() => {
    window.clearTimeout(pendingScroll.current);
    pendingScroll.current = window.setTimeout(() => remember(expanded), 110);
  }}
    role="region" aria-label="产品报价表" tabIndex={0}>
    <table className="qa-table" data-workbench-table-off="">
      <thead><tr>{["产品名称", "规格尺寸", "数量", "原单价", "折扣系数", "折后单价"].map(col =>
        <th key={col} scope="col">{col}</th>)}
        <th scope="col" data-money="product" title="折后单价 × 数量">产品金额</th>
        <th scope="col" data-money="freight">分摊运费</th>
        <th scope="col" data-money="total" title="产品金额 + 分摊运费">报价总价</th>
      </tr></thead>
      <tbody>{lines.map(row => {
        const open = expanded === row.id;
        const base = row.components;
        const amount = row.amount == null || row.share == null ? undefined : (Math.round(row.amount * 100) + row.share) / 100;
        const name = row.name;
        const parts = open ? accessories.filter(item => item.lineId === row.id && item.included) : [];
        return <Fragment key={row.id}>
          <tr data-active={row.id === selected || undefined} onClick={e => {
            if (!(e.target as HTMLElement).closest("button,input,a,select")) select(row.id === selected ? undefined : row.id);
          }}>
            <td><button type="button" className="qa-disclose" aria-expanded={open} title={name}
              onClick={() => { select(row.id); setExpanded(open ? undefined : row.id); remember(open ? undefined : row.id); }}>
              <ChevronDown size={15} aria-hidden /><span>{name}</span></button></td>
            <td data-caption="规格尺寸" title={row.series}>{row.specification || "—"}</td>
            <td data-caption="数量">{row.quantity} {row.unit}</td>
            <td data-caption="原单价" className="qa-original">{money(row.original)}</td>
            <td data-caption="折扣系数">{row.factorControl}</td>
            <td data-caption="折后单价"><Figure>{money(row.unitPrice)}</Figure></td>
            <td data-caption="产品金额" data-money="product"><Figure>{money(row.amount)}</Figure></td>
            <td data-caption="分摊运费" data-money="freight"><Figure>{money(row.share == null ? undefined : row.share / 100)}</Figure></td>
            <td data-caption="报价总价" data-money="total">{row.pending ? <button type="button" className="qa-text qa-error" onClick={() => missing(row.id)}>补齐单价</button>
              : <strong><Figure>{loading ? "核算中…" : money(amount)}</Figure></strong>}</td>
          </tr>
          {open && <tr className="qa-breakdown"><td colSpan={9}>
            <div>
              {base && <div className="qa-components">
                <span>{row.type === "独立附件" ? "独立附件" : "柜体"}<b>{money(base.cabinetDiscountedCents / 100)}</b></span>
                {base.attachments.map(part => <span key={part.id}>{part.name}{!part.discountable && " · 不打折"}
                  <b>{money(part.discountedCents / 100)}</b></span>)}
                <span>每{row.unit || "件"}合计<b>{money(row.unitPrice)}</b></span>
              </div>}
              {row.pending && <button type="button" className="qa-text qa-warn" onClick={() => missing(row.id)}>查看待补价项</button>}
              {parts.length > 0 && <p>{parts.map(p => p.name + (p.included ? "（已含）" : "")).join("、")}</p>}
              {selected === row.id && extra}
              {selected === row.id && more && <button className="qa-text" type="button" aria-haspopup="dialog"
                onClick={() => { select(row.id); setDialog(row.id); }}>更多调整</button>}
            </div>
          </td></tr>}
        </Fragment>;
      })}</tbody>
    </table>
    {product && <Dialog open onOpenChange={open => { if (!open) setDialog(undefined); }}>
      <DialogContent className="arc-workbench-theme sel-dialog qa-more" title={product.name + " · 更多调整"}
        closeLabel="关闭" description="按当前选型和折扣试算，不修改已保存的价格。">{more}</DialogContent>
    </Dialog>}
  </div>;
}

type Costs = ReturnType<typeof projectCost>;
export type PriceInspection = Omit<CostInspection, "category"> & { category?: Category };
type CostProps = {
  data: Costs; format: Money; weight: string; disabled: boolean; partial: boolean;
  inspect: (target: PriceInspection) => void; progress: (row: QuoteDetailLine) => ReactNode;
  select: (key: string) => void; current: string; invalid: boolean;
};

function CostTable({ data, format, weight, disabled, partial, inspect, progress, current, select, invalid }: CostProps) {
  const [breakdown, setBreakdown] = useState<Category>();
  const [summary, setSummary] = useState(false);
  const table = useRef<HTMLTableElement>(null);
  const money = (cents?: number) => cents == null ? "—" : format(cents / 100);
  const title = partial ? "已选型产品成本" : "整单成本";
  const index = breakdown && projectCategories.indexOf(breakdown);
  useEffect(() => {
    if (disabled || summary) return;
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey ||
          event.shiftKey || event.metaKey || !table.current?.getClientRects().length ||
          (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role=textbox], [role=combobox]'))) return;
      const category = ({ m: "材料成本", f: "辅材成本", l: "人工成本" } as const)[event.key.toLowerCase() as "m" | "f" | "l"];
      if (!category || Array.from(document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"]'))
        .some(el => el.getClientRects().length)) return;
      const focused = document.activeElement?.closest("tr");
      const row = focused && table.current.contains(focused) ? focused :
        Array.from(table.current.rows).find(r => r.dataset.product === current);
      const trigger = row?.querySelector<HTMLButtonElement>("[data-inspect]");
      const lineId = row?.getAttribute("data-product");
      if (trigger && lineId) { event.preventDefault(); inspect({ lineId, category, trigger }); }
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [current, disabled, inspect, summary]);
  return <>
    <div className="qa-cost-heading">
      <strong>{title}　{data.cost == null ? "待核算" : money(data.cost)}</strong>
      <span>自制件重量　{weight}</span>
      <button className="qa-text" type="button" onClick={() => { setBreakdown(undefined); setSummary(true); }}>分项汇总</button>
    </div>
    <div className="qa-scroll" role="region" aria-label="成本明细" tabIndex={0}>
      <table className="qa-table qa-cost-table" ref={table} data-workbench-table-off="">
        <thead><tr>{["产品名称", "数量", "报价总价", "成本单价", "成本总价", "毛利率", "净利率", "操作"].map(name =>
          <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.line.id} data-product={row.line.id} data-active={current === row.line.id || undefined}
          onClick={event => { if (!(event.target as HTMLElement).closest("button")) select(row.line.id); }}>
          <td title={row.line.specification}>{row.line.name}{progress(row.line)}</td>
          <td data-caption="数量">{row.qty} {row.line.unit}</td>
          <td data-caption="报价总价" data-money="total">{money(invalid ? undefined : row.revenue)}</td><td data-caption="成本单价">{money(row.unit)}</td>
          <td data-caption="成本总价">{row.conflict ? "待核对" : row.cost == null ? "待核算" : money(row.cost)}</td>
          {[row.grossCost, row.cost].map((value, i) => {
            const label = margin(invalid ? undefined : row.revenue, value);
            return <td data-caption={i ? "净利率" : "毛利率"} key={i} data-loss={label.startsWith("-") || undefined}>{label}</td>;
          })}
          <td><button type="button" className="qa-text" aria-haspopup="dialog" aria-keyshortcuts="M F L" data-inspect=""
            disabled={disabled} onClick={e => inspect({ lineId: row.line.id, trigger: e.currentTarget })}>查看明细</button></td>
        </tr>)}</tbody>
      </table>
    </div>
    {summary && <Dialog open onOpenChange={open => setSummary(open)}>
      <DialogContent className="arc-workbench-theme sel-dialog qa-summary" title={breakdown ? breakdown + "汇总" : title}
        description={breakdown ? "产品单价、数量及成本金额" : "成本运费按核算口径列示，与报价运费分开。"} closeLabel="关闭">
        {breakdown && index !== undefined ? <>
          <button className="qa-text" type="button" onClick={() => setBreakdown(undefined)}>返回分项汇总</button>
          <div className="cost-summary-list">
            <div><span>产品</span><span>单价</span><span>数量</span><span>金额</span></div>
            {data.rows.map(row => {
              const section = productCostSections(row)[index];
              return <div key={row.line.id}><span>{row.line.name}
                {section.tax?.negative ? " · 税基为负" : section.partial ? " · 小计" : section.trial ? " · 试算" : ""}</span>
                <span>{money(section.amountCents)}</span><span>{row.qty} {row.line.unit}</span><strong>{money(row.totals[index])}</strong>
              </div>;
            })}
          </div>
        </> : <div className="qa-cost-list">
          {projectCategories.map((category, i) => {
            const known = [data.knownMaterials, data.knownSupplies, data.knownLabor, data.knownCoating, data.knownPurchases,
              undefined, undefined, data.knownTax, data.knownCostFreight][i];
            const trial = data.rows.some(row => liveCost(row.material, category)?.trial);
            return <button type="button" key={category} onClick={() => setBreakdown(category)}>
              <span>{category}</span><strong>{trial ? "试算 " : ""}{data.totals[i] == null && known != null ? "小计 " : ""}
                {money(data.totals[i] ?? known)}</strong></button>;
          })}
          {data.unassigned.map(item => <p key={item.id}>{item.name} · 归属待核对，暂不合计</p>)}
        </div>}
      </DialogContent>
    </Dialog>}
  </>;
}

export function AdjustmentTabs({ tab, onTab, products, costs, prices, visited }: {
  tab: AdjustmentTab; onTab: (key: AdjustmentTab) => void; products: ReactNode; costs: CostProps;
  prices: ReactNode; visited: boolean;
}) {
  return <section className="quote-selection-detail-section arc-workbench-theme qa-details" aria-label="报价与成本明细">
    <Tabs value={tab} onValueChange={key => onTab(key as AdjustmentTab)}>
      <TabsList aria-label="调价明细">
        <TabsTrigger value="quote">报价明细</TabsTrigger>
        <TabsTrigger value="cost">成本明细</TabsTrigger>
        <TabsTrigger value="prices">附件价格明细</TabsTrigger>
      </TabsList>
      <TabsContent value="quote" forceMount style={tab === "quote" ? undefined : { display: "none" }}>{products}</TabsContent>
      <TabsContent value="cost" forceMount style={tab === "cost" ? undefined : { display: "none" }}>
        <CostTable {...costs} />
      </TabsContent>
      {(visited || tab === "prices") && <TabsContent value="prices" forceMount style={tab === "prices" ? undefined : { display: "none" }}>{prices}</TabsContent>}
    </Tabs>
  </section>;
}
