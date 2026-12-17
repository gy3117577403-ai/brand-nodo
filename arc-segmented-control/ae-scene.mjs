import {readFileSync,writeFileSync} from "node:fs";
import {Mesh,Vector3} from "three";
import {planAssembly,assemblySide,fixedToBody} from "./src/assembly-layout";
import {accessory,locate,enclosure,sealPaths} from "./src/fitting-geometry";
import {drive} from "./src/lock-rig";
import {defaultMotion} from "./src/lock-motion";
import {panelSize} from "./src/fitting-layout";
import {foamPath} from "./src/ae-linkage";
import {buildRig} from "./src/control-rig";

const read=path=>JSON.parse(readFileSync(path,"utf8"));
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
  const type=m.hardware||m.profile;
  const data={item:m.material.id,id:m.id,side:assemblySide(m),type,index:m.index,
    direction:m.direction,length:m.direction?mm(m.h):undefined,seat:m.fix||undefined,
    size:m.size,issue:m.issue||m.collision||"",face:fixedToBody(m)?"body":m.hand};
  if(m.hardware==="tube")continue; // already present in the archived hinge machining
  capture(piece,data);
}
if(config?.foam){
  const {width,height}=panelSize(spec);
  const {length}=foamPath(width,height,config);
  for(const [index,object] of sealPaths(spec,doors,config,false).entries())
    capture(object,{item:"@foam",type:"foam",id:"foam/"+index,index,length:mm(length),side:object.parent.userData.hand==="right"?"右门":"左门"});
}
writeFileSync(process.argv[3],JSON.stringify({placements,issues,extras}));
