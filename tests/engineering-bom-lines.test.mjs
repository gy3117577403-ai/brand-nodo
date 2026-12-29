import {test} from "node:test";
import assert from "node:assert/strict";
import {hook} from "./engineering-bom-runtime.mjs";
import rules from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};

const {engineeringBomLines}=await import("../arc-segmented-control/src/engineering-bom-lines.ts");
const {priceChecks,inspectCabinet}=await import("../arc-segmented-control/src/cabinet-review.ts");
const {problems,blocks}=await import("../arc-segmented-control/src/ae-issues.ts");
const {structureItems,tubeId,pinId,braceId}=await import("../arc-segmented-control/src/assembly-structure.ts");
const {bomResults,bomAmount,bomStatus}=await import("../arc-segmented-control/src/engineering-bom-filter.ts");
hook.deregister();

const row=(id,props={})=>({id,path:id,name:id,code:id,kind:"auxiliary",source:"选配",depth:0,
  unit:"件",perUnit:1,quantity:1,specification:"",modelStatus:"available",...props});
const core=()=>({width:345,height:535,gauge:{mount:2.5},config:{},mountPlateRule:{code:"AE03"},
  panels:{brace:{length:510,perUnit:2,endBore:6,endPending:true},config:{},kits:[]},
  kits:[{name:"安装板种焊螺柱 M8×32",unit:"根",perUnit:4},{name:"接地种焊螺柱 M6×14",unit:"根",perUnit:2}]});
const hingePlan={count:2,joint:{length:25,endGap:0.5,rule:{tubeCode:"30209000002",pinDiameter:4.9,pinLength:60}}};

function singleDoor(hinge="left"){
  const structurePlan={...core(),doorBraceRule:rules.doorBraceRule,lockBraceRule:rules.lockBraceRule,
    wrap:1.5,panel:{top:1.5,bottom:1.5},gauge:{door:2,mount:2.5},studs:[]};
  Object.assign(structurePlan.panels.brace,{inset:31,end:30,count:18,first:42.5,revision:1});
  structurePlan.panels.config.brace={inset:31,end:30};
  return structuredClone({
    spec:{model:"AE-101",width:400,height:570,depth:250,material:"steel",hinge},units:1,structurePlan,
    rows:[
      row("hinge",{code:"30209000001",modelCode:"AE-PUR-30209000001",modelVersion:1,
        modelAsset:"ae-pur-30209000001-v1",perUnit:2,quantity:2,modelStatus:"pending",fitting:{revision:0}}),
      row("lock",{code:"30102000002",modelCode:"JN-MS813-ZINC",modelVersion:1,
        modelAsset:"jn-ms813-zinc-v1",modelStatus:"pending",fitting:{template:"lock"}})],
    hingePlan:{version:2,count:2,tubeCount:0,levels:[57.5,512.5],axis:rules.hingeAxis,
      joint:{rule:rules.hingeJointRule,length:25,endGap:0.5}},
    lockPlan:[{id:"lock/0",kind:"MS813",hand:hinge,rule:{enabled:true,cut:false},holes:[]}],
    linkage:{settings:{radius:6,foamRule:rules.foamRule},foam:{loops:1,perDoor:1794.41,perUnit:1794.41,totalLength:1794.41}},
    cost:"60",total:"60"
  });
}

test("current single-door assemblies use the same rules in the bill and 3D details without signing the archive",()=>{
  for(const hand of ["left","right"]){
    const s=singleDoor(hand),before=structuredClone(s);
    const bill=engineeringBomLines(s);
    assert.equal(bill.length,9);
    assert.deepEqual(bomResults(bill,"全部","",true),[]);
    assert.deepEqual(bill.filter(line=>line.fields.some(([name])=>name==="装配规则")).map(line=>line.id),
      ["brace","row/hinge","row/lock","tube","pin","foam"]);
    assert.deepEqual(bill.map(v=>v.quantity),[1,2,2,1,4,2,2,2,1794.41]);
    assert.deepEqual(bill[4].notes,[]);
    assert.deepEqual(bill[4].fields,[["核算方式","仅列用量"]]);
    const mounts=s.hingePlan.levels.map(y=>({hardware:"hinge",material:s.rows[0],hand,y}));
    const parts=structureItems(s,mounts).filter(q=>[braceId,pinId,tubeId].includes(q.id));
    assert.equal(parts.length,3);
    assert.doesNotMatch(JSON.stringify(parts),/待核/);
    assert.match(JSON.stringify(parts),/Ø4\.9 × 60 mm/);
    assert.deepEqual(s,before);
  }
});

