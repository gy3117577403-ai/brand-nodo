import {aeMountedPartName} from "./ae-kits";
import {resolveParents} from "./mount-parents";
import {crossModel,crossMount,crossLabel} from "./crossbar-layout";
import {innerModel,innerMount,mountLabel} from "./inner-door-layout";
import {insideModel,insideMount,faceNames} from "./interior-layout";
import {lockDatum,upperEnd} from "./door-lock-policy";
import {checkDoorClearance} from "./lock-clearance";
import {outfitCodes,outfitKind,partPosition} from "./outfit-layout";
import {fixings,wallCodes,plateCode,positionName} from "./fixing-layout";
import {sameOpening} from "./engineering-hole-placement";
import { axisOf,stations,type HingeSettings } from "./hinge-layout";
import { kindOf,lockFit,lockPattern,touches,type LockRules } from "./lock-pattern";
import type { CabinetHole } from "./engineering-api";
import {seats} from "./structure-layout";
import { mm, pin, rodGuide, rodHalfSpan, rodProfile, rodSize, sealIssue, station, type LinkSettings } from "./ae-linkage";
import type { BomRow, Sheet } from "./bom-data";
import type { PriceRecord } from "./price-library-api";
import { archivedModel, baseRule, eligible, initialRule, isAE, leftRight, overlaps, panelSize, pose, ruleKey, trialId,
  type Hand, type Mount, type Size, type Spec, type TrialItem } from "./fitting-layout";

export type Check = { row: BomRow; reason: string };
// Only the project BOM can grant a local placement. A picker selection or a
// draft flag alone must not change the cabinet types assigned to the part.
export function localRoof(row:BomRow) {
  const e=row.mountEdition;
  return !!e?.local && e.number===0 && e.count===1 && row.perUnit===1 && !row.depth &&
    e.version===1 && row.modelVersion===e.version && row.code===outfitCodes.weld && row.modelCode===row.code;
}

export const missingRecord="当前目录未找到该物料";
export type Plan = { spec: Spec; mounts: Mount[]; checks: Check[]; lockContacts?:{text:string;target:string;point:string;face:string;u:number;v:number}[]; hasRods: boolean };
import {mountLabelOf} from "./datum-layout";
export const assemblySide = (m: Mount) => m.pose ? mountLabelOf(m) : m.crossbar ? crossLabel(m.crossbar) : m.inner ? mountLabel(m.inner) : m.interior ? faceNames[m.interior.position.face]+"安装" : m.outfit ? partPosition(m) : m.fix ? positionName(m) : m.hardware==="seal" ? (m.index?"底部中缝":"顶部中缝") : m.hardware === "ring" ? "箱顶" : m.hardware === "hinge"
  ? leftRight(m.hand)+"框" : leftRight(m.hand)+"门"+(m.rule.side === "inside" ? "内" : "外");
export function hardware(m:PriceRecord):Mount["hardware"] {
  if(insideModel(m))return "interior";
  if(crossModel(m))return "crossbar";
  if (m.version !== 1 || m.fitting?.revision) return;
  if(innerModel(m))return "innerDoor";
  if (m.code==="30215000004" && m.modelCode==="JN-AE-DOUBLE-SEAL") return "seal";
  if(m.code===m.modelCode && wallCodes.includes(m.code))return "wall";
  if(m.code===plateCode && m.code===m.modelCode)return "plate";
  if(m.modelCode===m.code)return outfitKind(m.code);
  if (m.modelCode !== "AE-PUR-"+m.code) return;
  switch (m.code) {
    case "30209000001": return "hinge";
    case "30209000002": return "tube";
    case "30315000020": return "ring";
    case "30199000155": return "short";
    case "30199000156": return "long";
  }
}
export const fixedToBody = (m:Mount):boolean => m.carrier?fixedToBody(m.carrier):m.pose ? m.pose.surface!=="door" : !!m.crossbar || !!m.inner || !!m.interior || !!m.fix || !!m.outfit || m.hardware === "ring" || m.hardware === "hinge" || m.hardware==="seal";

