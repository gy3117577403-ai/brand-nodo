import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowDown, ArrowLeft, ArrowUp, BookUser, CalendarClock, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, Plus, RefreshCw, Search, Star, Trash2, X } from "lucide-react";
import Button from "./arc/button/button";
import { sortDataTableRows, type SortState } from "./arc/sortable-data-table/sortable-data-table";
import FilterToolbar, { type FilterChip, type FilterField } from "./arc/filter-toolbar/filter-toolbar";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { RecycleDialog, RemovalDialog, type RemoveTarget } from "./customer-recycle";
import { CustomerEditor } from "./customer-editor";
import { CustomerActions, DiscardDialog, PreflightPanel, type CustomerCommand } from "./customer-tools";
import { assignedStatus, customerNextFollowup, defaultContact, directoryOptions, followupDates, newCustomer, normalizedName, searchTerms, useCustomers,
  type Customer, type DirectoryOptions as Desk } from "./customers-api";
import { CustomerProfile, ReadField, type CustomerEntry, type WorkDocument, type WorkOrder, type WorkContract } from "./customer-profile";
import { beijingQuoteDayKey } from "./recent-quote-data";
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
const defaultSort: SortState = {key:"name",direction:"asc"};
const values = (text:string[]) => Array.from(new Set(text.filter(Boolean))).sort((a,b)=>a.localeCompare(b,"zh-CN"));
function groupByCustomer<T extends {customerId?:string}>(records:T[]){
  const index=new Map<string,T[]>();
  for(const row of records)if(row.customerId){
    if(!index.has(row.customerId))index.set(row.customerId,[]);
    index.get(row.customerId)!.push(row);
  }
  return index;
}
const searchKey=(value:string)=>normalizedName(value).replace(/[\s()（）-]+/g,"");
const periods=[["","待跟进"],["today","今日"],["late","已逾期"],["week","未来七天"]];
const headings=[["name","客户名称"],["useLabel","客户状态"],["contactLabel","联系人"],["ownerLabel","负责人"]];
const followPeriod=(day:string,today:string,until:string)=>!day?"":day<today?"late":day===today?"today":day<=until?"week":"";
function readPrefs(key:string) {
  try {
    const stored=JSON.parse(localStorage.getItem(key)||"{}");
    return {scope:typeof stored.scope==="string"?stored.scope:"",recent:Array.isArray(stored.recent)?
      stored.recent.filter((v:unknown):v is string=>typeof v==="string").slice(0,8) as string[]:[]};
  }catch{return {scope:"",recent:[] as string[]};}
}
function CustomerDirectory({ active, id, requestedScope, documents, orders, openQuote, select, ownerId, ownerName,
  documentsPending, contractsReady, contracts, quotesUnavailable, orderStale, canUseDirectory = true, directoryHref, createRequest }: DirectoryProps) {
  const { items, error, loaded, reload } = useCustomers(active && canUseDirectory);
  const [desk,setDesk]=useState<Desk>();
  const [optionsError,setOptionsError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [term,setTerm]=useState("");
  const [filters,setFilters]=useState<FilterChip[]>([]);
  const [period,setPeriod]=useState("");
  const [now,setNow]=useState(Date.now);
  const [page,setPage]=useState(0);
  const [editing,setEditing]=useState<Customer | null>(null);
  const [part,setPart]=useState("base");
  const [profileTab,setProfileTab]=useState<{id:string; value:string; quick?:boolean}>();
  const [checking,setChecking]=useState(false);
  const [recycle,setRecycle]=useState(false);
  const [removal,setRemoval]=useState<RemoveTarget[]>([]);
  const [multi,setMulti]=useState(false);
  const [marked,setMarked]=useState<string[]>([]);
  const [comparing,setComparing]=useState(false);
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [discard,setDiscard]=useState<"cancel"|"close"|null>(null);
  const [notice,setNotice]=useState("");
  const [sort,setSort]=useState(defaultSort);
  const table=useRef<HTMLDivElement>(null);
  const scroll=useRef({top:0,left:0});
  const search=useRef<HTMLInputElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  const handledCreate=useRef(0);
  const prefKey="nodo:customer-list:v2:"+ownerId;
  const [prefs,setPrefs]=useState(()=>readPrefs(prefKey));
  const open=Boolean(active&&(checking||editing||comparing));
  useEffect(()=>{
    if(!active || !canUseDirectory)return;
    let live=true;
    void directoryOptions().then(result=>{if(live){setDesk(result);setOptionsError(false);}})
      .catch(()=>{if(live){setDesk(undefined);setOptionsError(true);}});
    return ()=>{live=false;};
  },[active,canUseDirectory,attempt,items]);
  useEffect(()=>{
    if(active){
      setNow(Date.now());
      const tick=setInterval(()=>setNow(Date.now()),60000);
      return ()=>clearInterval(tick);
    }
    setEditing(null);setChecking(false);setComparing(false);setDiscard(null);setDirty(false);setMarked([]);setMulti(false);
    setRecycle(false);setRemoval([]);
  },[active]);
  useEffect(()=>{
    if(!dirty)return;
    function protect(e:BeforeUnloadEvent){e.preventDefault();e.returnValue=true;}
    window.addEventListener("beforeunload",protect);return ()=>window.removeEventListener("beforeunload",protect);
  },[dirty]);
  useEffect(()=>{
    if(!notice)return;
    const timer=setTimeout(()=>setNotice(""),3200);return ()=>clearTimeout(timer);
  },[notice]);
  function top(){scroll.current={top:0,left:0};table.current?.scrollTo(0,0);}
  function resetPage(){setPage(0);setMarked([]);top();}
  function reset(){setTerm("");setFilters([]);setPeriod("");resetPage();}
  const byOrder=useMemo(()=>groupByCustomer(orders??[]),[orders]);
  const byContract=useMemo(()=>groupByCustomer(contracts??[]),[contracts]);
  const {directory,byRecord}=useMemo(()=>{
    const assigned=groupByCustomer(documents);
    const hidden=new Set(desk?.hiddenSources);
    const unfiled=new Map<string,CustomerEntry>();
    for(const doc of documents){
      if(!desk||doc.customerId || !doc.customerName?.trim() || hidden.has(doc.key))continue;
      const key="unfiled:"+normalizedName(doc.customerName);
      if(!assigned.has(key))assigned.set(key,[]);
      assigned.get(key)!.push(doc);
      if(!unfiled.has(key))unfiled.set(key,{id:key,name:doc.customerName,code:"",ownerId:"",
        revision:0,alias:"",region:"",taxId:"",notes:"",status:"待建档",priority:false,contacts:[],addresses:[],unfiled:true});
    }
    return {directory:[...items,...unfiled.values()] as CustomerEntry[],byRecord:assigned};
  },[items,documents,desk]);
  const byId=useMemo(()=>new Map(directory.map(c=>[c.id,c])),[directory]);
  const today=beijingQuoteDayKey(now),until=beijingQuoteDayKey(now+7*86400000);
  const rows=useMemo(()=>{
    const owners=new Map(desk?.people.map(p=>[p.id,p.name]));
    return directory.map(c=>{
      const ownerLabel=c.poolTeam||!c.ownerId?"":c.ownerName||(c.ownerId===ownerId?ownerName:owners.get(c.ownerId))||"";
      const docs=c.poolTeam?[]:byRecord.get(c.id)??[];
      const deals=c.poolTeam?[]:byOrder.get(c.id)??[];
      const agreements=c.poolTeam?[]:byContract.get(c.id)??[];
      const contact=defaultContact(c)??c.contacts.find(p=>!p.paused&&p.name);
      const terms=[...searchTerms(c),ownerLabel,...docs.map(r=>r.code),...agreements.map(a=>a.id),
        ...deals.flatMap(o=>[o.id,o.contractNumber,...(o.work?.entries??[]).filter(r=>!r.reversal).map(r=>r.number)])];
      const next=customerNextFollowup(c,followupDates(docs));
      return { ...c, ownerLabel, contactLabel:c.poolTeam?"":contact?.name||"", useLabel:assignedStatus(c),
        terms:terms.filter(Boolean).map(s=>searchKey(s!)),next,period:followPeriod(next,today,until) };
    });
  },[directory,desk,byRecord,byOrder,byContract,ownerId,ownerName,today,until]);
  const options:FilterField[]=useMemo(()=>[
    {id:"category",label:"客户类别",options:values(rows.map(c=>c.category||""))},
    {id:"region",label:"所在地区",options:values(rows.map(c=>c.region))},
    {id:"status",label:"跟进状态",options:values(rows.map(c=>c.status))},
    {id:"owner",label:"负责人",options:values(rows.map(c=>c.ownerLabel))},
    {id:"priority",label:"重点客户",options:["重点客户","普通客户"]},
    {id:"contact",label:"联系人",options:["已有主联系人","未设主联系人","暂无联系人"]}
  ].filter(f=>f.options.length),[rows]);
  const scopes=[
    {value:"all",label:"全部客户"},{value:"mine",label:"我的客户"},{value:"pending",label:"待分配"},
    {value:"pool",label:"公海"},{value:"unfiled",label:"待建档"},
    {value:"recent",label:"最近访问"},{value:"requests",label:desk?.admin?"认领申请":desk?.supervisor?"认领审批":"我的申请"},
    {value:"paused",label:"已停用"}];
  const scope=(scopes.find(s=>s.value===requestedScope)||scopes.find(s=>s.value===prefs.scope))?.value
    ?? (desk&&!desk.admin&&!desk.supervisor?"mine":"all");
  const me=desk?.me||ownerId;
  const inScope=(c:CustomerEntry,k:string)=>k==="all" || (k==="paused"?c.paused:k==="unfiled"?c.unfiled:
    k==="pending"?c.pendingOwner&&!c.paused:k==="recent"?prefs.recent.includes(c.id):
    k==="pool"?Boolean(c.poolTeam&&!c.paused):k==="requests"?c.requested&&(c.mine||c.canReview||desk?.admin):
    !!me&&!c.unfiled&&!c.paused&&!c.pendingOwner&&!c.poolTeam&&c.ownerId===me);
  const needle=searchKey(term);
  const records=rows.filter(c=>inScope(c,scope));
  const matches=records.filter(c=>{
    if(needle&&!c.terms.some(s=>s.includes(needle)))return false;
    return filters.every(f=>{
      if(f.id==="priority")return c.priority===(f.value==="重点客户");
      if(f.id==="contact")return !c.poolTeam && (f.value==="暂无联系人"?!c.contacts.some(p=>!p.paused):
        f.value==="已有主联系人"?Boolean(defaultContact(c)):Boolean(c.contacts.some(p=>!p.paused)&&!defaultContact(c)));
      return f.value===(f.id==="owner"?c.ownerLabel:f.id==="category"?c.category:f.id==="region"?c.region:c.status);
    });
  });
  const filtered=matches.filter(c=>!period||c.period===period);
  const sorted=scope==="recent"&&sort===defaultSort ? filtered.sort((x,y)=>prefs.recent.indexOf(x.id)-prefs.recent.indexOf(y.id))
    :sortDataTableRows(filtered,sort);
  const pages=Math.max(1,Math.ceil(sorted.length/pageSize)), shownPage=Math.min(page,pages-1);
  const showing=sorted.slice(shownPage*pageSize,(shownPage+1)*pageSize);
  const picked=sorted.filter(c=>marked.includes(c.id));
  const selected=id?byId.get(id):undefined;
  const canView=canUseDirectory&&loaded&&!error;
  const ready=!!(canView&&(desk||optionsError));
  const recentId=active&&canView&&selected&&!selected.unfiled?selected.id:undefined;
  useEffect(()=>{
    if(!recentId)return;
    setPrefs(prev=>prev.recent[0]===recentId?prev:{...prev,recent:[recentId,...prev.recent.filter(k=>k!==recentId)].slice(0,8)});
  },[recentId]);
  useEffect(()=>{
    if(ownerId)try{localStorage.setItem(prefKey,JSON.stringify(prefs));}catch{ /* private window */ }
  },[prefKey,ownerId,prefs]);
  useLayoutEffect(()=>{
    if(active&&!id&&table.current)table.current.scrollTo(scroll.current.left,scroll.current.top);
  },[active,id,ready,showing.length]);
  function begin(c:CustomerEntry,value="overview",quick=false){
    setProfileTab({id:c.id,value,quick});setNotice("");setMulti(false);setMarked([]);
    select(c.id,scope);
  }
  function changeScope(next:string){
    if(!next||next===scope)return;
    resetPage();setProfileTab(undefined);setPrefs(old=>({...old,scope:next}));select(undefined,next);
  }
  function openTool(trigger?:HTMLElement){
    opener.current=trigger||document.activeElement as HTMLElement;
    setNotice("");
  }
  function edit(c?:CustomerEntry,section="base"){
    if(c&&!c.unfiled&&(!c.canEdit||c.paused||c.poolTeam))return;
    openTool();setPart(section);setEditing(!c||c.unfiled?newCustomer(c?.name):c);
  }
  function dismiss(mode:"close"|"cancel",force=false){
    if(busy)return;
    if(dirty&&!force){setDiscard(mode);return;}
    setDiscard(null);setEditing(null);setChecking(false);setComparing(false);setDirty(false);
  }
  function complete(message:string){setNotice(message);setMarked([]);setEditing(null);setDirty(false);}
  function returnFocus(){
    (opener.current?.isConnected?opener.current:search.current)?.focus({preventScroll:true});
    opener.current=null;
  }
  function chip(c:Customer){
    return <span className="crm-state" data-tone={c.paused?"muted":c.pendingOwner?"blue":c.requested?"amber":c.poolTeam?"blue":c.status==="合作中"?"green":c.status==="待建档"?"amber":"violet"}>{assignedStatus(c)}</span>;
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
  const eligible=(c:CustomerEntry)=>!c.unfiled&&!c.poolTeam&&!c.paused&&(c.pendingOwner?c.canAssignPending:c.canEdit);
  function menu(c:CustomerEntry,detail=false) {
    const commands:CustomerCommand[]=[];
    if(!detail) {
      commands.push({label:c.unfiled?"查看历史":"查看客户",run:()=>begin(c,c.unfiled?"business":"overview")});
      if(eligible(c))commands.push({label:"发起报价",run:()=>openQuote(c)});
      if(c.canEdit&&c.retention&&!c.pendingOwner&&!c.paused&&!c.poolTeam)
        commands.push({label:"记录跟进",run:()=>begin(c,"communication",true)});
    }
    if(!c.poolTeam&&!c.paused&&(c.unfiled||c.canEdit)&&!(detail&&c.unfiled))
      commands.push({label:c.unfiled?"建立档案":c.pendingOwner?"补充资料":"编辑资料",run:()=>edit(c)});
    if(!c.poolTeam&&!c.unfiled){
      if(!detail)commands.push({label:"业务往来",run:()=>begin(c,"business")});
      commands.push({label:"经营分析",run:()=>begin(c,"compare")},{label:"变更历史",run:()=>begin(c,"changes")});
    }
    return <CustomerActions customer={c} desk={desk} complete={complete} refresh={reload} commands={commands}
      remove={desk?.admin?()=>removeTargets([c]):undefined}/>;
  }
  const limited=Boolean(term||filters.length||period);
  const dialogTitle=checking?"导入预检":comparing?"客户核对":editing?.revision?"编辑客户资料":"新建客户";
  const here=showing.map(c=>c.id);
  const listClass="customer-frame arc-workbench-theme";
  return <div className={listClass+(id?" hub-detail":" hub-list")}>
    {optionsError&&<p className="customer-error" role="alert">人员与操作权限加载失败。<button type="button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></p>}
    {id?<><div className="hub-back"><button onClick={()=>{setProfileTab(undefined);select(undefined,scope);}}><ArrowLeft size={16}/>返回客户列表</button></div>
      {selected&&canView?<CustomerProfile key={selected.id} entry={selected} customers={directory}
        boardOwner={me} owner={rows.find(c=>c.id===id)?.ownerLabel||""} menu={menu(selected,true)}
        quote={eligible(selected)?()=>openQuote(selected):undefined}
        edit={!selected.poolTeam&&!selected.paused&&(selected.unfiled||selected.canEdit)?section=>edit(selected,section):undefined}
        quick={profileTab?.id===id&&profileTab.quick}
        tab={profileTab?.id===id?profileTab.value:selected.unfiled?"business":"overview"}
        onTabChange={value=>setProfileTab({id,value})}
        contractsReady={contractsReady} contracts={contracts?byContract.get(id)??[]:contracts}
        documentsPending={documentsPending} quotesUnavailable={quotesUnavailable} orderStale={orderStale}
        documents={byRecord.get(id)??[]} allDocuments={documents} orders={selected.unfiled||!orders?null:byOrder.get(id)??[]} allOrders={orders}
        desk={desk} complete={complete} select={key=>{const c=directory.find(r=>r.id===key);if(c)begin(c);}}/>:
        <section className="customer-card customer-detail-empty" role="status">
          {!canUseDirectory?"当前账号无权查看客户档案":error||(!ready||documentsPending?"正在读取客户档案…":"未找到可访问的客户档案")}
          {error&&<button onClick={()=>void reload()}>重试</button>}
        </section>}
    </>:<>
      <header className="hub-list-head">
        <h1>客户管理</h1>
        <label className="hub-search"><Search size={16} aria-hidden="true"/>
          <input ref={search} type="search" aria-label="搜索客户" placeholder="客户名称、编号、联系人、电话或单号" value={term}
            onChange={e=>{setTerm(e.target.value);resetPage();}} onKeyDown={e=>{if(e.key==="Escape"&&term){setTerm("");resetPage();}}}/>
          {term&&<button type="button" aria-label="清空搜索" onClick={()=>{setTerm("");resetPage();search.current?.focus();}}><X size={14}/></button>}
        </label>
        <button className="hub-button hub-primary" disabled={!canView} onClick={()=>edit()}><Plus size={16}/>新建客户</button>
      </header>
      <section className="customer-card hub-directory" aria-label="客户目录">
        <div className="hub-toolbar">
          <nav className="hub-scopes" aria-label="客户范围">
            {scopes.slice(0,5).map(s=><button key={s.value} aria-pressed={s.value===scope} onClick={()=>changeScope(s.value)}>
              {s.label}{ready&&<span>{rows.filter(c=>inScope(c,s.value)).length}</span>}</button>)}
            <Menu.Root modal={false}><Menu.Trigger className="hub-button" aria-pressed={scopes.slice(5).some(s=>s.value===scope)}>
              {scopes.slice(5).find(s=>s.value===scope)?.label||"更多"}<ChevronDown size={14}/></Menu.Trigger>
              <Menu.Portal><Menu.Content className="hub-menu arc-workbench-theme" sideOffset={6} align="start" collisionPadding={10}>
                {scopes.slice(5).map(s=><Menu.Item key={s.value} onSelect={()=>changeScope(s.value)}>
                  {s.label}<span>{rows.filter(c=>inScope(c,s.value)).length}</span></Menu.Item>)}
                <Menu.Separator/>
                <Menu.Item onSelect={()=>{setMarked([]);setMulti(!multi);}}>{multi?"退出多选":"多选核对"}</Menu.Item>
                {desk?.admin&&<>
                  <Menu.Item onSelect={()=>{openTool();setChecking(true);}}>导入预检</Menu.Item>
                  <Menu.Item onSelect={()=>{openTool();setRecycle(true);}}>回收站</Menu.Item>
                </>}
              </Menu.Content></Menu.Portal>
            </Menu.Root>
          </nav>
          <div className="hub-tools">
            <Menu.Root modal={false}><Menu.Trigger className="hub-button" aria-pressed={!!period}>
              <CalendarClock size={15}/>{periods.find(p=>p[0]===period)?.[1]}<ChevronDown size={13}/></Menu.Trigger>
              <Menu.Portal><Menu.Content className="hub-menu arc-workbench-theme" sideOffset={5} align="end">
                {periods.slice(1).map(([key,label])=><Menu.Item key={key} onSelect={()=>{setPeriod(key);resetPage();}}>
                  {label}<span>{matches.filter(c=>c.period===key).length}</span></Menu.Item>)}
                {period&&<Menu.Item onSelect={()=>{setPeriod("");resetPage();}}>清除时间限制</Menu.Item>}
              </Menu.Content></Menu.Portal>
            </Menu.Root>
            <div className="crm-toolbar" data-empty={!filters.length}>
              <FilterToolbar label="客户筛选" filters={filters}
                onRemove={key=>{setFilters(v=>v.filter(f=>f.id!==key));resetPage();}}
                onClearAll={()=>{setFilters([]);resetPage();}}
                addFilter={{fields:options,label:"筛选",align:"end",onAdd:chip=>{
                  setFilters(prev=>[...prev.filter(f=>f.id!==chip.id),chip]);resetPage();}}}/>
            </div>
            <button className="hub-icon" onClick={()=>void reload()} title="刷新客户" aria-label="刷新客户" disabled={!canUseDirectory}><RefreshCw size={15}/></button>
          </div>
        </div>
        {multi&&<div className="hub-selection">
          <Button size="sm" variant="secondary" disabled={picked.length<2} onClick={e=>{openTool(e.currentTarget);setComparing(true);}}>核对所选（{picked.length}）</Button>
          {desk?.admin&&<Button size="sm" className="crm-remove-link" variant="secondary" disabled={!picked.length||documentsPending}
            onClick={()=>removeTargets(picked)}><Trash2 size={14}/>删除所选</Button>}
          <button className="hub-button" onClick={()=>{setMulti(false);setMarked([]);}}>退出多选</button>
        </div>}
        {(quotesUnavailable||contracts===null)&&<p className="hub-warning">部分单据暂时无法读取，按单号搜索的结果可能不完整。</p>}
        {ready&&showing.length?<div className="hub-table" ref={table}
          onScroll={e=>{scroll.current={top:e.currentTarget.scrollTop,left:e.currentTarget.scrollLeft};}}>
          <table aria-label="客户列表" data-workbench-table-managed="">
            <thead><tr>{multi&&<th className="hub-check"><input type="checkbox" aria-label="全选本页"
              checked={here.every(k=>marked.includes(k))} ref={el=>{if(el)el.indeterminate=here.some(k=>marked.includes(k))&&!here.every(k=>marked.includes(k));}}
              onChange={e=>setMarked(e.target.checked?[...new Set([...marked,...here])]:marked.filter(k=>!here.includes(k)))}/></th>}
              {headings.map(([key,label])=><th key={key} scope="col" aria-sort={sort.key!==key?"none":sort.direction==="asc"?"ascending":"descending"}>
                <button onClick={()=>{setSort({key,direction:sort.key===key&&sort.direction==="asc"?"desc":"asc"});resetPage();}}>{label}
                  {sort.key===key&&(sort.direction==="asc"?<ArrowUp size={14}/>:<ArrowDown size={14}/>)}</button></th>)}
              <th className="hub-last" scope="col">操作</th></tr></thead>
            <tbody>{showing.map(c=>{
              const href=new URL(directoryHref,location.href);
              href.searchParams.set("customer",c.id);
              href.searchParams.set("customerScope",scope);
              const data=byId.get(c.id)!;
              return <tr key={c.id} data-marked={multi&&marked.includes(c.id)} onClick={event=>{
                if(multi||event.defaultPrevented||!(event.target instanceof Element)||!event.currentTarget.contains(event.target)||
                  event.target.closest("a,button,input,label")||window.getSelection()?.toString())return;
                begin(data);
              }}>
                {multi&&<td className="hub-check"><input type="checkbox" aria-label={"选择 "+c.name} checked={marked.includes(c.id)}
                  onChange={e=>setMarked(e.target.checked?[...marked,c.id]:marked.filter(k=>k!==c.id))}/></td>}
                <td className="hub-name"><a href={href.href} title={c.name} onClick={e=>{
                  if(e.button||e.ctrlKey||e.shiftKey||e.metaKey||e.altKey)return;
                  e.preventDefault();begin(data);
                }}>{c.priority&&<Star size={14} fill="currentColor" aria-label="重点客户"/>}<span>{c.name}</span></a>
                  {c.next&&(period||c.period==="late"||c.period==="today")&&<small data-overdue={c.period==="late"}>
                    {c.period==="late"?"跟进逾期 · "+c.next:c.period==="today"?"今日跟进":c.next+" 跟进"}</small>}</td>
                <td>{chip(c)}</td>
                <td>{c.poolTeam?"已隐藏":c.contactLabel||"—"}</td>
                <td>{c.ownerLabel||"—"}</td>
                <td className="hub-last">{menu(data)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>:<div className="customer-empty" aria-busy={canUseDirectory&&!ready&&!error}>
          <BookUser size={26} strokeWidth={1.5}/>
          <h2>{!canUseDirectory?"当前账号无权查看客户档案":error||(!ready||scope==="unfiled"&&documentsPending?"正在读取客户…":
            limited?"没有匹配的客户":scope==="recent"?"暂无最近访问":"此范围暂无客户")}</h2>
          {error&&<Button size="sm" variant="secondary" onClick={()=>void reload()}>重试</Button>}
          {ready&&limited&&<Button size="sm" variant="secondary" onClick={reset}>清空搜索和筛选</Button>}
          {ready&&scope!=="all"&&<button className="hub-button" onClick={()=>changeScope("all")}>查看全部客户</button>}
        </div>}
        {ready&&<footer className="crm-list-footer">
          <span role="status" className="tabular">{limited?"符合条件 "+sorted.length+" 家，共 "+records.length+" 家":"共 "+records.length+" 家客户"}</span>
          {pages>1&&<div className="crm-page"><Button size="sm" variant="secondary" aria-label="上一页" disabled={!shownPage}
            onClick={()=>{setPage(shownPage-1);top();}}><ChevronLeft size={15}/></Button>
            <select aria-label="跳转客户页码" value={shownPage} onChange={e=>{setPage(Number(e.target.value));top();}}>
              {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages}</option>)}</select>
            <Button size="sm" variant="secondary" aria-label="下一页" disabled={shownPage+1===pages}
              onClick={()=>{setPage(shownPage+1);top();}}><ChevronRight size={15}/></Button></div>}
        </footer>}
      </section>
    </>}
    {notice&&!open&&<div className="crm-toast" role="status"><CheckCheck size={16}/>{notice}</div>}
    <Dialog open={open} onOpenChange={next=>{if(!next)dismiss("close");}}>
      <DialogContent title={dialogTitle} closeLabel="关闭客户弹窗" className="crm-customer-dialog arc-workbench-theme"
        aria-describedby={undefined} data-view={checking?"preflight":comparing?"compare":"edit"}
        onCloseAutoFocus={event=>{event.preventDefault();if(active)returnFocus();}}
        onInteractOutside={event=>{if(discard||busy)event.preventDefault();}}
        onEscapeKeyDown={event=>{if(discard||busy)event.preventDefault();}}>
        {notice&&<p role="status" className="crm-success"><CheckCheck size={15}/>{notice}</p>}
        {checking&&desk?.admin?<PreflightPanel/>:comparing?<section className="crm-compare">
          <p>已选 {picked.length} 家。仅核对现有资料，不合并档案。</p>
          {picked.map(c=><div key={c.id}><strong>{c.name}</strong>{chip(c)}
            <dl className="customer-facts"><ReadField label="客户 ID" value={c.code}/>{c.sourceCode && <ReadField label="原客户编码" value={c.sourceCode}/>}
              <ReadField label="客户类别" value={c.category}/><ReadField label="负责人" value={c.ownerLabel}/>
              <ReadField label="主联系人" value={c.poolTeam?"已隐藏":defaultContact(c)?.name}/><ReadField label="地区" value={c.region}/></dl></div>)}
        </section>:editing?<CustomerEditor key={editing.id} initial={editing} customers={items} desk={desk}
          initialSection={part}
          onDirty={setDirty} onBusy={setBusy} onSaved={c=>{
            const created=!editing.revision;
            const existing=c.id!==editing.id;
            complete(existing?"已打开现有档案":created?"客户档案已建立":"客户资料已保存");
            if(created||existing){setProfileTab(undefined);select(c.id,scope);}
          }}
          onCancel={()=>dismiss("cancel")} onConflict={reload}/>:
          null}
      </DialogContent>
    </Dialog>
    {desk?.admin&&<>
      <RemovalDialog targets={removal} linked={linked} loading={documentsPending}
        dismiss={()=>{setRemoval([]);requestAnimationFrame(returnFocus);}} refresh={reload}
        complete={message=>{
          if(removal.some(target=>target.id===selected?.id))select(undefined,scope);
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
