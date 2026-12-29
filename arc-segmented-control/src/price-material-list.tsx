import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleCheck, SearchX } from "lucide-react";
import Button from "./arc/button/button";
import { sortDataTableRows, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { useCabinetScope } from "./material-zone-controls";
import { useMaterials } from "./material-management";
import { modelPriceRows, specificationCategory, specificationLabel } from "./material-cost";
import { amount, priceLabels, type ModelKind, type MaterialCatalog, type PriceRecord, type FacePrice } from "./price-library-api";
import type { CatalogProps } from "./price-catalog";
import { Preview } from "./mount-directory-parts";
import { Actions, GridCard, Identity, ScopeTags, Rule } from "./price-list-cells";
import { Categories, CatalogTools, Filters } from "./price-list-filters";
import { PriceTable } from "./price-list-table";
import { Rate, TrialAmount } from "./price-list-rate";
import { MaterialCostTrial } from "./material-cost-trial";
import { FacePriceManager } from "./face-price-manager";
import { categoryOf, costLabel, catalogEntries, specificationParents, specificationGroups, specificationKeys, parentDrawing, specificationPrices, orderedSpecifications, jpPanelFamily, editable, emptyQuery, inGroup, listProgress, matchingPart, normalize, preferences, extraTrialModels, coversTrial, trialLabel,
  type Layout, type Entry, type Query } from "./price-list-data";
import "./price-material-list.css";
import {useRegister} from "./assembly-register";
import {matchedScopes} from "./mount-directory-data";
import {labels} from "./mount-review";
import { attachmentCategories } from "./attachment-categories";

type Props=CatalogProps&{kind:ModelKind;supplies?:boolean};
type Trial={id?:string;mode:"cost"|"faces";origin:HTMLButtonElement};
type FaceEdit={price?:FacePrice;seed?:{material:string;dims:Record<string,number>}};
export function MaterialCatalogView(props:Props) {
  const {data,kind}=props;
  if(data.busy)return <div className="price-empty" role="status">正在读取{props.supplies?"辅材库":priceLabels[kind]}…</div>;
  if(data.error||!data.materialCatalog)return <div className="price-empty" role="alert">
    {data.error||"暂时无法读取物料目录"}<Button size="sm" variant="secondary" onClick={data.reload}>重新读取</Button>
  </div>;
  const info=data.materialCatalog;
  const section=props.supplies?"supplies":kind;
  const storage=info.preferenceKey?"nodo.price.list.1."+info.preferenceKey+"."+section:"";
  return <Catalog key={storage||section} {...props} info={info} storage={storage}/>;
}

const orderByCode=new Intl.Collator("zh-CN",{numeric:true});
function Catalog({kind,data,toolbarHost,onOpen,info,storage,supplies}:Props&{storage:string;info:MaterialCatalog}){
  const [scope]=useCabinetScope(false);
  const manage=!!data.canManage;
  const hidden=!data.items.length||data.items.some(p=>p.priceHidden);
  const library=!hidden&&kind==="accessory"?data.costLibrary:undefined;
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
  const [trial,setTrial]=useState<Trial>();
  const [manageFace,setManageFace]=useState<FaceEdit>();
  const current=trial?.id?data.items.find(p=>p.id===trial.id):undefined;
  const allowFaces=!!(library&&data.canMaintainFaces&&current?.costRule&&current.costRuleVersion&&!current.facePriceIssue);
  const memory=useRef(resume);
  const grid=useRef<HTMLDivElement>(null);
  const catalog=useMemo(()=>catalogEntries(data.items,info,scope,library).sort((a,b)=>
    (hidden||byCode?0:Number(b.price!==null)-Number(a.price!==null)) ||
    orderByCode.compare(a.p.code||a.name,b.p.code||b.name)||orderByCode.compare(a.spec,b.spec)),
    [data.items,info,scope,hidden,byCode,library]);
  const firstCategories=useMemo(()=>[...new Set(catalog.map(row=>row.firstCategory))].sort(orderByCode.compare),[catalog]);
  const categories=useMemo(()=>{
    const actual=catalog.map(row=>categoryOf(row.p)).filter(Boolean);
    if(supplies)return [...new Set(actual)].sort(orderByCode.compare);
    return attachmentCategories(info.categories,[kind],actual);
  },[catalog,info,kind,supplies]);
  const models=useMemo(()=>catalog.map(row=>row.p),[catalog]);
  const parents=useMemo(()=>specificationParents(models),[models]);
  const specificationKey=useMemo(()=>{
    const kits=new Set(catalog.filter(r=>r.group?.paired).map(r=>r.id));
    const normal=specificationKeys(models,parents);
    return (p:PriceRecord)=>kits.has(p.id)?p.id:normal(p);
  },[models,parents,catalog]);
  const purchaseRates=useMemo(()=>{
    const result=new Map<string,PriceRecord[]>();
    for(const item of models){
      const head=parents.get(item.id);
      if(head?.kind==="auxiliary"&&head!==item)result.set(head.id,[...(result.get(head.id)??[]),item]);
    }
    return result;
  },[models,parents]);
  const words=normalize(query.text).split(/\s+/).filter(Boolean);
  const {book,failed,reload}=useRegister(data.items,info,manage);
  const verdicts=useMemo(()=>new Map(catalog.map(({p,group})=>{
    const scopes=matchedScopes(book?.directory,p,scope);
    const shared=group?.paired?scopes.filter(s=>group.parts.every(part=>matchedScopes(book?.directory,part,scope).includes(s))):scopes;
    return [p.id,{label:shared.length?"已匹配":"未匹配",scopes:shared}];
  })),[catalog,book,scope]);
  const extra=useMemo(()=>new Map(data.items.map(p=>[p.id,extraTrialModels(p,info,book?.directory)])),[data.items,info,book]);
  const matchedItems=new Map<string,PriceRecord>();
  const candidates=catalog.filter(r=>{
    const match=matchingPart(r,query,words,trialLabel(extra.get(r.id)??[]));
    if(!match)return false;
    if(r.group?.paired)matchedItems.set(r.id,match.p);
    const model=parents.get(r.id);
    const matchId=model?.kind==="auxiliary"?model.id:r.id;
    if(manage&&query.assembly&&book&&verdicts.get(matchId)!.label!==query.assembly)return false;
    if(!query.progress.length)return true;
    const states=listProgress(r,info,scope);
    return query.progress.every(value=>states.some(s=>s===value));
  }).map(r=>r.p);
  const manager=useMaterials(data,kind,JSON.stringify(query),[],candidates,true,(p,f)=>coversTrial(extra.get(p.id)??[],info,f));
  const trialText=(p:PriceRecord)=>manager.batch?"":trialLabel(extra.get(p.id)??[]);
  const families=useMemo(()=>{
    const members=specificationPrices(catalog.map(row=>row.p),specificationKey);
    return new Map([...members].map(([key,items])=>[key,modelPriceRows(items,library)]));
  },[catalog,library,specificationKey]);
  // Independent purchased models keep their own face-price editor when grouped.
  const pricesFor=(item:PriceRecord)=>item.kind==="auxiliary"&&!parents.has(item.id)
    ?undefined:families.get(specificationKey(item));
  const [selectedSpecs,setSelectedSpecs]=useState<Record<string,string>>({});
  // Filter first so an exact code or size search selects that archive, even in a collapsed family.
  const groups=specificationGroups(manager.rows.filter(p=>inGroup(p,query.category)),specificationKey);
  // Keep the family in place when switching from a priced variant to an unpriced one.
  const byId=new Map(catalog.map(row=>[row.id,row]));
  // A purchased specification supplies the prices, while the model owns the
  // thumbnail, assembly approval, cabinet types and batch actions.
  const activeRates=new Map<string,Entry>();
  const entries=Array.from(groups,([key,items])=>{
    const head=parents.get(items[0].id);
    if(head?.kind==="auxiliary"){
      const choices=orderedSpecifications(purchaseRates.get(head.id)!,key);
      const hits=choices.filter(p=>items.includes(p));
      const available=hits.length ? hits : choices;
      const rate=available.find(p=>p.id===selectedSpecs[key])??available[0];
      const priceRow=byId.get(rate.id)!;
      activeRates.set(head.id,priceRow);
      return {...byId.get(head.id)!,price:priceRow.price,face:priceRow.face,spec:priceRow.spec,
        assembly:verdicts.get(head.id)!.label};
    }
    const p=items.find(item=>item.id===selectedSpecs[key])??
      items.find(parentDrawing)??items[0];
    const entry=byId.get(p.id)!;
    if(entry.linkedRate)activeRates.set(p.id,entry.linkedRate);
    return {...entry,assembly:verdicts.get(p.id)!.label};
  });
  const visible=new Set(entries.map(row=>row.id));
  function specPicker({p,name}:Entry){
    const key=specificationKey(p);
    const options=purchaseRates.get(p.id)??groups.get(key);
    if(purchaseRates.has(p.id))p=activeRates.get(p.id)?.p??p;
    if(!options||options.length<2)return null;
    const count=pricesFor(p)?.length??options.length;
    const spec=specificationLabel(p)||p.code;
    const material=p.costRule?.material||p.material;
    const suffix=material?" · "+material:"";
    const size=suffix&&spec.endsWith(suffix)?spec.slice(0,-suffix.length):spec;
    const caption=size.replaceAll(name+"宽","宽").replaceAll(name+"高","高").replaceAll(name+"深","深");
    const optionsByMaterial=new Map<string,PriceRecord[]>();
    for(const item of orderedSpecifications(options,key)){
      const label=key===jpPanelFamily?(item.costRule?.material||item.material||""):"";
      if(!optionsByMaterial.has(label))optionsByMaterial.set(label,[]);
      optionsByMaterial.get(label)!.push(item);
    }
    const option=(item:PriceRecord)=><option key={item.id} value={item.id} title={item.code}>
      {specificationLabel(item)||item.code}
    </option>;
    return <label className="pc-size-picker">
      <select value={p.id} aria-label={name+"规格"} title={spec}
        disabled={manager.batch && manager.selected.includes(p.id)}
        onChange={event=>{
          const id=event.currentTarget.value;
          setSelectedSpecs(old=>({...old,[key]:id}));
          mark(parents.get(id)?.kind==="auxiliary"?parents.get(id)!.id:id);
        }}>
        {"HTMLSelectedContentElement" in window&&<button type="button">{caption}</button>}
        {Array.from(optionsByMaterial,([label,items])=>label
          ?<optgroup key={label} label={label}>{items.map(option)}</optgroup>
          :items.map(option))}
      </select>
      <small>{[material,count+" 个规格"].filter(Boolean).join(" · ")}</small>
    </label>;
  }
  const ordered=sortDataTableRows(entries,sort??null);
  const rows=ordered.map(r=>r.p);
  const ids=rows.map(r=>r.id);
  // A pair has no single editable price, assignment or configuration.
  const actionRows=ordered.filter(r=>!r.group?.paired).map(r=>r.p);
  const editableRows=ordered.map(row=>activeRates.get(row.id)??row).filter(r=>!r.group?.paired&&!r.formula&&!r.reason&&editable(r.p));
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
    onOpen(matchedItems.get(p.id)??p,ids,trigger);
  }
  function common(row:Entry){
    return {row,info,manager,manage,open,preview:(p:PriceRecord)=>{
      show(row.name===p.name?p:{...p,name:row.name});mark(p.id);
    }};
  }
  function inspect(item:PriceRecord,mode:Trial["mode"],origin:HTMLButtonElement){
    if(hidden||manager.batch)return;
    if((!item.costRule||!library)&&!(mode==="faces"&&pricesFor(item))){open(item,origin);return;}
    mark(item.id);
    setTrial({id:item.id,mode,origin});
  }
  function closeTrial(){
    setManageFace(undefined);
    setTrial(undefined);
  }
  function rate(row:Entry,mode:Trial["mode"]){
    if(hidden)return null;
    const model=row.p;
    row=activeRates.get(model.id)??row;
    const item=row.p;
    if(row.group?.paired){
      const cost=mode==="cost",value=cost?row.price:row.face;
      const text=amount(value)+(value===null?"":" / 套");
      const reference=cost&&row.group.parts.some(p=>p.basis==="参考价");
      const summary=row.partFilters?.map((r,i)=>row.group!.parts[i].name+" "+amount(cost?r.price:r.face)).join(" + ");
      return <button type="button" className="pc-rate pc-inspect-price" title={summary}
        aria-label={["分件查看",row.name,cost?costLabel(item.kind):"面价",text].join(" ")}
        onClick={e=>{e.stopPropagation();open(item,e.currentTarget);}}>
        <span className="pc-money">
          <span className={value===null?"pc-pending":undefined}>{text}</span>
          {value!==null&&reference&&<small className="pc-reference">参考价</small>}
        </span>
      </button>;
    }
    const variants=pricesFor(item);
    if(mode==="faces"&&variants?.length&&!manager.batch){
      const only=variants.length===1 && variants[0].p.id!==item.id ? variants[0].p : undefined;
      const source=only && byId.get(only.id);
      return <TrialAmount row={source??row} mode={mode} readOnly={false}
        show={(_,mode,origin)=>inspect(model,mode,origin)} familyCount={variants.length}/>;
    }
    if(mode==="faces"||row.formula||row.reason)return <TrialAmount row={row} mode={mode} readOnly={manager.batch} show={inspect}/>;
    const index=editableRows.findIndex(entry=>entry.id===item.id);
    return <Rate row={row} open={price===item.id} select={id=>{edit(id);if(id)mark(id);}} readOnly={manager.batch}
      next={index>=0?editableRows[index+1]:undefined} done={manager.notice}/>;
  }
  useEffect(()=>{
    if(scope!==memory.current.scope){resetTop();edit("");}
    const group=query.category;
    if(group&&group!==":pending"&&group!==":reference"&&!categories.includes(group))update({category:""});
    if(query.firstCategory&&!firstCategories.includes(query.firstCategory))update({firstCategory:""});
  },[categories,firstCategories,scope,query.category,query.firstCategory]);
  useEffect(()=>{
    if(trial&&((!library&&!trial.id)||(trial.id&&!current)))closeTrial();
  },[current,library,trial]);
  useEffect(()=>{
    if(storage)try{localStorage.setItem(storage,JSON.stringify(layout));}catch{/* no persistent storage */}
  },[layout,storage]);
  useEffect(()=>{
    memory.current={...memory.current,scope,query,sort,last,byCode};
    function save(){if(storage)try{sessionStorage.setItem(storage,JSON.stringify(memory.current));}catch{/* session only */}}
    window.addEventListener("pagehide",save);
    return ()=>{window.removeEventListener("pagehide",save);save();};
  },[scope,query,sort,last,storage,byCode]);
  const priceVisible=visible.has(price)||[...activeRates.values()].some(rate=>rate.id===price);
  useEffect(()=>{
    if(price&&!priceVisible)edit("");
  },[price,priceVisible]);

  const libraryName=supplies?"辅材库":priceLabels[kind];
  const controls={supplies,manager,specificationKey,info,manage,hidden,kind,rows,query,update,layout,arrange,reset,categories,firstCategories,
    tryCost:library?.rules.length&&library.materials.length?(origin:HTMLButtonElement)=>setTrial({mode:"cost",origin}):undefined,
    order:sort?"":byCode?"code":"priced",orderBy:(code:boolean)=>{resetTop();sortBy(undefined);setByCode(code);resetSort(n=>n+1);},
    canMaintain:!!data.canMaintain&&!hidden&&actionRows.some(editable),list,showList:(on:boolean)=>{resetTop();edit("");showList(on);}};
  const columns:DataColumn<Entry>[]=[{key:"name",label:"物料名称 / 型号",render:(_,row)=>
    <><Identity {...common(row)} code={!layout.hidden.includes("code")}
      selected={manager.batch?picked.includes(row.id):last===row.id}/>{layout.hidden.includes("spec")&&specPicker(row)}</>}];
  if(!layout.hidden.includes("spec"))columns.push({key:"spec",label:"规格 / 材质",render:(_,r)=>specPicker(r)??
    <span className="pc-spec" title={[r.spec,r.p.material,specificationCategory(r.p)].filter(Boolean).join(" · ")}>
      {r.spec.replace(/(\d) × (?=\d)/g,"$1×")||r.p.material||"—"}{specificationCategory(r.p)&&<small>{r.firstCategory}</small>}
    </span>});
  if(!hidden&&!layout.hidden.includes("price"))columns.push({key:"price",label:supplies?"单价":costLabel(kind),numeric:true,render:(_,r)=>
    <><small className="pc-money-caption">{costLabel(kind)}</small>{rate(r,"cost")}</>});
  if(!hidden&&!layout.hidden.includes("face"))columns.push({key:"face",label:"面价",numeric:true,render:(_,r)=>
    <><small className="pc-money-caption">面价</small>{rate(r,"faces")}</>});
  function badge(row:Entry){
    const p=row.p;
    const value=verdicts.get(p.id)!;
    if(!manage||layout.hidden.includes("assembly"))return null;
    if(failed)return <button className="ae-retry" type="button" onClick={reload}>重新读取</button>;
    if(!book)return <span className="ae-empty" aria-label="正在读取装配记录">…</span>;
    const matched=value.scopes.length>0;
    const content=<>{matched?<CircleCheck size={14}/>:<i/>}{value.label}</>;
    const hint=matched?value.scopes.map(v=>labels[v]).join("、"):book.directory.adaptations?.[p.id]?.available?.length?"预览并匹配":"查看未匹配原因";
    return !manager.batch?<button type="button" className="pc-fit-state" data-match={matched} data-match-item={p.id}
      aria-label={value.label+" · "+row.name} title={row.group?.paired?"分别查看"+row.group.labels.join("和")+"的装配状态":hint}
      onClick={e=>{e.stopPropagation();if(row.group?.paired)open(p,e.currentTarget);else{mark(p.id);manager.review(p.id);}}}>{content}</button>:
      <span className="pc-fit-state" data-match={matched}>{content}</span>;
  }
  if(manage&&!layout.hidden.includes("assembly"))columns.push({key:"assembly",label:"装配状态",render:(_,r)=>badge(r)});
  columns.push(
    {key:"cabinet",label:"适用柜型",render:(_,r)=><ScopeTags {...common(r)} trial={trialText(r.p)}/>},
    {key:"config",label:"配置属性",render:(_,r)=><Rule {...common(r)} matched={matchedItems.get(r.id)}/>},
    {key:"actions",label:"操作",sortable:false,render:(_,r)=><Actions {...common(r)}/>});

  return <section className="price-catalog pc-library" aria-label={libraryName}>
    {toolbarHost&&createPortal(<CatalogTools {...controls}/>,toolbarHost)}
    <Filters {...controls}/>
    {manager.tools(actionRows,item=>activeRates.get(item.id)?.p??item)}
    <div className="pc-content" data-fold={layout.collapsed||undefined}>
      {!layout.collapsed&&<Categories {...controls}/>}
      <div className="pc-results">
        {!rows.length?<div className="pc-empty">
          <SearchX/><strong>{catalog.length?"没有符合条件的物料":"暂无物料档案"}</strong>
          {!!catalog.length&&<>
            <span>{libraryName}共 {new Set(models.map(specificationKey)).size} 项，分类数量随筛选条件变化。</span>
            <Button size="sm" variant="secondary" onClick={reset}>清空筛选</Button>
          </>}
        </div>:list?
          <PriceTable key={columns.map(c=>c.key).join()+sortReset} rows={entries} columns={columns} layout={layout} arrange={arrange} pin={trial?.id||parents.get(price)?.id||price}
            caption={libraryName+"物料清单"} sort={sort} onSort={value=>{resetTop();sortBy(value);}}
            top={memory.current.scope===scope?memory.current.top:0} onScroll={top=>{memory.current.top=top;}}
            onOpen={(id,trigger)=>{
              const p=rows.find(v=>v.id===id);
              if(p)manager.batch&&actionRows.includes(p)?manager.toggle(id):open(p,trigger);
            }}/>:
          <div className="pc-scroll" ref={grid}><div className="price-grid" aria-label={libraryName}>
            {ordered.map(r=><GridCard key={r.id} specPicker={specPicker(r)} {...common(r)} trial={trialText(r.p)} evidence={badge(r)}
              rate={rate(r,"cost")} face={rate(r,"faces")}/>)}
          </div></div>}
      </div>
    </div>
    <Preview item={preview} close={()=>show(undefined)}/>
    {trial&&(library||current)&&(!trial.id||current)&&<MaterialCostTrial library={library} item={current} initial={current?.costRule}
      modelPrices={current?pricesFor(current):undefined} mode={trial.mode} origin={trial.origin} close={closeTrial}
      onManage={allowFaces?(price,seed)=>setManageFace({price,seed}):undefined}/>}
    {allowFaces&&current&&library&&manageFace&&<FacePriceManager item={current} library={library}
      initial={manageFace.price} seed={manageFace.seed} close={()=>setManageFace(undefined)}
      saved={()=>{setManageFace(undefined);data.refresh();}}/>}
  </section>;
}
