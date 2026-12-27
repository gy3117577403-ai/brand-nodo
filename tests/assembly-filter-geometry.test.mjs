import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {test} from "node:test";
import {Box3,Raycaster,Vector3} from "three";

const hook=registerHooks({resolve(name,context,next){
  return next(context.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,context);
}});
const {changeFilter}=await import("../arc-segmented-control/src/cabinet-filters.ts");
const {getSpec}=await import("../arc-segmented-control/src/fitting-layout.ts");
const {disposeTree,enclosure}=await import("../arc-segmented-control/src/fitting-geometry.ts");
const {drawings,layout,ventPatch}=await import("../arc-segmented-control/src/panel-layout.ts");
const {coreDefault,padOf,structure}=await import("../arc-segmented-control/src/structure-layout.ts");
const {defaultLink}=await import("../arc-segmented-control/src/ae-linkage.ts");
hook.deregister();

function update(d,action){
  const {patch,error}=changeFilter(d,action);
  assert.equal(error,undefined);
  return {...d,...patch};
}
function inspect(d,check){
  const s=getSpec(d),panels=d.fixingSettings.structure.panels;
  const plan=structure(s,{...coreDefault,panels},{
    wrap:1.5,locked:[],panel:{top:1.5,bottom:1.5},slots:[{}],kits:[{perUnit:4},{perUnit:2}]
  },padOf(defaultLink),[],[]);
  const {holes,faults}=layout(s,panels,{spec:s,rows:[],units:1,lockPlan:[]});
  assert.deepEqual(faults,[]);
  const {base}=enclosure({...s,structure:{...plan,panels:{config:panels,holes}}},undefined,true,true,true);
  try{
    const items={},sides={};
    base.updateMatrixWorld(true);
    base.traverse(o=>{
      if(/^v\d+$/.test(o.userData.pick))items[o.userData.pick]=o;
      if(o.isMesh&&["left","right"].includes(o.userData.surface))sides[o.userData.surface]=o;
    });
    check({s,items,sides,holes});
  }finally{disposeTree(base);}
}

const draft={model:"AE-101",dimensions:{width:600,height:800,depth:250},sheetStock:{}};
test("9803 is outside and 1238 is inside the physical side, aligned to the five cuts",()=>{
  for(const doorHinge of ["left","right"]){
    const first=update({...draft,doorHinge},{type:"enable"});
    for(const swapped of [false,true]){
      const d=swapped?update(first,{type:"swap"}):first;
      inspect(d,({s,items,sides,holes})=>{
        assert.deepEqual(Object.keys(items).sort(),["v0","v1"]);
        assert.equal(holes.length,10);
        for(const i of [0,1]){
          const left=(i===0)!==swapped,group=items["v"+i];
          assert.equal(group.name,"9803 + 1238（示意）");
          const exterior=new Box3().setFromObject(group.getObjectByName("外侧 9803 过滤网（示意）"),true);
          const interior=new Box3().setFromObject(group.getObjectByName("内侧 1238 风机（示意）"),true);
          assert.ok(left?exterior.max.x<.001:exterior.min.x>s.width-.001);
          assert.ok(left?interior.min.x>=1.499:interior.max.x<=s.width-1.499);
          const z=i===0?s.height-141:141,y=114.525;
          for(const box of [exterior,interior]){
            const middle=box.getCenter(new Vector3());
            assert.ok(Math.abs(middle.y-y)<.001&&Math.abs(middle.z-z)<.001);
          }
          const wall=sides[left?"left":"right"];
          const hit=(dy,dz)=>new Raycaster(new Vector3(left?-10:s.width+10,y+dy,z+dz),new Vector3(left?1:-1,0,0))
            .intersectObject(wall,false).length>0;
          assert.equal(hit(0,0),false);
          const half=drawings.vents[2].pitch/2;
          for(const a of [-half,half])for(const b of [-half,half])assert.equal(hit(a,b),false);
          assert.equal(hit(half,0),true);
        }
      });
    }
  }
});
test("removing or replacing a marked pair clears its illustration and its cuts",()=>{
  const first=update({...draft,doorHinge:"right"},{type:"enable"});
  const remaining=update(first,{type:"delete",index:0});
  inspect(remaining,({items,holes})=>{
    assert.deepEqual(Object.keys(items),["v0"]);
    assert.equal(items.v0.name,"9803 + 1238（示意）");
    assert.equal(holes.length,5);
  });
  inspect(update(remaining,{type:"disable"}),({items,holes})=>{
    assert.deepEqual(items,{});
    assert.deepEqual(holes,[]);
  });
  const panels=remaining.fixingSettings.structure.panels;
  panels.vents=[ventPatch(panels.vents[0],{model:0,cut:false})];
  inspect(remaining,({items,holes})=>{
    assert.equal(items.v0.name,"");
    assert.deepEqual(holes,[]);
  });
});
