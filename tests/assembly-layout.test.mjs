import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { initialRule } from "../arc-segmented-control/src/fitting-layout.ts";

// Match the extensionless local imports used by the Vite project.
const hook=registerHooks({resolve(name, context, next) {
  return next(["./fitting-layout","./ae-linkage"].includes(name) ? name+".ts" : name,context);
}});
const {planAssembly}=await import("../arc-segmented-control/src/assembly-layout.ts");
const {defaultLink,rodProfile,foamPath}=await import("../arc-segmented-control/src/ae-linkage.ts");
const {accessory,locate,enclosure,disposeTree,sealPaths}=await import("../arc-segmented-control/src/fitting-geometry.ts");
hook.deregister();

const make = (code,modelCode="AE-PUR-"+code,template="panel",size=null) => {
  const rule=initialRule(template);
  return {id:code,version:1,code,modelCode,meshUrl:"test",name:code,
    fitting:{template,revision:0,size,rules:size?{"AE-101":rule,"AE-202":rule}:{}}};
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
  assert.equal(first.mounts[3].x,40);
  assert.equal(first.mounts[4].x,297.5);
  s.spec.hinge="left";
  s.spec.width=700;
  assert.equal(planAssembly(s,records).mounts[3].x,655);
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
