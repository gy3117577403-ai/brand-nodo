import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};

const hook=registerHooks({resolve(id,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(id)?id+".ts":id,ctx);
}});
const {enclosure,disposeTree}=await import("../arc-segmented-control/src/fitting-geometry.ts");
const {stayHeaderIssue}=await import("../arc-segmented-control/src/header-section.ts");
const {mechanism,presetStay,reach}=await import("../arc-segmented-control/src/control-layout.ts");
hook.deregister();

const height=800;
for(const hinge of ["left","right"])test("2519.000 clears the rendered "+hinge+" single-door return",()=>{
  const spec={model:"AE-101",hinge,width:600,height,depth:250,gauge:2,frameGauge:1.5,
    hingeAxis:{edge:9.05,front:7.9}};
  const q=presetStay(profile.controls.leaf,true);
  const {base}=enclosure(spec,undefined,true,true,true);
  try{
    base.updateMatrixWorld(true);
    const vertices=[];
    for(const m of base.children.filter(o=>o.userData.frame==="frame/上框")){
      const pos=m.geometry.getAttribute("position");
      for(let i=0;i<pos.count;i++)
        vertices.push(m.position.clone().fromBufferAttribute(pos,i).applyMatrix4(m.matrixWorld).toArray());
    }
    const deepest=Math.max(...vertices.map(([,,z])=>height-z));
    assert.equal(deepest,22);
    assert.ok(vertices.some(([,y,z])=>Math.abs(y-5.13604)<.001&&Math.abs(height-z-15.63604)<.001));
    assert.ok(vertices.some(([,y,z])=>Math.abs(y-22.5)<.001&&Math.abs(height-z)<.001));
    assert.ok(Math.abs(q.seat+spec.hingeAxis.edge-150.6)<1e-9);
    assert.equal(reach(spec,q),90);
    for(let step=0;step<=360;step++){
      const {span}=mechanism(spec,q,90-Math.abs(180-step)/2);
      assert.ok(span>=24&&span<=134);
    }
    const top={parts:[{id:"top",vertices}]};
    assert.equal(stayHeaderIssue(false,1.5,q.down,q.back,height,top),"");
    vertices.push([95,11,height-30.5]);
    assert.match(stayHeaderIssue(false,1.5,q.down,q.back,height,top),/上框折边/);
  }finally{disposeTree(base);}
});

test("the upper seat and moving pin are separate clearance checks",()=>{
  for(const dual of [false,true]){
    assert.equal(stayHeaderIssue(dual,1.5,25.7,29,height),"");
    assert.match(stayHeaderIssue(dual,1.5,24,29,height),/折边/);
    assert.match(stayHeaderIssue(dual,1.5,25.7,28.5,height),/上座/);
  }
});
