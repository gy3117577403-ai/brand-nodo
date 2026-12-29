import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { attachmentCategories, attachmentCategory } from "../arc-segmented-control/src/attachment-categories.ts";
import { sheetDensity, sheetDetails } from "../arc-segmented-control/src/price-sheet.ts";

const hook = registerHooks({resolve(name,context,next) {
  const local = context.parentURL?.includes("/arc-segmented-control/src/") && /^\.\/[\w-]+$/.test(name);
  return next(local ? name+".ts" : name,context);
}});
const { specificationKeys, specificationPrices, specificationGroups, catalogEntries, describe, matches, editable, emptyQuery, normalize, rateOf, inGroup, listProgress, preferences, targetName } =
  await import("../arc-segmented-control/src/price-list-data.ts");
const { priceGroups } = await import("../arc-segmented-control/src/price-material-groups.ts");
const { catalogProductSeries, experienceSeries } =
  await import("../arc-segmented-control/src/price-experience-series.ts");
hook.deregister();

test("附件目录按适用库排序，共享分类只出现一次，辅材专用目录不进入附件选择", () => {
  const folders = [
    {name:"吊装与固定",scope:"both"}, {name:"侧板",scope:"accessory"},
    {name:"风机",scope:"auxiliary"}, {name:"控制箱附件",scope:"both"},
  ];
  assert.deepEqual(attachmentCategories(folders, ["accessory"], []), ["侧板","控制箱附件"]);
  assert.deepEqual(attachmentCategories(folders, ["auxiliary"], []), ["风机","控制箱附件"]);
  const part = {category:"柜内安装",purpose:"控制箱附件"};
  assert.equal(attachmentCategory({...part,purpose:""}), "");
  assert.deepEqual(attachmentCategories([...folders,...folders], ["accessory","auxiliary"],
    [attachmentCategory(part),"新增分类",""]), ["侧板","风机","控制箱附件","新增分类"]);
});

test("辅材两种来源共用产品分类，独立于普通自制件和采购件的附件分类", () => {
  for (const kind of ["accessory","auxiliary"]) {
    const part = {kind, firstCategory:"铰链", purpose:"连接与固定"};
    const supply = {...part,supplySource:"配套件"};
    assert(inGroup(supply,"铰链"));
    assert(!inGroup(supply,"连接与固定"));
    assert(inGroup({...supply,firstCategory:null},":pending"));
    assert(inGroup({...supply,selectable:false},":reference"));
    assert(inGroup(part,"连接与固定"));
    assert(!inGroup(part,"铰链"));
  }
});

test("sheet editing uses material, grade and supply condition, omitting legacy gauges", () => {
  const sheet = {
    category: "冷轧板", code: "", supplyCondition: " 2B ", effectiveFrom: "2026-01-02",
    density: "7.8512", thicknessMm: "1.5", specification: "2B · 1.5 mm",
  };
  const expected = {
    category: "冷轧板", code: "", supplyCondition: "2B", effectiveFrom: "2026-01-02", density: 7.8512,
  };
  assert.deepEqual(sheetDetails(sheet), expected);
  assert.deepEqual(sheetDetails({ ...sheet, thicknessMm: "2", specification: "2B · 2 mm" }), expected);
  for (const category of ["冷轧板", "镀锌板", "碳钢"])
    assert.deepEqual(sheetDensity({ category, code: "" }), { value: "7.85", fixed: false });
  assert.equal(sheetDetails({ ...sheet, code: " SECC " }).code, "SECC");
  for (const density of ["", "0", "-1", "0.00001", "7.85129", "100", "10e-1"])
    assert.throws(() => sheetDetails({ ...sheet, density }), /密度/);
});

