import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, Plus, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import type { DoorLockChoice, Specs } from "./selection-api";
import { isAE } from "./fitting-layout";
import { LinkedAccessoryPicker, QuoteAssembly } from "./quote-assembly";
import { useDrawerItem } from "./arc/drawer/drawer";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { ModelNavigation, PriceCatalog, UnitPrice, usePriceCatalog } from "./price-catalog";
import { PriceFacts } from "./price-library";
import { ModelViewer } from "./price-model-viewer";
import { TimedLoad } from "./quote-cost-progress";
import { amount, modelKinds, type ModelContext, type ModelKind, type PricePart, type PriceRecord, type QuoteParts } from "./price-library-api";
import { useCompatibility } from "./material-compatibility";
import { MaterialTags } from "./material-management";
import { Box } from "lucide-react";
import { partLabels } from "./part-labels";
import { isSalesAE } from "./selection-mount-material";

const quantityText = (part: PricePart) => `${part.perUnit} ${part.unit}`;
type Picking = { kind: ModelKind; initial?: PricePart; sequence: number };
export type StandaloneAccessory = {
  key: string; name: string; specification: string; quantity: string; unit: string; catalogParts?: QuoteParts;
};
type MaterialActions = {
  onAdd: (kind: ModelKind, part: PricePart) => void;
  afterClose: () => void;
};

function MaterialDialog({ picking, context, productUnit, ...actions }: {
  picking?: Picking; context: ModelContext; productUnit: string;
} & MaterialActions) {
  const retained = useDrawerItem(picking);
  return retained && <MaterialChooser key={retained.sequence} {...retained} visible={Boolean(picking)}
    context={context} productUnit={productUnit} {...actions} />;
}

function MaterialChooser({ kind: initialKind, initial, visible, context, productUnit,
  onAdd, afterClose }: {
  kind: ModelKind; initial?: PricePart; visible: boolean; context: ModelContext; productUnit: string;
} & MaterialActions) {
  const [kind, setKind] = useState(initialKind);
  const catalog = usePriceCatalog(kind, context);
  const [previewId, setPreview] = useState("");
  const [order, setOrder] = useState<string[]>([]);
  const [choice, setChoice] = useState<PriceRecord | PricePart | undefined>(initial);
  const [quantity, setQuantity] = useState(initial ? String(initial.perUnit) : "1");
  const [error, setError] = useState("");
  const focus = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const restore = useRef(false);
  const item = catalog.items.find((record) => record.id === previewId);
  const index = order.indexOf(previewId);
  const selected = catalog.items.find(record => record.id === choice?.id);
  const valid = selected && selected.selectable !== false && selected.applicable !== false && selected.revision === choice?.revision;

  useLayoutEffect(() => {
    if (!previewId && restore.current) {
      if (scroller.current) scroller.current.scrollTop = position.current;
      focus.current?.focus({ preventScroll: true });
      restore.current = false;
    }
  }, [previewId]);

  function open(record: PriceRecord, ids: string[], trigger: HTMLElement) {
    focus.current = trigger;
    position.current = scroller.current?.scrollTop ?? 0;
    setOrder(ids);
    setPreview(record.id);
  }
  function closePreview() {
    restore.current = true;
    setPreview("");
  }
  function changeKind(value: string) {
    const next = modelKinds.find(category => category === value);
    if (!next || next === kind) return;
    setKind(next);
    setChoice(undefined);
    setQuantity("1");
    setError("");
    if (scroller.current) scroller.current.scrollTop = 0;
  }
  function select(record: PriceRecord) {
    if (choice?.id !== record.id) setQuantity("1");
    setChoice(record);
    setError("");
  }
  function add() {
    if (!choice || !valid) return;
    const count = Number(quantity);
    const byMetre = choice.measure === "metre";
    const format = byMetre ? /^\d+(\.\d{1,3})?$/ : /^\d+$/;
    if (!format.test(quantity) || !(count > 0 && count <= 10000)) {
      setError(byMetre ? "请输入有效用量，按米最多三位小数。" : "请输入 1–10000 的整数数量。");
      return;
    }
    onAdd(kind, {
      id: choice.id, code: choice.code, name: choice.name, unit: choice.unit, measure: choice.measure,
      specification: choice.specification, version: choice.version, price: choice.price,
      basis: choice.basis, note: choice.note, revision: choice.revision, perUnit: count,
    });
  }

  const description = item ? [item.code, item.specification].filter(Boolean).join(" · ") : undefined;
  const resultList = <PriceCatalog key={kind} kind={kind} data={catalog} onOpen={open} />;
  return <DialogContent className="arc-workbench-theme price-drawer-picker" closeLabel="关闭选材"
    title={item?.name ?? (initial ? "选择" + partLabels[kind] : "添加附件")}
    description={description}
    {...(!description && { "aria-describedby": undefined })}
    onEscapeKeyDown={(event) => {
      if (scroller.current?.querySelector('[data-filter-trigger][aria-expanded="true"]')) event.preventDefault();
      else if (previewId) { event.preventDefault(); closePreview(); }
    }}
    onCloseAutoFocus={(event) => { event.preventDefault(); afterClose(); }}>
    <div className="price-pick-results" ref={scroller} hidden={Boolean(item)}>
      {initial ? resultList : <Tabs value={kind} onValueChange={changeKind}>
        <TabsList variant="workbench" aria-label="附件类别">
          {modelKinds.map(category => <TabsTrigger key={category} value={category}>{partLabels[category]}</TabsTrigger>)}
        </TabsList>
        <TabsContent value={kind}>{resultList}</TabsContent>
      </Tabs>}
    </div>
    {item && <>
      <div className="price-pick-header">
        <Button size="sm" variant="ghost" onClick={closePreview}><ChevronLeft size={15} />返回选料目录</Button>
        <ModelNavigation index={index} length={order.length} step={(delta) => setPreview(order[index + delta])} />
      </div>
      <div className="price-detail-columns">
        {visible && <ModelViewer key={item.meshUrl ?? item.id} item={item}
          loadingIndicator={<TimedLoad compact label="正在加载三维模型" />} />}
        <section className="price-detail-info" aria-label="当前预览型号">
          <PriceFacts item={item} configurationOnly />
          <MaterialTags item={item} info={catalog.materialCatalog} full />
          <Button size="sm" variant="secondary"
            disabled={item.selectable === false || item.applicable === false || (choice?.id === item.id && choice.revision === item.revision)} onClick={() => select(item)}>
            {item.selectable === false || item.applicable === false ? "不适用当前柜型" : choice?.id === item.id && choice.revision === item.revision ? "已选此型号" : "选用此型号"}
          </Button>
        </section>
      </div>
    </>}
    <div className="price-pick-footer">
      <div className="price-choice"><small>已选型号</small><strong>{choice?.name || "尚未选择"}</strong></div>
      <label>每{productUnit}用量
        <input inputMode={choice?.measure === "metre" ? "decimal" : "numeric"} value={quantity}
          disabled={!choice} onChange={event => { setQuantity(event.target.value); setError(""); }} />
        <span>{choice?.unit}</span>
      </label>
      <Button type="button" size="sm" disabled={!valid} onClick={add}>加入清单</Button>
      {choice && !catalog.busy && !valid && <p className="price-error" role="alert">已选型号已更新、已迁移或不适用，请重新选择。</p>}
      {error && <p className="price-error" role="alert">{error}</p>}
    </div>
  </DialogContent>;
}

