import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, Plus, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Checkbox } from "./arc/checkbox/checkbox";
import { Input } from "./arc/input/input";
import { explain, type DoorLockChoice, type Specs } from "./selection-api";
import { isAE } from "./fitting-layout";
import { QuoteAssembly } from "./quote-assembly";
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
  onAddStandalone?: (item: StandaloneAccessory) => Promise<void>;
  allowAttached: boolean;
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
  onAdd, onAddStandalone, allowAttached, afterClose }: {
  kind: ModelKind; initial?: PricePart; visible: boolean; context: ModelContext; productUnit: string;
} & MaterialActions) {
  const [kind, setKind] = useState(initialKind);
  const [manual, setManual] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualSpec, setManualSpec] = useState("");
  const [manualUnit, setManualUnit] = useState("件");
  const [standaloneKey] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const catalog = usePriceCatalog(kind, context);
  const [previewId, setPreview] = useState("");
  const [order, setOrder] = useState<string[]>([]);
  const [selection, setSelection] = useState<{ item: PriceRecord | PricePart; standalone: boolean } | undefined>(
    initial ? { item: initial, standalone: false } : undefined,
  );
  const choice = selection?.item;
  const separateOnly = Boolean(onAddStandalone && !allowAttached);
  const standalone = separateOnly || Boolean(onAddStandalone && (manual || selection?.standalone));
  const [quantity, setQuantity] = useState(initial ? String(initial.perUnit) : "1");
  const [error, setError] = useState("");
  const focus = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const restore = useRef(false);
  const item = catalog.items.find((record) => record.id === previewId);
  const index = order.indexOf(previewId);
  const selected = catalog.items.find(record => record.id === choice?.id);
  const missingPrice = selected?.hasSalesPrice === false;
  const valid = selected && selected.applicable !== false && selected.revision === choice?.revision;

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
    setSelection(undefined);
    setQuantity("1");
    setError("");
    if (scroller.current) scroller.current.scrollTop = 0;
  }
  function select(record: PriceRecord, separate = separateOnly) {
    if (separateOnly && choice?.id === record.id) {
      setSelection(undefined);
      setQuantity("1");
      setError("");
      return;
    }
    if (choice?.id !== record.id || standalone !== separate) setQuantity("1");
    setSelection({ item: record, standalone: separate });
    setError("");
  }

  function changeManual(next: boolean) {
    setManual(next);
    setSelection(undefined);
    setQuantity("1");
    setError("");
  }

  function quoteMode(record: PriceRecord) {
    if (separateOnly) return <div className="quote-attachment-item-control" onClick={event => event.stopPropagation()}>
      <Button type="button" size="sm" variant="secondary" disabled={saving || record.applicable === false}
        aria-pressed={record.id === choice?.id} onClick={() => select(record)}>
        {record.id === choice?.id ? "已选" : "选用"}
      </Button>
    </div>;
    return <div className="quote-attachment-item-control" onClick={event => event.stopPropagation()}>
      <Checkbox label="单独报价" aria-label={record.name + "，单独报价"}
        checked={choice?.id === record.id && standalone}
        disabled={!onAddStandalone || saving || record.applicable === false || record.hasSalesPrice === false}
        onCheckedChange={checked => select(record, checked === true)} />
    </div>;
  }
  async function add() {
    if (pending.current || (!standalone && !allowAttached) || (!manual && (!choice || !valid || missingPrice))) return;
    const count = Number(quantity);
    const byMetre = !standalone && choice?.measure === "metre";
    const format = byMetre ? /^\d+(\.\d{1,3})?$/ : /^\d+$/;
    if (!format.test(quantity) || !(count > 0 && count <= 10000)) {
      setError(byMetre ? "请输入有效用量，按米最多三位小数。" : "请输入 1–10000 的整数数量。");
      return;
    }
    const part = !manual && choice && {
      id: choice.id, code: choice.code, name: choice.name, unit: choice.unit, measure: choice.measure,
      specification: choice.specification, version: choice.version, price: choice.price,
      basis: choice.basis, note: choice.note, revision: choice.revision, perUnit: standalone ? 1 : count,
    };
    if (!standalone) {
      if (part) onAdd(kind, part);
      return;
    }
    const item: StandaloneAccessory = part ? {
      key: standaloneKey, name: part.name, specification: part.specification || part.code || part.name,
      unit: part.unit, quantity: String(count), catalogParts: { [kind]: [part] },
    } : {
      key: standaloneKey, name: manualName.trim(), specification: manualSpec.trim(),
      unit: manualUnit.trim(), quantity: String(count),
    };
    if (!item.name || !item.specification || !item.unit) {
      setError("请填写附件名称、规格型号和单位。");
      return;
    }
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      await onAddStandalone?.(item);
    } catch (cause) {
      setError(explain(cause));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  const description = item ? [item.code, item.specification].filter(Boolean).join(" · ") :
    separateOnly ? "独立附件单列为报价产品，按整单填写数量。" : undefined;
  const resultList = <PriceCatalog key={kind} kind={kind} data={catalog} onOpen={open}
    renderItemControl={!initial ? quoteMode : undefined}
    toolbarAction={onAddStandalone && !initial && <Button type="button" size="sm" variant="secondary" disabled={saving}
      onClick={() => changeManual(true)}>手工录入独立附件</Button>} />;
  return <DialogContent className="arc-workbench-theme price-drawer-picker" closeLabel="关闭选材"
    title={item?.name ?? (initial ? "选择" + partLabels[kind] : separateOnly ? "添加独立附件" : "添加附件")}
    description={description}
    {...(!description && { "aria-describedby": undefined })}
    onEscapeKeyDown={(event) => {
      if (saving || scroller.current?.querySelector('[data-filter-trigger][aria-expanded="true"]')) event.preventDefault();
      else if (previewId) { event.preventDefault(); closePreview(); }
    }}
    onCloseAutoFocus={(event) => { event.preventDefault(); afterClose(); }}>
    <div className="price-pick-results" ref={scroller} hidden={Boolean(item) || manual}>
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
          <PriceFacts item={item} />
          <MaterialTags item={item} info={catalog.materialCatalog} full />
          {!initial && !separateOnly && quoteMode(item)}
          <Button size="sm" variant="secondary"
            disabled={item.hasSalesPrice === false || item.applicable === false || (choice?.id === item.id && choice.revision === item.revision)} onClick={() => select(item)}>
            {item.hasSalesPrice === false ? "请联系管理员补充销售价" : item.applicable === false ? "不适用当前柜型" : choice?.id === item.id && choice.revision === item.revision ? "已选此型号" : "选用此型号"}
          </Button>
        </section>
      </div>
    </>}
    {manual && <>
      <div className="price-pick-header">
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => changeManual(false)}>
          <ChevronLeft size={15} />返回选料目录
        </Button>
      </div>
      <fieldset className="quote-accessory-manual" disabled={saving}>
        <Input label="附件名称" value={manualName} maxLength={200} onChange={event => setManualName(event.target.value)} />
        <Input label="规格型号" value={manualSpec} maxLength={200} onChange={event => setManualSpec(event.target.value)} />
        <Input label="单位" value={manualUnit} maxLength={24} onChange={event => setManualUnit(event.target.value)} />
      </fieldset>
    </>}
    <div className="price-pick-footer">
      <div className="price-choice"><small>{manual ? "录入方式" : "已选型号"}</small><strong>{manual ? "手工录入" : choice?.name || "尚未选择"}</strong></div>
      <label>{standalone ? "订购数量" : "每" + productUnit + "用量"}
        <input inputMode={standalone ? "numeric" : "decimal"} value={quantity}
          disabled={saving || !manual && !choice} onChange={(event) => { setQuantity(event.target.value); setError(""); }} />
        <span>{manual ? manualUnit : choice?.unit}</span>
      </label>
      <Button type="button" size="sm" loading={saving} disabled={saving || ((!valid || missingPrice) && !manual) || (!allowAttached && !standalone)}
        onClick={() => void add()}>{standalone ? "加入报价" : "加入清单"}</Button>
      {!allowAttached && !standalone && <p className="price-pick-note">随柜附件可在物料 BOM 中选配。</p>}
      {!initial && !onAddStandalone && <p className="price-pick-note">选择柜体系列后可单独报价。</p>}
      {!manual && missingPrice && valid && <p className="price-error" role="alert">请更换附件或联系管理员补充销售价。</p>}
      {choice && !manual && !catalog.busy && !valid && <p className="price-error" role="alert">已选型号已更新、已迁移或不适用，请重新选择。</p>}
      {error && <p className="price-error" role="alert">{error}</p>}
    </div>
  </DialogContent>;
}

