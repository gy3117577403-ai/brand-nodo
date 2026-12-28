import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Popover from "@radix-ui/react-popover";
import { BookUser, Check, CheckCheck, ChevronLeft, ChevronRight, FileSpreadsheet, Funnel, List, Pencil, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import Button from "./arc/button/button";
import SortableDataTable, { sortDataTableRows, type DataColumn, type SortState } from "./arc/sortable-data-table/sortable-data-table";
import FilterToolbar, { type FilterChip, type FilterField } from "./arc/filter-toolbar/filter-toolbar";
import { Dialog, DialogContent } from "./arc/dialog/dialog";
import { CustomerAction, RecycleDialog, RemovalDialog, type RemoveTarget } from "./customer-recycle";
import { CustomerEditor } from "./customer-editor";
import { DiscardDialog, PreflightPanel } from "./customer-tools";
import { assignedStatus, defaultContact, directoryOptions, newCustomer, normalizedName, ownership, searchTerms, useCustomers,
  type Customer, type DirectoryOptions as Desk } from "./customers-api";
import { CustomerProfile, ReadField, type CustomerEntry, type WorkDocument, type WorkOrder } from "./customer-profile";
import "./customers.css";

type DirectoryOptions = {
  showCreateActions?: boolean;
  openQuote: (c: Customer | undefined, name?: string) => void;
  select: (id?: string, scope?: string) => void; ownerId: string; ownerName: string; directoryHref: string; canUseDirectory?: boolean;
};
type DirectoryProps = DirectoryOptions & {
  active: boolean; createRequest: number; id: string | null; requestedScope: string; documents: WorkDocument[]; orders: WorkOrder[] | null; documentsPending: boolean; contractsReady?: boolean;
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
function CustomerDirectory({ active, id, requestedScope, documents, orders, openQuote, select, ownerId, ownerName,
  documentsPending, contractsReady, canUseDirectory = true, showCreateActions = true, directoryHref, createRequest }: DirectoryProps) {
  const { items, error, loaded, reload } = useCustomers(active && canUseDirectory);
  const [desk,setDesk]=useState<Desk>();
  const [optionsError,setOptionsError]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [pickerOpen,setPickerOpen]=useState(false);
  const [term,setTerm]=useState("");
  const [filters,setFilters]=useState<FilterChip[]>([]);
  const [page,setPage]=useState(0);
  const [editing,setEditing]=useState<Customer | null>(null);
  const [tagHost,setTagHost]=useState<HTMLSpanElement|null>(null);
  const [profileTab,setProfileTab]=useState<{id:string; value:string}>();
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
  const search=useRef<HTMLInputElement>(null);
  const picker=useRef<HTMLButtonElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  const handledCreate=useRef(0);
  const open=Boolean(active&&(checking||editing||comparing));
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
    setRecycle(false);setRemoval([]);setPickerOpen(false);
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
  function reset(){setTerm("");setFilters([]);resetPage();}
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
    {value:"all",label:"全部客户"},{value:"mine",label:"私海"},{value:"pool",label:"公海"},
    {value:"requests",label:desk?.admin?"待认领审批":desk?.supervisor?"认领审批":"我的申请"},
    {value:"unfiled",label:"待建档"},{value:"paused",label:"已停用"}];
  const scope=scopes.some(option=>option.value===requestedScope) ? requestedScope : "all";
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
  const scoped=directory.filter(c=>inScope(c,scope)).map(c=>({
    ...c, ownerLabel:owner(c), useLabel:assignedStatus(c),
    contactLabel:c.poolTeam ? "" : defaultContact(c)?.name || c.contacts.filter(p=>!p.paused).map(p=>p.name).filter(Boolean).join("、")
  }));
  type Row=typeof scoped[number];
  const records=sortDataTableRows(scoped,sort);
  const selected=id ? records.find(c=>c.id===id) :
    records.find(c=>!c.unfiled&&!c.paused) ?? records[0];
  const position=records.findIndex(c=>c.id===selected?.id);
  const matching=new Set(subset.map(c=>c.id));
  const sorted=records.filter(c=>matching.has(c.id));
  const pages=Math.max(1,Math.ceil(sorted.length/pageSize)), shownPage=Math.min(page,pages-1);
  const showing=sorted.slice(shownPage*pageSize,(shownPage+1)*pageSize);
  const picked=sorted.filter(c=>marked.includes(c.id));
  const here=new Set(showing.map(c=>c.id));
  function begin(c:Customer){
    setTerm("");
    resetPage();
    setPickerOpen(false);
    setProfileTab(undefined);
    setNotice("");
    select(c.id,scope);
  }
  function changeScope(next:string){
    if (!next || next===scope) return;
    resetPage();
    setPickerOpen(false);
    setProfileTab(undefined);
    select(selected&&inScope(selected,next)?selected.id:undefined,next);
  }
  function refreshDirectory(){
    reset();
    setSort(defaultSort);
    setMulti(false);
    setPickerOpen(false);
    setProfileTab(undefined);
    setNotice("");
    select();
    void reload();
  }
  function openTool(trigger:HTMLElement){
    opener.current=pickerOpen ? picker.current : trigger;
    setPickerOpen(false);
    setNotice("");
  }
  function dismiss(mode:"close"|"cancel",force=false){
    if(busy)return;
    if(dirty&&!force){setDiscard(mode);return;}
    setDiscard(null);setEditing(null);setChecking(false);setComparing(false);setDirty(false);
  }
  function complete(message:string){
    setNotice(message);setMarked([]);setEditing(null);setDirty(false);select(undefined,scope);
  }
  function returnFocus(){
    const target=opener.current?.isConnected ? opener.current : picker.current;
    target?.focus({preventScroll:true});
    opener.current=null;
  }
  function chip(c:Customer){
    return <span className="crm-state" data-tone={c.paused?"muted":c.pendingOwner?"blue":c.requested?"amber":c.poolTeam?"blue":c.status==="合作中"?"green":c.status==="待建档"?"amber":"violet"}>{assignedStatus(c)}</span>;
  }
  const columns: DataColumn<Row>[]=[
    {key:"name",label:"客户名称",width:"44%",render:(_,c)=>{
      const href=new URL(directoryHref,location.href);
      href.searchParams.set("customer",c.id);
      if(scope!=="all")href.searchParams.set("customerScope",scope);
      return <a className="customer-row-name" data-customer={c.id} href={href.href}
        aria-current={selected?.id===c.id?"true":undefined}
        onClick={event=>{
          if(event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)return;
          event.preventDefault();
          begin(c);
        }}><strong>{c.name}</strong></a>;
    }},
    {key:"useLabel",label:"客户状态",width:"18%",render:(_,c)=>chip(c)},
    {key:"contactLabel",label:"联系人",width:"19%",render:(_,c)=>c.contactLabel ?
      <span className="customer-contact-name">{c.contactLabel}</span> : null},
    {key:"ownerLabel",label:"负责人",width:"19%"}
  ];
  const limited=Boolean(term||filters.length);
  const pendingCount=records.filter(c=>c.unfiled).length;
  function removeTargets(rows:CustomerEntry[]){
    if(pickerOpen){opener.current=picker.current;setPickerOpen(false);}
    setRemoval(rows.map(c=>({id:c.id,name:c.name,code:c.code,revision:c.revision,unfiled:c.unfiled,
      sources:c.unfiled?Array.from(new Set(recordsFor(c).map(doc=>doc.key))):undefined})));
  }
  const linked=(key:string)=>Boolean(byRecord.get(key)?.length || byOrder.get(key)?.length);
  const canView=canUseDirectory&&loaded&&!error;
  useEffect(()=>{
    if (!active || !canView || createRequest === handledCreate.current) return;
    handledCreate.current=createRequest;
    opener.current=document.querySelector<HTMLElement>('[data-workspace-view="create"], [data-workspace-view="newCustomer"]');
    setPickerOpen(false);
    setNotice("");
    setEditing(newCustomer());
  },[active,canView,createRequest]);
  const quoteCustomer = canView && selected && !selected.poolTeam && !selected.paused ? selected : undefined;
  const editableCustomer = canView && selected && !selected.poolTeam && (selected.unfiled || selected.canEdit !== false) ? selected : undefined;
  const canCompare=multi&&picked.length>=2;
  const dialogTitle=checking?"导入预检":comparing?"客户核对":editing?(editing.revision?"编辑客户资料":"新建客户"):"客户资料";
  function navigationButton(label:string, symbol:string, index:number){
    return <button type="button" className="button icon-button" aria-label={label} title={label}
      disabled={!canView||!records[index]||index===position} onClick={()=>begin(records[index])}>
      <span aria-hidden="true">{symbol}</span>
    </button>;
  }
  return <div className="customer-frame customer-detail-frame arc-workbench-theme">
    <header className="customer-page-head">
      <strong className="workspace-title">{selected?.name || "客户档案"}</strong>
      {showCreateActions && <div className="customer-create-actions">
        {quoteCustomer&&<Button type="button" size="sm" className="customer-primary"
          onClick={()=>quoteCustomer.unfiled ? openQuote(undefined,quoteCustomer.name) : openQuote(quoteCustomer)}>
          <Plus size={16} aria-hidden="true"/>新建报价
        </Button>}
        <Button type="button" size="sm" className="customer-primary" disabled={!canView}
          onClick={event=>{openTool(event.currentTarget);setEditing(newCustomer());}}><Plus size={16} aria-hidden="true"/>新建客户</Button>
      </div>}
    </header>
    <section className="sales-output-bar customer-record-bar" id="customer-record-bar" aria-label="客户操作栏">
      <div className="sales-output-actions">
        <div className="sales-output-navigation" role="group" aria-label="客户翻页">
          <Popover.Root open={pickerOpen} onOpenChange={setPickerOpen}>
            <Popover.Trigger asChild>
              <button type="button" className="button icon-button" ref={picker} aria-label="客户列表" title="客户列表">
                <List size={17} strokeWidth={1.8} aria-hidden="true"/>
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content className="customer-picker arc-workbench-theme" align="start" sideOffset={5}
                collisionBoundary={picker.current?.closest(".customer-page")} collisionPadding={12} aria-label="客户列表"
                onOpenAutoFocus={event=>{event.preventDefault();search.current?.focus();}}
                onCloseAutoFocus={event=>{if(opener.current)event.preventDefault();}}>
                <section className="customer-card customer-list" aria-label="客户目录">
                  <div className="customer-list-tools crm-list-tools">
                    <label className="customer-search"><Search size={16} aria-hidden="true"/>
                      <input ref={search} type="search" aria-label="搜索客户" placeholder="搜索客户名称、客户 ID、联系人或负责人" value={term}
                        onChange={e=>{setTerm(e.target.value);resetPage();}} onKeyDown={e=>{if(e.key==="Escape"&&term){setTerm("");resetPage();}}}/>
                      {term&&<button type="button" aria-label="清空搜索" onClick={()=>{setTerm("");resetPage();}}><X size={14}/></button>}
                    </label>
                    <div className="crm-toolbar" data-empty={!filters.length}>
                      <FilterToolbar label="客户筛选" filters={filters}
                        onRemove={key=>{setFilters(v=>v.filter(f=>f.id!==key));resetPage();}}
                        onClearAll={()=>{setFilters([]);resetPage();}}
                        addFilter={{fields:options,label:"筛选",align:"end",onAdd:chip=>{
                          setFilters(prev=>[...prev.filter(f=>f.id!==chip.id),chip]);resetPage();}}}/>
                    </div>
                    {desk?.admin&&<Button type="button" size="sm" variant="secondary" onClick={e=>{openTool(e.currentTarget);setChecking(true);}}>
                      <FileSpreadsheet size={15}/>导入预检</Button>}
                    {desk?.admin&&<CustomerAction choose={()=>{opener.current=picker.current;setPickerOpen(false);setRecycle(true);}}/>}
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
                    onSortChange={v=>{setSort(v);resetPage();}} selectable={multi} selectedKeys={marked.filter(key=>here.has(key))}
                    onSelectionChange={keys=>setMarked(prev=>[...prev.filter(k=>!here.has(k)),...keys])}
                    itemName={{one:"家客户",other:"家客户"}}/></div>:
                    <div className="customer-empty" aria-busy={canUseDirectory&&!loaded&&!error}>
                      <div className="customer-empty-icon"><BookUser size={25} strokeWidth={1.5}/></div>
                      <h2>{!canUseDirectory?"当前账号无权查看客户档案":!loaded?error?"暂时无法读取客户":"正在读取客户…":
                        limited?"没有匹配的客户":scope==="requests"?"暂无认领申请":"暂无客户档案"}</h2>
                      {loaded&&limited&&<Button size="sm" variant="secondary" onClick={reset}>清空筛选</Button>}
                    </div>}
                  {canView&&<footer className="crm-list-footer">
                    <span role="status" className="tabular">{limited?"符合条件 "+sorted.length+" 家，共 "+records.length+" 家":
                      scope==="all"&&pendingCount?"共 "+items.length+" 家客户 · "+pendingCount+" 条待建档":"共 "+records.length+" 家客户"}</span>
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
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          {navigationButton("第一家","≪",0)}
          {navigationButton("上一家","‹",position-1)}
          <span className="sales-output-position tabular" aria-live="polite">{position<0?"—":position+1} / {records.length}</span>
          {navigationButton("下一家","›",position+1)}
          {navigationButton("最后一家","≫",records.length-1)}
        </div>
        {!showCreateActions && quoteCustomer?.canAssignPending &&
          <button type="button" className="button" onClick={()=>openQuote(quoteCustomer)}>
            <Plus size={15} aria-hidden="true"/>新建报价
          </button>}
        {editableCustomer&&<button type="button" className="button" aria-haspopup="dialog"
          onClick={event=>{
            openTool(event.currentTarget);
            setEditing(editableCustomer.unfiled ? newCustomer(editableCustomer.name) : editableCustomer);
          }}>
          <Pencil size={15} strokeWidth={1.8} aria-hidden="true"/>
          {editableCustomer.unfiled ? "建立档案" : "编辑资料"}
        </button>}
        <div className="sales-output-tools">
          <span ref={setTagHost} className="ci-tag-host"/>
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <button type="button" className="button icon-button" aria-label="筛选客户" title="筛选客户"
                aria-pressed={scope!=="all"} disabled={!canView}>
                <Funnel size={17} strokeWidth={1.8} aria-hidden="true"/>
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="customer-scope-menu arc-workbench-theme" align="end" sideOffset={5}
                collisionPadding={12} aria-label="客户范围">
                <DropdownMenu.RadioGroup value={scope} onValueChange={changeScope}>
                  {scopes.filter(option=>option.value!=="all").map(option=>
                    <DropdownMenu.RadioItem key={option.value} value={option.value}>
                      <span>{option.label}</span>
                      <span className="tabular">{directory.filter(c=>inScope(c,option.value)).length}</span>
                      <DropdownMenu.ItemIndicator><Check size={15} aria-hidden="true"/></DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  )}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <button type="button" className="button icon-button" aria-label="更新客户" title="更新客户 · 恢复全部客户"
            disabled={!canUseDirectory} onClick={refreshDirectory}>
            <RefreshCw size={17} strokeWidth={1.8} aria-hidden="true"/>
          </button>
        </div>
      </div>
    </section>
    {selected&&canView?<CustomerProfile tagHost={tagHost} boardOwner={ownerId} key={selected.id} entry={selected} customers={directory} owner={owner(selected)}
            remove={desk?.admin?()=>removeTargets([selected]):undefined}
            tab={profileTab?.id===selected.id?profileTab.value:"overview"}
            onTabChange={value=>setProfileTab({id:selected.id,value})}
            contractsReady={contractsReady}
            documents={recordsFor(selected)} allDocuments={documents} orders={ordersFor(selected)} allOrders={orders}
            desk={desk} complete={complete} refresh={reload}
            select={key=>{
              setProfileTab(undefined);
              const target=directory.find(c=>c.id===key);
              select(key,target&&inScope(target,scope)?scope:"all");
            }}/>:
          <div className="customer-card customer-detail-empty">
            <p role="status">{!canUseDirectory?"当前账号无权查看客户档案":error||(!loaded||documentsPending?
              "正在读取客户档案…":id?"未找到可访问的客户档案":scope==="requests"?"暂无认领申请":
              scope==="all"?"暂无客户档案":"此分类暂无客户")}</p>
            {error&&<Button size="sm" variant="secondary" onClick={()=>void reload()}>重试</Button>}
            {id&&loaded&&!error&&<Button size="sm" variant="secondary" onClick={()=>select(undefined,scope)}>查看此分类</Button>}
          </div>}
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
          quoteFollowupDates={recordsFor(editing).filter(record=>record.kind.includes("报价")).map(record=>record.followup?.nextAt)}
          onDirty={setDirty} onBusy={setBusy} onSaved={c=>{
            setDirty(false);setEditing(null);setProfileTab(undefined);select(c.id,inScope(c,scope)?scope:"all");
            setNotice(c.id===editing.id?"客户资料已保存":"已打开现有档案");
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
    { id:null, requestedScope:"all", documents:[], orders:null, documentsPending:false };
  let createRequest=0;
  return (active: boolean, id: string | null, documents: WorkDocument[], orders: WorkOrder[] | null = null,
    documentsPending = false, requestedScope = "all", openCreate = false, contractsReady?: boolean) => {
    if (active) {
      current = { id, requestedScope, documents, orders, documentsPending, contractsReady };
      if (openCreate) createRequest++;
    }
    root.render(<CustomerDirectory {...options} active={active} createRequest={createRequest} {...current}/>);
  };
}
