// Run from a clean Git checkout, before installing rendering dependencies.
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";

// Load the actual selection functions and profiles. Omit imports for unrelated
// CAD/rendering paths only. If a tested function uses one, it fails immediately.
const src=new URL("../arc-segmented-control/src/",import.meta.url).href;
const modules=new Set(["control-layout","door-motion","fitting-layout","door-lock-policy","purchase-selection"]);
const hooks=registerHooks({
  resolve(id,ctx,next){
    return next(ctx.parentURL?.startsWith(src)&&/^\.\/[\w-]+$/.test(id)?id+".ts":id,ctx);
  },
  load(url,ctx,next){
    const mod=next(url,ctx);
    if(!url.startsWith(src)||!url.endsWith(".ts"))return mod;
    const source=String(mod.source).replace(/^import\s+[^;]*?\s+from\s*["']\.\/([\w-]+)["'];?/gm,
      (line,name)=>modules.has(name)?line:"");
    return {...mod,source};
  }
});
const {defaultSettings,presetStay,setStayEnd,stay,stayEnds}=await import(src+"control-layout.ts");
const {purchasePatch,pickedStay,stayIds}=await import(src+"purchase-selection.ts");
const {seedChoice}=await import(src+"cabinet-choice-default.ts");
hooks.deregister();

const entry={stay,p:{code:stay.code,version:stay.modelVersion}};
for(const [model,hinge,count] of [["AE-101","left",1],["AE-101","right",1],["AE-202","both",2]]){
  test(model+" "+hinge+" new selections use one upper stay per leaf",()=>{
    const spec={model,hinge,width:1000,height:1800,depth:600};
    const controls=defaultSettings(spec);
    const draft={model,fixingSettings:{structure:{controls}}};
    const sheet={spec,stayRule:stay};
    const top=Array.from({length:count},(_,i)=>"control/stop/"+i);
    assert.deepEqual(stayIds(controls.leaves),[]);
    assert.deepEqual(stayIds(controls.leaves.map(q=>presetStay(q,true))),top);
    assert.deepEqual(seedChoice(entry,draft).stayPoints,top);
    const patch=purchasePatch(draft,sheet,entry,count);
    const installed=patch.fixingSettings.structure.controls;
    assert.deepEqual(stayIds(installed.leaves),top);
    assert.equal(pickedStay({...sheet,structurePlan:{controls:{config:installed}}}).perUnit,count);
    assert.deepEqual(stayIds(controls.leaves),[]);
  });
}

test("manual changes and restored positions do not reapply new defaults",()=>{
  const upper=presetStay({},true);
  const both=Object.freeze(setStayEnd(upper,"bottom",true));
  const lower=Object.freeze(setStayEnd(both,"top",false));
  assert.deepEqual(stayEnds(setStayEnd(lower,"bottom",false)),[]);
  const saved=JSON.parse(JSON.stringify([both,lower]));
  assert.deepEqual(stayIds(saved),["control/stop/0","control/stop/0/bottom","control/stop/1/bottom"]);
  assert.deepEqual(stayEnds({stop:true,stopR1:true}),["top"]);
  const preference={kind:"stay",value:"bottom:top"};
  assert.deepEqual(seedChoice({...entry,preference},{model:"AE-202"}).stayPoints,
    ["control/stop/0/bottom","control/stop/1"]);
});
