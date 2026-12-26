import {setBraces} from "./assembly-relations";
import {defaultSettings,hands,liftAvailable,liftRule,presetLift,controlId,stayEnds,setStayEnd,type Leaf,type StayEnd} from "./control-layout";
import {getSpec} from "./fitting-layout";
import {trialFixings} from "./fixing-layout";
import {tubeId} from "./assembly-structure";
import type {TubeLength,HingePlan,HingeSettings} from "./hinge-layout";
import type {CabinetDraft, CabinetPart} from "./engineering-api";
import type {Sheet} from "./bom-data";
import type {PriceRecord} from "./price-library-api";
import type {CabinetEntry} from "./cabinet-selection";
import {editRow, isLock, lockMode, lockPatch, lockSet, rootsOf} from "./assembly-choices";
import {lockOptions,type LockOption} from "./assembly-locks";
import {hardware} from "./assembly-layout";
import {eyeCode} from "./fixing-layout";
import {trialCode} from "./door-lock-policy";
import {isRoof} from "./outfit-layout";

const hinge="30209000001", tube="30209000002", seal="30215000004";
const small="30102000002", large="30104000002";
export type LiftSide="both"|"left"|"right";
export function liftIds(draft:CabinetDraft,side:LiftSide){
  return hands(getSpec(draft)).flatMap((hand,index)=>side==="both"||hand===side?["control/lift/"+index]:[]);
}
export function pickedLifter(sheet?:Sheet):CabinetPart|undefined{
  const r=sheet?.liftRule,leaves=sheet?.structurePlan?.controls?.config.leaves;
  const ids=leaves?.flatMap((v,i)=>v.lift&&v.liftR1?["control/lift/"+i]:[]);
  if(!r||!ids?.length)return;
  return {id:ids[0],name:r.name,kind:"auxiliary",origin:"engineering",state:"placeable",
    code:r.code,perUnit:ids.length,unit:"件",specification:r.width+" × "+r.height+" mm",version:r.modelVersion,partId:null,note:""};
}
export const stayId="control/stop/0";
const ends:StayEnd[]=["top","bottom"];
export function stayPositions(dual:boolean){
  return Array.from({length:dual?2:1},(_,index)=>ends.map(end=>({
    index,end,id:controlId({item:"stop",index,end}),
    label:(dual?(index?"左门":"右门"):"")+(end==="top"?"上":"下")
  }))).flat();
}
export function stayIds(leaves:readonly Leaf[]=[]){
  return leaves.flatMap((l,index)=>l.stopR1?stayEnds(l).map(end=>controlId({item:"stop",index,end})):[]);
}
export function pickedStay(sheet?:Sheet):CabinetPart|undefined{
  const r=sheet?.stayRule,leaves=sheet?.structurePlan?.controls?.config.leaves;
  const ids=stayIds(leaves),count=ids.length;
  if(!r||!count)return;
  return {id:ids[0],name:"门限位器",kind:"auxiliary",origin:"engineering",state:"placeable",
    code:r.code,perUnit:count,unit:"套",specification:r.angle+"°",version:r.modelVersion,partId:null,note:""};
}
export function pickedJoint(hp?:HingePlan):CabinetPart|undefined{
  const joint=hp?.joint;
  if(!hp||!joint?.manual)return;
  return {id:tubeId,name:"动铰链管 · "+joint.length+" mm",kind:"auxiliary",origin:"engineering",state:"placeable",
    code:joint.length===25?tube:"AE-焊接管",perUnit:hp.count,unit:"根",specification:joint.length+" mm",
    version:joint.rule.revision,partId:null,note:""};
}
export function purchaseLimits(p:PriceRecord, sheet:Sheet) {
  const dual=sheet.spec.model==="AE-202";
  if(sheet.liftRule?.code===p.code){
    const n=sheet.liftRule.perLeaf*(dual?2:1);
    return {min:n,max:n,step:1};
  }
  if(sheet.stayRule?.code===p.code){
    const n=sheet.stayRule.perLeaf*(dual?2:1);
    return {min:n,max:n,step:1};
  }
  if(sheet.liftingRule?.code===p.code)return {min:sheet.liftingRule.quantity,step:1,max:sheet.liftingRule.quantity};
  if(p.code===tube&&sheet.hingePlan?.joint)return {min:sheet.hingePlan.count,max:sheet.hingePlan.count,step:1};
  if(p.code===hinge)return {min:dual?4:2,step:dual?2:1,max:12};
  if(dual&&p.code===small)return {min:2,step:1,max:2};
  if(p.code===seal)return {min:2,step:1,max:2};
  const max = p.code===tube?Math.min(12,sheet.hingePlan?.count??0):
    p.code===small||p.code===eyeCode?2:p.code===large||lockSet(p.code)?1:12;
  return {min:1,step:1,max};
}

