import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { initialRule } from "../arc-segmented-control/src/fitting-layout.ts";

// Match the extensionless local imports used by the Vite project.
const hook=registerHooks({resolve(name, context, next) {
  return next(["./outfit-layout","./outfit-geometry","./fitting-layout","./fixing-layout","./ae-linkage","./lock-pattern","./fitting-panel","./hinge-layout","./hinge-geometry","./lock-motion","./lock-rig","./lock-clearance"].includes(name) ? name+".ts" : name,context);
}});
const {planAssembly}=await import("../arc-segmented-control/src/assembly-layout.ts");
const {defaultLink,rodProfile,foamPath}=await import("../arc-segmented-control/src/ae-linkage.ts");
const {positionRule}=await import("../arc-segmented-control/src/fitting-layout.ts");
const {lockPattern,recommended}=await import("../arc-segmented-control/src/lock-pattern.ts");
const {accessory,locate,enclosure,disposeTree,sealPaths,lockDoors}=await import("../arc-segmented-control/src/fitting-geometry.ts");
const {motionIssues,stations,moveStation,axisOf}=await import("../arc-segmented-control/src/hinge-layout.ts");
const {jointGeometry,isolateJoint,splitReturns}=await import("../arc-segmented-control/src/hinge-geometry.ts");
const {advance,goalPose,closed,defaultMotion}=await import("../arc-segmented-control/src/lock-motion.ts");
const {createClearance}=await import("../arc-segmented-control/src/lock-clearance.ts");
const {drive}=await import("../arc-segmented-control/src/lock-rig.ts");
const {playback}=await import("../arc-segmented-control/src/lock-playback.ts");
const {defaultFixing,adjustPoint,dragFixing,liveStation,wallCodes,plateCode}=await import("../arc-segmented-control/src/fixing-layout.ts");
const {fixingPlate}=await import("../arc-segmented-control/src/fixing-geometry.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
const {outfitPlate,positionOutfit}=await import("../arc-segmented-control/src/outfit-geometry.ts");
hook.deregister();

const make = (code,modelCode="AE-PUR-"+code,template="panel",size=null) => {
  const rule=model=>initialRule(template,model,modelCode);
  return {id:code,version:1,code,modelCode,meshUrl:"test",name:code,
    fitting:{template,revision:0,size,rules:size?{"AE-101":rule("AE-101"),"AE-202":rule("AE-202")}:{}}};
};
const hinge=make("30209000001"), ring=make("30315000020"), short=make("30199000155"), long=make("30199000156");
const small=make("30102000002","JN-MS813-ZINC","lock",[31,35,35]);
const big=make("30104000002","JN-MS821-PLASTIC","lock",[28,117,28]);
const a3=make("A3","JN-ATT-010","box",[342,431,90]), a4=make("FJ.A4","FJ.A4","box",[270,230,30]);
const spec={model:"AE-101",width:600,height:800,depth:250,thickness:2,hinge:"right"};
function sheet(items,params={}) {
  return {spec:{...spec,...params},units:7,rows:items.map(([m,n=1,depth=0])=>({
    ...m,measure:"piece",perUnit:n,quantity:7*n,depth,modelVersion:m.version
  }))};
}

const tube=make("30209000002");
const double={...spec,model:"AE-202",width:1000,height:1100,hinge:"both"};
const offsets={hingeBottom:65,hingeTop:80};
function rig(s,count,purchased=0,gauge=2){
  const rows=sheet(purchased?[[hinge,count],[tube,purchased]]:[[hinge,count]],s);
  rows.hingePlan={count,tubeCount:purchased,version:1,top:80,bottom:65,issue:"",levels:stations(s,count,offsets).levels};
  return planAssembly(rows,[hinge,tube],[],false,gauge);
}
test("Editing returns removes the old pair of bores without altering the archived wrap",()=>{
  const vertices=[[2,20,3.6],[2,20,796.4],[20,20,21.6],[598,21.5,3.6],[598,21.5,796.4],[580,21.5,21.6],[2,210,20]];
  const wrap={id:"wrap",thickness:1.5,vertices,triangles:[[0,1,2],[3,4,5],[1,2,6]]};
  const current=splitReturns(wrap,spec);
  assert.deepEqual(current.wrap.triangles,[[1,2,6]]);
  assert.deepEqual(current.profile,{near:2,far:20,low:3.6,high:21.6,t:1.5});
  assert.equal(wrap.triangles.length,3);
});
test("End datums and equal pitch stay symmetric across leaves",()=>{
  assert.deepEqual(stations(double,8,offsets).levels,[65,383.333333,701.666667,1020]);
  const moved=moveStation(double,{...offsets,confirmed:"old"},4,"hingeTop",1065);
  assert.equal(moved.confirmed,undefined);
  assert.deepEqual(stations(double,8,moved).levels,[65,398.333333,731.666667,1065]);
  assert.equal(moveStation(double,offsets,4,"hingeBottom",1200).hingeBottom,840);
  assert.match(stations(double,5,offsets).issue,/对称/);
  assert.match(stations({...spec,height:250},4,offsets).issue,/60 mm/);
});
test("Optional sleeves replace welds and stay concentric through rotation",()=>{
  for(const [s,n,q] of [[spec,3,1],[{...spec,hinge:"left"},2,0],[double,8,3]]) {
    const {spec:box,mounts,checks}=rig(s,n,q,1.5);
    assert.deepEqual(checks,[]);
    const {base,doors}=enclosure(box,undefined,true,true,true);
    const hinges=mounts.filter(m=>m.hardware==="hinge");
    const joints=jointGeometry(base,doors,box,hinges,false);
    const sleeves=mounts.filter(m=>m.hardware==="tube");
    assert.equal(sleeves.length,q);
    assert.equal(hinges.length,n);
    assert.equal(axisOf(box),8.6);
    assert.equal(joints.filter(o=>o.userData.joint&&o.children.length).length,n-q);
    for(const t of sleeves) {
      const h=hinges[t.index];
      assert.equal(h.tubeLength,25);
      assert.equal(h.y,t.y+3);
      assert.equal(h.hand,t.hand);
    }
    if(s.model==="AE-202")assert.deepEqual(sleeves.map(m=>m.hand),["left","right","left"]);
    for(const m of hinges){
      const roller=joints.find(o=>o.userData.joint&&o.userData.item===m.id);
      const pin=joints.find(o=>o.name==="hinge-axis"&&o.userData.item===m.id);
      for(const a of [0,37,90,110]){
        doors[m.hand].parent.rotation.z=(m.hand==="right"?1:-1)*a*Math.PI/180;
        base.updateMatrixWorld(true);
        assert.ok(roller.getWorldPosition(pin.position.clone()).distanceTo(pin.position)<1e-8);
      }
    }
    isolateJoint(base,doors,joints,hinges[0],"holes",mounts,false);
    const returns=joints.find(o=>o.name==="returns");
    assert.equal(returns.children.length,2);
    assert.ok(returns.visible&&joints.filter(o=>o.name==="hinge-axis").every(o=>!o.visible));
    const pos=returns.children[0].geometry.getAttribute("position");
    for(const z of [...new Set(hinges.map(h=>h.y))]) for (const d of [-8.75,8.75]){
      let count=0;
      for (let i=0;i<pos.count;i++) if(Math.abs(Math.hypot(pos.getX(i)-10.5,pos.getZ(i)-z-d)-2.5)<.001)count++;
      assert.ok(count>12);
    }
    disposeTree(base);
  }
});
test("Moving envelopes distinguish the stepped seam, a fitting and a clear open leaf",()=>{
  const {mounts,spec:box}=rig(double,8);
  const at=(left,right)=>motionIssues(box,mounts,{left,right});
  assert.equal(at(0,0).size,0);
  assert.match(at(1,0).get("seam"),/重叠/);
  assert.match(at(82,0).get("seam"),/先开右门/);
  assert.equal(at(82,82).size,0);
  const fixture={...mounts[0],hardware:undefined,profile:"box",id:"box",material:a4,x:18,y:62,w:30,h:60,
    size:[30,60,30],rule:{side:"inside"}};
  mounts.push(fixture);
  assert.match(at(0,90).get("box"),/重叠/);
  fixture.x=210;
  assert.equal(at(90,90).size,0);
});

const seal=make("30215000004","JN-AE-DOUBLE-SEAL");
function linked(inputs={},dimensions={}) {
  const s=sheet([[seal,2],[big],[short],[long]],{model:"AE-202",width:1000,height:1100,...dimensions});
  s.linkage={settings:{...defaultLink,...inputs}};
  return planAssembly(s,[seal,big,short,long]);
}
test("link rods to the real shaft point and holding gaps, not half the outer height",()=>{
  for (const height of [801,1100,1200,1700]) for (const reverse of [true,false]) {
    const {mounts,checks}=linked({lift:21,topGap:26,bottomGap:38,reverse},{height});
    const rods=mounts.filter(m=>m.rod);
    assert.deepEqual(checks,[]);
    assert.equal(rods.length,2);
    const shaft=(height-6)/2+21-15;
    for (const m of rods) {
      assert.equal(m.issue,"");
      assert.equal(m.direction===1,(m.material.id===short.id)!==reverse);
      assert.equal(m.y-m.direction*(m.h/2-8.5),shaft);
      assert.equal(m.y+m.direction*m.h/2,m.direction===1?height-6-26:38);
    }
  }
  const dims=linked().mounts.filter(m=>m.rod).map(m=>m.h);
  assert.deepEqual(dims,[520.5,490.5]);
  assert.equal(linked({}, {height:1200}).mounts.find(m=>m.direction===1).rod.extension,49.9);
  const bad=linked({automatic:false,topLength:223,bottomLength:580});
  assert.match(bad.checks[0].reason,/直杆段/);
  assert.match(bad.mounts.find(m=>m.direction<0).issue,/超出门板/);
  assert.equal(linked({lift:800}).checks.length,2);
});
test("resize only the straight shaft, leave both ends rigid and the source mesh untouched",()=>{
  for (const m of linked({lift:31}).mounts.filter(m=>m.direction)) {
    const {stock,start,end}=rodProfile(m.material.code);
    const xs=[0,8.5,start,(start+end)/2,end,stock-15,stock];
    const mesh={parts:[{vertices:xs.map(x=>[x,1,2]),triangles:[[0,1,2]]}]};
    const obj=accessory(mesh,m);
    const pos=obj.children[0].children[0].geometry.getAttribute("position");
    const diff=m.h-stock;
    for (let i=0;i<xs.length;i++) {
      const expected=xs[i]+(i<3?0:i===3?diff/2:diff);
      assert.ok(Math.abs(pos.getX(i)-expected)<.0001);
      assert.equal(pos.getY(i),1);
      assert.equal(pos.getZ(i),2);
      assert.equal(mesh.parts[0].vertices[i][0],xs[i]);
    }
    disposeTree(obj);
  }
});
test("upper and lower pads stay on the cabinet while both watertight foam loops follow the doors",()=>{
  const {spec,mounts}=linked({sealTop:11,sealBottom:9,sealX:-7,sealHeight:16});
  const {base,doors}=enclosure(spec,undefined,true,true);
  const pads=mounts.filter(m=>m.hardware==="seal");
  assert.deepEqual(pads.map(m=>[m.x,m.y]),[[493,1081],[493,17]]);
  const fixed=pads.map(m=>{
    const obj=accessory({parts:[]},m);base.add(obj);locate(obj,m,spec,false);return obj;
  });
  const paths=sealPaths(spec,doors,defaultLink,false);
  assert.equal(paths.length,2);
  for (const path of paths) {
    const edges=new Map(),index=path.geometry.index.array;
    for(let i=0;i<index.length;i+=3) for(let j=0;j<3;j++){
      const a=index[i+j],b=index[i+(j+1)%3];
      const key=Math.min(a,b)+"/"+Math.max(a,b);
      edges.set(key,(edges.get(key)||0)+1);
    }
    assert.ok([...edges.values()].every(n=>n===2));
    path.geometry.computeBoundingBox();
    const {min,max}=path.geometry.boundingBox;
    assert.equal(min.x,11);assert.equal(max.x,495-11);
    assert.equal(max.y-min.y,6);
    const world=()=>path.localToWorld(path.position.clone().set(100,2,20));
    const p=world();
    path.parent.parent.rotation.z+=.7;
    assert.ok(world().distanceTo(p)>1);
    assert.deepEqual(fixed.map(o=>o.getWorldPosition(o.position.clone()).x),[493,493]);
  }
  assert.ok(Math.abs(foamPath(495,1094,defaultLink).length-(2*(495+1094-68-64)+32*Math.PI))<.0001);
  assert.equal(sealPaths(spec,doors,{...defaultLink,foam:false},false).length,0);
  assert.equal(sealPaths(spec,doors,{...defaultLink,inset:300},false).length,0);
  assert.match(linked({sealTop:1090}).mounts.find(m=>m.hardware==="seal").issue,/超界/);
  disposeTree(base);
});

test("one cabinet, root rows only, hinge hand and double-door copies",()=>{
  const records=[hinge,small,a3];
  const s=sheet([[hinge,3],[small],[a3],[small,2,1]]);
  const first=planAssembly(s,records);
  assert.equal(first.mounts.length,5);
  assert.deepEqual(first.mounts.slice(0,3).map(m=>m.y),[57.5,400,742.5]);
  assert.equal(first.mounts[3].x,52.5);
  assert.equal(first.mounts[4].x,297.5);
  s.spec.hinge="left";
  s.spec.width=700;
  assert.equal(planAssembly(s,records).mounts[3].x,642.5);
  const double=planAssembly(sheet([[hinge,6],[a3,2]],{model:"AE-202",width:1000}),records);
  assert.deepEqual(double.mounts.map(m=>m.hand),["left","right","left","right","left","right","right","left"]);
  assert.equal(double.mounts.filter(m=>m.issue).length,0);
  assert.equal(planAssembly(sheet([[a3]]),records).mounts.length,1);
});
test("full length rods follow the upright lock, can swap and report overflow, roof hardware stays on frame",()=>{
  const records=[short,long,ring,big];
  const s=sheet([[short],[ring,2],[big],[long]],{height:1100});
  const plan=planAssembly(s,records);
  assert.deepEqual(plan.mounts.filter(m=>m.direction).map(m=>[m.direction,m.h,!!m.issue]),[[1,520.6,false],[-1,854.6,true]]);
  const flipped=planAssembly(s,records,[],true).mounts.filter(m=>m.direction);
  assert.deepEqual(flipped.map(m=>m.direction),[-1,1]);
  assert.ok(flipped[1].issue.includes("门板"));
  assert.deepEqual(plan.mounts.filter(m=>m.hardware==="ring").map(m=>[m.x,m.y]),[[50,1100],[550,1100]]);
  s.spec.height=1800;
  assert.equal(planAssembly(s,records).mounts.filter(m=>m.issue).length,0);
  s.rows=s.rows.filter(r=>r.code!==big.code);
  assert.equal(planAssembly(s,records).checks.length,2);
});
test("disabled, mismatched, missing and overlapping models never count as placed",()=>{
  const both=sheet([[a3],[a4]]);
  assert.equal(planAssembly(both,[a3,a4]).mounts.filter(m=>m.issue).length,2);
  const s=sheet([[a4]]);
  assert.equal(planAssembly(s,[{...a4,version:2}]).checks.length,1);
  assert.equal(planAssembly(s,[]).checks.length,1);
  const rule=initialRule("box");
  const disabled={...a4,fitting:{...a4.fitting,rules:{"AE-101":{...rule,enabled:false}}}};
  assert.equal(planAssembly(s,[disabled]).mounts.length,1); // frozen rule
  assert.equal(planAssembly(sheet([[disabled]]),[a4]).mounts.length,0);
  const custom={...a4,fitOverrides:{"AE-101:right":[{...rule,x:25}]}};
  assert.equal(planAssembly(s,[a4],[custom]).mounts[0].x,322.5);
  assert.ok(planAssembly(sheet([[a4]],{width:200}),[a4]).mounts[0].issue);
});
test("rod meshes remain full size and move with the leaf, while body fittings stay fixed",()=>{
  const records=[short,long,big,hinge,ring];
  const s=sheet([[short],[long],[big],[hinge,3],[ring,2]],{height:1800});
  const {spec,mounts}=planAssembly(s,records);
  const {base,doors}=enclosure(spec,undefined,true);
  for (const m of mounts.filter(m=>m.direction)) {
    const model={parts:[{vertices:[[0,0,0],[m.h,0,0],[0,1,0]],triangles:[[0,1,2]]}]};
    const obj=accessory(model,m);
    doors.right.add(obj);
    locate(obj,m,spec,false);
    const p=x=>obj.children[0].localToWorld(obj.position.clone().set(x,0,0));
    assert.ok(Math.abs(p(m.h).z-p(0).z-m.direction*m.h)<.0001);
    assert.ok(Math.abs(p(8.5).z-(spec.height/2-15))<.0001);
  }
  const ringOnTop=mounts.find(m=>m.hardware==="ring");
  const eye=accessory({parts:[{vertices:[[-20,0,31],[20,0,31],[0,0,-26]],triangles:[[0,1,2]]}]},ringOnTop);
  base.add(eye);
  locate(eye,ringOnTop,spec,false);
  doors.right.parent.rotation.z=2;
  const bottom=eye.children[0].localToWorld(eye.position.clone().set(0,0,31));
  assert.equal(bottom.z,spec.height);
  assert.equal(bottom.x,50);
  disposeTree(base);
});
test("manual overrides take priority over built-in placements and no seal position is invented",()=>{
  const seal=make("30215000004","JN-AE-DOUBLE-SEAL");
  const custom={...hinge,fitting:{template:"panel",size:[20,20,15],revision:1,rules:{"AE-101":initialRule("panel")}}};
  const plan=planAssembly(sheet([[seal,2],[custom]]),[seal,hinge]);
  assert.equal(plan.checks[0].reason,"待设置安装规则");
  assert.equal(plan.mounts.length,1);
  assert.equal(plan.mounts[0].hardware,undefined);
});
test("document box back flange is flush and CAD single right door rotates with its accessory",()=>{
  const model={parts:[{vertices:[[0,0,0],[270,0,0],[0,230,30]],triangles:[[0,1,2]]}]};
  const m=planAssembly(sheet([[a4]]),[a4]).mounts[0];
  const {base,doors}=enclosure(spec,{...model,parts:[{...model.parts[0],id:"door",group:"door_right"}],
    doorHinge:"right",dimensions:{width:600,height:800,depth:250}},true);
  assert.equal(doors.right.children.length,1);
  const obj=accessory(model,m);
  doors.right.add(obj);
  locate(obj,m,spec,false);
  const point=(x,y,z)=>obj.children[0].localToWorld(obj.position.clone().set(x,y,z));
  assert.ok(Math.abs(point(0,230,30).y-2)<.0001);
  assert.ok(Math.abs(point(0,0,0).y-32)<.0001);
  doors.right.parent.rotation.z=1.2;
  assert.ok(point(0,230,30).y<0);
  disposeTree(base);
});

test("Lock openings keep real through area in both face directions and restore the door after removal",()=>{
  for(const hand of ["left","right"]) for(const model of [small,big]) {
    const s=sheet([[model]],{hinge:hand});
    const {spec:box,mounts:[m]}=planAssembly(s,[model]);
    const holes=lockPattern(m,box);
    assert.equal(holes.length,model===small?1:3);
    const {base,doors}=enclosure(box);
    const door=doors[hand];
    lockDoors(base,doors,box,[m],[],hand);
    assert.equal(door.userData.sheet.visible,false);
    const sketch=door.userData.sketch;
    assert.equal(sketch.visible,true);
    const p=sketch.geometry.getAttribute("position");
    let area=0;
    for(let i=0;i<p.count;i+=3) {
      if (![0,1,2].every(k=>Math.abs(p.getY(i+k))<.001)) continue;
      area+=Math.abs((p.getX(i+1)-p.getX(i))*(p.getZ(i+2)-p.getZ(i))-
        (p.getZ(i+1)-p.getZ(i))*(p.getX(i+2)-p.getX(i)))/2;
    }
    const theoretical=model===small?21.2**2:2*(18.5*42+6*4+Math.PI*3**2/2)+Math.PI*2.6**2;
    assert.ok(Math.abs(595*794-area-theoretical)<.1);
    lockDoors(base,doors,box,[{...m,y:m.y+27}],[],hand);
    assert.notEqual(door.userData.sketch,sketch);
    assert.equal(sketch.parent,null);
    lockDoors(base,doors,box,[],[]);
    assert.equal(door.userData.sheet.visible,true);
    assert.equal(door.userData.sketch,undefined);
    disposeTree(base);
  }
});

test("Project drag applies linkage lift only once and retains the MS821 opening centre",()=>{
  const data=sheet([[big],[short],[long]],{model:"AE-202",width:1000,height:1100});
  data.linkage={settings:{...defaultLink,lift:29}};
  data.lockPlan=[];
  const rule={...initialRule("lock"),x:35,y:12};
  const calc=(rule)=>planAssembly(data,[big,short,long],[],false,2,data.linkage.settings,{[big.id+"/0"]:{rule}});
  const [lock,...rods]=calc(rule).mounts;
  assert.equal(lock.y,588);
  assert.deepEqual(lockPattern(lock,calc(rule).spec).map(h=>[h.face,h.u,h.v]),[
    ["door_right",460,616.5],["door_right",460,559.5],["door_right",460,588]]);
  const move=positionRule(calc(rule).spec,lock,lock.x,lock.y+41);
  const [m,up,down]=calc(move).mounts;
  assert.equal(m.y,629);
  assert.equal(up.h,rods[0].h-41);
  assert.equal(down.h,rods[1].h+41);
  assert.equal(lockPattern({...m,rule:{...m.rule,cut:false}},calc(rule).spec).length,0);
});

test("External core and internal tongue follow named features, independent of cap order",()=>{
  const part=name=>({name,vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]});
  const names=["H_锁芯_工具孔","H_后安装板_尺寸待核验","H_后部传动壳_无内部齿轮","R_锁舌_轴心至端44"];
  for(const model of [small,big]) for(const sequence of [names,[...names].reverse()]){
    const {spec:box,mounts:[m]}=planAssembly(sheet([[model]],{thickness:1.5}),[model]);
    const mesh=accessory({parts:sequence.map(part)},m,box);
    const pieces=mesh.children[0].children;
    assert.equal(pieces[sequence.indexOf(names[0])].position.z,0);
    const i=model===small?3:2;
    assert.equal(pieces[sequence.indexOf(names[i])].position.z,model===small?-1:-2);
    disposeTree(mesh);
  }
});

