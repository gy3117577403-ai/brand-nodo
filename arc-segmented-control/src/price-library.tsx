import {useCabinetScope} from "./material-zone-controls";
import {isAE,assigned} from "./material-hub-data";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowUpRight } from "lucide-react";
import { useIsPresent, useReducedMotion } from "motion/react";
import Button from "./arc/button/button";
import Segments from "./arc/segmented-control/segmented-control";
import { drawingReview, groupName, priceGroups } from "./price-material-groups";
import { kitEntry, specificationKeys } from "./price-list-data";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./arc/tabs/tabs";
import { comparePriceRecords, ModelNavigation, PriceCatalog, usePriceCatalog } from "./price-catalog";
import { flyPriceCover, readPriceCover, viewportAtRest, visibleCoverBounds } from "./price-cover-motion";
import { PriceTrail } from "./material-pricing";
import { PriceDetailDialog, PriceFacts, PriceModelDetail } from "./price-detail";
import {detailFamily,detailIndex} from "./material-detail-data";
import {KitSummary} from "./ae-kit-detail";
import {MaterialSummary,MaterialActions,type Panel} from "./material-summary";
import {readMaterialMesh} from "./engineering-cabinet-mesh";
import { MaterialDetail } from "./material-management";
import { notifyMaterialsChanged } from "./material-events";
import {MountReviewLibrary} from "./mount-review-library";
import { MaterialZoneProvider } from "./material-zone-controls";
import { PriceEditor } from "./price-editor";
import { CabinetFaceLibrary } from "./price-cabinet-faces";
import { StandardLibrary } from "./standard-library";
import "./price-workspace.css";
import { SeriesLibrary } from "./series-library";
import {
  amount, isModelKind, loadPriceHistory, priceKinds, priceLabels, recordPriceView,
  type PriceKind, type PriceRecord, type QuoteUse,
} from "./price-library-api";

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

type PriceTarget = { id: string; version: string | null };

function LibraryTab({ kind, toolbarHost, target }: {
  kind: PriceKind; toolbarHost: HTMLDivElement | null; target?: PriceTarget;
}) {
  const loaded = usePriceCatalog(kind, undefined, !target);
  return <LibraryContent {...{kind, toolbarHost, target, loaded}}/>;
}

