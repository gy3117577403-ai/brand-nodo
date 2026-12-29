import profile from "./ae-linkage.json" with {type:"json"};

const slots=profile.followerFamilies.find(f=>f.key==="MS821")!.slots;
const rods=["top","bottom"].map(role=>slots.find(s=>s.role===role)!);
const {post03,post0301}=profile.innerDoor.codes;

// A kit is a presentation of two real articles. Its ID is never a price or BOM ID.
export const aeKits: readonly {id:string;name:string;codes:readonly string[];labels:readonly string[]}[]=[
  {id:"rods",name:"配套锁杆",codes:rods.map(s=>s.code),labels:["上锁杆","下锁杆"]},
  {id:"posts",name:"内门立柱",codes:[post03,post0301],labels:["铰链侧立柱","锁侧立柱"]},
];

// Historical BOMs keep the original item IDs and names. Resolve labels for display only.
const legacy:Record<string,readonly string[]>={
  rods:["配套锁杆（155）","配套锁杆（156）"],
  posts:["内门立柱 03","内门立柱 03.01"],
};
const partLabels=new Map<string,string>();
const aliases=new Map<string,string>();
const normalize=(s:string)=>s.normalize("NFKC").replace(/\s/g,"");
for(const kit of aeKits)kit.codes.forEach((code,i)=>{
  partLabels.set(code,kit.labels[i]);
  aliases.set(normalize(legacy[kit.id][i]),kit.labels[i]);
});
export function aeKitPartName(code:string|undefined,name:string):string {
  // An assembly can already have resolved the opposite end of a reversed drive.
  if((name==="上锁杆"||name==="下锁杆")&&rods.some(slot=>slot.code===code?.trim()))return name;
  const label=code&&partLabels.get(code.trim());
  if(label)return label;
  if(!code||!code.trim())return aliases.get(normalize(name))??name;
  return name;
}

// A reversed MS821 drive swaps the mounted positions, not the identity of either rod.
export function aeMountedPartName(part:{code?:string;name:string;rod?:{side?:string}|null},direction?:number):string {
  if(direction===1||direction===-1)return direction===1?"上锁杆":"下锁杆";
  if(part.rod?.side==="top"||part.rod?.side==="bottom")return part.rod.side==="top"?"上锁杆":"下锁杆";
  return aeKitPartName(part.code,part.name);
}

export function kitWords(code:string) {
  const kit=aeKits.find(v=>v.codes.includes(code));
  return kit?[kit.name,...kit.codes,...kit.labels,...legacy[kit.id]].join(" "):"";
}
