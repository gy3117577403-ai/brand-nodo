import {Vector3} from "three";
import {guide,panelSize} from "./fitting-layout";
import {opening} from "./fitting-panel";
import {lockPattern} from "./lock-pattern";
import {doorOrigin} from "./explosion-scene";
import {actualPoint} from "./explosion-export";
import {pointOf,type CheckInput,type CheckLine} from "./explosion-check";
import type {CabinetHole} from "./engineering-api";
import type {Feature} from "./installation-features";

type Axis="x"|"y"|"z";
export type Measure={
  axis:Axis;label:string;expected?:number;actual?:number;from:Vector3;to:Vector3;
};
export type Inspection={
  feature?:Feature;
  actual?:Vector3;expected?:Vector3;schematic:boolean;measures:Measure[];note:string;
  contours:{points:Vector3[];source:"rule"|"linked"}[];holeLabel?:string;
};
export const measureText=(value?:number)=>value!=null&&Number.isFinite(value)?String(+value.toFixed(3)):"—";

// Inputs are the observed neutral scene and the exact rule resolved for this
// revision. Neither the camera nor the explosion offsets enter this calculation.
export function inspectPlacement(line:CheckLine,c:CheckInput):Inspection{
  const spec=c.plan.spec,ref=line.reference,m=line.mount;
  const {width,height}=panelSize(spec),at=actualPoint(line),target=line.target&&pointOf(line.target);
  const schematic=!!line.instance?.locationOnly||!!m?.outfit||m?.hardware==="seal";
  const info:Inspection={actual:at,expected:target,measures:[],contours:[],schematic,note:""};
  function dimension(axis:Axis,label:string,start:number,sign=1,inset=0){
    const base=target??at;
    if(!base)return;
    const amount=(p?:Vector3)=>p&&(p[axis]-start)*sign-inset;
    const from=base.clone(),to=base.clone();
    from[axis]=start;to[axis]-=sign*inset;
    info.measures.push({axis,label,from,to,expected:amount(target),actual:amount(at)});
  }
  if(m?.hardware==="seal"&&at){
    const top=!m.index;
    dimension("x","偏离中缝",spec.width/2);
    dimension("z",top?"距柜顶":"距柜底",top?spec.height:0,top?-1:1,m.size[1]/2);
    dimension("y","距前沿",0,1,m.size[2]/2);
    info.note="密封件边距 · 示意";
    return info;
  }
  if(line.key==="foam-lap"&&line.instance){
    const usage=c.sheet.linkage?.foam;
    info.note="左搭边纵条 R6"+(usage?.strip!=null?" · "+usage.strip+" mm":"")+" · 两端待核";
    return info;
  }
  if(line.key.startsWith("foam/")&&line.instance&&line.parent!=="body"){
    const settings=c.sheet.linkage?.settings;
    if(settings?.foam&&!c.foam?.issue){
      const origin=doorOrigin(spec,line.parent,width);
      const edge=origin.add(new Vector3(width/2,spec.gauge??2,height));
      const measured=line.audit?.items.find(i=>i.id==="foam")?.values?.top;
      const inset=settings.foamRule?.meeting?settings.foamRule.edge:settings.inset;
      info.actual=edge.clone().add(new Vector3(0,0,-(measured??inset)));
      info.measures.push({axis:"z",label:"路径距门顶",expected:inset,actual:measured,from:edge,to:info.actual});
      const seam=settings.foamRule?.meeting,active=line.parent==="right";
      info.note=seam?.[active?"rightOpen":"leftOpen"]?
        (active?"右门":"左门")+"三边 · 距中缝门边 "+seam.rightInset+" mm 直收 · 衔接待核":
        settings.foamRule?.meeting?"外角 R"+settings.foamRule.outer+" · 中缝 R"+settings.corner+" · 试装待核":
        "沿门内侧 · 转角 R"+measureText(settings.corner)+" · 示意";
    }
    return info;
  }
  if(m?.outfit?.kind==="cover"&&m.outfit.seat){
    const {width,height,depth}=m.outfit;
    info.note=[line.side,[width,height,depth].join(" × ")+" mm",line.reason].filter(Boolean).join(" · ");
    return info;
  }
  if(!target||!ref){
    info.note=schematic?"示意位置 · 待确认":"无可用规则基准";
    return info;
  }
  if(ref.hardware==="hinge"||ref.hardware==="tube"){
    const left=ref.hand==="left";
    dimension("x",left?"距柜左沿":"距柜右沿",left?0:spec.width,left?1:-1);
    const top=ref.end==="hingeTop";
    dimension("z",top?"距柜顶":"距柜底",top?spec.height:0,top?-1:1);
    dimension("y","距前沿",0);
    info.note="轴心标高 "+measureText(target.z)+" mm";
    return info;
  }
  if(ref.profile==="lock"&&!ref.pose&&!ref.editionPose?.some(Boolean)&&!ref.direction){
    const right=ref.hand==="right",origin=doorOrigin(spec,ref.hand,width);
    const across=guide(ref,spec,true),vertical=guide(ref,spec,false);
    const fromRight=across.mode==="right",fromTop=vertical.mode==="top";
    const name=ref.rule.across==="latch"?"距锁边":ref.rule.across==="hinge"?"距铰链边":
      across.mode==="center"?"偏门宽中心":fromRight?"距门右边":"距门左边";
    dimension("x",name,origin.x+across.origin,fromRight?-1:1);
    dimension("z",fromTop?"距门顶":"距门底",origin.z+(fromTop?height:0),fromTop?-1:1);
    const offset=target.z-origin.z-height/2;
    const center=vertical.mode==="center"?Math.abs(offset)<1e-5?"门高居中":"门高中线偏移 "+measureText(offset)+" mm":
      vertical.mode==="ratio"?"门高 "+vertical.label:"";
    info.note=[center,"转角 "+ref.rotation*90+"°"].filter(Boolean).join(" · ");
    const holes=lockPattern(ref,spec);
    function contour(h:CabinetHole,source:"rule"|"linked"){
      const points=opening(h).getPoints(24).map(p=>new Vector3(origin.x+(right?width-p.x:p.x),origin.y,origin.z+p.y));
      if(points.length>1)info.contours.push({points,source});
    }
    holes.forEach(h=>contour(h,"rule"));
    const first=holes[0];
    info.holeLabel=!first?"无联动孔型":holes.length===1&&first.type==="rectangle"?
      "规则孔 "+measureText(first.width)+" × "+measureText(first.height)+" mm":"规则孔组 · "+holes.length+" 孔";
    // Never relabel the generated contours as independent observations.
    if(line.result==="孔位不符"&&first){
      const ids=c.sheet.lockPlan?.find(p=>p.id===ref.id)?.reused??[];
      for(const id of ids){
        const matches=c.holes?.filter(h=>h.id===id&&h.face===first.face);
        if(matches?.length===1)contour(matches[0],"linked");
      }
    }
    return info;
  }
  // Custom datums and version transforms can rotate a local reference. Display
  // world coordinates rather than guessing a plate edge or an opening pattern.
  dimension("x","距柜左沿",0);dimension("z","距柜底",0);dimension("y","距前沿",0);
  info.note="柜体坐标基准";
  return info;
}
