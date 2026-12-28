import {aeKitPartName} from "./ae-kits";
import type {PriceRecord} from "./price-library-api";
import {type Changes,type Correction,zero} from "./review-pose";

export type PositionField={axis:number;label:string;value:number;sign:number};
export type DatumPoint={
  u:number;v:number;x:number;y:number;z:number;label:string;slot:number;diameter?:number;width?:number;height?:number;
  mirror?:boolean;contour?:number[][];pad?:number[];source?:string;conflict?:boolean;
};
export type DatumPanel={
  name:string;camera:string;width:number;height:number;points:DatumPoint[];horizontal:string;vertical:string;windows?:number[][];
};
export type ReviewView={
  kind:"lock"|"box"|"hinge"|"tube"|"rod"|"seal"|"inner"|"ring"|"plate"|"base"|"cover"|"slope"|"wall"|"strip"|"lamp"|"bar"|"rail";
  seats:{label:string;location:string;axes:PositionField[]}[];panels:DatumPanel[];action:string;note:string;
  turn:number|null;step:number;related:string[];kits:{name:string;perUnit:number;unit?:string}[];parent?:string;
  length?:number;stock?:number;
};
export const partTitle=(item:Pick<PriceRecord,"name"> & {code?:string})=>aeKitPartName(item.code,item.name).replace(/^AE\s*箱\s*/,"")
  .replace(/焊接总成$|（图纸版）$/,"").trim()||item.name;
export const mm=(value:number)=>Number(value.toFixed(3));
export const formatSize=(values:number[])=>values.map(mm).join(" × ")+" mm";

export function writePose(moves:Changes,index:number,pose:Correction){
  if(pose.some(Boolean))moves[index]=pose;
  else delete moves[index];
}

// Only couple the shared degrees of freedom, preserving other per-instance overrides.
export function alignPair(view:ReviewView|undefined,dual:boolean,instance:number,input:Changes){
  if(!view||!dual||!["hinge","tube","seal"].includes(view.kind)||!view.seats[instance^1])return input;
  const other=instance^1,next={...input},from=next[instance]??zero;
  const peer:Correction=[...(next[other]??zero)];
  if(view.kind==="seal"){peer[0]=from[0];peer[1]=from[1];}
  else peer[2]=from[2];
  writePose(next,other,peer);
  return next;
}