test("real problems and unrecognised material or rule revisions remain reviewable",()=>{
  for(const [key,change] of [
    ["row/lock",s=>s.rows[1].modelStatus="no_mesh"],
    ["row/lock",s=>s.rows[1].modelAsset="another-asset"],
    ["row/lock",s=>s.rows[1].modelVersion=2],
    ["row/lock",s=>s.rows[1].fitting.placeholder=true],
    ["row/lock",s=>s.lockPlan[0].issue="锁舌干涉"],
    ["row/lock",s=>s.lockPlan[0].check="changed"],
    ["row/lock",s=>s.structurePlan.lockBraceRule.revision++],
    ["row/hinge",s=>s.rows[0].modelStatus="retired"],
    ["row/hinge",s=>s.rows[0].perUnit++],
    ["row/hinge",s=>s.hingePlan.issue="缺少铰链"],
    ["tube",s=>s.hingePlan.joint.length=21.2],
    ["pin",s=>s.hingePlan.joint.rule.pinDiameter=5],
    ["tube",s=>s.hingePlan.joint.rule.revision--],
    ["brace",s=>s.structurePlan.panels.config.braceVariant="FJ.WJJ.940(SUS)"],
    ["brace",s=>s.structurePlan.panels.brace.length=640],
    ["brace",s=>s.structurePlan.panels.brace.endBore=5],
    ["foam",s=>s.linkage.foam.issue="门板过小"],
    ["foam",s=>s.linkage.settings.foamRule.meeting={revision:3}],
    ["foam",s=>s.linkage.settings.foamRule.scopes=["AE-202"]],
  ]){
    const s=singleDoor();
    change(s);
    assert.ok(bomResults(engineeringBomLines(s),"全部","",true).some(q=>q.id===key),String(change));
  }
  const s=singleDoor();
  s.rows[1].modelStatus="no_mesh";
  assert.deepEqual(bomResults(engineeringBomLines(s),"全部","",true).map(v=>v.id),["row/lock"]);
});

test("one bill includes structural, catalogue and companion lines without changing the frozen sheet",()=>{
  const sheet={spec:{model:"AE-101"},units:1,structurePlan:core(),hingePlan,cost:"60",total:"60",
    rows:[row("hinge",{modelStatus:"pending",perUnit:2,quantity:2,rule:{groups:[[{field:"height",op:"<",value:600}]],
      variant:"steel",qty:{type:"fixed",value:2}}}),row("lock",{modelStatus:"pending",price:"20",charged:true})],
    linkage:{settings:{foamRule:{name:"PU 发泡密封条",pending:true},radius:6},foam:{perDoor:1794.41,perUnit:1794.41,totalLength:1794.41}}};
  const before=structuredClone(sheet);
  const lines=engineeringBomLines(sheet);
  assert.deepEqual(lines.map(v=>[v.name,v.perUnit,v.unit,v.category]),[
    ["安装板",1,"块","自制件"],["弯角件",2,"根","自制件"],["hinge",2,"件","采购件"],["lock",1,"件","采购件"],
    ["安装板种焊螺柱",4,"根","配套件"],["接地种焊螺柱",2,"根","配套件"],["动铰链管",2,"根","配套件"],
    ["铰链插销",2,"根","配套件"],["PU 发泡密封条",1794.41,"mm","配套件"],
  ]);
  assert.ok(lines.every(v=>v.perUnit===v.quantity&&typeof v.code==="string"));
  assert.deepEqual(lines.map(v=>v.target??v.row.id),["structure/mount","structure/door/brace","hinge","lock",
    "structure/stud","structure/earth","structure/hinge-tube","structure/hinge-pin","foam"]);
  assert.deepEqual(lines.filter(v=>v.issues.length).map(v=>v.id),["brace","row/hinge","row/lock","tube","pin","foam"]);
  assert.equal(lines[0].spec,"345 × 535 × 2.5 mm");
  assert.equal(lines[1].code,"FJ.WJJ.510");
  assert.match(lines[1].issues[0],/Ø6/);
  assert.match(lines[2].fields.find(([key])=>key==="带入依据")[1],/柜高＜600 mm/);
  assert.deepEqual(lines[3].issues,["模型待核"]);
  assert.equal(lines[4].spec,"M8×32");
  assert.deepEqual(lines[4].notes,[]);
  assert.deepEqual(lines[4].fields,[["核算方式","仅列用量"]]);
  assert.equal(lines[6].code,"30209000002");
  assert.equal(lines[7].spec,"Ø4.9 × 60 mm");
  assert.deepEqual(engineeringBomLines(sheet),lines);
  assert.deepEqual(sheet,before);
});

