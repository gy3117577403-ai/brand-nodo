import {rails,railRule,side,faceNames,type InsidePart} from "./interior-layout";
import profile from "./ae-linkage.json" with {type:"json"};
import {mm,type LinkSettings} from "./ae-linkage";
import type {Spec} from "./fitting-layout";
import type {FixingPlan} from "./fixing-layout";
import type {CabinetHole} from "./engineering-api";

import {mountLayout,type Mounting,type StudRule} from "./mount-layout";
const size=profile.sizing;

// Same section as ae_rails.rear_reach. The mounting plate ends at D−25,
// before the rear return. t starts at the outer R3 tangent.
export function railReach(t:number,dist:number){
  const b=railRule.bend,r=b.radius,inner=r-b.sheet,half=profile.interior.railSpan/2,axis=railRule.railPlane-r;
  if(dist>=half-.005)return 0;
  if(t<=0)return axis+Math.sqrt(Math.max(0,r*r-Math.max(0,dist-half+r)**2));
  if(t<=r){
    if(dist<b.width/2-.005)return axis+Math.sqrt(Math.max(0,r*r-t*t));
    return dist<b.neckWidth/2-.005||dist>half-b.sheet+.005?axis:0;
  }
  const angle=b.angle*Math.PI/180,x=r+inner,tangent=x-inner*Math.sin(angle);
  return t<=tangent?b.neckHeight-Math.sqrt(Math.max(0,inner*inner-(t-x)**2))
    :b.neckHeight-inner*Math.cos(angle)-(t-tangent)*Math.tan(angle);
}
function railClearance(s:Spec,p:InsidePart,keep:number[][],studs:number[][],issues:string[]){
  const f=p.position.face,wall=side(f),a=wall?0:2,b=wall?2:0;
  const outer=f==="right"?s.width:f==="top"?s.height:0;
  // Match ae_rails.plate_penetration for pre-versioned snapshots.
  const legacy=p.railVersion==null?p.size?.[2]===24.62:p.railVersion===1;
  const peak=p.gauge+railRule.railPlane,y0=s.depth-railRule.rear-(legacy?27.12:railRule.rearStart);
  const label=p.name+" · "+faceNames[f]+"第 "+(p.index+1)+" 根";
  let depth=0;
  for(const k of keep){
    const t=k[1]-y0,dist=Math.max(0,k[b]-p.u,p.u-k[b+3]);
    if(legacy&&dist>=(t<0?17.5:13.75)-.005)continue;
    const reach=legacy?railRule.railPlane-Math.max(0,Math.min(t,1.8))*.5-Math.max(0,t-1.8)*6.05/20.45:railReach(t,dist);
    if(reach)depth=Math.max(depth,p.gauge+reach-(outer?outer-k[a+3]:k[a]));
  }
  if(depth>.005)issues.push(label+"与安装板或折边重叠 "+Number(depth.toFixed(3))+" mm");
  if(studs.some(([x,z])=>Math.hypot(Math.max(0,Math.abs((wall?z:x)-p.u)-profile.interior.railSpan/2),
    Math.max(0,Math.abs(outer-(wall?x:z))-peak))<3.995))issues.push(label+"与安装板 M8 螺柱重叠");
}
export type OuterDoorRule=typeof profile.outerDoorRule;
export function sizing({width:w,height:h,depth:d,model}:{width:number;height:number;depth:number;model:string},door:OuterDoorRule=profile.outerDoorRule){
  const suggested:"AE-101"|"AE-202"|""=w<door.doubleMin?"AE-101":w>door.singleMax?"AE-202":"";
  const small=Math.max(w,h)<=size.small,dual=model==="AE-202";
  const minimum=small&&d<size.shallow?1.2:1.5;
  // Formed top and bottom fit between the sides, with 0.1 mm at the rear of the wrap.
  const board=(wrap:number)=>[mm(w-2*wrap),mm(d-size.front-wrap-0.1)];
  const clear=w-2*door.sideGap;
  return {suggested,minimum,range:minimum===1.5?"1.5":"1.2–1.5",leaf:[dual?(clear-door.middleGap)/2:clear,h-2*door.endGap],
    wrap:[w,d-size.front,h],board,recommended:{door:door.standardGauge,mount:profile.mountPlateRule.thickness}};
}
export const {slot,defaults:coreDefault,ranges:coreRanges}=profile.structure;
export const earthStandard={...profile.structure.earthRule,frontPlane:size.front,
  front:coreDefault.earthFront,bottom:coreDefault.earthBase};
