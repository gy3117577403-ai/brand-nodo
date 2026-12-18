import {useEffect, useMemo, useState} from "react";
import {materialRequest, type MaterialCatalog} from "./price-library-api";
import {example, identity, isMain, labels, states, type Subject, type State} from "./mount-review";
import {partTitle} from "./part-review-data";
import {errorText} from "./standard-config";
import {sortDataTableRows, type SortState} from "./arc/sortable-data-table/sortable-data-table";

export type Type = "groups" | "places";
export type Entry = {id:string; name:string; active:boolean; color?:string; targets?:string[]};
export type Directory = Record<Type, Entry[]> & {links:Record<Type,Record<string,string>>; revision:string; preferenceKey?:string};
export const criteria = {
  model:"三维模型", drawing:"原始图纸", holes:"联动孔位", kit:"配套件",
  standalone:"可独立装配", revised:"未生效校正", complete:"已核对全部柜型"
};
export type Facet = keyof typeof criteria;
export type Filter = {
  scopes:string[]; places:string[]; kind:string; group:string; status:string; query:string;
  advanced:Partial<Record<Facet,boolean>>;
};
export const clearFilter:Filter={scopes:[],places:[],kind:"",group:"",status:"",query:"",advanced:{}};
export const stateOrder:State[]=["issue","missing","draft","pending","undefined","disabled","reference","confirmed"];
export const basicStates = ["","pending","draft","confirmed","issue"];
export const moreStates = ["missing","undefined","disabled","reference"] as const;
export function cleanFilter(f:Filter,d:Directory) {
  return {...f,group:["","related","reference",...d.groups.map(v=>v.id)].includes(f.group)?f.group:"",
    places:f.places.filter(id=>d.places.some(r=>r.id===id))};
}
export const modelCode=(s:Subject)=>s.scope.split(":")[0];
export const itemKey=(s:Subject,t:Type)=>t==="places"?s.key:s.item.id;
export const canReview=(s:Subject)=>s.ready&&(s.state==="pending"||s.state==="draft");
export const queueFor=(list:Subject[])=>[...new Set([...Object.keys(labels),...list.map(q=>q.scope)])]
  .flatMap(scope=>list.filter(q=>q.scope===scope));
export const tidy=(v:string)=>v.toLowerCase().replace(/\s/g,"");
export const unique=<T,>(values:T[])=>[...new Set(values)];
export function groupItems(rows:Subject[]){
  const map=new Map<string,Subject[]>();
  for(const r of rows){
    const group=map.get(r.item.id)??[];
    group.push(r);map.set(r.item.id,group);
  }
  return map;
}

type Facts=Record<string,{holes?:boolean;kit?:boolean;error?:string}>;
export function useEvidence(list:Subject[], advanced:Filter["advanced"], version:number){
  const [sources,setSources]=useState<{drawings?:string[];facts?:Facts;versions?:Map<string,string>;drawingError?:string;caseError?:string}>({});
  const needFacts=advanced.holes!==undefined||advanced.kit!==undefined;
  // A note or a confirmation without a geometry change must not rerun the whole trial list.
  const versions=useMemo(()=>new Map(list.filter(s=>s.ready).map(s=>{
    const {width,height,depth}=s.current?.dims??example(s);
    return [s.key,JSON.stringify([version,s.entry.stamp,s.entry.active?.number,width,height,depth])];
  })),[list,version]);
  const missing=useMemo(()=>list.filter(s=>s.ready&&versions.get(s.key)!==sources.versions?.get(s.key)),
    [list,versions,sources.versions]);
  useEffect(()=>{
    setSources({});
    if(!list.length)return;
    const request=new AbortController();
    materialRequest<string[]>("mount-drawings",undefined,request.signal)
      .then(drawings=>{if(!request.signal.aborted)setSources(s=>({...s,drawings}));})
      .catch(e=>{if(!request.signal.aborted)setSources(s=>({...s,drawingError:errorText(e)}));});
    return ()=>request.abort();
  },[version,!!list.length]);
  useEffect(()=>{
    if(!needFacts||!missing.length)return;
    const request=new AbortController();
    const run=async()=>{
      const cases=missing.map(s=>({...identity(s),dims:s.current?.dims??example(s)}));
      const facts:Facts={};
      for(let i=0;i<cases.length;i+=80){
        Object.assign(facts,await materialRequest<Facts>("mount-features",{cases:cases.slice(i,i+80)},request.signal));
      }
      if(!request.signal.aborted)setSources(s=>({...s,facts:{...s.facts,...facts},versions,caseError:undefined}));
    };
    run().catch(e=>{if(!request.signal.aborted)setSources(s=>({...s,caseError:errorText(e)}));});
    return ()=>request.abort();
  },[needFacts,missing,versions]);
  const facts=missing.length?undefined:sources.facts;
  return {facts,drawings:sources.drawings,problem:(needFacts&&sources.caseError)||sources.drawingError,
    loading:(needFacts&&!!missing.length)||(advanced.drawing!==undefined&&!sources.drawings),
    failures:needFacts?Object.values(facts??{}).filter(r=>r.error).length:0};
}

