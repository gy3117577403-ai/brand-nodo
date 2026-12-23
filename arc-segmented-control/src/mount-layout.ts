import type {CabinetHole} from "./engineering-api";
import type {Core,Structure,XY} from "./structure-layout";
import profile from "./ae-linkage.json" with {type:"json"};

type Size={width:number;height:number};
export type Station=[number,number,0|1];
export type Mounting=Size & {
  weld?:"plate"|"cabinet"|"points"; edition?:number;
  anchor:number; dx:number; dz:number; count:0|4|6;
  margins?:[number,number,number,number]; stations?:Station[]; fixed?:boolean;
};
export type Rect=Size & {x:number;z:number};
export const standard:Mounting={width:0,height:0,anchor:4,dx:0,dz:0,count:0};
export const studStandard={...profile.structure.studRule,threshold:profile.sizing.extraStudAt,
  edge:profile.structure.defaults.edge,end:profile.structure.defaults.end};
export type StudRule=typeof studStandard;
export const studCount=(width:number,rule=studStandard)=>rule.counts[width>=rule.threshold?1:0];
export function standardWelds(c:Core,rule=studStandard){
  if(c.mounting?.weld)return c.mounting.weld==="cabinet";
  return !c.mounting?.stations&&!c.mounting?.count&&c.edge===rule.edge&&c.end===rule.end;
}
export const anchorNames=["左上","上中","右上","左中","中心","右中","左下","下中","右下"];
const round=(n:number)=>Math.round(n*10000)/10000;
export function mountKey(m?:Mounting){
  return m&&JSON.stringify([m.width,m.height,m.anchor,m.dx,m.dz,m.count,m.margins,m.stations,!!m.fixed,m.weld,m.edition]);
}
export function boardRect(s:Size,m=standard):Rect{
  if(m.margins){
    const [x,z,r,t]=m.margins;
    return {x,z,width:round(s.width-x-r),height:round(s.height-z-t)};
  }
  const width=m.width||s.width-55,height=m.height||s.height-35;
  const axis=(gap:number,side:number,d:number)=>round([d,gap/2+d,gap-d][side]);
  return {width,height,x:axis(s.width-width,m.anchor%3,m.dx),z:axis(s.height-height,2-Math.floor(m.anchor/3),m.dz)};
}
export function margins(s:Size,b:Rect):NonNullable<Mounting["margins"]>{
  return [b.x,b.z,round(s.width-b.x-b.width),round(s.height-b.z-b.height)];
}
export function locate(s:Size,m:Mounting,b:Rect):Mounting{
  if(m.margins)return {...m,margins:margins(s,b)};
  const axis=(gap:number,side:number,at:number)=>round([at,at-gap/2,gap-at][side]);
  return {...m,dx:axis(s.width-b.width,m.anchor%3,b.x),dz:axis(s.height-b.height,2-Math.floor(m.anchor/3),b.z)};
}
export function stations(s:Size,b:Rect,c:Core,rule=studStandard):Station[]{
  const m=c.mounting;
  if(m?.stations)return m.stations;
  const count=m?.count||studCount(s.width,rule);
  if(standardWelds(c,rule)){
    // Plate-local coordinates, measured from the corresponding open edge.
    const xs=[rule.edge,s.width-rule.edge];
    if(count===6)xs.push(s.width/2);
    return xs.flatMap(x=>[[round(x-b.x),round(rule.end-b.z),0],
      [round(x-b.x),round(b.z+b.height-s.height+rule.end),1]] as Station[]);
  }
  const edge=c.edge-27.5, end=c.end-17.5;
  const xs=[edge,b.width-edge];
  if(count===6)xs.push(b.width/2);
  return xs.flatMap(u=>[[round(u),round(end),0],[round(u),round(end),1]] as Station[]);
}
export function mountLayout(s:Size,c:Core,rule=studStandard){
  const b=boardRect(s,c.mounting),{x,z,width,height}=b;
  const rows=stations(s,b,c,rule),issues:string[]=[];
  if(Math.min(...margins(s,b))<2)issues.push("安装板超出柜内范围，请调整尺寸或留边");
  if(width<=36||height<=32)issues.push("安装板过小，无法容纳折角和缺口");
  const studs:XY[]=rows.map(([u,d,top],i)=>{
    if(Math.min(u,width-u)<18||d<7.5||2*d+16>height){
      const issue=standardWelds(c,rule)?"安装板无法覆盖标准焊点，请调整板尺寸或位置":"安装板螺柱 "+(i+1)+" 超出缺口可用范围";
      if(!issues.includes(issue))issues.push(issue);
    }
    if(rows.slice(0,i).some(([v,e,t])=>Math.abs(u-v)<19.999999&&(t===top||Math.hypot(u-v,height-d-e)<19.999999)))
      issues.push("安装板缺口间距不足");
    return [round(x+u),round(z+(top?height-d:d))];
  });
  return {b,studs,issues};
}

