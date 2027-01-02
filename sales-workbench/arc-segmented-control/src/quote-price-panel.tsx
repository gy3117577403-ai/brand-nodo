import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Select } from "./arc/select/select";
import type { PriceInspection } from "./quote-adjustment";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { type Category, type RecordedCost, type productCostSections } from "./quote-project-cost";
import { selectedSeries } from "./product-series";
import { Breakdown, materialGroups, money, useMaterialPreview, type MaterialProps } from "./quote-material-cost";
import { SupplyDetails, supplyGroups } from "./quote-supply-cost";
import { PurchaseDetails } from "./quote-purchase-cost";
import { TaxDetails } from "./quote-tax-cost";
import { FreightDetails, type FreightControl } from "./quote-freight-details";
import { CoatingDetails, type CoatingControl } from "./quote-coating-cost";
import { LaborDetails, type LaborProps, useSavedLabor } from "./quote-labor-cost";
import { isSalesAE } from "./selection-mount-material";
import "./quote-price-panel.css";

type Props = MaterialProps & LaborProps & {
  sections: ReturnType<typeof productCostSections>;
  target: PriceInspection;
  coating?: CoatingControl;
  freight?: FreightControl;
  onClose: () => void;
  unit: string;
};
const material = "材料成本";
const supply = "辅材成本";
const labor = "人工成本";
const coating = "喷涂费用";
const purchase = "附件成本";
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
  const { line, fields, preview, sections, target, unit } = props;
  const [category, setCategory] = useState<Category | undefined>(target.category);
  const [group, setGroup] = useState("");
  const [fromTax, setFromTax] = useState(false);
  const source = useRef<Category | undefined>(undefined);
  const [open, setOpen] = useState(true);
  const [savingLabor, setSavingLabor] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef(category);
  const selected = sections.find(row => row.category === category);
  const [savingFreight, setSavingFreight] = useState(false);
  const saving = savingLabor || savingFreight || props.coating?.saving;
  const freight = category === "成本运费" && preview ? props.freight : undefined;
  // Resolve only the requested ledger. In particular the assembly list does not need CAD unfolding.
  const mode = !open || !preview ? undefined : category === material ? "materials"
    : category === purchase ? "purchases"
    : category === coating && isSalesAE(fields) && !selected?.details.length ? "coating"
    : category === supply && fields.kind === "cabinet" ? "supplies" : undefined;
  const { result, options, status } = useMaterialPreview(props, mode);
  const liveLabor = category === labor && preview && isSalesAE(fields) && !line.receipt && line.status !== "submitted"
    && !selected?.details.length;
  const grade = props.book.grades.get(line.key) ?? "SUS304";
  const laborContext = { ...props, grade };
  const savedLabor = useSavedLabor(laborContext, open && liveLabor);
  const plates = mode === "materials" && result ? materialGroups(result) : [];
  const supplies = mode === "supplies" ? result?.supplies : undefined;
  const purchases = mode === "purchases" ? result?.purchases : undefined;
  const groups = supplyGroups(supplies ?? purchases);
  const choices = supplies || purchases ? groups : plates;
  const activeGroup = choices.find(item => item.name === group)?.name;
  const part = plates.find(item => item.name === activeGroup);
  const subtotal = part ? part.cost : result?.subtotal;
  const partial = part ? part.rows.some(row => row.issue || row.amount == null) : !result?.complete;
  const trial = part ? part.rows.some(row => row.reference || row.assumed) : result?.trial;
  const sizes = [fields.width, fields.height, fields.depth];
  const size = fields.kind === "cabinet" && sizes.every(Boolean) ? sizes.join(" × ") : result?.size;
  const series = fields.kind === "cabinet" && selectedSeries(fields);
  const model = result?.model || (series
    ? series.products.find(product => product.product_code === fields.model)?.product_name || series.label
    : fields.series || fields.model);
  const count = Number(fields.quantity);
  const description = [line.name, model, size && size + " mm"].filter(Boolean).join(" · ");
  const title = category ? category + "明细" : "成本分类";

  useLayoutEffect(() => {
    if (previous.current === category) return;
    const root = panel.current;
    const selector = category ? "button" : '[data-cost="' + previous.current + '"]';
    const returned = category === "税费" && source.current
      ? root?.parentElement?.querySelector<HTMLElement>('[data-deduction="' + source.current + '"]') : undefined;
    (returned ?? root?.querySelector<HTMLElement>(selector))?.focus();
    if (category === "税费") source.current = undefined;
    previous.current = category;
  }, [category]);

  const empty = <p className="price-group-empty" role="status">
    {category === "成本运费" && preview ? "成本运费待补" : "暂无" + category + "核算明细"}</p>;
  return <Dialog open={open} onOpenChange={next => { if (!saving) setOpen(next); }}>
    <DialogContent title={title} description={description} closeLabel={"关闭" + title}
      className={"arc-workbench-theme sel-dialog " + (liveLabor ? "labor-dialog"
        : freight ? "price-dialog freight-dialog"
        : selected?.tax ? "price-dialog tax-dialog"
        : (category === supply || category === purchase) && preview ? "mat-dialog supply-dialog"
        : (category === material && preview) || mode === "coating" ? "mat-dialog" : "price-dialog")}
      onCloseAutoFocus={event => {
        event.preventDefault();
        if (target.trigger.isConnected) target.trigger.focus({ preventScroll: true });
        props.onClose();
      }}>
      <div ref={panel} className={selected ? "price-nav" : "price-panel"}>
        {selected ? <>
          <Button variant="ghost" size="sm" type="button" disabled={saving} aria-label={fromTax ? "返回税费明细" : "返回价格总览"}
            onClick={() => {
              setGroup("");
              setCategory(fromTax ? "税费" : undefined);
              setFromTax(false);
            }}><ChevronLeft size={16} aria-hidden />{fromTax ? "税费明细" : "成本分类"}</Button>
          {choices.length > 1 && <Select label={category + "分组"} hideLabel value={activeGroup ?? "all"}
            options={[{ value: "all", label: "全部分组" }, ...choices.map(item => ({ label: item.name, value: item.name }))]}
            onValueChange={setGroup} />}
        </> : <div className="price-overview">
          <div className="price-caption"><span>成本分类</span><span>金额（元 / {unit}）</span></div>
          <section className="price-list" aria-label="成本分项">
            {sections.map(row => <button type="button" key={row.category} data-cost={row.category}
              className="price-row" onClick={() => setCategory(row.category)}>
              <span className="price-label">{row.category}<Tag trial={row.trial} partial={!row.tax && row.partial} /></span>
              <span className="price-amount">{row.tax?.negative ? "税基为负" : amount(row.amountCents)}</span>
              <ChevronRight size={15} aria-hidden />
            </button>)}
          </section>
        </div>}
      </div>
      {selected && (selected.tax ? ((selected.tax.issue && props.book.job(line.key).material?.timing) ? status :
        <TaxDetails tax={selected.tax} unit={unit} inspect={next => {
          source.current = next;
          setFromTax(true);
          setCategory(next);
        }} />)
      : freight ? <FreightDetails control={freight} lineId={line.key} unit={unit}
        loading={props.book.job(line.key).material?.timing ? status : null}
        saving={savingFreight} setSaving={setSavingFreight} close={() => setOpen(false)} />
      : liveLabor ? <LaborDetails key={JSON.stringify([line.key, line.revision, fields, grade])}
        context={laborContext} saved={savedLabor} saving={savingLabor}
        setSaving={setSavingLabor} close={() => setOpen(false)} />
      : mode ? !result ? <>{options}{status}</> : mode === "coating"
        ? result.coating ? <CoatingDetails result={result.coating} control={props.coating} /> : empty
        : purchases ? <PurchaseDetails result={purchases} groups={groups} group={activeGroup}
            unit={unit} fields={fields} parts={result.parts} />
        : !choices.length ? empty : supplies
        ? <SupplyDetails result={supplies} groups={groups} group={activeGroup} unit={unit} />
        : <>
          <div className="mat-summary">
            <div aria-live="polite">
              {activeGroup}<Tag trial={trial} partial={partial && subtotal != null} />
              {subtotal != null && <strong>{money(subtotal)}<small> / {result.unit}</small></strong>}
              {!part && result.total != null && count > 1 &&
                <span>{count} {unit}{partial ? "小计" : "合计"}　{money(result.total)}</span>}
            </div>
            {activeGroup !== "自制件" && options}
          </div>
          <div className="mat-body"><Breakdown result={result} group={activeGroup} /></div>
        </>
      : !selected.details.length ? empty : <>
        {selected.amountCents !== undefined && (selected.details.length > 1 || count > 1 || selected.trial || selected.partial) &&
          <div className="mat-summary"><div>
            <Tag trial={selected.trial} partial={selected.partial} />
            <strong>{amount(selected.amountCents)}<small> / {unit}</small></strong>
            {count > 1 && <span>{count} {unit}{selected.partial ? "小计" : "合计"}　{amount(selected.amountCents * count)}</span>}
          </div></div>}
        <RecordedDetails entries={selected.details} />
      </>)}
    </DialogContent>
  </Dialog>;
}
