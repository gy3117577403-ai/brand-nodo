import {aeMountedPartName} from "./ae-kits";
import * as T from "three";
import {drawingFrame} from "./profile-geometry";
import {mountingFace,type Surface,surfaces} from "./datum-layout";
import {inspectWindow} from "./window-fit";
import {assemblySide,fixedToBody,type Plan} from "./assembly-layout";
import {lockLabel,lockMode,rootsOf,isLock} from "./assembly-choices";
import {baseRule,panelSize,pose,ruleKey,trialId,type Mount,type Spec,type MeshData,type TrialItem,type Rule} from "./fitting-layout";
import {type BomRow,type Sheet} from "./bom-data";
import {locate,disposeTree} from "./fitting-geometry";
import {axisOf,positionName} from "./hinge-layout";
import {defaultFixing} from "./fixing-layout";
import {kindOf,lockPattern,type LockRules} from "./lock-pattern";
import {pattern} from "./fastening-layout";
import {sameOpening} from "./engineering-hole-placement";
import {holePointFromDatum,holePointFromEdges} from "./engineering-manual-opening";
import type {CabinetHole} from "./engineering-api";
import {doorOrigin,type AssemblyReading,type Instance,type Parent} from "./explosion-scene";
import {mm,rodReference} from "./ae-linkage";
import {hingeInspector} from "./installation-hinges";
import {lockInspector} from "./installation-locks";
import {foamAudit,sealAudit} from "./installation-seals";
import type {Audit} from "./installation-features";

export type Result="规则一致"|"已核对"|"位置偏差"|"孔位不符"|"配合异常"|"缺件"|"多出"|"实例冲突"|"待确认";
export type CheckLine={
  key:string; no:string; name:string; group:string; side:string; parent:Parent;
  row?:BomRow; mount?:Mount; instance?:Instance; target?:T.Matrix4; reference?:Mount; manual?:boolean; schematic?:boolean;
  result:Result; reason:string; source:string; edition:string; ruleText:string; evidence?:string;
  delta?:number; angle?:number; original?:T.Vector3; link?:string; audit?:Audit;
};
export type CheckInput={
  sheet:Sheet; plan:Plan; reading:AssemblyReading; assets:Record<string,MeshData>; errors:Record<string,string>;
  paused:string[]; items?:TrialItem[]; holes?:CabinetHole[]; locks?:LockRules;
  settings?:Pick<import("./engineering-api").CabinetDraft,"hingeSettings"|"fixingSettings">;
  issues?:Pick<import("./ae-issues").Problem,"title"|"level"|"target"|"point"|"contact"|"fit">[];
  revision?:number; frozen?:boolean; foam?:{issue?:string;length:number};
};
// Keep the existing independent mounting-point verdict. It has a narrower
// scope than checking all interfaces of the assembly, especially a latch.
export function installationResult(r:CheckLine):Result{
  if(!r.audit||!["规则一致","已核对","待确认"].includes(r.result))return r.result;
  if(r.audit.items.some(i=>i.state==="配合异常"))return "配合异常";
  if(r.result==="已核对"&&(!r.audit.items.length||r.audit.items.some(i=>!i.proof||i.state!=="几何符合")))return "规则一致";
  return r.result;
}
export const isProblem=(r:CheckLine)=>!["待确认","规则一致","已核对"].includes(installationResult(r));
export const parentName=(p:Parent)=>p==="body"?"柜体":p==="left"?"左门":"右门";
export const pointOf=(m:T.Matrix4)=>new T.Vector3().setFromMatrixPosition(m);
export const formatPoint=(v?:T.Vector3)=>v?v.toArray().map(n=>+n.toFixed(3)).join(" / "):"—";
const scope=(s:Spec)=>s.model==="AE-101"?s.model+":"+s.hinge:s.model;
const owner=(m:Mount):Parent=>fixedToBody(m)?"body":m.hand;
const number=(i:number)=>String(i+1).padStart(2,"0");
// Equality of transforms only. This is rounding noise, not a shop tolerance.
const noise=1e-5;
const axes={left:"距左",right:"距右",hinge:"铰链边",latch:"锁边",bottom:"距底",top:"距顶",center:"中心偏移",ratio:"比例"};
function describe(r:Rule){
  const anchor=(k:keyof typeof axes,v:number)=>axes[k]+" "+v+(k==="ratio"?"%":" mm");
  return anchor(r.across,r.x)+" · "+anchor(r.vertical,r.y)+" · "+r.turn*90+"°";
}
function group(m:Mount){
  if(m.profile==="lock"||m.direction)return "门锁总成";
  if(m.hardware==="hinge"||m.hardware==="tube")return "铰链总成";
  if(m.hardware==="seal")return "密封件";
  if(m.fix||m.outfit)return "箱体外装";
  if(m.inner||m.interior||m.crossbar)return "柜内安装";
  return parentName(owner(m))+"附件";
}
function edition(row:BomRow,m?:Mount){
  if(row.mountEdition?.number&&row.mountEdition.revision)return "装配规则 V"+row.mountEdition.number+" · 修订 "+row.mountEdition.revision;
  if(row.fitting?.revision)return "安装定义 R"+row.fitting.revision;
  return m?"本柜定位方案":"";
}