test("SUS316 density stays 7.98 for recognized aliases without matching other grades", () => {
  const sheet = { category: "不锈钢板", code: "SUS304", density: "7.92", effectiveFrom: "" };
  assert.deepEqual(sheetDensity(sheet), { value: "7.93", fixed: false });
  assert.equal(sheetDetails(sheet).density, 7.92);
  for (const code of ["SUS316", "316", " AISI 316 ", "sus 316"]) {
    assert.deepEqual(sheetDensity({ ...sheet, code }), { value: "7.98", fixed: true });
    assert.equal(sheetDetails({ ...sheet, code }).density, 7.98);
  }
  assert.deepEqual(sheetDensity({ ...sheet, code: "SUS316L" }), { value: "", fixed: false });
  assert.throws(() => sheetDetails({ ...sheet, code: " " }), /牌号/);
  assert.throws(() => sheetDetails({ ...sheet, category: "" }), /类别/);
});

test("JP shelf model prices stay separate by hole type and exclude the base drawing and hidden prices",()=>{
  const base={kind:"accessory",id:"base",code:"JN-ATT-029",name:"无孔承板",selectable:true};
  const solid={...base,id:"a",code:"JN-XL-52-170",salesPrice:"255.9814",specification:"JP · JP791088 · SECC"};
  const holes={...base,id:"b",code:"JN-XL-53-186",salesPrice:"157.2217",name:"有孔承板"};
  const hidden={...solid,id:"hidden",code:"JN-XL-52-171",priceHidden:true};
  const items=[base,solid,{...base,id:"base2",name:"有孔承板",code:"JN-ATT-030"},holes,hidden];
  assert.equal(specificationGroups(items).size,2);
  assert.deepEqual([...specificationPrices(items).values()],[[solid],[holes]]);
});

test("inner and side door drawings retain their own priced variants without an empty parent price",()=>{
  const door={kind:"accessory",id:"base",code:"JN-ATT-023",name:"内门",selectable:true};
  const side={...door,id:"side",code:"JN-ATT-047",name:"侧门"};
  const ae={...door,id:"ae",code:"JN-XL-45-113",salesPrice:"91.6441"};
  const jp={...door,id:"jp",code:"JN-XL-51-151",salesPrice:"366.8575"};
  const steel={...side,id:"steel",code:"JN-XL-66-230",salesPrice:"150.0000",unit:"扇"};
  assert.deepEqual([...specificationPrices([ae,door,jp,steel,side]).values()],[[ae,jp],[steel]]);
});

test("GD casters share a row across price and scope differences without merging auxiliary records",()=>{
  const caster={name:"福马轮",kind:"accessory",id:"80",code:"JN-ATT-037-GD-80-F",specification:"GD-80-F",
    targets:["JP","JS"],price:"22.0000"};
  const pending={...caster,id:"60",code:"JN-ATT-037-GD-60-F-PEU",specification:"GD-60-F-PEU",targets:[],price:null};
  const items=[caster,pending,{...caster,id:"aux",kind:"auxiliary",code:"JN-XL-64-225"},
    {...caster,id:"other",code:"JN-ATT-038-GD-80-F"}];
  const groups=specificationGroups(items);
  assert.equal(groups.size,3);
  assert.deepEqual([...groups.values()][0],[caster,pending]);
  assert.deepEqual([...specificationGroups([pending]).values()],[[pending]]);
});

test("采购件同系列按规格切换，搜索和价格仍指向原型号",()=>{
  const wheels=["40-F","60-F-PEU","60-F-PUS","80-F","100-F"].map((spec,i)=>({
    id:String(i),kind:"auxiliary",name:"福马轮",category:"挂装与移动",unit:"件",measure:"piece",
    code:"JN-ATT-037-GD-"+spec,specification:"GD-"+spec,price:i===3?"22.0000":null,
    salesPrice:i===4?"50.0000":null,targets:i===0?[]:["JP","JS"],
  }));
  const standard={...wheels[0],id:"std",code:"JN-XL-64-225",specification:"标准规格",unit:"个"};
  const all=[...wheels,standard],key=specificationKeys(all);
  assert.deepEqual([...specificationGroups(all,key).values()],[wheels,[standard]]);
  assert.deepEqual(specificationPrices(all,key).get(key(wheels[0])),wheels);
  const hits=all.filter(p=>p.code.includes("60-F-PUS"));
  assert.deepEqual(specificationGroups(hits,key).get(key(wheels[0])),[wheels[2]]);
  for(const change of [{kind:"accessory"},{category:"其他"},{unit:"套"},{measure:"length"},
    {supplySource:"辅材"},{customModel:true},{selectable:false},{code:"JN-ATT-038-GD-60-F"},
    {specification:wheels[0].specification},{specification:""}]){
    assert.equal(specificationGroups([wheels[0],{...wheels[1],...change}]).size,2);
  }
});

