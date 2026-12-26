import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {test} from "node:test";
import {Raycaster,Vector3} from "three";

const hook=registerHooks({resolve(name,context,next){
  return next(context.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,context);
}});
const {planAssembly}=await import("../arc-segmented-control/src/assembly-layout.ts");
const {cutBody}=await import("../arc-segmented-control/src/body-cuts.ts");
const {enclosure,disposeTree}=await import("../arc-segmented-control/src/fitting-geometry.ts");
hook.deregister();

const spec={width:600,height:800,depth:250,model:"AE-101",hinge:"left",thickness:1.5};
const bore=(id,x,y=135,s=spec,face="top",diameter=13.5)=>({
  id,face,type:"circle",u:(s.hinge==="right"?s.width-x:x)-1.5,v:s.depth-1.6-y,anchor:"left",anchorV:"bottom",diameter
});
const rings=[bore("H8002",50),bore("H8003",550)];
const manual=bore("H8001",300);

function archive(automatic,manualHoles=[],s=spec){
  const {width,height,depth}=s,holes=[...manualHoles,...automatic];
  // Indexed CAD skins, cut once as they would be in a saved revision.
  const parts=["top","bottom"].map(id=>{
    const z=id==="top"?height:1.5;
    const vertices=[z-1.5,z].flatMap(h=>[[1.5,22,h],[width-1.5,22,h],[width-1.5,depth-1.6,h],[1.5,depth-1.6,h]]);
    const triangles=[[0,2,1],[0,3,2],[4,5,6],[4,6,7]];
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      triangles.push([i,j,j+4],[i,j+4,i+4]);
    }
    const plate=cutBody({id,thickness:1.5,vertices,triangles},{...s,frameGauge:1.5,bodyCuts:holes});
    return {...plate,holes:holes.filter(h=>h.face===id).map(h=>({...h,cutStatus:"through"}))};
  });
  if(s.model==="AE-202")parts.push({id:"door_right"});
  return {dimensions:{width,height,depth},doorHinge:s.hinge,parts,parameters:{holes,fixingHoleIds:automatic.map(h=>h.id)}};
}

function bores(cabinet,holes,manualHoles,sites=[rings[0],manual,rings[1]],s=spec){
  const sheet={spec:s,rows:[],fixingPlan:holes.length?{stations:[],holes}:undefined};
  const plan=planAssembly(sheet,[],[],false,undefined,undefined,undefined,manualHoles);
  const {base}=enclosure(plan.spec,cabinet,true,true,true,!!manualHoles);
  try{
    base.updateMatrixWorld();
    const skins=[];
    base.traverseVisible(o=>{if(o.isMesh&&o.userData.surface)skins.push(o);});
    return sites.map(({face,u,v})=>{
      const skin=skins.filter(o=>o.userData.surface===face);
      assert.equal(skin.length,1);
      const x=s.hinge==="right"?s.width-u-1.5:u+1.5,top=face==="top";
      const point=new Vector3(x,s.depth-1.6-v,top?s.height+10:-10);
      const ray=new Raycaster(point,new Vector3(0,0,top?-1:1),0,15);
      return !ray.intersectObjects(skin,false).length;
    });
  }finally{disposeTree(base);}
}

test("M12 · adding and removing rings twice restores the blank top",()=>{
  for(const mesh of [undefined,archive([])]){
    for(let i=0;i<2;i++){
      assert.deepEqual(bores(mesh,rings,[]),[true,false,true]);
      assert.deepEqual(bores(mesh,[],[]),[false,false,false]);
    }
  }
});

test("M12 · a revision drops both archived lifting holes but keeps a same-diameter manual bore",()=>{
  const cabinet=archive(rings,[manual]),snapshot=structuredClone(cabinet);
  assert.deepEqual(bores(cabinet,[],[manual]),[false,true,false]);
  assert.deepEqual(bores(cabinet,rings,[manual]),[true,true,true]);
  assert.deepEqual(bores(cabinet,rings,undefined),[true,true,true]);
  assert.deepEqual(cabinet,snapshot);
});

test("M12 · installing and removing rings around an archived manual bore",()=>{
  const cabinet=archive([],[manual]);
  assert.deepEqual(bores(cabinet,rings,[manual]),[true,true,true]);
  assert.deepEqual(bores(cabinet,[],[manual]),[false,true,false]);
});

test("M12 · keep a reused manual bore and a neighboring option when auto IDs are renumbered",()=>{
  const reused=bore("H8001",50),other=bore("H8004",300);
  const cabinet=archive([rings[1],other],[reused]);
  const retained={...other,id:rings[1].id};
  for(const mesh of [undefined,cabinet])
    assert.deepEqual(bores(mesh,[retained],[reused]),[true,true,false]);
});

test("M12 · an edge cut that requires CAD cannot bring removed lifting holes back",()=>{
  const cabinet=archive(rings,[manual]);
  const edge={...manual,id:"H33",u:2,v:55,diameter:8};
  assert.deepEqual(bores(cabinet,[],[manual,edge]),[false,true,false]);
});

test("Removing a bottom entry and its bolt pattern does not fill an unrelated manual cut",()=>{
  const saved=bore("H6001",110,130,spec,"bottom",10);
  const opening={...bore("H6002",300,130,spec,"bottom"),type:"rectangle",width:150,height:70};
  const bolt=bore("H6003",390,130,spec,"bottom",6);
  const cabinet=archive([opening,bolt],[saved]);
  assert.deepEqual(bores(cabinet,[],[saved],[saved,opening,bolt]),[true,false,false]);
});

test("AE-202 · all four M12 holes disappear at the 500 mm depth threshold",()=>{
  const dual={...spec,model:"AE-202",hinge:"both",width:1000,depth:500};
  const cuts=[50,450].flatMap(y=>[50,950].map(x=>[x,y])).map(([x,y],i)=>bore("H"+(8001+i),x,y,dual));
  const cabinet=archive(cuts,[],dual);
  assert.deepEqual(bores(cabinet,cuts,undefined,cuts,dual),[true,true,true,true]);
  assert.deepEqual(bores(cabinet,[],[],cuts,dual),[false,false,false,false]);
  assert.deepEqual(bores(cabinet,cuts,[],cuts,dual),[true,true,true,true]);
});

test("Removing either the plinth or rain roof preserves the other panel's four bores",()=>{
  const right={...spec,hinge:"right",depth:300};
  const four=(face,first,px,py,diameter)=>[0,1,2,3].map(i=>
    bore("H"+(first+i),300+(i%2?1:-1)*px/2,160+(i<2?-1:1)*py/2,right,face,diameter));
  const lower=four("bottom",8001,478,206.6,9),upper=four("top",8005,559,170,7);
  const sites=[...lower,...upper],cabinet=archive(sites,[],right);
  assert.deepEqual(bores(cabinet,sites,undefined,sites,right),sites.map(()=>true));
  for(const kept of [lower,upper,[]])
    assert.deepEqual(bores(cabinet,kept,[],sites,right),sites.map(h=>kept.includes(h)));
});
