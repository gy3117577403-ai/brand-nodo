import {isRoof,outfitCodes} from "./outfit-layout";
import {initialCount} from "./fixing-layout";
import {isAE} from "./fitting-layout";
import {permitsLockSelection} from "./door-lock-policy";
import { useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, Plus, Trash2 } from "lucide-react";
import Button from "./arc/button/button";
import { Drawer, DrawerContent, useDrawerItem } from "./arc/drawer/drawer";
import { ModelNavigation, PriceCatalog, UnitPrice, usePriceCatalog } from "./price-catalog";
import { PriceFacts } from "./price-detail";
import { ModelViewer } from "./price-model-viewer";
import { amount, modelKinds, type ModelContext, type ModelKind, type PricePart, type PriceRecord, type QuoteParts } from "./price-library-api";
import { useCompatibility } from "./material-compatibility";
import { MaterialTags } from "./material-management";
import { Box } from "lucide-react";
import { partLabels } from "./part-labels";

const quantityText = (part: PricePart) => `${part.perUnit} ${part.unit}`;
export type MaterialPicking = { kind: ModelKind; initial?: PricePart; sequence: number; forCabinet?: boolean };

export function MaterialDrawer({ picking, context, height, productUnit, onAdd, afterClose, addLabel }: {
  picking?: MaterialPicking; context?: ModelContext; height?:string; productUnit: string; addLabel?: string;
  onAdd: (kind: ModelKind, part: PricePart, fitting:PriceRecord["fitting"], items:PriceRecord[]) => void; afterClose: () => void;
}) {
  const retained = useDrawerItem(picking);
  return retained && <MaterialChooser key={retained.sequence} {...retained} visible={Boolean(picking)}
    context={context} height={height} productUnit={productUnit} onAdd={onAdd} afterClose={afterClose} addLabel={addLabel} />;
}

function MaterialChooser({ kind, initial, forCabinet, visible, context, height, productUnit, onAdd, afterClose, addLabel = "加入清单" }: MaterialPicking & {
  visible: boolean; context?: ModelContext; height?:string; productUnit: string; addLabel?: string;
  onAdd: (kind: ModelKind, part: PricePart, fitting:PriceRecord["fitting"], items:PriceRecord[]) => void; afterClose: () => void;
}) {
  const source = usePriceCatalog(kind, context ?? {});
  const catalog = isAE(source.picking?.model??context?.model)
    ? {...source,items:source.items.filter(permitsLockSelection)} : source;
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
  function select(record: PriceRecord) {
    if (choice?.id !== record.id) setQuantity(String(initialCount(record.code,context?.model,height,record.version)));
    setChoice(record);
    setError("");
  }
  function add() {
    if (!choice || !valid) return;
    const count = Number(quantity);
    const format = choice.measure === "metre" ? /^\d+(\.\d{1,3})?$/ : /^\d+$/;
    if (!format.test(quantity) || !(count > 0 && count <= 10000)) {
      setError(choice.measure === "metre" ? "请输入有效用量，按米最多三位小数。" : "请输入 1–10000 的整数用量。");
      return;
    }
    onAdd(kind, {
      id: choice.id, code: choice.code, name: choice.name, unit: choice.unit, measure: choice.measure,
      specification: choice.specification, version: choice.version, price: choice.price,
      basis: choice.basis, note: choice.note, revision: choice.revision, perUnit: count,
    }, selected?.fitting, catalog.items);
  }

  return <DrawerContent className="arc-workbench-theme price-drawer price-drawer-picker"
    title={item?.name ?? ("选择" + partLabels[kind])}
    description={item ? [item.code, item.specification].filter(Boolean).join(" · ") : undefined}
    onEscapeKeyDown={(event) => {
      if (previewId) { event.preventDefault(); closePreview(); }
    }}
    onCloseAutoFocus={(event) => { event.preventDefault(); afterClose(); }}>
    <div className="price-pick-results" ref={scroller} hidden={Boolean(item)}>
      <PriceCatalog kind={kind} data={catalog} onOpen={open}
        cabinetPicker={forCabinet ? { selectedId: choice?.id } : undefined} />
    </div>
    {item && <>
      <div className="price-pick-header">
        <Button size="sm" variant="ghost" onClick={closePreview}><ChevronLeft size={15} />返回选料目录</Button>
        <ModelNavigation index={index} length={order.length} step={(delta) => setPreview(order[index + delta])} />
      </div>
      <div className="price-detail-columns">
        {visible && <ModelViewer key={item.meshUrl ?? item.id} item={item} />}
        <section className="price-detail-info" aria-label="当前预览型号">
          <PriceFacts item={item} />
          <MaterialTags item={item} info={catalog.materialCatalog} full />
          <Button size="sm" variant="secondary"
            disabled={item.applicable === false || (choice?.id === item.id && choice.revision === item.revision)} onClick={() => select(item)}>
            {item.applicable === false ? "不适用当前柜型" : choice?.id === item.id && choice.revision === item.revision ? "已选此型号" : "选用此型号"}
          </Button>
        </section>
      </div>
    </>}
    <div className="price-pick-footer">
      <div className="price-choice"><small>已选型号</small><strong>{choice?.name || "尚未选择"}</strong></div>
      <label>每{productUnit}用量
        <input aria-label={"每" + productUnit + "用量"} inputMode="decimal" value={quantity}
          disabled={!choice} onChange={(event) => { setQuantity(event.target.value); setError(""); }} />
        <span>{choice?.unit}</span>
      </label>
      <Button size="sm" disabled={!valid} onClick={add}>{addLabel}</Button>
      {choice && !catalog.busy && !valid && <p className="price-error" role="alert">已选型号已更新、已迁移或不适用，请重新选择。</p>}
      {error && <p className="price-error" role="alert">{error}</p>}
    </div>
  </DrawerContent>;
}