function lockScene(s=spec,lock=small,x,reverse=false) {
  const items=lock===big?[lock,short,long]:[lock];
  const data=sheet(items.map(m=>[m]),{...s,thickness:1.5});
  const custom=x===undefined?undefined:{[lock.id+"/0"]:{rule:{...initialRule("lock"),x}}};
  return planAssembly(data,items,[],false,2,{...defaultLink,reverse},custom);
}

test("The lock finishes turning before either leaf moves, including reversals and skipped frames",()=>{
  for(const box of [spec,{...spec,hinge:"left"},double]) {
    const open=goalPose(box,true,false);
    const path=advance(closed,open,Infinity);
    assert.deepEqual(path[0],{...closed,release:1});
    assert.deepEqual(path.at(-1),open);
    if(box===double)assert.ok(!path[1].left&&path[1].right>0);
    const reverse=advance(open,closed,Infinity);
    assert.deepEqual(reverse.at(-2),{...closed,release:1});
    assert.deepEqual(reverse.at(-1),closed);
    let p=closed;
    for(const [goal,frames] of [[open,6],[closed,3],[open,33],[closed,5],[open,50],[closed,70]]) {
      for(let i=0;i<frames;i++)for(const f of advance(p,goal,23)){
        if(f.left||f.right)assert.equal(f.release,1);
        if(box===double && f.left)assert.ok(f.right>=f.left);
        p=f;
      }
    }
    assert.deepEqual(p,closed);
  }
  assert.deepEqual(goalPose(spec,false,false,{left:91,right:0}),closed);
  assert.deepEqual(goalPose(double,false,false,{left:10,right:82}),{left:10,right:82,release:1});
});

