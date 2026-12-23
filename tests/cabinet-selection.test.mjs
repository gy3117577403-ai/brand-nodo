import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {cabinetEntries,inPickPage,pickerCode,proposedParts}=await import("../arc-segmented-control/src/cabinet-selection.ts");
const {innerCodes,inner}=await import("../arc-segmented-control/src/inner-door-layout.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
const {checkedRoof,requireRoofRule,roofScope}=await import("../arc-segmented-control/src/cabinet-roof-choice.ts");
const {braceChoice,changeBrace,pickedBrace,braceId}=await import("../arc-segmented-control/src/cabinet-brace.ts");
const {braceStandard}=await import("../arc-segmented-control/src/door-brace.ts");
hook.deregister();
test("a manual brace selection owns the existing pair on each leaf and restores only that pair",()=>{
  for(const [model,doorHinge,n] of [["AE-101","left",2],["AE-101","right",2],["AE-202","",4]]){
    const d={...draft,model,doorHinge,parts:[{id:"kept"}]};
    const entry=braceChoice(braceStandard,d);
    assert.equal(entry.state,"已标配");
    assert.equal(entry.category,"柜门及配件");
    assert.equal(entry.installed.perUnit,n);
    for(const scope of ["candidate","all","installed"])assert.ok(inPickPage(entry,scope));
    assert.equal(braceChoice(braceStandard,d,"other"),undefined);
    const first=changeBrace(d,entry.brace);
    assert.equal(first.parts,undefined);
    const saved={...d,...first},cfg=saved.fixingSettings.structure.panels;
    assert.equal(cfg.braceRevision,1);
    cfg.lock={...cfg.lock,top:61};
    cfg.vents=[{id:"retained"}];
    const again=braceChoice(braceStandard,saved,braceId);
    assert.equal(again.state,"已装配");
    assert.ok(inPickPage(again,"candidate"));
    const moved=changeBrace(saved,again.brace,{position:{inset:30,end:32}});
    const p=pickedBrace(model,800,moved.fixingSettings.structure.panels);
    assert.deepEqual([p.id,p.code,p.perUnit],[braceId,"FJ.WJJ.736",n]);
    const restored=changeBrace({...saved,...moved},again.brace,{restore:true}).fixingSettings.structure.panels;
    assert.equal(pickedBrace(model,800,restored),undefined);
    assert.deepEqual(restored.brace,{inset:31,end:30});
    assert.equal(restored.lock.top,61);
    assert.deepEqual(restored.vents,[{id:"retained"}]);
    assert.equal(cfg.braceRevision,1);
    assert.deepEqual(d.parts,[{id:"kept"}]);
  }
});


const models=["AE-101","AE-202"];
const info={cabinetIndex:Object.fromEntries(models.map(key=>[key,{active:true,parent:"AE",name:key}]))};
const draft={model:models[0],doorHinge:"left",dimensions:{width:"600",height:"800",depth:"250"},
  sheetStock:{body:{thickness:1.5,grade:"SPCC"}},parts:[]};
const make=(code,fields={})=>({
  id:code,code,kind:"accessory",name:code,category:"",specification:"",unit:"件",targets:["AE"],
  modelCode:code,version:1,selectable:true,meshUrl:"mesh",applicable:true,
  fitting:{rules:{"AE-101":{enabled:true},"AE-202":{enabled:true}},size:[10,10,10]},...fields,
});
const box=make("FJ.A4",{version:2,name:"A4 资料盒",specification:"270 × 230 × 30 mm · 冷轧板"});
const rows=(items,extra={},replace)=>cabinetEntries(items,info,{...draft,...extra},replace);
const single=(item,extra={},replace)=>rows([item],extra,replace)[0];
const part=(item)=>proposedParts(draft,item,1,[item]).parts[0];

const welded=make(outfitCodes.weld,{name:"防雨顶焊接总成",specification:"410 × 50 × 270.1 mm",
  targets:["AE-101"],confirmedMounts:{"AE-101:left":1},fitting:{rules:{}}});
const roofRows=(d,catalog,mount)=>cabinetEntries(catalog,info,d,undefined,"accessory",undefined,mount);
for (const [model,hand,scope] of [["AE-101","left","AE-101:left"],["AE-101","right","AE-101:right"],["AE-202","","AE-202"]]){
  test(scope+" 从手动选配选择、移出再选，保留 R2 且每柜仅一套",()=>{
    const d={...draft,model,doorHinge:hand,dimensions:{...draft.dimensions,width:hand?"600":"1000"}};
    const mount={model,roofRevision:2};
    const catalog=[{...welded,applicable:model==="AE-101"}];
    const [item]=roofRows(d,catalog,mount);
    assert.equal(roofScope(d),scope);
    assert.equal(item.category,"防雨顶");
    assert.match(item.hint,/随柜宽、柜深调整/);
    assert.equal(item.roofMount.roofRevision,2);
    assert.ok(inPickPage(item,"candidate"));
    assert.deepEqual(item.p.targets,["AE-101"]);
    const change=proposedParts(d,item.p,1,catalog,undefined,item.roofMount);
    assert.equal(change.releases,undefined);
    const next=JSON.parse(JSON.stringify({...d,parts:change.parts}));
    assert.equal(next.parts.length,1);
    assert.deepEqual(next.parts[0].cabinetMount,mount);
    const [saved]=roofRows(next,catalog,mount);
    assert.ok(inPickPage(saved,"installed")&&!inPickPage(saved,"candidate"));
    assert.throws(()=>proposedParts(next,item.p,1,catalog,undefined,mount),/限一套/);
    assert.throws(()=>proposedParts(d,item.p,2,catalog,undefined,mount),/限一套/);
    assert.equal(roofRows({...next,parts:[]},catalog,mount)[0].state,"可试装");
  });
}

test("试装绑定不放开其他型号、缺图版本、普通报价或未明确适用的柜型",()=>{
  const dual={...draft,model:"AE-202"};
  const mount={model:"AE-202",roofRevision:2};
  const slope=make(outfitCodes.slope,{targets:["AE-101"]});
  assert.equal(roofRows(dual,[welded])[0].state,"不适用");
  assert.equal(roofRows(dual,[welded],{...mount,model:"AE-101"})[0].state,"不适用");
  assert.equal(roofRows(dual,[welded],{...mount,roofRevision:1})[0].state,"不适用");
  assert.equal(roofRows(dual,[slope],mount)[0].state,"不适用");
  for(const other of [{version:2},{modelCode:"other"},{meshUrl:null},{fitting:null},{selectable:false}])
    assert.equal(roofRows(dual,[{...welded,...other}],mount)[0].state,"待配置");
  assert.ok(roofRows(dual,[welded,{...welded,id:"copy"}],mount).every(e=>!inPickPage(e,"candidate")));
  const havingSlope={...dual,parts:[part(slope),part(box)]};
  const [swap]=roofRows(havingSlope,[welded],mount);
  assert.ok(swap.swap);
  const {parts}=proposedParts(havingSlope,welded,1,[welded],undefined,mount);
  assert.deepEqual(parts.map(i=>i.id),[welded.id,box.id]);
  assert.equal(havingSlope.parts[0].id,slope.id);
});

test("R2 必须存在于本柜型规则库，预览须取得两块贴合固定板和四个不同孔位",()=>{
  const book={scopes:["AE-202"],history:[{revision:2}]};
  requireRoofRule(book,"AE-202");
  assert.throws(()=>requireRoofRule(book,"AE-101:left"),/R2/);
  assert.throws(()=>requireRoofRule({...book,history:[{revision:1}]},"AE-202"),/R2/);
  const plates=["left","right"].map(role=>({role,height:17,gauge:1.5,length:222}));
  const points=[0,1,2,3].map(i=>({x:i%2,y:i>>1}));
  const top={kind:"weld",item:welded.id,roofRevision:2,roofSeat:{drop:15.5},supportLength:222,structure:{plates},points};
  const check=(...parts)=>checkedRoof({fixingPlan:{outfit:{parts}}},welded.id);
  assert.equal(check(top),top);
  for(const bad of [{roofRevision:1},{roofSeat:{drop:0}},{structure:{plates:plates.slice(0,1)}},
    {points:points.slice(1)},{points:points.map(()=>points[0])},{supportLength:300},{invalid:true}])
    assert.throws(()=>check({...top,...bad}),/R2/);
  assert.throws(()=>check(top,top),/R2/);
});

test("从分类图核对资料盒，保留原名和编码，重名或重复签名不能自动归类",()=>{
  const steel=make("JN-ATT-011",{name:"A4 资料盒",specification:"A4 · 碳钢",targets:[]});
  const stainless=make("JN-ATT-011-SS",{name:"A4 资料盒",specification:"A4 · 304 不锈钢",targets:[]});
  const items=rows([box,stainless,steel,make("采购件",{kind:"auxiliary"})]);
  assert.deepEqual(items.map(x=>x.category),Array(3).fill("资料盒"));
  assert.deepEqual(items.map(x=>x.p.code),[steel.code,stainless.code,box.code]);
  assert.deepEqual(items.filter(x=>inPickPage(x,"candidate")).map(x=>x.p),[box]);
  assert.match(pickerCode(box),/图纸版/);
  assert.equal(part(box).name,"A4 资料盒");
  assert.equal(part(box).code,"FJ.A4");
  assert.ok(rows([box,{...box,id:"copy"}]).every(e=>e.category==="未分类"));
});

test("单门左右开按方向、材质和适用范围判断，双门不沿用单门规则",()=>{
  const p={...box,fitting:{size:[10,10,10],rules:{"AE-101:left":{enabled:true},"AE-101:right":{enabled:false}}}};
  assert.equal(single(p).state,"可试装");
  assert.equal(single(p,{doorHinge:"right"}).state,"待配置");
  assert.equal(single({...box,targets:["AE-101"]},{model:"AE-202"}).state,"不适用");
  assert.equal(single({...box,standard:{rules:[{target:"AE-101",variant:"stainless"}]}}).state,"不适用");
  assert.equal(single({...box,selectable:false}).state,"仅供参考");
  assert.equal(single({...box,meshUrl:null}).state,"待配置");
  assert.equal(single(make(outfitCodes.base),{model:"AE-202"}).state,"不适用");
});

test("柜深精确匹配扩展轨，改深度重算",()=>{
  const rail={...make("FJ.AE.KZG.277"),version:2};
  assert.equal(single(rail).state,"尺寸不符");
  assert.match(single(rail).reason,/L227/);
  assert.equal(single(rail,{dimensions:{...draft.dimensions,depth:"300"}}).state,"可试装");
});

test("内门板带入唯一配套立柱，更换时一并移出且不改原草稿",()=>{
  const kit=innerCodes.map(code=>make(code));
  const leaf=kit.find(p=>p.code===inner.codes.leaf);
  const post=kit.find(p=>p!==leaf);
  assert.equal(single(post).state,"缺少配套");
  assert.throws(()=>proposedParts(draft,leaf,1,[leaf]),/立柱/);
  const {parts}=proposedParts(draft,leaf,1,kit);
  assert.deepEqual(parts.map(i=>i.code).sort(),[...innerCodes].sort());
  assert.deepEqual(proposedParts({...draft,parts},box,1,kit,leaf.id).parts,[part(box)]);
  assert.equal(parts.length,3);
  assert.equal(draft.parts.length,0);
});

test("盖板随底座联动，改用量不覆盖仅本柜的防雨顶",()=>{
  const [base,cover,roof,slope]=["base","cover","weld","slope"].map(k=>make(outfitCodes[k]));
  const local={...part(roof),cabinetMount:{model:draft.model,moves:{},roofRevision:2}};
  const parts=[local,part(base),part(cover),part(box)];
  const current={...draft,parts};
  assert.equal(single(cover).state,"缺少配套");
  assert.equal(single(cover,{parts:[part(base)]}).state,"可试装");
  assert.equal(single(cover,{parts:[part(base)]},base.id).state,"缺少配套");
  const installed=single(roof,{parts});
  assert.equal(installed.local,"随本柜尺寸调整");
  assert.ok(!inPickPage(installed,"candidate") && inPickPage(installed,"installed"));
  const next=proposedParts(current,box,2,[]).parts;
  assert.equal(next[0],local);
  assert.equal(next.at(-1).perUnit,2);
  assert.equal(parts.at(-1).perUnit,1);
  assert.deepEqual(proposedParts(current,slope,1,[],base.id).parts.map(i=>i.code),[slope.code,box.code]);
});
