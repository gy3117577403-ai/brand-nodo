import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {braceStandard,doorBraces}=await import("../arc-segmented-control/src/door-brace.ts");
const {braceVolume,bracePosition,braceMeasure,weights,metal}=await import("../arc-segmented-control/src/assembly-mass.ts");
const {braces}=await import("../arc-segmented-control/src/panel-geometry.ts");
const {solidVolume,installedMeasure,entryMeasure}=await import("../arc-segmented-control/src/assembly-physical.ts");
const {disposeTree}=await import("../arc-segmented-control/src/fitting-geometry.ts");
hook.deregister();

test("symmetric end gaps preserve odd lengths and the 25 mm pitch boundary",()=>{
  assert.equal(bracePosition(800,737),31.5);
  for(const [length,count] of [[740,28],[739,27],[737,27],[65,1]]){
    const b=doorBraces(800,false,braceStandard,{end:bracePosition(800,length),inset:31});
    assert.equal(b.count,count);
    assert.equal(b.length,length);
    assert.equal(2*b.first+25*(count-1),b.length);
  }
});

// Reference volumes in mm³ taken from three independently generated CAD solids.
for(const [hinge,length,thickness,volume,total] of [
  ["left",736,1.5,37963.782479228095,"0.596 kg"],
  ["right",734,2,48694.9464537547,"0.7723 kg"],
  ["double",730,1.2,30756.710268276544,"0.9658 kg"]
])test(hinge+" brace geometry, drilling and mass match the CAD solid",()=>{
  const dual=hinge==="double",spec={height:800,width:dual?1000:600,depth:250,hinge,model:dual?"AE-202":"AE-101",braceGauge:thickness};
  const cfg={brace:{end:bracePosition(spec.height,length),inset:30}};
  const stock={brace:{thickness,category:hinge==="right"?"stainless":"cold_rolled",grade:hinge==="right"?"SUS304":"SPCC"}};
  const b=doorBraces(spec.height,dual,braceStandard,cfg.brace);
  assert.equal(b.count,27);
  assert.ok(Math.abs(braceVolume(braceStandard,thickness,b)-volume)<1e-5);
  assert.equal(weights(braceMeasure(stock,braceStandard,b),b.perUnit)[1][1],total);
  const group={children:[],add(child){this.children.push(child);}};
  braces(group,spec,cfg);
  assert.equal(group.children.length,2);
  for(const beam of group.children){
    const v=solidVolume(beam);
    assert.ok(Math.abs(v-volume)/volume<0.0002,String(v));
    disposeTree(beam);
  }
});

test("outfits use their own sheet thickness rather than the cabinet drilling face",()=>{
  for(const [kind,depth,t] of [["base",230,2],["cover",1.5,1.5],["weld",270,1.5],["slope",320,1.5]]){
    const outfit={kind,width:599,height:100,depth,gauge:1.8};
    const m=installedMeasure({code:"FJ.AE.DZ.500.100.250"},{material:{},outfit},undefined,{});
    assert.equal(m.gauge,t+" mm");
  }
});

test("catalogue steel, stainless and entry sheets use net volume without assigning mass to a lock",()=>{
  const asset={parts:[{volume:100000,thickness:0.8}]};
  const kind="accessory",m={material:{}};
  for(const [code,kg] of [["JN-ATT-010",.785],["JN-ATT-011-SS",.793],["FJ.A4",.785]]){
    assert.equal(installedMeasure({code,kind,modelVersion:1},m,asset,{}).kg,kg);
  }
  assert.equal(installedMeasure({code:"MS713",kind,material:"普钢配置"},{...m,profile:"lock"},asset,{}).kg,undefined);
  assert.equal(metal("不锈钢板",10000).kg,undefined);
  assert.equal(metal("304 不锈钢 · SUS304",100000).kg,.793);
  assert.equal(metal("304 不锈钢 · SUS316",100000).kg,undefined);
  assert.equal(metal("碳钢",0).kg,undefined);
  const cover=entryMeasure({standard:{width:140,depth:60,radius:0,offsets:[1,2,3,4,5]},rule:{bore:6,gauge:2}});
  assert.equal(cover.kg,(140*60-45*Math.PI)*2*7.85/1e6);
});
