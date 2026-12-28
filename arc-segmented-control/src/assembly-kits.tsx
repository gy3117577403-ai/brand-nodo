import {aeKits} from "./ae-kits";
import profile from "./ae-linkage.json" with {type:"json"};
import type {BomRow,Sheet} from "./bom-data";

type Kit=typeof aeKits[number];
export type TechnicalPair<T>={kit:Kit;parts:[T,T];key:string};
export const kitWords=(code:string)=>{
  const kit=aeKits.find(v=>v.codes.includes(code));
  return kit?[kit.name,...kit.codes,...kit.labels].join(" "):"";
};

// No synthetic material is ever passed to a save, review, pick or placement.
export function kitRows<T>(rows:T[],record:(r:T)=>{code:string;id:string}|undefined,
  owner:(r:T)=>string|undefined, compatible:(a:T,b:T)=>boolean){
  const pairs=new Map<T,TechnicalPair<T>>();
  for(const kit of aeKits){
    const groups=new Map<string,T[]>();
    for(const row of rows){
      const item=record(row);
      if(!item||!kit.codes.includes(item.code))continue;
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

export function KitSwitch({kit,value,change}:{kit:Kit;value:number;change:(n:number)=>void}){
  return <select aria-label={kit.name+"分件"} value={value} title={kit.codes[value]}
    style={{font:"inherit",fontSize:12,color:"var(--focus)",background:"transparent",border:"1px solid var(--border)",borderRadius:5,maxWidth:"100%",padding:"2px 3px"}}
    onClick={e=>e.stopPropagation()} onChange={e=>change(Number(e.target.value))}>
    {kit.codes.map((code,i)=><option key={code} value={i}>{kit.labels[i]} · {code.split(".800.").pop()?.slice(-5)}</option>)}
  </select>;
}
