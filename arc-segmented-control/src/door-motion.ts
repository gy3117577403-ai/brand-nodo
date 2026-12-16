import profile from "./ae-linkage.json" with {type:"json"};
import type {InnerPlan} from "./inner-door-layout";
import type {Leaf} from "./control-layout";
import type {Spec} from "./fitting-layout";

export const fit=profile.controls.jointFit;
export type Sequence={outer:number;minimum:number|null;inner:number;gap:number;issue:string};
const gap=fit.clearance;
type Rect=[number,number,number,number,number,number];
const rad=Math.PI/180;

export const drop=(l:Leaf)=>l.low?l.guideDrop??fit.guideDrop:l.down;

export function bridge(door:InnerPlan|undefined,l:Leaf,t:number){
  const leaf=door?.parts.find(p=>p.kind==="leaf");
  let rear=95;
  if(door&&leaf){
    const [a,b]=door.pivot;
    const [x,,,X,Y]=leaf.bounds;
    rear=b+Math.hypot(a-(leaf.hand==="left"?x:X),Y-b);
  }
  const stroke=l.pinSwitch&&l.fixedStroke?l.fixedStroke:Math.ceil(rear+gap+1)+(l.offsetY??0);
  return {anchor:Math.round((stroke+t+85.8-l.press)*1e4)/1e4,stroke};
}

function box(x:number,y:number,X:number,Y:number,a:number,b:number,degrees:number):Rect{
  const c=Math.cos(degrees*rad),s=Math.sin(degrees*rad);
  const dx=(x+X)/2-a,dy=(y+Y)/2-b;
  return [a+dx*c-dy*s,b+dx*s+dy*c,(X-x)/2,(Y-y)/2,c,s];
}
function overlaps([x,y,w,h,c,s]:Rect,[X,Y,W,H,C,S]:Rect){
  const u=x-X,v=y-Y,r=Math.abs(c*C+s*S),t=Math.abs(c*S-s*C);
  return Math.abs(c*u+s*v)<w+r*W+t*H+gap-1e-7&&Math.abs(c*v-s*u)<h+r*H+t*W+gap-1e-7&&
    Math.abs(C*u+S*v)<W+r*w+t*h+gap-1e-7&&Math.abs(C*v-S*u)<H+r*h+t*w+gap-1e-7;
}

// Mirror into outer-hinge coordinates. Sample the closing path in reverse too:
// every accepted start angle must be reachable without passing another collision.
export function sequence(door:InnerPlan,s:Spec,q:Leaf,limit:number,
    joint:(s:Spec,l:Leaf,angle:number)=>{u:number;v:number;yaw:number}):Sequence|undefined{
  const part=door.parts.find(p=>p.kind==="leaf");
  if(s.model!=="AE-101"||!door.fits||!door.complete||!part)return;
  const w=s.width,t=s.gauge??2,left=s.hinge==="left";
  const [x,y,,X,Y,Z]=part.bounds,[a,b]=door.pivot;
  const dir=part.hand===s.hinge?-1:1;
  const poses=Array.from({length:181},(_,i)=>box(left?x:w-X,y,left?X:w-x,Y,left?a:w-a,b,dir*i/2));
  const end=q.stop?Math.min(q.angle,limit):147.6,axis=7.1+t;
  function moving(angle:number){
    const parts=[box(2.5,0,w-2.5,17,axis,8.5,-angle),box(w-100,0,w-18,44,axis,8.5,-angle)];
    if(q.stop){
      const x=axis+q.pivot;
      parts.push(box(x-19,t,x+27,t+31,axis,8.5,-angle));
      if(s.height-drop(q)-1.7<Z+gap){
        const p=joint(s,q,angle),c=-Math.cos(p.yaw),sn=-Math.sin(p.yaw);
        parts.push([p.u+67*c,p.v+67*sn,75,9,c,sn]);
      }
    }
    return parts;
  }
  const output:Sequence={outer:end,minimum:null,inner:90,gap,issue:""};
  for(let i=0;i<=Math.ceil(end*2);i++){
    const d=Math.min(end,i/2),j=moving(d).findIndex(v=>overlaps(poses[0],v));
    if(j>=0){
      output.issue="外门开至约 "+d+"° 时"+(j===3?"限位臂":"外门组件")+"与内门间隙不足";
      return output;
    }
  }
  for(let i=Math.ceil(end*2);i>=0;i--){
    const d=Math.min(end,i/2),solids=moving(d);
    const hit=poses.findIndex(v=>solids.some(q=>overlaps(v,q)));
    if(hit>=0){
      if(output.minimum===null)output.issue="外门开至 "+end+"°，内门约 "+hit/2+"° 时受阻";
      break;
    }
    output.minimum=d;
  }
  return output;
}
