import {test} from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {structureItems,structureSlot,braceId,doorId,cadTarget,tubeId,fixingId}=await import("../arc-segmented-control/src/assembly-structure.ts");
const {assemblyTree}=await import("../arc-segmented-control/src/assembly-list-tree.ts");
const {braceStandard,doorBraces}=await import("../arc-segmented-control/src/door-brace.ts");
const {enclosure,disposeTree,accessory}=await import("../arc-segmented-control/src/fitting-geometry.ts");
const {jointGeometry}=await import("../arc-segmented-control/src/hinge-geometry.ts");
const {selectionPass}=await import("../arc-segmented-control/src/assembly-highlight.ts");
const {automaticChild,restoreStock,stockRecovery}=await import("../arc-segmented-control/src/assembly-relations.ts");
hook.deregister();

test("a withdrawn stock slot can only restore its own current model, never an unmatched alternative",()=>{
  const hinge={id:"a",code:"30209000001",version:1,selectable:true};
  const s={rows:[],stockChoices:[{...hinge,modelVersion:1,perUnit:3}]};
  const d={parts:[],assemblyOptions:{actions:[{type:"remove",id:"a"},{type:"remove",id:"b"}]}};
  assert.equal(stockRecovery(s,d,hinge).quantity,3);
  assert.deepEqual(restoreStock(s,d,hinge).assemblyOptions.actions,[{type:"remove",id:"b"}]);
  for(const other of [{id:"b"},{code:"other"},{version:2},{selectable:false}])
    assert.equal(stockRecovery(s,d,{...hinge,...other}),undefined);
  assert.equal(stockRecovery({...s,rows:[hinge]},d,hinge),undefined);
  assert.equal(stockRecovery(s,{parts:[]},hinge),undefined);
  assert.equal(automaticChild({source:"关联"}),true);
  assert.equal(automaticChild({source:"选配",mountLink:{instances:[]}}),false);
  assert.equal(automaticChild({source:"选配",lockFollower:true}),true);
});

