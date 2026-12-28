import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {engineeringBomLines}=await import("../arc-segmented-control/src/engineering-bom-lines.ts");
const {bomResults,bomAmount,bomStatus}=await import("../arc-segmented-control/src/engineering-bom-filter.ts");
hook.deregister();

const row=(id,props={})=>({id,path:id,name:id,code:id,kind:"auxiliary",source:"选配",depth:0,
  unit:"件",perUnit:1,quantity:1,specification:"",modelStatus:"available",...props});
const core=()=>({width:345,height:535,gauge:{mount:2.5},config:{},mountPlateRule:{code:"AE03"},
  panels:{brace:{length:510,perUnit:2,endBore:6,endPending:true},config:{},kits:[]},
  kits:[{name:"安装板种焊螺柱 M8×32",unit:"根",perUnit:4},{name:"接地种焊螺柱 M6×14",unit:"根",perUnit:2}]});
const hingePlan={count:2,joint:{length:25,endGap:0.5,rule:{tubeCode:"30209000002",pinDiameter:4.9,pinLength:60}}};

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
  assert.match(lines[4].notes[0],/待核价/);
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
