import {memberLocation} from "./window-attachment";
import {outfitCodes} from "./outfit-layout";
import {kitRoles,kitNames,type Role} from "./roof-kit-data";
import type {Subject} from "./mount-review";
import type {PriceRecord} from "./price-library-api";

export const memberNames={one:"底座焊件 1",two:"底座焊件 2"};
export type Member=keyof typeof memberNames;
export const isMember=(role?:string):role is Member=>role==="one"||role==="two";
import {followerFamilies,type FollowerRole} from "./ae-linkage";
export type Welded=Member|Role;
export type Child=Welded|FollowerRole;
export const isFollower=(role?:string):role is FollowerRole=>role==="top"||role==="bottom";
export const familyOf=(p:PriceRecord)=>followerFamilies.find(f=>p.code===f.code&&p.version===f.version&&f.models.includes(p.modelCode));
export const driveOf=(s:Subject)=>s.ready&&!s.project&&!s.tryScope&&familyOf(s.item)?.mechanism==="opposedRods";
type Descriptor={role:Child;name:string;suffix:string;location:string;alias:string};
export type Component=Descriptor&{item?:PriceRecord};
const roofLocations={lid:"总成基准",left:"顶盖左侧",right:"顶盖右侧"};
const families=new Map<string,Descriptor[]>([
  [outfitCodes.weld,kitRoles.map(role=>({role,name:kitNames[role],suffix:role==="lid"?".01":".02",
    location:roofLocations[role],alias:role==="lid"?"顶盖板":role==="left"?"左固定板":"右固定板"}))],
  [outfitCodes.base,[
    {role:"one",name:memberNames.one,suffix:".01",location:"右侧",alias:"焊件一"},
    {role:"two",name:memberNames.two,suffix:".02",location:"左侧",alias:"焊件二"}
  ]]
]);

// A catalog option provides an editor, never an installed instance.
// Only exact, unique matches in the host's cabinet and door scope are eligible.
const optionalParts=new Map<string,Record<string,string>>([
  [outfitCodes.base,{window:outfitCodes.cover}]
]);
export function assemblyOption(list:Subject[],host:Subject,slot:string){
  const code=optionalParts.get(host.item.code)?.[slot];
  if(!code)return;
  const eligible=list.filter(o=>o.scope===host.scope&&o.item.code===code&&o.ready&&!o.tryScope&&!o.project);
  return eligible.length===1?eligible[0]:undefined;
}

// Register actual drawing relationships. Similar numbers and free-standing
// options (notably the service cover) never establish a parent on their own.
export function assemblyIndex(list:Subject[]){
  const parts=new Map<string,Map<string,PriceRecord>>(),hosts=new Map<string,Subject>();
  const byParent=new Map<string,Component[]>(),hidden=new Set<string>();
  for(const s of list){
    const p=s.item;
    if(p.selectable===false){
      if(!parts.has(p.code))parts.set(p.code,new Map());
      parts.get(p.code)!.set(p.id,p);
    }else if(s.ready&&p.version===1&&families.has(p.code)&&(p.code===outfitCodes.weld?!!s.entry.template:s.scope.startsWith("AE-101:")&&!s.entry.active?.placement)){
      hosts.set(p.id,s);
    }
  }
  for(const {item:p} of hosts.values()){
    const children=families.get(p.code)!.map(c=>{
      const options=parts.get(p.code+c.suffix);
      const item=options?.size===1?[...options.values()][0]:undefined;
      if(item?.version===1)hidden.add(item.id);
      return {...c,item:item?.version===1?item:undefined};
    });
    byParent.set(p.id,children);
  }
  // One purchased article may serve several assemblies. Index by its exact
  // catalog identity and scope without removing its BOM or review record.
  const covered=new Set<string>();
  for(const s of list){
    const family=familyOf(s.item);
    if(!family||!driveOf(s))continue;
    const children=family.slots.map(slot=>{
      const candidates=list.filter(c=>c.scope===s.scope&&c.item.code===slot.code&&
        c.item.modelCode===slot.model&&c.item.version===slot.version);
      const child=candidates.length===1?candidates[0]:undefined;
      if(child?.ready&&!child.entry.rule&&!child.entry.active?.sites&&!child.entry.active?.placement)covered.add(child.key);
      return {role:slot.role as FollowerRole,name:slot.name,item:child?.item,alias:"锁杆（"+family.key+"） "+slot.code,
        suffix:slot.code,location:"随"+family.anchor};
    });
    if(!byParent.has(s.item.id))byParent.set(s.item.id,children);
  }
  for(const c of list)if(covered.has(c.key)&&list.every(v=>v.item.id!==c.item.id||covered.has(v.key)))hidden.add(c.item.id);
  return {byParent,hidden};
}

export function childItem(c:Component,s:Subject,kit:Component[]){
  if(!isFollower(c.role))return c.item;
  const code=s.entry.active?.followers?.slots.find(v=>v.role===c.role)?.code;
  if(code)return kit.find(v=>v.suffix===code)?.item;
  return s.entry.followerReverse?kit.find(v=>v.role!==c.role)?.item:c.item;
}
export function childLocation(c:Component,s:Subject){
  if(isFollower(c.role))return "传动轴 · "+(c.role==="top"?"向上":"向下");
  if(!isMember(c.role))return c.location;
  const front=s.entry.active?.plinth?.members?.front??"one";
  return memberLocation(c.role===front,s.entry.active?.moves?.[0]?.[5]);
}