export function fixture(material:PriceRecord, index:number, kind:NonNullable<Mount["hardware"]>, hand:Hand,
  x:number, y:number, size:Size, issue="", direction?:1|-1):Mount {
  const rule = { ...initialRule("panel"), face:hand };
  return { id:trialId(material.id,index), material, index, hardware:kind, direction, rule,
    profile:"panel", size, hand, x, y, w:size[0], h:size[1], rotation:0, issue };
}

export function rodFixture(material:PriceRecord,kind:"short"|"long",lock:Mount,shaft:number,
  length:number,dir:1|-1,issue="") {
  const y=shaft+dir*(length/2-pin);
  const size:Size=[rodGuide.width/2+rodHalfSpan,length,rodGuide.depth];
  const rod=fixture(material,0,kind,lock.hand,lock.x,y,size,issue,dir);
  // Keep the actual part dimensions in size. The centred trial envelope must
  // also cover the drive tab, which sits to one side of the lock axis.
  rod.w=2*rodHalfSpan;
  return rod;
}

// Cabinet coordinates for body hardware. The moving door uses its own local coordinates.
function onBody(spec:Spec, material:PriceRecord, count:number, kind:"ring"|"hinge") {
  const double = spec.model === "AE-202";
  const { width, height, depth } = spec;
  return Array.from({length:count},(_,i) => {
    if (kind === "ring") {
      const x = count === 1 ? width/2 : 50 + i*(width-100)/(count-1);
      return fixture(material,i,kind,spec.hinge,x,height,[51.66,75,23.6],
        width<52 || depth<44 || (count>1 && (width-100)/(count-1)<52) ? "箱顶空间不足" : "");
    }
    const hand = double ? (i%2 ? "right" : "left") : spec.hinge;
    const n = double ? Math.ceil((count-i%2)/2) : count;
    const step = (height-115)/Math.max(1,n-1);
    const y = n===1 ? height/2 : 57.5 + (double ? Math.floor(i/2) : i)*step;
    const issue = double && count%2 ? "两侧数量不对称" :
      height<60 || (n>1 && step<60) || depth<45 || width<32 ? "柜框空间不足" : "";
    return fixture(material,i,kind,hand,hand==="right" ? width-9.1 : 9.1,y,[15,60,40.125],issue);
  });
}