export function QuotePartsList({ items, base, change, remove, invalid, empty = "暂无已选项" }: {
  invalid?: string[];
  items: PricePart[]; base: string; change?: (item: PricePart) => void; remove?: (item: PricePart) => void; empty?: string;
}) {
  if (!items.length) return <p className="price-material-empty">{empty}</p>;
  const complete = items.every((part) => part.price !== null);
  const subtotal = items.reduce((sum, part) => sum + (part.price === null ? 0 : Number(part.price) * part.perUnit), 0);
  return <>
    <ul className="price-material-list">{items.map((part) => <li key={part.id}>
      <div><strong>{part.name}</strong>
        {invalid?.includes(part.id) && <strong className="mat-warning">不适用当前柜型，请更换或移除</strong>}<small>{[part.code, part.specification].filter(Boolean).join(" · ")}</small></div>
      {change
        ? <button type="button" className="price-quantity-link" title="更换型号或调整用量" aria-label={"更换" + part.name + "或调整用量"} onClick={() => change(part)}>{quantityText(part)}</button>
        : <span>{quantityText(part)}</span>}
      <UnitPrice item={part} />
      {remove && <button type="button" className="price-remove" aria-label={"移除" + part.name} onClick={() => remove(part)}>
        <Trash2 size={15} aria-hidden="true" />
      </button>}
    </li>)}</ul>
    <p className="price-material-total">每{base}小计 <strong>{complete ? amount(subtotal) : "待核齐"}</strong></p>
  </>;
}

