import type { AssemblyAction,AssemblyOptions,CabinetDraft } from "./engineering-api";
import type {BomRow,Sheet} from "./bom-data";
import {defaultFixing,syncCrossRemoval} from "./fixing-layout";
import {defaults,stock,switchesLock,withLock} from "./panel-layout";
import {getSpec} from "./fitting-layout";
import {followerFamilies} from "./ae-linkage";
import {inner,innerCodes} from "./inner-door-layout";
import {confirmedLockKind,confirmedLocks,permitsLockSelection,trialCode,type LockChoiceKind} from "./door-lock-policy";
import {outfitCodes} from "./outfit-layout";
import {syncPlinth} from "./base-windows";

export type CabinetEditor={
  refreshMounts?:()=>void;
  project:string; draft?:CabinetDraft; apply:(patch:Partial<CabinetDraft>)=>void;
  replace:(id:string,restore?:boolean)=>void; startEdit?:()=>void; undo?:()=>void;
};
export const isLock=(code:string)=>code===confirmedLocks.MS813.code||code===confirmedLocks.MS821.code;
const lockFollowers=new Set(followerFamilies.filter(f=>isLock(f.code)).flatMap(f=>f.slots.map(s=>s.code)));
export const lockSet=(code:string)=>isLock(code)||trialCode(code)||lockFollowers.has(code);
// The priced row for a door device or strip already has a structural
// placement. It belongs in the material BOM, never in the loose parts.
export const rootsOf=(s:Sheet)=>s.rows.filter(r=>!r.depth&&!r.assemblyRole);
export const dropLockChoices=(opts?:AssemblyOptions)=>opts?.actions?.some(a=>a.lock)
  ?{...opts,actions:opts.actions.filter(a=>!a.lock)}:opts;
export const lockMode=(s:Sheet)=>s.structurePlan?.config.panels?.lock.kind??"stock";
export const lockLabel=(s:Sheet)=>{
  const lock=rootsOf(s).find(r=>isLock(r.code)), k=lockMode(s);
  const trial=rootsOf(s).find(r=>trialCode(r.code));
  if(trial)return trial.name+" · 定位";
  return lock?(lock.code==="30102000002"?"MS813":"MS821")+(lock.perUnit===2?" 双锁":""):
    k==="none"||k==="stock"?"不装锁":k+" · 图纸";
};

type Entry=NonNullable<Sheet["assemblyChanges"]>[number];
export type Removal={id:string;label:string;slot?:string};
export function removals(s:Sheet,d:CabinetDraft){
  const list:Removal[]=[];
  for(const entry of s.assemblyChanges??[]){
    if((entry.type==="remove"||entry.type==="group")&&entry.slot!=="group:门锁")
      list.push(entry);
  }
  for(const a of d.assemblyOptions?.actions??[]){
    if(list.some(e=>e.id===a.id))continue;
    const used=s.assemblyChanges?.some(e=>e.id===a.id||e.target===a.id);
    if(!used)list.push({id:a.id,label:"其他规格的调整"});
  }
  return list;
}

const fittedLock=(s:Sheet)=>{
  const code=rootsOf(s).find(r=>isLock(r.code))?.code;
  return code==="30102000002"?"MS813":code==="30104000002"?"MS821":s.lockPlan?.[0]?.kind;
};
export function lockPatch(s:Sheet,d:CabinetDraft,kind:LockChoiceKind,count=1,omit?:string,article?:import("./price-library-api").PriceRecord):Partial<CabinetDraft>{
  if(kind!=="stock"&&kind!=="none"&&(!confirmedLockKind(kind)||article&&
    (confirmedLocks[kind].code!==article.code||!permitsLockSelection(article))))
    throw Error("该门锁尚未确认，请重新选择。");
  const spec=getSpec({model:s.spec.model,dimensions:s.spec,doorHinge:s.spec.hinge,structure:s.structurePlan});
  const core=s.structurePlan!.config;
  const panels=withLock(spec,core.panels??defaults,omit?undefined:fittedLock(s),kind==="stock"?defaults.lock:stock(spec,kind,count));
  // Picking a lock does not specify a new height or authorize machining.
  // Keep existing cabinet edits and explicit pins when revisiting this choice.
  let pins:Record<string,number>|undefined;
  if(kind==="MS813")panels.lock={...panels.lock,followAssembly:true};
  if(kind==="MS821"&&article&&article.code==="30104000002"){
    const existing=rootsOf(s).some(r=>r.id===article.id);
    if(existing&&core.panels?.lock.kind===kind)panels.lock=core.panels.lock;
    else panels.lock={...panels.lock,followAssembly:true};
    if(!existing&&article.confirmedMounts){
      pins={...Object.fromEntries(Object.entries(article.confirmedMounts).map(([scope,rev])=>[scope+"|"+article.id,rev])),...d.mountUpdates};
    }
  }
  const opts=omit?d.assemblyOptions:dropLockChoices(d.assemblyOptions);
  const actions=[...(opts?.actions??[]).filter(a=>a.id!==omit)];
  if(omit)actions.push({id:omit,type:"remove",lock:true});
  const prior=(s.assemblyChanges??[]).filter(e=>e.slot==="group:门锁"||
    rootsOf(s).some(r=>isLock(r.code)&&(r.id===e.id||r.id===e.target)));
  const restore=new Set(opts?.restore);
  for(const e of prior)if(!d.fixingSettings?.structure?.panels&&!opts?.actions?.some(a=>a.id===e.id))restore.add(e.slot);
  return {parts:d.parts.filter(p=>!lockSet(p.code)),lockRules:kind==="none"||kind==="stock"&&lockMode(s)==="none"?d.lockRules:{},...(pins?{mountUpdates:pins}:{}),
    assemblyOptions:actions.length||restore.size||opts?{...opts,actions,restore:[...restore]}:undefined,
    fixingSettings:{...(d.fixingSettings??s.fixingPlan?.settings??defaultFixing),structure:{...core,panels}}};
}

