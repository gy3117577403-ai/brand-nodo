import {projectHoles,resizeBounds,type Profile,type Resolved} from "./profile-geometry";
import interfaces from "./cabinet-interfaces.json" with {type:"json"};
import {Box3, Matrix4, Quaternion, Vector3} from "three";
import type {Hand, Mount, Rule, Size, Spec} from "./fitting-layout";

const types=interfaces.mounting.boards;
export const surfaces=Object.fromEntries(Object.entries(types).map(([id,b])=>[id,b.name])) as Record<keyof typeof types,string>;
export const templates = {fixed:"板面固定",through:"穿板安装",axis:"同轴安装",pair:"两点连接"};
export type Surface = keyof typeof surfaces;
export type Datum = {
  profile?:Profile;
  surface:Surface; mode:keyof typeof templates; pin:Size; normal:Size; offset:number; pitch:number;
  host?:import("./mount-parents").ParentRule;
  fit?:{extend?:boolean;edge:boolean;clearance:number;contain:boolean};
  checkPlate?:boolean; end?:Size; to?:Rule; diameter?:number; bore?:number; depth?:number; twist:number;
};
export type MountPose = {
  profile?:Resolved;
  surface:Surface; at:Size; rotation:[number,number,number,number]; target?:Size;
  mismatch?:number; span?:number; width:number; height:number; x:number; y:number;
  rect:[number,number,number,number]; issue:string;
  anchorShift?:[number,number]; adjusted?:boolean;
};
const V=(...coords:Size)=>new Vector3(...coords);
const X=V(1,0,0),Y=V(0,1,0),Z=V(0,0,1);
const minus=(v:Vector3)=>v.clone().negate();
const axes:Record<string,Vector3>={x:X,y:Y,z:Z,"-x":minus(X),"-y":minus(Y),"-z":minus(Z)};
export function cabinetProfile(s:Spec){return interfaces.cabinets[s.model];}
export type PlaneDefinition=typeof interfaces.profiles.ae[keyof typeof interfaces.profiles.ae];
export function mountingFace(s:Spec,surface:Surface,source?:PlaneDefinition){
  const c=cabinetProfile(s);
  const {width,height,depth,structure:p}=s,plateGauge=p?.gauge.mount??2.5;
  const fields:Record<string,number>={width,height,depth,mm:1,wrap:p?.wrap??s.frameGauge??1.5,
    leafWidth:width/c.leaves-c.doorTrim,leafHeight:height-c.heightTrim,
    doorGauge:s.gauge??p?.gauge.door??2,topGauge:p?.panel.top??1.5,bottomGauge:p?.panel.bottom??1.5,
    plateX:p?.origin?.[0]??27.5,plateZ:p?.origin?.[1]??17.5,plateY:depth-25-plateGauge,
    plateWidth:p?.width??width-55,plateHeight:p?.height??height-35,plateGauge};
  const read=(value:string|number|object):number=>typeof value==="string"?fields[value]:
    typeof value==="number"?value:Object.entries(value).reduce((sum,[k,n])=>sum+fields[k]*n,0);
  const panel=source??interfaces.profiles[c.profile as keyof typeof interfaces.profiles][surface];
  return {part:panel.part,origin:new Vector3().fromArray(panel.origin.map(read)),u:axes[panel.u],v:axes[panel.v],
    n:axes[panel.n],width:read(panel.size[0]),height:read(panel.size[1]),t:read(panel.gauge)};
}
export function insertion(d:Datum){return d.offset-(d.mode==="through"?(d.depth??0):0);}
function distance(mode:string,value:number,span:number,hand:Hand){
  if(mode==="hinge")mode=hand;
  if(mode==="latch")mode=hand==="left"?"right":"left";
  if(mode==="ratio")return span*value/100;
  if(mode==="center")return span/2+value;
  return mode==="top"||mode==="right"?span-value:value;
}
function basis(z:Vector3,up:Vector3) {
  const axis=z.clone().normalize();
  const vertical=Math.abs(up.dot(axis))<.999?up:Math.abs(axis.z)<.999?Z:Y;
  const x=vertical.clone().cross(axis).normalize(),y=axis.clone().cross(x);
  return new Matrix4().makeBasis(x,y,axis);
}
export function solveMount(s:Spec,d:Datum,r:Rule,bounds:[Size,Size],index=0):MountPose{
  const hand=cabinetProfile(s).leaves===1?s.hinge:r.face;
  const f=r.frame;
  const {origin,u,v,n,width,height,t}=f?{...f,origin:V(...f.origin),u:V(...f.u),v:V(...f.v),n:V(...f.n),t:0}:mountingFace(s,d.surface);
  const normal=!f&&r.side==="inside"?minus(n):n.clone();
  const position=(rule:Rule)=>{
    const x=distance(rule.across,rule.x,width,hand)+index*d.pitch+
      (f?.point&&rule.across==="center"?(f.point[0]-.5)*width:0);
    const y=distance(rule.vertical,rule.y,height,hand)+
      (f?.point&&rule.vertical==="center"?(f.point[1]-.5)*height:0);
    return {x,y,point:origin.clone().addScaledVector(u,x).addScaledVector(v,y)
      .addScaledVector(normal,insertion(d)+(r.side==="inside"?t:0))};
  };
  const start=position(r), {point}=start, pin=V(...d.pin), a=V(...d.normal).normalize();
  let {x,y}=start;
  const next=d.mode==="pair"&&d.to&&d.end?position(d.to):undefined;
  const src=next?V(...d.end!).sub(pin):a,dst=next?next.point.clone().sub(point):normal;
  const mismatch=next?dst.length()-src.length():undefined;
  const custom=d.profile&&resizeBounds(d.profile,bounds,d.pin,s,width,height);
  if(custom)bounds=custom.bounds;
  let issue=custom?.issue??"";
  if((d.mode==="axis"||d.mode==="through")&&d.diameter&&d.bore&&d.bore<d.diameter)
    issue="配合孔小于轴径 "+Number((d.diameter-d.bore).toFixed(3))+" mm";
  if(d.mode==="through"&&(d.depth??0)-d.offset<t-.001)issue||="穿入深度不足，板厚 "+t+" mm";
  if(src.length()<.001||dst.length()<.001)issue="请分开两个连接点";
  if(src.length()<.001)src.copy(Z);
  if(dst.length()<.001)dst.copy(X);
  if(!issue&&Math.abs(mismatch??0)>.1)issue="连接点距相差 "+Number(Math.abs(mismatch!).toFixed(2))+" mm";
  const rotation=new Quaternion().setFromRotationMatrix(basis(dst,next?normal:v).multiply(basis(src,next?a:Y).transpose()));
  rotation.premultiply(new Quaternion().setFromAxisAngle(dst.clone().normalize(),(r.turn*90+d.twist)*Math.PI/180));
  const rect:MountPose["rect"]=[Infinity,Infinity,-Infinity,-Infinity];
  // Only new panel editions request this envelope check. The door uses its
  // own moving frame, so a cabinet-space intersection there would be invalid.
  const box=!f&&d.checkPlate&&r.side==="inside"&&d.surface!=="door"&&d.surface!=="mount"?new Box3():undefined;
  for(let i=0;i<8;i++){
    const p=V(bounds[i&1][0],bounds[(i>>1)&1][1],bounds[(i>>2)&1][2]).sub(pin).applyQuaternion(rotation);
    const U=x+p.dot(u), B=y+p.dot(v);
    if(box)box.expandByPoint(p.clone().add(point));
    rect[0]=Math.min(rect[0],U);rect[1]=Math.min(rect[1],B);
    rect[2]=Math.max(rect[2],U);rect[3]=Math.max(rect[3],B);
  }
  // A fixed part never stretches. Locate the selected pin or the projected
  // footprint AFTER rotation. CAD, review and interactive preview share this path.
  let anchorShift:MountPose["anchorShift"],adjusted=false;
  if(d.fit&&d.mode==="fixed"){
    const {edge,clearance,contain}=d.fit;
    const move=(mode:string,at:number,span:number,low:number,high:number)=>{
      const near=mode==="left"||mode==="bottom"||mode==="hinge"&&hand==="left"||mode==="latch"&&hand==="right";
      const from=mode==="center"||mode==="ratio"?(low+high)/2:near?low:high;
      const shift=edge?at-from:0;
      if(d.fit?.extend){
        // A canopy is intentionally wider than its carrier. Retain the actual
        // signed overhang, but never allow a completely disjoint footprint.
        if(low+shift>=span||high+shift<=0)issue||="防雨顶与安装面没有重叠";
        return {shift,delta:shift};
      }
      const min=clearance-low,max=span-clearance-high;
      // Only remove floating-point roundoff. No manufacturing tolerance is implied.
      const limit=1e-9;
      const room=min<=max+limit,ok=shift>=min-limit&&shift<=max+limit;
      if(!room||!ok&&!contain)issue||=clearance?"无法保留 "+clearance+" mm 边距":"超出"+(f?"安装面":surfaces[d.surface])+"边界";
      if(room&&!ok&&contain)adjusted=true;
      return {shift,delta:room&&!ok&&contain?Math.max(min,Math.min(max,shift)):shift};
    };
    const a=move(r.across,x,width,rect[0],rect[2]),b=move(r.vertical,y,height,rect[1],rect[3]);
    anchorShift=[a.shift,b.shift];
    x+=a.delta;y+=b.delta;
    rect[0]+=a.delta;rect[2]+=a.delta;rect[1]+=b.delta;rect[3]+=b.delta;
    const delta=u.clone().multiplyScalar(a.delta).addScaledVector(v,b.delta);
    point.add(delta);box?.translate(delta);
  }else if(Math.min(rect[0],rect[1],width-rect[2],height-rect[3])<-.01)issue||="超出"+surfaces[d.surface]+"边界";
  if(box&&!issue){
    const plate=mountingFace(s,"mount"),a=plate.origin,b=a.clone().add(V(plate.width,plate.t,plate.height));
    if(box.min.x<b.x&&box.max.x>a.x&&box.min.y<b.y&&box.max.y>a.y&&box.min.z<b.z&&box.max.z>a.z)
      issue="与安装板占用空间重叠";
  }
  if(d.mode==="through"&&d.depth){
    const forward=bounds[1].reduce((total,high,i)=>{
      const dot=d.normal[i];
      return total+dot*((dot>0?high:bounds[0][i])-d.pin[i]);
    },0);
    if(d.depth-d.offset>forward+.001) issue||="穿入深度超出零件轴向长度";
  }
  let profile:Resolved|undefined;
  if(d.profile&&custom){
    const {marks,issue:bad}=projectHoles(d.profile,rect,width,height);
    issue||=bad;
    const inverse=rotation.clone().invert();
    profile={spans:custom.spans,stretch:custom.stretch,marks,
      u:u.clone().applyQuaternion(inverse).toArray(),v:v.clone().applyQuaternion(inverse).toArray()};
  }
  return {profile,surface:f?.surface??d.surface,at:point.toArray(),target:next?.point.toArray(),span:next?dst.length():undefined,
    rotation:rotation.toArray(),x,y,width,height,mismatch,rect,issue,anchorShift,adjusted};
}
export function mountLabelOf(m:Mount){
  const host=m.material.fitting?.datum?.host;
  if(host)return host.name+" · "+host.label;
  const surface=m.pose!.surface;
  return (surface==="door"?(m.hand==="left"?"左门":"右门"):surfaces[surface])+
    (surface==="mount"?"正面":m.rule.side==="inside"?"内侧":"外侧");
}
