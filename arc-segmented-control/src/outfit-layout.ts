import profile from "./ae-linkage.json" with {type:"json"};
import type {Mount} from "./fitting-layout";

export const outfitCodes=profile.outfitCodes;
export const defaultOutfit=profile.outfit;
export type OutfitSettings=typeof defaultOutfit & {approved?:string};
export type OutfitKind=keyof typeof outfitCodes;
export const roofKinds=["weld","slope"] as const;
export const outfitKind=(code:string)=>(Object.keys(outfitCodes) as OutfitKind[]).find(k=>outfitCodes[k]===code);
export const isRoof=(code:string)=>roofKinds.some(k=>outfitCodes[k]===code);
export const outfitNames={base:"焊接底座",cover:"底座盖板",weld:"焊接式",slope:"FJD1"};
export const sides:Record<string,string>={front:"前",back:"后",left:"左",right:"右"};
export type OutfitPart={
  kind:OutfitKind;item:string;index:number;face:"bottom"|"top";side?:string;
  width:number;height:number;depth:number;front:number;gauge:number;pitchX:number;pitchY:number;
  points:{x:number;y:number;u:number;v:number;diameter:number;source:"new"|"off"|"manual"|"preview";holeId?:string}[];
  issue:string;warning:string;invalid?:boolean;blocked?:string[];
};
export type OutfitPlan={
  parts:OutfitPart[];kits:{name:string;perUnit:number}[];notes:string[];
  token:string;approved:boolean;pending:boolean;totalHeight:number;fixedHeight?:boolean;
};
export const partPosition=(m:Mount)=>m.outfit?.side?sides[m.outfit.side]+"侧盖板":m.outfit?.face==="bottom"?"柜底":"柜顶";
export function orderSides(s:string[],i:number,side:string){
  const next=[...s],j=s.indexOf(side);
  if(j>=0)[next[i],next[j]]=[next[j],next[i]];
  return next;
}
