import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {test} from "node:test";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {changeFilter,filterError,filterRows,resizeFilters}=await import("../arc-segmented-control/src/cabinet-filters.ts");
const {defaults,duplicate,layout,makeVent,ventPatch}=await import("../arc-segmented-control/src/panel-layout.ts");
const {getSpec}=await import("../arc-segmented-control/src/fitting-layout.ts");
hook.deregister();

const draft=(model="AE-101",doorHinge="left")=>({model,doorHinge,dimensions:{width:model==="AE-101"?"600":"1000",height:"1000",depth:"300"},
  sheetStock:{},parts:[],holes:[{id:"H12",type:"circle",diameter:8,face:"back",u:90,v:200,sourceId:"import"}]});
const config=d=>d.fixingSettings.structure.panels;
function change(d,action,sheet){
  const {patch,error}=changeFilter(d,action,sheet);
  assert.equal(error,undefined);
  return {...d,...patch};
}
function resize(d,dimensions,doorHinge=d.doorHinge){
  const next={...d,doorHinge,dimensions:{...d.dimensions,...dimensions}};
  const {patch,error}=resizeFilters(d,next);
  assert.equal(error,undefined);
  return {...next,...patch};
}

test("9803 pairs use physical left/top and right/bottom, with independent machining and review",()=>{
  for(const [model,hinge,mirror] of [["AE-101","left",false],["AE-101","right",true],["AE-202","",false]]){
    const initial=draft(model,hinge),before=structuredClone(initial);
    const d=change(initial,{type:"enable"}),rows=filterRows(d);
    assert.deepEqual(initial,before);
    assert.equal(d.holes,initial.holes);
    assert.equal(d.parts,initial.parts);
    assert.deepEqual([rows.top.side,rows.bottom.side],["left","right"]);
    assert.deepEqual([rows.top.vent.face,rows.bottom.vent.face],mirror?["right","left"]:["left","right"]);
    for(const {vent,rear,offset} of Object.values(rows)){
      assert.equal(rear,185.475);
      assert.equal(offset,141);
      assert.deepEqual([vent.model,vent.kit,vent.cut,vent.bore],[2,"pair",true,5]);
    }
    const plan=layout(getSpec(d),config(d),{lockPlan:[]});
    assert.deepEqual(plan.faults,[]);
    assert.equal(plan.holes.length,10);
    for(const [i,g] of plan.groups.entries()){
      assert.equal(g.review,true);
      assert.ok(Math.abs(g.u-185.475)<.00001);
      assert.equal(g.v,i?141:859);
      assert.equal(g.holes[0].width,122);
      assert.deepEqual(g.holes.slice(1).map(h=>h.diameter),[5,5,5,5]);
    }
    assert.deepEqual(changeFilter(d,{type:"enable"}),{patch:{}});
    const one=change(d,{type:"remove",row:"top"});
    assert.equal(layout(getSpec(one),config(one),{lockPlan:[]}).holes.length,5);
  }
});

test("swap, single-row edits, re-enable and resizing preserve manual offsets and the physical side",()=>{
  const first=change(draft(),{type:"add",row:"bottom"});
  const adjusted=change(first,{type:"move",row:"bottom",offset:184.375,side:"left"});
  const both=change(adjusted,{type:"enable"});
  assert.equal(filterRows(both).top.side,"right");
  assert.equal(filterRows(both).bottom.vent,filterRows(adjusted).bottom.vent);
  const swapped=change(both,{type:"swap"});
  const moved=change(swapped,{type:"move",row:"top",offset:152.321});
  const changed=resize(moved,{height:"813",depth:"250"},"right");
  const {top,bottom}=filterRows(changed);
  assert.deepEqual([top.side,top.offset,top.vent.face,top.rear],["left",152.321,"right",135.475]);
  assert.deepEqual([bottom.side,bottom.offset,bottom.vent.face,bottom.rear],["right",184.375,"left",135.475]);
  const back=resize(changed,{height:"1000",depth:"300"},"left");
  assert.deepEqual(config(back),config(moved));
  for(const height of ["","1","10","100"]){
    const result=resizeFilters(moved,{...moved,dimensions:{...moved.dimensions,height}});
    assert.ok(result.error);
    assert.deepEqual(result.patch,{});
  }
  assert.ok(changeFilter(back,{type:"move",row:"top",offset:30}).error);
  assert.ok(changeFilter(back,{type:"move",row:"top",offset:NaN}).error);
});

