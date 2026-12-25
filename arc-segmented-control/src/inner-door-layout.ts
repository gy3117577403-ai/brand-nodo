import profile from "./ae-linkage.json" with {type:"json"};
import {mm} from "./ae-linkage";
import {clampFit,trialClamp,type Clamp} from "./inner-post-fit";
import {initialRule,trialId,type Hand,type Mount,type Size,type Spec} from "./fitting-layout";
import type {PriceRecord} from "./price-library-api";
import type {Block,InteriorPlan} from "./interior-layout";
import type {Sheet,Step} from "./bom-data";

export const inner=profile.innerDoor;
const {codes,edge,fold,gap,postWidth,postDepth,slotDepth,postEnd}=inner;
export const innerStandard={...inner.postRule,codes,edge,fold,gap,postWidth,postDepth,slotDepth,postEnd,recess:inner.postRule.doorFaceGap-fold-gap};
export type InnerPostRule=typeof innerStandard;
export function postRuleOf(sheet:Sheet){
  return (sheet as Sheet & {innerPostRule?:InnerPostRule}).innerPostRule;
}
export const innerCodes=Object.values(inner.codes);
export type InnerKind=keyof typeof inner.codes;
export type InnerEquipment={hinges?:boolean;lock?:"auto"|"none"|"MS813"|"MS821";brace?:boolean;strip?:boolean;foam?:boolean;lift?:boolean};
export type InnerKit={modelCode?:string;kind:string;name:string;points:[number,number][];code:string;length?:number;first?:number;count?:number;unit:string;perUnit:number};
export const innerKitId=(kind:string)=>"structure/inner-panel/"+kind;
export type InnerConfig={equipment?:InnerEquipment;hand:Hand;recess:number;axis:number;pivot:number};
export const innerDefault={...inner.defaults,recess:innerStandard.recess} as InnerConfig;
export const innerLock={half:20.1/2,radius:11.25};
// All coordinates and hand choices are defined from in front of the cabinet.
export const innerLockX=(w:number,hand:Hand)=>hand==="left"?w-inner.lockEdge:inner.lockEdge;
export const initialInner=(spec:Spec,previous:InnerConfig=innerDefault):InnerConfig=>
  ({...previous,hand:spec.hinge});
export const innerDirection=(hand:Hand)=>hand==="left"?"左轴 · 右锁":"右轴 · 左锁";
// Distances use the closed outer skin as zero. Store the leaf position only.
export const postDistance=(cfg:InnerConfig,r=innerStandard)=>mm(cfg.recess+r.fold+r.gap);
export const positionPost=(cfg:InnerConfig,value:number,r=innerStandard):InnerConfig=>
  ({...cfg,recess:mm(value-r.fold-r.gap)});
export type Bounds=[number,number,number,number,number,number];
export type InnerPart={equipment?:InnerKit[];axis?:number;pivot?:number;cuts?:import("./engineering-api").CabinetHole[];ground?:import("./fastening-layout").Contact;kind:InnerKind;code:string;item:string;hand:Hand;size:Size;bounds:Bounds;gauge:number;studs:Size[];issue:string;section?:string;supports?:Bounds[];clamp?:Clamp};
export type InnerPlan={version:number;config:InnerConfig;complete:boolean;fits:boolean;gauge:number;width:number;height:number;
  wrap:number;pivot:[number,number];windows:number[][];blocks:Block[];parts:InnerPart[];
  lockCuts?:import("./engineering-api").CabinetHole[];kits:((typeof inner.kits)[number]&Partial<InnerKit>)[];issues:string[];postRule?:InnerPostRule};
export type InnerView={mode:"cabinet"|"inner"|"studs";angle:number;pivot:[number,number]};
export const innerKinds=Object.keys(inner.codes) as InnerKind[];
export const innerModel=(r:PriceRecord)=>innerCodes.includes(r.code)&&r.code===r.modelCode&&r.version===1&&!r.fitting?.revision;
export const innerAvailable=(m:PriceRecord)=>innerModel(m)&&m.selectable!==false&&!!m.meshUrl&&m.applicable!==false&&
  m.targets?.some(t=>["AE-101","AE","*"].includes(t));
export const partName=(p:InnerPart)=>p.kind==="leaf"?"内门板":(p.hand==="left"?"左":"右")+"立柱 "+(p.kind==="post03"?"03":"03.01");
export const mountLabel=(p:InnerPart)=>p.kind==="leaf"?(p.hand==="left"?"左轴":"右轴")+" · "+p.size[0]+" × "+p.size[1]:
  (p.hand==="left"?"左侧":"右侧")+" · 长 "+p.size[1]+" mm";
