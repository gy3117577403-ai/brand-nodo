import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {test} from "node:test";
import {Box3,Raycaster,Vector3} from "three";

const hook=registerHooks({resolve(name,ctx,next){
  return next(ctx.parentURL?.includes("/arc-segmented-control/src/")&&/^\.\/[\w-]+$/.test(name)?name+".ts":name,ctx);
}});
const {enclosure,disposeTree}=await import("../arc-segmented-control/src/fitting-geometry.ts");
const {initialRule,panelSize}=await import("../arc-segmented-control/src/fitting-layout.ts");
const {planAssembly}=await import("../arc-segmented-control/src/assembly-layout.ts");
const {defaults}=await import("../arc-segmented-control/src/panel-layout.ts");
const {braceVariants,braceStandard}=await import("../arc-segmented-control/src/door-brace.ts");
const {createClearance}=await import("../arc-segmented-control/src/lock-clearance.ts");
const {defaultMotion,advance,goalPose,closed}=await import("../arc-segmented-control/src/lock-motion.ts");
const {default:profile}=await import("../arc-segmented-control/src/ae-linkage.json",{with:{type:"json"}});
hook.deregister();

function spec(r,hinge,seam=66){
  const dual=!hinge;
  const brace={inset:31,seam,end:30};
  const config={...defaults,brace,braceVariant:r.code,braceRevision:1};
  return {model:dual?"AE-202":"AE-101",hinge,width:dual?1000:600,height:1000,depth:300,gauge:2,
    structure:{gauge:{mount:2.5,door:2},panel:{top:1.5,bottom:1.5},config:{panels:config},earth:[62,30],studs:[],
      wrap:1.5,width:(dual?1000:600)-55,height:965,origin:[27.5,17.5],
      doorBraceRule:braceStandard,doorStripRule:profile.doorStripRule,panels:{config,brace,holes:[]}}};
}
const close=(x,y)=>assert.ok(Math.abs(x-y)<.001,x+" != "+y);

test("940 stamped and folded rails have separate hole patterns and remain on their own moving door",()=>{
  for(const r of braceVariants)for(const hand of ["left","right",""]){
    const s=spec(r,hand),size=panelSize(s),panels=s.structure.panels;
    const faces=hand?["door"]:["door","door_right"];
    panels.strips={start:24,length:size.width-31-66-2+16,count:1,first:30,seat:2+r.depth,
      points:faces.map(face=>({face,z:size.height/2}))};
    const {base,doors}=enclosure(s,undefined,true,true,true);
    try{
      base.updateMatrixWorld(true);
      for(const door of Object.values(doors)){
        const members=[];let strip;
        door.traverse(o=>{
          if(o.name===r.code)members.push(o);
          if(o.userData.assembly?.startsWith("structure/door/strip#"))strip=o;
        });
        assert.equal(members.length,2);
        assert.ok(strip);
        const steel=[];
        strip.traverse(o=>{if(o.isMesh)steel.push(o);});
        const stripBase=new Box3().setFromObject(steel[0],true).min.y;
        close(stripBase,2+r.depth);
        for(const [i,rail] of members.entries()){
          assert.ok(rail.userData.assembly.startsWith("structure/door/brace#"));
          const box=new Box3().setFromObject(rail,true);
          close(box.max.x-box.min.x,r.width);close(box.max.y,stripBase);
          close(box.min.y,2);close(box.min.z,30);close(box.max.z,970);
          const point=rail.localToWorld(new Vector3(r.frontX,0,0));
          const axis=i?size.width-67:32;
          close(point.x,door.userData.hand==="left"?axis+2.5:s.width-axis-2.5);
          const hit=(front,x,z)=>{
            const mesh=rail.children[front?2:0];
            const from=rail.localToWorld(new Vector3(x,front?r.depth+1:-1,z));
            return new Raycaster(from,new Vector3(0,front?-1:1,0)).intersectObject(mesh,false).length>0;
          };
          const c=r.profile==="C",n=c?35:37;
          for(let j=0;j<n;j++){
            const z=(c?45:20)+j*25;
            assert.equal(hit(true,r.frontX,z+1.6),false,[r.profile,hand,i,j,z].join(","));
            assert.equal(hit(true,r.frontX,z+1.8),true);
          }
          for(const z of c?[28,912]:[12,928])assert.equal(hit(true,r.frontX,z),false);
          for(const z of c?[6.5,933.5]:[16,470,924])assert.equal(hit(false,r.backX,z),false);
          assert.equal(hit(false,r.backX,490),true);
          assert.equal(hit(true,r.frontX,8),!c);
        }
        const before=members[0].getWorldPosition(new Vector3());
        door.parent.rotation.z=.6;
        assert.ok(members[0].getWorldPosition(new Vector3()).distanceTo(before)>5);
      }
    }finally{disposeTree(base);}
  }
});