export function QuoteMaterials({ fields, revision, onPreview, parts, context, base, disabled, onChange, onDoorLock, onAddStandalone, openAccessoryInitially }: {
  fields: Specs; revision: number;
  onPreview?:()=>void; parts?: QuoteParts; context: ModelContext; base: string; disabled: boolean;
  onChange?: (parts: QuoteParts) => void;
  onDoorLock?: (choice: DoorLockChoice) => void;
  onAddStandalone?: (item: StandaloneAccessory) => Promise<void>;
  openAccessoryInitially?: boolean;
}) {
  // AE-101/202 use the existing technical BOM. New sales cabinets use assembly-approved parts only.
  const assembly = !fields.kind || (fields.kind === "cabinet" && !isAE(fields.model));
  const allowAttached = !assembly && Boolean(onChange);
  const matched = isSalesAE(fields);
  const canPick = !matched && Boolean(allowAttached || onAddStandalone);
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
      onOtherStandalone={!matched && onAddStandalone ? () => open("accessory") : undefined} /> : <section aria-label="附件">
      <div className="price-material-heading">
        <h3>附件</h3>
        {canPick && <Button ref={addTrigger} size="sm" variant="ghost" disabled={disabled} onClick={() => open("accessory")}>
          <Plus size={14} aria-hidden="true" />添加附件
        </Button>}
      </div>
      {(onChange || selected.length > 0 || !onAddStandalone) && <QuotePartsList invalid={compatibility.invalid} items={selected} base={base} empty="暂无附件"
        change={onChange && !disabled ? part => {
          const kind = kindOf(part);
          if (kind) open(kind, part);
        } : undefined}
        remove={onChange && !disabled ? part => {
          const kind = kindOf(part);
          if (kind) onChange({ ...data, [kind]: data[kind]?.filter(entry => entry.id !== part.id) });
        } : undefined} />}
    </section>}
    {canPick && <Dialog open={Boolean(picking)} onOpenChange={(next) => { if (!next && !disabled) setPicking(undefined); }}>
      <MaterialDialog picking={picking} context={context} productUnit={base} allowAttached={allowAttached}
        onAddStandalone={onAddStandalone && (async item => {
          await onAddStandalone(item);
          setPicking(undefined);
        })}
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
        }} />
    </Dialog>}
  </div>;
}