export function QuotePartsList({ items, base, change, remove, invalid, empty = "暂无已选项", configurationOnly = false }: {
  configurationOnly?: boolean;
  invalid?: string[];
  items: PricePart[]; base: string; change?: (item: PricePart) => void; remove?: (item: PricePart) => void; empty?: string;
}) {
  if (!items.length) return <p className="price-material-empty">{empty}</p>;
  const complete = !configurationOnly && items.every((part) => part.price !== null);
  const subtotal = complete ? items.reduce((sum, part) => sum + (part.price === null ? 0 : Number(part.price) * part.perUnit), 0) : 0;
  return <>
    <ul className="price-material-list" data-configuration={configurationOnly || undefined}>{items.map((part) => <li key={part.id}>
      <div><strong title={configurationOnly ? [part.name, part.code, part.specification].filter(Boolean).join(" · ") : undefined}>{part.name}</strong>
        {invalid?.includes(part.id) && <strong className="mat-warning">不适用当前柜型，请更换或移除</strong>}
        {!configurationOnly && <small>{[part.code, part.specification].filter(Boolean).join(" · ")}</small>}</div>
      {change
        ? <button type="button" className="price-quantity-link" title="更换型号或调整用量" aria-label={"更换" + part.name + "或调整用量"} onClick={() => change(part)}>{quantityText(part)}</button>
        : <span>{quantityText(part)}</span>}
      {!configurationOnly && (part.price == null ? <span /> : <UnitPrice item={part} />)}
      {remove && <button type="button" className="price-remove" aria-label={"移除" + part.name} onClick={() => remove(part)}>
        <Trash2 size={15} aria-hidden="true" />
      </button>}
    </li>)}</ul>
    {complete && <p className="price-material-total">每{base}小计 <strong>{amount(subtotal)}</strong></p>}
  </>;
}