export const overlapsBounds=(a:Bounds,b:Bounds)=>[0,1,2].every(i=>Math.min(a[i+3],b[i+3])>Math.max(a[i],b[i])+.001);
// A 30209000001 V1 ear reaches 4.55 mm toward the return. Its seat is 12.1 mm
// behind the pin, with a 10.45 mm projection toward the post lip. The actual
// 03 web still has its original slots, not a matching pair of AE return bores.
export function innerJointConflicts(plan:InnerPlan){
  const leaf=plan.parts.find(p=>p.kind==="leaf"),post=plan.parts.find(p=>p.kind==="post03");
  const joint=leaf?.equipment?.find(k=>k.kind==="hinge"&&k.code===profile.hingeJointRule.fixedCode);
  if(!leaf||!joint?.perUnit||!post||!plan.complete)return [];
  const {axis,pivot}=plan.config,notes:string[]=[];
  const overlap=mm(4.55+leaf.gauge-axis);
  if(overlap>0&&pivot<leaf.size[2]+4.55&&pivot+4.55>leaf.gauge)
    notes.push("内门静铰链轴耳与门板折边横向重叠 "+overlap+" mm");
  const seat=post.bounds[1]-leaf.bounds[1]-pivot;
  const lip=post.supports?.[0],reach=post.hand==="left"?post.bounds[3]-leaf.bounds[0]:leaf.bounds[3]-post.bounds[0];
  if((seat<12.1&&seat+post.gauge>10.1&&reach>axis-2.05)||
     (lip&&reach-post.gauge<axis+10.45&&lip[1]<leaf.bounds[1]+pivot+12.1&&seat>0))
    notes.push("内门静铰链与 03 立柱重叠，安装面及孔位需调整");
  return notes;
}
function previewJoints(cfg:InnerConfig,rule:InnerPostRule,w:number,h:number):InnerKit[]{
  if(!rule.panel||!(cfg.equipment?.hinges??rule.panel.defaultHinges))return [];
  const r=profile.hingeJointRule, end=rule.panel.end;
  const count=r.tiers.find(v=>h<(v.below??Infinity)&&h>(v.above??-Infinity)&&
    h>=(v.minHeight??0)&&h<=(v.maxHeight??Infinity))?.single??0;
  const points=Array.from({length:count},(_,i):[number,number]=>[cfg.hand==="left"?cfg.axis:w-cfg.axis,mm(end+i*(h-2*end)/(count-1))]);
  const base={points,perUnit:count,unit:"根"};
  return [{...base,kind:"hinge",name:"内门静铰链",code:r.fixedCode,unit:"件"},
    {...base,kind:"tube",name:"内门动铰链管",code:r.tubeCode,length:r.defaultLength},
    {...base,kind:"pin",name:"内门铰链插销",code:"",length:r.pinLength}];
}

export function innerMount(p:InnerPart,m:PriceRecord,records:PriceRecord[]=[],finish?:string):Mount{
  const [x,,z,X,,Z]=p.bounds;
  const innerAssets=p.equipment?.flatMap(k=>{
    if(p.kind==="post03"?k.kind!=="hinge":!["lock","upper","lower"].includes(k.kind))return [];
    const candidates=records.filter(r=>r.code===k.code&&(!k.modelCode||k.modelCode===r.modelCode)&&r.meshUrl&&r.version===1&&r.modelStatus!=="restricted");
    const asset=candidates.find(r=>r.modelCode?.endsWith("-STAINLESS")===(finish==="stainless"))??candidates[0];
    return asset?[asset]:[];
  });
  return {material:m,id:trialId(m.id,0),inner:p,innerAssets,hardware:"innerDoor",profile:"panel",index:0,
    rule:initialRule("panel"),hand:p.hand,size:p.size,x:(x+X)/2,y:(z+Z)/2,w:X-x,h:Z-z,rotation:0,issue:p.issue};
}

