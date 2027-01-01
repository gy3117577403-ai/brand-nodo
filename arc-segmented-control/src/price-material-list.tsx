import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TableColumnFilter } from "./table-column-filter";
import { tableOptions } from "./workbench-table-values";
import { SearchX } from "lucide-react";
import Button from "./arc/button/button";
import { sortDataTableRows, type DataColumn } from "./arc/sortable-data-table/sortable-data-table";
import { cabinetView } from "./material-zone";
import { useCabinetScope } from "./material-zone-controls";
import { useMaterials } from "./material-management";
import { boundCost, modelPriceRows, sameDims, selectedRule, validSale, specificationLabel } from "./material-cost";
import { amount, type ModelKind, type MaterialCatalog, type PriceRecord, type FacePrice } from "./price-library-api";
import type { CatalogProps } from "./price-catalog";
import { Preview } from "./mount-directory-parts";
import { Actions, GridCard, Identity, ScopeTags, Rule } from "./price-list-cells";
import { CatalogTools, Filters } from "./price-list-filters";
import {facts,familyAnchor,matchesDisplay} from "./material-detail-data";
import { MaterialGallery } from "./material-gallery";
import { PriceTable } from "./price-list-table";
import { Rate, TableAmount, canWrite, useReceipt, type Field, type PriceCell } from "./price-list-rate";
import { MaterialCostTrial } from "./material-cost-trial";
import { FacePriceManager } from "./face-price-manager";
import { categoryOf, costLabel, catalogEntries, specificationParents, specificationGroups, specificationKeys, parentDrawing, specificationPrices, orderedSpecifications, editable, emptyQuery, listProgress, matchingPart, normalize, preferences,
  type Layout, type Entry, type Query } from "./price-list-data";
import "./price-material-list.css";
import {ModelManagement} from "./ae-model-management";
import {modelRegister} from "./ae-model-register";
import {useCatalogDirectory} from "./mount-directory-data";
import {MaterialRemoval, type RemovalHandle} from "./material-removal";
import {AddMaterials, HubHeader, HubDialog, StructureTree, MatchBadge, AssemblyMethod, AssemblyDetails, type Layer} from "./material-hub";
import {assigned, affiliation, doors, inArea, isAE, sourceOf, verdict, matchesAssembly, configured, type Cell} from "./material-hub-data";
import { attachmentCategories } from "./attachment-categories";

type Props=CatalogProps&{kind:ModelKind};
type Trial={id?:string;mode:"cost"|"faces";origin:HTMLButtonElement};
type PriceOption={spec:string;price:number|null;face:number|null;key:string;override?:FacePrice};
type FaceEdit={price?:FacePrice;seed?:{material:string;dims:Record<string,number>}};
export function MaterialCatalogView(props:Props) {
  const {data,kind}=props;
  if(data.busy)return <div className="price-empty" role="status">正在读取物料总库…</div>;
  if(data.error||!data.materialCatalog)return <div className="price-empty" role="alert">
    {data.error||"暂时无法读取物料目录"}<Button size="sm" variant="secondary" onClick={data.reload}>重新读取</Button>
  </div>;
  const info=data.materialCatalog;
  const section=kind;
  const storage=info.preferenceKey?"nodo.price.hub.1."+info.preferenceKey+"."+section:"";
  return <Catalog key={storage||section} {...props} info={info} storage={storage}/>;
}

