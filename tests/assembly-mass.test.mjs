import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {braceStandard,doorBraces}=await import("../arc-segmented-control/src/door-brace.ts");
const {braceVolume,bracePosition,braceMeasure,weights,metal,parameter,stockName}=await import("../arc-segmented-control/src/assembly-mass.ts");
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
  const asset={parts:[{volume:100000,thickness:0.8,valid:true}]};
  const kind="accessory",m={material:{}};
  for(const [code,kg] of [["JN-ATT-010",.785],["JN-ATT-011-SS",.793],["JN-ATT-011",.785],["JN-ATT-010-SS",.793]]){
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

test("missing and unconfirmed values leave the cells empty, including totals",()=>{
  for(const v of [undefined,null,"—","0","未提供","图纸未注明","材料待确认","待核","镀锌板 · 图纸待核","不锈钢（图示）"])
    assert.equal(parameter(v),"");
  assert.equal(parameter("0.8 mm"),"0.8 mm");
  assert.equal(stockName("FJ.AE.HDXBGJ",1,"镀锌板"),"");
  for(const m of [{kg:3},{kg:0,source:"CAD 净体积"},{kg:NaN},{pending:"缺实重"},{kg:.2,source:"装配模型估算"}]){
    assert.deepEqual(weights(m,4,99),[["单重",""],["合计重量",""]]);
  }
  assert.equal(weights(metal("冷轧板",10000),2,null)[1][1],"");
});

test("no preview mass for sheet approximations, purchased mechanisms or changed versions",()=>{
  for(const code of ["FJ.A4","FJ.AE.HDXBGJ","FJ.AE.ATZJ1","FJ.FYD.400.250","JN-ATT-010"]){
    const asset={parts:[{volume:100000,thickness:1.5,valid:true}]};
    const row={code,material:"冷轧板",modelVersion:code==="JN-ATT-010"?2:1,kind:"accessory"};
    const m=installedMeasure(row,{material:{},size:[50,60,12]},asset);
    assert.equal(m.kg,undefined);
    assert.equal(m.size,"50 × 60 × 12 mm");
    assert.equal(m.gauge,"1.5 mm");
    if(code==="FJ.AE.HDXBGJ")assert.equal(m.material,"");
  }
  const raised=entryMeasure({standard:{width:204,depth:84,radius:22,offsets:[1,2,3,4,5,6]},
    rule:{formedHeight:5,bore:4.5,gauge:1.5}});
  assert.deepEqual(weights(raised,2),[["单重",""],["合计重量",""]]);
  assert.equal(raised.material,"冷轧板");
});
