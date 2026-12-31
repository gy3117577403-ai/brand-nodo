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
