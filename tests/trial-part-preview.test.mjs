import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

const hooks=registerHooks({resolve(name,context,next) {
  const local=context.parentURL?.includes("/arc-segmented-control/src/") && /^\.\/[\w-]+$/.test(name);
  return next(local ? name+".ts" : name,context);
}});
const {trialKind,trialPartPreview,trialPartCover,trialDefault,trialPlate,validTrialSize} =
  await import("../arc-segmented-control/src/trial-part-preview.ts");
hooks.deregister();

const record=(id,code,previewKind)=>({previewKind,id:"accessory-model-"+id,kind:"accessory",version:1,code,modelCode:code,
  price:"56.00",costRule:{rule:17},facePrices:[{sale:"110.00"}],imageUrl:"/image",meshUrl:"/mesh"});
const plate=record(19,"JN-ATT-002","plate"), jk=record(37,"JN-ATT-024","jk");
const hinge=record(106355407,"AE04.600.800.03","post03"), lock=record(264447082,"AE04.600.800.03.01","post0301");
const source={key:"204e08575cf662d97e616f5d626e0e93057eeee4b7d9a69b168a69290a63cef7",
  dimensions:{width:334,depth:275,height:2},parts:[{id:"source",name:"原始 STEP",volume:1}]};

// Small synthetic shapes. No production mesh or pricing database is needed.
function postSource(right=false) {
  const sign=right?-1:1, prefix=right?"post-0301-":"post-03-";
  function box(n,a,b,c,x,y,z) {
    return {id:prefix+n,volume:(x-a)*(y-b)*(z-c),
      vertices:[a,x].flatMap(u=>[b,y].flatMap(v=>[c,z].map(w=>[sign*u,v,w]))),
      triangles:[[0,1,3],[0,3,2],[4,6,7],[4,7,5],[0,4,5],[0,5,1],[2,3,7],[2,7,6],[0,2,6],[0,6,4],[1,5,7],[1,7,3]]};
  }
  return {key:right?"d2488d7a9f4a4e7a20c324b21ae73ee613fd4ca7b481639399fe8e45d87e0830":
    "c2591086b3fa83392aa6918e977527ef37da6ecc0818f35c396664a2c3597375",
    dimensions:{width:45,depth:740,height:30},parts:[box(1,0,0,0,2,740,30),
      box(2,2,0,0,43,740,2),box(3,43,10,0,45,730,16)]};
}
const at=(part,x,y,z)=>part.vertices.some(([u,v,w])=>Math.hypot(u-x,v-y,w-z)<.001);
// Test the cut itself, not just the displayed slot count or a bounding box.
function metal(part,x,y) {
  return part.triangles.some(indices=>{
    const points=indices.map(i=>part.vertices[i]);
    if(points.some(p=>p[2]!==0))return false;
    const signs=points.map(([u,v],i)=>{
      const [a,b]=points[(i+1)%3];
      return (x-u)*(b-v)-(y-v)*(a-u);
    });
    return signs.some(n=>Math.abs(n)>1e-7) && (signs.every(n=>n>=-1e-7)||signs.every(n=>n<=1e-7));
  });
}

test("V1 identity and immutable mesh checks isolate JK and later or shared assets",()=>{
  assert.equal(trialKind(plate),"plate");
  for(const row of [jk,{...plate,id:jk.id},{...plate,code:jk.code},{...plate,modelCode:jk.code},
      {...plate,kind:"auxiliary"},{...plate,version:2},{...plate,customModel:true},
      {...plate,supplySource:"incoming"},{...plate,previewKind:"jk"},{...plate,previewKind:undefined}]) {
    assert.equal(trialKind(row),undefined);
    assert.equal(trialPartPreview(source,row),source);
    assert.equal(trialPartCover(row),undefined);
  }
  for(const altered of [{...source,key:"new"},{...source,parts:[{id:"other"}]},{...source,parts:[]}])
    assert.equal(trialPartPreview(altered,plate),altered);
  for(const [mesh,user] of [[postSource(),lock],[postSource(true),hinge],[postSource(),{...hinge,customModel:true}],
      [{...postSource(),key:"unknown"},hinge],[postSource(),{...hinge,version:2}],
      [postSource(),{...hinge,previewKind:undefined}],[postSource(true),{...lock,previewKind:"post03"}]])
    assert.equal(trialPartPreview(mesh,user),mesh);
});

