import profile from "./ae-linkage.json" with {type:"json"};

const slots=profile.followerFamilies.find(f=>f.key==="MS821")!.slots;
const rods=["top","bottom"].map(role=>slots.find(s=>s.role===role)!);
const {post03,post0301}=profile.innerDoor.codes;

// A kit is a presentation of two real articles. Its ID is never a price or BOM ID.
export const aeKits: readonly {id:string;name:string;codes:readonly string[];labels:readonly string[]}[]=[
  {id:"rods",name:"配套锁杆",codes:rods.map(s=>s.code),labels:rods.map(s=>s.name)},
  {id:"posts",name:"内门立柱",codes:[post03,post0301],labels:["铰链侧","锁侧"]},
];
