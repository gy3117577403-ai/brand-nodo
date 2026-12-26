import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {editRow}=await import("../arc-segmented-control/src/assembly-choices.ts");
const {detach}=await import("../arc-segmented-control/src/assembly-removal.ts");
const {syncPlinth}=await import("../arc-segmented-control/src/base-windows.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
const {trialFixings}=await import("../arc-segmented-control/src/fixing-layout.ts");
hook.deregister();

const part=(code,perUnit=1)=>({id:code,code,perUnit});
const base=part(outfitCodes.base),cover=part(outfitCodes.cover,2);
const draft=(roof=outfitCodes.weld)=>({
  model:"AE-101",doorHinge:"left",dimensions:{width:"600",height:"800",depth:"250"},
  holes:[{id:"H8001",face:"bottom",type:"circle",u:260,v:90,diameter:9}],
  parts:[part(roof),part("FJ.AE.HDXBGJ",4)],
  fixingSettings:{...trialFixings(),wallDirection:"horizontal",structure:{edge:20}}
});
const remove=(d,row)=>detach({structurePlan:{}},d,row.id,"自选",row)?.patch??
  editRow(d,row,{type:"remove",id:row.id});
const preview=(d,patch)=>JSON.parse(JSON.stringify({...d,...patch}));

test("Unchecking a closed plinth clears even an empty window list before either canopy is previewed",()=>{
  for(const roof of [outfitCodes.weld,outfitCodes.slope]){
    const original=draft(roof);
    const added=preview(original,syncPlinth(original,{parts:[...original.parts,base]}));
    assert.deepEqual(added.fixingSettings.outfit.windows,[]);
    assert.equal(added.fixingSettings.outfit.base.drill,true);
    const patch=remove(added,base);
    assert.deepEqual(preview(added,patch),original);
    assert.deepEqual(preview(added,syncPlinth(added,patch)),original);
    assert.deepEqual(added.fixingSettings.outfit.windows,[]);
  }
});

test("Removing the plinth drops its overrides and covers while retaining independent adjustments",()=>{
  const original=draft();
  original.fixingSettings.outfit.weldRear=32;
  original.fixingSettings.outfit.weld.along=3;
  const d=preview(original,syncPlinth(original,{parts:[...original.parts,base,cover]}));
  const setup=d.fixingSettings.outfit;
  Object.assign(setup,{height:180,heightOverride:true,windowOrder:true,approved:"old",
    baseDepth:{anchor:"front",depth:192},sides:[...setup.sides].reverse()});
  setup.base.along=4;
  const before=structuredClone(d);
  const clean=preview(d,remove(d,base));
  assert.deepEqual(clean,original);
  assert.deepEqual(d,before);
  const reinstalled=preview(clean,syncPlinth(clean,{parts:[...clean.parts,base]}));
  assert.deepEqual(reinstalled.fixingSettings.outfit.windows,[]);
  assert.equal(reinstalled.fixingSettings.outfit.base.along,0);
  assert.equal(reinstalled.fixingSettings.outfit.base.drill,true);
});

test("Removing covers keeps the plinth, and an unrelated edit preserves legacy and custom windows",()=>{
  const initial=draft(),parts=[...initial.parts,base,cover];
  const d=preview(initial,syncPlinth(initial,{parts}));
  assert.equal(d.fixingSettings.outfit.windows.length,2);
  const uncovered=preview(d,remove(d,cover));
  assert.deepEqual(uncovered.parts,[...initial.parts,base]);
  assert.deepEqual(uncovered.fixingSettings.outfit.windows,[]);
  for(const state of [d,{...initial,parts}]){
    const other=preview(state,remove(state,parts[0]));
    assert.deepEqual(other.parts,parts.slice(1));
    assert.deepEqual(other.fixingSettings,state.fixingSettings);
  }
});