test("MS813 turns about the spindle on either hand without moving the escutcheon, hole or sheet",()=>{
  const part=name=>({name,vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]});
  for(const box of [spec,{...spec,hinge:"left"},double]){
    const {spec:s,mounts:[m]}=lockScene(box);
    const before=lockPattern(m,s);
    const root=accessory({parts:["R_锁舌_轴心至端44","R_面板","H_锁芯_工具孔","H_后锁体"].map(part)},m,s);
    locate(root,{...m,rule:{...m.rule,side:"inside"}},s,false);
    const [tongue,face,core,back]=root.children[0].children;
    const point=(o,x,z)=>o.localToWorld(o.position.clone().set(x,0,z));
    for(const down of [true,false]) {
      drive(root,m,s,0,defaultMotion);
      assert.ok(point(face,0,7).y<0);
      assert.ok(point(tongue,-44,-21).y>21.5);
      assert.equal(Math.round(point(tongue,-44,-21).x-m.x),m.hand==="right"?-44:44);
      drive(root,m,s,1,{...defaultMotion,down});
      const end=point(tongue,-44,-21);
      assert.ok(Math.abs(end.x-m.x)<1e-6);
      assert.equal(Math.round(end.z-m.y),down?-44:44);
      assert.equal(tongue.rotation.z,core.rotation.z);
      assert.equal(back.rotation.z,0);assert.equal(face.rotation.z,0);
    }
    assert.deepEqual(lockPattern(m,s),before);
    disposeTree(root);
  }
});

