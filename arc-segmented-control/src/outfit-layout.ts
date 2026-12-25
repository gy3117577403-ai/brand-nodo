import profile from "./ae-linkage.json" with {type:"json"};
import type {Mount} from "./fitting-layout";

export const outfitCodes=profile.outfitCodes;
export const defaultOutfit=profile.outfit;
export const windowPattern=profile.baseWindowRule;
export type BaseCut={automatic?:boolean;side:string;u:number;v:number;width:number;height:number};
export const depthRule=profile.baseDepthRule;
export type BaseDepth={anchor:"back"|"center"|"front";depth:number};
export type OutfitSettings=typeof defaultOutfit & {baseDepth?:BaseDepth;windows?:BaseCut[];approved?:string;heightOverride?:boolean;windowOrder?:boolean};
export type BaseSize=Pick<OutfitSettings,"height"|"heightOverride"|"baseDepth">;
export function baseChoice(value:string|number):BaseSize{
  const [depth,h]=String(value).split("@");
  const [anchor,n]=depth.split(":");
  const size:BaseSize={height:Number(h)||defaultOutfit.height};
  if((anchor==="back"||anchor==="center"||anchor==="front")&&Number(n)>depthRule.minimumExclusive)
    size.baseDepth={anchor,depth:Number(n)};
  return size;
}
export function encodeBaseChoice({height,baseDepth:d}:BaseSize){
  return (d?d.anchor+":"+d.depth:"standard")+(height===defaultOutfit.height?"":"@"+height);
}
export const baseLength=(cabinet:number,custom?:BaseDepth)=>custom?.depth??cabinet-depthRule.deduction;
export type OutfitKind=keyof typeof outfitCodes;
export const roofKinds=["weld","slope"] as const;
export const outfitKind=(code:string)=>(Object.keys(outfitCodes) as OutfitKind[]).find(k=>outfitCodes[k]===code);
export const isRoof=(code:string)=>roofKinds.some(k=>outfitCodes[k]===code);
export const outfitNames={base:"焊接底座",cover:"底座盖板",weld:"焊接式",slope:"FJD1"};
export const sides:Record<string,string>={front:"前",back:"后",left:"左",right:"右"};
type Components=typeof profile.outfitFastenerRule;
export type OutfitHardware={
  model:Components["roof"]|Components["base"];local:[number,number][];revision:number;pending:boolean;
  clearance:number;tip:number;neckGap?:number;threadOut?:number;edgeGap?:number;tabOverlap?:number;seatGap?:number;skinGap?:number;
};
export const outfitHardwareId=(p:OutfitPart,role:"bolt"|"seal"|"cage")=>"structure/outfit-"+p.kind+"/"+role;
export type OutfitPart={
  hardware?:OutfitHardware;
  baseDrop?:number;
  windowRevision?:number;
  windows?:(BaseCut & {pitch?:[number,number]})[];
  roofRevision?:number;
  roofSeat?:{drop:number;side:number;rear:number;front:number};
  seat?:import("./window-attachment").Seat;
  members?:import("./base-rule-data").WeldPair;
  frame?:{width:number;depth:number;left:number;front:number};
  structure?:import("./roof-kit-data").Structure;
  kind:OutfitKind;item:string;parent?:string;index:number;face:"bottom"|"top";side?:string;
  left?:number;low?:number;skin?:number;supportGauge?:number;supportLength?:number;kit?:string;kitQty?:number;
  width:number;height:number;depth:number;front:number;gauge:number;pitchX:number;pitchY:number;
  points:{x:number;y:number;u:number;v:number;diameter:number;source:"new"|"off"|"manual"|"preview";holeId?:string}[];
  issue:string;warning:string;invalid?:boolean;blocked?:string[];
};
export type OutfitPlan={
  parts:OutfitPart[];kits:{name:string;perUnit:number;specification?:string;pending?:boolean;owner?:string}[];notes:string[];
  token:string;approved:boolean;pending:boolean;totalHeight:number;fixedHeight?:boolean;
};
import {seatName} from "./window-attachment";
export const partPosition=(m:Mount)=>m.outfit?.seat?"焊件 "+(m.outfit.seat.member==="one"?1:2)+" · "+seatName(m.outfit.seat.side,m.editionPose?.[5])+"盖板":m.outfit?.side?sides[m.outfit.side]+"侧盖板":m.outfit?.face==="bottom"?"柜底":"柜顶";
export function orderSides(s:string[],i:number,side:string){
  const next=[...s],j=s.indexOf(side);
  if(j>=0)[next[i],next[j]]=[next[j],next[i]];
  return next;
}