test("R5 hinge web has six real 9.8 × 4.8 slots and a shifted return, lock web stays intact",()=>{
  const a=postSource(), b=postSource(true), before=structuredClone([a,b,hinge,lock]);
  const left=trialPartPreview(a,hinge), right=trialPartPreview(b,lock);
  assert.deepEqual(left.dimensions,{width:50,depth:740,height:44});
  assert.deepEqual(right.dimensions,{width:45,depth:740,height:44});
  assert.equal(left.trialView,"top");
  assert.equal(right.trialView,"top");
  assert.equal(left.parts[0],a.parts[0]);
  assert.equal(right.parts[1],b.parts[1]);
  const web=left.parts[1];
  assert.deepEqual(web.bounds,[[2,0,0],[48,740,2]]);
  assert.deepEqual(left.parts[2].bounds,[[48,10,-14],[50,730,2]]);
  assert.deepEqual(right.parts[2].bounds,[[-45,10,-14],[-43,730,2]]);
  assert.ok(web.valid && web.volume>67000 && web.volume<68000);
  for(const z of [54.5,370,685.5]) {
    assert.equal(metal(web,38,z),true);
    for(const y of [z-8.75,z+8.75]) {
      assert.equal(metal(web,38,y),false);
      assert.equal(metal(web,33,y),true);
      assert.ok(at(web,33.1,y,0) && at(web,42.9,y,2) && at(web,35.5,y+2.4,0));
    }
  }
  assert.equal(trialPartPreview(left,hinge),left);
  assert.deepEqual([a,b,hinge,lock],before);
});

test("AE03 plate uses cabinet dimensions, M8 cut geometry and two 15 mm bends only above 800",()=>{
  const before=structuredClone([source,plate]);
  assert.deepEqual(trialDefault,{width:600,height:800});
  for(const [w,h,n,depth] of [[380,300,4,2.5],[599,800,4,2.5],[600,800,6,2.5],
      [600,801,6,15],[600,1000,6,15],[1000,700,6,2.5],[1200,1200,6,15]]) {
    const size={width:w,height:h}, plan=trialPlate(size);
    assert.equal(plan.slots,n);
    assert.equal(plan.folded,depth===15);
    assert.equal(plan.thickness,2.5);
    const mesh=trialPartPreview(source,plate,w===600&&h===800?undefined:size);
    const W=w-55,H=h-35;
    assert.deepEqual(mesh.dimensions,{width:W,depth:H,height:depth});
    assert.equal(mesh.parts.length,1);
    assert.equal(mesh.trialView,undefined);
    const part=mesh.parts[0];
    assert.deepEqual(part.bounds,[[0,0,0],[W,H,depth]]);
    assert.ok(part.valid && part.volume>W*H*2.3);
    assert.equal(part.thickness,2.5);
    for(const x of [22.5,W-22.5,...(n===6?[W/2]:[])]) {
      for(const y of [0,H]) {
        const sign=y===0?1:-1;
        assert.ok(at(part,x-5,y,0) && at(part,x+5,y+sign*12.5,0) && at(part,x,y+sign*17.5,0));
        assert.equal(metal(part,x,y+sign*12),false);
        assert.equal(metal(part,x,y+sign*18),true);
      }
    }
    assert.equal(metal(part,W/2,5),n===4);
    if(depth===15) {
      const c=plan.model==="AE-101"?12.5:10;
      for(const x of [0,2.5,W-2.5,W])assert.ok(at(part,x,c,15)&&at(part,x,H-c,15));
    }
  }
  assert.deepEqual([source,plate],before);
});

test("covers use the drawing role and the same size limits without fetching private meshes",()=>{
  const cover=row=>decodeURIComponent(trialPartCover({...row,meshUrl:null}));
  assert.match(cover(plate),/^data:image\/svg\+xml/);
  assert.doesNotMatch(cover(hinge),/<circle/);
  assert.match(cover(lock),/<circle cx="13.85" cy="411" r="8"/);
  assert.notEqual(trialPartCover(plate),trialPartCover(plate,{width:380,height:300}));
  assert.equal(trialPartCover({...hinge,meshUrl:null,imageUrl:null}),undefined);
  for(const input of [249,1201,NaN,Infinity]) {
    const size={width:input,height:800};
    assert.equal(validTrialSize(size),false);
    assert.deepEqual(trialPlate(size),trialPlate());
  }
});
