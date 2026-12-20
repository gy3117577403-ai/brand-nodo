import type {OutfitPart} from "./outfit-layout";
import {originalPair} from "./base-rule-data";
import type {Member} from "./welded-assemblies";

export const faces=["front","right","back","left"] as const;
export type Face=typeof faces[number];
// Keep instance ownership and local slot independent from each material's size rule.
export type OptionalSeat<Role extends string,Slot extends string>={
  host:string;version:number;member:Role;side:Slot;
};
export type Seat=OptionalSeat<Member,Face>&{facing?:Face;span:number;mode:"window"|"fixed";
  margins:[number,number];edges:[number,number];centre:[number,number];window:[number,number];pitch:[number,number]};
export type CoverRule=({mode:"fixed";width:number;height:number}|{mode:"window";x:number;y:number})&{thickness:number};
export type CoverTrial={seats:Face[];rule?:CoverRule};
export type CoverCheck={seats:Face[];rule:CoverRule;active:CoverRule;source:boolean;id:string;revision:number;number:number;changed:boolean};
export const fixedCover:CoverRule={mode:"fixed",width:180,height:80,thickness:1.5};
export const faceNames={front:"前",right:"右",back:"后",left:"左"};
export const isFace=(side?:string):side is Face=>faces.some(k=>k===side);
export const facing=(side:Face,turn:number)=>faces[(faces.indexOf(side)+turn+4)%4];
export const seatName=(side:Face,turn=0)=>faceNames[facing(side,turn)]+"窗";
export function memberLocation(front:boolean,turn=0){
  const angle=turn+(front?0:2);
  return faceNames[facing("front",angle)]+"长边 · "+faceNames[facing("right",angle)]+"侧边";
}
export function memberAt(base:OutfitPart,side:Face):Member{
  const front=(base.members??originalPair).front;
  return side==="front"||side==="right"?front:front==="one"?"two":"one";
}
// The instance uses a physical seat, never a BOM row number. Archived
// snapshots without seat metadata still have a local face and one host.
export function attachment(part:OutfitPart,base:OutfitPart,version?:number|null){
  if(part.kind!=="cover"||base.kind!=="base"||!isFace(part.side)||base.invalid||
     (part.parent&&part.parent!==base.item))return;
  const member=memberAt(base,part.side),s=part.seat;
  if(s&&(s.host!==base.item||s.member!==member||s.side!==part.side||
     (version!=null&&s.version!=null&&s.version!==version)))return;
  return {member,side:part.side};
}
export function sameCover(a:CoverRule,b:CoverRule){
  return a.thickness===b.thickness&&(a.mode==="fixed"?b.mode==="fixed"&&a.width===b.width&&a.height===b.height:
    b.mode==="window"&&a.x===b.x&&a.y===b.y);
}
