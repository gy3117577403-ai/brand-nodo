import type { Hand, Mount, Spec } from "./fitting-layout";
import type { Angles } from "./hinge-layout";
import { kindOf } from "./lock-pattern";
import { rodGuide, rodProfile } from "./ae-linkage";

// Presentation only. Neither the mechanism travel nor the guides are machining dimensions.
export type TrialMotion = { turn: number; down: boolean; stroke: number; handle: number };
export const defaultMotion:TrialMotion = {turn:90, down:false, stroke:rodGuide.stroke, handle:90};
export type Pose = Angles & { release:number };
export const closed:Pose = {left:0,right:0,release:0};
export const swing = 147.6;
export const isOpen = (p:Angles)=>Math.max(p.left,p.right)>0;
export const samePose = (a:Pose,b:Pose)=>a.left===b.left && a.right===b.right && a.release===b.release;

export function goalPose(s:Spec, open:boolean, free:boolean, angles?:Angles):Pose {
  const angle=(hand:Hand)=>s.model==="AE-101" && s.hinge!==hand ? 0 : angles?.[hand]??(open?swing:0);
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
    const lead=16;
    if (goal.left && goal.right && !p.left && p.right<lead) travel({...p,right:lead});
    if (!goal.left && !goal.right && p.left && p.right>=lead) travel({...p,left:0,right:lead});
  }
  travel({...goal,release:p.release});
  travel(goal);
  return stops;
}

export const tongueDepth=(s:Spec)=>(s.model==="AE-202"?19.5+(s.gauge??2):20+(s.frameGauge??1.5))+.5;
export function turnRadians(m:Mount, release:number, cfg:TrialMotion) {
  const big=kindOf(m)==="MS821";
  const degrees=big?cfg.handle:cfg.turn;
  const sign=(m.hand==="right"?-1:1)*(big?m.rotation===2?-1:1:cfg.down?-1:1);
  return sign*degrees*release*Math.PI/180;
}
export const rodPosition=(s:Spec,m:Mount,release:number,cfg:TrialMotion)=>({
  // Seat the nearest point of the unmodified fitting against the inner skin.
  // Reach belongs to the part, not its upper/lower assignment.
  y:(s.gauge??2)+rodProfile(m.material.code).reach,
  z:m.y-(m.direction??0)*cfg.stroke*release,
});
