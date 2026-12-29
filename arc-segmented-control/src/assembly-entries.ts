import {aeMountedPartName} from "./ae-kits";
import {automaticChild} from "./assembly-relations";
import {isLock,lockLabel,lockMode,rootsOf,rowEdit} from "./assembly-choices";
import {localRoof} from "./assembly-layout";
import {stripId,structureGroup,type StructureItem} from "./assembly-structure";
import type {BomRow,Sheet} from "./bom-data";
import {trialCode} from "./door-lock-policy";
import type {CabinetDraft} from "./engineering-api";
import type {Mount,Spec} from "./fitting-layout";
import {drawings,isCabinetFilter,physical,type Vent} from "./panel-layout";
import {stayPositions,stayIds} from "./purchase-selection";

export type AssemblyInput={
  spec:Spec;sheet:Sheet;mounts:Mount[];structure:StructureItem[];
  draft?:CabinetDraft;issue:(id:string)=>string|undefined;
  foam?:{issue?:string;length:number};
};

export type Entry={
  guide?:Mount["guide"];
  id:string;name:string;source:string;qty:string;risk?:string;row?:BomRow;parts:Mount[];
  roleItem?:BomRow;
  structure?:StructureItem;related?:boolean;lock?:boolean;custom?:boolean;target:string;vent?:Vent;ventIndex?:number;
};

export function ventStatus(sheet:Sheet,index:number,v:Vent){
  const plan=sheet.structurePlan?.panels;
  // The panel planner appends one group per vent after the drawing-lock groups.
  const group=plan?.groups[plan.groups.length-plan.config.vents.length+index];
  const fresh=group?.ids.length??0,reused=group?.reused?.length??0;
  const pending=group&&plan?.pending.includes(group.name);
  const paused=v.cut&&(!fresh&&!reused||!!plan?.issues.length);
  const risk=group?.issue||(pending?"通风孔组待技术核对":paused?"孔组暂缓，请核对门板与通风设置":undefined);
  const holes=!v.cut?"已关":paused?"暂缓开孔":fresh?"自动 "+fresh+" 孔":"";
  const counts=[holes,v.cut&&reused?"复用 "+reused+" 孔":""].filter(Boolean).join(" · ");
  const review=!v.cut?"仅试装":paused||group?.issue?"暂缓开孔":
    pending?"待技术核对":plan?.check&&plan.check===plan.config.approved?"已核对":"未核对";
  return {group,risk,counts,review};
}

const doorLock = (row: BomRow) => isLock(row.code) || trialCode(row.code);

function describeEntry(row:BomRow,p:AssemblyInput):Entry {
  const {mounts,draft,sheet}=p;
  const parts=mounts.filter(m=>m.material.id===row.id);
  const explicit=draft?.parts.some(m=>m.id===row.id);
  const lock=doorLock(row),rod=parts[0]?.direction;
  const windows=parts[0]?.outfit?.kind==="cover"?sheet.fixingPlan?.settings.outfit?.windows:undefined;
  const linked=windows?.filter(q=>q.automatic).length??parts.filter(m=>m.interior?.linked).length;
  const related=!!(linked&&linked===row.perUnit||automaticChild(row)||rod);
  const custom=!!(explicit||rowEdit(sheet,row)||lock&&lockMode(sheet)!=="stock");
  const source=localRoof(row)?"仅本柜":related?"联动":linked?"混合":explicit?"选配":custom?(row.source==="改量"&&!lock?"改量":row.source==="替换"?"已更换":"手动"):
    row.standard?"标配":row.source;
  const name=aeMountedPartName(row,rod);
  return {id:row.id,name,source,qty:String(row.perUnit),row,parts,related,lock,custom,
    risk:p.issue(row.id),target:parts[0]?.id??"row/"+row.id};
}