// Rebuild the reference from this revision's effective rule and station data.
// A release available for upgrade is deliberately never used as the reference.
function reference(c:CheckInput,row:BomRow,m:Mount){
  const {sheet,plan:{spec}}=c,ed=row.mountEdition;
  const policy=sheet.mountPolicy?.[scope(spec)+"|"+row.id];
  const lock=sheet.lockPlan?.find(g=>g.id===m.id);
  const box=sheet.structurePlan?.fastening?.boxes.find(b=>b.option.id===row.id&&b.option.index===m.index&&b.option.version===row.modelVersion);
  const item=c.items?.find(i=>i.id===row.id&&i.version===row.modelVersion);
  const local=item?.fitOverrides;
  const manualBox=c.settings?.fixingSettings?.structure?.fastening?.boxes.find(o=>o.id===row.id&&o.index===m.index&&o.version===row.modelVersion);
  const manualRule=c.locks?.[m.id]?.rule??manualBox?.rule??local?.[ruleKey(spec,local)]?.[m.index];
  const saved=row.fitting;
  const standard=saved&&baseRule(spec,saved.rules,m.index);
  const rule=box?.option.rule??lock?.rule??manualRule??(sheet.linkage?.drive?.id===row.id?sheet.linkage.drive.rule:standard);
  let manual=false,schematic=false;
  let reason=c.revision!=null&&!c.frozen?"历史修订缺少原配料快照":policy!=null&&policy!==ed?.revision?"本柜引用的装配版本缺失":
    ed&&(ed.number!==m.editionNumber||!ed.revision||!ed.moves)?"装配版本记录不一致":"";
  let ref={...m},ruleText=assemblySide(m),original:T.Vector3|undefined;
  const {width}=panelSize(spec);
  const toWorld=(a:Mount)=>{
    const temp=new T.Group();
    // These placement functions write to the local group and to the marks layer.
    temp.add(new T.Group(),new T.Group());
    locate(temp,a,spec,false);
    const at=temp.position.clone();
    if(!fixedToBody(a))at.add(doorOrigin(spec,a.hand,width));
    const world=new T.Matrix4().compose(at,temp.quaternion,temp.scale);
    disposeTree(temp);
    return world;
  };
  if(m.site||m.memberSites||m.carrier){
    const key=m.site?.role||String(m.index);
    const slot=ed?.sites?.[key],expected=row.mountLink?.seats?.[key];
    if(row.mountLink?.issue)reason||=row.mountLink.issue;
    if(m.site&&(!slot||slot.source.version!==row.modelVersion||slot.source.asset!==row.modelAsset))
      reason||="安装面与当前模型版本不一致";
    if(m.site){
      if(!expected||!m.pose||expected.surface!==m.pose.surface||expected.hand!==m.hand||expected.parent!==m.rule.frame?.parent)
        reason||="本版安装面缺少匹配的定位结果";
      else ref={...m,pose:{...m.pose,at:expected.at,rotation:expected.rotation,rect:expected.rect}};
    }
    if(m.memberSites)ruleText+=" · 内部件独立定位";
    if(m.carrier)ruleText+=" · 随父件安装";
  }else if(!m.hardware){
    if(!saved?.size||!rule)reason||="缺少本版安装定义";
    else{
      const restored=(r:Rule)=>{
        const a=pose(spec,{...m.material,fitting:saved},saved.size!,r,m.index);
        if(m.lift!=null){a.y=mm(a.y+m.lift);a.x=mm(a.x);}
        return {...m,...a};
      };
      const link=saved.datum?.host,expected=row.mountLink?.instances?.[m.index];
      if(link){
        const parent=expected?.frame.parent;
        if(row.mountLink?.issue)reason||=row.mountLink.issue;
        if(!expected||!parent||!m.rule.frame)reason||="缺少父件安装快照";
        else if(m.rule.frame.parent!==parent)reason||="安装实例与快照不符";
        else if(expected.frame.path.some(id=>c.paused.includes(id)||c.reading.instances.filter(v=>v.id===id).length!==1))
          reason||="父部件实例缺失或不唯一";
      }
      ref=restored(link&&expected?{...rule,frame:expected.frame,face:expected.hand}:rule);
      ruleText=(link?link.name+" · "+link.label+" · ":"")+describe(rule);
      if(ref.pose?.profile){
        ruleText+=" · "+ref.pose.profile.spans.map(n=>Number(n.toFixed(3))).join(" × ")+" mm · "+ref.pose.profile.marks.length+" 孔";
        const reading=expected?.profile;
        if(!reading||reading.holes!==ref.pose.profile.marks.length||reading.spans.some((n,i)=>Math.abs(n-ref.pose!.profile!.spans[i])>noise))
          reason||="缺少匹配的随动尺寸或孔组快照";
      }
      if(manualRule&&standard){
        const before=restored(standard);
        manual=before.hand!==ref.hand||before.rule.side!==ref.rule.side||before.rotation!==ref.rotation||
          Math.hypot(before.x-ref.x,before.y-ref.y)>noise;
        if(manual)original=pointOf(toWorld(before));
      }
      if(kindOf(m)&&lock?.rule&&(ref.hand!==lock.hand||Math.hypot(ref.x-lock.x,ref.y-lock.y)>.001))
        reason||="本版锁位与保存的规则不符";
      if(c.revision!=null&&kindOf(m)&&!lock?.rule)reason||="原版锁位记录不完整";
      if(lock?.rule&&manualRule&&(describe(manualRule)!==describe(lock.rule)||manualRule.side!==lock.rule.side||
          manualRule.face!==lock.rule.face))reason||="人工定位与本版锁位尚未同步";
    }
  }else if(m.hardware==="hinge"||m.hardware==="tube"){
    const hp=sheet.hingePlan,tube=m.hardware==="tube",dual=spec.model==="AE-202";
    const rank=dual?Math.floor(m.index/2):m.index,hand=dual?m.index%2?"right":"left":spec.hinge;
    const y=hp?.levels[rank],x=axisOf(spec)-(tube?2.5:0);
    const setting=c.settings?.hingeSettings;
    manual=!!setting&&(setting.hingeTop!==57.5||setting.hingeBottom!==57.5||!!setting.middle?.length);
    if(y==null)reason||="缺少本版铰链站位";
    else{
      ref={...m,hand,x:hand==="left"?x:(tube?width:spec.width)-x,y:y-(tube?3:0)};
      ruleText=(hand==="left"?"左":"右")+"侧 · 自下第 "+(rank+1)+" 处 · 标高 "+y+" mm";
    }
  }else if(m.fix){
    const family=m.fix.kind,point=c.settings?.fixingSettings?.[family].points[m.fix.index],base=defaultFixing[family].points[m.fix.index];
    manual=!!point&&!!base&&(point.a!==base.a||point.b!==base.b||point.turn!==base.turn);
    const station=sheet.fixingPlan?.stations.find(s=>s.kind===m.fix!.kind&&s.index===m.index&&s.item===m.fix!.item);
    if(!station)reason||="缺少本版固定点";
    else{
      ref={...m,fix:station,x:station.x,y:station.z};
      ruleText=(station.face==="top"?"顶板":"背板")+" · 孔心 "+station.u+" / "+station.v+" mm";
    }
  }else if(m.direction){
    ruleText=(m.direction===1?"上杆":"下杆")+" · 随锁轴联动";
    const match=rodReference(sheet,row,m,panelSize(spec).height);
    if(typeof match==="string")reason||=match;
    else{
      const {manual:adjusted,shaft,...datum}=match;
      manual=adjusted;
      ruleText+=" · 轴高 "+shaft+" · 杆长 "+datum.h+" mm";
      ref={...m,...datum};
    }
  }else if(m.hardware==="seal"||m.outfit){
    schematic=!reason;
    reason||="按尺寸生成的示意件，需对照实物";
  }
  else if(!sheet.fixingPlan)reason||="缺少本版定位方案";
  if(manual)ruleText="人工调整 · "+ruleText;
  const shift=ed?.moves?.[m.index];
  if(shift&&!ed?.native&&!m.inner&&m.hardware!=="hinge"&&m.hardware!=="tube"&&m.hardware!=="seal"){
    ref.editionPose=m.fix||m.interior||m.crossbar?[0,0,0,shift[3],shift[4],shift[5]]:shift;
  }else ref.editionPose=undefined;
  return {ref,manual,original,ruleText,reason,schematic,target:reason?undefined:toWorld(ref)};
}