test("sized covers retain side-specific placements and nested rows keep their own frozen quantities",()=>{
  const rows=[row("cover",{kind:"accessory",perUnit:3,quantity:6,coverSizes:[
    {specification:"甲",sides:["left","right"],perUnit:2,quantity:4},
    {specification:"乙",sides:["back"],perUnit:1,quantity:2}]}),
    row("parent",{name:"总成",kind:"accessory",mode:"self",quantity:2}),
    row("child",{depth:1,path:"parent/child",perUnit:4,quantity:8,charged:false,factor:4}),
    row("child",{path:"child",quantity:2})];
  const sheet={rows,units:2,fixingPlan:{outfit:{parts:[{item:"cover",side:"back",issue:"孔位待核"}],kits:[]}}};
  const lines=engineeringBomLines(sheet);
  assert.deepEqual(lines.map(v=>v.quantity),[4,2,2,8,2]);
  assert.equal(new Set(lines.map(v=>v.id)).size,5);
  assert.deepEqual(lines[0].row.coverFaces,["left","right"]);
  assert.deepEqual(lines[0].issues,[]);
  assert.match(lines[1].issues[0],/孔位待核/);
  assert.equal(lines[3].parent,"总成");
  assert.equal(lines[3].category,"采购件");
  assert.match(lines[3].notes[0],/未另计价/);
  assert.equal(lines[4].parent,undefined);
  assert.equal(rows[0].coverFaces,undefined);
});

test("role-backed kits are represented once and disabled options stay absent",()=>{
  const plan=core();
  plan.panels.config.braceDisabled=true;
  plan.panels.strips={length:320,perUnit:3};
  plan.doorStripRule={name:"门安装条",width:25,depth:10,thickness:2};
  plan.controls={kits:[{name:"灯",perUnit:1,unit:"件"},{name:"灯夹",perUnit:2,unit:"件"}]};
  const sheet={units:3,structurePlan:plan,rows:[
    row("lamp",{name:"灯",assemblyRole:"lamp",assemblyKit:"灯",quantity:3}),
    row("strip",{name:"门安装条",assemblyRole:"strip",kind:"accessory",perUnit:3,quantity:9})],
    fixingPlan:{innerDoor:{kits:[{name:"内门锁",unit:"件",perUnit:1,kind:"lock",latchPending:true}]},
      outfit:{kits:[{name:"底座紧固件",perUnit:4,pending:true}]}}};
  const lines=engineeringBomLines(sheet);
  assert.deepEqual(lines.map(v=>v.name),["安装板","灯","门安装条","灯夹","安装板种焊螺柱","接地种焊螺柱","内门锁","底座紧固件"]);
  assert.deepEqual(lines.map(v=>v.quantity),[3,3,9,6,12,6,3,12]);
  assert.equal(lines.at(-2).target,"structure/inner-panel/lock");
  assert.equal(lines.at(-1).unit,"套");
  assert.match(lines.at(-1).issues[0],/锁紧/);
  sheet.rows.pop();
  assert.equal(engineeringBomLines(sheet).find(v=>v.name==="门安装条").target,"structure/door/strip");
});

