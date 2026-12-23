import {Vector3} from "three";
import {returnBores,returnPattern} from "./hinge-layout";
import type {CheckInput,CheckLine} from "./explosion-check";
import type {Surface} from "./explosion-scene";
import {bearing,boreTrace,screwAxis,throughOpenings,unique,type Aperture} from "./installation-geometry";
import {circle,delta,dim,gapXY,gapXZ,missing,nominal,path,point,rim,type Audit,type Feature,type FeatureMark} from "./installation-features";

const {edge,pitch,front,diameter}=returnBores;
const drillRule=returnPattern+"，距侧边 "+edge+"，前沿 "+front;
const axisRule="上下轴耳、门侧管与门轴同轴，管端位于两轴耳之间";
const atDepth=(a:Vector3,b:Vector3,y:number)=>a.clone().lerp(b,(y-a.y)/(b.y-a.y));

function screw(id:string,title:string,s:Surface|undefined,hole:Aperture|undefined,rail:Surface|undefined,
    z:number,unavailable:string):Feature{
  const rule="螺杆对准 Ø"+diameter+" 通孔，孔心标高 "+dim(z);
  const axis=s&&screwAxis(s),r=hole?.radius;
  const part=axis?"杆径 Ø"+dim(2*axis[0].radius)+"，轴段 Y "+dim(axis[1].at.y)+" – "+dim(axis[0].at.y):"螺杆端环不完整或不唯一";
  const mate=hole&&r?"孔心 "+point(hole.center)+"，背面 Y "+dim(hole.back):unavailable;
  if(!s||!axis||!hole||!r||!rail)return missing(id,title,rule,mate,part);
  const [{at:a,radius},{at:b}]=axis,p=hole.center;
  if(Math.abs(a.y-b.y)<Number.EPSILON)return missing(id,title,rule,mate,"无法求出螺杆与围板的交点");
  const entry=atDepth(a,b,p.y),exit=atDepth(a,b,hole.back);
  const offset=Math.max(gapXZ(p,entry),gapXZ(p,exit)),space=r-radius-offset;
  const overlap=Math.min(hole.back,Math.max(a.y,b.y))-Math.max(p.y,Math.min(a.y,b.y));
  const section=boreTrace(s,hole),where=section?.peak.y===p.y?"前孔口":"孔内";
  const issue=overlap<=0?"杆段未到达围板":section?.outside?where+"越界约 "+dim(-section.gap,4)+" mm":"";
  const marks:FeatureMark[]=[rim(hole,"通孔 Ø"+dim(2*r)),path("mate",[p,p.clone().setY(hole.back)]),
    circle("part",entry,radius,"y","螺杆 Ø"+dim(2*radius)),path("part",[entry,a])];
  if(section?.face.length)marks.push({role:"part",segments:true,points:section.face});
  if(section?.outside)marks.push(path("alert",[section.wall,section.peak],"越界 "+dim(-section.gap,4)));
  return {id,title,rule,section,locator:p,part:part+"，前面轴心 "+point(entry)+"，直杆径向余量 "+dim(space),
    mate:mate+(section?"，板厚内最大外缘距孔心 "+dim(r-section.gap,4):""),
    state:issue?"配合异常":"待确认",view:"front",surfaces:[s,rail],
    reading:"偏心 "+delta(offset)+" · "+(issue||(section?"最小余量 "+dim(section.gap)+" mm":"截面待确认")),
    values:{offset,space,overlap,radius,holeRadius:r,dx:entry.x-p.x,dz:entry.z-p.z,
      ...(section?{envelopeGap:section.gap,peakY:section.peak.y}:{})},marks};
}

