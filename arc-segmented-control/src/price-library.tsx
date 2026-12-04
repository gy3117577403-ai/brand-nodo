import { useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import Button from "./arc/button/button";
import { Drawer, DrawerContent, useDrawerItem } from "./arc/drawer/drawer";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { ModelNavigation, PriceCatalog, UnitPrice, usePriceCatalog } from "./price-catalog";
import { ModelViewer } from "./price-model-viewer";
import {
  modelKinds, modelStatus, priceKinds, priceLabels, savePrice,
  type ModelKind, type PriceBasis, type PriceKind, type PriceRecord,
} from "./price-library-api";
import "./price-library.css";

export function PriceFacts({ item }: { item: PriceRecord }) {
  const facts = [
    ["采购规格", item.specification],
    ["模型版次", item.version ? [item.modelCode !== item.code ? item.modelCode : "", "V" + String(item.version).padStart(2, "0")].filter(Boolean).join(" · ") : ""],
    ["工程状态", item.modelStatus === "pending" ? modelStatus.pending : ""],
    ["价格性质", item.basis],
    ["生效日期", item.effectiveFrom],
    ["取价依据", item.note],
  ].filter(([, value]) => value);
  return <div className="price-facts">
    <span className="price-facts-label">核算单价</span>
    <UnitPrice item={item} />
    <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </div>;
}

function PriceEditor({ item, onSave }: { item: PriceRecord; onSave: (value: PriceRecord) => void }) {
  const [open, setOpen] = useState(false);
  const [price, setPrice] = useState(item.price ?? "");
  const [basis, setBasis] = useState<PriceBasis>(item.basis);
  const [note, setNote] = useState(item.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      onSave(await savePrice(item, price.trim(), basis, note));
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "价格暂未保存。");
    } finally {
      setBusy(false);
    }
  }
  if (!open) return <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>维护单价</Button>;
  return <form className="price-edit" onSubmit={submit}>
    <label>单价（元 / {item.unit}）
      <input aria-label={"单价（元 / " + item.unit + "）"} type="text" inputMode="decimal"
        value={price} onChange={(e) => setPrice(e.target.value)} />
    </label>
    <label>价格性质
      <select aria-label="价格性质" value={basis} onChange={(e) => setBasis(e.target.value as PriceBasis)}>
        <option>参考价</option><option>业务价</option><option>试算参考价</option>
      </select>
    </label>
    <label>取价依据
      <textarea aria-label="取价依据" value={note} maxLength={240} rows={2} onChange={(e) => setNote(e.target.value)} />
    </label>
    {error && <p className="price-error" role="alert">{error}</p>}
    <div className="price-form-actions">
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>取消</Button>
      <Button type="submit" size="sm" disabled={busy}>{busy ? "正在保存…" : "保存单价"}</Button>
    </div>
  </form>;
}

function CatalogDetails({ item, order, onSelect, afterClose, onSave }: {
  item?: PriceRecord;
  order: string[];
  onSelect: (id: string) => void;
  afterClose: () => void;
  onSave: (value: PriceRecord) => void;
}) {
  const retained = useDrawerItem(item);
  if (!retained) return null;
  const index = order.indexOf(retained.id);
  const model = modelKinds.includes(retained.kind as ModelKind);
  return <DrawerContent side="right" className={"arc-workbench-theme price-drawer" + (model ? "" : " price-drawer-rate")}
    title={retained.name} description={[retained.code, retained.specification].filter(Boolean).join(" · ")}
    onCloseAutoFocus={(event) => { event.preventDefault(); afterClose(); }}>
    <ModelNavigation index={index} length={order.length} step={(delta) => onSelect(order[index + delta])} />
    <div className={model ? "price-detail-columns" : "price-detail-single"} key={retained.id}>
      {model && (item ? <ModelViewer key={item.meshUrl ?? item.id} item={retained} /> : <div className="price-viewport" />)}
      <section className="price-detail-info" aria-label="价档">
        <PriceFacts item={retained} />
        {retained.editable && <PriceEditor key={retained.id + ":" + retained.revision} item={retained} onSave={onSave} />}
      </section>
    </div>
  </DrawerContent>;
}

function LibraryTab({ kind }: { kind: PriceKind }) {
  const catalog = usePriceCatalog(kind);
  const [selected, setSelected] = useState<string>();
  const [order, setOrder] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const trigger = useRef<HTMLElement>(null);
  const item = catalog.items.find((entry) => entry.id === selected);
  return <Drawer open={Boolean(item)} onOpenChange={(open) => { if (!open) setSelected(undefined); }}>
    <PriceCatalog kind={kind} data={catalog} onOpen={(row, ids, from) => {
      trigger.current = from;
      setOrder(ids);
      setSelected(row.id);
      setNotice("");
    }} />
    <CatalogDetails item={item} order={order} onSelect={setSelected}
      afterClose={() => trigger.current?.focus({ preventScroll: true })}
      onSave={(row) => { catalog.replace(row); setNotice("已保存 " + row.name + " 的单价。"); }} />
    <div role="status" className="price-sr">{notice}</div>
  </Drawer>;
}

function PriceLibrary({ kind, select }: { kind: PriceKind; select: (kind: PriceKind) => void }) {
  return <div className="arc-workbench-theme price-library">
    <h1 id="price-library-title">价格库</h1>
    <Tabs value={kind} onValueChange={(value) => select(value as PriceKind)} className="price-library-tabs">
      <TabsList aria-label="价格资料分类">
        {priceKinds.map((type) => <TabsTrigger key={type} value={type}>{priceLabels[type]}</TabsTrigger>)}
      </TabsList>
      {priceKinds.map((type) => <TabsContent key={type} value={type}>
        <LibraryTab kind={type} />
      </TabsContent>)}
    </Tabs>
  </div>;
}

export function mountPriceLibrary(host: HTMLElement, select: (kind: PriceKind) => void) {
  const root = createRoot(host);
  return (active: boolean, tab: string | null) => {
    const kind = priceKinds.find((type) => type === tab) || "accessory";
    root.render(active ? <PriceLibrary kind={kind} select={select} /> : null);
  };
}