test("采购件的配置变体共享一行，辅材和套件不参与",()=>{
  const lock={id:"steel",kind:"auxiliary",name:"MS830 双门锁",code:"JN-MS830-STEEL",
    specification:"普钢配置",category:"采购件",unit:"件",price:"31.0000"};
  const inox={...lock,id:"inox",code:"JN-MS830-STAINLESS",specification:"不锈钢配置",price:"180.0000"};
  assert.deepEqual([...specificationGroups([lock,inox]).values()],[[lock,inox]]);
  for(const patch of [{supplySource:"辅材BOM清单"},{kitId:"kit"}])
    assert.equal(specificationGroups([{...lock,...patch},{...inox,...patch}]).size,2);
});

test("self-made rows keep formulas and targets together within each material",()=>{
  const top={id:"a",kind:"accessory",code:"JN-XL-50-141",name:"防雨顶",targets:["AE"],
    costRule:{rule:50,material:"SECC",cabinet:{宽度:200,深度:150}}};
  const wide={...top,id:"b",code:"JN-XL-50-147",salesPrice:"118.8187",
    costRule:{...top.costRule,cabinet:{宽度:600,深度:350}}};
  const items=[top,wide,{...wide,id:"c",costRule:{...wide.costRule,rule:59}},
    {...wide,id:"d",targets:["JP"]},{...wide,id:"e",costRule:{...wide.costRule,material:"SUS304"}}];
  const groups=specificationGroups(items);
  assert.deepEqual([...groups.values()],[items.slice(0,4),items.slice(4)]);
  assert.deepEqual([...specificationPrices(items).values()][0].map(p=>p.id).sort(),["a","b","c","d"]);
  assert.equal([...specificationGroups([wide]).values()][0][0].salesPrice,"118.8187");
});

test("glass door folders keep their own models and face prices, including after a code search",()=>{
  const door={kind:"accessory",name:"玻璃门",category:"门与隔板",material:"SECC",salesPrice:"90"};
  const box={...door,id:"a",code:"JN-XL-47-128",purpose:"控制箱附件"};
  const cabinet={...door,id:"b",code:"JN-XL-56-202",purpose:"控制柜附件"};
  const standard={...box,id:"base",code:"JN-ATT-025",material:"",specification:"标准规格",salesPrice:null};
  const items=[standard,box,cabinet,{...cabinet,id:"c",code:"JN-XL-56-203"}];
  const key=specificationKeys(items);
  const groups=specificationGroups(items,key);
  assert.equal(groups.size,2);
  assert.deepEqual(groups.get(key(box)),[standard,box]);
  assert.equal(key(standard),key(box));
  assert.notEqual(key(cabinet),key(box));
  const prices=specificationPrices(items,key);
  assert.deepEqual(prices.get(key(cabinet)).map(p=>p.id),["b","c"]);
  assert.deepEqual(prices.get(key(box)).map(p=>p.id),["base","a"]);
  assert.deepEqual(items.filter(p=>inGroup(p,"控制箱附件")),[standard,box]);
  assert.deepEqual([...specificationGroups([cabinet],key).keys()],[key(cabinet)]);
});

