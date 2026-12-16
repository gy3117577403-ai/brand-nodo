import profile from "./ae-linkage.json" with {type:"json"};
import {mm,type LinkSettings} from "./ae-linkage";
import type {Spec} from "./fitting-layout";
import type {FixingPlan} from "./fixing-layout";
import type {CabinetHole} from "./engineering-api";

const size=profile.sizing;
export function sizing({width:w,height:h,depth:d,model}:{width:number;height:number;depth:number;model:string}){
  const suggested:"AE-101"|"AE-202"|""=w<=size.singleMax?"AE-101":w>=size.doubleMin?"AE-202":"";
  const small=Math.max(w,h)<=size.small,dual=model==="AE-202";
  const minimum=small&&d<size.shallow?1.2:1.5;
  return {suggested,minimum,range:minimum===1.5?"1.5":"1.2–1.5",leaf:[w/(dual?2:1)-size.leafTrim,h-size.heightTrim],
    wrap:[w,d-size.front,h],board:(t:number)=>[mm(w-t),mm(d-size.front-t)],recommended:{door:small?1.5:2,mount:h<size.small?2:2.5}};
}
export const {slot,defaults:coreDefault,ranges:coreRanges}=profile.structure;
export type Pad=Pick<LinkSettings,"sealTop"|"sealBottom"|"sealX"|"sealDepth"|"sealWidth"|"sealHeight"|"sealThickness">;
export type Core=typeof coreDefault & {pad?:Pad;fastening?:import("./fastening-layout").Config;entry?:import("./entry-layout").Config;controls?:import("./control-layout").Settings;panels?:import("./panel-layout").PanelSettings};
export type CoreView="cabinet"|"plate"|"stud"|"slot";
export type Detail="plate"|"stud"|"earth"|"top"|"bottom";
export type XY=[number,number];
type Gauges=Record<"door"|"mount",number>;
export type Structure={version:number;config:Core;fastening?:import("./fastening-layout").Plan;entry?:import("./entry-layout").Plan;controls?:import("./control-layout").Plan;panels?:import("./panel-layout").PanelPlan;width:number;height:number;wrap:number;gauge:Gauges;recommended:Gauges;
  panel:{top:number;bottom:number};locked:(keyof Gauges)[];folded:boolean;studs:XY[];earth:XY;pad:Pad;slots:ReturnType<typeof seats>;issues:string[];
  kits:{name:string;perUnit:number;unit:string}[]};
