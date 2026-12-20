import interfaces from "./cabinet-interfaces.json" with {type:"json"};
import {isBoard,type Board,type BoardFace} from "./mount-faces";
import type {PlaneDefinition} from "./datum-layout";
import type {Spec} from "./fitting-layout";
import type {PriceRecord} from "./price-library-api";

export type Binding={
  id:string;type:string;name:string;part:string;hand?:string;faces:string[];profile?:string;assembly?:string
};
export type Design={profile:string;leaves:number;boards:Binding[];hosts:Record<string,string[]>};
export type ModelSource={
  role:"board"|"assembly"|"part";family?:string;version:number|null;modelCode?:string;
  cabinets:string[];mesh:boolean;host?:string;parent?:string;side?:string;support?:string;windows?:string[];seat?:string;mode?:string
};
export type MountRegistry={schema:number;planes:Record<string,Record<string,PlaneDefinition>>;cabinets:Record<string,Design>;models:Record<string,ModelSource>};
export const inventoryKey=(item:PriceRecord)=>item.id+"@"+item.version;
export const metadata=interfaces.mounting;
export const leafNames=metadata.boards.door.leaves;
export const isLeaf=(id:string)=>id.startsWith("door:")&&Object.hasOwn(leafNames,id.slice(5));
export const panelNames={...metadata.boards,...metadata.optional};
export const surfaceName=(id:string)=>Object.hasOwn(panelNames,id)?panelNames[id as keyof typeof panelNames].name:"";
export const knownSupport=(id:string)=>Object.hasOwn(panelNames,id)||Object.hasOwn(metadata.hosts,id);

export function accepts(list:Binding[]|undefined,v:BoardFace){
  if(!list)return true;
  const b=list.find(b=>b.id===v.board);
  return !!b&&(v.inside?b.faces.includes("inside"):b.faces.some(f=>f==="outside"||f==="front"));
}
export const firstFace=(board:Board,row?:Binding):BoardFace=>({board,inside:row?.faces[0]==="inside"});

// Project previews may be archived and lack a live library response. Resolve
// only their own supported surfaces and the optional mesh actually in that plan.
export function bundledBoards(model:Spec["model"],inner:boolean):Binding[]{
  const cabinet=interfaces.cabinets[model];
  const profile=interfaces.profiles[cabinet.profile as keyof typeof interfaces.profiles];
  const list:Binding[]=[];
  for(const [type,b] of Object.entries(metadata.boards)){
    const plane=profile[type as keyof typeof profile];
    if(!plane||!isBoard(type))continue;
    const row={type,part:plane.part,profile:cabinet.profile,faces:b.faces};
    if("leaves" in b&&cabinet.leaves>1){
      for(const [hand,name] of Object.entries(b.leaves))list.push({...row,id:type+":"+hand,name,hand});
    }else list.push({...row,id:type,name:b.name});
  }
  if(inner&&"optional" in cabinet&&cabinet.optional.includes("inner"))
    list.push({id:"inner",type:"inner",...metadata.optional.inner});
  return list;
}
