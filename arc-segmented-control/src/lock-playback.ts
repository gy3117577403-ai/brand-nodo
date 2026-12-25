import type { Hand, Mount, Spec } from "./fitting-layout";
import { doorLimit, type Angles } from "./hinge-layout";
import { kindOf, recommended } from "./lock-pattern";
import { advance, closed, goalPose, motionLabel, samePose, type Pose, type TrialMotion } from "./lock-motion";
import { createClearance, contactText, type Contact } from "./lock-clearance";

export type InnerDrive={
  key:string; hand:Hand; pivot:[number,number]; locked:boolean; limit:number; warning:string;
};
type Inputs={sequence?:boolean;spec:Spec;mounts:Mount[];angles?:Angles;open:boolean;released:boolean;trial:TrialMotion;
  innerDrive?:InnerDrive; innerOpen?:boolean};
export type Reading={phase:string;warning?:string;tip?:string;innerPhase?:string};

export function playback(report:(r:Reading)=>void) {
  let pose=closed,goal=closed,independent=false,hasLocks=false;
  let nested:InnerDrive|undefined,innerPose=closed,wantInner=false;
  let hit:Contact|undefined, probe:ReturnType<typeof createClearance>|undefined;
  let shape="",last="",tip="";
  function check(steps:Pose[]) {
    for(const stop of steps) {
      hit??=probe?.sweep(pose,stop);
      pose=stop;
    }
  }
  function update({spec,mounts,angles,open,released,trial,sequence,innerDrive,innerOpen}:Inputs,axis:{x:number;y:number}) {
    if(nested?.key!==innerDrive?.key)innerPose=closed;
    nested=innerDrive;
    wantInner=!!(nested&&open&&innerOpen);
    const next=goalPose(spec,open,released,angles);
    independent=!!angles&&!sequence;
    hasLocks=!!spec.structure?.panels?.config.lock.drive||mounts.some(m=>kindOf(m));
    const inspect=hasLocks||!!spec.structure?.panels?.config.vents.length||mounts.some(m=>!m.hardware);
    const key=inspect?JSON.stringify([spec,axis,trial,mounts.map(m=>[m.id,m.hand,m.x,m.y,m.rotation,m.direction?m.editionPose:undefined,
      m.h,m.w,m.size,m.direction,m.rule.side,m.sealDepth,m.lockFrame,
      m.material.fitting?.datum?.fit?[m.pose?.surface,m.pose?.at,m.pose?.rotation,m.material.fitting.datum.pin]:null,
      m.material.modelCode,m.interior?.bounds??m.inner?.bounds??m.crossbar?.bounds])]):"";
    if(!samePose(next,goal)){
      // A continuous drag emits many consecutive targets. Retain a brief strike
      // until the user reverses or starts a new movement.
      const carrying=independent && (next.left!==goal.left||next.right!==goal.right) && hit &&
        (next.left-goal.left)*(goal.left-hit.pose.left)>=0 &&
        (next.right-goal.right)*(goal.right-hit.pose.right)>=0;
      if(!carrying) hit=probe?.at(pose);
    }
    if(shape!==key) {
      shape=key;
      probe=inspect?createClearance(spec,mounts,trial,axis):undefined;
      tip="";
      hit=probe?.at(closed);
      // Re-evaluate an already open assembly after dragging or switching models.
      const previous=goalPose(spec,false,!!pose.release,pose);
      const end={...previous,release:pose.release};
      pose=closed;
      check(advance(closed,end,Infinity,independent));
      const lock=mounts.find(m=>kindOf(m)==="MS821"&&m.hand==="right");
      if(spec.model==="AE-202" && lock && lock.x<recommended(lock,spec).x)
        tip="可将锁边距调至 "+recommended(lock,spec).x+" mm 再试装";
    }
    goal=next;
    if(!hasLocks&&samePose(innerPose,closed))pose={...pose,release:next.release};
  }
  function tick(ms:number) {
    const before=innerPose;
    // Both doors use the same clock. Hold the outside door until the inside
    // leaf is seated and latched, even if the operator reverses mid-stroke.
    function moveInner(end:Pose){
      if(!nested?.locked)innerPose={...innerPose,release:end.release};
      for(const step of advance(innerPose,end,ms,true))innerPose=step;
    }
    if(!wantInner&&!samePose(innerPose,closed))moveInner(closed);
    const hold=!wantInner&&!samePose(innerPose,closed);
    const stops=hold?[]:advance(pose,goal,ms,independent||!hasLocks);
    check(stops);
    const phase=motionLabel(pose,hold?pose:goal);
    let innerGoal=closed,obstruction="";
    if(nested&&wantInner&&samePose(pose,goal)){
      if(pose[nested.hand]<doorLimit)obstruction="外门未开至 "+doorLimit+"°，内门保持关闭";
      else if(!hit){
        const limit=Math.min(nested.limit,doorLimit);
        if(limit>0)innerGoal={...closed,[nested.hand]:limit,release:1};
        moveInner(innerGoal);
        if(nested.warning&&samePose(innerPose,innerGoal))obstruction=nested.warning;
      }
    }
    const innerPhase=nested?motionLabel(innerPose,innerGoal):undefined;
    const warning=hit?contactText(hit):obstruction||undefined;
    const advice=hit&&/锁杆(?:端头)?与中缝/.test(hit.label)?tip:undefined;
    const key=phase+warning+advice+innerPhase;
    if(last!==key) {last=key;report({phase,warning,tip:advice,innerPhase});}
    return {pose,hit,innerPose,changed:!!stops.length||!samePose(before,innerPose),
      playing:!samePose(pose,goal)||hold||!!nested&&wantInner&&!hit&&samePose(pose,goal)&&
        pose[nested.hand]>=doorLimit&&!samePose(innerPose,innerGoal)};
  }
  return {update,tick};
}