function independent(h:CabinetHole,s:Spec){
  if(h.sourceId&&h.sourceContourId!=null&&Number.isInteger(h.sourceContourId)&&h.sourceContourId>=0&&!h.manualPlacement)
    return "导入轮廓 "+h.sourceContourId;
  const p=h.manualPlacement;
  if(!p||p.copiedFrom||p.board.model!==s.model)return;
  const surface=h.face==="door_right"?"door":h.face;
  if(!Object.hasOwn(surfaces,surface))return;
  const size=surface==="door"?panelSize(s):mountingFace(s,surface as Surface);
  if(p.board.width!==size.width||p.board.height!==size.height||s.model==="AE-101"&&p.board.doorHinge!==s.hinge)return;
  const at=p.datum?holePointFromDatum(p.board,p.datum):p.edges?holePointFromEdges(p.board,h,p.edges):null;
  if(at&&Math.hypot(at.x-h.u,at.y-h.v)<noise)return "手工标注孔";
}

type HoleLink={ids:string[];expected:CabinetHole[]};
function proposedGroup(c:CheckInput,m:Mount):HoleLink|undefined{
  const mark=m.pose?.profile?.marks,profile=m.material.fitting?.datum?.profile;
  if(!mark?.length||!profile||m.rule.frame||!m.pose||m.editionPose?.some(v=>v))return;
  const {face,flipX,flipY}=drawingFrame(m.pose.surface,m.hand,c.plan.spec);
  const {width,height}=m.pose;
  const expected:CabinetHole[]=mark.map(p=>{
    const h=profile.holes[p.group],base={id:"",face,anchor:"left",anchorV:"bottom",u:flipX?width-p.x:p.x,v:flipY?height-p.y:p.y} as const;
    if(h.type==="circle")return {...base,type:"circle",diameter:h.width};
    if(h.type==="rect")return {...base,type:"rectangle",width:h.width,height:h.height};
    const xs=h.points.map(([x])=>x),ys=h.points.map(([,y])=>y);
    return {...base,type:"profile",width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys),
      contour:h.points.map(([x,y])=>[flipX?-x:x,flipY?-y:y,0] as [number,number,number])};
  });
  const ids:string[]=[];
  for(const p of expected){
    const choices=c.holes?.filter(h=>h.face===face&&independent(h,c.plan.spec)&&Math.hypot(h.u-p.u,h.v-p.v)<noise);
    if(choices?.length===1)ids.push(choices[0].id);
  }
  return {ids,expected};
}
function openings(c:CheckInput,m:Mount):HoleLink{
  const custom=proposedGroup(c,m);
  if(custom)return custom;
  const {sheet,plan:{spec}}=c;
  const circle={anchor:"left",anchorV:"bottom",type:"circle",id:""} as const;
  if(kindOf(m))return {ids:sheet.lockPlan?.find(l=>l.id===m.id)?.reused??[],expected:lockPattern(m,spec)};
  if(m.fastening?.mode==="screw"){
    const box=sheet.structurePlan?.fastening?.boxes.find(b=>b.option.id===m.material.id&&b.option.index===m.index);
    return {ids:box?.reused??[],expected:pattern(spec,m,m.fastening).map(p=>({...p,...circle,diameter:m.fastening!.bore}))};
  }
  if(m.fix?.source==="manual"&&m.fix.holeId&&m.hardware!=="plate"){
    const {face,u,v,diameter,holeId}=m.fix;
    return {ids:[holeId],expected:[{...circle,face,u,v,diameter}]};
  }
  return {ids:[],expected:[]};
}
// Project the *observed* installed pin into the board's drawing frame. The
// expected opening set is never itself counted as evidence of an installation.
function observedMount(c:CheckInput,m:Mount,seen:Instance):Mount{
  const {spec}=c.plan,at=pointOf(seen.world);
  if(m.fix){
    const wall=m.fix.kind==="wall",wrap=c.sheet.fixingPlan?.wrap??spec.frameGauge??1.5;
    const x=spec.model==="AE-101"&&spec.hinge==="right"?spec.width-at.x:at.x;
    return {...m,fix:{...m.fix,u:mm(wall?x:x-wrap),v:mm(wall?at.z:spec.depth-wrap-.1-at.y)}};
  }
  if(seen.parent!=="body"){
    const local=at.sub(doorOrigin(spec,seen.parent,panelSize(spec).width));
    return {...m,x:local.x,y:local.z};
  }
  return m;
}
function evidence(c:CheckInput,m:Mount,seen:Instance,claims:string[]){
  if(m.editionPose?.some(v=>v)||m.pose&&!proposedGroup(c,m))return {reason:"基准变换后的孔组尚需复核"};
  const {expected,ids}=openings(c,observedMount(c,m,seen)),unmatched=expected.slice(),labels:string[]=[];
  if(!ids.length)return {reason:"没有独立孔位依据"};
  for(const id of ids){
    const holes=c.holes?.filter(h=>h.id===id);
    if(holes?.length!==1||claims.filter(i=>i===id).length!==1)return {reason:"引用孔缺失或被多处占用 · "+id};
    const h=holes[0],origin=independent(h,c.plan.spec);
    if(!origin)return {reason:"孔位来源无法独立追溯 · "+id};
    if(h.sourceId&&c.holes?.some(other=>other!==h&&other.sourceId===h.sourceId&&other.sourceContourId===h.sourceContourId))
      return {reason:"同一图纸轮廓被重复引用 · "+id};
    const i=unmatched.findIndex(p=>p.face===h.face&&sameOpening(h,p,noise));
    if(i===-1)return {conflict:true,reason:"安装面、孔心或轮廓与 "+id+" ("+h.u+", "+h.v+") 不符"};
    unmatched.splice(i,1);
    labels.push(origin+" · "+id+" ("+h.u+", "+h.v+")");
  }
  if(unmatched.length)return {reason:"独立孔组不完整"};
  return {proof:labels.join(" / "),reason:"独立孔组与本柜安装位置相符"};
}

