import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {materialRows,materialPickTargets,summaryRows,matchesMaterial,selectedMaterial}=await import("../arc-segmented-control/src/cabinet-materials.ts");
const {entryMatches,assemblyEntries}=await import("../arc-segmented-control/src/assembly-entries.ts");
hook.deregister();

const spec={model:"AE-101",width:400,height:570,depth:250,hinge:"left"};
const lock={id:"lock",code:"30102000002",name:"门锁",specification:"MS813",depth:0,perUnit:2,quantity:20,unit:"件",standard:true};
const box={id:"box",code:"BOX",name:"资料盒",depth:0,perUnit:1,quantity:10,unit:"件",standard:false};
function input(rows,structure=[],mounts=[]){
  return {spec,sheet:{spec,rows},mounts,structure,issue:()=>undefined};
}

test("one row per installed material, cabinet quantities, no hierarchy, search by code, specification or name",()=>{
  const rows=[lock,{...box,depth:1,id:"component"},box,{...box,id:"off",perUnit:0}];
  const p=input(rows,[],[{id:"lock/0",material:lock},{id:"lock/1",material:lock}]);
  const before=structuredClone(p.sheet);
  const [base,other,...extra]=materialRows(p);
  assert.deepEqual(extra,[]);
  assert.deepEqual([base.name,base.qty,base.standard],["门锁","2 件",true]);
  assert.deepEqual([other.name,other.qty,other.standard],["资料盒","1 件",false]);
  assert.equal(base.entry.target,"lock/0");
  assert.equal(entryMatches(base.entry,"lock/1"),true);
  for(const term of ["ms813","301020","锁"])assert.equal(matchesMaterial(base,term),true);
  assert.equal(matchesMaterial(base,"box"),false);
  assert.deepEqual(p.sheet,before);
});

test("stock seal and hinge kit stay in the checklist without the supplied door",()=>{
  const hinge={...lock,id:"hinge",code:"30209000001",name:"铰链"};
  const p=input([hinge],[
    {id:"structure/door",name:"外门板",source:"标配",count:1,unit:"扇",fields:[["单扇尺寸","395 × 564 mm"]]},
    {id:"structure/hinge-tube",owner:hinge.id,name:"动铰链管",source:"联动",count:2,unit:"根"},
    {id:"structure/hinge-pin",owner:hinge.id,name:"铰链插销",source:"联动",count:2,unit:"根"},
    {id:"structure/bolt",owner:box.id,name:"螺栓",source:"联动",count:4,unit:"件",component:{size:"M5 × 10 mm"}},
  ]);
  p.foam={length:1800};
  p.sheet.linkage={settings:{radius:6},foam:{manual:false}};
  const lines=materialRows(p);
  assert.deepEqual(lines.map(r=>r.standard),[true,true,true,true,false]);
  assert.equal(lines[4].specification,"M5 × 10 mm");
  assert.equal(selectedMaterial(lines,"structure/door#0"),undefined);
  assert.equal(entryMatches(lines[1].entry,"foam-left"),true);
  p.structure[1].source="手选";p.sheet.linkage.foam.manual=true;
  assert.deepEqual(materialRows(p).filter(r=>!r.standard).map(r=>r.id),["foam","structure/hinge-tube","structure/bolt"]);
});

const panels=["door","wrap","top","bottom","mount"].map(id=>"structure/"+id);
test("the eight stock materials remain searchable and the five omitted panels still receive 3D picks",()=>{
  const hinge={...lock,id:"hinge",code:"30209000001",name:"铰链"};
  const board=(id,name,count,extra)=>({id,name,count,unit:"件",source:"标配",fields:[],...extra});
  const p=input([hinge,lock],[
    ...panels.map(id=>board(id,id,1)),
    board("structure/door/brace","弯角件",2,{parent:"structure/door"}),
    board("structure/stud","种焊螺柱",4,{parent:"structure/wrap"}),
    board("structure/earth","接地螺柱",2,{parent:"structure/wrap"}),
    board("structure/hinge-tube","动铰链管",2,{source:"联动",owner:hinge.id}),
    board("structure/hinge-pin","铰链插销",2,{source:"联动",owner:hinge.id}),
    board("structure/door/strip","门安装条",3,{source:"自选"}),
  ]);
  p.foam={length:1800};
  p.sheet.linkage={settings:{radius:6},foam:{manual:false}};
  const lines=materialRows(p);
  assert.deepEqual(lines.filter(r=>r.standard).map(r=>r.id),["hinge","lock","foam","structure/door/brace",
    "structure/stud","structure/earth","structure/hinge-tube","structure/hinge-pin"]);
  assert.deepEqual(lines.filter(r=>!r.standard).map(r=>r.name),["门安装条"]);
  assert.equal(lines.filter(r=>matchesMaterial(r,"螺柱")).length,2);
  assert.equal(selectedMaterial(lines,"structure/door/brace#1").name,"弯角件");
  const targets=materialPickTargets(lines,p.structure);
  for(const id of panels){
    assert.ok(targets.has(id));
    assert.equal(selectedMaterial(lines,id),undefined);
    assert.ok(assemblyEntries(p).entries.some(e=>e.id===id));
  }
});