function sample(model,hinge,manual=false){
  const dual=model==="AE-202",width=dual?1000:600;
  const spec={width,depth:250,height:800,model,hinge,gauge:2};
  const pos=manual?{inset:30,end:32}:{inset:31,end:30};
  const panels={brace:doorBraces(800,dual,braceStandard,pos),config:{brace:pos,lock:{kind:"stock"},vents:[],...(manual?{braceRevision:1}:{})}};
  const structurePlan={width:width-55,height:765,wrap:1.5,panel:{top:1.5,bottom:1.5},config:{},gauge:{mount:2.5,door:2},
    studs:[50,width-50,width/2].flatMap(x=>[[x,27.5],[x,772.5]]),earth:[62,30],panels,doorBraceRule:braceStandard};
  return {spec,structurePlan,hingePlan:{},rows:[]};
}
function bounds(base,id){
  const pass=selectionPass();
  try{return pass.collect({ids:[id]},base,[],new Map(),[],()=>false).clone();}
  finally{pass.dispose();}
}
for(const [model,hand] of [["AE-101","left"],["AE-101","right"],["AE-202","left"]]){
  test(model+" "+hand+" disabling braces removes geometry and selection targets together",()=>{
    const s=sample(model,hand,true);
    const p=s.structurePlan.panels;
    p.config.braceDisabled=true;
    p.brace={...p.brace,perUnit:0,count:0,first:null};
    assert.equal(structureItems(s).some(r=>r.id===braceId),false);
    const {base}=enclosure({...s.spec,structure:s.structurePlan},undefined,true,true,true);
    base.updateMatrixWorld(true);
    assert.ok(bounds(base,braceId).isEmpty());
    assert.ok(!bounds(base,doorId).isEmpty());
    disposeTree(base);
  });
  test(model+" "+hand+" every listed structure has a visible target; taking over a pair adds no parts",()=>{
    const dual=model==="AE-202";
    for(const manual of [false,true,false]){
      const s=sample(model,hand,manual),copy=structuredClone(s),rows=structureItems(s);
      const {ordered}=assemblyTree(rows.map(structure=>({structure,parts:[]})));
      assert.equal(rows.length,8);
      assert.equal(ordered[0].entry.structure.id,doorId);
      assert.equal(ordered[1].entry.structure.id,braceId);
      assert.deepEqual(ordered[1].branches,[false]);
      assert.equal(rows[1].count,dual?4:2);
      assert.equal(rows[1].source,manual?"自选":"标配");
      const {base}=enclosure({...s.spec,structure:s.structurePlan},undefined,true,true,true);
      base.updateMatrixWorld(true);
      for(const row of rows){
        assert.ok(!bounds(base,row.id).isEmpty(),row.name);
        if(!row.positions)continue;
        assert.equal(row.positions.length,row.count);
        for(let i=0;i<row.count;i++){
          const box=bounds(base,structureSlot(row.id,i));
          assert.ok(!box.isEmpty(),row.name+i);
          if(row.id===braceId){
            const xs=manual?[32.5,432.5,567.5,967.5]:[33.5,431.5,568.5,966.5];
            const x=dual?xs[i]:hand==="left"===(!i)?xs[0]:600-xs[0];
            assert.ok(Math.abs((box.min.x+box.max.x)/2-x)<.01);
            assert.ok(Math.abs(box.max.z-box.min.z-(manual?736:740))<.01);
          }
        }
      }
      assert.deepEqual(s,copy);
      disposeTree(base);
    }
  });
}
test("archived mirrored parts retain their physical positions",()=>{
  assert.deepEqual(["brace_left","brace_right","brace_right_right","brace_left_right"].map(k=>cadTarget(k,true,false)),
    [0,1,2,3].map(i=>structureSlot(braceId,i)));
  assert.equal(cadTarget("brace_left",false,true),structureSlot(braceId,0));
  assert.equal(cadTarget("stud_0",false,true),"structure/stud#2");
  // A hand change mirrors the mounting wall but preserves front/rear order.
  for(const right of [false,true]){
    assert.equal(cadTarget("earth_0",false,right),"structure/earth#0");
    assert.equal(cadTarget("earth_1",false,right),"structure/earth#1");
  }
});
test("welded tubes and box fixing groups are selectable once, below their actual owners",()=>{
  const s=sample("AE-101","left");
  const hinge={hardware:"hinge",id:"joint/0",hand:"left",material:{id:"joint"},y:50,x:9.05,tubeLength:21.2};
  const box={id:"box/0",index:0,material:{id:"box",name:"A4"},fastening:{mode:"weld",count:2,dx:128,dy:0}};
  const mounts=[hinge,{...hinge,id:"joint/1",y:750,tubeLength:25},box];
  const rows=structureItems(s,mounts);
  const owners=["box","joint"].map(id=>({row:{id},parts:[]}));
  const entries=rows.map(structure=>({structure,parts:[]}));
  const {parents}=assemblyTree([...entries,...owners]);
  const spec={...s.spec,structure:s.structurePlan};
  const {base,doors}=enclosure(spec,undefined,true,true,true);
  jointGeometry(base,doors,spec,mounts.slice(0,2),false);
  base.add(accessory({parts:[]},box,spec));
  base.updateMatrixWorld(true);
  for(const [i,id,n]of [[0,fixingId(box),2],[1,tubeId,1]]){
    const row=entries.find(e=>e.structure.id===id);
    assert.equal(parents.get(row),owners[i]);
    assert.equal(row.structure.count,n);
    for(let k=0;k<n;k++)assert.ok(!bounds(base,structureSlot(id,k)).isEmpty());
    assert.ok(bounds(base,structureSlot(id,n)).isEmpty());
  }
  assert.ok(!structureItems(s,[{...box,fastening:{mode:"locate"}}]).some(e=>e.id===fixingId(box)));
  disposeTree(base);
});
