import type {BomRow} from "./bom-data";

export type EngineeringKit={name:string;unit?:string;perUnit:number;specification?:string;code?:string;kind?:string;
  length?:number;pending?:boolean;latchPending?:boolean;charge?:boolean;charged?:boolean;mode?:string;price?:string|number|null};

// Mirrors ae_bom_integrity.INNER_PRICED. Only inner-door positions use this
// list. A shared SKU on the outer door must keep its own pricing basis.
const innerPriced=new Set(["lock","upper","lower","brace","strip","lift"]);

export function kitBasis(kit:EngineeringKit,inner=false){
  if(kit.charge===false||kit.charged===false||(inner&&kit.kind&&!innerPriced.has(kit.kind)))
    return "随主件，不重复计价";
  // Price fields may be absent for technical users and unbound fittings.
  if((kit.charge===true||kit.charged===true)&&kit.mode!=="children"&&kit.price===null)return "待核价";
  return "仅列用量";
}

export function controlKitListed(rows:BomRow[],kit:EngineeringKit){
  return rows.some(row=>!row.depth&&row.assemblyKit===kit.name);
}
