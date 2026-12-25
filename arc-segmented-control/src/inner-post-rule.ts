import type {CabinetMesh} from "./engineering-board-geometry";
import type {MeshData} from "./fitting-layout";
import type {Sheet} from "./bom-data";
import {innerStandard,innerCodes,postRuleOf,type InnerPlan,type InnerPostRule} from "./inner-door-layout";

// Original DWG meshes contain a 0..16 return against a 0..2 web.
// Translate only the return to -14..2, preserving its winding and end reliefs.
const sources:Record<string,string>={
  "c2591086b3fa83392aa6918e977527ef37da6ecc0818f35c396664a2c3597375":"post-03",
  "d2488d7a9f4a4e7a20c324b21ae73ee613fd4ca7b481639399fe8e45d87e0830":"post-0301"
};
export const postOffset=(id:string|undefined,gauge:number)=>
  id==="post-03-3"||id==="post-0301-3"?gauge-innerStandard.lip:0;

export function postDrawing(source:CabinetMesh):CabinetMesh{
  const key=sources[(source as CabinetMesh & {key?:string}).key??""];
  if(!key||source.parts.length!==3||source.parts.some((p,i)=>p.id!==key+"-"+(i+1)))return source;
  const lip=source.parts[2].vertices;
  if(!lip?.length||Math.min(...lip.map(v=>v[2]))!==0||
    Math.max(...lip.map(v=>v[2]))!==innerStandard.lip)return source;
  const parts=source.parts.map(p=>{
    const offset=postOffset(p.id,innerStandard.gauge);
    if(!offset||!p.vertices)return p;
    const vertices=p.vertices.map(([x,y,z]):[number,number,number]=>[x,y,z+offset]);
    const bounds=[Math.min,Math.max].map(fn=>[0,1,2].map(i=>fn(...vertices.map(v=>v[i]))));
    return {...p,vertices,bounds};
  });
  return {...source,parts,dimensions:source.dimensions&&{...source.dimensions,height:innerStandard.postDepth+innerStandard.lip-innerStandard.gauge}};
}

const near=(a:number,b:number)=>Math.abs(a-b)<.01;
export const offsetOf=(r:InnerPostRule)=>r.fold+r.gap+r.slotDepth;
export function validatePosts(sheet:Sheet,plan=sheet.fixingPlan?.innerDoor){
  const r=postRuleOf(sheet);
  if(!r||!plan?.postRule||r.family!==innerStandard.family||r.revision!==innerStandard.revision||
    plan.postRule.family!==r.family||plan.postRule.revision!==r.revision||r.section!=="Z"||!r.pending||
    r.postDepth-r.sideDatum!==r.slotDepth||r.count!==6||!r.scopes.includes(sheet.spec.model+":"+sheet.spec.hinge))
    return "内门立柱试装规则未登记或版本不一致，请重新读取规则库。";
  const {width,height}=sheet.spec;
  if(!plan.complete||plan.parts.length!==3||!innerCodes.every(c=>plan.parts.some(p=>p.code===c))||
     !plan.kits.slice(0,2).every(k=>k.perUnit===r.count)||plan.kits.length<2)return "请核对内门板、两款立柱和六套紧固件。";
  const expected=[r.edge+r.postEnd,height/2,height-r.edge-r.postEnd];
  for(const side of ["left","right"]){
    const part=plan.parts.find(p=>p.kind!=="leaf"&&p.hand===side);
    if(!part||part.kind!==(side===plan.config.hand?"post03":"post0301")||part.section!=="Z"||
      !near(part.size[0],part.kind==="post03"&&r.joint?r.joint.postWidth:r.postWidth)||
      !part.supports?.length||part.studs.length!==3||!near(part.gauge,r.gauge)||
      !near(part.supports[0][1],part.bounds[1]+r.gauge-r.lip)||!near(part.supports[0][2],r.edge+r.lipEnd)||
      !near(part.supports[0][4],part.bounds[1])||!near(part.supports[0][5],height-r.edge-r.lipEnd)||
      !near(part.size[1],height-2*r.edge)||!near(part.bounds[1],plan.config.recess+r.fold+r.gap)||
      part.studs.some(([x,y,z],i)=>!near(x,side==="left"?plan.wrap:width-plan.wrap)||
        !near(y,plan.config.recess+offsetOf(r))||!near(z,expected[i])))
      return "内门立柱焊点与本柜基准不符，请核对进深和门向。";
  }
  return "";
}