test("a draft switching between 940 profiles and adjustable rails replaces the archived pair exactly once",()=>{
  const [c,z]=braceVariants,s=spec(c,"left");
  const panels=s.structure.panels;
  const archive={dimensions:{width:s.width,height:s.height,depth:s.depth},doorHinge:"left",
    parameters:{structureMachining:{brace:{...panels.brace,variant:z.code}}},
    parts:["brace_left","brace_right"].map(id=>({id,group:"door",vertices:[[0,0,0],[1,0,0],[0,1,0]],triangles:[[0,1,2]]}))};
  for(const [choice,disabled] of [[c.code,false],[z.code,false],[undefined,false],[z.code,true]]){
    panels.config.braceVariant=choice;
    panels.config.braceDisabled=disabled;
    const {base,doors}=enclosure(s,archive,true,true,true);
    try{
      const parts=[];
      doors.left.traverse(o=>{if(o.userData.assembly?.startsWith("structure/door/brace#"))parts.push(o);});
      assert.equal(parts.length,disabled?0:2);
      if(!disabled)assert.ok(parts.every(p=>choice===z.code?p.isMesh:p.isGroup&&p.name===(choice??"")));
    }finally{disposeTree(base);}
  }
});

test("MS821 clears both profiles, MS813 detects the Z foot and clears it after a manual adjustment",()=>{
  const item=(code,modelCode="AE-PUR-"+code,size=null)=>({id:code,version:1,code,modelCode,meshUrl:"test",name:code,
    fitting:{template:size?"lock":"panel",revision:0,size,rules:size?{"AE-101":initialRule("lock","AE-101",modelCode)}:{}}});
  const small=item("30102000002","JN-MS813-ZINC",[31,35,35]);
  const large=item("30104000002","JN-MS821-PLASTIC",[28,117,28]);
  for(const r of braceVariants)for(const hand of ["left","right"])for(const lock of [small,large]){
    const s=spec(r,hand,lock===small?31:66);
    const params={model:s.model,width:s.width,height:s.height,depth:s.depth,thickness:1.5,hinge:hand};
    const items=lock===small?[small]:[large,item("30199000155"),item("30199000156")],n=lock===small?2:1;
    const rows=items.map(m=>({...m,measure:"piece",perUnit:n,quantity:n,depth:0,modelVersion:1}));
    const {mounts}=planAssembly({spec:params,units:1,rows,lockBraceRule:profile.lockBraceRule},items,[],false,2,profile.defaults);
    assert.equal(mounts.length,lock===small?2:3);
    if(lock===small&&r.profile==="Z"){
      assert.match(createClearance(s,mounts,defaultMotion).at(closed).label,/加强件/);
      s.structure.panels.brace.seam=74;
    }
    const scan=createClearance(s,mounts,defaultMotion);
    let pose=closed;
    for(const goal of [goalPose(s,true,false,{left:90,right:90}),closed]){
      for(const next of advance(pose,goal,Infinity)){
        assert.equal(scan.sweep(pose,next),undefined);
        pose=next;
      }
    }
  }
});
