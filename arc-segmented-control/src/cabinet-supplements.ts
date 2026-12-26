import {lockSet,rootsOf} from "./assembly-choices";
import {automaticChild} from "./assembly-relations";
import {isStructure,stripId} from "./assembly-structure";
import {isBottomId} from "./cabinet-entry-standard";
import {pickedStrip} from "./door-strip";
import {trialId} from "./fitting-layout";
import {eyeCode,plateCode,wallCodes} from "./fixing-layout";
import {inner,innerCodes} from "./inner-door-layout";
import {kit,rails} from "./interior-layout";
import {isRoof,outfitCodes} from "./outfit-layout";
import profile from "./ae-linkage.json" with {type:"json"};
import type {Sheet} from "./bom-data";
import type {CabinetEntry} from "./cabinet-selection";
import type {CabinetPart} from "./engineering-api";

export type Supplement={id:string;name:string;code:string;search?:string;target?:string;count?:number;
  unit?:string;reason?:string;entry?:CabinetEntry;part?:CabinetPart};
export const family=(o:Supplement)=>/资料盒/.test(o.name)?"资料盒":o.entry?.bottom?"底盖板":
  rails[o.code]?"扩展轨":wallCodes.includes(o.code)?"壁挂件":isRoof(o.code)?"防雨顶":"";

function priority(o:Supplement){
  if(o.code===outfitCodes.weld||o.code===outfitCodes.base)return 1;
  if(isRoof(o.code))return 2;
  if(o.code===eyeCode)return 3;
  if(o.id===stripId)return 4;
  if(family(o)==="资料盒")return 5;
  if(o.entry?.lifter)return 6;
  if(o.entry?.category==="门限位器")return 7;
  return 8;
}

type Input={sheet?:Sheet;items:CabinetPart[];extras:(CabinetPart|undefined)[];model?:string};