for(const model of ["AE-101","AE-202"])test(model+" frozen summary omits only stock panels, keeping manual mounting plates",()=>{
  const sheet={spec:{...spec,model},rows:[lock],structurePlan:{
    config:{},gauge:{door:2,mount:2.5},panel:{top:1.5,bottom:1.5},wrap:1.5,width:345,height:535,studs:[[20,20]]}};
  const before=structuredClone(sheet);
  assert.deepEqual(summaryRows({sheet}).map(r=>r.id),["lock","structure/stud"]);
  assert.deepEqual(sheet,before);
  sheet.structurePlan.config.mounting={edition:"manual"};
  assert.deepEqual(summaryRows({sheet}).filter(r=>!r.standard).map(r=>r.name),["安装板"]);
});

test("a handoff without a structure plan keeps real accessories with similar names",()=>{
  const standard=[...panels.map(id=>({...lock,id})),{...lock,name:"顶板吊环"}];
  const items=[{...box,id:"structure/mount",name:"安装板"}];
  for(const snapshot of [{standard,items},{sheet:{spec,rows:[...standard,...items]}}]){
    assert.deepEqual(summaryRows(snapshot).map(r=>r.name),["顶板吊环","安装板"]);
  }
});

test("a lock drawing is not a material, and a paired stay is shown at its two placements without an extra BOM row",()=>{
  const p=input([{...box,id:"stay",name:"门限位器",assemblyRole:"stay",perUnit:2,unit:"套"}]);
  p.sheet.stayRule={name:"门限位器 2519.000"};
  p.sheet.structurePlan={config:{panels:{lock:{kind:"MS705"}}},
    controls:{config:{leaves:[{stop:true,stopR1:true,stopTop:true,stopBottom:true}],light:{enabled:false}}}};
  assert.equal(assemblyEntries(p).diagram,true);
  const lines=materialRows(p);
  assert.deepEqual(lines.map(r=>r.id),["control/stop/0","control/stop/0/bottom"]);
  for(const line of lines){
    assert.equal(line.standard,false);
    assert.match(line.name,/2519\.000/);
    assert.equal(line.qty,"1 套");
  }
});

test("a saved BOM wins over current handoff, a retained empty revision never acquires newer options",()=>{
  const parts={standard:[lock],accessory:[box],auxiliary:[{...box,id:"bolt",name:"螺栓"}]};
  const sheet={spec,rows:[lock,{...box,depth:1}]};
  assert.deepEqual(summaryRows({parts,sheet}).map(r=>[r.name,r.qty,r.standard]),[["门锁","2 件",true]]);
  assert.deepEqual(summaryRows({parts,items:[],standard:[]}),[]);
  assert.deepEqual(summaryRows({parts}).map(r=>r.name),["门锁","资料盒","螺栓"]);
});

test("legacy mesh selection is enabled only for part IDs present on the same revision",()=>{
  const items=[{...box,partId:"box-1"},{...lock,partId:"unknown"},{...box,id:"unknown",partId:null}];
  const meshParts=["box-1","lock"];
  assert.deepEqual(summaryRows({items,meshParts}).map(r=>r.meshId),["box-1",undefined,undefined]);
  assert.ok(summaryRows({items}).every(r=>!r.meshId));
  assert.deepEqual(summaryRows({sheet:{spec,rows:[lock,box]},items,meshParts}).map(r=>r.meshId),[undefined,"box-1"]);
});

