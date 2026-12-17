// Reuse the workbench's production placement, geometry, lock and review functions.
import { registerHooks } from "node:module";
import { readFileSync,existsSync } from "node:fs";
import { createHash } from "node:crypto";
import * as T from "three";

const basePath=new URL("../../arc-segmented-control/src/",import.meta.url);
const hook=registerHooks({resolve(id,context,next){
  if(id.startsWith("./")&&context.parentURL?.startsWith(basePath.href)&&
     existsSync(new URL(id+".ts",context.parentURL)))return next(id+".ts",context);
  return next(id,context);
}});
const src=file=>import(new URL(file+".ts",basePath));
const {cabinetPlane}=await src("body-cuts");
export const {planAssembly,fixedToBody}=await src("assembly-layout");
const {enclosure,accessory,locate,lockDoors,sealPaths,matchesCabinet,disposeTree}=await src("fitting-geometry");
const {jointGeometry}=await src("hinge-geometry");
const {inspectCabinet}=await src("cabinet-review");
const {outline}=await src("cut-audit");
const {drive}=await src("lock-rig");
const {defaultMotion,closed,advance}=await src("lock-motion");
const {buildRig}=await src("control-rig");
const {refs,enabled}=await src("control-layout");
const {panelSize}=await src("fitting-layout");
const {placeInner}=await src("inner-door-geometry");
export const controls=await src("control-layout");
export const interior=await src("interior-layout");
export const reference=await src("reference-trial");
export const smart=await src("ae-smart");
export const advice=await src("ae-layout-advice");
export const {choice}=await src("ae-choice");
hook.deregister();

export const read=path=>JSON.parse(readFileSync(path,"utf8"));
export const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
export function resources(out){
  const catalog=read(out+"/catalog.json");
  const data=new Map();
  function mesh(x){
    if(!data.has(x.asset)){
      const raw=readFileSync(out+"/mesh/"+x.asset+".json");
      if(hash(raw)!==x.sha256)throw Error("模型指纹不符 "+x.code);
      const m=JSON.parse(raw);
      if(!m.parts?.length||m.parts.some(p=>!p.vertices?.length||!p.triangles?.length))
        throw Error("不完整的三角网格 "+x.code);
      data.set(x.asset,m);
    }
    return data.get(x.asset);
  }
  const records=Object.values(catalog).filter(x=>x.id);
  const library={};
  const extras={...refs,...Object.fromEntries([187,227,277,327].map(n=>["rail"+n,"FJ.AE.KZG."+n]))};
  for(const [name,code] of Object.entries(extras)){
    const ref=Object.values(catalog).find(v=>v.code===code&&v.modelCode===code&&v.version===1);
    if(!ref)throw Error("找不到 AE 配套模型 "+code);
    library[name]=mesh(ref);
  }
  const cad=new Map();
  return {records,library,mesh,base(key){
    if(!cad.has(key))cad.set(key,read(out+"/base/"+key+"/cabinet.json"));
    return cad.get(key);
  }};
}

// Check new cut centres on the mesh, independently of the machining list.
export function probe(scene){
  const {base,doors,plan:{spec:s},review}=scene;
  const mirrored=s.model==="AE-101"&&s.hinge==="right";
  const ray=new T.Raycaster(),faults=[];
  let checked=0;
  base.updateMatrixWorld(true);
  for(const {face,u,v,kind,id} of review.rows){
    if(kind!=="开孔"||face==="returns")continue;
    let mesh,origin,dir,t;
    if(face.startsWith("door")){
      const right=face==="door_right"||mirrored,door=doors[right?"right":"left"];
      mesh=door.userData.sketch??door.userData.sheet;
      origin=door.localToWorld(new T.Vector3(right?panelSize(s).width-u:u,-1,v));
      dir=new T.Vector3(0,1,0);
      t=s.gauge;
    }else{
      const cap=face==="top"||face==="bottom";
      t=cap?s.structure.panel[face]:s.frameGauge;
      const plane=cabinetPlane(s,face,t);
      origin=new T.Vector3(...plane.at(u,v));
      dir=new T.Vector3();dir.setComponent(plane.axis,Math.sign(plane.inside-plane.outside));
      origin.sub(dir);
      mesh=base.children.find(o=>o.isMesh&&o.userData.surface===(cap?face:"back"));
    }
    if(!mesh){faults.push(id+" 缺板面");continue;}
    ray.far=t+2;ray.set(origin,dir);checked++;
    if(ray.intersectObject(mesh,false).length)faults.push(id+" "+face+" 孔心仍有板材");
  }
  return {checked,faults};
}