export function QuotePartsList({ items, base, change, remove, invalid }: {
  invalid?: string[];
  items: PricePart[]; base: string; change?: (item: PricePart) => void; remove?: (item: PricePart) => void;
}) {
  if (!items.length) return <p className="price-material-empty">暂无已选项</p>;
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

export function QuoteMaterials({ onPreview, parts, context, height, base, disabled, onChange, openAccessoryInitially }: {
  onPreview?:()=>void; parts?: QuoteParts; context: ModelContext; height:string; base: string; disabled: boolean;
  onChange?: (parts: QuoteParts) => void;
  openAccessoryInitially?: boolean;
}) {
  const [picking, setPicking] = useState<MaterialPicking | undefined>(() =>
    openAccessoryInitially && onChange && !disabled ? { kind: "accessory", sequence: 1 } : undefined);
  const sequence = useRef(1);
  const trigger = useRef<HTMLElement>(null);
  const data = parts ?? {};
  const compatibility = useCompatibility(context, modelKinds.flatMap(k => data[k] ?? []), !!onChange);
  function open(kind: ModelKind, initial?: PricePart) {
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPicking({ kind, initial, sequence: ++sequence.current });
  }
  return <div className="price-materials">
    {onPreview && modelKinds.some(k=>data[k]?.length) &&
      <Button type="button" size="sm" variant="secondary" onClick={onPreview}><Box size={15}/>装配预览</Button>}
    {compatibility.error && <p className="mat-warning" role="alert">{compatibility.error}</p>}
    {modelKinds.map((kind) => <section key={kind} aria-label={partLabels[kind]}>
      <div className="price-material-heading">
        <h3>{partLabels[kind]}</h3>
        {onChange && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => open(kind)}>
          <Plus size={14} aria-hidden="true" />添加{partLabels[kind]}
        </Button>}
      </div>
      <QuotePartsList invalid={compatibility.invalid} items={data[kind] ?? []} base={base}
        change={onChange && !disabled ? (part) => open(kind, part) : undefined}
        remove={onChange && !disabled ? (part) => onChange({
          ...data, [kind]: data[kind]?.filter((entry) => entry.id !== part.id && !(part.code===outfitCodes.base&&entry.code===outfitCodes.cover)),
        }) : undefined} />
    </section>)}
    {onChange && <Drawer open={Boolean(picking)} onOpenChange={(next) => { if (!next) setPicking(undefined); }}>
      <MaterialDrawer picking={picking} context={context} height={height} productUnit={base}
        afterClose={() => trigger.current?.focus({ preventScroll: true })}
        onAdd={(kind, part) => {
          const opposite = kind === "accessory" ? "auxiliary" : "accessory";
          const replaced = picking?.initial?.id;
          const items = (data[kind] ?? []).filter(entry => entry.id===part.id || (entry.id!==replaced &&
            !(isRoof(part.code)&&isRoof(entry.code))&&!(picking?.initial?.code===outfitCodes.base&&part.code!==outfitCodes.base&&entry.code===outfitCodes.cover)));
          onChange({ ...data, [opposite]: data[opposite]?.filter(entry => entry.id !== part.id) ?? [],
            [kind]: items.some((entry) => entry.id === part.id)
            ? items.map((entry) => entry.id === part.id ? part : entry) : [...items, part] });
          setPicking(undefined);
        }} />
    </Drawer>}
  </div>;
}
