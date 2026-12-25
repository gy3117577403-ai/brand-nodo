import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, SearchX } from "lucide-react";
import Button from "./arc/button/button";
import { sortDataTableRows, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { useCabinetScope } from "./material-zone-controls";
import { useMaterials } from "./material-management";
import { priceLabels, type ModelKind, type MaterialCatalog, type PriceRecord } from "./price-library-api";
import type { CatalogProps } from "./price-catalog";
import { Preview } from "./mount-directory-parts";
import { Actions, GridCard, Identity, ScopeTags, Rule } from "./price-list-cells";
import { Categories, CatalogTools, Filters } from "./price-list-filters";
import { PriceTable } from "./price-list-table";
import { Rate } from "./price-list-rate";
import { categoryOf, describe, editable, emptyQuery, inGroup, matches, normalize, preferences, extraTrialModels, coversTrial, trialLabel,
  type Layout, type Entry, type Query } from "./price-list-data";
import "./price-material-list.css";
import {useRegister,forItem,matchProof} from "./assembly-register";
import {proof} from "./assembly-evidence";
import {EvidenceTag} from "./assembly-badge";

type Props=CatalogProps&{kind:ModelKind};
export function MaterialCatalogView(props:Props) {
  const {data,kind}=props;
  if(data.busy)return <div className="price-empty" role="status">正在读取{priceLabels[kind]}…</div>;
  if(data.error||!data.materialCatalog)return <div className="price-empty" role="alert">
    {data.error||"暂时无法读取物料目录"}<Button size="sm" variant="secondary" onClick={data.reload}>重新读取</Button>
  </div>;
  const info=data.materialCatalog;
  const storage=info.preferenceKey?"nodo.price.list.1."+info.preferenceKey+"."+kind:"";
  return <Catalog key={storage||kind} {...props} info={info} storage={storage}/>;
}

const orderByCode=new Intl.Collator("zh-CN",{numeric:true});
function Catalog({kind,data,toolbarHost,onOpen,info,storage}:Props&{storage:string;info:MaterialCatalog}){
  const [scope]=useCabinetScope(false);
  const manage=!!data.canManage;
  const hidden=!data.items.length||data.items.some(p=>p.priceHidden);
  const [{layout:initial,resume}]=useState(()=>preferences(storage,scope,hidden));
  const [layout,saveLayout]=useState(initial);
  const [query,setQuery]=useState(resume.query);
  const [sort,sortBy]=useState(resume.sort);
  const [byCode,setByCode]=useState(resume.byCode);
  const [sortReset,resetSort]=useState(0);
  const [last,mark]=useState(resume.last);
  const [list,showList]=useState(true);
  const [price,edit]=useState("");
  const [preview,show]=useState<PriceRecord>();
  const memory=useRef(resume);
  const grid=useRef<HTMLDivElement>(null);
  const catalog=useMemo(()=>data.items.map(p=>describe(p,info,scope)).sort((a,b)=>
    (hidden||byCode?0:Number(b.p.price!==null)-Number(a.p.price!==null)) ||
    orderByCode.compare(a.p.code||a.name,b.p.code||b.name)||orderByCode.compare(a.spec,b.spec)),
    [data.items,info,scope,hidden,byCode]);
  const categories=useMemo(()=>{
    const actual=data.items.map(categoryOf).filter(Boolean);
    return [...new Set([...info.categories.filter(c=>c.scope==="both"||c.scope===kind).map(c=>c.name),...actual])];
  },[data.items,info,kind]);
  const words=normalize(query.text).split(/\s+/).filter(Boolean);
  const {book,failed,reload}=useRegister(data.items,info,manage);
  const verdicts=useMemo(()=>new Map(data.items.map(p=>[p.id,forItem(book,p,scope)])),[data.items,book,scope]);
  const extra=useMemo(()=>new Map(data.items.map(p=>[p.id,extraTrialModels(p,info,book?.directory)])),[data.items,info,book]);
  const candidates=catalog.filter(r=>matches({...r,text:r.text+" "+trialLabel(extra.get(r.id)??[])},query,words)&&(!manage||
    (query.assembly==="已纳入"||query.assembly==="未纳入"?!!r.p.aeRule===(query.assembly==="已纳入"):matchProof(verdicts.get(r.id)!,query.assembly)))).map(r=>r.p);
  const filters=query.progress.map(value=>({id:"progress/"+value,label:"完善状态",value}));
  const manager=useMaterials(data,kind,JSON.stringify(query),filters,candidates,true,(p,f)=>coversTrial(extra.get(p.id)??[],info,f));
  const trialText=(p:PriceRecord)=>manager.batch?"":trialLabel(extra.get(p.id)??[]);
  const visible=new Set(manager.rows.filter(p=>inGroup(p,query.category)).map(p=>p.id));
  const entries=catalog.filter(row=>visible.has(row.id)).map(row=>({...row,assembly:verdicts.get(row.id)!.label}));
  const ordered=sortDataTableRows(entries,sort??null);
  const rows=ordered.map(r=>r.p);
  const ids=rows.map(r=>r.id);
  const editableRows=rows.filter(editable);
  const picked=manager.selected.filter(k=>visible.has(k));

  function resetTop(){
    memory.current.top=0;
    if(grid.current)grid.current.scrollTop=0;
  }
  function update(patch:Partial<Query>){
    resetTop();setQuery(old=>({...old,...patch}));edit("");
  }
  function arrange(partial:Partial<Layout>){
    if(partial.hidden&&sort&&partial.hidden.includes(sort.key))sortBy(undefined);
    saveLayout(old=>({...old,...partial}));
  }
  function reset(){
    update(emptyQuery);manager.setFilter("");manager.batchMode(false);
  }
  function open(p:PriceRecord,trigger:HTMLElement){
    mark(p.id);
    onOpen(p,ids,trigger);
  }
  function common(row:Entry){
    return {row,info,manager,manage,open,preview:(p:PriceRecord)=>{show(p);mark(p.id);}};
  }
  function rate(item:PriceRecord){
    const index=editableRows.indexOf(item);
    return <Rate item={item} open={price===item.id} select={id=>{edit(id);if(id)mark(id);}} readOnly={manager.batch}
      next={index>=0?editableRows[index+1]:undefined} done={manager.notice}/>;
  }
  useEffect(()=>{
    if(scope!==memory.current.scope){resetTop();edit("");}
    const group=query.category;
    if(group&&group!==":pending"&&group!==":reference"&&!categories.includes(group))update({category:""});
  },[categories,scope,query.category]);
  useEffect(()=>{
    if(storage)try{localStorage.setItem(storage,JSON.stringify(layout));}catch{/* no persistent storage */}
  },[layout,storage]);
  useEffect(()=>{
    memory.current={...memory.current,scope,query,sort,last,byCode};
    function save(){if(storage)try{sessionStorage.setItem(storage,JSON.stringify(memory.current));}catch{/* session only */}}
    window.addEventListener("pagehide",save);
    return ()=>{window.removeEventListener("pagehide",save);save();};
  },[scope,query,sort,last,storage,byCode]);
  const priceVisible=visible.has(price);
  useEffect(()=>{
    if(price&&!priceVisible)edit("");
  },[price,priceVisible]);

  const controls={manager,info,manage,hidden,kind,rows,query,update,layout,arrange,reset,categories,
    order:sort?"":byCode?"code":"priced",orderBy:(code:boolean)=>{resetTop();sortBy(undefined);setByCode(code);resetSort(n=>n+1);},
    canMaintain:!!data.canMaintain&&!hidden,list,showList:(on:boolean)=>{resetTop();edit("");showList(on);}};
  const columns:DataColumn<Entry>[]=[{key:"name",label:"物料名称 / 型号",render:(_,row)=>
    <Identity {...common(row)} code={!layout.hidden.includes("code")}
      selected={manager.batch?picked.includes(row.id):last===row.id}/>}];
  if(!layout.hidden.includes("spec"))columns.push({key:"spec",label:"规格 / 材质",render:(_,r)=>
    <span className="pc-spec" title={r.p.specification}>{r.spec||"—"}</span>});
  if(!hidden&&!layout.hidden.includes("price"))columns.push({key:"price",label:"单价",numeric:true,render:(_,r)=>rate(r.p)});
  function badge(p:PriceRecord,clickable:boolean){
    const value=verdicts.get(p.id)!;
    if(!manage||layout.hidden.includes("assembly"))return null;
    if(failed)return <button className="ae-retry" type="button" onClick={reload}>重新读取</button>;
    if(!book)return <span className="ae-empty" aria-label="正在读取装配记录">…</span>;
    if(!p.aeRule&&(!query.assembly||query.assembly==="未纳入")){
      const named=p.targets?.some(k=>["AE","AE-101","AE-202"].includes(k));
      const caption=named?"确认装配规则":"设置适用柜型";
      return clickable&&!manager.batch?<Button size="sm" variant="ghost" aria-label={caption+" · "+p.name}
        onClick={()=>manager.edit("scope",p)}>{caption}</Button>:<small>未纳入</small>;
    }
    const linked=p.aeRule&&book.rows.has(p.id);
    const pdf="pdf" in value&&value.pdf;
    const jump=clickable&&linked&&!manager.batch;
    const trial=pdf&&(query.assembly==="试装通过"||scope==="AE-202");
    return <span className="ae-price-proof">
      {p.aeRule&&clickable&&!manager.batch&&<button type="button" className="mat-admitted" title="已纳入 AE 装配规则库 · 修改适用柜型"
        aria-label={"已纳入 · "+p.name} onClick={()=>manager.edit("scope",p)}><CircleCheck size={15}/></button>}
      <EvidenceTag value={trial?proof("trial","PDF 试装规则 · 单门与双开","R2 试装通过"):value} label={p.name}
      onClick={jump?()=>manager.review(p.id,!!trial):undefined}/>
      {pdf&&!trial&&!query.assembly&&(jump?<button type="button" aria-label="查看防雨顶 R2 试装规则"
        onClick={e=>{e.stopPropagation();manager.review(p.id,true);}}>R2 试装</button>:<small>R2 试装</small>)}</span>;
  }
  if(manage&&!layout.hidden.includes("assembly"))columns.push({key:"assembly",label:"装配核对",render:(_,r)=>badge(r.p,true)});
  columns.push(
    {key:"cabinet",label:"适用柜型",render:(_,r)=><ScopeTags {...common(r)} trial={trialText(r.p)}/>},
    {key:"config",label:"配置属性",render:(_,r)=><Rule {...common(r)}/>},
    {key:"actions",label:"操作",sortable:false,render:(_,r)=><Actions {...common(r)}/>});

  return <section className="price-catalog pc-library" aria-label={priceLabels[kind]}>
    {toolbarHost&&createPortal(<CatalogTools {...controls}/>,toolbarHost)}
    <Filters {...controls}/>
    {manager.tools(rows)}
    <div className="pc-content" data-fold={layout.collapsed||undefined}>
      {!layout.collapsed&&<Categories {...controls}/>}
      <div className="pc-results">
        {!rows.length?<div className="pc-empty">
          <SearchX/><strong>{data.items.length?"没有符合条件的物料":"暂无物料档案"}</strong>
          {!!data.items.length&&<Button size="sm" variant="secondary" onClick={reset}>清空筛选</Button>}
        </div>:list?
          <PriceTable key={columns.map(c=>c.key).join()+sortReset} rows={entries} columns={columns} layout={layout} arrange={arrange} pin={price}
            caption={priceLabels[kind]+"物料清单"} sort={sort} onSort={value=>{resetTop();sortBy(value);}}
            top={memory.current.scope===scope?memory.current.top:0} onScroll={top=>{memory.current.top=top;}}
            onOpen={(id,trigger)=>{
              const p=rows.find(v=>v.id===id);
              if(p)manager.batch?manager.toggle(id):open(p,trigger);
            }}/>:
          <div className="pc-scroll" ref={grid}><div className="price-grid" aria-label={priceLabels[kind]}>
            {ordered.map(r=><GridCard key={r.id} {...common(r)} trial={trialText(r.p)} evidence={badge(r.p,false)} rate={hidden?null:rate(r.p)}/>)}
          </div></div>}
      </div>
    </div>
    <Preview item={preview} close={()=>show(undefined)}/>
  </section>;
}