// For each cut, sample both sides of the declared boundary, through the actual
// thickness of just the board. Test folded returns separately from the wrap.
export function survey(scene){
  const {base,doors,plan:{spec:s},review}=scene;
  const mirrored=s.model==="AE-101"&&s.hinge==="right";
  const ray=new T.Raycaster(),hits=[],faults=[],failures=[];
  let checked=0,inside=0,outside=0,folds=0;
  scene.close();
  for(const row of review.rows){
    if(row.kind!=="开孔")continue;
    const {face,id}=row;
    let mesh,at,dir=new T.Vector3(0,1,0),t=s.frameGauge;
    if(face==="returns"){
      mesh=base.getObjectByName("returns")?.children[row.u>s.width/2?1:0];
      at=(u,v)=>new T.Vector3(u,20,v);
      folds++;
    }else if(face.startsWith("door")){
      const right=face==="door_right"||mirrored,door=doors[right?"right":"left"];
      mesh=door.userData.sketch??door.userData.sheet;
      at=(u,v)=>door.localToWorld(new T.Vector3(right?panelSize(s).width-u:u,0,v));
      t=s.gauge;
    }else{
      const cap=face==="top"||face==="bottom";
      if(cap)t=s.structure.panel[face];
      const plane=cabinetPlane(s,face,t);
      dir.set(0,0,0).setComponent(plane.axis,Math.sign(plane.inside-plane.outside));
      at=(u,v)=>new T.Vector3(...plane.at(u,v));
      mesh=base.children.find(o=>o.isMesh&&o.userData.surface===(cap?face:"back"));
    }
    const ring=outline(row),n=ring.length;
    if(!mesh||n<3){faults.push(id+" 缺少板面或轮廓");continue;}
    checked++;
    ray.far=t+1.5;
    const inspect=(x,y,solid)=>{
      if(solid)outside++;else inside++;
      const start=at(x,y).sub(dir);
      hits.length=0;
      ray.set(start,dir);
      ray.intersectObject(mesh,false,hits);
      if(!!hits.length!==solid){
        const msg=face+" "+id+(solid?" 孔外缺料":" 孔内未穿");
        if(!faults.includes(msg)){
          faults.push(msg);failures.push([id,face,x,y,solid]);
        }
      }
    };
    const sense=Math.sign(ring.reduce((area,p,i)=>area+p.cross(ring[(i+1)%n]),0));
    const stride=Math.max(1,Math.floor(n/12));
    if(row.shape!=="profile")inspect(row.u,row.v,false);
    for(let i=0;i<n;i++){
      const p=ring[i],q=ring[(i+1)%n],d=q.clone().sub(p);
      if(i%stride&&d.length()<1)continue;
      const eps=Math.min(.22,row.width*.05,row.height*.05)/d.length()*sense;
      for(const f of d.length()>24?[.12,.5,.88]:[.5]){
        const x=p.x+f*d.x,y=p.y+f*d.y;
        inspect(x-eps*d.y,y+eps*d.x,false);
        inspect(x+eps*d.y,y-eps*d.x,true);
      }
    }
  }
  return {checked,folds,inside,outside,faults,failures};
}

