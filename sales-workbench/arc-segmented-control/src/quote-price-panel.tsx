import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, LoaderCircle, CircleAlert } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { type Category, type RecordedCost, type productCostSections } from "./quote-project-cost";
import { selectedSeries } from "./product-series";
import { Breakdown, materialGroups, money, useMaterialPreview, type MaterialProps } from "./quote-material-cost";
import { SupplyDetails, supplyGroups } from "./quote-supply-cost";
import { LaborDetails, type LaborProps, useSavedLabor } from "./quote-labor-cost";
import { isSalesAE } from "./selection-mount-material";
import "./quote-price-panel.css";

type Props = MaterialProps & LaborProps & {
  sections: ReturnType<typeof productCostSections>;
  initialMaterial: boolean;
  unit: string;
};
type Inspection = { category: Category; group?: string; recordId?: string };
const material = "材料成本";
const supply = "辅材成本";
const labor = "人工成本";
const amount = (cents?: number) => cents === undefined ? "" : money(cents / 100);

function RecordedDetails({ entries }: { entries: RecordedCost[] }) {
  return <div className="price-records">{entries.map((entry, index) =>
    <section key={index}>
      <h3><span>{entry.name}</span><strong>{amount(entry.amountCents)}</strong></h3>
      <dl>
        {entry.specification && <><dt>规格</dt><dd>{entry.specification}</dd></>}
        {Number.isFinite(entry.unitPrice) && <><dt>单价</dt><dd>{entry.unitPrice} 元{entry.unit && " / " + entry.unit}</dd></>}
        {entry.formula && <><dt>计算公式</dt><dd>{entry.formula}</dd></>}
        <dt>取值来源</dt><dd>{entry.source}</dd>
        {entry.note && <><dt>备注</dt><dd>{entry.note}</dd></>}
      </dl>
    </section>)}</div>;
}

function Tag({ trial, partial }: { trial?: boolean; partial?: boolean }) {
  return (trial || partial) ? <span className="mat-trial">{trial && "试算"}{partial && "小计"}</span> : null;
}

