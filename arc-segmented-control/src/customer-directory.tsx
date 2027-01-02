import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { motion, useReducedMotion } from "motion/react";
import { ArrowDown, ArrowLeft, ArrowUp, BookUser, CalendarClock, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Plus, Search, Star, Trash2, Users, X } from "lucide-react";
import Button from "./arc/button/button";
import { type SortState } from "./arc/sortable-data-table/sortable-data-table";
import { FilterMenu, type FilterChip, type FilterField } from "./arc/filter-toolbar/filter-toolbar";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { RecycleDialog, RemovalDialog, type RemoveTarget } from "./customer-recycle";
import { CustomerEditor } from "./customer-editor";
import { CustomerActions, DiscardDialog, PreflightPanel, type CustomerCommand } from "./customer-tools";
import { newCustomer, type Customer } from "./customers-api";
import { CustomerProfile, ReadField, type CustomerEntry, type WorkDocument, type WorkOrder, type WorkContract } from "./customer-profile";
import { Assignment, StaffList } from "./customer-assignment";
import { canAssign, directoryRead, documentHints, unfiledKey, useCustomerTerm, useDirectoryRead,
  useDirectorySync, useOpenCustomer, type Page, type Profile, type Row, type Target } from "./customer-list";
import "./customers.css";

