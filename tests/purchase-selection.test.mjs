import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hooks=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {cabinetEntries,inPickPage,initialUnits}=await import("../arc-segmented-control/src/cabinet-selection.ts");
const {purchasePatch,purchaseLimits,lockVariantPatch}=await import("../arc-segmented-control/src/purchase-selection.ts");
const {installedLock,lockOptions,matchingLock,lockSelectOptions}=await import("../arc-segmented-control/src/assembly-locks.ts");
const {candidate}=await import("../arc-segmented-control/src/bom-data.ts");
const {stockRecovery}=await import("../arc-segmented-control/src/assembly-relations.ts");
const {installedTrialIds}=await import("../arc-segmented-control/src/door-lock-policy.ts");
hooks.deregister();

const models=["AE-101","AE-202"];
const info={cabinetIndex:Object.fromEntries(models.map(model=>[model,{active:true,parent:"AE",name:model}]))};
const make=(code,extra={})=>({
  id:code,code,kind:"auxiliary",name:code,category:"",specification:"通用",unit:"件",targets:["AE"],
  modelCode:"AE-PUR-"+code,version:1,selectable:true,meshUrl:"mesh",applicable:true,
  fitting:{template:"panel",rules:{},size:[10,10,10]},...extra,
});
const lock=(large,ss=false)=>{
  const code=large?"30104000002":"30102000002", key=large?"MS821":"MS813";
  return make(code,{id:code+(ss?"-ss":""),name:large?"MS821 大锁":"MS813 小方锁",
    modelCode:"JN-"+key+"-"+(ss?"STAINLESS":large?"PLASTIC":"ZINC"),
    specification:ss?"不锈钢配置":"普钢配置",
    standard:{rules:models.map(target=>({target,variant:ss?"stainless":"steel"}))},
    fitting:{template:"lock",size:[12,60,20],rules:{"AE-101":{enabled:true},"AE-202":{enabled:true}}}});
};
const base=(p,perUnit=1)=>({...p,perUnit,modelVersion:p.version,depth:0,source:"条件标配",standard:true});
const small=lock(false),large=lock(true);
const tube=make("30209000002",{name:"AE 箱铰链管",specification:"长度 25 mm"});
const hinge=make("30209000001",{name:"AE 箱铰链配件",specification:"普钢配置"});
const eye=make("30315000020",{name:"吊环",specification:"普钢配置",targets:["AE-101"]});
const roof=make("FJ.FYD.400.250",{kind:"accessory",cabinetMount:{model:"AE-101",roofRevision:2}});
const example=(dual=false)=>{
  const model=models[+dual], width=dual?1000:600,count=dual?6:3;
  const d={model,doorHinge:dual?"":"left",dimensions:{width:String(width),height:"800",depth:"250"},
    sheetStock:{body:{thickness:1.5,grade:"SECC"}},parts:dual?[]:[roof]};
  const sheet={spec:{model,width,height:800,depth:250,hinge:dual?"both":"left",material:"steel"},
    rows:[base(hinge,count),base(small),...d.parts.map(p=>base(p))],
    hingePlan:{count},structurePlan:{config:{}}};
  const items=(list,replace)=>cabinetEntries(list,info,d,replace,"auxiliary",sheet);
  return {d,sheet,items};
};

test("外门锁按实际数量及试装件回显，换型、取消和恢复只改门锁组",()=>{
  const {sheet,d}=example();
  const trials=["MS705-1","MS830"].map(trialLock=>make("JN-"+trialLock+"-STEEL",{
    fitting:{...small.fitting,trialLock}
  }));
  const choices=lockOptions(sheet,[small,large,...trials]);
  const select=value=>choices.find(v=>v.value===value);
  const active=()=>matchingLock(installedLock(sheet),choices);
  assert.equal(active().value,"MS813");
  assert.deepEqual(lockSelectOptions(choices).map(o=>o.label),["MS813 小方锁","MS813 双锁","MS821 大锁","恢复随规格选锁","本柜不装锁"]);
  sheet.rows=[base(small,2)];
  assert.equal(active().value,"MS813-pair");
  const patch=choice=>lockVariantPatch(d,sheet,choice);
  assert.equal(patch(active()).fixingSettings.structure.panels.lock.count,2);
  assert.equal(patch(select("MS813")).fixingSettings.structure.panels.lock.count,1);
  assert.equal(patch(select("MS821")).fixingSettings.structure.panels.lock.kind,"MS821");
  for(const kind of ["trial","MS705","MS713-C","MS830"])assert.throws(()=>patch({kind,article:trials[1]}),/尚未确认/);
  assert.throws(()=>patch({...select("MS821"),article:trials[1]}),/尚未确认/);
  d.parts.push(trials[1]);
  sheet.rows=[base(trials[1])];
  assert.equal(installedLock(sheet).kind,"trial");
  assert.equal(active(),undefined);
  Object.assign(d,patch(select("none")));
  assert.equal(d.fixingSettings.structure.panels.lock.kind,"none");
  assert.deepEqual(d.parts,[roof]);
  sheet.rows=[];
  assert.equal(active().kind,"none");
  assert.equal(patch(select("stock")).fixingSettings.structure.panels.lock.kind,"stock");
  const dual=lockOptions(example(true).sheet,[small,large]);
  assert.deepEqual(dual.filter(v=>v.kind==="MS813").map(v=>v.count),[2]);
});

