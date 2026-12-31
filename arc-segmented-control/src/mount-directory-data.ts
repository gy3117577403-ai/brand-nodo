import {catalogSnapshot} from "./material-network";
import {braceVariants} from "./door-brace";
import {isScopeChange, materialsChanged} from "./material-events";
import {permitsLockSelection} from "./door-lock-policy";
import {confirmed,proofLabels,statusFor} from "./assembly-evidence";
import {assemblyIndex,childItem,type Child} from "./welded-assemblies";
import {startTransition, useEffect, useMemo, useState} from "react";
import {materialRequest, PriceRequestError, type MaterialCatalog, type PriceRecord} from "./price-library-api";
import {cabinetShortName} from "./material-zone";
import {example, identity, isMain, labels, states, type Subject, type State} from "./mount-review";
import {isLeaf as leafId,knownSupport,leafNames,type Design,type MountRegistry} from "./mount-registry";
import {hardware} from "./assembly-layout";
import type {InnerPostRule} from "./inner-door-layout";
import type {StudRule} from "./mount-layout";
import type {EarthRule} from "./structure-layout";
import {partTitle} from "./part-review-data";
import {errorText} from "./standard-config";
import {sortDataTableRows, type SortState} from "./arc/sortable-data-table/sortable-data-table";

export type Type = "groups" | "places";
export type Entry = {id:string; name:string; active:boolean; color?:string; targets?:string[]};
export type AssemblyKind="default"|"linked"|"select"|"issue"|"trial"|"pending";
export type ModelIndexRecord={
  name:string;group:string;code:string;version:number|null;model:string;present:boolean;
  issue:string;host:string;structural:string;matches:string[];nameIssue:boolean;saved?:boolean;
  removed?:{batch:number;date:string;targets:string[];retained?:boolean;previous?:string[]}|null;
};
export type AssemblyState={kind:AssemblyKind;technical?:boolean;configured?:boolean;sales?:boolean;
  nameIssue?:boolean;source?:string;usage?:string;label:string;why:string;config:string;preview:string;guard?:string;support?:string;affectsOthers?:boolean};
export type AssemblyEntry={version:number;candidate?:boolean;doors:Record<string,AssemblyState>};
export type Directory = Record<Type, Entry[]> & {
  materialAssembly?:Record<string,AssemblyEntry>;
  modelIndex?:Record<string,ModelIndexRecord>;
  adaptations?:Record<string,{version:number|null;managementVersion:number;admitted:string[];available:string[];scopes:string[];kit?:string;conflict?:string;expired?:string[];matchToken:string;
    quick?:Record<string,import("./mount-quick").Choice>;linked?:boolean;
    control?:"lamp"|"sensor"|"bracket";support?:"holder";structural?:"AE03"}>;
  roofSample?:{id:string;scopes:string[]};
  hingeJointRule?:import("./hinge-layout").HingeJoint["rule"];
  foamRule?:import("./ae-linkage").FoamRule;
  lockBraceRule?:import("./door-brace").LockBraceRule;
  liftRule?:typeof import("./ae-linkage.json").liftRule;
  stayRule?:typeof import("./ae-linkage.json").stayRule;
  railRule?:typeof import("./ae-linkage.json").railRule;
  mountPlateRule?:import("./cabinet-plate").PlateRule;
  doorStripRule?:import("./door-strip").StripRule;
  doorBraceRule?:import("./door-brace").DoorBraceRule;
  outerDoorRule?:import("./structure-layout").OuterDoorRule;
  wallRule?:import("./fixing-layout").WallRule;
  outfitFastenerRule?:typeof import("./ae-linkage.json").outfitFastenerRule;
  baseWindowRule?:typeof import("./ae-linkage.json").baseWindowRule;
  liftingRule?:import("./fixing-layout").LiftingRule;
  flatEntryRule?:import("./entry-layout").EntryRule;
  entryRule?:import("./entry-layout").EntryRule;innerPostRule?:InnerPostRule;studRule?:StudRule;earthRule?:EarthRule;
  links:Record<Type,Record<string,string>>&{boards?:Record<string,string[]>};
  registry?:MountRegistry;formerPlaces?:Record<string,string[]>;revision:string;preferenceKey?:string
};
export const boardIds=(d:Directory,key:string)=>d.links.boards?.[key]??[d.links.places[key]??"unset"];
function leafRows(design?:Design):Entry[]{
  const list=design?design.boards.filter(b=>b.type==="door"&&b.hand):
    Object.entries(leafNames).map(([hand,name])=>({id:"door:"+hand,name}));
  return list.map(({id,name})=>({id,name,active:true}));
}
export function divided(d:Directory,scope:string){
  return (d.registry?.cabinets[scope.split(":")[0]]?.leaves??(scope==="AE-202"?2:1))>1;
}

