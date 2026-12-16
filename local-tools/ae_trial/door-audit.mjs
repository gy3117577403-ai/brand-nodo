// Articulated 3D check in addition to the plan's analytic sweep. Intersect each
// moving mesh's local bounding box against the actual rotating inner-leaf frame.
import * as T from "three";
import {controls} from "./scene.mjs";

const round=x=>Math.round(x*1e4)/1e4;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function auditDoors(row,scene){
  const {rig,pose,plan,review,faults,pieces}=scene,s=plan.spec;
  const sheet=row.plan,work=sheet.structurePlan.controls,inner=sheet.fixingPlan?.innerDoor;
  const cfg=work.config,front=controls.plan(s,cfg,sheet,[],plan.mounts);
  const active=!!inner?.complete&&inner.fits;
  const seq=work.sequence;
  const pass=!row.warnings.length;
  if(!same(front.sequence??null,seq??null))faults.push("前后台开角不一致");
  if(!same(front.marks,work.marks)||!same(front.pilots,work.pilots))faults.push("固定点不同步");
  if(pass&&front.issues.length)faults.push(...front.issues);
  if(pass&&active&&(!seq||seq.minimum==null||review.swing?.limit!==90))faults.push("内门不可开满");
  const first=cfg.leaves[0],hands=work.leaves.map(z=>z.hand);
  const open={left:review.end.left,right:review.end.right,release:1};
  const stop=Math.max(open.left,open.right);
  const checks={outer:stop,minimum:seq?.minimum,inner:0,poses:0,meshChecks:0,
    fit:first.sensor?first.fit||"jp":"off",low:!!first.low,locked:!!(first.pinSwitch||first.pinStop),
    sense:first.sensor?first.sense:null,press:first.sensor?first.press+(first.pad??0):null,
    fixed:work.pilots??[],recess:inner?.config.recess,direction:inner?.config.hand,
    released:[],lights:[],guide:[],result:pass?"联动正常":"拦截"};
  const arm=rig.root.getObjectByName(hands[0]+"-arm");
  const hinge=rig.root.getObjectByName(hands[0]+"-slider");
  const button=rig.root.getObjectByName(hands[0]+"-plunger");
  const bulb=rig.root.getObjectByProperty("isSpotLight",true);
  const guide=rig.root.getObjectByName("guided-transfer");
  const orig=pieces.find(p=>p.m.inner?.kind==="leaf");
  scene.close();
  if(first.stop){
    const beam=arm.children[0].children[0];
    beam.geometry.computeBoundingBox();
    const dim=beam.geometry.boundingBox.getSize(new T.Vector3());
    if(Math.abs(dim.x-150)>.01||Math.abs(dim.y-18)>.01)faults.push("长槽臂原尺寸丢失");
    checks.arm=dim.toArray().map(round);
  }
  if(first.sensor&&(!button||!button.children.length))faults.push("开关推杆缺失");
  if(checks.fit==="side"||checks.fit==="bridge"){
    if(!guide||work.marks.some(m=>m.owner.includes("开关")))faults.push("后置开关定位错误");
  }
  // Save the actual centered sheet frame. Children include separate posts and
  // isolated markers, which must not enlarge the moving panel.
  const rigMeshes=[];
  rig.root.traverseVisible(o=>{
    if(o.isMesh&&!o.material.transparent&&o.name!=="trial-point"){
      o.geometry.computeBoundingBox();rigMeshes.push(o);
    }
  });
  if(row.survey&&active)for(const part of pieces)if(part.m.profile==="box"){
    part.obj.traverseVisible(o=>{
      if(!o.isMesh||o.material.transparent)return;
      o.geometry.computeBoundingBox();rigMeshes.push(o);
    });
  }
  const start=rigMeshes.map(o=>o.matrixWorld.clone());
  const local=new T.Matrix4(),relative=new T.Matrix4(),v=new T.Box3();
  const board=active?orig.m.inner.bounds:null;
  const plate=active?new T.Box3(new T.Vector3(...board.slice(0,3)),new T.Vector3(...board.slice(3))):null;
  const rest=active?orig.obj.matrixWorld.clone():null;
  let closest=Infinity,firstHit="",min=Infinity,max=0;
  function probe(outer,inside,release=1){
    const q={left:Math.min(outer,open.left),right:Math.min(outer,open.right),inner:inside,release};
    pose(q);checks.poses++;
    if(hinge){
      const d=arm.position.distanceTo(hinge.position);
      min=Math.min(min,d);max=Math.max(max,d);
      if(pass&&(d<23.999||d>120.001))throw Error("限位槽越程 "+d);
    }
    if(button&&pass){
      const reading=controls.contact(s,first,q[hands[0]]);
      if(Math.abs(-button.position.x-reading.depth)>.001)throw Error("触头位置异常");
      if(guide&&Math.abs(guide.position.y-(s.gauge-first.press+reading.depth))>.001)throw Error("导向触片未跟随推杆");
      if(!reading.pressed&&!checks.released.length)checks.released.push(outer);
    }
    if(active&&pass){
      if(Math.abs(Math.abs(orig.obj.rotation.z)-inside*Math.PI/180)>.00001)throw Error("内门转角不符");
      local.copy(rest).multiply(relative.copy(orig.obj.matrixWorld).invert());
      for(const m of rigMeshes){
        relative.multiplyMatrices(local,m.matrixWorld);
        v.copy(m.geometry.boundingBox).applyMatrix4(relative);
        let dist=Math.max(v.min.x-plate.max.x,plate.min.x-v.max.x,v.min.y-plate.max.y,plate.min.y-v.max.y,v.min.z-plate.max.z,plate.min.z-v.max.z);
        if(dist<3){
          // A projection near a corner can overlap in one frame only.
          const a=m.geometry.boundingBox;
          v.copy(plate).applyMatrix4(relative.invert());
          dist=Math.max(dist,v.min.x-a.max.x,a.min.x-v.max.x,v.min.y-a.max.y,a.min.y-v.max.y,v.min.z-a.max.z,a.min.z-v.max.z);
        }
        closest=Math.min(closest,dist);checks.meshChecks++;
        if(dist<2.999&&!firstHit)firstHit="三维包络间隙不足 "+outer+"° / "+inside+"° "+m.parent.name+" "+round(dist);
      }
    }
  }
  function light(on){
    if(!bulb)return;
    checks.lights.push(bulb.intensity>0);
    if(pass&&on!==(bulb.intensity>0))throw Error("灯状态与门不一致");
  }
  if(pass){
    probe(0,0,0);light(!first.sensor);
    for(let i=0;i<=Math.ceil(stop*2);i++)probe(Math.min(i/2,stop),0);
    light(true);
    if(active){
      for(let i=1;i<=180;i++)probe(stop,i/2);
      light(true);
      checks.inner=90;
      for(let i=179;i>=0;i--)probe(stop,i/2);
      if(seq?.minimum!=null){
        for(let i=0;i<=180;i++)probe(seq.minimum,i/2);
        for(let i=179;i>=0;i--)probe(seq.minimum,i/2);
      }
    }
    if(hands.length===2){
      for(const h of hands){
        pose({left:0,right:0,release:1,[h]:open[h]});
        light(true);
      }
    }
    for(let i=Math.ceil(stop*2);i>=0;i--)probe(Math.min(i/2,stop),0);
    probe(0,0,0);light(!first.sensor);
    if(firstHit)faults.push(firstHit);
    if(closest<Infinity)checks.meshGap=round(closest);
    if(hinge)checks.guide=[round(min),round(max)];
    if(first.sensor&&!checks.released.length)faults.push("触头未释放");
    if(rigMeshes.some((o,i)=>!o.matrixWorld.equals(start[i])))faults.push("门控复位异常");
  }
  scene.opened={...open,inner:checks.inner};
  scene.close();
  return checks;
}