test("JP side panels share the drawing, keeping each material's prices together",()=>{
  const base={id:"drawing",kind:"accessory",code:"JN-ATT-001",name:"JP 控制柜侧板",specification:"JP"};
  const steel={...base,id:"a",code:"JN-XL-02-002",material:"SECC",salesPrice:"524.5939"};
  const inox={...base,id:"b",code:"JN-XL-02-002-304",costRule:{material:"SUS304"},salesPrice:"1000"};
  const items=[base,steel,inox,{...steel,id:"c",code:"JN-XL-02-003"},
    {...inox,id:"d",code:"JN-XL-02-003-304",costRule:undefined,material:"304 不锈钢"}];
  const key=specificationKeys(items);
  assert.equal(specificationGroups(items).size,1);
  assert.equal(specificationGroups([base,steel],key).size,1);
  assert.equal(specificationGroups([steel,inox]).size,2);
  assert.equal(specificationGroups([steel,inox],key).size,1);
  assert.equal(specificationGroups([base,steel]).size,1);
  const prices=specificationPrices(items,key);
  assert.deepEqual(prices.get(key(base)).map(p=>p.id),["a","c","b","d"]);
  assert.deepEqual(prices.get(key(base)).map(p=>p.salesPrice),["524.5939","524.5939","1000","1000"]);
});

test("size suffixes and spacing collapse only for the corresponding catalogue models",()=>{
  const items=[
    ["AE 箱深度扩展轨 187","FJ.AE.KZG.187"],["AE 箱深度扩展轨 327","FJ.AE.KZG.327"],
    ["防雨顶 FJD1","FJ.AE.FJD1.600.300"],["防雨顶","JN-XL-50-147"],
    ["JP 控制柜侧板","JN-ATT-001"],["JP控制柜侧板","JN-XL-02-002"],
    ["蝴蝶型壁挂件 40","FJ.AE.HDXBGJ.40"],["蝴蝶型壁挂件","FJ.AE.HDXBGJ"],
    ["防雨顶焊接总成","FJ.FYD.400.250"],["防雨顶 FJD1","OTHER"],
  ].map(([name,code])=>({name,code,id:code,kind:"accessory"}));
  items.push({...items[3],id:"ref",selectable:false},{...items[3],id:"supply",supplySource:"purchased"});
  assert.deepEqual([...specificationGroups(items).values()].map(group=>group.length),[2,2,2,2,1,1,1,1]);
  assert.equal(specificationPrices(items).size,4);
});

const cabinet = (code,name,parent="AE") => ({code,displayCode:code,name,parent,active:true});
const info = {
  cabinetIndex:{AE:cabinet("AE","AE 箱",""),"AE-101":cabinet("AE-101","单开门"),"AE-202":cabinet("AE-202","双开门")},
  relations:{lock:{rod:{name:"上锁杆",direction:"child",models:["AE-101"]}}}
};
const p={name:"门锁",id:"lock",code:"A",modelCode:"MS821",specification:"不锈钢配置",targets:["AE"],
  price:"12.5000",basis:"参考价",editable:true,selectable:true,modelStatus:"pending",meshUrl:"/mesh",
  standard:{revision:1,rules:[{mode:"conditional",target:"AE",groups:[[{field:"height",op:">",value:800}]],
    qty:{type:"fixed",value:1},variant:"stainless"}]}};