export function padOf({sealX,sealTop,sealBottom,sealDepth,sealWidth,sealHeight,sealThickness}:Pad):Pad{
  return {sealX,sealTop,sealBottom,sealDepth,sealWidth,sealHeight,sealThickness};
}
export function align(pad:Pad):Pad{
  const edge=mm(Math.max(0,slot.base-pad.sealHeight/2));
  return {...pad,sealX:0,sealTop:edge,sealBottom:edge,sealDepth:mm(Math.max(0,slot.front-pad.sealThickness))};
}
export function seats(s:Spec,pad:Pad){
  const {sealX:dx,sealDepth,sealWidth:a,sealHeight:b,sealThickness:t}=pad;
  const y=slot.front,gap=mm(y-sealDepth-t);
  return (["sealTop","sealBottom"] as const).map((side,i)=>{
    const edge=pad[side],dz=edge+b/2-slot.base;
    const issue=Math.abs(dx)+a/2>s.width/2||sealDepth+t>s.depth||pad.sealTop+pad.sealBottom+2*b>s.height?"密封件超界或重叠":
      Math.abs(dx)+slot.width/2>a/2||Math.abs(dz)+slot.height/2>b/2?"未覆盖原槽":
      Math.abs(gap)>.05?(gap>0?"未贴合槽口":"穿入折边"):
      edge+b>slot.step&&sealDepth+t>19.5?"进入中缝台阶":"";
    return {side,x:s.width/2,y,z:i?slot.base:s.height-slot.base,dx,dz,gap,issue:issue?(i?"下胶":"上胶")+issue:""};
  });
}
export function points(w:number,h:number,c=coreDefault):XY[]{
  return [c.edge,w-c.edge,...w>=size.extraStudAt?[w/2]:[]].flatMap(x=>[[x,c.end],[x,h-c.end]] as XY[]);
}
export function structure(s:Spec,c:Core,source:Structure,pad:Pad,manual:CabinetHole[]=[],wall:{x:number;z:number;diameter:number}[]=[],groups?:FixingPlan):Structure{
  const {width:w,height:h,depth:d}=s;
  const {recommended}=sizing(s);
  const gauge=(k:keyof Gauges)=>source.locked.includes(k)?source.gauge[k]:c[k]||recommended[k];
  const studs=points(w,h,c),y=20+c.earthFront,z=c.earthBase,wrap=source.wrap;
  const folded=c.fold?c.fold===2:h>size.foldAbove,issues:string[]=[];
  if(c.edge*2+(w>=size.extraStudAt?40:20)>w||c.end*2+32>h)issues.push("安装板缺口间距不足");
  if(y>d-wrap-7||z>h-8)issues.push("接地螺柱超出侧板");
  if(d-25-(folded?c.lip:gauge("mount"))<24)issues.push("安装板与前框间距不足");
  for(const p of wall)if(studs.some(([x,z])=>Math.hypot(x-p.x,z-p.z)<=6+p.diameter/2))issues.push("焊点与壁挂孔重叠");
  for(const hole of manual){
    const {u,v,face,id}=hole;
    const near=(a:number,b:number,r:number)=>hole.type==="circle"?Math.hypot(a-u,b-v)<=r+hole.diameter!/2+.001:
      Math.hypot(Math.max(0,Math.abs(a-u)-hole.width!/2),Math.max(0,Math.abs(b-v)-hole.height!/2))<=r+.001;
    if(face==="back"&&studs.some(([a,b])=>near(a,b,6)))issues.push("安装板螺柱靠近孔位 "+id);
    if((face==="left"||face==="right")&&near(d-y,z,5))issues.push("接地螺柱靠近孔位 "+id);
    if(face==="mount"){
      const rx=(hole.type==="circle"?hole.diameter:hole.width)/2,ry=(hole.type==="circle"?hole.diameter:hole.height)/2;
      if(Math.min(v,h-35-v)-ry<=c.end-8&&studs.some(([a])=>Math.abs(a-27.5-u)<=rx+7))issues.push("安装板缺口靠近孔位 "+id);
      if(folded&&Math.min(u,w-55-u)<=1+gauge("mount")+(hole.type==="circle"?hole.diameter:hole.width)/2)issues.push("安装板折边靠近孔位 "+id);
    }
  }
  if(groups){
    const t=gauge("mount"),back=d-25,stop=s.model==="AE-202"?27.5:30;
    const keep=[[27.5,back-t,17.5,w-27.5,back,h-17.5]];
    if(folded)for(const x of [27.5,w-28.5-t])keep.push([x,back-c.lip,stop,x+t+1,back,h-stop]);
    for(const item of [...groups.interior?.parts??[],...groups.innerDoor?.parts??[],...groups.crossbars?.parts??[]]){
      const a=item.bounds, name="name" in item?item.name:item.kind==="leaf"?"内门板":"内门立柱";
      if(keep.some(b=>[0,1,2].every(k=>Math.min(a[k+3],b[k+3])-Math.max(a[k],b[k])>.005)))issues.push(name+"与安装板或折边重叠");
      if((a[0]<wrap+14||a[3]>w-wrap-14)&&a[1]<y+5&&a[4]>y-5&&a[2]<z+5&&a[5]>z-5)issues.push(name+"与接地螺柱重叠");
    }
  }
  const slots=s.model==="AE-202"&&source.slots.length?seats(s,pad):[];
  for(const slot of slots)if(slot.issue)issues.push(slot.issue);
  return {...source,config:c,width:w-size.mountWidth,height:h-size.mountHeight,recommended,gauge:{door:gauge("door"),mount:gauge("mount")},
    studs,earth:[y,z],folded,issues,slots,pad,kits:source.kits.map((k,i)=>i?k:{...k,perUnit:studs.length})};
}
export function dragCore(detail:Detail,s:Spec,p:Structure,dx:number,dz:number){
  const v=(n:number,min:number,max:number)=>mm(Math.max(min,Math.min(n,max)));
  const c=p.config;
  if(detail==="earth")return {...c,earthFront:v(c.earthFront+dx,8,s.depth-p.wrap-27),earthBase:v(c.earthBase+dz,8,s.height-8)};
  if(detail==="stud"||detail==="plate")return {...c,edge:v(c.edge+dx,46,(s.width-(s.width>=size.extraStudAt?40:20))/2),
    end:v(c.end+dz,25,Math.min(500,s.height/2-16))};
  const key=detail==="top"?"sealTop":"sealBottom";
  return {...c,pad:{...p.pad,sealX:v(p.pad.sealX+dx,-s.width/2,s.width/2),
    [key]:v(p.pad[key]+(detail==="top"?-dz:dz),0,Math.min(2000,s.height))}};
}
