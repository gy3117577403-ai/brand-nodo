import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {test} from "node:test";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {controlMeshPlan}=await import("../arc-segmented-control/src/control-mesh-plan.ts");
const {defaultSettings,plan,presetStay,refs}=await import("../arc-segmented-control/src/control-layout.ts");
const {buildRig}=await import("../arc-segmented-control/src/control-rig.ts");
const {getSpec}=await import("../arc-segmented-control/src/fitting-layout.ts");
const {disposeTree}=await import("../arc-segmented-control/src/fitting-geometry.ts");
hook.deregister();

const single=getSpec({model:"AE-101",doorHinge:"right",dimensions:{width:600,height:800,depth:250}});
const dual=getSpec({model:"AE-202",dimensions:{width:1000,height:800,depth:300}});

// Cross-check the request list against the actual Three.js rig's asset reads.
function check(spec,scene,expected,detail){
  const needed=controlMeshPlan(scene,detail);
  assert.deepEqual(needed,expected);
  const reads=new Set();
  const assets=new Proxy({},{get(_,key){reads.add(key);return {parts:[]};}});
  const rig=buildRig(spec,scene,assets,detail?"detail":"whole",detail);
  try{
    rig.pose({left:90,right:90});
    assert.deepEqual(reads,new Set(Object.keys(needed)));
  }finally{disposeTree(rig.root);}
}

test("a cabinet with only 2519 stays never requests a switch or light",()=>{
  assert.deepEqual(controlMeshPlan(),{});
  const cfg=defaultSettings(single);
  check(single,plan(single,cfg),{});
  cfg.leaves[0]=presetStay(cfg.leaves[0],true);
  check(single,plan(single,cfg),{stop:refs.stop});
  cfg.leaves[0]=presetStay(cfg.leaves[0],false);
  cfg.leaves[0].lift=true;
  check(single,plan(single,cfg),{});
});

test("legacy and current stays use one reference per version, narrowed to the active leaf in detail",()=>{
  const cfg=defaultSettings(dual);
  cfg.leaves[0].stop=true;
  cfg.leaves[1]=presetStay(cfg.leaves[1],true);
  const scene=plan(dual,cfg);
  check(dual,scene,{originalStop:refs.stop,stop:refs.stop});
  check(dual,scene,{originalStop:refs.stop},{item:"stop",index:0});
  check(dual,scene,{stop:refs.stop},{item:"stop",index:1});
});

test("only a JP switch uses a separate bracket and de-selecting devices releases their meshes",()=>{
  const cfg=defaultSettings(dual);
  cfg.leaves[0].sensor=cfg.leaves[1].sensor=true;
  cfg.leaves[0].fit="side";
  Object.assign(cfg.light,{enabled:true,original:true});
  const scene=plan(dual,cfg);
  check(dual,scene,{sensor:refs.sensor,bracket:refs.bracket,lamp:refs.lamp,holder:refs.holder});
  check(dual,scene,{sensor:refs.sensor},{item:"sensor",index:0});
  check(dual,scene,{sensor:refs.sensor,bracket:refs.bracket},{item:"sensor",index:1});
  cfg.leaves[1].sensor=cfg.light.enabled=false;
  check(dual,plan(dual,cfg),{sensor:refs.sensor});
  cfg.leaves[0].sensor=false;
  check(dual,plan(dual,cfg),{});
});

test("short lights, support changes and reused rails load only the visible support",()=>{
  const cfg=defaultSettings(dual);
  cfg.light.enabled=true;
  check(dual,plan(dual,cfg),{holder:refs.holder});
  cfg.light.mount="strip";
  check(dual,plan(dual,cfg),{strip:refs.strip});
  cfg.light.mount="rail";
  const scene=plan(dual,cfg);
  const rails={rail277:"FJ.AE.KZG.277"};
  check(dual,scene,rails);
  scene.support.reuse=true;
  check(dual,scene,{});
  check(dual,scene,rails,{item:"light",index:0});
  cfg.light.original=true;
  check(dual,scene,{lamp:refs.lamp});
});
