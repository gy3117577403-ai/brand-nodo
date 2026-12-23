import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};

const hook=registerHooks({resolve(name,ctx,next){
  const local=ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name);
  return next(local?name+".ts":name,ctx);
}});
const { extraTrialModels, coversTrial, trialLabel }=await import("../arc-segmented-control/src/price-list-data.ts");
const { inZone }=await import("../arc-segmented-control/src/material-zone.ts");
hook.deregister();

const info={cabinetIndex:{AE:{active:true},"AE-101":{active:true,parent:"AE"},"AE-202":{active:true,parent:"AE"}}};
const record=code=>({selectable:true,code,modelCode:code,version:1,id:code,meshUrl:"mesh",targets:["AE-101"]});
const roof=record("FJ.FYD.400.250");
const directory={...profile,roofSample:{id:roof.id,scopes:["AE-101:left","AE-101:right","AE-202"]}};

test("R2 补充双开试装范围，原版适用范围不变",()=>{
  const m=extraTrialModels(roof,info,directory);
  assert.deepEqual(m,["AE-202"]);
  assert.equal(trialLabel(m),"双开仅试装");
  assert.ok(coversTrial(m,info,"AE-202")&&coversTrial(m,info,"AE"));
  assert.ok(!coversTrial(m,info,"AE-101"));
  assert.ok(!inZone(roof,info,"AE-202"));
  assert.deepEqual(roof.targets,["AE-101"]);
  assert.deepEqual(extraTrialModels(roof,info,profile),[]);
  assert.deepEqual(extraTrialModels({...roof,targets:["AE"]},info,directory),[]);
});
test("吊环和加强板按已登记版本匹配，失效记录不补范围",()=>{
  for(const p of [record("FJ.AE.DHJQB.50"),{...record("30315000020"),modelCode:"AE-PUR-30315000020"}]){
    assert.deepEqual(extraTrialModels(p,info,profile),["AE-202"]);
    for(const patch of [{version:2},{meshUrl:""},{selectable:false},{modelCode:"other"}]){
      assert.deepEqual(extraTrialModels({...p,...patch},info,profile),[]);
    }
  }
});
test("小壁挂件允许仅试装，未登记型号和停用柜型不扩大",()=>{
  const p={...record("JN-ATT-026"),targets:[]};
  const m=extraTrialModels(p,info,profile);
  assert.deepEqual(m,["AE-101","AE-202"]);
  assert.equal(trialLabel(m),"单开、双开仅试装");
  assert.deepEqual(extraTrialModels({...record("other"),targets:[]},info,profile),[]);
  const off={cabinetIndex:{...info.cabinetIndex,"AE-202":{active:false,parent:"AE"}}};
  assert.deepEqual(extraTrialModels(p,off,profile),["AE-101"]);
});
