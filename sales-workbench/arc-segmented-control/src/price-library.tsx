import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SeriesLibrary } from "./series-library";
import { ArrowUpRight } from "lucide-react";
import { useIsPresent, useReducedMotion } from "motion/react";
import Button from "./arc/button/button";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { ModelNavigation, PriceCatalog, UnitPrice, usePriceCatalog } from "./price-catalog";
import { flyPriceCover, readPriceCover, viewportAtRest, visibleCoverBounds } from "./price-cover-motion";
import { MaterialDetail } from "./material-management";
import {MountReviewLibrary} from "./mount-review-library";
import { MaterialZoneProvider } from "./material-zone-controls";
import { PriceEditor } from "./price-editor";
import { notifyMaterialsChanged } from "./material-events";
import { QuotePriceLibrary } from "./price-experience";
import { ModelViewer } from "./price-model-viewer";
import {
  amount, assetUrl, isModelKind, loadPriceHistory, modelStatus, priceKinds, priceLabels,
  type PriceKind, type PriceRecord, type QuoteUse,
} from "./price-library-api";
import "./price-library.css";

export function PriceFacts({ item, configurationOnly = false }: { item: PriceRecord; configurationOnly?: boolean }) {
  const facts = [
    ["采购规格", item.specification],
    ["模型版次", item.version ? [item.modelCode !== item.code ? item.modelCode : "", "V" + String(item.version).padStart(2, "0")].filter(Boolean).join(" · ") : ""],
    ["工程状态", item.modelStatus === "pending" ? modelStatus.pending : ""],
    ...(configurationOnly ? [] : [["价格性质", item.basis], ["生效日期", item.effectiveFrom], ["取价依据", item.note]]),
  ].filter(([, value]) => value);
  return <div className="price-facts">
    {!configurationOnly && <>
      <span className="price-facts-label">{item.hasSalesPrice === undefined ? "核算单价" : "销售价"}</span>
      <UnitPrice item={item} />
      {item.supplySource && <p>辅材依据　{item.supplySource}</p>}
    </>}
    <dl>{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </div>;
}

const historyDate = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit" });
const quoteStates: Record<string, string> = {
  draft: "草稿", missing: "待补件", confirmed: "已确认", submitted: "已交核算",
};

function RecentQuoteUses({ id, allowed }: { id: string; allowed: boolean }) {
  const [items, setItems] = useState<QuoteUse[]>();
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);

  useEffect(() => {
    if (!allowed) return;
    const request = new AbortController();
    loadPriceHistory(id, request.signal).then(
      (data) => { if (!request.signal.aborted) setItems(data.items); },
      (failure) => { if (!request.signal.aborted) setError(failure.message); },
    );
    return () => request.abort();
  }, [id, allowed, attempt]);

  return <section className="price-quote-history" aria-label="最近报价明细">
    <h3>最近报价明细</h3>
    {!allowed ? <p>当前岗位无权查看报价明细。</p>
      : error ? <p role="status">{error} <Button size="sm" variant="ghost" onClick={() => {
        setError("");
        retry((value) => value + 1);
      }}>重试</Button></p>
      : !items ? <p role="status">正在读取报价明细…</p>
      : !items.length ? <p>暂无报价记录</p>
      : <ul>{items.map((row) => {
        const date = new Date(row.updated);
        const href = row.quoteId && "?" + new URLSearchParams({
          role: "sales", quote: row.code, rid: row.quoteId, line: row.lineId, task: "current",
        });
        return <li key={(row.quoteId ?? row.code) + ":" + row.lineId}>
          <div>
            {href ? <a href={href}>{row.code}<ArrowUpRight size={13} aria-hidden="true" /></a> : <strong>{row.code}</strong>}
            <small>{[Number.isNaN(date.getTime()) ? "" : historyDate.format(date), quoteStates[row.status]].filter(Boolean).join(" · ")}</small>
          </div>
          <div><strong>{amount(row.price)}{row.price !== null && " / " + row.unit}</strong><small>用量 {row.perUnit} {row.unit}</small></div>
        </li>;
      })}</ul>}
  </section>;
}