test("MS821 retracts each rigid rod in its assigned guide and returns to the same station",()=>{
  for(const box of [spec,{...spec,hinge:"left"},double])for(const reverse of [false,true]){
    const {spec:s,mounts:[lock,...rods]}=lockScene(box,big,undefined,reverse);
    assert.equal(rods.length,2);
    const snapshot=JSON.stringify([lock,...rods]),depths=[];
    const before=lockPattern(lock,s);
    for(const rod of rods) {
      const root=accessory({parts:[]},rod,s);
      locate(root,rod,s,false);
      const axis=rod.y-rod.direction*(rod.h/2-8.5);
      assert.ok(Math.abs(axis-(lock.y-15))<.001);
      assert.equal(rod.direction,(rod.material.code===short.code)!==reverse?1:-1);
      for(const r of [0,.25,1,.5,0]) {
        drive(root,rod,s,r,{...defaultMotion,stroke:17});
        assert.equal(root.position.x,lock.x);
        assert.equal(root.position.z,rod.y-r*rod.direction*17);
        assert.deepEqual(root.scale.toArray(),[1,1,1]);
      }
      depths.push(root.position.y);
      disposeTree(root);
    }
    assert.ok(Math.abs(depths[0]-depths[1])>3);
    assert.deepEqual(lockPattern(lock,s),before);
    assert.equal(JSON.stringify([lock,...rods]),snapshot);
  }
});

