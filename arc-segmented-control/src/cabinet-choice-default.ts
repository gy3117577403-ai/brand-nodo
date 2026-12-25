import type {CabinetDraft} from "./engineering-api";
import type {CabinetEntry} from "./cabinet-selection";
import type {Directory} from "./mount-directory-data";
import type {Sheet} from "./bom-data";
import type {Face} from "./interior-layout";
import type {PriceRecord} from "./price-library-api";
import {stayPositions,type LiftSide} from "./purchase-selection";
import {innerDefault,innerStandard} from "./inner-door-layout";
import {trialFixings,type Fixing} from "./fixing-layout";
import {editPlate} from "./cabinet-plate";
import {standard} from "./mount-layout";

// Only seed a new selection. Existing projects, per-copy overrides and technical
// approvals are independent from future selections in the material library.
export function withPreference(e:CabinetEntry,registry:Directory|undefined,scope:string,records:PriceRecord[]){
  const id=e.strip||e.plate?records.find(p=>p.code===(e.strip?.rule.code??registry?.studRule?.host))?.id:e.p.id;
  const record=id&&registry?.adaptations?.[id];
  const q=record&&record.scopes.includes(scope)&&record.quick?.[scope];
  if(!q||e.installed&&!e.plate||q.base===q.value)return e;
  if(e.strip&&q.kind==="strip")e.strip={...e.strip,rows:e.strip.rows.map(()=>[Number(q.value)])};
  if(q.kind==="cover")e.reason="随开口安装，优先"+q.options?.find(o=>o.value===q.value)?.label+"。";
  e.preference=q;
  return e;
}

export function seedChoice(e:CabinetEntry,d:CabinetDraft,sheet?:Sheet){
  const q=e.preference;
  const liftSide:LiftSide=q?.kind==="lift"&&q.value==="left"?"left":q?.kind==="lift"&&q.value==="right"?"right":"both";
  const ends=q?.kind==="stay"?String(q.value).split(":"):["both"];
  const stayPoints=e.stay?stayPositions(d.model==="AE-202")
    .filter(p=>{const pos=ends[p.index]??ends[0];return pos==="both"||pos===p.end;}).map(p=>p.id):undefined;
  const wallDirection=e.wall?((q?.kind==="wall"?q.value:e.wall.rule.defaultDirection)==="horizontal"?
    "horizontal" as const:"vertical" as const):undefined;
  const jointTube=e.joint?(q?.kind==="tube"&&q.value==="21.2"&&!e.joint.manual?21.2 as const:e.joint.length):undefined;
  let postDraft:Fixing|undefined;
  if(q?.kind==="inner"&&!d.fixingSettings?.innerDoor){
    postDraft={...d.fixingSettings??sheet?.fixingPlan?.settings??trialFixings(),
      innerDoor:{...innerDefault,hand:d.doorHinge==="right"?"right":"left",
        recess:Number(q.value)-innerStandard.doorFaceGap+innerStandard.recess}};
  }
  return {liftSide,stayPoints,wallDirection,jointTube,postDraft};
}

export function preferredFace(fix:Fixing,e:CabinetEntry,d:CabinetDraft){
  const q=e.preference,code=e.p.code,points=fix.interior?.[code];
  if(q?.kind!=="face"||!points?.length||e.installed||d.fixingSettings?.interior?.[code]?.length)return fix;
  return {...fix,interior:{...fix.interior,[code]:points.map((p,i)=>i?p:{...p,face:q.value as Face})}};
}

export function preferredPlate(e:CabinetEntry,restore=false){
  if(!e.plate)return;
  const c=editPlate(e.plate,restore),q=e.preference;
  if(restore||q?.kind!=="plate"||q.value==="standard"||e.plate.manual||e.plate.base.config.mounting)return c;
  const [width,height]=String(q.value).split("x").map(Number);
  return {...c,mounting:{...standard,...c.mounting,width,height}};
}
