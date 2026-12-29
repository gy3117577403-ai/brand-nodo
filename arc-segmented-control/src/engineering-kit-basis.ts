import type {BomRow,Sheet} from "./bom-data";
import {innerKitId} from "./inner-door-layout";

export type EngineeringKit={name:string;unit?:string;perUnit:number;specification?:string;code?:string;kind?:string;
  length?:number;pending?:boolean;latchPending?:boolean;charge?:boolean;charged?:boolean;mode?:string;price?:string|number|null;basis?:string};

// Mirrors ae_bom_integrity.INNER_PRICED. Only inner-door positions use this
// list. A shared SKU on the outer door must keep its own pricing basis.
const innerPriced=new Set(["lock","upper","lower","brace","strip","lift"]);

export function kitBasis(kit:EngineeringKit,inner=false){
  if(kit.charge===false||kit.charged===false||(inner&&kit.kind&&!innerPriced.has(kit.kind)))
    return "随主件，不重复计价";
  // Price fields may be absent for technical users and unbound fittings.
  if((kit.charge===true||kit.charged===true)&&kit.mode!=="children"){
    if(kit.price===null)return "待核价";
    if(kit.price!==undefined)return kit.basis?.includes("参考")?"参考价":"已计价";
  }
  return "仅列用量";
}

export function controlKitListed(rows:BomRow[],kit:EngineeringKit){
  return rows.some(row=>!row.depth&&row.assemblyKit===kit.name);
}

// Keep the original index for archived links. Only a selected door control
// owns its placement kit. An identically coded inner-door part is independent.
export function engineeringKits(sheet:Sheet){
  const p=sheet.structurePlan,f=sheet.fixingPlan;
  const groups:[string,string,EngineeringKit[]?][]=[
    ["fastening","紧固件",p?.fastening?.kits],["entry","进线板",p?.entry?.kits],
    ["control","门控配套",p?.controls?.kits],["panel","板件配套",p?.panels?.kits],
    ["structure","柜体配套",p?.kits],["crossbar","横装配套",f?.crossbars?.kits],
    ["inner","随内门",f?.innerDoor?.kits],["outfit","总成配套",f?.outfit?.kits],
  ];
  return groups.flatMap(([group,source,items])=>(items??[]).flatMap((kit,i)=>{
    if(group==="control"&&controlKitListed(sheet.rows,kit))return [];
    const inner=group==="inner";
    let target=inner&&kit.kind?innerKitId(kit.kind):undefined;
    if(group==="structure"){
      const stud=p?.studRule,earth=p?.earthRule;
      if(kit.name===(stud?stud.name+" "+stud.code:"安装板种焊螺柱 M8×32"))target="structure/stud";
      if(kit.name===(earth?earth.name+" "+earth.code:"接地种焊螺柱 M6×14"))target="structure/earth";
    }
    return [{kit,id:"kit/"+group+"/"+i,source,target,basis:kitBasis(kit,inner)} as const];
  }));
}