export function editRow(d:CabinetDraft,row:BomRow,op:AssemblyAction):Partial<CabinetDraft>{
  const explicit=d.parts.find(p=>p.id===row.id);
  if(explicit){
    const parts=op.type==="quantity"?d.parts.map(p=>p===explicit?{...p,perUnit:op.qty!}:p):
      d.parts.filter(p=>p!==explicit&&!(row.code===inner.codes.leaf&&innerCodes.includes(p.code)));
    // Direct toggles and list edits both preview this patch before it reaches
    // the draft. An empty window list still belongs to an installed base.
    return row.code===outfitCodes.base||row.code===outfitCodes.cover?syncPlinth(d,{parts}):syncCrossRemoval(d,{parts});
  }
  const opts=d.assemblyOptions,existing=opts?.actions?.find(a=>a.id===row.id||a.target===row.id);
  const action=existing?.type==="replace"&&op.type==="quantity"?{...existing,qty:op.qty}:
    {...op,id:existing?.id??row.id};
  return {assemblyOptions:{...opts,actions:[...(opts?.actions??[]).filter(a=>a!==existing),action]}};
}

export function restoreRow(d:CabinetDraft,entry:Removal):Partial<CabinetDraft>{
  const opts=d.assemblyOptions;
  const actions=(opts?.actions??[]).filter(a=>a.id!==entry.id&&a.target!==entry.id);
  const restore=new Set(opts?.restore);
  if(entry.slot&&actions.length===(opts?.actions?.length??0))restore.add(entry.slot);
  return {assemblyOptions:{...opts,actions,restore:[...restore]}};
}
export const rowEdit=(s:Sheet,r:BomRow):Entry|undefined=>s.assemblyChanges?.find(e=>
  e.slot===r.edit||e.target===r.id||e.id===r.id);

const qty=(r:BomRow)=>r.perUnit+(r.unit||"件");
export function difference(a:Sheet,b:Sheet){
  const changes:string[]=[];
  // Include control changes in the review. Strips have a dedicated line below.
  const reviewed=(s:Sheet)=>s.rows.filter(r=>!r.depth&&r.assemblyRole!=="strip");
  const before=reviewed(a),after=reviewed(b);
  for(const r of before){
    const next=after.find(q=>q.id===r.id);
    if(!next)changes.push("移除 "+r.name+" × "+r.perUnit);
    else if(r.perUnit!==next.perUnit)changes.push(r.name+" "+qty(r)+" → "+qty(next));
    else if(r.rod?.length!==next.rod?.length)changes.push(r.name+" "+next.rod?.length+" mm");
  }
  for(const r of after)if(!before.some(q=>q.id===r.id))changes.push("加入 "+r.name+" × "+r.perUnit);
  const panels=(s:Sheet)=>s.structurePlan?.panels;
  if(!!panels(a)?.config.braceDisabled!==!!panels(b)?.config.braceDisabled)
    changes.push(panels(b)?.config.braceDisabled?"停用弯角件":"恢复弯角件");
  if(panels(a)?.config.braceVariant!==panels(b)?.config.braceVariant)
    changes.push("弯角件改为 "+(panels(b)?.config.braceVariant??"可调弯角件"));
  const strips=(s:Sheet)=>panels(s)?.strips?.perUnit??0;
  if(strips(a)!==strips(b))changes.push("门安装条 "+strips(a)+" → "+strips(b)+" 根");
  if(!panels(b)?.config.braceDisabled&&switchesLock(fittedLock(a),fittedLock(b)))changes.push("弯角件边距随新锁型调整");
  if(a.linkage?.settings.foam!==b.linkage?.settings.foam)changes.push(b.linkage?.settings.foam?"恢复发泡条":"移除发泡条");
  else if(!!a.linkage?.foam?.manual!==!!b.linkage?.foam?.manual)
    changes.push(b.linkage?.foam?.manual?"自选 PU 发泡密封条":"密封条恢复标配");
  const holes=(s:Sheet)=>[...s.lockPlan?.flatMap(p=>p.holes)??[],...s.structurePlan?.panels?.holes??[],
    ...s.fixingPlan?.holes??[],...s.structurePlan?.fastening?.holes??[],...s.structurePlan?.entry?.holes??[]];
  const x=holes(a),y=holes(b);
  if(JSON.stringify(x)!==JSON.stringify(y))changes.push(x.length===y.length?"联动孔位置或孔型更新":"联动孔 "+x.length+" → "+y.length);
  if(a.hingePlan?.count!==b.hingePlan?.count)changes.push("围板铰链孔随数量更新");
  if(lockLabel(a)!==lockLabel(b)&&(!before.some(r=>isLock(r.code))||!after.some(r=>isLock(r.code))))
    changes.push("门锁 "+lockLabel(a)+" → "+lockLabel(b));
  return changes;
}