function hingeAxis(c:CheckInput,line:CheckLine,s?:Surface):Feature{
  const m=line.reference!,{reading}=c,hand=m.hand,pivot=reading.hinges?.[hand]?.pivot;
  const purchased=m.tubeLength===25,expected=purchased?25:21.2;
  const rule=axisRule+"，"+(purchased?"采购管":"焊管")+"长 "+expected;
  const tubeMount=unique(c.plan.mounts.filter(x=>x.hardware==="tube"&&x.hand===hand&&x.index===m.index));
  const tube=tubeMount&&unique(reading.instances.filter(i=>i.id===tubeMount.id&&i.parent===hand));
  const roller=purchased&&!m.joint?(tube&&tube.model?.version===tubeMount?.material.version&&tube.model?.id===tubeMount?.material.id?
    unique(tube.surfaces.filter(v=>!v.line)):undefined):
    unique(reading.shell[hand].filter(v=>!v.line&&v.part==="roller/"+m.id));
  const eyes=s&&bearing(s,"y"),ends=roller&&bearing(roller,"z");
  const part=eyes?.length===4?"轴耳内径 Ø"+dim(eyes[0].radius*2)+"，内档 "+dim(eyes[2].at.z-eyes[1].at.z):"未识别上下轴耳的四个截面";
  if(!s||eyes?.length!==4||!roller||ends?.length!==2||!pivot)
    return missing("axis","转轴与门侧管",rule,!pivot?"未取得门轴":!roller?"无唯一同门同站管件":"管件缺少可识别的两端截面",part);
  const [lo,hi]=ends.map(e=>e.at),length=hi.z-lo.z;
  const bottom=lo.z-eyes[1].at.z,top=eyes[2].at.z-hi.z;
  const eyeGap=Math.max(...eyes.map(e=>gapXY(e.at,pivot))),tubeGap=Math.max(...ends.map(e=>gapXY(e.at,pivot)));
  const error=bottom<0||top<0?"管端超出轴耳内档":
    eyes.some(e=>gapXY(e.at,pivot)>e.radius)||ends.some(e=>gapXY(e.at,pivot)>e.radius)?"门轴落在内孔外":"";
  const match=nominal(length,expected,c.plan.spec.height);
  return {id:"axis",title:"转轴与门侧管",rule,part:part+"，相对门轴偏心 "+delta(eyeGap),
    mate:(purchased?"采购管":"门侧焊管")+"长 "+dim(length)+"，轴偏 "+delta(tubeGap)+"，门轴 XY "+dim(pivot.x)+" / "+dim(pivot.y),
    state:error?"配合异常":"待确认",view:"axis",surfaces:[s,roller],
    reading:error||(!match?"管长与本版不同":"端隙 "+dim(top)+" / "+dim(bottom)+" · 轴偏约 "+delta(eyeGap)+" mm"),
    values:{eyeGap,tubeGap,top,bottom,length},
    marks:[path("rule",[pivot.clone().setZ(eyes[0].at.z-4),pivot.clone().setZ(eyes[3].at.z+4)],"门轴"),
      path("part",eyes.map(e=>e.at)),path("mate",[lo,hi],"管长 "+dim(length)),
      ...eyes.map((e,i)=>circle("part",e.at,e.radius,"z",i===3?"轴耳 Ø"+dim(e.radius*2):undefined)),
      ...ends.map(e=>circle("mate",e.at,e.radius,"z")),
      path("rule",[lo,eyes[1].at],"下隙 "+dim(bottom)),path("rule",[hi,eyes[2].at],"上隙 "+dim(top))]};
}

