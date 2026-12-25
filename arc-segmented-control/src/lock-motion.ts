import type { Hand, Mount, Spec } from "./fitting-layout";
import { previewLimit, type Angles } from "./hinge-layout";
import { kindOf } from "./lock-pattern";
import profile from "./ae-linkage.json" with {type:"json"};
import { rodGuide, rodProfile } from "./ae-linkage";

// Presentation only. Neither the mechanism travel nor the guides are machining dimensions.
export type TrialMotion = { turn: number; down: boolean; stroke: number };
export const defaultMotion:TrialMotion = {turn:90, down:false, stroke:rodGuide.stroke};
export type Pose = Angles & { release:number };
export const closed:Pose = {left:0,right:0,release:0};
export const swing = 147.6;
export const isOpen = (p:Angles)=>Math.max(p.left,p.right)>0;
export const samePose = (a:Pose,b:Pose)=>a.left===b.left && a.right===b.right && a.release===b.release;

export function goalPose(s:Spec, open:boolean, free:boolean, angles?:Angles):Pose {
  const angle=(hand:Hand)=>s.model==="AE-101" && s.hinge!==hand ? 0 : previewLimit(s,angles?.[hand]??(open?swing:0));
  const p={left:angle("left"),right:angle("right")};
  return {...p,release:isOpen(p)||free?1:0};
}

export function motionLabel(p:Pose, goal:Pose) {
  if(p.release<goal.release) return "解锁中";
  if(p.left>goal.left || p.right>goal.right) return "关门中";
  if(p.left<goal.left || p.right<goal.right) return "开门中";
  if(p.release>goal.release) return "锁闭中";
  return isOpen(p)?"已开门":p.release?"已解锁":"已锁闭";
}

// Provide every intermediate stop to the sweep, including in reduced motion mode.
// Preserve independent leaf angles in the hinge inspector.
export function advance(p:Pose, goal:Pose, ms:number, independent=false):Pose[] {
  const stops:Pose[]=[];
  function travel(end:Pose) {
    if (ms<=0 || samePose(p,end)) return;
    const duration=Math.max(Math.abs(end.release-p.release)*420,
      Math.abs(end.left-p.left)*4.2,Math.abs(end.right-p.right)*4.2);
    const t=Math.min(ms/duration,1);
    p=t===1?end:{
      left:p.left+(end.left-p.left)*t,right:p.right+(end.right-p.right)*t,
      release:p.release+(end.release-p.release)*t,
    };
    ms-=duration;
    stops.push(p);
  }
  if(goal.release>p.release)travel({...p,release:goal.release});
  if (!independent) {
    // The right leaf seats in front of the return on the left leaf.
    const lead=profile.outerDoorRule.lead;
    if (goal.left && goal.right && !p.left && p.right<lead) travel({...p,right:lead});
    if (!goal.left && !goal.right && p.left && p.right>=lead) travel({...p,left:0,right:lead});
  }
  travel({...goal,release:p.release});
  travel(goal);
  return stops;
}

export const tongueDepth=(s:Spec,m?:Mount)=>m?.innerTongueDepth??
  ((s.model==="AE-202"&&!m?.lockFrame?19.5+(s.gauge??2):20+(s.frameGauge??1.5))+.5);
export function turnRadians(m:Mount, release:number, cfg:TrialMotion) {
  // The MS821 tool slot has two equivalent ends. A quarter turn either way
  // gives the same perpendicular slot. Never infer a signed arc from the hinge.
  if(kindOf(m)==="MS821")return release<.5?0:Math.PI/2;
  // The two blades lock into opposite returns and withdraw towards the right hinge.
  // The catalog blade points along -X and the escutcheon stays upright.
  if(m.lockFrame)return (m.lockFrame==="top"?-1:1)*(90+cfg.turn*release)*Math.PI/180;
  const sign=(m.hand==="right"?-1:1)*(cfg.down?-1:1);
  return sign*cfg.turn*release*Math.PI/180;
}
export const rodSeat=(s:Spec,m:Mount)=>(s.gauge??2)+(m.guide?.axis??rodProfile(m.material.code).reach);
export const rodPosition=(s:Spec,m:Mount,release:number,cfg:TrialMotion)=>({
  // Keep the published correction while moving from the installed location.
  x:m.x+(m.editionPose?.[0]??0),
  y:rodSeat(s,m)+(m.editionPose?.[1]??0),
  z:m.y+(m.editionPose?.[2]??0)-(m.direction??0)*cfg.stroke*release,
});