test("a frozen hinge joint supplies the same two unselectable hardware rows before meshes load, without duplicating purchased tubes",()=>{
  const rule={fixedCode:"30209000001",tubeCode:"30209000002",pinDiameter:4.9,pinLength:60};
  const hinge={...lock,id:"hinge",code:rule.fixedCode,name:"铰链"};
  const sheet={spec,rows:[hinge],hingePlan:{joint:{rule,length:25,manual:false},count:2,tubeCount:0},
    structurePlan:{config:{},gauge:{door:2,mount:2.5},panel:{top:1.5,bottom:1.5},wrap:1.5,width:345,height:535,studs:[]}};
  const joint=()=>summaryRows({sheet}).filter(r=>r.id.startsWith("structure/hinge-"));
  assert.deepEqual(joint().map(r=>[r.name,r.specification,r.qty,r.standard,r.meshId]),[
    ["动铰链管","25 mm","2 根",true,undefined],["铰链插销","Ø4.9 × 60 mm","2 根",true,undefined]]);
  sheet.hingePlan.detached=true;
  assert.deepEqual(joint(),[]);
  sheet.hingePlan.detached=false;
  sheet.rows.push({...hinge,id:"tube",code:rule.tubeCode,name:"独立采购管"});
  assert.deepEqual(joint(),[]);
});

function withControls(leaves,light,kits){
  const p=input([]);
  p.sheet.structurePlan={config:{},controls:{config:{leaves,light},kits:kits.map(([name,perUnit])=>({name,perUnit,unit:"件"}))}};
  return p;
}
test("lighting shows the frozen clip pair once, with each support or clip retaining its own selected row",()=>{
  const p=withControls([{}],{enabled:true,mount:"weld"},[
    ["灯具连接夹（试装）",2],["照明灯 987 mm",1],["灯支架 123",1],
  ]);
  const rows=materialRows(p);
  assert.equal(assemblyEntries(p).entries.length,2,"the revision editor keeps its original rows");
  assert.deepEqual(rows.map(r=>[r.name,r.qty]),[["照明灯","1 件"],["灯具连接夹","2 件"],["灯支架","1 件"]]);
  const [lamp,clip,holder]=rows;
  assert.match(clip.risk,/试装/);
  assert.equal(selectedMaterial(rows,lamp.entry.target),lamp);
  assert.equal(selectedMaterial(rows,clip.entry.target,clip.id),clip);
  assert.equal(selectedMaterial(rows,holder.entry.target,holder.id),holder);
  assert.ok(matchesMaterial(selectedMaterial(rows,lamp.entry.target,holder.id),"支架"));
  assert.equal(selectedMaterial(rows,"control/sensor/0",holder.id),undefined);
  p.sheet.structurePlan.controls.config.light.enabled=false;
  assert.deepEqual(materialRows(p),[]);
});

for(const [fit,kind] of [["side","侧装"],["bridge","紧凑"]]){
  test(kind+" sensor shows its actual trial bracket, guide blade and contact pad",()=>{
    const p=withControls([{sensor:true,fit,pad:1.5}],{enabled:false},[
      ["行程开关",1],["AE "+kind+"开关支架（试装待核）",1],["导向触片 L102.5（试装待核）",1],
      ["行程开关触片 1.5 mm（试装）",1],["灯具连接夹（试装）",2],
    ]);
    const rows=materialRows(p);
    assert.deepEqual(rows.map(r=>r.name),["行程开关","AE "+kind+"开关支架","导向触片 L102.5","行程开关触片 1.5 mm"]);
    for(const row of rows.slice(1)){
      assert.equal(row.qty,"1 件");
      assert.equal(row.standard,false);
      assert.equal(selectedMaterial(rows,"control/sensor/0",row.id),row);
    }
    assert.equal(selectedMaterial(rows,"control/sensor/0"),rows[0]);
  });
}

test("shared sensor pads are counted once per cabinet, not once per door times the kit quantity",()=>{
  const p=withControls([{sensor:true,pad:2},{sensor:true,pad:2}],{enabled:false},[["行程开关触片 2 mm（试装）",2]]);
  const rows=materialRows(p);
  assert.deepEqual(rows.filter(r=>r.name.includes("触片")).map(r=>r.qty),["2 件"]);
  const brackets=rows.filter(r=>r.name.includes("支架"));
  assert.equal(brackets.length,2);
  assert.equal(selectedMaterial(rows,"control/sensor/1",brackets[1].id),brackets[1]);
  assert.equal(selectedMaterial(rows,"control/sensor/0",brackets[1].id),rows[0]);
});
