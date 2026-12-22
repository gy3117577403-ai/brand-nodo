import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {planAssembly,fixedToBody}=await import("../arc-segmented-control/src/assembly-layout.ts");
const {initialRule}=await import("../arc-segmented-control/src/fitting-layout.ts");
const {defaultLink}=await import("../arc-segmented-control/src/ae-linkage.ts");
const {lockPattern,kindOf}=await import("../arc-segmented-control/src/lock-pattern.ts");
const {accessory,locate,enclosure,lockDoors,disposeTree,sealPaths}=await import("../arc-segmented-control/src/fitting-geometry.ts");
const {socket}=await import("../arc-segmented-control/src/structure-geometry.ts");
const {jointGeometry}=await import("../arc-segmented-control/src/hinge-geometry.ts");
const {rememberPiece,readAssembly}=await import("../arc-segmented-control/src/explosion-scene.ts");
const {checkAssembly,pointOf,installationResult}=await import("../arc-segmented-control/src/explosion-check.ts");
const {assemblyTree,itemId,pathTo,presented,treeOrder,caption,initialSelection,canInspect}=await import("../arc-segmented-control/src/explosion-tree.ts");
const {windowAt}=await import("../arc-segmented-control/src/mount-faces.ts");
const {inspectPlacement,measureText}=await import("../arc-segmented-control/src/explosion-dimensions.ts");
const {advance,positions,collapse,reveal,nextLevel}=await import("../arc-segmented-control/src/explosion-motion.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
const {defaultFixing}=await import("../arc-segmented-control/src/fixing-layout.ts");
const {exportList}=await import("../arc-segmented-control/src/explosion-export.ts");
const {coordinate,resizeBounds,projectHoles,drawingFrame}=await import("../arc-segmented-control/src/profile-geometry.ts");
const {hingeTravel}=await import("../arc-segmented-control/src/hinge-travel.ts");
const {inspectCabinet}=await import("../arc-segmented-control/src/cabinet-review.ts");
const {problems,blocks}=await import("../arc-segmented-control/src/ae-issues.ts");
const {axisOf,frontOf}=await import("../arc-segmented-control/src/hinge-layout.ts");
const {goalPose}=await import("../arc-segmented-control/src/lock-motion.ts");
const {default:profile}=await import("../arc-segmented-control/src/ae-linkage.json",{with:{type:"json"}});
hook.deregister();

test("随动段保留两端，孔组基准随投影更新并报告越界",()=>{
  const dim={axis:0,source:"width",value:-500,ends:10,step:{by:"width",cut:650,value:-490}};
  const bounds=[[0,0,0],[100,60,5]];
  const rule={sizes:[dim],links:[],holes:[]};
  const resolve=width=>resizeBounds(rule,bounds,[50,30,0],{width},500,700);
  assert.equal(resolve(649).spans[0],149);
  const right={model:"AE-101",hinge:"right"};
  assert.deepEqual(drawingFrame("left","right",right),{face:"right",flipX:true,flipY:false});
  assert.deepEqual(drawingFrame("mount","right",right),{face:"mount",flipX:true,flipY:false});
  assert.deepEqual(drawingFrame("top","right",right),{face:"top",flipX:true,flipY:true});
  assert.deepEqual(drawingFrame("door","right",{model:"AE-202"}),{face:"door_right",flipX:true,flipY:false});
  const part=resolve(650),stretch=part.stretch[0];
  assert.equal(part.spans[0],160);
  assert.equal(coordinate(50,stretch),50);
  assert.equal(coordinate(10,stretch)-coordinate(0,stretch),10);
  assert.equal(coordinate(100,stretch)-coordinate(90,stretch),10);
  assert.match(resolve(510).issue,/保留量/);
  const slot={type:"rect",width:10,height:5,x:10,y:12,across:"right",vertical:"top",nx:2,ny:2,dx:30,dy:20,points:[]};
  const layout=h=>projectHoles({...rule,holes:[h]},[21,23,181,83],200,100);
  assert.deepEqual(layout(slot).marks.map(p=>[p.x,p.y]),[[171,71],[171,51],[141,71],[141,51]]);
  assert.match(layout({...slot,x:-50}).issue,/超出/);
  assert.match(layout({...slot,x:20,type:"polygon",points:[[-17,0],[18,0],[18,5]]}).issue,/重叠/);
});

test("装配核对独立验证自定义孔组，缺少尺寸快照或导入轮廓不能升格",t=>{
  const h={type:"circle",width:2,height:2,across:"center",vertical:"center",x:2,y:0,nx:2,ny:1,dx:4,dy:0,points:[]};
  const profile={sizes:[{axis:0,source:"fixed",value:14,ends:1,step:null}],holes:[h],links:[]};
  const r=record("new","new","panel",[10,10,7]);
  r.fitting.bounds=[[-5,-5,0],[5,5,7]];
  r.fitting.rules["AE-101"]={enabled:true,face:"right",side:"outside",turn:0,across:"center",vertical:"center",x:0,y:0};
  r.fitting.datum={mode:"fixed",surface:"door",normal:[0,0,1],pin:[0,0,0],offset:0,pitch:0,twist:0,profile};
  const sheet=sample("AE-101",[[r]]),row=sheet.rows[0];
  row.mountLink={instances:[{profile:{spans:[14,10,7],holes:2}}]};
  row.mountEdition={number:2,revision:3,moves:{},profile};
  const f=fixture(t,sheet),m=f.plan.mounts[0];
  const holes=m.pose.profile.marks.map(({x,y},i)=>({face:"door",id:"P"+i,type:"circle",diameter:2,
    u:595-x,v:y,anchor:"left",anchorV:"bottom",sourceId:"drawing",sourceContourId:i}));
  assert.equal(f.check()[0].result,"规则一致");
  const match=f.check({holes})[0];
  assert.ok(match.evidence,match.reason);
  assert.equal(match.result,"规则一致");
  assert.equal(f.check({holes:[holes[0],{...holes[1],diameter:3}]})[0].result,"孔位不符");
  delete row.mountLink;
  assert.equal(f.check({holes})[0].result,"待确认");
});

const mesh={parts:[{vertices:[[-5,-5,0],[5,-5,0],[0,5,0],[0,5,7]],triangles:[[0,1,2],[1,2,3]]}]};
function record(code,modelCode="AE-PUR-"+code,template="panel",size=null){
  const rules=Object.fromEntries(["AE-101","AE-202"].map(model=>[model,initialRule(template,model,modelCode)]));
  return {id:code,code,name:code,version:1,modelCode,modelStatus:"available",meshUrl:"fixture",fitting:{size,rules,revision:0,template}};
}
const small=record("30102000002","JN-MS813-ZINC","lock",[31,35,35]);
const large=record("30104000002","JN-MS821-PLASTIC","lock",[28,117,28]);
const tube=record("30209000002"),hinge=record("30209000001");
const box=record("FJ.A4","FJ.A4","box",[270,230,30]);
function sample(model="AE-101",items=[[small]]){
  const dual=model==="AE-202";
  const spec={model,width:dual?1000:600,height:800,depth:250,hinge:dual?"both":"right",thickness:2};
  const rows=items.map(([r,n=1,depth=0])=>({...structuredClone(r),path:r.id,depth,perUnit:n,quantity:7*n,unit:"件",measure:"piece",modelVersion:r.version}));
  const count=dual?4:2;
  return {spec,units:7,rows,linkage:{settings:defaultLink},hingePlan:{version:1,count,tubeCount:count,top:65,bottom:65,levels:[65,735],issue:""}};
}
// Feed the same stage functions as the workbench. Faults below change only these
// detached fixtures, never the expected results or a saved engineering project.
function fixture(t,sheet,{locks,records=sheet.rows,items=[],catalog}={}){
  const build=()=>planAssembly(sheet,records,items,false,2,undefined,locks);
  if(!sheet.lockPlan)sheet.lockPlan=build().mounts.filter(m=>kindOf(m)).map(m=>({
    id:m.id,hand:m.hand,kind:kindOf(m),x:m.x,y:m.y,rule:m.rule,holes:lockPattern(m,build().spec),issue:""
  }));
  const plan=build(),{base,doors}=enclosure(plan.spec,undefined,true,true,!!catalog);
  if(catalog)jointGeometry(base,doors,plan.spec,plan.mounts.filter(m=>m.hardware==="hinge"),false);
  const pieces=new Map(),assets={};
  t.after(()=>disposeTree(base));
  for(const m of plan.mounts){
    const model=assets[m.material.id]=catalog?.[m.material.id]??mesh;
    const object=accessory(model,m,plan.spec),p={mesh:model,object,shape:""};
    (fixedToBody(m)?base:doors[m.hand]).add(object);
    locate(object,m,plan.spec,false);rememberPiece(p,m);pieces.set(m.id,p);
  }
  lockDoors(base,doors,plan.spec,plan.mounts,[]);
  const input=(extra={})=>({sheet,plan,items,locks,assets,errors:{},paused:[],reading:readAssembly(base,doors,pieces,false),...extra});
  return {plan,pieces,base,doors,input,check:extra=>checkAssembly(input(extra))};
}
test("AE-101 · 规则自动开孔只能规则一致；独立导入孔、孔面冲突、同源孔及干涉分别处理",t=>{
  const sheet=sample(),f=fixture(t,sheet),lock=sheet.lockPlan[0];
  const [row]=f.check();
  assert.equal(row.result,"规则一致",row.reason);
  assert.match(row.reason,/待确认/);
  assert.deepEqual(pointOf(row.target).toArray(),[55,0,400]);
  const hole={...lock.holes[0],id:"H12",sourceId:"external",sourceContourId:9};
  lock.reused=["H12"];lock.holes=[];
  assert.equal(f.check({holes:[hole]})[0].result,"已核对");
  assert.equal(f.check({holes:[{...hole,face:"door_right"}]})[0].result,"孔位不符");
  assert.equal(f.check({holes:[{...hole,width:38}]})[0].result,"孔位不符");
  assert.equal(f.check({holes:[{...hole,sourceId:undefined}]})[0].result,"规则一致");
  assert.equal(f.check({holes:[hole,{...hole,id:"H13"}]})[0].result,"规则一致");
  assert.equal(f.check({holes:[hole,hole]})[0].result,"规则一致");
  assert.equal(f.check({holes:[hole],issues:[{target:lock.id,title:"装配干涉"}]})[0].result,"待确认");
});
test("独立手工孔须有可还原的门板标注，复制孔和过期基准不能确认",t=>{
  const sheet=sample(),f=fixture(t,sheet),lock=sheet.lockPlan[0];
  const h={...lock.holes[0],id:"H11"};
  lock.holes=[];lock.reused=[h.id];
  const board={model:"AE-101",doorHinge:"right",reverseU:true,width:595,height:794};
  const datum={reference:{kind:"corner",corner:"左下"},horizontal:595-h.u,vertical:h.v};
  const check=p=>f.check({holes:[{...h,manualPlacement:p}]})[0].result;
  assert.equal(check({board,datum}),"已核对");
  assert.equal(check({board,datum,copiedFrom:"H7"}),"规则一致");
  assert.equal(check({board:{...board,width:590},datum}),"规则一致");
  assert.equal(check({board,datum:{...datum,vertical:15}}),"规则一致");
});
test("AE-101 · 背板按右铰镜像由模型原位反算，不能直接采信固定方案中的孔心",t=>{
  const wall=record("FJ.AE.HDXBGJ","FJ.AE.HDXBGJ"),sheet=sample("AE-101",[[wall]]);
  const station={kind:"wall",item:wall.id,index:0,face:"back",source:"manual",holeId:"H10",
    x:555,y:250,z:730,u:45,v:730,diameter:8.5,turn:0,issue:""};
  sheet.fixingPlan={stations:[station],holes:[],issues:[],wrap:2};
  sheet.linkage={settings:{...defaultLink,fixing:undefined}};
  const f=fixture(t,sheet);
  const hole={type:"circle",id:"H10",face:"back",u:45,v:730,diameter:8.5,sourceId:"rear",sourceContourId:9};
  const [row]=f.check({holes:[hole]});
  assert.equal(row.result,"已核对",row.reason);
  station.u=555;
  assert.equal(f.check({holes:[{...hole,u:555}]})[0].result,"孔位不符");
});
test("AE-101 · 单件分别检测平移、原点不动的旋转与已加载模型真实缺件",t=>{
  const f=fixture(t,sample()),o=f.pieces.get(small.id+"/0").object;
  o.position.x+=6;
  const [moved]=f.check();
  assert.equal(moved.result,"位置偏差");assert.equal(moved.delta,6);
  o.position.x-=6;o.rotateZ(Math.PI/2);
  const [turned]=f.check();
  assert.equal(turned.result,"位置偏差");assert.ok(Math.abs(turned.angle-90)<1e-6);
  o.removeFromParent();
  assert.equal(f.check()[0].result,"缺件");
  assert.equal(f.check({paused:[small.id+"/0"]})[0].result,"待确认");
  assert.equal(f.check({assets:{}})[0].result,"待确认");
  assert.equal(f.check({errors:{[small.id]:"加载失败"}})[0].result,"待确认");
  disposeTree(o);
});
test("未建模、占位、未登记工程定位和总成子项不算缺件",t=>{
  const sheet=sample("AE-101",[[small],[box],[tube,2,1]]);
  delete sheet.rows[0].modelVersion;
  sheet.rows[1].fitting.placeholder=true;
  const rows=fixture(t,sheet).check();
  assert.equal(rows.length,2);assert.ok(rows.every(r=>r.result==="待确认"));
  assert.match(rows[0].reason,/未建模/);assert.match(rows[1].reason,/占位/);
  const manual=fixture(t,sample(),{items:[{id:small.id,version:1,placement:{u:32,v:81}}]});
  assert.match(manual.check()[0].reason,/原工程定位/);
});
test("AE-202 · 同型号四处铰链及四处铰链管逐件对应，门扇父级、单件缺失和重复可区分",t=>{
  const f=fixture(t,sample("AE-202",[[hinge,4],[tube,4]]));
  jointGeometry(f.base,f.doors,f.plan.spec,f.plan.mounts.filter(m=>m.hardware==="hinge"),false);
  const rows=f.check();
  assert.equal(rows.length,8);assert.equal(new Set(rows.map(r=>r.no)).size,8);
  assert.ok(rows.every(r=>r.result==="规则一致"),JSON.stringify(rows.map(r=>r.reason)));
  assert.deepEqual(rows.slice(4).map(r=>r.parent),["left","right","left","right"]);
  const right=f.pieces.get(tube.id+"/1").object;
  f.doors.left.add(right);
  assert.match(f.check()[5].reason,/实际挂接/);
  const displaced=f.input(),rowsMoved=checkAssembly(displaced);
  const tree=assemblyTree(f.plan.spec,displaced.reading,rowsMoved);
  assert.equal(tree.nodes.get(itemId(rowsMoved[5])).parent.id,"left");
  right.removeFromParent();
  const missing=f.check();assert.deepEqual(missing.filter(r=>r.result==="缺件").map(r=>r.key),[tube.id+"/1"]);
  f.doors.right.add(right);
  const duplicate=right.clone();f.doors.right.add(duplicate);
  const checks=f.check();
  assert.equal(checks[5].result,"实例冲突");assert.equal(checks.at(-1).result,"多出");
});
test("AE-101 · 轴销及门侧滚轮不能冒充已装铰链，待核模型与独立原孔相符也不升级结论",t=>{
  const sheet=sample("AE-101",[[hinge,2],[small]]);
  sheet.hingePlan.tubeCount=0;sheet.rows[1].modelStatus="pending";
  const f=fixture(t,sheet);
  jointGeometry(f.base,f.doors,f.plan.spec,f.plan.mounts.filter(m=>m.hardware==="hinge"),false);
  const l=sheet.lockPlan[0],h={...l.holes[0],id:"H53",sourceId:"A",sourceContourId:8};
  l.holes=[];l.reused=[h.id];
  const rows=f.check({holes:[h]});
  assert.equal(rows.length,3);assert.equal(rows[2].result,"规则一致");
  assert.match(rows[2].reason,/模型待工程核对/);
  const o=f.pieces.get(hinge.id+"/0").object;
  o.removeFromParent();assert.equal(f.check()[0].result,"缺件");disposeTree(o);
});
test("AE-202 · MS821 右门镜像孔组必须完整且唯一，单个自动孔不能替代独立依据",t=>{
  const sheet=sample("AE-202",[[large]]),f=fixture(t,sheet),lock=sheet.lockPlan[0];
  const holes=lock.holes.map((h,i)=>({...h,id:"D"+i,sourceId:"dxf",sourceContourId:i}));
  assert.equal(holes.length,3);assert.ok(holes.every(h=>h.face==="door_right"));
  lock.reused=holes.map(h=>h.id);lock.holes=[];
  const row=f.check({holes})[0];
  assert.equal(row.result,"已核对",row.reason);
  lock.reused.pop();
  assert.equal(f.check({holes})[0].result,"规则一致");
  lock.reused.push(holes[0].id);
  assert.notEqual(f.check({holes})[0].result,"已核对");
});
test("AE-202 · 整柜展开让出两侧铰链，锁跟随右门且只继承一次门板位移",t=>{
  const f=fixture(t,sample("AE-202",[[hinge,4],[tube,4],[small]])),c=f.input(),rows=checkAssembly(c);
  const tree=assemblyTree(f.plan.spec,c.reading,rows),{root,nodes,spec}=tree;
  const left=nodes.get("left"),right=nodes.get("right"),lock=nodes.get(itemId(rows.at(-1)));
  const frame=nodes.get(itemId(rows[0])),tubeL=nodes.get(itemId(rows[4])),tubeR=nodes.get(itemId(rows[5]));
  assert.equal(left.offset.x,-right.offset.x);
  assert.ok(right.offset.x-spec.width/2>Math.abs(frame.offset.x));
  const first=nextLevel(tree,new Set()),progress=new Map();
  assert.deepEqual([...first],[root.id]);assert.equal(presented(lock,first),right);
  const second=reveal(first,lock);
  advance(tree,progress,second,440);
  const middle=positions(tree,progress,1);
  assert.ok(middle.get(lock).equals(middle.get(right)));
  assert.ok(middle.get(lock).x>0&&middle.get(lock).x<right.offset.x);
  assert.equal(middle.get(nodes.get("mount")).length(),0);
  advance(tree,progress,second,130);
  const later=positions(tree,progress,1);
  assert.ok(later.get(right).x>spec.width/2&&later.get(nodes.get("mount")).y<0);
  assert.ok(later.get(lock).equals(later.get(right)));
  advance(tree,progress,second,Infinity);
  const final=positions(tree,progress,1);
  assert.ok(final.get(lock).equals(right.offset.clone().add(lock.offset)));
  assert.ok(lock.offset.x===0&&lock.offset.z===0&&lock.offset.y<-spec.depth);
  assert.ok(final.get(tubeR).x>right.offset.x);assert.ok(final.get(tubeL).equals(left.offset));
  assert.equal(final.get(frame).length(),0);
  assert.equal(final.get(nodes.get("body/skin")).length(),0);
  assert.equal(presented(lock,second),lock);
});
test("AE-101 · 左门与安装板按实件拆解，开合中途反向、切分支、复原和减少动效",t=>{
  const sheet=sample("AE-101",[[hinge,2],[tube,2]]);
  sheet.spec.hinge="left";
  const f=fixture(t,sheet),c=f.input(),rows=checkAssembly(c);
  const tree=assemblyTree(f.plan.spec,c.reading,rows),{root,nodes}=tree;
  assert.equal(nodes.has("right"),false);assert.ok(nodes.get("mount").surfaces.length);
  const left=nodes.get("left"),a=nodes.get(itemId(rows[2])),p=new Map(),first=nextLevel(tree,new Set());
  const full=nextLevel(tree,first);
  advance(tree,p,full,Infinity);
  assert.ok(positions(tree,p,.5).get(a).equals(left.offset.clone().add(a.offset).multiplyScalar(.5)));
  const rest=collapse(tree,full,left);
  advance(tree,p,rest,210);const u=p.get(left.id);
  advance(tree,p,full,90);
  assert.ok(p.get(left.id)>u&&p.get(left.id)<1);assert.equal(p.get(root.id),1);
  advance(tree,p,new Set(),80);assert.equal(p.get(root.id),1);
  for(let i=0;i<3;i++){
    assert.equal(advance(tree,p,full,Infinity),false);
    assert.equal(advance(tree,p,new Set(),Infinity),false);
    for(const offset of positions(tree,p,1).values())assert.equal(offset.length(),0);
  }
});
test("AE-101 · 底座焊件沿用一条配料且仅在总成展开后分离",t=>{
  const item=record(outfitCodes.base,outfitCodes.base),sheet=sample("AE-101",[[item]]);
  sheet.spec.depth=300;
  const part={kind:"base",index:0,item:item.id,face:"bottom",gauge:2,width:599,depth:280,
    height:100,front:20,pitchX:478,pitchY:206.6,issue:"",points:[]};
  sheet.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[part]}};
  const f=fixture(t,sheet),c=f.input(),rows=checkAssembly(c),tree=assemblyTree(f.plan.spec,c.reading,rows);
  const frame=tree.nodes.get(itemId(rows[0]));
  assert.equal(rows.length,1);assert.equal(frame.parent,tree.root);
  assert.deepEqual(frame.children.map(n=>n.name),["底座焊件 1","底座焊件 2"]);
  const [a,b]=frame.children;
  assert.ok(a.surfaces.length&&b.surfaces.length);
  assert.equal(a.surfaces.length+b.surfaces.length,rows[0].instance.surfaces.length);
  const p=new Map([[tree.root.id,1]]),fit=positions(tree,p,1);
  assert.ok(fit.get(a).z<0&&fit.get(a).equals(fit.get(b)));
  p.set(frame.id,1);
  const split=positions(tree,p,1);
  assert.ok(split.get(a).x>0&&split.get(b).x<0);
});
test("AE-101 · 选配盖板跟随焊件，第四级单独分离并核对实际孔位",async t=>{
  const base=record(outfitCodes.base,outfitCodes.base),cover=record(outfitCodes.cover,outfitCodes.cover);
  const sheet=sample("AE-101",[[cover,2],[base]]);
  const box={kind:"base",item:base.id,index:0,face:"bottom",gauge:2,width:599,depth:230,height:100,
    front:20,left:.5,pitchX:478,pitchY:156.6,issue:"",points:[]};
  const caps=["front","left"].map((side,index)=>({kind:"cover",index,side,item:cover.id,face:"bottom",width:174,
    height:72,depth:1.5,issue:"",points:[],parent:base.id,frame:box,
    seat:{member:index?"two":"one",side,host:base.id,version:1,pitch:[160,60],window:[150,50],margins:[12,11]}}));
  const moves={0:[2,-3,0,0,0,2]};
  sheet.rows[1].mountEdition={number:2,version:1,revision:2,moves};
  sheet.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[box,...caps]}};
  const f=fixture(t,sheet),c=f.input(),lines=checkAssembly(c),tree=assemblyTree(f.plan.spec,c.reading,lines);
  assert.equal(lines.length,3);
  const [a,b,root]=lines.map(r=>tree.nodes.get(itemId(r)));
  assert.equal(a.parent,root.children[0]);assert.equal(b.parent,root.children[1]);
  assert.equal(a.depth,4);assert.equal(a.name,"底座盖板 · 后窗");
  assert.match(inspectPlacement(lines[0],c).note,/焊件 1 · 后窗.*174 × 72/);
  const frame=f.pieces.get(lines[2].key).object;
  const side=frame.children.find(o=>o.userData.windowFace?.name==="right");
  const {Raycaster,Vector3}=await import("three");
  const ray=x=>new Raycaster(side.localToWorld(new Vector3(x,-20,50)),new Vector3(0,1,0).transformDirection(side.matrixWorld)).ray;
  assert.equal(windowAt(frame,ray(115),Infinity,true),"right");
  assert.equal(windowAt(frame,ray(20),Infinity,true),undefined);
  assert.equal(windowAt(frame,ray(115),10,true),undefined);
  for(const r of lines.slice(0,2))assert.equal(r.result,"规则一致",r.reason);
  const p=new Map([[tree.root.id,1],[root.id,1]]);
  let pose=positions(tree,p,1);
  assert.ok(pose.get(a).equals(pose.get(a.parent))&&pose.get(b).equals(pose.get(b.parent)));
  p.set(a.parent.id,1);pose=positions(tree,p,1);
  assert.ok(pose.get(a).y>pose.get(a.parent).y&&pose.get(b).equals(pose.get(b.parent)));
  const plate=f.pieces.get(lines[0].key);
  plate.object.position.x+=1;
  assert.equal(f.check()[0].result,"位置偏差");
  f.pieces.delete(lines[0].key);f.base.remove(plate.object);disposeTree(plate.object);
  assert.equal(f.check()[0].result,"缺件");
  assert.equal(f.check({errors:{[cover.id]:"模型读取失败"}})[0].result,"待确认");
});
function localCanopy(){
  const item={...record(outfitCodes.weld,outfitCodes.weld),applicable:false,targets:["AE-101"]};
  const sheet=sample("AE-202",[[item]]);
  sheet.rows[0].mountEdition={number:0,revision:0,local:true,version:1,count:1,moves:{"0":[0,0,0,0,0,2]}};
  const roof={kind:"weld",index:0,item:item.id,face:"top",gauge:1.5,width:1010,depth:270,
    height:50,front:0,pitchX:959,pitchY:120,issue:"",points:[]};
  sheet.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[roof]}};
  return {item,sheet};
}

