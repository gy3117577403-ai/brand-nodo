import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {cabinetEntries,inPickPage,pickerCode,proposedParts}=await import("../arc-segmented-control/src/cabinet-selection.ts");
const {innerCodes,inner}=await import("../arc-segmented-control/src/inner-door-layout.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
hook.deregister();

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

test("净深不足时列出超限量，改深度重算",()=>{
  const rail=make("FJ.AE.KZG.277");
  assert.equal(single(rail).state,"尺寸不符");
  assert.match(single(rail).reason,/50 mm/);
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
  assert.equal(installed.local,"R2 · 仅本柜");
  assert.ok(!inPickPage(installed,"candidate") && inPickPage(installed,"installed"));
  const next=proposedParts(current,box,2,[]).parts;
  assert.equal(next[0],local);
  assert.equal(next.at(-1).perUnit,2);
  assert.equal(parts.at(-1).perUnit,1);
  assert.deepEqual(proposedParts(current,slope,1,[],base.id).parts.map(i=>i.code),[slope.code,box.code]);
});
