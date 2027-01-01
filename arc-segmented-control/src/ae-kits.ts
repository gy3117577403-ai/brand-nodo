import profile from "./ae-linkage.json" with {type:"json"};

import handbook from "./ae-catalog.json" with {type:"json"};

export const aeTariffs:Record<string,string>=handbook.prices;
const stockNames:Record<string,string[]>=handbook.names;
export function aeName(code:string|undefined,name:string){
  const labels=stockNames[code??""];
  return labels?.includes(name)?labels[0]:name;
}
const slots=profile.followerFamilies.find(f=>f.key==="MS821")!.slots;
const rods=["top","bottom"].map(role=>slots.find(s=>s.role===role)!);
const {post03,post0301}=profile.innerDoor.codes;

// A kit is a presentation of two real articles. Its ID is never a price or BOM ID.
export const aeKits: readonly {id:string;name:string;codes:readonly string[];labels:readonly string[]}[]=[
  {id:"rods",name:handbook.kits.rods,codes:rods.map(s=>s.code),labels:["上锁杆","下锁杆"]},
  {id:"posts",name:handbook.kits.posts,codes:[post03,post0301],labels:["铰链侧立柱","锁侧立柱"]},
];

// Historical BOMs keep the original item IDs and names. Resolve labels for display only.
const legacy:Record<string,readonly string[]>=handbook.memberNames;
const partLabels=new Map<string,string>();
const aliases=new Map<string,string>();
const normalize=(s:string)=>s.normalize("NFKC").replace(/\s/g,"");
for(const kit of aeKits)kit.codes.forEach((code,i)=>{
  partLabels.set(code,kit.labels[i]);
  aliases.set(normalize(legacy[kit.id][i]),kit.labels[i]);
});
export function aeKitPartName(code:string|undefined,name:string):string {
  // An assembly can already have resolved the opposite end of a reversed drive.
  if((name==="配套锁杆"||name===handbook.kits.rods)&&rods.some(slot=>slot.code===code))return handbook.kits.rods;
  if((name==="上锁杆"||name==="下锁杆")&&rods.some(slot=>slot.code===code?.trim()))return name;
  const label=code&&partLabels.get(code.trim());
  if(label)return label;
  if(!code||!code.trim())return aliases.get(normalize(name))??name;
  return aeName(code,name);
}

// A reversed MS821 drive swaps the mounted positions, not the identity of either rod.
export function aeMountedPartName(part:{code?:string;name:string;rod?:{side?:string}|null},direction?:number):string {
  if(direction===1||direction===-1)return direction===1?"上锁杆":"下锁杆";
  if(part.rod?.side==="top"||part.rod?.side==="bottom")return part.rod.side==="top"?"上锁杆":"下锁杆";
  return aeKitPartName(part.code,part.name);
}

// Public business labels are distinct from engineering positions. A name
// alone must never bind a model, price, or saved installation.
export function aeBusinessName(code:string|undefined,name:string) {
  const kit=aeKits.find(k=>k.codes.includes(code??""));
  return kit?.name??aeName(code,name);
}
export function kitWords(code:string) {
  const kit=aeKits.find(v=>v.codes.includes(code));
  return kit?[kit.name,...kit.codes,...kit.labels,...legacy[kit.id]].join(" "):stockNames[code]?.join(" ")??"";
}

type Part = {
  id?: string; code?: string; unit: string; group?: string; parentItemId?: string;
  key?: string; lineId?: string; position?: string; inner?: boolean; kitId?: string; kitRole?: string;
  quantity?: number | null; perUnit?: number; total?: number;
};
type Entry<T> = { first: T; kit?: undefined } | {
  first: T; kit: typeof aeKits[number]; members: [T, T]; quantity: number;
};

export const kitFor = (code?: string) => aeKits.find(kit => kit.codes.includes(code ?? ""));

// Keep each product, parent installation and ledger separate. A kit is not an extra charge.
export function kitEntries<T extends Part>(rows: readonly T[]): Entry<T>[] {
  const pairs = new Map<T, Entry<T>>();
  const taken = new Set<T>();
  for (const kit of aeKits) {
    const scopes = new Map<string, T[]>();
    for (const row of rows) {
      if (row.kitId ? row.kitId !== "kit:ae:" + kit.id : !kit.codes.includes(row.code ?? "")) continue;
      // The two stock positions are intentionally different. Require the same
      // line, parent, cost group and inner/outer installation, plus exact codes.
      const key = JSON.stringify([row.lineId, row.parentItemId, row.group, !!row.inner || !!row.key?.startsWith("inner:")]);
      const parts = scopes.get(key) ?? [];
      parts.push(row);
      scopes.set(key, parts);
    }
    for (const parts of scopes.values()) {
      if (parts.length !== 2) continue;
      const [first, second] = parts;
      const quantity = first.quantity ?? first.perUnit;
      const roles = kit.id === "posts" ? ["hinge","lock"] : ["top","bottom"];
      const distinct = kit.codes.every(code => parts.some(p => p.code === code));
      const matched = first.kitId || second.kitId
        ? first.kitId === second.kitId && roles.every((role,i) => parts.some(p =>
            p.kitRole === role && (!p.code || p.code === kit.codes[i])))
        : distinct;
      const id = first.id ?? first.key;
      if (!matched || id && id === (second.id ?? second.key) || first.unit !== second.unit ||
          !quantity || (quantity < 0 && !first.key) || !Number.isInteger(quantity) ||
          quantity !== (second.quantity ?? second.perUnit) || first.total !== second.total) continue;
      pairs.set(first, { first, kit, members: [first, second], quantity });
      taken.add(second);
    }
  }
  return rows.filter(row => !taken.has(row)).map(first => pairs.get(first) ?? { first });
}