// Use the same eligibility boundary for the frozen plan, the draft and the
// catalogue. A later catalogue entry must not reintroduce a removed stock slot.
export function supplementsFor({sheet,items,extras,model}:Input,entries:CabinetEntry[]){
  const rows=new Map<string,Supplement>();
  const roots=sheet?rootsOf(sheet):[];
  const excluded=new Set(sheet?.stockChoices?.map(r=>r.id));
  // A material can be both a child of a kit and a separately added root.
  // Suppress draft aliases of the child only when it has no such root.
  const rootIds=new Set(roots.map(r=>r.id));
  for(const r of sheet?.rows??[]){
    if(r.depth&&!rootIds.has(r.id))excluded.add(r.id);
  }
  for(const r of roots){
    if(r.standard||r.source==="替换"||automaticChild(r))excluded.add(r.id);
  }
  for(const e of entries){
    if(e.recovery||e.joint||e.plate||e.brace||e.foam||e.state==="已标配"||e.origin==="柜型标配"||
       e.row&&(e.row.standard||automaticChild(e.row)))excluded.add(e.p.id);
  }
  const controls=sheet?.structurePlan?.controls;
  const windows=sheet?.fixingPlan?.settings.outfit?.windows;
  // A conditional default may be absent from draft.parts. Only active rows
  // participate in conflicts, not the stock choices offered for restoration.
  const installed=[...items,...roots];
  const hasRoof=installed.some(p=>isRoof(p.code)),hasEye=installed.some(p=>p.code===eyeCode);
  const hasBase=installed.some(p=>p.code===outfitCodes.base);
  const eyeInList=roots.some(p=>p.code===eyeCode && excluded.has(p.id));
  const dual=(model??sheet?.spec.model)==="AE-202";
  const flat=profile.flatEntryRule.code;
  const order=new Map(entries.map((e,i)=>[e.p.id,i]));
  const add=(o:Supplement)=>{
    const {id,code}=o;
    if(excluded.has(id)||id==="foam"||isStructure(id)&&id!==stripId||lockSet(code)||
       code===plateCode||code===profile.controlMaterials.bracket||
       innerCodes.includes(code)&&code!==inner.codes.leaf)return;
    // Old cabinets may still take a loose 25 mm tube. A joint's tube length
    // and the lock model are adjustments to stock, made from the assembly list.
    if(code===profile.hingeJointRule.tubeCode&&sheet?.hingePlan?.joint)return;
    // The direct cover toggle clears the complete group. Never use it to
    // discard covers owned by a manual opening, including a mixed group.
    if(code===outfitCodes.cover&&windows?.some(w=>w.automatic))return;
    if(o.count!=null&&rails[code]){
      const installed=sheet?.fixingPlan?.interior?.parts.filter(p=>p.item===id);
      if(installed?.some(p=>p.linked)){
        const independent=installed.filter(p=>!p.linked).length;
        if(!independent)return;
        o={...o,count:independent};
      }
    }
    rows.set(id,o);
  };
  // Archived projects have no live price picker. Preserve independent choices
  // from their frozen plan without listing generated supports.
  if(controls){
    const {light,leaves}=controls.config;
    if(!entries.some(e=>e.control?.item==="sensor"))leaves.forEach((q,index)=>{
      if(!q.sensor)return;
      const id="control/sensor/"+index;
      add({id,target:id,code:profile.controlMaterials.sensor,count:1,
        name:"行程开关"+(leaves.length===1?"":index?" · 左":" · 右")});
    });
    if(light.enabled&&!entries.some(e=>e.control?.item==="light"))
      add({id:"control/light/0",target:"control/light/0",code:profile.controlMaterials.lamp,
        name:light.original?"照明灯":"短灯（示意）",count:1});
  }
  const strip=pickedStrip(sheet?.structurePlan);
  if(strip)add({id:stripId,code:strip.code,name:strip.name,target:stripId,count:strip.perUnit,unit:strip.unit});
  for(const r of roots){
    add({id:r.id,code:r.code,name:r.name,target:r.fitting?trialId(r.id,0):"row/"+r.id,count:r.perUnit,unit:r.unit});
  }
  const extrasById=extras.filter((p):p is CabinetPart=>!!p);
  for(const p of [...items,...extrasById]){
    if(rows.has(p.id))continue;
    const target=p.id.startsWith("control/")?p.id:isBottomId(p.id)?"entry":undefined;
    add({id:p.id,code:p.code,name:p.name,count:p.perUnit,unit:p.unit,target,part:p});
  }
  for(const e of entries){
    const p=e.p,a=e.installed;
    if(!a&&p.code===kit.lamp&&controls?.config.light.enabled&&controls.config.light.mount==="weld"&&!controls.support?.reuse)continue;
    if(p.kind!=="accessory"&&p.kind!=="auxiliary")continue;
    const spaceOnly=p.code===inner.codes.leaf&&dual;
    if(!a&&!spaceOnly&&!["可试装","互斥","缺少配套","尺寸不符"].includes(e.state))continue;
    const reason=a?undefined:spaceOnly?"双开门仅可核对内门安装空间":
      p.code===eyeCode&&hasRoof?"与防雨顶互斥，请先取消防雨顶":
      isRoof(p.code)&&hasEye?(eyeInList?"与吊环互斥，请先在装配清单取消吊环":"与吊环互斥，请先取消吊环"):
      e.state==="互斥"&&p.code===inner.codes.leaf?"与门限位器互斥，请先取消门限位器":
      e.state==="互斥"&&p.code===sheet?.stayRule?.code?"与内门互斥，请先取消内门板":
      dual&&p.code===outfitCodes.base&&sheet?.structurePlan?.entry?.standard?.code===flat?"双开门装底座需先取消普通底盖板":
      dual&&hasBase&&p.code===flat?"双开门带底座，普通底盖板仅可校核空间":
      p.code===outfitCodes.cover&&!hasBase?"请先选配底座焊接总成":
      e.state!=="可试装"?e.reason:undefined;
    const existing=(e.stay||e.lifter)&&a?extrasById.find(x=>x.id.startsWith(e.stay?"control/stop/":"control/lift/")):undefined;
    const id=existing?.id??p.id;
    const target=e.control?.ids[0]??existing?.id??(e.bottom?"entry":e.strip?p.id:trialId(p.id,0));
    const name=e.control?(e.control.item==="light"?"照明灯":"行程开关"):e.category==="门限位器"?"门限位器 2519.000":e.wall?.part.name??existing?.name??p.name;
    add({id,reason,name,code:p.code,search:[e.category,p.name,p.specification].filter(Boolean).join(" "),
      target:a?target:undefined,count:a?.perUnit,unit:rows.get(id)?.unit??a?.unit,entry:e});
  }
  return [...rows.values()].sort((a,b)=>priority(a)-priority(b)||(order.get(a.id)??0)-(order.get(b.id)??0));
}
