import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BookUser, CheckCheck, ChevronLeft, ChevronRight, FileSpreadsheet, Plus, Search, Trash2, X } from "lucide-react";
import { workspaceMotion } from "./workspace-motion";
import Button from "./arc/button/button";
import SegmentedControl from "./arc/segmented-control/segmented-control";
import SortableDataTable, { sortDataTableRows, type DataColumn, type SortState } from "./arc/sortable-data-table/sortable-data-table";
import FilterToolbar, { type FilterChip, type FilterField } from "./arc/filter-toolbar/filter-toolbar";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { CustomerMore, RecycleDialog, RemovalDialog, type RemoveTarget } from "./customer-recycle";
import { CustomerEditor } from "./customer-editor";
import { DiscardDialog, PreflightPanel } from "./customer-tools";
import { assignedStatus, defaultContact, directoryOptions, newCustomer, normalizedName, ownership, searchTerms, useCustomers,
  type Customer, type DirectoryOptions as Desk } from "./customers-api";
import { CustomerProfile, ReadField, type CustomerEntry, type WorkDocument, type WorkOrder } from "./customer-profile";
import "./customers.css";

type DirectoryOptions = {
  openInquiry: (c: Customer) => void; openQuote: (c: Customer | undefined, name?: string) => void;
  select: (id?: string) => void; ownerId: string; ownerName: string; directoryHref: string; canUseDirectory?: boolean;
};
type DirectoryProps = DirectoryOptions & {
  active: boolean; id: string | null; documents: WorkDocument[]; orders: WorkOrder[] | null; documentsPending: boolean;
};
const pageSize=30;
const values = (text:string[]) => Array.from(new Set(text.filter(Boolean))).sort((a,b)=>a.localeCompare(b,"zh-CN"));
function groupByCustomer<T extends {customerId?:string}>(records:T[]){
  const index=new Map<string,T[]>();
  for(const row of records)if(row.customerId){
    if(!index.has(row.customerId))index.set(row.customerId,[]);
    index.get(row.customerId)!.push(row);
  }
  return index;
}
function CustomerDirectory({ active, id, documents, orders, openInquiry, openQuote, select, ownerId, ownerName,
  documentsPending, canUseDirectory = true }: DirectoryProps) {
  const { items, error, loaded, reload } = useCustomers(active && canUseDirectory);
  const [desk,setDesk]=useState<Desk>();
  const [optionsError,setOptionsError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [scope,setScope]=useState("all");
  const [term,setTerm]=useState("");
  const [filters,setFilters]=useState<FilterChip[]>([]);
  const [page,setPage]=useState(0);
  const [editing,setEditing]=useState<Customer | null>(null);
  // A linked record can outlive the exit animation and unmount the dialog.
  const [profileTab,setProfileTab]=useState<{id:string; value:string}>();
  useEffect(()=>{setProfileTab(undefined);},[id,editing?.id]);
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
  const [sort,setSort]=useState<SortState>({key:"name",direction:"asc"});
  const table=useRef<HTMLDivElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const lastRow=useRef("");
  const opener=useRef<HTMLElement|null>(null);
  const open=Boolean(active&&(checking||editing||comparing||id));
  useEffect(()=>{
    if(!active || !canUseDirectory)return;
    let live=true;
    void directoryOptions().then(result=>{if(live){setDesk(result);setOptionsError(false);}})
      .catch(()=>{if(live){setDesk(undefined);setOptionsError(true);}});
    return ()=>{live=false;};
  },[active,canUseDirectory,attempt,items]);
  useEffect(()=>{
    if(active)return;
    setEditing(null);setChecking(false);setComparing(false);setDiscard(null);setDirty(false);setMarked([]);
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
  function resetPage(){setPage(0);setMarked([]);if(table.current)table.current.scrollTop=0;}
  function reset(){setScope("all");setTerm("");setFilters([]);resetPage();}
  const byOrder=useMemo(()=>groupByCustomer(orders??[]),[orders]);
  const {directory,byRecord}=useMemo(()=>{
    const assigned=groupByCustomer(documents);
    const hidden=new Set(desk?.hiddenSources);
    const unfiled=new Map<string,CustomerEntry>();
    for(const doc of documents){
      if(doc.customerId || !doc.customerName?.trim() || hidden.has(doc.key))continue;
      const key="unfiled:"+normalizedName(doc.customerName);
      if(!assigned.has(key))assigned.set(key,[]);
      assigned.get(key)!.push(doc);
      if(!unfiled.has(key))unfiled.set(key,{id:key,name:doc.customerName,code:"",ownerId:"",
        revision:0,alias:"",region:"",taxId:"",notes:"",status:"待建档",priority:false,contacts:[],addresses:[],unfiled:true});
    }
    return {directory:[...items,...unfiled.values()] as CustomerEntry[],byRecord:assigned};
  },[items,documents,desk?.hiddenSources]);
  const recordsFor=(c:CustomerEntry)=>byRecord.get(c.id)??[];
  const ordersFor=(c:CustomerEntry)=>c.unfiled||!orders?null:byOrder.get(c.id)??[];
  const owner=(c:Customer)=>!c.ownerId||c.poolTeam ? "" :
    c.ownerName || (c.ownerId===ownerId ? ownerName : desk?.people.find(p=>p.id===c.ownerId)?.name) || "";
  const selected=directory.find(c=>c.id===id);
  const options:FilterField[]=[
    {id:"status",label:"跟进状态",options:["跟进中","合作中","待建档"]},
    {id:"priority",label:"客户标记",options:["重点客户","普通客户"]},
    {id:"owner",label:"负责人",options:values(directory.map(owner))},
    {id:"ownership",label:"归属状态",options:["已分配","待核对","待分配","公海","认领审批中"]},
    {id:"category",label:"客户类别",options:values(directory.map(c=>c.category||""))},
    {id:"region",label:"地区",options:values(directory.map(c=>c.region))},
    {id:"contact",label:"联系资料",options:["已指定主联系人","未指定主联系人","暂无联系人"]},
    {id:"usage",label:"使用状态",options:["正常","已停用"]}
  ].filter(f=>f.options.length);
  const scopes=[
    {value:"all",label:"全部客户"},{value:"mine",label:"我负责的"},{value:"pool",label:"公海"},
    {value:"requests",label:desk?.admin?"待认领审批":desk?.supervisor?"认领审批":"我的申请"},
    {value:"unfiled",label:"待建档"},{value:"paused",label:"已停用"}];
  const needle=normalizedName(term);
  const subset=directory.filter(c=>{
    if(needle&&!searchTerms(c).some(s=>normalizedName(s||"").includes(needle))&&
      !normalizedName(owner(c)).includes(needle)&&!recordsFor(c).some(r=>normalizedName(r.code||"").includes(needle)))return false;
    return filters.every(f=>{
      if(f.id==="priority")return c.priority===(f.value==="重点客户");
      if(f.id==="usage")return Boolean(c.paused)===(f.value==="已停用");
      if(f.id==="ownership")return !c.unfiled && ownership(c)===f.value;
      if(f.id==="contact")return !c.poolTeam && (f.value==="暂无联系人"?!c.contacts.length:
        f.value==="已指定主联系人"?Boolean(defaultContact(c)):Boolean(c.contacts.length&&!defaultContact(c)));
      return f.value===(f.id==="owner"?owner(c):f.id==="category"?c.category:f.id==="region"?c.region:c.status);
    });
  });
  const inScope=(c:CustomerEntry,k:string)=>k==="all"|| (k==="paused"?c.paused:k==="unfiled"?c.unfiled:
    k==="pool"?Boolean(c.poolTeam&&!c.paused):k==="requests"?c.requested&&(c.mine||c.canReview||desk?.admin):
    !c.unfiled&&!c.paused&&c.ownerId===ownerId);
  const filtered=subset.filter(c=>inScope(c,scope)).map(c=>({
    ...c, ownerLabel:owner(c), useLabel:assignedStatus(c),
    contactLabel:c.poolTeam ? "" : defaultContact(c)?.name || c.contacts.filter(p=>!p.paused).map(p=>p.name).filter(Boolean).join("、")
  }));
  type Row=typeof filtered[number];
  const sorted=sortDataTableRows(filtered,sort);
  const pages=Math.max(1,Math.ceil(sorted.length/pageSize)), shownPage=Math.min(page,pages-1);
  const showing=sorted.slice(shownPage*pageSize,(shownPage+1)*pageSize);
  const picked=sorted.filter(c=>marked.includes(c.id));
  const here=new Set(showing.map(c=>c.id));
  function begin(c:Customer){
    lastRow.current=c.id;
    opener.current=null;
    setNotice("");
    select(c.id);
  }
  function openTool(trigger:HTMLElement){
    lastRow.current="";
    opener.current=trigger;
    setNotice("");
  }
  function dismiss(mode:"close"|"cancel",force=false){
    if(busy)return;
    if(dirty&&!force){setDiscard(mode);return;}
    setDiscard(null);setEditing(null);setChecking(false);setComparing(false);setDirty(false);
    if(id && mode==="close")select();
  }
  function complete(message:string){
    setNotice(message);setMarked([]);setEditing(null);setDirty(false);select();
  }
  function returnFocus(){
    const link=table.current?.querySelector<HTMLButtonElement>('[data-customer="'+CSS.escape(lastRow.current)+'"]');
    const target=link || (opener.current?.isConnected ? opener.current : search.current);
    target?.focus({preventScroll:true});
    if(link)workspaceMotion.highlight(link);
    opener.current=null;
  }
  function chip(c:Customer){
    return <span className="crm-state" data-tone={c.paused?"muted":c.pendingOwner?"blue":c.requested?"amber":c.poolTeam?"blue":c.status==="合作中"?"green":c.status==="待建档"?"amber":"violet"}>{assignedStatus(c)}</span>;
  }
  const columns: DataColumn<Row>[]=[
    {key:"name",label:"名称",width:"44%",render:(_,c)=>
      <button type="button" className="customer-row-name" data-customer={c.id} aria-haspopup="dialog"
        onClick={()=>begin(c)}><strong>{c.name}</strong></button>},
    {key:"useLabel",label:"状态",width:"18%",render:(_,c)=>chip(c)},
    {key:"contactLabel",label:"联系人",width:"19%",render:(_,c)=>c.contactLabel ?
      <span className="customer-contact-name">{c.contactLabel}</span> : null},
    {key:"ownerLabel",label:"负责人",width:"19%"}
  ];
  const limited=Boolean(term||filters.length||scope!=="all");
  const pendingCount=directory.length-items.length;
  const removeTargets=(rows:CustomerEntry[])=>setRemoval(rows.map(c=>({id:c.id,name:c.name,code:c.code,revision:c.revision,unfiled:c.unfiled,
    sources:c.unfiled?Array.from(new Set(recordsFor(c).map(doc=>doc.key))):undefined})));
  const linked=(key:string)=>Boolean(byRecord.get(key)?.length || byOrder.get(key)?.length);
  const canView=canUseDirectory&&loaded&&!error;
  const canCompare=multi&&picked.length>=2;
  const dialogTitle=checking?"导入预检":comparing?"客户核对":editing?(editing.revision?"编辑客户资料":"新建客户"):"客户档案";
  return <div className="customer-frame arc-workbench-theme">
    <header className="customer-page-head">
      <div className="crm-sections">
        <SegmentedControl variant="workbench" label="客户范围" value={scope}
          onValueChange={v=>{setScope(v);resetPage();}} options={scopes.map(o=>({...o,
            accessory:<span className="nodo-segment-count tabular">{subset.filter(c=>inScope(c,o.value)).length}</span>}))}/>
      </div>
      <div className="crm-buttons">
        {desk?.admin&&<Button type="button" size="sm" variant="secondary" onClick={e=>{openTool(e.currentTarget);setChecking(true);}}>
          <FileSpreadsheet size={15}/>导入预检</Button>}
        <Button type="button" size="sm" className="customer-primary" disabled={!canView}
          onClick={e=>{openTool(e.currentTarget);setEditing(newCustomer());}}><Plus size={16}/>新建客户</Button>
        {desk?.admin&&<CustomerMore choose={()=>setRecycle(true)}/>}
      </div>
    </header>
    <section className="customer-card customer-list" aria-label="客户目录">
      <div className="customer-list-tools crm-list-tools">
        <label className="customer-search"><Search size={16} aria-hidden="true"/>
          <input ref={search} type="search" aria-label="搜索客户" placeholder="搜索名称、编号、联系人或负责人" value={term}
            onChange={e=>{setTerm(e.target.value);resetPage();}} onKeyDown={e=>{if(e.key==="Escape"){setTerm("");resetPage();}}}/>
          {term&&<button type="button" aria-label="清空搜索" onClick={()=>{setTerm("");resetPage();}}><X size={14}/></button>}
        </label>
        <div className="crm-toolbar" data-empty={!filters.length}>
          <FilterToolbar label="客户筛选" filters={filters}
            onRemove={key=>{setFilters(v=>v.filter(f=>f.id!==key));resetPage();}}
            onClearAll={()=>{setFilters([]);resetPage();}}
            addFilter={{fields:options,label:"筛选",align:"end",onAdd:chip=>{
              setFilters(prev=>[...prev.filter(f=>f.id!==chip.id),chip]);resetPage();}}}/>
        </div>
        {multi&&<Button size="sm" variant="secondary" onClick={e=>{openTool(e.currentTarget);setComparing(true);}} disabled={!canCompare}>核对所选（{picked.length}）</Button>}
        {desk?.admin&&multi&&<Button size="sm" className="crm-remove-link" variant="secondary" disabled={!picked.length||documentsPending}
          onClick={()=>removeTargets(picked)}><Trash2 size={14}/>删除所选（{picked.length}）</Button>}
        <Button size="sm" variant="ghost" aria-pressed={multi} onClick={()=>{setMarked([]);setMulti(!multi);}}>
          <CheckCheck size={15}/>{multi?"完成选择":desk?.admin?"多选":"多选核对"}</Button>
      </div>
      {optionsError&&<p className="customer-error" role="alert">人员与操作权限加载失败。<button type="button" onClick={()=>setAttempt(n=>n+1)}>重新读取</button></p>}
      {error&&<p className="customer-error" role="alert">{error} <button type="button" onClick={()=>void reload()}>重试</button></p>}
      {canView&&showing.length>0?<div className="customer-table" ref={table} onClick={event=>{
        if(!multi&&event.target instanceof Element&&!event.target.closest("button, a, input, label")&&!window.getSelection()?.toString()){
          event.target.closest("tr")?.querySelector<HTMLButtonElement>("[data-customer]")?.click();
        }
      }}><SortableDataTable rows={showing} columns={columns} rowKey="id" caption="客户目录" defaultSort={sort}
        getSortLabel={(label,direction)=>label+(direction==="asc"?"，当前升序":direction==="desc"?"，当前降序":"，点击排序")}
        onSortChange={v=>{setSort(v);resetPage();}} selectable={multi} selectedKeys={marked.filter(k=>here.has(k))}
        onSelectionChange={keys=>setMarked(prev=>[...prev.filter(k=>!here.has(k)),...keys])}
        itemName={{one:"家客户",other:"家客户"}}/></div>:
        <div className="customer-empty" aria-busy={canUseDirectory&&!loaded&&!error}>
          <div className="customer-empty-icon"><BookUser size={25} strokeWidth={1.5}/></div>
          <h2>{!canUseDirectory?"当前账号无权查看客户档案":!loaded?error?"暂时无法读取客户":"正在读取客户…":
            limited?scope==="requests"&&!filters.length&&!term?"暂无认领申请":"没有匹配的客户":"暂无客户档案"}</h2>
          {loaded&&(limited?<Button size="sm" variant="secondary" onClick={reset}>清空条件，查看全部</Button>:
            <p>点击新建客户，也可以在询价时建档。</p>)}
        </div>}
      {canView&&<footer className="crm-list-footer">
        <span role="status" className="tabular">{limited?"符合条件 "+filtered.length+" 家，共 "+directory.length+" 家":pendingCount?"共 "+items.length+" 家客户 · "+pendingCount+" 条待建档":"共 "+directory.length+" 家客户"}</span>
        {multi && <span>{desk?.admin?"已选 "+picked.length+" 家，可跨页选择":"勾选本页至少两家进行核对"}</span>}
        {pages>1&&<div className="crm-page"><Button size="sm" variant="secondary" aria-label="上一页" disabled={!shownPage}
          onClick={()=>{setPage(shownPage-1);if(table.current)table.current.scrollTop=0;}}><ChevronLeft size={15}/></Button>
          {pages>4?<select aria-label="跳转客户页码" value={shownPage} onChange={event=>{
            setPage(Number(event.target.value));if(table.current)table.current.scrollTop=0;
          }}>{Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages}</option>)}</select>:<span>{shownPage+1} / {pages}</span>}
          <Button size="sm" variant="secondary" aria-label="下一页" disabled={shownPage+1===pages}
            onClick={()=>{setPage(shownPage+1);if(table.current)table.current.scrollTop=0;}}><ChevronRight size={15}/></Button></div>}
      </footer>}
    </section>
    {notice&&!open&&<div className="crm-toast" role="status"><CheckCheck size={16}/>{notice}</div>}
    <Dialog open={open} onOpenChange={next=>{if(!next)dismiss("close");}}>
      <DialogContent title={dialogTitle} closeLabel="关闭客户弹窗" className="crm-customer-dialog arc-workbench-theme"
        aria-describedby={undefined} data-view={checking?"preflight":comparing?"compare":editing?"edit":selected?.poolTeam?"pool":"profile"}
        onCloseAutoFocus={event=>{event.preventDefault();if(active&&search.current?.getClientRects().length)returnFocus();}}
        onInteractOutside={event=>{if(discard||busy)event.preventDefault();}}
        onEscapeKeyDown={event=>{if(discard||busy)event.preventDefault();}}>
        {notice&&<p role="status" className="crm-success"><CheckCheck size={15}/>{notice}</p>}
        {checking&&desk?.admin?<PreflightPanel/>:comparing?<section className="crm-compare">
          <p>已选 {picked.length} 家。仅核对现有资料，不合并档案。</p>
          {picked.map(c=><div key={c.id}><strong>{c.name}</strong>{chip(c)}
            <dl className="customer-facts"><ReadField label="客户编号" value={c.code}/><ReadField label="原客户编码" value={c.sourceCode}/>
              <ReadField label="客户类别" value={c.category}/><ReadField label="负责人" value={c.ownerLabel}/>
              <ReadField label="主联系人" value={c.poolTeam?"已隐藏":defaultContact(c)?.name}/><ReadField label="地区" value={c.region}/></dl></div>)}
        </section>:editing?<CustomerEditor key={editing.id} initial={editing} customers={items} desk={desk}
          onDirty={setDirty} onBusy={setBusy} onSaved={c=>{setDirty(false);setEditing(null);lastRow.current=c.id;select(c.id);
            setNotice(c.id===editing.id?"客户资料已保存":"已打开现有档案");}}
          onCancel={()=>dismiss("cancel")} onConflict={reload}/>:
          selected&&canView?<CustomerProfile key={selected.id} entry={selected} customers={directory} owner={owner(selected)}
            remove={desk?.admin?()=>removeTargets([selected]):undefined}
            tab={profileTab?.id===selected.id?profileTab.value:"overview"}
            onTabChange={value=>setProfileTab({id:selected.id,value})}
            documents={recordsFor(selected)} allDocuments={documents} orders={ordersFor(selected)} allOrders={orders}
            desk={desk} complete={complete} refresh={reload}
            select={select}
            openInquiry={selected.unfiled?undefined:()=>openInquiry(selected)}
            openQuote={()=>selected.unfiled?openQuote(undefined,selected.name):openQuote(selected)}
            edit={()=>{setNotice("");setEditing(selected.unfiled?newCustomer(selected.name):selected);}}/>:
          <div className="customer-detail-empty"><p role="status">{documentsPending||(!loaded&&!error)?"正在读取客户档案…":error||"未找到可访问的客户档案"}</p>
            <Button size="sm" variant="secondary" onClick={()=>dismiss("close")}>返回客户目录</Button></div>}
      </DialogContent>
    </Dialog>
    {desk?.admin&&<>
      <RemovalDialog targets={removal} linked={linked} loading={documentsPending} dismiss={()=>setRemoval([])} refresh={reload}
        complete={message=>{
          setRemoval([]);setMulti(false);setMarked([]);setNotice(message);
          if(id){lastRow.current="";select();}
          else search.current?.focus({preventScroll:true});
        }}/>
      <RecycleDialog open={recycle} close={()=>setRecycle(false)}/>
    </>}
    <DiscardDialog open={Boolean(discard)} cancel={()=>setDiscard(null)} confirm={()=>discard&&dismiss(discard,true)}/>
  </div>;
}

export function mountCustomerDirectory(host: HTMLElement, options: DirectoryOptions) {
  const root = createRoot(host);
  let current: { id: string | null; documents: WorkDocument[]; orders: WorkOrder[] | null; documentsPending: boolean } = { id:null, documents:[], orders:null, documentsPending:false };
  return (active: boolean, id: string | null, documents: WorkDocument[], orders: WorkOrder[] | null = null, documentsPending = false) => {
    if (active) current = { id, documents, orders, documentsPending };
    root.render(<CustomerDirectory {...options} active={active} {...current}/>);
  };
}