function compare(line:CheckLine,c:CheckInput,claims:string[]){
  const {row:r,mount:m,instance:seen}=line;
  if(!r||!m)return;
  const {sheet,plan}=c,lock=sheet.lockPlan?.find(l=>l.id===m.id);
  const basis=reference(c,r,m);
  const {target,manual,original,ruleText}=basis;
  Object.assign(line,{target,reference:target?basis.ref:undefined,manual,original,ruleText,schematic:basis.schematic,parent:owner(basis.ref),side:assemblySide(basis.ref)});
  if(m.rank!=null&&sheet.hingePlan)line.side+=" · "+positionName(m.rank,sheet.hingePlan.levels.length);
  if(m.profile==="lock"&&r.perUnit>1)line.side+=" · "+mm(basis.ref.y)+" mm";
  function set(result:Result,reason:string){line.result=result;line.reason=reason;}
  if(c.paused.includes(m.id))return set("待确认","试装已停用，未参与核对");
  if(c.errors[r.id])return set("待确认","模型加载失败 · "+c.errors[r.id]);
  if(!c.assets[r.id]?.parts.some(p=>p.vertices?.length&&p.triangles?.length))return set("待确认","缺少可用三维几何");
  if(r.fitting?.placeholder||m.material.fitting?.placeholder)return set("待确认","简化占位模型");
  if(!m.site&&!m.carrier&&m.outfit?.kind==="cover"&&basis.schematic){
    if(r.modelStatus!=="available"&&r.modelStatus!=="pending")return set("待确认","模型状态无法确认");
    return inspectWindow(line,c);
  }
  if(!target)return set("待确认",basis.reason);
  if(r.modelStatus!=="available"&&r.modelStatus!=="pending")return set("待确认","模型状态无法确认");
  if(!c.reading.shell[line.parent].some(s=>!s.line))return set("待确认","没有可核实的安装面");
  if(!seen){
    return set("缺件","清单与规则要求此件，模型已加载，原装配场景没有对应实例");
  }
  if(!seen.surfaces.some(s=>!s.line))return set("待确认","模型无可见实体");
  if(!seen.model||seen.model.id!==r.id||seen.model.code!==r.modelCode||seen.model.version!==r.modelVersion)
    return set("待确认","实例与物料模型版次无法对应");
  const q=new T.Quaternion(),scale=new T.Vector3(),at=new T.Vector3();
  seen.world.decompose(at,q,scale);
  line.delta=at.distanceTo(pointOf(target));
  line.angle=T.MathUtils.radToDeg(q.angleTo(new T.Quaternion().setFromRotationMatrix(target)));
  if(!Number.isFinite(line.delta+line.angle)||scale.distanceTo(new T.Vector3(1,1,1))>noise)return set("待确认","模型变换异常");
  if(seen.parent!==line.parent)return set("位置偏差","应在"+parentName(line.parent)+"，实际挂接到"+parentName(seen.parent));
  if(line.delta>noise||line.angle>noise)return set("位置偏差","原位与本版规则的坐标或朝向不一致");
  if(m.site||m.memberSites||m.carrier){
    if(m.issue||m.collision||m.memberSites)return set("待确认",m.issue||(m.collision?"运动干涉":"内部件改面后需单独核对配合"));
    return set("规则一致","原位与本版安装面一致，孔位与实体配合待确认");
  }
  const bound=openings(c,basis.ref).ids;
  const issue=m.issue||lock?.issue||(lock?.check&&!lock.confirmed?"锁扣尚待复核":"")||
    (m.collision?"运动干涉":"")||plan.lockContacts?.find(g=>g.target===m.id)?.text||
    sheet.fitFindings?.find(g=>g.target===m.id||g.other===m.id)?.title||
    sheet.holeFindings?.find(g=>g.target===m.id||g.other===m.id||bound.includes(g.point))?.title||
    c.issues?.find(g=>g.target===m.id||g.contact?.other===m.id||g.fit?.b===m.id||g.point&&bound.includes(g.point))?.title||
    (m.fastening&&sheet.structurePlan?.fastening?.pending?"固定点待复核":"");
  if(issue)return set("待确认",issue);
  if(m.direction)return set("规则一致","锁轴、杆长和原位一致，锁座啮合及实际行程待确认");
  if(m.rule.frame)return set("规则一致","父件实例、安装位置及方向相符，未作独立配合核对");
  const check=evidence(c,basis.ref,seen,claims);
  if(check.conflict)return set("孔位不符",check.reason);
  line.evidence=check.proof;
  if(m.pose?.profile)return set("规则一致",check.proof?"独立孔组相符，实体贴合与变长段仍需核对":check.reason+"，配合待确认");
  if(r.modelStatus==="pending")return set("规则一致","原位与规则相符，模型待工程核对，安装正确性待确认");
  if(check.proof)return set("已核对",check.reason);
  set("规则一致",check.reason+"，安装正确性待确认");
}