test("Swept contacts detect a locked tongue within a fraction of a degree and clear on release",()=>{
  for(const box of [spec,{...spec,hinge:"left"},double]){
    const {spec:s,mounts}=lockScene(box);
    const scan=createClearance(s,mounts,defaultMotion);
    const goal=goalPose(s,true,false);
    const blocked={...goal,release:0,left:box===double?0:goal.left};
    assert.equal(scan.at(closed),undefined);
    assert.equal(scan.at(blocked),undefined);
    const hit=scan.sweep(closed,blocked);
    assert.match(hit.label,/锁舌与(左框|右框|中缝搭边)/);
    assert.ok(Math.max(hit.pose.left,hit.pose.right)<.3);
    let p=closed;
    for(const target of [goal,closed])for(const stop of advance(p,target,Infinity)){
      assert.equal(scan.sweep(p,stop),undefined);
      p=stop;
    }
  }
});

test("Only the dual MS821 defaults to 38 mm, including alignment, all three cuts and both rods",()=>{
  for(const code of ["JN-MS821-PLASTIC","JN-MS821-STAINLESS"]){
    const lock=make(big.code,code,"lock",big.fitting.size);
    const items=[lock,short,long];
    for(const width of [1000,1200]){
      const data=sheet(items.map(m=>[m]),{...double,width});
      data.linkage={settings:defaultLink};
      const {spec:s,mounts}=planAssembly(data,items);
      assert.deepEqual(mounts.map(m=>m.x),[38,38,38]);
      assert.equal(recommended(mounts[0],s).x,38);
      assert.equal(recommended(mounts[0],spec).x,56);
      assert.deepEqual(lockPattern(mounts[0],s).map(h=>h.u),Array(3).fill(width/2-5-38));
      const frozen=structuredClone(data);
      frozen.rows[0].fitting.rules["AE-202"].x=35;
      const old=planAssembly(frozen,items).mounts;
      assert.deepEqual(old.map(m=>m.x),[35,35,35]);
      assert.deepEqual(old.map(m=>[m.y,m.h]),mounts.map(m=>[m.y,m.h]));
      assert.equal(recommended(old[0],s).x,38);
      assert.equal(frozen.rows[0].fitting.rules["AE-202"].x,35);
    }
  }
  const smallLock=lockScene(double).mounts[0];
  assert.equal(smallLock.x,35);
  assert.equal(recommended(smallLock,double).x,35);
  assert.equal(recommended(smallLock,spec).x,52.5);
});