export function postMeshIssue(plan:InnerPlan,assets:Record<string,MeshData>){
  const r=plan.postRule;
  if(!r)return "";
  for(const p of plan.parts){
    if(p.kind==="leaf")continue;
    const mesh=assets[p.item],key=p.kind==="post03"?"post-03":"post-0301";
    const side=mesh?.parts[0]?.vertices??[],lip=mesh?.parts[2]?.vertices??[];
    const problem="请核对立柱 "+(p.kind==="post03"?"03":"03.01")+" 的折边及长圆孔模型。";
    if(!mesh||mesh.parts.length!==3||mesh.parts.some((a,i)=>a.id!==key+"-"+(i+1))||!lip.length||
      !near(Math.min(...lip.map(a=>a[2])),0)||!near(Math.max(...lip.map(a=>a[2])),r.lip))return problem;
    for(const center of [r.postEnd,370,740-r.postEnd]){
      const ring=side.filter(q=>Math.abs(q[1]-center)<10);
      if(!ring.length)return problem;
      for(const [axis,mid,span] of [[1,center,r.slot[1]],[2,r.slotDepth,r.slot[0]]]){
        const values=ring.map(v=>v[axis]),low=Math.min(...values),high=Math.max(...values);
        if(!near((low+high)/2,mid)||!near(high-low,span))return problem;
      }
    }
  }
  return "";
}

type Point=[number,number,number];
type Key=import("./cabinet-roof-rules").RuleField;
type Row=import("./cabinet-roof-rules").FieldLine & {a:Point;b:Point};
export function postMeasures(sheet:Sheet){
  const dual=sheet.spec.model==="AE-202";
  const plan=dual?undefined:sheet.fixingPlan?.innerDoor;
  const rule=dual?(sheet as Sheet & {innerSpaceRule?:InnerPostRule}).innerSpaceRule:plan?.postRule;
  const frame=sheet.structurePlan;
  if(!rule||!frame||(!dual&&!plan))return;
  const {width:w,height:h,depth:d}=sheet.spec;
  const recess=plan?.config.recess??rule.recess;
  const studs=plan?.parts.flatMap(p=>p.studs)??[];
  const side=plan?.parts.find(p=>p.kind==="post03");
  const x=side?.studs[0]?.[0]??frame.wrap;
  const end=rule.edge+rule.postEnd,back=recess+rule.fold+rule.gap+rule.postDepth;
  const depth=side?.studs[0]?.[1]??recess+offsetOf(rule);
  const rows:Row[]=[];
  function add(key:Key,name:string,formula:string,value:number,a:Point,b:Point){
    rows.push({key,name,formula,value:Math.round(value*100)/100,a,b});
  }
  if(dual){
    const hinge=rule.joint?.postWidth??rule.postWidth;
    const edge=frame.wrap+hinge,other=frame.wrap+rule.postWidth,plate=d-25-frame.gauge.mount;
    add("postWidth","两柱间净宽","柜内宽 − "+(hinge+rule.postWidth),w-edge-other,[edge,back,h/2],[w-other,back,h/2]);
    add("postClearance","距安装板","板前面 − "+back,plate-back,[edge,back,h/2],[edge,plate,h/2]);
  }else{
    const face=side?.bounds[1]??recess+rule.fold+rule.gap;
    const mid=x+(plan?.config.hand==="right"?-1:1)*(side?.size[0]??rule.postWidth)/2;
    add("postRecess","立柱距外门","外门外表面至立柱宽面",face,[mid,0,h/2],[mid,face,h/2]);
    add("postDepth","焊点进深","内门 + "+offsetOf(rule),depth,[x,0,h/2],[x,depth,h/2]);
    add("postPitch","上下焊点距","柜高 − "+2*end,h-2*end,[x,depth,end],[x,depth,h-end]);
  }
  add("postHeight",dual?"预留高度":"立柱长度","柜高 − "+2*rule.edge,h-2*rule.edge,[x,depth,rule.edge],[x,depth,h-rule.edge]);
  return {rule,dual,plan,studs,rows,recess,depth,back,frame};
}
export function measurePost(sheet:Sheet,key:Key):import("./cabinet-measure").Callout|undefined{
  const m=postMeasures(sheet),row=m?.rows.find(r=>r.key===key);
  if(!m||!row)return;
  const {a,b,name,value}=row;
  const vertical=a[2]!==b[2],wide=key==="postWidth";
  const box:Point[]=[];
  const {depth,height}=sheet.spec;
  for(const x of [a[0]-45,b[0]+45])for(const y of [0,depth])
    for(const z of [0,height])box.push([x,y,z]);
  return {key,label:name+" "+value+" mm",a,b,box,dots:m.studs,
    angle:wide?[.05,.94]:[(a[0]<sheet.spec.width/2?-1:1)*(vertical?1.15:1.42),.12],supports:true};
}
