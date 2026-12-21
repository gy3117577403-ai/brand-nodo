import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {readRoofRules,fittedRoofChange,formulaCaption}=await import("../arc-segmented-control/src/cabinet-roof-rules.ts");
const {measureRoof}=await import("../arc-segmented-control/src/cabinet-measure.ts");
const {cabinetEntries}=await import("../arc-segmented-control/src/cabinet-selection.ts");
const {outfitCodes}=await import("../arc-segmented-control/src/outfit-layout.ts");
hook.deregister();

const formula=(source,add)=>({source,times:1,over:1,add});
const id="weld";
function fixture(width=600,depth=250,doorHinge="left",subtract=105){
  const model=doorHinge?"AE-101":"AE-202";
  const mount={model,roofRevision:2};
  const d={model,doorHinge,sheetStock:{body:{thickness:1.5,grade:"SPCC"}},dimensions:{width,height:800,depth},parts:[{id,cabinetMount:mount}]};
  const history=[{revision:3,values:{}},{revision:2,values:{seat:"plate",side:5,rear:20,steel:1.5,gauge:1.5,
    low:25,rise:25,inset:20.5,subtract,frontGap:40,rearGap:8,datum:53.5,slotX:12.5,slotY:10.5,diameter:7}}];
  const book={scopes:["AE-101:left","AE-101:right","AE-202"],history};
  const parameters={schema:"weld/1",diameter:7,quantity:4,kit:"M6",anchorX:"center",anchorY:"front",formulas:{
    spanX:formula("width",10),spanY:formula("depth",20),pitchX:formula("width",-41),pitchY:formula("depth",-subtract),
    support:formula("depth",-28),low:formula("fixed",25),rise:formula("fixed",25),x:formula("fixed",0),y:formula("fixed",0)}};
  const edition={parameters,local:true,roofRevision:2,moves:{0:[0,0,0,0,0,2]}};
  const pitch=depth-subtract;
  const plates=["left","right"].map((role,i)=>({role,width:36,length:depth-28,front:8,end:40,
    left:i?1.5:width-27.5,slotX:i?24:12,first:45.5,localFirst:45.5,pitch,gauge:1.5,height:17,
    slotWidth:12.5,slotLength:10.5,bearing:"top"}));
  const points=[20.5,width-20.5].flatMap(x=>[depth-33.5,depth-33.5-pitch].map(y=>({x,y,diameter:7,source:"off"})));
  const top={item:id,kind:"weld",width:width+10,depth:depth+20,left:-5,front:0,height:50,low:25,
    supportLength:depth-28,pitchX:width-41,pitchY:pitch,gauge:1.5,kit:"M6",kitQty:4,roofRevision:2,roofSeat:{drop:15.5},
    structure:{plates},points};
  const sheet={rows:[{id,mountEdition:edition}],fixingPlan:{outfit:{parts:[top],totalHeight:834.5}}};
  return {d,book,top,edition,read:prior=>readRoofRules(sheet,d,id,book,prior),mount};
}

for(const [hand,w,depth] of [["left",600,250],["right",600,300],["",1000,350]]){
  test((hand||"double")+" 读取工程绑定版本，尺寸线使用本柜几何和四个真实孔心",()=>{
    const f=fixture(w,depth,hand);
    const roof=f.read();
    assert.equal(roof.record.revision,2);
    assert.equal(roof.machining,"未启用开孔");
    assert.deepEqual(roof.lines.map(a=>a.value),[w+10,depth+20,50,25,depth-28,w-41,depth-105]);
    for(const {key,value} of roof.lines){
      const {a,b,label,dots}=measureRoof(roof,key);
      assert.ok(Math.abs(Math.hypot(...a.map((x,i)=>x-b[i]))-value)<1e-5);
      assert.ok(label.endsWith(value+" mm"));
      if(key.startsWith("pitch")){
        assert.equal(dots.length,4);
        assert.ok(dots.every(([x,y,z])=>z===800&&roof.top.points.some(p=>p.x===x&&p.y===y)));
      }
    }
    assert.equal(measureRoof(roof,"seat").a[2],800);
    assert.equal(measureRoof(roof,"rear").a[2],784.5);
  });
}

test("显示保存的公式和条件分支，不把特定孔距或原图尺寸当成本柜值",()=>{
  const f=fixture(700,300,"left",110);
  const roof=f.read({fixingPlan:{outfit:{parts:[{kind:"weld",item:id,pitchY:170}]}}});
  assert.equal(roof.prior.pitchY,170);
  assert.deepEqual(roof.lines.at(-1),{key:"pitchY",name:"纵向孔距",formula:"柜深 − 110",value:190});
  const fn={...formula("depth",-98),when:{by:"width",op:"gte",cut:700,use:formula("depth",-110)}};
  assert.equal(formulaCaption(fn,{width:700}),"柜深 − 110");
  assert.equal(formulaCaption(fn,{width:650}),"柜深 − 98");
});

test("规则缺版、配套变动、固定板不贴合、槽孔或单个孔心错位时中止试装",()=>{
  for(const corrupt of [
    f=>f.book.history.pop(),f=>f.book.scopes.splice(0,1),f=>f.edition.roofRevision++,
    f=>f.edition.parameters.formulas.spanX.add++,f=>f.edition.moves[0][2]++,
    f=>f.top.kitQty--,f=>f.top.roofSeat.drop--,f=>f.top.structure.plates[0].localFirst++,
    f=>f.top.structure.plates[1].bearing="bottom",f=>f.top.points[0].x++,f=>f.top.points[0].diameter++
  ]){
    const f=fixture();corrupt(f);assert.throws(()=>f.read(),/规则|孔|固定板/);
  }
  assert.throws(()=>fixture().read({}),/现装/);
});

test("已装规则只读，原图对比仅生成替换建议，保护手动位置和其他零件",()=>{
  const {d,mount}=fixture();
  const p={id,kind:"accessory",name:"防雨顶",category:"",unit:"件",specification:"",code:outfitCodes.weld,modelCode:outfitCodes.weld,
    selectable:true,meshUrl:"mesh",version:1,fitting:{rules:{}},targets:[d.model]};
  const info={cabinetIndex:{[d.model]:{active:true,parent:"AE"}}};
  const original={id,code:p.code,kind:p.kind,version:1,perUnit:1,note:"保留"};
  d.parts=[original,{id:"other",code:"other"}];
  const entry=()=>cabinetEntries([p],info,d,undefined,"accessory",undefined,mount)[0];
  const previous=entry();
  assert.equal(previous.roofMode,"compare");
  const {parts}=fittedRoofChange(d,previous);
  assert.equal(d.parts[0].cabinetMount,undefined);
  assert.deepEqual(parts,[{...original,cabinetMount:mount},d.parts[1]]);
  d.parts=parts;
  assert.equal(entry().roofMode,"fitted");
  assert.deepEqual(fittedRoofChange(d,entry()),{});
  assert.throws(()=>fittedRoofChange(d,previous),/已变化/);
  d.parts[0]={...original,placement:{x:1}};
  assert.equal(entry().roofMode,undefined);
  assert.throws(()=>fittedRoofChange(d,previous),/已变化/);
});