export function dragBoard(s:Size,p:Structure,i:number,dx:number,dz:number,snap=false):Core{
  const m=p.config.mounting??standard,b=boardRect(s,m);
  const clamp=(n:number,a:number,h:number)=>Math.max(a,Math.min(n,h));
  function axis(value:number,n:number,space:number,d:number,side:number,inset:number){
    const align=(v:number,points:number[])=>snap?points.find(t=>Math.abs(v-t)<3)??v:v;
    if(side===-1)return [clamp(align(value+d,[(space-n)/2,inset,space-n-inset]),2,space-n-2),n];
    if(side===1)return [value,n];
    if(side===0){
      const at=clamp(align(value+d,[inset]),2,value+n-64);
      return [at,value+n-at];
    }
    return [value,clamp(align(value+n+d,[space-inset])-value,64,space-value-2)];
  }
  const [x,width]=axis(b.x,b.width,s.width,dx,i===4?-1:i%3,27.5);
  const [z,height]=axis(b.z,b.height,s.height,dz,i===4?-1:2-Math.floor(i/3),17.5);
  return {...p.config,mounting:locate(s,{...m,width:width===b.width?m.width:round(width),
    height:height===b.height?m.height:round(height)},{x,z,width,height})};
}

export function growPlate(s:Size,m:Mounting,holes:CabinetHole[],reverse:boolean,end:number):Mounting{
  const b=boardRect(s,m);
  const boxes=holes.filter(h=>h.face==="mount").map(h=>{
    const a=(h.type==="circle"?h.diameter:h.width)/2,d=(h.type==="circle"?h.diameter:h.height)/2;
    const u=m.fixed&&reverse?b.width-h.u:h.u;
    return [u-a,h.v-d,u+a,h.v+d];
  });
  if(!boxes.length)return m;
  const max=(i:number)=>Math.max(...boxes.map(r=>r[i]));
  const min=(i:number)=>Math.min(...boxes.map(r=>r[i]));
  // Local U can start at either edge. Grow away from that edge without
  // changing the user's anchor or silently switching their hole mode.
  const x=m.fixed?Math.min(0,min(0)-12):0,z=m.fixed?Math.min(0,min(1)-end):0;
  const width=round(Math.max(b.width,max(2)+12)-x),height=round(Math.max(b.height,max(3)+end)-z);
  const next={...m,margins:undefined,width,height};
  const box=m.fixed?{x:b.x+x,z:b.z+z,width,height}:m.margins?{...b,width,height}:boardRect(s,next);
  if(!m.fixed){
    box.x=Math.max(2,Math.min(s.width-width-2,box.x));
    box.z=Math.max(2,Math.min(s.height-height-2,box.z));
  }
  return locate(s,next,box);
}

// Counter-translate local coordinates only when explicitly pinned to the cabinet.
// On a right-hinged AE-101, CAD measures U from the right, before the final mirror.
export function pinHoles(holes:CabinetHole[],a:Rect,b:Rect,reverse:boolean){
  const du=round(reverse?b.x+b.width-a.x-a.width:a.x-b.x),dv=round(a.z-b.z);
  if(!du&&!dv)return holes;
  return holes.map(h=>{
    if(h.face!=="mount")return h;
    const next={...h,u:h.u+du,v:h.v+dv};
    if(h.sourceDatum){
      const d=h.sourceDatum;
      next.sourceDatum={...d,to:{x:d.to.x+du,y:d.to.y+dv},targetCorner:null};
    }
    if(h.manualPlacement){
      const {board,copiedFrom}=h.manualPlacement;
      next.manualPlacement={board:{...board,width:b.width,height:b.height},copiedFrom};
    }
    return next;
  });
}