export function checkAssembly(c:CheckInput):CheckLine[]{
  const {sheet,plan,reading}=c,lines:CheckLine[]=[],roots=rootsOf(sheet),used=new Set<Instance>();
  const claims=plan.mounts.flatMap(m=>openings(c,m).ids);
  const blank=(key:string,no:string,name:string):CheckLine=>({key,no,name,group:"待定位",parent:"body",side:"未定位",
    result:"待确认",reason:"缺少本版安装规则",source:"",edition:"",ruleText:""});
  roots.forEach((r,index)=>{
    const separate=r.measure==="piece"&&Number.isInteger(r.perUnit)&&r.perUnit>0&&r.perUnit<=12;
    const count=separate?r.perUnit:1;
    for(let i=0;i<count;i++){
      const key=trialId(r.id,i),matches=reading.instances.filter(p=>p.id===key);
      const plans=plan.mounts.filter(p=>p.id===key),m=plans[0],instance=matches[0];
      const no=number(index)+(count>1?"-"+(i+1):"");
      const line:CheckLine={...blank(key,no,aeMountedPartName(r,m?.direction)),row:r,mount:m,instance,edition:edition(r,m),
        source:r.source||"配料清单",link:m?key:"row/"+r.id};
      if(instance)used.add(instance);
      if(m){line.group=group(m);line.parent=owner(m);line.side=assemblySide(m);}
      const fail=plan.checks.find(p=>p.row.id===r.id)?.reason;
      if(roots.filter(a=>a.id===r.id).length>1||plans.length>1||matches.length>1){
        line.key=key+"#"+index;line.result="实例冲突";line.reason="同一实例标识重复，无法一一对应";
      }else if(!r.modelVersion)line.reason="未建模 · 未绑定三维模型";
      else if(!separate||fail||!m)line.reason=fail||"无单件定位依据";
      else compare(line,c,claims);
      lines.push(line);
    }
  });
  let supplementary=roots.length;
  const trial=(id:string,name:string,why:string,link=id)=>{
    const instance=reading.instances.find(p=>p.id===id);
    if(instance)used.add(instance);
    const parent=instance?.parent??"body";
    lines.push({...blank(id,number(supplementary++),name),instance,parent,link,side:instance?parentName(parent):"未定位",
      source:"装配清单",group:"随柜与试装",reason:why||"试装示意，缺少独立物料定位"});
  };
  if(!roots.some(r=>isLock(r.code))&&!["none","stock"].includes(lockMode(sheet)))trial("diagram",lockLabel(sheet),"图纸试装，未绑定物料模型");
  sheet.structurePlan?.panels?.config.vents.forEach((v,i)=>trial("panel/v"+i,"通风组 "+(i+1)+" · "+v.model,""));
  if(c.foam&&sheet.linkage?.foam?.strip!=null)
    trial("foam-lap","左门搭边纵条","R6 · 两端衔接和压缩量待核");
  if(c.foam)for(const hand of plan.spec.model==="AE-202"?["left","right"] as const:[plan.spec.hinge])
    trial("foam/"+hand,(hand==="left"?"左门":"右门")+"发泡条",c.foam.issue||"随门生成的密封路径，仅供查看","foam");
  for(const instance of reading.instances)if(!used.has(instance)&&!instance.locationOnly){
    const line=blank("extra/"+instance.key,number(supplementary++),"未匹配实例");
    lines.push({...line,instance,parent:instance.parent,side:parentName(instance.parent),group:"清单外",
      result:"多出",reason:"原场景有实体，未匹配唯一清单实例",source:instance.model?.code??instance.id});
  }
  const hinge=hingeInspector(c),lock=lockInspector(c,lines);
  for(const r of lines){
    const m=r.mount,inst=r.instance,row=r.row;
    if(!inst||r.result==="实例冲突"||c.paused.includes(inst.id)||c.revision!=null&&!c.frozen)continue;
    if(r.link==="foam"){
      if(!c.paused.includes("foam")&&inst.id===r.key&&reading.instances.filter(s=>s.id===r.key).length===1)
        r.audit=foamAudit(c,r);
      continue;
    }
    if(!m||!row||c.errors[row.id]||!inst.model||!row.modelVersion||inst.model.version!==row.modelVersion||
        inst.model.id!==row.id||inst.model.code!==row.modelCode||row.fitting?.placeholder||m.material.fitting?.placeholder||
        !c.assets[row.id]?.parts.some(p=>p.vertices?.length&&p.triangles?.length))continue;
    if(m.hardware==="seal"&&r.schematic&&inst.parent==="body")r.audit=sealAudit(c,r);
    if(!r.reference||!r.target||r.angle==null||!Number.isFinite(r.angle)||r.parent!==inst.parent||
      new T.Vector3().setFromMatrixScale(inst.world).distanceTo(new T.Vector3(1,1,1))>noise)continue;
    if(m.hardware==="hinge"&&m.material.code==="30209000001")r.audit=hinge(r);
    else if(kindOf(m)==="MS813"&&!m.direction)r.audit=lock(r);
  }
  // A child at the expected world coordinates still needs its actual parent
  // in place. This also covers a broken grandparent or an ambiguous duplicate.
  const indexed=new Map(lines.map(l=>[l.key,l]));
  for(const line of lines){
    const frame=line.mount?.rule.frame;
    if(line.mount?.direction&&line.result==="规则一致"){
      const host=indexed.get(sheet.linkage?.drive?.id+"/0");
      if(!host?.instance||host.parent!==line.parent||!["已核对","规则一致"].includes(installationResult(host))){
        line.result="待确认";line.reason="锁体 · "+(host?installationResult(host):"未匹配唯一实例");
      }
    }
    if(!frame||line.result!=="规则一致")continue;
    const bad=frame.path.find(id=>{
      const holder=indexed.get(id);
      return !holder?.instance||!["已核对","规则一致"].includes(installationResult(holder));
    });
    if(bad){
      line.result="待确认";
      const holder=indexed.get(bad);
      line.reason=holder?holder.name+" · "+installationResult(holder):"未匹配父部件实例";
    }
  }
  return lines;
}