// The directory holds material/hand labels. Leaf names only narrow the double-door views.
// Do not infer a door hand from a rod code or from an unbound reference.
export function boardEntries(d:Directory,s:Subject):Entry[]{
  const active=s.entry.active;
  if(active?.sites){
    const original=boardEntries(d,{...s,entry:{...s.entry,active:{...active,sites:undefined}}});
    const all=Object.values(active.sites);
    const entries=Object.keys(active.sites).filter(k=>/^\d+$/.test(k)).length<all[0].count?[...original]:[];
    for(const {placement:p} of all){
      if(p.host)entries.push({id:"parent:"+p.host.id,name:p.host.name,active:true,color:"#0f766e"});
      else{
        entries.push(...d.places.filter(r=>r.id===(leafId(p.board)?"door":p.board)));
        if(leafId(p.board))entries.push(...leafRows(d.registry?.cabinets[s.scope.split(":")[0]])
          .filter(l=>l.id===p.board).map(l=>({...l,color:"#0f766e",active:true})));
      }
    }
    return [...new Map(entries.map(e=>[e.id,e])).values()];
  }
  const target=active?.placement;
  // Keep manual directory labels intact. A released installation takes precedence
  // only for the matching model, hand and version while it remains current.
  if(target?.kind==="panel"&&target.host)
    return [{id:"parent:"+target.host.id,name:target.host.name,active:true,color:"#0f766e"}];
  const ids=target?.kind==="panel"?[leafId(target.board)?"door":target.board]:
    target?.kind==="window"?["baseKit"]:boardIds(d,s.key);
  const entries=d.places.filter(r=>ids.includes(r.id));
  const door=entries.find(r=>r.id==="door");
  if(!door||!divided(d,s.scope))return entries;
  const leaves=leafRows(d.registry?.cabinets[s.scope.split(":")[0]]);
  const both=hardware(s.item)==="tube";
  const faces=leaves.filter(l=>both||l.id==="door:"+s.rule?.face);
  return [...entries,...faces.map(l=>({...l,color:door.color,active:door.active}))];
}
export function displayBoards(entries:Entry[],dual:boolean){
  const specific=dual&&entries.some(e=>leafId(e.id));
  return entries.filter(e=>specific?e.id!=="door":!leafId(e.id));
}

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
export const adaptationTabs=[{value:"done",label:"已匹配"},{value:"todo",label:"未匹配"}] as const;
export const stage=(f:Filter)=>f.status==="todo"?"todo":"done";

export function canPreviewRule(d:Directory,p:PriceRecord,scope:string){
  const r=d.adaptations?.[p.id];
  return !!r?.admitted?.includes(scope)&&r.version===(p.version??null)&&r.managementVersion===(p.managementVersion??0)&&!!r.available?.includes(scope);
}

// Keep physical records for geometry. One match action covers the complete pair.
export function matchMembers(d:Directory,p:PriceRecord){
  const record=d.adaptations?.[p.id];
  if(!record)return [];
  return record.kit?Object.values(d.adaptations!).filter(r=>r.kit===record.kit):[record];
}

export function adapted(d:Directory,p:PriceRecord,scope:string){
  return canPreviewRule(d,p,scope)&&!!d.adaptations?.[p.id]?.scopes.includes(scope);
}

