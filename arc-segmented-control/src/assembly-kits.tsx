import {aeKits,aeMountedPartName} from "./ae-kits";
import profile from "./ae-linkage.json" with {type:"json"};
import type {BomRow,Sheet} from "./bom-data";

type Kit=typeof aeKits[number];
export type TechnicalPair<T>={kit:Kit;parts:T[];key:string};
export {kitWords} from "./ae-kits";

// Keep the full bill's decision on the view rows only. A filtered subset must
// neither turn duplicate articles into a kit nor lose a confirmed kit's title.
const memberships=new WeakMap<object,Pick<TechnicalPair<unknown>,"kit"|"key">|null>();
export function rememberKit<T extends object>(row:T,pair?:TechnicalPair<T>){
  if(pair)for(const part of pair.parts)memberships.set(part,{kit:pair.kit,key:pair.key});
  else memberships.set(row,null);
}

// No synthetic material is ever passed to a save, review, pick or placement.
export function kitRows<T>(rows:T[],record:(r:T)=>{code:string;id:string}|undefined,
  owner:(r:T)=>string|undefined, compatible:(a:T,b:T)=>boolean){
  const pairs=new Map<T,TechnicalPair<T>>();
  const visible=new Map<string,TechnicalPair<T>>();
  for(const kit of aeKits){
    const groups=new Map<string,T[]>();
    for(const row of rows){
      const item=record(row);
      if(!item||!kit.codes.includes(item.code))continue;
      const source="row" in item&&!("delivery" in item)&&item.row&&typeof item.row==="object"?item.row:item;
      const known=memberships.get(source);
      if(known!==undefined){
        if(known){
          const pair=visible.get(known.key)??{...known,parts:[] as T[]};
          pair.parts.push(row);
          visible.set(pair.key,pair);
          pairs.set(row,pair);
        }
        continue;
      }
      const parent=owner(row);
      if(!parent)continue;
      if(!groups.has(parent))groups.set(parent,[]);
      groups.get(parent)!.push(row);
    }
    for(const [parent,group] of groups){
      if(group.length!==2)continue;
      const parts=kit.codes.map(code=>group.find(r=>record(r)?.code===code));
      const [a,b]=parts;
      if(!a||!b||record(a)!.id===record(b)!.id||!compatible(a,b))continue;
      const key=JSON.stringify([kit.id,parent,record(a)!.id,record(b)!.id]);
      const pair:TechnicalPair<T>={kit,parts:[a,b],key};
      pairs.set(a,pair);pairs.set(b,pair);
    }
  }
  const seen=new Set<string>();
  return rows.flatMap(row=>{
    const pair=pairs.get(row);
    if(pair&&seen.has(pair.key))return [];
    if(pair)seen.add(pair.key);
    return [{row,pair}];
  });
}

export const equalUsage=(a:BomRow,b:BomRow)=>a.perUnit>0&&Number.isInteger(a.perUnit)&&a.perUnit===b.perUnit&&
  a.unit===b.unit&&a.quantity===b.quantity&&a.standard===b.standard&&a.kind===b.kind&&a.charged===b.charged;

export function bomKitRows(sheet:Sheet,rows:BomRow[]){
  function owner(r:BomRow){
    if(r.depth||r.mode!=="leaf")return;
    const direct=sheet.configuration?.parentItemIds[r.id];
    const placement=r.mountEdition?.placement;
    if(placement?.kind==="panel"&&placement.host)return placement.host.id;
    if(placement?.kind==="window")return placement.parent;
    if(direct)return direct;
    const code=profile.followerFamilies.find(f=>f.slots.some(s=>s.code===r.code))?.code??profile.innerDoor.codes.leaf;
    const parents=sheet.rows.filter(row=>!row.depth&&row.code===code);
    if(parents.length===1)return parents[0].id;
  }
  return kitRows(rows,r=>r,owner,equalUsage);
}

// Use the draft's mounted ends. Index only copies of the engineering view,
// never the original selection, catalogue material or saved order.
export function mountedBomSheet(sheet:Sheet):Sheet{
  const rows=sheet.rows.map(row=>{
    const kit=aeKits.find(k=>k.codes.includes(row.code));
    if(!kit)return row;
    return {...row,name:kit.id==="rods"?aeMountedPartName(row):row.name};
  });
  for(const {row,pair} of bomKitRows(sheet,rows)){
    if(aeKits.some(k=>k.codes.includes(row.code)))rememberKit(row,pair);
  }
  return {...sheet,rows};
}

export function KitSwitch({kit,value,change}:{kit:Kit;value:number;change:(n:number)=>void}){
  return <select aria-label={kit.name+"分件"} value={value} title={kit.codes[value]}
    style={{font:"inherit",fontSize:12,color:"var(--focus)",background:"transparent",border:"1px solid var(--border)",borderRadius:5,maxWidth:"100%",padding:"2px 3px"}}
    onClick={e=>e.stopPropagation()} onChange={e=>change(Number(e.target.value))}>
    {kit.codes.map((code,i)=><option key={code} value={i}>{kit.labels[i]}</option>)}
  </select>;
}