test("kit pricing distinguishes included inner fittings, unbound usage and explicit missing prices",()=>{
  const sheet={units:2,rows:[],fixingPlan:{
    innerDoor:{kits:[
      {name:"内门静铰链",kind:"hinge",perUnit:4,unit:"件",charged:true,price:null},
      {name:"内门锁",kind:"lock",perUnit:1,unit:"件",charge:true,price:null,latchPending:true},
      {name:"内门上锁杆",kind:"upper",code:"30199000155",perUnit:1,unit:"根",charged:true},
      {name:"内门下锁杆",kind:"lower",code:"30199000156",perUnit:1,unit:"根",charged:true},
      {name:"内门弯角件",kind:"brace",perUnit:2,unit:"根",price:null},
      {name:"内门安装条",kind:"strip",perUnit:1,unit:"根",charged:false,charge:true,price:null},
      {name:"内门提升器 TS015",kind:"lift",perUnit:1,unit:"件",charge:true,mode:"children",price:null},
    ]},
    outfit:{kits:[{name:"底座紧固件",perUnit:4,pending:true,charge:false},{name:"定位件",perUnit:2}]}
  }};
  const before=structuredClone(sheet),lines=engineeringBomLines(sheet);
  const included="随主件，不重复计价",usage="仅列用量";
  assert.deepEqual(lines.map(line=>Object.fromEntries(line.fields)["核算方式"]),
    [included,"待核价",usage,usage,usage,included,usage,included,usage]);
  assert.deepEqual(lines.map(line=>line.quantity),[8,2,2,2,4,2,2,8,4]);
  assert.deepEqual(lines.flatMap(line=>line.issues),["装配待核 · 实际锁紧方式","装配待核 · 长度及锁紧方式"]);
  const pricing=priceChecks(sheet);
  assert.deepEqual(pricing.map(g=>g.title),["待核价 1 项","配套明细 8 项"]);
  assert.deepEqual(pricing[0].parts.map(p=>[p.name,p.target]),[["内门锁","structure/inner-panel/lock"]]);
  for(const part of pricing.flatMap(g=>g.parts)){
    const line=lines.find(q=>q.id===part.id);
    assert.equal(part.basis,Object.fromEntries(line.fields)["核算方式"]);
    assert.equal(part.target,line.target);
  }
  assert.deepEqual(sheet,before);
});

test("a selected control owns its kit once, while the inner door keeps its separate price and target",()=>{
  const name="门提升器 TS015",code="TS015F3D001";
  const sheet={units:1,structurePlan:{...core(),controls:{kits:[
    {name,code,perUnit:1,charged:true,price:null},
    {name:"提升器螺柱",perUnit:2,unit:"件",charged:false,price:null},
  ]}},rows:[row("lift",{name,code,assemblyRole:"lift",assemblyKit:name,charged:true,price:"9",basis:"参考价"})],
    fixingPlan:{innerDoor:{parts:[],kits:[{kind:"lift",name:"内门提升器 TS015",perUnit:1,code,charge:true,price:null}]}}};
  const before=structuredClone(sheet),groups=priceChecks(sheet),lines=engineeringBomLines(sheet);
  assert.deepEqual(groups.map(g=>g.title),["待核价 1 项","参考价 1 项","配套明细 3 项"]);
  assert.equal(groups[0].parts[0].target,"structure/inner-panel/lift");
  assert.equal(groups[1].parts[0].id,"row/lift");
  assert.deepEqual(lines.find(l=>l.id==="row/lift").notes,["参考价"]);
  assert.equal(lines.filter(l=>l.code===code).length,2);
  assert.deepEqual(sheet,before);
});