test("Swept rod heads check the double-door return for either stock assignment",()=>{
  for(const reverse of [true,false])for(const x of [35,undefined]){
    const {spec:s,mounts}=lockScene(double,big,x,reverse);
    assert.deepEqual(mounts.map(m=>m.x),Array(3).fill(x??38));
    const scan=createClearance(s,mounts,defaultMotion);
    const open=goalPose(s,true,false),unlocked={...closed,release:1};
    assert.equal(scan.at(closed),undefined);
    assert.equal(scan.at(open),undefined);
    for(const [from,to] of [[unlocked,open],[open,unlocked]]) {
      // Keep the latch-side leaf ahead of the return, as in actual playback.
      let hit,prev=from;
      for(const stop of advance(from,to,Infinity)) {
        hit??=scan.sweep(prev,stop);
        prev=stop;
      }
      if (x===35)assert.equal(hit.label,"上锁杆端头与中缝搭边");
      else assert.equal(hit,undefined);
    }
  }
});

test("Playback tracks brief contacts through slider changes, a dragged lock and a reduced motion jump",()=>{
  const {spec:s,mounts}=lockScene(double,big,35);
  let ui;
  const player=playback(reading=>ui=reading);
  const axis={x:9.1,y:8.5};
  const input={spec:s,mounts,trial:defaultMotion,open:false,released:false};
  player.update(input,axis);
  assert.equal(player.tick(0).hit,undefined);
  for(const right of [8,32,82]){
    player.update({...input,angles:{left:0,right}},axis);
    const frame=player.tick(Infinity);
    assert.equal(frame.hit.label,"上锁杆端头与中缝搭边");
    assert.match(ui.tip,/38 mm/);
    assert.deepEqual(frame.pose,{left:0,right,release:1});
  }
  player.update({...input,open:true,mounts:mounts.map(m=>({...m,x:m.x+3}))},axis);
  assert.equal(player.tick(Infinity).hit,undefined);
  assert.equal(ui.warning,undefined);
  assert.equal(ui.phase,"已开门");
  player.update({...input,mounts:[]},axis);
  assert.deepEqual(player.tick(Infinity).pose,closed);
  assert.equal(ui.phase,"已锁闭");
});