export function makeDirectory(list:Subject[],d:Directory,info:MaterialCatalog,f:Filter,
  evidence:ReturnType<typeof useEvidence>,sort?:SortState){
  const all=groupItems(list),catalog=info.cabinetIndex;
  const group=(s:Subject)=>d.groups.find(r=>r.id===d.links.groups[s.item.id]);
  const position=(s:Subject)=>d.places.find(r=>r.id===d.links.places[s.key])??d.places.find(r=>r.id==="unset")!;
  const name=(c:string)=>catalog[c]?.displayCode||c;
  const related=f.group==="related";
  const query=tidy(f.query);
  const candidates=list.filter(s=>{
    const item=s.item, cases=all.get(item.id)!;
    if(f.kind&&item.kind!==f.kind)return false;
    if(f.places.length&&!f.places.includes(position(s).id))return false;
    const facts=evidence.facts?.[s.key];
    const available:Record<Facet,boolean|undefined>={
      model:!!item.meshUrl,drawing:evidence.drawings?.includes(item.id),standalone:s.ready,
      revised:s.state==="draft",complete:cases.every(x=>x.ready&&x.state==="confirmed"),
      holes:s.ready?facts?.holes:false,kit:s.ready?facts?.kit:false
    };
    if(Object.entries(f.advanced).some(([key,value])=>value!==available[key as Facet]))return false;
    return !query||tidy([partTitle(item),item.code,item.name,item.specification,item.modelCode,item.category,
      item.purpose,group(s)?.name,position(s).name,s.area,s.place,s.current?.note,name(modelCode(s)),labels[s.scope]].join(" ")).includes(query);
  });
  const matches=candidates.filter(s=>!f.scopes.length||f.scopes.includes(s.scope)||
      (f.scopes.includes("*")&&s.item.targets?.includes("*"))||
      (f.scopes.includes("unbound")&&!s.item.targets?.length));
  const withState=(s:Subject)=>!f.status||f.status===s.state;
  const inGroup=(s:Subject)=>related?!isMain(s):isMain(s)&&(!f.group||
    (f.group==="reference"?s.item.selectable===false:group(s)?.id===f.group));
  const count=(rows:Subject[])=>unique(rows.map(r=>r.item.id)).length;
  const counts:Record<string,number>={};
  const counted=related?candidates.filter(isMain):matches.filter(withState);
  for(const g of d.groups)counts[g.id]=count(counted.filter(s=>isMain(s)&&group(s)?.id===g.id));
  counts[""]=count(counted.filter(isMain));
  counts.reference=count(counted.filter(s=>isMain(s)&&s.item.selectable===false));
  counts.related=count(candidates.filter(s=>!isMain(s)));
  const pool=matches.filter(inGroup);
  const totals=Object.fromEntries(["",...stateOrder].map(k=>[k,count(pool.filter(s=>!k||s.state===k))]));
  const progress=pool.filter(s=>s.ready);
  const rows=[...groupItems(pool.filter(withState))].map(([id,visible])=>{
    const cases=all.get(id)!;
    const first=[...visible].sort((a,b)=>stateOrder.indexOf(a.state)-stateOrder.indexOf(b.state))[0];
    const p=first.item;
    const locations=unique(visible.map(position));
    // Always obtain the complete applicable range, independently of the active queue.
    const models=unique(cases.filter(isMain).map(modelCode));
    const badges=p.targets?.includes("*")?["*",...models]:models;
    const confirmed=cases.filter(s=>s.ready&&s.state==="confirmed").length;
    const problems:string[]=[];
    if(!p.meshUrl)problems.push("缺少三维模型");
    if(isMain(first)&&p.selectable!==false){
      if(locations.some(v=>v.id==="unset"))problems.push("安装位置待定义");
      if(evidence.drawings&&!evidence.drawings.includes(id)&&p.kind==="accessory")problems.push("尚未匹配原始图纸");
      if(first.state==="undefined"||first.state==="disabled")problems.push(first.reason);
      if(first.state==="issue"||first.state==="missing")problems.push(first.current?.note||states[first.state]);
      if(!first.current&&first.entry.history.length)problems.push("模型或规则已更新，需重新核对");
      if(evidence.facts?.[first.key]?.error)problems.push(evidence.facts[first.key].error!);
    }
    return {id,first,p,cases,visible,confirmed,locations,badges,problems,
      title:partTitle(p),place:locations.map(x=>x.name).join(" / "),
      cabinet:models.map(name).join(" / "),status:states[first.state]};
  });
  const ordered=queueFor(sortDataTableRows(rows,sort??null).flatMap(r=>r.visible));
  const pending=ordered.filter(s=>canReview(s)||(s.ready&&s.state===f.status&&["issue","missing"].includes(f.status)));
  return {rows,ordered,pending,pool,progress,done:progress.filter(s=>s.state==="confirmed").length,
    counts,totals,name,related,independent:count(progress),reference:count(pool.filter(r=>r.item.selectable===false))};
}
export type View=ReturnType<typeof makeDirectory>;
export type Row=View["rows"][number];
