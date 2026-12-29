import {assemblyEntries,entryMatches,type AssemblyInput,type Entry} from "./assembly-entries";
import {aeKitPartName} from "./ae-kits";
import {assemblySection,assemblyCaption,assemblyTree} from "./assembly-list-tree";
import {kitRows,kitWords} from "./assembly-kits";
import profile from "./ae-linkage.json" with {type:"json"};
import {doorId,pinId,structureItems,tubeId,wrapId} from "./assembly-structure";
import type {Sheet} from "./bom-data";
import type {EngineeringTask} from "./engineering-api";
import {getSpec} from "./fitting-layout";

export type MaterialLine={
  id:string;name:string;qty:string;standard:boolean;code?:string;specification?:string;
  risk?:string;entry?:Entry;meshId?:string;owner?:string;section?:ReturnType<typeof assemblySection>;
};

// Keep the cabinet panels selectable in 3D, but omit the stock sheet metal
// from the checklist. A brace or stud on a panel is a separate material.
const panelIds=new Set([doorId,wrapId,"structure/top","structure/bottom","structure/mount"]);

export function materialPickTargets(rows:ReturnType<typeof materialRows>,structure:AssemblyInput["structure"]){
  const targets=new Set(rows.map(row=>row.entry.target));
  for(const item of structure)if(panelIds.has(item.id))targets.add(item.id);
  return targets;
}

// A support and its control share the same selectable mesh. A list pick can
// name the support, while a pick in the model resolves to the control itself.
export function selectedMaterial(rows:MaterialLine[],active?:string,preferred?:string){
  if(!active)return;
  const matches=(row:MaterialLine)=>row.meshId===active||row.entry&&entryMatches(row.entry,active);
  return (preferred&&rows.find(row=>row.id===preferred&&matches(row)))||rows.find(matches);
}

// The frozen kit bill groups identical pieces across both doors. Consume each
// line once and locate it on its control without duplicating the editor tree.
function controlHardware(sheet:Sheet){
  const controls=sheet.structurePlan?.controls;
  const byTarget=new Map<string,Entry[]>();
  if(!controls)return byTarget;
  const {light,leaves}=controls.config;
  for(const kit of controls.kits??[]){
    if(!(kit.perUnit>0))continue;
    const name=kit.name.replace(/（试装(?:待核)?）$/,"");
    let target:string;
    if(name==="灯具连接夹"&&light.enabled)target="control/light/0";
    else {
      const index=leaves.findIndex(leaf=>leaf.sensor&&(
        (name==="AE 侧装开关支架"&&leaf.fit==="side")||
        (name==="AE 紧凑开关支架"&&leaf.fit==="bridge")||
        (name.startsWith("导向触片 ")&&(leaf.fit==="side"||leaf.fit==="bridge"))||
        (!!leaf.pad&&name==="行程开关触片 "+leaf.pad+" mm")
      ));
      if(index<0)continue;
      target="control/sensor/"+index;
    }
    const list=byTarget.get(target)??[];
    list.push({id:"kit/"+target+"/"+name,target,name,qty:kit.perUnit+" "+kit.unit,
      source:"联动",parts:[],related:true,risk:name!==kit.name?kit.name:undefined});
    byTarget.set(target,list);
  }
  return byTarget;
}

// The list is per cabinet, not the order total. Keep the installed position
// for each control so paired door hardware can be located independently.
export function materialRows(input:Omit<AssemblyInput,"draft">){
  const {sheet}=input;
  const {entries}=assemblyEntries(input);
  const hardware=controlHardware(sheet);
  const {parents}=assemblyTree(entries,sheet.fixingPlan);
  const result:(MaterialLine&{entry:Entry})[]=[];
  const installed=hardware.size?entries.flatMap(row=>[row,...(hardware.get(row.id)??[])]):entries;
  for(const e of installed){
    // A drawing-only lock pattern has holes, but no installed lock.
    if(e.id==="diagram"||!e.name||!(parseFloat(e.qty)>0))continue;
    const item=e.row??e.roleItem;
    const fields=e.structure?.fields;
    const joint=sheet.hingePlan?.joint;
    const code=item?.code??fields?.find(([k])=>k==="图号"||k==="物料编码")?.[1]??e.guide?.rule.code??
      (e.id===tubeId?joint?.rule.tubeCode:undefined);
    const specification=item?.specification??e.structure?.component?.size??(
      joint&&e.id===tubeId?joint.length+" mm":joint&&e.id===pinId?"Ø"+joint.rule.pinDiameter+" × "+joint.rule.pinLength+" mm":undefined)??
      fields?.find(([k])=>k==="尺寸"||k==="单扇尺寸"||k==="参考型号")?.[1];
    // The stock door seal and hinge hardware follow the supplied door.
    // User-selected variants and fittings for additional equipment stay visible.
    const hinge=(e.id===pinId||e.id===tubeId)&&e.source==="联动"&&
      sheet.rows.some(r=>!r.depth&&r.id===e.structure?.owner&&r.standard);
    const standard=item?.standard??(e.source==="标配"||e.source==="随门"||hinge||
      e.id==="foam-lap"&&!sheet.linkage?.foam?.manual);
    if(standard&&e.structure&&panelIds.has(e.structure.id))continue;
    const qty=e.row?e.qty+" "+e.row.unit:e.qty==="1"?"1 件":e.qty;
    const owner=parents.get(e)?.id??(e.related&&e.id!==e.target?e.target:undefined);
    result.push({id:e.id,...assemblyCaption(e.id,e.name,qty,sheet),specification,code,standard,
      section:assemblySection(e),risk:e.risk,entry:e,owner});
  }
  // Some structural hosts are selectable only in the scene. Keep their
  // descendants reachable and attach them to the nearest visible ancestor.
  const visible=new Set(result.map(row=>row.id));
  for(const row of result){
    let host=parents.get(row.entry);
    while(host&&!visible.has(host.id))host=parents.get(host);
    if(row.owner&&!visible.has(row.owner))row.owner=host?.id;
  }
  return result;
}