test("Inward parts that only intersect the turning tongue midway are reported by identity",()=>{
  const {spec:s,mounts:[m]}=lockScene();
  const blocker={...m,id:"tray",profile:"box",material:a4,rule:initialRule("box"),
    x:m.x-24,y:m.y+26,w:6,h:6,size:[6,6,30]};
  const scan=createClearance(s,[m,blocker],defaultMotion);
  const released={...closed,release:1};
  assert.equal(scan.at(closed),undefined);
  assert.equal(scan.at(released),undefined);
  const hit=scan.sweep(closed,released);
  assert.equal(hit.other,blocker.id);
  assert.ok(hit.pose.release>0 && hit.pose.release<1);
  assert.match(hit.label,/锁舌/);
});

test("Rear screen handedness, individual adjustments, snapping and resize",()=>{
  const rear={index:0,kind:"wall",face:"back"};
  for(const s of [spec,{...spec,hinge:"left"},double]){
    const factory=liveStation(s,defaultFixing,rear,0,[]);
    assert.equal(factory.source,"native");
    assert.equal(factory.x,s.width-20);
    const one=adjustPoint(defaultFixing,"wall",0,{a:75,b:45,turn:1},false);
    assert.equal(one.wall.points[1].a,20);
    const moved=liveStation(s,one,rear,0,[]);
    assert.equal(moved.u,s.hinge==="right"?75:s.width-75);
    assert.equal(moved.v,s.height-45);
    assert.equal(moved.source,"new");
    const reused=liveStation(s,one,rear,0,[{id:"H8001",type:"circle",face:"back",u:moved.u,v:moved.v,diameter:8.5}]);
    assert.equal(reused.source,"manual");
    const snapped=dragFixing(one,s,moved,s.width-22,s.height-19,true);
    assert.equal(liveStation(s,snapped,rear,0,[]).source,"native");
    assert.match(liveStation(s,dragFixing(one,s,moved,s.width-22,s.height-19,false),rear,0,[]).issue,/压型/);
    const grouped=adjustPoint(one,"wall",0,{},true);
    assert.deepEqual(grouped.wall.points.map(p=>p.a),[75,75,75,75]);
    assert.equal(liveStation(s,grouped,{...rear,index:3},0,[]).z,45);
  }
});

test("Both brackets use the folded flange bore, not the bounding-box centre",()=>{
  for(const code of wallCodes){
    const bracket=make(code,code),input=sheet([[bracket,4]]);
    input.fixingPlan={settings:defaultFixing,stations:Array.from({length:4},(_,index)=>
      liveStation(spec,defaultFixing,{index,kind:"wall",face:"back",item:code},0,[]))};
    const {mounts,checks}=planAssembly(input,[bracket]);
    assert.deepEqual(checks,[]);
    assert.equal(mounts.length,4);
    const v=code.endsWith(".40")?47:10;
    for(const m of mounts){
      const part=accessory({parts:[{vertices:[[0,0,0],[54,0,0],[27,v,2]],triangles:[[0,1,2]]}]},m,spec);
      locate(part,m,spec,false);
      part.updateMatrixWorld(true);
      const axis=part.children[0].localToWorld(part.position.clone().set(27,v,0));
      assert.ok(axis.distanceTo(part.position)<1e-6);
      const tip=part.children[0].localToWorld(part.position.clone().set(27,v+(v===47?-30:30),12));
      assert.ok(tip.y>spec.depth);
      assert.equal(tip.z>m.y,m.index<2);
      disposeTree(part);
    }
  }
});

