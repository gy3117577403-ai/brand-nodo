import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hook = registerHooks({resolve(name,context,next) {
  const local = context.parentURL?.includes("/arc-segmented-control/src/") && /^\.\/[\w-]+$/.test(name);
  return next(local ? name+".ts" : name,context);
}});
const { describe, matches, editable, emptyQuery, normalize, rateOf, inGroup, listProgress, preferences, targetName } =
  await import("../arc-segmented-control/src/price-list-data.ts");
const { catalogProductSeries, experienceSeries } =
  await import("../arc-segmented-control/src/price-experience-series.ts");
hook.deregister();

const cabinet = (code,name,parent="AE") => ({code,displayCode:code,name,parent,active:true});
const info = {
  cabinetIndex:{AE:cabinet("AE","AE 箱",""),"AE-101":cabinet("AE-101","单开门"),"AE-202":cabinet("AE-202","双开门")},
  relations:{lock:{rod:{name:"上锁杆",direction:"child",models:["AE-101"]}}}
};
const p={name:"门锁",id:"lock",code:"A",modelCode:"MS821",specification:"不锈钢配置",targets:["AE"],
  price:"12.5000",basis:"参考价",editable:true,selectable:true,modelStatus:"pending",meshUrl:"/mesh",
  standard:{revision:1,rules:[{mode:"conditional",target:"AE",groups:[[{field:"height",op:">",value:800}]],
    qty:{type:"fixed",value:1},variant:"stainless"}]}};

test("AE uses the directory name, keeping cabinet keys for filtering and historical searches",()=>{
  const doors=["AE-101","AE-202"];
  const row=describe({...p,targets:doors},info,"AE");
  assert.deepEqual(doors.map(key=>targetName(info,key)),["单开门","双开门"]);
  assert.equal(row.cabinet,"单开门、双开门");
  assert.ok(matches(row,emptyQuery,["ae-101"]));
  assert.deepEqual(row.p.targets,["AE-101","AE-202"]);
  const changed={cabinetIndex:{"AE-101":{...info.cabinetIndex["AE-101"],name:"单门",displayCode:"NEW",active:false},
    "OTHER":cabinet("OTHER","样品","OTHER-SERIES")}};
  assert.equal(targetName(changed,"AE-101",true),"单门（停用）");
  assert.equal(targetName(changed,"OTHER"),"OTHER");
});

test("scope-specific links and material variants never collapse into one price tier",()=>{
  const row=describe(p,info,"AE-101");
  assert.deepEqual(row.warnings,[]);
  assert.match(row.details.join(" "),/800 mm.*上锁杆/);
  assert.doesNotMatch(describe(p,info,"AE-202").details.join(" "),/上锁杆/);
  assert.equal(row.spec,"不锈钢");
  const query={...emptyQuery,rate:"参考价",config:"条件标配",mesh:"有三维"};
  const terms=normalize("ＭＳ８２１ 不锈钢").split(" ");
  assert.ok(matches(row,query,terms));
  assert.ok(!matches(describe({...p,id:"second",specification:"普钢配置"},info,"AE"),query,terms));
  assert.ok(!matches(row,{...query,rate:"业务价"},terms));
  assert.equal(p.price,"12.5000");
});

test("the reporting series match the authorised cabinet catalogue without bundling its prices",()=>{
  const {rows}=JSON.parse(readFileSync(new URL("../arc-segmented-control/src/price-experience-data.json",import.meta.url),"utf8"));
  for(const {series} of rows)assert.equal(catalogProductSeries(series),experienceSeries(series));
  assert.equal(catalogProductSeries("", "JE-999"),"AE");
  assert.equal(catalogProductSeries("unknown"),"");
});

test("the completion filter uses the same formula and review state as the price columns",()=>{
  const rule={id:1,unit:"件",dimensions:["宽度"],references:[{dims:{宽度:600}},{dims:{宽度:800}}],
    steps:[{label:"人工",expression:"宽度 × 0.1",unit:"元",tokens:["宽度",0.1,"*"]}]};
  const item={...p,modelStatus:"",price:null,unit:"件",kind:"accessory",costRule:{rule:1,cabinet:{宽度:600}}};
  const row=describe(item,info,"",{rules:[rule],materials:[]});
  assert.equal(row.price,60);
  assert.equal(row.faceCount,2);
  assert.equal(row.face,null);
  assert.ok(!listProgress(row,info,"").includes("待定价"));
  assert.equal(item.price,null);
  const pending=describe({...item,costRule:undefined,facePriceIssue:"未绑定",price:"12.00",salesPrice:"38.00"},info,"");
  assert.deepEqual([pending.price,pending.face,pending.faceStatus],[null,null,"待核对"]);
  assert.ok(listProgress(pending,info,"").includes("待核对"));
  assert.equal(pending.p.salesPrice,"38.00");
});

test("price visibility, reference models and uncategorised uses have distinct filters",()=>{
  const hidden={...p,priceHidden:true};
  assert.equal(editable(hidden),false);
  assert.equal(describe(hidden,info,"").price,null);
  for (const rate of ["参考价","待定价","已定价"]) assert.ok(!matches(describe(hidden,info,""),{...emptyQuery,rate},[]));
  const ref={...p,price:null,selectable:false};
  assert.ok(inGroup(ref,":reference"));
  assert.equal(rateOf(ref),"仅参考");
  assert.equal(editable(ref),false);
  assert.ok(inGroup({...p,purpose:""},":pending"));
  assert.ok(!inGroup({...p,purpose:"门锁",targets:[]},":pending"));
  assert.equal(rateOf({...p,price:null}),"待定价");
  assert.equal(describe({...p,standard:undefined},info,"").config,"待设置");
});

test("account-scoped layout stays separate from transient cabinet filters and technical restrictions",()=>{
  const oldLayout=globalThis.localStorage,oldSession=globalThis.sessionStorage;
  try{
    globalThis.localStorage={getItem:key=>key==="a"?JSON.stringify({collapsed:true,widths:{name:314,spec:1},hidden:["code","actions"]}):null};
    globalThis.sessionStorage={getItem:key=>key==="a"?JSON.stringify({query:{...emptyQuery,text:"锁",rate:"业务价",progress:["待定价"]},
      scope:"AE",top:108,sort:{key:"price",direction:"desc"}}):null};
    assert.deepEqual(preferences("a","AE",false).layout,{collapsed:true,widths:{name:314},hidden:["code"]});
    assert.equal(preferences("a","AE",false).resume.top,108);
    assert.equal(preferences("a","JA",false).resume.top,0);
    assert.equal(preferences("b","AE",false).layout.collapsed,false);
    const tech=preferences("a","AE",true).resume;
    assert.deepEqual([tech.sort,tech.query.rate,tech.query.progress],[undefined,"",[]]);
  }finally{globalThis.localStorage=oldLayout;globalThis.sessionStorage=oldSession;}
});
