import {readFileSync,writeFileSync} from "node:fs";
import {Mesh,Vector3} from "three";
import {planAssembly,assemblySide,fixedToBody} from "./src/assembly-layout";
import {accessory,locate,enclosure,sealPaths} from "./src/fitting-geometry";
import {drive} from "./src/lock-rig";
import {defaultMotion} from "./src/lock-motion";
import {overlaps,panelSize} from "./src/fitting-layout";
import {foamPath} from "./src/ae-linkage";
import {buildRig} from "./src/control-rig";

const read=path=>JSON.parse(readFileSync(path,"utf8"));
import {solveMount} from "./src/datum-layout";
import {Matrix4,Quaternion} from "three";
if(process.argv[2]==="--mount-check"||process.argv[2]==="--mount-links"){
  const {sheet,parts}=JSON.parse(readFileSync(0,"utf8"));
  const core=sheet.structurePlan,link=sheet.linkage?.settings;
  const records=sheet.rows.filter(r=>!r.depth).map(r=>({...r,version:r.modelVersion,meshUrl:r.modelAsset?"model":""}));
  const config=link&&{...link,fixing:sheet.fixingPlan?.settings??link.fixing};
  const {mounts,checks}=planAssembly(sheet,records,parts,false,core?.gauge?.door,config,undefined,[],true);
  const findings=[];
  for(const m of mounts.filter(m=>m.pose)){
    const base={id:m.material.id,index:m.index,rect:m.pose.rect,face:m.pose.surface,hand:m.hand,
      offer:m.material.fitting,rule:m.rule,name:m.material.name};
    if(m.pose.issue) findings.push({...base,issue:m.pose.issue});
    if(m.material.fitting.placeholder) findings.push({...base,issue:"占位模型仅供试装"});
    for(const b of mounts){
      if(b.hardware&&!b.direction||b.pose&&b.id<=m.id||!overlaps(m,b))continue;
      findings.push({...base,issue:"与"+b.material.name+"位置重叠",other:b.id,
        contact:[b.pose?.rect,b.x,b.y,b.w,b.h,b.rule,b.material.version]});
    }
  }
  for(const {row,reason} of checks)if(row.fitting?.datum)
    findings.push({id:row.id,name:row.name,index:0,face:row.fitting.datum.surface,rect:[],issue:reason,offer:row.fitting});
  if(process.argv[2]==="--mount-links"){
    const results=Object.create(null);
    for(const row of sheet.rows)if(row.mountEdition?.placement?.host||row.mountEdition?.sites){
      const pieces=mounts.filter(m=>m.material.id===row.id&&(row.mountEdition.sites||m.rule.frame));
      const placed=pieces.flatMap(m=>[...(m.site?[m]:[]),...Object.values(m.memberSites??{})]);
      const seats=Object.fromEntries(placed.map(m=>[m.site.role||String(m.index),{
        at:m.pose.at,rotation:m.pose.rotation,rect:m.pose.rect,span:[m.pose.width,m.pose.height],
        surface:m.pose.surface,hand:m.hand,parent:m.rule.frame?.parent
      }]));
      const issue=checks.find(c=>c.row.id===row.id)?.reason||pieces.find(p=>p.issue)?.issue||
        (pieces.length!==row.perUnit?"配件数量与可用安装面不符":"");
      results[row.id]={issue,...(row.mountEdition.sites?{sites:Object.keys(seats),seats}:{}),instances:pieces.map(m=>({frame:m.rule.frame,hand:m.hand}))};
    }
    process.stdout.write(JSON.stringify(results));
  }else process.stdout.write(JSON.stringify(findings));
}else if(process.argv[2]==="--mount-poses"){
  const {spec,instances}=JSON.parse(readFileSync(0,"utf8"));
  const matrices=instances.map(({datum,rule,bounds,index})=>{
    const pose=solveMount(spec,datum,rule,bounds,index);
    const matrix=new Matrix4().makeRotationFromQuaternion(new Quaternion().fromArray(pose.rotation));
    matrix.setPosition(new Vector3(...pose.at).sub(new Vector3(...datum.pin).applyMatrix4(matrix)));
    return matrix.toArray();
  });
  process.stdout.write(JSON.stringify(matrices));
}else{
const job=read(process.argv[2]),sheet=job.materialBom;
const records=sheet.rows.filter(row=>!row.depth).map(row=>({
  ...row, version:row.modelVersion, meshUrl:job.assets[row.id]||""
}));
const link=sheet.linkage?.settings;
const config=link&&{...link,fixing:sheet.fixingPlan?.settings??link.fixing};
const {mounts,spec,checks}=planAssembly(sheet,records,job.assembly,false,undefined,config,
  job.lockRules,job.parameters.holes,true,job.hingeSettings);
const {base,doors}=enclosure(spec,{dimensions:spec,doorHinge:spec.hinge,
  parts:spec.model==="AE-202"?[{id:"door_right"}]:[]},true,!!link,true);
const placements=[], extras=[];
const issues=checks.map(({row,reason})=>({item:row.id,reason}));
const mm=x=>Math.round(x*1e5)/1e5;
function shape(object){
  const attr=object.geometry.getAttribute("position"), index=object.geometry.getIndex();
  const v=new Vector3(), vertices=[],triangles=[];
  for(let i=0;i<attr.count;i++)
    vertices.push(v.fromBufferAttribute(attr,i).applyMatrix4(object.matrixWorld).toArray().map(mm));
  for(let i=0;i<(index?.count??attr.count);i+=3)
    triangles.push(index?[index.getX(i),index.getX(i+1),index.getX(i+2)]:[i,i+1,i+2]);
  return {vertices,triangles};
}
function capture(object,entry){
  object.updateWorldMatrix(true,true);
  const solids=[];
  object.traverseVisible(child=>{if(child instanceof Mesh)solids.push(shape(child));});
  if(solids.length)placements.push({...entry,point:object.getWorldPosition(new Vector3()).toArray().map(mm),solids});
}
const core=sheet.structurePlan;
if(core?.controls)base.add(buildRig(spec,core.controls,{}).root);
base.updateMatrixWorld(true);
base.traverseVisible(o=>{
  if(!(o instanceof Mesh))return;
  let n=o,tag;
  while(n){
    const data=n.userData;
    if(data.pick!=null)tag=data.pick;
    if(data.control)tag=data.control.item+"/"+data.control.index;
    if(data.entry!=null)tag="entry/"+data.entry;
    n=n.parent;
  }
  if(tag!=null)extras.push({tag,solid:shape(o)});
});
for(const m of mounts){
  const parent=fixedToBody(m)?base:doors[m.hand];
  if(!parent)continue;
  const piece=accessory(read(job.assets[m.material.id]),m,spec);
  parent.add(piece);
  locate(piece,m,spec,false);
  drive(piece,m,spec,0,defaultMotion);
  const type=m.material.fitting?.canopy?"weld":m.hardware||m.profile;
  const data={item:m.material.id,id:m.id,side:assemblySide(m),type,index:m.index,
    edition:m.editionNumber,
    direction:m.direction,length:m.direction?mm(m.h):undefined,seat:m.fix||undefined,
    mount:m.pose?.surface,placeholder:m.material.fitting?.placeholder,mode:m.material.fitting?.datum?.mode,
    size:m.size,issue:m.issue||m.collision||"",face:fixedToBody(m)?"body":m.hand};
  if(m.hardware==="tube")continue; // already present in the archived hinge machining
  capture(piece,data);
  if(m.editionNumber!==undefined && !m.site && m.outfit && !m.outfit.side && data.solids){
    // Generated covers use world-coordinate geometry. Report their physical datum,
    // not the translation component of a rotation about the cabinet top.
    data.point=piece.localToWorld(new Vector3(m.x,m.outfit.front+m.outfit.depth/2,m.y)).toArray().map(mm);
  }
}
if(config?.foam){
  const {width,height}=panelSize(spec);
  const {length}=foamPath(width,height,config);
  for(const [index,object] of sealPaths(spec,doors,config,false).entries())
    capture(object,{item:"@foam",type:"foam",id:"foam/"+index,index,length:mm(length),side:object.parent.userData.hand==="right"?"右门":"左门"});
}
writeFileSync(process.argv[3],JSON.stringify({placements,issues,extras}));
}