// In a family view a material can be fitted on a subset of doors. Selection
// and rendering still require the exact cabinet and hand below.
export function matchedScopes(d:Directory|undefined,p:PriceRecord,model=""){
  if(!d)return [];
  return (d.adaptations?.[p.id]?.admitted??[]).filter(s=>
    (!["AE-101","AE-202"].includes(model)||s.split(":")[0]===model)&&adapted(d,p,s));
}

export function loadAdaptations(signal:AbortSignal,background=false) {
  const catalog=background?{background}:undefined;
  // The hub needs the live configuration and dependency projection. CAD and
  // sales continue to consume only the technical directory.
  return catalogSnapshot(background?"material-assembly":"engineering-adaptations",
    request=>materialRequest<Directory>(background?"mount-directory?purpose=materials":"mount-directory",undefined,request,catalog),signal,catalog);
}

// Keep the last complete set while refreshing. Do not empty a filtered
// material list while a new receipt is being reconciled.
export function useCatalogDirectory(enabled:boolean) {
  const [version, retry] = useState(0);
  const [directory, store] = useState<Directory>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!enabled) { store(undefined); fail(false); return; }
    let timer: number | undefined;
    let read: AbortController | undefined;
    let lastSuccess = 0;
    function load() {
      timer = undefined;
      read?.abort();
      const controller = new AbortController();
      read = controller;
      const {signal} = controller;
      loadAdaptations(signal, true).then(value => {
        if (signal.aborted) return;
        lastSuccess = Date.now();
        startTransition(() => { store(value); fail(false); });
      }).catch(error => {
        if (signal.aborted) return;
        lastSuccess = 0;
        if (error instanceof PriceRequestError && [401,403].includes(error.status)) store(undefined);
        fail(true);
      }).finally(() => { if (read === controller) read = undefined; });
    }
    function schedule(event: Event) {
      // A fully detached group no longer participates in any AE match. Only
      // revalidate when another visible scope or a related fitting can change.
      if (isScopeChange(event) && !event.recheck && event.batch) {
        // Only a complete detach with no live dependants can use this path.
        const batch=event.batch;
        store(prev=>{
          if(!prev?.modelIndex||!prev.materialAssembly)return prev;
          const modelIndex={...prev.modelIndex},materialAssembly={...prev.materialAssembly};
          const adaptations={...prev.adaptations};
          for(const [id,change] of event.changes){
            const info=modelIndex[id],old=materialAssembly[id],match=adaptations[id];
            if(!info||info.removed||old?.version!==change.before.version)continue;
            const targets=Array.from(new Set(Object.keys(old.doors).map(s=>s.split(":")[0])));
            modelIndex[id]={...info,matches:[],removed:{batch,date:"",targets,
              retained:info.saved||!!info.matches.length,previous:info.matches}};
            delete materialAssembly[id];
            if(match)adaptations[id]={...match,managementVersion:change.after.version,admitted:[],available:[],scopes:[]};
          }
          return {...prev,modelIndex,materialAssembly,adaptations};
        });
        return;
      }
      if (event.type === "focus" && (read || timer !== undefined || Date.now() - lastSuccess < 4000)) return;
      read?.abort();
      clearTimeout(timer);
      timer = window.setTimeout(load, 240);
    }
    load();
    window.addEventListener(materialsChanged, schedule);
    window.addEventListener("focus", schedule);
    window.addEventListener("nodo:review-closed", schedule);
    return () => {
      read?.abort();
      clearTimeout(timer);
      window.removeEventListener(materialsChanged, schedule);
      window.removeEventListener("focus", schedule);
      window.removeEventListener("nodo:review-closed", schedule);
    };
  }, [enabled, version]);
  return {directory:enabled ? directory : undefined, failed:enabled && failed, reload:()=>{fail(false);retry(n=>n+1);}};
}

// Both the structure panel and the assembly list offer only independent,
// adapted replacements. Keep the full catalogue for geometry and fit checks.
export function replacementChoices(records:PriceRecord[],scope:string,book?:Directory){
  return !scope?records:!book?[]:records.filter(p=>permitsLockSelection(p)&&adapted(book,p,scope)&&!book.adaptations![p.id].linked);
}