test("AE-202 · 仅本柜防雨顶按试装方向装入整柜和爆炸视图，移出后不沿用",t=>{
  const {item,sheet}=localCanopy();
  const f=fixture(t,sheet,{records:[item]}),[mount]=f.plan.mounts;
  assert.deepEqual(f.plan.checks,[]);
  assert.equal(f.plan.mounts.length,1);
  assert.deepEqual(mount.editionPose,[0,0,0,0,0,2]);
  assert.deepEqual([mount.outfit.width,mount.outfit.depth,mount.outfit.pitchY],[1010,270,120]);
  assert.equal(mount.outfit.roofSeat,undefined);
  assert.ok(fixedToBody(mount));
  const c=f.input(),rows=checkAssembly(c),tree=assemblyTree(f.plan.spec,c.reading,rows);
  assert.equal(rows.length,1);
  assert.equal(tree.nodes.get(itemId(rows[0])).parent.name,"防雨顶总成");
  assert.equal(item.applicable,false);
  assert.deepEqual(item.targets,["AE-101"]);
  sheet.rows=[];
  assert.equal(planAssembly(sheet,[item]).mounts.length,0);
});

test("AE-202 · 仅本柜试装不扩大适用柜型，缺模型、版本和定位问题分别提示",()=>{
  const {item,sheet}=localCanopy();
  function reason(record,source=sheet){
    const result=planAssembly(source,[record]);
    assert.equal(result.mounts.length,0);
    return result.checks[0].reason;
  }
  assert.match(reason({...item,meshUrl:null}),/文件缺失/);
  assert.match(reason({...item,modelStatus:"restricted",meshUrl:null}),/无权/);
  assert.match(reason({...item,version:2}),/版本不一致/);
  assert.match(reason(item,{...sheet,fixingPlan:undefined}),/装配规则/);
  const row=sheet.rows[0];
  row.mountEdition.version=2;
  assert.match(reason(item),/未关联/);
  delete row.mountEdition;
  assert.match(reason(item),/未关联/);
  assert.equal(planAssembly(sheet,[{...item,applicable:true}]).mounts.length,1);
});