test("manual groups, other choices, locks and original holes survive removal, including non-contiguous rows",()=>{
  const d=change(draft(),{type:"enable"});
  const legacy=makeVent("left",2,58,25),door=makeVent(),back=makeVent("back");
  const cfg=config(d),[top,bottom]=cfg.vents;
  cfg.vents=[legacy,top,door,bottom,back];
  cfg.approved="a".repeat(64);
  d.positionPins=["hinge","panel/v0","panel/v1","panel/v2","panel/v3","panel/v4","lock/0"];
  const previous=structuredClone(d);
  const removed=change(d,{type:"disable"});
  assert.deepEqual(d,previous);
  assert.equal(removed.holes,d.holes);
  assert.equal(config(removed).approved,undefined);
  assert.deepEqual(config(removed).vents,[legacy,door,back]);
  assert.deepEqual(removed.positionPins,["hinge","panel/v0","panel/v1","panel/v2","lock/0"]);
  assert.deepEqual(filterRows(removed),{});
  const one=change(d,{type:"delete",index:1});
  assert.deepEqual(config(one).vents,[legacy,door,bottom,back]);
  assert.equal(filterRows(one).bottom.index,2);
  assert.deepEqual(one.positionPins,["hinge","panel/v0","panel/v1","panel/v2","panel/v3","lock/0"]);
  const stale=changeFilter(one,{type:"delete",index:1},{structurePlan:{panels:{config:cfg}}});
  assert.match(stale.error,/重新选择/);
  assert.deepEqual(stale.patch,{});
  const manualRemoved=change(one,{type:"delete",index:0});
  assert.equal(filterRows(manualRemoved).bottom.index,1);
  assert.deepEqual(config(change(manualRemoved,{type:"remove",row:"bottom"})).vents,[door,back]);
  const resized=resize(d,{height:"800",depth:"250"},"right");
  assert.equal(config(resized).vents[0],legacy);
  assert.equal(config(resized).vents[2],door);
  assert.equal(config(resized).vents[4],back);
  assert.equal(config(resized).approved,undefined);
});

test("manual copies and incompatible edits detach without making unmarked 9803 groups managed",()=>{
  const d=change(draft(),{type:"add",row:"top"}),{vent}=filterRows(d).top;
  for(const copy of [duplicate(getSpec(d),vent,true),duplicate(getSpec(d),vent,false),
    ventPatch(vent,{model:1}),ventPatch(vent,{face:"door"}),ventPatch(vent,{kit:"fan"})])
    assert.equal(Object.hasOwn(copy,"filterRow"),false);
  assert.equal(ventPatch(vent,{face:"right",z:60,cut:false}).filterRow,"top");
  assert.equal(ventPatch(makeVent("left",2),{z:70}).filterRow,undefined);
  const old=makeVent("left",2);
  const sheet={structurePlan:{config:{panels:{...defaults,vents:[old]}}}};
  const picked=change(draft(),{type:"enable"},sheet);
  assert.equal(config(picked).vents[0],old);
  assert.deepEqual(config(change(picked,{type:"disable"})).vents,[old]);
});

test("invalid dimensions and the 24-group cap prevent partial addition but allow cleanup",()=>{
  const d=change(draft(),{type:"enable"});
  const shallow={...d,dimensions:{...d.dimensions,depth:"180"}};
  assert.match(filterError(shallow),/柜深/);
  assert.deepEqual(resizeFilters(d,shallow).patch,{});
  assert.equal(config(change(shallow,{type:"disable"})).vents.length,0);
  const sheet={structurePlan:{config:{panels:{...defaults,vents:Array.from({length:23},()=>makeVent())}}}};
  const response=changeFilter(draft(),{type:"enable"},sheet);
  assert.match(response.error,/24/);
  assert.deepEqual(response.patch,{});
  assert.equal(sheet.structurePlan.config.panels.vents.length,23);
});

test("a 200 deep cabinet clears a flat mounting plate and rechecks the fold on height changes",()=>{
  const d=draft();
  d.dimensions={...d.dimensions,height:"800",depth:"200"};
  const sheet={structurePlan:{folded:false,wrap:1.5,gauge:{mount:2.5},config:{fold:0,lip:15}}};
  const installed=change(d,{type:"enable"},sheet);
  assert.equal(filterRows(installed).top.rear,88.6);
  const tall={...installed,dimensions:{...installed.dimensions,height:"1000"}};
  const result=resizeFilters(installed,tall,sheet);
  assert.match(result.error,/安装板或折边/);
  assert.deepEqual(result.patch,{});
  assert.match(filterError(tall,sheet),/柜深不足/);
  assert.match(filterError({...d,dimensions:tall.dimensions},sheet),/柜深不足/);
  const deep=resize(installed,{depth:"250",height:"1000"});
  assert.equal(filterRows(deep).bottom.rear,135.475);
  const custom={...d,dimensions:tall.dimensions,fixingSettings:{structure:{fold:1,mount:3}}};
  assert.equal(filterRows(change(custom,{type:"enable"},sheet)).top.rear,89.1);
});
