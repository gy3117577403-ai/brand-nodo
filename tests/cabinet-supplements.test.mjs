import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {supplementsFor,family}=await import("../arc-segmented-control/src/cabinet-supplements.ts");
const {stripId,tubeId,braceId}=await import("../arc-segmented-control/src/assembly-structure.ts");
const {plateCode,eyeCode}=await import("../arc-segmented-control/src/fixing-layout.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
const {bottomChoices}=await import("../arc-segmented-control/src/cabinet-entry-standard.ts");
hook.deregister();

const part=(code,id=code)=>({code,id,name:code,kind:"accessory",unit:"件",perUnit:1});
const row=(code,fields={})=>({...part(code),depth:0,standard:false,source:"选配",...fields});
const entry=(p,flags={})=>({p,state:"可试装",caption:p.name,category:"附件",reason:"",...flags});
const sheet=(rows=[],extra={})=>({rows,spec:{model:"AE-101"},...extra});
const list=(s,entries=[],items=[],extras=[])=>supplementsFor({sheet:s,items,extras},entries);

test("A structural seat and its quoted row are one option without removing the billable row",()=>{
  const lift=part("TS015F3D001","control/lift/0");
  const stay=part("2519.000","control/stop/0");
  const s=sheet([row(lift.code,{assemblyRole:"lift"}),row(stay.code,{assemblyRole:"stay"}),
    row("door-strip",{assemblyRole:"strip"}),row("switch",{assemblyRole:"sensor"}),row("lamp",{assemblyRole:"lamp"})],
    {structurePlan:{controls:{config:{light:{enabled:true,original:true},leaves:[{sensor:true}]}},
      doorStripRule:profile.doorStripRule,panels:{strips:{length:465,perUnit:2}}}});
  const before=structuredClone(s);
  const expected=[lift.id,stay.id,stripId,"control/light/0","control/sensor/0"].sort();
  assert.deepEqual(list(s,[],[],[lift,stay]).map(v=>v.id).sort(),expected);
  assert.deepEqual(s,before);
});

test("Stock, adjusted stock, replacements and restored slots never reappear through another source",()=>{
  const roots=[row("hinge",{standard:true,source:"标配"}),row("seal",{standard:true,source:"条件标配"}),
    row("adjusted",{standard:true,source:"改量"}),row("changed",{standard:true,source:"替换"})];
  const s=sheet(roots,{stockChoices:[part("original")]});
  const extra=[part("R6","foam"),part("angle",braceId),part("AE03","structure/mount"),part("tube",tubeId)];
  const choices=[...roots.map(p=>entry(p,{installed:p,origin:"手动选配"})),
    entry(part("original")),entry(part("removed"),{recovery:{quantity:2}}),
    entry(part("origin"),{origin:"柜型标配",installed:{perUnit:1}}),
    entry(part("angle"),{brace:{manual:true}}),entry(part("panel"),{plate:{manual:true}}),
    entry(part("foam"),{foam:{manual:false}})];
  const before=structuredClone({s,choices,extra});
  assert.deepEqual(list(s,choices,roots,extra),[]);
  assert.deepEqual(list(undefined,[],[],extra),[]);
  assert.deepEqual({s,choices,extra},before);
});

test("The separate outer lock selector never duplicates locks or rods as accessories, loose legacy tubes remain selectable",()=>{
  const tube=part(profile.hingeJointRule.tubeCode);
  const choices=["30102000002","30104000002","30199000155","30199000156","JN-MS705-1-STEEL"].map(c=>entry(part(c)));
  const roots=[row("30104000002",{standard:false}),row("rod",{lockFollower:true})];
  assert.deepEqual(list(sheet(roots,{hingePlan:{joint:{manual:true}}}),[...choices,entry(tube)]),[]);
  assert.deepEqual(list(sheet(),[entry(tube,{joint:{manual:false}})]),[]);
  assert.deepEqual(list(sheet([],{hingePlan:{count:2}}),[entry(tube)]).map(o=>o.id),[tube.id]);
});

test("An optional inner door and lifting eyes survive while posts, reinforcements and automatic children do not",()=>{
  const {leaf,post03,post0301}=profile.innerDoor.codes;
  const rows=[row(leaf),row(post03,{innerFollower:true}),row(post0301),row(eyeCode),row(plateCode),
    row("follow",{source:"关联"}),row(profile.controlMaterials.bracket)];
  const selected=list(sheet(rows),rows.map(r=>entry(r,{row:r,installed:r})),rows);
  assert.deepEqual(selected.map(o=>o.id).sort(),[leaf,eyeCode].sort());
  const old=sheet([row(eyeCode,{source:"条件标配",standard:true})]);
  assert.deepEqual(list(old,[entry(part(eyeCode))]),[]);
});

test("Roof and cover hints use active assembly rows even when a default is absent from the draft",()=>{
  const eye=row(eyeCode,{source:"条件标配",standard:true});
  const roof=entry(part(outfitCodes.weld));
  assert.match(list(sheet([eye]),[roof])[0].reason,/装配清单.*吊环/);
  assert.equal(list(sheet([],{stockChoices:[eye]}),[roof])[0].reason,undefined);
  const cover=entry(part(outfitCodes.cover));
  assert.equal(list(sheet([row(outfitCodes.base,{standard:true})]),[cover])[0].reason,undefined);
});

test("A kit child cannot leak through a draft alias or hide a separately added root with the same id",()=>{
  const p=part("same-item"),child=row(p.code,{depth:1,source:"总成"});
  const choices=[entry(p,{installed:p})];
  assert.deepEqual(list(sheet([child]),choices,[p]),[]);
  assert.deepEqual(list(sheet(),[entry(p,{recovery:{quantity:1}})],[p]),[]);
  const independent=list(sheet([child,row(p.code)]),choices,[p]);
  assert.equal(independent.length,1);
  assert.equal(independent[0].count,1);
});

test("Door mounting strips stay independent from light hardware, including in a frozen revision",()=>{
  const light={enabled:true,original:true,mount:"strip"};
  const structurePlan={controls:{config:{light,leaves:[{sensor:true}]}},
    doorStripRule:profile.doorStripRule,panels:{strips:{length:465,perUnit:2}}};
  const selected=list(sheet([],{structurePlan}));
  assert.deepEqual(selected.map(o=>o.id).sort(),["control/light/0","control/sensor/0",stripId].sort());
  assert.equal(selected.find(o=>o.id===stripId).count,2);
  const strip=part(profile.doorStripRule.code,stripId);
  const candidate=list(sheet(),[entry(strip,{strip:{rows:[[1]]},caption:"横装 门安装条 弯角件"})]);
  assert.equal(candidate[0].entry.p.id,stripId);
  assert.equal(candidate[0].count,undefined);
  assert.doesNotMatch(candidate[0].search,/弯角件/);
  const holder=part(profile.interior.lamp);
  light.mount="weld";
  assert.equal(list(sheet([],{structurePlan}),[entry(holder)]).some(o=>o.code===holder.code),false);
  assert.equal(list(sheet(),[entry(holder)])[0].id,holder.id);
});

test("Only independent rails count when manual and automatic supports share a material",()=>{
  const code=Object.keys(profile.interior.rails)[0];
  const rail=row(code,{id:"rail",perUnit:2});
  const parts=[{item:rail.id,linked:true},{item:rail.id,linked:true}];
  const s=sheet([rail],{fixingPlan:{interior:{parts},settings:{}}});
  assert.deepEqual(list(s,[entry(rail,{installed:rail})],[rail]),[]);
  parts[1].linked=false;
  const selected=list(s,[entry(rail,{installed:rail})],[rail]);
  assert.equal(selected.length,1);
  assert.equal(selected[0].count,1);
  assert.equal(rail.perUnit,2);
  assert.equal(family(selected[0]),"扩展轨");
});

test("Independent cover and base toggles remain available without exposing automatically generated covers",()=>{
  const base=row(outfitCodes.base),cover=row(outfitCodes.cover);
  const independent=entry(cover,{installed:cover});
  const windows=[{side:"front",automatic:false}];
  const s=sheet([base,cover],{fixingPlan:{settings:{outfit:{windows}}}});
  assert.deepEqual(list(s,[independent],[base,cover]).map(o=>o.id),[base.id,cover.id]);
  windows.push({side:"rear",automatic:true});
  assert.deepEqual(list(s,[independent],[base,cover]).map(o=>o.id),[base.id]);
  assert.match(list(sheet(),[entry(cover)])[0].reason,/请先选配底座/);
  const roof=part(outfitCodes.weld);
  assert.match(list(sheet(),[entry(part(eyeCode))],[roof]).find(o=>o.id===eyeCode).reason,/与防雨顶互斥/);
});

test("Selecting a standard-size bottom entry is an optional choice, not cabinet stock",()=>{
  const draft={model:"AE-101",doorHinge:"left",dimensions:{width:600,depth:350}};
  const candidates=[...bottomChoices(profile.entryRule,draft),...bottomChoices(profile.flatEntryRule,draft)];
  assert.ok(candidates.length>=2);
  const selection=list(sheet(),candidates);
  assert.equal(selection.length,candidates.length);
  assert.ok(selection.every(o=>family(o)==="底盖板"));
});