test("接地线各规格使用自己的模型和独立采购价，原编码仍可搜索",()=>{
  const wire=(code,specification,price)=>({...p,id:code,code,modelCode:code,kind:"auxiliary",
    name:price?"接地线":"接地线 · 编织带",category:"配置变形",specification,unit:"件",measure:"piece",
    meshUrl:price?undefined:"/mesh/"+code,price,salesPrice:price?"10.0000":null});
  const green=wire("JN-ATT-036-GREEN-YELLOW","黄绿双色",null);
  const silver=wire("JN-ATT-036-SILVER","银色",null);
  const yellow=wire("JN-XL-62-223","黄绿线","5.0000"),braid=wire("JN-XL-63-224","编织带","3.0000");
  const input=[braid,green,yellow,silver],before=structuredClone(input);
  const rows=catalogEntries(input,info,"AE");
  assert.deepEqual(rows.map(r=>[r.p.code,r.linkedRate.p.code,r.price,r.face]),
    [[green.code,yellow.code,5,10],[silver.code,braid.code,3,10]]);
  assert.equal(specificationGroups(rows.map(r=>r.p)).size,1);
  for(const r of rows){
    assert.ok(matches(r,{...emptyQuery,rate:"参考价",mesh:"有三维"},[normalize(r.linkedRate.p.code)]));
    assert.ok(!matches(r,{...emptyQuery,rate:"待定价"},[]));
  }
  assert.deepEqual(input,before);
  for(const list of [[green,braid],[yellow,braid],[green,yellow,{...yellow,id:"duplicate"}],
    [{...green,price:"7.0000"},yellow],[green,{...yellow,unit:"套"}],[green,{...yellow,priceHidden:true}]])
    assert.equal(catalogEntries(list,info,"AE").length,list.length);
});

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

const drawing=(code,name,extra={})=>({...p,kind:"accessory",version:1,id:code,modelCode:code,code,name,...extra});
const base="FJ.AE.DZ.500.100.250",roof="FJ.FYD.400.250",post="AE04.600.800.03";
const hinge=drawing(post,"内门立柱 03",{salesPrice:"30.00"});
const lock=drawing(post+".01","内门立柱 03.01",{price:null});
const hosts=[drawing(base,"底座焊接总成"),drawing(roof,"防雨顶焊接总成")];
const children=[drawing(base+".01","底座焊件 1",{selectable:false}),drawing(base+".02","底座焊件 2",{selectable:false}),
  drawing(roof+".01","防雨顶板",{selectable:false}),drawing(roof+".02","顶盖固定板",{selectable:false})];
test("price directory folds only the known reference drawings and keeps original IDs, values and search terms",()=>{
  const others=[drawing("FJ.AE.DZ.600.100.350.03","底座盖板"),drawing("FJ.AE.FJD1.600.300","防雨顶 FJD1"),
    drawing("JN-ATT-008","活动底座"),drawing("JN-FIXED-BASE","固定底座")];
  const items=[...children,lock,...hosts,hinge,...others],before=structuredClone(items);
  const rows=catalogEntries(items,info,"AE");
  assert.equal(rows.length,items.length-5);
  assert.deepEqual(rows.map(r=>r.name),["底座","防雨顶（焊接款）","内门立柱",...others.map(p=>p.name)]);
  for(const [i,r] of rows.slice(0,2).entries()){
    assert.equal(r.p,hosts[i]);
    assert.equal(r.price,12.5);
    assert.deepEqual(r.group.parts,children.slice(2*i,2*i+2));
    assert.ok(matches(r,emptyQuery,[normalize(hosts[i].name)]));
    for(const part of r.group.parts){
      assert.ok(matches(r,emptyQuery,[normalize(part.code)]));
      assert.ok(matches(r,emptyQuery,[normalize(part.name.replace(/ /g,""))]));
    }
  }
  const pair=rows[2];
  assert.deepEqual(pair.group.parts,[hinge,lock]);
  assert.equal(pair.price,null);
  assert.equal(pair.face,null);
  assert.equal(pair.faceIssue,"");
  assert.ok(listProgress(pair,info,"AE").includes("待定价"));
  assert.ok(!listProgress(pair,info,"AE").includes("已完成"));
  assert.ok(matches(pair,{...emptyQuery,mesh:"待核",rate:"待定价"},[normalize(lock.code)]));
  assert.ok(!matches(pair,{...emptyQuery,rate:"已定价"},[normalize(lock.code)]));
  assert.ok(!matches(pair,{...emptyQuery,rate:"已定价"},["锁侧"]));
  assert.ok(matches(pair,{...emptyQuery,rate:"已定价",face:"已定面价"},["铰链侧"]));
  assert.ok(!matches(pair,{...emptyQuery,rate:"待定价",face:"已定面价"},[]));
  assert.deepEqual(items,before);
});