function LibraryTab({ kind, toolbarHost, supplies = false }: { kind: PriceKind; toolbarHost: HTMLDivElement | null; supplies?: boolean }) {
  const loaded = usePriceCatalog(kind);
  const catalog = { ...loaded, items: loaded.items.filter(row => Boolean(row.supplySource) === supplies) };
  const present = useIsPresent();
  const [item, setItem] = useState<PriceRecord>();
  const [opened, setOpened] = useState(false);
  const [session, setSession] = useState(0);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState<"edit" | "close">();
  const [order, setOrder] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [traveling, setTraveling] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const source = useRef<{ card: NonNullable<ReturnType<typeof readPriceCover>>; itemId: string; waiting: boolean }>(undefined);
  const flight = useRef<ReturnType<typeof flyPriceCover>>(undefined);
  const reduced = useReducedMotion();
  const model = isModelKind(kind);
  const index = item ? order.indexOf(item.id) : -1;

  useEffect(() => () => flight.current?.cancel(), []);

  const setStage = useCallback((node: HTMLDivElement | null) => {
    stage.current = node;
    const entrance = source.current;
    if (!node || !entrance?.card || !entrance.waiting) return;
    entrance.waiting = false;
    flight.current = flyPriceCover(entrance.card.url, entrance.card.bounds, viewportAtRest(node), "open",
      () => setTraveling(false));
  }, []);

  function open(from: HTMLElement, row?: PriceRecord, ids: string[] = []) {
    flight.current?.cancel();
    const card = model && row ? readPriceCover(from) : undefined;
    const waiting = Boolean(card && !reduced);
    source.current = card && row ? { card, itemId: row.id, waiting } : undefined;
    setTraveling(waiting);
    trigger.current = from;
    setItem(row);
    setOrder(ids);
    setSession((value) => value + 1);
    setNotice("");
    setDirty(false);
    setBusy(false);
    setDiscard(undefined);
    setEditing(false);
    setOpened(true);
  }
  function end(intent: "edit" | "close") {
    setDiscard(undefined);
    setDirty(false);
    if (intent === "edit") {
      setEditing(false);
    } else {
      if (!opened) return;
      const from = flight.current?.currentBounds() ?? stage.current?.getBoundingClientRect();
      flight.current?.cancel();
      const origin = source.current;
      if (origin) origin.waiting = false;
      const card = origin?.itemId === item?.id ? origin?.card : undefined;
      const destination = !reduced && card?.image.isConnected ? visibleCoverBounds(card.image) : undefined;
      if (from && card && destination) {
        flight.current = flyPriceCover(card.url, from, destination, "return");
      }
      setOpened(false);
    }
  }
  function requestEnd(intent: "edit" | "close") {
    if (busy) return;
    if (dirty) setDiscard(intent);
    else end(intent);
  }
  function saved(row: PriceRecord) {
    if (!model) catalog.store(row);
    if (model || kind === "freight") notifyMaterialsChanged();
    setNotice("已保存 " + row.name + "。");
    if (model) setItem(previous => previous && previous.id === row.id ? { ...previous, ...row,
      freightMode: row.freightMode, freightUnitKg: row.freightUnitKg } : row);
    end(model ? "edit" : "close");
  }
  function archived(id: string) {
    catalog.remove(id);
    setNotice("已将 " + item?.name + " 移出可用价格。");
    end("close");
  }

  const editorProps = { kind, item, onDirty: setDirty, onBusy: setBusy, onConflict: catalog.refresh, onSaved: saved };
  const title = item?.name ?? ("新建" + priceLabels[kind]);
  const description = item?.code && item.code !== item.name ? item.code : (item && !model ? priceLabels[kind] : undefined);
  const thumbnail = item?.image2x || item?.imageUrl;
  const originalCover = source.current?.itemId === item?.id ? source.current?.card?.url : undefined;
  const poster = originalCover || (thumbnail ? assetUrl(thumbnail) : undefined);

  return <Dialog open={opened} onOpenChange={(next) => { if (!next) requestEnd("close"); }}>
    <PriceCatalog kind={kind} data={catalog} toolbarHost={present ? toolbarHost : null}
      onOpen={(row, ids, from) => open(from, row, ids)} onCreate={(from) => open(from)} />
    <DialogContent className={"arc-workbench-theme price-modal " + (model ? "price-modal-model" : "price-modal-rate")}
      title={title} description={description} {...(description ? {} : { "aria-describedby": undefined })}
      onEscapeKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest(
          ".price-field-date:has([aria-expanded=true]), .price-delete[data-state=confirming]",
        )) event.preventDefault();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        const element = trigger.current?.isConnected ? trigger.current :
          document.querySelector<HTMLElement>("#price-library .price-toolbar input");
        element?.focus({ preventScroll: true });
      }}>
      {model && item ? <>
        <ModelNavigation index={index} length={order.length} disabled={editing} step={(delta) => {
          const record = catalog.items.find((row) => row.id === order[index + delta]);
          if (record) {
            flight.current?.cancel();
            if (source.current) source.current.waiting = false;
            setTraveling(false);
            setItem(record);
          }
        }} />
        <div className="price-detail-columns">
          <ModelViewer key={item.meshUrl ?? item.id} item={item} viewportRef={setStage} poster={poster} traveling={traveling} />
          <section className="price-detail-info" aria-label="型号与报价">
            <PriceEditor key={session + ":" + item.id} {...editorProps}
              modelView={{ editing, onEdit: () => setEditing(true),
                recent: <>
                {!editing && <MaterialDetail key={item.id} item={item} data={catalog} done={text => { setNotice(text); end("close"); }} />}
                <RecentQuoteUses id={item.id} allowed={Boolean(catalog.canReadHistory)} />
              </> }}
              onCancel={() => requestEnd("edit")} />
          </section>
        </div>
      </> : item && !item.editable ?
        <div className="price-rate-overview"><PriceFacts item={item} /></div> :
        <PriceEditor key={session} {...editorProps} onArchived={archived} onCancel={() => requestEnd("close")} />}
      {discard && <div className="price-discard" role="alert">
        <span>放弃未保存的修改？</span>
        <div className="price-form-actions">
          <Button size="sm" variant="secondary" onClick={() => setDiscard(undefined)}>继续编辑</Button>
          <Button size="sm" variant="danger" onClick={() => end(discard)}>放弃修改</Button>
        </div>
      </div>}
    </DialogContent>
    <div role="status" className="price-sr">{notice}</div>
  </Dialog>;
}

