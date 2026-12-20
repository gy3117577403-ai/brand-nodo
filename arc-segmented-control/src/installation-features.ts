import {Vector3} from "three";
import type {Surface} from "./explosion-scene";
import type {Aperture,BoreTrace} from "./installation-geometry";

export type FeatureMark={
  role:"part"|"mate"|"rule"|"alert"; points:Vector3[]; label?:string; loop?:boolean; segments?:boolean;
};
export type Feature={
  id:string; title:string; state:"几何符合"|"待确认"|"配合异常";
  rule:string; part:string; mate:string; reading:string;
  marks:FeatureMark[]; surfaces?:Surface[]; view?:"axis"|"back"|"front"|"side";
  values?:Record<string,number>;
  // Populated only from an independent source for this exact interface.
  proof?:string; section?:BoreTrace; locator?:Vector3;
};
export type Audit={source:string;limit:string;items:Feature[]};
export const dim=(n:number,places=3)=>Number.isFinite(n)?String(+n.toFixed(places)):"—";
export const delta=(n:number)=>n!==0&&Math.abs(n)<.00001?"<0.00001":dim(n,5);
export const point=(p:Vector3)=>p.toArray().map(v=>dim(v)).join(" / ");
export const missing=(id:string,title:string,rule:string,mate:string,part="未取到可识别的配件特征"):Feature=>({
  id,title,rule,part,mate,reading:"缺少完整配合依据",state:"待确认",marks:[]
});
export const path=(role:FeatureMark["role"],points:Vector3[],label?:string,loop=false):FeatureMark=>({role,points,label,loop});
export const rim=(hole:Aperture,label?:string)=>path("mate",hole.outline,label,true);
export function circle(role:FeatureMark["role"],p:Vector3,r:number,axis:"y"|"z",label?:string){
  const points=Array.from({length:48},(_,i)=>{
    const a=i*Math.PI/24,y=r*Math.sin(a);
    return p.clone().add(new Vector3(r*Math.cos(a),axis==="z"?y:0,axis==="y"?y:0));
  });
  return path(role,points,label,true);
}
export function rectangle(p:Vector3,w:number,h:number){
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,z])=>p.clone().add(new Vector3(x*w/2,0,z*h/2)));
}
export const gapXZ=(a:Vector3,b:Vector3)=>Math.hypot(a.x-b.x,a.z-b.z);
export const gapXY=(a:Vector3,b:Vector3)=>Math.hypot(a.x-b.x,a.y-b.y);
// This only answers whether a nominal dimension is distinguishable at
// float32 vertex precision. A nominal match cannot sign off a fit.
export const nominal=(a:number,b:number,scale:number)=>Math.abs(a-b)<=Math.max(1,scale)*2**-21;
export const summaryOf=(a:Audit)=>a.items.some(i=>i.state==="配合异常")?"配合异常":
  a.items.every(i=>i.state==="几何符合")?"几何符合":"待确认";