test("missing, ambiguous, independent or unrelated drawings stay visible",()=>{
  const lists=[[...children],[hinge],[lock],[hinge,{...lock,targets:["AE-202"]}],
    [hinge,lock,{...lock,id:"duplicate"}],[hinge,{...lock,kind:"auxiliary"}],
    [hinge,{...lock,version:2}],[hinge,{...lock,modelCode:"another"}],[hinge,{...lock,supplySource:"accessory"}],
    [hosts[0],{...children[0],selectable:true}],[hosts[0],{...children[1],targets:["JA"]}],
    [hosts[1],{...hosts[1],id:"similar"},children[3]]];
  for(const items of lists)assert.deepEqual(catalogEntries(items,info,"").map(r=>r.p),items);
  assert.equal(priceGroups([hinge,lock]).get(lock.id).head.id,hinge.id);
});

test("AE lock rods form a single searchable kit and retain both purchasing records",()=>{
  const rods=["30199000155","30199000156"].map((code,i)=>drawing(code,"配套锁杆（"+code.slice(-3)+"）",{
    kind:"auxiliary",modelCode:"AE-PUR-"+code,measure:"piece",unit:"件",supplySource:"辅材BOM清单 · "+code,
    price:"5.8000",salesPrice:i?"7.0002":"6.0001",
  }));
  const [top,bottom]=rods;
  const original=structuredClone(rods);
  const rows=catalogEntries([bottom,top],info,"AE");
  assert.equal(rows.length,1);
  const [row]=rows;
  assert.equal(row.name,"配套锁杆");
  assert.equal(row.price,11.6);
  assert.equal(row.face,13.0003);
  assert.deepEqual(row.group.parts,rods);
  for(const term of ["上锁杆","下锁杆",top.code,bottom.code,top.name,bottom.name])
    assert.ok(matches(row,emptyQuery,[normalize(term)]));
  for(const patch of [{kind:"accessory"},{selectable:false},{supplySource:""},{measure:"metre"},
    {customModel:true},{version:2},{targets:["AE-101"]},{modelCode:"other"},{standard:{rules:[]}}]){
    assert.equal(catalogEntries([top,{...bottom,...patch}],info,"AE").length,2);
  }
  assert.equal(catalogEntries([top,bottom,{...bottom,id:"duplicate"}],info,"AE").length,3);
  for(const patch of [{price:null,salesPrice:null},{priceHidden:true}]){
    const [kit]=catalogEntries([top,{...bottom,...patch}],info,"AE");
    assert.equal(kit.price,null);
    assert.equal(kit.face,null);
  }
  assert.deepEqual(rods,original);
  const branch=(item,kitBranch)=>({...item,standard:{rules:[{...p.standard.rules[0],tree:"标准配置库",kitBranch}]}});
  assert.equal(catalogEntries([branch(top,"A"),branch(bottom,"A")],info,"AE").length,1);
  assert.equal(catalogEntries([branch(top,"A"),branch(bottom,"B")],info,"AE").length,2);
  const [posts]=catalogEntries([hinge,{...lock,price:"2",salesPrice:"3"}],info,"AE");
  assert.equal(posts.price,14.5);
  assert.equal(posts.face,33);
});

