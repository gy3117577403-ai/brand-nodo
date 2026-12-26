import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {test} from "node:test";
import profile from "../arc-segmented-control/src/ae-linkage.json" with {type:"json"};

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {braceChoice,changeBrace,pickedBrace,resizeBrace,braceId}=await import("../arc-segmented-control/src/cabinet-brace.ts");
const {braceStandard:r,braceVariant,braceFitError,braceLockOverlap,doorBraces,hitsDoorBrace,braceStayNote}=await import("../arc-segmented-control/src/door-brace.ts");
const {braceMeasure,weights}=await import("../arc-segmented-control/src/assembly-mass.ts");
const {structureItems,doorId}=await import("../arc-segmented-control/src/assembly-structure.ts");
const {setBraces,resetBrace}=await import("../arc-segmented-control/src/assembly-relations.ts");
const {defaults,stock,layout,move,withLock}=await import("../arc-segmented-control/src/panel-layout.ts");
const {defaultSettings,presetStay,plan}=await import("../arc-segmented-control/src/control-layout.ts");
const {panelSize}=await import("../arc-segmented-control/src/fitting-layout.ts");
const {lockFit}=await import("../arc-segmented-control/src/lock-pattern.ts");
hook.deregister();

const C="FJ.WJJ.940(SUS304)",Z="FJ.WJJ.940(SUS)";
const spec={width:600,height:1000,depth:300,model:"AE-101",hinge:"left",gauge:2};
const sheet={lockPlan:[{kind:"MS821"}],lockBraceRule:profile.lockBraceRule};
const panels=d=>d.fixingSettings.structure.panels;
const draft={model:spec.model,doorHinge:spec.hinge,dimensions:{width:"600",height:"1000",depth:"300"},
  sheetStock:{brace:{category:"cold_rolled",grade:"SPCC",thickness:1.5}},parts:[{id:"retained"}],
  fixingSettings:{structure:{panels:{...defaults,approved:"before",vents:[{id:"filter"}],strips:{revision:1,rows:[[0]]}}}}};
function choose(d,variant){
  const entry=braceChoice(r,d,braceId,sheet);
  const edit={position:entry.brace.position,variant};
  return {...d,...changeBrace(d,entry.brace,edit)};
}

test("three distinct 940 drawings keep one manual pair per leaf, never duplicate stock or reprice a part",()=>{
  for(const [model,doorHinge,n] of [["AE-101","left",2],["AE-101","right",2],["AE-202","",4]]){
    const source={...draft,model,doorHinge};
    const original=braceChoice(r,source,braceId,sheet);
    assert.equal(original.p.code,"FJ.WJJ.940");
    assert.equal(original.state,"已标配");
    for(const [code,holes,first,bore,gauge] of [[C,35,45,6,"2 mm"],[Z,37,20,6.5,"1.5 mm"]]){
      const d=choose(source,code),cfg=panels(d),b=doorBraces(1000,n===4,r,{...cfg.brace,seam:66},code);
      assert.deepEqual([cfg.braceVariant,cfg.braceRevision,cfg.approved],[code,1,undefined]);
      assert.deepEqual([b.length,b.count,b.first,b.endBore,b.hole,b.seamHole],[940,holes,first,bore,32,67]);
      assert.equal(2*b.first+(b.count-1)*braceVariant(code).pitch,940);
      const again=braceChoice(r,JSON.parse(JSON.stringify(d)),braceId,sheet);
      assert.deepEqual([again.p.code,again.brace.position.seam,again.installed.perUnit],[code,66,n]);
      assert.equal(pickedBrace(model,1000,cfg).code,code);
      const structurePlan={wrap:1.5,panel:{top:1.5,bottom:1.5},gauge:{door:2,mount:2.5},config:{panels:cfg},
        width:545,height:965,studs:[],panels:{config:cfg,brace:b}};
      const rows=structureItems({structurePlan,spec:{...spec,model,hinge:doorHinge}}).filter(i=>i.id===braceId);
      assert.equal(rows.length,1);
      assert.deepEqual([rows[0].parent,rows[0].count,rows[0].source],[doorId,n,"自选"]);
      assert.equal(Object.fromEntries(rows[0].fields)["图号"],code);
      const m=braceMeasure(d.sheetStock,r,b,code);
      assert.equal(m.gauge,gauge);
      assert.deepEqual(weights(m,n).map(e=>e[1]),code===C?["",""]:["0.38 kg",n===2?"0.76 kg":"1.52 kg"]);
      const moved=changeBrace(d,again.brace,{position:{inset:34,seam:74,end:30}});
      assert.equal(panels(moved).braceVariant,code);
      const dragged=changeBrace(d,again.brace,{position:{...b,inset:34,seam:74}});
      assert.deepEqual(panels(dragged).brace,{inset:34,seam:74,end:30});
      const adjustable=choose(d,null);
      assert.equal(pickedBrace(model,1000,panels(adjustable)).code,"FJ.WJJ.940");
      const restored=changeBrace(d,again.brace,{restore:true});
      assert.deepEqual([panels(restored).braceVariant,panels(restored).braceRevision],[undefined,undefined]);
      assert.deepEqual(panels(restored).brace,defaults.brace);
      assert.deepEqual(panels(restored).strips,panels(source).strips);
      assert.deepEqual(panels(restored).vents,panels(source).vents);
      assert.equal(d.parts,source.parts);
      assert.equal(d.sheetStock,source.sheetStock);
    }
  }
  assert.equal(panels(draft).approved,"before");
  assert.equal(doorBraces(1000,false).count,36);
  assert.equal(braceVariant("FJ.WJJ.940"),undefined);
  assert.match(braceFitError("FJ.WJJ.940(SUS316)",1000),/图号/);
});