type Part={id?:string;partId?:string|null;name:string;quantity?:number;perUnit?:number;unit?:string;
  specification?:string;code?:string;standard?:boolean};
export type MaterialSnapshot={sheet?:Sheet;parts?:EngineeringTask["parts"];items?:readonly Part[];
  standard?:readonly Part[];meshParts?:readonly string[]};

// Before a mesh is ready, use this revision's frozen BOM, or the original
// handoff if no BOM exists. Never combine quantities from the two snapshots.
export function summaryRows({sheet,parts,items,standard,meshParts}:MaterialSnapshot):MaterialLine[]{
  const locate=(part?:Part)=>part?.partId&&meshParts?.includes(part.partId)?part.partId:undefined;
  const byId=new Map(items?.filter(item=>item.id).map(item=>[item.id,locate(item)]));
  if(sheet?.structurePlan){
    const usage=sheet.linkage?.foam;
    const spec=getSpec({model:sheet.spec.model,dimensions:sheet.spec,doorHinge:sheet.spec.hinge});
    const structure=structureItems(sheet);
    // A frozen joint records both hardware counts before the hinge meshes
    // resolve. Purchased or detached tubes have no such automatic pairing.
    const plan=sheet.hingePlan, joint=plan?.joint;
    if(plan&&joint&&!plan.detached&&!plan.issue&&!plan.tubeCount&&plan.count>0){
      const owner=sheet.rows.find(r=>!r.depth&&r.code===joint.rule.fixedCode&&r.perUnit===plan.count);
      if(owner&&!sheet.rows.some(r=>!r.depth&&r.code===joint.rule.tubeCode)){
        const pair={owner:owner.id,count:plan.count,unit:"根"};
        structure.push({...pair,id:tubeId,name:"动铰链管",source:joint.manual?"手选":"联动",fields:[]},
          {...pair,id:pinId,name:"铰链插销",source:"联动",fields:[]});
      }
    }
    return materialRows({sheet,spec,structure,mounts:[],issue:()=>undefined,
      foam:sheet.linkage?.settings.foam?{length:usage?.perDoor??0,issue:usage?.issue}:undefined})
      .map(({entry,...row})=>({...row,meshId:byId.get(entry.row?.id)}));
  }
  const rows:readonly Part[]=sheet?sheet.rows.filter(r=>!r.depth):[
    ...(standard??parts?.standard??[]).map(item=>({...item,standard:true})),
    ...(items??[...(parts?.accessory??[]),...(parts?.auxiliary??[])]),
  ];
  return rows.flatMap((row,i)=>{
    const count=row.perUnit??row.quantity;
    if(!row.name||count==null||!(count>0)||row.standard&&row.id&&panelIds.has(row.id))return [];
    return [{id:"summary/"+i,meshId:sheet?byId.get(row.id):locate(row),name:aeKitPartName(row.code,row.name),code:row.code,specification:row.specification,
      standard:!!row.standard,qty:count+" "+(row.unit||"件")}];
  });
}

export function groupedMaterials(rows:MaterialLine[]){
  function owner(line:MaterialLine){
    if(line.owner||line.entry)return line.owner;
    const family=profile.followerFamilies.find(f=>f.slots.some(s=>s.code===line.code));
    const parent=family?.code??profile.innerDoor.codes.leaf;
    const owners=rows.filter(r=>r.code===parent);
    return owners.length===1?owners[0].id:undefined;
  }
  return kitRows(rows,r=>r.code?{id:r.id,code:r.code}:undefined,owner,
    (a,b)=>a.standard===b.standard&&a.qty===b.qty&&Number.isInteger(parseFloat(a.qty))&&parseFloat(a.qty)>0);
}
export function matchesMaterial(line:MaterialLine,query:string){
  return !query||[line.name,line.code,line.specification,kitWords(line.code??"")].some(s=>s?.toLowerCase().includes(query));
}