type DirectoryOptions = {
  openQuote: (c: Customer | undefined, name?: string) => void;
  select: (id?: string, scope?: string) => void; ownerId: string; ownerName: string; directoryHref: string; canUseDirectory?: boolean;
};
type DirectoryProps = DirectoryOptions & {
  active: boolean; createRequest: number; id: string | null; requestedScope: string; documents: WorkDocument[]; orders: WorkOrder[] | null;
  documentsPending: boolean; contractsReady?: boolean; contracts?: WorkContract[] | null; quotesUnavailable?: boolean; orderStale?: boolean;
};
const pageSize=30;
function groupByCustomer<T extends {customerId?:string}>(records:T[]){
  const index=new Map<string,T[]>();
  for(const row of records)if(row.customerId){
    if(!index.has(row.customerId))index.set(row.customerId,[]);
    index.get(row.customerId)!.push(row);
  }
  return index;
}
const periods=[["","待跟进"],["today","今日"],["late","已逾期"],["week","未来七天"]];
const headings=[["name","客户名称"],["useLabel","客户状态"],["contactLabel","联系人"],["ownerLabel","负责人"]];
function readPrefs(key:string) {
  try {
    const stored=JSON.parse(localStorage.getItem(key)||"{}");
    return {scope:typeof stored.scope==="string"?stored.scope:"",recent:Array.isArray(stored.recent)?
      stored.recent.filter((v:unknown):v is string=>typeof v==="string").slice(0,8) as string[]:[]};
  }catch{return {scope:"",recent:[] as string[]};}
}
function CustomerDirectory({ active, id, requestedScope, documents, orders, openQuote, select, ownerId, ownerName,
  documentsPending, contractsReady, contracts, quotesUnavailable, orderStale, canUseDirectory = true, directoryHref, createRequest }: DirectoryProps) {
  const [term,setTerm]=useState("");
  const [filters,setFilters]=useState<FilterChip[]>([]);
  const [period,setPeriod]=useState("");
  const [page,setPage]=useState(0);
  const [editing,setEditing]=useState<Customer | null>(null);
  const [part,setPart]=useState("base");
  const [profileTab,setProfileTab]=useState<{id:string; value:string; quick?:boolean}>();
  const [checking,setChecking]=useState(false);
  const [recycle,setRecycle]=useState(false);
  const [removal,setRemoval]=useState<RemoveTarget[]>([]);
  const [multi,setMulti]=useState(false);
  const [marked,setMarked]=useState<Row[]>([]);
  const [assignment,setAssignment]=useState<Target[]>([]);
  const [staffOpen,setStaffOpen]=useState(false);
  const [member,setMember]=useState("");
  const [selecting,setSelecting]=useState(false);
  const [nextIndex,setNextIndex]=useState<number>();
  const [continueAssign,setContinueAssign]=useState(false);
  const priorList=useRef<{scope:string;term:string;period:string;sort?:SortState;filters:FilterChip[];page:number;scroll:{left:number;top:number}}|undefined>(undefined);
  const [flash,setFlash]=useState<string[]>([]);
  const [comparing,setComparing]=useState(false);
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [discard,setDiscard]=useState<"cancel"|"close"|null>(null);
  const [notice,setNotice]=useState("");
  const [sort,setSort]=useState<SortState>();
  const toolbar=useRef<HTMLElement>(null);
  const [compact,setCompact]=useState(false);
  const table=useRef<HTMLDivElement>(null);
  // Keep view positions in this mounted workspace only. Never persist customer searches or contacts.
  const positions=useRef(new Map<string,{criteria:string;page:number;left:number;top:number}>());
  const scroll=useRef({top:0,left:0});
  const search=useRef<HTMLInputElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  const handledCreate=useRef(0);
  const pickRequest=useRef<AbortController|null>(null);
  const prefKey="nodo:customer-list:v2:"+ownerId;
  const [prefs,setPrefs]=useState(()=>readPrefs(prefKey));
  const open=Boolean(active&&(checking||editing||comparing));
  const activeDesk=active&&canUseDirectory;
  const reduce=useReducedMotion();
  const {open:readFull,stop}=useOpenCustomer();
  const text=useCustomerTerm(term.trim());
  const hints=useMemo(()=>documentHints(documents,orders,contracts,text),[documents,orders,contracts,text]);
  const requested=requestedScope||prefs.scope;
  const mode=requested.startsWith("assign-");
  const requestedView=mode?requested.slice(7):requested;
  const {version,reload}=useDirectorySync(activeDesk,()=>{
    setMarked([]);setAssignment([]);setComparing(false);setNextIndex(undefined);setSelecting(false);stop();
    pickRequest.current?.abort();
  });
  const query={scope:requestedView,managing:mode,page,period,term:text,
    sort:sort?.key,desc:sort?.direction==="desc",recent:requestedView==="recent"?prefs.recent:[],
    filters:{...Object.fromEntries(filters.map(f=>[f.id,f.value])),...(mode&&member?{member}:{})},...hints};
  const list=useDirectoryRead<Page>(activeDesk&&!id&&text===term.trim(),query,version,activeDesk);
  const profile=useDirectoryRead<Profile>(activeDesk&&!!id,{intent:"profile",focus:id,
    drafts:id?.startsWith("unfiled:")?hints.drafts:[]},version);
  const data=list.data;
  const view=id?profile:list;
  const desk=activeDesk?view.data?.desk:undefined;
  const canView=!!desk;
  const managing=mode&&!!desk?.canDistribute;
  const selected=id&&profile.current&&canView?profile.data?.entry:undefined;
  const error=view.error;
  const ready=!!data&&canView&&!error;
  const scope=list.current&&data&&!id?data.scope:requestedView||data?.scope||"all";
  const routeScope=managing?"assign-"+scope:scope;
  const me=desk?.me||ownerId;
  const showing=data?.items??[];
  const counts=data?.counts??{};
  const total=data?.total??0;
  const pages=Math.max(1,Math.ceil(total/pageSize)),shownPage=data?.page??0;
  const loading=list.loading||term.trim()!==text;
  const needsPeers=!!selected&&!selected.poolTeam&&!selected.unfiled&&
    (profileTab?.value==="compare"||profileTab?.value==="communication");
  const peers=useDirectoryRead<Customer[]>(activeDesk&&needsPeers,{intent:"peers"},version);
  const byOrder=useMemo(()=>groupByCustomer(orders??[]),[orders]);
  const byContract=useMemo(()=>groupByCustomer(contracts??[]),[contracts]);
  const byRecord=useMemo(()=>{
    const index=groupByCustomer(documents),hidden=new Set(desk?.hiddenSources);
    for(const doc of documents){
      if(doc.customerId||!doc.customerName?.trim()||hidden.has(doc.key))continue;
      const key=unfiledKey(doc.customerName);
      if(!index.has(key))index.set(key,[]);
      index.get(key)!.push(doc);
    }
    return index;
  },[documents,desk?.hiddenSources]);
  const scopes=managing?[
    {value:"pending",label:"待分配"},{value:"assigned",label:"已分配"},{value:"pool",label:"公海"}
  ]:[
    {value:"all",label:"全部客户"},{value:"mine",label:"我的客户"},{value:"pending",label:"待分配"},
    {value:"pool",label:"公海"},{value:"unfiled",label:"待建档"},{value:"recent",label:"最近访问"},
    {value:"requests",label:desk?.admin?"认领申请":desk?.supervisor?"认领审批":"我的申请"},{value:"paused",label:"已停用"}
  ];
  const options:FilterField[]=useMemo(()=>{
    const fields=data?.fields??{};
    const values=(id:string)=>[...(fields[id]||[])].sort((a,b)=>a.localeCompare(b,"zh-CN"));
    return [
      {id:"original",label:"原业务员",options:managing?values("original"):[]},
      {id:"category",label:"客户类别",options:values("category")},
      {id:"region",label:"所在地区",options:values("region")},
      {id:"status",label:"客户状态",options:values("status")},
      {id:"owner",label:"负责人",options:values("owner")},
      {id:"priority",label:"重点客户",options:["重点客户","普通客户"]},
      {id:"contact",label:"联系人",options:["已有主联系人","未设主联系人","暂无联系人"]}
    ].filter(f=>f.options.length);
  },[data?.fields,managing]);
  const visibleScopes=managing||compact?3:4;
  const criteria=JSON.stringify([term,period,sort,filters,member]);
  const pendingOnly=managing&&scope==="pending";
  const assigning=managing&&scope!=="pool";
  const pickable=multi||assigning;
  const here=showing.filter(c=>!assigning||canAssign(c));
  const picked=new Set(marked.map(c=>c.id));
  const checked=here.length>0&&here.every(c=>picked.has(c.id));
  const columns=managing?[["name","客户名称"],["original","原业务员"],["region","地区"],["ownerLabel","当前负责人"]]:headings;
  useEffect(()=>{
    if(activeDesk)return;
    stop();pickRequest.current?.abort();
    setSelecting(false);setEditing(null);setChecking(false);setComparing(false);setDiscard(null);setDirty(false);setMarked([]);setMulti(false);
    setRecycle(false);setRemoval([]);setAssignment([]);setStaffOpen(false);setNextIndex(undefined);
  },[activeDesk,stop]);
  useEffect(()=>{
    if(!error&&(!mode||desk?.canDistribute||!desk))return;
    setMarked([]);setAssignment([]);setStaffOpen(false);setComparing(false);
  },[error,desk,mode]);
  useEffect(()=>{
    if(!data||!list.current||loading||!activeDesk||id)return;
    // Discard only stale selections on this page. Other pages retain their original revision for the write guard.
    const now=new Map(data.items.map(c=>[c.id,c]));
    setMarked(old=>old.some(c=>now.has(c.id)&&now.get(c.id)?.revision!==c.revision)?
      old.filter(c=>!now.has(c.id)||now.get(c.id)?.revision===c.revision):old);
  },[data,list.current,loading,activeDesk,id]);
  useEffect(()=>{
    if(!dirty)return;
    function protect(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true;}
    window.addEventListener("beforeunload",protect);return ()=>window.removeEventListener("beforeunload",protect);
  },[dirty]);
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(""),3200);return ()=>clearTimeout(timer);
  },[notice]);
  useEffect(()=>{
    if(!flash.length||loading)return;
    const timer=setTimeout(()=>setFlash([]),700);return ()=>clearTimeout(timer);
  },[flash,loading]);
  useEffect(()=>{
    if(!activeDesk||!selected||selected.unfiled)return;
    setPrefs(prev=>prev.recent[0]===selected.id?prev:{...prev,recent:[selected.id,...prev.recent.filter(k=>k!==selected.id)].slice(0,8)});
  },[activeDesk,selected]);
  useEffect(()=>{
    if(ownerId)try{localStorage.setItem(prefKey,JSON.stringify(prefs));}catch{ /* private window */ }
  },[prefKey,ownerId,prefs]);
  useLayoutEffect(()=>{
    const bar=toolbar.current;
    if(!active||id||!bar)return;
    // Only switch the menu contents when the available space crosses this threshold.
    const sync=()=>setCompact(bar.clientWidth<1050);
    sync();
    const observer=new ResizeObserver(sync);
    observer.observe(bar);
    return ()=>observer.disconnect();
  },[active,id]);
  useLayoutEffect(()=>{
    if(activeDesk&&!id&&ready&&list.current&&table.current&&term.trim()===text)
      table.current.scrollTo(scroll.current.left,scroll.current.top);
  },[activeDesk,id,ready,showing.length,managing,list.current,shownPage,term,text]);
  useEffect(()=>{
    if(nextIndex===undefined||loading||id)return;
    setNextIndex(undefined);
    const next=showing.slice(nextIndex).find(canAssign)??showing.find(canAssign);
    if(pendingOnly&&ready&&next)setAssignment([next]);
  },[nextIndex,loading,id,pendingOnly,ready,showing]);
  function top(){scroll.current={top:0,left:0};table.current?.scrollTo(0,0);}
  function clearPicks(){pickRequest.current?.abort();setSelecting(false);setMarked([]);}
  function resetPage(){stop();setPage(0);clearPicks();top();}
  function reset(){setTerm("");setFilters([]);setPeriod("");setMember("");resetPage();}
  function begin(c:Pick<Row,"id">,value="overview",quick=false){
    stop();setProfileTab({id:c.id,value,quick});setNotice("");setMulti(false);clearPicks();
    select(c.id,routeScope);
  }
  function changeScope(next:string,switchMode=false,who=""){
    const value=(switchMode?!managing:managing)?"assign-"+next:next;
    if(!switchMode&&!who&&!member&&next===scope&&list.current)return;
    if(switchMode&&!managing)priorList.current={scope,term,period,sort,filters,page:loading?page:shownPage,scroll:{...scroll.current}};
    if(ready&&list.current&&!loading)
      positions.current.set(routeScope,{criteria,page:shownPage,...scroll.current});
    const previous=positions.current.get(value);
    if(switchMode){reset();setMulti(false);setSort(undefined);}
    else if(!who&&!member&&previous?.criteria===criteria){
      stop();clearPicks();setPage(previous.page);
      scroll.current={top:previous.top,left:previous.left};
    }else resetPage();
    setMember(who);setProfileTab(undefined);setPrefs(old=>({...old,scope:value}));select(undefined,value);
  }
  function backToList(){
    const previous=priorList.current;
    if(!previous){changeScope("all",true);return;}
    stop();clearPicks();setTerm(previous.term);setFilters(previous.filters);setPeriod(previous.period);
    setSort(previous.sort);setMember("");setPage(previous.page);scroll.current=previous.scroll;
    setPrefs(old=>({...old,scope:previous.scope}));select(undefined,previous.scope);
    priorList.current=undefined;
  }
  function openTool(trigger?:HTMLElement){
    opener.current=trigger||document.activeElement as HTMLElement;
    setNotice("");
  }
  function loadFailure(message:string){setNotice(message);reload();}
  function edit(c?:Row,section="base"){
    if(c&&!c.unfiled&&(!c.canEdit||c.paused||c.poolTeam))return;
    openTool();setPart(section);
    if(!c||c.unfiled)setEditing(newCustomer(c?.name));
    else if(c===selected)setEditing(c);
    else readFull(c,entry=>{if(entry.canEdit)setEditing(entry);else loadFailure("客户权限已变化。");},loadFailure);
  }
  function quote(c:Row){
    if(c===selected&&c.canStartQuote)openQuote(c);
    else readFull(c,entry=>{if(entry.canStartQuote)openQuote(entry);else loadFailure("报价权限已变化。");},loadFailure);
  }
  async function selectMatches(){
    if(selecting||loading||!assigning)return;
    const controller=new AbortController();
    pickRequest.current=controller;setSelecting(true);
    try{
      const all=await directoryRead<Row[]>({...query,intent:"all"},controller.signal);
      if(!controller.signal.aborted)setMarked(all);
    }catch(e){if(!controller.signal.aborted)setNotice(e instanceof Error?e.message:"请重新选择。");}
    finally{if(pickRequest.current===controller)setSelecting(false);}
  }
  function distribute(rows:Target[]){
    if(!desk?.canDistribute||!rows.length)return;
    openTool();setContinueAssign(false);setAssignment(rows);
  }
  function closeAssignment(){
    setAssignment([]);clearPicks();requestAnimationFrame(returnFocus);
  }
  function assigned(message:string,again:boolean,success:string[]){
    const index=showing.findIndex(c=>c.id===assignment[0]?.id);
    closeAssignment();setNotice(message);setFlash(success);
    if(again){setContinueAssign(true);setNextIndex(Math.max(index,0));}
    if(id&&!desk?.admin)select(undefined,routeScope);
  }
  function dismiss(mode:"close"|"cancel",force=false){
    if(busy)return;
    if(dirty&&!force){setDiscard(mode);return;}
    setDiscard(null);setEditing(null);setChecking(false);setComparing(false);setDirty(false);
  }
  function complete(message:string){setNotice(message);clearPicks();setEditing(null);setDirty(false);}
  function returnFocus(){
    (opener.current?.isConnected?opener.current:search.current)?.focus({preventScroll:true});
    opener.current=null;
  }
  function chip(c:Row){
    const label=c.useLabel||(c.paused?"已停用":c.poolTeam?"公海":c.status||"—");
    if(label==="—")return <span className="hub-no-state">—</span>;
    return <span className="crm-state" data-tone={c.paused?"muted":c.requested?"amber":c.poolTeam?"blue":c.status==="合作中"?"green":c.unfiled?"amber":"violet"}>{label}</span>;
  }
  function ownerCell(c:Row){
    if(c.poolTeam)return c.requested?"认领审批中":"公海";
    if(c.unfiled)return <span className="hub-no-state">—</span>;
    const label=c.ownerLabel||c.ownerName||(c.ownerId===me?ownerName:"");
    if(canAssign(c)&&desk?.canDistribute)return <button className="hub-owner" type="button" data-pending={!c.ownerId} aria-haspopup="dialog"
      aria-label={c.name+(c.ownerId?" 转移负责人 "+label:" 分配负责人")}
      disabled={loading||selecting} onClick={()=>distribute([c])}>
      {c.ownerId?label||"待核对":"待分配"}<ChevronDown size={13} aria-hidden="true"/></button>;
    return c.pendingOwner?"待分配":label||<span className="hub-no-state">—</span>;
  }
  function removeTargets(list:CustomerEntry[]){
    openTool();
    setRemoval(list.map(c=>({id:c.id,name:c.name,code:c.code,revision:c.revision,unfiled:c.unfiled,
      sources:c.unfiled?Array.from(new Set(byRecord.get(c.id)?.map(doc=>doc.key))):undefined})));
  }
  const linked=(key:string)=>Boolean(byRecord.get(key)?.length||byOrder.get(key)?.length||byContract.get(key)?.length);
  useEffect(()=>{
    if(!active||!canView||createRequest===handledCreate.current)return;
    handledCreate.current=createRequest;setPart("base");setNotice("");setEditing(newCustomer());
  },[active,canView,createRequest]);
  const eligible=(c:CustomerEntry)=>!c.unfiled&&!c.poolTeam&&!c.paused&&!!c.canStartQuote;
  function menu(c:Row,detail=false) {
    const commands:CustomerCommand[]=[];
    if(!detail) {
      commands.push({label:c.unfiled?"查看历史":"查看客户",run:()=>begin(c,c.unfiled?"business":"overview")});
      if(eligible(c))commands.push({label:"发起报价",run:()=>quote(c)});
      if(c.canEdit&&c.hasActivity&&!c.pendingOwner&&!c.paused&&!c.poolTeam)
        commands.push({label:"记录跟进",run:()=>begin(c,"communication",true)});
    }
    if(!c.poolTeam&&!c.paused&&(c.unfiled||c.canEdit)&&!(detail&&c.unfiled))
      commands.push({label:c.unfiled?"建立档案":c.pendingOwner?"补充资料":"编辑资料",run:()=>edit(c)});
    if(!c.poolTeam&&!c.unfiled){
      if(!detail)commands.push({label:"业务往来",run:()=>begin(c,"business")});
      commands.push({label:"经营分析",run:()=>begin(c,"compare")},{label:"变更历史",run:()=>begin(c,"changes")});
    }
    return <CustomerActions customer={c} desk={desk} complete={note=>{complete(note);setFlash([c.id]);}} refresh={reload} commands={commands}
      assign={canAssign(c)&&desk?.canDistribute?()=>distribute([c]):undefined}
      remove={desk?.admin?()=>removeTargets([c]):undefined}/>;
  }
  const limited=Boolean(term||filters.length||period||member);
  const dialogTitle=checking?"导入预检":comparing?"客户核对":editing?.revision?"编辑客户资料":"新建客户";
  const extra=scopes.slice(visibleScopes).find(s=>s.value===scope);
  const activeScope=<motion.i layoutId={"customer-scope-"+ownerId} aria-hidden="true"
    transition={{duration:reduce?0:.16,ease:"easeOut"}}/>;
  const periodLabel=periods.find(p=>p[0]===period)?.[1];
  const periodChoices=<>
    {periods.slice(1).map(([key,label])=><Menu.Item key={key} onSelect={()=>{setPeriod(key);resetPage();}}>
      {label}<span>{data?.periods[key]||0}</span></Menu.Item>)}
    {period&&<Menu.Item onSelect={()=>{setPeriod("");resetPage();}}>清除时间限制</Menu.Item>}
  </>;
  const memberName=desk?.people.find(p=>p.id===member)?.name;
  return <div className={"customer-frame arc-workbench-theme "+(id?"hub-detail":"hub-list")}>
    {id?<><div className="hub-back"><button onClick={()=>{setProfileTab(undefined);select(undefined,routeScope);}}><ArrowLeft size={16}/>返回客户列表</button></div>
      {selected&&canView?<CustomerProfile key={selected.id} entry={selected} customers={peers.data||[]}
        peersPending={needsPeers&&!peers.data} peersError={peers.error} refresh={reload}
        boardOwner={me} owner={selected.ownerName||(selected.ownerId===me?ownerName:"")} menu={menu(selected,true)}
        quote={eligible(selected)?()=>quote(selected):undefined}
        edit={!selected.poolTeam&&!selected.paused&&(selected.unfiled||selected.canEdit)?section=>edit(selected,section):undefined}
        quick={profileTab?.id===id&&profileTab.quick}
        tab={profileTab?.id===id?profileTab.value:selected.unfiled?"business":"overview"}
        onTabChange={value=>setProfileTab({id,value})}
        contractsReady={contractsReady} contracts={contracts?byContract.get(id)??[]:contracts}
        documentsPending={documentsPending} quotesUnavailable={quotesUnavailable} orderStale={orderStale}
        documents={byRecord.get(id)??[]} allDocuments={documents} orders={selected.unfiled||!orders?null:byOrder.get(id)??[]} allOrders={orders}
        desk={desk} complete={complete} select={key=>begin({id:key})}/>:
        <section className="customer-card customer-detail-empty" role="status">
          {!canUseDirectory?"当前账号无权查看客户档案":error||(!profile.current||profile.loading||documentsPending?"正在读取客户档案…":"未找到可访问的客户档案")}
          {error&&<button onClick={reload}>重试</button>}
        </section>}
    </>:<>
      <section className="customer-card hub-directory" aria-label={managing?"客户分配":"客户目录"}>
        <header ref={toolbar} className="hub-toolbar">
          <nav className="hub-scopes" aria-label="客户范围">
            {scopes.slice(0,visibleScopes).map(s=><button type="button" key={s.value} aria-pressed={s.value===scope} onClick={()=>changeScope(s.value)}>
              {s.label}{ready&&!!counts[s.value]&&<span>{counts[s.value]}</span>}
              {s.value===scope&&activeScope}
            </button>)}
            {!managing&&<Menu.Root modal={false}><Menu.Trigger aria-pressed={!!extra}>
              {extra?.label||"更多"}<ChevronDown size={14} aria-hidden="true"/>{extra&&activeScope}</Menu.Trigger>
              <Menu.Portal><Menu.Content className="hub-menu arc-workbench-theme" sideOffset={6} align="start" collisionPadding={10}>
                {scopes.slice(visibleScopes).map(s=><Menu.Item key={s.value} onSelect={()=>changeScope(s.value)}>
                  {s.label}{!!counts[s.value]&&<span>{counts[s.value]}</span>}</Menu.Item>)}
                {desk?.admin&&<><Menu.Separator/><Menu.Item onSelect={()=>{openTool();setRecycle(true);}}>回收站</Menu.Item></>}
              </Menu.Content></Menu.Portal>
            </Menu.Root>}
          </nav>
          <label className="hub-search" title={managing?"客户名称、原业务员或负责人":"客户名称、编号、联系人、电话或单号"}>
            <Search size={16} aria-hidden="true"/>
            <input ref={search} type="search" aria-label="搜索客户" maxLength={512}
              placeholder={compact?"搜索客户…":managing?"客户名称、原业务员或负责人":"搜索客户、联系人、电话或单号"} value={term}
              onChange={e=>{setTerm(e.target.value);resetPage();}} onKeyDown={e=>{if(e.key==="Escape"&&term){setTerm("");resetPage();}}}/>
            {term&&<button type="button" aria-label="清空搜索" onClick={()=>{setTerm("");resetPage();search.current?.focus();}}><X size={14}/></button>}
          </label>
          <div className="hub-tools">
            {desk?.canDistribute&&<button type="button" className="hub-button hub-batch"
              aria-label={managing?"人员交接":"客户分配"} title={managing?"人员交接":"客户分配"} onClick={()=>{
                if(managing){openTool();setStaffOpen(true);}else changeScope("pending",true);
              }}><Users size={15}/><span>{managing?"人员交接":"客户分配"}</span></button>}
            {!managing&&!compact&&<Menu.Root modal={false}><Menu.Trigger className="hub-button" aria-pressed={!!period}>
              <CalendarClock size={15}/>{periodLabel}<ChevronDown size={13}/></Menu.Trigger>
              <Menu.Portal><Menu.Content className="hub-menu arc-workbench-theme" sideOffset={5} align="end">
                {periodChoices}
              </Menu.Content></Menu.Portal>
            </Menu.Root>}
            <FilterMenu label="筛选" fields={options} active={filters} align="end" onSelect={chip=>{
              setFilters(prev=>[...prev.filter(f=>f.id!==chip.id),chip]);resetPage();
            }}/>
            <Menu.Root modal={false}>
              <Menu.Trigger className="hub-icon" aria-label="更多操作" title="更多操作"><Ellipsis size={17}/></Menu.Trigger>
              <Menu.Portal><Menu.Content className="hub-menu arc-workbench-theme" align="end" sideOffset={5}>
                {compact&&!managing&&<>
                  <Menu.Label className="hub-period-label">待跟进</Menu.Label>
                  {periodChoices}<Menu.Separator/>
                </>}
                <Menu.Item disabled={loading} onSelect={()=>{clearPicks();reload();}}>刷新客户</Menu.Item>
                {!managing&&<Menu.Item onSelect={()=>{clearPicks();setMulti(!multi);}}>{multi?"退出多选":"多选核对"}</Menu.Item>}
                {!managing&&desk?.admin&&<Menu.Item onSelect={()=>{openTool();setChecking(true);}}>导入预检</Menu.Item>}
              </Menu.Content></Menu.Portal>
            </Menu.Root>
            {managing?<button type="button" className="hub-button hub-return" aria-label="返回列表" title="返回列表" onClick={backToList}>
              <ArrowLeft size={15}/><span>返回列表</span></button>:
              <button type="button" className="hub-button hub-primary" disabled={!canView} aria-label="新建客户" title="新建客户"
                onClick={()=>edit()}><Plus size={16}/><span>新建客户</span></button>}
          </div>
        </header>
        {(member||filters.length>0||compact&&period)&&<div className="hub-criteria">
          {compact&&period&&<button onClick={()=>{setPeriod("");resetPage();}}>待跟进 · {periodLabel}<X size={13}/></button>}
          {member&&<button onClick={()=>{setMember("");resetPage();}}>负责人 · {memberName||"待核对"}<X size={13}/></button>}
          {filters.map(f=><button key={f.id} onClick={()=>{setFilters(prev=>prev.filter(p=>p.id!==f.id));resetPage();}}>
            {f.label} · {f.value}<X size={13}/></button>)}
          <button onClick={reset}>清空条件</button>
        </div>}
        {multi&&marked.length>0&&<div className="hub-selection" role="region" aria-label="核对所选客户">
          <Button size="sm" variant="secondary" disabled={marked.length<2} onClick={e=>{openTool(e.currentTarget);setComparing(true);}}>核对所选（{marked.length}）</Button>
          {desk?.admin&&<Button size="sm" className="crm-remove-link" variant="secondary" disabled={!marked.length||documentsPending}
            onClick={()=>removeTargets(marked)}><Trash2 size={14}/>删除所选</Button>}
          <button className="hub-button" onClick={()=>{setMulti(false);clearPicks();}}>退出多选</button>
        </div>}
        {assigning&&marked.length>0&&<div className="hub-selection" role="region" aria-label="批量分配">
          <strong>已选 {marked.length} 家</strong>
          {total>marked.length&&<button className="hub-button" disabled={selecting||loading}
            onClick={()=>void selectMatches()}>{selecting?"正在核对…":"选择全部符合条件的 "+total+" 家"}</button>}
          <button className="hub-button" onClick={clearPicks}>清空</button>
          <button className="hub-button hub-primary" disabled={selecting||loading} onClick={()=>distribute(marked)}>
            {pendingOnly?"分配负责人":"转移负责人"}</button>
        </div>}
        {(quotesUnavailable||contracts===null)&&<p className="hub-warning">部分单据暂时无法读取，按单号搜索的结果可能不完整。</p>}
        {ready&&showing.length?<div className="hub-table" ref={table} aria-busy={loading} data-managing={managing}
          onScroll={e=>{if(activeDesk&&list.current&&term.trim()===text&&e.currentTarget.clientHeight)scroll.current={top:e.currentTarget.scrollTop,left:e.currentTarget.scrollLeft};}}>
          <table aria-label={managing?"客户分配":"客户列表"} data-workbench-table-managed="">
            <thead><tr>{pickable&&<th className="hub-check"><input type="checkbox" aria-label="全选本页"
              disabled={loading||selecting||!here.length} checked={checked}
              ref={el=>{if(el)el.indeterminate=here.some(c=>picked.has(c.id))&&!checked;}}
              onChange={e=>setMarked(e.target.checked?[...marked,...here.filter(c=>!picked.has(c.id))]:
                marked.filter(c=>!here.some(row=>row.id===c.id)))}/></th>}
              {columns.map(([key,label])=><th key={key} scope="col" aria-sort={(sort?.key??(scope==="recent"?"":"name"))!==key?"none":sort?.direction==="desc"?"descending":"ascending"}>
                <button onClick={()=>{setSort({key,direction:(sort?.key??"name")===key&&sort?.direction!=="desc"?"desc":"asc"});resetPage();}}>{label}
                  {(sort?.key??(scope==="recent"?"":"name"))===key&&(sort?.direction==="desc"?<ArrowDown size={14}/>:<ArrowUp size={14}/>)}</button></th>)}
              <th className="hub-last" scope="col">操作</th></tr></thead>
            <tbody>{showing.map(c=>{
              const href=new URL(directoryHref,location.href);
              href.searchParams.set("customer",c.id);
              href.searchParams.set("customerScope",routeScope);
              const selectable=!assigning||canAssign(c);
              const toggle=()=>setMarked(old=>old.some(r=>r.id===c.id)?old.filter(r=>r.id!==c.id):[...old,c]);
              return <tr key={c.id} data-marked={pickable&&picked.has(c.id)} data-saved={!loading&&flash.includes(c.id)} onClick={event=>{
                if(loading||selecting||event.defaultPrevented||!(event.target instanceof Element)||!event.currentTarget.contains(event.target)||
                  event.target.closest("a,button,input,label")||window.getSelection()?.toString())return;
                if(pickable){if(selectable)toggle();}else begin(c);
              }}>
                {pickable&&<td className="hub-check"><input type="checkbox" aria-label={"选择 "+c.name} checked={picked.has(c.id)}
                  disabled={!selectable||loading||selecting} onChange={toggle}/></td>}
                <td className="hub-name"><a href={href.href} title={c.name} onClick={e=>{
                  if(e.button||e.ctrlKey||e.shiftKey||e.metaKey||e.altKey)return;
                  e.preventDefault();if(!loading)begin(c);
                }}>{c.priority&&<Star size={14} fill="currentColor" aria-label="重点客户"/>}<span>{c.name}</span></a>
                  {!managing&&c.next&&(period||c.period==="late"||c.period==="today")&&<small data-overdue={c.period==="late"}>
                    {c.period==="late"?"跟进逾期 · "+c.next:c.period==="today"?"今日跟进":c.next+" 跟进"}</small>}</td>
                <td>{managing?(c.original||<span className="hub-no-state">—</span>):chip(c)}</td>
                <td>{(managing?c.region:c.poolTeam?"已隐藏":c.contactLabel)||<span className="hub-no-state">—</span>}</td>
                <td className="hub-owner-cell">{ownerCell(c)}</td>
                <td className="hub-last">{menu(c)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>:<div className="customer-empty" aria-busy={canUseDirectory&&!ready&&!error}>
          <BookUser size={26} strokeWidth={1.5}/>
          <h2>{!canUseDirectory?"当前账号无权查看客户档案":error||(!ready||loading||scope==="unfiled"&&documentsPending?"正在读取客户…":
            limited?"没有匹配的客户":scope==="recent"?"暂无最近访问":"此范围暂无客户")}</h2>
          {error&&<Button size="sm" variant="secondary" onClick={reload}>重试</Button>}
          {ready&&limited&&<Button size="sm" variant="secondary" onClick={reset}>清空搜索和筛选</Button>}
          {ready&&scope!=="all"&&<button className="hub-button" onClick={()=>changeScope("all",managing)}>查看全部客户</button>}
        </div>}
        {ready&&<footer className="crm-list-footer">
          <span role="status" className="tabular">{limited?"符合条件 "+total+" 家，共 "+(counts[scope]||0)+" 家":"共 "+total+" 家客户"}</span>
          {pages>1&&<div className="crm-page"><Button size="sm" variant="secondary" aria-label="上一页" disabled={!shownPage}
            onClick={()=>{setPage(shownPage-1);top();}}><ChevronLeft size={15}/></Button>
            <select aria-label="跳转客户页码" value={shownPage} onChange={e=>{setPage(Number(e.target.value));top();}}>
              {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages}</option>)}</select>
            <Button size="sm" variant="secondary" aria-label="下一页" disabled={shownPage+1===pages}
              onClick={()=>{setPage(shownPage+1);top();}}><ChevronRight size={15}/></Button></div>}
        </footer>}
      </section>
    </>}
    {desk?.canDistribute&&staffOpen&&<StaffList desk={desk} counts={data?.staff??{}}
      close={()=>{setStaffOpen(false);requestAnimationFrame(returnFocus);}}
      choose={key=>{setStaffOpen(false);reset();changeScope("assigned",false,key);}}/>}
    {desk?.canDistribute&&assignment.length>0&&<Assignment desk={desk} selection={assignment} query={query}
      end={closeAssignment} refresh={reload} continued={continueAssign} finished={assigned} allowNext={!id&&pendingOnly&&total>1}/>}
    {notice&&!open&&!assignment.length&&<div className="crm-toast" role="status"><CheckCheck size={16}/>{notice}</div>}
    <Dialog open={open} onOpenChange={next=>{if(!next)dismiss("close");}}>
      <DialogContent title={dialogTitle} closeLabel="关闭客户弹窗" className="crm-customer-dialog arc-workbench-theme"
        aria-describedby={undefined} data-view={checking?"preflight":comparing?"compare":"edit"}
        onCloseAutoFocus={event=>{event.preventDefault();if(active)returnFocus();}}
        onInteractOutside={event=>{if(discard||busy)event.preventDefault();}}
        onEscapeKeyDown={event=>{if(discard||busy)event.preventDefault();}}>
        {notice&&<p role="status" className="crm-success"><CheckCheck size={15}/>{notice}</p>}
        {checking&&desk?.admin?<PreflightPanel/>:comparing?<section className="crm-compare">
          <p>已选 {marked.length} 家。仅核对现有资料，不合并档案。</p>
          {marked.map(c=><div key={c.id}><strong>{c.name}</strong>{chip(c)}
            <dl className="customer-facts"><ReadField label="客户 ID" value={c.code}/>{c.sourceCode && <ReadField label="原客户编码" value={c.sourceCode}/>}
              <ReadField label="客户类别" value={c.category}/><ReadField label="负责人" value={c.ownerLabel}/>
              <ReadField label="主联系人" value={c.poolTeam?"已隐藏":c.primaryName}/><ReadField label="地区" value={c.region}/></dl></div>)}
        </section>:editing?<>
          <CustomerEditor key={editing.id} initial={editing} customers={[]} lookupVersion={version} desk={desk}
          initialSection={part}
          onDirty={setDirty} onBusy={setBusy} onSaved={c=>{
            const created=!editing.revision;
            const existing=c.id!==editing.id;
            if(!created&&!existing)setFlash([c.id]);
            complete(existing?"已打开现有档案":created?"客户档案已建立":"客户资料已保存");
            if(created||existing){setProfileTab(undefined);select(c.id,routeScope);}
          }}
          onCancel={()=>dismiss("cancel")} onConflict={reload}/></>:
          null}
      </DialogContent>
    </Dialog>
    {desk?.admin&&<>
      <RemovalDialog targets={removal} linked={linked} loading={documentsPending}
        dismiss={()=>{setRemoval([]);requestAnimationFrame(returnFocus);}} refresh={reload}
        complete={message=>{
          if(removal.some(target=>target.id===selected?.id))select(undefined,routeScope);
          setRemoval([]);setMulti(false);setMarked([]);setNotice(message);
          requestAnimationFrame(returnFocus);
        }}/>
      <RecycleDialog open={recycle} close={()=>{setRecycle(false);requestAnimationFrame(returnFocus);}}/>
    </>}
    <DiscardDialog open={Boolean(discard)} cancel={()=>setDiscard(null)} confirm={()=>discard&&dismiss(discard,true)}/>
  </div>;
}

export function mountCustomerDirectory(host: HTMLElement, options: DirectoryOptions) {
  const root = createRoot(host);
  let current: Omit<DirectoryProps,keyof DirectoryOptions | "active" | "createRequest"> =
    { id:null, requestedScope:"", documents:[], orders:null, documentsPending:false };
  let createRequest=0;
  return (active: boolean, id: string | null, documents: WorkDocument[], orders: WorkOrder[] | null = null,
    documentsPending = false, requestedScope = "", openCreate = false, contractsReady?: boolean,
    contracts?: WorkContract[] | null, quotesUnavailable?: boolean, orderStale?: boolean) => {
    if (active) {
      current = { id, requestedScope, documents, orders, documentsPending, contractsReady, contracts, quotesUnavailable, orderStale };
      if (openCreate) createRequest++;
    }
    root.render(<CustomerDirectory {...options} active={active} createRequest={createRequest} {...current}/>);
  };
}