test("fixed height changes re-centre both drawings and preserve filter updates; suspension allows incompatible heights",()=>{
  for(const code of [C,Z]){
    const d=choose(draft,code);
    const updated=[{id:"filter",z:141}];
    const next=height=>({...d,dimensions:{...d.dimensions,height:String(height)},
      fixingSettings:{structure:{panels:{...panels(d),vents:updated,approved:"previous"}}}});
    for(const [h,end] of [[980,20],[1201,130.5],[1940,500]]){
      const {patch,error}=resizeBrace(next(h));
      assert.equal(error,undefined);
      assert.equal(panels(patch).brace.end,end);
      assert.equal(panels(patch).vents,updated);
      assert.equal(panels(patch).approved,undefined);
      assert.equal(braceFitError(code,h,end),"");
      assert.match(braceFitError(code,h,end+1),/固定/);
    }
    const s={structurePlan:{config:d.fixingSettings.structure},spec};
    for(const h of [800,979,1941]){
      const short=next(h),ref=structuredClone(short),blocked=resizeBrace(short);
      assert.match(blocked.error,/980–1940/);
      assert.deepEqual(blocked.patch,{});
      assert.deepEqual(short,ref);
      const off={...short,...setBraces(short,s,false)};
      assert.equal(pickedBrace(spec.model,h,panels(off)),undefined);
      assert.equal(panels(off).braceVariant,code);
      assert.deepEqual(resizeBrace(off),{patch:{}});
      assert.match(braceFitError(panels(off).braceVariant,h),/柜高/);
      const restored=panels(resetBrace(off,s));
      assert.equal(restored.braceVariant,undefined);
      assert.equal(restored.braceDisabled,undefined);
    }
    assert.equal(panels(d).brace.end,30);
  }
});

test("Z lock clearance follows both lock edges, does not shift the user's offsets and survives a lock change",()=>{
  for(const [large,near,far] of [[false,17.5,34],[true,21.2,37.7]]){
    assert.equal(braceLockOverlap(Z,55,55+near,large),true);
    assert.equal(braceLockOverlap(Z,55,55+near+.01,large),false);
    assert.equal(braceLockOverlap(Z,55,55-far,large),true);
    assert.equal(braceLockOverlap(Z,55,55-far-.01,large),false);
  }
  const cfg={...defaults,braceVariant:Z,braceRevision:1,lock:stock(spec,"MS813")};
  const first=layout(spec,cfg,{});
  assert.equal(first.brace.seam,31);
  assert.ok(first.faults.some(t=>t.includes("与弯角件重叠")));
  const changed=move(spec,cfg,cfg.lock,"b1",-43,9);
  assert.deepEqual(changed.brace,{inset:31,seam:74,end:30});
  assert.deepEqual(layout(spec,changed,{}).faults,[]);
  assert.deepEqual(layout(spec,{...cfg,braceVariant:C},{}).faults,[]);
  const switched=withLock(spec,changed,"MS813",stock(spec,"MS821"));
  assert.equal(switched.braceVariant,Z);
  assert.equal(switched.braceRevision,1);
  assert.equal(layout(spec,switched,{}).brace.seam,66);
  assert.deepEqual(layout(spec,switched,{}).faults,[]);
  const m={profile:"lock",material:{modelCode:"JN-MS813-A"},hand:"left",
    x:panelSize(spec).width-55,y:894,h:35,rule:{side:"outside"}};
  for(const [config,issue] of [[cfg,"与门内加强件重叠"],[changed,""]])
    assert.equal(lockFit(m,{...spec,structure:{panels:{config,brace:config.brace}}}).issue,issue);
});

test("Z foot extends towards the door centre on both sides and 2519 stays receive a non-blocking depth notice",()=>{
  const w=panelSize(spec).width;
  for(const [a,b] of [[48,49],[w-49,w-48]]){
    assert.equal(hitsDoorBrace(Z,w,31,31,a,b),true);
    assert.equal(hitsDoorBrace(C,w,31,31,a,b),false);
    assert.equal(hitsDoorBrace(undefined,w,31,31,a,b),false);
  }
  const controls=defaultSettings(spec);
  controls.leaves[0]=presetStay(controls.leaves[0],true);
  const manual=[{id:"keep",face:"door",type:"circle",u:48,v:500,diameter:4}];
  for(const code of [C,Z,undefined]){
    const config={...defaults,braceVariant:code,lock:stock(spec,"MS821")};
    const p=layout(spec,config,{},manual);
    assert.equal(p.faults.some(t=>t.includes("已有孔 keep")),code===Z);
    const structurePlan={panel:{top:1.5,bottom:1.5},panels:{config,brace:p.brace,groups:[]}};
    const c=plan(spec,controls,{structurePlan});
    assert.equal(c.notes.includes(braceStayNote),code===Z);
    assert.equal(c.issues.includes(braceStayNote),false);
    assert.equal(structurePlan.panels.config.braceVariant,code);
  }
});
