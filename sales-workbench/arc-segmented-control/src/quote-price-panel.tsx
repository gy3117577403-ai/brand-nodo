import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, LoaderCircle, CircleAlert } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { type Category, type RecordedCost, type productCostSections } from "./quote-project-cost";
import { selectedSeries } from "./product-series";
import { Breakdown, materialGroups, money, useMaterialPreview, type MaterialProps } from "./quote-material-cost";
import "./quote-price-panel.css";

type Props = MaterialProps & {
  sections: ReturnType<typeof productCostSections>;
  initialMaterial: boolean;
  unit: string;
};
type Inspection = { category: Category; group?: string; recordId?: string };
const material = "材料成本";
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
  const { result, options, updating, loading, error, progress, status } = useMaterialPreview(props);
  const [category, setCategory] = useState<Category | undefined>(props.initialMaterial ? material : undefined);
  const [detail, setDetail] = useState<Inspection>();
  const panel = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef(category);
  const scroll = useRef(0);
  const opener = useRef<HTMLElement | null>(null);
  const selected = sections.find(row => row.category === category);
  const savedMaterial = sections.find(row => row.category === material)!.details;
  const groups = result ? materialGroups(result) : [];
  const canInspect = preview ? groups.length > 0 && !updating : savedMaterial.length > 0;
  const sizes = [fields.width, fields.height, fields.depth];
  const size = fields.kind === "cabinet" && sizes.every(Boolean) ? sizes.join(" × ") : result?.size;
  const series = fields.kind === "cabinet" && selectedSeries(fields);
  const model = result?.model || (series
    ? series.products.find(product => product.product_code === fields.model)?.product_name || series.label
    : fields.series || fields.model);
  const spec = [model, size && size + " mm"].filter(Boolean).join(" · ");
  const unit = props.unit || "台";
  const count = Number(fields.quantity);
  const header = [line.name, spec].filter(Boolean).join(" · ");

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
    opener.current = target;
    setDetail(next);
  }
  const allMaterial: Inspection = { category: material };
  useEffect(() => {
    if (detail || !canInspect) return;
    function keyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey ||
          event.altKey || event.shiftKey || event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable=true], [role=textbox], [role=combobox]")) return;
      if (event.key.toLowerCase() !== "m") return;
      if (!panel.current?.getClientRects().length ||
          Array.from(document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]'))
            .some(node => node.getClientRects().length > 0)) return;
      event.preventDefault();
      inspect(allMaterial, document.activeElement instanceof HTMLElement ? document.activeElement : null);
    }
    document.addEventListener("keydown", keyDown);
    return () => document.removeEventListener("keydown", keyDown);
  }, [detail, canInspect, preview, savedMaterial]);

  const isMaterial = selected?.category === material && preview;
  const missing = groups.flatMap(group => group.rows).filter(item => item.issue).length;
  const openGroup = groups.find(group => group.name === detail?.group);
  const recorded = detail && !(detail.category === material && preview)
    ? sections.find(row => row.category === detail.category)?.details.filter(entry =>
      detail.recordId === undefined || detail.recordId === entry.id) : undefined;
  // A catalogue change can move the open item to the other ledger. Never
  // substitute whichever entry now occupies the same row.
  const removed = recorded ? !recorded.length : Boolean(detail && result &&
    (!groups.length || (detail.group && !openGroup)));
  useEffect(() => { if (removed) setDetail(undefined); }, [removed]);
  const dialogAmount = openGroup ? openGroup.cost : result?.subtotal;
  const title = detail ? (detail.group || detail.category) + "明细" : "";
  const total = selected && (isMaterial ? result?.subtotal :
    selected.amountCents === undefined ? undefined : selected.amountCents / 100);
  const partial = isMaterial ? result && !result.complete : selected?.partial;
  const trial = isMaterial ? result?.trial : selected?.trial;
  return <section className="price-panel" aria-label="产品价格" ref={panel} onKeyDown={event => {
    // Handle the nested page before the workspace's document-level Escape exits the quote.
    if (!category || detail || event.key !== "Escape" || event.defaultPrevented ||
        event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    setCategory(undefined);
  }}>
    <header className="price-product">
      <h3>{line.name}</h3>
      {spec && <span>{spec}</span>}
    </header>
    {!selected ? <div className="price-overview" key="overview">
      <div className="price-caption"><span>成本分类</span><span>金额（元 / {unit}）</span></div>
      <section className="price-list" aria-label="成本分项">
        {sections.map(row => {
          const live = row.category === material && preview;
          const value = live ? !loading && money(result?.subtotal) : amount(row.amountCents);
          const hint = live && (loading ? progress : error);
          return <button type="button" key={row.category} data-cost={row.category}
            className="price-row" onClick={event => {
              scroll.current = event.currentTarget.closest(".sel-form-scroll")?.scrollTop ?? 0;
              setCategory(row.category);
            }}
            title={hint || undefined} aria-keyshortcuts={row.category === material && canInspect ? "M" : undefined}>
            <span className="price-label">{row.category}
              {live ? !loading && result && <Tag trial={result.trial} partial={!result.complete && result.subtotal != null} />
                : <Tag trial={row.trial} partial={row.partial} />}</span>
            <span className="price-row-value" aria-live={live ? "polite" : undefined}>
              {live && loading && <LoaderCircle className="price-spinner" size={15} aria-label={progress} />}
              {live && error && <CircleAlert size={15} aria-label={error} />}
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
        {category === material && canInspect && <Button variant="ghost" size="sm" type="button"
          aria-keyshortcuts="M" onClick={event => inspect(allMaterial, event.currentTarget)}>明细 <kbd>M</kbd></Button>}
      </div>
      <header className="price-title">
        <h3>{selected.category} <Tag trial={trial} partial={partial && total != null} /></h3>
        {total != null && <strong aria-live="polite">{isMaterial && updating ? "计算中…" : money(total)} <small>/ {unit}</small></strong>}
      </header>
      {total != null && count > 1 && !updating && <div className="price-order">
        {count} {unit}{partial ? "小计" : "合计"}　{amount(Math.round(total * 100) * count)}</div>}
      {isMaterial && options}
      <div className="price-groups">
        {isMaterial ? result ? groups.map(group => {
          const pending = group.rows.filter(item => item.issue).length;
          return <button type="button" className="price-row" key={group.name} disabled={updating}
            onClick={event => inspect({ category: material, group: group.name }, event.currentTarget)}>
            <span className="price-label">{group.name}{pending > 0 && <small>待补 {pending} 项</small>}</span>
            <span className="price-amount">{!updating && money(group.cost)}</span>
            <ChevronRight size={15} aria-hidden />
          </button>;
        }) : status : selected.details.map(entry =>
          <button type="button" className="price-row" key={entry.id}
            onClick={event => inspect({ category: selected.category, recordId: entry.id }, event.currentTarget)}>
            <span className="price-label">{entry.name}{entry.specification && <small>{entry.specification}</small>}</span>
            <span className="price-amount">{amount(entry.amountCents)}</span>
            <ChevronRight size={15} aria-hidden />
          </button>)}
        {(isMaterial ? result && !groups.length : !selected.details.length) &&
          <p className="price-group-empty">暂无核算明细</p>}
      </div>
    </div>}
    <Dialog open={Boolean(detail)} onOpenChange={open => { if (!open) setDetail(undefined); }}>
      <DialogContent title={title} description={header} closeLabel={"关闭" + title}
        className={"arc-workbench-theme sel-dialog " + (recorded || (openGroup && dialogAmount == null) ? "price-dialog" : "mat-dialog")}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (opener.current?.isConnected && opener.current !== document.body && !opener.current.matches(":disabled"))
            opener.current.focus({ preventScroll: true });
          else (back.current || panel.current?.querySelector<HTMLElement>("[data-cost]"))?.focus({ preventScroll: true });
        }}>
        {recorded ? <RecordedDetails entries={recorded} /> : result ? <>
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