export function hingeInspector(c:CheckInput){
  const {reading,plan:{spec},sheet:{hingePlan:hp}}=c;
  const rails=new Map<Surface,Aperture[]|undefined>();
  return (line:CheckLine):Audit=>{
    const m=line.reference!,hand=m.hand,left=hand==="left",x=left?edge:spec.width-edge;
    const rail=unique(reading.shell.body.filter(s=>!s.line&&s.feature==="return-"+hand));
    if(rail&&!rails.has(rail))rails.set(rail,throughOpenings(rail));
    const holes=rail&&rails.get(rail),levels=hp?.levels??[];
    const rank=levels.indexOf(m.y),disabled=(spec.hingeSides??hp?.sides)==="none";
    const valid=rank>=0&&levels.every((z,i)=>!i||z>levels[i-1])&&
      c.plan.mounts.filter(v=>v.hardware==="hinge"&&v.hand===hand&&v.y===m.y).length===1;
    // Non-overlapping station intervals, never snap a screw to its nearest
    // neighbour. Missing rims must not shift all subsequent assignments.
    const below=rank>0?(levels[rank-1]+m.y)/2:-Infinity,above=rank<levels.length-1?(levels[rank+1]+m.y)/2:Infinity;
    const pair=holes?.filter(h=>h.center.z>below&&h.center.z<above).sort((a,b)=>a.center.z-b.center.z);
    const why=disabled?"本柜仅定位，未启用围板开孔":!valid?"站位或实例不唯一":
      !rail?"缺少可独立量取的围板折边":!pair?"围板孔壁或前后轮廓无法闭合":
      pair.length!==2?"本处识别到 "+pair.length+" 个通孔，无法配对":
      pair.some(h=>!h.radius)?"未识别两处圆孔":"";
    const part=(id:string)=>unique(line.instance!.surfaces.filter(s=>!s.line&&s.catalogPart===id));
    // Catalog end labels reverse with the left leaf. Do not sort the observed
    // screws by height: that would conceal a reversed or exchanged instance.
    const lower=part(left?"hinge-1":"hinge-2"),upper=part(left?"hinge-2":"hinge-1");
    const down=m.y-pitch/2,up=m.y+pitch/2;
    const low=screw("lower","下螺钉与孔",lower,!why?pair?.[0]:undefined,rail,down,why);
    const high=screw("upper","上螺钉与孔",upper,!why?pair?.[1]:undefined,rail,up,why);
    let group=missing("pair","围板双孔",drillRule,why,"按本柜站位配对");
    if(!why&&pair&&rail){
      const [a,b]=pair,span=gapXZ(a.center,b.center);
      const screwSpan=low.values&&high.values?Math.hypot(
        b.center.x+high.values.dx-a.center.x-low.values.dx,b.center.z+high.values.dz-a.center.z-low.values.dz):undefined;
      const sized=pair.every((h,i)=>nominal(h.radius!*2,diameter,Math.max(spec.height,spec.width))&&
        nominal(h.center.x,x,spec.width)&&nominal(h.center.z,i?up:down,spec.height)&&nominal(h.center.y,front,front));
      const match=sized&&screwSpan!=null&&nominal(screwSpan,pitch,spec.height);
      group={id:"pair",title:"围板双孔",rule:drillRule,state:match?"几何符合":"待确认",
        part:screwSpan==null?"未取得两条螺杆轴线":"螺杆轴距 "+dim(screwSpan),
        mate:"通孔 Ø"+pair.map(h=>dim(h.radius!*2)).join(" / ")+"，标高 "+pair.map(h=>dim(h.center.z)).join(" / ")+
          "，距边 "+pair.map(h=>dim(left?h.center.x:spec.width-h.center.x)).join(" / "),
        reading:(sized?"两孔贯通":"孔组偏离名义值")+" · 孔距 "+dim(span)+" mm",view:"front",
        values:{span,...(screwSpan==null?{}:{screwSpan})},surfaces:[rail,...[lower,upper].filter((s):s is Surface=>!!s)],
        marks:[...pair.map((h,i)=>rim(h,(i?"上孔 ":"下孔 ")+dim(h.center.z))),
          path("mate",[a.center,b.center],"孔距 "+dim(span)),
          ...[low,high].flatMap(f=>f.marks.filter(m=>m.role==="part"&&m.loop).map(m=>({...m,label:undefined}))),
          ...(!sized?[down,up].map(z=>circle("rule",new Vector3(x,front,z),diameter/2,"y")):[])]};
    }
    return {items:[group,high,low,hingeAxis(c,line,part("hinge-4"))],
      source:"铰链方案 V"+(hp?.version??"—")+" · 物料网格 / "+(rail?"参数化围板":"围板未识别")+" / "+(m.tubeLength===25?"采购管":"门板焊管"),
      limit:([high,low].some(f=>f.section?.outside)?"螺钉外缘超出模型直孔。请核实孔口形状及螺钉坐深。":"孔组仅比对名义值。")+
        "缺少独立孔位与配合公差，实物待确认。"};
  };
}