// Adjustable preview uses the same cabinet coordinates as the frozen engineering plan.
// Existing versions are rendered from their own plan, never from today's library settings.
export function previewInner(s:Spec,cfg:InnerConfig,records:PriceRecord[],prior?:InnerPlan,interior?:InteriorPlan,
  registered:InnerPostRule|undefined=prior?.postRule):InnerPlan{
  const rule=registered??innerStandard;
  if((!registered||rule.followOuter)&&s.model==="AE-101")cfg=initialInner(s,cfg);
  const {edge,fold,gap,postWidth,postDepth,postEnd,slotDepth}=rule;
  const wrap=prior?.wrap??s.frameGauge??1.5,gauge=prior?.gauge??s.gauge??inner.doorGauge;
  const width=mm(s.width-2*edge),height=mm(s.height-2*edge);
  const front=cfg.recess,seat=mm(front+fold+gap);
  const cuts=prior?.parts.find(p=>p.kind==="leaf")?.cuts??[];
  const windows=cuts.flatMap(c=>c.type==="rectangle"?[[c.u-c.width/2,c.v-c.height/2,c.width,c.height]]:[]);
  const fits=width>2*postWidth&&height>2*postEnd+2*rule.slot[1]&&gauge>0&&gauge<fold;
  const issues:string[]=[],parts:InnerPart[]=[],blocks=prior?.blocks??[];
  if(!fits)issues.push("内门空间不足，请核对立柱、固定点和折边");
  if(front<24||seat+postDepth>s.depth-27.5)issues.push("内门超出前框与安装板之间的可用深度");
  if(registered&&seat+rule.gauge-rule.lip<=front+gauge)issues.push("内门板厚度与立柱回边间隙不足");
  const joints=s.model==="AE-101"&&fits&&rule.panel?previewJoints(cfg,rule,width,height):[];
  for(const kind of innerKinds){
    const code=inner.codes[kind],record=records.find(r=>r.code===code);
    if(!record)continue;
    const leaf=kind==="leaf",hand=kind!=="post0301"?cfg.hand:cfg.hand==="left"?"right":"left";
    const x=leaf?edge:hand==="left"?wrap:s.width-wrap-postWidth;
    const y=leaf?front:seat,a=leaf?width:postWidth,b=leaf?fold:postDepth;
    const bounds=[x,y,edge,x+a,y+b,s.height-edge].map(mm) as Bounds;
    const u=hand==="left"?x+a-rule.gauge:x;
    const lip=[u,seat+rule.gauge-rule.lip,edge+rule.lipEnd,u+rule.gauge,seat,s.height-edge-rule.lipEnd].map(mm) as Bounds;
    const studs:Size[]=leaf?[]:[edge+postEnd,s.height/2,s.height-edge-postEnd].map(z=>
      [mm(hand==="left"?wrap:s.width-wrap),mm(seat+slotDepth),mm(z)] as Size);
    let issue="";
    if(!leaf)for(const v of blocks)if(v.face===hand&&v.u+v.a/2>edge&&v.u-v.a/2<s.height-edge&&v.y+v.b/2>y&&v.y-v.b/2<y+b){
      issue="立柱与"+v.title+"重叠";
      if(rule.followOuter&&v.title==="接地螺柱"){
        const target=Math.ceil(v.y+v.b/2+profile.controls.jointFit.clearance);
        if(target+postDepth<=s.depth-27.5)issue+="，建议立柱距外门调至 "+target+" mm";
      }
      break;
    }
    const hit=interior?.parts.find(p=>overlapsBounds(bounds,p.bounds)||registered&&!leaf&&overlapsBounds(lip,p.bounds));
    if(hit)issue=record.name+"与"+hit.name+"重叠";
    if(issue)issues.push(issue);
    const saved=prior?.parts.find(p=>p.kind===kind)?.equipment;
    const gear=kind==="post0301"||!joints.length&&!saved?undefined:
      [...joints,...(saved??[]).filter(k=>!["hinge","tube","pin"].includes(k.kind))];
    const part:InnerPart={...(gear?{equipment:gear,axis:cfg.axis,pivot:cfg.pivot}:{}),...(leaf?{cuts}:{}),item:record.id,code,kind,hand,bounds,size:[a,height,b],studs,gauge:leaf?gauge:rule.gauge,issue,
      ...(registered&&!leaf?{section:rule.section,supports:[lip],clamp:trialClamp(rule)}:{})};
    const conflict=clampFit(part,interior?.parts)?.issue;
    if(conflict){issues.push(conflict);part.issue||=conflict;}
    parts.push(part);
  }
  const complete=parts.length===3;
  if(!complete)issues.unshift("内门需配内门板、03 和 03.01 立柱各一件");
  return {version:2,config:cfg,width,height,wrap,gauge,parts,complete,fits,issues,windows,blocks,kits:prior?.kits??[...inner.kits,...joints],...(registered?{postRule:registered}:{}),
    pivot:[mm(cfg.hand==="left"?edge+cfg.axis:s.width-edge-cfg.axis),mm(front+cfg.pivot)]};
}

// The panel requests both posts on the server. Reuse already selected posts without double charging.
export function innerSteps(sheet:Sheet,records:PriceRecord[],enable:boolean):Step[]{
  const batch:Step[]=[],rows=sheet.rows.filter(r=>!r.depth&&innerCodes.includes(r.code));
  if(!enable){
    for(const r of rows)if(!r.innerFollower)batch.push({type:"remove",id:r.id,reason:"移除内门组件"});
    return batch;
  }
  for(const code of innerCodes){
    const current=rows.find(r=>r.code===code);
    if(current){
      if(current.perUnit!==1)batch.push({type:"quantity",id:current.id,qty:1,reason:"内门组件 · 每台一件"});
      continue;
    }
    const m=records.find(r=>r.code===code&&innerAvailable(r));
    if(!m)throw new Error("请核对内门物料的适用柜型和模型版本");
    const entry=Object.entries(sheet.edits).find(([,e])=>e.id===m.id&&e.type==="remove");
    if(entry)batch.push({type:"restore",id:entry[0],reason:"恢复内门组件"});
    if(!entry&&(code===inner.codes.leaf||rows.some(r=>r.code===inner.codes.leaf)))
      batch.push({type:"add",id:m.id,qty:1,reason:"添加内门组件"});
  }
  return batch;
}
