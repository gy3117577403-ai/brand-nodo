import profile from "./ae-linkage.json" with {type:"json"};
import type {Bounds,InnerPart,InnerPostRule} from "./inner-door-layout";

// This is a pending PT / M6 flange nut / hollow socket envelope, not a
// procurement specification. Never infer weld shrinkage or actual engagement.
export type Clamp=typeof profile.innerDoor.clampTrial &
  Pick<InnerPostRule,"studDiameter"|"studLength"|"slot"|"sideDatum"|"postEnd">;
export function trialClamp(r:InnerPostRule):Clamp{
  const {studDiameter,studLength,slot,sideDatum,postEnd}=r;
  return {...profile.innerDoor.clampTrial,studDiameter,studLength,slot,sideDatum,postEnd};
}
export const clampId=(p:InnerPart,role:"stud"|"nut")=>"structure/inner-"+role+"/"+p.kind;
type Obstacle={name:string;bounds:Bounds};
const mm=(n:number)=>Number(n.toFixed(3));

export function clampFit(p:InnerPart,obstacles:Obstacle[]=[]){
  const f=p.clamp;
  if(!f||!p.studs.length)return;
  const [,y0,z0,,y1,z1]=p.bounds,t=p.gauge;
  const sign=p.hand==="left"?1:-1,[length,width]=f.slot;
  const ends=[z0+f.postEnd,(z0+z1)/2,z1-f.postEnd];
  const points=p.studs.map(([x,y,z],i)=>{
    const dz=Math.abs(z-ends[i]),dy=Math.abs(y-(y1-f.sideDatum));
    const r=width/2-Math.hypot(Math.max(0,dy-(length-width)/2),dz);
    const gap=Math.min(y-y0-t,y1-y,z-z0,z1-z);
    const start=x+sign*t,end=x+sign*(f.studLength+f.socketLength);
    const hit=obstacles.find(({bounds:[a,b,c,A,B,C]})=>
      Math.min(start,end)<A&&Math.max(start,end)>a&&Math.hypot(Math.max(b-y,y-B,0),Math.max(c-z,z-C,0))<=f.socket/2);
    const problem=r<=Math.max(f.studDiameter,f.root+f.rootTolerance)/2||t<=f.rootHeight?"焊钉根部与长圆孔配合不足":
      (f.bearing-width)/2<=dz||f.studLength<t+f.nutHeight?"法兰承压面或螺纹伸出不足":
      gap<=Math.max(f.flange,f.socket)/2?"法兰或套筒与立柱边缘间隙不足":hit?"锁紧套筒受"+hit.name+"阻挡":"";
    return {root:r-f.root/2,flange:gap-f.flange/2,socket:gap-f.socket/2,
      issue:problem?(sign>0?"左":"右")+"立柱第"+(i+1)+"处"+problem:""};
  });
  const min=(key:"root"|"flange"|"socket")=>mm(Math.min(...points.map(q=>q[key])));
  return {root:min("root"),flange:min("flange"),socket:min("socket"),projection:mm(f.studLength-t-f.nutHeight),
    issue:points.find(q=>q.issue)?.issue??""};
}