// Read the resolved project BOM: standard parts and followers are not manual draft rows.
export function purchaseEntries(entries:CabinetEntry[],sheet:Sheet,d:CabinetDraft,replacing?:string){
  const roots=rootsOf(sheet);
  const byId=new Map(roots.map(r=>[r.id,r]));
  const lock=roots.find(r=>isLock(r.code)||trialCode(r.code));
  const roof=roots.find(r=>isRoof(r.code));
  const target=replacing?byId.get(replacing):undefined;
  const variants=lockOptions(sheet,entries.map(e=>e.p));
  const explicitLock=!["none","stock"].includes(lockMode(sheet));
  for(const e of entries){
    const {p}=e, row=byId.get(p.id), kind=hardware(p);
    if(p.code===liftRule.code){
      const r=sheet.liftRule,old=pickedLifter(sheet);
      e.category="门提升器";
      e.caption+=" 门提升器 TS015 "+p.code;
      if(replacing){
        e.state="不适用";e.reason="门提升器需按门扇单独选配。";
      }else if(!r||r.code!==p.code||p.modelCode!==p.code||p.version!==r.modelVersion||!p.meshUrl||!sheet.structurePlan){
        e.state="待配置";e.reason="请核对门提升器的模型与装配规则版本。";
      }else if(!r.specialOrder&&!liftAvailable(getSpec(d),r)){
        e.state="尺寸不符";e.reason="柜宽 ≥ "+r.minWidth+" mm 或柜高 ≥ "+r.minHeight+" mm 时可选。";
        e.hint=e.reason;
      }else{
        e.lifter=r;e.state=old?"已装配":"可试装";e.hint=(liftAvailable(getSpec(d),r)?"":"特殊订单 · ")+"每扇 "+r.perLeaf+" 件 · 门板内侧";
        e.reason=r.review.join("、")+"待核。";
        if(old){e.installed={perUnit:old.perUnit,unit:old.unit,version:old.version};e.origin="手动选配";}
      }
      continue;
    }
    const stay=sheet.stayRule;
    if(stay&&p.code===stay.code&&p.modelCode===p.code&&p.version===stay.modelVersion&&p.meshUrl&&!replacing&&sheet.structurePlan){
      const old=pickedStay(sheet);
      e.stay=stay;e.state=old?"已装配":"可试装";e.category="门限位器";e.caption+=" 门限位器 2519.000";
      e.hint="每扇上下各 1 套 · "+stay.angle+"°";
      e.reason="上下框距铰链侧 "+stay.side+" mm，固定孔位、锁止配合待核。";
      if(!old&&sheet.fixingPlan?.innerDoor){e.state="互斥";e.reason="请先移除内门组件，再选配门限位器。";e.hint="与内门互斥";delete e.stay;}
      if(old){e.installed={perUnit:old.perUnit,unit:"套",version:p.version};e.origin="手动选配";}
      continue;
    }
    const rod=kind==="short"||kind==="long";
    if(row){
      e.row=row;
      e.installed={perUnit:row.perUnit,version:row.modelVersion??null,unit:row.unit};
      e.state="已装配";
      const changed=d.assemblyOptions?.actions?.some(a=>a.id===p.id||a.target===p.id);
      e.origin=rod||row.lockFollower?"随锁配套":isLock(p.code)&&explicitLock?"门板选配":
        changed||d.parts.some(i=>i.id===p.id)?"手动选配":row.standard?"柜型标配":row.source;
      if(row.modelVersion!==p.version){
        e.reason="本柜保留已装版本，预览为库内当前模型。请点「定位」查看实际装配。";
      }else if(rod){
        e.reason="锁杆随 MS821 大锁配套，长度和位置随锁轴计算。请从门锁更换型号。";
        e.required=large;
      }else if(p.code===seal)e.reason="双开门上下中缝各 1 件，用量随柜型确定。";
      else if(p.code===hinge)e.reason=sheet.spec.model==="AE-202"?"左右门铰链数量须相等，每扇至少 2 件。":"每扇门至少 2 件铰链。";
      else if(isLock(p.code))e.reason=p.code===small?(sheet.spec.model==="AE-202"?
        "右门双锁分别锁住上、下框。":"可用单锁或上下双锁，更换门锁时重新核对孔位。"):"上、下锁杆随大锁装配。";
      else if(p.code===tube)e.reason="每个铰链最多配 1 件，本柜上限 "+sheet.hingePlan?.count+" 件。";
      else if(p.code===eyeCode)e.reason=e.lift?"吊环与加强板各 "+e.lift.quantity+" 件，孔位、螺母及承载能力待核。":"吊环加强板随用量变化。";
      else e.reason="已计入本柜清单，无需重复添加。";
      continue;
    }
    const hp=sheet.hingePlan;
    if(p.code===tube&&hp?.joint&&(!replacing||replacing===tubeId)&&p.version===1&&p.selectable){
      e.joint=hp.joint;e.state="可试装";
      e.caption+=" 动铰链 铰链管 静铰链 插销 21.2 25";
      e.hint="随静铰链 · "+hp.count+" 套";
      e.reason="按铰链位置整组换管，插销随装。";
      continue;
    }
    if(e.state==="待配置"&&!p.meshUrl&&!p.targets?.length)e.reason="尚未指定适用柜型，也没有可用的三维模型。";
    if(e.state!=="可试装")continue;
    if(target && (isLock(target.code)||trialCode(target.code))!==(isLock(p.code)||trialCode(p.code))){
      e.state="不适用";
      e.reason="门锁使用独立换型规则，请先取消当前更换再选此项。";
    }else if(rod){
      e.state="随件配套";
      e.required=large;
      e.reason="由 MS821 大锁带入上、下锁杆，不能单独添加。";
    }else if(p.fitting?.trialLock){
      e.swap=!!lock||explicitLock;
      e.hint=lock?"替换 "+lock.name:"门锁定位";
      e.reason="仅试装定位，移出原锁及配套锁杆，不生成门板孔。";
    }else if(isLock(p.code)){
      if(!sheet.structurePlan || !variants.some(v=>v.article?.id===p.id)){
        e.state="待配置";
        e.reason="未匹配本柜的门锁型号、配置或安装位置，请核对整柜门锁设置。";
      }else{
        e.swap=!!lock||explicitLock;
        e.hint=lock?"替换 "+lock.name:explicitLock?"替换门板图纸锁":"按门板设置选锁";
        e.reason=(lock?"换装将替换 "+lock.name+"。":"")+(p.code===large?"大锁随装上、下锁杆。":
          sheet.spec.model==="AE-202"?"右门双锁分别锁住上、下框。":"可选单锁或上下双锁。");
      }
    }else if(p.code===tube){
      if(hp?.joint){
        e.state="不适用";e.reason="请从铰链联动设置调整管长。";
      }else if(!sheet.hingePlan?.count||target?.code===hinge){
        e.state="缺少配套";e.reason="需要先装配铰链，再选择 25 mm 铰链管。";e.required=hinge;
      }else{
        e.hint="本柜最多 "+sheet.hingePlan.count+" 件";
        e.reason="每个铰链最多配 1 件，本柜上限 "+sheet.hingePlan.count+" 件。";
      }
    }else if(p.code===eyeCode && roof){
      if(d.parts.some(i=>i.id===roof.id)&&!target){
        e.swap=true;
        e.hint="替换 "+roof.name;
        e.reason="吊环与防雨顶互斥。换装后移出本柜防雨顶，随装吊环加强板。";
      }else{
        e.state="互斥";e.reason="本柜上方已有防雨顶，请先在整柜确认顶部换装。";
      }
    }
  }
  return entries;
}

