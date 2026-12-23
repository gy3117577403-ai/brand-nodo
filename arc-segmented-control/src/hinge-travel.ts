import type {Spec} from "./fitting-layout";
import type {HingePlan} from "./hinge-layout";
import {swing} from "./lock-motion";

type Line=[number,number,number,number];
type Strip=[number,number,number,number];

// AE-PUR-30209000001 V1. Inner edge of the sloping fixed arm at the
// knuckles and at the central relief, in the pin's transverse frame (mm).
const knuckle:Line=[1.925945,-1.671296,8.327633,5.705784];
const relief:Line=[5.509376,2.458113,8.327633,5.705784];

// Rotate the fixed edge into the moving leaf frame and clip to the actual
// return or either weld leg. Tangency alone is not positive overlap.
function firstContact([x,y,X,Y]:Line,strips:Strip[],end:number){
  function touches(angle:number){
    const r=angle*Math.PI/180,c=Math.cos(r),s=Math.sin(r);
    const u=x*c-y*s,v=x*s+y*c,du=(X-x)*c-(Y-y)*s,dv=(X-x)*s+(Y-y)*c;
    for(const [left,bottom,right,top] of strips){
      let lo=0,hi=1;
      for(const [a,d,min,max] of [[u,du,left,right],[v,dv,bottom,top]]){
        if(Math.abs(d)<1e-9){
          if(a<=min||a>=max)hi=-1;
        }else{
          const a0=(min-a)/d,a1=(max-a)/d;
          lo=Math.max(lo,Math.min(a0,a1));
          hi=Math.min(hi,Math.max(a0,a1));
        }
        if(hi<=lo)break;
      }
      if(hi-lo>1e-6)return true;
    }
    return false;
  }
  for(let i=0;i<=Math.ceil(end*2);i++){
    let hi=Math.min(i/2,end);
    if(!touches(hi))continue;
    let lo=Math.max(0,hi-.5);
    for(let j=0;j<14;j++){
      const mid=(lo+hi)/2;
      if(touches(mid))hi=mid;else lo=mid;
    }
    return hi;
  }
}

// Inspect the original travel even while playback is limited. A 25 mm
// purchased tube has a different section and is reviewed separately.
export function hingeTravel(s:Spec,h?:HingePlan){
  const axis=h?.axis,events:{text:string;angle:number}[]=[];
  if(!h||!axis||axis.revision!==2||!h.count||h.detached||h.issue)return events;
  const {edge,front}=axis,t=s.gauge??2,x=2.5+t-edge;
  const lip:Strip[]=[[2.5-edge,2.2-front,x,15-front]];
  const r=h.joint?.length===25?4.75:4.8;
  const legs:Strip[]=[[x,-r,0,1.5-r],[x,r-1.5,0,r]];
  const check=(part:string,line:Line,section:Strip[])=>{
    const angle=firstContact(line,section,swing);
    if(angle!=null)events.push({text:part,angle});
  };
  if(x> -4.55+1e-5)events.push({text:"门折边与轴耳",angle:0});
  check("门折边与铰链",knuckle,lip);
  if(h.tubeCount<h.count)check("焊接管与铰链",relief,legs);
  if(Math.abs((s.frameGauge??1.5)-1.5)<1e-5){
    // Inside diagonal of the standard formed 1.5 mm front return.
    const flange:Line=[14.575379-edge,6.196699-front,20.353553-edge,11.974874-front];
    check("门折边与围板",flange,lip);
    if(h.tubeCount<h.count)check("焊接管与围板",flange,legs);
  }
  return events.sort((a,b)=>a.angle-b.angle);
}