export function planAssembly(sheet:Sheet, records:PriceRecord[], local:TrialItem[]=[], reverse=false, gauge?:number, config:LinkSettings|undefined=sheet.linkage?.settings,
  lockRules?:LockRules,manual:CabinetHole[]=[],archivedPanel=false,hingeSettings?:HingeSettings):Plan {
  const s=sheet.spec;
  if (!isAE(s.model)) throw new Error("请选择 AE 柜型");
  const core=sheet.structurePlan;
  if(core&&config&&core.config.pad)config={...config,...core.config.pad};
  // Reused mounting holes stay in the manual set even when the fitting leaves.
  const bodyCuts=[...sheet.fixingPlan?.holes??[],...manual.filter(h=>h.face==="mount"||
    !archivedPanel&&["top","bottom","back","left","right"].includes(h.face))];
  const spec:Spec={model:s.model,width:s.width,height:s.height,depth:s.depth,hinge:s.hinge==="left"?"left":"right",gauge:gauge||core?.gauge.door||2,frameGauge:core?.wrap??s.thickness,structure:core,bodyCuts};
  const mounts:Mount[]=[], checks:Check[]=[],lockContacts:NonNullable<Plan["lockContacts"]>=[];
  const hp=sheet.hingePlan;
  spec.hingeAxis=hp?.axis;
  spec.hingeSides=hingeSettings?.sides??hp?.sides;
  const offsets=hp && (hingeSettings??{hingeTop:hp.top,hingeBottom:hp.bottom,middle:hp.middle});
  const layout=hp && offsets && stations(spec,hp.count,offsets);
  const saved=hp && offsets && hp.top===offsets.hingeTop && hp.bottom===offsets.hingeBottom&&JSON.stringify(hp.middle)===JSON.stringify(offsets.middle);
  if(layout && hp && saved && hp.levels.length===layout.n)layout.levels=hp.levels;
  const rods:{row:BomRow;material:PriceRecord;kind:"short"|"long"}[]=[];
  const fix=sheet.fixingPlan;
  const override=config?.fixing;
  const anchors=fix?fixings(fix,spec,override===fix.settings?undefined:override,manual):[];
  const seen=new Set<string>();
  const catalog=new Map(records.map(r=>[r.id,r]));
  const overrides=new Map(local.map(item=>[item.id,item]));
  for (const row of sheet.rows) {
    // A purchased assembly has one placement. Its BOM subrows are already inside the model.
    // Controls and door strips have one structural model, including their hardware.
    if (row.depth || row.assemblyRole || seen.has(row.id)) continue;
    seen.add(row.id);
    const fail = (reason:string) => checks.push({row,reason});
    const latest=catalog.get(row.id), custom=overrides.get(row.id);
    const live=latest&&row.fitting ? archivedModel(latest,row.modelVersion,row.fitting)??latest : latest;
    if (!row.modelVersion) { fail("未绑定三维模型"); continue; }
    if (!live) { fail(missingRecord); continue; }
    if (live.modelStatus==="restricted") { fail("当前账号无权查看三维模型"); continue; }
    if (!live.meshUrl) { fail("三维模型文件缺失"); continue; }
    if (live.version!==row.modelVersion || live.modelCode!==row.modelCode || live.code!==row.code) {
      fail("模型版本不一致"); continue;
    }
    const plinth=!!fix?.outfit?.parts.some(p=>p.kind==="base"&&p.windows!==undefined)&&
      [outfitCodes.base,outfitCodes.cover].includes(row.code)&&row.modelVersion===1&&row.code===row.modelCode;
    if (!plinth && live.applicable===false && live===latest && !localRoof(row) && fix?.wallRule?.code!==row.code &&
        !(fix?.liftingRule && [fix.liftingRule.code,fix.liftingRule.plate].includes(row.code))) {
      fail("当前柜型未关联该配件"); continue;
    }
    if (live.applicable!=null && !live.fitting && !row.fitting) { fail("缺少对应的装配规则"); continue; }
    if (custom?.placement) { fail("沿用原工程定位"); continue; }
    const count=row.perUnit;
    if (row.measure!=="piece" || !Number.isInteger(count) || count<1 || count>12) {
      fail(row.measure==="piece"?"单项支持 1–12 件":"按长度计量"); continue;
    }
    const fitting=row.fitting ?? live.fitting;
    const material={...live, fitting, name:aeMountedPartName(row)};
    const kind=fitting?.canopy?undefined:hardware(material);
    if(kind==="crossbar"){
      const group=fix?.crossbars?.parts.filter(p=>p.item===row.id&&p.code===row.code);
      if(!group||group.length!==count){fail("此版本没有对应的面板与支架定位");continue;}
      for(const p of group)mounts.push(crossMount(p,material));
      continue;
    }
    if(kind==="innerDoor"){
      const view=fix?.innerDoor;
      const p=view?.parts.find(p=>p.item===row.id&&p.code===row.code);
      if(spec.model!=="AE-101"||!view||!p){fail("此版本没有内门定位");continue;}
      if(!view.fits||count!==1){fail(view.issues[0]||"请核对内门用量");continue;}
      const ground=core?.fastening?.ground;
      const mount=innerMount(p.kind==="leaf"&&ground?{...p,ground}:p,material,records,s.material);
      mount.issue||=view.issues[0]||"";
      mounts.push(mount);continue;
    }
    if(kind==="interior"){
      const parts=fix?.interior?.parts.filter(p=>p.item===row.id&&p.code===row.code);
      if(!parts||parts.length!==count){fail("此版本没有柜内定位");continue;}
      for(const part of parts)mounts.push(insideMount(part,material));
      continue;
    }
    if(kind==="base"||kind==="cover"||kind==="weld"||kind==="slope"){
      const parts=fix?.outfit?.parts??[];
      const mounted=parts.filter(p=>p.item===row.id && p.kind===kind);
      if((s.model!=="AE-101"&&!(s.model==="AE-202"&&(kind==="weld"||plinth))) || mounted.length!==count){
        fail(fix?.issues[0]||"缺少对应的装配规则，请核对外装定位");continue;
      }
      const invalid=mounted.find(p=>p.invalid);
      if(invalid){fail(invalid.issue||"外装件尺寸不适用");continue;}
      for(const p of mounted){
        const base=parts.find(b=>b.kind==="base");
        const z=p.face==="top"?s.height+p.height/2-(p.roofSeat?.drop??0):-(base?.height??0)/2-(p.baseDrop??0);
        const center=p.left===undefined?s.width/2:p.left+p.width/2;
        const m=fixture(material,p.index,kind,spec.hinge,center,z,[p.width,p.height,p.depth],p.issue);
        m.outfit=p;m.baseHeight=base?.height;m.wrap=fix?.wrap;
        mounts.push(m);
      }
      continue;
    }
    if(kind==="wall" || kind==="plate" || kind==="ring"&&fix){
      const plate=kind==="plate",wall=kind==="wall";
      const points=anchors.filter(a=>plate?a.kind==="ring":a.item===row.id);
      if(points.length!==count)fail(plate?"请核对吊环及加强板数量":fix?"请核对安装件数量":"此版本没有安装定位");
      for(const at of points.slice(0,count)){
        const tall=material.code===wallCodes[1];
        const size:Size=wall?(at.wallSeat && fix?.wallRule ? fix.wallRule.size as Size : [54,tall?59:53,tall?47:19]):plate?[50,50,2]:[51.66,75,23.6];
        const issue=at.issue||(wall&&!tall&&at.diameter>9?"孔径超过挂耳孔":"");
        const m=fixture(material,at.index,kind,spec.hinge,at.x,at.z,size,issue);
        m.fix=at;m.topGauge=fix?.top??spec.frameGauge;
        mounts.push(m);
      }
      continue;
    }
    if (config && spec.model==="AE-202" && kind==="seal") {
      if (count!==2) { fail("请核对上下密封件用量"); continue; }
      const issue=sealIssue(spec.width,spec.height,spec.depth,config);
      const slots=core&&seats(spec,config);
      for (const i of [0,1]) {
        const z=i ? config.sealBottom+config.sealHeight/2 : spec.height-config.sealTop-config.sealHeight/2;
        const m=fixture(material,i,"seal","right",spec.width/2+config.sealX,z,
          [config.sealWidth,config.sealHeight,config.sealThickness],issue||slots?.[i].issue||"");
        m.sealDepth=config.sealDepth+config.sealThickness/2;
        mounts.push(m);
      }
      continue;
    }
    if (layout && hp && (kind==="hinge" || kind==="tube")) {
      const dual=spec.model==="AE-202",width=panelSize(spec).width;
      const ax=axisOf(spec);
      if (kind==="tube" && hp.tubeCount>hp.count) { fail("采购管超过铰链数量");continue; }
      const problem=layout.issue||(saved?hp.issue:"")||(hp.tubeCount>hp.count?"采购管超过铰链数量":"");
      for(let i=0;i<count;i++){
        const rank=dual?Math.floor(i/2):i;
        const hand=dual ? i%2?"right":"left" : spec.hinge;
        const y=layout.levels[rank];
        if(y===undefined){fail("请核对铰链规格");break;}
        const tube=kind==="tube",x=tube?ax-2.5:ax;
        const m=fixture(material,i,kind,hand,hand==="left"?x:(tube?width:spec.width)-x,
          y-(tube?3:0),tube?[10.8,25,9.5]:[15,60,40.125],problem);
        m.rank=rank;m.joint=hp.joint;m.tubeLength=i<hp.tubeCount?25:hp.joint?.length??21.2;
        m.end=rank===0?"hingeBottom":rank===layout.n-1?"hingeTop":undefined;
        mounts.push(m);
      }
      continue;
    }
    if(kind==="tube"){ fail("该版未关联铰链管");continue; }
    if (kind==="hinge" || kind==="ring") {
      mounts.push(...onBody(spec,material,count,kind)); continue;
    }
    if (kind==="short" || kind==="long") {
      if (count!==1) fail("请核对锁杆数量");
      else rods.push({row,material,kind});
      continue;
    }
    const rule=fitting && baseRule(spec,fitting.rules,0);
    if (!rule || !fitting?.size) { fail("待设置安装规则"); continue; }
    if (!eligible(rule,spec)) { fail(rule.enabled?"超出适用范围":"规则已停用"); continue; }
    const adjusted=custom?.version===row.modelVersion ? custom.fitOverrides : undefined;
    const use=adjusted?.[ruleKey(spec,adjusted)];
    for (let i=0;i<count;i++) {
      const frozen=sheet.linkage?.drive;
      const id=trialId(row.id,i);
      const archived=sheet.lockPlan?.find(g=>g.id===id);
      const point=fitting.template==="box"?core?.fastening?.boxes.find(b=>b.option.id===row.id&&
        b.option.index===i&&b.option.version===row.modelVersion):undefined;
      const moving=point&&override?.structure?.fastening?.boxes.find(o=>o.id===row.id&&o.index===i&&o.version===row.modelVersion);
      // Apply the live datum only to automatic pairs. A user offset can equal a former default.
      const pair=row.code==="30102000002"&&count===2;
      const linked=pair&&spec.model==="AE-202"&&!archivedPanel?(core?.lockBraceRule??sheet.lockBraceRule)?.double.MS813:undefined;
      const datum=linked??lockDatum(spec,"MS813");
      const chosen=moving?.rule??point?.option.rule??(fitting.template==="lock" ? lockRules?.[id]?.rule : undefined) ?? archived?.rule ?? use?.[i] ??
        (frozen?.id===row.id ? frozen.rule : undefined) ??
        (pair?{...rule,face:"right" as const,vertical:i?"bottom" as const:"top" as const,
          x:linked?.edge??rule.x,y:i?datum.end:upperEnd(datum)}:baseRule(spec,fitting.rules,i)!);
      const big=material.modelCode.startsWith("JN-MS821-") && fitting.template==="lock";
      const m=pose(spec,material,fitting.size,chosen,i);
      // Keep the old seam latch on archived projects without a frame datum.
      if(archived?.frame)m.lockFrame=archived.frame;
      else if(!archived&&spec.model==="AE-202"&&count===2&&kindOf(m)==="MS813")m.lockFrame=i?"bottom":"top";
      if(point)m.fastening=point.option;
      if(point?.issue)m.issue=point.issue;
      if (big && config) {
        const g=panelSize(spec);
        m.y=mm(m.y+config.lift);
        m.x=mm(m.x);
        m.issue=chosen.side==="inside"&&m.size[2]>spec.depth?"柜体空间不足":
          m.x<m.w/2 || m.x>g.width-m.w/2 || m.y<m.h/2 || m.y>g.height-m.h/2?"超出门板边界":"";
        m.lift=config.lift;
      }
      if (kindOf(m)&&archived?.rule&&archivedPanel) {
        m.x=archived.x;m.y=archived.y;
      }
      if (!eligible(chosen,spec)) m.issue="工程定位不适用";
      if (kindOf(m) && sheet.lockPlan&&!row.mountEdition?.sites?.[i]) {
        m.issue ||= lockFit(m,spec,config).issue;
        // A plate conflict must not hide otherwise valid upper/lower rods.
        const pattern=lockPattern(m,spec);
        for(const other of manual){
          const cut=pattern.find(h=>touches(h,other)&&!sameOpening(h,other,1e-5));
          if(!cut||sheet.holeFindings?.some(f=>f.code==="lock"&&f.point===other.id&&f.target===m.id))continue;
          lockContacts.push({point:other.id,face:other.face,target:m.id,u:cut.u,v:cut.v,text:m.material.name+" 与孔位 "+other.id+" 重叠"});
        }
      }
      mounts.push(m);
    }
  }
  const locks=mounts.filter(m=>m.profile==="lock" && m.material.modelCode.startsWith("JN-MS821-"));
  for (const {row,material,kind} of rods) {
    if (locks.length!==1 || locks[0].issue || locks[0].rotation%2) {
      checks.push({row,reason:"需一把竖装 MS821"}); continue;
    }
    const lock=locks[0], dir=(kind==="short")!==(config?.reverse??reverse) ? 1 : -1;
    const {width,height}=panelSize(spec);
    const shaft=mm(lock.y+(lock.rotation===2 ? station : -station));
    // History without a linkage snapshot keeps its original full-size geometry.
    const rod=config && rodSize(row.code,shaft,height,config);
    if (rod?.issue && rod.issue!=="超出门板") { checks.push({row,reason:rod.issue}); continue; }
    const length=rod?.length??rodProfile(row.code).stock;
    const m=rodFixture(material,kind,lock,shaft,length,dir);
    const excess=Math.max(0,length/2-m.y,m.y+length/2-height);
    m.issue=excess>.001 ? "超出门板 "+Number(excess.toFixed(1))+" mm" :
      lock.x<rodHalfSpan || lock.x>width-rodHalfSpan || spec.depth<40 ? "门内空间不足" : "";
    m.rod=rod;
    const guide=(core?.lockBraceRule??sheet.lockBraceRule)?.guide;
    if(guide&&rod){
      const end=guide.end+guide.length/2;
      m.guide={id:"guide/"+m.id,owner:m.material.id,rule:guide,axis:guide.axis[row.code as keyof typeof guide.axis],
        x:lock.hand==="right"?guide.edge:width-guide.edge,y:dir===1?height-end:end};
    }
    mounts.push(m);
  }
  // The server resolves anchor-dependent moves before planning the drive and cuts.
  // Only the remaining local rotations and free poses belong on the final mesh.
  const editions=new Map(sheet.rows.filter(r=>!r.depth&&r.mountEdition).map(r=>[r.id,r.mountEdition!]));
  for(const m of mounts){
    const edition=editions.get(m.material.id);
    if(!edition)continue;
    m.editionNumber=edition.number;
    const a=edition.moves[m.index];
    if(!a||edition.native||m.hardware==="hinge"||m.hardware==="tube"||m.inner||m.hardware==="seal")continue;
    if(m.fix||m.interior||m.crossbar){
      if(a[3]||a[4]||a[5])m.editionPose=[0,0,0,a[3],a[4],a[5]];
    }else m.editionPose=a;
  }
  // A versioned window is local to its base. The cover turns and translates
  // about that base's centre, not about the cover's own bounding box.
  for(const m of mounts)if(m.outfit?.parent){
    const host=mounts.find(x=>x.material.id===m.outfit!.parent&&x.outfit?.kind==="base");
    if(host)m.editionPose=host.editionPose;
    else m.issue="缺少对应的底座";
  }
  resolveParents(spec,mounts,sheet.rows,checks);
  const movingId=sheet.rows.find(r=>r.mountEdition?.inTransit)?.id;
  const seated=movingId?mounts.filter(m=>m.material.id!==movingId):mounts;
  checkDoorClearance(seated,spec);
  const moving=seated.filter(m=>m.pose||(!fixedToBody(m)&&m.hardware!=="tube"));
  for (const m of moving) {
    const other=moving.find(p=>!(p.direction && m.direction) && overlaps(m,p));
    if (!m.issue && other) m.issue="与"+other.material.name+"重叠";
  }
  return {spec,mounts,checks,lockContacts,hasRods:!!rods.length};
}