test("按静铰链数量手选动铰链管，恢复标配不增加采购行",()=>{
  for(const hand of ["left","right","both"]){
    const {d,sheet,items}=example(hand==="both");
    if(hand==="right")sheet.spec.hinge=d.doorHinge=hand;
    const count=sheet.hingePlan.count;
    Object.assign(sheet.hingePlan,{top:57.5,bottom:57.5,sides:"installed",joint:{length:25,manual:false}});
    const choice=items([tube,hinge]).find(e=>e.p.code===tube.code);
    assert.equal(choice.state,"可试装");
    assert.deepEqual(purchaseLimits(tube,sheet),{min:count,max:count,step:1});
    for(const length of [25,21.2,"auto"]){
      const patch=purchasePatch(d,sheet,choice,count,undefined,length);
      assert.deepEqual(Object.keys(patch),["hingeSettings"]);
      assert.equal(patch.hingeSettings.tubeLength,length==="auto"?undefined:length);
      assert.equal(patch.hingeSettings.sides,"installed");
      Object.assign(d,patch);
    }
    assert.throws(()=>purchasePatch(d,sheet,choice,count-1));
  }
});

test("按分类图匹配采购件，排除自制件和未绑定、仅供参考的模型",()=>{
  const {items}=example();
  const unbound=make("JN-MS713-3A-STEEL",{targets:[],name:"MS713-3A 按钮锁",specification:"普钢配置"});
  const ref=make("2519.000",{name:"门限位 2519.000",specification:"169 × 37.9 × 62.6 mm",selectable:false});
  const earth=make("AE-REF-EARTH-200",{targets:[],meshUrl:null,name:"接地编织带 200 mm"});
  const seal=make("30215000004",{modelCode:"JN-AE-DOUBLE-SEAL",targets:["AE-202"],name:"AE 箱双门密封胶"});
  const all=items([earth,unbound,hinge,eye,ref,seal,roof]);
  assert.deepEqual(all.map(e=>e.category),["吊装件","密封件","接地带","铰链","门限位器"]);
  assert.deepEqual(all.map(e=>e.state),["可试装","不适用","待配置","已装配","仅供参考"]);
  assert.match(all[2].reason,/三维模型/);
});

test("未知门锁和错误的型号绑定不能通过采购、非标 BOM 或恢复标配带入",()=>{
  const {sheet,d,items}=example();
  const legacy=make("JN-MS830-STEEL");
  const unknown=[legacy,make("JN-MS999-STEEL"),make("other",{fitting:small.fitting}),
    make("unknown",{standard:{rules:[{target:"AE",group:"门锁"}]}}),
    {...large,modelCode:"JN-MS813-ZINC"},{...large,fitting:{...large.fitting,trialLock:"MS830"}}];
  assert.deepEqual(installedTrialIds([small,legacy,large]),[legacy.id]);
  assert.equal(candidate(large,sheet.spec,info),true);
  for(const p of unknown){
    assert.deepEqual(items([p]),[]);
    assert.equal(candidate(p,sheet.spec,info),false);
    const entry={id:p.id,code:p.code,type:"remove",slot:"manual",perUnit:1};
    assert.equal(stockRecovery({...sheet,stockChoices:[entry],assemblyChanges:[entry]},d,p),undefined);
  }
});