test("drawing concerns stay separate from the price review, including price-hidden accounts",()=>{
  for(const [code,previewKind,label] of [["JN-ATT-024","jk","图纸待核"],["JN-ATT-037-GD-100-F-PUS","gd100","轮径待核"]]){
    const original=drawing(code,"待复查模型",{modelStatus:"active",salesPrice:"23",previewKind});
    const result=describe(original,info,"AE");
    assert.ok(result.review.startsWith(label));
    assert.ok(matches(result,{...emptyQuery,mesh:"待核"},["模型待核"]));
    assert.equal(result.price,12.5);
    assert.equal(result.face,23);
    assert.equal(result.faceStatus,"已定面价");
    const hidden=describe({...original,priceHidden:true},info,"AE");
    assert.ok(listProgress(hidden,info,"AE").includes("待核对"));
    assert.ok(matches(hidden,{...emptyQuery,mesh:"待核"},[]));
    assert.deepEqual([hidden.price,hidden.face,hidden.faceIssue],[null,null,""]);
    assert.ok(!matches(describe({...original,version:2},info,"AE"),{...emptyQuery,mesh:"待核"},[]));
    assert.equal(describe({...original,customModel:true},info,"AE").review,"");
  }
  for(const [code,previewKind] of [["JN-ATT-002","plate"],["JN-ATT-037-GD-60-F-PUS","gd60"]]){
    const original=drawing(code,"已纠正",{modelStatus:"active",salesPrice:"23",previewKind});
    const result=describe(original,info,"AE");
    assert.equal(result.review,"");
    assert.deepEqual([result.price,result.face],[12.5,23]);
    if(previewKind==="plate")assert.ok(matches(result,emptyQuery,["ae03"]));
    if(previewKind==="gd60")assert.match(describe({...original,meshUrl:null,imageUrl:null},info,"AE").review,/暂不可用/);
  }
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
  for(const row of rows){
    assert.equal(catalogProductSeries(row.series), experienceSeries(row.series));
    assert.equal(Object.hasOwn(row, "model"), false);
  }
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

test("the self-made catalogue marks a missing sheet rate instead of presenting the archived price",()=>{
  const rule={id:1,unit:"件",dimensions:[],steps:[
    {label:"材料重量",unit:"kg",tokens:["材质密度"]},
    {label:"材料成本",unit:"元",tokens:["材料重量","材质单价","*"]},
  ]};
  const item={...p,unit:"件",kind:"accessory",costRule:{rule:1,material:"SUS316"}};
  const material={code:"SUS316",price:32.4,density:7.98,spray:0};
  const entry=()=>describe(item,info,"",{rules:[rule],materials:[material]});
  assert.equal(entry().price,258.55);
  material.rateIssue="缺少匹配的板材单价";
  const pending=entry();
  assert.equal(pending.price,null);
  assert.equal(pending.rateIssue,material.rateIssue);
  assert.equal(item.price,"12.5000");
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

test("linked drawings retain each price archive and original scope",()=>{
  const codes=(first,count)=>Array.from({length:count},(_,i)=>`JN-XL-${first+i}-${String(first+i+65).padStart(3,"0")}`);
  for(const [kind,code,variants] of [
    ["auxiliary","JN-ATT-012",codes(20,11)],
    ["auxiliary","JN-ATT-013",codes(31,8)],
    ["auxiliary","JN-ATT-009-LIGHT",["JN-XL-14-079","JN-XL-15-080","JN-XL-16-081","JN-XL-17-082"]],
    ["auxiliary","JN-ATT-009-LIMIT",["JN-XL-13-078"]],
    ["accessory","FJ.AE.DZ.500.100.250",["JN-FIXED-BASE",...Array.from({length:18},(_,i)=>"JN-XL-11-0"+(42+i))]],
  ]){
    const head={kind,code,id:code,name:"模型",targets:["AE-101","AE-202"],category:"同类"};
    const rows=variants.map((id,i)=>({...head,id,code:id,targets:["JP"],name:"规格",salesPrice:String(25+i)}));
    const items=[head,...rows];
    const key=specificationKeys(items);
    assert.equal(specificationGroups(items).size,1);
    assert.deepEqual(new Set(specificationPrices(items).get(key(head))),new Set(rows));
    assert.deepEqual(head.targets,["AE-101","AE-202"]);
    assert.deepEqual(rows[0].targets,["JP"]);
    for(const other of [{...rows[0],category:"其他"},{...rows[0],supplySource:"purchased"},
      {...rows[0],code:"JN-XL-12-060"},{...rows[0],kind:kind==="auxiliary"?"accessory":"auxiliary"}]){
      assert.equal(specificationGroups([head,other]).size,2);
    }
  }
});