// Evaluate the actual articulated transforms, including the lead of the right
// door and the release stroke. Do not force an invalid build through the stops.
export function cycle(scene,row){
  if(row.warnings.length)return {poses:0,restored:false};
  const {base,doors,pieces,review}=scene;
  const goal={...review.end,release:1},trace=[closed,...advance(closed,goal,Infinity),...advance(goal,closed,Infinity)];
  scene.close();
  const objects=[];
  base.traverseVisible(o=>{if(o.isMesh)objects.push(o);});
  const home=objects.map(o=>o.matrixWorld.clone());
  const fixed=pieces.filter(p=>p.fixed&&!p.m.inner).map(p=>[p.obj,p.obj.matrixWorld.clone()]);
  let poses=0,stroke=0;
  for(let i=1;i<trace.length;i++){
    const a=trace[i-1],b=trace[i],n=Math.max(1,Math.ceil(Math.max(Math.abs(b.left-a.left)*2,Math.abs(b.right-a.right)*2,Math.abs(b.release-a.release)*90)));
    for(let j=1;j<=n;j++){
      const mix=key=>j===n?b[key]:a[key]+(b[key]-a[key])*j/n;
      const q={left:mix("left"),right:mix("right"),release:mix("release")};
      scene.pose(q);
      if(q.release!==1&&(q.left||q.right))throw Error("未解锁先开门");
      if(q.release!==a.release)stroke++;
      for(const [hand,door] of Object.entries(doors)){
        if(Math.abs(Math.abs(door.parent.rotation.z)-q[hand]*Math.PI/180)>.00001)throw Error("外门转角不符");
      }
      if(fixed.some(([obj,world])=>!obj.matrixWorld.equals(world)))throw Error("固定件发生位移");
      poses++;
    }
  }
  const restored=objects.every((o,i)=>o.matrixWorld.elements.every((value,k)=>Math.abs(value-home[i].elements[k])<.00001));
  if(!restored)scene.faults.push("回锁后未恢复初始姿态");
  return {poses,stroke,restored,meshes:objects.length,trace};
}