export type EarthRule=typeof earthStandard;
export type EarthSide="left"|"right";
export type EarthPoint=[EarthSide,number,number];
export function groundPoints(p:Pick<Structure,"earth"|"earthPoints">):EarthPoint[]{
  return p.earthPoints??[["left",...p.earth],["right",...p.earth]];
}
export type Pad=Pick<LinkSettings,"sealTop"|"sealBottom"|"sealX"|"sealDepth"|"sealWidth"|"sealHeight"|"sealThickness">;
export type Core=typeof coreDefault & {mounting?:Mounting;pad?:Pad;fastening?:import("./fastening-layout").Config;entry?:import("./entry-layout").Config;controls?:import("./control-layout").Settings;panels?:import("./panel-layout").PanelSettings};
export type CoreView="cabinet"|"plate"|"stud"|"slot";
export type Detail="plate"|"stud"|"earth"|"top"|"bottom";
export type XY=[number,number];
type Gauges=Record<"door"|"mount",number>;
export type Structure={version:number;origin?:XY;config:Core;fastening?:import("./fastening-layout").Plan;entry?:import("./entry-layout").Plan;controls?:import("./control-layout").Plan;panels?:import("./panel-layout").PanelPlan;width:number;height:number;wrap:number;gauge:Gauges;recommended:Gauges;
  panel:{top:number;bottom:number};locked:(keyof Gauges)[];folded:boolean;studs:XY[];earth:XY;earthPoints?:EarthPoint[];pad:Pad;slots:ReturnType<typeof seats>;issues:string[];
  lockBraceRule?:import("./door-brace").LockBraceRule;
  mountPlateRule?:typeof profile.mountPlateRule;
  doorStripRule?:import("./door-strip").StripRule;
  doorBraceRule?:import("./door-brace").DoorBraceRule;
  outerDoorRule?:OuterDoorRule;studRule?:StudRule;earthRule?:EarthRule;kits:{name:string;perUnit:number;unit:string}[]};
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
export function points(w:number,h:number,c:Core=coreDefault):XY[]{
  return mountLayout({width:w,height:h},c).studs;
}
export function structure(s:Spec,c:Core,source:Structure,pad:Pad,manual:CabinetHole[]=[],wall:{x:number;z:number;diameter:number}[]=[],groups?:FixingPlan):Structure{
  const {width:w,height:h,depth:d}=s;
  const {recommended}=sizing(s,source.outerDoorRule);
  const gauge=(k:keyof Gauges)=>source.locked.includes(k)?source.gauge[k]:c[k]||recommended[k];
  const {b:{x:left,z:base,width:pw,height:ph},studs,issues}=mountLayout(s,c,source.studRule);
  const reverse=s.model==="AE-101"&&s.hinge==="right";
  const earth=source.earthRule??earthStandard;
  const y=earth.frontPlane+c.earthFront,z=c.earthBase,wrap=source.wrap;
  const folded=c.fold?c.fold===2:h>(source.mountPlateRule??profile.mountPlateRule).foldAbove;
  const sides:EarthSide[]=earth.single==="hinge"&&s.model==="AE-101"?[reverse?"right":"left"]:["left","right"];
  const earthPoints:EarthPoint[]=sides.flatMap(side=>(earth.pitch?[y,y+earth.pitch]:[y]).map((depth):EarthPoint=>[side,depth,z]));
  if(earthPoints.some(([,depth])=>depth>d-wrap-7)||z>h-8)issues.push("接地螺柱超出侧板");
  if(d-25-(folded?c.lip:gauge("mount"))<24)issues.push("安装板与前框间距不足");
  for(const p of wall)if(studs.some(([x,z])=>Math.hypot(x-p.x,z-p.z)<=6+p.diameter/2))issues.push("焊点与壁挂孔重叠");
  for(const hole of manual){
    const {u,v,face,id}=hole;
    const near=(a:number,b:number,r:number)=>hole.type==="circle"?Math.hypot(a-u,b-v)<=r+hole.diameter!/2+.001:
      Math.hypot(Math.max(0,Math.abs(a-u)-hole.width!/2),Math.max(0,Math.abs(b-v)-hole.height!/2))<=r+.001;
    if(face==="back"&&studs.some(([a,b])=>near(reverse?w-a:a,b,6)))issues.push("安装板螺柱靠近孔位 "+id);
    if(earthPoints.some(([side,depth])=>face===side&&near(d-depth,z,earth.clearance)))issues.push("接地螺柱靠近孔位 "+id);
    if(face==="mount"){
      const rx=(hole.type==="circle"?hole.diameter:hole.width)/2,ry=(hole.type==="circle"?hole.diameter:hole.height)/2;
      const x=reverse?pw-u:u;
      // Partially clipped holes stay reviewable as edge notches.
      if(c.mounting&&Math.min(u+rx,pw-u+rx,v+ry,ph-v+ry)<=0)issues.push("安装板尺寸不足，孔位超出板面 "+id);
      if(studs.some(([a,b])=>Math.abs(a-left-x)<=rx+7&&(b-base<ph/2?v-ry<=b-base+9.5:v+ry>=b-base-9.5)))issues.push("安装板缺口靠近孔位 "+id);
      if(folded&&Math.min(u,pw-u)<=1+gauge("mount")+rx)issues.push("安装板折边靠近孔位 "+id);
    }
  }
  const t=gauge("mount"),back=d-25,stop=s.model==="AE-202"?10:12.5;
  const keep=[[left,back-t,base,left+pw,back,base+ph]];
  if(folded)for(const x of [left,left+pw-1-t])keep.push([x,back-c.lip,base+stop,x+t+1,back,base+ph-stop]);
  const tip=wrap+earth.length;
  if(keep.some(([a,b,c,x2,y2,z2])=>earthPoints.some(([side,depth])=>(side==="left"?a<tip:x2>w-tip)&&
    Math.hypot(Math.max(0,b-depth,depth-y2),Math.max(0,c-z,z-z2))<earth.radius)))issues.push("接地螺柱与安装板或折边重叠");
  if(groups){
    for(const item of [...groups.interior?.parts??[],...groups.innerDoor?.parts??[],...groups.crossbars?.parts??[]]){
      const a=item.bounds, name="name" in item?item.name:item.kind==="leaf"?"内门板":"内门立柱";
      if("position" in item&&"code" in item&&rails[item.code])railClearance(s,item as InsidePart,keep,studs,issues);
      else if(keep.some(b=>[0,1,2].every(k=>Math.min(a[k+3],b[k+3])-Math.max(a[k],b[k])>.005)))issues.push(name+"与安装板或折边重叠");
      if((a[0]<wrap+14||a[3]>w-wrap-14)&&a[1]<y+5&&a[4]>y-5&&a[2]<z+5&&a[5]>z-5)issues.push(name+"与接地螺柱重叠");
    }
  }
  const slots=s.model==="AE-202"&&source.slots.length?seats(s,pad):[];
  for(const slot of slots)if(slot.issue)issues.push(slot.issue);
  return {...source,config:c,origin:[left,base],width:pw,height:ph,recommended,gauge:{door:gauge("door"),mount:gauge("mount")},
    studs,earth:[y,z],earthPoints,folded,issues,slots,pad,kits:source.kits.map((k,i)=>i===1?{...k,perUnit:earthPoints.length}:i?k:{...k,perUnit:studs.length})};
}
export function dragCore(detail:Detail,s:Spec,p:Structure,dx:number,dz:number){
  const v=(n:number,min:number,max:number)=>mm(Math.max(min,Math.min(n,max)));
  const c=p.config;
  if(detail==="earth")return {...c,earthFront:v(c.earthFront+dx,8,s.depth-p.wrap-27-(p.earthRule?.pitch??0)),earthBase:v(c.earthBase+dz,8,s.height-8)};
  if(detail==="stud"||detail==="plate")return {...c,edge:v(c.edge+dx,46,27.5+(p.width-(p.studs.length>=6?40:20))/2),
    end:v(c.end+dz,25,Math.min(500,17.5+p.height/2-8))};
  const key=detail==="top"?"sealTop":"sealBottom";
  return {...c,pad:{...p.pad,sealX:v(p.pad.sealX+dx,-s.width/2,s.width/2),
    [key]:v(p.pad[key]+(detail==="top"?-dz:dz),0,Math.min(2000,s.height))}};
}