const orderByCode=new Intl.Collator("zh-CN",{numeric:true});
function Catalog({kind,data,toolbarHost,onOpen,visibleOrder,preferredSpecs,reflectSpec,info,storage}:Props&{storage:string;info:MaterialCatalog}){
  const [scope]=useCabinetScope(false);
  const manage=!!data.canManage;
  const hidden=!data.items.length||data.items.some(p=>p.priceHidden);
  const library=!hidden&&kind==="accessory"?data.costLibrary:undefined;
  const desk=document.documentElement.dataset.workspaceRole==="engineering"?"engineering":"sales";
  const session=storage ? storage+"."+desk : "";
  const [{layout:initial,resume}]=useState(()=>preferences(storage,scope,hidden,session));
  const [showModels,setModels]=useState(()=>manage&&isAE(scope)&&new URLSearchParams(location.search).get("layout")==="models");
  const modelMode=showModels&&manage&&isAE(scope);
  const [layout,saveLayout]=useState(initial);
  const [query,setQuery]=useState<Query>(()=>{
    const view=new URLSearchParams(location.search).get("library");
    const saved=modelMode?emptyQuery:resume.query;
    const origin=view==="accessory"||view==="auxiliary"?view:saved.origin;
    return {...saved,origin:origin==="accessory"||origin==="auxiliary"?origin:"all"};
  });
  const [layer,launch]=useState<Layer>();
  const [compact,condense]=useState(false);
  useEffect(()=>{
    if(!storage)return;
    try{
      const mode=localStorage.getItem(storage+".layout");
      if(mode){condense(mode==="紧凑");showList(mode!=="图库");}
    }catch{/* Browser storage is optional. */}
  },[storage]);
  const [sort,sortBy]=useState(resume.sort);
  const [columnFilters,filterColumns]=useState<Record<string,string>>({});
  const [byCode,setByCode]=useState(resume.byCode);
  const [sortReset,resetSort]=useState(0);
  const [last,mark]=useState(resume.last);
  const [list,showList]=useState(true);
  const [price,edit]=useState("");
  const [field,setField]=useState<Field>("cost");
  const [writing,lock]=useState(false);
  const receipt=useReceipt();
  const [preview,show]=useState<PriceRecord>();
  const [trial,setTrial]=useState<Trial>();
  const [manageFace,setManageFace]=useState<FaceEdit>();
  const current=trial?.id?data.items.find(p=>p.id===trial.id):undefined;
  const allowFaces=!!(library&&data.canMaintainFaces&&current?.costRule&&current.costRuleVersion&&!current.facePriceIssue);
  const memory=useRef(resume);
  const grid=useRef<HTMLDivElement>(null);
  // Immutable price records are replaced on save. Discard the cache as
  // soon as the catalog, price rules, active cabinet or permissions change.
  const single=useMemo(()=>new WeakMap<PriceRecord,Entry>(),[info,scope,library,hidden]);
  // An unassigned price row can belong to a live product family. Only
  // explicit AE memberships participate in the cabinet's spec selector.
  const exposed=useMemo(()=>isAE(scope)?data.items.filter(p=>assigned(p,info,scope)&&
    p.targets?.some(t=>t==="AE"||t==="AE-101"||t==="AE-202")):data.items,[scope,info,data.items]);
  const catalog=useMemo(()=>catalogEntries(exposed,info,scope,library,single).sort((a,b)=>
    (a.p.sectionRank??99)-(b.p.sectionRank??99) || (hidden||byCode?0:Number(b.price!==null)-Number(a.price!==null)) ||
    orderByCode.compare(a.p.code||a.name,b.p.code||b.name)||orderByCode.compare(a.spec,b.spec)),
    [exposed,info,scope,hidden,byCode,library,single]);
  const firstCategories=useMemo(()=>[...new Set(catalog.map(row=>row.firstCategory))].sort(orderByCode.compare),[catalog]);
  const categories=useMemo(()=>{
    const actual=catalog.map(row=>categoryOf(row.p)).filter(Boolean);
    return attachmentCategories(info.categories,[kind],actual);
  },[catalog,info,kind]);
  const attachable=useMemo(()=>isAE(scope)?catalogEntries(data.items,info,scope,library,single):catalog,[scope,data.items,info,library,single,catalog]);
  const models=useMemo(()=>catalog.map(row=>row.p),[catalog]);
  const scopeOf=useMemo(()=>cabinetView(data.items,info),[data.items,info]);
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
  const region=useRef<HTMLElement>(null);
  const removal=useRef<RemovalHandle>(null);
  const {directory,failed,reload}=useCatalogDirectory(manage);
  const ae=manage&&isAE(scope);
  const registry=useMemo(()=>ae?modelRegister(data.items,directory,scope,query.hand):undefined,[ae,data.items,directory,scope,query.hand]);
  const [evidence,explain]=useState("");
  const verdicts=useMemo(()=>{
    const map=new Map(catalog.map(row=>[row.id,verdict(row,scope,query.hand||"",directory)]));
    if(ae){
      const groups=specificationGroups(catalog.map(r=>r.p),specificationKey);
      for(const members of groups.values()){
        // A price-only drawing is not another installation. Independent
        // specifications must each have a valid match on the requested door.
        const entries=members.filter(p=>!parents.has(p.id)||parents.get(p.id)===p).map(p=>map.get(p.id)!);
        const specGap=entries.some(v=>v.full||v.partial)&&entries.some(v=>!v.full&&v.cells.some(c=>c.counts));
        const guard=entries.find(v=>v.guard)?.guard;
        for(const v of entries){
          if(entries.length>1&&specGap){v.partial=true;v.specGap=true;}
          if(guard)v.guard=guard;
        }
      }
    }
    return map;
  },[catalog,directory,scope,query.hand,ae,specificationKey,parents]);
  const projected=useMemo(()=>ae?catalog.map(r=>configured(r,verdicts.get(parents.get(r.id)?.id??r.id))):catalog,
    [ae,catalog,verdicts,parents]);
  const progress=useMemo(()=>doors(scope,query.hand).map(key=>{
    if(registry){
      const cells=registry.active.flatMap(g=>g.cells.filter(c=>c.key===key&&c.shown));
      return {key,confirmed:cells.filter(c=>c.done).length,total:cells.length,issue:cells.filter(c=>c.kind==="issue").length,
        trial:cells.filter(c=>c.kind==="trial").length};
    }
    const covered=new Map<string,Cell>();
    const rank=(c:Cell)=>c.kind==="issue"?3:c.kind==="pending"?2:c.kind==="trial"?1:0;
    for(const {p,id} of catalog){
      if(parents.has(id)&&parents.get(id)!==p||!assigned(scopeOf(p),info,scope))continue;
      const cell=verdicts.get(id)?.cells.find(c=>c.key===key);
      if(!cell?.counts)continue;
      const group=specificationKey(p),previous=covered.get(group);
      if(!previous||rank(cell)>rank(previous))covered.set(group,cell);
    }
    const entries=[...covered.values()];
    return {key,confirmed:entries.filter(c=>c.done).length,total:entries.length,
      issue:entries.filter(c=>c.kind==="issue").length,trial:entries.filter(c=>c.kind==="trial").length};
  }),[scope,query.hand,catalog,info,verdicts,specificationKey,parents,scopeOf,registry]);
  const matchedItems=new Map<string,PriceRecord>();
  const [selectedSpecs,setSelectedSpecs]=useState<Record<string,string>>({});
  const [selectedSizes,setSelectedSizes]=useState<Record<string,string>>({});
  const pricesByItem=useMemo(()=>new WeakMap<PriceRecord,PriceOption[]>(),[library,hidden]);
  const variants=useMemo(()=>{
    const sizes=new Map<string,PriceOption[]>();
    for(const {p} of catalog){
      if(p.priceHidden||!p.facePrices?.length)continue;
      const previous=pricesByItem.get(p);
      if(previous){
        if(previous.length)sizes.set(p.id,previous);
        continue;
      }
      const rule=selectedRule(library,p.costRule?.rule);
      if(!rule)continue;
      const options:PriceOption[]=[];
      for(const {dims,spec} of modelPriceRows([p],library)){
        if(!dims)continue;
        const trial=boundCost(p,library,dims);
        if(!trial.face||trial.faceIssue||!validSale(trial.sale))continue;
        options.push({spec,price:trial.total,face:Number(trial.sale),override:trial.face,
          key:JSON.stringify([p.id,rule.dimensions.map(d=>dims[d])])});
      }
      pricesByItem.set(p,options);
      if(options.length)sizes.set(p.id,options);
    }
    return sizes;
  },[catalog,library,pricesByItem]);
  const specFamilies=useMemo(()=>specificationGroups(models,specificationKey),[models,specificationKey]);
  const sizeHits=new Map<string,NonNullable<ReturnType<typeof variants.get>>[number]>();
  const eligible=new Set<string>();
  const candidates=projected.filter(r=>{
    if(purchaseRates.has(r.id)&&(query.rate||query.face))return false;
    const sizes=variants.get(r.id);
    if(sizes){
      const preferred=data.displayDefaults?.[familyAnchor(specFamilies.get(specificationKey(r.p))??[r.p])];
      const rule=selectedRule(library,r.p.costRule?.rule);
      const exact=sizes.filter(v=>matchingPart({...r,...v,text:r.text+" "+normalize(v.spec)},query,words));
      for(const v of exact)eligible.add(v.key);
      if(matchingPart(r,query,words))eligible.add(r.id);
      const selected=selectedSizes[r.id];
      const choice=exact.find(v=>v.key===selected)??(!selected&&preferred?.dims&&matchesDisplay(r.p,preferred)&&rule?
        exact.find(v=>sameDims(rule,v.override!.dims,preferred.dims!)):undefined);
      const hit=choice??(!matchingPart(r,query,words)?exact[0]:undefined);
      if(hit){sizeHits.set(r.id,hit);r={...r,...hit,text:r.text+" "+normalize(hit.spec)};}
    }
    const match=matchingPart(r,query,words);
    if(!match)return false;
    if(r.group?.paired)matchedItems.set(r.id,match.p);
    const model=parents.get(r.id);
    const owner=scopeOf(model?.kind==="auxiliary"?model:r.p);
    if(!assigned(owner,info,scope))return false;
    if(query.origin&&query.origin!=="all"&&sourceOf(owner)!==query.origin)return false;
    if(!scope&&query.affiliation&&(query.affiliation==="已关联"?!owner.targets?.length:affiliation(owner)!==query.affiliation))return false;
    const value=verdicts.get(owner.id);
    if(manage&&isAE(scope)){
      if(query.assembly&&(!directory||!matchesAssembly(value,query.assembly)))return false;
      if(query.assembly==="安全清理"&&(failed||data.syncIssue))return false;
      if(query.automatic&&(!directory||!value?.automatic||!value.full))return false;
    }
    if(!query.progress.length)return true;
    const states=listProgress(r,info,scope);
    return query.progress.every(value=>states.some(s=>s===value));
  }).map(r=>r.p);
  const manager=useMaterials(data,kind,JSON.stringify(query),[],candidates,true,undefined,
    (items,key)=>removal.current?.open(items,key),scopeOf);
  const structureOf=(p:PriceRecord)=>parents.get(p.id)?.kind==="auxiliary"?parents.get(p.id)!:p;
  const display=useMemo(()=>{

    const result=new Map<string,string>();
    if(!data.displayDefaults)return result;
    for(const [key,items] of specFamilies){
      const saved=data.displayDefaults[familyAnchor(items)];
      const match=saved&&items.find(p=>!p.priceHidden&&matchesDisplay(p,saved));
      if(!match||!saved)continue;
      result.set(key,saved.id);
    }
    return result;
  },[specFamilies,data.displayDefaults]);
  const families=useMemo(()=>{
    const members=specificationPrices(catalog.map(row=>row.p),specificationKey);
    return new Map([...members].map(([key,items])=>[key,modelPriceRows(items,library)]));
  },[catalog,library,specificationKey]);
  // Independent purchased models keep their own face-price editor when grouped.
  const pricesFor=(item:PriceRecord)=>item.kind==="auxiliary"&&!parents.has(item.id)
    ?undefined:families.get(specificationKey(item));
  // Filter first so an exact code or size search selects that archive, even in a collapsed family.
  const groups=specificationGroups(manager.rows.filter(p=>inArea(structureOf(p),query.category)),specificationKey);
  // Keep the family in place when switching from a priced variant to an unpriced one.
  const byId=new Map(projected.map(row=>[row.id,row]));
  // A purchased specification supplies the prices, while the model owns the
  // thumbnail, assembly approval, cabinet types and batch actions.
  const activeRates=new Map<string,Entry>();
  const presented=Array.from(groups,([key,items])=>{
    const head=parents.get(items[0].id);
    if(head?.kind==="auxiliary"){
      const choices=orderedSpecifications(purchaseRates.get(head.id)!,key);
      const hits=choices.filter(p=>items.includes(p));
      const available=hits.length ? hits : choices;
      const rate=available.find(p=>p.id===selectedSpecs[key])??available.find(p=>p.id===display.get(key))??available[0];
      const priceRow=byId.get(rate.id)!;
      activeRates.set(head.id,priceRow);
      return {...byId.get(head.id)!,price:priceRow.price,face:priceRow.face,spec:priceRow.spec,
        assembly:verdicts.get(head.id)!.label};
    }
    const p=items.find(item=>item.id===selectedSpecs[key])??
      items.find(p=>p.id===display.get(key))??items.find(parentDrawing)??items[0];
    const entry=byId.get(p.id)!;
    // An AE price specification can be purchased or made. Keep its price
    // editor on the real SKU, and its image and mount action on the drawing.
    const drawing=parents.get(p.id);
    if(drawing&&drawing!==p){
      const owner=byId.get(drawing.id)!;
      activeRates.set(owner.id,entry);
      return {...owner,price:entry.price,face:entry.face,spec:entry.spec,assembly:verdicts.get(owner.id)!.label};
    }
    if(entry.linkedRate)activeRates.set(p.id,entry.linkedRate);
    return {...entry,...sizeHits.get(p.id),assembly:verdicts.get(p.id)!.label};
  });
  // The column menus must describe the whole catalogue before the scroll window
  // slices it, including the material of the currently displayed variant.
  const fields:Record<string,(row:typeof presented[number])=>string>={
    name:r=>r.name,spec:rowSpec,assembly:r=>r.assembly,
  };
  const activeColumns=Object.keys(fields).filter(k=>list&&columnFilters[k]&&!layout.hidden.includes(k)&&
    (k!=="assembly"||manage&&scope!=="AE"));
  const entries=activeColumns.length?presented.filter(row=>activeColumns.every(k=>fields[k](row)===columnFilters[k])):presented;
  const visible=new Set(entries.map(row=>row.id));
  function labelFor(p:PriceRecord,raw?:string){
    const {spec,metal}=facts(p,raw||specificationLabel(p),p.costRule?.material||p.material||"");
    return [spec,metal].filter(v=>v&&v!=="—").join(" · ")||"—";
  }
  function specPicker({p,name,group}:Entry){
    if(group?.paired)return null;
    const key=specificationKey(p);
    const possible=purchaseRates.get(p.id);
    const matches=groups.get(key);
    const priced=possible?.filter(item=>matches?.includes(item));
    const options=priced?.length?priced:possible??matches;
    if(purchaseRates.has(p.id)||parents.has(activeRates.get(p.id)?.id??""))p=activeRates.get(p.id)?.p??p;
    if(!options)return null;
    const choices=orderedSpecifications(options,key).flatMap(item=>[
      {item,id:item.id,label:labelFor(item)},
      ...(variants.get(item.id)??[]).map(v=>({item,id:v.key,label:labelFor(item,v.spec)})),
    ]).filter(c=>!variants.has(c.item.id)||eligible.has(c.id));
    if(choices.length<2)return null;
    const current=sizeHits.get(p.id)?.key??p.id;
    const title=choices.find(c=>c.id===current)?.label??labelFor(p,sizeHits.get(p.id)?.spec);
    return <label className="pc-size-picker" data-overflow-tip={title}>
      {list&&<span aria-hidden="true">{title}</span>}
      <select value={current} aria-label={name+"规格 "+title} title={list?undefined:title}
        disabled={writing||!!price||manager.batch}
        onChange={event=>{
          const choice=choices.find(c=>c.id===event.currentTarget.value);
          if(!choice)return;
          const id=choice.item.id;
          if(list&&columnFilters.spec)filterColumns(old=>({...old,spec:""}));
          setSelectedSpecs(old=>({...old,[key]:id}));
          setSelectedSizes(old=>({...old,[id]:choice.id}));
          mark(parents.get(id)?.kind==="auxiliary"?parents.get(id)!.id:id);
        }}>
        {choices.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
      </select>
    </label>;
  }
  useLayoutEffect(()=>{
    if(!reflectSpec)return;
    reflectSpec.current=(item,key)=>{
      setSelectedSpecs(old=>({...old,[specificationKey(item)]:item.id}));
      setSelectedSizes(old=>({...old,[item.id]:key}));
    };
    return ()=>{reflectSpec.current=null;};
  },[reflectSpec,specificationKey]);
  const ordered=sortDataTableRows(entries,sort??null);
  const rows=ordered.map(r=>r.p);
  const ids=rows.map(r=>r.id);
  useLayoutEffect(()=>{
    if(visibleOrder)visibleOrder.current=ids;
    if(!preferredSpecs)return;
    const active=new Map<string,string>();
    for(const row of ordered){
      const key=specificationKey(row.p);
      const rate=activeRates.get(row.id)?.p??row.p;
      // Keep explicit SKU and exact search hits ahead of the family preference.
      const size=sizeHits.get(rate.id);
      if(size||selectedSpecs[key]===rate.id||words.length||query.rate||query.face||query.formula)
        active.set(row.id,size?.key??rate.id);
    }
    preferredSpecs.current=active;
  },[ids,visibleOrder,preferredSpecs,ordered,activeRates,groups,selectedSpecs,specificationKey,words]);
  // A pair has no single editable price, assignment or configuration.
  const actionRows=ordered.filter(r=>!r.group?.paired).map(r=>r.p);
  function cellFor(row:Entry,kind:Field):PriceCell{
    const entry=activeRates.get(row.id)??row;
    const {p,formula,reason,faceIssue}=entry;
    const face=kind==="sale"&&formula&&p.facePrices?.length?
      sizeHits.get(p.id)?.override??boundCost(p,library).face:undefined;
    return {key:p.id+"/"+kind,p,field:kind,face,label:row.name+" "+labelFor(p,sizeHits.get(p.id)?.spec),
      value:kind==="cost"?entry.price:entry.face,issue:kind==="cost"?reason:faceIssue,
      locked:manager.batch||!!row.group?.paired||!!(formula&&(kind==="cost"||!data.canMaintainFaces))};
  }
  const picked=manager.selected.filter(k=>visible.has(k));

  function resetTop(){
    memory.current.top=0;
    if(grid.current)grid.current.scrollTop=0;
  }
  function update(patch:Partial<Query>){
    if("origin" in patch||"hand" in patch)filterColumns({});
    if(patch.origin==="auxiliary")patch={...patch,formula:""};
    resetTop();setQuery(old=>({...old,...patch}));edit("");
  }
  function arrange(partial:Partial<Layout>){
    if(partial.hidden)filterColumns(old=>Object.fromEntries(Object.entries(old).filter(([key])=>!partial.hidden!.includes(key))));
    if(partial.hidden&&sort&&partial.hidden.includes(sort.key))sortBy(undefined);
    saveLayout(old=>({...old,...partial}));
  }
  function reset(){
    filterColumns({});setQuery({...emptyQuery,origin:query.origin,hand:query.hand});edit("");resetTop();manager.batchMode(false);
  }
  function open(p:PriceRecord,trigger:HTMLElement,editArchive=false){
    mark(p.id);
    onOpen(matchedItems.get(p.id)??p,ids,trigger,editArchive);
  }
  function common(row:Entry){
    const guard=ae?verdicts.get(row.id)?.guard:undefined;
    return {row,info,manager,manage,launch,open,guard,explain:()=>explain(row.id),preview:(p:PriceRecord)=>{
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
    const kind=mode==="cost"?"cost":"sale";
    const cell=cellFor(row,kind);
    if(row.group?.paired){
      const total=cell.value;
      return <button type="button" className="mr-price" title="查看或修改整套价格" aria-label={row.name+" · "+(kind==="sale"?"面价":"单价")+" · "+(total==null?"无":amount(total)+" / 套")}
        onClick={e=>open(row.p,e.currentTarget)}>{list?<TableAmount value={total} field={kind}/>:<span className="mr-value" data-empty={total==null||undefined}>
          {total==null?(kind==="sale"?"无":"—"):amount(total)+" / 套"}</span>}</button>;
    }
    return <Rate cell={cell} table={list} editing={price===cell.p.id&&field===kind} busy={writing||receipt.undoing}
      start={()=>{mark(row.id);setField(kind);edit(cell.p.id);}} lock={lock} report={receipt.set}
      inspect={manager.batch?undefined:el=>inspect(cell.p,mode,el)}
      close={direction=>{
        if(direction){
          const index=ordered.findIndex(r=>r.id===row.id);
          for(let i=index+direction;i>=0&&i<ordered.length;i+=direction){
            const next=cellFor(ordered[i],kind);
            if(canWrite(next)){mark(ordered[i].id);edit(next.p.id);return;}
          }
        }
        edit("");
      }}/>;
  }
  useEffect(()=>{
    if(scope!==memory.current.scope){resetTop();edit("");explain("");}
    if(scope&&sort?.key==="cabinet")sortBy(undefined);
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
    function save(){if(session)try{sessionStorage.setItem(session,JSON.stringify(memory.current));}catch{/* session only */}}
    window.addEventListener("pagehide",save);
    return ()=>{window.removeEventListener("pagehide",save);save();};
  },[scope,query,sort,last,session,byCode]);
  const priceVisible=visible.has(price)||[...activeRates.values()].some(rate=>rate.id===price);
  useEffect(()=>{
    if(price&&!priceVisible)edit("");
  },[price,priceVisible]);

  const libraryName="物料总库";
  function switchMode(on:boolean){
    if(on===showModels)return;
    setModels(on);
    manager.batchMode(false);edit("");explain("");filterColumns({});
    const u=new URL(location.href);
    if(on)u.searchParams.set("layout","models");else u.searchParams.delete("layout");
    history.replaceState(history.state,"",u);
  }
  const controls={manager,specificationKey,info,manage,hidden,modelMode,switchMode,
    compact,condense,launch,columnCount:activeColumns.length,
    rememberMode:(v:string)=>{if(storage)try{localStorage.setItem(storage+".layout",v);}catch{/* optional */}},
    kind:query.origin==="auxiliary"?"auxiliary" as const:kind,rows,query,update,layout,arrange,reset,categories,firstCategories,
    tryCost:library?.rules.length&&library.materials.length?(origin:HTMLButtonElement)=>setTrial({mode:"cost",origin}):undefined,
    order:sort?"":byCode?"code":"priced",orderBy:(code:boolean)=>{resetTop();sortBy(undefined);setByCode(code);resetSort(n=>n+1);},
    canMaintain:!!data.canMaintain&&!hidden&&actionRows.some(editable),list,showList:(on:boolean)=>{resetTop();edit("");filterColumns({});showList(on);}};
  function rowSpec(row:Entry){
    const p=activeRates.get(row.id)?.p??row.p;
    return row.group?.paired?row.spec:labelFor(p,sizeHits.get(p.id)?.spec);
  }
  const columns:DataColumn<Entry>[]=[{key:"name",label:"物料名称 / 型号",render:(_,row)=>
    <><Identity {...common(row)}
      selected={manager.batch?picked.includes(row.id):last===row.id}/>{layout.hidden.includes("spec")&&specPicker(row)}</>}];
  if(!layout.hidden.includes("spec"))columns.push({key:"spec",label:"规格 / 材质",render:(_,r)=>specPicker(r)??
    <span className="pc-spec" data-overflow-tip={rowSpec(r)}>
      {rowSpec(r)}
    </span>});
  columns.push({key:"unit",label:"单位",sortable:false,disableNameFilter:true,render:(_,r)=>
    <span className="pc-unit">{r.group?.paired?"套":(activeRates.get(r.id)?.p??r.p).unit||"—"}</span>});
  if(!hidden&&!layout.hidden.includes("price"))columns.push({key:"price",label:"单价（元）",numeric:true,render:(_,r)=>
    <><small className="pc-money-caption">{costLabel(r.p.kind)}</small>{rate(r,"cost")}</>});
  if(!hidden&&!layout.hidden.includes("face"))columns.push({key:"face",label:"面价（元）",numeric:true,render:(_,r)=>
    <><small className="pc-money-caption">面价</small>{rate(r,"faces")}</>});
  function locate(id:string,cell:Cell){
    explain("");
    mark(id);
    manager.review(cell.preview,false,cell.key,cell.done||cell.kind==="trial");
  }
  function badge(row:Entry){
    const p=row.p;
    const value=verdicts.get(p.id)!;
    if(!manage||layout.hidden.includes("assembly"))return null;
    if(failed&&!directory)return <span className="ae-empty" aria-label="装配记录未同步">—</span>;
    if(!directory)return <span className="ae-empty" aria-label="正在读取装配记录">…</span>;
    return <MatchBadge wide={list&&scope==="AE"} value={value} name={row.name} id={p.id}
      onClick={manager.batch||!value.cells.some(c=>c.label!=="—")?undefined:(_,cell)=>{
        if(cell&&(cell.done||cell.kind==="trial"))locate(p.id,cell);
        else explain(p.id);
      }}/>;
  }
  if(manage&&!layout.hidden.includes("assembly")){
    columns.push({key:"assembly",label:scope==="AE"?"左开　右开　双开":"装配状态",
      ...(scope==="AE"?{sortable:false,header:<span className="pc-hands"><span>左开</span><span>右开</span><span>双开</span></span>}:{}),render:(_,r)=>badge(r)});
    if(scope==="AE")columns.push({key:"method",label:"装配方式",sortable:false,disableNameFilter:true,
      render:(_,r)=>directory?<AssemblyMethod value={verdicts.get(r.id)!}
        show={manager.batch?undefined:()=>explain(r.id)}/>:<span className="ae-empty">{failed?"—":"…"}</span>});
  }
  if(!scope)columns.push({key:"cabinet",label:"适用柜型",render:(_,r)=><ScopeTags {...common(r)}/>});
  columns.push(
    {key:"config",label:"配置属性",render:(_,r)=><Rule {...common(r)} matched={matchedItems.get(r.id)}/>},
    {key:"actions",label:"操作",sortable:false,render:(_,r)=><Actions {...common(r)}/>});

  for(const column of columns){
    const key=column.key;
    if(!fields[key]||key==="assembly"&&scope==="AE")continue;
    const values=presented.map(fields[key]).filter(Boolean);
    column.sortable=false;
    column.header=<TableColumnFilter label={column.label} allLabel={"全部"+column.label}
      value={columnFilters[key]||""} options={tableOptions(values)} onChange={value=>{
        resetTop();edit("");filterColumns(old=>({...old,[key]:value}));
      }}/>;
  }

  return <section ref={region} className="price-catalog pc-library mh-library" data-density={list&&compact?"compact":"normal"} aria-label={libraryName}>
    {toolbarHost&&createPortal(<CatalogTools {...controls}/>,toolbarHost)}
    <Filters {...controls} add={<AddMaterials {...controls}/>}>
      <HubHeader {...controls} progress={progress} ready={!!directory?.materialAssembly&&!registry?.stale&&!failed&&!data.syncIssue}/>
      {(data.syncIssue||failed)&&<button className="mh-sync-retry" type="button"
        title="仅重新读取数据，不会重复提交移出操作" onClick={()=>{
          if(data.syncIssue)data.retrySync();
          if(failed)reload();
        }}>
        <span role="status">{data.syncIssue?"物料同步中断":"装配同步中断"}</span>重试
      </button>}
    </Filters>
    {evidence&&byId.has(evidence)&&manage&&<AssemblyDetails name={byId.get(evidence)!.name} value={verdicts.get(evidence)!}
      close={()=>explain("")} review={cell=>locate(evidence,cell)}
      findSupport={search=>{explain("");launch({mode:"assign",items:[],search});}}/>}
    {layer&&manage&&<HubDialog manager={manager} info={info} layer={layer} progress={progress}
      items={attachable.filter(r=>!r.group?.paired).flatMap(r=>r.linkedRate?[r.p,r.linkedRate.p]:[r.p])} close={()=>launch(undefined)}/>}
    {manager.tools(actionRows,item=>activeRates.get(item.id)?.p??item)}
    {modelMode?<ModelManagement book={registry} manager={manager} query={query} catalog={catalog} failed={!!(failed||data.syncIssue)}
      retry={()=>{reload();data.refresh();}} reset={()=>{reset();update({origin:"all"});}} open={(p,order,el)=>onOpen(p,order,el)}/>:
    <div className="pc-content" data-fold={layout.collapsed||undefined}>
      {!layout.collapsed&&<StructureTree {...controls} items={manager.rows.map(structureOf)} keyOf={specificationKey}/>}
      <div className="pc-results">
        {!rows.length?<div className="pc-empty">
          <SearchX/><strong>{catalog.length?"没有符合条件的物料":"暂无物料档案"}</strong>
          {!!catalog.length&&<>
            <span>{libraryName}共 {new Set(models.map(specificationKey)).size} 项，分类数量随筛选条件变化。</span>
            <Button size="sm" variant="secondary" onClick={reset}>清空筛选</Button>
          </>}
        </div>:list?
          <PriceTable rowHeight={compact?38:48} key={columns.map(c=>c.key).join()+sortReset+String(compact)} rows={entries} columns={columns} layout={layout} arrange={arrange} pin={trial?.id||parents.get(price)?.id||price}
            caption={libraryName+"物料清单"} sort={sort} onSort={value=>{resetTop();sortBy(value);}}
            top={memory.current.scope===scope?memory.current.top:0} onScroll={top=>{memory.current.top=top;}}
            onOpen={(id,trigger)=>{
              const p=rows.find(v=>v.id===id);
              if(p)manager.batch&&actionRows.includes(p)?manager.toggle(id):open(p,trigger);
            }}/>:
          <MaterialGallery host={grid} rows={ordered} caption={libraryName} top={memory.current.scope===scope?memory.current.top:0}
            remember={top=>{memory.current.top=top;}} pin={trial?.id||parents.get(price)?.id||price}
            render={r=><GridCard key={r.id} specPicker={specPicker(r)} {...common(r)} evidence={badge(r)}
              rate={rate(r,"cost")} face={rate(r,"faces")}/>}/>}
      </div>
    </div>}
    {manage&&<MaterialRemoval ref={removal} region={region} info={info} scope={scope} safeOnly={ae&&query.assembly==="安全清理"} items={data.items} directory={directory}
      onRemoved={ids=>manager.clearRemoved(ids)}/>}
    {receipt.notice}
    <Preview item={preview} close={()=>show(undefined)}/>
    {trial&&(library||current)&&(!trial.id||current)&&<MaterialCostTrial library={library} item={current} initial={current?.costRule}
      modelPrices={current?pricesFor(current):undefined} mode={trial.mode} origin={trial.origin} close={closeTrial}
      onManage={allowFaces?(price,seed)=>setManageFace({price,seed}):undefined}/>}
    {allowFaces&&current&&library&&manageFace&&<FacePriceManager item={current} library={library}
      initial={manageFace.price} seed={manageFace.seed} close={()=>setManageFace(undefined)}
      saved={()=>{setManageFace(undefined);data.refresh();}}/>}
  </section>;
}