export function trialLockPatch(d:CabinetDraft,sheet:Sheet,p:PriceRecord){
  const patch=lockPatch(sheet,d,"stock");
  const item:CabinetPart={id:p.id,kind:"auxiliary",code:p.code,name:p.name,version:p.version,unit:p.unit,
    specification:p.specification,perUnit:1,origin:"engineering",state:"draft",partId:null,note:""};
  return {...patch,parts:[...patch.parts!,item]};
}

export function lockVariantPatch(d:CabinetDraft,sheet:Sheet,variant:LockOption){
  if(variant.kind==="trial")return variant.article&&trialLockPatch(d,sheet,variant.article);
  return lockPatch(sheet,d,variant.kind,variant.count,undefined,variant.article);
}

export function purchasePatch(d:CabinetDraft,sheet:Sheet,entry:CabinetEntry,quantity:number,replaceId?:string,length:TubeLength|"auto"=25,liftSide:LiftSide="both",stayPoints?:string[]):Partial<CabinetDraft>{
  const {p,row}=entry;
  const {min,max,step}=purchaseLimits(p,sheet);
  if(p.code===liftRule.code){
    const r=sheet.liftRule,fix=d.fixingSettings??trialFixings(),core=fix.structure??sheet.structurePlan?.config;
    const spec=getSpec(d),ids=liftIds(d,liftSide);
    if(!core||!r||entry.lifter?.revision!==r.revision||r.code!==p.code||p.version!==r.modelVersion||p.modelCode!==p.code||
       !p.meshUrl||replaceId||row||!ids.length||quantity!==ids.length||(!r.specialOrder&&!liftAvailable(spec,r)))
      throw Error("请重新核对 TS015 门提升器的型号、适用尺寸和安装门扇。");
    const cfg=core.controls??defaultSettings(spec);
    return {fixingSettings:{...fix,structure:{...core,controls:{...cfg,approved:undefined,
      leaves:cfg.leaves.map((l,i)=>presetLift(l,ids.includes("control/lift/"+i),r))}}}};
  }
  if(entry.stay){
    const r=sheet.stayRule;
    const fix=sheet.structurePlan?.panels?.config.braceDisabled?setBraces(d,sheet,true).fixingSettings:d.fixingSettings??trialFixings();
    const core=fix.structure??sheet.structurePlan?.config;
    const positions=stayPositions(d.model==="AE-202");
    const points=positions.filter(pos=>!stayPoints||stayPoints.includes(pos.id));
    if(!core||!r||entry.stay.revision!==r.revision||p.code!==r.code||r.modelVersion!==p.version||replaceId||row||
       !quantity||quantity!==points.length||stayPoints&&quantity!==stayPoints.length)
      throw Error("请重新选择 2519.000 门限位器及安装位置。");
    const cfg=core.controls??defaultSettings(getSpec(d));
    const leaves=cfg.leaves.map((l,i)=>ends.reduce((leaf,end)=>
      setStayEnd(leaf,end,points.some(pos=>pos.index===i&&pos.end===end),r),l));
    return {fixingSettings:{...fix,structure:{...core,controls:{...cfg,approved:undefined,leaves}}}};
  }
  if(p.kind!=="auxiliary"||(!row&&entry.state!=="可试装")||!Number.isInteger(quantity)||
    quantity<min||quantity>max||quantity%step!==0)throw Error("请核对采购件型号、适用范围和每台用量。");
  const hp=sheet.hingePlan;
  if(p.code===tube&&hp?.joint){
    if(row||!entry.joint||replaceId&&replaceId!==tubeId)throw Error("铰链管请随静铰链调整。");
    const hingeSettings:HingeSettings={hingeTop:hp.top,hingeBottom:hp.bottom,sides:hp.sides,middle:hp.middle,...d.hingeSettings};
    delete hingeSettings.confirmed;
    if(length==="auto")delete hingeSettings.tubeLength;
    else hingeSettings.tubeLength=length;
    return {hingeSettings};
  }
  if(isLock(p.code)){
    if(!sheet.structurePlan)throw Error("请先核对门板装配设置。");
    return lockPatch(sheet,d,p.code===small?"MS813":"MS821",quantity,undefined,p);
  }
  if(row)return editRow(d,row,{type:"quantity",id:row.id,qty:quantity});
  if(p.fitting?.trialLock)return trialLockPatch(d,sheet,p);
  const item:CabinetPart={id:p.id,kind:p.kind,code:p.code,name:p.name,version:p.version,unit:p.unit,
    specification:p.specification,perUnit:quantity,origin:"engineering",state:"draft",partId:null,note:""};
  if(replaceId&&!d.parts.some(i=>i.id===replaceId&&i.kind==="auxiliary"))
    throw Error("原采购件已变化，请重新打开选料。");
  const parts=d.parts.filter(i=>!(p.code===eyeCode&&entry.swap&&isRoof(i.code)));
  return {parts:replaceId?parts.map(i=>i.id===replaceId?item:i):[...parts,item]};
}