export function QuotePricePanel(props: Props) {
  const { line, fields, preview, sections, onInspect } = props;
  const { grade, result, options, updating, loading, error, progress, status,
    supplies, supplyLoading, supplyError, supplyStatus } = useMaterialPreview(props);
  const [category, setCategory] = useState<Category | undefined>(props.initialMaterial ? material : undefined);
  const [detail, setDetail] = useState<Inspection>();
  const [savingLabor, setSavingLabor] = useState(false);
  const liveLabor = preview && isSalesAE(fields) && !line.receipt && line.status !== "submitted"
    && !sections.some(row => row.category === labor && row.details.length);
  const laborContext = { ...props, grade };
  const savedLabor = useSavedLabor(laborContext, liveLabor);
  const laborDialog = detail?.category === labor && liveLabor;
  const panel = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef(category);
  const scroll = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const selected = sections.find(row => row.category === category);
  const savedMaterial = sections.find(row => row.category === material)!.details;
  const groups = result ? materialGroups(result) : [];
  const canInspect = preview ? groups.length > 0 && !updating : savedMaterial.length > 0;
  const previewSupplies = preview && fields.kind === "cabinet";
  const supplyResult = previewSupplies && !supplyLoading && !supplyError ? supplies : undefined;
  const supplySections = supplyGroups(supplyResult);
  const canInspectSupplies = supplySections.length > 0;
  const pendingSupplies = supplySections.reduce((n, group) => n + group.pending, 0);
  const supplyNote = pendingSupplies > 0 && <small className="supply-pending">待补 {pendingSupplies} 项</small>;
  const materialView = preview ? { data: result, loading, error, progress, status, groups: groups.map(group => ({
    name: group.name, cost: group.cost, pending: group.rows.filter(item => item.issue).length,
  })) } : undefined;
  const supplyView = previewSupplies ? { data: supplyResult, loading: supplyLoading, error: supplyError,
    progress: "正在核对辅材…", status: supplyStatus, groups: supplySections } : undefined;
  const laborView = liveLabor ? { data: savedLabor.data, loading: savedLabor.loading,
    error: line.laborSetting ? savedLabor.error : undefined,
    progress: "正在核对计工净重…", status: null, groups: [] } : undefined;
  const liveView = (key?: Category) => key === material ? materialView : key === supply ? supplyView
    : key === labor ? laborView : undefined;
  const shortcut = (key: Category) => key === material && canInspect ? "M"
    : key === supply && canInspectSupplies ? "F" : key === labor && liveLabor ? "L" : undefined;
  const sizes = [fields.width, fields.height, fields.depth];
  const size = fields.kind === "cabinet" && sizes.every(Boolean) ? sizes.join(" × ") : result?.size;
  const series = fields.kind === "cabinet" && selectedSeries(fields);
  const model = result?.model || (series
    ? series.products.find(product => product.product_code === fields.model)?.product_name || series.label
    : fields.series || fields.model);
  const spec = [model, size && size + " mm"].filter(Boolean).join(" · ");
  const unit = props.unit || "台";
  const count = Number(fields.quantity);
  const dialogDescription = [line.name, spec].filter(Boolean).join(" · ");

  useLayoutEffect(() => {
    if (previous.current === category) return;
    const container = panel.current?.closest(".sel-form-scroll");
    if (container) container.scrollTop = category ? 0 : scroll.current;
    const target = category ? back.current :
      panel.current?.querySelector<HTMLElement>('[data-cost="' + previous.current + '"]');
    target?.focus({ preventScroll: true });
    previous.current = category;
  }, [category]);

  useEffect(() => {
    if (!detail) return;
    onInspect(true);
    return () => onInspect(false);
  }, [detail, onInspect]);

  function inspect(next: Inspection, target: HTMLElement | null) {
    opener.current = target && target !== document.body ? target :
      panel.current?.querySelector<HTMLElement>('[data-cost="' + next.category + '"]') ?? back.current;
    setDetail(next);
  }
  useEffect(() => {
    if (detail || (!canInspect && !canInspectSupplies && !liveLabor)) return;
    function keyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey ||
          event.altKey || event.shiftKey || event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox]")) return;
      const key = event.key.toLowerCase();
      const target = key === "m" && canInspect ? material : key === "f" && canInspectSupplies ? supply
        : key === "l" && liveLabor ? labor : undefined;
      if (!target) return;
      if (!panel.current?.getClientRects().length ||
          Array.from(document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]'))
            .some(node => node.getClientRects().length > 0)) return;
      event.preventDefault();
      inspect({ category: target }, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    document.addEventListener("keydown", keyDown);
    return () => document.removeEventListener("keydown", keyDown);
  }, [detail, canInspect, canInspectSupplies, liveLabor]);

  const isMaterial = selected?.category === material && preview;
  const current = liveView(category);
  const currentKey = category && shortcut(category);
  const inspected = liveView(detail?.category);
  const supplyDialog = detail?.category === supply && previewSupplies;
  const missing = groups.flatMap(group => group.rows).filter(item => item.issue).length;
  const openGroup = groups.find(group => group.name === detail?.group);
  const recorded = detail && !inspected
    ? sections.find(row => row.category === detail.category)?.details.filter(entry =>
      detail.recordId === undefined || detail.recordId === entry.id) : undefined;
  // A catalogue change can move the open item to the other ledger. Never
  // substitute whichever entry now occupies the same row.
  const removed = recorded ? !recorded.length : Boolean(!laborDialog && inspected && inspected.data &&
    !inspected.groups.some(group => !detail?.group || group.name === detail.group));
  useEffect(() => { if (removed) setDetail(undefined); }, [removed]);
  const dialogAmount = openGroup ? openGroup.cost : result?.subtotal;
  const title = detail ? (supplyDialog ? supply : detail.group || detail.category) + "明细" : "";
  const total = selected && (current ? current.data?.subtotal :
    selected.amountCents === undefined ? undefined : selected.amountCents / 100);
  const partial = current ? current.data && !current.data.complete : selected?.partial;
  const trial = current ? current.data?.trial : selected?.trial;
  return <section className="price-panel" aria-label="产品价格" ref={panel} onKeyDown={event => {
    // Handle the nested page before the workspace's document-level Escape exits the quote.
    if (!category || detail || event.key !== "Escape" || event.defaultPrevented ||
        event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    setCategory(undefined);
  }}>
    {!selected ? <div className="price-overview" key="overview">
      <div className="price-caption"><span>成本分类</span><span>金额（元 / {unit}）</span></div>
      <section className="price-list" aria-label="成本分项">
        {sections.map(row => {
          const live = liveView(row.category);
          const value = live ? !live.loading && money(live.data?.subtotal) : amount(row.amountCents);
          const hint = live && (live.loading ? live.progress : live.error);
          return <button type="button" key={row.category} data-cost={row.category}
            className="price-row" onClick={event => {
              if (row.category === labor && liveLabor) {
                inspect({ category: labor }, event.currentTarget);
                return;
              }
              scroll.current = event.currentTarget.closest(".sel-form-scroll")?.scrollTop ?? 0;
              setCategory(row.category);
            }}
            title={hint || undefined} aria-keyshortcuts={shortcut(row.category)}>
            <span className="price-label">{row.category}
              {row.category === labor && liveLabor && <kbd>L</kbd>}
              {live ? !live.loading && live.data && <Tag trial={live.data.trial} partial={!live.data.complete && live.data.subtotal != null} />
                : <Tag trial={row.trial} partial={row.partial} />}
              {row.category === supply && supplyNote}</span>
            <span className="price-row-value" aria-live={live ? "polite" : undefined}>
              {live && live.loading && <LoaderCircle className="price-spinner" size={15} aria-label={live.progress} />}
              {live && live.error && <CircleAlert size={15} aria-label={live.error} />}
              <span className="price-amount">{value}</span>
            </span>
            <ChevronRight size={15} aria-hidden />
          </button>;
        })}
      </section>
    </div> : <div className="price-category" key={selected.category}>
      <div className="price-nav">
        <Button variant="ghost" size="sm" type="button" ref={back} aria-label="返回价格总览"
          onClick={() => setCategory(undefined)}><ChevronLeft size={16} aria-hidden />价格</Button>
        {currentKey && <Button variant="ghost" size="sm" type="button"
          aria-keyshortcuts={currentKey} onClick={event => inspect({ category: selected.category }, event.currentTarget)}>
          明细 <kbd>{currentKey}</kbd></Button>}
      </div>
      <header className="price-title">
        <h3>{selected.category} <Tag trial={trial} partial={partial && total != null} />
          {category === supply && supplyNote}</h3>
        {total != null && <strong aria-live="polite">{current?.loading ? "计算中…" : money(total)} <small>/ {unit}</small></strong>}
      </header>
      {total != null && count > 1 && !current?.loading && <div className="price-order">
        {count} {unit}{partial ? "小计" : "合计"}　{amount(Math.round(total * 100) * count)}</div>}
      {isMaterial && options}
      <div className="price-groups">
        {current ? current.data ? current.groups.map(group =>
          <button type="button" className="price-row" key={group.name} disabled={current.loading}
            onClick={event => inspect({ category: selected.category, group: group.name }, event.currentTarget)}>
            <span className="price-label">{group.name}{group.pending > 0 && <small>待补 {group.pending} 项</small>}</span>
            <span className="price-amount">{!current.loading && money(group.cost)}</span>
            <ChevronRight size={15} aria-hidden />
          </button>) : current.status : selected.details.map(entry =>
          <button type="button" className="price-row" key={entry.id}
            onClick={event => inspect({ category: selected.category, recordId: entry.id }, event.currentTarget)}>
            <span className="price-label">{entry.name}{entry.specification && <small>{entry.specification}</small>}</span>
            <span className="price-amount">{amount(entry.amountCents)}</span>
            <ChevronRight size={15} aria-hidden />
          </button>)}
        {(current ? current.data && !current.groups.length : !selected.details.length) &&
          <p className="price-group-empty">暂无核算明细</p>}
      </div>
    </div>}
    <Dialog open={Boolean(detail)} onOpenChange={open => { if (!open && !savingLabor) setDetail(undefined); }}>
      <DialogContent title={title} description={dialogDescription} closeLabel={"关闭" + title}
        className={"arc-workbench-theme sel-dialog " + (laborDialog ? "labor-dialog" : supplyDialog ? "mat-dialog supply-dialog"
          : recorded || (openGroup && dialogAmount == null) ? "price-dialog" : "mat-dialog")}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (opener.current?.isConnected && opener.current !== document.body && !opener.current.matches(":disabled"))
            opener.current.focus({ preventScroll: true });
          else (back.current || panel.current?.querySelector<HTMLElement>("[data-cost]"))?.focus({ preventScroll: true });
        }}>
        {laborDialog ? <LaborDetails key={JSON.stringify([line.key, line.revision, fields, grade])}
          context={laborContext} saved={savedLabor} saving={savingLabor}
          setSaving={setSavingLabor} close={() => setDetail(undefined)} />
        : supplyDialog ? supplyResult
          ? <SupplyDetails result={supplyResult} groups={supplySections} group={detail?.group} unit={unit} />
          : supplyStatus
        : recorded ? <RecordedDetails entries={recorded} /> : result ? <>
          {(!openGroup || dialogAmount != null) && <div className="mat-summary">
            <div aria-live="polite">
              {!openGroup && (result.complete ? material : "已核算小计")}
              <Tag trial={openGroup ? openGroup.rows.some(row => row.reference || row.assumed) : result.trial}
                partial={openGroup?.rows.some(row => Boolean(row.issue))} />
              {updating ? "计算中…" : dialogAmount != null &&
                <strong>{money(dialogAmount)}<small> / {result.unit}</small></strong>}
              {!openGroup && result.total != null && count > 1 && !updating &&
                <span>{count} {unit}{missing ? "小计" : "合计"}　{money(result.total)}</span>}
            </div>
            {detail?.group !== "自制件" && options}
          </div>}
          <div className="mat-body" aria-busy={updating}>
            <Breakdown result={result} group={detail?.group} />
          </div>
        </> : status}
      </DialogContent>
    </Dialog>
  </section>;
}
