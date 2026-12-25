import {readFileSync,writeFileSync} from "node:fs";
import {Mesh,Vector3,Group,Box3} from "three";
import {entryMeasure,installedMeasure} from "./src/assembly-physical";
import {covers} from "./src/entry-geometry";
import {jointGeometry} from "./src/hinge-geometry";
import {rememberPiece,readAssembly} from "./src/explosion-scene";
import {checkAssembly,installationResult} from "./src/explosion-check";
import {lockDoors,disposeTree} from "./src/fitting-geometry";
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
// Resolve only the requested SKU, including every occurrence. A calculation is
// not a physical inspection and does not produce an approval or a cut operation.
function trialPlan(sheet,parts=[]){
  const core=sheet.structurePlan,link=sheet.linkage?.settings;
  const records=sheet.rows.filter(r=>!r.depth).map(r=>({...r,version:r.modelVersion,meshUrl:r.modelAsset?"model":""}));
  const config=link&&{...link,fixing:sheet.fixingPlan?.settings??link.fixing};
  return planAssembly(sheet,records,parts,false,core?.gauge?.door,config,undefined,[],true);
}
function conflict(m,mounts){
  if(!m.pose)return "";
  const other=mounts.find(b=>(!b.hardware||b.direction)&&m.rule.frame?.parent!==b.id&&
    b.rule.frame?.parent!==m.id&&overlaps(m,b));
  return other?"与"+other.material.name+"投影重叠":"";
}
// Read one catalog model per value, using only server-resolved asset paths.
// Use the original (closed) assembly. Explosion travel never enters a measurement.
const cache=new Map();
function measureFeatures(sheet,key,plan,path,group){
  if(!path||!group.length)return [];
  if(!cache.has(path))cache.set(path,read(path));
  const model=cache.get(path),assets={[key]:model};
  const {base,doors}=enclosure(plan.spec,undefined,true,true,true);
  try{
    const pieces=new Map();
    if(group.some(m=>m.hardware==="hinge"))jointGeometry(base,doors,plan.spec,group,false);
    for(const m of group){
      const object=accessory(model,m,plan.spec),piece={object,mesh:model,shape:""};
      (fixedToBody(m)?base:doors[m.hand]).add(object);
      locate(object,m,plan.spec,false);rememberPiece(piece,m);pieces.set(m.id,piece);
    }
    lockDoors(base,doors,plan.spec,plan.mounts,[]);
    const lines=checkAssembly({plan,sheet,items:[],paused:[],errors:{},assets,reading:readAssembly(base,doors,pieces,false)});
    return lines.filter(l=>l.row?.id===key).map(l=>({
      index:(l.mount?.index??0)+1,state:installationResult(l),reason:l.reason,
      items:l.audit?.items.map(a=>({label:a.title,state:a.state,reading:a.reading}))??[]
    }));
  }finally{disposeTree(base);}
}
function inspect({sheet,key,path}){
  try{
    const plan=trialPlan(sheet),{mounts,checks}=plan;
    const group=mounts.filter(m=>m.material.id===key),problems=checks.filter(q=>q.row.id===key).map(q=>q.reason);
    const ids=new Set(),parts=[];
    for(const m of group){
      if(ids.has(m.id))problems.push("同型号实例标识重复");
      ids.add(m.id);
      const {pose}=m,at=pose?.at;
      if(at&&!at.every(Number.isFinite))problems.push("安装基准无效");
      const issue=m.issue||pose?.issue||m.outfit?.warning||m.collision&&"运动范围冲突"||conflict(m,mounts);
      if(issue)problems.push((m.index+1)+" 号 · "+issue);
      const point=at?.map(n=>Number(n.toFixed(3)))??[];
      const position=assemblySide(m).replace(/^柜顶$/,"顶板外侧").replace(/^柜底$/,"底板外侧")
        .replace(/^顶部安装$/,"顶板").replace(/^底部安装$/,"底板").replace(/^左侧安装$/,"左侧板")+
        (m.hardware==="hinge"&&Number.isFinite(m.y)?" · 中心距底 "+Number(m.y.toFixed(3))+" mm":"");
      parts.push({index:m.index+1,position,point,parent:m.rule.frame?.parent??""});
    }
    let geometry=[];
    try{geometry=measureFeatures(sheet,key,plan,path,group);}
    catch{problems.push("未能读取本版模型的配合特征");}
    return {parts,geometry,issues:[...new Set(problems)]};
  }catch{return {parts:[],issues:["当前规格无法解析三维安装基准"]};}
}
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
if(process.argv[2]==="--entry-kit"){
  // The archived CAD already contains the formed floor. Only attach the removable layers.
  const {dimensions,entry}=JSON.parse(readFileSync(0,"utf8"));
  const root=new Group();
  covers(root,dimensions,entry);
  root.updateMatrixWorld(true);
  const layers=[];
  for(const group of root.children){
    const solids=[];
    group.traverseVisible(child=>{if(child instanceof Mesh)solids.push(shape(child));});
    layers.push({index:group.userData.entry,kind:group.name,solids});
  }
  process.stdout.write(JSON.stringify(layers));
}else if(process.argv[2]==="--mount-audit"){
  process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0,"utf8")).map(inspect)));
}else if(process.argv[2]==="--mount-check"||process.argv[2]==="--mount-links"){
  const {sheet,parts}=JSON.parse(readFileSync(0,"utf8"));
  const {mounts,checks}=trialPlan(sheet,parts);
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
    for(const row of sheet.rows)if(row.mountEdition?.placement?.host||row.mountEdition?.sites||row.fitting?.datum?.profile){
      const pieces=mounts.filter(m=>m.material.id===row.id&&(row.mountEdition.sites||m.rule.frame||m.pose?.profile));
      const placed=pieces.flatMap(m=>[...(m.site?[m]:[]),...Object.values(m.memberSites??{})]);
      const seats=Object.fromEntries(placed.map(m=>[m.site.role||String(m.index),{
        at:m.pose.at,rotation:m.pose.rotation,rect:m.pose.rect,span:[m.pose.width,m.pose.height],
        surface:m.pose.surface,hand:m.hand,parent:m.rule.frame?.parent
      }]));
      const issue=checks.find(c=>c.row.id===row.id)?.reason||pieces.find(p=>p.issue)?.issue||
        (row.fitting?.datum?.profile&&pieces.map(m=>conflict(m,mounts)).find(Boolean))||
        (pieces.length!==row.perUnit?"配件数量与可用安装面不符":"");
      results[row.id]={issue,...(row.mountEdition.sites?{sites:Object.keys(seats),seats}:{}),instances:pieces.map(m=>({frame:m.rule.frame,hand:m.hand,profile:m.pose?.profile&&{spans:m.pose.profile.spans,holes:m.pose.profile.marks.length,face:[m.pose.width,m.pose.height]}}))};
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
for(const kit of sheet.fixingPlan?.innerDoor?.kits??[]){
  const id="@inner/"+kit.kind;
  if(job.assets[id]&&!records.some(r=>r.modelAsset===kit.modelAsset&&r.meshUrl))
    records.push({...kit,id,version:kit.modelVersion,meshUrl:job.assets[id]});
}
const link=sheet.linkage?.settings;
const config=link&&{...link,fixing:sheet.fixingPlan?.settings??link.fixing};
const {mounts,spec,checks}=planAssembly(sheet,records,job.assembly,false,undefined,config,
  job.lockRules,job.parameters.holes,true,job.hingeSettings);
const {base,doors}=enclosure(spec,{dimensions:spec,doorHinge:spec.hinge,
  parts:spec.model==="AE-202"?[{id:"door_right"}]:[]},true,!!link,true);
const placements=[], extras=[];
const issues=checks.map(({row,reason})=>({item:row.id,reason}));
function capture(object,entry){
  object.updateWorldMatrix(true,true);
  const solids=[];
  object.traverseVisible(child=>{if(child instanceof Mesh)solids.push(shape(child));});
  if(solids.length)placements.push({...entry,point:object.getWorldPosition(new Vector3()).toArray().map(mm),solids});
}
const core=sheet.structurePlan;
if(sheet.hingePlan?.joint){
  const hinges=mounts.filter(m=>m.hardware==="hinge");
  const items=jointGeometry(base,doors,spec,hinges,false);
  for(const [index,m] of hinges.entries()){
    const pin=items.find(o=>o.name==="hinge-axis"&&o.userData.item===m.id)?.getObjectByName("hinge-pin");
    if(!pin)throw new Error("铰链插销缺少对应轴线");
    capture(pin,{item:"@hinge-pin",type:"hinge-pin",id:"hinge-pin/"+index,index,
      side:m.hand==="left"?"左框":"右框",face:"body"});
  }
}
if(core?.controls){
  const stay=core.controls.config.leaves.some(l=>l.stopR1);
  const stop=stay&&job.assets["@stay"]?read(job.assets["@stay"]):undefined;
  if(stay&&!stop?.parts?.some(p=>p.name==="滑块上座"))throw Error("缺少 2519.000 V2 试装模型");
  const rig=buildRig(spec,core.controls,{stop}).root;
  base.add(rig);
  // Capture the physical group once, not a second copy of each axle component.
  const lift=sheet.liftRule;
  if(lift)rig.traverseVisible(o=>{
    const spot=o.userData.control;
    if(o.name!==lift.code||spot?.item!=="lift")return;
    const hand=core.controls.leaves[spot.index].hand;
    const wheel=o.getObjectByName("滚轮");
    if(!wheel||!o.getObjectByName("安装板"))throw Error("TS015 缺少安装板或滚轮");
    capture(o,{item:"@door-lift",type:"door-lift",id:"control/lift/"+spot.index,index:spot.index,
      hardware:o.children.filter(child=>child.userData.liftKit).map(child=>({
        kind:child.userData.liftKit,point:child.getWorldPosition(new Vector3()).toArray().map(mm)
      })),
      side:hand==="left"?"左门":"右门",face:hand,axis:wheel.getWorldPosition(new Vector3()).toArray().map(mm)});
  });
}
base.updateMatrixWorld(true);
base.traverseVisible(o=>{
  if(!(o instanceof Mesh))return;
  let n=o,tag;
  while(n){
    const data=n.userData;
    if(data.pick!=null)tag=data.pick;
    if(data.control?.item==="lift"&&n.name===sheet.liftRule?.code)return;
    if(data.control)tag=data.control.item+"/"+data.control.index+(data.control.end==="bottom"?"/bottom":"");
    if(data.entry!=null)tag="entry/"+data.entry;
    n=n.parent;
  }
  if(tag!=null)extras.push({tag,solid:shape(o)});
});
for(const m of mounts){
  const parent=fixedToBody(m)?base:doors[m.hand];
  if(!parent)continue;
  const asset=read(job.assets[m.material.id]);
  const kitAssets=Object.fromEntries((m.innerAssets??[]).map(r=>[r.id,read(job.assets[r.id])]));
  const piece=accessory(asset,m,spec,kitAssets);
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
  const row=records.find(r=>r.id===m.material.id);
  if(row)data.measure=installedMeasure(row,m,asset);
  if(m.outfit?.hardware){
    // Count only complete, actually visible pairs. Their host already owns the solids.
    piece.updateWorldMatrix(true,true);
    const points=[],seats=new Set(),mate=m.outfit.kind==="base"?"square-nut":"epdm";
    piece.traverseVisible(o=>{
      if(o.userData.fastener===mate||o.userData.fastener==="shaft"){
        const index=Number(o.userData.assembly.split("#")[1]);
        if(o.userData.fastener===mate)seats.add(index);
        else points.push({index,xyz:o.getWorldPosition(new Vector3()).toArray().map(mm)});
      }
    });
    data.hardware=points.filter(p=>seats.has(p.index));
    if(m.outfit.kind==="base"&&m.outfit.baseDrop!=null){
      // Verify the installed geometry independently of the nominal fit. The
      // screw head stays in the cabinet; only the cage rides on the return.
      const {baseDrop,hardware:{model}}=m.outfit;
      const frame=new Box3(),clips=[],keepers=[];
      piece.traverseVisible(o=>{
        if(!(o instanceof Mesh))return;
        const type=o.userData.fastener;
        if(!type)frame.expandByObject(o,true);
        if(type==="clip"||type==="keeper"){
          const bounds=new Box3().setFromObject(o,true);
          (type==="clip"?clips:keepers).push(type==="clip"?bounds.max.z:bounds.min.z);
        }
      });
      const expected=frame.max.z-model.flangeGauge-model.cage.installedHeight;
      const reason=frame.isEmpty()||Math.abs(frame.max.z+baseDrop)>.001?"底座贴合基准不符":
        clips.length!==2*points.length||keepers.length!==points.length?"底座 M8 卡扣不完整":
        clips.some(z=>z>.001)?"底座 M8 卡舌与柜底重叠":
        clips.some(z=>z<-.001)?"底座 M8 卡舌未贴合柜底":
        keepers.some(z=>Math.abs(z-expected)>.001)?"底座 M8 卡笼安装高度不符":"";
      if(reason)issues.push({item:m.material.id,reason});
    }
  }
  capture(piece,data);
  // These meshes are authored in cabinet coordinates. The group's origin
  // is not the BOM datum. Use the centre of the base or the cover contact face.
  if(m.outfit && (m.outfit.windows || m.outfit.kind==="cover" && sheet.fixingPlan?.settings?.outfit?.windows)){
    const p=m.outfit, placed=placements.at(-1);
    if(placed?.id===m.id){
      if(p.kind==="cover"&&p.seat)placed.windowSide=p.side;
      if(p.kind==="base")placed.point=piece.localToWorld(new Vector3(m.x,p.front+p.depth/2,m.y)).toArray().map(mm);
      else piece.traverseVisible(child=>{
        if(child.userData.feature==="cover/"+p.side)
          placed.point=child.localToWorld(new Vector3(p.width/2,p.height/2,0)).toArray().map(mm);
      });
    }
  }
  if(m.editionNumber!==undefined && !m.site && m.outfit && !m.outfit.side && data.solids){
    // Generated covers use world-coordinate geometry. Report their physical datum,
    // not the translation component of a rotation about the cabinet top.
    data.point=piece.localToWorld(new Vector3(m.x,m.outfit.front+m.outfit.depth/2,m.y)).toArray().map(mm);
  }
}
if(config?.foam){
  const {width,height}=panelSize(spec);
  const path=foamPath(width,height,config,spec.model==="AE-202");
  for(const [index,object] of sealPaths(spec,doors,config,false).entries()){
    const lap=object.userData.foamKey==="lap",right=object.parent.userData.hand==="right";
    const length=lap?path.pair.strip:right&&path.pair?path.pair.right:path.length;
    capture(object,{item:"@foam",type:"foam",id:"foam/"+index,index,length:mm(length),side:lap?"左门搭边":right?"右门":"左门"});
  }
}
writeFileSync(process.argv[3],JSON.stringify({placements,issues,extras,entry:entryMeasure(core?.entry)}));
}