function box(obj){
  const b=new T.Box3().setFromObject(obj,true);
  return [...b.min.toArray(),...b.max.toArray()].map(v=>Math.round(v*1000)/1000);
}
function geometryCount(obj){
  let n=0;
  obj.traverseVisible(o=>{if(o.isMesh)n+=(o.geometry.index??o.geometry.attributes.position).count/3;});
  return n;
}
const centroid=(b,i)=>(b[i]+b[i+3])/2;
const valid=b=>b.every(Number.isFinite)&&[0,1,2].every(i=>b[i+3]>b[i]);
export function build(row,assets){
  const sheet=row.plan,cabinet=assets.base(row.base);
  if(!sheet)throw Error(row.error);
  const plan=planAssembly(sheet,assets.records);
  const {mounts,spec:s}=plan;
  if(!matchesCabinet(s,cabinet))throw Error("基础 CAD 尺寸或门向不符");
  const review=inspectCabinet(sheet,plan);
  const {base,doors}=enclosure(s,cabinet,true,true,true,true);
  const hinges=mounts.filter(m=>m.hardware==="hinge");
  jointGeometry(base,doors,s,hinges,true);
  if(sheet.linkage)sealPaths(s,doors,sheet.linkage.settings,false);
  const pieces=[],target=[],faults=[];
  const {width:w}=panelSize(s);
  const control=s.structure?.controls;
  const rig=control&&enabled(control.config)?buildRig(s,control,assets.library):undefined;
  if(rig)base.add(rig.root);
  for(const m of mounts){
    const fixed=fixedToBody(m),parent=fixed?base:doors[m.hand];
    if(!parent)throw Error("缺少安装面 "+m.id);
    const obj=accessory(assets.mesh(m.material),m,s);
    parent.add(obj);
    locate(obj,m,s,false);
    const piece={obj,m,fixed,selected:row.targetIds?.includes(m.material.id)||m.material.id===row.item||
      (row.code==="MS813"&&m.material.code==="30102000002")};
    pieces.push(piece);
    if(piece.selected)target.push(obj);
  }
  lockDoors(base,doors,s,mounts,[]);
  if(row.phase==="extra"||row.targetIds){
    if(rig)target.push(rig.root);
    base.traverse(o=>{
      if(/^[lv]\d+$/.test(o.userData.pick)||o.userData.entry!==undefined)target.push(o);
    });
    if(row.code==="brace")for(const d of Object.values(doors)){
      for(const o of d.children)if(o.isMesh&&o!==d.userData.sheet&&o!==d.userData.sketch){
        const b=box(o);if(b[5]-b[2]>s.height*.65&&b[3]-b[0]<60)target.push(o);
      }
    }
  }
  const highlights=new Set();
  for(const obj of target)obj.traverseVisible(o=>{if(o.isMesh)highlights.add(o);});
  function setPose(q){
    if(doors.left)doors.left.parent.rotation.z=-T.MathUtils.degToRad(q.left);
    if(doors.right)doors.right.parent.rotation.z=T.MathUtils.degToRad(q.right);
    for(const {obj,m} of pieces)drive(obj,m,s,q.release,defaultMotion);
    base.getObjectByName("ms830-drive")?.userData.slide(q.release);
    if(row.motion){
      const door=sheet.fixingPlan?.innerDoor; // Optional on baseline cabinets.
      for(const {m,obj} of pieces)if(m.inner&&door)
        placeInner(obj,m.inner,{mode:"cabinet",pivot:door.pivot,angle:q.inner??0});
    }
    rig?.pose(q);
    base.updateMatrixWorld(true);
  }
  setPose(closed);
  const initial=pieces.map(({obj})=>box(obj));
  const gross=geometryCount(base);
  const positions=[];
  for(const [i,{m,obj,selected}] of pieces.entries()){
    const bounds=initial[i];
    if(!valid(bounds)||geometryCount(obj)<1)faults.push(m.material.name+" 模型为空或坐标无效");
    if(!selected)continue;
    positions.push({code:m.material.code,hand:m.hand,anchor:[m.x,m.y],bounds});
    if(m.hardware==="hinge"&&Math.abs(centroid(bounds,2)-m.y)>5)faults.push("铰链高度与轴线不符");
    if(m.profile==="lock"&&!m.direction&&!(bounds[1]<0&&bounds[4]>s.gauge))faults.push("锁体内外向异常");
    if(m.profile==="box"&&m.rule.side==="inside"){
      // Screw heads intentionally protrude. Check the actual supplied body separately.
      const body=box(obj.children[0]);
      if(!valid(body)||body[1]<s.gauge-.2)faults.push("资料盒穿出门板");
      if(m.fastening?.mode==="screw"&&!m.issue&&bounds[1]>=0)faults.push("外侧缺少螺钉头");
    }
    if(m.hand==="left"&&s.model==="AE-101"&&!m.hardware&&!m.inner&&m.profile==="lock"&&centroid(bounds,0)<w/2)faults.push("左铰链锁边错误");
    if(m.hand==="right"&&m.profile==="lock"&&s.model==="AE-101"&&centroid(bounds,0)>w/2)faults.push("右铰链锁边错误");
  }
  const record=sheet.rows.find(r=>!r.depth&&r.id===row.item);
  const planned=pieces.filter(p=>p.selected).length;
  if(record&&record.perUnit!==planned)faults.push("应装 "+record.perUnit+"，实际 "+planned);
  if(!highlights.size)faults.push("没有生成目标几何体");
  const opened={left:Math.min(90,review.end.left),right:Math.min(90,review.end.right),release:1};
  setPose(opened);
  const after=pieces.map(({obj})=>box(obj));
  for(const [i,p] of pieces.entries()){
    if(!p.selected)continue;
    const moved=initial[i].some((v,k)=>Math.abs(v-after[i][k])>.02);
    if(p.fixed===moved)faults.push(p.fixed?"固定件随外门移动":"随门件未跟随门轴");
  }
  setPose(closed);
  if(pieces.some(({obj},i)=>box(obj).some((v,k)=>Math.abs(v-initial[i][k])>.01)))faults.push("回锁后坐标偏移");
  const counts=Object.fromEntries(["开孔","种焊","原图","定位"].map(k=>[k,review.rows.filter(r=>r.kind===k).length]));
  return {plan,review,base,doors,pieces,rig,highlights,faults,positions,gross,counts,planned,record,opened,
          pose:setPose,close:()=>setPose(closed),dispose:()=>disposeTree(base)};
}