type LibrarySection = PriceKind | "series" | "supplies" | "quotes";

const libraryTabs=priceKinds.filter(t=>t!=="sheet" && t!=="coating");

function PriceLibrary({ kind, select, canViewFacePrices }: {
  kind: LibrarySection;
  select: (kind: LibrarySection) => void;
  canViewFacePrices: boolean;
}) {
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const guard = useRef<((leave:()=>void)=>void)|null>(null);
  return <MaterialZoneProvider><div className="arc-workbench-theme price-library" data-materials={(kind==="supplies" || (kind!=="series" && kind!=="quotes" && isModelKind(kind)))||undefined}>
    <h1 className="workspace-title">价格库</h1>
    <Tabs value={kind} onValueChange={(value) => {
      const leave=()=>select(value as LibrarySection);
      if(kind==="series"&&guard.current)guard.current(leave);else leave();
    }} className="price-library-tabs">
      <div className="price-library-bar">
        <div className="price-tabs-slot">
          <TabsList aria-label="价格资料分类" variant="workbench">
            {libraryTabs.flatMap(type => [
              <TabsTrigger key={type} value={type}>{priceLabels[type]}</TabsTrigger>,
              type === "auxiliary" && <TabsTrigger key="supplies" value="supplies">辅材库</TabsTrigger>,
            ])}
            {canViewFacePrices && <TabsTrigger value="quotes">面价库</TabsTrigger>}
            <TabsTrigger value="series">选型基础库</TabsTrigger>
          </TabsList>
        </div>
        <div className="price-library-tools" ref={setToolbarHost} />
      </div>
      {kind === "series" && <TabsContent value="series"><SeriesLibrary exit={guard}/></TabsContent>}
      <TabsContent value="supplies" data-materials>
        <Tabs defaultValue="auxiliary">
          <TabsList variant="workbench" aria-label="辅材来源">
            <TabsTrigger value="auxiliary">采购辅材</TabsTrigger>
            <TabsTrigger value="accessory">自制辅材</TabsTrigger>
          </TabsList>
          {(["auxiliary", "accessory"] as const).map(origin => <TabsContent key={origin} value={origin}>
            <LibraryTab kind={origin} supplies toolbarHost={toolbarHost} />
          </TabsContent>)}
        </Tabs>
      </TabsContent>
      {libraryTabs.map((type) => <TabsContent key={type} value={type} data-materials={isModelKind(type)||undefined}>
        <LibraryTab kind={type} toolbarHost={toolbarHost} />
      </TabsContent>)}
      {kind === "quotes" && canViewFacePrices && <TabsContent value="quotes">
        <QuotePriceLibrary />
      </TabsContent>}
    </Tabs>
  </div></MaterialZoneProvider>;
}

export function mountPriceLibrary(host: HTMLElement, select: (kind: LibrarySection) => void, canViewFacePrices = false) {
  const root = createRoot(host);
  let previous:LibrarySection="accessory";
  // The same trigger can report a change on both mouse-down and focus.
  const switchTab=(next:LibrarySection)=>{if(next!==previous)select(next);};
  let page:React.ReactElement|null=null;
  return (active: boolean, tab: string | null) => {
    if(!active){page=null;previous="accessory";root.render(null);return;}
    const review=tab==="mount-rules";
    const kind = tab==="sheet" || tab==="coating" ? "series" : tab === "series" ? "series" : tab === "supplies" ? "supplies" : tab === "quotes" && canViewFacePrices ? "quotes" : libraryTabs.find((type) => type === tab) || "accessory";
    if(!review){
      previous=kind;
      page=<PriceLibrary kind={kind} select={switchTab} canViewFacePrices={canViewFacePrices}/>;
    }
    root.render(<>{page}<MountReviewLibrary open={review} close={()=>select(previous)}/></>);
  };
}
