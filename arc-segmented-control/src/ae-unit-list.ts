import profile from "./ae-linkage.json" with {type:"json"};
import standard from "./ae-standard.json" with {type:"json"};
import {aeKitPartName,kitEntries,kitFor} from "./ae-kits";
import type {Sheet} from "./bom-data";

// A unit is a view of an already resolved installation. Do not attach these
// objects to the BOM, the selection, CAD placements or the price ledger.
type Root = {standard:boolean;parents:string[]};
export type UnitScope = {plate:boolean;doors:number;roots:Record<string,Root>};
type Stock = {id:string;code:string;name:string;unit:string;perUnit:number;parentItemId?:string};
type Process = {id:string;code?:string;name:string;unit:string;perUnit:number|null;inner?:boolean;parentItemId?:string};
export type UnitLine = {
  id:string;name:string;unit:string;perUnit:number|null;members:string[];
  section:string;parent?:string;kind:"stock"|"kit"|"plate"|"process";
};
const mounts=new Set([profile.mountPlateRule.code,profile.structure.studRule.host]);
const doorCodes=new Set(standard.parts.map(p=>p.code));
const rodLock=profile.followerFamilies.find(f=>f.key==="MS821")!.code;
const inner=profile.innerDoor.codes;
const order=["顶部组件","外门组件","内门组件","柜体组件","其他组件"];
function section(code:string){
  if(code===inner.leaf||kitFor(code)?.id==="posts")return "内门组件";
  if([profile.liftingRule.code,profile.liftingRule.plate].includes(code))return "顶部组件";
  if(doorCodes.has(code)||kitFor(code)?.id==="rods"||code===rodLock)return "外门组件";
  return "其他组件";
}

export function unitList(rows:Stock[],processes:Process[],scope:UnitScope,picks:readonly string[]=[]){
  const selected=new Set(picks);
  const belongs=(id:string,seen=new Set<string>()):boolean=>{
    if(seen.has(id))return false;
    seen.add(id);
    const root=scope.roots[id];
    return !!root?.standard&&!selected.has(id)&&root.parents.every(k=>!selected.has(k)&&(!scope.roots[k]||belongs(k,new Set(seen))));
  };
  const unique=new Map<string,Stock>();
  for(const row of rows)if(!unique.has(row.id)&&belongs(row.id))unique.set(row.id,row);
  const lock=[...unique.values()].find(p=>p.code===rodLock);
  const lines:UnitLine[]=[];
  let hasPlate=false;
  // Monetary totals on engineering BOMs and whole-order quantities on sales
  // rows have different meanings. Pair only the per-cabinet physical units.
  const physical=[...unique.values()].map(({id,name,code,unit,perUnit,parentItemId})=>
    ({id,name,code,unit,perUnit,parentItemId:scope.roots[id].parents[0]||parentItemId}));
  for(const entry of kitEntries(physical)){
    const r=entry.first;
    const plate=mounts.has(r.code);
    if(plate&&hasPlate)continue;
    if(plate)hasPlate=true;
    const parent=r.parentItemId||((entry.kit?.id==="rods")?lock?.id:undefined);
    lines.push({id:r.id,members:entry.kit?entry.members.map(p=>p.id):[r.id],parent,
      name:plate?profile.mountPlateRule.name:entry.kit?.name??aeKitPartName(r.code,r.name),
      section:plate?"柜体组件":section(r.code),kind:plate?"plate":entry.kit?"kit":"stock",
      unit:plate?"块":entry.kit?"套":r.unit,perUnit:r.perUnit});
  }
  for(const p of processes){
    const parent=p.parentItemId;
    if((parent&&!belongs(parent))||(p.inner&&!parent))continue;
    const foam=p.code===profile.foamRule.code||(!p.code&&p.name===profile.foamRule.name);
    const id="process:"+p.id;
    lines.push({id,members:[id],name:p.name,section:p.inner?"内门组件":"外门组件",kind:"process",parent,
      perUnit:foam&&p.perUnit!=null?p.inner?1:scope.doors:p.perUnit,unit:foam?"圈":p.unit});
  }
  if(scope.plate&&!hasPlate)lines.push({id:"@mount",members:["@mount"],name:profile.mountPlateRule.name,
    section:"柜体组件",kind:"plate",perUnit:1,unit:"块"});
  const byId=new Map(lines.flatMap(row=>row.members.map(k=>[k,row] as const)));
  const ordered:UnitLine[]=[];
  const seen=new Set<UnitLine>();
  function append(row:UnitLine){
    if(seen.has(row))return;
    seen.add(row);
    const owner=row.parent&&byId.get(row.parent);
    if(owner&&owner!==row){
      append(owner);
      // Only attach to an earlier item. A bad historic parent cycle must
      // never cause recursion or hide every member of a group.
      row.parent=ordered.includes(owner)?owner.id:undefined;
      row.section=owner.section;
    }else row.parent=undefined;
    ordered.push(row);
  }
  lines.forEach(append);
  const children=new Map<string,UnitLine[]>();
  for(const row of ordered)if(row.parent){
    const list=children.get(row.parent)??[];
    list.push(row);
    children.set(row.parent,list);
  }
  const groups=order.map(name=>({name,items:ordered.filter(row=>row.section===name)})).filter(g=>g.items.length);
  return {groups,byId,children,count:lines.length};
}

// Technical views may hold an archived revision. Only use its own recorded
// structure, process trace and roots, even when current defaults differ.
export function sheetUnits(sheet:Sheet){
  if(!["AE-101","AE-202"].includes(sheet.spec.model))return;
  const plan=sheet.structurePlan,config=sheet.configuration;
  const rows=sheet.rows.filter(row=>!row.depth);
  const roots:UnitScope["roots"]={};
  for(const r of rows){
    const owner=config?.parentItemIds?.[r.id];
    roots[r.id]={standard:r.standard,parents:[...(owner?[owner]:[]),...(r.companions?.map(p=>p.id)??[])]};
  }
  const plate=!!(plan?.width&&plan.height&&plan.studs?.length&&(plan.mountPlateRule||plan.studRule));
  const processes:Process[]=[...(config?.processes??[])];
  const foam=sheet.linkage?.foam;
  if(!config&&foam&&!foam.issue&&sheet.linkage?.settings?.foam!==false&&
      (foam.loops||foam.left||foam.right)&&!rows.some(r=>r.code===profile.foamRule.code)){
    // An earlier technical issue may carry the measured trace only.
    processes.push({id:"trace",name:profile.foamRule.name,code:profile.foamRule.code,
      unit:"圈",perUnit:foam.loops||Number(!!foam.left)+Number(!!foam.right)});
  }
  return unitList(rows,processes,{plate,doors:sheet.spec.model==="AE-202"?2:1,roots});
}