test("Lifting eye follows the top plate on both axes, with one bore per assembly",()=>{
  const plate=make(plateCode,plateCode);
  const input=sheet([[ring,2],[plate,2]],{height:1000,depth:300});
  input.fixingPlan={top:2.5,wrap:1.5,settings:defaultFixing,stations:[0,1].map(index=>({
    kind:"ring",index,item:ring.id,face:"top"
  }))};
  const config=adjustPoint(defaultFixing,"ring",0,{a:60,b:15});
  const {mounts,checks}=planAssembly(input,[ring,plate],[],false,undefined,{...defaultLink,fixing:config});
  assert.deepEqual(checks,[]);
  assert.deepEqual(mounts.map(m=>m.x),[60,540,60,540]);
  assert.equal(mounts[0].fix,mounts[2].fix);
  assert.equal(mounts[0].fix.y,175);
  assert.equal(mounts[0].fix.u,538.5);
  assert.equal(mounts[0].fix.v,123.4);
  const skin=fixingPlate(input.spec,mounts[0],mounts,[],false);
  assert.equal(skin.children.length,3);
  assert.equal(skin.children.at(-1).geometry.userData.omitted,0);
  disposeTree(skin);
  const next=dragFixing(config,input.spec,mounts[1].fix,520,163,true);
  assert.deepEqual(next.ring.points.map(p=>[p.a,p.b]),[[80,0],[80,0]]);
  assert.equal(liveStation(input.spec,next,mounts[0].fix,1,[]).x,300);
});

test("Plinth and rain roof follow the body, preserve bores and reassemble without drift",()=>{
  for(const key of ["base","weld","slope"]){
    const item=make(outfitCodes[key],outfitCodes[key]);
    const data=sheet([[item]],{depth:300});
    const base=key==="base",weld=key==="weld";
    const p={kind:key,index:0,item:item.id,face:base?"bottom":"top",gauge:1.5,
      width:base?599:weld?610:660,depth:base?280:weld?320:330.1,height:base?100:weld?54.63:60,
      front:base?20:weld?0:-30.1,pitchX:base?478:weld?559:570,pitchY:base?206.6:weld?170:210,issue:""};
    p.points=[-1,1].flatMap(i=>[-1,1].map(j=>{
      const x=300+i*p.pitchX/2,y=160+j*p.pitchY/2-(key==="slope"?5:0);
      return {x,y,u:598.5-x,v:298.4-y,diameter:base?9:7,source:"preview"};
    }));
    data.fixingPlan={stations:[],settings:defaultFixing,wrap:1.5,outfit:{parts:[p]}};
    const {mounts,checks,spec}=planAssembly(data,[item]);
    assert.deepEqual(checks,[]);
    assert.equal(mounts.length,1);
    const m=mounts[0], mesh=accessory({parts:[]},m,spec);
    assert.ok(mesh.children.length>=4);
    if(key==="slope"){
      const vertices=[];
      mesh.traverse(o=>{
        if(!o.isMesh)return;
        const v=o.geometry.attributes.position;
        for(let i=0;i<v.count;i++){
          const a=o.localToWorld(o.position.clone().fromBufferAttribute(v,i));
          if(Math.abs(a.z-800)<.01)vertices.push(a);
        }
      });
      for(const a of p.points){
        const ring=vertices.filter(v=>Math.abs(Math.hypot(v.x-a.x,v.y-a.y)-4.5)<.001);
        assert.ok(ring.length>=24,"each flange bore must match its own panel cut");
      }
      assert.ok(vertices.some(v=>Math.abs(v.y+30.1)<.001),"front return faces the door");
    }
    const original=mesh.children.map(o=>o.position.toArray());
    for(let j=0;j<3;j++){
      positionOutfit(mesh,m,true);
      assert.equal(mesh.position.z,base?-80:92);
      locate(mesh,m,spec,true);
      assert.deepEqual(mesh.position.toArray(),[0,0,0]);
      assert.deepEqual(mesh.children.map(o=>o.position.toArray()),original);
    }
    const plate=outfitPlate(spec,m,mounts,[],false);
    assert.equal(plate.children.length,5);
    assert.equal(plate.children.at(-1).geometry.userData.omitted,0);
    for(const a of p.points){
      const v=plate.children.at(-1).geometry.attributes.position;
      const r=Array.from({length:v.count},(_,n)=>Math.hypot(v.getX(n)+1.5-a.x,298.4-v.getZ(n)-a.y));
      assert.ok(Math.abs(Math.min(...r)-a.diameter/2)<.001);
    }
    disposeTree(plate);disposeTree(mesh);
    delete data.fixingPlan;
    assert.equal(planAssembly(data,[item]).mounts.length,0);
  }
});

test("Four service covers use distinct faces on a resized base",()=>{
  const base=make(outfitCodes.base,outfitCodes.base),cover=make(outfitCodes.cover,outfitCodes.cover);
  const data=sheet([[base],[cover,4]],{width:700,depth:350});
  const parts=[{kind:"base",width:699,height:130,depth:330,item:base.id,index:0,face:"bottom"},
    ...["front","back","left","right"].map((side,index)=>({kind:"cover",item:cover.id,index,face:"bottom",
      side,width:180,height:80,depth:1.5}))];
  data.fixingPlan={stations:[],settings:defaultFixing,outfit:{parts}};
  const {mounts,spec}=planAssembly(data,[base,cover]);
  assert.equal(mounts.length,5);
  const positions=mounts.slice(1).map(m=>{
    const g=accessory({parts:[]},m,spec);
    const point=g.children[0].children[0].localToWorld(g.position.clone().set(90,40,0));
    disposeTree(g);return point.toArray().map(v=>Number(v.toFixed(1)));
  });
  assert.deepEqual(positions,[[350,20,-65],[350,350,-65],[.5,185,-65],[699.5,185,-65]]);
});