test("only explicit missing leaf prices are reminders and real hole conflicts stay actionable",()=>{
  const spec={model:"AE-101",hinge:"right",width:1000,height:1800,depth:600};
  const priced=(id,data)=>row(id,{charged:true,mode:"leaf",...data});
  const sheet={spec,units:1,rows:[
    priced("hidden",{basis:"参考价"}),priced("included",{charged:false,price:null}),
    priced("subtotal",{mode:"children",price:null}),priced("free",{price:"0.00"}),
    priced("ref",{price:"12",basis:"参考价"}),priced("missing",{price:null,basis:"参考价"}),
  ]};
  const before=structuredClone(sheet),plan={spec,mounts:[],checks:[]};
  const manual=[{face:"back",id:"H1",u:999,v:100,type:"circle",diameter:10}];
  const report=inspectCabinet(sheet,plan,manual);
  assert.deepEqual(report.pricing.map(g=>[g.title,g.parts.map(p=>p.id)]),[
    ["待核价 1 项",["row/missing"]],["参考价 1 项",["row/ref"]],
  ]);
  const reminder=report.notes.filter(q=>q.text.includes("价"));
  assert.deepEqual(reminder.map(q=>q.text),["待核价 1 项"]);
  assert.ok(report.notes.some(q=>q.point==="H1"&&q.level==="干涉"));
  const issue=problems(sheet,reminder,manual,"","").find(p=>p.title===reminder[0].text);
  assert.equal(issue.level,"提醒");
  assert.equal(blocks(issue),false);
  assert.deepEqual(sheet,before);
  const redacted={...sheet,rows:sheet.rows.map(({basis,price,...row})=>row)};
  assert.deepEqual(inspectCabinet(redacted,plan).pricing,[]);
});

test("dual door lengths use the archived precision and an invalid run never becomes zero",()=>{
  const sheet={rows:[],units:3,linkage:{settings:{radius:6},
    foam:{left:10.01,right:15,strip:5,perUnit:30.01,totalLength:90.02,openRuns:1}}};
  const [seal]=engineeringBomLines(sheet);
  assert.equal(seal.quantity,90.02);
  assert.deepEqual(seal.fields,[["左门整圈","10.01 mm"],["右门三边","15 mm"],["左搭边纵条","5 mm"]]);
  sheet.linkage.foam={issue:"尺寸不足"};
  const [bad]=engineeringBomLines(sheet);
  assert.ok(Number.isNaN(bad.perUnit)&&Number.isNaN(bad.quantity));
  assert.match(bad.issues[0],/尺寸不足/);
  assert.equal(bomAmount(bad.perUnit,bad.unit),"—");
  assert.equal(bomAmount(seal.quantity,seal.unit),"90.02 mm");
  assert.deepEqual(engineeringBomLines({rows:[],units:1}),[]);
});

test("category, technical review and drawing or dimension search intersect without using price flags",()=>{
  const sheet={spec:{model:"AE-101"},units:1,structurePlan:core(),hingePlan,
    rows:[row("lock",{code:"30102000002",drawing:"MA.X8",modelCode:"MS813",modelStatus:"pending"})]};
  const lines=engineeringBomLines(sheet);
  const ids=(term,category="全部",pending=false)=>bomResults(lines,category,term,pending).map(line=>line.id);
  assert.deepEqual(ids("３４５x535*2.5","自制件"),["mount"]);
  assert.deepEqual(ids("φ4.9 × 60","配套件",true),["pin"]);
  assert.deepEqual(ids("M8X32","配套件",true),[]);
  assert.deepEqual(ids("30102000002","采购件",true),["row/lock"]);
  assert.deepEqual(ids("ma.x8"),["row/lock"]);
  assert.deepEqual(ids("ms813"),["row/lock"]);
  assert.deepEqual(ids("弯角件","采购件"),[]);
  assert.deepEqual(ids(" 弯 角 "),["brace"]);
  assert.deepEqual(ids("","配套件",true),["tube","pin"]);
  assert.equal(bomStatus(lines[1]),"试装待核");
  assert.equal(bomStatus(lines[2]),"模型待核");
});