// Both views resolve the same assembly targets. Role-bound BOM items (strips,
// lighting and door hardware) are represented by their placements, only once.
export function assemblyEntries(p:AssemblyInput){
  const {sheet,mounts,draft:d,foam}=p;
  const roots=rootsOf(sheet);
  const loops=sheet.spec.model==="AE-202"?2:1;
  const rowLock=roots.find(doorLock),chosenLock=lockMode(sheet);
  const showLock=!!sheet.structurePlan&&!rowLock;
  const diagram=showLock&&chosenLock!=="none"&&chosenLock!=="stock";
  const entries=roots.map(r=>describeEntry(r,p));
  if(diagram)entries.unshift({id:"diagram",target:"diagram",name:lockLabel(sheet),source:"试装",qty:"1",lock:true,
    risk:sheet.structurePlan?.panels?.pending.length?"图纸孔组待核对":undefined,parts:[]});
  const vents=sheet.structurePlan?.panels?.config.vents??[];
  vents.forEach((vent,i)=>{
    const id="panel/v"+i,model=drawings.vents[vent.model];
    const marked=isCabinetFilter(vent);
    const label=marked?model.name+" 滤网 + "+model.fan+" 风机":
      vent.kit==="fan"?model.fan+" 风机":model.name+(vent.kit==="pair"?" 风机滤网":" 滤网");
    const suffix=marked?" · "+(physical(p.spec,vent.face)==="left"?"左":"右")+(vent.filterRow==="top"?"上":"下"):
      vents.length>1?" · "+(i+1):"";
    const {risk}=ventStatus(sheet,i,vent);
    entries.push({id,target:id,name:label+suffix,source:marked?"示意":"试装",qty:"1 组",risk,
      parts:[],vent,ventIndex:i});
  });
  const bottom=sheet.structurePlan?.entry;
  if(bottom?.standard)entries.push({id:"entry",target:"entry",name:bottom.rule?.direction==="outside"?bottom.rule.name:"凸台底盖板 "+bottom.standard.no+" 号",
    source:"自选",qty:bottom.plates.length+" 块",risk:bottom.issues[0],parts:[]});
  const seal=sheet.linkage?.settings.foamRule,usage=sheet.linkage?.foam;
  const meeting=loops===2&&usage?.strip!=null?seal?.meeting:undefined;
  if(foam)entries.push({id:"foam",target:"foam",name:seal?.name??"发泡条 R"+sheet.linkage?.settings.radius,
    source:sheet.linkage?.foam?.manual?"自选":"随门",
    qty:meeting?.leftOpen?"2 条":meeting?.rightOpen?"1 圈 + 1 条":loops+" 圈",risk:foam.issue,parts:[]});
  if(foam&&meeting)entries.push({id:"foam-lap",target:"foam-lap",name:"左门搭边纵条",source:"联动",qty:"1 条",parts:[]});
  const control=sheet.structurePlan?.controls?.config;
  const controls=new Set<string>();
  const positions=stayPositions(loops===2);
  const selectedStays=stayIds(control?.leaves);
  const stayLeaves=control?.leaves??d?.fixingSettings?.structure?.controls?.leaves??sheet.structurePlan?.config.controls?.leaves;
  const removedStays=stayLeaves?.some(l=>l.stopTop!=null||l.stopBottom!=null)?
    positions.filter(pos=>!selectedStays.includes(pos.id)):[];
  control?.leaves.forEach((leaf,i)=>{
    if(leaf.stopR1)for(const pos of positions)if(pos.index===i&&selectedStays.includes(pos.id))controls.add(pos.id);
    if(leaf.stop&&!leaf.stopR1)controls.add("control/stop/"+i);
    for(const kind of ["sensor","lift"] as const)if(leaf[kind])controls.add("control/"+kind+"/"+i);
  });
  if(control?.light.enabled)controls.add("control/light/0");
  for(const id of controls){
    const [,device,index]=id.split("/");
    const lifter=device==="lift"&&control?.leaves[+index]?.liftR1?sheet.liftRule:undefined;
    const stay=device==="stop"&&control?.leaves[+index]?.stopR1?sheet.stayRule:undefined;
    const guide=stay&&sheet.structurePlan?.controls?.innerGuide;
    const position=stay&&positions.find(pos=>pos.id===id);
    const label=lifter?.name??guide?.link??stay?.name??({sensor:"行程开关",stop:"门限位器",lift:"门提升器",light:"照明灯"} as Record<string,string>)[device];
    const role=device==="stop"?"stay":device==="light"?"lamp":device;
    const item=sheet.rows.find(r=>!r.depth&&r.assemblyRole===role);
    const source=item?(item.standard?"标配":"选配"):lifter||stay?"手动":"试装";
    if(label)entries.push({id,target:id,name:position?position.label+" · "+label:label+(control?.leaves.length===2&&device!=="light"?index==="0"?" · 右":" · 左":""),source,qty:item?"1 "+item.unit:lifter?"1 件":stay?"1 套":"1",parts:[],roleItem:item});
    const bracket=device==="sensor"&&(control?.leaves[+index]?.fit??"jp")==="jp";
    const holder=device==="light"&&!sheet.structurePlan?.controls?.support?.reuse?control?.light.mount:undefined;
    const support=bracket?"行程开关支架":holder==="strip"?"灯具安装条":holder==="weld"?"灯支架":"";
    if(support)entries.push({id:"support/"+id,target:id,name:support,source:"联动",qty:"1 件",parts:[],related:true});
    if(lifter?.hardware){
      const kit=lifter.hardware;
      for(const k of ["stud","sleeve","nut"] as const){
        const target="lift-kit/"+index+"/"+k;
        entries.push({id:target,target,name:kit[k].replace(/^门提升器\s*/,""),source:"联动",qty:kit.count+" 件",parts:[],related:true});
      }
    }
    if(guide&&position){
      const key=position.end==="bottom"?"stay-guide/bottom":"stay-guide";
      entries.push({id:key,target:key,name:position.label+" · "+guide.name,source:"联动",qty:"1 件",parts:[],related:true,risk:"试装定位待核"});
    }
  }
  for(const structure of p.structure){
    const {id,name,source,count,unit}=structure;
    const roleItem=id===stripId?sheet.rows.find(r=>!r.depth&&r.assemblyRole==="strip"):undefined;
    entries.push({id,name,source,qty:count+" "+unit,target:id,parts:[],structure,roleItem});
  }
  for(const m of mounts)if(m.guide){
    const guide=m.guide;
    entries.push({id:guide.id,target:guide.id,guide,name:(m.direction===1?"上":"下")+"锁杆导向块",
      source:"联动",qty:"1 件",parts:[],related:true});
  }
  return {entries,roots,loops,rowLock,chosenLock,showLock,diagram,vents,bottom,seal,usage,meeting,control,positions,removedStays};
}

export function entryMatches(e:Entry,active:string){
  return e.target===active||e.id==="foam"&&(active==="foam-left"||active==="foam-right")||
    e.structure?.id===structureGroup(active)||e.parts.some(m=>m.id===active);
}