test("三种门向均不可新增六款试装锁，历史已装锁可换回 MS813 双锁",()=>{
  for(const direction of ["left","right","both"])for(const ss of [false,true]){
    const {sheet,d,items}=example(direction==="both");
    const point=lock(false,ss);
    d.doorHinge=direction==="both"?"":direction;
    sheet.spec.hinge=direction;
    if(ss){d.sheetStock.body.grade="SUS304";sheet.spec.material="stainless";}
    sheet.rows=[base(point,2)];
    const original=d.parts.slice();
    for(const kind of ["MS705-1","MS713-3A","MS830"]){
      const code="JN-"+kind+(ss?"-STAINLESS":"-STEEL");
      const trial=make(code,{modelCode:code,specification:point.specification,standard:point.standard,
        fitting:{...point.fitting,trialLock:kind}});
      assert.deepEqual(items([trial]),[]);
      assert.deepEqual(items([trial],point.id),[]);
      assert.throws(()=>purchasePatch(d,sheet,{p:trial,state:"可试装"},1),/尚未确认/);
      d.parts=[...original,trial];
      sheet.rows=[base(trial)];
      const [back]=items([point]);
      assert.equal(back.swap,true);
      const restore=purchasePatch(d,sheet,back,initialUnits(point,d));
      assert.deepEqual(restore.parts,original);
      assert.equal(restore.fixingSettings.structure.panels.lock.count,2);
    }
  }
});

test("同编码按材质及实际标配识别，切换材质不混入另一档锁",()=>{
  const {d,sheet,items}=example();
  const stainless=lock(true,true);
  const choices=()=>items([small,large,stainless,lock(false,true)]).filter(r=>inPickPage(r,"candidate"));
  assert.deepEqual(choices().map(r=>r.p.id),[large.id]);
  d.sheetStock.body.grade="SUS304";sheet.spec.material="stainless";
  sheet.rows=[base(lock(false,true))];
  assert.deepEqual(choices().map(r=>r.p.id),[stainless.id]);
});

test("大锁替换小锁，沿用已保存定位和无关配件，禁止独立添加锁杆",()=>{
  const {d,sheet,items}=example();
  const rod=make("30199000155");
  const key="AE-101:left|"+large.id;
  const [entry,follower]=items([{...large,confirmedMounts:{"AE-101:left":7}},rod]);
  assert.equal(entry.swap,true);
  assert.equal(follower.state,"随件配套");
  assert.throws(()=>purchasePatch(d,sheet,follower,1));
  d.mountUpdates={[key]:3};
  const patch=purchasePatch(d,sheet,entry,1);
  assert.equal(patch.fixingSettings.structure.panels.lock.kind,"MS821");
  assert.equal(patch.mountUpdates[key],3);
  assert.deepEqual(patch.parts,[roof]);
  assert.throws(()=>purchasePatch(d,sheet,entry,2));
  sheet.rows=[base(large),{...base(rod),lockFollower:true}];
  sheet.structurePlan.config.panels=patch.fixingSettings.structure.panels;
  assert.deepEqual(items([large,rod]).map(r=>r.origin),["门板选配","随锁配套"]);
});

test("铰链管受实际铰链数限制，双门铰链数量成对调整",()=>{
  const {d,sheet,items}=example(true);
  const [joint,insert]=items([hinge,tube]);
  assert.equal(joint.installed.perUnit,6);
  assert.deepEqual(purchaseLimits(hinge,sheet),{min:4,step:2,max:12});
  assert.throws(()=>purchasePatch(d,sheet,joint,5));
  assert.throws(()=>purchasePatch(d,sheet,insert,7));
  assert.equal(purchasePatch(d,sheet,insert,6).parts[0].kind,"auxiliary");
  const patch=purchasePatch(d,sheet,joint,8);
  assert.equal(patch.assemblyOptions.actions[0].qty,8);
  assert.deepEqual(d.parts,[]);
});

test("吊环互斥时仅预演换装，保留原工程防雨顶，未登记时双门不提供吊环",()=>{
  const {d,sheet,items}=example();
  const [entry]=items([eye]);
  assert.equal(entry.swap,true);
  assert.deepEqual(purchasePatch(d,sheet,entry,2).parts.map(p=>p.code),[eye.code]);
  assert.deepEqual(d.parts,[roof]);
  assert.equal(example(true).items([eye])[0].state,"不适用");
});

test("已登记的双门工程按 R1 柜高规则试装配对吊环，禁止单只及错误材质",()=>{
  const {d,sheet,items}=example(true);
  sheet.liftingRule={revision:1,code:eye.code,modelVersion:1,minHeight:1000,maxHeight:1200,quantity:2};
  const part={...eye,applicable:false};
  assert.equal(items([part])[0].state,"尺寸不符");
  d.dimensions.height="1000";
  sheet.spec.height=1000;
  const [entry]=items([part]);
  assert.equal(entry.state,"可试装");
  assert.deepEqual(purchaseLimits(part,sheet),{min:2,step:1,max:2});
  assert.throws(()=>purchasePatch(d,sheet,entry,1));
  assert.equal(purchasePatch(d,sheet,entry,2).parts[0].perUnit,2);
  assert.equal(items([{...part,specification:"不锈钢配置"}])[0].state,"不适用");
});