test("AE-101 · 防雨顶先整体抬升，再拆支架，只有一条配料",t=>{
  const item=record(outfitCodes.weld,outfitCodes.weld),sheet=sample("AE-101",[[item]]);
  sheet.spec.depth=300;
  const roof={kind:"weld",index:0,item:item.id,face:"top",gauge:1.5,width:610,depth:320,
    height:54.63,front:0,pitchX:559,pitchY:170,issue:"",points:[]};
  sheet.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[roof]}};
  const f=fixture(t,sheet),c=f.input(),rows=checkAssembly(c),tree=assemblyTree(f.plan.spec,c.reading,rows);
  const cover=tree.nodes.get(itemId(rows[0]));
  const supports=["left","right"].map(side=>tree.nodes.get("support/"+side+"/"+rows[0].key));
  assert.equal(rows.length,1);assert.equal(cover.parent.name,"防雨顶总成");
  for(const support of supports)assert.ok(support?.surfaces.length&&support.parent===cover.parent);
  assert.equal(cover.surfaces.length+supports.flatMap(u=>u.surfaces).length,rows[0].instance.surfaces.length);
  const p=new Map([[tree.root.id,1]]);
  const first=positions(tree,p,1);
  assert.ok(first.get(cover).z>0&&supports.every(u=>first.get(cover).equals(first.get(u))));
  p.set(cover.parent.id,1);
  assert.ok(supports.every(u=>positions(tree,p,1).get(u).z<first.get(u).z));
});
test("MS821 · 按冻结的锁轴、锁杆和所属门扇核对，子件与父件分别报警",t=>{
  const sheet=sample("AE-101",[[large],[record("30199000155")],[record("30199000156")]]);
  const f=fixture(t,sheet),[lock,top,bottom]=f.plan.mounts;
  sheet.linkage.drive={id:large.id,rule:lock.rule,x:lock.x,y:lock.y,shaft:lock.y-15};
  sheet.linkage.followers={family:"MS821",parent:large.id,slots:[top,bottom].map(m=>({
    id:m.material.id,code:m.material.code,role:m.rod.side,version:1,revision:0}))};
  for(const m of [top,bottom])sheet.rows.find(r=>r.id===m.material.id).rod={...m.rod};
  for(const row of f.check().slice(1)){
    assert.equal(row.result,"规则一致",row.reason);
    assert.match(row.reason,/行程待确认/);
  }
  const rod=f.pieces.get(top.id).object;
  rod.position.z+=4;
  // A moving rod is measured at its recorded closed pose. Only changing
  // that datum is an installation error.
  assert.equal(f.check()[1].result,"规则一致");
  rememberPiece(f.pieces.get(top.id),top);
  assert.equal(f.check()[1].result,"位置偏差");
  rod.position.z-=4;
  rememberPiece(f.pieces.get(top.id),top);
  sheet.rows[1].rod.length+=2;
  assert.equal(f.check()[1].result,"待确认");
  sheet.rows[1].rod.length-=2;
  f.pieces.get(lock.id).object.position.x+=5;
  const rows=f.check();
  assert.equal(rows[0].result,"位置偏差");
  assert.ok(rows.slice(1).every(r=>r.result==="待确认"&&r.reason.includes("锁体")));
  rod.removeFromParent();
  assert.equal(f.check()[1].result,"缺件");
  sheet.rows[1].modelVersion=null;
  assert.match(f.check()[1].reason,/未建模/);
});
test("AE-202 · MS821 联动杆按第 4 级拆开，收回右门同时收起内层",t=>{
  const f=fixture(t,sample("AE-202",[[large],[record("30199000155")],[record("30199000156")]]));
  const c=f.input(),rows=checkAssembly(c),tree=assemblyTree(f.plan.spec,c.reading,rows);
  const [lock,rod,other]=rows.map(r=>tree.nodes.get(itemId(r)));
  assert.deepEqual(pathTo(rod).map(n=>n.id),["cabinet","right","drive/"+rows[0].key,rod.id]);
  assert.equal(rod.parent,lock.parent);assert.equal(rod.parent,other.parent);
  const group=reveal(new Set(),rod.parent),p=new Map();
  advance(tree,p,group,Infinity);
  assert.ok(positions(tree,p,1).get(lock).equals(positions(tree,p,1).get(rod)));
  const open=reveal(group,rod);advance(tree,p,open,Infinity);
  const result=positions(tree,p,1);
  assert.ok(result.get(rod).z*result.get(other).z<0);
  assert.deepEqual([...collapse(tree,open,tree.nodes.get("right"))],["cabinet"]);
});
test("人工调整对照有效规则与基础定位，原位偏差仍单独报告",t=>{
  const key=small.id+"/0",locks={[key]:{rule:{...small.fitting.rules["AE-101"],vertical:"center",y:65}}};
  const f=fixture(t,sample(),{locks}),[r]=f.check();
  assert.equal(r.manual,true);assert.equal(r.original.z,400);assert.equal(pointOf(r.target).z,465);
  assert.equal(r.result,"规则一致",r.reason);
  f.pieces.get(key).object.position.z-=65;
  const [moved]=f.check();
  assert.equal(moved.result,"位置偏差");
  const d=inspectPlacement(moved,f.input());
  assert.deepEqual(d.measures.map(m=>[m.expected,m.actual]),[[52.5,52.5],[462,397]]);
  assert.match(d.note,/偏移 65 mm/);
});
test("历史规则按本柜快照及修正量核对，缺失或冲突不回退到新版",t=>{
  const sheet=sample("AE-101",[[box]]),entry=sheet.rows[0],policy="AE-101:right|"+box.id;
  const newer=structuredClone(box);newer.fitting.rules["AE-101"].y=186;
  sheet.mountPolicy={[policy]:4};sheet.mountOffers=[{code:box.code,after:7}];
  entry.mountEdition={number:2,revision:4,count:1,moves:{0:[5,0,9,0,0,0]}};
  const f=fixture(t,sheet,{records:[newer]}),archive={revision:3,frozen:true};
  const [r]=f.check(archive);
  assert.equal(r.result,"规则一致",r.reason);assert.match(r.edition,/V2/);
  assert.deepEqual(pointOf(r.target).toArray(),[305,2,187]);
  assert.deepEqual(inspectPlacement(r,f.input(archive)).measures.map(m=>m.expected),[305,187,2]);
  const [unknown]=f.check({revision:3,frozen:false});
  assert.equal(unknown.result,"待确认");
  assert.equal(inspectPlacement(unknown,f.input()).measures.length,0);
  sheet.mountPolicy[policy]=8;assert.equal(f.check(archive)[0].result,"待确认");
  delete entry.mountEdition;assert.equal(f.check(archive)[0].result,"待确认");
});
test("安装特写 · AE-101 左右门镜像，同一原位尺寸不随爆炸距离、层级或视角改变",t=>{
  for(const hand of ["left","right"]){
    const sheet=sample();sheet.spec.hinge=hand;
    const f=fixture(t,sheet),c=f.input(),rows=checkAssembly(c),line=rows[0];
    const tree=assemblyTree(c.plan.spec,c.reading,rows),u=initialSelection(tree,line.key,[]);
    assert.equal(u.line,line);
    const data=inspectPlacement(line,c);
    assert.deepEqual(data.measures.map(m=>[m.label,m.expected,m.actual]),[["距锁边",52.5,52.5],["距门底",397,397]]);
    assert.equal(data.measures[0].from.x,hand==="right"?2.5:597.5);
    assert.equal(data.measures[0].to.x,hand==="right"?55:545);
    const xs=data.contours[0].points.map(p=>p.x);
    assert.ok(Math.abs((Math.min(...xs)+Math.max(...xs))/2-data.expected.x)<1e-6);
    assert.ok(Math.abs(Math.max(...xs)-Math.min(...xs)-21.2)<1e-6);
    assert.equal(data.contours[0].source,"rule");
    assert.equal(line.result,"规则一致");
    const progress=new Map();advance(tree,progress,reveal(new Set(),u),Infinity);
    assert.ok(positions(tree,progress,.75).get(u).length()>100);
    assert.deepEqual(inspectPlacement(line,c),data);
  }
});
test("结构导航 · AE-202 六个实例按侧别和站位区分，显示顺序不重编配料编号",t=>{
  const sheet=sample("AE-202",[[hinge,6]]);
  Object.assign(sheet.hingePlan,{count:6,levels:[65,400,735]});
  const f=fixture(t,sheet),c=f.input(),rows=checkAssembly(c),tree=assemblyTree(c.plan.spec,c.reading,rows);
  const units=treeOrder(tree).filter(n=>n.line);
  assert.deepEqual(units.map(caption),["左框 · 上铰链","左框 · 中铰链","左框 · 下铰链","右框 · 上铰链","右框 · 中铰链","右框 · 下铰链"]);
  assert.deepEqual(units.map(n=>n.line.no),["01-5","01-3","01-1","01-6","01-4","01-2"]);
  const right=initialSelection(tree,rows[3].key,rows.map(l=>l.key));
  assert.equal(right,units[4]);assert.equal(canInspect(right),true);
  const d=inspectPlacement(right.line,c);
  assert.deepEqual(d.measures.map(m=>[m.label,+m.expected.toFixed(2)]),[["距柜右沿",9.1],["距柜底",400],["距前沿",8.5]]);
  assert.equal(d.measures[0].from.x,1000);
  assert.equal(d.measures[0].to.x,990.9);
  assert.equal(inspectPlacement(units[0].line,c).measures[1].label,"距柜顶");
  const directory=reveal(new Set(),right),physical=new Set(["cabinet"]);
  assert.equal(presented(right,directory),right);
  assert.equal(presented(right,physical),right.parent);
});
test("安装特写 · 缺件只标规则点，未建模不造点，错位和孔冲突保持独立",t=>{
  const sheet=sample(),f=fixture(t,sheet),lock=sheet.lockPlan[0];
  const hole={...lock.holes[0],id:"H",sourceId:"drawing",sourceContourId:8,width:28};
  lock.reused=["H"];
  const conflicting=f.input({holes:[hole]}),[r]=checkAssembly(conflicting);
  assert.equal(r.result,"孔位不符");
  assert.deepEqual(inspectPlacement(r,conflicting).contours.map(l=>l.source),["rule","linked"]);
  const o=f.pieces.get(lock.id).object;
  o.position.x+=8;
  const [moved]=f.check(),d=inspectPlacement(moved,f.input());
  assert.equal(moved.result,"位置偏差");
  assert.equal(d.measures[0].actual,60.5);assert.equal(d.measures[0].expected,52.5);
  o.removeFromParent();
  const [missing]=f.check(),expected=inspectPlacement(missing,f.input());
  assert.equal(missing.result,"缺件");assert.ok(expected.expected);assert.equal(expected.actual,undefined);
  assert.ok(expected.measures.every(d=>d.actual==null));
  delete sheet.rows[0].modelVersion;
  const [unbuilt]=f.check(),unknown=inspectPlacement(unbuilt,f.input());
  assert.equal(unbuilt.result,"待确认");assert.equal(unknown.expected,undefined);assert.equal(unknown.measures.length,0);
  disposeTree(o);
});
test("安装特写 · AE-202 密封件标上下中缝边距，只有示意尺寸",t=>{
  const seal=record("30215000004","JN-AE-DOUBLE-SEAL");
  const f=fixture(t,sample("AE-202",[[seal,2]])),c=f.input(),rows=checkAssembly(c);
  const [upper,lower]=rows.map(l=>inspectPlacement(l,c));
  assert.ok(rows.every(l=>l.result==="待确认"));
  assert.ok(upper.schematic&&lower.schematic);
  for(const [data,expected] of [[upper,defaultLink.sealTop],[lower,defaultLink.sealBottom]]){
    assert.ok(Math.abs(data.measures[1].actual-expected)<1e-9);
    assert.equal(measureText(data.measures[1].actual),String(expected));
  }
  assert.ok(upper.measures.every(d=>d.expected==null));
});
test("展开、换范围、开门与导出不污染模型、版本和单台配料，导出防止公式注入",t=>{
  const sheet=sample("AE-101",[[small],[hinge,2]]),f=fixture(t,sheet);
  const before=JSON.stringify(sheet),object=f.pieces.get(small.id+"/0").object,at=object.position.clone();
  f.doors.right.parent.rotation.z=1.3;
  const c=f.input(),rows=checkAssembly(c),r=rows[0];
  assert.equal(r.result,"规则一致");
  const tree=assemblyTree(f.plan.spec,c.reading,rows),lock=tree.nodes.get(itemId(r));
  const p=new Map();advance(tree,p,reveal(new Set(),lock),Infinity);
  assert.ok(lock.parent.offset.y<0&&lock.offset.y<0);
  assert.equal(positions(tree,p,1).get(lock).y,lock.parent.offset.y+lock.offset.y);
  assert.equal(positions(tree,p,0).get(lock).length(),0);
  assert.equal(positions(tree,p,1).get(tree.nodes.get(itemId(rows[1]))).length(),0);
  const csv=exportList(c,[{...r,name:'=X("abc")'},...rows.slice(1)],tree);
  assert.match(csv,/整柜总装 \/ 右门总成/);assert.equal(lock.children.length,0);
  assert.match(csv,/'=X\(""abc""\)/);assert.equal(csv.split("\r\n").length,4);
  assert.ok(object.position.equals(at));assert.equal(f.doors.right.parent.rotation.z,1.3);
  assert.equal(JSON.stringify(sheet),before);
});

// Analytic stand-ins, not copies of the purchased models. Their part origins
// stay fixed while we independently disturb the mating geometry.
function strips(id,layers){
  const vertices=[],triangles=[],n=40;
  for(const [i,fn] of layers.entries()){
    for(let j=0;j<n;j++)vertices.push(fn(j*Math.PI*2/n));
    if(i%2)for(let j=0;j<n;j++){
      const a=(i-1)*n+j,b=(i-1)*n+(j+1)%n;
      triangles.push([a,b,a+n],[b,b+n,a+n]);
    }
  }
  return {id,vertices,triangles};
}
const hingeMesh={parts:[1,-1].map((sign,i)=>strips("hinge-"+(i+1),
  [-22,-11].map(z=>a=>[-1.45+2*Math.cos(a),sign*8.75+2*Math.sin(a),z])))
  .concat(strips("hinge-4",[2.55,4.55].flatMap(r=>[-30,-13,13,30].map(y=>a=>[r*Math.cos(a),y,r*Math.sin(a)]))))};
const modelHinges={[hinge.id]:hingeMesh};
const feature=(r,id)=>r.audit.items.find(i=>i.id===id);
test("铰链试装 · 左右镜像、焊接管和螺钉同轴，90° 试装仍复核原行程",t=>{
  for(const [model,hand,count] of [["AE-101","left",3],["AE-101","right",3],["AE-202","both",6]]){
    const sheet=sample(model,[[hinge,count]]);
    Object.assign(sheet.spec,{hinge:hand,thickness:1.5});
    const hp=Object.assign(sheet.hingePlan,{count,tubeCount:0,sides:"installed",levels:[65,400,735]});
    const legacy=planAssembly(sheet,sheet.rows).spec;
    assert.equal(Math.max(...["left","right"].map(k=>goalPose(legacy,true,false)[k])),90);
    assert.equal(axisOf(legacy),9.1);
    assert.equal(frontOf(legacy),8.5);
    assert.deepEqual(hingeTravel(legacy,hp),[]);
    hp.axis=structuredClone(profile.hingeAxis);
    const f=fixture(t,sheet,{catalog:modelHinges}),s=f.plan.spec;
    for(const [side,door] of Object.entries(f.doors)){
      const pivot=door.parent.position;
      assert.ok(Math.abs(pivot.x-(side==="left"?9.05:s.width-9.05))<1e-6);
      assert.equal(pivot.y,7.9);
      assert.equal(goalPose(s,true,false)[side],90);
      assert.equal(goalPose(s,true,false,{left:110,right:110})[side],90);
      assert.equal(goalPose(s,true,false,{left:62,right:62})[side],62);
      door.parent.rotation.z=(side==="left"?-1:1)*Math.PI/2;
    }
    const rows=f.check();
    assert.equal(rows.length,count);
    for(const row of rows){
      for(const id of ["upper","lower"]){
        const v=feature(row,id).values;
        assert.ok(Math.abs(v.offset)<1e-4);
        assert.ok(Math.abs(v.space-.5)<1e-4);
      }
      const joint=feature(row,"axis");
      assert.ok(Math.abs(joint.values.bottom-2.4)<1e-4);
      assert.equal(joint.state,"待确认");
    }
    const travel=hingeTravel(s,hp);
    assert.deepEqual(travel.map(i=>i.text),["门折边与铰链","焊接管与铰链","门折边与围板","焊接管与围板"]);
    for(const [i,angle] of [91.2,103.3,115,139.1].entries())assert.ok(Math.abs(travel[i].angle-angle)<.12);
    assert.equal(hingeTravel(s,{...hp,tubeCount:count}).length,2);
    assert.equal(hingeTravel({...s,gauge:2.5},hp)[0].angle,0);
  }
});

test("三柜检查 · 超出 90° 只保留详情，零间隙和管长待核，真实穿入仍拦截",()=>{
  for(const [model,hingeSide,count] of [["AE-101","left",3],["AE-101","right",3],["AE-202","both",6]]){
    const sheet=sample(model,[[hinge,count]]);
    Object.assign(sheet.spec,{hinge:hingeSide,thickness:1.5});
    Object.assign(sheet.hingePlan,{axis:structuredClone(profile.hingeAxis),count,tubeCount:0,levels:[65,400,735]});
    const plan=planAssembly(sheet,sheet.rows);
    const {notes,travel,end}=inspectCabinet(sheet,plan);
    assert.equal(end.left,hingeSide==="right"?0:90);
    assert.equal(end.right,hingeSide==="left"?0:90);
    assert.equal(travel.length,4);
    assert.ok(travel.every(e=>e.angle>90));
    assert.ok(!notes.some(n=>n.text.includes("起干涉")));
    const review=problems(sheet,notes,[],"","").filter(p=>/名义间隙|铰链管长度/.test(p.title));
    assert.equal(review.length,2);
    assert.ok(review.every(p=>p.level==="待核"&&!blocks(p)));
    assert.ok(review.some(p=>p.title.includes("21.2 mm")&&p.title.includes("25 mm")));
    const allPurchased={...sheet,hingePlan:{...sheet.hingePlan,tubeCount:count}};
    assert.ok(!inspectCabinet(allPurchased,planAssembly(allPurchased,allPurchased.rows)).notes.some(n=>n.text.includes("21.2 mm")));
    const thick={...plan,spec:{...plan.spec,gauge:2.5}};
    const collision=inspectCabinet(sheet,thick);
    assert.ok(problems(sheet,collision.notes,[],"","").some(p=>p.title.includes("闭门干涉")&&blocks(p)));
    assert.ok(!collision.travel.some(e=>e.angle===0));
  }
});

test("安装特征 · 单双门共九个铰链分别读取螺杆、两面通孔、轴耳与焊管，偏心无公差不放行",t=>{
  for(const [model,count] of [["AE-101",3],["AE-202",6]]){
    const sheet=sample(model,[[hinge,count]]);
    Object.assign(sheet.hingePlan,{count,tubeCount:0,sides:"installed",levels:[65,400,735]});
    sheet.rows[0].modelStatus="pending";
    const f=fixture(t,sheet,{catalog:modelHinges});
    f.doors.right.parent.rotation.z=1.2;
    const c=f.input(),rows=checkAssembly(c);
    assert.equal(rows.length,count);
    for(const row of rows){
      assert.equal(installationResult(row),"规则一致");
      const pair=feature(row,"pair"),axis=feature(row,"axis");
      assert.equal(pair.state,"几何符合",pair.mate);
      assert.ok(Math.abs(pair.values.span-17.5)<1e-4);
      assert.ok(Math.abs(pair.values.screwSpan-17.5)<1e-4);
      for(const i of ["upper","lower"]){
        const screw=feature(row,i);
        assert.equal(screw.state,"待确认",screw.reading);
        assert.ok(Math.abs(screw.values.offset-.05)<1e-4);
        assert.ok(Math.abs(screw.values.space-.45)<1e-4);
        assert.ok(screw.values.overlap>0);
      }
      assert.ok(Math.abs(axis.values.length-21.2)<1e-4,axis.part);
      assert.ok(Math.abs(axis.values.bottom-2.4)<1e-4);
      assert.equal(axis.state,"待确认");
    }
    assert.match(exportList(c,rows),/螺杆轴距 17.5/);
    assert.equal(f.doors.right.parent.rotation.z,1.2);
  }
});
test("安装特征 · 原点不动时识别单个螺钉越界、轴管错位和缺失截面，另一站位不受影响",t=>{
  const sheet=sample("AE-101",[[hinge,2]]);
  sheet.hingePlan.tubeCount=0;
  const f=fixture(t,sheet,{catalog:modelHinges}),c=f.input(),id=hinge.id+"/0";
  const fastener=c.reading.instances.find(i=>i.id===id).surfaces.find(s=>s.catalogPart==="hinge-1");
  fastener.matrix.elements[12]+=2;
  let rows=checkAssembly(c);
  assert.equal(rows[0].delta,0);
  assert.equal(installationResult(rows[0]),"配合异常");
  assert.equal(feature(rows[0],"upper").state,"配合异常");
  assert.equal(feature(rows[0],"lower").state,"待确认");
  assert.equal(installationResult(rows[1]),"规则一致");
  const fresh=f.input();
  fresh.reading.shell.right.find(s=>!s.line&&s.part==="roller/"+id).matrix.elements[14]+=4;
  assert.equal(feature(checkAssembly(fresh)[0],"axis").state,"配合异常");
  const torn=f.input();
  const face=torn.reading.shell.body.find(s=>s.feature==="return-right");
  face.geometry=face.geometry.clone();
  t.after(()=>face.geometry.dispose());
  const pos=face.geometry.attributes.position;
  pos.setY(0,pos.getY(0)+.5);
  assert.equal(feature(checkAssembly(torn)[0],"pair").state,"待确认");
  assert.equal(f.check({revision:3,frozen:false})[0].audit,undefined);
  assert.equal(f.check({paused:[id]})[0].audit,undefined);
  const ambiguous=f.input();
  ambiguous.reading.instances.push({...ambiguous.reading.instances.find(i=>i.id===id)});
  assert.equal(checkAssembly(ambiguous)[0].audit,undefined);
});
test("孔口剖面 · 直杆有余量但头下斜面在板厚内越界，测得穿出量并保留原位结论",t=>{
  const sheet=sample("AE-101",[[hinge,2]]);
  sheet.hingePlan.tubeCount=0;
  const head=structuredClone(hingeMesh);
  // One flared fastener. At Y=20 its radius is 2.525. Adding eccentricity
  // gives 2.575, hence a radial protrusion of 0.075 beyond the 2.5 mm rim.
  head.parts[0]=strips("hinge-1",[[2,-22],[2,-12],[2,-12],[4,-10]]
    .map(([r,z])=>a=>[-1.45+r*Math.cos(a),8.75+r*Math.sin(a),z]));
  const [row]=fixture(t,sheet,{catalog:{[hinge.id]:head}}).check();
  const upper=feature(row,"upper"),lower=feature(row,"lower");
  assert.equal(row.result,"规则一致");
  assert.equal(installationResult(row),"配合异常");
  assert.ok(upper.values.space>0);
  assert.ok(Math.abs(upper.values.envelopeGap+.075)<.0001);
  assert.equal(upper.section.peak.y,20);
  assert.ok(upper.section.profile.length&&upper.section.face.length);
  assert.equal(upper.section.outside,true);
  assert.equal(lower.section.outside,false);
  assert.equal(lower.state,"待确认");
});
test("安装特征 · 围板只定位时不假设已钻孔，不借用邻站，历史人工站位有本版快照才参与",t=>{
  const sheet=sample("AE-202",[[hinge,6]]);
  Object.assign(sheet.hingePlan,{count:6,tubeCount:0,sides:"none",levels:[65,310,735],middle:[310]});
  const f=fixture(t,sheet,{catalog:modelHinges});
  const [,,row]=f.check({revision:4,frozen:true,settings:{hingeSettings:{hingeBottom:65,hingeTop:65,middle:[310],sides:"none"}}});
  assert.equal(row.manual,true);
  assert.match(feature(row,"pair").mate,/未启用/);
  assert.equal(feature(row,"upper").values,undefined);
  assert.equal(installationResult(row),"规则一致");
  assert.equal(row.reference.y,310);
});
function block(name,min,max){
  const [x,y,z]=min,[u,v,w]=max;
  return {name,vertices:[[x,y,z],[u,y,z],[u,v,z],[x,v,z],[x,y,w],[u,y,w],[u,v,w],[x,v,w]],
    triangles:[[0,1,2],[2,3,0],[4,5,6],[6,7,4],[1,5,6],[1,6,2],[0,3,7],[0,7,4],[0,1,5],[0,5,4],[3,2,6],[3,6,7]]};
}
const lockMesh={parts:[block("H_后锁体_尺寸未实测",[-10.4,-10.4,-17],[10.4,10.4,0]),
  block("H_安装压板",[-13,-12.5,-4],[13,12.5,-2]),block("R_锁舌",[-44,-10,-25.5],[9,10,-21])]};
test("安装特征 · MS813 参考孔与真实通孔分开，独立孔位核对不能代替锁舌核对",t=>{
  const s=sample();
  s.rows[0].fitting.rules["AE-101"].cut=false;
  const f=fixture(t,s,{catalog:{[small.id]:lockMesh}}),[r]=f.check();
  assert.match(feature(r,"lock-bore").rule,/未启用/);
  assert.equal(feature(r,"lock-bore").values,undefined);
  assert.equal(feature(r,"tongue").values.overlap,11);
  const cut=sample(),g=fixture(t,cut,{catalog:{[small.id]:lockMesh}}),link=cut.lockPlan[0];
  const h={...link.holes[0],id:"D-1",sourceId:"drawing",sourceContourId:4};
  link.reused=[h.id];link.holes=[];
  const c=g.input({holes:[h]}),[checked]=checkAssembly(c);
  assert.equal(checked.result,"已核对");
  assert.equal(feature(checked,"lock-bore").state,"几何符合");
  assert.match(feature(checked,"lock-bore").proof,/D-1/);
  assert.equal(feature(checked,"tongue").proof,undefined);
  assert.equal(installationResult(checked),"规则一致");
  c.reading.instances.find(i=>i.id===link.id).surfaces.find(s=>s.name==="R_锁舌").matrix.elements[12]+=22;
  assert.equal(installationResult(checkAssembly(c)[0]),"配合异常");
});
test("安装特征 · AE-202 上下通槽、两扇门闭环和锁压板，示意件不升级，断环可检出",t=>{
  const seal=record("30215000004","JN-AE-DOUBLE-SEAL");
  const sheet=sample("AE-202",[[small],[seal,2]]);
  sheet.rows[0].fitting.rules["AE-202"].cut=false;
  const f=fixture(t,sheet,{catalog:{[small.id]:lockMesh}});
  for(const top of [true,false])socket(f.base,f.plan.spec,{panel:{top:2,bottom:2}},top);
  const paths=sealPaths(f.plan.spec,f.doors,defaultLink,false);
  const data=f.input({foam:{length:1}}),[lock,a,b,left,right]=checkAssembly(data);
  assert.equal(feature(lock,"tongue").values.overlap,15);
  for(const r of [a,b]){
    assert.equal(feature(r,"slot").state,"几何符合",feature(r,"slot").mate);
    assert.ok(Math.abs(feature(r,"contact").values.gap)<=Number.EPSILON*20);
    assert.equal(installationResult(r),"待确认");
  }
  assert.ok(feature(a,"slot").values.dz*feature(b,"slot").values.dz<0);
  const shifted=f.input();
  shifted.reading.instances.find(i=>i.id===a.key).surfaces[0].matrix.elements[13]-=1;
  assert.equal(installationResult(checkAssembly(shifted)[1]),"配合异常");
  assert.equal(feature(left,"foam").state,"几何符合");
  assert.equal(right.audit.items[1].state,"待确认");
  assert.equal(right.audit.items[1].values.distance,-1);
  assert.equal(installationResult(right),"待确认");
  paths[0].geometry.index.array[0]=12;
  const damaged=checkAssembly(data);
  assert.equal(installationResult(damaged[3]),"配合异常");
  assert.equal(installationResult(damaged[4]),"待确认");
});