export function useReplacementChoices(records:PriceRecord[],scope:string){
  const [book,set]=useState<Directory>();
  useEffect(()=>{
    if(!scope)return;
    let ac:AbortController|undefined;
    const read=()=>{
      ac?.abort();
      ac=new AbortController();
      const {signal}=ac;
      set(undefined);
      loadAdaptations(signal).then(d=>{if(!signal.aborted)set(d);}).catch(()=>{});
    };
    read();
    window.addEventListener(materialsChanged,read);
    return ()=>{ac?.abort();window.removeEventListener(materialsChanged,read);};
  },[!!scope]);
  return useMemo(()=>replacementChoices(records,scope,book),[scope,records,book]);
}

import {kitWords,type TechnicalPair} from "./assembly-kits";
function directoryTitle(item:PriceRecord){
  if(item.code==="FJ.A4")return "A4 资料盒（图纸版）";
  if(/^JN-ATT-01[01](-SS)?$/.test(item.code))
    return partTitle(item)+(item.code.endsWith("-SS")?"（304）":"（碳钢）");
  return partTitle(item);
}

// Only admitted records without a technical case need a placeholder.
function directorySubjects(list:Subject[],items:PriceRecord[]):Subject[]{
  const known=new Set(list.map(s=>s.item.id));
  return list.concat(items.filter(p=>!known.has(p.id)).map((item):Subject=>({
    item,scope:"reference",key:item.id+"@reference",state:"reference",ready:false,
    entry:{stamp:"",version:item.version??null,revision:0,history:[],rule:0,link:0},
    area:item.category||"其他物料",place:"",type:"",usage:[],
    reason:!item.meshUrl?"缺少三维模型":item.targets?.length?"未建立装配规则":"未关联柜型"
  })));
}
export function cleanFilter(f:Filter,d:Directory) {
  return {...f,group:["","structure",...d.groups.map(v=>v.id)].includes(f.group)?f.group:"",
    places:unique(f.places.flatMap(id=>d.formerPlaces?.[id]??[id])).filter(id=>
      id.startsWith("parent:")||d.places.some(r=>r.id===(leafId(id)?"door":id)))};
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

export function makeDirectory(subjects:Subject[],d:Directory,info:MaterialCatalog,f:Filter,
  evidence:ReturnType<typeof useEvidence>,sort?:SortState,items:PriceRecord[]=[]){
  const list=directorySubjects(subjects.filter(s=>d.adaptations?.[s.item.id]?.admitted.includes(s.scope)),items.filter(p=>d.adaptations?.[p.id]?.admitted?.length));
  const all=groupItems(list),catalog=info.cabinetIndex;
  const group=(s:Subject)=>d.groups.find(r=>r.id===(d.links.groups[s.item.id]??"other"));
  const byKey=new Map(list.map(s=>[s.key,boardEntries(d,s)]));
  const positions=(s:Subject)=>byKey.get(s.key)!;
  const name=(c:string)=>catalog[c]?cabinetShortName(catalog[c]):c;
  const related=f.group==="related";
  const query=tidy(f.query);
  // Fixed structures are not orderable parts and have no review queue or price.
  const structural=(rule:Directory["mountPlateRule"]|Directory["entryRule"]|Directory["outerDoorRule"]|Directory["doorStripRule"]|Directory["doorBraceRule"]|Directory["foamRule"]|StudRule|EarthRule|InnerPostRule|undefined,places:string[],words:string)=>rule&&(!f.kind||(rule===d.mountPlateRule||rule===d.entryRule||rule===d.flatEntryRule||rule===d.doorStripRule||rule===d.doorBraceRule||rule===d.foamRule)&&f.kind==="accessory")&&stage(f)==="done"&&
    (!f.places.length||f.places.some(k=>places.includes(k)))&&
    (!f.scopes.length||f.scopes.some(k=>rule.scopes.includes(k)))&&
    Object.entries(f.advanced).every(([k,v])=>v===(k==="model"))&&
    (!query||tidy([rule.name,rule.code,rule===d.mountPlateRule?"安装板组件":rule===d.outerDoorRule||rule===d.doorStripRule||rule===d.doorBraceRule||rule===d.foamRule?"门板附件":rule===d.entryRule||rule===d.flatEntryRule?"底座组件":"箱体焊接 围板 种焊螺钉",words,...rule.scopes].join(" ")).includes(query));
  const flat=structural(d.flatEntryRule,["bottom"],"底板 底部进线 种焊螺柱 M5×12");
  const entry=structural(d.entryRule,["bottom"],"底板 底部进线 "+d.entryRule?.templates.map(t=>t.code).join(" "));
  const doorPlaces=["door",...Object.keys(leafNames).map(k=>"door:"+k)];
  const foam=structural(d.foamRule,doorPlaces,"密封条 PU 现场发泡 发泡条 R6 门板内侧");
  const strip=structural(d.doorStripRule,doorPlaces,"门安装条 横装 安装条 477 弯角件");
  const brace=structural(d.doorBraceRule,doorPlaces,"门板加强件 门内带孔安装条 外门板焊接 排孔 接地孔 端孔 门锁与弯角件 MS813 MS821 锁型联动 "+
    braceVariants.map(v=>[v.code,v.material,v.profile+" 型",v.thickness+" mm"].join(" ")).join(" "));
  const outer=structural(d.outerDoorRule,doorPlaces,"柜门 门缝 板厚 单门 双门 双开门 开门顺序");
  const board=structural(d.mountPlateRule,["back","mount"],"安装板组件 安装板 板厚 镀锌板 折边 缺口 九宫格 定位 焊点 M8");
  const weld=structural(d.studRule,["back"],(d.studRule?.host??"")+" 安装板组件 背板 M8×32 M8x32 M8*32");
  const post=structural(d.innerPostRule,["left","right","inner"],"内门组件 内门板 铰链侧立柱 锁侧立柱 立柱03 03.01 Z形 M6×16 M6x16 M6*16");
  const ground=structural(d.earthRule,["left","right"],"柜内安装件 左侧板 右侧板 接地螺柱 接地螺钉 M6×14 M6x14 M6*14");
  const {byParent,hidden}=assemblyIndex(list);
  const matchesChild=new Set<string>();
  if(query)for(const [key,children] of byParent){
    if(children.some(c=>tidy([c.name,c.alias,c.item?.name,c.item?.code,c.item?.modelCode].join(" ")).includes(query)))matchesChild.add(key);
  }
  const eligible=list.filter(s=>{

    const item=s.item, cases=all.get(item.id)!;
    if(f.kind&&item.kind!==f.kind)return false;
    const facts=evidence.facts?.[s.key];
    const available:Record<Facet,boolean|undefined>={
      model:!!item.meshUrl,drawing:evidence.drawings?.includes(item.id),standalone:s.ready,
      revised:s.state==="draft",complete:cases.every(x=>x.ready&&x.state==="confirmed"),
      holes:s.ready?facts?.holes:false,kit:s.ready?facts?.kit:false
    };
    if(Object.entries(f.advanced).some(([key,value])=>value!==available[key as Facet]))return false;
    return !query||matchesChild.has(item.id)||tidy([directoryTitle(item),item.code,kitWords(item.code),item.name,item.specification,item.modelCode,item.category,
      item.purpose,group(s)?.name,...positions(s).map(r=>r.name),s.area,s.place,s.current?.note,modelCode(s),name(modelCode(s)),labels[s.scope]].join(" ")).includes(query);
  });
  const fitsScope=(s:Subject)=>!f.scopes.length||f.scopes.includes(s.scope)||
      (f.scopes.includes("*")&&s.item.targets?.includes("*"))||
      (f.scopes.includes("unbound")&&!s.item.targets?.length);
  const candidates=eligible.filter(s=>!f.places.length||positions(s).some(r=>f.places.includes(r.id)));
  const matches=candidates.filter(fitsScope);
  const proofs=new Map(list.map(s=>[s.key,statusFor(s,d)]));
  const grade=(s:Subject)=>proofs.get(s.key)!.grade;
  const complete=(s:Subject)=>adapted(d,s.item,s.scope);
  // One SKU has one state in the filtered scope. Each door cell still reports
  // its own result, including gaps in a partly matched family.
  const fitted=new Set(eligible.filter(fitsScope).filter(complete).map(s=>s.item.id));
  const withState=(s:Subject)=>fitted.has(s.item.id)===(stage(f)==="done");
  const inGroup=(s:Subject)=>!f.group||group(s)?.id===f.group;
  const count=(rows:Subject[])=>unique(rows.map(r=>r.item.id)).length;
  // A filter count is the number of distinct materials, never seats or door variants.
  // Leave the position selection itself out so other options do not disappear mid-pick.
  const atBoard=new Map<string,Set<string>>();
  for(const s of eligible){
    if(!fitsScope(s)||!withState(s)||!inGroup(s))continue;
    for(const entry of positions(s)){
      const set=atBoard.get(entry.id)??new Set<string>();
      set.add(s.item.id);atBoard.set(entry.id,set);
    }
  }
  const selectedModels=unique(f.scopes.filter(x=>x!=="*"&&x!=="unbound").map(s=>s.split(":")[0]));
  const designs=Object.entries(d.registry?.cabinets??{}).filter(([key])=>!selectedModels.length||selectedModels.includes(key));
  const dual=selectedModels.length===1&&divided(d,selectedModels[0]);
  const showLeaves=dual||f.places.some(leafId);
  const model=designs.find(([,v])=>showLeaves?v.leaves>1:v.leaves===1)??designs[0];
  const allowed=new Set(designs.flatMap(([,v])=>[...v.boards.map(b=>b.type),...Object.keys(v.hosts)]));
  const leaves=model||!d.registry?leafRows(model?.[1]):[];
  const sample=model?.[0]??(d.registry?selectedModels[0]??"":undefined);
  // An assigned historical label stays searchable even if a newer cabinet has
  // no such surface. Labels are filters, never permission to place a component.
  const parents=new Map(Array.from(byKey.values()).flat().filter(x=>x.id.startsWith("parent:")).map(x=>[x.id,x]));
  const options=[...d.places,...parents.values()].filter(r=>f.places.includes(r.id)||atBoard.has(r.id)||
      ((!r.targets?.length||!selectedModels.length||selectedModels.some(k=>r.targets!.includes(k)))&&
      (!designs.length||!knownSupport(r.id)||allowed.has(r.id))))
    .flatMap(r=>r.id==="door"&&showLeaves?
      [r,...leaves.map(l=>({...l,color:r.color,active:r.active}))]:[r])
    .map(r=>({...r,count:atBoard.get(r.id)?.size??0}));
  const counts:Record<string,number>={};
  const counted=matches.filter(withState);
  for(const g of d.groups)counts[g.id]=count(counted.filter(s=>group(s)?.id===g.id));
  counts[""]=count(counted);
  counts.structure=[d.liftRule,d.stayRule,d.railRule,d.mountPlateRule,d.entryRule,d.flatEntryRule,d.studRule,d.earthRule,d.innerPostRule,d.outerDoorRule,d.doorStripRule,d.doorBraceRule,d.lockBraceRule,d.foamRule,d.foamRule?.meeting,d.roofSample,d.hingeJointRule,d.wallRule,d.liftingRule].filter(Boolean).length;
  const flatEntryRule=flat&&(f.group==="base"||!f.group&&!!query)?d.flatEntryRule:undefined;

  const entryRule=entry&&(f.group==="base"||!f.group&&!!query)?d.entryRule:undefined;
  const foamRule=foam&&(f.group==="door"||!f.group&&!!query)?d.foamRule:undefined;

  const doorStripRule=strip&&(f.group==="door"||!f.group&&!!query)?d.doorStripRule:undefined;
  const doorBraceRule=brace&&(f.group==="door"||!f.group&&!!query)?d.doorBraceRule:undefined;
  const outerDoorRule=outer&&(f.group==="door"||!f.group&&!!query)?d.outerDoorRule:undefined;

  const innerPostRule=post&&(f.group==="inner"||!f.group&&!!query)?d.innerPostRule:undefined;

  const mountPlateRule=board&&(f.group==="mount"||!f.group&&!!query)?d.mountPlateRule:undefined;
  const studRule=weld&&(f.group==="mount"||!f.group&&!!query)?d.studRule:undefined;
  const earthRule=ground&&(f.group==="inside"||!f.group&&!!query)?d.earthRule:undefined;
  const candidatesInGroup=matches.filter(inGroup);
  const totals={done:count(candidatesInGroup.filter(s=>fitted.has(s.item.id))),todo:count(candidatesInGroup.filter(s=>!fitted.has(s.item.id)))};
  const pool=candidatesInGroup.filter(withState);
  const progress=pool.filter(s=>s.ready);
  // In the manual queue, every price item has its own row and its own decision.
  const pendingMatch=stage(f)==="todo";
  const inPool=new Set(pool.map(s=>s.item.id));
  const nested=new Set(pendingMatch?[]:pool.flatMap(s=>(byParent.get(s.item.id)??[]).map(c=>c.item?.id)));
  const rows=[...groupItems(pool.filter(s=>!hidden.has(s.item.id)||!nested.has(s.item.id)))].map(([id,visible])=>{
    const cases=all.get(id)!;
    const first=[...visible].sort((a,b)=>Number(complete(b))-Number(complete(a))||
      Number(canPreviewRule(d,b.item,b.scope))-Number(canPreviewRule(d,a.item,a.scope))||stateOrder.indexOf(a.state)-stateOrder.indexOf(b.state))[0];
    const p=first.item;
    const kit=first.ready&&!pendingMatch?byParent.get(p.id):undefined;
    // Keep the full kit for resolving reversed rods, but list only chosen members.
    const members=kit?.flatMap(c=>{
      const id=childItem(c,first,kit)?.id;
      return id&&inPool.has(id)?[{role:c.role,cases:all.get(id)??[]}]:[];
    })??[];
    const boards=new Map(visible.flatMap(positions).map(e=>[e.id,e]));
    const locations=displayBoards([...boards.values()],visible.every(s=>divided(d,s.scope)));
    // Always obtain the complete applicable range, independently of the active queue.
    const models=unique(cases.filter(isMain).map(modelCode));
    const badges=p.targets?.includes("*")?["*",...models]:models;
    const accepted=cases.filter(confirmed).length;
    const problems:string[]=[];
    if(!p.meshUrl)problems.push("缺少三维模型");
    if(isMain(first)&&p.selectable!==false){
      if(evidence.drawings&&!evidence.drawings.includes(id)&&p.kind==="accessory")problems.push("尚未匹配原始图纸");
      if(!complete(first)&&(first.state==="undefined"||first.state==="disabled"))problems.push(first.reason);
      if(first.state==="issue"||first.state==="missing")problems.push(first.current?.note||states[first.state]);
      if(!first.current&&first.entry.history.length)problems.push("模型或规则已更新，需重新核对");
      if(evidence.facts?.[first.key]?.error)problems.push(evidence.facts[first.key].error!);
    }
    return {id,first,p,cases,visible,adapter:d.adaptations?.[p.id],confirmed:accepted,locations,badges,problems,
      kit:members.length?kit:undefined,members,child:undefined as Child|undefined,childCases:undefined as Subject[]|undefined,
      title:directoryTitle(p),place:locations.map(x=>x.name).join(" / "),
      cabinet:models.map(name).join(" / "),status:proofLabels[grade(first)]};
  });
  const ordered=queueFor(sortDataTableRows(rows,sort??null).flatMap(r=>r.visible));
  const pending=ordered.filter(canReview);
  return {rows,complete,mountPlateRule,roofSample:d.roofSample,foamRule,doorStripRule,doorBraceRule,outerDoorRule,entryRule,flatEntryRule,innerPostRule,studRule,earthRule,matchesChild,ordered,pending,pool,progress,proofs,done:progress.filter(confirmed).length,trialCount:progress.filter(s=>grade(s)==="trial").length,
    counts,totals,name,related,options,design:model?.[1],sample,independent:count(progress),reference:count(pool.filter(r=>r.item.selectable===false))};
}
export type View=ReturnType<typeof makeDirectory>;
export type Row=View["rows"][number]&{displayKit?:{
  kit:TechnicalPair<unknown>["kit"];value:number;change:(n:number)=>void;
}};