function LibraryContent({kind,toolbarHost,target,loaded}:{
  kind:PriceKind;toolbarHost:HTMLDivElement|null;target?:PriceTarget;loaded:ReturnType<typeof usePriceCatalog>;
}) {
  const catalog = loaded;
  const [scope]=useCabinetScope(false);
  const groups = useMemo(() => priceGroups(loaded.items), [loaded.items]);
  const present = useIsPresent();
  const [origin, setItem] = useState<PriceRecord>();
  const [variant,selectVariant]=useState("");
  const [panel,setPanel]=useState<Panel>("summary");
  const [quick,setQuick]=useState<string>();
  const visibleOrder=useRef<string[]>([]);
  const reflectSpec=useRef<((item:PriceRecord,key:string)=>void)|null>(null);
  const preferredSpecs=useRef(new Map<string,string>());
  const [opened, setOpened] = useState(false);
  const [session, setSession] = useState(0);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [discard, setDiscard] = useState<"edit" | "close">();
  const [order, setOrder] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [targetError, setTargetError] = useState("");
  const [traveling, setTraveling] = useState(false);
  const trigger = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const source = useRef<{ card: NonNullable<ReturnType<typeof readPriceCover>>; itemId: string; waiting: boolean }>(undefined);
  const flight = useRef<ReturnType<typeof flyPriceCover>>(undefined);
  const handledTarget = useRef("");
  const reduced = useReducedMotion();
  const model = isModelKind(kind);
  const selected=(origin&&loaded.items.find(row=>row.id===origin.id))??(model&&opened?undefined:origin);
  const directory=useMemo(()=>{
    const info=catalog.materialCatalog;
    if(!model||!origin||!info)return;
    const within=isAE(scope)&&assigned(origin,info,scope);
    return detailIndex(within?loaded.items.filter(p=>assigned(p,info,scope)):loaded.items);
  },[model,origin,loaded.items,catalog.materialCatalog,scope]);
  const family=useMemo(()=>selected&&directory?detailFamily(selected,directory,catalog.costLibrary,catalog.displayDefaults):undefined,
    [selected,directory,catalog.costLibrary,catalog.displayDefaults]);
  const chosen=variant?family?.lines.find(row=>row.key===variant):undefined;
  const explicit=selected&&preferredSpecs.current.get(selected.id);
  // Opening a drawing from the AE register must not restore a different default specification.
  const exact=model&&isAE(scope)&&new URLSearchParams(location.search).get("layout")==="models";
  const focused=exact||target&&target.id===selected?.id?family?.base:
    explicit?family?.lines.find(l=>l.key===explicit||l.p.id===explicit&&l.original):undefined;
  const line=chosen??focused??family?.standard??family?.base??family?.lines[0];
  const item=line?.p??selected;
  const geometry=line?.model??selected;
  const blocked=editing||!!quick||busy||!!discard;
  const group = item && groups.get(item.id);
  const kit = group?.paired && catalog.materialCatalog
    ? kitEntry(group,catalog.materialCatalog,"",catalog.costLibrary) : undefined;
  const configTarget = group?.paired && item?.standard?.rules.find(rule=>rule.tree && item.standard?.trees?.[rule.target])?.target;
  const configTree = configTarget && item?.standard?.trees?.[configTarget];
  const review = item && drawingReview(group?.paired ? group.head : item);
  const primary=selected&&(order.includes(selected.id)?selected.id:groups.get(selected.id)?.head.id??selected.id);
  const index=primary?order.indexOf(primary):-1;
  const next=index>=0?order[index+1]:undefined;
  useEffect(()=>{
    const row=next&&loaded.items.find(p=>p.id===next);
    if(!opened||!row||!row.meshUrl||blocked||traveling||document.hidden)return;
    const request=new AbortController();
    const timer=window.setTimeout(()=>{
      if(!document.hidden)void readMaterialMesh(row,request.signal,true).catch(()=>{});
    },450);
    return ()=>{window.clearTimeout(timer);request.abort();};
  },[next,opened,loaded.items,blocked,traveling]);
  function resetPanel(){setPanel("summary");setQuick(undefined);selectVariant("");}


  useEffect(() => () => flight.current?.cancel(), []);

  const setStage = useCallback((node: HTMLDivElement | null) => {
    stage.current = node;
    const entrance = source.current;
    if (!node || !entrance?.card || !entrance.waiting) return;
    entrance.waiting = false;
    flight.current = flyPriceCover(entrance.card.url, entrance.card.bounds, viewportAtRest(node), "open",
      () => setTraveling(false));
  }, []);

  const open = useCallback((from?: HTMLElement, row?: PriceRecord, ids: string[] = [], editArchive=false) => {
    flight.current?.cancel();
    const card = model && row && from ? readPriceCover(from) : undefined;
    const waiting = Boolean(card && !reduced);
    source.current = card && row ? { card, itemId: row.id, waiting } : undefined;
    setTraveling(waiting);
    trigger.current = from ?? null;
    setItem(row);
    resetPanel();
    setOrder(ids);
    setSession((value) => value + 1);
    setNotice("");
    setTargetError("");
    setDirty(false);
    setBusy(false);
    setDiscard(undefined);
    const edit=!!(model&&editArchive&&row?.editable&&!row.kitId);
    if(edit)setPanel("archive");
    setEditing(edit);
    setOpened(true);
  }, [model, reduced]);

  useEffect(() => {
    if (!target) {
      handledTarget.current = "";
      setTargetError("");
      return;
    }
    if (!model || !present || catalog.busy || catalog.error) return;
    const identity = JSON.stringify(target);
    if (identity === handledTarget.current) return;
    handledTarget.current = identity;
    const record = loaded.items.find(row => row.id === target.id);
    if (!record || String(record.version ?? "") !== target.version) {
      setTargetError(record ? "此链接的资料版次已不可用，请在目录中重新选择。" : "此资料已不可用，请在目录中重新选择。");
      return;
    }
    const visible = catalog.items.filter(p => (groups.get(p.id)?.head.id ?? p.id) === p.id);
    const ids=visibleOrder.current;
    const head=groups.get(record.id)?.head.id??record.id;
    const familyOf=specificationKeys(visible);
    const byId=new Map(visible.map(p=>[p.id,p]));
    const key=(id:string)=>byId.has(id)?familyOf(byId.get(id)!):id;
    const pos=ids.findIndex(id=>id===head||key(id)===key(head));
    const navigation=pos<0?visible.sort(comparePriceRecords).map(row=>row.id):
      ids.map((id,i)=>i===pos?head:id);
    open(undefined, record, navigation);
  }, [catalog.busy, catalog.error, catalog.items, loaded.items, groups, model, open, present, target]);

  const viewingId = opened && model ? selected?.id : undefined;
  const viewingVersion = selected?.version ?? null;
  useEffect(() => {
    if (!viewingId || document.documentElement.dataset.workspaceRole !== "engineering") return;
    let active = true;
    void recordPriceView(viewingId, viewingVersion).catch(() => {
      if (active) setNotice("最近使用记录暂未保存。");
    });
    return () => { active = false; };
  }, [viewingId, viewingVersion]);

  function end(intent: "edit" | "close") {
    setDiscard(undefined);
    setDirty(false);
    setQuick(undefined);
    if (intent === "edit") {
      setEditing(false);
      setPanel("summary");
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
      reflectChoice();
      setOpened(false);
      if (target && !targetError) {
        const url = new URL(location.href);
        url.searchParams.delete("priceItem");
        url.searchParams.delete("modelVersion");
        history.replaceState(history.state, "", url);
      }
    }
  }
  function requestEnd(intent: "edit" | "close") {
    if (busy) return;
    if (dirty) setDiscard(intent);
    else end(intent);
  }
  function saved(row: PriceRecord) {
    catalog.store(row);
    if (model || kind === "sheet" || kind === "freight") notifyMaterialsChanged();
    setNotice("已保存 " + groupName(row,groups.get(row.id)) + "。");
    if (model&&origin?.id===row.id) setItem(row);
    end(model ? "edit" : "close");
  }
  function archived(id: string) {
    catalog.remove(id);
    if (kind === "sheet") notifyMaterialsChanged();
    setNotice("已将 " + item?.name + " 移出可用价格。");
    end("close");
  }

  const editorProps = { kind: item?.kind ?? kind, item, onDirty: setDirty, onBusy: setBusy, onConflict: catalog.refresh, onSaved: saved };
  function reflectChoice(){
    if(chosen&&!group?.paired)reflectSpec.current?.(chosen.p,chosen.original?chosen.p.id:chosen.key);
  }
  function showRecord(id: string) {
    if (blocked) return;
    const record = loaded.items.find(row => row.id === id);
    if (!record || record.id === item?.id) return;
    flight.current?.cancel();
    if (source.current) source.current.waiting = false;
    setTraveling(false);
    reflectChoice();
    resetPanel();
    setItem(record);
  }
  const title = item ? groupName(geometry??item,group) : "新建" + priceLabels[kind];
  const description = item&&!model?(item.code&&item.code!==item.name?item.code:priceLabels[kind]):undefined;
  const cover = source.current?.itemId === geometry?.id ? source.current?.card?.url : undefined;
  const mainPanel=panel==="summary"&&!editing&&!!family;
  const directoryView=useMemo(()=><PriceCatalog kind={kind} data={catalog} toolbarHost={present ? toolbarHost : null}
    visibleOrder={visibleOrder} preferredSpecs={preferredSpecs} reflectSpec={reflectSpec} onOpen={(row,ids,from,edit)=>open(from,row,ids,edit)} onCreate={from=>open(from)}/>,
    [kind,catalog,present,toolbarHost,open]);

  return <>
    {targetError && <p className="price-target-error" role="status">{targetError}</p>}
    {directoryView}
    <PriceDetailDialog open={opened} onOpenChange={(next) => { if (!next) requestEnd("close"); }}
      model={model} title={title} description={description} closeLabel="关闭"
      className={model?"ms-modal"+(mainPanel?" ms-reading":""):undefined}
      onKeyDown={event=>{
        if(!model||blocked||event.defaultPrevented||event.nativeEvent.isComposing||event.altKey||event.ctrlKey||
          event.metaKey||event.shiftKey||event.repeat||index<0||!(event.target instanceof Element)||
          event.target.closest("input,textarea,select,[contenteditable=true],[role=slider],[role=menu],[role=listbox],canvas")||
          event.target.closest('[role="dialog"]')!==event.currentTarget)return;
        const delta=event.key==="ArrowLeft"?-1:event.key==="ArrowRight"?1:0;
        if(delta&&order[index+delta]){event.preventDefault();showRecord(order[index+delta]);}
      }}
      onEscapeKeyDown={(event) => {
        if(quick){event.preventDefault();if(!busy&&!event.isComposing)end("edit");return;}
        if(panel!=="summary"&&!editing&&!busy){event.preventDefault();setPanel("summary");return;}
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
      {model&&!item?<p role="status">该物料当前不可用，请关闭后从目录重新选择。</p>:model && item ? <>
        <div className="pc-record-nav">
          {panel!=="summary"&&!editing&&<Button size="sm" variant="ghost" onClick={()=>setPanel("summary")}>返回详情</Button>}
          {group?.paired&&(!mainPanel||!kit)&&<Segments label={group.name+"装配位置"} value={item.id} onValueChange={showRecord}
            options={group.parts.map((part,i)=>({value:part.id,label:group.labels[i],title:part.code,disabled:blocked}))}/>}
          <ModelNavigation index={index} length={order.length} disabled={blocked}
            step={delta=>showRecord(order[index+delta])}/>
          <MaterialActions paired={!!group?.paired} code={group?.paired?undefined:item.code} editable={!group?.paired&&item.editable} disabled={blocked} activate={mode=>{
            if(mode==="edit"){setPanel("archive");setEditing(true);}
            else setPanel(mode);
          }}/>
        </div>
        <PriceModelDetail pair={mainPanel&&group?.paired?group:undefined} item={geometry??item} cover={cover} viewportRef={setStage} traveling={traveling}
          detailKey={(mainPanel?selected?.id:item.id)+panel+String(editing)} fixedSize={line?.trialSize}>
          {mainPanel&&kit&&group?.paired?
            <KitSummary key={session+group.kitId} kit={kit} pair={group} edit={setQuick}
              dirty={setDirty} busy={busy} lock={setBusy}/>:mainPanel&&family?
            <MaterialSummary key={session} family={family} item={item} line={line} change={selectVariant}
              choose={!!catalog.canChooseDisplay} allowFaces={!!catalog.canMaintainFaces}
              quick={quick} edit={setQuick} dirty={setDirty} busy={busy} lock={setBusy}/>:
            panel==="assembly"?<>
              {review&&<p className="pc-review-note">{review}</p>}
              {configTree&&<Button size="sm" variant="ghost" disabled={blocked} onClick={()=>{
                requestEnd("close");
                window.dispatchEvent(new CustomEvent("nodo:open-standard",{detail:{target:configTree,item:item.id}}));
              }}>查看配置<ArrowUpRight size={14}/></Button>}
              <MaterialDetail key={item.id} item={geometry??item} data={catalog} done={text=>{setNotice(text);end("close");}}/>
            </>:<PriceEditor key={session+":"+item.id} {...editorProps}
              modelView={{editing,onEdit:()=>setEditing(true),recent:editing?null:
                <><PriceTrail item={item} done={text=>{setNotice(text);end("edit");}}/>
                <RecentQuoteUses id={item.id} allowed={Boolean(catalog.canReadHistory)}/></>}}
              onCancel={()=>requestEnd("edit")}/>}
        </PriceModelDetail>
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
    </PriceDetailDialog>
    <div role="status" className="price-sr">{notice}</div>
  </>;
}

// "supplies" is a legacy route only. It opens the unified catalogue without a source filter.
type LibrarySection = PriceKind | "series" | "supplies" | "quotes" | "standards";

// Keep the source record's kind for edits and refresh both sources after a mutation.
function MaterialLibrary({ toolbarHost, target }: { toolbarHost: HTMLDivElement | null; target?:PriceTarget }) {
  const purchased = usePriceCatalog("auxiliary",undefined,!target);
  const made = usePriceCatalog("accessory",undefined,!target);
  const items = useMemo(()=>[...purchased.items,...made.items], [purchased.items,made.items]);
  const materialCatalog = useMemo(()=>{
    const a=made.materialCatalog,b=purchased.materialCatalog;
    if(!a||!b)return;
    return {...a,canRetire:a.canRetire&&b.canRetire,
      relations:{...a.relations,...b.relations}};
  },[made.materialCatalog,purchased.materialCatalog]);
  const loaded = {
    ...made, items, busy:purchased.busy || made.busy,
    error:purchased.error || made.error,
    syncIssue:purchased.syncIssue || made.syncIssue,
    retrySync:()=>{made.retrySync();purchased.retrySync();},
    canManage:purchased.canManage && made.canManage,
    canMaintain:purchased.canMaintain || made.canMaintain,
    canReadHistory:purchased.canReadHistory && made.canReadHistory,
    canInspect:purchased.canInspect && made.canInspect,
    materialCatalog,
    store:(row:PriceRecord)=>(row.kind==="accessory"?made:purchased).store(row),
    remove:(id:string)=>{made.remove(id);purchased.remove(id);},
    refresh:()=>{made.refresh();purchased.refresh();},
    reload:()=>{
      if(made.error||!made.materialCatalog)made.reload();
      if(purchased.error||!purchased.materialCatalog)purchased.reload();
    },
  };
  return <LibraryContent kind="accessory" loaded={loaded} toolbarHost={toolbarHost} target={target}/>;
}

const libraryTabs=priceKinds.filter(t=>t==="packaging" || t==="freight");

type ExitGuard = (leave: () => void) => void;
function PriceLibrary({ kind, select:navigate, target, canViewFacePrices, navigation, canReviewAssembly }: {
  canReviewAssembly:boolean;
  navigation: { current: ExitGuard | null };
  kind: LibrarySection; select: (kind: LibrarySection) => void; target?: PriceTarget; canViewFacePrices: boolean;
}) {
  const seriesExit = useRef<((leave:()=>void)=>void)|null>(null);
  useEffect(() => {
    navigation.current = leave => {
      const check = kind === "series" ? seriesExit.current : kind === "standards" ? guard.current : null;
      if (check) check(leave);
      else leave();
    };
    return () => { navigation.current = null; };
  }, [kind, navigation]);
  const select = useCallback((next:LibrarySection) => {
    if (kind==="series" && seriesExit.current) seriesExit.current(()=>navigate(next));
    else navigate(next);
  }, [kind,navigate]);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const guard = useRef<((leave:()=>void)=>void)|null>(null);
  const requested = useRef<{target:string;item:string} | undefined>(undefined);
  useEffect(()=>{
    const open=(event:Event)=>{
      if(kind==="standards")return;
      requested.current=(event as CustomEvent<{target:string;item:string}>).detail;
      select("standards");
    };
    window.addEventListener("nodo:open-standard",open);
    return ()=>window.removeEventListener("nodo:open-standard",open);
  },[kind,select]);
  const materials = kind === "supplies" || (kind !== "quotes" && kind !== "standards" && isModelKind(kind));
  return <MaterialZoneProvider><div className="arc-workbench-theme price-library" data-materials={materials||undefined}>
    <Tabs value={kind} onValueChange={value=>{
      const leave=()=>{requested.current=undefined;select(value as LibrarySection);};
      if(kind==="standards" && guard.current)guard.current(leave);else leave();
    }} className="price-library-tabs">
      <div className="price-library-bar">
        <div className="price-tabs-slot">
          <TabsList aria-label="价格资料分类">
            <TabsTrigger value="accessory">物料总库</TabsTrigger>
            <TabsTrigger value="series">选型基础库</TabsTrigger>
            <TabsTrigger value="standards">装配库</TabsTrigger>
            {libraryTabs.map(type=><TabsTrigger key={type} value={type}>{priceLabels[type]}</TabsTrigger>)}
            {canViewFacePrices && <TabsTrigger value="quotes">柜体面价</TabsTrigger>}
          </TabsList>
        </div>
        <div className="price-library-tools" ref={setToolbarHost} />
      </div>
      {kind === "series" && <TabsContent value="series"><SeriesLibrary exit={seriesExit} openStandard={target=>{requested.current={target,item:""};select("standards");}}/></TabsContent>}
      {materials&&<TabsContent value="accessory" data-materials>
        <MaterialLibrary toolbarHost={toolbarHost} target={target}/>
      </TabsContent>}
      {libraryTabs.map((type) => <TabsContent key={type} value={type} data-materials={isModelKind(type)||undefined}>
        <LibraryTab kind={type} toolbarHost={toolbarHost} target={type === kind ? target : undefined} />
      </TabsContent>)}
      {kind === "quotes" && canViewFacePrices && <TabsContent value="quotes"><CabinetFaceLibrary /></TabsContent>}
      {kind === "standards" && <TabsContent value="standards"><StandardLibrary review={canReviewAssembly} guard={guard} start={requested.current} /></TabsContent>}
    </Tabs>
  </div></MaterialZoneProvider>;
}

export function mountPriceLibrary(host: HTMLElement, select: (kind: LibrarySection | "materials") => void, canViewFacePrices = false,
  canReviewAssembly = false) {
  const root = createRoot(host);
  let previous:LibrarySection="accessory";
  // The same trigger can report a change on both mouse-down and focus.
  const switchTab=(next:LibrarySection)=>{if(next!==previous)select(next==="accessory"||next==="supplies"?"materials":next);};
  let page:React.ReactElement|null=null;
  const navigation: { current: ExitGuard | null } = { current: null };
  const render = (active: boolean, route: URLSearchParams) => {
    if(!active){navigation.current=null;page=null;previous="accessory";root.render(null);return;}
    const review=canReviewAssembly&&route.get("library")==="mount-rules";
    const tab = route.get("library");
    // Preserve the stable tab identity. Legacy item URLs narrow the source inside the same catalogue.
    const kind = tab==="sheet" || tab==="coating" ? "series" : tab === "series" || tab === "standards" || (tab === "quotes" && canViewFacePrices) ? tab :
      libraryTabs.find((type) => type === tab) ?? "accessory";
    const id = route.get("priceItem");
    const target = id && kind==="accessory"
      ? { id, version: route.get("modelVersion") } : undefined;
    if(!review){
      previous=kind;
      page=<PriceLibrary canReviewAssembly={canReviewAssembly} navigation={navigation} kind={kind} select={switchTab} target={target} canViewFacePrices={canViewFacePrices}/>;
    }
    const match=review&&route.get("mountItem");
    const scope=route.get("mountScope");
    const start=match&&scope&&["AE-101:left","AE-101:right","AE-202"].includes(scope)
      ?{id:match,scope,locate:true}:undefined;
    root.render(<>{page}<MountReviewLibrary key={start?start.scope+"/"+start.id:"library"}
      start={start} open={review} close={()=>select(previous==="accessory"?"materials":previous)}/></>);
  };
  return Object.assign(render, {beforeNavigation(leave: () => void) {
    if (navigation.current) navigation.current(leave);
    else leave();
  }});
}
