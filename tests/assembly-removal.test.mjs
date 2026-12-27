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
const {trialFixings,syncCrossRemoval}=await import("../arc-segmented-control/src/fixing-layout.ts");
const {cross}=await import("../arc-segmented-control/src/crossbar-layout.ts");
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

test("1U V2 · 左侧取消、清单删除及更换只清面板手调排位，保留撤销、支架和旧版本",()=>{
  const original=draft();
  original.parts.push({...part(cross.bracket),version:1});
  original.fixingSettings.crossbars={[cross.bracket]:[{lift:-300,offset:10}]};
  const panel={...part(cross.panel,4),version:2};
  const d=structuredClone(original);
  d.parts.push(panel);
  d.fixingSettings.crossbars[cross.panel]=[{lift:240,offset:18,support:32}];
  const before=structuredClone(d);
  const patches=[remove(d,panel),editRow(d,panel,{type:"remove",id:panel.id}),syncCrossRemoval(d,{parts:original.parts})];
  for(const patch of patches){
    assert.deepEqual(preview(d,patch),original);
    assert.deepEqual(preview(d,syncCrossRemoval(d,patch)),original);
    assert.deepEqual(d,before);
  }
  assert.deepEqual(preview(d,editRow(d,panel,{type:"quantity",id:panel.id,qty:3})).fixingSettings,d.fixingSettings);
  const old={...d,parts:[{...panel,version:1}]};
  assert.deepEqual(preview(old,remove(old,panel)).fixingSettings,d.fixingSettings);
  delete d.fixingSettings.crossbars[cross.bracket];
  assert.equal(preview(d,remove(d,panel)).fixingSettings.crossbars,undefined);
});

test("凹凸支架 V2 · 删除及撤销不改 1U 手调排位，重选清旧位置，V1 沿用原设置",()=>{
  const d=draft(),panel={...part(cross.panel,4),version:2},bracket={...part(cross.bracket),version:2};
  d.parts.push(panel,bracket);
  d.fixingSettings.crossbars={[panel.code]:[{lift:250,offset:24}],[bracket.code]:[{lift:-200,offset:15}]};
  const before=structuredClone(d),clean=preview(d,remove(d,bracket));
  assert.deepEqual(clean.fixingSettings.crossbars,{[panel.code]:before.fixingSettings.crossbars[panel.code]});
  assert.deepEqual(clean.parts,d.parts.slice(0,-1));
  assert.deepEqual(d,before);
  assert.deepEqual(preview(clean,syncCrossRemoval(clean,{parts:d.parts})).fixingSettings,clean.fixingSettings);
  const saved={...d,parts:[panel,{...bracket,version:1}]};
  assert.deepEqual(preview(saved,remove(saved,bracket)).fixingSettings,d.fixingSettings);
});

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