export function QuoteMaterials({ fields, revision, onPreview, parts, context, base, disabled, onChange, onDoorLock, onAddStandalone, openAccessoryInitially,
  standaloneRequest, standaloneTrigger, onStandaloneConsumed, onStandaloneReady }: {
  fields: Specs; revision: number;
  onPreview?:()=>void; parts?: QuoteParts; context: ModelContext; base: string; disabled: boolean;
  onChange?: (parts: QuoteParts, innerEquipment?: Specs["innerEquipment"]) => void;
  onDoorLock?: (choice: DoorLockChoice) => void;
  onAddStandalone?: (items: StandaloneAccessory[]) => Promise<void>;
  openAccessoryInitially?: boolean;
  standaloneRequest?: number;
  standaloneTrigger?: HTMLElement;
  onStandaloneConsumed?: () => void;
  onStandaloneReady?: (ready: boolean) => void;
}) {
  // AE-101/202 use the existing technical BOM. New sales cabinets use assembly-approved parts only.
  const manual = fields.kind==="cabinet" && !!fields.series && !isAE(fields.model) && !isSalesAE(fields) &&
    !["AE","JA","JE"].includes(fields.series) && !/^(AE|JA|JE)_(SINGLE|DOUBLE)$/.test(fields.model) &&
    !fields.salesAssembly && !fields.materialBom && !fields.mountMaterial &&
    !modelKinds.some(kind=>parts?.[kind]?.some(p=>"assemblyScope" in p));
  const assembly = !fields.kind || (fields.kind === "cabinet" && !isAE(fields.model) && !manual);
  const allowAttached = !assembly && Boolean(onChange);
  const matched = isSalesAE(fields);
  const canPick = !matched && allowAttached;
  const [picking, setPicking] = useState<Picking | undefined>(() => !assembly && openAccessoryInitially && canPick
    ? { kind: "accessory", sequence: 1 } : undefined);
  const sequence = useRef(1);
  const trigger = useRef<HTMLElement>(null);
  const addTrigger = useRef<HTMLButtonElement>(null);
  const data = parts ?? {};
  const selected = modelKinds.flatMap(kind => data[kind] ?? []);
  const compatibility = useCompatibility(context, selected, allowAttached);
  const kindOf = (part: PricePart) => modelKinds.find(kind => data[kind]?.includes(part));
  function open(kind: ModelKind, initial?: PricePart) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPicking({ kind, initial, sequence: ++sequence.current });
  }
  return <div className="price-materials">
    {onPreview && selected.length > 0 &&
      <Button type="button" size="sm" variant="secondary" onClick={onPreview}><Box size={15}/>装配预览</Button>}
    {compatibility.error && <p className="mat-warning" role="alert">{compatibility.error}</p>}
    {assembly ? <QuoteAssembly fields={fields} revision={revision} context={context} selected={selected}
      disabled={disabled} onChange={onChange} onDoorLock={matched ? onDoorLock : undefined} openInitially={openAccessoryInitially}
      onStandalone={matched ? onAddStandalone : undefined}
      standaloneRequest={standaloneRequest} standaloneTrigger={standaloneTrigger}
      onStandaloneConsumed={onStandaloneConsumed} onStandaloneReady={onStandaloneReady} /> : <section aria-label="附件">
      <div className="price-material-heading">
        <h3>附件</h3>{manual && <small>三维装配待开发</small>}
        {canPick && <Button ref={addTrigger} size="sm" variant="ghost" disabled={disabled} onClick={() => open("accessory")}>
          <Plus size={14} aria-hidden="true" />添加附件
        </Button>}
      </div>
      <QuotePartsList configurationOnly invalid={compatibility.invalid} items={selected} base={base} empty="暂无附件"
        change={onChange && !disabled ? part => {
          const kind = kindOf(part);
          if (kind) open(kind, part);
        } : undefined}
        remove={onChange && !disabled ? part => {
          const kind = kindOf(part);
          if (kind) onChange({ ...data, [kind]: data[kind]?.filter(entry => entry.id !== part.id) });
        } : undefined} />
    </section>}
    {canPick && <Dialog open={Boolean(picking)} onOpenChange={(next) => { if (!next && !disabled) setPicking(undefined); }}>
      {manual ? (picking && <LinkedAccessoryPicker context={context} initial={picking.initial} fields={fields}
        disabled={disabled} close={()=>setPicking(undefined)} commit={updated=>{
          if(disabled||!onChange)return;
          onChange(updated);setPicking(undefined);
        }}/>) : <MaterialDialog picking={picking} context={context} productUnit={base}
        afterClose={() => (trigger.current ?? addTrigger.current)?.focus({ preventScroll: true })}
        onAdd={(kind, part) => {
          if (!allowAttached) return;
          const opposite = kind === "accessory" ? "auxiliary" : "accessory";
          const replaced = picking?.initial?.id;
          const items = (data[kind] ?? []).filter(entry => entry.id !== replaced || entry.id === part.id);
          onChange?.({ ...data, [opposite]: data[opposite]?.filter(entry => entry.id !== part.id) ?? [],
            [kind]: items.some((entry) => entry.id === part.id)
            ? items.map((entry) => entry.id === part.id ? part : entry) : [...items, part] });
          setPicking(undefined);
        }} />}
    </Dialog>}
  </div>;
}
